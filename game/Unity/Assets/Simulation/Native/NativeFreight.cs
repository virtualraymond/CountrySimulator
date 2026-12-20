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
            bool end = new GameDate((int)w.State["week"]).MonthEnd;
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
            var s=w.State;
            var trade=s["trade"];
            var lots=(JArray)trade["lots"];
            int G=(int)s["dims"]["nGoods"], S=(int)s["dims"]["nStates"];
            var o=s["continent"]?["overseas"];
            double[] A(JToken marker) => w.Column<double>(marker);
            var transit=A(s["stocks"]["inTransit"]);
            // Every lot spoils before the first overseas sale changes the purse.
            foreach (var lot in lots)
            {
                int g=(int)lot["good"], dst=(int)lot["dst"];
                double q=(double)lot["qty"];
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
            var routes=new Dictionary<string,JToken>();
            foreach (var r in trade["routes"])
            {
                int weeks=(int?)r["seedWeeks"]??0;
                NativeWorld.Put(r,"arrived",weeks>0 ? (double)r["seed"] : 0);
                if (weeks>0) r["seedWeeks"]=weeks-1;
                routes[(string)r["key"]]=r;
            }
            var remaining=new List<JToken>(lots.Count);
            foreach (var lot in lots)
            {
                if ((int)lot["arrive"]>(int)s["week"]) { remaining.Add(lot); continue; }
                int g=(int)lot["good"], dst=(int)lot["dst"], n=(int)lot["nation"];
                double q=(double)lot["qty"];
                if (q>0 && lot["route"]?.Type==JTokenType.String && routes.TryGetValue((string)lot["route"],out var route))
                    NativeWorld.Put(route,"arrived",(double)route["arrived"]+q);
                if (dst<0)
                {
                    if (q>0) NativeTrade.SellTo(w,reasons,scratch,~dst,g,q,n);
                    continue;
                }
                int i=dst*G+g, t=n*S*G+i;
                transit[i]-=q;
                if (q<=0) continue;
                A(trade["held"])[t]+=q;
                A(s["stocks"]["qty"])[i]+=q;
                if (trade["landed"] is JObject landed) A(landed)[t]+=q;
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
            readonly JObject[] rows;
            readonly int[] nations,sources,destinations,goods,guarantees;
            readonly double[] landed,flows,waitingQty,orders;
            readonly RouteUnits.Route[] paths;
            readonly RouteUnits.Steps[] units;
            readonly double[] pipe,shelf,margin,basis,anchor,extra;
            readonly bool[] prior;
            readonly List<int> plan=new List<int>(), solo=new List<int>();
            int[] order;
            double[] A(JToken marker) => w.Column<double>(marker);
            byte[] B(JToken marker) => w.Column<byte>(marker);
            static double D(JToken r,string key) => (double?)r[key]??0;
            static int I(JToken r,string key) => (int)r[key];
            static bool Kept(JToken r) => (bool?)r["kept"]??false;
            static bool Blocked(JToken r) => (string)r["blocked"]!=null;
            int Guarantee(JToken r) => I(r,"dst")<0 ? -1 :
                Tariffs.GuaranteeOf(tables,(JArray)trade["overrides"],I(r,"dst"),I(r,"good"));
            double Rate(int k) => landed[k]>0 ? margin[k]/landed[k] : margin[k];

            public Planner(NativeWorld world,JArray log,JObject context)
            {
                w=world; scratch=context; reasons=log;
                tables=NativeData.Tables(w.Data);
                graph=new RouteUnits(tables);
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
                var routes=(JArray)trade["routes"];
                var active=new JObject[routes.Count];
                int count=0;
                foreach(JObject r in routes)
                {
                    if (!Kept(r) && D(r,"flow")<=0 && D(r,"waiting")<=0 && Guarantee(r)<0) continue;
                    active[count++]=r;
                }
                if(count!=routes.Count)
                {
                    Array.Resize(ref active,count);
                    routes.Clear();
                    foreach(var r in active) routes.Add(r);
                }
                rows=active;
                nations=new int[count]; sources=new int[count]; destinations=new int[count];
                goods=new int[count]; guarantees=new int[count];
                landed=new double[count]; flows=new double[count]; waitingQty=new double[count]; orders=new double[count];
                paths=new RouteUnits.Route[count]; units=new RouteUnits.Steps[count];
                margin=new double[count]; basis=new double[count]; prior=new bool[count];
                anchor=new double[count]; extra=new double[count];
                shelf=A(inventory["shelf"]); pipe=new double[shelf.Length];
                var queued=new Dictionary<string,double>();
                foreach (var lot in trade["lots"])
                    if (I(lot,"dst")>=0 && lot["route"]?.Type==JTokenType.String)
                    {
                        string key=(string)lot["route"];
                        queued.TryGetValue(key,out double value);
                        queued[key]=value+D(lot,"qty");
                    }
                for(int k=0;k<count;k++)
                {
                    var r=rows[k];
                    nations[k]=I(r,"nation"); sources[k]=I(r,"src");
                    destinations[k]=I(r,"dst"); goods[k]=I(r,"good");
                    flows[k]=D(r,"flow"); waitingQty[k]=D(r,"waiting");
                    if (destinations[k]>=0)
                    {
                        queued.TryGetValue((string)r["key"],out double value);
                        int i=destinations[k]*G+goods[k];
                        pipe[i]=pipe[i]+value+waitingQty[k];
                    }
                }
            }

            void Quote(int k)
            {
                var r=rows[k];
                int dst=destinations[k], g=goods[k];
                var c=costs.Quote(nations[k],sources[k],dst,paths[k],units[k]);
                NativeRoutes.StoreCosts(r,c,dst<0 ? NativeRoutes.Bid(w,~dst,g) : book.Expected[dst*G+g]);
                landed[k]=D(r,"landed");
            }

            public void Prepare()
            {
                for (int k=0;k<rows.Length;k++)
                {
                    var r=rows[k];
                    int src=sources[k], dst=destinations[k], g=goods[k];
                    int from=costs.NationOfEnd(src), to=costs.NationOfEnd(dst);
                    r["bought"]=0;
                    paths[k]=NativeRoutes.Path(w,r);
                    units[k]=graph.UnitsOf(paths[k],book.Steam,book.Free);
                    prior[k]=Blocked(r);
                    r["blocked"]=Tariffs.BlockedBy(tables,(JArray)trade["overrides"],(JArray)trade["exceptions"],
                        B(legs["closed"]),from,to,src,g,units[k].Land);
                    Quote(k);
                    double flow=flows[k], avg=(double?)r["avg"]??flow;
                    NativeWorld.Put(r,"avg",avg+.25*(((double?)r["shipped"]??flow)-avg));
                    r["shipped"]=0;
                    NativeWorld.Put(r,"firstOrder",0);
                    basis[k]=(double?)r[dst<0 ? "avg52" : src<0 ? "arrived" : "avg"]??flow;
                    NativeWorld.Put(r,"conv",from==to ? 1+RouteCosts.MinimumMargin : Tariffs.FxRate(book.Par,from,to)*
                        ((1+D(r,"tariff")-D(r,"impSub"))/(1-Tariffs.ExchangeFee)+RouteCosts.MinimumMargin-D(r,"subsidy")+D(r,"expTariff")));
                    int guarantee=Guarantee(r);
                    r["guaranteed"]=guarantees[k]=guarantee==from ? guarantee : -1;
                    if (!Kept(r)) continue;
                    margin[k]=dst<0 ? NativeRoutes.PlanBid(w,~dst,g)-landed[k] : D(r,"margin");
                    (Blocked(r) || guarantees[k]>=0 ? solo : plan).Add(k);
                }
                order=plan.OrderBy(k=>goods[k]).ThenByDescending(Rate).ToArray();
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
