# PopulationViewsPanels.cs (act)

- C# file: `Unity/Assets/Simulation/Native/PopulationViewsPanels.cs`
- JavaScript reference: `ui/screens/population.js`
- Model: claude-opus-5-5 (high effort); 25567 tokens in, 1580 out, about $0.13
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

There is no structural improvement available in this file. It only forwards to `ReadCore` and `PopulationFood.Read`, which are defined elsewhere, and does one string test and one JSON write. Any real gains (order of magnitude or large constant factor) would come from those other files. They are listed under Risks.

1. **Hot-path restructuring (string test):** the two checks `panel == "population"` and `panel.StartsWith("population|")` are merged into one ordinal prefix compare plus a single character check. Before, a string such as `"population|x"` was compared twice, and the `?.` / `==true` lifted-bool path ran on every call. Results are the same for every input, including `null`. Estimated speedup: negligible, a few nanoseconds per call, under 1% of `Read` (unmeasured).
2. **Allocations:** none to remove. The file has no LINQ, closures, boxing or temporaries. The single `JObject` write is required to keep the saved output, so it stays.

## Risks

- Change 1: none. The merged test is true exactly when `panel` equals `"population"` or starts with `"population|"` (ordinal comparison, `null` gives false). `ReadCore` still runs first and unconditionally. The `view["report"]["food"]` write is untouched, including its exception behaviour when `"report"` is missing or is not an object.
- Larger gains need changes in other files:
  - `ReadCore` should build its rows from typed arrays instead of `JToken` access.
  - The profession-name lookups (the JS does a `find` per state × profession) should be cached by id.
  - `booksOf` should use an index keyed on kind/id instead of string-keyed maps.
  - `PopulationFood.Read` should reuse buffers.
  
  None of these can be done or checked from this file.

```csharp
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class PopulationViews
    {
        public void Read(NativeWorld w,int n,string panel,JObject view)
        {
            ReadCore(w,n,panel,view);
            // panel == "population" || panel starts with "population|" (ordinal), in a single prefix compare
            if(panel!=null && panel.Length>=10
               && string.CompareOrdinal(panel,0,"population",0,10)==0
               && (panel.Length==10 || panel[10]=='|'))
                view["report"]["food"]=PopulationFood.Read(w,n,panel,purchases);
        }
    }
}
```