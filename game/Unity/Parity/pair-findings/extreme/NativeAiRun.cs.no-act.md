# NativeAiRun.cs (no-act)

- C# file: `Unity/Assets/Simulation/Native/NativeAiRun.cs`
- JavaScript reference: `core/ai/index.js`
- Model: claude-opus-5-5 (high effort); 8462 tokens in, 2158 out, about $0.08
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

1. **Changes**

No safe improvement with a meaningful gain exists in this file. It is a thin wrapper that runs once per week. It checks two keys, adds one `BuildingIndex` annotation, calls `Schedule`, and removes the annotation. The real cost is in `Schedule`, the desk implementations and the `BuildingIndex` constructor, all of which live in other files. I considered these options:

- **Caching the seven method-group delegates in `static readonly` fields** (allocations; unmeasured, at most about 7 small allocations saved per week, well under 0.1% of the stage). I left this out. It needs the exact delegate types of `Schedule`'s parameters, and those are declared in another file. Writing them here would mean guessing signatures, which could fail to compile or bind to a different overload. The gain is negligible either way.
- **Reading `w.State` into a local once** (hot-path hoist; unmeasured, nanoseconds per week). I left this out. The `finally` block deliberately reads `w.State` again after `Schedule` returns. If `Schedule` ever replaces the state object, a cached local would remove the annotation from the wrong object. The gain does not justify that.
- **Reusing `BuildingIndex` across weeks** (caching / incremental update; possibly large, unmeasured). This is not safe here. The index is built from the live world each week, and reusing it would need invalidation logic inside `NativeInvestment`.

2. **Risks**

These are larger changes that would need edits in other files:

- **Delegate caching:** this needs the `Schedule` parameter delegate types to be known here, or `Schedule` to take the cached instances itself (in `NativeAi`'s other partial files).
- **Incremental `BuildingIndex`:** rebuilding it from the week's changes instead of from scratch would need changes in `NativeInvestment`. It must still produce exactly the same price, recipe and producer data in the same order.
- **The desk work-unit loop:** the JavaScript's `later.some(...)` check is a linear scan inside the per-nation, per-desk loop. If the C# `Schedule` mirrors it, a `HashSet<(int n, int desk)>` there would make that check constant-time. This lives in `Schedule`, not this file.

3. **Optimised file (unchanged)**

```csharp
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeAi
    {
        public static void Run(NativeWorld w,JArray reasons,JObject scratch)
        {
            // Issued orders enter the next opening. This schedule can reuse one
            // price, recipe and producer index across all national works desks.
            bool scoped=w.State["ai"] is JObject && w.State["invest"] is JObject &&
                w.State.Annotation<NativeInvestment.BuildingIndex>()==null;
            if(scoped) w.State.AddAnnotation(new NativeInvestment.BuildingIndex(w) { Planning=true });
            try
            {
                Schedule(w,reasons,scratch,NativeTreasury.Run,NativePoliticalAi.Cost,NativePoliticalAi.Run,
                    NativeWorks.Cost,NativeWorks.Run,NativeWorks.Auto);
            }
            finally
            {
                if(scoped) w.State.RemoveAnnotations<NativeInvestment.BuildingIndex>();
            }
        }
    }
}
```