# NativeEvents.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeEvents.cs`
- JavaScript reference: `core/progress/events.js`
- Model: claude-opus-5-5 (high effort); 5552 tokens in, 7999 out, about $0.18
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Timer partition in a single pass** (algorithmic and allocation). The original walks `timers` twice with two LINQ `Where` iterators and two closures, and calls `Scalar.Integer(t["week"])` twice per timer. Now there is one indexed pass that does a single week evaluation per timer. Each kept timer is added to the new `JArray` through `Add`, which clones parented tokens exactly as the `JArray(IEnumerable)` constructor did. Due timers go into a lazily allocated array and are dispatched afterwards, in the same order and only after `e["timers"]` has been replaced, as before. A bad `week` value still throws before anything is assigned or dispatched. Estimated about 1.5–2× on the timer section (unmeasured).
2. **Removed the per-card `Any` closure** (allocation and hot path). `choices.Any(c=>JToken.DeepEquals(c,choice))` allocated a closure and a LINQ iterator for every open card every week. It is replaced by an indexed loop when `choices` is a `JArray`, falling back to plain enumeration otherwise. The comparison order and the short-circuit are unchanged. Estimated 1.1–1.3× on the card loop, depending on card count (unmeasured).
3. **Small hoists** (hot path). The `timers.Count` read is hoisted, and the redundant `e?` null-conditional after the `cards` check is gone. Negligible gain, about 1.0× (unmeasured).

No larger structural change is safe inside this file. The card and timer store are `JToken`-based state that is saved, and `Choices`, `Apply` and `OfferedChoices` live in other partial files, so they stay as they are.

## Risks

- **Change 2:** the helper takes the result of `Choices(...)` as a `JToken`. This compiles only if `Choices` returns `JArray` or `JToken`, which the existing `choices?.First` / `Scalar.Text` usage implies. If it returns some other `IEnumerable<JToken>`, the helper's parameter type has to be adjusted. Behaviour is otherwise identical.
- **Not applied: keeping the original timers or cards array when nothing is due or dropped.** It would avoid re-cloning every timer and card each week, which is the largest remaining cost. However, it changes reference identity: code holding a timer or card `JObject` would see it stay "live" instead of becoming a detached clone. I left it out for that reason. If the owners of the store agree, it would need verification in the files that schedule timers and open cards.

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

        // Same semantics as choices.Any(c=>JToken.DeepEquals(c,choice)) without the closure/iterator allocation.
        static bool ContainsDeep(JToken choices,JToken choice)
        {
            if(choices is JArray arr)
            {
                for(int i=0;i<arr.Count;i++)
                    if(JToken.DeepEquals(arr[i],choice)) return true;
                return false;
            }
            foreach(var c in choices)
                if(JToken.DeepEquals(c,choice)) return true;
            return false;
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
                // Single pass: kept timers are added (cloned, as the JArray(IEnumerable) constructor did),
                // due timers are collected in order and dispatched after e["timers"] is replaced.
                var next=new JArray();
                JToken[] due=null; int dueCount=0;
                for(int i=0;i<tc;i++)
                {
                    var t=timers[i];
                    if(Scalar.Integer(t["week"])>week) next.Add(t);
                    else (due??=new JToken[tc])[dueCount++]=t;
                }
                e["timers"]=next;
                for(int i=0;i<dueCount;i++)
                {
                    var t=due[i];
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
                if(choices!=null && ContainsDeep(choices,choice)) Apply(w,reasons,scratch,card,Scalar.Text(choice),"choose");
                else if(week>=Scalar.Integer(card["due"])) Apply(w,reasons,scratch,card,Scalar.Text(choices?.First),"default");
                else keep.Add(card);
            }
            e["cards"]=keep;
        }
    }
}
```