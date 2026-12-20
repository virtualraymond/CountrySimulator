# ExplanationViewsStaff.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ExplanationViewsStaff.cs`
- JavaScript reference: `worker/explain/staff.js`
- Model: claude-opus-5-5 (high effort); 16746 tokens in, 12012 out, about $0.31
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked by expected gain. All estimates are unmeasured. The dominant per-call cost is `NativeLabour.StaffForecast`: `Signals`, plus `w.Fork()` whenever the staff list does not match. I could not safely change that from this file (see Risks), so the gains below are modest constant-factor ones.

1. **Allocations, bwage path.** `Where`/`GroupBy`/`Select`/`First` is replaced by two plain passes over `jobs` with a small seen-list.
   - The first pass evaluates `lad`, then `p`, for every line before any output is built, exactly as the `GroupBy` lookup did. Exceptions therefore surface at the same point.
   - The second pass emits in first-appearance order, same as the original.
   - This removes the lookup, grouping, enumerator and delegate allocations. Expected: about 1.3–2× on the bwage line-building part, or about 3–8% of a whole bwage call.
2. **Allocations, all four building kinds.** `Links` no longer uses `keys.Select(x=>x+":"+bid)`, which allocated a closure, a delegate and an enumerator. It now adds the same strings to the `JArray` in a loop. Same items in the same order. Expected: about 2–5% of a call.
3. **Hot-path hoisting, bstaff loop.**
   - Per iteration the original did `(string)tau`, `tau.Type` and `(double)tau`. These are now evaluated once, only when `jobs.Count>0`, in the same order. A null or invalid `tau` therefore throws exactly where the first iteration would have thrown.
   - `sig["dm"]` is fetched once.
   - Expected: about 2–4% of a bstaff call; more with many staff lines.
4. **Hot-path hoisting, staffing loop.** `staff?.Count==jobs.Count` is computed once per call instead of once per line. Expected: under 1–2%.
5. **Fewer repeated JSON lookups.**
   - `moth` is read once instead of twice. Nothing runs between the two reads.
   - `wage` is read once in the wage-fall test, which originally read it twice in one expression.
   - `wage` is read once in the bwage loop, which originally read it once per line. Only pure JSON construction sits in between.
   - Values read before the forecast are never reused after it, because `Signals` runs on the live world.
   - Expected: about 1%.
6. **Allocations, hint string.** The hint is built with `string.Concat` of three strings, which avoids char boxing on older compilers. Identical text. Expected: negligible.

## Risks

- **None of the changes above should alter any value, order, exception or output.**
- **Not done: forking the world.** `StaffForecast` deep-copies the whole world (`w.Fork()`) just to set `emp` and `wage` on one building. Setting them on the live building temporarily and restoring them in `finally` (removing any added properties) would likely be the largest gain by far, perhaps 10× or more per affected call (unmeasured). I left it out because it could change results:
  - If `NativeWorld`, `Signals` or `Pin` keep caches keyed on the world or derived from `emp`/`wage`, results could differ.
  - It also changes thread-safety if views run concurrently with the simulation.
  - Doing it needs `NativeWorld.Fork` and `NativeLabour.Signals` checked or changed, for example by adding a `Signals` overload that takes `emp` and `wage` overrides.
- **Not done: passing the staff list through.** `StaffForecast` could be given the already-computed `staff` view to skip one `Employment.View` call. That needs an extra internal overload; the gain is small, so it was not done.

```csharp
using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeLabour
    {
        // Inspect one employer without writing next week's wage or staff to the campaign.
        internal static JObject StaffForecast(NativeWorld w,int index,JArray need,JArray employed)
        {
            var b=(JObject)w.State["buildings"][index];
            if(!(Employment.View(b["emp"]) is JArray staff) || staff.Count!=need.Count || b["wage"]==null)
            {
                w=w.Fork();
                b=(JObject)w.State["buildings"][index];
                b["emp"]=employed;
                b["wage"]??=0;
            }
            var row=new JObject { ["b"]=index,["need"]=need,["emp"]=employed };
            Signals(w,new JArray(row));
            row["tau"]=Pin(w,b)?["tau"];
            return row;
        }
    }

    public sealed partial class ExplanationViews
    {
        static (string word,string icon,string brief) StaffWords(string outlook) => outlook switch {
            "idle"=>("idle: no staff","gear-idle","idle"),
            "plot"=>("subsistence farming","plot",""),
            "public"=>("public: pays the state's going wage, hires to need","treasury","hiring"),
            "unpaid"=>("laying off: its owners could not pay last week","layoff","laying off"),
            "layoff"=>("laying off: the expected margin keeps fewer staff","layoff","laying off"),
            "raise"=>("hiring, and raising wages to fill its vacancies","hire","hiring"),
            "hiring"=>("hiring","hire","hiring"),
            "paused"=>("hiring paused","timer","hiring paused"),
            "staffed"=>("fully staffed","check",""),
            _=>("holding: the expected margin keeps no more staff","gauge","not hiring")
        };
        string StaffProf(int p) => (string)Row("professions",p)?["name"]??p.ToString();
        static JObject StaffFact(string key,string label,string icon,JToken value,string unit,string link=null)
        {
            var extra=StaffUnit(unit);
            if(link!=null) extra["link"]=link;
            return Info(key,label,icon,value,extra);
        }

        partial void Staff(string kind,string[] args,string id,ref JObject entry)
        {
            if(kind=="plots") { entry=StaffPlots(args[0],id);return; }
            if(kind=="typeret") { entry=StaffReturn(args,id);return; }
            if(kind!="bstaff" && kind!="bwage" && kind!="bmargin" && kind!="breserve") return;
            int index=Building(args);
            var b=(JObject)w["buildings"][index]; var a=WeeklyAccount.View(b["acct"]);
            string bid=(string)b["id"], name=StaffName(b);
            bool plot=StaffYes(b["plot"]), active=NativeLabour.IsActive(b);
            string note=plot?"Subsistence farming has no wage, margin or reserve: families eat what they grow.":null;
            double Num(string field,double fallback=0) => (double?)b[field]??fallback;
            JArray Links(params string[] keys)
            {
                var arr=new JArray();
                if(plot) return arr;
                for(int i=0;i<keys.Length;i++) arr.Add(keys[i]+":"+bid);
                return arr;
            }
            var lines=new JArray();
            var jobs=plot ? new JArray() : NativeLabour.Lines(world,b);
            int nJobs=jobs.Count;
            double cap=Math.Max(0,Num("capacity")),run=BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0;
            double moth=Num("moth");
            if(moth>0 && active)
            {
                double k=cap; cap=Math.Max(0,cap-moth);
                run=cap>0 ? Math.Min(1,run*k/cap) : 0;
            }
            var staff=Employment.View(b["emp"]) as JArray;
            bool same=staff!=null && staff.Count==nJobs;
            double employed=0,need=0,full=0,publicReq=0;
            var needs=new JArray();var emps=new JArray();var max=new double[nJobs];
            for(int l=0;l<nJobs;l++)
            {
                double f=max[l]=(double)jobs[l]["perCap"]*cap;
                double e=same ? (double?)staff[l]??0 : 0;
                double target=active?f*Math.Max(run,.35):0;
                full+=f;employed+=e;need+=target;
                needs.Add(target);emps.Add(e);
                publicReq+=Math.Max(0,Math.Min(target-e,.1*f));
            }
            bool pub=(int?)b["ownerType"]==4 || StaffYes(StaffTables.Find("buildings",(string)b["type"])?["public"]);
            var sig=plot || (kind=="bstaff" && (!active || pub)) ? null : NativeLabour.StaffForecast(world,index,needs,emps);
            if(kind=="bwage")
            {
                if(!plot)
                {
                    // Pass 1 (as the GroupBy lookup did): filter on lad > 0, key on p, keep the first line of each p in order.
                    var firsts=new JToken[nJobs];var firstP=new int[nJobs];int nFirst=0;
                    for(int j=0;j<nJobs;j++)
                    {
                        var jl=jobs[j];
                        if(!((double)jl["lad"]>0)) continue;
                        int pk=(int)jl["p"];
                        bool seen=false;
                        for(int q=0;q<nFirst;q++) if(firstP[q]==pk) { seen=true;break; }
                        if(seen) continue;
                        firstP[nFirst]=pk;firsts[nFirst++]=jl;
                    }
                    // Pass 2: one pay line per profession.
                    double wage=nFirst>0?Num("wage"):0;
                    for(int q=0;q<nFirst;q++)
                    {
                        var line=firsts[q];
                        int p=(int)line["p"]; double ladder=(double)line["lad"];
                        lines.Add(StaffFact("p_"+p,$"{StaffProf(p)}: wage × pay ladder {StaffNum(ladder)}","worker",wage*ladder,"money"));
                    }
                    lines.Add(StaffFact("floor","Floor (half the start Laborer wage, welfare, wage laws)","lock",sig["floor"],"money"));
                    if((int?)b["wageWk"]!=null) lines.Add(StaffFact("changed","Last changed in week","calendar",b["wageWk"],"qty"));
                }
                entry=StaffEntry(id,"Wage: "+name,"coin","money",plot?null:b["wage"],lines,Links("bstaff","bmargin"),
                    note??"One wage per building, per Laborer-equivalent staff unit a week; it moves at most 10% at a time, then waits 4 weeks.");
                return;
            }
            if(kind=="bmargin")
            {
                if(!plot) lines=new JArray {
                    StaffFact("rev","Sales, smoothed (about 4 weeks)","coin",(BuildingMetrics.Read(b,BuildingMetrics.Field.Revenue)??0),"money"),
                    StaffFact("cost","Costs, smoothed: wages and inputs","wrench",(BuildingMetrics.Read(b,BuildingMetrics.Field.Cost)??0),"money"),
                    StaffFact("rev_week","Sales this week","coin",(double?)a?["revenue"]??0,"money"),
                    StaffFact("cost_week","Costs this week","wrench",((double?)a?["wages"]??0)+((double?)a?["inputs"]??0),"money"),
                    Info("bands","Bands: losing at 10% or less, hires at 15%, raises wages at 20%","scales",null,StaffWord())
                };
                entry=StaffEntry(id,"Margin: "+name,"margin","pct",sig?["m"],lines,Links("bprofit","bstaff"),note??"Before loan service and taxes.");
                return;
            }
            if(kind=="breserve")
            {
                if(!plot) lines=new JArray {
                    StaffFact("cash","Cash held (the reserve)","coin",Num("cash"),"money"),
                    StaffFact("full","Full reserve: 4 weeks of costs","reserve",4*Math.Max(0,(BuildingMetrics.Read(b,BuildingMetrics.Field.Cost)??0)),"money"),
                    StaffFact("dividend","Paid to its owners this week (negative: they paid in)","ig",(double?)a?["dividend"]??0,"money"),
                    StaffFact("retained","Kept from profit this week (negative: drawn)","reserve",(double?)a?["retained"]??0,"money"),
                    Info("rules","Above 50% a losing building rides out; above 75% it hires while under half staffed","info",null,StaffWord())
                };
                entry=StaffEntry(id,"Reserve: "+name,"reserve","pct",sig?["res"],lines,Links("bmargin","bstaff"),
                    note??"With no reserve left, its owners cover the loss.");
                return;
            }
            lines.Add(StaffFact("employed","Employed (thousands of workers)","worker",employed,"qty"));
            lines.Add(StaffFact("need","Needed at the planned run","hard-hat",need,"qty"));
            lines.Add(StaffFact("full","Full staff at capacity","gear-run",full,"qty"));
            string outlook=plot?"plot":!active?"idle":publicReq>1e-9?"public":"staffed";
            int delay=0; bool fall=false;
            if(sig!=null)
            {
                int week=(int)w["week"],age=week-((int?)b["opened"]??-52);
                int cool=Math.Max(0,(int)Num("cool")-1),wait=Math.Max(0,(int)Num("hireWait")-1);
                bool sub=StaffYes(b["subsidised"]),pm=(bool)sig["pm"],unpaid=(int?)b["coverShortWk"]==week-1 && !sub;
                var dm=sig["dm"];
                double m=(double)dm["m"];
                if(sub) m=Math.Max(.15,m);
                double rev=(double)sig["rev"],cost=(double)sig["cost"],rho=(double)sig["rho"];
                double mt=pm?m:sub?1:rev>0?(rev-cost)/rev:-1;
                double sold=pm || (bool)dm["under"]?1:(double)sig["sold"];
                double grew=Num("grewLv");
                double newShare=week-Num("grewWeek",-1e9)<13 && grew>0?Math.Min(1,grew/Math.Max(Num("capacity"),grew)):0;
                double req=0,cut=0,target=0;
                var tau=sig["tau"];
                // Evaluated once, in the order (and with the same failures) as the first loop iteration did.
                bool tauHold=false,tauNum=false; double tauVal=0;
                if(nJobs>0)
                {
                    tauHold=(string)tau=="hold";
                    if(!tauHold)
                    {
                        tauNum=tau.Type is JTokenType.Integer or JTokenType.Float;
                        if(tauNum) tauVal=(double)tau;
                    }
                }
                double mtGoal=Math.Min(1,Math.Max(0,mt/.25));
                for(int l=0;l<nJobs;l++)
                {
                    double e=(double)emps[l],f=max[l];
                    double goal=tauHold?e:tauNum?tauVal*f:
                        Math.Min(f*mtGoal,sold*f);
                    goal=Math.Max(goal,newShare*f);
                    target+=goal;
                    double d=unpaid?-.03*e:Math.Min(Math.Max(.25*(goal-e),-.03*e),.05*e+.005*f);
                    if(d<0) cut-=d;
                    else if(wait==0) req+=Math.Max(0,Math.Min(d,f-e));
                }
                bool raise=false,failed=Num("hireFail")==1;
                if(!unpaid && age>=2)
                {
                    bool test=StaffYes(NativeLabour.Parameters(world)["test"]);
                    double floor=(double)sig["floor"],wageNow=Num("wage"),bw=wageNow<floor-1e-12?floor:wageNow;
                    if(m<=.10 && (double)sig["res"]<.5 && age>=13 && cool==0)
                        fall=rho>=1.2 && bw*.9>=floor-1e-12 && (test || need<=0 || employed/need>=.95);
                    else if(m>.10)
                    {
                        double share=full>0?employed/full:1;
                        bool vacancy=test?rho<=.90 || (failed && share<.5):(BuildingMetrics.Read(b,BuildingMetrics.Field.Vacancies)??0)>=4 && share<.5;
                        raise=m>=.2 && m-.1*(double)dm["wageShare"]>=.15 && cool==0 && vacancy;
                    }
                }
                if(unpaid) { outlook="unpaid";delay=4; }
                else if(cut>1e-9 && cut>=req) outlook="layoff";
                else if(req>1e-9) outlook=raise?"raise":"hiring";
                else if(wait>0 && target>employed+1e-9) {outlook="paused";delay=wait;}
                else outlook=employed<need-1e-9?"holding":"staffed";
                lines.Add(StaffFact("target","Staff target: none at an expected margin of 0% or less, full staff from 25% (a full week at expected prices and this wage)","hard-hat",target,"qty"));
                lines.Add(StaffFact("expected","Expected margin of a full week","margin",mt,"pct"));
                lines.Add(StaffFact("margin","Margin of its sales (wages cut at 10% or less once 95% staffed; raised at 20% if 15% is left after it, for vacancies open 4 weeks while under half staffed)","margin",m,"pct","bmargin:"+bid));
                lines.Add(StaffFact("reserve","Reserve (rides out a loss above 50%)","reserve",sig["res"],"pct","breserve:"+bid));
                lines.Add(StaffFact("rho","Wealth a worker family affords on this pay ÷ target (cut wages at 1.2 or more, lay off at 0.66 or less, raise at 0.9 or less)","basket",rho,"ratio"));
                lines.Add(StaffFact("hire_rate","Hiring rate a week (share of full staff)","hire",BuildingMetrics.Read(b,BuildingMetrics.Field.HireRate),"pct"));
                lines.Add(StaffFact("cool","Weeks before the next wage change or lay-off","timer",cool,"weeks"));
                lines.Add(StaffFact("wait","Weeks before hiring may resume","timer",wait,"weeks"));
                lines.Add(Info("failed",failed?"Last hiring request filled under half":"Last hiring request filled",failed?"warning":"check",null,StaffWord()));
            }
            var (word,icon,brief)=StaffWords(outlook);
            if(fall) word+="; cutting wages";
            string hint=note??(delay>0?$"{word}; next step in {delay} week{(delay==1?"":"s")}.":
                string.Concat(char.ToUpperInvariant(word[0]).ToString(),word.Substring(1),"."));
            entry=StaffEntry(id,"Staff: "+name,icon,"word",word,lines,Links("bwage","bmargin","breserve"),hint);
            entry["outlook"]=outlook;entry["short"]=brief;entry["wait"]=delay;
        }
    }
}
```