# NativeProduction.cs (no-act)

- C# file: `Unity/Assets/Simulation/Native/NativeProduction.cs`
- JavaScript reference: `core/production.js`
- Model: claude-opus-5-5 (high effort); 30055 tokens in, 2673 out, about $0.17
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

None in this file. I found no safe improvement here that is worth making.

- **What this method does.** `NativeProduction.Run` only coordinates. It does a fixed number of steps each week: one `state["week"]` lookup, one `state["buildings"]` count, a possible single `double[]` allocation, one annotation swap and one `ProductionPlan` construction. Nothing in it scales with buildings, goods or states, so no complexity, layout or allocation gain is possible inside it.
- **Micro-edits I rejected:**
  - Caching `w.LiveAccounts` in a local. It is read before and after `ProductionPlan.ResetAccounts` and the `ProductionPlan` constructor. If it is a computed property, caching could change behaviour.
  - Skipping `RemoveAnnotations` when no annotation exists. The saving is negligible, around 0.01% (unmeasured).
  - Fusing the `Carting` length check. Also negligible.
- **Where the real cost is.** The heavy work is in `Harvest.Run`, `ServiceBases.Initialize`, the `ProductionPlan` constructor and `ProductionPlan.Plan`. Those hold the JS `prep` index, `postingFactor`, `inputFactor` and `useInputs`. Large gains need edits there (see Risks).

## 2. Risks

There are no risks from this file, because it is unchanged. These are larger changes that need edits in other files. They are not done here, and every speed-up figure is an unmeasured estimate.

- **`ProductionPlan` constructor: build the per-state sell/buy index once.** JS `prep` builds the per-state × item posting lists once per week. If the C# version rebuilds them from JArray/JToken building records or with string keys, switch to dense `int` ids:
  - typed arrays of recipe index, state and capacity, read once from `state["buildings"]` into structs;
  - lazily allocated `int[]` posting lists, as JS does with `??= []`.
  - Expected: 5–20× on the plan stage (unmeasured).
  - Needs: `ProductionPlan.cs`, and possibly `Recipes.cs` (integer item refs instead of `{kind, idx}` objects).
- **`ProductionPlan.Plan`: stop scanning outputs and re-resolving recipes per call.**
  - Replace per-building `JObject` acct writes (`made`, `sold`, `revenue`, …) with a struct-of-arrays account buffer, flushed to JSON only when saving or when the annotation is read.
  - Cache `mainOutput(r)` and the output slot for good `g` per recipe. JS calls `r.outputs.find` on every post.
  - Expected: 2–5× (unmeasured).
  - Needs: `ProductionPlan.cs` and whatever reads `acct` from the JSON state, such as clearing and settle. The serialized format must still be written identically.
- **`Harvest.Run` / `ServiceBases.Initialize`.** Same JToken-to-array treatment.
  - Expected: 2–10× on those stages (unmeasured).
  - Needs: those files.
- **Carting buffer reuse (an observation, not a change).** When `w.ClearingBuffers` is non-null and its length matches, the existing `Carting` array is reused without being cleared here. JS makes a fresh `Float64Array` every week in `beginWeek`/`prep`. This matches JS only if `ProductionPlan` (or clearing) zeroes it. I could not check that from this file. If it does not, adding `Array.Clear(buffers.Carting, 0, count)` would be a behaviour fix, not an optimisation, so I left it out.

## 3. Optimised file (unchanged)

```csharp
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeProduction
    {
        public static void Run(NativeWorld w, JArray reasons, JObject scratch)
        {
            var tables = NativeData.Tables(w.Data);
            var state = w.State;
            if (Scalar.Integer(state["week"]) == 0) ServiceBases.Initialize(state, tables, w.Column);
            Harvest.Run(state, w.Random, tables, reasons, w);
            if(!w.LiveAccounts)ProductionPlan.ResetAccounts(state);
            var buffers=w.ClearingBuffers;
            int count=((JArray)state["buildings"]).Count;
            if(buffers!=null && buffers.Carting?.Length!=count) buffers.Carting=new double[count];
            var plan = new ProductionPlan(tables, state, Recipes.Shared(tables),
                sparseServices:true, carting:buffers?.Carting);
            scratch.RemoveAnnotations<ProductionPlan>();
            scratch.AddAnnotation(plan);
            // Only standalone parity readers require the legacy column marker.
            if(buffers==null) scratch["carting"] = w.AddColumn(plan.Carting);
            plan.Plan(state,reasons,w.LiveAccounts);
        }
    }
}
```