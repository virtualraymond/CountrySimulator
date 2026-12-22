using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class NativeDispatch
    {
        const int Gold = -1, Treasury = 4, Trader = 5, Region = 7;
        const int FoodGuarantee = 11, BudgetLines = 18;
        const double CarrierShare = .5, HeldEma = .25;

        static double[] Ensure(NativeWorld w, JObject obj, string key, int count)
        {
            if (obj[key] is JObject marker && w.Column(marker) is double[] values && values.Length == count)
                return values;
            var fresh = new double[count];
            obj[key] = w.AddColumn(fresh);
            return fresh;
        }

        internal struct Delivery
        {
            internal double Quantity,Wait;
            internal int Held,RailLeg,RailSeller,Lag;
        }

        // Keep the global minimum separate from the first addressable
        // minimum: a short path can have trailing, unaddressable fills.
        static Delivery Measure(TradeRow row,RouteUnits graph,bool precomputeLag)
        {
            var result=new Delivery { Held=-1 };
            double basis=row.Src<0 ? row.Order : Math.Max(0,row.Waiting-row.Unpaid);
            if(!(basis>0))return result;
            var path=row.Path;
            double fill=1,worst=1;
            int selected=-1,book=0;
            for(int group=0;group<3;group++)
            {
                var values=group==0 ? row.Fill : group==1 ? row.FillRoad : row.FillRail2;
                if(values==null)continue;
                for(int i=0;i<values.Length;i++)
                {
                    double f=values[i];
                    if(f<fill)fill=f;
                    if(!(f<worst))continue;
                    if(i>=path.Legs.Length && (group!=0 || path.Sea==null))continue;
                    worst=f;
                    selected=i;
                    book=group;
                }
            }
            // The planner has set the goods that found no carrier this week.
            if(fill<1)row.FreightWait+=result.Wait=basis*(1-fill);
            row.Carry=null;
            if(fill>0)
            {
                result.Quantity=basis*fill;
                // Positive fills dispatch even if the product underflows.
                // Zero means no dispatch, -1 leaves the lag for a serial caller.
                result.Lag=precomputeLag ? graph.LagOf(path) : -1;
            }
            if(selected<0)return result;
            if(selected>=path.Legs.Length)
            {
                result.Held=path.Sea.Port*4+2;
                return result;
            }
            int state=graph.LegStart(path,selected);
            var modes=path.LegMode??path.Modes;
            int mode=book==2 ? RouteUnits.Rail :
                book==1 || selected>=modes.Length ? RouteUnits.Road : modes[selected];
            if(mode==RouteUnits.Rail)
            {
                result.RailLeg=path.Legs[selected];
                result.RailSeller=book==2 ? 2 : 1;
            }
            int slot=mode==RouteUnits.Rail ? 1 : mode==RouteUnits.Coast || mode==RouteUnits.Sea ? 2 : 0;
            result.Held=state*4+slot;
            return result;
        }

        // Resolve rail ownership on the caller thread. A missing second
        // seller retains LegStart even on a reverse route.
        static int RailSlot(Delivery delivery,RouteUnits graph,RouteCosts.Book book)
        {
            int l=delivery.RailLeg;
            if(book.LegacyRail?[l]>0 || !(book.RailCapacity?[l]>0))return delivery.Held;
            var leg=graph.GetLeg(l);
            double a=book.RailWeight[2*l],b=book.RailWeight[2*l+1];
            if(delivery.RailSeller==2)
                return a>0 && b>0 ? (b>a ? leg.From : leg.To)*4+1 : delivery.Held;
            return (b>0 && (!(a>0) || b>a) ? leg.To : leg.From)*4+1;
        }

        static Delivery[] Prepare(TradeRows rows,RouteUnits graph,NativeFreight.Planner.Cells cells)
        {
            int count=rows.Count;
            var results=NativeFreight.Planner.Cells.Buffer(ref cells.Deliveries,count);
            int blocks=Math.Min(16,Math.Max(1,Environment.ProcessorCount/2));
            System.Threading.Tasks.Parallel.For(0,blocks,block=>
            {
                int end=count*(block+1)/blocks;
                for(int k=count*block/blocks;k<end;k++)
                    results[k]=Measure(rows[k],graph,true);
            });
            return results;
        }

        static void FoldHeld(NativeWorld w, JObject legs, double[] week, int states, string[] services)
        {
            var held = Ensure(w, legs, "held", week.Length);
            var points = Ensure(w, legs, "shortPts", states * 3);
            for (int i = 0; i < week.Length; i++) held[i] += HeldEma * (week[i] - held[i]);
            var sv = w.State["services"];
            if (!(sv?["demand"] is JObject dm) || !(sv["supply"] is JObject sm)) return;
            var demand = w.Column<double>(dm);
            var supply = w.Column<double>(sm);
            string[] ids = { "haulage", "railfreight", "shipping" };
            for (int j = 0; j < ids.Length; j++)
            {
                int k = Array.IndexOf(services, ids[j]);
                if (k < 0) continue;
                for (int s = 0; s < states; s++)
                {
                    int i = s * services.Length + k, dest = s * 3 + j;
                    double gap = Math.Max(0, demand[i] - supply[i]);
                    points[dest] += HeldEma * (gap - points[dest]);
                }
            }
        }

        public static void Run(NativeWorld w, JArray reasons, JObject scratch)
        {
            using var routeScope = TradeRows.Open(w);
            var world = w.State;
            var tables = NativeData.Tables(w.Data);
            var graph = RouteUnits.For(tables);
            var carriers = new Lazy<RouteCosts.Book>(() => NativeRoutes.Book(w));
            var services = (tables.Has("services") ? tables.Rows("services") :
                tables.Rows("goods").Where(g => Scalar.Text(g["kind"]) is "freight" or "service"))
                .Select(s => Scalar.Text(s["id"])).ToArray();
            int shipping = Array.IndexOf(services, "shipping");
            int goods = Scalar.Integer(world["dims"]["nGoods"]), states = Scalar.Integer(world["dims"]["nStates"]);
            var spent = Ensure(w, scratch, "tradeSpent", Scalar.Integer(world["dims"]["nNations"]));
            var legs = world["legs"] as JObject;
            var held = legs == null ? null : Ensure(w, legs, "heldWk", states * 4);
            var owner = w.Column<int>(world["states"]["nation"]);
            var par = w.Column<double>(world["nations"]["par"]);
            var payments = new NativeTrade.MarketPayments(w);
            double[] Col(string obj, string key) => w.Column<double>(world[obj][key]);
            var trade = world["trade"];
            var lots = (JArray)trade["lots"];
            var routes=TradeRows.Get(w);
            var cells=w.RouteBuffers?.Freight;
            // The service pass has completed. Each worker owns its rows'
            // FreightWait and Carry. Reduce all shared effects in route order.
            var ready=w.LiveAccounts && cells!=null && routes.OwnsFills && routes.Count>=4096
                ? Prepare(routes,graph,cells) : null;
            double[] stock=null,outgoing=null,incoming=null,transit=null;
            double[] servicePrice=null,marketPrice=null,inbound=null,wkSent=null;
            double[] spendWeek=null,spendTotal=null,spendMonth=null;
            int? week=null;
            for(int k=0;k<routes.Count;k++)
            {
                var delivery=ready==null ? Measure(routes[k],graph,false) : ready[k];
                if(delivery.Held>=0 || delivery.RailSeller!=0)
                {
                    int index=delivery.RailSeller==0 ? delivery.Held : RailSlot(delivery,graph,carriers.Value);
                    if(held!=null && index>=0)held[index]+=delivery.Wait;
                }
                if(delivery.Lag==0)continue;
                var r=routes[k];
                var path=r.Path;
                int src=r.Src,dst=r.Dst,g=r.Good,n=r.Nation;
                int a = src < 0 ? Gold : owner[src], b = dst < 0 ? Gold : owner[dst];
                double q=delivery.Quantity;
                if (src < 0)
                {
                    double ask = NativeTrade.AskPrice(w, -1-src, g);
                    q = NativeTrade.BuyFrom(w, reasons, scratch, -1-src, g, q, n);
                    if (!(q > 0)) continue;
                    spent[n] += q * ask * Tariffs.FxRate(payments.Par, Gold, n);
                }
                else
                {
                    int i = src * goods + g;
                    (stock??=Col("stocks", "qty"))[i] -= q;
                    double remaining = r.Waiting - q;
                    r.Waiting = remaining < 1e-12 ? 0 : remaining;
                    (outgoing??=Col("flows", "shippedOut"))[i] += q;
                }
                if (dst < 0)
                {
                    int i = (-1-dst) * goods + g;
                    (inbound??=w.Column<double>(world["continent"]["overseas"]["inbound"]))[i] += q;
                    (wkSent??=w.Column<double>(world["continent"]["overseas"]["wkSent"]))[i] += q;
                }
                else
                {
                    int i = dst * goods + g;
                    (incoming??=Col("flows", "shippedIn"))[i] += q;
                    (transit??=Col("stocks", "inTransit"))[i] += q;
                }

                double duty = 0;
                if (a != b)
                {
                    double border = q * r.Border, value = q * r.SrcPrice;
                    if (dst >= 0 && r.Tariff > 0)
                        duty = NativeTrade.ChargeTariff(w, reasons, scratch, n, border, r.Tariff, g, payments);
                    if (dst >= 0 && r.ImpSub > 0)
                        NativeTrade.PaySubsidy(w, reasons, scratch, b, n, border, r.ImpSub, g, "import", payments);
                    if (a != Gold && b != Gold) NativeTrade.NoteTrade(w, b, a, g, border * par[b], payments);
                    if (a != Gold && r.Subsidy > 0)
                        NativeTrade.PaySubsidy(w, reasons, scratch, a, n, value, r.Subsidy, g, "export", payments);
                    if (a != Gold && r.ExpTariff > 0)
                    {
                        NativeTrade.ChargeExportTariff(w, reasons, scratch, a, n, value, r.ExpTariff, g, payments);
                        duty += value * r.ExpTariff * Tariffs.FxRate(payments.Par, a, n);
                    }
                }
                spent[n] += duty;
                var sea = path.Sea;
                if (sea != null && !sea.Steam && sea.Region.HasValue && r.SeaUnits > 0)
                {
                    double price = shipping < 0 ? 0 : (servicePrice??=Col("services", "price"))[sea.Port * services.Length + shipping];
                    double share = CarrierShare * q * r.SeaUnits * price;
                    double amount = share * Tariffs.FxRate(payments.Par, owner[sea.Port], n);
                    if (amount > 0)
                    {
                        NativeTrade.PayAcross(w, reasons, scratch, Trader, n, Region, sea.Region.Value, amount, null, n, -1, payments);
                        spent[n] += amount;
                    }
                }
                int guarantor = r.Guaranteed;
                if (guarantor >= 0 && dst >= 0)
                {
                    double loss = Math.Max(0, r.CostUnit - (marketPrice??=Col("markets", "price"))[dst * goods + g]) * q;
                    if (loss > 0)
                    {
                        double paid = loss * Tariffs.FxRate(payments.Par, owner[dst], guarantor);
                        NativeTrade.PayAcross(w, reasons, scratch, Treasury, guarantor, Trader, n, paid, null, guarantor, n, payments);
                        if (world["fiscal"] is JObject && paid > 0)
                        {
                            int i = guarantor * BudgetLines + FoodGuarantee;
                            (spendWeek??=Col("flows", "spendWeek"))[i] += paid;
                            (spendTotal??=Col("fiscal", "spendTotal"))[i] += paid;
                            (spendMonth??=Col("fiscal", "spendMonth"))[guarantor] += paid;
                        }
                        reasons.Add(new JObject {
                            ["kind"] = "finance", ["actor"] = new JObject { ["type"] = "nation", ["id"] = tables["nations"][guarantor]["id"] },
                            ["act"] = "guarantee", ["target"] = new JObject { ["type"] = "good", ["id"] = tables["goods"][g]["id"] },
                            ["amount"] = loss
                        });
                    }
                }
                r.Shipped = q;
                week??=Scalar.Integer(world["week"]);
                var lot=new ShipmentLedger.Shipment { Route=r.Key,Nation=n,Good=g,Source=src,Destination=dst,
                    Quantity=q,Arrival=week.Value+(delivery.Lag<0?graph.LagOf(path):delivery.Lag),Cost=r.CostUnit };
                if(w.LiveAccounts)(w.Dispatched??=new System.Collections.Generic.List<ShipmentLedger.Shipment>()).Add(lot);
                else lots.Add(lot.Export());
            }
            if (held != null) FoldHeld(w, legs, held, states, services);
        }
    }
}
