using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class AlertViews
    {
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
