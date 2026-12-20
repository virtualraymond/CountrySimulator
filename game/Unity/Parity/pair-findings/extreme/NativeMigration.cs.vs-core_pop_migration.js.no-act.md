# NativeMigration.cs (no-act)

- C# file: `Unity/Assets/Simulation/Native/NativeMigration.cs`
- JavaScript reference: `core/pop/migration.js`
- Model: claude-opus-5-5 (high effort); 9985 tokens in, 2127 out, about $0.08
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

No safe improvement exists in this file. It is returned unchanged below.

`NativeMigration.Run` only coordinates the stage. Its own work per monthly call is:

- **JSON access:** about two `JToken` reads (`tables["states"].Count` and the `overseas` switch). These run once per call, not in a loop, so turning them into arrays or cached fields would save nanoseconds. Expected gain: about 0% (unmeasured).
- **Allocations:** one `double[S]` array, one closure object and two delegates. The array cannot be pooled or reused: `w.AddColumn(used)` registers it in the world and `scratch["popBerthUsed"]`, so a reused buffer could alias data that is read later or saved. The delegates are required by the existing `ApplyLimits` signature, which lives in another file. Turning them into static or cached delegates would need a state-passing overload there. Expected gain: below 0.1% (unmeasured).
- **Loop:** `berth[i] -= used[i]` is a single linear pass over S states. It is already optimal, and fusing it into `Inflow` would cross into another file. Expected gain: about 0% (unmeasured).
- **Order of calls:** `Plans`, then `PlanOverseas`, then `ApplyLimits`, then `Inflow` is the result-defining sequence. It must stay as it is for identical floating-point results and identical reason output.

The parts that would give large gains are all in the other partial files or other classes:

- `Plans`, which mirrors JS `plan`, `bestDest` and `travelTimes`.
- `ApplyLimits`, which mirrors JS `run`.
- `NativeData.Tables` and `NativeTrade.PayAcross`.

None of them can be changed from this file without changing signatures that other code depends on.

## Risks

Larger changes are possible, but they all need other files to change:

1. **`ApplyLimits` delegates:** add an overload that takes `(NativeWorld, JArray, JObject)` state plus static callbacks. This removes the closure and delegate allocations (tiny gain). It touches `ApplyLimits` and any other callers.
2. **`NativeData.Tables(w.Data)`:** if this re-parses JSON on each call, caching the parsed tables on `NativeWorld`, with invalidation when data changes, could be a large gain. That depends on code not shown here.
3. **`Plans` and travel times:** the JS caches travel times in a `WeakMap` and reuses them when leg costs are unchanged, and `bestDest` works over flat arrays. If the C# side still uses `JToken` or dictionary access, porting that design to flat `double[]` and `int[]` buffers is where order-of-magnitude gains would be. This needs changes in the `Plans` file.
4. **Reusing the `used` buffer:** keeping `used` across months instead of allocating it would require `AddColumn` and `scratch` consumers to copy it rather than keep the reference. Otherwise saved or later-read values could change.

## Optimised file (unchanged)

```csharp
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeMigration
    {
        // Stage 8, after professions and before expectations. The same limit
        // applies to planned domestic moves and departures through a port.
        public static void Run(NativeWorld w,JArray reasons,JObject scratch,JObject inputs,double mf)
        {
            var tables=NativeData.Tables(w.Data);
            var exits=new Departures();
            var travel=Plans(w,tables,inputs,mf,exits);
            var used=new double[tables["states"].Count];
            scratch["popBerthUsed"]=w.AddColumn(used);
            bool overseas=Scalar.Flag(w.State["pop"]["switch"]["overseas"]);
            var berth=overseas?PlanOverseas(w,reasons,scratch,inputs,mf,travel,exits):null;
            ApplyLimits(w,tables,reasons,exits,mf,
                (a,b,amount)=>NativeTrade.PayAcross(w,reasons,scratch,2,a,2,b,amount),
                (e,take)=>Emigrate(w,reasons,scratch,e,take));
            if(!overseas) return;
            for(int i=0;i<used.Length;i++) berth[i]-=used[i];
            Inflow(w,reasons,scratch,inputs,mf,berth);
        }
    }
}
```