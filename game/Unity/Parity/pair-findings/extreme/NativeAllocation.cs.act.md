# NativeAllocation.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeAllocation.cs`
- JavaScript reference: `core/labour/market.js`
- Model: claude-opus-5-5 (high effort); 50183 tokens in, 34093 out, about $0.88
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Gains are estimated, not measured. Largest first.

1. **`Settle` family moves now share one cached `FamilyMover`** (caching, algorithmic). Before, every moved cell called `MoveFamilies`. Each call re-ran `NativeLabour.Parameters`, `NativeLabour.Weights`, the `nP` parse, the `heads`/`cash`/`pop` column lookups and the population check. With population on, each call also built a new `NativeMigration.Transfers`. The month-end settle now builds all of this once. Expected 5–50× on `Settle` with population on, 2–4× with it off.
2. **`FitStaff` uses a flat index of staff lines grouped by (state, profession)** (data layout, algorithmic, allocations). This replaces S tuple lists. The forced-cut pass is now O(lines of p) instead of O(P × all lines in the state). The `JArray` from the `b["emp"] is JArray staff` test is cached, so `b["emp"]` is no longer looked up per line. `lp["donors"][p].Values<int>()` is parsed once per profession instead of once per state × profession. Sum and cut order within each profession is still building order, so floating-point results are bit-identical. Expected 3–10× on `FitStaff`.
3. **The instance `Transfer` path without population reuses a per-instance `FamilyMover`** (caching). It no longer recomputes parameters, weights and column lookups on every family move in `Separate`, `Match` and `Plots`. A new `Transfers` is still built per call in the population branch, exactly as before. Expected 1.5–3× per transfer.
4. **`Separate` hoists invariant work out of the staff-line loop and caches columns** (hot-path hoisting). `D(b["wage"])` and `Employment.Count(staff)` are computed once per building instead of per line. `plotIn` and `plotQuit` are resolved lazily once instead of via `Stock(...)` on every plot quit; `Plots` does the same for `plotIn`. Expected 1.1–1.4× on `Separate`.
5. **`Match` parses opening donor lists once per profession instead of per state × profession** (avoid repeated parsing). Expected 2–5× on that one-off seeding block, negligible overall.
6. **The week number is cached per instance** (avoid repeated parsing). It was parsed from JSON for every hired plant and every reason event. Expected under 1.05×.
7. **LINQ removed from the constructor's `WP` mask and the `FitStaff` scratch initialisation** (allocations). The original LINQ is kept as a fallback when `WP` is not a `JArray`, so behaviour is the same. Expected under 1.05×.

## Risks

- **Change 1:** this is the only real assumption. A single `NativeMigration.Transfers` is reused across the successive `Family` calls of one `Settle` pass. The existing instance code already does exactly this across many `Family` calls; it only drops the object after `UpdateQualifications`, which never runs inside `Settle`. If `Transfers` held state that goes stale after its own `Family` calls, results could differ. In that case, pass `false` to the `FamilyMover` in `Settle` to restore one `Transfers` per call.
- **Changes 1 and 3:** the `heads`/`cash` columns and the population length check are cached for the mover's lifetime. This assumes no move replaces those columns or changes `pop.n`'s length; the moves only edit values in place.
- **Change 2:** this assumes `Employment.Put` edits the emp array in place. The original `FitStaff` already relies on this when it calls `Employment.Put(staff, …)` repeatedly on a cached token. Malformed data only: an out-of-range state or profession index on a staff line now throws during collection rather than later in the per-state loop. Donor lists are converted up front, which `Match` already requires via `ToObject<int[][]>()`.
- All other changes: none.

```csharp
using System;
using System.Collections.Generic;
using Separation=Ledger.Simulation.LabourSeparation;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Stage 2d-f. The existing kernels consume rows in stable building, state and
    // profession order. Family transfers must run before the next kernel reads stock.
    public sealed class NativeAllocation
    {
        readonly NativeWorld w;
        readonly NativeLabour.Staffing plan;
        readonly JObject h,l,lp,emp,scratch;
        readonly JArray reasons,buildings;
        readonly int S,P,co,ha;
        readonly NativeLabour.Workforce weights;
        readonly double[] heads,plots,ages,adults;
        readonly bool test;
        readonly byte[] wp;
        readonly bool population;
        int? week;
        double[] plotInColumn,plotQuitColumn;
        FamilyMover mover;

        static double D(JToken x,double fallback=0) => Scalar.OptionalReal(x) ?? fallback;
        static bool Flag(JToken x) => Scalar.OptionalFlag(x) ?? false;
        static bool Active(JToken b) => !Flag(b["plot"]) && !Flag(b["closed"]) && !Flag(b["mothballed"]) && D(b["capacity"])>0;
        double[] Stock(JToken x) => x==null || x.Type==JTokenType.Null ? null : w.Column<double>(x);
        double[] Ensure(string key,int size)
        {
            if(Stock(l[key])?.Length!=size) l[key]=w.AddColumn(new double[size]);
            return Stock(l[key]);
        }
        int Week() => week ??= Scalar.Integer(w.State["week"]);
        NativeAllocation(NativeWorld world,JArray log,JObject work)
        {
            w=world; reasons=log; scratch=work; emp=(JObject)work["emp"];
            plan=emp?.Annotation<NativeLabour.Staffing>();
            lp=NativeLabour.Parameters(w); weights=NativeLabour.Weights(lp); h=(JObject)w.State["households"]; l=(JObject)w.State["labour"];
            buildings=(JArray)w.State["buildings"];
            S=Scalar.Integer(w.State["dims"]["nStates"]); P=Scalar.Integer(lp["nP"]); co=Scalar.Integer(lp["co"]); ha=Scalar.Integer(lp["ha"]);
            test=Flag(lp["test"]);
            var wpToken=lp["WP"];
            if(wpToken is JArray wpArray)
            {
                var mask=new byte[wpArray.Count];
                for(int i=0;i<mask.Length;i++)mask[i]=(byte)(Flag(wpArray[i])?1:0);
                wp=mask;
            }
            else wp=wpToken.Select(x=>(byte)(Flag(x)?1:0)).ToArray();
            heads=Stock(h["heads"]); plots=Stock(h["onPlot"]);
            population=Flag(w.State["pop"]?["on"]);
            var n=population?Stock(w.State["pop"]["n"]):null;
            if(n?.Length==heads.Length*3) adults=n;
            else ages=Stock(h["startAges"]);
        }
        void SaveOwners(double[] owners)
        {
            if(!(scratch["lab"] is JObject))
                scratch["lab"]=w.LiveAccounts ? new JObject() : new JObject {["svcPaid"]=new JArray(new double[S*P])};
            if(w.LiveAccounts)scratch["lab"]["coOwn"]=w.AddColumn(owners);
            else scratch["lab"]["coOwn"]=new JArray(owners);
        }

        double Workers(int g,int p)
        {
            int a=3*g;
            if(adults!=null)return adults[a+1]*weights.Weight[p];
            if(ages!=null&&ages[a]+ages[a+1]+ages[a+2]>0)return heads[g]*ages[a+1]*weights.Weight[p];
            return heads[g]*weights.Participation[p]/weights.HouseholdSize;
        }
        void Reason(JToken b,string kind,string act,double amount,int? target,double first,double second,double rate=0)
        {
            new ReportEvent {
                Kind=kind,Act=act,Amount=amount,Actor=(b["id"] as JValue)?.Value,
                Target=target.HasValue?"profession":null,
                Item=target.HasValue?(lp["ids"][target.Value] as JValue)?.Value:null,
                A=first,B=second,C=rate
            }.Emit(reasons,Week());
        }
        NativeMigration.Transfers transfers;
        double Transfer(int s,int from,int to,double wk)
        {
            if(!(wk>0)||from==to)return 0;
            if(adults==null)
            {
                mover??=new FamilyMover(w,false);
                return mover.Move(s,from,to,wk);
            }
            transfers??=new NativeMigration.Transfers(w);
            return transfers.Family(s*P+from,s*P+to,wk/weights.Weight[from])>0?wk:0;
        }

        // Caches the per-world lookups MoveFamilies needs. Construction mirrors the
        // evaluation order of the original static body.
        sealed class FamilyMover
        {
            readonly NativeWorld w;
            readonly NativeLabour.Workforce weights;
            readonly int p;
            readonly JToken h;
            readonly double[] heads;
            readonly bool population;
            readonly bool reuseTransfers;
            double[] cash;
            NativeMigration.Transfers transfers;
            public FamilyMover(NativeWorld world,bool reuse)
            {
                w=world; reuseTransfers=reuse;
                var lp=NativeLabour.Parameters(w); weights=NativeLabour.Weights(lp); p=Scalar.Integer(lp["nP"]);
                h=w.State["households"]; heads=w.Column<double>(h["heads"]);
                var pop=w.State["pop"];
                population=Flag(pop?["on"]) && w.Column(pop["n"]).Length==heads.Length*3;
            }
            // Caller guarantees wk>0 and from!=to.
            public double Move(int s,int from,int to,double wk)
            {
                int f=s*p+from,t=s*p+to;
                if(population)
                {
                    var tr=reuseTransfers ? (transfers??=new NativeMigration.Transfers(w)) : new NativeMigration.Transfers(w);
                    return tr.Family(f,t,wk/weights.Weight[from])>0?wk:0;
                }
                double available=NativeLabour.Workers(w,s,from);
                if(!(available>0))return 0;
                cash??=w.Column<double>(h["cash"]);
                double share=Math.Min(1,wk/available), count=heads[f]*share, money=Math.Max(0,cash[f])*share;
                if(money>0){cash[f]-=money;cash[t]+=money;}
                NativeMigration.MoveLivingConditions(w,f,t,count,heads[f],heads[t]);
                heads[f]-=count; heads[t]+=count;
                return available*share;
            }
        }

        public static double MoveFamilies(NativeWorld w,int s,int from,int to,double wk)
        {
            if(!(wk>0)||from==to)return 0;
            return new FamilyMover(w,false).Move(s,from,to,wk);
        }
        double ToPlot(int s,int p,double amount)
        {
            if(!(amount>0))return 0;
            if(co<0||test||p==co){plots[s*P+p]+=amount;return amount;}
            return Transfer(s,p,co,Math.Min(amount,Workers(s*P+p,p)));
        }
        public static double Settle(NativeWorld w,JArray reasons,JObject scratch)
        {
            var lp=NativeLabour.Parameters(w);
            int co=Scalar.Integer(lp["co"]), count=Scalar.Integer(lp["nP"]);
            var marker=w.State["households"]["onPlot"];
            if(co<0||Flag(lp["test"])||marker==null)return 0;
            var plots=w.Column<double>(marker);
            var supply=new NativeLabour.WorkerSupply(w);
            double total=0;
            FamilyMover mover=null;
            for(int i=0;i<plots.Length;i++)
            {
                int s=i/count,p=i%count;
                if(p==co||!(plots[i]>1e-9))continue;
                double wk=Math.Min(plots[i],supply.At(s,p));
                double moved=0;
                if(wk>0)
                {
                    mover??=new FamilyMover(w,true);
                    moved=mover.Move(s,p,co,wk);
                }
                if(moved>0){plots[i]=Math.Max(0,plots[i]-moved);total+=moved;}
            }
            return total;
        }
        public static void Separate(NativeWorld w,JArray reasons,JObject scratch) => new NativeAllocation(w,reasons,scratch).Separate();
        public static void Match(NativeWorld w,JArray reasons,JObject scratch) => new NativeAllocation(w,reasons,scratch).Match();
        public static void Plots(NativeWorld w,JArray reasons,JObject scratch) => new NativeAllocation(w,reasons,scratch).Plots();
        public static void Groups(NativeWorld w,JArray reasons,JObject scratch) => new NativeAllocation(w,reasons,scratch).Groups();
        void Separate()
        {
            var changes=new List<(int Index,int Start,int Count,bool Cut,double Reserve,double Closed)>();
            var rows=new Separation.Line[buildings.Count];
            int next=0;
            var owned=new double[S];var wages=Stock(l["plotWage"]);var rural=w.Column<byte>(h["rural"]);
            for(int i=0;i<buildings.Count;i++)
            {
                var b=(JObject)buildings[i];
                if(Flag(b["plot"])||!(b["emp"] is JArray staff)||!Employment.AnyPositive(staff))continue;
                int s=BuildingMetrics.StateOf(b);
                if(!(plan?.Flags?[i].Active??Active(b)))
                {
                    double total=0;
                    total+=Employment.Sum(staff);
                    if(total>0)changes.Add((i,0,0,false,0,total));
                    continue;
                }
                var lines=plan?.Lines[i]??NativeLabour.Staff(w,b);var cut=plan==null ? (emp["cut"][i] as JArray)?.ToObject<double[]>() : plan.Cut[i];
                bool farm=rural[s]!=0, owner=(plan?.Flags?[i].Cooperative??NativeLabour.IsCoOwned(w,b)), reserve=false;
                int start=next;
                int lineCount=Employment.Count(staff);
                double wage=lineCount>0 ? D(b["wage"]) : 0;
                for(int j=0;j<lineCount;j++)
                {
                    int p=lines[j].Profession;
                    double x=Employment.At(staff,j),pay=wage*lines[j].Ladder,full=(plan?.Full[i][j] ?? D(emp["full"][i][j])),need=(plan?.Need[i][j] ?? D(emp["need"][i][j]));
                    if(owner&&p==co)owned[s]+=x;
                    if(!(x>0)||(x<=full&&x<=need&&!((cut?[j]??0)>0)&&!(farm&&wp[p]!=0&&pay<=wages[s])))continue;
                    reserve|=x>need;
                    if(next==rows.Length)Array.Resize(ref rows,2*rows.Length);
                    rows[next++]=new Separation.Line { Slot=(ushort)j,Profession=(ushort)p,Initial=x,Staff=x,
                        Full=full,Need=need,Cut=cut?[j]??0,Pay=pay };
                }
                if(next>start)changes.Add((i,start,next-start,cut!=null,reserve?NativeLabour.Reserve(w,i):0,0));
            }
            var room=new double[S];var available=new double[S*P];
            var land=Stock(l["plotP0"]);var crew=Stock(l["crewPeas"]);
            for(int s=0;s<S;s++)
            {
                double peasants=co<0?0:Workers(s*P+co,co), cap=land?[s]??0;
                double occupied=co<0?0:Math.Max(0,peasants-owned[s]-(crew?[s]??0));
                if(rural[s]==0)cap=0;
                else if(test&&co>=0)cap=Math.Max(cap,peasants);
                for(int p=0;p<P;p++)
                {
                    int g=s*P+p;
                    double workers=wp[p]!=0?Workers(g,p):0;
                    if(plots[g]>workers)plots[g]=Math.Max(0,workers);
                    available[g]=Math.Max(0,workers-plots[g]);
                    occupied+=plots[g];
                }
                room[s]=Math.Max(0,cap-occupied);
            }
            var fired=Stock(w.State["politics"]?["fired"]);
            void Note(int s,int p,double a){if(fired!=null&&a>0)fired[s*P+p]+=a;}
            void Change(Separation.Action code,int i,double x,in Separation.Line line)
            {
                var b=buildings[i];int s=BuildingMetrics.StateOf(b),p=line.Profession;
                Employment.Put(b["emp"],(int)line.Slot,line.Staff);
                switch(code)
                {
                    case Separation.Action.Capacity: case Separation.Action.Glut:
                        BuildingMetrics.Add(b,BuildingMetrics.Field.Excess,x);if(code==Separation.Action.Glut)Note(s,p,x);break;
                    case Separation.Action.Cut: BuildingMetrics.Add(b,BuildingMetrics.Field.Fired,x);Note(s,p,x);break;
                    case Separation.Action.Plot:
                        ToPlot(s,p,x);
                        (plotInColumn??=Stock(l["plotIn"]))[s]+=x;
                        (plotQuitColumn??=Stock(l["plotQuit"]))[s]+=x;
                        BuildingMetrics.Add(b,BuildingMetrics.Field.Quit,x);break;
                }
            }
            Separation.Change apply=Change;
            foreach(var change in changes)
            {
                var b=(JObject)buildings[change.Index];int s=BuildingMetrics.StateOf(b);
                if(change.Closed>0)
                {
                    double x=change.Closed;
                    Reason(b,"fire","mothball",x,null,0,x);BuildingMetrics.Add(b,BuildingMetrics.Field.Fired,x);
                    var lines=plan?.Lines[change.Index]??NativeLabour.Staff(w,b);
                    for(int k=0;k<Employment.Count(b["emp"]);k++){Note(s,lines[k].Profession,Employment.At(b["emp"],k));Employment.Put(b["emp"],k,0);}
                }
                else Separation.Apply(change.Index,s,rows,change.Start,change.Count,change.Cut,rural[s]!=0,
                    change.Reserve,wp,room,wages,available,apply);
            }
        }
        void Match()
        {
            bool skilled=population&&!test;
            var pop=w.State["pop"];
            if(skilled&&pop["qualifications"]==null)
            {
                var prior=Stock(l["from"]);
                var opening=new int[P][];
                for(int s=0;s<S;s++)for(int p=0;p<P;p++)
                {
                    var list=opening[p]??=lp["openingDonors"][p].Values<int>().ToArray();
                    for(int k=0;k<list.Length;k++)
                    {
                        int q=list[k];
                        double amount=prior[(s*P+p)*P+q];
                        if(amount>0&&wp[q]!=0)Transfer(s,q,p,amount);
                    }
                }
                NativeProfessions.UpdateQualifications(w,0);
                transfers=null;
                mover=null;
            }
            var crews=new double[S];
            if(test&&ha>=0&&w.State["sites"] is JArray sites)
                foreach(var site in sites)
                {
                    if(Flag(site["done"])||Flag(site["abandoned"]))continue;
                    double weeks=D(site["crewWeeks"]);
                    if(weeks>0)crews[Scalar.Integer(site["state"])]+=Math.Max(0,Math.Min(weeks/Math.Max(1,D(site["weeks"])),weeks-D(site["workDone"]))-D(site["cpLast"]))*D(lp["CREW"]);
                }
            var wages=weights.Weight; var rates=weights.Rate;
            int sv=Scalar.Integer(lp["sv"]);
            var solver=new LabourMatching(S,P,co,ha,sv,skilled,adults!=null,test,wp,wages,rates,
                lp["donors"].ToObject<int[][]>(),lp[population?"donors":"openingDonors"].ToObject<int[][]>());
            var plotWage=Stock(l["plotWage"]); var coOwn=Stock(l["coOwnS"]); var svc=Stock(h["svcWant"]);
            var qualifications=skilled ? Stock(pop["qualifications"]) : null;
            var work=w.Matching??new LabourMatching.Workspace();
            work.Begin();
            var reforms=plan?.Reforms;
            var owners=new NativeWorld.NumericColumn(w,w.State["states"]?["nation"]);
            for(int s=0;s<S;s++)
            {
                var region=solver.states[s]=work.RegionAt(s,P);
                region.PlotWage=plotWage[s];
                region.Owners=coOwn?[s]??0;
                int owner=(int)owners.At(s);
                region.Quota=reforms!=null && (uint)owner<(uint)reforms.Length
                    ? (reforms[owner]==0 ? .002 : 1) : NativeLabour.QuotaWeek(w,s);
                region.Crew=crews[s];
                for(int p=0;p<P;p++)
                {
                    int g=s*P+p;
                    region.People[p]=adults?[3*g+1]??heads[g];
                    region.Shares[p]=ages!=null && ages[3*g]+ages[3*g+1]+ages[3*g+2]>0 ? ages[3*g+1] : -1;
                    region.Plot[p]=plots[g];
                    if (sv>=0) region.Servants+=svc[g];
                }
            }
            var table=w.Data["buildings"];
            for(int i=0;i<buildings.Count;i++)
            {
                var b=(JObject)buildings[i]; if(!(plan?.Flags?[i].Active??Active(b)))continue;
                var lines=plan?.Lines[i]??NativeLabour.Staff(w,b);
                int? row=plan?.Flags==null ? Scalar.OptionalInteger(table?["index"]?[BuildingMetrics.KindOf(b)]) : null;
                var plant=work.PlantAt(solver.buildings.Count);
                plant.Id=i;
                plant.State=BuildingMetrics.StateOf(b);
                plant.Public=plan?.Flags?[i].Public??(Scalar.OptionalInteger(b["ownerType"])==4 || row.HasValue && Flag(table["rows"][row.Value]["public"]));
                plant.Wage=D(b["wage"],double.NaN);
                plant.Quit=BuildingMetrics.Read(b,BuildingMetrics.Field.Quit)??double.NaN;
                plant.Poached=BuildingMetrics.Read(b,BuildingMetrics.Field.Poached)??double.NaN;
                plant.From=BuildingMetrics.Read(b,BuildingMetrics.Field.From)??double.NaN;
                plant.Rate=BuildingMetrics.Read(b,BuildingMetrics.Field.HireRate)??double.NaN;
                plant.Failed=Scalar.OptionalInteger(b["hireFail"])??0;
                plant.Vacancies=(int)(BuildingMetrics.Read(b,BuildingMetrics.Field.Vacancies)??-1);
                solver.buildings.Add(plant);
                var employed=b["emp"];
                var stateLines=solver.states[plant.State].Lines;
                for(int j=0;j<lines.Length;j++)
                {
                    var line=work.NextLine();
                    line.Plant=plant;
                    line.Slot=j;
                    line.P=lines[j].Profession;
                    line.Ladder=lines[j].Ladder;
                    line.Staff=Employment.At(employed,j);
                    line.Request=plan?.Request[i][j] ?? D(emp["req"][i][j]);
                    line.Need=plan?.Need[i][j] ?? D(emp["need"][i][j]);
                    line.Full=plan?.Full[i][j] ?? D(emp["full"][i][j]);
                    plant.Lines.Add(line);
                    stateLines.Add(line);
                }
            }
            var peas=Ensure("crewPeas",S); var lab=Ensure("crewLab",S); var fill=Ensure("crewFill",S);
            if(l["quotaHit"]==null)l["quotaHit"]=w.AddColumn(new byte[S]);
            var quota=w.Column<byte>(l["quotaHit"]);
            var from=Stock(l["from"]); Array.Clear(from,0,from.Length);
            var plotOut=Stock(l["plotOut"]);
            solver.MatchRegions(qualifications,from);
            foreach(var plant in solver.buildings) solver.Report(plant);
            for(int s=0;s<S;s++)
            {
                var region=solver.states[s];
                lab[s]=region.CrewGot;
                if(plan?.CrewNeed!=null)
                {
                    plan.CrewNeed[s]=region.Crew;plan.CrewGot[s]=region.CrewGot;
                    plan.ServantNeed[s]=region.Servants;plan.ServantGot[s]=region.ServiceGot;
                }
                else
                {
                    NativeWorld.Put(emp["crewNeed"],s,region.Crew);
                    NativeWorld.Put(emp["crewGot"],s,lab[s]);
                    NativeWorld.Put(emp["svNeed"],s,region.Servants);
                    NativeWorld.Put(emp["svGot"],s,region.ServiceGot);
                }
                peas[s]=region.CrewPeas; fill[s]=region.Crew>0 ? (lab[s]+peas[s])/region.Crew : 1;
                quota[s]=(byte)(region.Limited?1:0);
                for(int p=0;p<P;p++)
                {
                    int g=s*P+p;
                    plots[g]=region.Plot[p]; plotOut[s]+=region.PlotOut[p];
                    if(plan?.Jobs!=null)plan.Jobs[g]=region.Jobs[p];
                    else NativeWorld.Put(emp["J"],g,region.Jobs[p]);
                }
                foreach(var move in region.Moves) Transfer(s,move.from,move.to,move.amount);
            }
            foreach(var plant in solver.buildings)
            {
                int i=plant.Id;var b=buildings[i];
                BuildingMetrics.Put(b,BuildingMetrics.Field.Quit,plant.Quit); BuildingMetrics.Put(b,BuildingMetrics.Field.Poached,plant.Poached);
                BuildingMetrics.Put(b,BuildingMetrics.Field.From,plant.From);
                foreach(var x in plant.Lines)
                {
                    Employment.Put(b["emp"],x.Slot,x.Staff);
                    if(plan!=null)plan.Got[i][x.Slot]=x.Got;else NativeWorld.Put(emp["got"][i],x.Slot,x.Got);
                }
                int flags=plant.Flags;
                if((flags&1)!=0)BuildingMetrics.PutCount(b,BuildingMetrics.Field.HiredWeek,Week());
                if((flags&2)!=0)BuildingMetrics.PutCount(b,BuildingMetrics.Field.Vacancies,plant.Vacancies);
                if((flags&4)!=0){BuildingMetrics.Put(b,BuildingMetrics.Field.HireRate,plant.Rate);b["hireFail"]=plant.Failed;}
                if((flags&8)!=0)b["hireWait"]=4;
                if((flags&16)!=0)
                    Reason(b,"hire","fail",plant.Requested,null,plant.Requested,plant.Hired,BuildingMetrics.Read(b,BuildingMetrics.Field.HireRate)??0);
            }
        }

        void Plots()
        {
            var rural=w.Column<byte>(h["rural"]);var full=w.Column<byte>(l["plotFull"]);var jobs=emp["J"];
            var land=Stock(l["plotP0"]);var previous=Stock(l["coOwnS"]);var crew=Stock(l["crewPeas"]);
            var states=new LabourPlots.State[S];
            var jobless=new double[S*P];
            var owners=new double[S];
            for(int s=0;s<S;s++)
            {
                ref var row=ref states[s];
                row.Rural=rural[s]!=0;row.Full=full[s]!=0;
                row.Land=land?[s]??0;row.PreviousOwners=previous?[s]??0;row.Crew=crew?[s]??0;
                row.Adults=-1;
                if(co>=0)
                {
                    int g=s*P+co,a=3*g;
                    row.Heads=adults==null?heads[g]:adults[a+1];
                    if(adults==null && ages!=null && ages[a]+ages[a+1]+ages[a+2]>0)row.Adults=ages[a+1];
                }
                for(int i=s*P;i<(s+1)*P;i++)
                {
                    double job=plan?.Jobs?[i]??D(jobs[i]);if(job>0)jobless[i]=job;
                }
            }
            for(int i=0;i<buildings.Count;i++)
            {
                var b=(JObject)buildings[i];
                if(!(plan?.Flags?[i].Active??Active(b))||!(plan?.Flags?[i].Cooperative??NativeLabour.IsCoOwned(w,b))||!(b["emp"] is JArray staff))continue;
                var lines=plan?.Lines[i]??NativeLabour.Staff(w,b);
                for(int j=0;j<lines.Length;j++)if(lines[j].Profession==co)owners[BuildingMetrics.StateOf(b)]+=Employment.At(staff,j);
            }
            SaveOwners(owners);
            void Apply(LabourPlots.Effect code,int i,double value)
            {
                switch(code)
                {
                    case LabourPlots.Effect.Remaining: plots[i]=value;break;
                    case LabourPlots.Effect.Displace: Transfer(i,co,ha,value);break;
                    case LabourPlots.Effect.Hire:
                        double moved=ToPlot(i/P,i%P,value);
                        if(plan?.Jobs!=null)plan.Jobs[i]-=moved;
                        else NativeWorld.Put(jobs,i,D(jobs[i])-moved);
                        (plotInColumn??=Stock(l["plotIn"]))[i/P]+=moved;break;
                    case LabourPlots.Effect.Full:
                        full[i]=1;
                        ((JArray)w.State["alerts"]).Add(new JObject {["week"]=w.State["week"],["kind"]="plots-full",
                            ["state"]=w.Data["states"]["rows"][i]["id"],["amount"]=value});
                        break;
                    case LabourPlots.Effect.Clear: full[i]=0;break;
                }
            }
            // The solver needs opening plots even while callbacks move families.
            LabourPlots.Apply(P,co,ha,adults!=null?1:ages!=null?2:0,test,weights.HouseholdSize,
                co<0?0:weights.Weight[co],co<0?0:weights.Participation[co],wp,states,(double[])plots.Clone(),jobless,owners,Apply);
        }

        void Groups()
        {
            // Only the packet adapter needs a serialized copy of these columns.
            double[] Reset(double[] column)
            {
                Array.Clear(column,0,column.Length);
                return column;
            }
            var openings=Reset(Stock(l["openProd"]));
            var vacant=Reset(Ensure("vacant",openings.Length));
            var hired=Reset(Stock(l["hired"]));
            var supply=Reset(Stock(l["supply"]));
            var occupied=Reset(Stock(l["fillProd"]));
            var employed=Reset(Stock(h["employed"]));
            var pop=Reset(Stock(h["pop"]));
            var labour=Reset(Stock(h["labour"]));
            var jobless=Reset(Stock(h["jobless"]));
            var plotSum=Reset(Stock(h["onPlotS"]));
            var workers=new double[S*P];
            var from=Stock(l["from"]);
            double size=weights.HouseholdSize;
            var pw=weights.Weight;
            var participation=weights.Participation;
            for(int s=0;s<S;s++)
            {
                int start=s*P;
                for(int p=0;p<P;p++)
                {
                    int g=start+p;
                    pop[s]+=heads[g];
                    plotSum[s]+=plots[g];
                    int a=3*g;
                    workers[g]=adults!=null ? adults[a+1]*pw[p] :
                        ages!=null && ages[a]+ages[a+1]+ages[a+2]>0 ? heads[g]*ages[a+1]*pw[p] :
                        heads[g]*participation[p]/size;
                    if(wp[p]!=0){supply[g]=workers[g];labour[s]+=workers[g];}
                }
                for(int cell=0;cell<P*P;cell++)
                {
                    double value=from[start*P+cell];
                    if(value==0)continue;
                    hired[start+cell/P]+=value;
                    employed[start+cell%P]+=value;
                }
                for(int p=0;p<P;p++)
                {
                    int g=start+p;
                    if(wp[p]!=0)jobless[s]+=Math.Max(0,supply[g]-employed[g]-plots[g]);
                }
            }
            var owners=Reset(Ensure("coOwnS",S));
            var capacity=new double[S];
            var notes=new int[buildings.Count];
            for(int i=0;i<buildings.Count;i++)
            {
                var b=(JObject)buildings[i];
                if(!(plan?.Flags?[i].Active??Active(b)))continue;
                int s=BuildingMetrics.StateOf(b);
                var lines=plan?.Lines[i]??NativeLabour.Staff(w,b);
                double run=BuildingMetrics.Read(b,BuildingMetrics.Field.RunPlan)??(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0),prev=(BuildingMetrics.Read(b,BuildingMetrics.Field.StaffFill)??1);
                bool owned=(plan?.Flags?[i].Cooperative??NativeLabour.IsCoOwned(w,b));
                double total=0,weighted=0,staff=0,lowest=double.PositiveInfinity;
                int worst=-1;
                var heldByLine=b["emp"];
                for(int j=0;j<lines.Length;j++)
                {
                    int p=lines[j].Profession,g=s*P+p;
                    double req=plan?.Request[i][j] ?? D((emp["req"][i] as JArray)?[j]);
                    double got=plan?.Got[i][j] ?? D((emp["got"][i] as JArray)?[j]);
                    double need=plan?.Need[i][j] ?? D(emp["need"][i][j]);
                    double held=Employment.At(heldByLine,j),weight=lines[j].PerCap;
                    if(owned && p==co)owners[s]+=held;
                    openings[g]+=need;
                    occupied[g]+=held;
                    if(req!=got)vacant[g]+=Math.Max(0,req-got);
                    double ratio=need>0 ? Math.Min(1,held/need) : 1;
                    total+=weight;
                    weighted+=weight*ratio;
                    staff+=held;
                    if(ratio<lowest){lowest=ratio;worst=p;}
                }
                double fill=total>0 ? weighted/total : 1;
                if(total>0)run=Math.Min(run,staff/(total*D(b["capacity"])));
                BuildingMetrics.Put(b,BuildingMetrics.Field.Run,run);
                BuildingMetrics.Put(b,BuildingMetrics.Field.StaffFill,fill);
                if((fill<LabourGroups.HireNote)!=(prev<LabourGroups.HireNote))notes[i]=worst+1;
            }
            SaveOwners(owners);
            double[] StateValues(string key)
            {
                var column=new double[S];
                var values=emp[key];
                for(int s=0;s<S;s++)column[s]=D(values[s]);
                return column;
            }
            LabourGroups.Finish(S,P,ha,Scalar.Integer(lp["sv"]),co,openings,occupied,vacant,
                plan?.CrewNeed??StateValues("crewNeed"),plan?.CrewGot??StateValues("crewGot"),Stock(l["crewPeas"])??new double[S],
                plan?.ServantNeed??StateValues("svNeed"),plan?.ServantGot??StateValues("svGot"),workers,owners,plots,capacity);
            for(int i=0;i<buildings.Count;i++)
            {
                var b=(JObject)buildings[i];
                if(Flag(b["plot"]))
                {
                    double cap=capacity[BuildingMetrics.StateOf(b)];
                    NativeWorld.Put(b,"capacity",cap);
                    NativeWorld.Put(b,"built",Math.Max(D(b["built"]),cap));
                    BuildingMetrics.PutCount(b,BuildingMetrics.Field.Run,cap>0?1:0);BuildingMetrics.PutCount(b,BuildingMetrics.Field.StaffFill,1);
                }
                else if(notes[i]>0)
                {
                    int p=notes[i]-1,g=BuildingMetrics.StateOf(b)*P+p;
                    double fill=(BuildingMetrics.Read(b,BuildingMetrics.Field.StaffFill)??0);
                    Reason(b,"hire",fill<LabourGroups.HireNote?"short":"staffed",fill,p,
                        openings[g],workers[g]);
                }
            }
        }

        public static void FitStaff(NativeWorld w,JArray reasons,JObject scratch)
        {
            if(!Flag(w.State["labour"]?["p10"])||w.State["households"]?["onPlot"]==null)return;
            // Population can run without a preceding labour phase. Construction
            // can also change the building axis between hiring and month end.
            int count=((JArray)w.State["buildings"]).Count, states=Scalar.Integer(w.State["dims"]["nStates"]);
            int groups=w.Column(w.State["households"]["cash"]).Length;
            if(!(scratch["emp"] is JObject e)||Scalar.OptionalInteger(e["nB"])!=count||(e.Annotation<NativeLabour.Staffing>()?.Jobs?.Length??(e["J"] as JArray)?.Count)!=groups)
            {
                var fresh=new JObject {["nB"]=count,["lay"]=new JArray(new int[count]),["J"]=new JArray(new double[groups])};
                foreach(string key in new[]{"crewNeed","crewGot","svNeed","svGot"})fresh[key]=new JArray(new double[states]);
                foreach(string key in new[]{"need","full","req","got","cut"})
                {
                    var nulls=new JArray();
                    for(int b=0;b<count;b++)nulls.Add(JValue.CreateNull());
                    fresh[key]=nulls;
                }
                scratch["emp"]=fresh;
            }
            new NativeAllocation(w,reasons,scratch).FitStaff();
        }
        void FitStaff()
        {
            // Flat staff-line index: lines are collected in building order and then
            // stably bucketed by state x profession, so every per-profession pass
            // visits the same lines in the same order as the original state lists.
            int capLines=Math.Max(16,buildings.Count);
            var lineB=new JObject[capLines]; var lineStaff=new JArray[capLines];
            var lineSlot=new int[capLines]; var lineGroup=new int[capLines];
            int n=0;
            var fired=Stock(w.State["politics"]?["fired"]);
            foreach(JObject b in buildings)
            {
                if(Flag(b["plot"])||!(b["emp"] is JArray staff))continue;
                int s=BuildingMetrics.StateOf(b);
                if(!Active(b))
                {
                    double total=0;total+=Employment.Sum(staff);
                    if(!(total>0))continue;
                    Reason(b,"fire","mothball",total,null,0,total);BuildingMetrics.Add(b,BuildingMetrics.Field.Fired,total);
                    var rows=NativeLabour.Staff(w,b);
                    for(int j=0;j<Employment.Count(staff);j++)
                    {
                        if(fired!=null&&Employment.At(staff,j)>0)fired[s*P+rows[j].Profession]+=Employment.At(staff,j);
                        Employment.Put(staff,j,0);
                    }
                    continue;
                }
                var lines=NativeLabour.Staff(w,b);
                int m=Math.Min(lines.Length,Employment.Count(staff));
                if(m>0&&(uint)s>=(uint)S)throw new IndexOutOfRangeException();
                for(int j=0;j<m;j++)
                {
                    int p=lines[j].Profession;
                    if((uint)p>=(uint)P)throw new IndexOutOfRangeException();
                    if(n==lineB.Length)
                    {
                        int size=2*n;
                        Array.Resize(ref lineB,size);Array.Resize(ref lineStaff,size);
                        Array.Resize(ref lineSlot,size);Array.Resize(ref lineGroup,size);
                    }
                    lineB[n]=b;lineStaff[n]=staff;lineSlot[n]=j;lineGroup[n]=s*P+p;n++;
                }
            }
            int G=S*P;
            var bucket=new int[G+1];
            for(int k=0;k<n;k++)bucket[lineGroup[k]+1]++;
            for(int g=0;g<G;g++)bucket[g+1]+=bucket[g];
            var order=new int[n];
            var cursor=new int[G];
            Array.Copy(bucket,cursor,G);
            for(int k=0;k<n;k++)order[cursor[lineGroup[k]]++]=k;

            int sv=Scalar.Integer(lp["sv"]);
            var from=Stock(l["from"]);Array.Clear(from,0,from.Length);
            var labourSupply=new NativeLabour.WorkerSupply(w);
            var hiredTotals=Stock(l["hired"]);var employedTotals=Stock(h["employed"]);
            var supplies=Stock(l["supply"]);var unemployed=Stock(h["jobless"]);var onPlots=Stock(h["onPlotS"]);
            var demand=new double[P];var free=new double[P];var shortfall=new double[P];
            var donorLists=new int[P][];
            for(int s=0;s<S;s++)
            {
                int start=s*P,offset=start*P;
                Array.Clear(demand,0,P);Array.Clear(free,0,P);Array.Clear(shortfall,0,P);
                for(int p=0;p<P;p++)
                {
                    int g=start+p;
                    double sum=demand[p];
                    for(int r=bucket[g],end=bucket[g+1];r<end;r++){int k=order[r];sum+=Employment.At(lineStaff[k],lineSlot[k]);}
                    demand[p]=sum;
                }
                if(ha>=0)demand[ha]+=plan?.CrewGot?[s]??D(emp["crewGot"][s]);
                if(sv>=0)demand[sv]+=plan?.ServantGot?[s]??D(emp["svGot"][s]);
                for(int p=0;p<P;p++)
                {
                    double workers=wp[p]!=0||p==co?labourSupply.At(s,p):0;
                    if(wp[p]!=0)supplies[start+p]=workers;
                    if(wp[p]!=0&&plots[start+p]>workers)plots[start+p]=workers;
                    double available=Math.Max(0,workers-(wp[p]!=0?plots[start+p]:0));
                    double own=Math.Min(available,demand[p]);from[offset+p*P+p]=own;
                    free[p]=available-own;shortfall[p]=demand[p]-own;
                }
                for(int p=0;p<P;p++)
                {
                    var donors=donorLists[p]??=lp["donors"][p].Values<int>().ToArray();
                    for(int d=0;d<donors.Length;d++)
                    {
                        int q=donors[d];
                        if(!(shortfall[p]>1e-12))break;
                        if(wp[q]==0)continue;
                        double take=Math.Min(shortfall[p],free[q]);
                        if(take>0){from[offset+p*P+q]+=take;shortfall[p]-=take;free[q]-=take;}
                    }
                    if(!(shortfall[p]>1e-12*Math.Max(1,demand[p])))continue;
                    double k=demand[p]>0?(demand[p]-shortfall[p])/demand[p]:0;
                    int gp=start+p;
                    for(int r=bucket[gp],end=bucket[gp+1];r<end;r++)
                    {
                        int x=order[r];
                        var staff=lineStaff[x];int slot=lineSlot[x];
                        double before=Employment.At(staff,slot),cut=before*(1-k);
                        Employment.Put(staff,slot,before-cut);BuildingMetrics.Add(lineB[x],BuildingMetrics.Field.Quit,cut);
                    }
                    if(p==ha)
                    {
                        if(plan?.CrewGot!=null)plan.CrewGot[s]*=k;
                        else NativeWorld.Put(emp["crewGot"],s,D(emp["crewGot"][s])*k);
                    }
                    if(p==sv)
                    {
                        if(plan?.ServantGot!=null)plan.ServantGot[s]*=k;
                        else NativeWorld.Put(emp["svGot"],s,D(emp["svGot"][s])*k);
                    }
                }
                double jobless=0,onPlot=0;
                for(int p=0;p<P;p++)
                {
                    double hired=0,employed=0;
                    for(int q=0;q<P;q++){hired+=from[offset+p*P+q];employed+=from[offset+q*P+p];}
                    int g=start+p;
                    hiredTotals[g]=hired;employedTotals[g]=employed;onPlot+=plots[g];
                    if(wp[p]!=0)
                    {
                        jobless+=Math.Max(0,supplies[g]-employed-plots[g]);
                    }
                }
                unemployed[s]=jobless;onPlots[s]=onPlot;
            }
        }
    }
}
```