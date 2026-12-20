# NativeFreight.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeFreight.cs`
- JavaScript reference: `core/trade/traders.js`
- Model: claude-opus-5-5 (high effort); 73296 tokens in, 22067 out, about $0.73
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

1. **Changes** (largest expected gain first; all speedups are unmeasured estimates)

1. **Arrival key index built only when needed** (algorithmic / allocations). `Land` used to hash every trade row key into `Arrivals` whenever any lot or cargo existed. Now the reset pass only snapshots row references into a pooled list. The dictionary is filled the first time a keyed, positive delivery actually needs a lookup, in the same row order, so last-wins on duplicates is kept. Null keys still throw `ArgumentNullException("key")` at the same point in the reset loop. Expected: about 1.5–3x on the row pass in weeks where nothing with a route lands, and the same cost otherwise.

2. **Hoisted per-lot column and marker lookups** (hot-path restructuring / data layout). Before, each spoiled lot did 2–3 JToken property lookups plus 2 `w.Column` lookups, and each landed lot did 3 more lookups plus a `trade["landed"]` check.
   - These are now fetched once, lazily, at the first point the original code would touch them, so first-time error order is unchanged.
   - The delivery-side cache (stock qty, held and landed markers) is dropped after every `NativeTrade.SellTo` call. Nothing is cached across code that could swap columns.
   - Expected: about 2–4x on the spoil and arrive loops for large lot counts.

3. **Pooled buffers for surviving lots and row snapshots** (allocations). The `[ThreadStatic]` lists are taken out of their slot while in use, so a re-entrant call still gets its own list. They are cleared before being returned, so no tokens are retained. Expected: removes one or two list allocations per week; about 1.1x on `Land`.

4. **Insertion-sorted runs of 24 before the stable merge** (hot path). The per-good bottom-up merge used to start at width 1. It now insertion-sorts runs of 24 first, which removes about 4–5 ping-pong passes. `CompareTo(...)>=0` is replaced by the equivalent inline test `a>=b || IsNaN(b)`. Both sorts are stable and the double comparison is a total preorder, so the output order is identical. Expected: about 1.3–2x on the sort phase of `Prepare`.

5. **Small allocation and lookup trims** (allocations / hot path). The nation-field name array is now static instead of built per `Planner`. `lot["route"]` is read once instead of twice, with argument evaluation order kept. The spoil loop over the `JArray` uses an index loop (no enumerator). Expected: under 1.05x.

**Not changed:**
- **`MarketGoods.SpoilRates`:** this is still rebuilt every week. Caching it per tables object needs knowledge of `MarketGoods` from another file.
- **`TradeValues` results:** these are not cached either, because their return type is not visible here. Only the `JToken`/`JObject` markers passed to `TradeValues` are cached.

2. **Risks**
- Delivery-side caching assumes `w.Column<double>(marker)` returns the same array for the same marker when nothing else has run in between. The cache is cleared after each `SellTo`, which is the only external call inside the loop. The original code already relied on this assumption for `transit`.
- Otherwise none. All results, operation order and floating-point expressions are unchanged.

3. **Optimised file**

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
        // Reusable scratch lists for Land. Taken out of the slot while in use, so a re-entrant call gets its own.
        [ThreadStatic] static List<JToken> landLotBuffer;
        [ThreadStatic] static List<TradeRow> landRowBuffer;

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
            // Columns touched by spoilage, fetched on first use (same order as before).
            double[] inbound=null, wkSpoil=null, used=null, spoiled=null;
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
                    (used??=A(s["flows"]["used"]))[i]+=loss;
                    (spoiled??=A(s["flows"]["spoiled"]))[i]+=loss;
                }
                return q-loss;
            }
            for(int k=0;k<lots.Count;k++)
            {
                var lot=lots[k];
                int g=Scalar.Integer(lot["good"]);
                double q=Scalar.Real(lot["qty"]);
                if(rates[g]>0 && q>0)NativeWorld.Put(lot,"qty",Spoil(g,Scalar.Integer(lot["dst"]),q));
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
            Dictionary<string,TradeRow> routes=cells?.Arrivals;
            routes?.Clear();
            bool delivering=lots.Count>0 || cargo?.Count>0;
            List<TradeRow> rowList=null;
            if(delivering)
            {
                rowList=landRowBuffer??new List<TradeRow>();
                landRowBuffer=null;
                rowList.Clear();
            }
            foreach (var r in TradeRows.Get(w))
            {
                int weeks=r.SeedWeeks;
                r.Arrived = weeks>0 ? r.Seed ?? 0 : 0;
                if (weeks>0) r.SeedWeeks=weeks-1;
                if(delivering)
                {
                    // Same failure point as the eager dictionary insert.
                    if(r.Key==null) throw new ArgumentNullException("key");
                    rowList.Add(r);
                }
            }
            bool indexed=false;
            // Delivery-side markers, cached until an overseas sale could change the world.
            double[] stockQty=null;
            JToken heldMarker=null;
            JObject landedMarker=null;
            bool landedKnown=false;
            void Deliver(int g,int dst,int n,double q,string key)
            {
                if(q>0 && key!=null)
                {
                    if(!indexed)
                    {
                        indexed=true;
                        routes??=new Dictionary<string,TradeRow>();
                        for(int j=0;j<rowList.Count;j++)
                        {
                            var row=rowList[j];
                            routes[row.Key]=row;
                        }
                    }
                    if(routes.TryGetValue(key,out var route))
                        route.Arrived = route.Arrived+q;
                }
                if (dst<0)
                {
                    if (q>0)
                    {
                        NativeTrade.SellTo(w,reasons,scratch,~dst,g,q,n);
                        stockQty=null; heldMarker=null; landedMarker=null; landedKnown=false;
                    }
                    return;
                }
                int i=dst*G+g, t=n*S*G+i;
                transit[i]-=q;
                if (q<=0) return;
                w.TradeValues(heldMarker??=trade["held"])[t]+=q;
                (stockQty??=A(s["stocks"]["qty"]))[i]+=q;
                if(!landedKnown)
                {
                    landedKnown=true;
                    landedMarker=trade["landed"] as JObject;
                }
                if (landedMarker!=null) w.TradeValues(landedMarker)[t]+=q;
            }
            int week=Scalar.Integer(s["week"]);
            var remaining=landLotBuffer??new List<JToken>(lots.Count);
            landLotBuffer=null;
            remaining.Clear();
            foreach(var lot in lots)
            {
                if(Scalar.Integer(lot["arrive"])>week){remaining.Add(lot);continue;}
                int good=Scalar.Integer(lot["good"]);
                int dst=Scalar.Integer(lot["dst"]);
                int nation=Scalar.Integer(lot["nation"]);
                double qty=Scalar.Real(lot["qty"]);
                var routeToken=lot["route"];
                Deliver(good,dst,nation,qty,routeToken?.Type==JTokenType.String ? Scalar.Text(routeToken) : null);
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
            routes?.Clear();
            // Detach survivors before reinsertion so long voyages do not copy their lots each week.
            if(remaining.Count!=lots.Count)
            {
                lots.Clear();
                for(int k=0;k<remaining.Count;k++) lots.Add(remaining[k]);
            }
            remaining.Clear();
            landLotBuffer=remaining;
            if(rowList!=null)
            {
                rowList.Clear();
                landRowBuffer=rowList;
            }
        }

        internal sealed partial class Planner
        {
            static readonly string[] ClearedNationFields={"tariffWeek","subsidyWeek","dutyImp","dutyExp"};
            const int SortRun=24;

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
                foreach (string field in ClearedNationFields)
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
                {
                    if (I(lot,"dst")<0) continue;
                    var routeToken=lot["route"];
                    if (routeToken?.Type==JTokenType.String)
                    {
                        string key=Scalar.Text(routeToken);
                        queued.TryGetValue(key,out double value);
                        queued[key]=value+D(lot,"qty");
                    }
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
                    if (r.Dst>=0)
                    {
                        queued.TryGetValue(r.Key,out double value);
                        int i=r.Dst*G+r.Good;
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
                order=new int[plan.Count];
                var ends=starts=new int[G+1];
                ends[G]=plan.Count;
                var rates=Cells.Reset(ref workspace.Rates,rows.Length);
                for(int i=0;i<plan.Count;i++) { int k=plan[i]; ends[rows[k].Good]++; rates[k]=Rate(k); }
                for(int g=1;g<G;g++)ends[g]+=ends[g-1];
                for(int i=plan.Count-1;i>=0;i--)
                {
                    int k=plan[i];
                    order[--ends[rows[k].Good]]=k;
                }
                var temp=Cells.Reset(ref workspace.Sort,order.Length);
                void Sort(int g)
                {
                    // Stable sort within a good, descending rate. Equal rates retain route order.
                    // Ordering is that of double.CompareTo (NaN lowest), written inline:
                    // a stays before b iff rate[a]>=rate[b] || IsNaN(rate[b]).
                    int first=ends[g],last=ends[g+1];
                    int n=last-first;
                    if(n<2)return;
                    var ord=order;
                    // Stable insertion sort on fixed runs.
                    for(int i=first;i<last;i+=SortRun)
                    {
                        int e=Math.Min(i+SortRun,last);
                        for(int j=i+1;j<e;j++)
                        {
                            int key=ord[j];
                            double rk=rates[key];
                            int p=j-1;
                            if(!double.IsNaN(rk))
                                while(p>=i && !(rates[ord[p]]>=rk)) { ord[p+1]=ord[p]; p--; }
                            ord[p+1]=key;
                        }
                    }
                    if(n<=SortRun)return;
                    var src=ord; var dst=temp;
                    for(int width=SortRun;width<n;width*=2)
                    {
                        for(int i=first;i<last;i+=2*width)
                        {
                            int mid=Math.Min(i+width,last),end=Math.Min(mid+width,last);
                            int a=i,b=mid;
                            for(int j=i;j<end;j++)
                            {
                                bool takeA;
                                if(b==end) takeA=true;
                                else if(a>=mid) takeA=false;
                                else
                                {
                                    double rb=rates[src[b]];
                                    takeA=rates[src[a]]>=rb || double.IsNaN(rb);
                                }
                                dst[j]=takeA ? src[a++] : src[b++];
                            }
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