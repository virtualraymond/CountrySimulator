# BuildingViews.cs (act)

- C# file: `Unity/Assets/Simulation/Native/BuildingViews.cs`
- JavaScript reference: `ui/screens/building.js`
- Model: claude-opus-5-5 (high effort); 34361 tokens in, 3656 out, about $0.21
- Prompt: first version (performance, allocation-light)
- Result: candidate not applied and not parity-checked.

---

## Changes
- **No empty `JArray` when the queue is missing.** `f?["queue"] as JArray ?? new JArray()` became `if (f?["queue"] is JArray qs)`. This avoids allocating an empty array whenever there is no fiscal block or no queue. When no array is present the loop still runs zero times.
- **Indexed loop over the queue.** `foreach` over a `JArray` allocates a boxed enumerator, so I replaced it with `for (int k = 0; k < qs.Count; k++)`. The queue is not changed during the loop, so the order and items are the same.
- **`w.Data["states"]["rows"]` is looked up once and reused.** It is read lazily with `rows ??= …` at the same point as before, so it is never read when no queue entry matches. The receiver is still evaluated before `(int)q["state"]`, so exceptions come in the same order. If `rows` is null, it is looked up again each time, exactly as before.
- **Removed the unused `using System.Linq;`.** Nothing in this file uses LINQ, and it has no runtime effect.

Everything else is unchanged, including the order of the `At` and `Column` reads, the casts and the conditional evaluation of `room`. Each of those reads happens once, and moving any of them could change which exception is thrown first.

## Risks
none

```csharp
using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class BuildingViews
    {
        static double At(NativeWorld w,JToken field,int i,double fallback=0) =>
            field is JObject ? NativeWorld.NumberAt(w.Column(field), i) : fallback;
        static bool Flag(JToken b,string key) => (bool?)b?[key] ?? false;
        static bool Has(JToken v) => v!=null && v.Type!=JTokenType.Null;
        static bool Fixed(string type) => type=="trade_centre" || type=="school";
        static int Nation(NativeWorld w,int s) => (int)At(w,w.State["states"]["nation"],s);
        static string Slot(string type)=>type switch {
            "farm" or "opiump" or "orchard" or "cottonp" or "sugarp" or "tobaccop" or "teap" or
            "coffeep" or "silkp" or "vineyard" or "stock"=>"arable",
            "timbercamp"=>"forest","fishery"=>"fish",_=>null
        };

        public static double Room(NativeWorld w,int s,string type) => NativeConstruction.OrderRoom(w,s,type);

        static JObject Funding(NativeWorld w,int n)
        {
            var s=w.State;
            var f=s["fiscal"] as JObject;
            var nat=s["nations"];
            var queue=new JArray();
            if(f?["queue"] is JArray qs)
            {
                JToken rows=null;
                for(int k=0;k<qs.Count;k++)
                {
                    var q=qs[k];
                    if((int)q["nation"]==n)
                        queue.Add(new JObject { ["state"]=(rows ??= w.Data["states"]["rows"])[(int)q["state"]]["id"],
                            ["type"]=q["type"],["size"]=q["size"],["leg"]=q["leg"],["week"]=q["week"] });
                }
            }
            bool forced=At(w,f?["forced"],n)!=0;
            int weeks=new GameDate((int)s["week"]).Month%3==2?5:4;
            double cap=(int)At(w,nat["publicSpending"],n) switch {1=>1.25,2=>1.5,_=>1};
            return new JObject { ["queue"]=queue,["cap"]=f==null?0:forced?.8:cap,["forced"]=forced,
                ["room"]=f==null?0:At(w,nat["treasury"],n)-At(w,f["keep"],n)*At(w,f["spendMonth"],n)/weeks };
        }

        public static JObject Plan(NativeWorld w,int n,string type,int size=1)
        {
            var result=Funding(w,n);
            if(type!=null) CompletePlan(w,n,type,size,result,null);
            return result;
        }
    }
}
```