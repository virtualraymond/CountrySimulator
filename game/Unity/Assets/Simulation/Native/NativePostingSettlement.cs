using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using static Ledger.Simulation.NativeMoney;

namespace Ledger.Simulation
{
    public static partial class NativePosting
    {
        static double Payout(double target,double net,double roi,double available)
        {
            double div = 0;
            if (net > 0)
            {
                double duration = roi >= .25 ? 26 : roi <= .05 ? 78 :
                    roi >= .15 ? 52 - 26*(roi-.15)/(.25-.15) : 78 - 26*(roi-.05)/(.15-.05);
                double deposit = Math.Min(.5,Math.Max(.25,target/(duration*net)));
                div = (1-deposit)*net;
            }
            return Math.Min(Math.Max(Math.Max(div,available-target),0),available);
        }

        public static void Settle(NativeWorld w,JArray reasons,JObject scratch)
        {
            var p = Active(w,reasons,scratch);
            int week = Scalar.Integer(w.State["week"]);
            bool monthEnd = new GameDate(week).MonthEnd;
            int nations = p.T["nations"].Count;
            var dividends = new double[nations];
            var covers = new double[nations];
            NativeDividends.Recipients recipients=null;
            bool fiscal = w.State["fiscal"] is JObject, finance = w.State["fin"] is JObject;
            bool owned = finance || fiscal, credit = finance && w.State["credit"] is JObject;
            var taxPass=fiscal && monthEnd?NativePublicFinance.TaxPass(w,reasons,scratch):null;
            var records = (w.State["labour"] as JObject)?["wk"] as JObject;
            var buildings = (JArray)w.State["buildings"];
            // Compute the independent account and ownership rows in blocks.
            // Input consumption, events, taxes and transfers stay in building order.
            var storage=NativeClearing.Buffers(w,scratch);
            if(storage.Prepared==null || storage.Prepared.Length<buildings.Count)
                storage.Prepared=new (JArray,double,double,double)[buildings.Count+128];
            var prepared=storage.Prepared;
            storage.PreparedCount=buildings.Count;
            double splitError=Scalar.OptionalReal(records?["splitErr"])??0;
            double overCap=Scalar.OptionalReal(records?["overCap"])??0;
            bool splitWritten=false,capWritten=false;
            int blocks=w.LiveAccounts && buildings.Count>=512 ? Math.Min(6,Math.Max(1,Environment.ProcessorCount/2)) : 1;
            void Prepare(int block)
            {
                int end=buildings.Count*(block+1)/blocks;
                for(int b=buildings.Count*block/blocks;b<end;b++)
                {
                    var bd=(JObject)buildings[b];
                    if(BuildingMetrics.Plot(bd)) continue;
                    var a=p.Account(b,bd);
                    double cost = WeeklyAccount.Read(a,WeeklyAccount.Field.Wages) + WeeklyAccount.Read(a,WeeklyAccount.Field.Inputs), revenue = WeeklyAccount.Read(a,WeeklyAccount.Field.Revenue);
                    double profit = revenue-cost, sold = WeeklyAccount.Optional(a,WeeklyAccount.Field.MainSold) ?? 0;
                    WeeklyAccount.Put(a,WeeklyAccount.Field.Profit,profit);
                    BuildingMetrics.Put(bd,BuildingMetrics.Field.Sales,BuildingMetrics.Read(bd,BuildingMetrics.Field.Sales) is double lastSold ? lastSold + .25*(sold-lastSold) : sold);
                    double revE=revenue,costE=cost;
                    if (BuildingMetrics.Read(bd,BuildingMetrics.Field.Revenue) is double oldRevenue && BuildingMetrics.Read(bd,BuildingMetrics.Field.Cost) is double oldCost)
                    {
                        revE=oldRevenue+.25*(revenue-oldRevenue);
                        costE=oldCost+.25*(cost-oldCost);
                    }
                    BuildingMetrics.Put(bd,BuildingMetrics.Field.Revenue,revE);
                    BuildingMetrics.Put(bd,BuildingMetrics.Field.Cost,costE);
                    var shares = owned ? NativeFirms.SettlementShares(w,bd) : null;
                    prepared[b]=(shares,profit,revE,costE);
                }
            }
            if(blocks==1) Prepare(0);
            else System.Threading.Tasks.Parallel.For(0,blocks,Prepare);
            for (int b = 0; b < buildings.Count; b++)
            {
                var bd = p.Building(b);
                var a = p.Account(b,bd);
                int n = p.Nations[BuildingMetrics.StateOf(bd)];
                if (BuildingMetrics.Plot(bd)) { SettlePlot(p,scratch,b); continue; }
                var r = p.Plan.Methods[b];
                if (r.Inputs.Length > 0 && r.Outputs.Length == 0 && Scalar.OptionalFlag(bd["closed"]) != true &&
                    Scalar.OptionalFlag(bd["mothballed"]) != true && Scalar.Real(bd["capacity"]) > 0) p.Inputs.PostingFactor(b);
                ref readonly var row=ref prepared[b];
                var shares=row.Shares;
                double profit=row.Profit,revE=row.Revenue,costE=row.Cost;
                double target = 4*Math.Max(0,costE), tax = 0, service = 0, paid = 0;
                bool multiple = shares?.Count > 1;
                double levels = 1, privateLevels = 0;
                double[] taxes = null;
                if (multiple)
                {
                    levels=0;
                    foreach(var part in shares)
                    {
                        double lv=Scalar.Real(part["lv"]);
                        levels+=lv;
                        if(Scalar.Integer(part["type"])!=Treasury)privateLevels+=lv;
                    }
                    if(levels==0)levels=1;
                    if(storage.ShareTaxes==null || storage.ShareTaxes.Length<shares.Count)
                        storage.ShareTaxes=new double[shares.Count];
                    taxes=storage.ShareTaxes;
                    Array.Clear(taxes,0,shares.Count);
                }
                if (fiscal)
                {
                    BuildingMetrics.Add(bd,BuildingMetrics.Field.Profit,profit);
                    if (monthEnd)
                    {
                        double before = Scalar.Real(bd["cash"]);
                        taxPass(b);
                        tax = before - Scalar.Real(bd["cash"]);
                        if (multiple)
                            for (int j = 0; j < shares.Count; j++)
                            {
                                var part = shares[j];
                                if (Scalar.Integer(part["type"]) == Treasury) continue;
                                taxes[j] = privateLevels > 0 ? tax * Scalar.Real(part["lv"]) / privateLevels : 0;
                                Add(part,"cash",-taxes[j]);
                            }
                    }
                }
                if (multiple) NativeFirms.ReconcileCash(bd);
                bool checkCap = multiple;
                for (int j = 0; j < (multiple ? shares.Count : 1); j++)
                {
                    var sh = multiple ? (JObject)shares[j] : null;
                    var slice = sh ?? bd;
                    double f = multiple ? Scalar.Real(sh["lv"])/levels : 1;
                    double svc = 0;
                    if (credit && slice["loanIds"] is JArray loans)
                        foreach (var id in loans)
                        {
                            var loan = NativeFirms.LoanById(w,id);
                            if (loan != null) svc += NativeFinance.ServiceDue(w,loan);
                        }
                    service += svc;
                    double net = f*profit - svc - (multiple ? taxes[j] : tax);
                    double reserve = f*target, available = Scalar.Real(slice["cash"]) - svc;
                    (int type,int id) owner = multiple ? (Scalar.Integer(sh["type"]),Scalar.Integer(sh["id"])) :
                        owned ? NativeDividends.OwnerOf(w,bd) : (Owners,n);
                    double div;
                    if (credit && (multiple ? Scalar.OptionalInteger(sh["heldBy"]) != null : Scalar.OptionalFlag(bd["bankHeld"]) == true))
                        div = NativeFirms.HeldSettle(w,reasons,scratch,b,available,reserve,sh);
                    else if (available < 0)
                    {
                        double amount = owned ? NativeDividends.Cover(w,reasons,scratch,b,-available,sh) : -available;
                        if (!owned) Pay(w,Owners,n,Building,b,amount);
                        if (owner.type == Owners)
                        {
                            double rate = 1;
                            if (n != owner.id && w.State["nations"]["par"] is JObject marker)
                            {
                                var par = w.Column<double>(marker);
                                rate = par[n]/par[owner.id];
                            }
                            covers[owner.id] += amount * rate;
                        }
                        div = -amount;
                        BuildingMetrics.Add(bd,BuildingMetrics.Field.Cover,amount);
                        BuildingMetrics.Add(bd,BuildingMetrics.Field.Loss,f*profit);
                    }
                    else
                    {
                        checkCap = true;
                        double roi = costE > 0 ? (revE-costE)/costE : 0;
                        div = Payout(reserve,net,roi,available);
                        double before = Scalar.Real(bd["cash"]);
                        if (div > 0)
                        {
                            if (owner.type == Owners)
                                dividends[owner.id] += NativeDividends.PayDividend(w,reasons,scratch,b,owner.id,div,
                                    recipients??=new NativeDividends.Recipients(w));
                            else if (owner.type == Treasury)
                                NativeDividends.PayGovDividend(w,reasons,scratch,b,owner.id,div);
                            else Pay(w,Building,b,owner.type,owner.id,div);
                            if (multiple) Add(sh,"cash",-div);
                        }
                        if (!multiple && records != null)
                        {
                            splitError=Math.Max(splitError,Math.Abs((before-Scalar.Real(bd["cash"]))-div));
                            if(!splitWritten)NativeWorld.Put(records,"splitErr",splitError);
                            splitWritten=true;
                        }
                    }
                    if (multiple) NativeWorld.Put(sh,"div",div);
                    paid += div;
                }
                if (checkCap && records != null && week-(Scalar.OptionalReal(bd["opened"]) ?? -52) >= 1 &&
                    Scalar.Real(bd["cash"]) > target+service+1e-9*Math.Max(1,target)) {
                    overCap+=1;
                    if(!capWritten)NativeWorld.Put(records,"overCap",overCap);
                    capWritten=true;
                }
                WeeklyAccount.Put(a,WeeklyAccount.Field.Dividend,paid);
                WeeklyAccount.Put(a,WeeklyAccount.Field.Retained,profit - service - tax - paid);
                WeeklyAccount.Put(a,WeeklyAccount.Field.Svc,service);
                double res = target > 0 ? Scalar.Real(bd["cash"])/target : 0, last = BuildingMetrics.Read(bd,BuildingMetrics.Field.Reserve) ?? res;
                if ((last >= .5 && res < .5) || (last < 1 && res >= 1))
                    new ReportEvent { Kind="finance",Actor=((JValue)bd["id"]).Value,
                        Act=res<.5?"reserve_low":"reserve_full",Amount=res,
                        A=revE>0?(revE-costE)/revE:-1,B=costE }.Emit(reasons,week);
                BuildingMetrics.Put(bd,BuildingMetrics.Field.Reserve,res);
                if (monthEnd && BuildingMetrics.Read(bd,BuildingMetrics.Field.Cover) > 0)
                {
                    new ReportEvent { Kind="finance",Act="cover",Actor=Scalar.Text(p.T["nations"][n]["id"]),
                        Target="building",Item=((JValue)bd["id"]).Value,Amount=BuildingMetrics.Read(bd,BuildingMetrics.Field.Cover).Value,
                        A=BuildingMetrics.Read(bd,BuildingMetrics.Field.Loss)??double.NaN }.Emit(reasons,week);
                    BuildingMetrics.Put(bd,BuildingMetrics.Field.Cover,0);
                    BuildingMetrics.Put(bd,BuildingMetrics.Field.Loss,0);
                }
            }
            // No reader observes partial labour statistics. Preserve first-key insertion order.
            if(splitWritten)NativeWorld.Put(records,"splitErr",splitError);
            if(capWritten)NativeWorld.Put(records,"overCap",overCap);
            Array.Clear(prepared,0,buildings.Count);
            storage.PreparedCount=0;
            for (int n = 0; n < nations; n++)
                if (dividends[n] > covers[n]) NoteIncome(w,2,n,dividends[n]-covers[n]);
            if (!monthEnd) return;
            var cash = w.Column<double>(w.State["nations"]["ownersCash"]);
            for (int n = 0; n < cash.Length; n++)
                if (cash[n] < 0) p.Alert(new JObject { ["kind"]="owners-overdrawn", ["nation"]=p.T["nations"][n]["id"], ["amount"]=cash[n] });
        }

        static void SettlePlot(Week p,JObject scratch,int b)
        {
            var w = p.W;
            var bd = p.Building(b);
            var a = bd["acct"];
            WeeklyAccount.Put(a,WeeklyAccount.Field.Profit,WeeklyAccount.Read(a,WeeklyAccount.Field.Revenue));
            var lp = w.Data["labourParams"];
            int s = BuildingMetrics.StateOf(bd), co = Scalar.Integer(lp["co"]), ge = Scalar.Integer(lp["ge"]);
            if (co < 0) return;
            var income = w.Column<double>(w.State["households"]["incomeAcc"]);
            int count = income.Length / p.Nations.Length;
            if (WeeklyAccount.Optional(a,WeeklyAccount.Field.RevDues) > 0 && ge >= 0 && Scalar.Real(bd["cash"]) > 0)
                Pay(w,Building,b,Households,s*count+ge,Math.Min(WeeklyAccount.Read(a,WeeklyAccount.Field.RevDues),Scalar.Real(bd["cash"])));
            double own = new NativeWorld.NumericColumn(w,scratch["lab"]?["coOwn"]).At(s);
            var shares = p.Plots.Shares(s,own,out double workers);
            int last = -1;
            double total = 0;
            for (int i=0;i<count;i++) if (shares[i] > 0) { last = i; total += shares[i]; }
            double family = Math.Min(Math.Max(0,Scalar.Real(bd["cash"])),Math.Max(0,(WeeklyAccount.Optional(a,WeeklyAccount.Field.RevFood) ?? 0)+(WeeklyAccount.Optional(a,WeeklyAccount.Field.RevFab) ?? 0)));
            double subsistence = workers > 0 ? NativeHouseholds.SubsistOf(w,s) : 0, left = family;
            void Distribute(int i,double part)
            {
                int g = s*count+i;
                double x = Math.Max(0,Math.Min(Math.Min(i == last || last < 0 ? left : family*part,left),Scalar.Real(bd["cash"])));
                left -= x;
                if (x > 0) { Pay(w,Building,b,Households,g,x); income[g] += x; NoteIncome(w,0,s,x); }
                double y = subsistence*workers*part;
                if (!(y > 0)) return;
                double amount = lp["needs"]?["packages"] is JArray && i == co ? y*.05 : y;
                IssueSubsistence(w,p.Nations[s],Households,g,amount);
                income[g] += amount;
                WeeklyAccount.Add(a,WeeklyAccount.Field.Subsist,amount);
            }
            if (last < 0) Distribute(co,1);
            else for (int i=0;i<count;i++) if (shares[i] > 0) Distribute(i,shares[i]/total);
            if (workers > 0 && (w.State["labour"] as JObject)?["plotRev"] is JObject rev)
                w.Column<double>(rev)[s] = family/workers;
            double balance = Scalar.Real(bd["cash"]);
            if (!(balance > 0)) return;
            if (last < 0) { Pay(w,Building,b,Households,s*count+co,balance); return; }
            for (int i=0;i<count;i++)
            {
                if (!(shares[i] > 0)) continue;
                double x = i == last ? Scalar.Real(bd["cash"]) : Math.Min(balance*shares[i]/total,Scalar.Real(bd["cash"]));
                if (x > 0) Pay(w,Building,b,Households,s*count+i,x);
            }
        }
    }
}
