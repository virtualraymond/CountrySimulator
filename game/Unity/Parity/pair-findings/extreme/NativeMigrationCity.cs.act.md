# NativeMigrationCity.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeMigrationCity.cs`
- JavaScript reference: `core/pop/city.js`
- Model: claude-opus-5-5 (high effort); 5036 tokens in, 4232 out, about $0.10
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

This wrapper has little to optimise on its own. Nearly all the cost is in `City.Calculate` and in the per-building `recipes.ForBuilding` lookup, and both live in other files. The safe gains here are small constant factors.

1. **Building loop: index the `JArray` directly instead of using `foreach` over a `JToken`.** Area: allocations / hot path. This avoids the `IEnumerable<JToken>` enumerator, `Children()` and the iterator state machine for each building. If `buildings` is not a `JArray`, the code falls back to the original `foreach`. Estimate (unmeasured): about 1.1–1.3× on the building loop, negligible for the whole step.
2. **Hoist `recipes.ServiceCount` into a local in the price-gather loop.** Area: hot-path invariant hoisting. This removes one property call per state. Estimate (unmeasured): under 1% of the call.
3. **Test `rentAvg` first in the result loop.** Area: short-circuit. The column-key checks now run as one `switch`, and the `rentAvg` entry skips the five string comparisons. Estimate (unmeasured): negligible.

Changes I considered and left out:
- **Folding `52/12` into a constant.** This would change floating-point rounding. The JS evaluates `((cap*perCap)*52)/12`, so the expression is kept exactly as written.
- **Merging each recipe's lodging outputs into one per-capacity factor.** This would change the summation order of `places[state]`.
- **Reading `state` only for buildings that have lodging outputs.** This could change when or whether exceptions are thrown for malformed non-lodging buildings.

## Risks

None.
- The `JArray` path visits the same elements in the same order.
- The `(JObject)` cast throws the same `InvalidCastException` the `foreach` cast would.
- All arithmetic and the order of side effects are unchanged.

```csharp
using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeMigration
    {
        public static JObject City(NativeWorld w,JArray reasons,JObject scratch,JObject inputs,double mf)
        {
            var t=NativeData.Tables(w.Data);
            var p=w.State["pop"];
            int states=t["states"].Count;
            var prices=new double[states];
            var places=new double[states];
            var recipes=Recipes.Shared(t);
            int lodging=recipes.ServiceIndex("lodging");
            if(lodging>=0)
            {
                var servicePrices=D(w,"services","price");
                int serviceCount=recipes.ServiceCount;
                for(int i=0;i<states;i++)prices[i]=servicePrices[i*serviceCount+lodging];
                var buildings=w.State["buildings"];
                if(buildings is JArray arr)
                {
                    int count=arr.Count;
                    for(int k=0;k<count;k++)
                    {
                        var b=(JObject)arr[k];
                        double capacity=Scalar.Real(b["capacity"]);
                        if(!(capacity>0))continue;
                        int state=Scalar.Integer(b["state"]);
                        foreach(var output in recipes.ForBuilding(b).Outputs)
                            if(output.IsService && output.Index==lodging)
                                places[state]+=capacity*output.PerCapacity*52/12;
                    }
                }
                else
                {
                    foreach(JObject b in buildings)
                    {
                        double capacity=Scalar.Real(b["capacity"]);
                        if(!(capacity>0))continue;
                        int state=Scalar.Integer(b["state"]);
                        foreach(var output in recipes.ForBuilding(b).Outputs)
                            if(output.IsService && output.Index==lodging)
                                places[state]+=capacity*output.PerCapacity*52/12;
                    }
                }
            }
            var policy=w.Column(w.State["nations"]["housing"]);
            var housing=new int[policy.Length];
            for(int i=0;i<housing.Length;i++)housing[i]=NativeWorld.IntegerAt(policy,i);
            var result=Ledger.Simulation.City.For(t).Calculate(states,mf,Scalar.Real(p["weeksAcc"]),
                D(w,"pop","n"),w.Column<double>(inputs["fed"]),D(w,"pop","trafficAcc"),D(w,"pop","lodgAcc"),
                D(w,"pop","rentAvg"),prices,places,Scalar.Flag(inputs["first"]),
                w.Column<int>(w.State["states"]["nation"]),housing,p["pin"] as JObject);
            var c=new JObject();
            foreach(var pair in result)
            {
                var key=pair.Key;
                switch(key)
                {
                    case "rentAvg":
                        break;
                    case "svCity":
                    case "Pc":
                    case "Pr":
                    case "Ps":
                    case "cityShare":
                        c[key]=w.AddColumn(pair.Value);
                        break;
                    default:
                        Array.Copy(pair.Value,D(w,"pop",key),pair.Value.Length);
                        break;
                }
            }
            return c;
        }
    }
}
```