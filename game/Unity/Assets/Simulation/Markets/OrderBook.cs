using System;
using System.Collections.Generic;

namespace Ledger.Simulation.Markets
{
    // IDs follow core/money.js, core/market/rationing.js and core/state.js.
    public enum Holder { None, Building, Households, Owners, Treasury, Trader, Site, Overseas }
    public enum BuyerClass { Store, Elite, Household, Building, Trader, Site }
    public enum EconomicSystem { Traditional, Market, Mixed, Planned }

    public struct Buy
    {
        public Holder Type;
        public BuyerClass Class;
        public int Id, Profession, Building, Tag;
        public double Quantity, CurrentUse, Bid, Wanted, Got;
        internal double Priority;

        internal double Demand(double price) => price <= Bid ? Quantity :
            Type == Holder.Households ? Quantity * Bid / price : 0;
    }

    public struct Sell
    {
        public Holder Type;
        public int Id, Tag;
        public double Quantity, Sales, Anchor, Trend, Output, Offered, Got;
        internal double Price, Normal;
    }

    // Identical trader bids share one price probe. Sum original quantities
    // in posting order and ration the original rows when supply is positive.
    internal interface ITiedServiceOrders
    {
        double AddTo(double prefix);
        (double Got,double Min,double Max) Allocate(double supply,double demand);
    }

    // Policy is resolved by the caller for this nation and item. Only matching
    // decree building indices belong in BlockedBuildings.
    public struct RationPolicy
    {
        public EconomicSystem Law;
        public bool Staple;
        public string[] PlanOrder;
        public ISet<int> BlockedBuildings;
        public object ReportContext;
        internal ITiedServiceOrders TiedService;
        public Action<object, OrderBook, EconomicSystem, double, double, double> OnRation;
    }

    public sealed class OrderBook : IComparer<int>
    {
        public int State { get; private set; }
        public int Item { get; private set; }
        public bool IsService { get; private set; }
        public int BuyCount { get; private set; }
        public int SellCount { get; private set; }
        public double BuyTotal { get; private set; }
        public double SellTotal { get; private set; }
        public double Price { get; private set; }
        public double Rationed { get; private set; }
        // Keep both sums. Rounding after pro-rating sellers can leave their
        // total a few ulps away from the sum of the buyer fills.
        internal bool UniformFills { get; private set; }
        internal bool AllUnserved => SellCount==0 && Price<=lowestBid && BuyTotal>1e-12;
        internal double BuyerFill { get; private set; }
        internal double SellerFill { get; private set; }
        public double SoldTotal { get; private set; }
        public double ShelfLeft { get; private set; }
        public double NormalTotal { get; private set; }
        public double? OfferAtPrice { get; private set; }
        public ReadOnlySpan<Buy> Buyers => buyers.AsSpan(0, BuyCount);
        public ReadOnlySpan<Sell> Sellers => sellers.AsSpan(0, SellCount);
        double lowestBid,highestBid;
        bool hasHouseholds;
        Buy[] buyers;
        Sell[] sellers;
        int[] queue;
        // Pack only books that actually enter bisection. Small books already
        // fit in a few cache lines. The final recording pass uses the full rows.
        const int PackAt=8;
        (double Quantity,double Bid,bool Household)[] bids;
        (double Quantity,double Normal,double Price,double Ceiling)[] asks;

        // A packed book can be revisited dozens of times between the same
        // two bids. Cache only intervals with no price-sensitive households.
        double demandAbove, demandThrough, demandAtInterval, householdLimit;

        void PrepareSearch(in PriceCurve curve)
        {
            demandAbove=demandThrough=0;
            // The extrema alone answer every query for a common industrial
            // bid (including large freight batches). Keep the original rows.
            if(BuyCount>=PackAt && (hasHouseholds || lowestBid!=highestBid))
            {
                householdLimit=double.PositiveInfinity;
                if(bids==null || bids.Length<BuyCount)bids=new (double,double,bool)[buyers.Length];
                for(int i=0;i<BuyCount;i++)
                {
                    ref readonly var b=ref buyers[i];
                    if(b.Type==Holder.Households)householdLimit=Math.Min(householdLimit,b.Bid);
                    bids[i]=(b.Quantity,b.Bid,b.Type==Holder.Households);
                }
            }
            if(SellCount>=PackAt)
            {
                if(asks==null || asks.Length<SellCount)asks=new (double,double,double,double)[sellers.Length];
                for(int i=0;i<SellCount;i++)
                {
                    ref readonly var a=ref sellers[i];
                    asks[i]=(a.Quantity,a.Normal,a.Price,a.Price*curve.Top);
                }
            }
        }

        double SearchDemand(double p)
        {
            if(p<=lowestBid)return BuyTotal;
            if(!hasHouseholds && (p>highestBid || lowestBid==highestBid))return 0;
            if(BuyCount<PackAt)
            {
                double sum=0;
                for(int i=0;i<BuyCount;i++)sum+=buyers[i].Demand(p);
                return sum;
            }
            double total=0;
            if(!(p<=householdLimit))
            {
                for(int i=0;i<BuyCount;i++)
                {
                    ref readonly var b=ref bids[i];
                    total+=p<=b.Bid ? b.Quantity : b.Household ? b.Quantity*b.Bid/p : 0;
                }
                return total;
            }
            if(p>demandAbove && p<=demandThrough)return demandAtInterval;
            double above=double.NegativeInfinity, through=double.PositiveInfinity;
            for(int i=0;i<BuyCount;i++)
            {
                ref readonly var b=ref bids[i];
                if(p<=b.Bid)
                {
                    total+=b.Quantity;
                    if(b.Bid<through)through=b.Bid;
                }
                else if(b.Bid>above)above=b.Bid;
            }
            demandAbove=above;
            demandThrough=through;
            demandAtInterval=total;
            return total;
        }

        bool CoversDemand(double p,in PriceCurve curve,double wanted)
        {
            // With finite positive quantities each offer is nonnegative, even
            // if a reserve overflows. A later seller cannot undo coverage.
            bool finite=SellTotal<double.PositiveInfinity;
            if(finite && wanted==0)return true;
            if(SellCount<PackAt)return Supply(p,curve)>=wanted;
            double total=0,last=double.NaN,reserve=0;
            for(int j=0;j<SellCount;j++)
            {
                ref readonly var a=ref asks[j];
                double amount=a.Quantity;
                if(p<a.Ceiling)
                {
                    if(last!=a.Price)
                    {
                        last=a.Price;
                        reserve=curve.Cover*curve.ReserveRatio(p/last);
                    }
                    double keep=a.Normal*reserve;
                    if(keep>0)amount=Math.Max(0,amount-keep);
                }
                total+=amount;
                if(finite && total>=wanted)return true;
            }
            return total>=wanted;
        }
        static readonly string[] Plan = { "hh_staple", "state", "industry", "other" };

        public OrderBook(int capacity = 64)
        {
            buyers = new Buy[Math.Max(1, capacity)];
            sellers = new Sell[buyers.Length];
            queue = new int[buyers.Length];
            Reset(-1, -1, false);
        }

        public void Reset(int state, int item, bool service)
        {
            State = state;
            Item = item;
            IsService = service;
            BuyCount = SellCount = 0;
            lowestBid=double.PositiveInfinity;
            highestBid=0;hasHouseholds=false;
            BuyTotal = SellTotal = Price = Rationed = SoldTotal = ShelfLeft = NormalTotal = 0;
            UniformFills = false;
            OfferAtPrice = null;
        }

        public int AddBuy(Holder type, int id, double quantity, double bid, BuyerClass cls,
            int profession = -1, int building = -1, int tag = -1, double? currentUse = null)
        {
            if (!(quantity > 0)) return -1;
            if (BuyCount == buyers.Length)
            {
                Array.Resize(ref buyers, BuyCount * 2);
                Array.Resize(ref queue, buyers.Length);
            }
            UniformFills = false;
            buyers[BuyCount] = new Buy { Type = type, Id = id, Quantity = quantity, Bid = bid, Class = cls,
                Profession = profession, Building = building, Tag = tag, CurrentUse = currentUse ?? quantity };
            BuyTotal += quantity;
            lowestBid=Math.Min(lowestBid,bid);
            if(bid>highestBid)highestBid=bid;
            if(type==Holder.Households)hasHouseholds=true;
            return BuyCount++;
        }

        // With no seller, a mixed book needs the trader bid for its price
        // extrema and eligibility, but there is no priority competition.
        internal void AppendUnservedFreight(double total,double quantity,double bid)
        {
            AddBuy(Holder.Trader,-1,quantity,bid,BuyerClass.Trader);
            BuyTotal=total; // Computed one order at a time, including the prefix.
        }

        public int AddSell(Holder type, int id, double quantity, int tag = -1, double sales = -1,
            double anchor = 0, double trend = 0, double? output = null)
        {
            if (!(quantity > 0)) return -1;
            if (SellCount == sellers.Length) Array.Resize(ref sellers, SellCount * 2);
            UniformFills = false;
            sellers[SellCount] = new Sell { Type = type, Id = id, Quantity = quantity, Tag = tag,
                Sales = sales, Anchor = anchor, Trend = trend, Output = output ?? sales };
            SellTotal += quantity;
            return SellCount++;
        }

        internal void SetSiteFill(int i, double amount)
        {
            if ((uint)i >= BuyCount || buyers[i].Type != Holder.Site || !IsService)
                throw new InvalidOperationException("Expected construction point order");
            UniformFills = false;
            buyers[i].Got = amount;
        }

        public void ClearFixed()
        {
            UniformFills = false;
            double r = BuyTotal <= SellTotal ? (SellTotal > 0 ? BuyTotal / SellTotal : 0) : SellTotal / BuyTotal;
            for (int i = 0; i < BuyCount; i++)
                buyers[i].Got = BuyTotal <= SellTotal ? buyers[i].Quantity : buyers[i].Quantity * r;
            for (int i = 0; i < SellCount; i++)
                sellers[i].Got = BuyTotal <= SellTotal ? Math.Min(sellers[i].Quantity, sellers[i].Quantity * r) : sellers[i].Quantity;
        }

        double Supply(double p, in PriceCurve curve, bool record = false)
        {
            double total = 0, last = double.NaN, ratio = 0;
            for (int j = 0; j < SellCount; j++)
            {
                ref Sell s = ref sellers[j];
                double amount = s.Quantity;
                if (p < s.Price * curve.Top)
                {
                    if (last != s.Price)
                    {
                        last = s.Price;
                        ratio = curve.ReserveRatio(p / last);
                    }
                    double keep = s.Normal * (curve.Cover * ratio);
                    if (keep > 0) amount = Math.Max(0, amount - keep);
                }
                if (record) s.Offered = amount;
                total += amount;
            }
            return total;
        }

        double Demand(double p)
        {
            // All buyers accept this price. BuyTotal was summed in posting
            // order, exactly as the full demand scan would do.
            if(p<=lowestBid)return BuyTotal;
            // Only households continue buying above their posted bid.
            if(!hasHouseholds && p>highestBid)return 0;
            double total = 0;
            for (int i = 0; i < BuyCount; i++) total += buyers[i].Demand(p);
            return total;
        }

        public double ClearUniform(double basis, PriceCurve curve, RationPolicy policy,
            double current = 0, double cap = double.PositiveInfinity, double floor = 0)
        {
            if (IsService && curve.Cover != PriceCurve.ServiceCover)
                curve = new PriceCurve(curve.Cover, curve.Eta, true);
            floor = Math.Max(floor, basis * PriceCurve.Floor);
            cap = Math.Min(cap, basis * PriceCurve.Ceiling);
            if(BuyCount==0 && SellCount==0)
            {
                BuyerFill=SellerFill=NormalTotal=Rationed=SoldTotal=ShelfLeft=0;
                OfferAtPrice=0;
                UniformFills=true;
                return Price=Math.Min(cap,Math.Max(floor,basis));
            }
            double minAnchor = double.PositiveInfinity, lowAsk = double.PositiveInfinity, top = 0;
            NormalTotal = 0;
            for (int j = 0; j < SellCount; j++)
            {
                ref Sell s = ref sellers[j];
                s.Price = s.Anchor > 0 ? s.Anchor : basis;
                s.Normal = s.Sales >= 0 ? s.Sales : s.Quantity / curve.Cover;
                NormalTotal += s.Output >= 0 ? s.Output : s.Normal;
                minAnchor = Math.Min(minAnchor, s.Price);
                top = Math.Max(top, s.Price * curve.Top);
                lowAsk = Math.Min(lowAsk, curve.ShelfPrice(s.Price, s.Quantity, s.Normal));
            }
            if (!(top > 0)) top = basis * curve.Top;
            double p;
            // Equal effective bounds pin the price. All orders still enter ordinary rationing.
            if (floor == cap && current == floor && floor > 0 && floor < double.PositiveInfinity &&
                basis > 0 && top < double.PositiveInfinity && lowAsk < double.PositiveInfinity) p = floor;
            else if (BuyCount == 0 && SellTotal <= 0) p = basis;
            else if (SellTotal <= 0)
            {
                double maxBid=highestBid;
                p = maxBid > 0 ? Math.Min(top, maxBid) : current > 0 ? current : basis;
            }
            // Finite positive sellers always cover zero demand at the lower
            // probe. Preserve the same endpoint and shelf floor without a scan.
            else if(BuyCount==0 && SellTotal<double.PositiveInfinity)
            {
                double lo=Math.Max(floor,minAnchor*.001);
                p=Math.Max(lo>=top ? top : lo,lowAsk);
            }
            else if (Demand(top) > SellTotal * (1 + 1e-12) + 1e-12) p = top;
            else
            {
                double lo = Math.Max(floor, minAnchor * .001), hi = top;
                if (lo >= hi) p = hi;
                else if (Supply(lo, curve) >= Demand(lo)) p = lo;
                else
                {
                    PrepareSearch(curve);
                    // Single-seller searches use the same geometric probes and
                    // rounding, with the fixed ask entirely outside the scans.
                    bool single=SellCount==1;
                    ref readonly var first=ref sellers[0];
                    double ceiling=first.Price*curve.Top;
                    for (int step = 0; step < 60; step++)
                    {
                        double mid = Math.Sqrt(lo * hi);
                        // Once rounding leaves both bounds unchanged, all
                        // remaining iterations would compare the same orders.
                        double wantedAtMid=mid<=lowestBid ? BuyTotal : SearchDemand(mid);
                        bool covered;
                        if(single)
                        {
                            double amount=first.Quantity;
                            if(mid<ceiling)
                            {
                                double keep=first.Normal*(curve.Cover*curve.ReserveRatio(mid/first.Price));
                                if(keep>0)amount=Math.Max(0,amount-keep);
                            }
                            covered=amount>=wantedAtMid;
                        }
                        else covered=CoversDemand(mid,curve,wantedAtMid);
                        if (covered)
                        {
                            if (mid == hi) break;
                            hi = mid;
                        }
                        else
                        {
                            if (mid == lo) break;
                            lo = mid;
                        }
                    }
                    // Preserve a discontinuous industrial order at its exact bid.
                    double bid = -1;
                    if(!hasHouseholds && lowestBid==highestBid)
                    {
                        if(lowestBid>=lo && lowestBid<hi)bid=lowestBid;
                    }
                    else for (int i = 0; i < BuyCount; i++)
                    {
                        double x = buyers[i].Bid;
                        if (buyers[i].Type != Holder.Households && x >= lo && x < hi && x > bid) bid = x;
                    }
                    p = bid > 0 ? bid : hi;
                }
                p = Math.Max(p, lowAsk);
            }
            Price = p = Math.Min(cap, Math.Max(floor, p));
            // Every posted quantity is positive. With all bids accepted,
            // BuyTotal is the exact posting-order Wanted sum. If there is
            // no seller and demand exceeds the ration epsilon, every fill
            // fraction is zero, independent of policy or queue ordering.
            if(AllUnserved)
            {
                OfferAtPrice=0;
                for(int i=0;i<BuyCount;i++)
                {
                    ref Buy b=ref buyers[i];
                    b.Wanted=b.Quantity;
                    b.Got=0;
                }
                policy.OnRation?.Invoke(policy.ReportContext,this,policy.Law,BuyTotal,0,0);
                Rationed=BuyTotal;
                SoldTotal=BuyerFill=SellerFill=ShelfLeft=0;
                UniformFills=true;
                return Price;
            }
            double offered = Supply(p, curve, true), wanted = 0;
            OfferAtPrice = offered;
            for (int i = 0; i < BuyCount; i++)
            {
                ref Buy b = ref buyers[i];
                b.Got = b.Wanted = b.Demand(p);
                wanted += b.Wanted;
            }
            if(SellCount==0 && policy.TiedService!=null && BuyCount>1 && buyers[BuyCount-1].Wanted>0)
            {
                // Some earlier bids were rejected. The eligible sum must
                // start at that smaller prefix, never add a block subtotal.
                double prefix=0;
                for(int i=0;i<BuyCount-1;i++)prefix+=buyers[i].Wanted;
                wanted=policy.TiedService.AddTo(prefix);
            }
            double sold = wanted;
            if (wanted > offered * (1 + 1e-12) + 1e-12) sold = Allocate(policy, offered, wanted);
            Rationed = wanted - sold;
            SoldTotal = Math.Min(sold, offered);
            double ratio = offered > 0 ? SoldTotal / offered : 0;
            BuyerFill = sold;
            SellerFill = 0;
            ShelfLeft = 0;
            for (int j = 0; j < SellCount; j++)
            {
                ref Sell seller = ref sellers[j];
                seller.Got = seller.Offered * ratio;
                SellerFill += seller.Got;
                ShelfLeft += seller.Quantity - seller.Got;
            }
            UniformFills = true;
            return Price;
        }

        public int Band(double cover, double basis)
        {
            if (Rationed > 1e-12 && Price >= basis * PriceCurve.Ceiling * (1 - 1e-9)) return 1;
            return ShelfLeft > 1e-9 && ShelfLeft > 2 * cover * NormalTotal ? -1 : 0;
        }

        int IComparer<int>.Compare(int a, int b)
        {
            int cmp = buyers[a].Priority.CompareTo(buyers[b].Priority);
            return cmp == 0 ? a.CompareTo(b) : cmp;
        }

        int PlanRank(Buy b, RationPolicy policy)
        {
            string token = !IsService && policy.Staple && (b.Class == BuyerClass.Household || b.Class == BuyerClass.Elite)
                && (b.Type == Holder.Households || b.Type == Holder.Owners) ? "hh_staple" :
                b.Class == BuyerClass.Store || b.Type == Holder.Treasury ? "state" :
                b.Class == BuyerClass.Building ? "industry" : "other";
            string[] order = policy.PlanOrder ?? Plan;
            int rank = Array.IndexOf(order, token);
            if (rank < 0) rank = Array.IndexOf(order, "other");
            return rank < 0 ? order.Length : rank;
        }

        double Allocate(RationPolicy policy, double supply, double demand)
        {
            if(SellCount!=0 && policy.TiedService!=null)
            {
                var result=policy.TiedService.Allocate(supply,demand);
                if(result.Got>supply*(1+1e-9)+1e-12)throw new InvalidOperationException("Rations exceed offers");
                policy.OnRation?.Invoke(policy.ReportContext,this,policy.Law,demand-supply,result.Min,result.Max);
                return result.Got;
            }
            int count = 0;
            bool sorted = true;
            for (int i = 0; supply!=0 && i < BuyCount; i++)
            {
                ref Buy b = ref buyers[i];
                b.Got = 0;
                if (policy.Law == EconomicSystem.Traditional)
                {
                    if (b.Class == BuyerClass.Building && policy.BlockedBuildings?.Contains(b.Building) == true) continue;
                    b.Priority = b.Class == BuyerClass.Store ? 0 : b.Class == BuyerClass.Elite ? 1 : 2;
                }
                else if (policy.Law == EconomicSystem.Planned) b.Priority = PlanRank(b, policy);
                else b.Priority = double.IsNaN(b.Bid) || double.IsInfinity(b.Bid) ? double.PositiveInfinity : -b.Bid;
                if (count > 0 && b.Priority < buyers[queue[count - 1]].Priority) sorted = false;
                queue[count++] = i;
            }
            // The queue is built in index order, the tie break for equal priorities.
            if (supply > 0 && !sorted) Array.Sort(queue, 0, count, this);
            double left = supply;
            for (int start = 0; start < count && left > 0;)
            {
                int end = start;
                double total = 0;
                // When the entire queue is one priority in posting order,
                // demand already sums exactly this sequence of Wanted values.
                if(start==0 && sorted && count==BuyCount && buyers[0].Priority==buyers[count-1].Priority)
                {
                    end=count;
                    total=demand;
                }
                else while (end < count && buyers[queue[end]].Priority == buyers[queue[start]].Priority)
                    total += buyers[queue[end++]].Wanted;
                bool full = total <= left;
                double share = full ? 1 : left / total, sum = 0;
                for (int k = start; k < end; k++)
                {
                    ref Buy b = ref buyers[queue[k]];
                    b.Got = full ? b.Wanted : k == end - 1 ? Math.Min(b.Wanted, Math.Max(0, left - sum)) : b.Wanted * share;
                    sum += b.Got;
                }
                left = full ? left - total : 0;
                start = end;
            }
            double got = 0, min = 1, max = 0;
            for (int i = 0; i < BuyCount; i++)
            {
                ref Buy b = ref buyers[i];
                // Empty offers have no priority contest. Clear fills in this
                // validation pass and keep the ordinary ration report.
                if(supply==0)b.Got=0;
                if (!(b.Got >= 0) || b.Got > b.Wanted * (1 + 1e-9) + 1e-12)
                    throw new InvalidOperationException("Invalid ration for buyer " + i);
                got += b.Got;
                double fill = b.Wanted > 0 ? b.Got / b.Wanted : 1;
                min = Math.Min(min, fill);
                max = Math.Max(max, fill);
            }
            if (got > supply * (1 + 1e-9) + 1e-12) throw new InvalidOperationException("Rations exceed offers");
            policy.OnRation?.Invoke(policy.ReportContext, this, policy.Law, demand - supply, min, max);
            return got;
        }
    }
}
