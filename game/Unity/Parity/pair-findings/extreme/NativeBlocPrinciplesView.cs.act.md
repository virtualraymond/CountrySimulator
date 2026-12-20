# NativeBlocPrinciplesView.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeBlocPrinciplesView.cs`
- JavaScript reference: `worker/blocview.js`
- Model: claude-opus-5-5 (high effort); 6957 tokens in, 14754 out, about $0.32
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

1. **Changes**

1. **Caching and data layout: per-group cache of the static `levels` subtree.** The per-level effects and "none" lists depend only on `politicsConstants.PRINCIPLES`, not on world or bloc state. The old code rebuilt them on every call: string-keyed lookups into `EFFECTS`, `Scalar.Text`/`Scalar.Real`, and `EffectText` formatting with `Math.Floor`, `ToString("0.#")` and string concatenation. Each group's subtree is now built once, keyed by reference on the `PRINCIPLES` token and checked against the same group token and `EFFECTS` token. Later calls return a `DeepClone`, so callers still get a fresh, mutable tree with identical tokens. A subtree is cached only after it builds without error, and the first build happens at the same point in the loop, so the order of exceptions is unchanged. Estimated gain: about 3–5× on the levels portion; overall about 1.3–2×, depending on how much time `Check` takes (unmeasured).
2. **Algorithmic complexity and allocations: removed the repeated `groups.Properties()` enumeration.** The old code re-enumerated the groups for every held group, through a LINQ `Where` with a capturing lambda. The group properties are now copied into a `JProperty[]` once, and the inner scan is a plain indexed loop. Removing the lambdas also turns the closure used by the local functions into a stack struct, so the per-call closure object, delegate and enumerators are no longer allocated. Estimated gain: about 1.05–1.1× (unmeasured).
3. **Allocations: removed the LINQ `Where`/`Select` used to build "none".** It is now a manual loop with the same element order and the same `Scalar.Integer(x[0])` evaluation on every element. It also throws the same `ArgumentNullException("source")` when `none` is missing. This mainly matters on a cache miss. Estimated gain: small (unmeasured).
4. **Hot-path hoisting: `rules["EFFECTS"]` is looked up once instead of once per effect.** Estimated gain: small (unmeasured).

Kept unchanged on purpose:
- Every `Check` call, `Level` lookup, `Week`/`Wait`, `led["free"]` and `Weight` evaluation still happens in the original order and number. They were not memoised because `Check` sits between them, and the gain would be negligible.

2. **Risks**

- **Template cache (change 1):** if code mutates the contents of `politicsConstants.PRINCIPLES` in place after the first call, the cached output would be stale. This covers editing an effect's label, fmt or value, or a group's `levels` or `none` in place. Replacing the `PRINCIPLES`, `EFFECTS` or individual group tokens is detected and triggers a rebuild. The constants table is static game data, so this should not happen in practice.

3. **Optimised file**

```csharp
using System;
using System.Globalization;
using System.Runtime.CompilerServices;
using System.Threading;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeBlocs
    {
        // Immutable per-group template of the static "levels" subtree (effects + none), published once built successfully.
        sealed class PrincipleLevelsSlot
        {
            public readonly JToken Group;
            public readonly JToken Effects;
            public readonly JArray Blocks;
            public PrincipleLevelsSlot(JToken group,JToken effects,JArray blocks){Group=group;Effects=effects;Blocks=blocks;}
        }
        sealed class PrincipleLevelsCache
        {
            public readonly PrincipleLevelsSlot[] Slots;
            PrincipleLevelsCache(int count){Slots=new PrincipleLevelsSlot[count<0?0:count];}
            public static PrincipleLevelsCache Create(JToken rules)=>new PrincipleLevelsCache((rules["GROUPS"] as JObject)?.Count??0);
        }
        static readonly ConditionalWeakTable<JToken,PrincipleLevelsCache> principleLevelsCaches=new ConditionalWeakTable<JToken,PrincipleLevelsCache>();
        static readonly ConditionalWeakTable<JToken,PrincipleLevelsCache>.CreateValueCallback principleLevelsCreate=PrincipleLevelsCache.Create;

        static string EffectText(string format,double value)
        {
            if(format=="flag") return "yes";
            double amount=Math.Floor((format=="add"?10:1000)*value+.5)/10;
            string sign=amount<0?"-":amount>0||format=="add"?"+":"";
            return sign+Math.Abs(amount).ToString("0.#",CultureInfo.InvariantCulture)+(format=="add"?"":"%");
        }

        static JArray BuildPrincipleLevels(JToken group,JToken effectsTable)
        {
            var blocks=new JArray();
            foreach(JObject block in group["levels"])
            {
                int level=blocks.Count+1;
                var effects=new JArray();
                foreach(var p in block.Properties())
                {
                    var entry=effectsTable[p.Name];
                    effects.Add(new JObject{["key"]=p.Name,["label"]=entry["label"],["v3"]=entry["v3"],["value"]=p.Value,
                        ["text"]=EffectText(Scalar.Text(entry["fmt"]),Scalar.Real(p.Value))});
                }
                var noneSource=group["none"];
                if(noneSource==null) throw new ArgumentNullException("source");
                var none=new JArray();
                foreach(var x in noneSource)
                    if(Scalar.Integer(x[0])==level) none.Add(new JObject{["v3"]=x[1],["why"]=x[2]});
                blocks.Add(new JObject{["level"]=level,["effects"]=effects,["none"]=none});
            }
            return blocks;
        }

        static JArray PrincipleLevels(PrincipleLevelsCache cache,int index,JToken group,JToken effectsTable)
        {
            var slots=cache.Slots;
            bool inRange=(uint)index<(uint)slots.Length;
            if(inRange)
            {
                var slot=Volatile.Read(ref slots[index]);
                if(slot!=null&&ReferenceEquals(slot.Group,group)&&ReferenceEquals(slot.Effects,effectsTable))
                    return (JArray)slot.Blocks.DeepClone();
            }
            var built=BuildPrincipleLevels(group,effectsTable);
            if(inRange) Volatile.Write(ref slots[index],new PrincipleLevelsSlot(group,effectsTable,(JArray)built.DeepClone()));
            return built;
        }

        static JObject PrinciplesView(NativeWorld w,int me,JObject led,GameTables tables)
        {
            var rules=w.Data["politicsConstants"]["PRINCIPLES"];
            var groups=(JObject)rules["GROUPS"];
            var levels=led?["principles"] as JObject??new JObject();
            int Level(string id)=>Scalar.OptionalInteger(levels[id])??0;
            int Wait(JToken week)=>Math.Max(0,13-(Week(w)-(Scalar.OptionalInteger(week)??-1000000000)));
            string Code(bool adopt,string group,string into=null)=>Check(w,adopt?"adoptPrinciple":"changePrinciple",me,-1,
                into==null?new JObject{["group"]=group}:new JObject{["group"]=group,["into"]=into},tables);

            int count=groups.Count;
            var props=new JProperty[count];
            int filled=0;
            foreach(var pr in groups.Properties()) props[filled++]=pr;
            var effectsTable=rules["EFFECTS"];
            var cache=principleLevelsCaches.GetValue(rules,principleLevelsCreate);

            var result=new JArray();
            for(int gi=0;gi<filled;gi++)
            {
                var property=props[gi];
                string id=property.Name;
                var group=property.Value;
                int held=Level(id);
                JObject change=null;
                if(led!=null&&held>0)
                {
                    var into=new JArray();
                    for(int oi=0;oi<filled;oi++)
                    {
                        var other=props[oi];
                        if(Level(other.Name)!=0) continue;
                        into.Add(new JObject{["id"]=other.Name,["name"]=other.Value["name"],["code"]=Code(false,id,other.Name)});
                    }
                    change=new JObject{["remove"]=Code(false,id),["weeksLeft"]=Wait(led["groupWeek"]?[id]),["into"]=into};
                }
                var blocks=PrincipleLevels(cache,gi,group,effectsTable);
                result.Add(new JObject{["id"]=id,["name"]=group["name"],["v3"]=group["v3"],["level"]=held,
                    ["weight"]=led==null?(double?)null:held>0?1000:Math.Floor(Weight(w,me,levels,id)+.5),
                    ["adopt"]=led==null?null:new JObject{["code"]=Code(true,id),["cost"]=held==0&&Scalar.OptionalInteger(led["free"])>0?0:1},
                    ["change"]=change,["levels"]=blocks});
            }
            return new JObject{["max"]=4,["cost"]=1,["cooldown"]=13,["top"]=3,["mandates"]=led?["mandates"]??0,["free"]=led?["free"]??0,
                ["weeksLeft"]=led==null?0:Wait(led["principleWeek"]),["groups"]=result};
        }
    }
}
```