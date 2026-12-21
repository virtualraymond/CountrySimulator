using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeInvestment
    {
        sealed class MarketPaths
        {
            public int Week;
            public NativePaths Paths;
            public RouteUnits Units;
            public Dictionary<int,double[]> Foreign = new Dictionary<int,double[]>();
        }

        // A published world must not expose scratch rows borrowed by the
        // following week. Panel previews build their own graph on demand.
        internal static void ReleaseMarketPaths(NativeWorld w)=>w.State.RemoveAnnotations<MarketPaths>();

        static MarketPaths Markets(NativeWorld w)
        {
            var p = w.State.Annotation<MarketPaths>();
            int week = Scalar.Integer(w.State["week"]);
            if (p != null && p.Week == week) return p;
            w.State.RemoveAnnotations<MarketPaths>();
            p = new MarketPaths { Week = week };
            if (w.State["legs"] is JObject)
            {
                p.Paths = new NativePaths(w, NativeRoutes.Book(w),costsOnly:true,storage:w.ForecastBuffers);
                p.Units = RouteUnits.For(NativeData.Tables(w.Data));
            }
            w.State.AddAnnotation(p);
            return p;
        }

        static double BaseOf(NativeWorld w, int s, int g) =>
            Col(w,w.State["markets"]["base"])?[s*Scalar.Integer(w.State["dims"]["nGoods"])+g] ??
            Scalar.OptionalReal(NativeData.Tables(w.Data)["goods"][g]["basePrice"]) ?? 1;

        static double[] ForeignNeed(NativeWorld w, int n)
        {
            int ns=Scalar.Integer(w.State["dims"]["nStates"]), ng=Scalar.Integer(w.State["dims"]["nGoods"]);
            var cache=Markets(w);
            if (cache.Foreign.TryGetValue(n,out var result)) return result;
            result=cache.Foreign[n]=new double[ng];
            var m=w.State["markets"];
            if (cache.Paths==null || !(m["expWait"] is JObject) || !(m["buyLocal"] is JObject)) return result;
            var wait=Col(w,m["localWait"]); var buy=Col(w,m["buyLocal"]); var fill=Col(w,m["fill"]);
            var nat=w.Column<int>(w.State["states"]["nation"]);
            // Goods of one path kind share a solver. Visit each origin once
            // per kind and sum reachable destinations in ascending state order.
            var groups=new Dictionary<int,List<int>>();
            for(int g=0;g<ng;g++)
            {
                if(cache.Units.ClassAt(g)>2) continue;
                int kind=cache.Paths.Kind(g);
                if(!groups.TryGetValue(kind,out var goods)) groups.Add(kind,goods=new List<int>());
                goods.Add(g);
            }
            // Monthly planning visits the whole map. Resolve disjoint source
            // blocks in parallel, leaving one-off previews lazy.
            bool fullPlan=w.State.Annotation<BuildingIndex>()?.AllOwners==true;
            bool prepared=false;
            void Sum(int nation,double[] amounts)
            {
                var reachable=new bool[ns];
                int foreign=ns;
                if(prepared)for(int s=0;s<ns;s++)if(nat[s]==nation)foreign--;
                foreach(var goods in groups.Values)
                {
                    Array.Clear(reachable,0,ns);
                    int remaining=foreign;
                    for(int s=0;s<ns && remaining!=0;s++)
                    {
                        if(nat[s]!=nation)continue;
                        var costs=cache.Paths.CostsFrom(goods[0],s);
                        for(int d=0;d<ns;d++)
                            if(!reachable[d] && nat[d]!=nation && costs[d]<double.PositiveInfinity)
                            {
                                reachable[d]=true;
                                if(prepared)remaining--;
                            }
                    }
                    for(int d=0;d<ns;d++)
                    {
                        if(!reachable[d])continue;
                        int start=d*ng;
                        foreach(int g in goods)
                        {
                            int i=start+g;
                            amounts[g]+=wait?[i]??buy[i]*Math.Max(0,1-fill[i]);
                        }
                    }
                }
            }
            // Read-only cost rows can be shared only after the solver has
            // prepared every source. Small maps keep their lazy serial solver.
            if(fullPlan && groups.Count!=0 && groups.Values.All(items=>cache.Paths.PrepareGood(items[0])))
            {
                // Once all foreign destinations are represented, later
                // prepared rows cannot change the union or its summation order.
                prepared=true;
                int count=Scalar.Integer(w.State["dims"]["nNations"]);
                var outputs=new double[count][];
                for(int nation=0;nation<count;nation++)
                {
                    if(nation==n)outputs[nation]=result;
                    else if(!cache.Foreign.ContainsKey(nation))outputs[nation]=new double[ng];
                }
                System.Threading.Tasks.Parallel.For(0,count,new System.Threading.Tasks.ParallelOptions {
                    MaxDegreeOfParallelism=Math.Min(16,Math.Max(1,Environment.ProcessorCount/2))
                },nation=>
                {
                    if(outputs[nation]!=null)Sum(nation,outputs[nation]);
                });
                for(int nation=0;nation<count;nation++)
                    if(outputs[nation]!=null)cache.Foreign[nation]=outputs[nation];
                if((uint)n>=(uint)count)Sum(n,result);
            }
            else Sum(n,result);
            return result;
        }

        static double ItemPrice(NativeWorld w,int s,Recipe.Flow item)
        {
            int ng=Scalar.Integer(w.State["dims"]["nGoods"]);
            if(!item.IsService) return Col(w,w.State["markets"]["pe"])[s*ng+item.Index];
            var prices=Col(w,(w.State["services"] as JObject)?["pe"]);
            return prices?[s*(prices.Length/Scalar.Integer(w.State["dims"]["nStates"]))+item.Index]??1;
        }

        // Match the browser's planning scan. During this pass prices, FX and
        // buyers are fixed. Queued output affects the separate forecast book.
        internal sealed class PriceScan
        {
            readonly int width;
            readonly int[] nations;
            readonly double[] par,prices,wanted,waiting;
            // Queued projects may ask for a single state. Allocate a row
            // on first use instead of a world-sized table per such request.
            readonly (bool Known,double Price)[][] best;
            readonly double[][] conversion;
            double[] Rates(int host)
            {
                if(par==null)return null;
                if(conversion[host]!=null)return conversion[host];
                var row=conversion[host]=buffers==null ? new double[par.Length] :
                    DemandBuffers.Rent(ref buffers.Rates[host],par.Length,false);
                for(int n=0;n<par.Length;n++)row[n]=par[n]/par[host];
                return row;
            }
            internal readonly struct Destination
            {
                internal readonly int State,Nation;
                internal readonly double Price,Orders;
                internal Destination(int state,int nation,double price,double orders)
                { State=state;Nation=nation;Price=price;Orders=orders; }
            }
            // Only the monthly all-owner scan borrows campaign storage.
            // Valid rows and lengths are private to each new scan. Older
            // values are overwritten before the first read, including FX.
            internal sealed class Buffers
            {
                internal (bool Known,double Price)[][] Best;
                internal double[][] Rates;
                internal Destination[][] Buyers,Unfilled;
            }
            readonly Buffers buffers;
            readonly (Destination[] Items,int Count)[] buyers,unfilled;
            readonly MarketPaths graph;

            public PriceScan(NativeWorld w,DemandPool pool=null)
            {
                var state=w.State;
                width=Scalar.Integer(state["dims"]["nGoods"]);
                nations=w.Column<int>(state["states"]["nation"]);
                par=Col(w,state["nations"]["par"]);
                if(par!=null)conversion=new double[par.Length][];
                var m=state["markets"];
                prices=Col(w,m["pe"]);
                wanted=Col(w,m["localWanted"])??Col(w,m["buyLocal"])??Col(w,m["demand"]);
                best=new (bool,double)[nations.Length][];
                buyers=new (Destination[],int)[width]; unfilled=new (Destination[],int)[width];
                if(pool!=null)
                {
                    buffers=pool.MarketRows??=new Buffers();
                    DemandBuffers.Rent(ref buffers.Best,nations.Length,false);
                    if(par!=null)DemandBuffers.Rent(ref buffers.Rates,par.Length,false);
                    DemandBuffers.Rent(ref buffers.Buyers,width,false);
                    DemandBuffers.Rent(ref buffers.Unfilled,width,false);
                }
                waiting=Col(w,m["localWait"]);
                graph=Markets(w);
            }

            (Destination[] Items,int Count) OrderingStates(double[] orders,int g,Destination[][] storage)
            {
                int count=0;
                for(int i=g;i<nations.Length*width;i+=width)if(orders[i]>0)count++;
                if(count==0)return (Array.Empty<Destination>(),0);
                var rows=storage==null ? new Destination[count] :
                    DemandBuffers.Rent(ref storage[g],count,false);
                int next=0;
                for(int d=0;d<nations.Length;d++)
                {
                    int i=d*width+g;
                    if(orders[i]>0)rows[next++]=new Destination(d,nations[d],prices[i],orders[i]);
                }
                return (rows,count);
            }

            public double Abroad(int host,int s,int g)
            {
                if(waiting==null || graph.Paths==null) return 0;
                if(unfilled[g].Items==null)unfilled[g]=OrderingStates(waiting,g,buffers?.Unfilled);
                var destinations=unfilled[g];
                if(destinations.Count==0) return 0;
                var costs=graph.Paths.CostsFrom(g,s);
                double bulk=graph.Units.BulkAt(g),local=prices[s*width+g],abroad=0;
                var rates=Rates(host);
                for(int i=0;i<destinations.Count;i++)
                {
                    ref readonly var buyer=ref destinations.Items[i];
                    if(buyer.Nation==host)continue;
                    double cost=costs[buyer.State];
                    if(double.IsInfinity(cost)||double.IsNaN(cost))continue;
                    double net=(buyer.Price-bulk*cost)*(rates==null?1:rates[buyer.Nation]);
                    if(net>=local)abroad+=buyer.Orders;
                }
                return abroad;
            }

            // Worker reads are restricted to destinations already resolved by
            // the serial scan, including the original path and FX computations.
            internal double ReadyPrice(int s,int g)=>best[s][g].Price;

            public double Price(int s,int g)
            {
                int key=s*width+g;
                var row=best[s]??=(buffers==null ? new (bool,double)[width] :
                    DemandBuffers.Rent(ref buffers.Best[s],width));
                if(row[g].Known)return row[g].Price;
                double value=prices[key];
                if(graph.Units.ClassAt(g)<=2)
                {
                    if(buyers[g].Items==null)buyers[g]=OrderingStates(wanted,g,buffers?.Buyers);
                    var active=buyers[g];
                    double bulk=graph.Units.BulkAt(g);
                    var costs=graph.Paths.CostsFrom(g,s);
                    var rates=Rates(nations[s]);
                    for(int i=0;i<active.Count;i++)
                    {
                        ref readonly var buyer=ref active.Items[i];
                        if(buyer.State==s)continue;
                        double cost=costs[buyer.State];
                        if(!(cost<double.PositiveInfinity))continue;
                        double net=(buyer.Price-bulk*cost)*(rates==null?1:rates[buyer.Nation]);
                        if(net>value)value=net;
                    }
                }
                row[g]=(true,value);
                return value;
            }
        }

        static double BestItemPrice(NativeWorld w,int s,Recipe.Flow item,PriceScan scan)
        {
            if(item.IsService || scan==null) return ItemPrice(w,s,item);
            return scan.Price(s,item.Index);
        }

        // Table metadata is immutable. State ownership, market prices,
        // output modifiers and queue totals still come from the current pass.
        internal sealed class ForecastFacts
        {
            internal readonly HashSet<string> Scalable=new HashSet<string>(StringComparer.Ordinal);
            internal readonly double[] Yield,IndustryWeight;
            internal readonly double?[] Price;
            internal ForecastFacts(GameTables tables)
            {
                var states=tables["states"];
                Yield=new double[states.Count];
                for(int s=0;s<Yield.Length;s++)
                    Yield[s]=Scalar.OptionalReal(states[s]["farmYield"])??Scalar.OptionalReal(states[s]["fertility"])??1;
                var goods=tables["goods"];
                Price=new double?[goods.Count];
                IndustryWeight=new double[goods.Count];
                for(int g=0;g<goods.Count;g++)
                {
                    var row=goods[g];
                    Price[g]=Scalar.OptionalReal(row["basePrice"]);
                    IndustryWeight[g]=IndustrialGoods.Contains(Scalar.Text(row["id"]))?4:Scalar.Text(row["category"])=="military"?1.5:0;
                }
                foreach(var row in tables.Rows("buildings"))
                {
                    string type=Scalar.Text(row["id"]);
                    if(Scales(type,Scalar.Text(row["group"])))Scalable.Add(type);
                }
            }
        }
        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<GameTables,ForecastFacts> FactsByTable=new();
        static ForecastFacts FactsFor(GameTables tables)=>FactsByTable.GetValue(tables,t=>new ForecastFacts(t));

        public sealed class ForecastBook
        {
            public readonly double[] Buy,Sell,Qb,Qs,Imp,Use,Industry,Foreign;
            public readonly Dictionary<int,double> LocalQueue = new Dictionary<int,double>();
            readonly Dictionary<(int,string),double> levels = new Dictionary<(int,string),double>();
            internal readonly ForecastFacts Facts;
            readonly int scaleLimit;
            readonly int[] nations;
            readonly int host;
            readonly List<(int State,string Type,double Size)> queued;
            public JArray Queued => queued==null?new JArray():new JArray(queued.Select(q=>new JObject {
                ["state"]=q.State,["type"]=q.Type,["size"]=q.Size
            }));
            readonly NativeWorld w;
            readonly Recipes recipes;
            readonly int ng;
            readonly double[] basis,marketPrices,servicePrices,outputModifiers,wages,openingFactor;
            readonly int professions,hands;

            // One scoring pass at a time per forecast book. Preserve the
            // first appearance of each good across outputs and inputs.
            internal readonly double[] Net;
            internal readonly int[] Active;
            readonly bool[] touched;
            internal int ActiveCount;
            internal readonly NativeWorld.NumericColumn Band,Wait;
            internal double Basis(int state,int g)=>basis?[state*ng+g]??BaseOf(w,state,g);
            internal double Expected(int cell)=>marketPrices[cell];
            internal bool CanScore(int state)=>nations[state]==host && wages!=null && basis!=null;
            internal void ResetFlows()
            {
                for(int i=0;i<ActiveCount;i++)
                {
                    int g=Active[i];
                    touched[g]=false;
                    Net[g]=0;
                }
                ActiveCount=0;
            }
            internal void Flow(int g,double amount)
            {
                if(!touched[g]){touched[g]=true;Active[ActiveCount++]=g;}
                Net[g]+=amount;
            }

            internal double Produced(int state,Recipe recipe,Recipe.Flow item)
            {
                double q=item.PerCapacity;
                if(!item.IsService) q*=outputModifiers?[state*ng+item.Index] ?? 1;
                if(recipe.YieldApplies) q*=Facts.Yield[state];
                return q;
            }

            internal double LocalPrice(int state,Recipe.Flow item) => item.IsService
                ? servicePrices?[state*(servicePrices.Length/nations.Length)+item.Index] ?? 1
                : marketPrices[state*ng+item.Index];

            internal double Pay(int state,int profession) => wages==null ? Wage(w,state,profession)
                : wages[state*professions+(profession<0?hands:profession)];

            public ForecastBook(NativeWorld world,int n,Recipes r,JArray pending=null)
                : this(world,n,r,pending,true) {}

            internal ForecastBook(NativeWorld world,int n,Recipes r,JArray pending,bool recordQueue,HostCells cells=null)
            {
                if(recordQueue)queued=new List<(int,string,double)>();
                w=world; recipes=r; host=n;
                var x=w.State; var t=NativeData.Tables(w.Data);
                nations=w.Column<int>(x["states"]["nation"]);
                scaleLimit=ScaleLimit(w,n);
                Facts=FactsFor(t);
                ng=Scalar.Integer(x["dims"]["nGoods"]);
                int nk=r.ServiceCount, count=ng+nk;
                Buy=new double[count]; Sell=new double[count]; Qb=new double[count]; Qs=new double[count];
                Imp=new double[count]; Use=new double[ng]; Industry=new double[ng];
                var shipped=new double[ng]; var m=x["markets"]; var f=x["flows"]; var sv=x["services"] as JObject;
                Net=new double[ng]; Active=new int[ng]; touched=new bool[ng];
                Band=new NativeWorld.NumericColumn(w,m["band"]);
                Wait=new NativeWorld.NumericColumn(w,m["useWait"]);
                basis=Col(w,m["base"]);
                marketPrices=Col(w,m["pe"]);
                servicePrices=Col(w,sv?["pe"]);
                outputModifiers=Col(w,x["mods"]?["output"]);
                wages=Col(w,x["labour"]?["wage"]);
                professions=t.Has("professions") ? t["professions"].Count : 1;
                hands=t.Has("professions") ? Math.Max(0,t["professions"].IndexOf("hands")) : 0;
                var use=Col(w,m["recurring"])??Col(w,m["localWanted"]); var industry=Col(w,m["buildingUse"]);
                var buy=Col(w,m["localWanted"])??Col(w,m["buyLocal"])??Col(w,m["demand"]);
                var made=Col(w,f["made"]); var from=Col(w,f["shippedOut"]); var to=Col(w,f["shippedIn"]);
                var demand=Col(w,sv?["demand"]); var supply=Col(w,sv?["supply"]);
                // HostCells retains the original ascending state order.
                int stateCount=cells?.States.Count??nations.Length;
                for(int j=0;j<stateCount;j++)
                {
                    int s=cells==null ? j : cells.States[j];
                    if(nations[s]!=n)continue;
                    for(int g=0;g<ng;g++)
                    {
                        int i=s*ng+g;
                        Use[g]+=use?[i]??0; Industry[g]+=industry?[i]??0;
                        Buy[g]+=buy[i]; Sell[g]+=made[i];
                        if(from==null) continue;
                        Buy[g]+=from[i]; Sell[g]+=to[i]; shipped[g]+=from[i]; Imp[g]+=to[i];
                    }
                    for(int k=0;k<nk;k++)
                    {
                        Buy[ng+k]+=demand?[s*nk+k]??0;
                        Sell[ng+k]+=supply?[s*nk+k]??0;
                    }
                }
                Foreign=ForeignNeed(w,n);
                for(int g=0;g<ng;g++)
                {
                    double both=Math.Min(shipped[g],Imp[g]);
                    Buy[g]-=both; Sell[g]-=both; Imp[g]-=both; Buy[g]+=Foreign[g];
                }
                int staple=Scalar.OptionalInteger(x["households"]?["staple"])??t["goods"].IndexOf("grain");
                foreach(var b in HostBuildings(w,n))
                {
                    int s=BuildingMetrics.StateOf(b);
                    string type=BuildingMetrics.KindOf(b);
                    if(!Yes(b["closed"]) && Scalar.OptionalInteger(b["into"])==null && !Yes(b["plot"]))
                        levels[(s,type)]=Levels(s,type)+(Scalar.OptionalReal(b["levels"])??Scalar.OptionalReal(b["capacity"])??0);
                    if(Yes(b["plot"]) && staple>=0 && WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Eaten)>0)
                        Sell[staple]=Math.Max(0,Sell[staple]-WeeklyAccount.Read(b["acct"],WeeklyAccount.Field.Eaten));
                }
                // Only Qb and Qs vary as projects are added to the queue.
                openingFactor=new double[count];
                for(int i=0;i<count;i++) openingFactor[i]=Price(Buy[i],Sell[i]);
                void Include(JToken q)
                {
                    int s=Scalar.Integer(q["state"]); string type=Scalar.Text(q["type"]);
                    var row=t.Find("buildings",type);
                    if(nations[s]==n && Scalar.OptionalReal(q["size"])>0 && row!=null && row["output"]?.Type!=JTokenType.String && type!="railway")
                        Add(s,type,Scalar.Real(q["size"]));
                }
                foreach(var q in SitesFor(world,n))
                    if(Live(q) && !(q["retool"] is JObject) && !Yes(q["retool"]) && !(Scalar.OptionalInteger(q["leg"])>=0)) Include(q);
                foreach(var q in CurrentSites(world)?.Queue(n) ?? ((x["fiscal"] as JObject)?["queue"] as JArray??new JArray()))
                    if(!(Scalar.OptionalInteger(q["leg"])>=0)) Include(q);
                if(pending!=null) foreach(var q in pending) Include(q);
            }

            public int Key(Recipe.Flow x)=>x.Index+(x.IsService?ng:0);
            public double Levels(int s,string type)=>levels.TryGetValue((s,type),out var value)?value:0;
            public double Mult(int s,string type,double size) => !Facts.Scalable.Contains(type) ? 1 :
                ScaleFactor(size,nations[s]==host ? scaleLimit : ScaleLimit(w,nations[s]));
            public double Marginal(int s,string type)
            {
                double l=Levels(s,type);
                return (l+1)*Mult(s,type,l+1)-l*Mult(s,type,l);
            }
            public void Add(int s,string type,double size)
            {
                var r=LevelRecipe(w,recipes,s,type);
                if(r==null || !(size>0)) return;
                double l=Levels(s,type), before=l*Mult(s,type,l);
                levels[(s,type)]=l+=size;
                double delta=l*Mult(s,type,l)-before;
                void Flow(int k,double buy,double sell)
                {
                    Qb[k]+=buy; Qs[k]+=sell;
                    if(k>=ng) return;
                    int i=s*ng+k;
                    LocalQueue.TryGetValue(i,out double prev);
                    LocalQueue[i]=prev+(sell-buy);
                }
                foreach(var x in r.Outputs) Flow(Key(x),0,Produced(s,r,x)*delta);
                foreach(var x in r.Inputs) Flow(Key(x),x.PerCapacity*delta,0);
                foreach(var x in r.Running) Flow(Key(x),x.PerCapacity*delta,0);
                queued?.Add((s,type,size));
            }

            static double Price(double b,double s) => 1+.75*(b>=s ?
                (s>0?Math.Min(1,b/s-1):b>0?1:0) : -(b>0?Math.Min(1,s/b-1):1));
            public double Factor(int k,double ob=0,double os=0) =>
                Price(Buy[k]+Qb[k]+ob,Sell[k]+Math.Max(0,Qs[k]+os-Imp[k]))/openingFactor[k];
            public double Quote(Recipe r,int s,int key,bool own,double run,double extra,double price)
            {
                double ob=0,os=0;
                if(own)
                {
                    foreach(var x in r.Outputs) if(Key(x)==key) os+=Produced(s,r,x)*run;
                    foreach(var x in r.Inputs) if(Key(x)==key) ob+=x.PerCapacity*run;
                    foreach(var x in r.Running) if(Key(x)==key) ob+=x.PerCapacity*run;
                    ob+=extra;
                }
                return Adjust(s,key,ob,os,price);
            }
            // The recipe mask proves this key occurs exactly once across
            // outputs, inputs and running costs. Preserve +0 and extra order.
            internal double SingleQuote(Recipe r,int s,int key,Recipe.Flow flow,bool output,double run,double extra,double price)
            {
                double ob=0,os=0;
                if(output)os+=Produced(s,r,flow)*run;
                else ob+=flow.PerCapacity*run;
                ob+=extra;
                return Adjust(s,key,ob,os,price);
            }
            double Adjust(int s,int key,double ob,double os,double price)
            {
                double result=price*Factor(key,ob,os);
                if(key>=ng) return result;
                double b=basis?[s*ng+key]??BaseOf(w,s,key);
                return Math.Min(1.75*b,Math.Max(.25*b,result));
            }
            // Each bisection step changes utilization, never the recipe.
            // Cache each matching quantity separately to retain summation order.
            internal readonly struct Offer
            {
                readonly ForecastBook book;
                readonly int key;
                internal readonly double Lower,Upper;
                readonly double price,first,buy,sell,queued,imports,opening;
                readonly Recipe recipe;
                readonly int state;
                readonly bool own,fast;
                internal Offer(ForecastBook book,Recipe r,int s,int g,bool withOwn,bool unique,double produced)
                {
                    this.book=book; key=g; recipe=r; state=s; own=withOwn;
                    int i=s*book.ng+g;
                    price=book.marketPrices[i];
                    double basisPrice=book.Basis(s,g);
                    Lower=.25*basisPrice; Upper=1.75*basisPrice;
                    // One Offer lives only for this output's bisection. Queue
                    // totals can change between bids, never between its probes.
                    buy=book.Buy[g]+book.Qb[g]; sell=book.Sell[g];
                    queued=book.Qs[g]; imports=book.Imp[g]; opening=book.openingFactor[g];
                    first=0; fast=true;
                    if(!withOwn) return;
                    if(unique){first=produced;return;}
                    int count=0;
                    foreach(var a in r.Outputs) if(book.Key(a)==g)
                    {
                        first=book.Produced(s,r,a);
                        if(++count>1) fast=false;
                    }
                    foreach(var a in r.Inputs) if(book.Key(a)==g) fast=false;
                    foreach(var a in r.Running) if(book.Key(a)==g) fast=false;
                }
                internal double Quote(double scale,double extra,double share)
                {
                    if(!fast) return book.GoodQuote(recipe,state,key,own,scale,extra,share);
                    double ob=own ? extra : 0, os=own ? first*(share*scale) : 0;
                    double factor=Price(buy+ob,sell+Math.Max(0,queued+os-imports))/opening;
                    return Math.Min(Upper,Math.Max(Lower,price*factor));
                }
            }

            public double GoodQuote(Recipe r,int s,int g,bool withOwn,double scale,double extra,double share=1) =>
                Quote(r,s,g,withOwn,share*scale,extra,marketPrices[s*ng+g]);
        }
    }
}
