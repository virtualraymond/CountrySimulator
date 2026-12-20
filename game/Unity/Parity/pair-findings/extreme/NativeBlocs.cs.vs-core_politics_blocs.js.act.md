# NativeBlocs.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeBlocs.cs`
- JavaScript reference: `core/politics/blocs.js`
- Model: claude-opus-5-5 (high effort); 19704 tokens in, 14893 out, about $0.38
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Bloc effects lookup table (`Effect`, `Fx`, `DepMult`)** — area: data layout. The `Effects` JSON is converted once into `Dictionary<string, Dictionary<string,double>[]>`. The values are produced by the same `Scalar.OptionalReal(...) ?? 0` call, so they are identical. Each principle used to walk JObject → JArray → JObject and convert a JValue; now it is two ordinal dictionary lookups. `Scalar.Integer` on the level is called once instead of twice. Estimated 5–15× on `Fx`/`DepMult` (unmeasured).
2. **LINQ removed from `Led`, `Member`, `SameBloc`** — area: allocations / hot path. `OfType`, `FirstOrDefault`, the lambda closure and `Contains` are replaced by plain loops with early exit. The same `Values<int>()` conversion is still used, and matches are found in the same order. These run per nation pair in tariff and union checks. Estimated 2–4× (unmeasured).
3. **Trade-book loop in `Dependency`** — area: hot-path restructuring. The `year?[…] ?? 0` null and nullable handling is lifted out of the n²·goods inner loop. Each row is summed into a local with the same left-to-right order starting from +0, so results are bit-identical. The `from` array is allocated once instead of once per nation, and the index arithmetic is hoisted. Estimated 1.5–3× on that loop (unmeasured).
4. **Nation column hoisted in the `Dependency` buildings loop** — area: hoisting invariant work. `w.State["states"]["nation"]` and `w.Column(...)` used to be resolved for every building. They are now resolved lazily, on the first non-closed building, in the same evaluation order as before, so any errors fire at the same point. The local closure is replaced by a static helper with the same argument evaluation order. Estimated 1.3–2× on that pass (unmeasured).
5. **`ResistanceLaws` resolves the law column once** — area: hoisting. It previously did four `State` lookups and four `Column` calls; it now does one of each. The integer expression is unchanged. Estimated 3–4× for that call (unmeasured).

## Risks

- **Change 1:** a `null` key falls back to the original JSON path, so it still throws the same exception. This assumes `Scalar.OptionalReal(null)` returns `null`, which the original `?? 0` usage implies.
- **Changes 4 and 5:** these assume `NativeWorld.Column(...)` is side-effect free for an unchanged state, so calling it once instead of N times returns the same column. Nothing in this file mutates state between those calls.
- **Change 4:** the declaration `false ? w.Column((JToken)null) : default` is only a type-inference trick and is never executed. It compiles whatever type `Column` returns.
- Bigger gains not attempted:
  - A per-week cache of `Active` and union membership would need invalidation hooks in the code that changes blocs, which lives in other files.
  - Replacing string effect keys with enum or ids would change the public `Fx` signature.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeBlocs
    {
        // Levels in core/politics/consts.js, in browser tie-break order.
        static readonly JObject Effects = JObject.Parse(@"{""food_standardization"":[{""agri"":0.1},{""agri"":0.1,""mortality"":-0.1},{""agri"":0.1,""mortality"":-0.1}],""internal_trade"":[{""port"":0.05,""infra"":0.1},{""port"":0.1,""infra"":0.1,""company"":0.05},{""port"":0.1,""infra"":0.1,""company"":0.05,""portCost"":-0.25}],""external_trade"":[{""tradeCap"":0.25,""tradeAdv"":0.25},{""tradeCap"":0.25,""tradeAdv"":0.25},{""tradeCap"":0.25,""tradeAdv"":0.25}],""market_unification"":[{""infra"":0.1,""noEmbargo"":1},{""infra"":0.1,""noEmbargo"":1},{""infra"":0.1,""noEmbargo"":1}],""foreign_investment"":[{""depMult"":0.5},{""depMult"":0.5,""natNonMember"":-0.5},{""depMult"":0.5,""natNonMember"":-0.5,""investLower"":1}],""transport"":[{""infra"":0.1},{""infra"":0.1,""port"":0.2},{""infra"":0.1,""port"":0.2,""eosCap"":10}],""construction"":[{""carrierCost"":-0.25},{""carrierCost"":-0.25,""buildSpeed"":0.1},{""carrierCost"":-0.25,""buildSpeed"":0.1}],""advanced_research"":[{""schoolsCost"":-0.1,""instSpeed"":0.25,""noSchools"":1,""imposeEdu"":1,""spread"":0.05},{""schoolsCost"":-0.25,""instSpeed"":0.4,""noSchools"":1,""imposeEdu"":1,""spread"":0.05,""aheadPerSchool"":-0.05},{""schoolsCost"":-0.5,""instSpeed"":0.5,""noSchools"":1,""imposeEdu"":1,""spread"":0.05,""aheadPerSchool"":-0.05,""innovCap"":5}],""freedom_of_movement"":[{""quota"":0.25},{""quota"":0.25,""attract"":0.5},{""quota"":0.25,""attract"":0.5,""wide"":1}]}");
        static readonly JObject Weights = JObject.Parse(@"{""UPGRADE"":1000,""food_standardization"":{""base"":100,""gov"":[4,3],""govAdd"":100},""internal_trade"":{""base"":200,""tariffStep"":2,""planned"":true,""lawAdd"":100,""halfWith"":""external_trade""},""external_trade"":{""base"":100,""tariffStep"":0,""lawAdd"":100,""halfWith"":""internal_trade""},""market_unification"":{""base"":200},""foreign_investment"":{""base"":100,""gov"":[0,1],""govAdd"":100},""transport"":{""base"":100,""gov"":[0],""govAdd"":100},""construction"":{""base"":100,""gov"":[0],""govAdd"":100},""advanced_research"":{""base"":100,""gov"":[5],""govAdd"":100},""freedom_of_movement"":{""base"":100,""gov"":[5],""govAdd"":100,""halfIfImmigrationStep"":1}}");

        // Effects flattened once: group -> level index -> key -> value (same Scalar.OptionalReal conversion as the JSON path).
        static readonly Dictionary<string, Dictionary<string, double>[]> EffectTable = BuildEffectTable();

        static Dictionary<string, Dictionary<string, double>[]> BuildEffectTable()
        {
            var table = new Dictionary<string, Dictionary<string, double>[]>(StringComparer.Ordinal);
            foreach (var group in Effects.Properties())
            {
                var arr = (JArray)group.Value;
                var levels = new Dictionary<string, double>[arr.Count];
                for (int i = 0; i < arr.Count; i++)
                {
                    var d = new Dictionary<string, double>(StringComparer.Ordinal);
                    foreach (var e in ((JObject)arr[i]).Properties()) d[e.Name] = Scalar.OptionalReal(e.Value) ?? 0;
                    levels[i] = d;
                }
                table[group.Name] = levels;
            }
            return table;
        }

        static int Size(NativeWorld w) => Scalar.Integer(w.State["dims"]["nNations"]);
        static int At(NativeWorld w,JToken marker,int i) => NativeWorld.IntegerAt(w.Column(marker), i);
        static int Law(NativeWorld w,int n,int lg) => At(w,w.State["politics"]["law"],n*21+lg);

        static bool ContainsInt(JToken members,int n)
        {
            foreach (var v in members.Values<int>()) if (v == n) return true;
            return false;
        }

        static JObject Led(NativeWorld w,int n)
        {
            if (!(w.State["diplo"]?["blocs"] is JArray blocs)) return null;
            foreach (var t in blocs)
                if (t is JObject b && Scalar.Integer(b["leader"]) == n) return b;
            return null;
        }

        static JObject Member(NativeWorld w,int n)
        {
            if (!(w.State["diplo"]?["blocs"] is JArray blocs)) return null;
            foreach (var t in blocs)
                if (t is JObject b && ContainsInt(b["members"], n)) return b;
            return null;
        }

        static JObject Active(NativeWorld w,int n)
        {
            if (!(w.State["diplo"]?["union"] is JObject union) || n<0 || n>=Size(w)) return null;
            int leader=At(w,union,n);
            return leader<0 ? null : Led(w,leader);
        }

        public static bool SameBloc(NativeWorld w,int n,int m)
        {
            var bloc = Active(w, n);
            if (bloc == null) return false;
            return ContainsInt(bloc["members"], m);
        }

        static double Effect(JObject b,string key)
        {
            double sum=0;
            if (b?["principles"] is JObject p)
            {
                if (key == null)
                {
                    // Original path (keeps its exception behaviour for a null key).
                    foreach(var group in p.Properties())
                        if (Scalar.Integer(group.Value)>0) sum+=Scalar.OptionalReal(Effects[group.Name]?[Math.Min(3,Scalar.Integer(group.Value))-1]?[key])??0;
                    return sum;
                }
                foreach(var group in p.Properties())
                {
                    int level = Scalar.Integer(group.Value);
                    if (level > 0)
                    {
                        double v = 0;
                        if (EffectTable.TryGetValue(group.Name, out var levels) && levels[Math.Min(3, level) - 1].TryGetValue(key, out var found)) v = found;
                        sum += v;
                    }
                }
            }
            return sum;
        }
        public static double Fx(NativeWorld w,int n,string key) => Effect(Active(w,n),key);
        public static double DepMult(JObject bloc) => Effect(bloc,"depMult");
        public static double ResistanceLaws(NativeWorld w,int n)
        {
            var marker = w.State["politics"]?["law"];
            if(marker==null) return 0;
            var law = w.Column(marker);
            int b = n*21;
            int economy=NativeWorld.IntegerAt(law,b);
            return .25*((economy==0||economy==3?1:0)+NativeWorld.IntegerAt(law,b+1)-1+1-NativeWorld.IntegerAt(law,b+8)+2-NativeWorld.IntegerAt(law,b+10));
        }

        sealed class Dependence { public int Week; public double[] Values; }

        static void Account(double[] total,double[] held,int count,int t,int type,int owner,double book,bool bank)
        {
            if(!bank && type==4) return;
            total[t]+=book;
            if(!bank && owner>=0 && owner<count && owner!=t) held[t*count+owner]+=book;
        }

        public static double[] Dependency(NativeWorld w)
        {
            int week=Scalar.Integer(w.State["week"]);
            var cache=w.State.Annotation<Dependence>();
            if(cache?.Week==week) return cache.Values;
            int count=Size(w),goods=Scalar.Integer(w.State["dims"]["nGoods"]);
            var held=new double[count*count];
            var total=new double[count];
            var nation = false ? w.Column((JToken)null) : default;   // type only; resolved lazily below
            bool haveNation=false;
            foreach(var b in w.State["buildings"])
            {
                if((Scalar.OptionalFlag(b["closed"]))==true) continue;
                JToken marker = haveNation ? null : w.State["states"]["nation"];
                int state = Scalar.Integer(b["state"]);
                if(!haveNation){ nation=w.Column(marker); haveNation=true; }
                int t=NativeWorld.IntegerAt(nation,state);
                if(t<0) continue;
                if(b["shares"] is JArray shares && shares.Count>1)
                    foreach(var s in shares) Account(total,held,count,t,Scalar.OptionalInteger(s["type"])??3,Scalar.OptionalInteger(s["id"])??-1,Scalar.OptionalReal(s["book"])??0,Scalar.OptionalInteger(s["heldBy"])!=null);
                else Account(total,held,count,t,Scalar.OptionalInteger(b["ownerType"])??3,Scalar.OptionalInteger(b["ownerNation"])??t,Scalar.OptionalReal(b["book"])??0,Scalar.OptionalFlag(b["bankHeld"])==true && Scalar.OptionalInteger(b["heldBy"])!=null);
            }
            var year=w.State["trade"]?["book"]?["year"] is JObject y?w.Column<double>(y):null;
            var from=new double[count];
            for(int t=0;t<count;t++)
            {
                double all=0;
                int row=t*count;
                if(year!=null)
                {
                    for(int m=0;m<count;m++)
                    {
                        if(m==t){ from[m]=0; continue; }
                        double v=0;
                        int baseIdx=(row+m)*goods;
                        for(int g=0;g<goods;g++) v+=year[baseIdx+g];
                        from[m]=v;
                        all+=v;
                    }
                }
                // year == null: from stays all zero and all stays 0, exactly as summing zeros.
                double tot=total[t];
                for(int m=0;m<count;m++)
                {
                    int i=row+m;
                    held[i]=Math.Min(5,5*((tot>0?held[i]/tot:0)+(all>0?from[m]/all:0)));
                }
            }
            w.State.RemoveAnnotations<Dependence>();
            w.State.AddAnnotation(new Dependence{Week=week,Values=held});
            return held;
        }
    }
}
```