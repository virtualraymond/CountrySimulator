# AlertViews.Present.cs (act)

- C# file: `Unity/Assets/Simulation/Native/AlertViews.Present.cs`
- JavaScript reference: `ui/screens/alerts.js`
- Model: claude-opus-5-5 (high effort); 18729 tokens in, 2800 out, about $0.13
- Prompt: first version (performance, allocation-light)
- Result: candidate not applied and not parity-checked.

---

**Changes**
- Replaced `Enumerable.Range(...).Any(lambda)` with a plain `for` loop. This removes the closure, the delegate and the enumerator allocations. The loop still checks the owner first and stops at the first match, as before.
- Read the flag column through typed arrays when the column is `bool[]`, `int[]`, `double[]`, `float[]`, `byte[]` or `long[]`. This avoids boxing every element through `Array.GetValue` and `Convert.ToBoolean(object)`.
  - Each typed path uses the same `Convert.ToBoolean` overload that the boxed call reaches through `IConvertible`, so the results match, including NaN being true.
  - Any other column type, including multi-dimensional arrays, still uses the original `GetValue` path.
- Looked up `w.State["pop"]` and `["famState"]` once instead of twice. It is the same token, read in the same order, so the same exceptions are thrown if `pop` is not an object.
- Read `owners.Length` once into a local before the loop.
- Removed the unused `using System.Linq;`.

**Risks**
- Typed flag access: if `flags` is shorter than `owners`, both versions throw `IndexOutOfRangeException` at the same index. Element conversion goes through the same `Convert.ToBoolean` overloads. I expect no change in behaviour.
- All other changes: none.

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
            foreach (JObject a in view["alerts"]) a["info"]=Info(t,me,a);
            var fam=w.State["pop"]?["famState"];
            if (fam==null) return;
            var flags=w.Column(fam);
            var owners=w.Column<int>(w.State["states"]["nation"]);
            int len=owners.Length;
            object fo=flags;
            bool any=false;
            if (fo is bool[] fb)
            {
                for (int i=0;i<len;i++) if (owners[i]==n && fb[i]) { any=true; break; }
            }
            else if (fo is int[] fi)
            {
                for (int i=0;i<len;i++) if (owners[i]==n && Convert.ToBoolean(fi[i])) { any=true; break; }
            }
            else if (fo is double[] fd)
            {
                for (int i=0;i<len;i++) if (owners[i]==n && Convert.ToBoolean(fd[i])) { any=true; break; }
            }
            else if (fo is float[] ff)
            {
                for (int i=0;i<len;i++) if (owners[i]==n && Convert.ToBoolean(ff[i])) { any=true; break; }
            }
            else if (fo is byte[] fy)
            {
                for (int i=0;i<len;i++) if (owners[i]==n && Convert.ToBoolean(fy[i])) { any=true; break; }
            }
            else if (fo is long[] fl)
            {
                for (int i=0;i<len;i++) if (owners[i]==n && Convert.ToBoolean(fl[i])) { any=true; break; }
            }
            else
            {
                for (int i=0;i<len;i++) if (owners[i]==n && Convert.ToBoolean(flags.GetValue(i))) { any=true; break; }
            }
            if (!any) return;
            Standing(t,me,view,(int)w.State["week"],PopulationTriage.Read(w,n,null));
        }

    }
}
```