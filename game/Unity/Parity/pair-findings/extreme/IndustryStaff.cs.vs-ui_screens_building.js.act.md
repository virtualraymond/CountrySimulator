# IndustryStaff.cs (act)

- C# file: `Unity/Assets/Simulation/Native/IndustryStaff.cs`
- JavaScript reference: `ui/screens/building.js`
- Model: claude-opus-5-5 (high effort); 39610 tokens in, 25248 out, about $0.66
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

These are ranked by expected gain. All estimates are unmeasured. This code builds two explain entries for one building at a time, so the absolute gains are modest.

1. **Algorithmic: service-input name lookup.** When the tables have no `services` table, each service input used to run `Rows("goods").Where(ServiceSlot).ElementAt(k)` from the start. That costs O(service inputs × goods) `ServiceSlot` calls plus LINQ iterator and delegate allocations. A small `SlotCache<T>` now walks the goods once, lazily, and remembers the matches found so far. It only scans as far as the largest index requested yet. Expect about 2–5× on that loop for recipes with several services, and roughly break-even with one.
2. **Allocations: level-cap rows in `Use`.** The original added the cap rows to a temporary `JArray` and then copied them into `lines`. Because each row already had a parent, Json.NET deep-cloned every one of them. Now only `(label, add)` pairs are stored, and the `JObject`s are built once, straight into `lines`, and only when the economy-of-scale block is shown. The capturing `Cap` local function (a closure allocation) is gone too. Expect about 10–25% fewer allocations in `Use`.
3. **Hot-path hoisting: staff-target loop in `Read`.** `tau` used to be classified on every line: a `(string)tau` conversion, a type check and a `Num(tau)` conversion each time. It is now classified once before the loop, and only when the loop has at least one line, so any exception happens at the same point as before. Expect about 1.5–2× on that loop body.
4. **Allocations: LINQ and closures in `Use`.**
   - `shares.Any(lambda)` and the capturing `blocs.FirstOrDefault(x => …leader…)` are now indexed loops with the same short-circuit order.
   - The per-call `new[]{("P-45",10),("P-51",20)}` is now a static array.
   - The duplicated `Num(effects[effect])` read is done once.

   This removes about 4–6 allocations per call, roughly a 5% gain.
5. **Hot-path hoisting: invariants hoisted out of loops.**
   - In `Read`: `staff?.Count == lines.Count` and `Math.Max(run, .35)`.
   - In `Use`: `t.Has("services")` (lazy), `t.Has("techs")`, and the state id used in price links (lazy, so it is only read when a link is actually added).

   Expect a small gain, about 2–5%.
6. **Allocations: string building.**
   - `FormattableString.Invariant` (which boxes the values and parses a format string) is replaced by `string.Concat` with invariant `ToString`, giving identical text.
   - `"bmargin:"+id` and `"breserve:"+id` are each built once instead of twice.

   Expect a small gain.
7. **Lookup reuse in `Use`.** The title reuses the `building` row already found, instead of calling `t.Find` a second time through `Name`. That saves one table lookup per call.

## Risks

- **Change 1:** this assumes `MarketOrder.ServiceSlot(t, j)` is pure, meaning deterministic with no side effects. It is now called fewer times, never more, and in the same index order. If an index is out of range, it still throws `ArgumentOutOfRangeException`; only the message text may differ.
- **Change 2:** rows are no longer clones, but their contents and order in `lines` are identical, so the serialized output is the same.
- **Not applied, needs other files:**
  - `w.Column<int>(...)` and `w.Column(techs)` may convert a whole column on each call. Caching them in `NativeWorld` would help, but their types and semantics are not visible here.
  - In `Read`, the second loop still reads from the `employees`/`levels` `JArray`s rather than local `double[]`. `Signals` holds references to those arrays and might mutate them.
  - `t.Find` in `Read` is not cached, because `Signals` runs between its uses.

## Optimised file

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
        static readonly (string,int)[] CapTechs={("P-45",10),("P-51",20)};

        // Incremental equivalent of rows.Where((_,j)=>MarketOrder.ServiceSlot(t,j)).ElementAt(n):
        // scans the goods once, in order, remembering the service rows found so far.
        sealed class SlotCache<T>
        {
            readonly GameTables t;
            readonly Func<GameTables,IEnumerable<T>> source;
            IEnumerator<T> e;
            readonly List<T> found=new List<T>();
            int j;
            public SlotCache(GameTables t,Func<GameTables,IEnumerable<T>> source){this.t=t;this.source=source;}
            public T Get(int n)
            {
                if(e==null)e=source(t).GetEnumerator();
                if(n<0)throw new ArgumentOutOfRangeException("index");
                while(found.Count<=n)
                {
                    if(!e.MoveNext())throw new ArgumentOutOfRangeException("index");
                    if(MarketOrder.ServiceSlot(t,j))found.Add(e.Current);
                    j++;
                }
                return found[n];
            }
            public void Dispose(){e?.Dispose();e=null;}
        }
        static SlotCache<T> Slots<T>(GameTables t,Func<GameTables,IEnumerable<T>> source) => new SlotCache<T>(t,source);

        static double Num(JToken x,double fallback=0) => (double?)x??fallback;
        static bool Flag(JToken x) => (bool?)x??false;
        static string Name(GameTables t,JObject b) =>
            ((string)t.Find("buildings",(string)b["type"])?["name"]??(string)b["type"])+" in "+
            ((string)t["states"][(int)b["state"]]["name"]??(string)b["state"]);
        static JObject Info(string key,string label,string icon,JToken value,string unit=null,string link=null)
        {
            var row=new JObject {["key"]=key,["label"]=label,["icon"]=icon,["value"]=value,["sign"]=0};
            if(unit!=null)row["unit"]=unit;
            if(link!=null)row["link"]=link;
            return row;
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
            bool plot=Flag(b["plot"]),active=NativeLabour.IsActive(b);
            var lines=plot?new JArray():NativeLabour.Lines(w,b);
            var staff=Employment.View(b["emp"]) as JArray;
            var needs=new JArray();var levels=new JArray();var employees=new JArray();
            double capacity=Math.Max(0,Num(b["capacity"])),run=(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0);
            if(active&&Num(b["moth"])>0)
            {
                double before=capacity;capacity-=Math.Min(capacity,Num(b["moth"]));
                run=capacity>0?Math.Min(1,run*before/capacity):0;
            }
            double total=0,need=0,full=0,requests=0;
            int n=lines.Count;
            bool staffMatch=staff!=null&&staff.Count==n;
            double runFloor=Math.Max(run,.35);
            for(int i=0;i<n;i++)
            {
                double f=Num(lines[i]["perCap"])*capacity,e=staffMatch?Num(staff[i]):0;
                double planned=active?f*runFloor:0;
                levels.Add(f);employees.Add(e);needs.Add(planned);
                full+=f;total+=e;need+=planned;
                requests+=Math.Max(0,Math.Min(planned-e,.1*f));
            }
            var rows=new JArray(
                Info("employed","Employed (thousands of workers)","worker",total,"qty"),
                Info("need","Needed at the planned run","hard-hat",need,"qty"),
                Info("full","Full staff at capacity","gear-run",full,"qty"));
            string outlook; int delay=0;bool fall=false;
            string marginLink="bmargin:"+id,reserveLink="breserve:"+id;
            if(plot)outlook="plot";
            else if(!active)outlook="idle";
            else if((int?)b["ownerType"]==4||Flag(t.Find("buildings",(string)b["type"])?["public"]))outlook=requests>1e-9?"public":"staffed";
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
                int n2=lines.Count;
                // classify tau once (same checks, same order as the per-line ternary; only when a line exists)
                int mode=0;double tauNum=0;
                if(n2>0)
                {
                    if((string)tau=="hold")mode=1;
                    else if(tau.Type==JTokenType.Float||tau.Type==JTokenType.Integer){mode=2;tauNum=Num(tau);}
                    else mode=3;
                }
                for(int i=0;i<n2;i++)
                {
                    double e=Num(employees[i]),f=Num(levels[i]);
                    double goal=mode==1?e:mode==2?tauNum*f:
                        Math.Min(LabourDecisions.StaffTarget(expected,f),sold*f);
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
                rows.Add(Info("margin","Margin of its sales (wages cut at 10% or less once 95% staffed; raised at 20% if 15% is left after it, for vacancies open 4 weeks while under half staffed)","margin",margin,"pct",marginLink));
                rows.Add(Info("reserve","Reserve (rides out a loss above 50%)","reserve",reserve,"pct",reserveLink));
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
            return new JObject {["id"]="bstaff:"+id,["title"]="Staff: "+Name(t,b),["icon"]=icon,["unit"]="word",
                ["value"]=word,["outlook"]=outlook,["short"]=brief,["wait"]=delay,["sum"]=false,["lines"]=rows,["hint"]=hint,
                ["links"]=plot?new JArray():new JArray("bwage:"+id,marginLink,reserveLink)};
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
            var slots=Slots(t,tt=>tt.Rows("goods"));
            bool? hasServices=null;
            object stateId=null;bool haveStateId=false;
            var inputs=recipe.Inputs;
            for(int i=0;i<inputs.Length;i++)
            {
                var x=inputs[i];
                string name;
                if(x.IsService)
                {
                    if(hasServices==null)hasServices=t.Has("services");
                    name=(string)(hasServices.Value?t["services"][x.Index]:slots.Get(x.Index))["id"];
                }
                else name=(string)t["goods"][x.Index]["id"];
                bool hit=WeeklyAccount.MissingInput(account,i);
                double value=InputFills.Read(fill,i);
                lines.Add(Info("fill_"+i,name+" delivered"+(hit?" · short":""),x.IsService?"crate":"g-"+name,value,"pct"));
                if(hit&&!x.IsService&&links.Count<3)
                {
                    if(!haveStateId){stateId=t["states"][s]["id"];haveStateId=true;}
                    links.Add("price:"+stateId+":"+name);
                }
            }
            slots.Dispose();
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
            List<(string label,int add)> extraCaps=null;
            if(nation>=0)
            {
                bool hasTechs=t.Has("techs");
                foreach(var (tech,add) in CapTechs)
                {
                    int k=hasTechs?t["techs"].IndexOf(tech):-1;
                    if(k>=0&&w.State["nations"]["tech"] is JObject techs&&NativeWorld.IntegerAt(w.Column(techs), nation*t["techs"].Count+k)==1)
                    {
                        string label="Technology: "+((string)t["techs"][k]["name"]??tech);
                        cap+=add;(extraCaps??=new List<(string,int)>()).Add((label,add));
                    }
                }
                if(w.State["diplo"] is JObject diplomacy&&diplomacy["blocs"] is JArray blocs&&blocs.Count>0&&diplomacy["union"] is JObject union)
                {
                    int leader=NativeWorld.IntegerAt(w.Column(union), nation);
                    JToken bloc=null;
                    if(leader>=0)
                        for(int i=0;i<blocs.Count;i++)
                        {
                            var x=blocs[i];
                            if((int)x["leader"]==leader){bloc=x;break;}
                        }
                    var principles=leader>=0?bloc?["principles"] as JObject:null;
                    var rules=w.Data["politicsConstants"]["PRINCIPLES"];
                    if(principles!=null)foreach(var entry in principles.Properties())
                    {
                        int level=(int)entry.Value;if(level<1)continue;
                        var def=rules["GROUPS"][entry.Name];if(def==null)continue;
                        var effects=def["levels"][Math.Min(level,(int)rules["TOP"])-1];
                        string label="Trade League principle: "+def["name"]+" ";
                        if(effect!=null)
                        {
                            double value=Num(effects[effect]);
                            if(value!=0)
                            {
                                string pct=(Math.Floor(value*1000+.5)/10).ToString("+0.#;-0.#;0",CultureInfo.InvariantCulture)+"%";
                                lines.Add(Info("bloc:"+effect+":"+entry.Name,label+pct,"crown",value,"pct"));
                            }
                        }
                        var eos=effects["eosCap"];
                        if(Num(eos)!=0)
                        {
                            string capLabel=label+level;int add=(int)eos;
                            cap+=add;(extraCaps??=new List<(string,int)>()).Add((capLabel,add));
                        }
                    }
                }
            }
            if(!Flag(b["plot"])&&type!="construction"&&(land||works||group.StartsWith("Mines",StringComparison.Ordinal)||
                type=="tenements"||type=="university"||type=="government_offices"))
            {
                double levels=Num(b["levels"]),counted=Math.Max(0,Math.Min(levels,cap)-1);
                lines.Add(Info("eos",string.Concat(new[]{"Economy of scale · ",counted.ToString(CultureInfo.InvariantCulture)," of ",
                    levels.ToString(CultureInfo.InvariantCulture)," levels count (cap level ",cap.ToString(CultureInfo.InvariantCulture),")"}),
                    "gear-run",.01*counted,"pct"));
                lines.Add(Info("eos_cap_Base level cap","· Level cap: Base level cap","gear-run",20));
                if(extraCaps!=null)
                    for(int i=0;i<extraCaps.Count;i++)
                    {
                        var (label,add)=extraCaps[i];
                        lines.Add(Info("eos_cap_"+label,"· Level cap: "+label,"gear-run",add));
                    }
            }
            return new JObject {["id"]="buse:"+b["id"],
                ["title"]="Use: "+(((string)building?["name"]??(string)b["type"])+" in "+
                    ((string)t["states"][(int)b["state"]]["name"]??(string)b["state"])),
                ["icon"]="gauge",["unit"]="pct",
                ["value"]=run*factor,["sum"]=false,["lines"]=lines,["links"]=links};
        }
    }
}
```