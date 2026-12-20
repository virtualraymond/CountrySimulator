# BuildingViews.cs (act)

- C# file: `Unity/Assets/Simulation/Native/BuildingViews.cs`
- JavaScript reference: `ui/screens/building.js`
- Model: claude-opus-5-5 (high effort); 34675 tokens in, 3949 out, about $0.22
- Prompt: extreme performance, ranked by estimated speedup
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

The C# here is a thin JSON-access layer: `Funding`/`Plan` read the fiscal queue and nation columns from `JToken` state. The big structural win would be keeping the fiscal queue and nation columns as typed arrays instead of `JToken`. That needs changes in `NativeWorld` and in the code that writes the queue, so it is listed under Risks and not done here. Inside this file, the safe gains all come from the queue scan in `Funding`.

1. **Hot-path restructuring: hoist `w.Data["states"]["rows"]` out of the queue loop.** It was resolved through three dictionary/indexer lookups for every matching queue entry. It is now resolved once, lazily, on the first match. If nothing matches, it is never touched, exactly as before. Expected speedup: about 1.5–2.5× for the per-match cost of the loop (unmeasured).
2. **Allocations: replace `foreach` over the `JArray` with an indexed `for`.** This removes the boxed `IEnumerator<JToken>` allocation per call. The missing-queue fallback also no longer allocates a throwaway `new JArray()`. Expected speedup: about 1.1–1.3× on the loop and fewer GC allocations per call (unmeasured).
3. **Data layout: use the typed `JArray` `int` indexer for `rows[...]` when `rows` is a `JArray`.** This avoids boxing the state index into `object` and the key type test. Non-`JArray` tokens fall back to the original generic indexer, so exception behaviour is the same. Expected speedup: about 1.05–1.1× per match (unmeasured).
4. **Allocations/cleanup: drop the unused `System.Linq` import.** No runtime effect; it just keeps LINQ out of this file. Expected speedup: none (unmeasured).

The order of evaluation in `Funding` is unchanged, so any exceptions are raised in the same order and the returned `JObject` has the same property order:
- queue loop,
- then `forced`,
- then `week`,
- then `publicSpending`,
- then `treasury`/`keep`/`spendMonth`.

Tokens that already have a parent (`type`, `size`, `leg`, `week`, `id`) are still assigned the same way, so Newtonsoft clones them as before.

## 2. Risks

- **Changes 1–4:** none. Lookups happen in the same order, with the same casts and the same conversions.
- **Not done (needs other files):** replacing the `JToken` fiscal queue and nation columns with typed arrays or structs in `NativeWorld`/`NativeConstruction`. This would be an order-of-magnitude gain for `Funding`. It would change how other code writes and reads that state, and possibly the saved format.
- **Not done (needs other files):** caching `w.State["states"]["nation"]` in `Nation`. This needs an invalidation hook from whatever replaces `w.State`.

## 3. Optimised file

```csharp
using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class BuildingViews
    {
        static double At(NativeWorld w,JToken field,int i,double fallback=0) =>
            field is JObject ? NativeWorld.NumberAt(w.Column(field), i) : fallback;
        static bool Flag(JToken b,string key) => (bool?)b?[key] ?? false;
        static bool Has(JToken v) => v!=null && v.Type!=JTokenType.Null;
        static bool Fixed(string type) => type=="trade_centre" || type=="school";
        static int Nation(NativeWorld w,int s) => (int)At(w,w.State["states"]["nation"],s);
        static string Slot(string type)=>type switch {
            "farm" or "opiump" or "orchard" or "cottonp" or "sugarp" or "tobaccop" or "teap" or
            "coffeep" or "silkp" or "vineyard" or "stock"=>"arable",
            "timbercamp"=>"forest","fishery"=>"fish",_=>null
        };

        public static double Room(NativeWorld w,int s,string type) => NativeConstruction.OrderRoom(w,s,type);

        static JObject Funding(NativeWorld w,int n)
        {
            var s=w.State;
            var f=s["fiscal"] as JObject;
            var nat=s["nations"];
            var queue=new JArray();
            var src=f?["queue"] as JArray;
            if(src!=null)
            {
                JToken rows=null;
                JArray rowsArr=null;
                bool rowsResolved=false;
                int count=src.Count;
                for(int k=0;k<count;k++)
                {
                    var q=src[k];
                    if((int)q["nation"]!=n) continue;
                    if(!rowsResolved)
                    {
                        // same lookup chain (and same failure point) as the original, done once
                        rows=w.Data["states"]["rows"];
                        rowsArr=rows as JArray;
                        rowsResolved=true;
                    }
                    int si=(int)q["state"];
                    var row=rowsArr!=null ? rowsArr[si] : rows[si];
                    queue.Add(new JObject { ["state"]=row["id"],
                        ["type"]=q["type"],["size"]=q["size"],["leg"]=q["leg"],["week"]=q["week"] });
                }
            }
            bool forced=At(w,f?["forced"],n)!=0;
            int weeks=new GameDate((int)s["week"]).Month%3==2?5:4;
            double cap=(int)At(w,nat["publicSpending"],n) switch {1=>1.25,2=>1.5,_=>1};
            return new JObject { ["queue"]=queue,["cap"]=f==null?0:forced?.8:cap,["forced"]=forced,
                ["room"]=f==null?0:At(w,nat["treasury"],n)-At(w,f["keep"],n)*At(w,f["spendMonth"],n)/weeks };
        }

        public static JObject Plan(NativeWorld w,int n,string type,int size=1)
        {
            var result=Funding(w,n);
            if(type!=null) CompletePlan(w,n,type,size,result,null);
            return result;
        }
    }
}
```