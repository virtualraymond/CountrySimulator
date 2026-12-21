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
            internal Sites.Material[] Materials;
            internal List<Sites.Result> Construction;
            internal List<(int State,double Eaten)> Deductions;
            internal double[] Revenue,Production;
            internal int[] PipelineBuildings,FirstProducer;
            internal double[] MonthCapacity;
            internal ProfitSample[] ProfitSamples;
            internal PriceScan.Buffers MarketRows;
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
            internal double[] Live,Reserved,Peasants,Employed,Full,Jobless,Local,Spare;
            internal bool[] Hired,JoblessKnown,LocalKnown;
            internal double[] Target,Weights,Legacy,Waiting,Imports,ServiceWait,GoodSpend;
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
            readonly DemandBuffers storage;
            readonly HostCells cells;
            readonly int host, ns, np, ng, nt, co, sv, ha;
            readonly int[] owners;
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
            PriceScan scan;
            HouseholdPrices needs;
            double[] target, wait, imports, serviceWait, goodSpend, foreign;
            byte[] can;

            public CandidateDemand(NativeWorld w,int host,Recipes recipes,ForecastBook book,JObject scratch=null)
                : this(w,host,recipes,book,scratch,null) { }

            internal CandidateDemand(NativeWorld w,int host,Recipes recipes,ForecastBook book,JObject scratch,HostCells cells,PriceScan prices=null,DemandBuffers buffers=null)
            {
                this.w=w; this.host=host; this.recipes=recipes; this.book=book;
                tables=NativeData.Tables(w.Data);
                var x=w.State;
                owners=w.Column<int>(x["states"]["nation"]);
                var history=x["invest"] as JObject;
                seen=new NativeWorld.NumericColumn(w,history?["stSeen"]);
                produced=Col(w,history?["stMade"]);
                revenue=Col(w,history?["stRev"]);
                lp=NativeLabour.Parameters(w);
                weights=NativeLabour.Weights(lp);
                ns=Scalar.Integer(x["dims"]["nStates"]); ng=Scalar.Integer(x["dims"]["nGoods"]); nt=tables["buildings"].Count;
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
                        for(int p=0;p<np;p++)worker[p]=Scalar.Integer(lp["WP"][p])!=0;
                    }
                }
                gold=tables["goods"].IndexOf("gold"); silver=tables["goods"].IndexOf("silver");
                var buildingIndex=x.Annotation<BuildingIndex>();
                scan=prices ?? (buildingIndex?.Planning==true ? buildingIndex.Prices : null);
                // Labour supply is fixed for this host scan. Reservations and
                // available peasants remain separate and are applied after lookup.
                int jobs=this.cells.States.Count*np;
                storage=buffers??=new DemandBuffers();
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
                price=Col(w,x["markets"]["pe"]??x["markets"]["price"]);
                foreach(JObject site in SitesFor(w,host))
                {
                    int s=Scalar.Integer(site["state"]);
                    if(owners[s]!=host || !NativeInvestment.Live(site) || site["retool"] is JObject) continue;
                    string type=Scalar.Text(site["type"]);
                    int t=tables["buildings"].IndexOf(type);
                    if(t>=0) live[this.cells.Offset[s]+t]++;
                    if(np==0) continue;
                    var r=LevelRecipe(w,recipes,s,type,Scalar.OptionalInteger(site["bOpen"])??-1);
                    foreach(var line in r.Staff)
                    {
                        int p=Profession(line);
                        if(p>=0) reserved[this.cells.Row[s]*np+p]+=Scalar.Real(site["size"])*line.PerCapacity;
                    }
                }
                if(labour) ReserveJobs(scratch?["emp"] as JObject);
                if(book==null || !(x["markets"]["localWanted"] is JObject) || !(x["markets"]["sellOrd"] is JObject)) return;
                spare=DemandBuffers.Rent(ref buffers.Spare,ng);
                var miners=x["nations"]["goldMiner"] as JObject;
                bullion=miners==null || !NativeWorld.AnyPositive(w.Column(miners));
                foreach(var b in HostBuildings(w,host))
                {
                    int s=BuildingMetrics.StateOf(b);
                    if(owners[s]!=host || Yes(b["plot"]) || Yes(b["closed"]) || Scalar.OptionalInteger(b["into"])!=null || !(Open(b)>0)) continue;
                    var r=recipes.ForBuilding(b);
                    if(r.Outputs.Length==0 || r.Outputs[0].IsService) continue;
                    double planned=NativeLabour.SalesShare(w,b);
                    if(!(planned<1)) continue;
                    var staff=Staff(s,r);
                    double per=staff.PerCap;
                    double available=per>0 ? staff.Free/per : double.PositiveInfinity;
                    double idle=Math.Min(available,Open(b)*Math.Max(0,1-Math.Max(planned,BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0)));
                    double scale=idle*Scale(w,b)*(BuildingMetrics.Read(b,BuildingMetrics.Field.InputFactor)??1);
                    foreach(var o in r.Outputs) if(!o.IsService) spare[o.Index]+=scale*book.Produced(s,r,o);
                }
            }

            int Profession(Recipe.Job job) => job.Profession<0 ? Scalar.Integer(lp["generic"]) : job.Profession;
            double Jobless(int s,int p)
            {
                int key=cells.Row[s]*np+p;
                if(joblessKnown[key]) return jobless[key];
                int i=s*np+p;
                joblessKnown[key]=true;
                return jobless[key]=Math.Max(0,supply.At(s,p)-employedNow[i]-(onPlots?[i]??0));
            }
            bool Worker(int p) => worker==null ? Scalar.Integer(lp["WP"][p])!=0 : worker[p];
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
                if(!test) for(int q=0;q<np;q++) if(Worker(q) && q!=p)
                    free+=Math.Min(Qualified(s,q,p),Jobless(s,q)*weights.Weight[p]/weights.Weight[q]);
                foreach(int q in (JArray)lp["donors"][p]) free+=Jobless(s,q);
                localKnown[key]=true;
                return local[key]=free;
            }
            static double Line(JArray values,int i) => values!=null && i<values.Count ? Scalar.OptionalReal(values[i])??0 : 0;
            static JArray Request(JArray rows,int i) => rows!=null && i<rows.Count ? rows[i] as JArray : null;
            void ReserveJobs(JObject emp)
            {
                var x=w.State; var bld=(JArray)x["buildings"];
                var staffing=emp?.Annotation<NativeLabour.Staffing>();
                int week=Scalar.Integer(x["week"]);
                var asked=emp?["req"] as JArray; var got=emp?["got"] as JArray;
                foreach(int i in HostIndices(w,host))
                {
                    var b=(JObject)bld[i]; int s=BuildingMetrics.StateOf(b);
                    if(owners[s]!=host || !NativeLabour.IsActive(b)) continue;
                    int t=tables["buildings"].IndexOf(BuildingMetrics.KindOf(b)), cell=cells.Offset[s]+t;
                    double cap=Scalar.Real(b["capacity"]), open=Open(b), share=open/cap;
                    double run=Math.Min(share,BuildingMetrics.Read(b,BuildingMetrics.Field.RunPlan)??share);
                    var lines=NativeLabour.Staff(w,b); var staff=b["emp"] as JArray;
                    var requests=staffing!=null && i<staffing.Request.Length?staffing.Request[i]:null;
                    var hires=staffing!=null && i<staffing.Got.Length?staffing.Got[i]:null;
                    for(int l=0;l<lines.Length;l++)
                    {
                        int p=lines[l].Profession; if(p<0) continue;
                        double per=lines[l].PerCap, actual=Employment.OrZero(staff,l);
                        if(t>=0) { full[cell]+=per*open; employed[cell]+=actual; }
                        if(!(share>0)) continue;
                        double v=staffing!=null ?
                            (requests!=null && l<requests.Length?requests[l]:0)-(hires!=null && l<hires.Length?hires[l]:0) :
                            asked!=null ? Line(Request(asked,i),l)-Line(Request(got,i),l) : per*cap*run-actual;
                        if(v>0) reserved[cells.Row[s]*np+p]+=v;
                    }
                    if(t>=0 && (staff==null || (BuildingMetrics.Read(b,BuildingMetrics.Field.HiredWeek)??-9)>=week-1)) hired[cell]=true;
                }
                if(test || co<0) return;
                var lab=x["labour"];
                var plotWage=Col(w,lab["plotWage"]);
                var self=Col(w,lab["coOwnS"]); var crew=Col(w,lab["crewPeas"]);
                foreach(int s in cells.States)
                {
                    if(!(plotWage?[s]>0)) continue;
                    double left=Math.Max(0,supply.At(s,co)-(self?[s]??0)-(crew?[s]??0));
                    for(int p=0;p<np && left>0;p++)
                    {
                        double jobs=reserved[cells.Row[s]*np+p];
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
                var main=r.Staff.FirstOrDefault();
                foreach(var line in r.Staff) if(line.PerCapacity>main.PerCapacity) main=line;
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
                target=DemandBuffers.Rent(ref storage.Target,ng);
                var mixWeights=DemandBuffers.Rent(ref storage.Weights,needs.NSlots,false);
                var goodsBase=Col(w,m["base"]);
                var serviceBase=Col(w,svs?["base"]);
                var servicePrices=Col(w,svs?["pe"]??svs?["price"]);
                wait=DemandBuffers.Rent(ref storage.Waiting,ng);
                imports=DemandBuffers.Rent(ref storage.Imports,ng);
                goodSpend=DemandBuffers.Rent(ref storage.GoodSpend,ng);
                serviceWait=DemandBuffers.Rent(ref storage.ServiceWait,needs.NK);
                var byGood=Col(w,h?["buyG"]); var byNeed=Col(w,h?["needSpend"]);
                var legacy=byNeed==null ? DemandBuffers.Rent(ref storage.Legacy,ng) : null;
                var buildingWait=Col(w,m["bldWait"]);
                var exportWait=Col(w,m["expWait"]); var incoming=Col(w,flows?["shippedIn"]);
                var outgoing=Col(w,flows?["shippedOut"]); var demand=Col(w,svs?["demand"]); var sold=Col(w,svs?["sold"]);
                foreach(int s in cells.States)
                {
                    for(int g=0;g<ng;g++)
                    {
                        int i=s*ng+g;
                        if(legacy!=null)legacy[g]=0;
                        wait[g]+=Math.Max(0,(buildingWait?[i]??0)-(exportWait?[i]??0));
                        imports[g]+=(incoming?[i]??0)-(outgoing?[i]??0);
                    }
                    if(byGood!=null) for(int p=0;p<np;p++)
                    {
                        int start=(s*np+p)*ng;
                        for(int g=0;g<ng;g++)
                        {
                            double paid=byGood[start+g];
                            goodSpend[g]+=paid;
                            if(legacy!=null)legacy[g]+=paid;
                        }
                    }
                    // Share each local budget with services before summing the goods targets.
                    // Service forecasts separately use unfilled orders.
                    for(int j=0;j<needs.NN;j++)
                    {
                        var items=needs.List[j].Items;
                        double budget=byNeed?[s*needs.NN+j]??0;
                        // Legacy saves have only totals by good. Credit each to its first need.
                        if(legacy!=null) foreach(var item in items) if(!item.IsService)
                        {
                            budget+=legacy[item.Index];
                            legacy[item.Index]=0;
                        }
                        if(!(budget>0))continue;
                        double total=0;
                        for(int k=0;k<items.Length;k++)
                        {
                            var item=items[k];
                            if(!item.IsService && can[item.Index]!=1) { mixWeights[k]=0; continue; }
                            int i=s*(item.IsService ? needs.NK : ng)+item.Index;
                            double basis=(item.IsService ? serviceBase : goodsBase)?[i]??0;
                            double expected=(item.IsService ? servicePrices : price)?[i]??0;
                            mixWeights[k]=item.Weight*(basis>0 && expected>0 ? basis/expected : 1);
                            total+=mixWeights[k];
                        }
                        if(!(total>0) && (items[0].IsService || can[items[0].Index]==1))mixWeights[0]=total=1;
                        if(total>0) for(int k=0;k<items.Length;k++)
                            if(!items[k].IsService)target[items[k].Index]+=budget*(mixWeights[k]/total);
                    }
                    for(int k=0;k<needs.NK;k++)
                    {
                        int i=s*needs.NK+k;
                        serviceWait[k]+=Math.Max(0,(demand?[i]??0)-(sold?[i]??0));
                    }
                }
                for(int g=0;g<ng;g++) imports[g]=Math.Max(0,imports[g]);
                foreign=ForeignNeed(w,host);
            }

            internal bool DemandReady=>needs!=null;

            public (double st,double add) NewOrders(int s,Recipe r,Recipe.Flow x,ForecastBook book,bool withOwn,double scale)
                =>NewOrders(s,r,x,book,withOwn,scale,false);

            internal (double st,double add) NewOrders(int s,Recipe r,Recipe.Flow x,ForecastBook book,bool withOwn,double scale,bool unique)
            {
                double produced=book?.Produced(s,r,x)??Output(w,s,r,x);
                double q=scale*produced;
                if(!(q>0)) return (0,0);
                if(needs==null) Demand();
                int g=x.Index;
                if(x.IsService) return (Math.Min(1,serviceWait[g]/q),0);
                double pe=price[s*ng+g], money=target[g];
                double more=Math.Max(0,money-goodSpend[g]);
                double other=Math.Max(0,imports[g]-(pe>0?goodSpend[g]/pe:0));
                double firm=wait[g]+foreign[g]+other, committed=(book?.Qs[g]??0)-(book?.Qb[g]??0);
                double Share(double p) =>
                    Math.Min(1,Math.Max(0,(firm+(p>0?money/p:0)-committed)/q));
                (double st,double add) AtPrice(double p) => (Share(p),p>0?more/p:0);
                if(book==null) return AtPrice(pe);
                var offer=new ForecastBook.Offer(book,r,s,g,withOwn,unique,produced);
                double Quote(double p) => offer.Quote(scale,more/p,Share(p));
                if(!(more>0)) return AtPrice(offer.Quote(scale,0,Share(pe)));
                double lo=offer.Lower,hi=offer.Upper;
                if(Quote(lo)<=lo) return AtPrice(lo);
                if(Quote(hi)>=hi) return AtPrice(hi);
                for(int i=0;i<30;i++) { double mid=(lo+hi)/2; if(Quote(mid)>mid) lo=mid; else hi=mid; }
                return AtPrice((lo+hi)/2);
            }

            // Batch workers must not populate the shared path cache.
            internal double? ReadyRemaining(int s,int g)
            {
                if(spare==null)return null;
                if(bullion && (g==gold || g==silver))return double.PositiveInfinity;
                return Math.Max(0,reachable[s*ng+g]+book.Qb[g]-book.Qs[g]);
            }

            public double? Remaining(int s,int g)
            {
                if(spare==null) return null;
                if(bullion && (g==gold || g==silver)) return double.PositiveInfinity;
                int i=s*ng+g;
                if(!reachable.TryGetValue(i,out double result))
                {
                    double abroad=book.Foreign[g]>0 ? (scan??=new PriceScan(w)).Abroad(host,s,g) : 0;
                    reachable[i]=result=book.Buy[g]-book.Foreign[g]+abroad-Math.Max(0,book.Sell[g]-book.Imp[g])-spare[g];
                }
                return Math.Max(0,result+book.Qb[g]-book.Qs[g]);
            }
        }
    }
}
