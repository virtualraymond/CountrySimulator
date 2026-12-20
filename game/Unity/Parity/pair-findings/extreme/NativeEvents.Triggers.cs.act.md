# NativeEvents.Triggers.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeEvents.Triggers.cs`
- JavaScript reference: `core/progress/triggers.js`
- Model: claude-opus-5-5 (high effort); 6793 tokens in, 7387 out, about $0.17
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

1. **Changes**

1. **Caching / hoisting invariant work: reuse the bound inputs across events when nothing has run since the last bind.** This is the largest change, though small in absolute terms. Each relevant event currently does the `finance` check and builds 9 `NumericColumn`s, which means about 15 JSON property lookups plus column resolution. The original rebinds because `Fire` can modify a later event's inputs. Only the action-dispatch step (`Fire`/`Reason`) can change state, and that step only runs when `pending > 0`. So the binding is reused while every previous event had `pending == 0`, which is the usual week, and invalidated as soon as any action is dispatched. Estimated gain is about a 5–15% cut in `Run` overhead for small nation counts, and negligible for large ones (unmeasured).
2. **Hot-path restructuring: hoist `week % 13` and turn `n*13+slot` into a running index in the gold-ring loop.** This removes a modulo and a multiply per nation. Estimated gain is about 1–3% of that loop (unmeasured).
3. **Hot-path restructuring: compute the per-event constants (`situation`, `threshold`, `cooldown`) with one small switch instead of repeated string comparisons.** Estimated gain is under 1% (unmeasured).

Changes considered and left out because they could alter behaviour:
- **Skipping column reads an event does not use.** For example, M01 does not need `confidence`, `unemp` or `card`. `Convert.ToInt32(double)` throws on NaN or out-of-range values. Skipping those reads would suppress exceptions the original raises, so they are kept.
- **Caching `Scalar.Text(ids[j])` across the two passes.** Precomputing it eagerly would move a possible exception ahead of earlier `Fire` side effects. The gain is negligible, so it was left out.
- **Hoisting the `politics.eventsOff` lookup out of the dispatch loop.** `Fire` could change it between actions, so it stays inside the loop.

2. **Risks**

- **Change 1:** this is only identical if constructing `NativeWorld.NumericColumn` has no side effects. It also requires that nothing other than the dispatch step (`Fire`/`Reason`/`Open`) changes `banks`, `central`, `progress.feed`, `nations` or `events.drain` during `Run`. The original code's own comment implies both. If `NumericColumn` copies data eagerly instead of referencing it, reuse is still identical, because no writes reach those columns while `pending == 0`.
- **Changes 2 and 3:** none.

3. **Optimised file**

```csharp
using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeEvents
    {
        public static void Run(NativeWorld w,JArray reasons,JObject scratch,bool enabled=true)
        {
            Cards(w,reasons,scratch);
            var s=w.State; var e=s["events"]; var banks=s["banks"];
            int week=Scalar.Integer(s["week"]), count=Scalar.Integer(s["dims"]["nNations"]);
            if(e?["goldRing"] is JObject ring && banks?["gold"] is JObject gold)
            {
                var values=w.Column<double>(ring); var current=w.Column<double>(gold);
                if(!(e["drain"] is JObject)) e["drain"]=w.AddColumn(new byte[count]);
                var drain=w.Column<byte>(e["drain"]);
                int slot=week%13;
                for(int n=0,i=slot;n<count;n++,i+=13)
                {
                    double before=values[i],now=current[n];
                    drain[n]=(byte)(before>0 && (before-now)/before>.1?1:0);
                    values[i]=now;
                }
            }
            if(!enabled || !(e?["ids"] is JArray ids)) return;
            int stride=Math.Max(count,Scalar.Integer(s["dims"]["nStates"]));
            var stage=w.Column<sbyte>(e["stage"]); var last=w.Column<int>(e["last"]);
            var actions=new int[count];
            NativeWorld.NumericColumn Column(JToken root,string field) =>
                new NativeWorld.NumericColumn(w,(root as JObject)?[field] as JObject);

            // Bound inputs. Fire/Reason (the only code that can modify a later event's
            // inputs) run only when an event has pending actions; until then the binding
            // is identical to what a rebind would produce, so it is reused.
            bool bound=false, finance=false;
            NativeWorld.NumericColumn phase=default, panic=default, confidence=default, loss=default,
                capital=default, unemp=default, card=default, standard=default, drains=default;

            for(int pass=0;pass<2;pass++)
            {
                bool closing=pass==1;
                var counters=w.Column<short>(e[closing?"endHold":"hold"]);
                for(int j=0;j<ids.Count;j++)
                {
                    string id=Scalar.Text(ids[j]);
                    bool situation; int openThreshold, cooldown;
                    switch(id)
                    {
                        case "M01": situation=false; openThreshold=8;  cooldown=156; break;
                        case "M03": situation=false; openThreshold=1;  cooldown=52;  break;
                        case "M04": situation=true;  openThreshold=1;  cooldown=0;   break;
                        case "M06": situation=true;  openThreshold=13; cooldown=156; break;
                        case "M07": situation=false; openThreshold=4;  cooldown=156; break;
                        default: continue;
                    }
                    if(closing && !situation) continue;
                    int offset=j*stride;
                    int threshold=closing?13:openThreshold;
                    // Fire can modify a later event's inputs. Bind for one event,
                    // advance all nations, then dispatch actions in nation order.
                    if(!bound)
                    {
                        finance=banks is JObject && s["central"] is JObject;
                        phase=Column(banks,"phase"); panic=Column(banks,"panic");
                        confidence=Column(banks,"conf"); loss=Column(banks,"loss12");
                        capital=Column(banks,"capital"); unemp=Column(s["progress"]?["feed"],"unemp");
                        card=Column(s["central"],"card"); standard=Column(s["nations"],"standard");
                        drains=Column(e,"drain");
                        bound=true;
                    }
                    int pending=0;
                    for(int n=0;n<count;n++)
                    {
                        int i=offset+n, held=counters[i];
                        if(EventTriggers.Advance(id,closing,finance,threshold,week,cooldown,
                            ref held,stage[i]!=0,last[i],Convert.ToInt32(phase.At(n,-1)),Convert.ToInt32(panic.At(n,-1)),
                            confidence.At(n),unemp.At(n),loss.At(n),capital.At(n),Convert.ToInt32(card.At(n,-1)),
                            Convert.ToInt32(standard.At(n,-1)),Convert.ToInt32(drains.At(n)))) actions[pending++]=n;
                        counters[i]=(short)held;
                    }
                    if(pending==0) continue;
                    bound=false; // dispatch may change state: rebind before the next event
                    for(int k=0;k<pending;k++)
                    {
                        int n=actions[k];
                        if(closing)
                        {
                            stage[offset+n]=0;
                            Reason(w,reasons,n,id,"end",n,Factor("end_weeks",threshold));
                            continue;
                        }
                        if(s["politics"] is JObject p && (Scalar.OptionalInteger(p["eventsOff"])??1)==1) continue;
                        last[offset+n]=week;
                        if(situation) stage[offset+n]=1;
                        Fire(w,reasons,scratch,n,id,situation);
                    }
                }
            }
        }

        static void Fire(NativeWorld w,JArray reasons,JObject scratch,int n,string id,bool situation)
        {
            var s=w.State; var banks=s["banks"];
            JObject Bank(string field) => Factor(field,Value(w,banks,field,n));
            var factors=id switch {
                "M01"=>new[]{Factor("phase","overheating")},
                "M03"=>new[]{Bank("loss12"),Bank("capital"),Bank("conf")},
                "M04"=>new[]{Bank("conf"),Bank("loss12")},
                "M06"=>new[]{banks?["phase"] is JObject?Bank("phase"):Factor("phase",null),
                    Factor("unemp",Value(w,s["progress"]["feed"],"unemp",n))},
                _=>new[]{Bank("gold")}
            };
            Reason(w,reasons,n,id,"fire",n,factors);
            var spec=new JObject { ["event"]=id,["nation"]=n,["kind"]=situation?"situation":"event" };
            if(id=="M06" && OfferedChoices(w,spec).Count<=1)
            {
                Alert(w,new JObject { ["kind"]="gazette",["event"]=id,["nation"]=NationId(w,n) });
                Reason(w,reasons,n,id,"auto",-1,Factor("choice","A"));
                return;
            }
            if((id=="M03"||id=="M04") && s["ai"] is JObject ai &&
                (ai["override"]?["nations"] is JArray ? Value(w,ai,"isAI",n)==1 : Scalar.OptionalInteger(s["setup"]?["player"])!=n)) return;
            Open(w,reasons,scratch,spec);
        }
    }
}
```