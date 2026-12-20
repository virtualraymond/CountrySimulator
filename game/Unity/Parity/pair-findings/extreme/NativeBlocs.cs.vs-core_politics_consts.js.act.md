# NativeBlocs.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeBlocs.cs`
- JavaScript reference: `core/politics/consts.js`
- Model: claude-opus-5-5 (high effort); 18724 tokens in, 18226 out, about $0.44
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked by expected gain, largest first. All speedups are estimates and unmeasured.

1. **Data layout: `Effect` (used by `Fx` and `DepMult`).** The `Effects` table is now read once at type load into flat arrays: group name → `double[level][keyIndex]`, plus one dictionary that maps each effect key to its index. Each held principle now costs one dictionary lookup and one array read. Before, it cost a `JObject` lookup, a `JArray` index, another `JObject` lookup and an `OptionalReal` conversion. The key is looked up at most once per call. `Scalar.Integer(group.Value)` is now called once per group instead of twice. The table values come from `Scalar.OptionalReal` on the same parsed JSON, and missing keys add 0 exactly as before, so the doubles and the summation order are unchanged. **Estimated 3–8× on `Effect`.**
2. **Hot-path hoisting: `Dependency` building pass.** Before, `At(w, w.State["states"]["nation"], …)` resolved the marker and called `w.Column(marker)` for every building. Now the marker is read and the column fetched once, lazily, at the same point the first building reached them before. The order "marker → `Integer(b["state"])` → `Column`" is kept, so the exception behaviour stays the same. **Estimated 1.5–3× on the building loop.**
3. **Allocations: `Led`, `Member`, `SameBloc`.** The LINQ calls (`OfType`, `FirstOrDefault`, `Contains`) and their closures, iterators and enumerator allocations are replaced by an indexed `JArray` loop and a plain loop over the same `Values<int>()` conversion. Short-circuit order and exceptions are the same. **Estimated 1.3–2× per bloc lookup, and these run on every `Fx` call.**
4. **Allocations and hoisting: `Dependency` trade pass.**
   - One `from` buffer is reused instead of allocating `count` arrays.
   - Each row is summed in a local accumulator in the same order (0 + x₀ + x₁ …), so the result is bit-identical.
   - The null `year` case skips the goods loop. Before, it added 0 `goods` times, so the result is the same.
   - The row base index and `total[t]` are hoisted out of the inner loops.
   - **Estimated 1.2–1.5×.**
5. **Hot-path hoisting: `ResistanceLaws`.** The law marker and column are resolved once instead of four times. The read order (law groups 0, 1, 8, 10) is unchanged. **Estimated 2–3× on this function.**
6. **Allocations: the `Account` local function** is now a static method with explicit parameters, avoiding display-struct captures. Argument evaluation order and short-circuiting are unchanged. **Estimated negligible, under 5%.**

## Risks

- **Change 1:** `Scalar.Integer(group.Value)` is now called once per principle instead of twice. This assumes it is a pure conversion, which its name and use suggest.
- **Change 1:** if `key` is null, `Effect` still throws `ArgumentNullException` (parameter "key") at the same point as before, but the exception message text may differ slightly from Json.NET's.
- **Changes 2 and 5:** these assume `NativeWorld.Column(JToken)` is a pure read for an unchanged state. Nothing in either loop mutates the state.
- **Not done (would need other files):** caching `Active`/`Led` results, or `Size(w)`, across calls. This would need invalidation hooks wherever `diplo.blocs`, `diplo.union` or `dims` are mutated.
- **Not done:** reusing the `Dependence` annotation object in place instead of removing and re-adding it. If a cloned state shares the annotation reference, updating it in place could corrupt the other copy's cache, so the original remove-and-add is kept.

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

        // Flattened view of Effects (built from the parsed JSON above, so values are identical): key name -> column index,
        // group name -> [level][column] with 0 where the level has no such key (the original added OptionalReal(null)??0 = 0).
        // Field order matters: EffectKey must be initialised before EffectLevels.
        static readonly Dictionary<string,int> EffectKey = new Dictionary<string,int>(StringComparer.Ordinal);
        static readonly Dictionary<string,double[][]> EffectLevels = BuildEffectLevels();

        static Dictionary<string,double[][]> BuildEffectLevels()
        {
            foreach (var g in Effects.Properties())
                foreach (var lvl in (JArray)g.Value)
                    foreach (var kv in ((JObject)lvl).Properties())
                        if (!EffectKey.ContainsKey(kv.Name)) EffectKey.Add(kv.Name, EffectKey.Count);
            int keys = EffectKey.Count;
            var result = new Dictionary<string,double[][]>(StringComparer.Ordinal);
            foreach (var g in Effects.Properties())
            {
                var arr = (JArray)g.Value;
                var levels = new double[arr.Count][];
                for (int i = 0; i < arr.Count; i++)
                {
                    var row = new double[keys];
                    foreach (var kv in ((JObject)arr[i]).Properties())
                        row[EffectKey[kv.Name]] = Scalar.OptionalReal(kv.Value) ?? 0;
                    levels[i] = row;
                }
                result.Add(g.Name, levels);
            }
            return result;
        }

        static int Size(NativeWorld w) => Scalar.Integer(w.State["dims"]["nNations"]);
        static int At(NativeWorld w,JToken marker,int i) => NativeWorld.IntegerAt(w.Column(marker), i);
        static int Law(NativeWorld w,int n,int lg) => At(w,w.State["politics"]["law"],n*21+lg);

        static bool HasMember(JToken members,int n)
        {
            foreach (var v in members.Values<int>()) if (v == n) return true;
            return false;
        }

        static JObject Led(NativeWorld w,int n)
        {
            if (!(w.State["diplo"]?["blocs"] is JArray blocs)) return null;
            for (int i = 0; i < blocs.Count; i++)
                if (blocs[i] is JObject b && Scalar.Integer(b["leader"]) == n) return b;
            return null;
        }
        static JObject Member(NativeWorld w,int n)
        {
            if (!(w.State["diplo"]?["blocs"] is JArray blocs)) return null;
            for (int i = 0; i < blocs.Count; i++)
                if (blocs[i] is JObject b && HasMember(b["members"], n)) return b;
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
            var b = Active(w,n);
            return b != null && HasMember(b["members"], m);
        }
        static double Effect(JObject b,string key)
        {
            double sum=0;
            if (b?["principles"] is JObject p)
            {
                int k=-1;
                bool resolved=false;
                foreach(var group in p.Properties())
                {
                    int level=Scalar.Integer(group.Value);
                    if (level<=0) continue;
                    double add=0;
                    if (EffectLevels.TryGetValue(group.Name, out var levels))
                    {
                        if (!resolved)
                        {
                            if (!EffectKey.TryGetValue(key, out k)) k=-1;   // null key throws ArgumentNullException here, as the JObject lookup did
                            resolved=true;
                        }
                        if (k>=0) add=levels[Math.Min(3,level)-1][k];
                    }
                    sum+=add;
                }
            }
            return sum;
        }
        public static double Fx(NativeWorld w,int n,string key) => Effect(Active(w,n),key);
        public static double DepMult(JObject bloc) => Effect(bloc,"depMult");
        public static double ResistanceLaws(NativeWorld w,int n)
        {
            var law = w.State["politics"]?["law"];
            if(law==null) return 0;
            var col = w.Column(law);
            int b = n*21;
            int economy=NativeWorld.IntegerAt(col, b+0);
            int l1=NativeWorld.IntegerAt(col, b+1);
            int l8=NativeWorld.IntegerAt(col, b+8);
            int l10=NativeWorld.IntegerAt(col, b+10);
            return .25*((economy==0||economy==3?1:0)+l1-1+1-l8+2-l10);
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

            // states.nation column resolved once, lazily, at the point the first open building needed it.
            JToken nationMarker=null;
            bool haveNation=false;
            var nation = false ? w.Column((JToken)null) : default;   // typed placeholder; never evaluated

            foreach(var b in w.State["buildings"])
            {
                if((Scalar.OptionalFlag(b["closed"]))==true) continue;
                if(!haveNation) nationMarker=w.State["states"]["nation"];
                int stateIndex=Scalar.Integer(b["state"]);
                if(!haveNation){ nation=w.Column(nationMarker); haveNation=true; }
                int t=NativeWorld.IntegerAt(nation, stateIndex);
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
                for(int m=0;m<count;m++)
                {
                    if(m==t){ from[m]=0; continue; }
                    double f=0;
                    if(year!=null)
                    {
                        int baseIdx=(row+m)*goods;
                        for(int g=0;g<goods;g++) f+=year[baseIdx+g];
                    }
                    from[m]=f;
                    all+=f;
                }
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