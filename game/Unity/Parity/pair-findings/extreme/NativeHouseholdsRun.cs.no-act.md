# NativeHouseholdsRun.cs (no-act)

- C# file: `Unity/Assets/Simulation/Native/NativeHouseholdsRun.cs`
- JavaScript reference: `core/households.js`
- Model: claude-opus-5-5 (high effort); 21875 tokens in, 1444 out, about $0.12
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

No safe improvement with meaningful gain exists in this file.

- `Run` does a fixed amount of work per weekly tick:
  - one `JObject` lookup (`w.State["week"]`),
  - one `Scalar.Integer` conversion,
  - one `GameDate` construction,
  - four calls into other files.
- That costs nanoseconds per week. Any change here would save under 0.01% of the stage's runtime (unmeasured).
- The real cost is inside the callees, which live in other files:
  - `AfterMarket` and `PlanServants` (other `NativeHouseholds` partial files),
  - `NativeWages.Records`,
  - `NativePopulation.Weekly`.

  None of them can be changed from this file.
- Removing the unused `using System.Linq;` has no runtime effect, so I left it alone.
- The call order must stay exactly as it is:
  - `monthEnd` is read before `AfterMarket`.
  - `AfterMarket` must run before `NativeWages.Records`, which runs before `NativePopulation.Weekly`, which runs before `PlanServants`.

  This matches the JavaScript: `afterMarket`, then the wage records, then `popWeekly`, then `planServants`. The callees may also change state that the later calls read.

## Risks

None, because nothing was changed. Larger changes that would need other files:

- **Typed week field:** add a cached `int Week` (and possibly `bool MonthEnd`) on `NativeWorld`, kept in sync wherever `State["week"]` is written. This removes the JToken lookup and conversion. The gain is negligible here, but it would matter if other per-group hot paths also read `State["week"]` (e.g. the `levelPin` week checks in `setBudgets`). Risk: the cached value can drift if some writer bypasses it.
- **The callee files:** the big wins (array layouts, no `JToken` access in per-group loops, reused scratch buffers) belong in the files holding `AfterMarket`, `PlanServants`, `NativeWages` and `NativePopulation`. They need to be reviewed against the JavaScript reference separately.

```csharp
using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using Ledger.Simulation.Markets;

namespace Ledger.Simulation
{
    public static partial class NativeHouseholds
    {
        public static void Run(NativeWorld w, JArray reasons, JObject scratch)
        {
            bool monthEnd = new GameDate(Scalar.Integer(w.State["week"])).MonthEnd;
            AfterMarket(w, scratch, monthEnd);
            NativeWages.Records(w, reasons, scratch, monthEnd);
            NativePopulation.Weekly(w, reasons, scratch);
            PlanServants(w, scratch);
        }

    }
}
```