using System;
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
        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<JToken,byte[]> ProfessionFlags =
            new System.Runtime.CompilerServices.ConditionalWeakTable<JToken,byte[]>();
        // Like the profession flags these rows are immutable campaign inputs.
        // Matching reads donor order but never modifies the source arrays.
        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<JToken,int[][]> DonorRows=new();
        int[][] Donors(string key)=>w.LiveAccounts
            ? DonorRows.GetValue(lp[key],row=>row.ToObject<int[][]>())
            : lp[key].ToObject<int[][]>();
        readonly bool population;

        static double D(JToken x,double fallback=0) => Scalar.OptionalReal(x) ?? fallback;
        static bool Flag(JToken x) => Scalar.OptionalFlag(x) ?? false;
        static bool Active(JToken b) => !Flag(b["plot"]) && !Flag(b["closed"]) && !Flag(b["mothballed"]) && D(b["capacity"])>0;
        double[] Stock(JToken x) => x==null || x.Type==JTokenType.Null ? null : w.Column<double>(x);
        double[] Ensure(string key,int size)
        {
            if(Stock(l[key])?.Length!=size) l[key]=w.AddColumn(new double[size]);
            return Stock(l[key]);
        }
        NativeAllocation(NativeWorld world,JArray log,JObject work)
        {
            w=world; reasons=log; scratch=work; emp=(JObject)work["emp"];
            plan=emp?.Annotation<NativeLabour.Staffing>();
            lp=NativeLabour.Parameters(w); weights=NativeLabour.Weights(lp); h=(JObject)w.State["households"]; l=(JObject)w.State["labour"];
            buildings=(JArray)w.State["buildings"];
            S=Scalar.Integer(w.State["dims"]["nStates"]); P=Scalar.Integer(lp["nP"]); co=Scalar.Integer(lp["co"]); ha=Scalar.Integer(lp["ha"]);
            test=Flag(lp["test"]); wp=ProfessionFlags.GetValue(lp["WP"],row=>row.Select(x=>(byte)(Flag(x)?1:0)).ToArray());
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
            }.Emit(reasons,Scalar.Integer(w.State["week"]));
        }
        NativeMigration.Transfers transfers;
        double Transfer(int s,int from,int to,double wk)
        {
            if(!(wk>0)||from==to)return 0;
            if(adults==null)return MoveFamilies(w,s,from,to,wk);
            transfers??=new NativeMigration.Transfers(w);
            return transfers.Family(s*P+from,s*P+to,wk/weights.Weight[from])>0?wk:0;
        }

        public static double MoveFamilies(NativeWorld w,int s,int from,int to,double wk)
        {
            if(!(wk>0)||from==to)return 0;
            var lp=NativeLabour.Parameters(w); var weights=NativeLabour.Weights(lp); int p=Scalar.Integer(lp["nP"]), f=s*p+from,t=s*p+to;
            var h=w.State["households"]; var heads=w.Column<double>(h["heads"]);
            var pop=w.State["pop"];
            if(Flag(pop?["on"]) && w.Column(pop["n"]).Length==heads.Length*3)
            {
                return new NativeMigration.Transfers(w).Family(f,t,wk/weights.Weight[from])>0?wk:0;
            }
            double available=NativeLabour.Workers(w,s,from);
            if(!(available>0))return 0;
            var cash=w.Column<double>(h["cash"]);
            double share=Math.Min(1,wk/available), count=heads[f]*share, money=Math.Max(0,cash[f])*share;
            if(money>0){cash[f]-=money;cash[t]+=money;}
            NativeMigration.MoveLivingConditions(w,f,t,count,heads[f],heads[t]);
            heads[f]-=count; heads[t]+=count;
            return available*share;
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
            for(int i=0;i<plots.Length;i++)
            {
                int s=i/count,p=i%count;
                if(p==co||!(plots[i]>1e-9))continue;
                double moved=MoveFamilies(w,s,p,co,Math.Min(plots[i],supply.At(s,p)));
                if(moved>0){plots[i]=Math.Max(0,plots[i]-moved);total+=moved;}
            }
            return total;
        }
        public static void Separate(NativeWorld w,JArray reasons,JObject scratch) => new NativeAllocation(w,reasons,scratch).Separate();
        public static void Match(NativeWorld w,JArray reasons,JObject scratch) => new NativeAllocation(w,reasons,scratch).Match();
        public static void Plots(NativeWorld w,JArray reasons,JObject scratch) => new NativeAllocation(w,reasons,scratch).Plots();
        public static void Groups(NativeWorld w,JArray reasons,JObject scratch) => new NativeAllocation(w,reasons,scratch).Groups();
        internal sealed class SeparationBuffers
        {
            internal readonly System.Collections.Generic.List<(int Index,int Start,int Count,bool Cut,double Reserve,double Closed)> Changes =
                new System.Collections.Generic.List<(int,int,int,bool,double,double)>();
            internal Separation.Line[] Rows;
            internal double[] Owned,Room,Available,Crews,Jobless,OpeningPlots,Workers,Capacity,Demand,Free,Shortfall;
            internal LabourPlots.State[] States;
            internal int[] Notes;
            internal System.Collections.Generic.List<(int building,int slot,int p)>[] ByState;
        }

        SeparationBuffers Buffers()
        {
            var buffers=w.ClearingBuffers;
            return buffers==null ? new SeparationBuffers() : (buffers.Separation??=new SeparationBuffers());
        }

        static T[] Storage<T>(ref T[] array,int length,bool clear=true)
        {
            if(array?.Length!=length)array=new T[length];
            else if(clear)Array.Clear(array,0,length);
            return array;
        }

        void Separate()
        {
            var work=Buffers();
            var changes=work.Changes;
            changes.Clear();
            if(work.Rows==null || work.Rows.Length<buildings.Count)work.Rows=new Separation.Line[buildings.Count];
            var rows=work.Rows;
            int next=0;
            if(work.Owned?.Length!=S)
            {
                work.Owned=new double[S];
                work.Room=new double[S];
            }
            else Array.Clear(work.Owned,0,S);
            var owned=work.Owned;var wages=Stock(l["plotWage"]);var rural=w.Column<byte>(h["rural"]);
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
                var packed=Employment.Data(staff);
                int count=packed?.Length??staff.Count;
                double wage=D(b["wage"]);
                for(int j=0;j<count;j++)
                {
                    int p=lines[j].Profession;
                    double x=packed!=null?packed[j]:Scalar.Real(staff[j]),pay=wage*lines[j].Ladder,full=(plan?.Full[i][j] ?? D(emp["full"][i][j])),need=(plan?.Need[i][j] ?? D(emp["need"][i][j]));
                    if(owner&&p==co)owned[s]+=x;
                    if(!(x>0)||(x<=full&&x<=need&&!((cut?[j]??0)>0)&&!(farm&&wp[p]!=0&&pay<=wages[s])))continue;
                    reserve|=x>need;
                    if(next==rows.Length)Array.Resize(ref rows,2*rows.Length);
                    rows[next++]=new Separation.Line { Slot=(ushort)j,Profession=(ushort)p,Initial=x,Staff=x,
                        Full=full,Need=need,Cut=cut?[j]??0,Pay=pay };
                }
                if(next>start)changes.Add((i,start,next-start,cut!=null,reserve?NativeLabour.Reserve(w,i):0,0));
            }
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.SeparationLines, next);
            work.Rows=rows;
            var room=work.Room;
            if(work.Available?.Length!=S*P)work.Available=new double[S*P];
            var available=work.Available;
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
                    case Separation.Action.Plot: ToPlot(s,p,x);Stock(l["plotIn"])[s]+=x;Stock(l["plotQuit"])[s]+=x;BuildingMetrics.Add(b,BuildingMetrics.Field.Quit,x);break;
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
                for(int s=0;s<S;s++)for(int p=0;p<P;p++)foreach(int q in lp["openingDonors"][p].Values<int>())
                {
                    double amount=prior[(s*P+p)*P+q];
                    if(amount>0&&wp[q]!=0)Transfer(s,q,p,amount);
                }
                NativeProfessions.UpdateQualifications(w,0);
                transfers=null;
            }
            var temp=Buffers();
            var crews=Storage(ref temp.Crews,S);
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
                Donors("donors"),Donors(population?"donors":"openingDonors"));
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
                var packed=Employment.Data(employed);
                for(int j=0;j<lines.Length;j++)
                {
                    var line=work.NextLine();
                    line.Plant=plant;
                    line.Slot=j;
                    line.P=lines[j].Profession;
                    line.Ladder=lines[j].Ladder;
                    line.Staff=packed!=null ? packed[j] : Scalar.Real(employed[j]);
                    line.Request=plan?.Request[i][j] ?? D(emp["req"][i][j]);
                    line.Need=plan?.Need[i][j] ?? D(emp["need"][i][j]);
                    line.Full=plan?.Full[i][j] ?? D(emp["full"][i][j]);
                    plant.Lines.Add(line);
                    solver.states[plant.State].Lines.Add(line);
                }
            }
            var peas=Ensure("crewPeas",S); var lab=Ensure("crewLab",S); var fill=Ensure("crewFill",S);
            if(l["quotaHit"]==null)l["quotaHit"]=w.AddColumn(new byte[S]);
            var quota=w.Column<byte>(l["quotaHit"]);
            var from=Stock(l["from"]);
            // Final Allocate clears each state slice, including empty states.
            if(from.Length!=S*P*P) Array.Clear(from,0,from.Length);
            var plotOut=Stock(l["plotOut"]);
#if LEDGER_PROFILE
            long profileTransfers=0, profileLines=0, profilePoach=0, profileSkilled=0;
#endif
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.MatchingPlants, solver.buildings.Count);
            solver.MatchRegions(qualifications,from);
            foreach(var plant in solver.buildings) solver.Report(plant);
            for(int s=0;s<S;s++)
            {
                var region=solver.states[s];
#if LEDGER_PROFILE
                profileTransfers+=region.Moves.Count; profileLines+=region.Lines.Count; profilePoach+=region.ProfilePoach; profileSkilled+=region.ProfileSkilled;
#endif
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
#if LEDGER_PROFILE
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.LabourTransfers, profileTransfers);
#endif
#if LEDGER_PROFILE
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.MatchingLines, profileLines);
#endif
#if LEDGER_PROFILE
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.LabourWageChecks, profilePoach);
#endif
#if LEDGER_PROFILE
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.LabourSkilledChecks, profileSkilled);
#endif
            foreach(var plant in solver.buildings)
            {
                int i=plant.Id;var b=buildings[i];
                BuildingMetrics.Put(b,BuildingMetrics.Field.Quit,plant.Quit); BuildingMetrics.Put(b,BuildingMetrics.Field.Poached,plant.Poached);
                BuildingMetrics.Put(b,BuildingMetrics.Field.From,plant.From);
                var employed=b["emp"];
                var packed=Employment.Data(employed);
                foreach(var x in plant.Lines)
                {
                    if(packed!=null)packed[x.Slot]=x.Staff;
                    else NativeWorld.Put(employed,x.Slot,x.Staff);
                    if(plan!=null)plan.Got[i][x.Slot]=x.Got;else NativeWorld.Put(emp["got"][i],x.Slot,x.Got);
                }
                int flags=plant.Flags;
                if((flags&1)!=0)BuildingMetrics.PutCount(b,BuildingMetrics.Field.HiredWeek,Scalar.Integer(w.State["week"]));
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
            var temp=Buffers();
            var states=Storage(ref temp.States,S);
            var jobless=Storage(ref temp.Jobless,S*P,false);
            // Published into lab scratch for the following budget pass.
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
                    double job=plan?.Jobs?[i]??D(jobs[i]);jobless[i]=job>0?job:0;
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
                        Stock(l["plotIn"])[i/P]+=moved;break;
                    case LabourPlots.Effect.Full:
                        full[i]=1;
                        ((JArray)w.State["alerts"]).Add(new JObject {["week"]=w.State["week"],["kind"]="plots-full",
                            ["state"]=w.Data["states"]["rows"][i]["id"],["amount"]=value});
                        break;
                    case LabourPlots.Effect.Clear: full[i]=0;break;
                }
            }
            // The solver needs opening plots even while callbacks move families.
            var opening=Storage(ref temp.OpeningPlots,plots.Length,false);
            Array.Copy(plots,opening,plots.Length);
            LabourPlots.Apply(P,co,ha,adults!=null?1:ages!=null?2:0,test,weights.HouseholdSize,
                co<0?0:weights.Weight[co],co<0?0:weights.Participation[co],wp,states,opening,jobless,owners,Apply);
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
            var temp=Buffers();
            var workers=Storage(ref temp.Workers,S*P,false);
            var from=Stock(l["from"]);
            bool index=plan?.Flags!=null && w.LiveAccounts;
            if(index)
            {
                if(plan.OriginStart?.Length!=S*P+1)plan.OriginStart=new int[S*P+1];
                plan.OriginIndex??=new int[S*P];
                plan.OriginCount=0;
            }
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
                for(int p=0;p<P;p++)
                {
                    int g=start+p;
                    if(index)plan.OriginStart[g]=plan.OriginCount;
                    for(int q=0;q<P;q++)
                    {
                        double value=from[g*P+q];
                        if(value==0)continue;
                        hired[g]+=value;
                        employed[start+q]+=value;
                        if(!index || !(value>0))continue;
                        if(plan.OriginCount==plan.OriginIndex.Length)
                            Array.Resize(ref plan.OriginIndex,Math.Min(from.Length,2*plan.OriginCount));
                        plan.OriginIndex[plan.OriginCount++]=q;
                    }
                }
                if(index)plan.OriginStart[start+P]=plan.OriginCount;
                for(int p=0;p<P;p++)
                {
                    int g=start+p;
                    if(wp[p]!=0)jobless[s]+=Math.Max(0,supply[g]-employed[g]-plots[g]);
                }
            }
            var owners=Reset(Ensure("coOwnS",S));
            var capacity=Storage(ref temp.Capacity,S);
            var notes=Storage(ref temp.Notes,buildings.Count);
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
                var packed=Employment.Data(heldByLine);
                for(int j=0;j<lines.Length;j++)
                {
                    int p=lines[j].Profession,g=s*P+p;
                    double req=plan?.Request[i][j] ?? D((emp["req"][i] as JArray)?[j]);
                    double got=plan?.Got[i][j] ?? D((emp["got"][i] as JArray)?[j]);
                    double need=plan?.Need[i][j] ?? D(emp["need"][i][j]);
                    double held=packed!=null?packed[j]:Scalar.Real(heldByLine[j]),weight=lines[j].PerCap;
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
                    fresh[key]=new JArray(Enumerable.Range(0,count).Select(_=>JValue.CreateNull()));
                scratch["emp"]=fresh;
            }
            new NativeAllocation(w,reasons,scratch).FitStaff();
        }
        void FitStaff()
        {
            var temp=Buffers();
            var byState=Storage(ref temp.ByState,S,false);
            for(int s=0;s<S;s++)
            {
                if(byState[s]==null)byState[s]=new System.Collections.Generic.List<(int,int,int)>();
                else byState[s].Clear();
            }
            var fired=Stock(w.State["politics"]?["fired"]);
            for(int index=0;index<buildings.Count;index++)
            {
                var b=(JObject)buildings[index];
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
                for(int j=0;j<Math.Min(lines.Length,Employment.Count(staff));j++)byState[s].Add((index,j,lines[j].Profession));
            }
            int sv=Scalar.Integer(lp["sv"]);
            var from=Stock(l["from"]);Array.Clear(from,0,from.Length);
            var labourSupply=new NativeLabour.WorkerSupply(w);
            var hiredTotals=Stock(l["hired"]);var employedTotals=Stock(h["employed"]);
            var supplies=Stock(l["supply"]);var unemployed=Stock(h["jobless"]);var onPlots=Stock(h["onPlotS"]);
            var demand=Storage(ref temp.Demand,P,false);
            var free=Storage(ref temp.Free,P,false);
            var shortfall=Storage(ref temp.Shortfall,P,false);
            for(int s=0;s<S;s++)
            {
                int start=s*P,offset=start*P;
                Array.Clear(demand,0,P);
                foreach(var x in byState[s])demand[x.p]+=Employment.At(buildings[x.building]["emp"],x.slot);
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
                    foreach(int q in lp["donors"][p].Values<int>())
                    {
                        if(!(shortfall[p]>1e-12))break;
                        if(wp[q]==0)continue;
                        double take=Math.Min(shortfall[p],free[q]);
                        if(take>0){from[offset+p*P+q]+=take;shortfall[p]-=take;free[q]-=take;}
                    }
                    if(!(shortfall[p]>1e-12*Math.Max(1,demand[p])))continue;
                    double k=demand[p]>0?(demand[p]-shortfall[p])/demand[p]:0;
                    foreach(var x in byState[s])
                    {
                        if(x.p!=p)continue;
                        var b=(JObject)buildings[x.building];
                        double before=Employment.At(b["emp"],x.slot),cut=before*(1-k);
                        Employment.Put(b["emp"],x.slot,before-cut);BuildingMetrics.Add(b,BuildingMetrics.Field.Quit,cut);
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
