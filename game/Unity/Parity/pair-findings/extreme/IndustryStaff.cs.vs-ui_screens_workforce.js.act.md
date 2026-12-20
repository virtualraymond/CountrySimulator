# IndustryStaff.cs (act)

- C# file: `Unity/Assets/Simulation/Native/IndustryStaff.cs`
- JavaScript reference: `ui/screens/workforce.js`
- Model: claude-opus-5-5 (high effort); 29356 tokens in, 15946 out, about $0.44
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

The JavaScript reference (`ui/screens/workforce.js`) does not cover anything in `IndustryStaff.cs`. That file builds the workforce screen; this one builds the building Staff and Use detail panels. So the current C# behaviour is the only spec. Every change below keeps it exactly: same values, same order of floating-point accumulation, same exceptions and same JSON output.

Most of the time in `Read` is probably spent in `NativeLabour.Signals`, `Lines` and `Pin`, which live in other files. All speedups below are estimates and unmeasured.

1. **Allocations / hot path (`Read`):** the `need` and `emp` JArrays are only built when the labour-signal branch will actually use them. The `levels` JArray is never output, so it is replaced by a `double[]`. Plot, idle and public buildings now allocate no per-line JValues. Estimate: about 1.3–2× for `Read`'s own work, unmeasured.
2. **Algorithmic / allocations (`Use`):** the service-row lookup used `t.Rows("goods").Where((_,j)=>…).ElementAt(i)` once per service input, which allocates a closure and LINQ iterators each time. It is now a manual indexed loop. It evaluates `ServiceSlot` for the same indices, stops at the same element and throws the same `ArgumentOutOfRangeException`. Estimate: 2–4× on that path, unmeasured.
3. **Allocations (`Use`):** the level-cap lines were collected in a `JArray` and then added to `lines`. Because each one already had a parent, Newtonsoft deep-cloned every row on that add. They are now collected in a `List<JObject>`, so they are added directly with no clone. The output tokens are identical. Estimate: 1.2–1.5× for the economy-of-scale section, unmeasured.
4. **Hoisting (`Read`, second loop):** `tau` was classified per line (a string cast plus a type check) and `Num(tau)` was re-read per line. Both now happen once, still only when there is at least one line. In the first loop, `Math.Max(run,.35)` and the `staff.Count==lines.Count` check are hoisted. Estimate: about 1.1–1.3× for the loops, unmeasured.
5. **Repeated lookups (`Read`/`Use`):** `t.Find("buildings",type)` was called two or three times per call (in `Name`, the public check, and `building`). It is now called once and passed to `Name`. Estimate: 1.05–1.2×, unmeasured.
6. **Allocations / LINQ (`Use`):** three smaller removals, each with identical predicates, cast order and short-circuiting. Estimate: 1.05–1.1×, unmeasured.
   - `shares.Any(lambda)` and `blocs.FirstOrDefault(lambda)` are replaced by indexed loops with no closures or enumerators.
   - The tech-cap tuple array is now a static field instead of being allocated per call.
   - `principles.Properties()` is replaced by direct `KeyValuePair` enumeration, which has the same order.
   - `Num(effects[effect])` is read once instead of twice.

## Risks

- **Changes 1 and 4:** `employees` is still read back from the same `JArray` handed to `StaffSignals`, so any mutation by `Signals` is still seen. Only `levels`, which `Signals` never sees, became a local array.
- **Change 1:** the public/owner-type check now runs before the first loop rather than after it. This relies on `Find` and the `b[...]` reads having no side effects; it runs under the same `!plot && active` guard, so any exception occurs under the same conditions.
- **Change 5:** relies on `GameTables.Find` being a pure lookup.
- **Change 2:** relies on `MarketOrder.ServiceSlot` being pure. The original already re-evaluated it once per input, and the same set of indices is still evaluated.
- Otherwise none.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using System.Globalization;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeLabour
    {
        internal static JObject StaffSignals(NativeWorld w,int index,JArray need,JArray emp)
        {
            var row=new JObject { ["b"]=index,["need"]=need,["emp"]=emp };
            Signals(w,new JArray(row));
            row["tau"]=Pin(w,(JObject)w.State["buildings"][index])?["tau"];
            return row;
        }
        internal static Recipe StaffRecipe(NativeWorld w,JObject b) => Method(w,b);
    }

    // Read the same expected prices, floors and margins as the labour stage
    // without applying its wage decisions or consuming a week of cooldown.
    public static class IndustryStaff
    {
        static readonly (string tech,int add)[] TechCaps={("P-45",10),("P-51",20)};

        static double Num(JToken x,double fallback=0) => (double?)x??fallback;
        static bool Flag(JToken x) => (bool?)x??false;
        static string Name(GameTables t,JObject b,JToken building) =>
            ((string)building?["name"]??(string)b["type"])+" in "+
            ((string)t["states"][(int)b["state"]]["name"]??(string)b["state"]);
        static JObject Info(string key,string label,string icon,JToken value,string unit=null,string link=null)
        {
            var row=new JObject {["key"]=key,["label"]=label,["icon"]=icon,["value"]=value,["sign"]=0};
            if(unit!=null)row["unit"]=unit;
            if(link!=null)row["link"]=link;
            return row;
        }

        // Same as t.Rows("goods").Where((_,j)=>MarketOrder.ServiceSlot(t,j)).ElementAt(index), without LINQ.
        static JToken ServiceRow(GameTables t,int index)
        {
            int j=0,n=0;
            foreach(var row in t.Rows("goods"))
            {
                if(MarketOrder.ServiceSlot(t,j))
                {
                    if(n==index)return row;
                    n++;
                }
                j++;
            }
            throw new ArgumentOutOfRangeException("index");
        }

        static (string word,string icon,string brief) Outlook(string id) => id switch
        {
            "idle"=>("idle: no staff","gear-idle","idle"),
            "plot"=>("subsistence farming","plot",""),
            "public"=>("public: pays the state's going wage, hires to need","treasury","hiring"),
            "unpaid"=>("laying off: its owners could not pay last week","layoff","laying off"),
            "layoff"=>("laying off: the expected margin keeps fewer staff","layoff","laying off"),
            "raise"=>("hiring, and raising wages to fill its vacancies","hire","hiring"),
            "hiring"=>("hiring","hire","hiring"),
            "paused"=>("hiring paused","timer","hiring paused"),
            "staffed"=>("fully staffed","check",""),
            "holding"=>("holding: the expected margin keeps no more staff","gauge","not hiring"),
            _=>throw new ArgumentException(id)
        };

        public static JObject Read(NativeWorld w,int index)
        {
            var b=(JObject)w.State["buildings"][index];var t=NativeData.Tables(w.Data);
            string id=(string)b["id"];
            var bt=t.Find("buildings",(string)b["type"]);
            bool plot=Flag(b["plot"]),active=NativeLabour.IsActive(b);
            var lines=plot?new JArray():NativeLabour.Lines(w,b);
            var staff=Employment.View(b["emp"]) as JArray;
            double capacity=Math.Max(0,Num(b["capacity"])),run=(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0);
            if(active&&Num(b["moth"])>0)
            {
                double before=capacity;capacity-=Math.Min(capacity,Num(b["moth"]));
                run=capacity>0?Math.Min(1,run*before/capacity):0;
            }
            bool isPublic=!plot&&active&&((int?)b["ownerType"]==4||Flag(bt?["public"]));
            bool signals=!plot&&active&&!isPublic;
            int n=lines.Count;
            var levels=n==0?Array.Empty<double>():new double[n];
            JArray needs=null,employees=null;
            if(signals){needs=new JArray();employees=new JArray();}
            bool hasStaff=staff!=null&&staff.Count==n;
            double runPlan=Math.Max(run,.35);
            double total=0,need=0,full=0,requests=0;
            for(int i=0;i<n;i++)
            {
                double f=Num(lines[i]["perCap"])*capacity,e=hasStaff?Num(staff[i]):0;
                double planned=active?f*runPlan:0;
                levels[i]=f;
                if(signals){employees.Add(e);needs.Add(planned);}
                full+=f;total+=e;need+=planned;
                requests+=Math.Max(0,Math.Min(planned-e,.1*f));
            }
            var rows=new JArray(
                Info("employed","Employed (thousands of workers)","worker",total,"qty"),
                Info("need","Needed at the planned run","hard-hat",need,"qty"),
                Info("full","Full staff at capacity","gear-run",full,"qty"));
            string outlook; int delay=0;bool fall=false;
            if(plot)outlook="plot";
            else if(!active)outlook="idle";
            else if(isPublic)outlook=requests>1e-9?"public":"staffed";
            else
            {
                var row=NativeLabour.StaffSignals(w,index,needs,employees);
                var dm=row["dm"];bool pin=Flag(row["pm"]),subsidy=Flag(b["subsidised"]);
                double margin=Num(dm["m"]),reserve=Num(row["res"]),rho=Num(row["rho"]),floor=Num(row["floor"]);
                if(subsidy)margin=Math.Max(.15,margin);
                double rev=Num(row["rev"]),expected=pin?margin:subsidy?1:rev>0?(rev-Num(row["cost"]))/rev:-1;
                int week=(int)w.State["week"],age=week-((int?)b["opened"]??-52);
                int cool=Math.Max(0,((int?)b["cool"]??0)-1),wait=Math.Max(0,((int?)b["hireWait"]??0)-1);
                bool unpaid=(int?)b["coverShortWk"]==week-1&&!subsidy;
                double sold=Flag(dm["under"])||pin?1:Num(row["sold"]);
                double grew=Num(b["grewLv"]);
                double share=week-(int?)b["grewWeek"]<13&&grew>0?Math.Min(1,grew/Math.Max(Num(b["capacity"]),grew)):0;
                double req=0,cut=0,target=0;
                var tau=row["tau"];
                int mode=2;double tauValue=0;
                if(n>0)
                {
                    if((string)tau=="hold")mode=0;
                    else if(tau.Type==JTokenType.Float||tau.Type==JTokenType.Integer){mode=1;tauValue=Num(tau);}
                }
                for(int i=0;i<n;i++)
                {
                    double e=Num(employees[i]),f=levels[i];
                    double goal=mode==0?e:mode==1?
                        tauValue*f:Math.Min(LabourDecisions.StaffTarget(expected,f),sold*f);
                    goal=Math.Max(goal,share*f);target+=goal;
                    double change=unpaid?-.03*e:LabourDecisions.StaffStep(e,goal,f);
                    if(change<0)cut-=change;else if(wait==0)req+=Math.Max(0,Math.Min(change,f-e));
                }
                bool failed=(int?)b["hireFail"]==1,test=Flag(NativeLabour.Parameters(w)["test"]);
                if(unpaid){outlook="unpaid";delay=4;}
                else
                {
                    double wage=Num(b["wage"]);if(wage<floor-1e-12)wage=floor;
                    double fill=need>0?total/need:1,employed=full>0?total/full:1;
                    fall=age>=13&&margin<=.10&&reserve<.5&&cool==0&&rho>=1.2&&wage*.9>=floor-1e-12&&(test||fill>=.95);
                    bool vacancy=test?(rho<=.9||failed&&employed<.5):(BuildingMetrics.Read(b,BuildingMetrics.Field.Vacancies)??0)>=4&&employed<.5;
                    bool rise=age>=2&&margin>=.2&&margin-.1*Num(dm["wageShare"])>=.15&&cool==0&&vacancy;
                    if(cut>1e-9&&cut>=req)outlook="layoff";
                    else if(req>1e-9)outlook=rise?"raise":"hiring";
                    else if(wait>0&&target>total+1e-9){outlook="paused";delay=wait;}
                    else outlook=total<need-1e-9?"holding":"staffed";
                }
                rows.Add(Info("target","Staff target: none at an expected margin of 0% or less, full staff from 25% (a full week at expected prices and this wage)","hard-hat",target,"qty"));
                rows.Add(Info("expected","Expected margin of a full week","margin",expected,"pct"));
                rows.Add(Info("margin","Margin of its sales (wages cut at 10% or less once 95% staffed; raised at 20% if 15% is left after it, for vacancies open 4 weeks while under half staffed)","margin",margin,"pct","bmargin:"+id));
                rows.Add(Info("reserve","Reserve (rides out a loss above 50%)","reserve",reserve,"pct","breserve:"+id));
                rows.Add(Info("rho","Wealth a worker family affords on this pay ÷ target (cut wages at 1.2 or more, lay off at 0.66 or less, raise at 0.9 or less)","basket",rho,"ratio"));
                rows.Add(Info("hire_rate","Hiring rate a week (share of full staff)","hire",BuildingMetrics.Read(b,BuildingMetrics.Field.HireRate),"pct"));
                rows.Add(Info("cool","Weeks before the next wage change or lay-off","timer",cool,"weeks"));
                rows.Add(Info("wait","Weeks before hiring may resume","timer",wait,"weeks"));
                var note=Info("failed",failed?"Last hiring request filled under half":"Last hiring request filled",failed?"warning":"check",null);
                note["word"]=true;rows.Add(note);
            }
            var (word,icon,brief)=Outlook(outlook);
            if(fall)word+="; cutting wages";
            string hint=plot?"Subsistence farming has no wage, margin or reserve: families eat what they grow.":
                delay>0?word+"; next step in "+delay+" week"+(delay==1?"":"s")+".":char.ToUpperInvariant(word[0])+word.Substring(1)+".";
            return new JObject {["id"]="bstaff:"+id,["title"]="Staff: "+Name(t,b,bt),["icon"]=icon,["unit"]="word",
                ["value"]=word,["outlook"]=outlook,["short"]=brief,["wait"]=delay,["sum"]=false,["lines"]=rows,["hint"]=hint,
                ["links"]=plot?new JArray():new JArray("bwage:"+id,"bmargin:"+id,"breserve:"+id)};
        }
        public static JObject Use(NativeWorld w,int index)
        {
            var t=NativeData.Tables(w.Data);var b=(JObject)w.State["buildings"][index];
            int s=(int)b["state"],nation=w.Column<int>(w.State["states"]["nation"])[s];
            string type=(string)b["type"];
            var recipe=NativeLabour.StaffRecipe(w,b);var account=b["acct"];
            double run=(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0),factor=(BuildingMetrics.Read(b,BuildingMetrics.Field.InputFactor)??1);
            var lines=new JArray(Info("run","Staffed run","gear-run",run,"pct"));
            var links=new JArray();
            var fill=b["inFill"] as JArray;
            var inputs=recipe.Inputs;
            for(int i=0;i<inputs.Length;i++)
            {
                var x=inputs[i];
                string name=x.IsService?(string)(t.Has("services")?t["services"][x.Index]:
                    ServiceRow(t,x.Index))["id"]:(string)t["goods"][x.Index]["id"];
                bool hit=WeeklyAccount.MissingInput(account,i);
                double value=InputFills.Read(fill,i);
                lines.Add(Info("fill_"+i,name+" delivered"+(hit?" · short":""),x.IsService?"crate":"g-"+name,value,"pct"));
                if(hit&&!x.IsService&&links.Count<3)links.Add("price:"+t["states"][s]["id"]+":"+name);
            }
            lines.Add(Info("factor","Throughput · the lowest input delivered","gauge",factor,"pct"));
            var building=t.Find("buildings",type);
            string group=(string)building?["group"]??"";
            bool land=group.StartsWith("Land",StringComparison.Ordinal),works=group.StartsWith("Works",StringComparison.Ordinal);
            string effect=type=="port"?"port":type=="wagonyard"||type=="railway"?"infra":
                land&&type!="timbercamp"&&type!="fishery"&&type!="rubberp"?"agri":works?"company":null;
            if(effect=="company")
            {
                bool priv;
                if(b["shares"] is JArray shares&&shares.Count>1)
                {
                    priv=false;
                    for(int i=0;i<shares.Count;i++)
                    {
                        var x=shares[i];
                        if((int?)x["type"]!=4&&(x["heldBy"]==null||x["heldBy"].Type==JTokenType.Null)&&Num(x["lv"])>0){priv=true;break;}
                    }
                }
                else priv=(int?)b["ownerType"]!=4;
                if(!priv||Flag(b["closed"])||Flag(building?["public"]))effect=null;
            }
            int cap=20;
            var caps=new List<JObject>(4){Info("eos_cap_Base level cap","· Level cap: Base level cap","gear-run",20)};
            void Cap(string label,int add)
            {
                cap+=add;caps.Add(Info("eos_cap_"+label,"· Level cap: "+label,"gear-run",add));
            }
            if(nation>=0)
            {
                for(int c=0;c<TechCaps.Length;c++)
                {
                    var (tech,add)=TechCaps[c];
                    int k=t.Has("techs")?t["techs"].IndexOf(tech):-1;
                    if(k>=0&&w.State["nations"]["tech"] is JObject techs&&NativeWorld.IntegerAt(w.Column(techs), nation*t["techs"].Count+k)==1)
                        Cap("Technology: "+((string)t["techs"][k]["name"]??tech),add);
                }
                if(w.State["diplo"] is JObject diplomacy&&diplomacy["blocs"] is JArray blocs&&blocs.Count>0&&diplomacy["union"] is JObject union)
                {
                    int leader=NativeWorld.IntegerAt(w.Column(union), nation);
                    JObject principles=null;
                    if(leader>=0)
                    {
                        JToken found=null;
                        for(int i=0;i<blocs.Count;i++)
                        {
                            var x=blocs[i];
                            if((int)x["leader"]==leader){found=x;break;}
                        }
                        principles=found?["principles"] as JObject;
                    }
                    var rules=w.Data["politicsConstants"]["PRINCIPLES"];
                    if(principles!=null)foreach(var entry in principles)
                    {
                        int level=(int)entry.Value;if(level<1)continue;
                        var def=rules["GROUPS"][entry.Key];if(def==null)continue;
                        var effects=def["levels"][Math.Min(level,(int)rules["TOP"])-1];
                        string label="Trade League principle: "+def["name"]+" ";
                        if(effect!=null)
                        {
                            double value=Num(effects[effect]);
                            if(value!=0)
                            {
                                string pct=(Math.Floor(value*1000+.5)/10).ToString("+0.#;-0.#;0",CultureInfo.InvariantCulture)+"%";
                                lines.Add(Info("bloc:"+effect+":"+entry.Key,label+pct,"crown",value,"pct"));
                            }
                        }
                        if(Num(effects["eosCap"])!=0)Cap(label+level,(int)effects["eosCap"]);
                    }
                }
            }
            if(!Flag(b["plot"])&&type!="construction"&&(land||works||group.StartsWith("Mines",StringComparison.Ordinal)||
                type=="tenements"||type=="university"||type=="government_offices"))
            {
                double levels=Num(b["levels"]),counted=Math.Max(0,Math.Min(levels,cap)-1);
                lines.Add(Info("eos",FormattableString.Invariant($"Economy of scale · {counted} of {levels} levels count (cap level {cap})"),"gear-run",.01*counted,"pct"));
                for(int i=0;i<caps.Count;i++)lines.Add(caps[i]);
            }
            return new JObject {["id"]="buse:"+b["id"],["title"]="Use: "+Name(t,b,building),["icon"]="gauge",["unit"]="pct",
                ["value"]=run*factor,["sum"]=false,["lines"]=lines,["links"]=links};
        }
    }
}
```