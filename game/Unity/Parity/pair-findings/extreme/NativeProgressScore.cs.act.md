# NativeProgressScore.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeProgressScore.cs`
- JavaScript reference: `core/stages/progress.js`
- Model: claude-opus-5-5 (high effort); 3022 tokens in, 3547 out, about $0.08
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

These methods only run on a few dates: `Paths` in week 0 of 1851 and in 1865, and `Score` at year end or game over. The gains below are real per call, but they hardly affect overall frame time. The bigger structural win is a typed `WeeklyPaths` / `CampaignVerdict` API, and that needs other files to change (see Risks). The JS file supplied is the stage orchestrator (`progress.js`), not `paths.js` or `verdict.js`. So I kept every call, its argument values and the order of side effects exactly as the current C#.

1. **Hot-path restructuring / data layout.** Look up `p["archetype"]` once, before the per-nation loop, instead of doing N string-keyed `JObject` lookups. Expected ~1.2–1.5× on the row-building loop in `Paths` (unmeasured).
2. **Hot-path restructuring / data layout.** Fetch `w.Column<int>(p["forkWeek"])` once, lazily, the first time an action needs it. It is fetched at the same point as the first original fetch, so if it throws, it throws at the same moment. This replaces one string lookup plus one column resolve per action. Expected ~1.1–1.3× on the action loop (unmeasured).
3. **Hot-path restructuring.** Read `action["reason"]` once per action instead of twice. Also read `date.Week` once per method; the date does not change inside these methods. Expected ~1.05× on the action loop (unmeasured).
4. **Allocations.** Replace the `new[]{acc, yearAcc}` array in `Score` with a shared static helper called twice. Both casts are still evaluated before any clearing, so an invalid-cast exception is thrown at the same point as before. This removes one array allocation; the gain is negligible, around 1.0× (unmeasured).

## Risks

- **Change 2** assumes `Log(...)` does not replace or resize the `forkWeek` column array or the `p["forkWeek"]` marker mid-loop. Logging only appends to the reasons array, so this holds unless `Log` has hidden column side effects.
- **Bigger change, not done (needs other files):** pass `rows` as typed structs or arrays to a typed `WeeklyPaths.Run` overload, and have it return typed actions. Do the same for `CampaignVerdict.Calculate`. This removes all `JArray`/`JObject` building and parsing. It would need `WeeklyPaths`, `CampaignVerdict` and the `Log`/`At`/`Id` helpers to change, so it is out of scope here.

```csharp
using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeProgress
    {
        void Paths(bool closing)
        {
            if (closing ? date.Year != 1865 : date.Year != 1851 || date.WeekOfYear != 0) return;
            var rows=new JArray();
            var fork=w.Column<sbyte>(p["fork"]);
            var archetype=p["archetype"];
            for (int n=0; n<N; n++) rows.Add(new JArray(At(archetype,n),fork[n],Id(n)));
            int week=date.Week;
            var result=WeeklyPaths.Run(new JObject {
                ["closing"]=closing, ["week"]=week, ["until"]=1865, ["rows"]=rows
            });
            int[] forkWeek=null;
            foreach (var action in result["actions"])
            {
                if (action["alert"] is JObject alert) Log((JArray)state["alerts"],alert);
                else
                {
                    int n=Scalar.Integer(action["n"]);
                    var reason=action["reason"];
                    fork[n]=(sbyte)reason["amount"];
                    if (forkWeek == null) forkWeek=w.Column<int>(p["forkWeek"]);
                    forkWeek[n]=week;
                    Log(reasons,(JObject)reason);
                }
            }
        }

        void ClearAcc(JObject acc)
        {
            foreach (var field in acc.Properties())
                if (field.Value is JObject marker && marker["$ta"] != null)
                {
                    var a=w.Column(marker);
                    Array.Clear(a,0,a.Length);
                }
            acc["weeks"]=0;
        }

        void Score(bool early)
        {
            var scores=CampaignVerdict.Calculate(w.State,date.Year,early,(JObject)w.Data["pathGoals"],
                NativeData.Tables(w.Data),new ColumnAccess(w.Column));
            var v=state["verdict"];
            if (!early)
            {
                var acc0=(JObject)v["acc"];
                var acc1=(JObject)p["yearAcc"];
                ClearAcc(acc0);
                ClearAcc(acc1);
            }
            foreach (JObject reason in scores) Log(reasons,reason);
            if (early) p["scored"]=1;
            else if (Scalar.Integer(p["scored"]) == 0 && date.Year >= 1900)
            {
                int n=Scalar.Integer(state["setup"]["player"]);
                v["final"]=1;
                if (!(p["over"] is JObject)) p["over"]=new JObject { ["week"]=date.Week, ["nation"]=n, ["kind"]="verdict" };
                p["scored"]=1;
                Alert(n,"game-over","end","verdict");
            }
        }
    }
}
```