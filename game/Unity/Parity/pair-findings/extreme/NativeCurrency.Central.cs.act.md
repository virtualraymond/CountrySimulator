# NativeCurrency.Central.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeCurrency.Central.cs`
- JavaScript reference: `core/finance/centralbank.js`
- Model: claude-opus-5-5 (high effort); 10477 tokens in, 4459 out, about $0.13
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Hot-path restructuring: hoist JSON property lookups out of the per-nation callbacks.** Reason: `Country(i)` did about 22 `JObject` string-keyed lookups (`nat["par"]`, `c["rate"]`, `b?["conf"]` and so on) on every call. `Write(i)` did about 14 more, including `b["silver"]` twice. That is roughly 36 hash lookups per nation per week, all returning the same tokens. Each token is now resolved once per call of `CentralBank` and captured. This is safe because `Set` receives the column token and not its parent, so it cannot rebind those properties. Estimated speedup: about 1.3–2× on this adapter's own overhead (unmeasured). The real gain depends on how heavy `Get` and `Set` are compared with the lookups.
2. **Hot-path restructuring: hoist invariant slot arithmetic and the `b["silver"] is JObject` test.** Reason: `(head+1)%13` is now computed once as `priorSlot`, and the silver type check is now a single captured bool. The integer arithmetic is unchanged. Estimated speedup: under 5% (unmeasured).
3. **Minor: single lookup of `nat["tech"]` and of the continent bullion token.** Reason: these lookups were each done twice. Estimated speedup: negligible (unmeasured).

The order of all `Get` and `Set` calls, and of the arguments to `Policy.Apply`, is unchanged. Only side-effect-free indexer reads moved earlier.

## Risks

- **Change 1:** behaviour would only differ if some code path inside `Policy.Apply`'s callbacks added or replaced properties on `central`, `banks` or `nations` mid-pass. None does (`Set` takes the column token), so I expect no difference.
- **Not done, because I cannot verify it from this file:**
  - Caching the decoded column arrays (`w.Column(...)`) and indexing them directly instead of calling `Get`/`Set`. This could be a larger gain. It needs confirmation from `NativeWorld` that `Column` returns a live buffer, not a copy, and that `Set` has no extra duties such as dirty-marking or type coercion.
  - Exposing `Get`/`Set` overloads that take resolved columns. This would require changes in other files.

## Optimised file

```csharp
using System;
using Policy = Ledger.Simulation.CentralBank;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeCurrency
    {
        public static void CentralBank(NativeWorld w,JArray reasons,JObject scratch)
        {
            var s=w.State; var c=s["central"] as JObject;
            if(c==null) return;
            var b=s["banks"] as JObject; var nat=s["nations"];
            int head=Scalar.Integer(c["ringHead"]);
            int priorSlot=(head+1)%13;
            bool labour=s["labour"] is JObject;
            bool end=Date(w).MonthEnd;
            int? next=end && b!=null ? (head+1)%13 : (int?)null;
            var owners=labour?NativeWorld.Integers(w.Column(s["states"]["nation"])):null;
            var jobless=labour?w.Column(s["households"]["jobless"]):null;
            var workers=labour?w.Column(s["households"]["labour"]):null;

            // Column tokens resolved once (were looked up per nation, per call).
            var natPar=nat["par"]; var natBanking=nat["banking"];
            var cOn=c["on"]; var cRate=c["rate"]; var cTarget=c["rateTarget"]; var cMoved=c["rateMovedWeek"];
            var cLimit=c["limitFactor"]; var cGold=c["gold"]; var cSilver=c["silver"]; var cLent=c["lent"];
            var cManual=c["manual"]; var cCard=c["card"]; var cRing=c["loansRing"];
            var bConf=b?["conf"]; var bPanic=b?["panic"]; var bGold=b?["gold"]; var bSilver=b?["silver"];
            var bDebt=b?["cbDebt"]; var bDeposits=b?["deposits"]; var bCapital=b?["capital"]; var bLoans=b?["loans"];
            bool bSilverIsObject=bSilver is JObject;
            bool hasNext=next.HasValue; int nextSlot=hasNext?next.Value:0;

            (int Nation,double Jobs,double Workers) State(int i) =>
                (owners[i],NativeWorld.NumberAt(jobless,i),NativeWorld.NumberAt(workers,i));
            Policy.Input Country(int i)
            {
                double par=Get(w,natPar,i);
                int ring=i*13;
                return new Policy.Input {
                    Banking=Get(w,natBanking,i),Par=par==0?1:par,
                    Rate=Get(w,cRate,i),Target=Get(w,cTarget,i),
                    Moved=Get(w,cMoved,i),Limit=Get(w,cLimit,i),
                    Gold=Get(w,cGold,i),Silver=Get(w,cSilver,i),Lent=Get(w,cLent,i),
                    Manual=Get(w,cManual,i),Card=Get(w,cCard,i),
                    Current=Get(w,cRing,ring+head),Prior=Get(w,cRing,ring+priorSlot),
                    Confidence=Get(w,bConf,i,60),Panic=Get(w,bPanic,i),
                    BankGold=Get(w,bGold,i),BankSilver=Get(w,bSilver,i),
                    Debt=Get(w,bDebt,i),Deposits=Get(w,bDeposits,i),
                    Capital=Get(w,bCapital,i),Loans=Get(w,bLoans,i)
                };
            }
            void Write(int i,Policy.Result row)
            {
                Set(w,cOn,i,row.On); Set(w,cRate,i,row.Rate);
                Set(w,cTarget,i,row.Target); Set(w,cMoved,i,row.Moved);
                Set(w,cLimit,i,row.Limit); Set(w,cGold,i,row.Gold);
                Set(w,cSilver,i,row.Silver); Set(w,cLent,i,row.Lent); Set(w,cCard,i,row.Card);
                if(b==null) return;
                Set(w,bGold,i,row.BankGold);
                if(bSilverIsObject) Set(w,bSilver,i,row.BankSilver);
                Set(w,bDebt,i,row.Debt);
                if(hasNext) Set(w,cRing,13*i+nextSlot,row.Loans);
            }
            var events=new JArray();
            var techTok=nat["tech"];
            var tech=techTok is JObject?w.Column<byte>(techTok):Array.Empty<byte>();
            double rate=Policy.Apply(Tables(w),(int)s["week"],end,b!=null,labour,tech,
                Scalar.OptionalReal(s["continent"]["bullion"]?["silverPrice"])??1/15.5,State,Country,Write,events);
            if(hasNext) c["ringHead"]=nextSlot;
            NativeWorld.Put(s["continent"],"rate",rate);
            foreach(JObject reason in events) Emit(w,reasons,reason);
        }
    }
}
```