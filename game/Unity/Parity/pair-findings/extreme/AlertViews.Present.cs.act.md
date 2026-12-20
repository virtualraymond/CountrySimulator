# AlertViews.Present.cs (act)

- C# file: `Unity/Assets/Simulation/Native/AlertViews.Present.cs`
- JavaScript reference: `ui/screens/alerts.js`
- Model: claude-opus-5-5 (high effort); 19043 tokens in, 4287 out, about $0.16
- Prompt: extreme performance, ranked by estimated speedup
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Hot-path restructuring / allocations (largest gain).** The owner scan `Enumerable.Range(...).Any(lambda)` is replaced by a plain `for` loop in a helper. This removes the closure, the delegate, the Range enumerator and the interface call per element. Estimated 3–10× on the scan (unmeasured).

2. **Data layout / boxing.** The flag column is type-specialised for `bool[]`, `byte[]`, `sbyte[]`, `short[]`, `int[]`, `long[]`, `float[]` and `double[]`. These read the array directly instead of `flags.GetValue(i)`, which boxes, followed by `Convert.ToBoolean(object)`, which dispatches through `IConvertible`.
   - For each of those types `Convert.ToBoolean` is exactly `v != 0` (for floats, NaN also gives true), so results match.
   - Every other type, including `char[]` (which throws in `Convert.ToBoolean`), `string[]` and `object[]`, uses the original `GetValue` + `Convert.ToBoolean` path. Errors stay identical.
   - Estimated 5–20× per owned state on the flag test (unmeasured).

3. **Allocations.** The alerts loop indexes the `JArray` directly instead of going through `JToken`'s `IEnumerable<JToken>`/`Children()` enumerator chain. If `view["alerts"]` is anything else (null, a non-array token), the original `foreach` runs, so it fails the same way. The `(JObject)` cast throws `InvalidCastException` exactly as the `foreach` cast did. Estimated 1.2–2× on loop overhead, excluding `Info` itself (unmeasured).

4. **Hoisting.** `w.State["pop"]` is looked up once and cached instead of twice, saving one dictionary lookup per call. Estimated 1.05× overall (unmeasured).

Short-circuit order is unchanged: the flag is still read only when `owners[i]==n`. A flag array shorter than `owners` therefore throws `IndexOutOfRangeException` at the same index as before. The order of side-effecting steps is also unchanged: alerts info first, then the state reads, then `Standing`.

## Risks

- **Change 3.** The original enumerator would throw if `Info` added or removed elements of the `alerts` array during iteration. The indexed loop re-reads `Count` instead. `Info` only reads its alert and its result is assigned to `a["info"]`, so this cannot occur in practice.
- **Change 2.** This assumes `w.Column(...)` returns `System.Array`, or a subtype of it, as the original's `GetValue(i)` usage implies. If it returns another type that merely has a `GetValue(int)` method, the helper's `Array` parameter would need adjusting. That would be a compile-time issue, not a behaviour change.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Globalization;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class AlertViews
    {
        public void Present(NativeWorld w,int n,JObject view)
        {
            var t=NativeData.Tables(w.Data);
            string me=(string)view["nation"];
            var alertsTok=view["alerts"];
            if (alertsTok is JArray arr)
            {
                for (int i=0;i<arr.Count;i++)
                {
                    var a=(JObject)arr[i];
                    a["info"]=Info(t,me,a);
                }
            }
            else
            {
                foreach (JObject a in alertsTok) a["info"]=Info(t,me,a);
            }
            var state=w.State;
            var pop=state["pop"];
            var fam=pop?["famState"];
            if (fam==null) return;
            var flags=w.Column(fam);
            var owners=w.Column<int>(state["states"]["nation"]);
            if (!PresentAnyOwnedFlag(owners,flags,n)) return;
            Standing(t,me,view,(int)state["week"],PopulationTriage.Read(w,n,null));
        }

        // Same semantics as: Enumerable.Range(0,owners.Length).Any(i=>owners[i]==n && Convert.ToBoolean(flags.GetValue(i)))
        private static bool PresentAnyOwnedFlag(int[] owners,Array flags,int n)
        {
            int len=owners.Length;
            switch (flags)
            {
                case bool[] fb:
                    for (int i=0;i<len;i++) if (owners[i]==n && fb[i]) return true;
                    return false;
                case int[] fi:
                    for (int i=0;i<len;i++) if (owners[i]==n && fi[i]!=0) return true;
                    return false;
                case byte[] fy:
                    for (int i=0;i<len;i++) if (owners[i]==n && fy[i]!=0) return true;
                    return false;
                case sbyte[] fsb:
                    for (int i=0;i<len;i++) if (owners[i]==n && fsb[i]!=0) return true;
                    return false;
                case short[] fs:
                    for (int i=0;i<len;i++) if (owners[i]==n && fs[i]!=0) return true;
                    return false;
                case long[] fl:
                    for (int i=0;i<len;i++) if (owners[i]==n && fl[i]!=0) return true;
                    return false;
                case float[] ff:
                    // Convert.ToBoolean(float) == (value != 0); NaN -> true, same here
                    for (int i=0;i<len;i++) if (owners[i]==n && ff[i]!=0f) return true;
                    return false;
                case double[] fd:
                    // Convert.ToBoolean(double) == (value != 0); NaN -> true, same here
                    for (int i=0;i<len;i++) if (owners[i]==n && fd[i]!=0d) return true;
                    return false;
                default:
                    for (int i=0;i<len;i++) if (owners[i]==n && Convert.ToBoolean(flags.GetValue(i))) return true;
                    return false;
            }
        }
    }
}
```