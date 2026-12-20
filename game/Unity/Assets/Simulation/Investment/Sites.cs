using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class Sites
    {
        const double Eps = 1e-9;

        public static JObject Run(JObject packet, GameTables tables)
        {
            var results = new JArray();
            double crew = (double)packet["crew"];
            foreach (var row in packet["rows"]) results.Add(Progress(row, crew));
            return new JObject { ["rows"] = results };
        }

        internal struct Material
        {
            internal string Id;
            internal double Required,Got,Skip,Fallback,Price,Want;
            internal double? Waived;
        }
        internal struct Input
        {
            internal int Id;
            internal double Age,Work,Total,Price,Wage,Cash,Credit,Cp,Speed,Sector,Pay,Fill,Ask,Post,Stuck,Size,All,Weeks,Rate;
            internal bool Private,Retool,Stall,Rail,Arrived;
            internal ArraySegment<Material> Materials;
            internal void Delivery(double got,double wanted)
            {
                if(got>Eps)Arrived=true;
                if(wanted>Eps)Fill=Math.Min(Fill,got/wanted);
            }
        }
        internal struct Result
        {
            internal int Id;
            internal double Age,Bill,Topup,Cover,Work,Bought,Sector,Pay,Fraction,Post,Stuck,Levels;
            internal bool Receipt,Finish;
            internal int? Stall;
            internal double? Fill;
            internal ArraySegment<Material> Materials;
            internal string Foreclose;
            internal JObject Failure()=>new JObject { ["factor"]=Foreclose,["value"]=52 };
        }

        static JObject Progress(JToken row,double crew)
        {
            double Read(string key,double fallback=0)=>(double?)row[key]??fallback;
            var materials=(JArray)row["materials"];
            var input=new Input {
                Id=(int)row["i"],Age=Read("age"),Work=Read("work"),Total=Read("total"),Price=Read("price"),
                Wage=Read("wage"),Cash=Read("cash"),Credit=Read("credit"),Cp=Read("cp"),Speed=Read("speed"),
                Sector=Read("sector"),Pay=Read("pay"),Ask=Read("ask"),Post=Read("post"),Stuck=Read("stuck"),
                Size=Read("size"),All=Read("all",Read("size")),Weeks=Read("weeks"),Rate=Read("rate",20),
                Private=(bool)row["private"],Retool=(bool)row["retool"],Stall=(bool)row["stall"],Rail=(bool)row["rail"],
                Materials=new Material[materials.Count],Fill=1
            };
            int i=0;
            foreach(var m in materials)input.Materials[i++]=new Material { Id=(string)m[0],Required=(double)m[1],
                Got=(double)m[2],Skip=(double)m[3],Fallback=(double)m[4],Price=(double)m[5] };
            foreach(var d in row["deliveries"])input.Delivery((double)d[0],(double)d[1]);
            var r=Progress(input,crew);
            var output=new JObject { ["i"]=row["i"],["age"]=r.Age,["bill"]=r.Bill };
            if(r.Topup>0){output["topup"]=r.Topup;output["cover"]=r.Cover;}
            if(r.Bought>0){output["work"]=r.Work;output["sector"]=r.Sector;}
            output["bought"]=r.Bought;output["pay"]=r.Pay;output["receipt"]=r.Receipt;
            if(r.Fill.HasValue)output["fill"]=r.Fill.Value;
            foreach(var m in r.Materials)if(m.Waived.HasValue)(output["skip"]??=new JObject())[m.Id]=m.Waived.Value;
            if(r.Stall.HasValue){output["stall"]=r.Stall.Value;output["fraction"]=r.Fraction;}
            output["post"]=r.Post;
            if(r.Foreclose!=null)output["foreclose"]=r.Failure();
            output["stuck"]=r.Stuck;
            if(r.Levels>0)output["levels"]=r.Levels;
            if(r.Finish)output["finish"]=true;
            else
            {
                var want=new JObject();
                foreach(var m in r.Materials)want[m.Id]=m.Want;
                output["want"]=want;
            }
            return output;
        }

        internal static Result Progress(in Input row,double crew)
        {
            double age = row.Age + 1, work = row.Work, total = row.Total;
            double remaining = Math.Max(0, total - work), price = row.Price;
            double left = remaining * (price > 0 ? price : crew * row.Wage);
            var materials = row.Materials;
            for(int i=0;i<materials.Count;i++)
            {
                ref var m=ref materials.Array[materials.Offset+i];
                left += Math.Max(0, m.Required - m.Got - m.Skip) * m.Price;
            }
            double bill = left * 1.05;
            double shortfall = bill - row.Cash - row.Credit;
            var result=new Result { Id=row.Id,Age=age,Bill=bill,Materials=materials };
            if (row.Private && shortfall > 0)
            {
                result.Topup = shortfall;
                result.Cover = 10 * shortfall;
            }

            double bought = Math.Min(row.Cp * row.Speed, remaining);
            if (bought > 0)
            {
                work = Math.Min(total, work + bought);
                result.Work = work;
                result.Sector = row.Sector + bought;
            }
            result.Bought = bought;
            result.Pay = row.Pay;
            result.Receipt = row.Pay > 0;
            bool arrived=row.Arrived;
            double fill=row.Fill;

            bool retool = row.Retool, equipped = true;
            double done = total > 0 ? Math.Min(1, work / total) : 0;
            for(int i=0;i<materials.Count;i++)
            {
                ref var m=ref materials.Array[materials.Offset+i];
                double required = m.Required, got = m.Got;
                if (retool)
                {
                    if (!(got >= .99 * required - Eps)) equipped = false;
                    continue;
                }
                // Undelivered materials for work already done are waived.
                double gap = (required - m.Fallback) * done - got;
                if (gap > m.Skip + Eps) m.Waived=gap;
            }
            if (!retool) result.Fill = fill;

            double ask = row.Ask, post = row.Post;
            bool stalled = ask > Eps && post < ask - Eps;
            if (stalled != row.Stall)
            {
                result.Stall = stalled ? 1 : 0;
                result.Fraction = work / Math.Max(Eps, total);
            }
            result.Post = post;
            bool idle = retool ? !arrived : work + Eps < total && !(bought > Eps) && !arrived && !(post > Eps);
            double stuck = idle ? row.Stuck + 1 : 0;
            if (stuck >= 52)
            {
                result.Foreclose=stalled?"no_cash":"no_progress";
                stuck = 0;
            }
            result.Stuck = stuck;

            // The last level opens with the site's outstanding cash and loan.
            double size = row.Size;
            if (!retool && !row.Rail && size > 1)
            {
                double all = row.All;
                double levels = Math.Min(Math.Floor(all * Math.Min(1, work / total) + Eps), all - 1) - (all - size);
                if (levels > 0) result.Levels = levels;
            }
            if (equipped && work + Eps >= total && (total > 0 || age >= row.Weeks))
            {
                result.Finish = true;
                return result;
            }
            double rate = Math.Min(row.Rate, Math.Max(0, total - work));
            double fraction = total > 0 ? Math.Min(1, (work + rate) / total) : Math.Min(1, (age + 1) / Math.Max(1, row.Weeks));
            for(int i=0;i<materials.Count;i++)
            {
                ref var m=ref materials.Array[materials.Offset+i];
                double fallback = m.Fallback, waived = m.Waived ?? m.Skip;
                m.Want = Math.Max(0, (m.Required - fallback) * fraction + fallback - m.Got - waived);
            }
            return result;
        }
    }
}
