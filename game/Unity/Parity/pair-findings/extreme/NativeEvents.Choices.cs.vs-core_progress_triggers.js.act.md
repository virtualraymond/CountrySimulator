# NativeEvents.Choices.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeEvents.Choices.cs`
- JavaScript reference: `core/progress/triggers.js`
- Model: claude-opus-5-5 (high effort); 7525 tokens in, 11378 out, about $0.26
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Allocations, `Choices`** (also on the `OfferedChoices` and `Stale` paths): `new JArray("A")` used to be built before the switch. For M07, M09 and every domain card (the `default` branch) it was then thrown away. It is now created only in the cases that return it. This saves one `JArray`, one `JValue` and the backing list per call on those paths. Estimated 10–30% faster for those calls (unmeasured).
2. **Hot-path restructuring, `Apply` H07 grain loop:**
   - The loop bound `Scalar.Integer(s["dims"]["nStates"])` was re-evaluated on every iteration. It is now read once.
   - The `s["states"]["nation"]`, `s["markets"]["demand"]` and `s["stocks"]["store"]` column objects were looked up again for every state (two dictionary lookups plus type checks each). They are now resolved once before the loop.
   - `nGoods`, the grain index and `Data.states.rows` are cached on the first state that needs them. They are still read lazily, in the original order, so a missing key fails exactly where it did before.
   - Estimated 2–3× less loop overhead outside `w.Column`/`NumberAt` (unmeasured). This is a rare, one-shot path, so the overall gain is small.
3. **Hot-path restructuring, `Choices`:** `s["nations"]` is looked up once instead of up to four times. In M03, `w.Data["techs"]` is looked up once instead of twice, still only after `rate` is true. Estimated under 5% (unmeasured).
4. **Not done (needs knowledge of other files):**
   - `banking` could be computed lazily. It is only needed for M01/M03/M04/M07, yet it is evaluated for every card, including all domain cards.
   - `Stale` could short-circuit to `false` for the fixed event ids.
   - `w.Column(col)` could be hoisted out of the H07 loop.
   
   All three could change whether `w.Column`/`NumberAt` run, and so whether they throw or trigger side effects. Their behaviour isn't visible from this file, so I left them out. Lazy `banking` alone could be a sizeable gain for domain cards if `NumberAt` is known to be pure and never throws.

## Risks

- **Changes 1 and 3:** none. The JSON lookups and constructors involved have no side effects.
- **Change 2:** relies on the H07 loop body (`Queue` → `w.Inbox`, `Timer` → `events.timers`) never replacing `dims.nStates` or the `states`, `markets` or `stocks` column objects. Nothing in this file does that. Failures on missing keys still surface at the same point and in the same order.
- **New helper names:** `ChoiceCol` and `ChoiceAt` are new private names in a partial class. If another `NativeEvents` partial file already declares members with these names, rename them.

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
        // Resolve root[field] as a column object once (same checks as Value); null means "fallback".
        static JObject ChoiceCol(JToken root,string field)
        {
            if(!(root is JObject) || !(root[field] is JObject col)) return null;
            return col;
        }
        static double ChoiceAt(NativeWorld w,JObject col,int i,double fallback=0)
            => col==null ? fallback : NativeWorld.NumberAt(w.Column(col), i);

        static double ReliefCap(NativeWorld w,int n) => Value(w,w.State["nations"],"publicSpending",n) switch
        {
            1=>1.25, 2=>1.5, _=>1
        };

        public static JArray OfferedChoices(NativeWorld w,JObject card) => Choices(w,card,out _);

        public static bool Stale(NativeWorld w,JObject card)
        {
            Choices(w,card,out bool stale);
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

        static JArray Choices(NativeWorld w,JObject card,out bool stale)
        {
            stale=false;
            var s=w.State; var f=s["fiscal"]; var banks=s["banks"];
            int n=Scalar.Integer(card["nation"]);
            var nations=s["nations"];
            double banking=Value(w,nations,"banking",n);
            bool rate=banks is JObject && s["central"] is JObject && banking==3;
            JArray choices;
            switch(Scalar.Text(card["event"]))
            {
                case "M01":
                    choices=new JArray("A");
                    if(rate) choices.Add("B");
                    break;
                case "M03":
                    choices=new JArray("A");
                    if(rate && w.Data["techs"] is JToken techs && techs["index"]?["T-38"] is JToken t &&
                        Value(w,nations,"tech",n*((JArray)techs["rows"]).Count+Scalar.Integer(t))==1 &&
                        Value(w,banks,"capital",n)>0) choices.Add("B");
                    if(banking>=2) choices.Add("C");
                    break;
                case "M04":
                    choices=new JArray("A");
                    if(rate) choices.Add("B");
                    if(Value(w,nations,"standard",n)==2) choices.Add("C");
                    break;
                case "M06":
                    choices=new JArray("A");
                    if(f is JObject && Value(w,f,"forced",n)==0)
                    {
                        if(Value(w,f,"works",n)==0) choices.Add("B");
                        if(Value(w,f,"level",18*n+7)<ReliefCap(w,n)-1e-9) choices.Add("C");
                    }
                    break;
                case "M07": return rate?new JArray("A","B","C"):new JArray("B","C");
                case "M09": return Scalar.Text(card["stage"])=="default"?new JArray("reschedule","partial","full"):new JArray();
                case "H01": case "H03":
                    choices=new JArray("A");
                    break;
                case "H02":
                    choices=new JArray("A");
                    choices.Add("B");
                    if(s["politics"] is JObject) choices.Add("C");
                    break;
                case "H07":
                    choices=new JArray("A");
                    if(w.Data["goods"]?["index"]?["grain"]!=null) choices.Add("B");
                    break;
                case "H08":
                    choices=new JArray("A");
                    if(f is JObject) { choices.Add("B"); choices.Add("C"); }
                    break;
                case "H09":
                    choices=new JArray("A");
                    if(f is JObject) choices.Add("C");
                    break;
                default: return DomainChoices(w,card,out stale);
            }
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
                    JObject nationCol=ChoiceCol(s["states"],"nation");
                    JObject demandCol=ChoiceCol(s["markets"],"demand");
                    JObject storeCol=ChoiceCol(s["stocks"],"store");
                    bool indexed=false; int nGoods=0, grain=0;
                    JToken stateRows=null;
                    for(int state=0;state<nStates;state++)
                    {
                        if(ChoiceAt(w,nationCol,state)!=n) continue;
                        if(!indexed)
                        {
                            nGoods=Scalar.Integer(s["dims"]["nGoods"]);
                            grain=Scalar.Integer(w.Data["goods"]["index"]["grain"]);
                            indexed=true;
                        }
                        int i=state*nGoods+grain;
                        double want=13*Math.Max(0,ChoiceAt(w,demandCol,i))-ChoiceAt(w,storeCol,i);
                        if(!(want>0)) continue;
                        if(stateRows==null) stateRows=w.Data["states"]["rows"];
                        var args=new JObject { ["state"]=stateRows[state]["id"],["good"]="grain",["qtyWeek"]=want/13 };
                        Queue("set_store_order",args);
                        var stop=(JObject)args.DeepClone(); stop["qtyWeek"]=0;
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