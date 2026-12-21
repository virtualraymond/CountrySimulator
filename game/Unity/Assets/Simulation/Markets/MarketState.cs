using System;
using System.Collections.Generic;

namespace Ledger.Simulation.Markets
{
    // One building and one good. A missing history differs from a recorded zero.
    public sealed class SellerHistory
    {
        public double? SoldAverage, PreviousShelf, Trend, Anchor;
    }

    public readonly struct PriceChange
    {
        public readonly int State, Item;
        public readonly bool IsService;
        public readonly string Action;
        public readonly double Price, Buy, Sell;
        public bool BuyFirst => Buy >= Sell;

        internal PriceChange(OrderBook book, int band, double buy, double sell)
        {
            State = book.State;
            Item = book.Item;
            IsService = book.IsService;
            Action = band < 0 ? "floor" : band > 0 ? "ceiling" : "normal";
            Price = book.Price;
            Buy = buy;
            Sell = sell;
        }
    }

    // One instance per goods grid or services grid. Borrow saved arrays and
    // allocate missing columns on demand, including those absent in old saves.
    public sealed class MarketState
    {
        readonly int width, cells;
        readonly bool single;
        internal MarketState() : this(1,1) { single=true; }
        readonly IDictionary<string, Array> arrays;
        public double[] Base { get; private set; }
        public double[] Price { get; private set; }
        public double[] LastPrice { get; private set; }
        public double[] Expected { get; private set; }
        public double[] Demand { get; private set; }
        public double[] Supply { get; private set; }
        public double[] Fill { get; private set; }
        public sbyte[] Band { get; private set; }
        public Action<PriceChange> OnPriceChange;

        public MarketState(int states, int items, IDictionary<string, Array> arrays = null)
        {
            width = items;
            cells = checked(states * items);
            this.arrays = arrays ?? new Dictionary<string, Array>(StringComparer.Ordinal);
            Bind();
        }

        internal bool Fits(int states,int items) => width==items && cells==checked(states*items);

        internal void Release()
        {
            OnPriceChange=null;
            Base=Price=LastPrice=Expected=Demand=Supply=Fill=null;
            Band=null;
            colExportAvg=colSeedWaitAvg=colRecurring=colUseWait=colBuildingUse=colLocalWanted=null;
            colLocalWait=colBudgetGap=colBidGap=colSellOrd=colBldWait=colExpWait=colBuyLocal=colHhFill=colFlowAvg=null;
        }

        internal void Bind()
        {
            Base = Column("base");
            Price = Column("price");
            LastPrice = Column("lastPrice");
            Expected = Column("pe");
            Demand = Column("demand");
            Supply = Column("supply");
            Fill = Column("fill");
            Band = Get<sbyte>("band");
        }

        T[] Get<T>(string key)
        {
            if (!arrays.TryGetValue(key, out var column)) arrays[key] = column = new T[cells];
            if (!(column is T[] values) || values.Length != cells) throw new ArgumentException("Invalid market column " + key);
            return values;
        }

        public double[] Column(string key) => Get<double>(key);

        // Only rationing at the ceiling is a shortage (core/market/shortage.js).
        public static bool IsShortage(int band) => band == 1;
        public bool GoodShortage(int state, int good) => IsShortage(Band[state * width + good]);

        static void Smooth(double[] values, int i, double amount) =>
            values[i] += (amount - values[i]) / PriceCurve.OutputWindow;

        // Bind on first use so service-only grids and legacy saves still
        // create just the columns they record, in the same order.
        double[] colExportAvg, colSeedWaitAvg, colRecurring, colUseWait, colBuildingUse, colLocalWanted, colLocalWait, colBudgetGap, colBidGap, colSellOrd, colBldWait, colExpWait, colBuyLocal, colHhFill, colFlowAvg;

        // Empty non-player goods still update every rolling average and
        // reset all demand columns. Use the ordinary path on first bind and
        // when leaving a price band, so event construction stays in one place.
        internal bool TryRecordEmpty(int i, double cap)
        {
            if(colFlowAvg==null || colHhFill==null || Band[i]!=0)return false;
            double basis=Base[i];
            double price=Math.Min(Math.Min(cap,basis*PriceCurve.Ceiling),
                Math.Max(Math.Max(0,basis*PriceCurve.Floor),basis));
            RecordNoBuyers(i,0,0);
            LastPrice[i]=Price[i];
            Price[i]=price;
            Expected[i]+=.5*(price-Expected[i]);
            Smooth(colFlowAvg,i,0);
            return true;
        }

        // Every household bid was accepted, no seller posted and all fills
        // are zero. CurrentUse equals Quantity for these native orders. Each
        // positive sum is therefore exactly BuyTotal in original posting order.
        internal bool TryRecordUnserved(int i,double total)
        {
            if(colHhFill==null || double.IsInfinity(total))return false;
            Smooth(colExportAvg,i,0);
            Smooth(colSeedWaitAvg,i,0);
            colRecurring[i]=colUseWait[i]=colLocalWanted[i]=colLocalWait[i]=total;
            colBuyLocal[i]=Demand[i]=total;
            colBuildingUse[i]=colBudgetGap[i]=colBidGap[i]=0;
            colBldWait[i]=colExpWait[i]=Supply[i]=colSellOrd[i]=0;
            Fill[i]=colHhFill[i]=0;
            return true;
        }

        void RecordNoBuyers(int i,double supply,double normal)
        {
            Smooth(colExportAvg,i,0);
            Smooth(colSeedWaitAvg,i,0);
            colRecurring[i]=colUseWait[i]=colBuildingUse[i]=0;
            colLocalWanted[i]=colLocalWait[i]=colBudgetGap[i]=colBidGap[i]=0;
            colBldWait[i]=colExpWait[i]=colBuyLocal[i]=Demand[i]=0;
            Supply[i]=supply;
            colSellOrd[i]=normal;
            Fill[i]=colHhFill[i]=1;
        }

        public void RecordMarket(OrderBook book, Func<int, double> routeSeed = null, double[] useOrSeed = null)
        {
            int i = single ? 0 : book.State * width + book.Item;
            // A seller-only book still updates supply and normal output. Keep
            // the first call on the normal path to bind legacy columns in order.
            if(book.BuyCount==0 && colHhFill!=null)
            {
                RecordNoBuyers(i,book.OfferAtPrice??book.SellTotal,book.NormalTotal);
                return;
            }
            double recurring = 0, useWait = 0, industrial = 0, filled = 0, households = 0, hhGot = 0;
            double local = 0, exports = 0, seedWait = 0, wait = 0, expWait = 0, localWait = 0;
            double budgetGap = 0, bidGap = 0, localWanted = 0;
            int slot=0;
            foreach (ref readonly var buyer in book.Buyers)
            {
                int index=slot++;
                double q = buyer.Quantity, eligible = book.UniformFills ? buyer.Wanted : buyer.Demand(book.Price);
                double missing = Math.Max(0, eligible - buyer.Got);
                filled += buyer.Got;
                if (buyer.Type == Holder.Households)
                {
                    households += q;
                    hhGot += buyer.Got;
                    budgetGap += q - eligible;
                }
                else bidGap += q - eligible;

                if (buyer.Type == Holder.Trader)
                {
                    exports += eligible;
                    expWait += missing;
                    double seed = useOrSeed!=null ? useOrSeed[index] : buyer.Tag >= 0 && routeSeed != null ? routeSeed(buyer.Tag) : 0;
                    if (seed > 0) seedWait += Math.Min(missing, seed);
                }
                else
                {
                    local += q;
                    localWanted += eligible;
                    localWait += missing;
                    double use = Math.Min(eligible, useOrSeed?[index] ?? buyer.CurrentUse);
                    recurring += use;
                    useWait += Math.Max(0, use - buyer.Got);
                    if (buyer.Type == Holder.Building) industrial += use;
                }
                if (buyer.Type == Holder.Building || buyer.Type == Holder.Trader) wait += missing;
            }

            Smooth((colExportAvg ??= Column("exportAvg")), i, exports);
            Smooth((colSeedWaitAvg ??= Column("seedWaitAvg")), i, seedWait);
            (colRecurring ??= Column("recurring"))[i] = recurring;
            (colUseWait ??= Column("useWait"))[i] = useWait;
            (colBuildingUse ??= Column("buildingUse"))[i] = industrial;
            (colLocalWanted ??= Column("localWanted"))[i] = localWanted;
            (colLocalWait ??= Column("localWait"))[i] = localWait;
            (colBudgetGap ??= Column("budgetGap"))[i] = budgetGap;
            (colBidGap ??= Column("bidGap"))[i] = bidGap;
            Supply[i] = book.OfferAtPrice ?? book.SellTotal;
            (colSellOrd ??= Column("sellOrd"))[i] = book.NormalTotal;
            (colBldWait ??= Column("bldWait"))[i] = wait;
            (colExpWait ??= Column("expWait"))[i] = expWait;
            Demand[i] = book.BuyTotal;
            (colBuyLocal ??= Column("buyLocal"))[i] = local;
            Fill[i] = book.BuyTotal > 0 ? Math.Min(1, filled / book.BuyTotal) : 1;
            (colHhFill ??= Column("hhFill"))[i] = households > 0 ? Math.Min(1, hhGot / households) : 1;
        }

        public void StepPrice(OrderBook book, int band, double buy, double sell)
        {
            int i = single ? 0 : book.State * width + book.Item;
            LastPrice[i] = Price[i];
            Price[i] = book.Price;
            Expected[i] += .5 * (book.Price - Expected[i]);
            if (Band[i] == band) return;
            Band[i] = (sbyte)band;
            OnPriceChange?.Invoke(new PriceChange(book, band, buy, sell));
        }

        public void UpdatePrice(OrderBook book, double cover)
        {
            int i = single ? 0 : book.State * width + book.Item;
            StepPrice(book, book.Band(cover, Base[i]), Demand[i], Supply[i]);
            Smooth((colFlowAvg ??= Column("flowAvg")), i, book.SoldTotal + book.Rationed);
        }

        // buildingHistory(id, item) returns a mutable slot for this building's good.
        public void NoteSales(OrderBook book, Func<int, int, SellerHistory> buildingHistory, double[] traderSoldAvg)
        {
            foreach (ref readonly var seller in book.Sellers)
            {
                if (seller.Type == Holder.Building)
                {
                    var history = buildingHistory(seller.Id, book.Item);
                    double? old = history.SoldAverage;
                    history.SoldAverage = old.HasValue ? old.Value + (seller.Got - old.Value) / PriceCurve.OutputWindow : seller.Got;
                }
                else if (seller.Type == Holder.Trader && traderSoldAvg != null)
                {
                    int i = seller.Id * cells + book.State * width + book.Item;
                    if (traderSoldAvg[i] >= 0) Smooth(traderSoldAvg, i, seller.Got);
                    else traderSoldAvg[i] = seller.Got;
                }
            }
        }

        // Both adjustments are off in core/market/clearing.js. Never allocate a
        // history entry for an idle hook or change a trader's anchor.
        public void SellerUpdates(OrderBook book, double price, Func<int, int, SellerHistory> buildingHistory,
            double lookaheadWeeks = 0, double normalPriceDrift = 0)
        {
            if (lookaheadWeeks == 0 && normalPriceDrift == 0) return;
            foreach (ref readonly var seller in book.Sellers)
            {
                if (seller.Type != Holder.Building) continue;
                var history = buildingHistory(seller.Id, book.Item);
                if (lookaheadWeeks != 0)
                {
                    double end = seller.Quantity - seller.Got;
                    double delta = (end - (history.PreviousShelf ?? end)) / Math.Max(1e-9, seller.Sales);
                    double trend = history.Trend ?? 0;
                    history.Trend = trend + .3 * (delta - trend);
                    history.PreviousShelf = end;
                }
                if (normalPriceDrift != 0)
                {
                    double anchor = history.Anchor ?? Base[book.State * width + book.Item];
                    history.Anchor = anchor + normalPriceDrift * (price - anchor);
                }
            }
        }
    }
}
