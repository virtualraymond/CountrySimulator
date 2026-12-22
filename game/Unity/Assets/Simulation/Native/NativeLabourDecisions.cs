using System;
using Input=Ledger.Simulation.LabourDecisions.Input;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeLabour
    {
        public static double LawWageFloor(NativeWorld w,int s,int p)
        {
            int n=Nation(w,s);
            if(n<0 || !(w.State["politics"] is JObject politics)) return 0;
            string id=Scalar.Text(w.State["labour"]["profIds"]?[p]);
            if(id=="servants" || id=="cottagers") return 0;
            return WageFloor(w,s,n,politics);
        }

        static double WageFloor(NativeWorld w,int s,int n,JObject politics)
        {
            var c=w.Data["politicsConstants"];
            int offset=n*Scalar.Integer(c["NLG"]);
            double rights=At(w,politics["law"],offset+Scalar.Integer(c["L"]["WORKING_HOURS"]));
            int step=(int)At(w,politics["law"],offset+Scalar.Integer(c["L"]["POOR_RELIEF"]));
            double size=At(w,(w.State["workplace"] as JObject)?["size"],n);
            double soc=At(w,(w.State["socsec"] as JObject)?["size"],n,2);
            double extra=rights>=2 ? .1*Math.Max(1,Math.Min(5,size)) : 0;
            if(soc>0) extra+=Math.Max(1,Math.Min(5,soc))*At(w,c["WAGE_TARGET"]["RELIEF"],step);
            return extra>0?(1+extra)*At(w,w.State["households"]["basicCost"],s):0;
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
            var prices=new WagePrices(w,plan!=null && w.LiveAccounts ? groups.Length/np : 0);
            var floorByState=new double?[groups.Length/np];
            var exempt=new bool[np];
            var professions=w.State["labour"]["profIds"];
            for(int p=0;p<np;p++)
            {
                string id=Scalar.Text(professions?[p]);
                exempt[p]=id=="servants" || id=="cottagers";
            }
            double Floor(int g)
            {
                if(exempt[g%np])return 0;
                int s=g/np;
                if(floorByState[s].HasValue)return floorByState[s].Value;
                int n=Nation(w,s);
                double value=n>=0 && w.State["politics"] is JObject politics ? WageFloor(w,s,n,politics) : 0;
                floorByState[s]=value;
                return value;
            }
            LabourSignals.Group Group(int g)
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
                return groups[g]=new LabourSignals.Group(Floor(g),
                    rho.At(g,1),expected,saving,basic,baskets,costs,offset);
            }
            static double? Numeric(JToken t) => t?.Type==JTokenType.Integer || t?.Type==JTokenType.Float ? Scalar.OptionalReal(t) : null;
            bool hasPins=w.State["labour"]?["pins"] is JArray pins && pins.Count!=0;
            var baseFloor=new NativeWorld.NumericColumn(w,w.State["labour"]["w0Fa"]);
            void Evaluate(Input row,int state)
            {
                var b=row.Building;
                var pin=hasPins ? Pin(w,b) : null;
                var employment=b["emp"];
                var packed=row.Employed;
                double Workers(int j)=>packed!=null && j<packed.Length ? packed[j] : Employment.OrZero(employment,j);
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
                for(int j=0;j<lines.Length;j++)
                {
                    var line=lines[j];
                    var group=Group(state*np+line.Profession);
                    if(line.Ladder>0 && group.Law/line.Ladder>floor) floor=group.Law/line.Ladder;
                    if(pressure.HasValue) continue;
                    double employed=Workers(j);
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
                var x=Price(w,b,lines,wage,under,!under && !(bool)row.Pinned,out double sold,prices,plan?.Methods[row.Index]);
                // Carriers also earn fees, which their method's outputs do not show.
                double fees=Scalar.OptionalReal(b["fees"])??0;
                row.Revenue=x.Revenue+fees;row.Cost=x.Cost;row.Sold=sold;
                double payroll=0;
                for(int i=0;i<lines.Length;i++) payroll+=(under?lines[i].PerCap:Workers(i))*wage*lines[i].Ladder;
                double basis=rev;
                row.Under=under; row.DecisionMargin=row.Margin;
                if(under)
                {
                    basis=x.LimitedRevenue+fees;payroll*=Scalar.Real(b["capacity"]);
                    row.DecisionMargin=basis>0?(basis-(double)x.LimitedCost)/basis:-1;
                    row.DecisionRevenue=basis;row.DecisionCost=x.LimitedCost;
                }
                row.WageShare=basis>0?payroll/basis:1;
            }

            // Signals read the opening snapshot. Group by state so each floor
            // and profession cache belongs to a single worker. Decisions and
            // the construction wage snapshot still run in building order.
            int workers=plan==null || !w.LiveAccounts || rows.Count<512?1:Math.Min(6,Math.Max(1,Environment.ProcessorCount/2));
            if(workers==1)
            {
                foreach(var row in rows)if(row.Ladder==null)Evaluate(row,Scalar.Integer(row.Building["state"]));
                return;
            }
            var blocks=new List<(Input Row,int State)>[workers];
            for(int i=0;i<workers;i++)blocks[i]=new List<(Input,int)>(rows.Count/workers);
            foreach(var row in rows)
            {
                if(row.Ladder!=null)continue;
                int state=Scalar.Integer(row.Building["state"]);
                blocks[state%workers].Add((row,state));
            }
            System.Threading.Tasks.Parallel.For(0,workers,i=>
            {
                foreach(var item in blocks[i])Evaluate(item.Row,item.State);
            });
        }

        static double[] NationMean(NativeWorld w,List<Input> rows,JArray patches,Staffing plan)
        {
            var lp=Parameters(w);int np=Scalar.Integer(lp["nP"]);
            var num=new double[Scalar.Integer(w.State["dims"]["nNations"])*np];var den=new double[num.Length];
            var paid=new bool[np];
            int sv=Scalar.Integer(lp["sv"]);
            for(int i=0;i<np;i++)paid[i]=Flag(lp["WP"][i]) && i!=sv;
            var owners=new NativeWorld.NumericColumn(w,w.State["states"]["nation"]);
            // Earlier decisions have already updated the live wage.
            foreach(var row in rows)
            {
                if(row.Ladder!=null) continue;
                int i=row.Index;var b=row.Building;
                var lines=plan?.Lines[row.Index]??Staff(w,b);int start=(int)owners.At(BuildingMetrics.StateOf(b))*np;
                double wage=Scalar.Real(b["wage"]);
                for(int j=0;j<lines.Length;j++)
                {
                    int p=lines[j].Profession;double employed=row.Employed?[j]??Employment.At(b["emp"],j);
                    if(employed<=0 || !paid[p])continue;
                    num[start+p]+=employed*wage*lines[j].Ladder;den[start+p]+=employed;
                }
            }
            for(int j=0;j<num.Length;j++)if(den[j]>0)num[j]/=den[j];
            return num;
        }

        public static void Decide(NativeWorld w,JArray reasons,JObject scratch)
        {
            var e=scratch["emp"];var plan=e.Annotation<Staffing>();var lp=Parameters(w);int np=Scalar.Integer(lp["nP"]);
            var rows=plan?.Decisions??new List<Input>(w.State["buildings"].Count());
            var buildings=(JArray)w.State["buildings"];
            bool hasPins=w.State["labour"]?["pins"] is JArray pins && pins.Count!=0;
            var wageColumn=new NativeWorld.NumericColumn(w,w.State["labour"]?["wage"]);
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.LabourBuildings, buildings.Count);
            for(int i=0;i<buildings.Count;i++)
            {
                var b=(JObject)buildings[i];if(!(plan?.Flags?[i].Active??IsActive(b)))continue;
                var row=plan?.Pool==null?new Input():(plan.Pool[i]??=new Input());
                row.Index=i; row.Building=b; row.Employed=Employment.Data(b["emp"]);
                row.Request=plan?.Pool==null?null:plan.Request[i];
                row.Full=plan?.Full[i]??e["full"][i].ToObject<double[]>();
                row.Need=plan?.Need[i]??e["need"][i].ToObject<double[]>();
                if(plan?.Flags?[i].Public??Public(w,b))
                {
                    var staff=plan?.Lines[i]??Staff(w,b); int s=BuildingMetrics.StateOf(b);
                    int p=staff.Length==0?Scalar.Integer(lp["generic"]):staff[0].Profession;
                    if(p==Scalar.Integer(lp["co"]))p=Scalar.Integer(lp["ha"]);
                    row.Ladder=staff.Length==0?1:staff[0].Ladder;
                    row.StateWage=wageColumn.At(s*np+p);
                    if(BuildingMetrics.KindOf(b)=="construction")row.MeanIndex=Nation(w,s)*np+p;
                }
                else {row.Subsidised=Flag(b["subsidised"]);row.Tau=hasPins ? Pin(w,b)?["tau"] : null;}
                rows.Add(row);
            }
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.LabourDecisions, rows.Count);
            Signals(w,rows,plan);
            var result=LabourDecisions.Decide(Scalar.Integer(w.State["week"]),Scalar.Flag(lp["test"]),true,rows,
                prior=>NationMean(w,rows,prior,plan),apply:true,live:reasons.Annotation<ReportEvent.Buffer>()!=null?reasons:null);
            foreach(var row in rows)
            {
                int i=row.Index;
                if(plan!=null) { plan.Request[i]=row.Request; plan.Cut[i]=row.Cut; }
                else { e["req"][i]=new JArray(row.Request); e["cut"][i]=row.Cut==null ? null : new JArray(row.Cut); }
            }
            if (plan!=null && e["need"]!=null) plan.Export(e);
            w.State["labour"]["wk"]=result["wk"];
            foreach(var r in result["reasons"]) {r["week"]=w.State["week"];reasons.Add(r);}
        }

        public static void Run(NativeWorld w,JArray reasons,JObject scratch)
        {
            Settle(w,reasons,scratch);
            scratch["emp"].Annotation<Staffing>().Export(scratch["emp"]);
        }

        internal static void Settle(NativeWorld w,JArray reasons,JObject scratch)
        {
            BeginOpenings(w,reasons,scratch,true);
            global::LedgerProfiling.Stage.Mark("allocation");
            global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.NativeAllocation_Separate);
            NativeAllocation.Separate(w,reasons,scratch);
            global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.NativeAllocation_Separate);
            global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.NativeAllocation_Match);
            NativeAllocation.Match(w,reasons,scratch);
            global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.NativeAllocation_Match);
            global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.NativeAllocation_Plots);
            NativeAllocation.Plots(w,reasons,scratch);
            global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.NativeAllocation_Plots);
            global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.NativeAllocation_Groups);
            NativeAllocation.Groups(w,reasons,scratch);
            global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.NativeAllocation_Groups);
            global::LedgerProfiling.Stage.Mark("wages");
            global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.NativeWages_Pay);
            NativeWages.Pay(w,reasons,scratch);
            global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.NativeWages_Pay);
            global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.NativeWages_Update);
            NativeWages.Update(w,reasons,scratch);
            global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.NativeWages_Update);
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
            global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.Needs); PrepareNeeds(w,scratch,typedJobs); global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.Needs);global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.Decide); Decide(w,reasons,scratch); global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.Decide);
        }
    }
}
