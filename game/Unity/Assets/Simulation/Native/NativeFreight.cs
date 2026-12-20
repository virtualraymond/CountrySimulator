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
            // Every lot spoils before the first overseas sale changes the purse.
            foreach (var lot in lots)
            {
                int g=Scalar.Integer(lot["good"]), dst=Scalar.Integer(lot["dst"]);
                double q=Scalar.Real(lot["qty"]);
                if (!(rates[g]>0 && q>0)) continue;
                double loss=q*rates[g];
                NativeWorld.Put(lot,"qty",q-loss);
                int i=(dst<0 ? ~dst : dst)*G+g;
                if (dst<0)
                {
                    A(o["inbound"])[i]-=loss;
                    A(o["wkSpoil"])[i]+=loss;
                }
                else
                {
                    transit[i]-=loss;
                    A(s["flows"]["used"])[i]+=loss;
                    A(s["flows"]["spoiled"])[i]+=loss;
                }
            }
            var routes=new Dictionary<string,TradeRow>();
            foreach (var r in TradeRows.Get(w))
            {
                int weeks=r.SeedWeeks;
                r.Arrived = weeks>0 ? r.Seed ?? 0 : 0;
                if (weeks>0) r.SeedWeeks=weeks-1;
                routes[r.Key]=r;
            }
            var remaining=new List<JToken>(lots.Count);
            foreach (var lot in lots)
            {
                if (Scalar.Integer(lot["arrive"])>Scalar.Integer(s["week"])) { remaining.Add(lot); continue; }
                int g=Scalar.Integer(lot["good"]), dst=Scalar.Integer(lot["dst"]), n=Scalar.Integer(lot["nation"]);
                double q=Scalar.Real(lot["qty"]);
                if (q>0 && lot["route"]?.Type==JTokenType.String && routes.TryGetValue(Scalar.Text(lot["route"]),out var route))
                    route.Arrived = route.Arrived+q;
                if (dst<0)
                {
                    if (q>0) NativeTrade.SellTo(w,reasons,scratch,~dst,g,q,n);
                    continue;
                }
                int i=dst*G+g, t=n*S*G+i;
                transit[i]-=q;
                if (q<=0) continue;
                w.TradeValues(trade["held"])[t]+=q;
                A(s["stocks"]["qty"])[i]+=q;
                if (trade["landed"] is JObject landed) w.TradeValues(landed)[t]+=q;
            }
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
            readonly TradeRow[] rows;
            readonly Cells workspace;
            readonly int[] guarantees;
            readonly double[] landed,flows,waitingQty,orders;
            readonly RouteUnits.Route[] paths;
            readonly RouteUnits.Steps[] units;
            readonly double[] pipe,shelf,margin,basis,anchor,extra;
            readonly bool[] prior;
            readonly List<int> plan,solo;
            int[] order;
            double[] A(JToken marker) => w.Column<double>(marker);
            byte[] B(JToken marker) => w.Column<byte>(marker);
            static double D(JToken r,string key) => Scalar.OptionalReal(r[key])??0;
            static int I(JToken r,string key) => Scalar.Integer(r[key]);
            static bool Kept(TradeRow r) => r.Kept!=0;
            static bool Blocked(TradeRow r) => r.Blocked!=null;
            int Guarantee(TradeRow r) => r.Dst<0 ? -1 :
                Tariffs.GuaranteeOf(tables,(JArray)trade["overrides"],r.Dst,r.Good);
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
                foreach (string field in new[]{"tariffWeek","subsidyWeek","dutyImp","dutyExp"})
                    if (s["nations"][field] is JObject fieldMarker)
                    {
                        var col=w.Column(fieldMarker);
                        Array.Clear(col,0,col.Length);
                    }
                var used=A(legs["used"]);
                Array.Clear(used,0,used.Length);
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
                var queued=new Dictionary<string,double>();
                foreach (var lot in trade["lots"])
                    if (I(lot,"dst")>=0 && lot["route"]?.Type==JTokenType.String)
                    {
                        string key=Scalar.Text(lot["route"]);
                        queued.TryGetValue(key,out double value);
                        queued[key]=value+D(lot,"qty");
                    }
                for(int k=0;k<count;k++)
                {
                    var r=rows[k];
                    flows[k]=r.Flow; waitingQty[k]=r.Waiting;
                    if (rows[k].Dst>=0)
                    {
                        queued.TryGetValue(r.Key,out double value);
                        int i=rows[k].Dst*G+rows[k].Good;
                        pipe[i]=pipe[i]+value+waitingQty[k];
                    }
                }
            }

            void Quote(int k)
            {
                var r=rows[k];
                int dst=rows[k].Dst, g=rows[k].Good;
                var c=costs.Quote(rows[k].Nation,rows[k].Src,dst,paths[k],units[k]);
                NativeRoutes.StoreCosts(r,c,dst<0 ? NativeRoutes.Bid(w,~dst,g) : book.Expected[dst*G+g]);
                landed[k]=r.Landed;
            }

            public void Prepare()
            {
                for (int k=0;k<rows.Length;k++)
                {
                    var r=rows[k];
                    int src=rows[k].Src, dst=rows[k].Dst, g=rows[k].Good;
                    int from=costs.NationOfEnd(src), to=costs.NationOfEnd(dst);
                    r.Bought=0;
                    paths[k]=r.Path;
                    units[k]=graph.UnitsOf(paths[k],book.Steam,book.Free);
                    prior[k]=Blocked(r);
                    r.Blocked=Tariffs.BlockedBy(tables,(JArray)trade["overrides"],(JArray)trade["exceptions"],
                        B(legs["closed"]),from,to,src,g,units[k].Land);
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
                    if (!Kept(r)) continue;
                    margin[k]=dst<0 ? NativeRoutes.PlanBid(w,~dst,g)-landed[k] : r.Margin;
                    (Blocked(r) || guarantees[k]>=0 ? solo : plan).Add(k);
                }
                order=plan.OrderBy(k=>rows[k].Good).ThenByDescending(Rate).ToArray();
                Needs();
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
