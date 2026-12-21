using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class AlertViews
    {
        readonly Dictionary<int,Dictionary<string,double>> recovery=new Dictionary<int,Dictionary<string,double>>();
        static readonly string[] AlertKeys={"state","nation","with","good","group","building"};
        // A null C# string becomes a String JValue with a null payload, unlike parsed JSON null.
        static bool Has(JToken x) => x!=null && x.Type!=JTokenType.Null &&
            (x.Type!=JTokenType.String || ((JValue)x).Value!=null);
        static bool On(JToken x) => x?.Type switch {
            JTokenType.String=>!string.IsNullOrEmpty((string)x),
            JTokenType.Boolean or JTokenType.Float or JTokenType.Integer=>(double)x!=0,
            _=>Has(x) };
        static string Value(JToken x,string fallback="") => !Has(x) ? fallback :
            x.Type==JTokenType.Float ? ((double)x).ToString("R",CultureInfo.InvariantCulture) : (string)x;
        static double Number(JToken x,double fallback=double.NaN) =>
            x?.Type is JTokenType.Float or JTokenType.Integer ? (double)x : fallback;

        // Round the exact binary input to the nearest decimal, ties away from
        // zero, as Number.toFixed does. Avoid a double rounding at e.g. 1.005.
        static string Fixed(double value,int digits)
        {
            long bits=BitConverter.DoubleToInt64Bits(Math.Abs(value));
            int exponent=(int)(bits>>52);
            long mantissa=bits & ((1L<<52)-1);
            if (exponent>0) mantissa|=1L<<52;
            int shift=1075-Math.Max(1,exponent);
            // At most 53 mantissa bits times 100 fits below 2^60, including rounding.
            if ((uint)digits<=2 && shift>0)
            {
                ulong factor=digits==0?1UL:digits==1?10UL:100UL;
                ulong units=shift>60?0:((ulong)mantissa*factor+(1UL<<(shift-1)))>>shift;
                string sign=value<0 && units!=0?"−":"";
                string integer=(units/factor).ToString("N0",CultureInfo.InvariantCulture);
                return digits==0?sign+integer:sign+integer+"."+(units%factor).ToString(digits==1?"D1":"D2",CultureInfo.InvariantCulture);
            }
            var frac=System.Numerics.BigInteger.Pow(10,digits);
            var scaled=new System.Numerics.BigInteger(mantissa)*frac;
            scaled=shift>0 ? (scaled+(System.Numerics.BigInteger.One<<(shift-1)))>>shift : scaled<<-shift;
            var whole=(scaled/frac).ToString("N0",CultureInfo.InvariantCulture);
            return (value<0 && scaled!=0?"−":"")+whole+(digits==0?"":"."+(scaled%frac).ToString(CultureInfo.InvariantCulture).PadLeft(digits,'0'));
        }
        static string Num(double v,int digits=0) => double.IsNaN(v) || double.IsInfinity(v) ? "—" : Fixed(v,digits);
        static string Percent(double x)
        {
            var body=Num(x*100,Math.Abs(x*100)<10?1:0);
            return body=="—" ? body : (body=="0.0"?"0":body)+"%";
        }
        static string Money(double v)
        {
            var a=Math.Abs(v);
            string body=a>=1e6 ? Num(v/1e6,a<1e7?1:0)+"M" : a>=1000 ? Num(v/1000,a<10000?1:0)+"k" : Num(v,a<10?2:0);
            return body=="—"?body:body.StartsWith("−",StringComparison.Ordinal)?"−£"+body.Substring(1):"£"+body;
        }
        static string Heads(double v) => Math.Abs(v)>=1000?Num(v/1000,Math.Abs(v)>=10000?1:2)+"M":
            Math.Abs(v)>=1?Num(v,Math.Abs(v)<10?1:0)+"k":Num(Math.Floor(v*1000+.5));
        static string Qty(double x) => x<10?Num(x,1):x<1e4?Num(x):x<1e6?Num(x/1e3,x<1e5?1:0)+"k":Num(x/1e6,x<1e7?1:0)+"M";

        internal void Standing(GameTables t,string me,JObject view,int week,JArray triage)
        {
            foreach (int old in recovery.Keys.Where(k=>k<week-4).ToArray()) recovery.Remove(old);
            var current=new Dictionary<string,double>();
            recovery[week]=current;
            var output=new JArray();
            foreach (var source in triage.Where(x=>On(x["famine"])))
            {
                var x=(JObject)source.DeepClone();
                string state=Value(x["state"]);
                double fed=(double)x["fed"], then=Number(x["fedThen"]), shortage=Number(x["short"]);
                current[state]=fed;
                if (recovery.TryGetValue(week-4,out var prior) && prior.TryGetValue(state,out double old)) then=old;
                // Browser recoveryText compares null as zero, while pct(null) prints a dash.
                bool missing=double.IsNaN(then) && x["fedThen"]?.Type==JTokenType.Null;
                double delta=fed-(missing?0:then);
                string change=delta>=.03?"recovering":delta<=-.03?"getting worse":"no change";
                x["summary"]=Heads(Number(x["hungry"]))+" hungry"+(shortage>=.5?", "+Qty(shortage)+" "+Value(x["goodName"])+" a week short":"");
                x["recovery"]="Fed "+Percent(fed)+" this week"+(missing || then>=0?", "+Percent(then)+" four weeks ago: "+change:"");
                void Action(JToken b)
                {
                    if (!(b is JObject)) return;
                    var bits=new List<string>();
                    if (On(b["cost"]) && (string)b["cost"]!="-") bits.Add("Cost: "+b["cost"]);
                    if (On(b["time"])) bits.Add("Takes: "+b["time"]);
                    if (On(b["side"])) bits.Add("Side effect: "+b["side"]);
                    if (On(b["note"])) bits.Add((string)b["note"]);
                    b["tip"]=Value(b["label"],Value(b["kind"]))+(bits.Count>0?". "+string.Join(". ",bits)+".":"");
                }
                Action(x["best"]);
                if (x["also"] is JArray others)
                {
                    x["also"]=new JArray(others.Take(2));
                    foreach (var b in x["also"]) Action(b);
                }
                var alert=new JObject { ["kind"]="famine",["state"]=source["state"],["week"]=week,
                    ["starving"]=x["share"],["severe"]=x["severe"],["triage"]=x };
                alert["info"]=Info(t,me,alert);
                output.Add(alert);
            }
            view["standingFamine"]=output;
        }

        internal static JObject Info(GameTables t,string me,JObject a)
        {
            string kind=Value(a["kind"],"alert");
            string key="";
            foreach(string field in AlertKeys)
                if(Has(a[field])) { key=Value(a[field]); break; }
            if (!(Metadata[kind] is JObject row))
                return new JObject { ["sev"]="blue",["icon"]="info",["text"]=kind.Replace('_',' ').Replace('-',' '),
                    ["levers"]=new JArray(),["bar"]=true,["known"]=false,["key"]=key };
            var info=(JObject)row.DeepClone();
            info["known"]=true;
            info["key"]=key;
            info["text"]=Message(t,me,a,kind);
            if (On(a["maker"]) && info["withMaker"]!=null) info["levers"]=info["withMaker"];
            info.Remove("withMaker");
            foreach (JObject button in info["levers"].ToArray())
            {
                if ((string)button["screen"]=="state" && !Has(a["state"])) { button.Remove(); continue; }
                foreach (var field in button.Descendants().OfType<JProperty>().ToArray())
                    if (field.Value.Type==JTokenType.String && (string)field.Value is "$state" or "$good" or "$maker")
                    {
                        var value=a[((string)field.Value).Substring(1)];
                        if (value==null) field.Remove(); else field.Value=value;
                    }
            }
            return info;
        }
    }
}
