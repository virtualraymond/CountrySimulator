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

        internal static JObject Score(NativeWorld w,int n,JObject d,JArray all,Func<JObject,string> hold,int[] states=null)
        {
            var t=NativeData.Tables(w.Data);
            var a=w.State["ai"];
            states??=States(w,n);
            var m=w.State["markets"];
            int G=t["goods"].Count;
            using var data=new MemoryStream();
            using var writer=new BinaryWriter(data);
            foreach (int s in states)
                for(int g=0;g<G;g++)
                {
                    int i=s*G+g;
                    writer.Write(At(w,m["base"],i,Scalar.OptionalReal(t["goods"][g]["basePrice"])??1));
                    writer.Write(At(w,m["pe"],i));
                    writer.Write(At(w,m["demand"],i));
                }
            var types=new JArray();
            var ids=new Dictionary<string,int>();
            for (int i=0;i<all.Count;i++)
            {
                var c=(JObject)all[i];
                if (hold(c)!=null) continue;
                string type=Scalar.Text(c["type"]);
                if (!ids.TryGetValue(type,out int id))
                {
                    id=types.Count;
                    ids.Add(type,id);
                    types.Add(new JArray(type,Weight(w,d,type),type is "railway" or "port" or "wagons" or "wagonyard"));
                }
                writer.Write(i); writer.Write(Scalar.Integer(c["state"])); writer.Write(id);
                writer.Write(Scalar.Real(c["perUnit"]["exp"])); writer.Write(Scalar.Real(c["perUnit"]["cost"]));
                writer.Write(Scalar.OptionalReal(c["perUnit"]["signal"])??0);
            }
            var intents=(JArray)a["intents"][n];
            var prev=intents.Last;
            var result=WorksDesk.Run(new JObject {
                ["G"]=G, ["states"]=new JArray(states), ["types"]=types, ["data"]=data.ToArray(),
                ["works"]=At(w,(w.State["fiscal"] as JObject)?["works"],n)==1 || At(w,a["worksOn"],n)==1,
                ["band"]=Band(w,n), ["jobless"]=Jobless(w,n,states), ["arch"]=d["arch"], ["H"]=d["H"],
                ["Hf"]=d["Hf"]??1, ["K"]=d["K"], ["noise"]=d["a"], ["audit"]=false,
                ["previous"]=Scalar.Text(prev?["desk"])=="works" ? new JArray(prev["target"]?["id"],prev["target"]?["state"]) : null,
                ["stateIds"]=new JArray(states.Select(s=>t["states"][s]["id"]))
            },w.Random["ai:"+Scalar.Text(t["nations"][n]["id"])]);
            int index=Scalar.Integer(result["index"]);
            var best=index<0 ? null : all[index];
            w.Column<double>(a["planR"])[n]=Scalar.Real(result["score"]);
            a["planType"][n]=best?["type"];
            w.Column<int>(a["planState"])[n]=Scalar.OptionalInteger(best?["state"])??-1;
            if (Scalar.Flag(result["intent"]))
            {
                intents.Add(new JObject { ["desk"]="works",["act"]="build",["week"]=w.State["week"],
                    ["target"]=Target(Scalar.Text(best["type"]),t["states"][Scalar.Integer(best["state"])]["id"]) });
                while (intents.Count>3) intents.RemoveAt(0);
            }
            return result;
        }
    }
}
