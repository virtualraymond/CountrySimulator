# NativeFreight.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeFreight.cs`
- JavaScript reference: `core/stages/freight.js`
- Model: claude-opus-5-5 (high effort); 7170 tokens in, 14686 out, about $0.32
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

All speedups below are estimates and have not been measured. They are listed from largest expected gain to smallest.

1. **Hot-path restructuring / data layout (`Prepare` sort).** The per-good merge sort now does three things:
   - It returns early if a good's bucket is already in order.
   - It insertion-sorts runs of 16 in place before merging, which removes the first four merge passes over `temp`.
   - It merges with tighter loops.
   
   The comparator is still `rates[x].CompareTo(rates[y])`, applied stably in descending order. That comparator is a total preorder, even with NaN and ±0. A stable sort under it has exactly one possible result, so the output order is the same as before. Expected: about 1.5–3x on the sort, and close to free when buckets are already ordered.
2. **Hoisting / data layout (`Land`, `Spoil`).** Previously every spoiling lot ran 2–3 chained string-keyed `JToken` lookups plus `w.Column` (`o["inbound"]`, `o["wkSpoil"]`, `s["flows"]["used"]`, `s["flows"]["spoiled"]`). These columns are now resolved lazily once and cached. They are still resolved on first use, so a missing `overseas` still throws at the same point. Expected: about 1.3–2x on the spoil pass.
3. **Hoisting (`Land`, `Deliver`).** The `trade["held"]` values and the `s["stocks"]["qty"]` column are cached lazily instead of being looked up per delivered lot. The `trade["landed"] is JObject` check still runs on every delivery. Its value array is reused only while the token reference stays the same. Expected: about 1.2–1.5x on the delivery pass.
4. **Allocations / repeated parsing (`Land`).**
   - The `remaining` list is only allocated, and the prefix copied, once the first lot is actually delivered. Weeks with no arrivals allocate nothing.
   - Each lot's `good`, already parsed in the spoil pass, is kept in a reusable thread-static buffer. This avoids a second lookup and parse for each arriving lot.
   - Exception order is unchanged: `arrive` is still parsed first, and `good` had already parsed successfully in the first pass.
   
   Expected: about 1.1–1.2x on `Land`, plus less GC pressure.
5. **Allocations (`Planner` constructor).** The `new[]{"tariffWeek",...}` array is now a single static readonly array. The final pipe loop reads the row once instead of re-indexing `rows[k]`. Expected gain is negligible to small.

## Risks

- **Changes 2 and 3.** These rely on two assumptions:
  - `w.Column`/`w.TradeValues` return the same backing array for the same marker.
  - `NativeTrade.SellTo` does not replace the `held` or `stocks.qty` markers.
  
  The original code already depends on the first assumption, because it caches `transit` across `SellTo` calls. If `SellTo` could swap those markers, results would differ.
- Everything else: none.

```csharp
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
        static readonly string[] FeeFields = {"tariffWeek","subsidyWeek","dutyImp","dutyExp"};

        [ThreadStatic] static int[] lotGoods;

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
            Land(w,reasons,scratch,new MarketGoods(NativeData.Tables(w.Data)).SpoilRates);
            scratch["inventory"] = NativeTraders.Inventory(w,true);
            NativeRoutes.Run(w,reasons,scratch);
            if (!end) yield return "routes";
            var p = new Planner(w,reasons,scratch);
            if (end) yield return "shipments";
            p.Prepare();
            if (!end) yield return "needs";
            p.Book();
            if (end) NativeServices.MonthEnd(w,reasons,scratch);
        }

        public static void Dispatch(NativeWorld w,JArray reasons,JObject scratch) =>
            NativeDispatch.Run(w,reasons,scratch);

        internal static void Land(NativeWorld w,JArray reasons,JObject scratch,double[] rates)
        {
            using var routeScope = TradeRows.Open(w);
            var s=w.State;
            var trade=s["trade"];
            var lots=(JArray)trade["lots"];
            int G=Scalar.Integer(s["dims"]["nGoods"]), S=Scalar.Integer(s["dims"]["nStates"]);
            var o=s["continent"]?["overseas"];
            double[] A(JToken marker) => w.Column<double>(marker);
            var transit=A(s["stocks"]["inTransit"]);
            // Lazily resolved columns; resolved at the same point the original first touched them.
            double[] inbound=null, wkSpoil=null, usedCol=null, spoiledCol=null;
            // Every lot spoils before the first overseas sale changes the purse.
            double Spoil(int g,int dst,double q)
            {
                double loss=q*rates[g];
                int i=(dst<0 ? ~dst : dst)*G+g;
                if (dst<0)
                {
                    (inbound??=A(o["inbound"]))[i]-=loss;
                    (wkSpoil??=A(o["wkSpoil"]))[i]+=loss;
                }
                else
                {
                    transit[i]-=loss;
                    (usedCol??=A(s["flows"]["used"]))[i]+=loss;
                    (spoiledCol??=A(s["flows"]["spoiled"]))[i]+=loss;
                }
                return q-loss;
            }
            int lotCount=lots.Count;
            var goods=lotGoods;
            if(goods==null || goods.Length<lotCount) lotGoods=goods=new int[Math.Max(lotCount,16)];
            {
                int idx=0;
                foreach(var lot in lots)
                {
                    int g=Scalar.Integer(lot["good"]);
                    goods[idx++]=g;
                    double q=Scalar.Real(lot["qty"]);
                    if(rates[g]>0 && q>0)NativeWorld.Put(lot,"qty",Spoil(g,Scalar.Integer(lot["dst"]),q));
                }
            }
            var cargo=w.Dispatched;
            if(cargo!=null)for(int k=0;k<cargo.Count;k++)
            {
                var lot=cargo[k];
                if(!(rates[lot.Good]>0 && lot.Quantity>0))continue;
                lot.Quantity=Spoil(lot.Good,lot.Destination,lot.Quantity);
                cargo[k]=lot;
            }
            var cells=w.RouteBuffers==null ? null : w.RouteBuffers.Freight??=new Planner.Cells();
            var routes=cells?.Arrivals??new Dictionary<string,TradeRow>();
            routes.Clear();
            bool delivering=lotCount>0 || cargo?.Count>0;
            foreach (var r in TradeRows.Get(w))
            {
                int weeks=r.SeedWeeks;
                r.Arrived = weeks>0 ? r.Seed ?? 0 : 0;
                if (weeks>0) r.SeedWeeks=weeks-1;
                if(delivering)routes[r.Key]=r;
            }
            double[] held=null, stockQty=null, landedValues=null;
            JToken landedToken=null;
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
                (held??=w.TradeValues(trade["held"]))[t]+=q;
                (stockQty??=A(s["stocks"]["qty"]))[i]+=q;
                if (trade["landed"] is JObject landed)
                {
                    if(!ReferenceEquals(landed,landedToken) || landedValues==null)
                    {
                        landedValues=w.TradeValues(landed);
                        landedToken=landed;
                    }
                    landedValues[t]+=q;
                }
            }
            int week=Scalar.Integer(s["week"]);
            List<JToken> remaining=null;
            {
                int idx=0;
                foreach(var lot in lots)
                {
                    int at=idx++;
                    if(Scalar.Integer(lot["arrive"])>week)
                    {
                        remaining?.Add(lot);
                        continue;
                    }
                    if(remaining==null)
                    {
                        remaining=new List<JToken>(lotCount);
                        for(int j=0;j<at;j++) remaining.Add(lots[j]);
                    }
                    Deliver(goods[at],Scalar.Integer(lot["dst"]),Scalar.Integer(lot["nation"]),
                        Scalar.Real(lot["qty"]),lot["route"]?.Type==JTokenType.String ? Scalar.Text(lot["route"]) : null);
                }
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
            if(remaining!=null)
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
            readonly TradeRow[] rows;
            readonly Cells workspace;
            readonly int[] guarantees;
            readonly double[] landed,flows,waitingQty,orders;
            readonly RouteUnits.Route[] paths;
            readonly RouteUnits.Steps[] units;
            readonly double[] pipe,shelf,margin,basis,anchor,extra;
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
            int Guarantee(TradeRow r) => policy.Guarantee(r.Dst,r.Good);
            double Rate(int k) => landed[k]>0 ? margin[k]/landed[k] : margin[k];

            const int SortRun=16;

            public Planner(NativeWorld world,JArray log,JObject context)
            {
                w=world; scratch=context; reasons=log;
                tables=NativeData.Tables(w.Data);
                graph=RouteUnits.For(tables);
                book=NativeRoutes.Book(w);
                costs=new RouteCosts(tables,graph,book);
                var s=w.State;
                G=I(s["dims"],"nGoods"); S=I(s["dims"],"nStates"); N=I(s["dims"],"nNations");
                trade=s["trade"]; legs=s["legs"]; markets=s["markets"]; inventory=scratch["inventory"];
                var nations=s["nations"];
                foreach (string field in FeeFields)
                    if (nations[field] is JObject fieldMarker)
                    {
                        var col=w.Column(fieldMarker);
                        Array.Clear(col,0,col.Length);
                    }
                var used=A(legs["used"]);
                Array.Clear(used,0,used.Length);
                policy=new Tariffs.Policy(tables,trade["overrides"],trade["exceptions"]);
                var routes=TradeRows.Get(w);
                var active=new TradeRow[routes.Count];
                int count=0;
                foreach(TradeRow r in routes)
                {
                    if (!Kept(r) && r.Flow<=0 && r.Waiting<=0 && Guarantee(r)<0) continue;
                    active[count++]=r;
                }
                if(count!=routes.Count)
                {
                    Array.Resize(ref active,count);
                    routes.Clear();
                    foreach(var r in active) routes.Add(r);
                }
                rows=active;
                workspace=w.RouteBuffers==null ? new Cells() : w.RouteBuffers.Freight??=new Cells();
                plan=workspace.Plan; solo=workspace.Solo;
                plan.Clear();solo.Clear();
                guarantees=Cells.Reset(ref workspace.Guarantees,count);
                landed=Cells.Reset(ref workspace.Landed,count);
                flows=Cells.Reset(ref workspace.Flows,count);
                waitingQty=Cells.Reset(ref workspace.Waiting,count);
                orders=Cells.Reset(ref workspace.Orders,count);
                paths=new RouteUnits.Route[count]; units=new RouteUnits.Steps[count];
                margin=Cells.Reset(ref workspace.Margin,count);
                basis=Cells.Reset(ref workspace.Basis,count);
                prior=Cells.Reset(ref workspace.Prior,count);
                anchor=Cells.Reset(ref workspace.Anchor,count);
                extra=Cells.Reset(ref workspace.Extra,count);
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
                for(int k=0;k<count;k++)
                {
                    var r=rows[k];
                    flows[k]=r.Flow; waitingQty[k]=r.Waiting;
                    int dst=r.Dst;
                    if (dst>=0)
                    {
                        queued.TryGetValue(r.Key,out double value);
                        int i=dst*G+r.Good;
                        pipe[i]=pipe[i]+value+waitingQty[k];
                    }
                }
                queued.Clear();
            }

            void Quote(int k)
            {
                var r=rows[k];
                int dst=r.Dst, g=r.Good;
                var c=costs.Quote(r.Nation,r.Src,dst,paths[k],units[k]);
                NativeRoutes.StoreCosts(r,c,dst<0 ? NativeRoutes.Bid(w,~dst,g) : book.Expected[dst*G+g]);
                landed[k]=r.Landed;
            }

            public void Prepare()
            {
                var closed=rows.Length>0 ? B(legs["closed"]) : null;
                // Each row owns its path cache. Prices and policy are read-only.
                // Build the funding lists in the original order after the join.
                void Price(int k)
                {
                    var r=rows[k];
                    int src=r.Src, dst=r.Dst, g=r.Good;
                    int from=costs.NationOfEnd(src), to=costs.NationOfEnd(dst);
                    r.Bought=0;
                    paths[k]=r.Path;
                    units[k]=graph.UnitsOf(paths[k],book.Steam,book.Free);
                    prior[k]=Blocked(r);
                    r.Blocked=policy.Block(from,to,src,g);
                    if(r.Blocked==null)foreach(int l in units[k].Land)
                        if((uint)l<(uint)closed.Length && closed[l]!=0){r.Blocked="closed_leg";break;}
                    Quote(k);
                    double flow=flows[k], avg=r.Avg??flow;
                    r.Avg = avg+.25*((r.Shipped??flow)-avg);
                    r.Shipped=0;
                    r.FirstOrder = 0;
                    basis[k]=(dst<0 ? r.Avg52 : src<0 ? r.Arrived : r.Avg)??flow;
                    r.Conv = from==to ? 1+RouteCosts.MinimumMargin : Tariffs.FxRate(book.Par,from,to)*
                        ((1+r.Tariff-r.ImpSub)/(1-Tariffs.ExchangeFee)+RouteCosts.MinimumMargin-r.Subsidy+r.ExpTariff);
                    int guarantee=Guarantee(r);
                    r.Guaranteed=guarantees[k]=guarantee==from ? guarantee : -1;
                    if(Kept(r))margin[k]=dst<0 ? NativeRoutes.PlanBid(w,~dst,g)-landed[k] : r.Margin;
                }
                int blocks=rows.Length>=4096 ? Math.Min(6,Math.Max(1,Environment.ProcessorCount/2)) : 1;
                if(blocks>1)System.Threading.Tasks.Parallel.For(0,blocks,b=>{
                    int end=rows.Length*(b+1)/blocks;
                    for(int k=rows.Length*b/blocks;k<end;k++)Price(k);
                });
                else for(int k=0;k<rows.Length;k++)Price(k);
                for(int k=0;k<rows.Length;k++)
                {
                    var r=rows[k];
                    if(Kept(r))(Blocked(r) || guarantees[k]>=0 ? solo : plan).Add(k);
                }
                // Plan is populated in route order. Bucket by good, then use
                // that original index as the tie breaker for equal rates.
                int planCount=plan.Count;
                order=new int[planCount];
                var ends=starts=new int[G+1];
                ends[G]=planCount;
                var rates=Cells.Reset(ref workspace.Rates,rows.Length);
                for(int i=0;i<planCount;i++) { int k=plan[i]; ends[rows[k].Good]++; rates[k]=Rate(k); }
                for(int g=1;g<G;g++)ends[g]+=ends[g-1];
                var ord=order;
                for(int i=planCount-1;i>=0;i--)
                {
                    int k=plan[i];
                    ord[--ends[rows[k].Good]]=k;
                }
                var temp=Cells.Reset(ref workspace.Sort,ord.Length);
                void Sort(int g)
                {
                    // Stable descending sort within a good. Equal rates retain route order.
                    // CompareTo is a total preorder, so any stable sort yields the identical order.
                    int first=ends[g],last=ends[g+1];
                    int n=last-first;
                    if(n<2) return;
                    bool sorted=true;
                    for(int i=first+1;i<last;i++)
                        if(rates[ord[i-1]].CompareTo(rates[ord[i]])<0){sorted=false;break;}
                    if(sorted) return;
                    // Stable insertion sort of fixed runs.
                    for(int runStart=first;runStart<last;runStart+=SortRun)
                    {
                        int runEnd=Math.Min(runStart+SortRun,last);
                        for(int j=runStart+1;j<runEnd;j++)
                        {
                            int key=ord[j];
                            double rk=rates[key];
                            int p=j-1;
                            while(p>=runStart && rates[ord[p]].CompareTo(rk)<0)
                            {
                                ord[p+1]=ord[p];
                                p--;
                            }
                            ord[p+1]=key;
                        }
                    }
                    if(n<=SortRun) return;
                    var src=ord; var dst=temp;
                    for(int width=SortRun;width<n;width*=2)
                    {
                        for(int i=first;i<last;i+=2*width)
                        {
                            int mid=Math.Min(i+width,last),end=Math.Min(mid+width,last);
                            int a=i,b=mid,j=i;
                            if(mid>=end)
                            {
                                Array.Copy(src,i,dst,i,end-i);
                                continue;
                            }
                            while(a<mid && b<end)
                            {
                                int sa=src[a], sb=src[b];
                                if(rates[sa].CompareTo(rates[sb])>=0){dst[j++]=sa;a++;}
                                else{dst[j++]=sb;b++;}
                            }
                            if(a<mid) Array.Copy(src,a,dst,j,mid-a);
                            else if(b<end) Array.Copy(src,b,dst,j,end-b);
                        }
                        var swap=src;src=dst;dst=swap;
                    }
                    if(src!=ord)Array.Copy(src,first,ord,first,n);
                }
                EachGood(Sort);
                Needs();
            }

            void EachGood(Action<int> run)
            {
                if(order.Length<4096 || Environment.ProcessorCount<4)
                {
                    for(int g=0;g<G;g++)run(g);
                    return;
                }
                System.Threading.Tasks.Parallel.For(0,G,
                    new System.Threading.Tasks.ParallelOptions { MaxDegreeOfParallelism=6 },run);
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
```