# NativeMigration.cs (no-act)

- C# file: `Unity/Assets/Simulation/Native/NativeMigration.cs`
- JavaScript reference: `core/pop/abroad.js`
- Model: claude-opus-5-5 (high effort); 7555 tokens in, 2673 out, about $0.08
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

No safe improvement with a meaningful gain is available in this file. I am returning it unchanged.

`NativeMigration.Run` only coordinates other methods. Per call it does:
- one `NativeData.Tables` lookup;
- two `JToken` index chains;
- one `double[nStates]` allocation;
- one closure object and two delegates;
- one O(S) loop (`berth[i] -= used[i]`).

None of these grows with groups, regions or ports. Together they are a negligible share of stage 8 (estimated well under 1%, unmeasured). The real cost of `abroad.js` sits in `Plans`, `PlanOverseas`, `ApplyLimits`, `Emigrate` and `Inflow`. Those live in other partial files that I cannot see.

Small options I considered and rejected:
- **Hoisting or caching the delegates (allocations):** they capture per-call state (`w`, `reasons`, `scratch`), so they cannot be cached statically without changing `ApplyLimits`. The saving would be about 3 small objects per tick, under 0.1% (unmeasured).
- **SIMD for the berth subtraction (hot path):** element-wise subtraction would give identical results. But S is small and `Vector<T>` is often not hardware-accelerated under Mono or IL2CPP, so the gain is about 0% (unmeasured). Not worth the extra code.
- **Reusing the `used` buffer (allocations):** not safe. `w.AddColumn(used)` takes ownership of the array and publishes it through `scratch["popBerthUsed"]`. Reusing it across ticks could alias data that other code still holds.

## 2. Risks

None for this file, since it is unchanged.

The larger structural gains need edits in the other partial files. They are listed here, largest expected gain first, all unmeasured:

1. **`Emigrate` / port payments (algorithmic):** the JS scans every building for each emigration entry (`world.buildings.forEach`), which is O(exits × buildings). Building a per-state index of port buildings once per tick, keeping the original building order and the same capacity sum order, should give about 10–100× on that part.
2. **`Plans` / `planOut` (algorithmic and data layout):**
   - `regionProspects(r, q, y)` is recomputed inside the inner region × port loop for every state and class. Caching it in a `double[nR, nP]` table per tick, computed with the exact same expression, should give about 5–20×.
   - `sailWeeks` uses string-keyed `JToken` lookups per (port, region). Precomputing a `double[nPorts, nR]` array (with -1 for no route) should give about 5–50× on the inner loop.
   - The per-state `own` filter allocates a list. Grouping ports by nation once would avoid that.
3. **`Inflow` (data layout):**
   - `M.ids.indexOf(id)` per `sends` entry and `Object.entries` per region should become a precomputed `(q, share)` array per region, in the same iteration order.
   - `POP.ARRIVE_AGES.map(...)` allocates on every call and should use a reused 3-element buffer.
   - The port list is rebuilt here a second time; build it once per tick.
4. **`portList` / `portLevelsOf` (caching):** these are called by `Plans`, `PlanOverseas` and `Inflow` within the same tick. Computing them once and passing them along needs signature changes across the partial files.
5. **`ApplyLimits` callbacks (allocations):** replacing the two delegates with a struct or interface callback, or a direct static call, would remove the closure. This changes `ApplyLimits`'s signature in another file, and the gain is small.

All of these must keep the same floating-point expression order. In particular, keep `pd / pHome - 1 - ch / 52` and the "last building gets `home - paid`" remainder rule exactly as in the JS.

## 3. File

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