using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeFreight
    {
        public static void Run(NativeWorld w, JArray reasons, JObject scratch)
        {
            foreach (var _ in Days(w,reasons,scratch)) { }
        }

        public static IEnumerable<string> Days(NativeWorld w, JArray reasons, JObject scratch)
        {
            using var routeScope = TradeRows.Open(w);
            bool end = new GameDate(Scalar.Integer(w.State["week"])).MonthEnd;
            NativeTrade.Expire(w,reasons,scratch);
            if (w.State["continent"]?["overseas"] is JObject) NativeTrade.Overseas(w,reasons,scratch);
            Land(w,reasons,scratch);
            scratch["inventory"] = NativeTraders.Inventory(w,true);
            var pricing=NativeRoutes.Book(w);
            NativeRoutes.Run(w,reasons,scratch,pricing);
            scratch.Remove("openingPacket");
            if (!end) yield return "routes";
            var p = new Planner(w,reasons,scratch,pricing,searched:true);
            if (end) yield return "shipments";
            p.Prepare();
            if (!end) yield return "needs";
            p.Book();
            if (end) NativeServices.MonthEnd(w,reasons,scratch);
        }

        public static void Dispatch(NativeWorld w,JArray reasons,JObject scratch) =>
            NativeDispatch.Run(w,reasons,scratch);

        internal static void Land(NativeWorld w,JArray reasons,JObject scratch)
        {
            using var routeScope = TradeRows.Open(w);
            var s=w.State;
            var trade=s["trade"];
            var lots=(JArray)trade["lots"];
            int G=Scalar.Integer(s["dims"]["nGoods"]), S=Scalar.Integer(s["dims"]["nStates"]);
            double[] A(JToken marker) => w.Column<double>(marker);
            var transit=A(s["stocks"]["inTransit"]);
            var cargo=w.Dispatched;
            var cells=w.RouteBuffers==null ? null : w.RouteBuffers.Freight??=new Planner.Cells();
            var routes=cells?.Arrivals??new Dictionary<string,TradeRow>();
            routes.Clear();
            bool delivering=lots.Count>0 || cargo?.Count>0;
            foreach (var r in TradeRows.Get(w))
            {
                int weeks=r.SeedWeeks;
                r.Arrived = weeks>0 ? r.Seed ?? 0 : 0;
                if (weeks>0) r.SeedWeeks=weeks-1;
                if(delivering)routes[r.Key]=r;
            }
            void Deliver(int g,int dst,int n,double q,string key)
            {
                if(q>0 && key!=null && routes.TryGetValue(key,out var route))
                    route.Arrived = route.Arrived+q;
                if (dst<0)
                {
                    if (q>0) NativeTrade.SellTo(w,reasons,scratch,~dst,g,q,n);
                    return;
                }
                int i=dst*G+g, t=n*S*G+i;
                transit[i]-=q;
                if (q<=0) return;
                w.TradeValues(trade["held"])[t]+=q;
                A(s["stocks"]["qty"])[i]+=q;
                if (trade["landed"] is JObject landed) w.TradeValues(landed)[t]+=q;
            }
            int week=Scalar.Integer(s["week"]);
            var remaining=new List<JToken>(lots.Count);
            foreach(var lot in lots)
            {
                if(Scalar.Integer(lot["arrive"])>week){remaining.Add(lot);continue;}
                Deliver(Scalar.Integer(lot["good"]),Scalar.Integer(lot["dst"]),Scalar.Integer(lot["nation"]),
                    Scalar.Real(lot["qty"]),lot["route"]?.Type==JTokenType.String ? Scalar.Text(lot["route"]) : null);
            }
            if(cargo!=null)
            {
                int keep=0;
                for(int k=0;k<cargo.Count;k++)
                {
                    var lot=cargo[k];
                    if(lot.Arrival>week) cargo[keep++]=lot;
                    else Deliver(lot.Good,lot.Destination,lot.Nation,lot.Quantity,lot.Route);
                }
                cargo.RemoveRange(keep,cargo.Count-keep);
            }
            routes.Clear();
            // Detach survivors before reinsertion so long voyages do not copy their lots each week.
            if(remaining.Count!=lots.Count)
            {
                lots.Clear();
                foreach(var lot in remaining) lots.Add(lot);
            }
        }

        internal sealed partial class Planner
        {
            readonly NativeWorld w;
            readonly JObject scratch;
            readonly JArray reasons;
            readonly GameTables tables;
            readonly RouteUnits graph;
            readonly RouteCosts.Book book;
            readonly RouteCosts costs;
            readonly JToken trade,legs,markets,inventory;
            readonly int G,S,N;
            readonly int searchStride,searchSlice;
            readonly TradeRow[] rows;
            readonly int activeCount;
            readonly Cells workspace;
            readonly int[] guarantees;
            readonly double[] landed,flows,waitingQty,orders;
            readonly RouteUnits.Route[] paths;
            readonly RouteUnits.Steps[] units;
            readonly double[] pipe,shelf,margin,basis;
            readonly bool[] prior;
            readonly List<int> plan,solo;
            int[] order,starts;
            double[] A(JToken marker) => w.Column<double>(marker);
            byte[] B(JToken marker) => w.Column<byte>(marker);
            static double D(JToken r,string key) => Scalar.OptionalReal(r[key])??0;
            static int I(JToken r,string key) => Scalar.Integer(r[key]);
            static bool Kept(TradeRow r) => r.Kept!=0;
            static bool Blocked(TradeRow r) => r.Blocked!=null;
            readonly Tariffs.Policy policy;
            int Guarantee(TradeRow r) => policy?.Guarantee(r.Dst,r.Good)??-1;
            double Rate(int k) => landed[k]>0 ? margin[k]/landed[k] : margin[k];

            public Planner(NativeWorld world,JArray log,JObject context,RouteCosts.Book pricing=null,bool searched=false)
            {
                w=world; scratch=context; reasons=log;
                tables=NativeData.Tables(w.Data);
                graph=RouteUnits.For(tables);
                book=pricing??NativeRoutes.Book(w);
                costs=new RouteCosts(tables,graph,book);
                var s=w.State;
                G=I(s["dims"],"nGoods"); S=I(s["dims"],"nStates"); N=I(s["dims"],"nNations");
                trade=s["trade"]; legs=s["legs"]; markets=s["markets"]; inventory=scratch["inventory"];
                // NativeRoutes.Run resets Kept for this destination slice.
                // Every retained row there has just received StoreCosts from
                // this very book. Other slices still carry last week's prices.
                if(searched && pricing!=null && w.LiveAccounts && Scalar.OptionalFlag(trade["network"])!=true)
                {
                    searchStride=Math.Max(1,Math.Min(4,(tables["states"].Count+15)/16));
                    searchSlice=((I(s,"week")%4)+4)%4;
                }
                foreach (string field in new[]{"tariffWeek","subsidyWeek","dutyImp","dutyExp"})
                    if (s["nations"][field] is JObject fieldMarker)
                    {
                        var col=w.Column(fieldMarker);
                        Array.Clear(col,0,col.Length);
                    }
                var used=A(legs["used"]);
                Array.Clear(used,0,used.Length);
                if((trade["overrides"] as JArray)?.Count>0 || (trade["exceptions"] as JArray)?.Count>0)
                    policy=new Tariffs.Policy(tables,trade["overrides"],trade["exceptions"]);
                var routes=TradeRows.Get(w);
                workspace=w.RouteBuffers==null ? new Cells() : w.RouteBuffers.Freight??=new Cells();
                workspace.Changes.Clear();
                var active=Cells.References(ref workspace.Active,routes.Count);
                flows=Cells.Buffer(ref workspace.Flows,routes.Count);
                waitingQty=Cells.Buffer(ref workspace.Waiting,routes.Count);
                int count=0;
                var bids=workspace.ExportBids;
                bids.Clear();
                foreach(TradeRow r in routes)
                {
                    if (!Kept(r) && r.Flow<=0 && r.Waiting<=0 && Guarantee(r)<0) continue;
                    flows[count]=r.Flow;
                    waitingQty[count]=r.Waiting;
                    active[count++]=r;
                    if(r.Dst<0 && Kept(r))
                    {
                        int key=(~r.Dst)*G+r.Good;
                        if(!bids.ContainsKey(key))bids.Add(key,NativeRoutes.PlanBid(w,~r.Dst,r.Good));
                    }
                }
                if(count!=routes.Count)
                {
                    Array.Clear(active,count,routes.Count-count);
                    routes.Clear();
                    for(int i=0;i<count;i++) routes.Add(active[i]);
                }
                rows=active;
                activeCount=count;
                plan=workspace.Plan; solo=workspace.Solo;
                plan.Clear();solo.Clear();
                guarantees=Cells.Buffer(ref workspace.Guarantees,count);
                landed=Cells.Buffer(ref workspace.Landed,count);
                orders=Cells.Buffer(ref workspace.Orders,count);
                paths=Cells.References(ref workspace.Paths,count);
                units=Cells.References(ref workspace.Units,count);
                margin=Cells.Reset(ref workspace.Margin,count);
                basis=Cells.Buffer(ref workspace.Basis,count);
                prior=Cells.Buffer(ref workspace.Prior,count);
                shelf=A(inventory["shelf"]); pipe=Cells.Reset(ref workspace.Pipe,shelf.Length);
                var queued=workspace.Queued;
                queued.Clear();
                foreach (var lot in trade["lots"])
                    if (I(lot,"dst")>=0 && lot["route"]?.Type==JTokenType.String)
                    {
                        string key=Scalar.Text(lot["route"]);
                        queued.TryGetValue(key,out double value);
                        queued[key]=value+D(lot,"qty");
                    }
                if(w.Dispatched!=null)foreach(var lot in w.Dispatched)
                    if(lot.Destination>=0 && lot.Route!=null)
                    {
                        queued.TryGetValue(lot.Route,out double value);
                        queued[lot.Route]=value+lot.Quantity;
                    }
            }

            double Quote(int k,int from,int to)
            {
                var r=rows[k];
                int dst=rows[k].Dst, g=rows[k].Good;
                var c=costs.QuoteFor(r.Nation,r.Src,dst,paths[k],units[k],from,to);
                NativeRoutes.StoreCosts(r,c,dst<0 ? NativeRoutes.Bid(w,~dst,g) : book.Expected[dst*G+g]);
                landed[k]=r.Landed;
                return c.Fx;
            }

            public void Prepare()
            {
                var closed=activeCount>0 ? B(legs["closed"]) : null;
                bool closures=closed!=null && Array.Exists(closed,value=>value!=0);
                var queued=workspace.Queued;
                var rates=Cells.Buffer(ref workspace.Rates,activeCount);
                var lanes=Cells.Buffer(ref workspace.Lanes,activeCount);
                var needs=Cells.Buffer(ref workspace.Needs,activeCount);
                // Each row owns its path cache. Prices and policy are read-only.
                // Build the funding lists in the original order after the join.
                void Price(int k)
                {
                    var r=rows[k];
                    int src=rows[k].Src, dst=rows[k].Dst, g=rows[k].Good;
                    // The orders buffer is unused until Targets. Resolve
                    // immutable lot totals here, then reduce in route order.
                    if(dst>=0)queued.TryGetValue(r.Key,out orders[k]);
                    int from=costs.NationOfEnd(src), to=costs.NationOfEnd(dst);
                    r.Bought=0;
                    paths[k]=r.Path;
                    units[k]=graph.UnitsOf(paths[k],book.Steam,book.Free);
                    prior[k]=Blocked(r);
                    r.Blocked=policy?.Block(from,to,src,g);
                    if(closures && r.Blocked==null)foreach(int l in units[k].Land)
                        if((uint)l<(uint)closed.Length && closed[l]!=0){r.Blocked="closed_leg";break;}
                    bool kept=Kept(r), blocked=Blocked(r);
                    double fx;
                    if(searchStride!=0 && dst>=0 && dst%searchStride==searchSlice && kept)
                    {
                        landed[k]=r.Landed;
                        fx=from==to ? 1 : Tariffs.FxRate(book.Par,from,to);
                    }
                    else fx=Quote(k,from,to);
                    double flow=flows[k], avg=r.Avg??flow;
                    r.Avg = avg+.25*((r.Shipped??flow)-avg);
                    r.Shipped=0;
                    r.FirstOrder = 0;
                    basis[k]=(dst<0 ? r.Avg52 : src<0 ? r.Arrived : r.Avg)??flow;
                    r.Conv = from==to ? 1+RouteCosts.MinimumMargin : fx*
                        ((1+r.Tariff-r.ImpSub)/(1-Tariffs.ExchangeFee)+RouteCosts.MinimumMargin-r.Subsidy+r.ExpTariff);
                    int guarantee=Guarantee(r);
                    r.Guaranteed=guarantees[k]=guarantee==from ? guarantee : -1;
                    lanes[k]=new Lane { Src=src*G+g,Dst=dst*G+g,Good=g,Nation=r.Nation,Kept=kept,Blocked=blocked };
                    if(kept)
                    {
                        // Needs visits exactly plan and solo. Initialize only these
                        // rows while each path is hot, before compacting cell IDs.
                        needs[k]=new ImportNeeds.Route { Base=basis[k],Previous=r.Anchor,
                            Landed=landed[k],Lag=dst<0 ? 0 : graph.LagOf(paths[k]) };
                        margin[k]=dst<0 ? workspace.ExportBids[(~dst)*G+g]-landed[k] : r.Margin;
                        if(!blocked && guarantees[k]<0)rates[k]=Rate(k);
                    }
                }
                int blocks=activeCount>=4096 ? Math.Min(16,Math.Max(1,Environment.ProcessorCount/2)) : 1;
                if(blocks>1)System.Threading.Tasks.Parallel.For(0,blocks,b=>{
                    int end=activeCount*(b+1)/blocks;
                    for(int k=activeCount*b/blocks;k<end;k++)Price(k);
                });
                else for(int k=0;k<activeCount;k++)Price(k);
                queued.Clear();
                var ends=starts=Cells.Reset(ref workspace.Starts,G+1);
                for(int k=0;k<activeCount;k++)
                {
                    ref var r=ref lanes[k];
                    if(r.Dst>=0)
                    {
                        int i=r.Dst;
                        pipe[i]=pipe[i]+orders[k]+waitingQty[k];
                    }
                    if(!r.Kept)continue;
                    if(r.Blocked || guarantees[k]>=0)solo.Add(k);
                    else { plan.Add(k); ends[r.Good]++; }
                }
                // Plan is populated in route order. Bucket by good, then use
                // that original index as the tie breaker for equal rates.
                order=Cells.Buffer(ref workspace.Order,plan.Count);
                ends[G]=plan.Count;
                for(int g=1;g<G;g++)ends[g]+=ends[g-1];
                for(int i=plan.Count-1;i>=0;i--)
                {
                    int k=plan[i];
                    order[--ends[lanes[k].Good]]=k;
                }
                // Save stable route order within each good before price sorting.
                var dense=Cells.Buffer(ref workspace.Sequence,plan.Count+solo.Count);
                Array.Copy(order,dense,plan.Count);
                solo.CopyTo(dense,plan.Count);
                var temp=Cells.Buffer(ref workspace.Sort,plan.Count);
                void Sort(int g)
                {
                    // Stable merge within a good. Equal rates retain route order.
                    int first=ends[g],last=ends[g+1];
                    var src=order; var dst=temp;
                    for(int width=1;width<last-first;width*=2)
                    {
                        for(int i=first;i<last;i+=2*width)
                        {
                            int mid=Math.Min(i+width,last),end=Math.Min(mid+width,last);
                            int a=i,b=mid;
                            for(int j=i;j<end;j++)
                                dst[j]=b==end || (a<mid && rates[src[a]].CompareTo(rates[src[b]])>=0)
                                    ? src[a++] : src[b++];
                        }
                        var swap=src;src=dst;dst=swap;
                    }
                    if(src!=order)Array.Copy(src,first,order,first,last-first);
                }
                EachGood(Sort);
                Needs();
            }

            void EachGood(Action<int> run)
            {
                if(plan.Count<4096 || Environment.ProcessorCount<4)
                {
                    for(int g=0;g<G;g++)run(g);
                    return;
                }
                System.Threading.Tasks.Parallel.For(0,G,
                    new System.Threading.Tasks.ParallelOptions { MaxDegreeOfParallelism=16 },run);
            }

            public void Book()
            {
                Targets();
                FlushReasons();
                Capacity();
                Orders();
                FlushReasons();
            }
        }
    }
}
