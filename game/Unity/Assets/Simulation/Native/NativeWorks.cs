using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeWorks
    {
        static double At(NativeWorld w, JToken a, int i, double fallback = 0)
        {
            if (a is JArray list) return i < list.Count ? Scalar.OptionalReal(list[i]) ?? fallback : fallback;
            if (a is not JObject obj) return fallback;
            if (obj["$ta"] == null) return Scalar.OptionalReal(obj[i.ToString()]) ?? fallback;
            return NativeWorld.NumberAt(w.Column(a), i);
        }

        static bool Flag(JToken x) => x != null && x.Type != JTokenType.Null && Scalar.Flag(x);
        static IEnumerable<JObject> Items(JToken x) => (x as JArray)?.OfType<JObject>() ?? Enumerable.Empty<JObject>();
        static bool Active(JToken x) => !Flag(x["done"]) && !Flag(x["abandoned"]);
        static bool Government(JToken x) => Active(x) && Scalar.OptionalInteger(x["ownerType"]) == 4 && Scalar.Text(x["purpose"]) == "state";
        static int Owner(NativeWorld w,int s) => (int)At(w,w.State["states"]["nation"],s);
        static int[] States(NativeWorld w,int n) => Enumerable.Range(0,Scalar.Integer(w.State["dims"]["nStates"]))
            .Where(s=>Owner(w,s)==n).ToArray();
        static int Band(NativeWorld w,int n) => (int)At(w,w.State["ai"]["band"],n);
        static double Weight(NativeWorld w,JObject d,string type)
        {
            var weights=w.Data["aiTuning"]["weights"][Scalar.Text(d["arch"])];
            string alias=type switch { "mill"=>"garment","plantation"=>"cottonp","ironworks"=>"steelworks","wagons"=>"wagonyard",_=>type };
            return Math.Clamp(Scalar.OptionalReal(weights?[type])??Scalar.OptionalReal(weights?[alias])??1,.7,1.6);
        }
        static JObject Factor(string key,JToken value) => new JObject { ["factor"]=key, ["value"]=value };
        static JObject Target(string type,JToken state) => new JObject { ["type"]="building", ["id"]=type, ["state"]=state };

        static double Spend(NativeWorld w,int n)
        {
            var a=w.State["ai"];
            double forced=At(w,(a["override"] as JObject)?["spend"],n,double.NaN);
            if (!double.IsNaN(forced)) return forced;
            double sum=0;
            for (int i=0;i<13;i++) sum+=At(w,a["spendRing"],13*n+i);
            int k=Scalar.OptionalInteger(a["spendWeeks"]) ?? 13;
            if (k>0 && k<13) sum*=13.0/k;
            return Math.Max(sum/13,At(w,w.State["nations"]["revenueYear"],n)/52*.5);
        }

        static double Jobless(NativeWorld w,int n,int[] states)
        {
            var q=(w.State["ai"]["override"] as JObject)?["q"];
            var forced=q is JArray list ? n<list.Count ? list[n] : null : (q as JObject)?[n.ToString()];
            if ((forced as JObject)?["jobless"] is JValue value && value.Type!=JTokenType.Null) return (double)value;
            if (w.State["labour"] is not JObject) return 0;
            var h=w.State["households"];
            double jobs=0, workforce=0;
            foreach (int s in states) { jobs+=At(w,h["jobless"],s); workforce+=At(w,h["labour"],s); }
            return workforce>0 ? jobs/workforce : 0;
        }

        public static int Cost(NativeWorld w,JArray reasons,JObject scratch,int n,JObject d) =>
            w.State["invest"] is JObject ? Math.Min(6,NativeAi.Hosts(w,scratch).States[n].Count)+Scalar.Integer(d["K"]) : 1;

        static JObject Score(NativeWorld w,int n,JObject d,List<NativeInvestment.Bid> all,int[] states)
        {
            var t=NativeData.Tables(w.Data);
            var a=w.State["ai"];
            states??=States(w,n);
            var m=w.State["markets"];
            int G=t["goods"].Count;
            var markets=new List<(int state,double signal)>(states.Length);
            var options=new List<WorksDesk.Option>(all.Count);
            var bases=m["base"] is JObject x && x["$ta"]!=null?w.Column(x):null;
            var prices=m["pe"] is JObject y && y["$ta"]!=null?w.Column(y):null;
            var demand=m["demand"] is JObject z && z["$ta"]!=null?w.Column(z):null;
            foreach(int s in states)
            {
                double signal=0;
                for(int g=0;g<G;g++)
                {
                    int i=s*G+g;
                    double basis=bases==null?At(w,m["base"],i,Scalar.OptionalReal(t["goods"][g]["basePrice"])??1):NativeWorld.NumberAt(bases,i);
                    double price=prices==null?At(w,m["pe"],i):NativeWorld.NumberAt(prices,i);
                    double wanted=demand==null?At(w,m["demand"],i):NativeWorld.NumberAt(demand,i);
                    signal+=Math.Max(0,price/basis-1)*wanted*basis;
                }
                markets.Add((s,signal));
            }
            var types=new JArray();
            var ids=new Dictionary<string,int>();
            for (int i=0;i<all.Count;i++)
            {
                var c=all[i];
                if(!NativeInvestment.Eligible(c))continue;
                string type=c.Type;
                if (!ids.TryGetValue(type,out int id))
                {
                    id=types.Count;
                    ids.Add(type,id);
                    types.Add(new JArray(type,Weight(w,d,type),type is "railway" or "port" or "wagons" or "wagonyard"));
                }
                options.Add(new WorksDesk.Option { Index=i,State=c.State,Type=id,Profit=c.Project.Exp,
                    Cost=c.Project.Cost,Signal=c.Signal });
            }
            var intents=(JArray)a["intents"][n];
            var prev=intents.Last;
            var result=WorksDesk.Score(new JObject {
                ["types"]=types,
                ["works"]=At(w,(w.State["fiscal"] as JObject)?["works"],n)==1 || At(w,a["worksOn"],n)==1,
                ["band"]=Band(w,n), ["jobless"]=Jobless(w,n,states), ["arch"]=d["arch"], ["H"]=d["H"],
                ["Hf"]=d["Hf"]??1, ["K"]=d["K"], ["noise"]=d["a"], ["audit"]=false,
                ["previous"]=Scalar.Text(prev?["desk"])=="works" ? new JArray(prev["target"]?["id"],prev["target"]?["state"]) : null,
                ["stateIds"]=new JArray(states.Select(s=>t["states"][s]["id"]))
            },w.Random["ai:"+Scalar.Text(t["nations"][n]["id"])],states,markets,options);
            int index=Scalar.Integer(result["index"]);
            var best=index<0 ? null : all[index];
            w.Column<double>(a["planR"])[n]=Scalar.Real(result["score"]);
            a["planType"][n]=best?.Type;
            w.Column<int>(a["planState"])[n]=best?.State??-1;
            if (Scalar.Flag(result["intent"]))
            {
                intents.Add(new JObject { ["desk"]="works",["act"]="build",["week"]=w.State["week"],
                    ["target"]=Target(best.Type,t["states"][best.State]["id"]) });
                while (intents.Count>3) intents.RemoveAt(0);
            }
            return result;
        }
    }
}
