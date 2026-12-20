# NativeProduction.cs (no-act)

- C# file: `Unity/Assets/Simulation/Native/NativeProduction.cs`
- JavaScript reference: `core/stages/production.js`
- Model: claude-opus-5-5 (high effort); 1574 tokens in, 1775 out, about $0.04
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

No safe improvement with a meaningful gain exists in this file. It is a thin weekly orchestrator. It performs a fixed number of O(1) steps once per week:

- one `week` lookup,
- one `buildings` lookup with `.Count`,
- one conditional array allocation, which only happens when the building count changes,
- one annotation swap,
- one constructor call.

The expensive work is in other files: `Harvest.Run`, `ProductionPlan.ResetAccounts`, the `ProductionPlan` constructor, `Recipes.Shared` and `ProductionPlan.Plan`. The call order matches `core/stages/production.js`: initBases, then harvest, then beginWeek, then plan. That order is a contract and must stay.

I considered one micro-change and rejected it:
- **Moving the `buildings` lookup inside `if (buffers != null)`** (hot-path restructuring; at most one dictionary lookup per week saved, so the gain is effectively 0%, unmeasured).
  - When `buffers == null` and `state["buildings"]` is missing or not a `JArray`, the original throws at this point.
  - The moved version would not throw here.
  - That changes error behaviour, so I left it out.

The file is returned unchanged.

## Risks

None, because nothing changed.

These larger changes would need edits to other files:
- **Reuse one `ProductionPlan` per world across weeks** instead of building a new one every week (allocations; possibly a large constant factor if the constructor builds indexes). This needs `ProductionPlan` to support re-initialisation and incremental updates. It would need parity checks that no stale per-week state leaks between weeks.
- **Replace the `JObject`/`JArray` state with typed arrays** for buildings, accounts and recipes inside `Harvest`, `ProductionPlan` and `Recipes` (data layout; likely an order-of-magnitude gain in those stages). This needs the saved format to be produced by a separate serializer so the serialized output stays identical.
- **Skip `w.AddColumn(plan.Carting)` for standalone runs.** This would change the `scratch["carting"]` output that legacy parity readers depend on, so it is not allowed without changing those readers.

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