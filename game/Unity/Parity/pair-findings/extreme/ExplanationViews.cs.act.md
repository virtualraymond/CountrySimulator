# ExplanationViews.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ExplanationViews.cs`
- JavaScript reference: `worker/explain/index.js`
- Model: claude-opus-5-5 (high effort); 5327 tokens in, 8178 out, about $0.18
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

The file is mostly glue code. All of the gains below are constant-factor savings from fewer allocations and fewer dictionary lookups. None of the numbers were measured.

## 1. Changes

1. **`Get`: one `$ta` lookup instead of two** (hot path / repeated work). A non-column `JObject` field used to be probed for `"$ta"` in `Get` and then again inside `At`. Now it is checked once and the row is read directly. Expected: about 1.3–1.6× on `Get` calls that hit `JObject` fields (unmeasured).
2. **`Explain` link filter: LINQ replaced by an indexed loop** (allocations). This removes the `Where`/`Take` iterators, the closure and the enumerator boxing. Like `Take(3)`, the loop stops after the third accepted link, so later links are never cast. Expected: about 2–4× on that step and a few fewer heap objects per call (unmeasured).
3. **`Explain` args: `Skip(1).ToArray()` replaced by `Array.Copy`, or `Array.Empty` when there are no args** (allocations). Same contents. Expected: about 3–5× on that step (unmeasured).
4. **`Nonzero`: `string.Any` lambda replaced by a plain char loop** (allocations / hot path, since `Fmt` runs for every displayed number). Expected: about 3–5× on that check (unmeasured).
5. **`Fixed`: format strings cached** (allocations). `"N"+dp` is read from a static table for dp 0–3; other values still concatenate. Expected: one string allocation saved per formatted number, about 1.1× on `Fmt` (unmeasured).
6. **Integer row keys cached** (allocations). `i.ToString(InvariantCulture)` in `At` and `Get` now reads a lazily filled cache for indices 0–4095, giving identical strings. Expected: one allocation saved per keyed lookup, about 1.1–1.2× on those lookups (unmeasured).
7. **`Building` scan: indexed loop when `buildings` is a `JArray`** (allocations). This avoids the `Children()` enumerator. Other token kinds use the original `foreach`, so their exceptions and empty-scan behaviour are unchanged. First match still wins. Expected: about 1.2–1.5× per scan (unmeasured).

## 2. Risks

None of the changes above should alter any result:
- Exceptions are the same: a null `buildings` still throws a null-reference error, and a non-string link token still fails its `(string)` cast.
- Cloning of parented tokens is the same.
- Iteration order and rounding are the same.

Two larger changes were left out because they would need other files to change:
- **`Building` lookup cache.** A cached id→index dictionary for `Building` would turn its O(n) scan into O(1). It is only safe if `NativeWorld` signals whenever `State["buildings"]` changes.
- **`Column()` result cache.** Caching `Column()` results per marker would avoid repeated column decoding. It needs `NativeWorld` to guarantee that columns stay unchanged between ticks.

## 3. Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Globalization;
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

        static readonly string[] IntKeys=new string[4096];
        static string Key(int i)
        {
            if((uint)i<(uint)IntKeys.Length)
            {
                var s=IntKeys[i];
                if(s==null){ s=i.ToString(CultureInfo.InvariantCulture); IntKeys[i]=s; }
                return s;
            }
            return i.ToString(CultureInfo.InvariantCulture);
        }

        JToken At(JToken field,int i)
        {
            if(i<0) return null;
            if(field is JArray items) return i<items.Count?items[i]:null;
            if(!(field is JObject obj)) return null;
            if(obj["$ta"]==null) return obj[Key(i)];
            var values=world.Column(field);
            return i<values.Length?new JValue(values.GetValue(i)):null;
        }
        double Get(JToken section,string name,int i,double fallback=0)
        {
            if(i<0)return fallback;
            var field=(section as JObject)?[name];
            if(field is JArray list)return InputFills.Read(list,i,fallback);
            if(field is JObject marker)
            {
                if(marker["$ta"]!=null)
                {
                    var values=world.Column(marker);
                    return i<values.Length?NativeWorld.NumberAt(values,i):fallback;
                }
                return (double?)marker[Key(i)]??fallback;
            }
            return fallback;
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
            var buildings=w["buildings"];
            if(buildings is JArray arr)
            {
                for(int k=0;k<arr.Count;k++)
                    if((string)arr[k]["id"]==key) return k;
            }
            else
            {
                i=0;
                foreach(var building in buildings)
                {
                    if((string)building["id"]==key) return i;
                    i++;
                }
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
            string[] args;
            if(split.Length>1)
            {
                args=new string[split.Length-1];
                Array.Copy(split,1,args,0,args.Length);
            }
            else args=Array.Empty<string>();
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
            var source=entry["links"] as JArray;
            var links=new JArray();
            if(source!=null)
            {
                int taken=0;
                for(int k=0;k<source.Count && taken<3;k++)
                {
                    var x=source[k];
                    if(!string.IsNullOrEmpty((string)x)) { links.Add(x); taken++; }
                }
            }
            entry["links"]=links;
            return entry;
        }

        static double JsRound(double value) => value-Math.Floor(value)>=.5?Math.Floor(value)+1:Math.Floor(value);
        static bool Nonzero(string text)
        {
            for(int k=0;k<text.Length;k++)
            {
                char c=text[k];
                if(c>='1' && c<='9') return true;
            }
            return false;
        }
        static readonly string[] NFormats={ "N0","N1","N2","N3" };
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
            string format=(uint)dp<(uint)NFormats.Length?NFormats[dp]:"N"+dp;
            return rounded.ToString(format,CultureInfo.InvariantCulture);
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
```