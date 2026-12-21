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

        // The ordering of the three fill books breaks ties. A missing second railway
        // seller falls back to the start of the leg, even on a reverse route.
        static double Fill(NativeWorld w, TradeRow row, RouteUnits.Route path, RouteUnits graph,
            Lazy<RouteCosts.Book> carriers, out int held)
        {
            double fill = 1, worst = 1;
            held = -1;
            for (int group = 0; group < 3; group++)
            {
                int i = -1;
                foreach (double f in (group == 0 ? row.Fill : group == 1 ? row.FillRoad : row.FillRail2) ?? Array.Empty<double>())
                {
                    i++;
                    if (f < fill) fill = f;
                    if (!(f < worst)) continue;
                    if (i >= path.Legs.Length)
                    {
                        if (group == 0 && path.Sea != null)
                        {
                            worst = f;
                            held = path.Sea.Port * 4 + 2;
                        }
                        continue;
                    }
                    worst = f;
                    int state = graph.LegStart(path, i);
                    var modes = path.LegMode ?? path.Modes;
                    int mode = group == 2 ? RouteUnits.Rail :
                        group == 1 || i >= modes.Length ? RouteUnits.Road : modes[i];
                    if (mode == RouteUnits.Rail)
                    {
                        int l = path.Legs[i];
                        var book = carriers.Value;
                        if (!(book.LegacyRail?[l] > 0) && book.RailCapacity?[l] > 0)
                        {
                            var leg = graph.GetLeg(l);
                            double a = book.RailWeight[2*l], b = book.RailWeight[2*l+1];
                            if (group == 2)
                            {
                                if (a > 0 && b > 0) state = b > a ? leg.From : leg.To;
                            }
                            else state = b > 0 && (!(a > 0) || b > a) ? leg.To : leg.From;
                        }
                    }
                    int slot = mode == RouteUnits.Rail ? 1 : mode == RouteUnits.Coast || mode == RouteUnits.Sea ? 2 : 0;
                    held = state * 4 + slot;
                }
            }
            return fill;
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

        // The scratch ledger lives only on the unpublished weekly fork. A route key
        // already includes its owner. The same row must reconcile at service close.
        internal sealed class ReceiptBuffers
        {
            internal readonly Dictionary<(string Route,int Owner),double> Quantities=new Dictionary<(string,int),double>();
            internal readonly Dictionary<int,double> ExportPrices=new Dictionary<int,double>();
            internal readonly Dictionary<int,double> Pending=new Dictionary<int,double>();
            internal readonly Dictionary<int,double> Bills=new Dictionary<int,double>();
        }

        sealed class Receipts
        {
            internal readonly int Week;
            internal bool Closed;
            internal readonly ReceiptBuffers Buffers;
            internal Receipts(NativeWorld w,int week)
            {
                Week=week;
                Buffers=w.RouteBuffers==null ? new ReceiptBuffers() : w.RouteBuffers.Receipts??=new ReceiptBuffers();
                Buffers.Quantities.Clear();
                Buffers.ExportPrices.Clear();
                Buffers.Pending.Clear();
                Buffers.Bills.Clear();
            }
        }

        static void Receive(NativeWorld w,TradeRow row,double quantity,int goods,int states)
        {
            int cell=row.Dst*goods+row.Good,owner=row.Nation*states*goods+cell;
            var trade=w.State["trade"];
            NativeTraders.AddStock(w,owner,quantity,row.ReceiptCost);
            w.Column<double>(w.State["stocks"]["qty"])[cell]+=quantity;
            if(trade["landed"] is JObject landed)w.TradeValues(landed)[owner]+=quantity;
        }

        internal static void CreditInbound(NativeWorld w,JArray reasons,JObject scratch,IReadOnlyList<TradeRow> routes)
        {
            int week=Scalar.Integer(w.State["week"]);
            if(scratch.Annotation<Receipts>()?.Week==week)throw new InvalidOperationException("Repeated freight credit");
            var ledger=new Receipts(w,week);
            int goods=Scalar.Integer(w.State["dims"]["nGoods"]),states=Scalar.Integer(w.State["dims"]["nStates"]);
            var exports=ledger.Buffers.Pending;
            var bills=ledger.Buffers.Bills;
            foreach(var row in routes)
            {
                double q=row.Confirmed??0;
                if(!(q>=0 && q<=double.MaxValue && (q<=(row.Booked??0) || NativeFreightAudit.Equal(q,row.Booked??0))))
                    throw new InvalidOperationException("Invalid freight confirmation "+row.Key);
                if(q==0)continue;
                ledger.Buffers.Quantities.Add((row.Key,row.Nation),q);
                if(row.Dst>=0)
                {
                    if(row.Dst>=states || (uint)row.Good>=(uint)goods ||
                       (uint)row.Nation>=(uint)Scalar.Integer(w.State["dims"]["nNations"]))
                        throw new InvalidOperationException("Invalid receipt destination "+row.Key);
                }
                else
                {
                    int region=~row.Dst,i=region*goods+row.Good;
                    exports.TryGetValue(i,out double pending);
                    exports[i]=pending+q;
                    double price=NativeTrade.BidPrice(w,region,row.Good);
                    ledger.Buffers.ExportPrices[i]=price;
                    bills.TryGetValue(region,out double bill);
                    bills[region]=bill+q*price;
                }
            }
            var purse=exports.Count==0?null:w.Column<double>(w.State["continent"]["overseas"]["purse"]);
            foreach(var bill in bills)
                if(!(bill.Value>=0 && bill.Value<=double.MaxValue &&
                    (bill.Value<=purse[bill.Key] || NativeFreightAudit.Equal(bill.Value,purse[bill.Key]))))
                    throw new InvalidOperationException("Regional export exceeds reserved purse");
            foreach(var entry in exports)
            {
                int region=entry.Key/goods,g=entry.Key%goods;
                double next=NativeTrade.PlanBid(w,region,g,entry.Value);
                if(!(next>=0 && next<=double.MaxValue))throw new InvalidOperationException("Invalid regional volume");
                if(w.FreightAudit!=null)
                {
                    var detail=w.FreightAudit.Result["regionalBids"] as JArray;
                    if(detail==null)w.FreightAudit.Result["regionalBids"]=detail=new JArray();
                    detail.Add(new JObject { ["region"]=region,["good"]=g,["pending"]=entry.Value,["postPlan"]=next });
                }
            }
            // Only publish receipts after checking the last route and all purses.
            scratch.RemoveAnnotations<Receipts>();
            scratch.AddAnnotation(ledger);
            for(int i=0;i<routes.Count;i++)
            {
                var row=routes[i];
                if(row.Dst>=0 && row.Confirmed>0)Receive(w,row,row.Confirmed.Value,goods,states);
            }
        }

        internal static void ValidateReceipt(TradeRow row,double quantity,double ready,double fill)
        {
            if(!(quantity>=0 && quantity<=double.MaxValue && (quantity<=ready || NativeFreightAudit.Equal(quantity,ready))
                && (quantity==0 || NativeFreightAudit.Equal(fill,1))))
                throw new InvalidOperationException("Unpaid goods or incomplete freight receipt "+row.Key);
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
            double[] Col(string obj, string key) => w.Column<double>(world[obj][key]);
            var ledger=scratch.Annotation<Receipts>();
            if(ledger!=null && (ledger.Closed || ledger.Week!=Scalar.Integer(world["week"])))
                throw new InvalidOperationException("Invalid freight settlement week");
            foreach (var r in TradeRows.Get(w))
            {
                int src = r.Src, dst = r.Dst;
                double basis = src < 0 ? r.Order : Math.Max(0, r.Waiting - r.Unpaid);
                r.FreightWait = 0;
                if (!(basis > 0) && !(r.Confirmed>0)) continue;
                var path = r.Path;
                double fill=Fill(w,r,path,graph,carriers,out int index);
                double q=r.Confirmed??(r.Booked.HasValue?Math.Min(basis,r.Booked.Value):basis*fill);
                if(r.Booked.HasValue || r.Confirmed.HasValue)ValidateReceipt(r,q,basis,fill);
                if(ledger!=null && q>0)
                {
                    if(!ledger.Buffers.Quantities.TryGetValue((r.Key,r.Nation),out double credited) || credited!=q)
                        throw new InvalidOperationException("Freight receipt changed "+r.Key);
                    ledger.Buffers.Quantities.Remove((r.Key,r.Nation));
                }
                if(q<basis && (r.Bottleneck>=0 || !r.Booked.HasValue))
                {
                    // Standalone dispatch still derives the shortage from the
                    // physical fill. Booked journeys use the confirmed receipt.
                    r.FreightWait=r.Booked.HasValue || r.Confirmed.HasValue ? basis-q : basis*(1-fill);
                    if(r.Booked.HasValue && r.Bottleneck>=0)
                    {
                        r.SetFill(r.Bottleneck,q/basis);
                        Fill(w,r,path,graph,carriers,out index);
                    }
                    if (held != null && index >= 0) held[index] += r.FreightWait;
                }
                r.Carry=null;
                if(!(q>0))continue;
                int g = r.Good, n = r.Nation;
                int a = src < 0 ? Gold : owner[src], b = dst < 0 ? Gold : owner[dst];
                if (src < 0)
                {
                    double ask = NativeTrade.AskPrice(w, -1-src, g);
                    double drawn=NativeTrade.BuyFrom(w,reasons,scratch,~src,g,q,n);
                    if(!NativeFreightAudit.Equal(drawn,q))throw new InvalidOperationException("Regional draw changed "+r.Key);
                    spent[n] += NativeTrade.Convert(w, q * ask, Gold, n);
                }
                else
                {
                    int i = src * goods + g;
                    var stock=Col("stocks","qty");
                    if(ledger!=null && stock[i]<q && !NativeFreightAudit.Equal(stock[i],q))
                        throw new InvalidOperationException("Missing paid origin stock "+r.Key);
                    stock[i]-=q;
                    double remaining = r.Waiting - q;
                    r.Waiting = remaining < 1e-12 ? 0 : remaining;
                    Col("flows", "shippedOut")[i] += q;
                }
                if (dst < 0)
                {
                    var ocean = world["continent"]["overseas"];
                    int i = (-1-dst) * goods + g;
                    double bid=ledger!=null?ledger.Buffers.ExportPrices[i]:NativeTrade.BidPrice(w,~dst,g);
                    NativeTrade.SellSpot(w,reasons,scratch,~dst,g,q,n,bid);
                    w.Column<double>(ocean["wkSent"])[i] += q;
                }
                else
                {
                    int i = dst * goods + g;
                    Col("flows", "shippedIn")[i] += q;
                    if(ledger==null)Receive(w,r,q,goods,states);
                }

                double duty = 0;
                if (a != b)
                {
                    double border = q * r.Border, value = q * r.SrcPrice;
                    if (dst >= 0 && r.Tariff > 0)
                        duty = NativeTrade.ChargeTariff(w, reasons, scratch, b, border, r.Tariff, g, n);
                    if (dst >= 0 && r.ImpSub > 0)
                        NativeTrade.PaySubsidy(w, reasons, scratch, b, n, border, r.ImpSub, g, "import");
                    if (a != Gold && b != Gold) NativeTrade.NoteTrade(w, b, a, g, border * par[b]);
                    if (a != Gold && r.Subsidy > 0)
                        NativeTrade.PaySubsidy(w, reasons, scratch, a, n, value, r.Subsidy, g, "export");
                    if (a != Gold && r.ExpTariff > 0)
                    {
                        NativeTrade.ChargeExportTariff(w, reasons, scratch, a, n, value, r.ExpTariff, g);
                        duty += NativeTrade.Convert(w, value * r.ExpTariff, a, n);
                    }
                }
                spent[n] += duty;
                var sea = path.Sea;
                if (sea != null && !sea.Steam && sea.Region.HasValue && r.SeaUnits > 0)
                {
                    double price = shipping < 0 ? 0 : Col("services", "price")[sea.Port * services.Length + shipping];
                    double share = CarrierShare * q * r.SeaUnits * price;
                    double amount = NativeTrade.Convert(w, share, owner[sea.Port], n);
                    if (amount > 0)
                    {
                        NativeTrade.PayAcross(w, reasons, scratch, Trader, n, Region, sea.Region.Value, amount);
                        spent[n] += amount;
                    }
                }
                int guarantor = r.Guaranteed;
                if (guarantor >= 0 && dst >= 0)
                {
                    double loss = Math.Max(0, r.CostUnit - Col("markets", "price")[dst * goods + g]) * q;
                    if (loss > 0)
                    {
                        double paid = NativeTrade.Convert(w, loss, owner[dst], guarantor);
                        NativeTrade.PayAcross(w, reasons, scratch, Treasury, guarantor, Trader, n, paid);
                        if (world["fiscal"] is JObject && paid > 0)
                        {
                            int i = guarantor * BudgetLines + FoodGuarantee;
                            Col("flows", "spendWeek")[i] += paid;
                            Col("fiscal", "spendTotal")[i] += paid;
                            Col("fiscal", "spendMonth")[guarantor] += paid;
                        }
                        reasons.Add(new JObject {
                            ["kind"] = "finance", ["actor"] = new JObject { ["type"] = "nation", ["id"] = tables["nations"][guarantor]["id"] },
                            ["act"] = "guarantee", ["target"] = new JObject { ["type"] = "good", ["id"] = tables["goods"][g]["id"] },
                            ["amount"] = loss
                        });
                    }
                }
                r.Shipped = q;
                r.Arrived+=q;
            }
            if(ledger!=null)
            {
                if(ledger.Buffers.Quantities.Count!=0)throw new InvalidOperationException("Unsettled freight receipts");
                ledger.Closed=true;
            }
            if (held != null) FoldHeld(w, legs, held, states, services);
        }
    }
}
