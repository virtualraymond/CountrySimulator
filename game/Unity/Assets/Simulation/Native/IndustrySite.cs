using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class IndustrySite
    {
        readonly NativeWorld w;
        readonly JObject state, b;
        readonly GameTables t;
        readonly int n, s, index;
        readonly string type;
        readonly Recipe recipe;
        readonly double cap;
        readonly int P;
        static double D(JToken x,double fallback=0) => (double?)x??fallback;
        static bool On(JToken x) => (bool?)x==true;
        static JArray List(JToken x) => x as JArray ?? new JArray();
        double At(JToken col,int i,double fallback=0)
        {
            if (col is JArray a) return InputFills.Read(a,i,fallback);
            if (col is not JObject) return fallback;
            var data=w.Column(col);
            return i>=0 && i<data.Length ? NativeWorld.NumberAt(data, i) : fallback;
        }

        IndustrySite(NativeWorld world,int nation,int k)
        {
            w=world;
            state=w.State;
            n=nation;
            index=k;
            b=(JObject)state["buildings"][k];
            type=(string)b["type"];
            s=(int)b["state"];
            cap=Math.Max(0,D(b["capacity"]));
            t=NativeData.Tables(w.Data);
            P=(int)w.Data["labourParams"]["nP"];
            recipe=NativeLabour.StaffRecipe(w,b);
        }

        public static JObject Read(NativeWorld w,int n,string id,double[] purchases=null)
        {
            var rows=(JArray)w.State["buildings"];
            var nation=w.Column(w.State["states"]["nation"]);
            for (int i=0;i<rows.Count;i++)
                if ((string)rows[i]["id"]==id && NativeWorld.IntegerAt(nation, (int)rows[i]["state"])==n)
                    return new IndustrySite(w,n,i).Record(purchases);
            return null;
        }

        JObject Record(double[] purchases)
        {
            var pol=state["politics"] as JObject;
            var output=new JObject {
                ["bstaff"]=IndustryStaff.Read(w,index), ["buse"]=IndustryStaff.Use(w,index),
                ["methods"]=IndustryMethods.Read(w,index),
                ["bOutM"]=At(pol?["outMult"],s*4+((int?)pol?["typeCls"]?[type]??3),1),
                ["bReserve"]=b["emp"] is JArray ? NativeLabour.Reserve(w,index) : (double?)null,
                ["shares"]=Shares(),["levels"]=Levels(),["nudges"]=Nudges(),["loans"]=Loans(),
                ["hires"]=Hires(),["stockView"]=Stock()
            };
            BuildingMetrics.Project(b,output,BuildingMetrics.Field.StaffFill);
            Comparisons(output);
            Workforce(output,purchases);
            if (type=="trade_centre") output["trade"]=Trade();
            if (type=="government_offices") output["admin"]=b["admin"] as JObject ?? Office();
            return output;
        }

        double Staff(JObject row)
        {
            if (On(row["plot"]) || row["emp"] is not JArray staff || staff.Count!=NativeLabour.StaffRecipe(w,row).Staff.Length) return 0;
            double sum=0;
            foreach (var x in staff) sum+=D(x);
            return sum;
        }

        void Comparisons(JObject output)
        {
            double all=0, workers=0, ofType=0, typeStaff=0;
            var rows=new List<(int i,double productivity,bool same)>();
            int i=-1;
            foreach (JObject row in state["buildings"])
            {
                i++;
                if ((string)row["type"]=="plots") continue;
                double heads=Staff(row)*1000;
                if (!(heads>0)) continue;
                var account=row["acct"];
                double value=(WeeklyAccount.Read(account,WeeklyAccount.Field.Revenue)-WeeklyAccount.Read(account,WeeklyAccount.Field.Inputs))*52*1000;
                all+=value;
                workers+=heads;
                bool same=(string)row["type"]==type;
                if (same) { ofType+=value; typeStaff+=heads; }
                rows.Add((i,value/heads,same));
            }
            int count=0, sameCount=0;
            int? rank=null, sameRank=null;
            // Equal productivity retains building order.
            foreach (var row in rows.OrderByDescending(r=>r.productivity))
            {
                count++;
                if (row.same) sameCount++;
                if (row.i==index) { rank=count; sameRank=sameCount; }
            }
            var peers=state["buildings"].OfType<JObject>().Where(x=>(string)x["type"]==type && type!="plots" &&
                !On(x["plot"]) && x["into"]?.Type is null or JTokenType.Null).OrderByDescending(x=>WeeklyAccount.Optional(x["acct"],WeeklyAccount.Field.Profit)??double.NegativeInfinity).ToList();
            int position=peers.FindIndex(x=>ReferenceEquals(x,state["buildings"][index]));
            output["balanceRank"]=position<0?(int?)null:position+1;
            output["balancePeers"]=peers.Count;
            output["rankAll"]=rank; output["ofAll"]=count;
            output["rankType"]=sameRank; output["ofType"]=sameCount;
            output["typeAvg"]=typeStaff>0 ? ofType/typeStaff : (double?)null;
            output["allAvg"]=workers>0 ? all/workers : (double?)null;
        }

        JArray Shares()
        {
            var rows=new JArray();
            double levels=D(b["levels"]);
            if (levels<=0) levels=Math.Ceiling(Math.Max(D(b["built"]),cap)-1e-6);
            levels=Math.Max(1,levels);
            void Add(int owner,int nation,int? bank,double lv,double book,double div)
            {
                rows.Add(new JObject { ["kind"]=bank.HasValue?"bank":owner==4?"state":"owners",
                    ["nation"]=nation,["bank"]=bank??-1,["lv"]=lv,["pct"]=lv/levels,["book"]=book,["div"]=div });
            }
            if (b["shares"] is JArray shares && shares.Count>1)
                foreach (var row in shares)
                    Add((int)row["type"],(int)row["id"],(int?)row["heldBy"],(double)row["lv"],D(row["book"]),D(row["div"]));
            else Add((int?)b["ownerType"]??3,(int?)b["ownerNation"]??n,On(b["bankHeld"])?(int?)b["heldBy"]:null,
                levels,D(b["book"]),WeeklyAccount.Read(b["acct"],WeeklyAccount.Field.Dividend));
            return rows;
        }

        JObject Levels()
        {
            if (On(b["plot"])) return null;
            var row=t.Find("buildings",type);
            bool fixedType=type is "trade_centre" or "school";
            bool owned=On(row?["public"]) || (int?)b["ownerType"]==4;
            double built=D(b["built"],cap), levels=D(b["levels"],Math.Max(1,Math.Ceiling(built-1e-6)));
            double size=D(row?["levelSize"]);
            if (!(size>0)) size=row?["output"]?.Type==JTokenType.String ? .1*Math.Max(0,built) : 1;
            double idle=On(b["mothballed"]) ? cap : Math.Min(cap,Math.Max(0,D(b["moth"])));
            return new JObject { ["open"]=cap-idle,["idle"]=idle,["level"]=size,["levels"]=levels,
                ["staffing"]=Math.Min(1,Math.Max(0,cap*(BuildingMetrics.Read(b,BuildingMetrics.Field.StaffFill)??1)/levels)),["hold"]=On(b["hold"]),["closed"]=On(b["closed"]),
                ["canChange"]=!fixedType && (owned || At(state["nations"]["econ"],n)==3),["fixed"]=fixedType,["nation"]=n };
        }

        JObject Nudges()
        {
            var fiscal=state["fiscal"] as JObject;
            var guarantee=List(fiscal?["nudges"]).FirstOrDefault(x=>(int)x["nation"]==n && (string)x["kind"]=="guarantee" && (string)x["building"]==(string)b["id"]);
            bool carrier=type is "wagonyard" or "railway" or "port";
            bool subsidized=List(fiscal?["fullSubsidy"]).ElementAtOrDefault(n) is JArray types ? types.Values<string>().Contains(type) : carrier;
            bool eligible=!On(b["plot"]) && !On(b["closed"]) && type!="construction";
            return new JObject { ["nation"]=n,["private"]=((int?)b["ownerType"]??3)==3 && !On(b["plot"]),
                ["subsidy"]=new JObject { ["on"]=eligible && ((bool?)b["subsidyOrder"]??subsidized),["typeOn"]=subsidized,
                    ["carrier"]=carrier,["paid"]=D(b["subsidyWeek"]),["eligible"]=eligible },
                ["guarantee"]=guarantee==null ? null : new JObject { ["id"]=guarantee["id"],["until"]=guarantee["until"] },
                ["rateMax"]=.10,["guaranteeReturn"]=.05,["guaranteeYears"]=20,["book"]=D(b["book"]),["week"]=state["week"] };
        }

        JArray Loans()
        {
            var loans=new JArray();
            foreach (var row in List((state["credit"] as JObject)?["loans"]))
            {
                if ((int?)row["bType"]!=1 || (int?)row["bId"]!=index) continue;
                var item=new JObject();
                foreach (string key in new[]{"id","bank","kind","principal","arrears","rate","weekly"}) if (row[key]!=null) item[key]=row[key];
                item["missedMonths"]=(int?)row["missedMonths"]??0;
                item["foreign"]=On(row["foreign"])?1:0;
                item["lv"]=D(row["lv"]);
                loans.Add(item);
            }
            return loans;
        }
    }
}
