# NativePoliticsCampaigns.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePoliticsCampaigns.cs`
- JavaScript reference: `core/politics/campaigns.js`
- Model: claude-opus-5-5 (high effort); 11843 tokens in, 11515 out, about $0.28
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

This file is thin orchestration over `JObject` state. The heavy work (`Odds`, `NativeMoney.HhPayIn`, `DrawCampaignEvent`, `Enact`) lives in other files and gets no faster here. No order-of-magnitude change is available in this file without changing the campaign storage format. What remains are safe constant-factor gains, largest first (all estimates unmeasured):

1. **Hot-path restructuring (checkpoint step).** Each step re-read `progress`, `next`, `phase` and `setbacks` with repeated `JObject` lookups and `Scalar` conversions. These are now read once into locals and written back unchanged. Expected ~1.3–1.5× on this file's share of step time.
2. **Allocations (per nation).** `new[]{"phase","setbacks","checks"}` and `new[]{"mods","fired"}` were allocated, then enumerated, for every nation. They are replaced by an unrolled helper that adds missing keys in the same order. Removes two arrays and two enumerators per nation; ~1.1× on per-nation setup.
3. **Allocations (history string).** `Scalar.Text(c["hist"])+char.ToUpperInvariant(last[0])` is replaced by a concat with constant `"P"`/`"A"`/`"S"`/`"D"`. This avoids the char-to-string conversion and any boxing. The result string is identical. Small gain per checkpoint.
4. **Hoisting invariants (nation loop).** Three things are now computed once per call instead of per nation:
   - `nNations` (the JS reference also reads it once, before the loop);
   - `new GameDate(week).WeekOfMonth+1`;
   - the `politics` random stream (this was already hoisted).
   Small gain, scaling with nation count.
5. **Hoisting and fewer lookups (`CampaignCapital`).** The capital index was looked up twice; it is now looked up once. In the fallback scan, `nStates` and the `states.nation` column token were re-fetched every iteration; they are now fetched once. Expected ~2× on the fallback scan, which only runs when the capital is missing.
6. **Allocations (promises).** When every promise is still pending, the original deep-cloned each promise into a new `JArray` (adding a token that already has a parent clones it). The new code now:
   - skips the rebuild in that common case, leaving content identical;
   - otherwise rebuilds exactly as before.

   Small gain, only when there are promises.

Everything else is kept exactly as it was:
- token types written back (e.g. `progress=1` stays an integer, and `Math.Min` still yields a double);
- token cloning on `reasons.Add`, and reuse of the `actor` object;
- the RNG draw order and break/continue semantics;
- NaN `progress` handling.

## Risks

- **Change 6 (promises):** when no promise is dropped, `p["promises"]` remains the original `JArray` with the original promise objects. The original replaced it with a new array of clones. Serialized content is identical. Only reference identity differs, which matters only if other code holds references to the old array or its elements expecting them to be detached.
- **Change 4 (`nNations` hoist):** this matches the JS reference. It would differ from the old C# only if something inside the loop changed `dims.nNations` mid-call, which nothing should do.
- **Not attempted:**
  - caching `Odds` across steps, because it depends on world state mutated by payments and events;
  - converting campaign records from `JObject` to typed structs. This is the change with real large gains, but it requires changing `NativeWorld` state storage and the other `NativePolitics` partial files.

```csharp
using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using static Ledger.Simulation.CampaignFields;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        public static string Interference(NativeWorld w,int n)
        {
            var x=NativeImposition.Pending(w,n);
            return Scalar.Text(x?["stage"])!="open"?null:Scalar.Integer(x["enacted"])!=0?"cancel":"start";
        }
        internal static void CampaignRetry(NativeWorld w,int n,JObject c)
        {
            if(c["lg"].Type!=JTokenType.Integer)return;
            var p=w.State["politics"];
            int width=w.Data["laws"]["rows"].Count(), size=width*Scalar.Integer(w.State["dims"]["nNations"]);
            if(!(p["lockUntil"] is JObject)||w.Column(p["lockUntil"]).Length!=size)p["lockUntil"]=w.AddColumn(new int[size]);
            Put(w,p["lockUntil"],n*width+LawRow(w,Scalar.Integer(c["lg"]),Scalar.Integer(c["target"])),Scalar.Integer(w.State["week"])+104);
        }
        static void CampaignFail(NativeWorld w,JArray reasons,int n,JObject c)
        {
            w.State["politics"]["campaign"][n]=null;
            CampaignRetry(w,n,c);
            reasons.Add(new JObject { ["week"]=w.State["week"], ["kind"]="law", ["actor"]=new JObject { ["type"]="nation",
                ["id"]=Country(w,n) }, ["act"]="fail", ["amount"]=c["spent"],
                ["because"]=new JArray { new JObject { ["factor"]="setbacks", ["value"]=c["setbacks"] },
                new JObject { ["factor"]="checks", ["value"]=c["checks"] } } });
            Notice(w,new JObject{["kind"]="campaign-failed",["nation"]=Country(w,n),["code"]="setbacks"});
        }
        public static double WeeklyCost(NativeWorld w,JObject pin,int n)=>.006*Scalar.Real(pin["weekOutput"][n])*PVal(w,"campaignCostMult",n);
        static int CampaignCapital(NativeWorld w,int n)
        {
            string id=Scalar.Text(w.Data["nations"]["rows"][n]["capital"]);
            if(id!=null)
            {
                var idx=w.Data["states"]["index"][id];
                if(idx!=null)return Scalar.Integer(idx);
            }
            int nStates=Scalar.Integer(w.State["dims"]["nStates"]);
            var nationCol=w.State["states"]["nation"];
            for(int s=0;s<nStates;s++)if(Read(w,nationCol,s)==n)return s;
            return -1;
        }
        static void CampaignFinish(NativeWorld w,JArray reasons,JObject scratch,int n,JObject c,JObject odds)
        {
            int week=Scalar.Integer(w.State["week"]);
            w.State["politics"]["campaign"][n]=null;
            var because=new JArray();
            void Add(string factor,JToken value)=>because.Add(new JObject{["factor"]=factor,["value"]=value});
            Add("support",odds["S"]);Add("weeks",week+1-Scalar.Integer(c["start"]));Add("checks",c["checks"]);Add("cost",c["spent"]);
            if(c["lg"].Type==JTokenType.Integer)
            {
                Enact(w,reasons,scratch,n,Scalar.Integer(c["lg"]),Scalar.Integer(c["target"]),"campaign",because);
                return;
            }
            string tax=(Scalar.Text(c["lg"])).Substring(4);
            int t=Array.IndexOf(Taxes,tax);
            if(w.State["fiscal"] is JObject f&&t>=0)
            {
                int i=n*5+t;
                Put(w,f["on"],i,1);
                if(Read(w,f["passed"],i)==0){Put(w,f["passed"],i,1);Put(w,f["onWeek"],i,week);}
            }
            reasons.Add(new JObject { ["week"]=week, ["kind"]="law", ["actor"]=new JObject { ["type"]="nation",
                ["id"]=Country(w,n) }, ["act"]="enact", ["target"]=new JObject { ["type"]="tax", ["id"]=tax }, ["amount"]=1,
                ["because"]=because });
            Notice(w,new JObject{["kind"]="law-enacted",["nation"]=Country(w,n),["tax"]=tax});
        }
        static void ZeroIfMissing(JObject c,string key)
        {
            var t=c[key];
            if(t==null||t.Type==JTokenType.Null)c[key]=0;
        }
        static void ArrayIfMissing(JObject c,string key)
        {
            if(!(c[key] is JArray))c[key]=new JArray();
        }
        public static void Campaigns(NativeWorld w,JArray reasons,JObject scratch)
        {
            var p=w.State["politics"];int week=Scalar.Integer(w.State["week"]);
            var rng=w.Random["politics"];
            var pin=scratch["politicsPin"] as JObject??Gather(w);
            int nNations=Scalar.Integer(w.State["dims"]["nNations"]);
            int weekOfMonthSteps=new GameDate(week).WeekOfMonth+1;
            for(int n=0;n<nNations;n++)
            {
                if(!(p["campaign"][n] is JObject c))continue;
                var lg=c["lg"];int target=Scalar.Integer(c["target"]);
                if(!Convert.ToBoolean((object)(c["imposed"] as JValue)?.Value)&&MovementRequired(w,n,lg,target))continue;
                ZeroIfMissing(c,"phase");ZeroIfMissing(c,"setbacks");ZeroIfMissing(c,"checks");
                ArrayIfMissing(c,"mods");ArrayIfMissing(c,"fired");
                double cost=WeeklyCost(w,pin,n);
                int cap=CampaignCapital(w,n),steps=Math.Min(weekOfMonthSteps,week+1-Scalar.Integer(c["start"]));
                var actor=new JObject { ["type"]="nation", ["id"]=Country(w,n) };
                for(int j=0;j<steps;j++)
                {
                    var o=Odds(w,n,lg,target,c);
                    if(!(Scalar.OptionalInteger(c["next"])>0))c["next"]=o["interval"];
                    if(Read(w,w.State["nations"]["treasury"],n)>=cost)
                    {
                        if(cost>0&&cap>=0)
                        {
                            double paid=NativeMoney.HhPayIn(w,4,n,cap,cost,new JObject{["prof"]="professionals"});
                            if(w.State["fiscal"] is JObject)NativePublicFinance.BookSpend(w,n,13,paid);
                        }
                        c["paidWeeks"]=Scalar.Integer(c["paidWeeks"])+1;c["spent"]=Scalar.Real(c["spent"])+cost;
                        Put(w,p["spent"],n,PVal(w,"spent",n)+cost);
                        if(Scalar.Integer(c["stalled"])!=0)
                        {
                            c["stalled"]=0;
                            reasons.Add(new JObject { ["week"]=week, ["kind"]="law", ["actor"]=actor, ["act"]="resume", ["amount"]=cost });
                        }
                        double progress=Scalar.Real(c["progress"]);
                        if(progress<1)
                        {
                            int next=Scalar.Integer(c["next"])-1;
                            c["next"]=next;
                            if(next<=0)
                            {
                                double x=rng.Next(),pass=Scalar.Real(o["pass"]),adv=Scalar.Real(o["adv"]),stall=Scalar.Real(o["stall"]);
                                c["checks"]=Scalar.Integer(c["checks"])+1;c["next"]=o["interval"];
                                string last,letter;
                                int setbacks=Scalar.Integer(c["setbacks"]);
                                double newProgress=progress;
                                if(x<pass){c["progress"]=1;newProgress=1;last="pass";letter="P";}
                                else if(x<pass+adv)
                                {
                                    int phase=Scalar.Integer(c["phase"])+1;
                                    c["phase"]=phase;last="advance";letter="A";
                                    newProgress=Math.Min(1,phase/3d);
                                    c["progress"]=newProgress;
                                }
                                else if(x<pass+adv+stall){setbacks++;c["setbacks"]=setbacks;last="stall";letter="S";}
                                else {last="debate";letter="D";}
                                c["last"]=last;c["hist"]=Scalar.Text(c["hist"])+letter;
                                reasons.Add(new JObject { ["week"]=week, ["kind"]="law", ["actor"]=actor, ["act"]="checkpoint",
                                    ["amount"]=c["phase"], ["because"]=new JArray { new JObject { ["factor"]=last, ["value"]=1 },
                                    new JObject { ["factor"]="pass", ["value"]=pass }, new JObject { ["factor"]="advance",
                                    ["value"]=adv }, new JObject { ["factor"]="stall", ["value"]=stall },
                                    new JObject { ["factor"]="setbacks", ["value"]=c["setbacks"] } } });
                                if(setbacks>=3){CampaignFail(w,reasons,n,c);break;}
                                if(newProgress<1&&last!="pass")
                                {
                                    DrawCampaignEvent(w,reasons,scratch,pin,n,c,last);
                                    if(!ReferenceEquals(p["campaign"][n],c))break;
                                }
                            }
                        }
                        else if(progress>=1)c["hist"]=Scalar.Text(c["hist"])+"h";
                    }
                    else
                    {
                        c["unpaid"]=Scalar.Integer(c["unpaid"])+1;c["hist"]=Scalar.Text(c["hist"])+"u";
                        if(Scalar.Integer(c["stalled"])==0)
                        {
                            c["stalled"]=1;
                            reasons.Add(new JObject { ["week"]=week, ["kind"]="law", ["actor"]=actor, ["act"]="stall", ["amount"]=cost });
                            Notice(w,new JObject{["kind"]="campaign-stalled",["nation"]=actor["id"]});
                        }
                    }
                    if(Scalar.Real(c["progress"])<1)continue;
                    c["progress"]=1;
                    if(lg.Type==JTokenType.Integer)
                    {
                        int lgi=Scalar.Integer(lg);
                        if(lgi==2&&Read(w,w.State["nations"]["standard"],n)==3&&target!=3&&!ReservesOk(w,n))
                        {
                            if(Scalar.Integer(c["held"])==0){c["held"]=1;Notice(w,new JObject{["kind"]="reserves-short",["nation"]=actor["id"]});}
                            continue;
                        }
                        if(CampaignGate(w,n,lgi,target)!=null)
                        {
                            p["campaign"][n]=null;
                            Notice(w,new JObject{["kind"]="campaign-failed",["nation"]=actor["id"],["code"]="gate"});
                            break;
                        }
                    }
                    CampaignFinish(w,reasons,scratch,n,c,o);
                    break;
                }
            }
            NativeImposition.Month(w,reasons,scratch);
            var promises=p["promises"];
            JArray keep=null;
            bool dropped=false;
            int count=0;
            foreach(var pr in promises)
            {
                if(PVal(w,"law",21*Scalar.Integer(pr["nation"])+Scalar.Integer(pr["lg"]))==Scalar.Integer(pr["step"]))
                {
                    if(!dropped)StartKeep(ref keep,ref dropped,promises,count);
                    count++;
                    continue;
                }
                if(week>Scalar.Integer(pr["by"]))
                {
                    if(!dropped)StartKeep(ref keep,ref dropped,promises,count);
                    ((JArray)p["memory"]).Add(new JObject{["nation"]=pr["nation"],["group"]=pr["group"],
                        ["value"]=-4,["until"]=week+260,["code"]="promise_broken"});
                }
                else if(dropped)keep.Add(pr);
                count++;
            }
            if(dropped||!(promises is JArray))
            {
                if(keep==null)
                {
                    keep=new JArray();
                    foreach(var pr in promises)keep.Add(pr);
                }
                p["promises"]=keep;
            }
        }
        // Builds the kept list from the first `count` items (all kept so far) once the first drop occurs.
        static void StartKeep(ref JArray keep,ref bool dropped,JToken promises,int count)
        {
            dropped=true;
            keep=new JArray();
            int i=0;
            foreach(var pr in promises)
            {
                if(i>=count)break;
                keep.Add(pr);
                i++;
            }
        }
    }
}
```