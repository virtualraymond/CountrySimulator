# NativeLabourDecisions.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeLabourDecisions.cs`
- JavaScript reference: `core/labour/market.js`
- Model: claude-opus-5-5 (high effort); 41886 tokens in, 27449 out, about $0.72
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

The dominant per-building costs live in other files: `Price`, `Pin`, `Staff` and `LabourDecisions.Decide`. That limits what this file alone can gain. These are the safe gains available here, largest first. All estimates are unmeasured.

1. **NationMean: per-call setup cached across callbacks** (algorithmic / hoisting). `LabourDecisions.Decide` gets a closure that now holds a `DecisionMeanCache`. The first call builds it in exactly the original order: `Parameters`, `nP`, `nNations`, the `paid` mask and the owner column. It also memoises each row's nation offset, guarded by a row reference check. Later calls only re-read the live wage and staff. The `b["emp"]` lookup is now done lazily once per row instead of once per line. Estimate: about 1.1× if the callback runs once; 2–3× per extra call if it runs per construction decision.
2. **Signals parallel path: load balancing by state** (parallelism, same results). States used to be split by `state % workers`. They are now assigned greedily by row count, largest first, so each state's floor and group caches still belong to exactly one worker. Every `Evaluate` writes only its own row, and the cached values are deterministic, so results are identical. Out-of-range states still go through `blocks[state % workers]`, so they fail the same way as before. Estimate: 1.0–1.3× on the parallel phase.
3. **WageFloor: per-call token and constant cache** (data access / hoisting). These are now resolved once per `Signals` call instead of once per state:
   - `politicsConstants`, `NLG`, the `WORKING_HOURS` and `POOR_RELIEF` indexes;
   - the `law` token, workplace size, socsec size, the `RELIEF` table and `basicCost`.
   
   Each one is filled lazily in the original evaluation order, so the same exceptions are thrown in the same order. The cache is per worker, so threads share no mutable state. Estimate: about 2–3× on floor computation, but that is a small share of `Signals`.
4. **Decide: lazy hoisting of repeated lookups** (hoisting). Covers `lp["generic"]`, `lp["co"]`, `lp["ha"]`, the `labour.wage` token for public rows, and the `week` token in the reasons loop. Each is still first read at the same point as before. The reasons loop still clones `week` per reason, as before. Estimate: under 1.05× overall.

## 2. Risks

- **Change 1:** It assumes `plan.Lines` and `states.nation` / a building's state do not change between `NationMean` callbacks within one `Decide`. Lines are still re-read on every call; only the nation offset is memoised. A row whose reference has changed is recomputed.
- **Changes 2–4:** none. Exception order, floating-point operations and outputs are unchanged.
- **Larger gains that need other files (not done):**
  - an indexed `Pin` lookup (by building id), instead of a scan;
  - caching `Staff` lines when `plan == null`;
  - typed building arrays in place of `JObject` access in `Price` and `BuildingMetrics`;
  - a pre-sized `double[]` conversion in place of `ToObject<double[]>`, which would change the error types thrown.

## 3. Optimised file

```csharp
using System;
using Input=Ledger.Simulation.LabourDecisions.Input;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeLabour
    {
        // Lazily filled lookups of WageFloor, in the original evaluation order.
        // One instance per worker thread; never shared between threads.
        sealed class DecisionFloorCache
        {
            public JToken C;
            public int? Nlg, Hours, PoorRelief;
            public JObject Politics;
            public JToken Law;
            public bool SizeSet, SocSet;
            public JToken Size, Soc, Relief, Basic;
        }

        // Invariant setup of NationMean, built on the first callback of one Decide.
        sealed class DecisionMeanCache
        {
            public bool Ready;
            public int Np, Length;
            public bool[] Paid;
            public NativeWorld.NumericColumn Owners;
            public Input[] Rows;
            public int[] Start;
        }

        public static double LawWageFloor(NativeWorld w,int s,int p)
        {
            int n=Nation(w,s);
            if(n<0 || !(w.State["politics"] is JObject politics)) return 0;
            string id=Scalar.Text(w.State["labour"]["profIds"]?[p]);
            if(id=="servants" || id=="cottagers") return 0;
            return WageFloor(w,s,n,politics);
        }

        static double WageFloor(NativeWorld w,int s,int n,JObject politics)
            => WageFloor(w,s,n,politics,new DecisionFloorCache());

        static double WageFloor(NativeWorld w,int s,int n,JObject politics,DecisionFloorCache k)
        {
            var c=k.C ??= w.Data["politicsConstants"];
            int offset=n*(k.Nlg ??= Scalar.Integer(c["NLG"]));
            if(!ReferenceEquals(k.Politics,politics)) { k.Law=politics["law"]; k.Politics=politics; }
            var law=k.Law;
            double rights=At(w,law,offset+(k.Hours ??= Scalar.Integer(c["L"]["WORKING_HOURS"])));
            int step=(int)At(w,law,offset+(k.PoorRelief ??= Scalar.Integer(c["L"]["POOR_RELIEF"])));
            if(!k.SizeSet) { k.Size=(w.State["workplace"] as JObject)?["size"]; k.SizeSet=true; }
            double size=At(w,k.Size,n);
            if(!k.SocSet) { k.Soc=(w.State["socsec"] as JObject)?["size"]; k.SocSet=true; }
            double soc=At(w,k.Soc,n,2);
            double extra=rights>=2 ? .1*Math.Max(1,Math.Min(5,size)) : 0;
            if(soc>0) extra+=Math.Max(1,Math.Min(5,soc))*At(w,k.Relief ??= c["WAGE_TARGET"]["RELIEF"],step);
            return extra>0?(1+extra)*At(w,k.Basic ??= w.State["households"]["basicCost"],s):0;
        }

        // Staff and explanation panels request a projected copy for one employer.
        static void Signals(NativeWorld w,JArray preview)
        {
            var inputs=new List<Input>(preview.Count);
            foreach (JObject row in preview)
            {
                int i=Scalar.Integer(row["b"]);
                inputs.Add(new Input { Index=i, Building=(JObject)w.State["buildings"][i],
                    Need=row["need"].ToObject<double[]>(), PreviewEmployment=(JArray)row["emp"] });
            }
            Signals(w,inputs);
            for (int i=0;i<inputs.Count;i++)
            {
                var x=inputs[i];
                var row=preview[i];
                row["m"]=x.Margin; row["res"]=x.Reserve; row["rho"]=x.Rho; row["floor"]=x.Floor;
                row["pm"]=x.Pinned; row["rev"]=x.Revenue; row["cost"]=x.Cost; row["sold"]=x.Sold;
                var dm=new JObject { ["under"]=x.Under, ["m"]=x.DecisionMargin };
                if (x.Under) { dm["rev"]=x.DecisionRevenue; dm["cost"]=x.DecisionCost; }
                dm["wageShare"]=x.WageShare;
                row["dm"]=dm;
            }
        }

        static void Signals(NativeWorld w,List<Input> rows,Staffing plan=null)
        {
            var lp=Parameters(w);int np=Scalar.Integer(lp["nP"]);
            var h=w.State["households"];bool packages=h["payPackages"] is JObject;
            var pay=packages?w.Column<double>(h["payPackages"]):null;
            var baskets=packages ? null : new LabourSignals.Baskets(lp["V3_PKG"],lp["BASKET_WL"]);
            var groups=new LabourSignals.Group[Scalar.Integer(w.State["dims"]["nStates"])*np];
            NativeWorld.NumericColumn Read(string key)=>new NativeWorld.NumericColumn(w,h[key]);
            var wl=Read("wlE");var payC=Read("payC");var payS=Read("payS");var payB=Read("payB");var rho=Read("rho");
            var prices=new WagePrices(w);
            var floorByState=new double?[groups.Length/np];
            var exempt=new bool[np];
            var professions=w.State["labour"]["profIds"];
            for(int p=0;p<np;p++)
            {
                string id=Scalar.Text(professions?[p]);
                exempt[p]=id=="servants" || id=="cottagers";
            }
            double Floor(int g,DecisionFloorCache cache)
            {
                if(exempt[g%np])return 0;
                int s=g/np;
                if(floorByState[s].HasValue)return floorByState[s].Value;
                int n=Nation(w,s);
                double value=n>=0 && w.State["politics"] is JObject politics ? WageFloor(w,s,n,politics,cache) : 0;
                floorByState[s]=value;
                return value;
            }
            LabourSignals.Group Group(int g,DecisionFloorCache cache)
            {
                if(groups[g]!=null) return groups[g];
                double expected=wl.At(g), saving=0, basic=0;
                double[] costs=null;
                int offset=0;
                if(payC.At(4*g)>0 && expected>0)
                {
                    saving=payS.At(g); basic=payB.At(g);
                    if(packages) { costs=pay; offset=g*100+1; }
                    else
                    {
                        costs=new double[4];
                        for(int j=0;j<4;j++) costs[j]=payC.At(4*g+j);
                    }
                }
                return groups[g]=new LabourSignals.Group(Floor(g,cache),
                    rho.At(g,1),expected,saving,basic,baskets,costs,offset);
            }
            static double? Numeric(JToken t) => t?.Type==JTokenType.Integer || t?.Type==JTokenType.Float ? Scalar.OptionalReal(t) : null;
            var baseFloor=new NativeWorld.NumericColumn(w,w.State["labour"]["w0Fa"]);
            void Evaluate(Input row,int state,DecisionFloorCache cache)
            {
                var b=row.Building;
                var pin=Pin(w,b);
                var employment=b["emp"];
                var lines=plan?.Lines[row.Index]??Staff(w,b);
                double rev=BuildingMetrics.Read(b,BuildingMetrics.Field.Revenue)??0, cost=BuildingMetrics.Read(b,BuildingMetrics.Field.Cost)??0;
                double reserve=4*Math.Max(0,cost), basePay=Scalar.OptionalReal(b["wage"])??0;
                var margin=Numeric(pin?["margin"]);
                var pressure=Numeric(pin?["rho"]);
                row.Pinned=margin.HasValue;
                row.Margin=margin ?? (rev>0 ? (rev-cost)/rev : -1);
                row.Reserve=Numeric(pin?["reserve"]) ?? (reserve>0 ? (Scalar.OptionalReal(b["cash"])??0)/reserve : 0);
                double floor=.5*baseFloor.At(state);
                double staff=0, weighted=0, largest=-1, fallbackPay=0;
                LabourSignals.Group fallback=null;
                int groupBase=state*np;
                for(int j=0;j<lines.Length;j++)
                {
                    var line=lines[j];
                    var group=Group(groupBase+line.Profession,cache);
                    if(line.Ladder>0 && group.Law/line.Ladder>floor) floor=group.Law/line.Ladder;
                    if(pressure.HasValue) continue;
                    double employed=Employment.OrZero(employment,j);
                    if(employed>0)
                    {
                        staff+=employed;
                        weighted+=employed*group.PayRho(basePay*line.Ladder);
                    }
                    if(line.PerCap>largest)
                    {
                        largest=line.PerCap; fallback=group; fallbackPay=basePay*line.Ladder;
                    }
                }
                row.Rho=pressure ?? (staff>0 ? weighted/staff : fallback?.PayRho(fallbackPay) ?? 1);
                row.Floor=floor;
                double wage=basePay;
                if(wage<(double)row.Floor-1e-12)wage=(double)row.Floor;
                double required=0,held=0;
                if(!row.Pinned)
                {
                    foreach(double amount in row.Need)required+=amount;
                    if(required>0)held=Employment.Sum(row.PreviewEmployment??employment);
                }
                bool under=required>0 && held<=1e-12;
                var x=Price(w,b,lines,wage,false,!under && !(bool)row.Pinned,out double sold,prices,plan?.Methods[row.Index]);
                row.Revenue=x.Revenue;row.Cost=x.Cost;row.Sold=sold;
                double payroll=0;
                for(int i=0;i<lines.Length;i++) payroll+=(under?lines[i].PerCap:Employment.OrZero(employment,i))*wage*lines[i].Ladder;
                double basis=rev;
                row.Under=under; row.DecisionMargin=row.Margin;
                if(under)
                {
                    var shortage=Price(w,b,lines,wage,true,false,out _,prices,plan?.Methods[row.Index]);
                    basis=shortage.Revenue;payroll*=Scalar.Real(b["capacity"]);
                    row.DecisionMargin=basis>0?(basis-(double)shortage.Cost)/basis:-1;
                    row.DecisionRevenue=basis;row.DecisionCost=shortage.Cost;
                }
                row.WageShare=basis>0?payroll/basis:1;
            }

            // Signals read the opening snapshot. Group by state so each floor
            // and profession cache belongs to a single worker. Decisions and
            // the construction wage snapshot still run in building order.
            int workers=plan==null || !w.LiveAccounts || rows.Count<512?1:Math.Min(6,Math.Max(1,Environment.ProcessorCount/2));
            if(workers==1)
            {
                var cache=new DecisionFloorCache();
                foreach(var row in rows)if(row.Ladder==null)Evaluate(row,Scalar.Integer(row.Building["state"]),cache);
                return;
            }
            var blocks=new List<(Input Row,int State)>[workers];
            for(int i=0;i<workers;i++)blocks[i]=new List<(Input,int)>(rows.Count/workers);
            int nStates=floorByState.Length;
            var perState=new int[nStates];
            var pending=new List<(Input Row,int State)>(rows.Count);
            foreach(var row in rows)
            {
                if(row.Ladder!=null)continue;
                int state=Scalar.Integer(row.Building["state"]);
                if((uint)state>=(uint)nStates)
                {
                    // Out-of-range states keep the original placement (and failure).
                    blocks[state%workers].Add((row,state));
                    continue;
                }
                perState[state]++;
                pending.Add((row,state));
            }
            // Greedy longest-first assignment of whole states to workers: each
            // state's caches still belong to exactly one worker.
            var order=new int[nStates];
            for(int i=0;i<nStates;i++)order[i]=i;
            Array.Sort(order,(a,c)=>perState[a]!=perState[c]?perState[c].CompareTo(perState[a]):a.CompareTo(c));
            var owner=new int[nStates];
            var load=new long[workers];
            for(int k=0;k<order.Length;k++)
            {
                int st=order[k];
                if(perState[st]==0)break;
                int best=0;
                for(int q=1;q<workers;q++)if(load[q]<load[best])best=q;
                owner[st]=best;load[best]+=perState[st];
            }
            for(int k=0;k<pending.Count;k++)
            {
                var item=pending[k];
                blocks[owner[item.State]].Add(item);
            }
            System.Threading.Tasks.Parallel.For(0,workers,i=>
            {
                var cache=new DecisionFloorCache();
                var block=blocks[i];
                for(int k=0;k<block.Count;k++){var item=block[k];Evaluate(item.Row,item.State,cache);}
            });
        }

        static double[] NationMean(NativeWorld w,List<Input> rows,JArray patches,Staffing plan)
            => NationMean(w,rows,plan,new DecisionMeanCache());

        static double[] NationMean(NativeWorld w,List<Input> rows,Staffing plan,DecisionMeanCache k)
        {
            double[] num,den;
            if(!k.Ready)
            {
                var lp=Parameters(w);int np0=Scalar.Integer(lp["nP"]);
                num=new double[Scalar.Integer(w.State["dims"]["nNations"])*np0];den=new double[num.Length];
                var paid0=new bool[np0];
                int sv=Scalar.Integer(lp["sv"]);
                for(int i=0;i<np0;i++)paid0[i]=Flag(lp["WP"][i]) && i!=sv;
                k.Owners=new NativeWorld.NumericColumn(w,w.State["states"]["nation"]);
                k.Np=np0;k.Length=num.Length;k.Paid=paid0;
                k.Rows=new Input[rows.Count];k.Start=new int[rows.Count];
                k.Ready=true;
            }
            else
            {
                num=new double[k.Length];den=new double[k.Length];
            }
            int np=k.Np;var paid=k.Paid;var seen=k.Rows;var starts=k.Start;
            // Earlier decisions have already updated the live wage.
            for(int r=0;r<rows.Count;r++)
            {
                var row=rows[r];
                if(row.Ladder!=null) continue;
                var b=row.Building;
                var lines=plan?.Lines[row.Index]??Staff(w,b);
                int start;
                if(r<seen.Length && ReferenceEquals(seen[r],row)) start=starts[r];
                else
                {
                    start=(int)k.Owners.At(BuildingMetrics.StateOf(b))*np;
                    if(r<seen.Length){seen[r]=row;starts[r]=start;}
                }
                double wage=Scalar.Real(b["wage"]);
                var held=row.Employed;
                JToken emp=null;
                for(int j=0;j<lines.Length;j++)
                {
                    int p=lines[j].Profession;double employed=held?[j]??Employment.At(emp ??= b["emp"],j);
                    if(employed<=0 || !paid[p])continue;
                    num[start+p]+=employed*wage*lines[j].Ladder;den[start+p]+=employed;
                }
            }
            for(int j=0;j<num.Length;j++)if(den[j]>0)num[j]/=den[j];
            return num;
        }

        public static void Decide(NativeWorld w,JArray reasons,JObject scratch)
        {
            var rows=new List<Input>(w.State["buildings"].Count());var e=scratch["emp"];var plan=e.Annotation<Staffing>();var lp=Parameters(w);int np=Scalar.Integer(lp["nP"]);
            var buildings=(JArray)w.State["buildings"];
            int? generic=null, co=null, ha=null;
            JToken stateWages=null;
            for(int i=0;i<buildings.Count;i++)
            {
                var b=(JObject)buildings[i];if(!(plan?.Flags?[i].Active??IsActive(b)))continue;
                var row=new Input { Index=i, Building=b, Employed=Employment.Data(b["emp"]), Full=plan?.Full[i] ?? e["full"][i].ToObject<double[]>(), Need=plan?.Need[i] ?? e["need"][i].ToObject<double[]>() };
                if(plan?.Flags?[i].Public??Public(w,b))
                {
                    var staff=plan?.Lines[i]??Staff(w,b); int s=BuildingMetrics.StateOf(b);
                    int p=staff.Length==0?(generic ??= Scalar.Integer(lp["generic"])):staff[0].Profession;
                    if(p==(co ??= Scalar.Integer(lp["co"])))p=(ha ??= Scalar.Integer(lp["ha"]));
                    row.Ladder=staff.Length==0?1:staff[0].Ladder;
                    row.StateWage=At(w,stateWages ??= w.State["labour"]["wage"],s*np+p);
                    if(BuildingMetrics.KindOf(b)=="construction")row.MeanIndex=Nation(w,s)*np+p;
                }
                else {row.Subsidised=Flag(b["subsidised"]);row.Tau=Pin(w,b)?["tau"];}
                rows.Add(row);
            }
            Signals(w,rows,plan);
            var meanCache=new DecisionMeanCache();
            var result=LabourDecisions.Decide(Scalar.Integer(w.State["week"]),Scalar.Flag(lp["test"]),true,rows,
                prior=>NationMean(w,rows,plan,meanCache),apply:true,live:reasons.Annotation<ReportEvent.Buffer>()!=null?reasons:null);
            foreach(var row in rows)
            {
                int i=row.Index;
                if(plan!=null) { plan.Request[i]=row.Request; plan.Cut[i]=row.Cut; }
                else { e["req"][i]=new JArray(row.Request); e["cut"][i]=row.Cut==null ? null : new JArray(row.Cut); }
            }
            if (plan!=null && e["need"]!=null) plan.Export(e);
            w.State["labour"]["wk"]=result["wk"];
            var week=w.State["week"];
            foreach(var r in result["reasons"]) {r["week"]=week;reasons.Add(r);}
        }

        public static void Run(NativeWorld w,JArray reasons,JObject scratch)
        {
            Settle(w,reasons,scratch);
            scratch["emp"].Annotation<Staffing>().Export(scratch["emp"]);
        }

        internal static void Settle(NativeWorld w,JArray reasons,JObject scratch)
        {
            BeginOpenings(w,reasons,scratch,true);
            NativeAllocation.Separate(w,reasons,scratch);
            NativeAllocation.Match(w,reasons,scratch);
            NativeAllocation.Plots(w,reasons,scratch);
            NativeAllocation.Groups(w,reasons,scratch);
            NativeWages.Pay(w,reasons,scratch);
            NativeWages.Update(w,reasons,scratch);
        }

        public static void Openings(NativeWorld w,JArray reasons,JObject scratch)
        {
            BeginOpenings(w,reasons,scratch);
            scratch["emp"].Annotation<Staffing>().Export(scratch["emp"]);
        }

        static void BeginOpenings(NativeWorld w,JArray reasons,JObject scratch,bool typedJobs=false)
        {
            if(new GameDate(Scalar.Integer(w.State["week"])).WeekOfMonth==0)
            {
                var l=w.State["labour"];
                w.Column(l["wage"]).CopyTo(w.Column(l["wageMonth"]),0);
            }
            PrepareNeeds(w,scratch,typedJobs);Decide(w,reasons,scratch);
        }
    }
}
```