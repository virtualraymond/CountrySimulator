# NativeEvents.Choices.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeEvents.Choices.cs`
- JavaScript reference: `core/progress/events.js`
- Model: claude-opus-5-5 (high effort); 6159 tokens in, 12686 out, about $0.28
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **H07 grain-order loop: hoisted column resolution** (hot-path restructuring / data layout). Unmeasured estimate: ~3–10× for H07 on maps with many states.
   - Before, every state iteration did these lookups again: `s["dims"]["nStates"]`, the `states.nation` lookup plus `w.Column`, `dims.nGoods`, `goods.index.grain`, `markets.demand` lookup plus `w.Column`, and `stocks.store` lookup plus `w.Column`. That is up to 3 `Column` resolutions and about 10 string-keyed lookups per state.
   - Now each is resolved once.
   - The first-use order is unchanged. `nStates` is read first. The nation column is read only if `nStates > 0`. `nGoods`, `grain`, the demand column and the store column are read at the first matching state. `w.Data["states"]["rows"]` is read at the first positive `want`.
   - So the same lookups run in the same order, and any exceptions from malformed data happen where they did before.
2. **`Stale` no longer builds JArrays** (allocations). Unmeasured estimate: ~1.5–2× for `Stale` on M/H events.
   - The choice logic now produces a small bitmask (`ChoiceMask`). `OfferedChoices` and `Choices` turn the mask into a `JArray`. `Stale` ignores it.
   - Every evaluation of `Value`, `Scalar` and `DomainChoices` is identical and runs in the original order.
   - Choices are always added in A → B → C order, so building the array from the mask gives the same element order.
3. **H07 stop-timer args built directly instead of via `DeepClone`** (allocations). Unmeasured estimate: small, under 10% of H07.
   - The new `JObject` has the same properties in the same order: `state` (a clone of the same id token), `good="grain"`, `qtyWeek=0` (the same implicit int→`JValue` conversion).
   - The serialized output is identical.
4. **M03: reuse the `w.Data["techs"]` token** (hot-path, micro). Unmeasured estimate: negligible.
   - Removes one repeated lookup. The value is the same.

## Risks

- **Change 1:** this assumes `w.Column(col)` returns a result that stays valid across the loop. The only things that happen during the loop are `Queue` (appends to `w.Inbox`) and `Timer` (appends to `events.timers`). Neither touches the `states`, `markets` or `stocks` columns. If `Column` has hidden side effects that must repeat on every call, behaviour could differ. No such effects are visible in this file.
- **Change 1:** the nation value of the first matching state is read twice. This is harmless provided `NumberAt` is a pure read.

## Optimised file

```csharp
using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeEvents
    {
        static double Value(NativeWorld w,JToken root,string field,int i,double fallback=0)
        {
            if(!(root is JObject) || !(root[field] is JObject col)) return fallback;
            return NativeWorld.NumberAt(w.Column(col), i);
        }
        static JObject ColumnObject(JToken root,string field) =>
            root is JObject o && o[field] is JObject c ? c : null;
        static double ReliefCap(NativeWorld w,int n) => Value(w,w.State["nations"],"publicSpending",n) switch
        {
            1=>1.25, 2=>1.5, _=>1
        };

        public static JArray OfferedChoices(NativeWorld w,JObject card) => Choices(w,card,out _);

        public static bool Stale(NativeWorld w,JObject card)
        {
            ChoiceMask(w,card,out bool stale,out _);
            return stale;
        }

        static JArray DomainChoices(NativeWorld w,JObject card,out bool stale,JArray reasons=null,JObject scratch=null,string choice=null)
        {
            JArray choices=null;
            stale=false;
            LawCards(w,card,ref choices,ref stale,reasons,scratch,choice);
            if(choices==null) PoliticalCards(w,card,ref choices,ref stale,reasons,scratch,choice);
            if(choices==null) DiplomaticCards(w,card,ref choices,ref stale,reasons,scratch,choice);
            return choices;
        }

        const int ChA=1, ChB=2, ChC=4, ChBond=8, ChDomain=16;

        static int ChoiceMask(NativeWorld w,JObject card,out bool stale,out JArray domain)
        {
            stale=false; domain=null;
            var s=w.State; var f=s["fiscal"]; var banks=s["banks"];
            int n=Scalar.Integer(card["nation"]);
            int m=ChA;
            double banking=Value(w,s["nations"],"banking",n);
            bool rate=banks is JObject && s["central"] is JObject && banking==3;
            switch(Scalar.Text(card["event"]))
            {
                case "M01": if(rate) m|=ChB; break;
                case "M03":
                    if(rate)
                    {
                        var techs=w.Data["techs"];
                        if(techs?["index"]?["T-38"] is JToken t &&
                            Value(w,s["nations"],"tech",n*((JArray)techs["rows"]).Count+Scalar.Integer(t))==1 &&
                            Value(w,banks,"capital",n)>0) m|=ChB;
                    }
                    if(banking>=2) m|=ChC;
                    break;
                case "M04":
                    if(rate) m|=ChB;
                    if(Value(w,s["nations"],"standard",n)==2) m|=ChC;
                    break;
                case "M06":
                    if(f is JObject && Value(w,f,"forced",n)==0)
                    {
                        if(Value(w,f,"works",n)==0) m|=ChB;
                        if(Value(w,f,"level",18*n+7)<ReliefCap(w,n)-1e-9) m|=ChC;
                    }
                    break;
                case "M07": return rate?(ChA|ChB|ChC):(ChB|ChC);
                case "M09": return Scalar.Text(card["stage"])=="default"?ChBond:0;
                case "H01": case "H03": break;
                case "H02": m|=ChB; if(s["politics"] is JObject) m|=ChC; break;
                case "H07": if(w.Data["goods"]?["index"]?["grain"]!=null) m|=ChB; break;
                case "H08": if(f is JObject) m|=ChB|ChC; break;
                case "H09": if(f is JObject) m|=ChC; break;
                default:
                    domain=DomainChoices(w,card,out stale);
                    return ChDomain;
            }
            return m;
        }

        static JArray Choices(NativeWorld w,JObject card,out bool stale)
        {
            int m=ChoiceMask(w,card,out stale,out JArray domain);
            if(m==ChDomain) return domain;
            if(m==ChBond) return new JArray("reschedule","partial","full");
            var choices=new JArray();
            if((m&ChA)!=0) choices.Add("A");
            if((m&ChB)!=0) choices.Add("B");
            if((m&ChC)!=0) choices.Add("C");
            return choices;
        }

        static void Apply(NativeWorld w,JArray reasons,JObject scratch,JObject card,string choice,string action)
        {
            int n=Scalar.Integer(card["nation"]);
            string id=Scalar.Text(card["event"]);
            var s=w.State; var nation=NationId(w,n); int week=Scalar.Integer(s["week"]);
            void Issue(string kind,JObject args) => Dispatch(w,reasons,scratch,kind,nation,args,"event");
            void Queue(string kind,JObject args) => w.Inbox.Add(new JObject { ["kind"]=kind,["nation"]=nation,["src"]="event",["args"]=args });
            void Timer(int delay,string kind,JObject args) => ((JArray)s["events"]["timers"]).Add(new JObject {
                ["week"]=week+delay,["nation"]=n,["kind"]=kind,["args"]=args });
            bool applied=false;
            if(choice!=null) switch(id)
            {
                case "M01": case "M04": case "M07":
                    if(id=="M07"?choice=="A":choice=="B")
                    {
                        double rate=Value(w,s["central"],"rateTarget",n);
                        Issue("setBankRate",new JObject { ["rate"]=id=="M04"?Math.Max(.02,rate-.02):Math.Min(.1,rate+(id=="M01"?.01:.02)) });
                        Timer(26,"setBankRate",new JObject { ["auto"]=true });
                    }
                    else if(choice=="C")
                    {
                        if(id=="M04") Issue("crisisCard",new JObject { ["card"]="suspend_gold" });
                        else Issue("suspendGold",new JObject());
                    }
                    else if(id=="M07") goto case "M09";
                    break;
                case "M03":
                    Issue("crisisCard",new JObject { ["card"]=choice=="A"?"fail":choice=="B"?"lend":"bailout" });
                    break;
                case "M06":
                    if(choice=="B") Issue("set_works",new JObject { ["on"]=true });
                    if(choice=="C") Issue("set_spending",new JObject { ["line"]="relief",["level"]=ReliefCap(w,n) });
                    break;
                case "M09":
                    BondChoice(w,card,reasons,scratch,choice,ref applied);
                    if(!applied) throw new InvalidOperationException("Missing bond event "+id);
                    break;
                case "H01": case "H03": break;
                case "H02":
                    if(choice=="C") goto case "H08";
                    if(choice=="B" && w.Data["goods"]?["index"]?["grain"]!=null)
                        Queue("override",new JObject { ["kind"]="export_ban",["good"]="grain",
                            ["state"]=w.Data["states"]["rows"][Scalar.Integer(card["unit"])]["id"],["weeks"]=26 });
                    break;
                case "H07":
                {
                    if(choice!="B") break;
                    int nStates=Scalar.Integer(s["dims"]["nStates"]);
                    if(nStates<=0) break;
                    var natObj=ColumnObject(s["states"],"nation");
                    var natCol=natObj!=null?w.Column(natObj):default;
                    int state=0;
                    while(state<nStates && (natObj!=null?NativeWorld.NumberAt(natCol,state):0)!=n) state++;
                    if(state>=nStates) break;
                    int nGoods=Scalar.Integer(s["dims"]["nGoods"]);
                    int grain=Scalar.Integer(w.Data["goods"]["index"]["grain"]);
                    var demObj=ColumnObject(s["markets"],"demand");
                    var demCol=demObj!=null?w.Column(demObj):default;
                    var stoObj=ColumnObject(s["stocks"],"store");
                    var stoCol=stoObj!=null?w.Column(stoObj):default;
                    JToken rows=null;
                    for(;state<nStates;state++)
                    {
                        if((natObj!=null?NativeWorld.NumberAt(natCol,state):0)!=n) continue;
                        int i=state*nGoods+grain;
                        double demand=demObj!=null?NativeWorld.NumberAt(demCol,i):0;
                        double store=stoObj!=null?NativeWorld.NumberAt(stoCol,i):0;
                        double want=13*Math.Max(0,demand)-store;
                        if(!(want>0)) continue;
                        if(rows==null) rows=w.Data["states"]["rows"];
                        var sid=rows[state]["id"];
                        var args=new JObject { ["state"]=sid,["good"]="grain",["qtyWeek"]=want/13 };
                        Queue("set_store_order",args);
                        var stop=new JObject { ["state"]=sid,["good"]="grain",["qtyWeek"]=0 };
                        Timer(14,"set_store_order",stop);
                    }
                    break;
                }
                case "H08": case "H09":
                    if(choice=="A") break;
                    HarvestChoice(w,card,reasons,scratch,choice,ref applied);
                    if(!applied) throw new InvalidOperationException("Missing harvest event "+id);
                    break;
                default:
                    if(DomainChoices(w,card,out _,reasons,scratch,choice)==null)
                        throw new InvalidOperationException("Missing event "+id);
                    break;
            }
            Reason(w,reasons,n,id,action,Scalar.Integer(card["id"]),Factor("choice",choice));
        }
    }
}
```