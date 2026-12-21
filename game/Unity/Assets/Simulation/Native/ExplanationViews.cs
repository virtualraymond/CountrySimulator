#if !UNITY_5_3_OR_NEWER
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        NativeWorld world;
        JObject w => world.State;
        JObject t => world.Data;
        int me;
        void Bind(NativeWorld current,int nation) { world=current; me=nation; }

        JToken At(JToken field,int i)
        {
            if(i<0) return null;
            if(field is JArray items) return i<items.Count?items[i]:null;
            if(!(field is JObject obj)) return null;
            if(obj["$ta"]==null) return obj[i.ToString(CultureInfo.InvariantCulture)];
            var values=world.Column(field);
            return i<values.Length?new JValue(values.GetValue(i)):null;
        }
        double Get(JToken section,string name,int i,double fallback=0)
        {
            if(i<0)return fallback;
            var field=(section as JObject)?[name];
            if(field is JArray list)return InputFills.Read(list,i,fallback);
            if(field is JObject marker && marker["$ta"]!=null)
            {
                var values=world.Column(marker);
                return i<values.Length?NativeWorld.NumberAt(values,i):fallback;
            }
            return (double?)At(field,i)??fallback;
        }
        int Idx(string table,string key)
        {
            if(int.TryParse(key,NumberStyles.None,CultureInfo.InvariantCulture,out int i)) return i;
            return (int?)t[table]?["index"]?[key] ?? throw new ArgumentException($"explain: unknown {table} id \"{key}\"");
        }
        JObject Row(string table,int i) => At(t[table]?["rows"],i) as JObject;
        int Building(string[] args)
        {
            string key=string.Join(":",args);
            if(int.TryParse(key,NumberStyles.None,CultureInfo.InvariantCulture,out int i)) return i;
            i=0;
            foreach(var building in w["buildings"])
            {
                if((string)building["id"]==key) return i;
                i++;
            }
            throw new ArgumentException($"explain: unknown building \"{key}\"");
        }

        static JObject Info(string key,string label,string icon,JToken value,JObject extra=null)
        {
            var row=new JObject { ["key"]=key,["label"]=label,["icon"]=icon,["value"]=value,["sign"]=0 };
            if(extra!=null) foreach(var p in extra.Properties()) row[p.Name]=p.Value;
            return row;
        }
        static JObject Line(string key,string label,string icon,double signed,JObject extra=null)
        {
            var row=Info(key,label,icon,Math.Abs(signed),extra);
            if(extra?["sign"]==null) row["sign"]=signed>0?1:signed<0?-1:0;
            return row;
        }
        static JArray Ledger(double value,JArray parts,JObject residual)
        {
            double sum=0;
            foreach(var part in parts) sum+=(int)part["sign"]*(double)part["value"];
            double rest=value-sum;
            var label=rest<0?(string)residual["labelNeg"]:null;
            var row=Line((string)residual["key"],label??(string)residual["label"],(string)residual["icon"],rest);
            if((string)residual["link"]!=null) row["link"]=residual["link"];
            var result=new JArray(parts);
            result.Add(row);
            return result;
        }

        partial void Politics(string kind,string[] args,string id,ref JObject entry);
        partial void People(string kind,string[] args,string id,ref JObject entry);
        partial void Prices(string kind,string[] args,string id,ref JObject entry);
        partial void Money(string kind,string[] args,string id,ref JObject entry);
        partial void Budget(string kind,string[] args,string id,ref JObject entry);
        partial void Staff(string kind,string[] args,string id,ref JObject entry);
        partial void Trade(string kind,string[] args,string id,ref JObject entry);
        partial void Progress(string kind,string[] args,string id,ref JObject entry);
        partial void Production(string kind,string[] args,string id,ref JObject entry);
        partial void Answers(string kind,string[] args,string id,ref JObject entry);
        partial void Why(string route,string id,ref JObject result);
        partial void RecordWhy(JObject scratch,JArray reasons);
        public JObject Explain(string id)
        {
            var split=id.Split(':');
            string kind=split[0];
            var args=split.Skip(1).ToArray();
            JObject entry=null;
            Prices(kind,args,id,ref entry);
            if(entry==null) Trade(kind,args,id,ref entry);
            if(entry==null) Production(kind,args,id,ref entry);
            if(entry==null) Money(kind,args,id,ref entry);
            if(entry==null) People(kind,args,id,ref entry);
            if(entry==null) Budget(kind,args,id,ref entry);
            if(entry==null) Politics(kind,args,id,ref entry);
            if(entry==null) Progress(kind,args,id,ref entry);
            if(entry==null) Answers(kind,args,id,ref entry);
            if(entry==null) Staff(kind,args,id,ref entry);
            if(entry==null) throw new ArgumentException($"explain: unknown entry kind \"{kind}\"");
            entry["id"]??=id;
            entry["links"]=new JArray((entry["links"] as JArray??new JArray()).Where(x=>!string.IsNullOrEmpty((string)x)).Take(3));
            return entry;
        }

        static double JsRound(double value) => value-Math.Floor(value)>=.5?Math.Floor(value)+1:Math.Floor(value);
        static bool Nonzero(string text) => text.Any(c=>c>='1' && c<='9');
        static string Fixed(double value,int dp)
        {
            double k=dp==0?1:dp==1?10:dp==2?100:1000;
            double rounded=Math.Round(value,dp,MidpointRounding.AwayFromZero);
            if(value*k-Math.Floor(value*k)==.5 && value>0)
            {
                // Resolve decimal ties using the exact binary significand.
                long bits=BitConverter.DoubleToInt64Bits(value);
                long mantissa=(bits&0xfffffffffffffL)|(1L<<52);
                int shift=1075-(int)(bits>>52);
                if(shift>0 && shift<=63)
                {
                    ulong product=(ulong)mantissa*(ulong)k;
                    rounded=((product+(1UL<<(shift-1)))>>shift)/k;
                }
            }
            return rounded.ToString("N"+dp,CultureInfo.InvariantCulture);
        }
        public static string Fmt(string unit,double value)
        {
            if(double.IsNaN(value)||double.IsInfinity(value)) return "—";
            double v=Math.Abs(value);
            string sign=value<0?"−":"";
            if(unit=="word") return value.ToString("R",CultureInfo.InvariantCulture);
            if(unit=="heads" && v<1) return Fmt("score",JsRound(value*1000));
            if(unit=="money" && v>=1000)
                return sign+"£"+(v>=1e6?Fixed(v/1e6,v<1e7?1:0)+"M":Fixed(v/1000,v<1e4?1:0)+"k");
            if(unit=="heads" && v>=1000) return sign+Fixed(v/1000,v>=10000?1:2)+"M";
            int dp=unit switch { "pct"=>v*100<10?1:0, "money"=>v<10?2:0, "heads"=>v<10?1:0,
                "permille"=>1,"weeks"=>0,"score"=>0,"ratio"=>2,_=>v<10 && v!=Math.Truncate(v)?2:0 };
            string text=Fixed(unit=="pct"?v*100:v,dp);
            if(!Nonzero(text))
            {
                if(unit=="pct") return "0%";
                if(unit!="money" && unit!="ratio" && dp==2 && value>=.0005) return "<0.01";
                sign="";
            }
            return sign+(unit=="money"?"£":"")+text+(unit switch {
                "pct"=>"%","permille"=>"‰","weeks"=>" wk","heads"=>"k",_=>"" });
        }
    }
}
#endif
