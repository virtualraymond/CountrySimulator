using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeFirms
    {
        static int Professions(NativeWorld w) => Math.Max(1,(w.Data["professions"]?["rows"] as JArray)?.Count??0);
        public static double UnitBuildCost(NativeWorld w,string type,int s,bool atBase=false)
        {
            var row=Row(w,"buildings",type);
            if (row==null) return 0;
            double Price(int g) => atBase ? D(w.Data["goods"]["rows"][g],"basePrice",1) :
                Col(w,w.State["markets"]["pe"],s*Scalar.Integer(w.State["dims"]["nGoods"])+g);
            double PriceOf(string good) => Scalar.OptionalInteger(w.Data["goods"]["index"][good]) is int g ? Price(g) : 0;
            int hands=Scalar.OptionalInteger(w.Data["professions"]?["index"]?["hands"])??0;
            double cp=(Has(w.Data["methods"])?13:1)*Col(w,w.State["labour"]["wage"],s*Professions(w)+hands);
            if (!(row["build"] is JObject build))
                return D(row,"buildLabourWeeks")*cp+(D(row,"buildIron")!=0?D(row,"buildIron")*PriceOf("iron"):0);
            if (NativeServices.ServiceOf(w)>=0)
            {
                cp=atBase?0:NativeServices.CpPrice(w,s);
                if (!(cp>0))
                {
                    cp=0;
                    foreach (var (g,q) in NativeServices.PointQty(w,s)) cp+=q*Price(g);
                }
            }
            double cost=D(build,"crewWeeks")*cp;
            if (build["materials"] is JArray mats) foreach (var m in mats) cost+=D(m,"qty")*PriceOf(Scalar.Text(m["good"]));
            return cost;
        }
        public static double PrivatizationPrice(NativeWorld w,JObject bd)
        {
            string type=Scalar.Text(bd["type"]);
            double pts=D(Row(w,"buildings",type)?["build"],"crewWeeks");
            double per=UnitBuildCost(w,type,Scalar.Integer(bd["state"]),true)*D(bd,"capacity")/Levels(bd);
            return .25*per*(pts>0 && pts<100?100/pts:1);
        }
        public static double BasePrice(NativeWorld w,JObject bd) => PrivatizationPrice(w,bd)*500/250;
        static (double debt,double price) PriceOf(NativeWorld w,JObject bd,JObject h)
        {
            double debt=Debts(w,h).Sum(Owed);
            double replacement=D(bd,"capacity")*(D(h,"lv")/Levels(bd))*UnitBuildCost(w,Scalar.Text(bd["type"]),Scalar.Integer(bd["state"]));
            return (debt,Math.Max(0,Math.Min(debt,replacement)));
        }
        public static double HeldPrice(NativeWorld w,int b)
        {
            var bd=Building(w,b);
            return NormShares(w,bd).OfType<JObject>().Where(h=>Has(h["heldBy"])).Sum(h=>PriceOf(w,bd,h).price);
        }
        public static bool SellHeld(NativeWorld w,JArray reasons,JObject scratch,int b)
        {
            var bd=Building(w,b); bool any=false;
            var shares=(JArray)bd["shares"];
            foreach (var h in shares.OfType<JObject>().Where(s=>Has(s["heldBy"])).ToArray())
            {
                if (!shares.Contains(h)) continue;
                var (debt,price)=PriceOf(w,bd,h);
                if (debt<=0)
                {
                    h.Remove("heldBy"); h.Remove("heldSince"); h["loanIds"]=new JArray();
                    SyncOwner(bd,Week(w)); any=true; continue;
                }
                int n=Host(w,bd);
                if (price<=0 || Col(w,w.State["nations"]["ownersCash"],n)<price) continue;
                var r=NativeInvestment.HeldReturn(w,reasons,scratch,b,price,D(h,"lv")/Levels(bd));
                if (r==null || !(D(r,"ret")>D(r,"need"))) continue;
                SellHeldTo(w,reasons,scratch,b,3,n,price,h); any=true;
            }
            return any;
        }
        public static void SellHeldTo(NativeWorld w,JArray reasons,JObject scratch,int b,int type,int id,double price,JObject sh=null)
        {
            var bd=Building(w,b); var shares=NormShares(w,bd);
            var targets=sh!=null?new[]{sh}:shares.OfType<JObject>().Where(h=>Has(h["heldBy"])).ToArray();
            if (targets.Length==0) targets=shares.OfType<JObject>().ToArray();
            var prices=targets.Select(h=>PriceOf(w,bd,h).price).ToArray();
            double total=prices.Sum();
            for (int k=0;k<targets.Length;k++)
            {
                var h=targets[k]; var loans=Debts(w,h);
                double part=targets.Length==1?price:total>0?price*prices[k]/total:price/targets.Length;
                double debt=loans.Sum(Owed), lost=0;
                NativeMoney.Pay(w,type,id,1,b,part);
                if (Multi(bd)) h["cash"]=D(h,"cash")+part;
                foreach (var loan in loans)
                {
                    double owed=Owed(loan), back=debt>0?Math.Min(owed,part*owed/debt):0;
                    if (back>0)
                    {
                        NativeFinance.BankOp(w,reasons,scratch,Scalar.Integer(loan["bank"]),2,1,b,back,loan);
                        if (Multi(bd)) h["cash"]=D(h,"cash")-back;
                    }
                    if (owed-back>1e-9)
                    {
                        NativeFinance.WriteOff(w,reasons,scratch,loan,owed-back,"foreclosed");
                        lost+=owed-back;
                    }
                }
                var note=Note(w,reasons,"bank",Scalar.OptionalInteger(h["heldBy"])??Host(w,bd),"sold",bd,part,
                    new JArray(Factor("book",D(h,"book")),Factor("price",part),Factor("debt",debt),Factor("written_off",lost)));
                note.Property("because").AddBeforeSelf(new JProperty("to",Actor(w,type==3?"owners":"nation",id)));
                h["loanIds"]=new JArray(); h.Remove("heldBy"); h.Remove("heldSince");
                h["missedMonths"]=0; h["arrearsWeek"]=-1; h["type"]=type; h["id"]=id; h["book"]=part;
            }
            BuildingMetrics.Put(bd,BuildingMetrics.Field.LossWeeks,0); SyncOwner(bd,Week(w));
        }
    }
}
