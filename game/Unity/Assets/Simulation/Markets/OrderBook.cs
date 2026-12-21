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

    // Policy is resolved by the caller for this nation and item. Only matching
    // decree building indices belong in BlockedBuildings.
    public struct RationPolicy
    {
        public EconomicSystem Law;
        public bool Staple;
        public string[] PlanOrder;
        public ISet<int> BlockedBuildings;
        public object ReportContext;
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

        void PrepareSearch(in PriceCurve curve)
        {
            if(BuyCount>=PackAt)
            {
                if(bids==null || bids.Length<BuyCount)bids=new (double,double,bool)[buyers.Length];
                for(int i=0;i<BuyCount;i++)
                {
                    ref readonly var b=ref buyers[i];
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
            if(BuyCount<PackAt)return Demand(p);
            if(p<=lowestBid)return BuyTotal;
            if(!hasHouseholds && p>highestBid)return 0;
            double total=0;
            for(int i=0;i<BuyCount;i++)
            {
                ref readonly var b=ref bids[i];
                total+=p<=b.Bid ? b.Quantity : b.Household ? b.Quantity*b.Bid/p : 0;
            }
            return total;
        }

        double SearchSupply(double p,in PriceCurve curve)
        {
            if(SellCount==1)
            {
                ref readonly var a=ref sellers[0];
                if(!(p<a.Price*curve.Top))return a.Quantity;
                double keep=a.Normal*(curve.Cover*curve.ReserveRatio(p/a.Price));
                return keep>0 ? Math.Max(0,a.Quantity-keep) : a.Quantity;
            }
            if(SellCount<PackAt)return Supply(p,curve);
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
            }
            return total;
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

        // After Supply has recorded the trial offers, subtract every new
        // receipt before counting what that seller could export at this price.
        double Exportable(Sell[] opening)
        {
            double total=0;
            for(int i=0;i<opening.Length;i++)
                total+=Math.Max(0,sellers[i].Offered-(sellers[i].Quantity-opening[i].Quantity));
            return total;
        }

        // At a mixed market, only orders that can use this price's offers
        // may press the price upward. Keep original bids for legal rationing.
        double CompatibleDemand(double p,in PriceCurve curve,Sell[] opening,out double supply)
        {
            supply=Supply(p,curve,true);
            double local=0,exports=0;
            for(int i=0;i<BuyCount;i++)
            {
                ref readonly var b=ref buyers[i];
                if(b.Type==Holder.Trader)exports+=b.Demand(p);
                else local+=b.Demand(p);
            }
            return local+Math.Min(exports,Exportable(opening));
        }

        // Cheap local-only receipts can meet all local demand before an
        // opening seller releases a single unit. Within the same price search,
        // find the cheapest additional opening offers the exporters can buy.
        // Stop at the first price that would reduce any eligible local order.
        double OpeningPrice(double price,double ceiling,in PriceCurve curve,Sell[] opening)
        {
            if(!(ceiling>price) || opening.Length==0)return price;
            double exports=0,local=0;
            for(int i=0;i<BuyCount;i++)
            {
                ref readonly var b=ref buyers[i];
                double q=b.Demand(price);
                if(!(q>0))continue;
                if(b.Type==Holder.Trader)exports+=q;
                else
                {
                    local+=q;
                    ceiling=Math.Min(ceiling,b.Bid);
                }
            }
            if(!(ceiling>price && exports>0))return price;
            double supply=Supply(price,curve,true);
            double eligible=Exportable(opening);
            if(exports<=eligible || supply<local+eligible)return price;
            // Opening offers increase with price and affordable export bids
            // only decrease. Their crossing or the last affordable bid gives
            // the maximum compatible quantity. Do not run another allocation.
            double lo=price,hi=ceiling;
            for(int step=0;step<60;step++)
            {
                double mid=Math.Sqrt(lo*hi);
                if(mid==lo || mid==hi)break;
                Supply(mid,curve,true);
                if(Exportable(opening)>=ExportDemand(mid))hi=mid;
                else lo=mid;
            }
            double candidate=hi;
            for(int i=0;i<BuyCount;i++)
            {
                ref readonly var b=ref buyers[i];
                if(b.Type==Holder.Trader && b.Bid>=lo && b.Bid<hi)candidate=b.Bid;
            }
            double offered=Supply(candidate,curve,true);
            double executable=Math.Min(Exportable(opening),ExportDemand(candidate));
            return executable>eligible+1e-12 && offered>=local+executable ? candidate : price;
        }

        double ExportDemand(double price)
        {
            double total=0;
            for(int i=0;i<BuyCount;i++)
                if(buyers[i].Type==Holder.Trader)total+=buyers[i].Demand(price);
            return total;
        }

        public double ClearUniform(double basis, PriceCurve curve, RationPolicy policy,
            double current = 0, double cap = double.PositiveInfinity, double floor = 0, double? bookedPrice = null, Sell[] openingOffers = null)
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
                return Price=bookedPrice??Math.Min(cap,Math.Max(floor,basis));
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
            bool mixed=false;
            if(openingOffers!=null)
                for(int i=0;i<BuyCount && !mixed;i++)mixed=buyers[i].Type==Holder.Trader;
            double p;
            if (bookedPrice.HasValue) p=bookedPrice.Value;
            else if (BuyCount == 0 && SellTotal <= 0) p = basis;
            else if (SellTotal <= 0)
            {
                double maxBid=highestBid;
                p = maxBid > 0 ? Math.Min(top, maxBid) : current > 0 ? current : basis;
            }
            else if ((mixed?CompatibleDemand(top,curve,openingOffers,out _):Demand(top)) > SellTotal * (1 + 1e-12) + 1e-12) p = top;
            else
            {
                double lo = Math.Max(floor, minAnchor * .001), hi = top;
                if (lo >= hi) p = hi;
                else if (mixed ? CompatibleDemand(lo,curve,openingOffers,out double lowSupply)<=lowSupply :
                    Supply(lo, curve) >= Demand(lo)) p = lo;
                else
                {
                    if(!mixed)PrepareSearch(curve);
                    for (int step = 0; step < 60; step++)
                    {
                        double mid = Math.Sqrt(lo * hi);
                        // Once rounding leaves both bounds unchanged, all
                        // remaining iterations would compare the same orders.
                        if (mixed ? CompatibleDemand(mid,curve,openingOffers,out double midSupply)<=midSupply :
                            SearchSupply(mid, curve) >= SearchDemand(mid))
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
                    for (int i = 0; i < BuyCount; i++)
                    {
                        double x = buyers[i].Bid;
                        if (buyers[i].Type != Holder.Households && x >= lo && x < hi && x > bid) bid = x;
                    }
                    p = bid > 0 ? bid : hi;
                }
                p = Math.Max(p, lowAsk);
            }
            Price = p = bookedPrice ?? Math.Min(cap, Math.Max(floor, p));
            if(mixed)p=Price=OpeningPrice(p,Math.Min(top,cap),curve,openingOffers);
            double offered = Supply(p, curve, true), wanted = 0, committed = 0;
            OfferAtPrice = offered;
            for (int i = 0; i < BuyCount; i++)
            {
                ref Buy b = ref buyers[i];
                if (bookedPrice.HasValue && b.Type==Holder.Trader)
                {
                    committed+=b.Quantity;
                    b.Got=b.Wanted=0;
                    continue;
                }
                b.Got = b.Wanted = b.Demand(p);
                wanted += b.Wanted;
            }
            double sold = wanted;
            double free=Math.Max(0,offered-committed);
            if (committed>offered*(1+1e-9)+1e-12) throw new InvalidOperationException("Freight overbooked");
            double exportLimit=double.PositiveInfinity;
            bool constrained=false;
            if(openingOffers!=null)
            {
                double requested=0;
                for(int i=0;i<BuyCount;i++)if(buyers[i].Type==Holder.Trader)requested+=buyers[i].Wanted;
                if(requested>0)
                {
                    exportLimit=Exportable(openingOffers);
                    constrained=requested>exportLimit;
                }
            }
            if (constrained || wanted > free * (1 + 1e-12) + 1e-12)
                sold = Allocate(policy, free, wanted,exportLimit);
            Rationed = wanted - sold;
            if (committed>0)
            {
                sold=0;
                for(int i=0;i<BuyCount;i++)
                {
                    if(buyers[i].Type==Holder.Trader) buyers[i].Got=buyers[i].Wanted=buyers[i].Quantity;
                    sold+=buyers[i].Got;
                }
            }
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

        // Newly received lots can serve local buyers only. When ordinary
        // proportional fills would export a receipt, shift the seller mix to
        // opening offers, then scale tied export awards to executable supply.
        internal void ProtectOpeningLots(int opening, Sell[] prior=null)
        {
            if((opening>=SellCount && prior==null) || !(SellerFill>0 && BuyerFill>0))return;
            double Eligible(int i) => i>=opening ? 0 : prior==null ? sellers[i].Offered :
                Math.Max(0,sellers[i].Offered-(sellers[i].Quantity-prior[i].Quantity));
            double exports=0,available=0,used=0;
            for(int i=0;i<BuyCount;i++)if(buyers[i].Type==Holder.Trader)exports+=buyers[i].Got;
            if(!(exports>0))return;
            for(int i=0;i<opening;i++)
            {
                double eligible=Eligible(i);
                available+=eligible;
                used+=Math.Min(eligible,sellers[i].Got);
            }
            double required=exports*(SellerFill/BuyerFill);
            if(required<=used)return;
            double assigned=Math.Min(available,required);
            double local=Math.Max(0,SellerFill-required);
            double ratio=assigned/required;
            double imported=SellerFill-used;
            BuyerFill=SellerFill=ShelfLeft=0;
            for(int i=0;i<BuyCount;i++)
            {
                if(buyers[i].Type==Holder.Trader)buyers[i].Got*=ratio;
                BuyerFill+=buyers[i].Got;
            }
            for(int i=0;i<SellCount;i++)
            {
                ref var a=ref sellers[i];
                double eligible=Eligible(i);
                double incoming=Math.Max(0,a.Got-eligible);
                a.Got=(available>0?eligible*(assigned/available):0) +
                    (imported>0?incoming*(local/imported):0);
                SellerFill+=a.Got;
                ShelfLeft+=a.Quantity-a.Got;
            }
            Rationed+=exports*(1-ratio);
            SoldTotal=SellerFill;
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

        double Allocate(RationPolicy policy, double supply, double demand,double exportLimit)
        {
            int count = 0;
            bool sorted = true;
            for (int i = 0; i < BuyCount; i++)
            {
                ref Buy b = ref buyers[i];
                b.Got = 0;
                // With no stock there is no priority contest. Still verify
                // fills below and emit the usual ration report.
                if(supply==0)continue;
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
                while (end < count && buyers[queue[end]].Priority == buyers[queue[start]].Priority)
                    total += buyers[queue[end++]].Wanted;
                bool full = total <= left;
                double share = full ? 1 : left / total, sum = 0;
                // Apply the export ceiling within each legal priority tier.
                // Any incompatible units stay available to local bids in this
                // tier and then lower tiers, at the same clearing price.
                if(!double.IsPositiveInfinity(exportLimit))
                {
                    double exports=0,local=0;
                    for(int k=start;k<end;k++)
                    {
                        ref var b=ref buyers[queue[k]];
                        if(b.Type==Holder.Trader)exports+=b.Wanted;
                        else local+=b.Wanted;
                    }
                    double granted=Math.Min(exportLimit,exports*share);
                    double exportShare=exports>0?granted/exports:0;
                    double localShare=local>0?Math.Min(1,Math.Max(0,left-granted)/local):0;
                    for(int k=start;k<end;k++)
                    {
                        ref var b=ref buyers[queue[k]];
                        b.Got=b.Wanted*(b.Type==Holder.Trader?exportShare:localShare);
                        sum+=b.Got;
                    }
                    left=Math.Max(0,left-sum);
                    exportLimit=Math.Max(0,exportLimit-granted);
                    start=end;
                    continue;
                }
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
                if (!(b.Got >= 0) || b.Got > b.Wanted * (1 + 1e-9) + 1e-12)
                    throw new InvalidOperationException("Invalid ration for buyer " + i);
                got += b.Got;
                double fill = b.Wanted > 0 ? b.Got / b.Wanted : 1;
                min = Math.Min(min, fill);
                max = Math.Max(max, fill);
            }
            if (got > supply * (1 + 1e-9) + 1e-12) throw new InvalidOperationException("Rations exceed offers");
            double shortage=demand-(double.IsPositiveInfinity(exportLimit)?supply:got);
            if(shortage>0)policy.OnRation?.Invoke(policy.ReportContext, this, policy.Law, shortage, min, max);
            return got;
        }
    }
}
