# NativeLabour.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeLabour.cs`
- JavaScript reference: `core/stages/labour.js`
- Model: claude-opus-5-5 (high effort); 9690 tokens in, 19473 out, about $0.43
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

Largest expected gain first. All estimates are unmeasured. This file is mostly orchestration, so the gains are constant-factor ones in the per-building and per-nation loops. No algorithmic change is available without touching other files.

1. **Building tables resolved once per `PrepareNeeds` call.** Area: hot-path hoisting. `NativeData.Tables(w.Data)` used to run once per active building inside `Public`. It now runs once, and the same instance feeds both `Recipes.Shared` and an inlined public-ownership check. Expected: about 1.1–1.3× on the `Prepare` loop.
2. **No more throwaway `JValue` allocations in `Default`.** Area: allocations. Callers like `Default(bd,"opened",week)` and `Default(bd,"cool",0)` built a `JValue` even when the key already existed. A new `int` overload checks first, reads the token once instead of twice, and only allocates when it writes. Every non-deferred building in `PrepareNeeds` hits this. Expected: about 1.1–1.2× on the `EnsureStaff` steady-state path, and less GC.
3. **Land-reform columns resolved once per call, not once per nation.** Area: hot-path hoisting.
   - In `PrepareNeeds`, `w.State["nations"]["landReform"]` and its `w.Column(...)` were looked up twice per nation; now once.
   - The `lrPrev` column was resolved per nation through `At`; now once.
   - Expected: about 2–3× for the nation pre-pass.
4. **`Split('.').Last()` replaced by an ordinal suffix compare.** Area: allocations / LINQ. This removes the array, the substrings and the LINQ call on every law-based reform lookup. It is used by both `PrepareNeeds` and `QuotaWeek`. Expected: about 3–5× for that lookup.
5. **`Staffing.Export` builds its rows with a plain loop.** Area: allocations / LINQ. The LINQ `Select` iterator and delegate are gone. The produced tokens and their order are identical. Expected: about 1.05–1.1× for export.
6. **Static key arrays.** Area: allocations. `new[]{"hireWait",...}`, `{"dividend",...}` and `{"crewNeed",...}` were allocated per call; they are now static readonly. The `acct` lookup and cast are done once instead of three times. Expected: minor.
7. **Wage-seeding loop in `EnsureStaff` caches its lookups lazily.** Area: hoisting. `lp["co"]`, `lp["ha"]` and the `labour.wage` token are now cached, still evaluated in their original order and only when first needed. Errors therefore surface exactly as before. Expected: minor (first-time staffing only).
8. **Smaller tidy-ups.** Area: allocations / hoisting.
   - The `emancWeek` initial array is filled directly instead of via `Enumerable.Repeat(...).ToArray()`.
   - `Workforce` hoists its `PW`/`PART` tokens.
   - Expected: negligible.

## 2. Risks

- **Change 1:** assumes `NativeData.Tables(w.Data)` returns the same table for repeated calls within one `PrepareNeeds`. The original already relied on this, because it called it concurrently from the parallel blocks.
- **Change 3:** assumes `w.Column(token)` is side-effect free and stable while the reform pre-pass runs. Nothing in the loop changes those columns. The `emancWeek` `Column<int>` write is deliberately left un-hoisted, because its concrete return type is not visible from this file.
- Changes 2, 4, 5, 6, 7 and 8: none. Values, write order, token types and exception order are preserved.
- **Not done, needs other files:** a larger gain would come from caching the `public` flag and recipe per building kind, or replacing `JObject` building rows with typed storage. That needs the types behind `BuildingMetrics.KindOf` and `NativeWorld.Column` to be known or changed.

## 3. Optimised file

```csharp
using System;
using System.Linq;
using System.Collections.Generic;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeLabour
    {
        static Recipe Method(NativeWorld w,JObject b) =>
            Recipes.Shared(NativeData.Tables(w.Data)).ForBuilding(b);
        public static JObject Parameters(NativeWorld w) => (JObject)w.Data["labourParams"];
        // Shared by all state and host scans using the same immutable table.
        internal sealed class Workforce
        {
            internal readonly double[] Weight,Participation,Rate;
            internal readonly double HouseholdSize;
            internal Workforce(JToken source)
            {
                var pw=source["PW"];
                int count=pw.Count();
                Weight=new double[count]; Participation=new double[count]; Rate=new double[count];
                HouseholdSize=Scalar.Real(source["HPS"]);
                var part=source["PART"];
                for(int p=0;p<count;p++)
                {
                    Weight[p]=Scalar.Real(pw[p]);
                    Participation[p]=Scalar.Real(part[p]);
                    Rate[p]=Participation[p]/HouseholdSize;
                }
            }
        }
        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<JToken,Workforce> workforce =
            new System.Runtime.CompilerServices.ConditionalWeakTable<JToken,Workforce>();
        internal static Workforce Weights(JToken lp)=>workforce.GetValue(lp,x=>new Workforce(x));

        static readonly string[] HireKeys={"hireWait","cool","hireFail"};
        static readonly string[] AccountKeys={"dividend","retained","svc"};
        static readonly string[] CrewKeys={"crewNeed","crewGot","svNeed","svGot"};

        static double At(NativeWorld w,JToken a,int i,double fallback=0)
        {
            if (a is JArray list) return i<list.Count ? Scalar.OptionalReal(list[i])??fallback : fallback;
            if (!(a is JObject)) return fallback;
            var col=w.Column(a);
            return i<col.Length ? NativeWorld.NumberAt(col, i) : fallback;
        }
        static int Nation(NativeWorld w,int s) => (int)At(w,w.State["states"]["nation"],s);
        static bool Flag(JToken t) => t!=null && t.Type!=JTokenType.Null && Scalar.Flag(t);
        public static bool IsActive(JObject b) => !Flag(b["plot"]) && !Flag(b["mothballed"]) && !Flag(b["closed"]) && Scalar.OptionalReal(b["capacity"])>0;
        static bool Public(NativeWorld w,JObject b) => Scalar.OptionalInteger(b["ownerType"])==4 ||
            Scalar.OptionalFlag(NativeData.Tables(w.Data).Find("buildings",BuildingMetrics.KindOf(b))?["public"])==true;
        public static bool IsCoOwned(NativeWorld w,JObject b) => IsCoOwned(b,Scalar.Integer(Parameters(w)["co"]));
        static bool IsCoOwned(JObject b,int co) => co>=0 && Scalar.OptionalInteger(b["ownerGroup"])==co;
        internal readonly struct JobLine
        {
            internal readonly int Profession;
            internal readonly double Ladder, PerCap;
            internal JobLine(int profession,double ladder,double perCap)
            {
                Profession=profession; Ladder=ladder; PerCap=perCap;
            }
        }

        sealed class StaffCache
        {
            internal readonly JobLine[] Standard, Cooperative;
            internal StaffCache(Recipe recipe,JObject lp)
            {
                Standard=new JobLine[recipe.Staff.Length];
                Cooperative=new JobLine[Standard.Length];
                for (int i=0;i<Standard.Length;i++)
                {
                    var job=recipe.Staff[i];
                    int q=job.Profession<0 ? Scalar.Integer(lp["generic"]) : job.Profession;
                    double scale=Scalar.Real(lp["LADDER"][q]);
                    Standard[i]=new JobLine(q,scale,job.PerCapacity);
                    Cooperative[i]=q==Scalar.Integer(lp["ha"]) ? new JobLine(Scalar.Integer(lp["co"]),scale,job.PerCapacity) : Standard[i];
                }
            }
        }

        static readonly ConditionalWeakTable<Recipe,StaffCache> StaffByRecipe=new ConditionalWeakTable<Recipe,StaffCache>();
        internal static JobLine[] Staff(NativeWorld w,JObject b)=>Staff(w,Method(w,b),IsCoOwned(w,b));

        static JobLine[] Staff(NativeWorld w,Recipe method,bool cooperative)
        {
            if (!StaffByRecipe.TryGetValue(method,out var cache)) cache=BuildStaff(w,method);
            return cooperative ? cache.Cooperative : cache.Standard;
        }

        static StaffCache BuildStaff(NativeWorld w,Recipe method) =>
            StaffByRecipe.GetValue(method,m=>new StaffCache(m,Parameters(w)));

        public static JArray Lines(NativeWorld w,JObject b)
        {
            var rows=new JArray();
            foreach (var x in Staff(w,b))
                rows.Add(new JObject { ["p"]=x.Profession, ["lad"]=x.Ladder, ["perCap"]=x.PerCap });
            return rows;
        }
        // Bind for one pass only. Migration may replace the population
        // columns, so later passes construct their own view of the world.
        internal readonly struct WorkerSupply
        {
            readonly Workforce weights;
            readonly NativeWorld.NumericColumn heads,ages;
            readonly int professions;
            readonly bool live;

            internal WorkerSupply(NativeWorld w)
            {
                var lp=Parameters(w);
                var h=w.State["households"];
                var pop=w.State["pop"] as JObject;
                weights=Weights(lp);
                professions=Scalar.Integer(lp["nP"]);
                heads=new NativeWorld.NumericColumn(w,h["heads"]);
                live=Flag(pop?["on"]) && pop["n"] is JObject n &&
                    w.Column(n).Length==w.Column(h["heads"]).Length*3;
                ages=new NativeWorld.NumericColumn(w,live ? pop["n"] : h["startAges"]);
            }
            internal double At(int s,int p)
            {
                int g=s*professions+p,i=g*3;
                if(live)return ages.At(i+1)*weights.Weight[p];
                double count=heads.At(g);
                double adults=ages.At(i+1);
                if(ages.At(i)+adults+ages.At(i+2)>0)return count*adults*weights.Weight[p];
                return count*weights.Participation[p]/weights.HouseholdSize;
            }
        }

        public static double Workers(NativeWorld w,int s,int p)=>new WorkerSupply(w).At(s,p);
        static int Reform(NativeWorld w,int n)
        {
            var col=w.State["nations"]["landReform"];
            if(w.State["politics"] is JObject && col is JObject && w.Column(col).Length>n) return (int)At(w,col,n);
            return ReformByLaw(w,n);
        }
        static int ReformByLaw(NativeWorld w,int n)
        {
            var law=w.Data["nations"]["rows"][n]["laws"] as JObject;
            string id=Scalar.Text(law?["land_reform"])??Scalar.Text(law?["land_tenure"]);
            if(id==null) return 2;
            int start=id.LastIndexOf('.')+1;
            if(Tail(id,start,"serfdom")) return 0;
            if(Tail(id,start,"tenant_farmers")) return 1;
            if(Tail(id,start,"homesteading")) return 3;
            return 2;
        }
        static bool Tail(string s,int start,string v) =>
            s.Length-start==v.Length && string.CompareOrdinal(s,start,v,0,v.Length)==0;
        public static double QuotaWeek(NativeWorld w,int s) => Reform(w,Nation(w,s))==0 ? .002 : 1;
        // Pins are immutable during a week. A replacement array (including
        // a fork) gets a separate index. Preserve the first active duplicate.
        sealed class PinIndex
        {
            internal readonly int Week,Count;
            internal readonly Dictionary<JToken,JObject> Rows=new Dictionary<JToken,JObject>(JToken.EqualityComparer);
            internal PinIndex(JArray pins,int week)
            {
                Week=week;
                Count=pins.Count;
                foreach(JObject pin in pins)
                {
                    int start=Scalar.OptionalInteger(pin["from"])??0;
                    int? span=Scalar.OptionalInteger(pin["weeks"]);
                    var id=pin["building"];
                    if(id==null || week<start || (span.HasValue && week>=start+span.Value))continue;
                    if(!Rows.ContainsKey(id))Rows.Add(id,pin);
                }
            }
        }
        static readonly ConditionalWeakTable<JArray,PinIndex> PinIndexes=new ConditionalWeakTable<JArray,PinIndex>();
        static JObject Pin(NativeWorld w,JObject b)
        {
            if(!(w.State["labour"]["pins"] is JArray pins) || pins.Count==0 || b["id"]==null)return null;
            int week=Scalar.Integer(w.State["week"]);
            if(!PinIndexes.TryGetValue(pins,out var index) || index.Week!=week || index.Count!=pins.Count)
                index=RefreshPins(pins,week);
            return index.Rows.TryGetValue(b["id"],out var pin) ? pin : null;
        }
        static PinIndex RefreshPins(JArray pins,int week)
        {
            lock(PinIndexes)
            {
                if(PinIndexes.TryGetValue(pins,out var index) && index.Week==week && index.Count==pins.Count)return index;
                PinIndexes.Remove(pins);
                PinIndexes.Add(pins,index=new PinIndex(pins,week));
                return index;
            }
        }
        public static double Reserve(NativeWorld w,int index)
        {
            var b=(JObject)w.State["buildings"][index];
            double amount=4*Math.Max(0,BuildingMetrics.Read(b,BuildingMetrics.Field.Cost)??0);
            return Scalar.OptionalReal(Pin(w,b)?["reserve"])??(amount>0 ? Scalar.Real(b["cash"])/amount : 0);
        }
        static JArray Zero(int count) => new JArray(new double[count]);
        static void Default(JObject b,string key,JToken value)
        {
            var t=b[key];
            if(t==null || t.Type==JTokenType.Null) b[key]=value;
        }
        // Same result as Default(b,key,(JToken)value) but only allocates the
        // JValue when the key is actually written.
        static void Default(JObject b,string key,int value)
        {
            var t=b[key];
            if(t==null || t.Type==JTokenType.Null) b[key]=value;
        }
        static double OpenCap(JObject b) => Flag(b["mothballed"]) ? 0 :
            Math.Max(0,Scalar.Real(b["capacity"])-Math.Max(0,Scalar.OptionalReal(b["moth"])??0));
        public static void EnsureStaff(NativeWorld w,JObject bd,int? opened=null,bool methodChanged=false)
        {
            if(Flag(bd["plot"])) return;
            EnsureStaff(w,bd,Staff(w,bd),opened,methodChanged);
        }

        static void EnsureStaff(NativeWorld w,JObject bd,JobLine[] lines,int? opened,bool methodChanged,JObject parameters=null)
        {
            var lp=parameters??Parameters(w);int s=BuildingMetrics.StateOf(bd), np=Scalar.Integer(lp["nP"]);
            bool SameOccupations(JArray old)
            {
                if (old.Count!=lines.Length) return false;
                for (int j=0;j<lines.Length;j++) if (Scalar.Integer(old[j])!=lines[j].Profession) return false;
                return true;
            }
            if(!(bd["emp"] is JArray emp))
            {
                if(!(Scalar.OptionalReal(bd["wage"])>0))
                {
                    double sum=0,weight=0;
                    bool haveCo=false,haveHa=false,haveWage=false;
                    int co=0,ha=0;
                    JToken wageToken=null;
                    for(int j=0;j<lines.Length;j++)
                    {
                        var x=lines[j];
                        int p=x.Profession;
                        if(!haveCo){co=Scalar.Integer(lp["co"]);haveCo=true;}
                        if(p==co)
                        {
                            if(!haveHa){ha=Scalar.Integer(lp["ha"]);haveHa=true;}
                            p=ha;
                        }
                        if(!haveWage){wageToken=w.State["labour"]["wage"];haveWage=true;}
                        double pay=At(w,wageToken,s*np+p);
                        if(pay>0 && x.Ladder>0)
                        {
                            sum+=x.PerCap*pay/x.Ladder;
                            weight+=x.PerCap;
                        }
                    }
                    bd["wage"]=weight>0 ? sum/weight : At(w,w.State["labour"]["w0Fa"],s);
                }
                bd["emp"]=Zero(lines.Length);
                if(!BuildingMetrics.Read(bd,BuildingMetrics.Field.HireRate).HasValue)BuildingMetrics.Put(bd,BuildingMetrics.Field.HireRate,.05);
                for(int k=0;k<HireKeys.Length;k++) Default(bd,HireKeys[k],0);
                for(int slot=0;slot<5;slot++)
                {
                    var key=(BuildingMetrics.Field)slot;
                    if(!BuildingMetrics.Read(bd,key).HasValue)BuildingMetrics.Put(bd,key,0);
                }
                if(BuildingMetrics.Read(bd,BuildingMetrics.Field.Revenue)==null || BuildingMetrics.Read(bd,BuildingMetrics.Field.Cost)==null)
                {
                    var price=ExpectedWeek(w,bd);
                    BuildingMetrics.Put(bd,BuildingMetrics.Field.Revenue,Scalar.Real(price["rev"]));BuildingMetrics.Put(bd,BuildingMetrics.Field.Cost,Scalar.Real(price["cost"]));
                }
                var acctToken=bd["acct"];
                if(acctToken?.Annotation<WeeklyAccount>()==null)
                {
                    var acct=(JObject)acctToken;
                    for(int k=0;k<AccountKeys.Length;k++) Default(acct,AccountKeys[k],0);
                }
            }
            else if(!(bd["empP"] is JArray old) || old.Count!=Employment.Count(emp))
            {
                if(Employment.Count(emp)!=lines.Length) bd["emp"]=Zero(lines.Length);
            }
            else if(methodChanged || !SameOccupations(old))
            {
                var pool=new Dictionary<int,double>();
                for(int i=0;i<old.Count;i++) if(Employment.At(emp,i)>0)
                {
                    int p=Scalar.Integer(old[i]);pool.TryGetValue(p,out double left);pool[p]=left+Employment.At(emp,i);
                }
                double cap=Scalar.OptionalReal(bd["moth"])>0 ? OpenCap(bd) : Math.Max(0,Scalar.Real(bd["capacity"]));
                var next=Zero(lines.Length);
                for(int i=0;i<lines.Length;i++)
                {
                    int p=lines[i].Profession;
                    if(!pool.TryGetValue(p,out double left) || left<=0) continue;
                    double used=Math.Min(left,lines[i].PerCap*cap);
                    next[i]=used;pool[p]=left-used;
                }
                foreach(var pair in pool) if(pair.Value>0)
                {
                    if((w.State["politics"] as JObject)?["fired"] is JObject fired) w.Column<double>(fired)[s*np+pair.Key]+=pair.Value;
                    BuildingMetrics.Put(bd,BuildingMetrics.Field.Fired,(BuildingMetrics.Read(bd,BuildingMetrics.Field.Fired)??0)+pair.Value);
                }
                BuildingMetrics.Put(bd,BuildingMetrics.Field.Staff,cap);bd["emp"]=next;
            }
            else
            {
                Default(bd,"opened",opened??Scalar.Integer(w.State["week"]));
                return;
            }
            var occupations=new JArray();
            foreach (var line in lines) occupations.Add(line.Profession);
            bd["empP"]=occupations;
            if(w.LiveAccounts)Employment.Enable(bd);
            Default(bd,"opened",opened??Scalar.Integer(w.State["week"]));
        }
        internal sealed class Staffing
        {
            internal readonly double[][] Full, Need, Request, Got, Cut;
            internal struct Status
            {
                internal bool Active,Public,Cooperative;
            }
            internal Status[] Flags;
            internal readonly JobLine[][] Lines;
            internal sbyte[] Reforms;
            internal readonly Recipe[] Methods;
            internal double[] Jobs,CrewNeed,CrewGot,ServantNeed,ServantGot;
            internal Staffing(int buildings)
            {
                Lines=new JobLine[buildings][];
                Methods=new Recipe[buildings];
                Full=new double[buildings][]; Need=new double[buildings][];
                Request=new double[buildings][]; Got=new double[buildings][]; Cut=new double[buildings][];
            }
            static JArray Rows(double[][] values)
            {
                var rows=new JArray();
                for(int i=0;i<values.Length;i++)
                {
                    var x=values[i];
                    rows.Add(x==null ? (JToken)JValue.CreateNull() : new JArray(x));
                }
                return rows;
            }
            internal void Export(JToken emp)
            {
                if(Jobs!=null)
                {
                    emp["J"]=new JArray(Jobs);
                    emp["crewNeed"]=new JArray(CrewNeed);
                    emp["crewGot"]=new JArray(CrewGot);
                    emp["svNeed"]=new JArray(ServantNeed);
                    emp["svGot"]=new JArray(ServantGot);
                    CrewNeed=CrewGot=ServantNeed=ServantGot=null;
                    emp["lay"]=Zero(Full.Length);
                    Jobs=null;
                }
                emp["need"]=Rows(Need); emp["full"]=Rows(Full); emp["req"]=Rows(Request);
                emp["got"]=Rows(Got); emp["cut"]=Rows(Cut);
            }
        }

        public static void Needs(NativeWorld w,JObject scratch)
        {
            PrepareNeeds(w,scratch).Export(scratch["emp"]);
        }

        static Staffing PrepareNeeds(NativeWorld w,JObject scratch,bool typedJobs=false)
        {
            var bld=(JArray)w.State["buildings"];var l=w.State["labour"];
            int ns=Scalar.Integer(w.State["dims"]["nStates"]),nn=Scalar.Integer(w.State["dims"]["nNations"]);
            if(!(l["emancWeek"] is JObject) || w.Column(l["emancWeek"]).Length!=nn)
            {
                var initial=new int[nn];
                for(int n=0;n<nn;n++)initial[n]=-1;
                l["emancWeek"]=w.AddColumn(initial);
            }
            var steps=new sbyte[nn];
            if(nn>0)
            {
                var reformToken=w.State["nations"]["landReform"];
                if(w.State["politics"] is JObject && reformToken is JObject)
                {
                    var reformColumn=w.Column(reformToken);
                    int reformLength=reformColumn.Length;
                    for(int n=0;n<nn;n++)
                        steps[n]=n<reformLength
                            ? (sbyte)(int)(double)NativeWorld.NumberAt(reformColumn,n)
                            : (sbyte)ReformByLaw(w,n);
                }
                else for(int n=0;n<nn;n++)steps[n]=(sbyte)ReformByLaw(w,n);
            }
            if(l["lrPrev"] is JObject prev)
            {
                var prevColumn=w.Column(prev);
                if(prevColumn.Length==nn)
                    for(int n=0;n<nn;n++)
                        if((double)NativeWorld.NumberAt(prevColumn,n)==0 && steps[n]!=0)
                            w.Column<int>(l["emancWeek"])[n]=Scalar.Integer(w.State["week"]);
            }
            l["lrPrev"]=w.AddColumn(steps);
            int groupCount=w.Column(w.State["households"]["cash"]).Length;
            var e=new JObject {["nB"]=bld.Count};
            if(!typedJobs){e["lay"]=Zero(bld.Count);e["J"]=Zero(groupCount);}
            var plan=new Staffing(bld.Count) { Reforms=steps };
            var parameters=Parameters(w);
            int co=Scalar.Integer(parameters["co"]);
            if(typedJobs)
            {
                plan.Jobs=new double[groupCount];
                plan.CrewNeed=new double[ns];plan.CrewGot=new double[ns];
                plan.ServantNeed=new double[ns];plan.ServantGot=new double[ns];
            }
            else for(int k=0;k<CrewKeys.Length;k++) e[CrewKeys[k]]=Zero(ns);
            e.AddAnnotation(plan);
            var tables=NativeData.Tables(w.Data);
            var recipes=Recipes.Shared(tables);
            if(typedJobs)plan.Flags=new Staffing.Status[bld.Count];
            // Only remapping staff can write a shared dismissal total. Defer
            // these exceptional rows and replay them in opening order.
            bool parallel=typedJobs && w.LiveAccounts && bld.Count>=512;
            var deferred=parallel?new bool[bld.Count]:null;
            int week=Scalar.Integer(w.State["week"]);
            void Prepare(int i,bool isolated)
            {
                var b=(JObject)bld[i]; BuildingMetrics.Put(b,BuildingMetrics.Field.RunPlan,(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0));
                if(BuildingMetrics.Plot(b)) return;
                var method=plan.Methods[i]=recipes.ForBuilding(b);
                bool cooperative=IsCoOwned(b,co);
                var lines=plan.Lines[i]=Staff(w,method,cooperative);
                int count=lines.Length;
                if(isolated)
                {
                    if(!(b["emp"] is JArray emp) || !(b["empP"] is JArray old) ||
                        old.Count!=count || Employment.Count(emp)!=count)
                    { deferred[i]=true;return; }
                    for(int j=0;j<count;j++)
                        if(Scalar.Integer(old[j])!=lines[j].Profession){deferred[i]=true;return;}
                    var openedToken=b["opened"];
                    if(openedToken==null || openedToken.Type==JTokenType.Null)b["opened"]=week;
                }
                else EnsureStaff(w,b,lines,null,false,parameters);
                double cap=Math.Max(0,Scalar.Real(b["capacity"])),run=(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0);
                bool active=IsActive(b);
                if(typedJobs)plan.Flags[i]=new Staffing.Status {
                    Active=active,
                    Public=active && (Scalar.OptionalInteger(b["ownerType"])==4 ||
                        Scalar.OptionalFlag(tables.Find("buildings",BuildingMetrics.KindOf(b))?["public"])==true),
                    Cooperative=active && cooperative
                };
                if(Scalar.OptionalReal(b["moth"])>0 && active)
                {
                    double total=cap;cap=OpenCap(b);run=cap>0?Math.Min(1,run*total/cap):0;
                }
                var full=plan.Full[i]=new double[count];
                var need=plan.Need[i]=new double[count];
                if(active)
                {
                    double factor=Math.Max(run,.35);
                    for(int j=0;j<count;j++)
                    {
                        double qty=full[j]=lines[j].PerCap*cap;
                        need[j]=qty*factor;
                    }
                }
                else
                {
                    for(int j=0;j<count;j++) full[j]=lines[j].PerCap*cap;
                    plan.Request[i]=new double[count];
                }
                plan.Got[i]=new double[count];
                BuildingMetrics.Put(b,BuildingMetrics.Field.Staff,cap);
            }
            if(parallel)
            {
                int blocks=Math.Min(6,Math.Max(1,Environment.ProcessorCount/2));
                System.Threading.Tasks.Parallel.For(0,blocks,block=>{
                    int end=bld.Count*(block+1)/blocks;
                    for(int i=bld.Count*block/blocks;i<end;i++)Prepare(i,true);
                });
            }
            for(int i=0;i<bld.Count;i++)if(!parallel || deferred[i])Prepare(i,false);
            scratch["emp"]=e;
            return plan;
        }
    }
}
```