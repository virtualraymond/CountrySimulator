using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeAi
    {
        public static bool Issue(NativeWorld w,int n,string kind,JObject args)
        {
            w.Inbox.Add(new JObject { ["kind"]=kind, ["nation"]=w.Data["nations"]["rows"][n]["id"],
                ["args"]=args, ["src"]="ai" });
            return true;
        }

        static JToken Finite(JToken v) => v?.Type == JTokenType.Float &&
            (double.IsInfinity(Scalar.Real(v)) || double.IsNaN(Scalar.Real(v))) ? null : v;

        public static JObject Reason(NativeWorld w,JArray reasons,int n,string desk,string act,JObject details=null)
        {
            var factors=(details?["because"] as JArray ?? new JArray())
                .Select(b=>new JObject { ["factor"]=b["factor"], ["value"]=Finite(b["value"]) })
                .OrderByDescending(b=>b["value"].Type == JTokenType.Float || b["value"].Type == JTokenType.Integer
                    ? Math.Abs(Scalar.Real(b["value"])) : 0).Take(3);
            var rec=new JObject { ["kind"]="ai", ["actor"]=new JObject { ["type"]="nation",
                ["id"]=w.Data["nations"]["rows"][n]["id"] }, ["desk"]=desk, ["act"]=act,
                ["target"]=details?["target"], ["amount"]=Finite(details?["amount"]), ["because"]=new JArray(factors),
                ["passed"]=details?["passed"], ["vis"]=details?["vis"] ?? "public" };
            var dated=new JObject { ["week"]=w.State["week"] };
            foreach(var field in rec.Properties()) dated.Add(field.Name,field.Value);
            reasons.Add(dated);
            var recent=(JArray)w.State["ai"]["recent"][n];
            recent.Add(dated);
            while(recent.Count>20) recent.RemoveAt(0);
            return rec;
        }

        static JArray Values(NativeWorld w,JToken field) =>
            field is JArray a ? a : field==null || field.Type==JTokenType.Null ? null :
            new JArray(w.Column(field).Cast<object>().Select(x=>new JValue(x)));

        public static JObject Dials(NativeWorld w,int n)
        {
            var result=Setup(w,false);
            return (JObject)result["dials"][Scalar.Integer(result["index"][n])];
        }

        static JObject Setup(NativeWorld w,bool apply=true)
        {
            var a=w.State["ai"];
            var o=a["override"] as JObject;
            var p=(JObject)w.Data["aiTuning"].DeepClone();
            p["player"]=w.State["setup"]?["player"];
            p["difficulty"]=w.State["setup"]?["difficulty"];
            p["forcedDifficulty"]=o?["difficulty"];
            p["nations"]=o?["nations"];
            p["arch"]=Values(w,a["arch"]);
            p["lead"]=Values(w,a["lead"]);
            p["ruling"]=Values(w,w.State["politics"]?["ruling"]);
            p["forcedLead"]=o?["lead"] is JObject map && map["$ta"]==null
                ? new JArray(Enumerable.Range(0,p["lead"].Count()).Select(n=>map[n.ToString()] ?? JValue.CreateNull()))
                : Values(w,o?["lead"]);
            if(!apply)
            {
                p["forcedDifficulty"]=a["difficulty"];
                p["forcedLead"]=p["lead"];
            }
            var result=Leadership.Run(p,NativeData.Tables(w.Data));
            if(!apply) return result;
            var flags=w.Column<byte>(a["isAI"]);
            for(int n=0;n<flags.Length;n++) flags[n]=(byte)result["isAI"][n];
            a["difficulty"]=result["difficulty"];
            return result;
        }

        static JObject Override(JToken a,int n)
        {
            var q=a["override"]?["q"];
            return (q is JArray list ? n<list.Count ? list[n] : null : (q as JObject)?[n.ToString()]) as JObject;
        }
    }
}
