# NativeInvestmentDemand.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeInvestmentDemand.cs`
- JavaScript reference: `core/finance/investment.js`
- Model: claude-opus-5-5 (high effort); 74786 tokens in, 20027 out, about $0.70
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

1. **Changes**

Ranked by expected gain, largest first. All estimates are unmeasured.

1. **`Remaining`: flat arrays instead of `Dictionary<int,double>`** (data layout / allocations). For host states, the reach memo now uses dense arrays indexed `Row[s]*ng+g`, rented from `DemandBuffers` once in the constructor. Non-host states still fall back to the dictionary. This removes hashing and dictionary growth on a path called for every expansion valuation and every reprice. Estimated 2–4× on `Remaining`'s memo cost.
2. **`NewOrders` need split: fused into one evaluation pass with reusable scratch** (hot path / allocations). Each item's eligibility and supply term are computed once into reusable buffers and read back in the weighting pass, instead of twice per item. The add order is unchanged, so results are bit-identical. `needsByGood` is walked by index rather than through an enumerator, and `book.Qs[g]` is read once (nothing mutates it before `committed` is computed). Estimated 1.3–1.8× on that loop.
3. **Constructor site loop** (hoisting). `tables["buildings"]` is fetched once, and the row base is hoisted. `Scalar.Real(site["size"])` is now parsed once per site, lazily, and only when a staffed line needs it, which keeps the same throw conditions. The `lp["generic"]` lookup per staff line is gone (see change 4). Estimated 1.2–1.5× on construction for large site lists.
4. **Cached `lp["generic"]`, test-mode `WP` flags and `Weight` array** (repeated JSON parsing → lazy cached ints). Each is computed on first use, so failures occur on the same call as before. Estimated 1.2–1.5× on the `Profession`, `Worker` and `Local` paths.
5. **`ReserveJobs`** (hoisting). The building table is fetched once. `x["week"]` is parsed lazily once instead of per building. The `coOwnS`/`crewPeas` columns are read lazily once, on the first eligible state and after `supply.At`, instead of per state. The row base is hoisted. Estimated 1.1–1.3×.
6. **`Staff`: removed LINQ `FirstOrDefault`** (allocations / enumeration). A single pass keeps the first line, then any strictly larger `PerCapacity`. The empty-list result is the same `default(Recipe.Job)` as before. Estimated small: one enumerator and one generic call fewer per staffing query.

Not done, because results could change:
- Memoising `money` per (good, qd): the `can` array comes from `PlanningSupply.Available()` and may be mutated externally.
- Replacing `Nation(w,s)` with `cells.Offset`: a cached `HostCells` could be stale.
- Memoising `LevelRecipe`: its purity is not visible from this file.

2. **Risks**

None. All changes keep values, order of floating-point operations, and exception points the same, with one caveat: the new scratch buffers in `NewOrders` assume it is not re-entered on the same `CandidateDemand` instance from another thread. The original code was not thread-safe in that way either (it lazily initialises `needs` and `scan`).

3. **Optimised file**

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeInvestment
    {
        internal sealed class HostCells
        {
            public readonly int[] Offset,Row;
            public readonly List<int> States=new List<int>();
            public readonly int Count;

            public HostCells(NativeWorld w,int host,int ns,int nt)
            {
                var nations=w.Column<int>(w.State["states"]["nation"]);
                Offset=new int[ns]; Row=new int[ns];
                for(int s=0;s<ns;s++)
                {
                    if(nations[s]!=host) { Offset[s]=-1; continue; }
                    Row[s]=States.Count; Offset[s]=States.Count*nt;
                    States.Add(s);
                }
                Count=States.Count*nt;
            }
        }

        // The funding loop can reprice bids from several hosts at once.
        // Recycle the numeric grids only after that investor has finished.
        // No world, project, recipe or report reference escapes into the pool.
        internal sealed class DemandPool
        {
            readonly List<DemandBuffers> hosts=new List<DemandBuffers>();
            int used;
            internal void NextInvestor()=>used=0;
            internal DemandBuffers Take()
            {
                if(used==hosts.Count)hosts.Add(new DemandBuffers());
                return hosts[used++];
            }
        }

        internal sealed class DemandBuffers
        {
            internal double[] Live,Reserved,Peasants,Employed,Full,Jobless,Local,Spare,Reach;
            internal bool[] Hired,JoblessKnown,LocalKnown,ReachKnown;
            internal static T[] Rent<T>(ref T[] values,int count,bool clear=true)
            {
                if(values==null || values.Length<count)values=new T[count];
                else if(clear)Array.Clear(values,0,count);
                return values;
            }
        }

        // One host's placement snapshot. The forecast queue changes as projects are chosen.
        public sealed class CandidateDemand
        {
            readonly NativeWorld w;
            readonly HostCells cells;
            readonly int host, ns, np, ng, nt, co, sv, ha;
            readonly GameTables tables;
            readonly Recipes recipes;
            readonly ForecastBook book;
            readonly JObject lp;
            readonly NativeLabour.Workforce weights;
            readonly NativeLabour.WorkerSupply supply;
            readonly NativeWorld.NumericColumn seen;
            readonly double[] produced,revenue;
            readonly double[] employedNow,onPlots,qualifications;
            readonly bool[] worker;
            readonly bool labour, test, bullion;
            readonly double[] live, reserved, peasants, employed, full, spare, price;
            readonly bool[] hired;
            readonly Dictionary<int,double> reachable = new Dictionary<int,double>();
            readonly int gold,silver;
            readonly double[] jobless,local;
            readonly bool[] joblessKnown,localKnown;
            double[] reach;
            bool[] reachKnown;
            PriceScan scan;
            HouseholdPrices needs;
            List<int>[] needsByGood;
            double[] spend, ord, wait, imports, serviceWait, goodSpend, foreign;
            byte[] can;
            // Lazily cached labour parameters (read on first use, as before).
            int genericProfession; bool genericKnown;
            sbyte[] workerLazy;
            // Scratch for the need split in NewOrders (per item of one need).
            double[] itemSupply=new double[8];
            bool[] itemOk=new bool[8];

            public CandidateDemand(NativeWorld w,int host,Recipes recipes,ForecastBook book,JObject scratch=null)
                : this(w,host,recipes,book,scratch,null) { }

            internal CandidateDemand(NativeWorld w,int host,Recipes recipes,ForecastBook book,JObject scratch,HostCells cells,PriceScan prices=null,DemandBuffers buffers=null)
            {
                this.w=w; this.host=host; this.recipes=recipes; this.book=book;
                tables=NativeData.Tables(w.Data);
                var x=w.State;
                var history=x["invest"] as JObject;
                seen=new NativeWorld.NumericColumn(w,history?["stSeen"]);
                produced=Col(w,history?["stMade"]);
                revenue=Col(w,history?["stRev"]);
                lp=NativeLabour.Parameters(w);
                weights=NativeLabour.Weights(lp);
                var buildingTable=tables["buildings"];
                ns=Scalar.Integer(x["dims"]["nStates"]); ng=Scalar.Integer(x["dims"]["nGoods"]); nt=buildingTable.Count;
                np=Scalar.Integer(lp["nP"]); co=Scalar.Integer(lp["co"]); sv=Scalar.Integer(lp["sv"]); ha=Scalar.Integer(lp["ha"]);
                test=Yes(lp["test"]);
                labour=x["labour"] is JObject && (x["households"] as JObject)?["employed"] is JObject;
                this.cells=cells??new HostCells(w,host,ns,nt);
                if(labour)
                {
                    supply=new NativeLabour.WorkerSupply(w);
                    employedNow=Col(w,x["households"]["employed"]);
                    onPlots=Col(w,x["households"]["onPlot"]);
                    qualifications=Col(w,(x["pop"] as JObject)?["qualifications"]);
                    if(!test)
                    {
                        worker=new bool[np];
                        var wp=lp["WP"];
                        for(int p=0;p<np;p++)worker[p]=Scalar.Integer(wp[p])!=0;
                    }
                }
                var goodsTable=tables["goods"];
                gold=goodsTable.IndexOf("gold"); silver=goodsTable.IndexOf("silver");
                var buildingIndex=x.Annotation<BuildingIndex>();
                scan=prices ?? (buildingIndex?.Planning==true ? buildingIndex.Prices : null);
                // Labour supply is fixed for this host scan. Reservations and
                // available peasants remain separate and are applied after lookup.
                int jobs=this.cells.States.Count*np;
                buffers??=new DemandBuffers();
                jobless=DemandBuffers.Rent(ref buffers.Jobless,jobs,false);
                local=DemandBuffers.Rent(ref buffers.Local,jobs,false);
                joblessKnown=DemandBuffers.Rent(ref buffers.JoblessKnown,jobs);
                localKnown=DemandBuffers.Rent(ref buffers.LocalKnown,jobs);
                live=DemandBuffers.Rent(ref buffers.Live,this.cells.Count);
                reserved=DemandBuffers.Rent(ref buffers.Reserved,jobs);
                peasants=DemandBuffers.Rent(ref buffers.Peasants,this.cells.States.Count);
                employed=DemandBuffers.Rent(ref buffers.Employed,this.cells.Count);
                full=DemandBuffers.Rent(ref buffers.Full,this.cells.Count);
                hired=DemandBuffers.Rent(ref buffers.Hired,this.cells.Count);
                price=Col(w,x["markets"]["pe"]);
                var offsets=this.cells.Offset; var rows=this.cells.Row;
                foreach(JObject site in x["sites"])
                {
                    int s=Scalar.Integer(site["state"]);
                    if(Nation(w,s)!=host || !NativeInvestment.Live(site) || site["retool"] is JObject) continue;
                    string type=Scalar.Text(site["type"]);
                    int t=buildingTable.IndexOf(type);
                    if(t>=0) live[offsets[s]+t]++;
                    if(np==0) continue;
                    var r=LevelRecipe(w,recipes,s,type,Scalar.OptionalInteger(site["bOpen"])??-1);
                    bool sized=false; double size=0;
                    foreach(var line in r.Staff)
                    {
                        int p=Profession(line);
                        if(p<0) continue;
                        int key=rows[s]*np+p;
                        if(!sized) { size=Scalar.Real(site["size"]); sized=true; }
                        reserved[key]+=size*line.PerCapacity;
                    }
                }
                if(labour) ReserveJobs(scratch?["emp"] as JObject);
                if(book==null || !(x["markets"]["localWanted"] is JObject) || !(x["markets"]["sellOrd"] is JObject)) return;
                spare=DemandBuffers.Rent(ref buffers.Spare,ng);
                int reachCount=this.cells.States.Count*ng;
                reach=DemandBuffers.Rent(ref buffers.Reach,reachCount,false);
                reachKnown=DemandBuffers.Rent(ref buffers.ReachKnown,reachCount);
                var miners=x["nations"]["goldMiner"] as JObject;
                bullion=miners==null || !NativeWorld.AnyPositive(w.Column(miners));
                foreach(var b in HostBuildings(w,host))
                {
                    int s=BuildingMetrics.StateOf(b);
                    if(Nation(w,s)!=host || Yes(b["plot"]) || Yes(b["closed"]) || Scalar.OptionalInteger(b["into"])!=null || !(Open(b)>0)) continue;
                    var r=recipes.ForBuilding(b);
                    if(r.Outputs.Length==0 || r.Outputs[0].IsService) continue;
                    double planned=NativeLabour.SalesShare(w,b);
                    if(!(planned<1)) continue;
                    var staff=Staff(s,r);
                    double per=staff.PerCap;
                    double available=per>0 ? staff.Free/per : double.PositiveInfinity;
                    double idle=Math.Min(available,Open(b)*Math.Max(0,1-Math.Max(planned,BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0)));
                    double scale=idle*Scale(w,b)*(BuildingMetrics.Read(b,BuildingMetrics.Field.InputFactor)??1);
                    foreach(var o in r.Outputs) if(!o.IsService) spare[o.Index]+=scale*Output(w,s,r,o);
                }
            }

            int Generic()
            {
                if(!genericKnown) { genericProfession=Scalar.Integer(lp["generic"]); genericKnown=true; }
                return genericProfession;
            }
            int Profession(Recipe.Job job) => job.Profession<0 ? Generic() : job.Profession;
            double Jobless(int s,int p)
            {
                int key=cells.Row[s]*np+p;
                if(joblessKnown[key]) return jobless[key];
                int i=s*np+p;
                joblessKnown[key]=true;
                return jobless[key]=Math.Max(0,supply.At(s,p)-employedNow[i]-(onPlots?[i]??0));
            }
            bool Worker(int p)
            {
                if(worker!=null) return worker[p];
                if(workerLazy==null || p>=workerLazy.Length || p<0) return Scalar.Integer(lp["WP"][p])!=0;
                sbyte known=workerLazy[p];
                if(known!=0) return known>0;
                bool v=Scalar.Integer(lp["WP"][p])!=0;
                workerLazy[p]=(sbyte)(v?1:-1);
                return v;
            }
            double Qualified(int s,int q,int p)
            {
                if(q==p || !Worker(p) || p==sv) return 0;
                if(p==ha) return double.PositiveInfinity;
                var stock=qualifications;
                return stock==null ? 0 : stock[(s*np+q)*np+p]*weights.Weight[p];
            }
            double Local(int s,int p)
            {
                int key=cells.Row[s]*np+p;
                if(localKnown[key]) return local[key];
                double free=Jobless(s,p)+(onPlots?[s*np+p]??0);
                if(!test)
                {
                    var weight=weights.Weight;
                    for(int q=0;q<np;q++) if(Worker(q) && q!=p)
                        free+=Math.Min(Qualified(s,q,p),Jobless(s,q)*weight[p]/weight[q]);
                }
                foreach(int q in (JArray)lp["donors"][p]) free+=Jobless(s,q);
                localKnown[key]=true;
                return local[key]=free;
            }
            static double Line(JArray values,int i) => values!=null && i<values.Count ? Scalar.OptionalReal(values[i])??0 : 0;
            static JArray Request(JArray rows,int i) => rows!=null && i<rows.Count ? rows[i] as JArray : null;
            void ReserveJobs(JObject emp)
            {
                if(worker==null && np>0) workerLazy=new sbyte[np];
                var x=w.State; var bld=(JArray)x["buildings"];
                var buildingTable=tables["buildings"];
                var staffing=emp?.Annotation<NativeLabour.Staffing>();
                var asked=emp?["req"] as JArray; var got=emp?["got"] as JArray;
                int week=0; bool weekKnown=false;
                foreach(int i in HostIndices(w,host))
                {
                    var b=(JObject)bld[i]; int s=BuildingMetrics.StateOf(b);
                    if(Nation(w,s)!=host || !NativeLabour.IsActive(b)) continue;
                    int t=buildingTable.IndexOf(BuildingMetrics.KindOf(b)), cell=cells.Offset[s]+t;
                    double cap=Scalar.Real(b["capacity"]), open=Open(b), share=open/cap;
                    double run=Math.Min(share,BuildingMetrics.Read(b,BuildingMetrics.Field.RunPlan)??share);
                    var lines=NativeLabour.Staff(w,b); var staff=b["emp"] as JArray;
                    var requests=staffing!=null && i<staffing.Request.Length?staffing.Request[i]:null;
                    var hires=staffing!=null && i<staffing.Got.Length?staffing.Got[i]:null;
                    int rowBase=cells.Row[s]*np;
                    for(int l=0;l<lines.Length;l++)
                    {
                        int p=lines[l].Profession; if(p<0) continue;
                        double per=lines[l].PerCap, actual=Employment.OrZero(staff,l);
                        if(t>=0) { full[cell]+=per*open; employed[cell]+=actual; }
                        if(!(share>0)) continue;
                        double v=staffing!=null ?
                            (requests!=null && l<requests.Length?requests[l]:0)-(hires!=null && l<hires.Length?hires[l]:0) :
                            asked!=null ? Line(Request(asked,i),l)-Line(Request(got,i),l) : per*cap*run-actual;
                        if(v>0) reserved[rowBase+p]+=v;
                    }
                    if(t>=0)
                    {
                        bool isHired=staff==null;
                        if(!isHired)
                        {
                            var hiredWeek=BuildingMetrics.Read(b,BuildingMetrics.Field.HiredWeek)??-9;
                            if(!weekKnown) { week=Scalar.Integer(x["week"]); weekKnown=true; }
                            isHired=hiredWeek>=week-1;
                        }
                        if(isHired) hired[cell]=true;
                    }
                }
                if(test || co<0) return;
                var lab=x["labour"];
                var plotWage=Col(w,lab["plotWage"]);
                double[] coOwn=null, crew=null; bool colsKnown=false;
                foreach(int s in cells.States)
                {
                    if(!(plotWage?[s]>0)) continue;
                    double at=supply.At(s,co);
                    if(!colsKnown) { coOwn=Col(w,lab["coOwnS"]); crew=Col(w,lab["crewPeas"]); colsKnown=true; }
                    double left=Math.Max(0,at-(coOwn?[s]??0)-(crew?[s]??0));
                    int rowBase=cells.Row[s]*np;
                    for(int p=0;p<np && left>0;p++)
                    {
                        double jobs=reserved[rowBase+p];
                        if(jobs>0 && Worker(p) && p!=sv)
                            left-=Math.Min(Qualified(s,co,p),Math.Max(0,jobs-Local(s,p)));
                    }
                    peasants[cells.Row[s]]=Math.Max(0,left);
                }
            }
            public double Live(int s,int t) => cells.Offset[s]<0 ? 0 : live[cells.Offset[s]+t];
            internal (double Share,bool Hired)? Employ(int s,int t)
            {
                if(cells.Offset[s]<0) return null;
                int i=cells.Offset[s]+t;
                return full[i]>0 ? (employed[i]/full[i],hired[i]) : null;
            }
            internal (int Profession,double PerCap,double Free,double Pool) Staff(int s,Recipe r)
            {
                Recipe.Job main=default;
                bool first=true;
                foreach(var line in r.Staff)
                {
                    if(first) { main=line; first=false; }
                    else if(line.PerCapacity>main.PerCapacity) main=line;
                }
                int p=Profession(main);
                if(!labour || p<0 || !(main.PerCapacity>0))
                    return (-1,0,double.PositiveInfinity,0);
                double available=Local(s,p)-reserved[cells.Row[s]*np+p];
                double pool=co>=0 ? Math.Min(peasants[cells.Row[s]],Math.Max(0,Qualified(s,co,p)-Math.Max(0,-available))) : 0;
                return (p,main.PerCapacity,Math.Max(0,available)+pool,pool);
            }
            public double? SellThrough(int t)
            {
                int i=host*nt+t;
                if(seen.At(i)==0 || !(produced[i]>0)) return null;
                return Math.Min(1,Math.Max(0,revenue[i]/produced[i]));
            }

            void Demand()
            {
                var index=w.State.Annotation<BuildingIndex>();
                if(index?.Planning!=true)
                {
                    needs=new HouseholdPrices(tables,recipes);
                    can=NativeHouseholds.Makeable(w,tables,needs);
                }
                else
                {
                    var supply=index.Supply??=new NativeHouseholds.PlanningSupply(w,tables,recipes);
                    needs=supply.Prices;
                    can=supply.Available();
                }
                var x=w.State;var m=x["markets"];var h=x["households"] as JObject;
                var svs=x["services"] as JObject;var flows=x["flows"] as JObject;
                spend=new double[needs.NN];ord=new double[ng];wait=new double[ng];imports=new double[ng];
                goodSpend=new double[ng];serviceWait=new double[needs.NK];
                var byGood=Col(w,h?["buyG"]); var byNeed=Col(w,h?["needSpend"]);
                var soldOrders=Col(w,m["sellOrd"]); var buildingWait=Col(w,m["bldWait"]);
                var exportWait=Col(w,m["expWait"]); var incoming=Col(w,flows?["shippedIn"]);
                var outgoing=Col(w,flows?["shippedOut"]); var demand=Col(w,svs?["demand"]); var sold=Col(w,svs?["sold"]);
                int nn=needs.NN, nk=needs.NK;
                foreach(int s in cells.States)
                {
                    for(int g=0;g<ng;g++)
                    {
                        int i=s*ng+g;
                        ord[g]+=soldOrders?[i]??0;
                        wait[g]+=Math.Max(0,(buildingWait?[i]??0)-(exportWait?[i]??0));
                        imports[g]+=(incoming?[i]??0)-(outgoing?[i]??0);
                        if(byGood!=null) for(int p=0;p<np;p++) goodSpend[g]+=byGood[(s*np+p)*ng+g];
                    }
                    if(byNeed!=null) for(int j=0;j<nn;j++) spend[j]+=byNeed[s*nn+j];
                    for(int k=0;k<nk;k++)
                    {
                        int i=s*nk+k;
                        serviceWait[k]+=Math.Max(0,(demand?[i]??0)-(sold?[i]??0));
                    }
                }
                if(byNeed==null)
                {
                    var counted=new HashSet<int>();
                    for(int j=0;j<nn;j++) foreach(var item in needs.List[j].Items)
                        if(!item.IsService && counted.Add(item.Index)) spend[j]+=goodSpend[item.Index];
                }
                for(int g=0;g<ng;g++) imports[g]=Math.Max(0,imports[g]);
                foreign=ForeignNeed(w,host);
                needsByGood=new List<int>[ng];
                for(int j=0;j<nn;j++)
                {
                    if(!(spend[j]>0)) continue;
                    foreach(var item in needs.List[j].Items)
                    {
                        if(item.IsService) continue;
                        var list=needsByGood[item.Index] ??= new List<int>();
                        if(list.Count==0 || list[list.Count-1]!=j) list.Add(j);
                    }
                }
            }

            public (double st,double add) NewOrders(int s,Recipe r,Recipe.Flow x,ForecastBook book,bool withOwn,double scale)
            {
                double q=scale*Output(w,s,r,x);
                if(!(q>0)) return (0,0);
                if(needs==null) Demand();
                int g=x.Index;
                if(x.IsService) return (Math.Min(1,serviceWait[g]/q),0);
                double qs=book?.Qs[g]??0;
                double pe=price[s*ng+g], qd=q+qs, money=0;
                var byGood=needsByGood[g];
                if(byGood!=null)
                {
                    var canNow=can;
                    for(int li=0;li<byGood.Count;li++)
                    {
                        int j=byGood[li];
                        var items=needs.List[j].Items;
                        double supply=0, total=0, mine=0;
                        int n=0;
                        foreach(var item in items)
                        {
                            if(n==itemOk.Length) { Array.Resize(ref itemOk,n*2); Array.Resize(ref itemSupply,n*2); }
                            bool ok=!item.IsService && (canNow[item.Index]==1 || item.Index==g);
                            itemOk[n]=ok;
                            if(ok)
                            {
                                double v=Math.Max(0,ord[item.Index])+(item.Index==g ? qd : 0);
                                itemSupply[n]=v;
                                supply+=v;
                            }
                            n++;
                        }
                        n=0;
                        foreach(var item in items)
                        {
                            if(itemOk[n])
                            {
                                double weight=item.Weight*Math.Min(item.Max,Math.Max(item.Min,supply>0?itemSupply[n]/supply:0));
                                total+=weight;
                                if(item.Index==g) mine+=weight;
                            }
                            n++;
                        }
                        if(total>0) money+=spend[j]*(mine/total);
                    }
                }
                double more=Math.Max(0,money-goodSpend[g]);
                double other=Math.Max(0,imports[g]-(pe>0?goodSpend[g]/pe:0));
                double firm=wait[g]+foreign[g]+other, committed=qs-(book?.Qb[g]??0);
                (double st,double add) AtPrice(double p) =>
                    (Math.Min(1,Math.Max(0,(firm+(p>0?money/p:0)-committed)/q)),p>0?more/p:0);
                if(book==null) return AtPrice(pe);
                var offer=new ForecastBook.Offer(book,r,s,g,withOwn);
                double Quote(double p) => offer.Quote(scale,more/p,AtPrice(p).st);
                if(!(more>0)) return AtPrice(offer.Quote(scale,0,AtPrice(pe).st));
                double basis=BaseOf(w,s,g),lo=.25*basis,hi=1.75*basis;
                if(Quote(lo)<=lo) return AtPrice(lo);
                if(Quote(hi)>=hi) return AtPrice(hi);
                for(int i=0;i<30;i++) { double mid=(lo+hi)/2; if(Quote(mid)>mid) lo=mid; else hi=mid; }
                return AtPrice((lo+hi)/2);
            }

            double Reach(int s,int g)
            {
                double abroad=book.Foreign[g]>0 ? (scan??=new PriceScan(w)).Abroad(host,s,g) : 0;
                return book.Buy[g]-book.Foreign[g]+abroad-Math.Max(0,book.Sell[g]-book.Imp[g])-spare[g];
            }

            public double? Remaining(int s,int g)
            {
                if(spare==null) return null;
                if(bullion && (g==gold || g==silver)) return double.PositiveInfinity;
                double result;
                if(cells.Offset[s]>=0 && g>=0 && g<ng)
                {
                    int k=cells.Row[s]*ng+g;
                    if(reachKnown[k]) result=reach[k];
                    else
                    {
                        result=Reach(s,g);
                        reach[k]=result;
                        reachKnown[k]=true;
                    }
                }
                else
                {
                    int i=s*ng+g;
                    if(!reachable.TryGetValue(i,out result))
                        reachable[i]=result=Reach(s,g);
                }
                return Math.Max(0,result+book.Qb[g]-book.Qs[g]);
            }
        }
    }
}
```