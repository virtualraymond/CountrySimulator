# NativePostingSettlement.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePostingSettlement.cs`
- JavaScript reference: `core/production.js`
- Model: claude-opus-5-5 (high effort); 35917 tokens in, 17377 out, about $0.49
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

Most of the cost in `Settle` sits in callees in other files (`Account`, `TaxPass`, `PayDividend`, `Cover`, `LoanById`, `OwnerOf`, the JSON-backed `BuildingMetrics` and `WeeklyAccount`). The safe gains inside this file are constant-factor only. All estimates below are unmeasured and ranked from largest to smallest.

1. **Hot-path restructuring / allocations: the `Prepare` closure is replaced by a static `PrepareRange` method.** In the original, the local function was turned into a `Parallel.For` delegate. That forced `w`, `p`, `buildings`, `prepared` and `owned` into a heap display class, so every access in the main per-building loop went through a field. Now there is no closure at all on the single-block path. A small `PrepareJob` object is allocated only when the work actually runs in parallel. Estimate: about 2–5% of `Settle`'s own loop overhead, unmeasured.

2. **Data layout / hoisting: `SettlePlot` now caches lookups once per `Settle` call (a `PlotCache` struct passed by `ref`, so no allocation).** The cached values are:
   - `w.Data["labourParams"]`, plus the parsed `co` and `ge`;
   - the `incomeAcc` and `plotRev` column markers;
   - the `needs.packages` flag, which was previously re-looked-up for every household group.
   
   This removes about 6–10 string-keyed JToken lookups and integer parses per plot. Estimate: about 10–30% of `SettlePlot`'s own overhead, unmeasured. Each value is still first evaluated at the same point it was before, so any exception fires at the same moment.

3. **Allocations: `foreach` over the `shares` and `loanIds` JArrays becomes an indexed `for`.** This removes one interface-enumerator allocation per multi-share building and per loan-bearing slice, which also means less GC pressure. Estimate: about 1–3%, unmeasured.

4. **Hoisting: the `w.State["nations"]["par"]` marker is looked up lazily, once per `Settle`, instead of on every foreign-owner cover.** The column itself is still fetched at each use. Estimate: under 1% overall, but it removes two dictionary lookups per cover.

5. **Micro: the month-end cover metric is read once (`is double coverM && coverM > 0`) instead of twice.** The `using System.Linq` directive, which was not used, is also removed. Estimate: negligible.

## 2. Risks

1. `PrepareRange` assumes `Active(...)` returns `Week`. `SettlePlot(Week p, …)` already relies on that conversion. No change in behaviour.
2. `PlotCache` assumes `w.Data["labourParams"]` and the `incomeAcc` / `plotRev` / `par` marker tokens are not replaced while one `Settle` call runs.
   - `w.Data` holds the tables.
   - The markers are structural state keys.
   - `w.Column<double>(...)` is still called at every use, so column contents are always read live.

Larger gains need changes to other files, so they are left out here:
- native arrays for the `BuildingMetrics` / `WeeklyAccount` fields;
- an id→loan index behind `NativeFirms.LoanById`;
- a precomputed owner per building instead of `NativeDividends.OwnerOf`;
- typed share records instead of JObject `lv` / `type` / `id` parsing.

## 3. Optimised file

```csharp
using System;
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

        // Independent account and ownership rows for buildings [start,end).
        static void PrepareRange(NativeWorld w,Week p,JArray buildings,
            (JArray Shares,double Profit,double Revenue,double Cost)[] prepared,bool owned,int start,int end)
        {
            for(int b=start;b<end;b++)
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

        // Only allocated when the prepare pass really runs in parallel.
        sealed class PrepareJob
        {
            public NativeWorld W;
            public Week P;
            public JArray Buildings;
            public (JArray Shares,double Profit,double Revenue,double Cost)[] Prepared;
            public bool Owned;
            public int Blocks;
            public void Run(int block)
            {
                int count=Buildings.Count;
                PrepareRange(W,P,Buildings,Prepared,Owned,count*block/Blocks,count*(block+1)/Blocks);
            }
        }

        // Per-Settle cache of plot lookups (each filled at the point the original first evaluated it).
        struct PlotCache
        {
            public bool Ready;
            public JToken Lp;
            public int Co, Ge;
            public bool PackagesReady, Packages;
            public bool IncomeReady;
            public JToken IncomeMarker;
            public bool RevReady;
            public JObject Rev;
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
            int count = buildings.Count;
            // Compute the independent account and ownership rows in blocks.
            // Input consumption, events, taxes and transfers stay in building order.
            var storage=NativeClearing.Buffers(w,scratch);
            if(storage.Prepared==null || storage.Prepared.Length<count)
                storage.Prepared=new (JArray,double,double,double)[count+128];
            var prepared=storage.Prepared;
            storage.PreparedCount=count;
            double splitError=Scalar.OptionalReal(records?["splitErr"])??0;
            double overCap=Scalar.OptionalReal(records?["overCap"])??0;
            bool splitWritten=false,capWritten=false;
            int blocks=w.LiveAccounts && count>=512 ? Math.Min(6,Math.Max(1,Environment.ProcessorCount/2)) : 1;
            if(blocks==1) PrepareRange(w,p,buildings,prepared,owned,0,count);
            else
            {
                var job=new PrepareJob{W=w,P=p,Buildings=buildings,Prepared=prepared,Owned=owned,Blocks=blocks};
                System.Threading.Tasks.Parallel.For(0,blocks,job.Run);
            }
            bool parLooked=false;
            JObject parMarker=null;
            var plotCache=new PlotCache();
            for (int b = 0; b < count; b++)
            {
                var bd = p.Building(b);
                var a = p.Account(b,bd);
                int n = p.Nations[BuildingMetrics.StateOf(bd)];
                if (BuildingMetrics.Plot(bd)) { SettlePlot(p,scratch,b,ref plotCache); continue; }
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
                    for (int j = 0; j < shares.Count; j++)
                    {
                        var part = shares[j];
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
                int sliceCount = multiple ? shares.Count : 1;
                for (int j = 0; j < sliceCount; j++)
                {
                    var sh = multiple ? (JObject)shares[j] : null;
                    var slice = sh ?? bd;
                    double f = multiple ? Scalar.Real(sh["lv"])/levels : 1;
                    double svc = 0;
                    if (credit && slice["loanIds"] is JArray loans)
                        for (int k = 0; k < loans.Count; k++)
                        {
                            var loan = NativeFirms.LoanById(w,loans[k]);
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
                            if (n != owner.id)
                            {
                                if (!parLooked) { parMarker = w.State["nations"]["par"] as JObject; parLooked = true; }
                                if (parMarker != null)
                                {
                                    var par = w.Column<double>(parMarker);
                                    rate = par[n]/par[owner.id];
                                }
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
                if (monthEnd && BuildingMetrics.Read(bd,BuildingMetrics.Field.Cover) is double coverM && coverM > 0)
                {
                    new ReportEvent { Kind="finance",Act="cover",Actor=Scalar.Text(p.T["nations"][n]["id"]),
                        Target="building",Item=((JValue)bd["id"]).Value,Amount=coverM,
                        A=BuildingMetrics.Read(bd,BuildingMetrics.Field.Loss)??double.NaN }.Emit(reasons,week);
                    BuildingMetrics.Put(bd,BuildingMetrics.Field.Cover,0);
                    BuildingMetrics.Put(bd,BuildingMetrics.Field.Loss,0);
                }
            }
            // No reader observes partial labour statistics. Preserve first-key insertion order.
            if(splitWritten)NativeWorld.Put(records,"splitErr",splitError);
            if(capWritten)NativeWorld.Put(records,"overCap",overCap);
            Array.Clear(prepared,0,count);
            storage.PreparedCount=0;
            for (int n = 0; n < nations; n++)
                if (dividends[n] > covers[n]) NoteIncome(w,2,n,dividends[n]-covers[n]);
            if (!monthEnd) return;
            var cash = w.Column<double>(w.State["nations"]["ownersCash"]);
            for (int n = 0; n < cash.Length; n++)
                if (cash[n] < 0) p.Alert(new JObject { ["kind"]="owners-overdrawn", ["nation"]=p.T["nations"][n]["id"], ["amount"]=cash[n] });
        }

        static void SettlePlot(Week p,JObject scratch,int b,ref PlotCache c)
        {
            var w = p.W;
            var bd = p.Building(b);
            var a = bd["acct"];
            WeeklyAccount.Put(a,WeeklyAccount.Field.Profit,WeeklyAccount.Read(a,WeeklyAccount.Field.Revenue));
            if (!c.Ready)
            {
                var lpInit = w.Data["labourParams"];
                int coInit = Scalar.Integer(lpInit["co"]), geInit = Scalar.Integer(lpInit["ge"]);
                c.Lp = lpInit; c.Co = coInit; c.Ge = geInit; c.Ready = true;
            }
            var lp = c.Lp;
            int s = BuildingMetrics.StateOf(bd), co = c.Co, ge = c.Ge;
            if (co < 0) return;
            if (!c.IncomeReady) { c.IncomeMarker = w.State["households"]["incomeAcc"]; c.IncomeReady = true; }
            var income = w.Column<double>(c.IncomeMarker);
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
            bool pkReady = c.PackagesReady, pk = c.Packages;
            void Distribute(int i,double part)
            {
                int g = s*count+i;
                double x = Math.Max(0,Math.Min(Math.Min(i == last || last < 0 ? left : family*part,left),Scalar.Real(bd["cash"])));
                left -= x;
                if (x > 0) { Pay(w,Building,b,Households,g,x); income[g] += x; NoteIncome(w,0,s,x); }
                double y = subsistence*workers*part;
                if (!(y > 0)) return;
                if (!pkReady) { pk = lp["needs"]?["packages"] is JArray; pkReady = true; }
                double amount = pk && i == co ? y*.05 : y;
                IssueSubsistence(w,p.Nations[s],Households,g,amount);
                income[g] += amount;
                WeeklyAccount.Add(a,WeeklyAccount.Field.Subsist,amount);
            }
            if (last < 0) Distribute(co,1);
            else for (int i=0;i<count;i++) if (shares[i] > 0) Distribute(i,shares[i]/total);
            c.PackagesReady = pkReady; c.Packages = pk;
            if (workers > 0)
            {
                if (!c.RevReady) { c.Rev = (w.State["labour"] as JObject)?["plotRev"] as JObject; c.RevReady = true; }
                if (c.Rev != null) w.Column<double>(c.Rev)[s] = family/workers;
            }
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
```