using System;
using System.Collections.Generic;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeClearing
    {
        // The book is denominated in the selling state's currency. Each foreign
        // buyer converts the individual seller's share, including the exchange fee.
        public static void SettleBook(NativeWorld w, JArray reasons, JObject scratch, OrderBook book, double price) =>
            SettleBook(w, reasons, scratch, book, price, null);

        // The single price-discovery bid is never a payment recipient.
        // Replay original quantities, tags and the final ration residual.
        internal static void SettleFreight(NativeWorld w,JArray reasons,JObject scratch,OrderBook book,
            NativeTraders.FreightOrders freight)
        {
            double sold=book.SellerFill,bought=book.BuyerFill;
            if(!(sold>0 && bought>0))return;
            var c=Get(w,scratch);
            int s=book.State,n=c.nations[s];
            ref readonly var producer=ref book.Sellers[0];
            double share=producer.Got/sold;
            NativeTraders.Purchases purchases=null;
            var rows=freight.Prepared;
            int at=0;
            for(int i=freight.CompactCell;i<rows.Length;i+=freight.Width)
            {
                ref readonly var cell=ref rows[i];
                for(int j=0;j<cell.Count;j++)
                {
                    ref readonly var row=ref cell.Rows[j];
                    double got=freight.Filled ? freight.Fills[at++] : row.Quantity;
                    if(!(got>0))continue;
                    PayFreight(w,reasons,scratch,c,ref purchases,s,n,producer.Id,share,
                        row.Nation,row.Tag,row.Quantity,got,got*book.Price);
                }
            }
            NativePosting.NoteSale(w,reasons,scratch,producer.Id,book.Item,true,producer.Got,
                producer.Got*(bought/sold)*book.Price);
        }

        [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.AggressiveInlining)]
        static void PayFreight(NativeWorld w,JArray reasons,JObject scratch,Context c,
            ref NativeTraders.Purchases purchases,int state,int nation,int building,double share,
            int trader,int tag,double quantity,double got,double cost)
        {
            const double net=1-.005;
            double amount=cost*share;
            if(trader==nation)
            {
                if(amount>0)
                {
                    (c.Payments??=new NativeTrade.MarketPayments(w)).Trader(trader,-amount);
                    w.ClearingCash[building]+=amount;
                }
            }
            else
            {
                var payments=c.Payments??=new NativeTrade.MarketPayments(w);
                amount=amount*Tariffs.FxRate(payments.Par,nation,trader)/net;
                payments.PayCarrier(w,reasons,scratch,trader,nation,building,amount);
                cost/=net;
            }
            NativeTraders.NoteService(scratch,purchases??=NativeTraders.PurchasesFor(w,scratch),
                trader,tag,quantity,got,cost,state);
        }

        static void SettleBook(NativeWorld w, JArray reasons, JObject scratch, OrderBook book, double price, Context c)
        {
            double sold = 0, bought = 0;
            if (book.UniformFills)
            {
                sold = book.SellerFill;
                bought = book.BuyerFill;
            }
            else
            {
                foreach (ref readonly var a in book.Sellers) sold += a.Got;
                foreach (ref readonly var b in book.Buyers) bought += b.Got;
            }
            if (!(sold > 0 && bought > 0)) return;
            const double net = 1 - .005;
            c ??= Get(w, scratch);
            int s = book.State, g = book.Item, n = c.nations[s];
            // Sellers and their countries stay fixed during settlement. Keep each
            // payment separate and in posting order, including exchange fees.
            var buffers=Buffers(w,scratch);
            if(buffers.Sellers.Length<book.SellCount)
                Array.Resize(ref buffers.Sellers,Math.Max(book.SellCount,Math.Max(8,buffers.Sellers.Length*2)));
            var filled=buffers.Sellers;
            int count=0;
            foreach(ref readonly var offer in book.Sellers)
                if(offer.Got>0)
                    filled[count++]=(offer.Type,offer.Id,c.Country(w,offer.Type,offer.Id),offer.Got/sold);
            // Direct freight has the trader nation as its holder ID. The
            // usual one-local-producer book needs no per-buyer country
            // lookup or seller loop. Keep individual shares, fees, metal
            // transfers and receipts in the exact original sequence.
            bool direct=book.IsService && w.LiveAccounts && w.ClearingCash!=null &&
                count==1 && filled[0].Type==Holder.Building && filled[0].Nation==n;
            NativeTraders.Purchases purchases=null;
            foreach (ref readonly var b in book.Buyers)
            {
                if (!(b.Got > 0)) continue;
                double cost = b.Got * price;
                if(direct && b.Type==Holder.Trader)
                {
                    ref readonly var producer=ref filled[0];
                    PayFreight(w,reasons,scratch,c,ref purchases,s,n,producer.Id,producer.Share,
                        b.Id,b.Tag,b.Quantity,b.Got,cost);
                    continue;
                }
                if (b.Type == Holder.Site) Fund(w, reasons, scratch, b.Id, cost);
                int buyer = b.Type==Holder.Trader ? b.Id : c.Country(w,b.Type,b.Id);
                for(int j=0;j<count;j++)
                {
                    ref readonly var a=ref filled[j];
                    double part = cost * a.Share;
                    int seller = a.Nation;
                    if(buyer==seller)c.Transfer(w,b.Type,b.Id,a.Type,a.Id,part);
                    else
                    {
                        var payments=w.LiveAccounts ? c.Payments??=new NativeTrade.MarketPayments(w) : null;
                        if(buyer!=n)part=(payments==null ? NativeTrade.Convert(w,part,n,buyer) :
                            part*Tariffs.FxRate(payments.Par,n,buyer))/net;
                        NativeTrade.PayAcross(w,reasons,scratch,(int)b.Type,b.Id,(int)a.Type,a.Id,part,null,buyer,seller,payments);
                    }
                }
                if (buyer != n) cost /= net;
                switch (b.Type)
                {
                    case Holder.Building:
                        NativePosting.NoteBuy(w, reasons, scratch, b.Id, b.Tag, b.Quantity, b.Got, cost);
                        break;
                    case Holder.Households:
                        if(w.LiveAccounts)
                            NativeHouseholds.NoteBuy(w,c.Purchases??=NativeHouseholds.PurchasesFor(w,scratch),book.IsService,b.Id,g,b.Got,cost);
                        else NativeHouseholds.NoteBuy(w, reasons, scratch, b.Id, g, b.Quantity, b.Got, cost);
                        break;
                    case Holder.Trader when book.IsService:
                        if(w.LiveAccounts)
                            NativeTraders.NoteBuy(w,scratch,purchases??=NativeTraders.PurchasesFor(w,scratch),
                                b.Id,b.Tag,b.Quantity,b.Got,cost,true,s);
                        else NativeTraders.NoteBuy(w,reasons,scratch,b.Id,b.Tag,b.Quantity,b.Got,cost,true,s);
                        break;
                    case Holder.Site:
                        var site = (JObject)w.State["sites"][b.Id];
                        if (cost > 0)
                        {
                            Add(site, "paid", cost);
                            Add(site, "payWk", cost);
                            if (!book.IsService)
                            {
                                // A completed construction week explicitly clears the goods record to JSON null.
                                if (site["payWkG"] == null || site["payWkG"].Type == JTokenType.Null)
                                    site["payWkG"] = new JObject();
                                Add(site["payWkG"], c.Goods.Id[g], cost);
                            }
                        }
                        if (book.IsService) NativeServices.NoteSiteService(w, reasons, scratch, b.Id, b.Got);
                        break;
                }
            }
            foreach (ref readonly var a in book.Sellers)
                if (a.Got > 0 && a.Type == Holder.Building)
                    NativePosting.NoteSale(w, reasons, scratch, a.Id, g, book.IsService, a.Got, a.Got * (bought / sold) * price);
            if (book.IsService) return;
            foreach (ref readonly var a in book.Sellers)
            {
                if (!(a.Got > 0)) continue;
                switch (a.Type)
                {
                    case Holder.Building: c.Stocks.TakeHeld((JObject)c.buildings[a.Id], g, a.Got); break;
                    case Holder.Trader:
                        if(c.TraderOrders!=null) NativeTraders.TakeHeld(c.TraderOrders, c.Stocks.Qty, a.Id, s, g, a.Got);
                        else NativeTraders.TakeHeld(w, a.Id, s, g, a.Got);
                        break;
                    case Holder.Treasury: c.Stocks.TakeStore(s, g, a.Got); break;
                    default: throw new InvalidOperationException("Seller holds no stock");
                }
            }
            int cell = s * c.Goods.Id.Length + g;
            double scale = sold / bought;
            foreach (ref readonly var b in book.Buyers)
            {
                if (!(b.Got > 0)) continue;
                double units = b.Got * scale;
                if (b.Type == Holder.Treasury) c.Stocks.AddStore(s, g, units);
                else if (b.Type == Holder.Trader)
                {
                    double cost = units * price / (c.Country(w,b.Type,b.Id) == n ? 1 : net);
                    NativeTraders.NoteBuy(w, reasons, scratch, b.Id, b.Tag, b.Quantity, units, cost, false, s);
                }
                else if (b.Type == Holder.Building && b.Tag >= 0)
                    c.Stocks.AddIn((JObject)c.buildings[b.Id], g, units);
                else
                {
                    (c.used ??= w.Column<double>(w.State["flows"]["used"]))[cell] += units;
                    if (b.Type != Holder.Site) continue;
                    var site = w.State["sites"][b.Id];
                    string id = c.Goods.Id[g];
                    if (site["got"][id] == null) continue;
                    Add(site["got"], id, units);
                    Add(site["gotWeek"], id, units);
                }
            }
        }

        static void Add(JToken row, string key, double value) => NativeWorld.Put(row, key, (Scalar.OptionalReal(row[key]) ?? 0) + value);

        static bool Flag(NativeWorld w, string field, int n) =>
            w.State["fiscal"]?[field] is JObject col && w.Column<byte>(col)[n] != 0;

        static bool StateFunded(NativeWorld w, JToken site)
        {
            if (Scalar.OptionalFlag(site["done"]) == true || Scalar.OptionalFlag(site["abandoned"]) == true ||
                site["retool"] is JObject || Scalar.OptionalFlag(site["retool"]) == true || Scalar.OptionalFlag(site["foreclosed"]) == true ||
                Scalar.OptionalInteger(site["ownerType"]) != (int)Holder.Treasury || Scalar.Text(site["purpose"]) != "state") return false;
            int n = Scalar.Integer(site["owner"]);
            if (w.State["fiscal"]?["worksPaused"] is JObject pause && w.Column<byte>(pause)[n] == 1) return false;
            return !Flag(w, "worksAutoPause", n) || w.Column<double>(w.State["nations"]["treasury"])[n] > 0;
        }

        static void PostSites(NativeWorld w, JArray reasons, JObject scratch, OrderBook book, MarketState grid, int cell,
            Context c, JArray sites, List<int> indices)
        {
            double price = Math.Max(grid.Price[cell], grid.Expected[cell]);
            if (!(price > 0)) return;
            string id = c.Goods.Id[book.Item];
            if (w.State["scratchSectorBid"]?["bid"] is JObject marker)
            {
                int nation = c.nations[book.State];
                if (nation >= 0) price = Math.Max(price, w.Column<double>(marker)[nation * c.Goods.Id.Length + book.Item]);
            }
            Dictionary<int, double> reserved = null;
            NativeFinance.DrawLookup lookup=default;
            foreach (int i in indices)
            {
                var site = sites[i];
                if (Scalar.OptionalFlag(site["done"]) == true || Scalar.OptionalFlag(site["abandoned"]) == true) continue;
                double q = Scalar.OptionalReal(site["want"]?[id]) ?? 0;
                if (!(q > 1e-9)) continue;
                double bid = price * (Scalar.OptionalFlag(site["priority"]) == true ? 1.2 : 1);
                double cash = Scalar.Real(site["cash"]);
                bool gov = StateFunded(w, site);
                if (!gov) q = Math.Min(q, Math.Max(0, cash + Scalar.Real(site["credit"])) / bid);
                else
                {
                    int n = Scalar.Integer(site["owner"]);
                    if (Flag(w, "worksAutoPause", n))
                    {
                        (reserved ??= new Dictionary<int, double>()).TryGetValue(n, out double used);
                        q = Math.Min(q, (cash + Math.Max(0, w.Column<double>(w.State["nations"]["treasury"])[n] - used)) / bid);
                        reserved[n] = used + Math.Max(0, q * bid - cash);
                    }
                }
                if (!(q > 1e-9)) continue;
                if (!gov && q * bid > cash) NativeFinance.Draw(w, reasons, scratch, i, q * bid - cash,ref lookup);
                if (!gov) q = Math.Min(q, Math.Max(0, Scalar.Real(site["cash"])) / bid);
                book.AddBuy(Holder.Site, i, q, bid, BuyerClass.Site);
            }
        }

        static void Fund(NativeWorld w, JArray reasons, JObject scratch, int i, double cost)
        {
            var site = w.State["sites"][i];
            double amount = cost - Scalar.Real(site["cash"]);
            if (!(amount > 1e-9) || !StateFunded(w, site)) return;
            int n = Scalar.Integer(site["owner"]), state = Scalar.Integer(site["state"]);
            var cash = w.Column<double>(w.State["nations"]["treasury"]);
            var f = w.State["fiscal"];
            bool auto = Flag(w, "worksAutoPause", n);
            if (auto) amount = Math.Min(amount, Math.Max(0, cash[n]));
            if (amount > 1e-9)
            {
                NativeMoney.Pay(w, (int)Holder.Treasury, n, (int)Holder.Site, i, amount);
                var flows = w.State["flows"];
                int line = n * 18 + 6;
                w.Column<double>(f["statePaid"])[n] += amount;
                w.Column<double>(flows["spendWeek"])[line] += amount;
                flows["spendState"] ??= w.AddColumn(new double[Scalar.Integer(w.State["dims"]["nStates"])]);
                w.Column<double>(flows["spendState"])[state] += amount;
                w.Column<double>(f["spendTotal"])[line] += amount;
                foreach (string key in new[] { "spendMonth", "lineMonth", "siteMonth" })
                {
                    f[key] ??= w.AddColumn(new double[cash.Length]);
                    w.Column<double>(f[key])[n] += amount;
                }
            }
            var paused = w.Column<byte>(f["worksPaused"]);
            if (!auto || cash[n] > 0) paused[n] = 0;
            else if (paused[n] != 2)
            {
                paused[n] = 2;
                reasons.Add(new JObject { ["week"]=Scalar.Integer(w.State["week"]), ["kind"]="budget",
                    ["actor"]=new JObject { ["type"]="nation", ["id"]=Scalar.Text(w.Data["nations"]["rows"][n]["id"]) },
                    ["act"]="works_autopause", ["amount"]=cash[n] });
            }
        }
    }
}
