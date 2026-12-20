# NativeEvents.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeEvents.cs`
- JavaScript reference: `core/progress/triggers.js`
- Model: claude-opus-5-5 (high effort); 6918 tokens in, 7436 out, about $0.18
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

All speedups below are estimates and unmeasured. The real hot spots are in `Cards()`. The rest of the file is mostly one-off JSON construction, which other code and the save format depend on.

1. **Timers: no deep clone of kept timers (allocations).** `new JArray(timers.Where(...))` deep-clones every pending timer each week, because the tokens still have a parent. The rewrite detaches the old array, which is already orphaned and only referenced locally, and moves the same tokens into a fresh array. The saved values are identical. Estimated 3–10× on the timer section, depending on the size of `args`.
2. **Timers: one pass instead of two LINQ passes (algorithmic / allocations).** The old code ran two lazy `Where` scans, evaluated `Scalar.Integer(t["week"])` twice per timer, and allocated two closures plus enumerators. The rewrite classifies each timer once into a single `JToken[]`: kept timers from the front, due timers from the back. Due timers are then dispatched in their original order. The new array is still assigned to `e["timers"]` before any dispatch, so timers added by handlers still append after the kept ones. Estimated about 2× on timer scanning.
3. **Card loop: `choices.Any(lambda)` replaced by a plain loop (allocations).** This removes a closure and an enumerator per card per week. `JToken.DeepEquals` keeps the same argument order and short-circuits the same way. Estimated 1.2–1.5× on choice matching.
4. **`System.Linq` removed from the code (allocations).** `Open` used `choices.First`, which is the `JToken.First` property, not LINQ. No LINQ calls remain. The `using` directive is kept because it is harmless.

Not changed, on purpose:
- **Evaluation order.** `week` is still read before the `cards` null-check, and `card["due"]` is still read only on the fallback branch. This keeps the same exceptions in the same order.
- **`RollYear`, `Open`, `Reason`, `Alert` and `NationId`.** These build output JSON, so they were left as they are.

## 2. Risks

- **Change 1:** kept timers are now the original token instances rather than clones. They are only reachable through the old, detached `timers` array, which is local to `Cards()`. The `args` passed to the dispatcher are still cloned by the `JObject` initializer exactly as before. No observable difference is expected.
- **Not done (needs other files):** the biggest remaining cost is that `keep.Add(card)` deep-clones every pending card every week. That clone is a snapshot taken mid-loop. A later `Apply`/`Choices` call, defined in other partial files, could mutate a kept card or the card reference returned by `Open`. Moving the cards instead of cloning them could therefore change results. Removing it safely needs `Apply`, `Choices`, the partial card handlers and callers of `Open` to guarantee they don't mutate or hold card references. A larger structural gain would come from moving `events.cards`/`timers` to typed struct arrays, but that changes `NativeWorld` state and the save path.

## 3. Optimised file

```csharp
using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeEvents
    {
        public static Action<NativeWorld,JArray,JObject,JObject> DispatchCommand=NativeOrders.Dispatch;
        static partial void BondChoice(NativeWorld w,JObject card,JArray reasons,JObject scratch,string choice,ref bool applied);
        static partial void HarvestChoice(NativeWorld w,JObject card,JArray reasons,JObject scratch,string choice,ref bool applied);
        static partial void LawCards(NativeWorld w,JObject card,ref JArray choices,ref bool stale,JArray reasons,JObject scratch,string choice);
        static partial void PoliticalCards(NativeWorld w,JObject card,ref JArray choices,ref bool stale,JArray reasons,JObject scratch,string choice);
        static partial void DiplomaticCards(NativeWorld w,JObject card,ref JArray choices,ref bool stale,JArray reasons,JObject scratch,string choice);

        static JToken NationId(NativeWorld w,int n) =>
            w.Data["nations"]?["rows"] is JArray rows && n>=0 && n<rows.Count ? rows[n]["id"] : new JValue(n);
        public static void Alert(NativeWorld w,JObject alert)
        {
            alert.AddFirst(new JProperty("week",w.State["week"]));
            ((JArray)w.State["alerts"]).Add(alert);
        }
        static JObject Factor(string name,JToken value) => new JObject { ["factor"]=name, ["value"]=value };
        static void Reason(NativeWorld w,JArray reasons,int n,string id,string act,int amount,params JObject[] factors)
        {
            reasons.Add(new JObject {
                ["week"]=w.State["week"], ["kind"]="event", ["actor"]=new JObject { ["type"]="nation",["id"]=NationId(w,n) },
                ["act"]=act, ["target"]=new JObject { ["type"]="event",["id"]=id },
                ["amount"]=amount, ["because"]=new JArray(factors)
            });
        }

        static void RollYear(NativeWorld w)
        {
            var e=w.State["events"];
            int year=Scalar.Integer(w.State["startYear"])+Scalar.Integer(w.State["week"])/52;
            if(Scalar.OptionalInteger(e["capYear"])==year) return;
            var counts=w.Column<short>(e["cardsYear"]);
            Array.Clear(counts,0,counts.Length);
            e["capYear"]=year;
        }

        public static JObject Open(NativeWorld w,JArray reasons,JObject scratch,JObject spec)
        {
            var s=w.State; var e=s["events"];
            int n=Scalar.Integer(spec["nation"]), week=Scalar.Integer(s["week"]), id=Scalar.Integer(e["nextId"]);
            string name=Scalar.Text(spec["event"]),kind=Scalar.Text(spec["kind"])??"event";
            var card=new JObject {
                ["id"]=id, ["event"]=name, ["kind"]=kind, ["unit"]=spec["unit"]??n, ["nation"]=n,
                ["week"]=week, ["due"]=Scalar.OptionalInteger(spec["due"])??week+4, ["stage"]=spec["stage"]??1, ["choice"]=-1
            };
            var choices=OfferedChoices(w,card)??throw new InvalidOperationException("Unregistered event "+name);
            RollYear(w);
            e["nextId"]=id+1;
            bool capped=kind=="event" && w.Column<short>(e["cardsYear"])[n]++>=6;
            if(capped || (n!=Scalar.OptionalInteger(s["setup"]?["player"]) && !(s["ai"] is JObject)))
            {
                if(capped) Alert(w,new JObject { ["kind"]="gazette",["event"]=name,["nation"]=NationId(w,n),["card"]=id });
                Apply(w,reasons,scratch,card,Scalar.Text(choices.First),"auto");
                return null;
            }
            ((JArray)e["cards"]).Add(card);
            Alert(w,new JObject { ["kind"]="event-card",["event"]=name,["nation"]=NationId(w,n),["unit"]=card["unit"],["card"]=id });
            return card;
        }

        static void Dispatch(NativeWorld w,JArray reasons,JObject scratch,string kind,JToken nation,JToken args,string src)
        {
            var dispatch=DispatchCommand??throw new InvalidOperationException("Event command dispatcher not bound");
            dispatch(w,reasons,scratch,new JObject { ["kind"]=kind,["nation"]=nation,["args"]=args,["seq"]=-1,["src"]=src });
        }

        static void Cards(NativeWorld w,JArray reasons,JObject scratch)
        {
            var e=w.State["events"];
            int week=Scalar.Integer(w.State["week"]);
            if(!(e?["cards"] is JArray cards)) return;
            RollYear(w);
            var timers=(JArray)e["timers"];
            int tc=timers.Count;
            if(tc!=0)
            {
                // Single classification pass: kept timers fill from the front, due timers from the back.
                var buf=new JToken[tc];
                int k=0, d=tc;
                for(int i=0;i<tc;i++)
                {
                    var t=timers[i];
                    if(Scalar.Integer(t["week"])>week) buf[k++]=t; else buf[--d]=t;
                }
                // The old array is about to be replaced and is only referenced here: detach its items so the
                // kept timers move into the new array instead of being deep-cloned (same values).
                timers.Clear();
                var next=new JArray();
                for(int i=0;i<k;i++) next.Add(buf[i]);
                e["timers"]=next;
                // Due timers in original order (stored reversed at the tail).
                for(int i=tc-1;i>=d;i--)
                {
                    var t=buf[i];
                    var n=t["nation"];
                    Dispatch(w,reasons,scratch,Scalar.Text(t["kind"]),n.Type==JTokenType.Integer?NationId(w,Scalar.Integer(n)):n,t["args"],"timer");
                }
            }
            if(cards.Count==0) return;
            var keep=new JArray();
            for(int i=0;i<cards.Count;i++)
            {
                var card=(JObject)cards[i];
                var choices=Choices(w,card,out bool stale);
                if(stale) continue;
                var choice=card["choice"];
                bool match=false;
                if(choices!=null)
                {
                    for(int j=0,cn=choices.Count;j<cn;j++)
                    {
                        if(JToken.DeepEquals(choices[j],choice)) { match=true; break; }
                    }
                }
                if(match) Apply(w,reasons,scratch,card,Scalar.Text(choice),"choose");
                else if(week>=Scalar.Integer(card["due"])) Apply(w,reasons,scratch,card,Scalar.Text(choices?.First),"default");
                else keep.Add(card);
            }
            e["cards"]=keep;
        }
    }
}
```