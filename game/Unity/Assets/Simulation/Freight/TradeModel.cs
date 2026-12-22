using System;
using System.Runtime.CompilerServices;
using Ledger.Simulation.Markets;

namespace Ledger.Simulation
{
    // Merchant orders. Each market has one stock target covering all its sales.
    // Merchants fill what local output and stock leave open, at the price that
    // the suppliers needed to cover it would accept.
    public static class TradeModel
    {
        internal const double Tier=.03, Step=.02, Weeks=8, Eps=1e-12;
        // Shipments below this size are not worth a booking.
        internal const double Minimum=.01;

        public static double CashScale(double cash,double needed) =>
            !(needed>0) ? 1 : !(cash>0) ? 0 : Math.Min(1,cash/needed);

        static readonly ConditionalWeakTable<GameTables,PriceCurve[]> Curves=new ConditionalWeakTable<GameTables,PriceCurve[]>();
        internal static PriceCurve[] Prices(GameTables tables) => Curves.GetValue(tables,BuildCurves);
        static PriceCurve[] BuildCurves(GameTables tables)
        {
            var all=new PriceCurve[tables["goods"].Count];
            for(int g=0;g<all.Length;g++)
            {
                var row=tables["goods"][g];
                all[g]=PriceCurve.ForGood((string)row["id"],(string)row["spoil"],
                    (double?)row["spoilWeek"]??0,(double?)row["cover"]??0,(double?)row["eta"]??0);
            }
            return all;
        }
        internal const int Rounds=16;

        // This week's values by state and good, in local currency. Written by
        // planning and read by the clearing of the same week. Never saved.
        internal sealed class Values
        {
            internal double[] Parity,Worth;
        }

        internal struct Cell
        {
            // The state behind this cell, so results never depend on route order.
            internal int Id;
            internal double Base,Cover,Sales,Local,Output,Idle,Stock,Held,Position,Price;
            // Stock politics keeps off the market, and a legal price limit.
            internal double Withheld,Cap;
            // Goods already moving in or out, on any route, current or not.
            internal bool Arriving,Leaving;
            // Overseas ends have a recent flow and a linear price response.
            internal int Sea;
            internal double Flow,Slope;
            internal double Parity,Replace;
            // Working fields for one good.
            internal double Booked,Taken,First,Bid,Last,Asked,Give,Own,Keep,Low;
            // Suppliers already considered cover a share of the weekly need.
            // Wait is the sum of those shares times their delivery weeks.
            internal double Met,Wait;
            // Pace is the cheapest supplier's delivery time, Slow the longest.
            // Far also counts suppliers left out of the price.
            internal int Pace,Slow,Far,Start,Count,Head;
            // Quiet markets already have enough coming at the lowest price
            // and the longest delivery. They can never order this week.
            internal bool Seen,Raised,In,Out,Done,Known,Quiet,Dirty;
            internal double Value => Math.Max(Price,Replace);
            internal double Short => Sales-Output-Idle;
        }

        internal struct Route
        {
            internal int Src,Dst,Lag;
            // Room is what a jammed route may still buy: its recent weekly
            // shipments less the goods already waiting. Otherwise infinite.
            // Reach is what freight could move on it, Wish its order without
            // that limit.
            // Promise is the whole guaranteed quantity.
            internal double Factor,Fixed,PlainFactor,PlainFixed,Guarantee,Room,Reach,Wish,Promise;
            internal double Landed,Bid,Order;
            internal double Rate,Got,Free,Cap,Ask,Most;
            internal bool Done;
        }

        internal sealed class Scratch
        {
            internal int[] Used=new int[32],Into=new int[16],Rank=new int[16],Rest=new int[16],Tier=new int[16],Ask=new int[16];
            internal double[] Key=new double[16],Weight=new double[16],Caps=new double[16];
            // Values per supplier slot of the current good.
            // Watched marks suppliers whose price rise could change that market's request.
            internal int[] From=new int[16];
            internal byte[] Watched=new byte[16];
            internal double[] Costs=new double[16],Frees=new double[16],Rooms=new double[16],Asks=new double[16];
            internal void Fit(int n)
            {
                if(Into.Length>=n)return;
                n=Math.Max(n,Into.Length*2);
                Used=new int[2*n];Into=new int[n];Rank=new int[n];Rest=new int[n];Tier=new int[n];Ask=new int[n];
                Key=new double[n];Weight=new double[n];Caps=new double[n];
                From=new int[n];Watched=new byte[n];
                Costs=new double[n];Frees=new double[n];Rooms=new double[n];Asks=new double[n];
            }
        }

        // One buffer per worker, reused every week.
        [ThreadStatic] static Scratch local;
        internal static Scratch Local => local??=new Scratch();

        // The part of its stock that every seller offers at this price.
        static double Portion(in Cell c,in PriceCurve curve,double p,double total)
        {
            if(p>=c.Base*PriceCurve.Ceiling*(1-Eps))return 1;
            double anchor=p>=c.Parity*(1-Eps) ? Math.Min(c.Base,c.Parity) : c.Base;
            return total>0 ? Math.Max(0,1-c.Cover*c.Sales*curve.ReserveRatio(p/anchor)/total) : 0;
        }

        internal static double Release(in Cell c,in PriceCurve curve,double v)
        {
            if(c.Sea!=0)return c.Sea>0 ? Math.Max(0,c.Flow+(c.Slope>0?(v-c.Price)/c.Slope:0)) : 0;
            if(v<c.Replace*(1-Eps))return 0;
            double total=c.Stock-c.Withheld+c.Output+c.Held;
            return Math.Max(0,total*Portion(c,curve,Math.Min(v,c.Cap),total)-c.Local);
        }

        static double Reserve(in Cell c,in PriceCurve curve,double x) =>
            c.Cover*curve.ReserveRatio(Math.Max(1,x/c.Base))*c.Sales;

        // Idle output that buyers would pay for and that could be staffed
        // within one ordinary three-week delivery. Staff grow by at most 5%
        // and half a point of capacity a week.
        internal static double Ready(double output,double idle) =>
            idle>0 ? Math.Min(idle,3*(.05*output+.005*(output+idle))) : 0;

        // Weekly sales that local output and stock leave open to merchants.
        internal static double Gap(in Cell c,in PriceCurve curve,double x,double lag)
        {
            double need=c.Short;
            return Math.Max(0,need+(Reserve(c,curve,x)+lag*Math.Max(0,need)-c.Stock)/Weeks);
        }

        internal static double Size(in Cell c,in PriceCurve curve,double x,double lag)
        {
            if(c.Sea!=0)return Math.Max(0,c.Flow+(c.Slope>0?.25*(c.Price-x)/c.Slope:0));
            return Size(c,Reserve(c,curve,x),lag);
        }

        static double Size(in Cell c,double reserve,double lag)
        {
            double need=c.Short;
            return Math.Max(0,need+(reserve+lag*Math.Max(0,need)-c.Stock-c.Position)/Weeks);
        }

        static double Near(double x,double low) => low!=0 ? Math.Max(0,1-(x-low)/(Tier*Math.Abs(low))) : 1;

        internal static void Settle(ref Cell c,in PriceCurve curve,double cost)
        {
            c.Parity=cost<double.PositiveInfinity ? Math.Max(cost,c.Base*PriceCurve.Floor) : double.PositiveInfinity;
            c.Replace=c.Sea==0 && c.Parity<double.PositiveInfinity &&
                (c.Parity<c.Price || Gap(c,curve,c.Parity,c.Slow)>0) ? Math.Min(c.Parity,c.Cap) : c.Price;
        }

        // Routes from begin to end belong to one good, in their stable order.
        // Results are Route.Order, Cell.Parity and Value.
        internal static int Book(Cell[] cells,Route[] routes,int begin,int end,in PriceCurve curve,Scratch s)
        {
            int count=end-begin;
            if(count<=0)return 0;
            s.Fit(count);
            var used=s.Used;
            int n=0;
            void Touch(int i)
            {
                ref Cell c=ref cells[i];
                if(c.Seen)return;
                c.Seen=true;
                c.Booked=c.Taken=c.First=c.Asked=0;
                c.Met=c.Wait=0; c.Pace=c.Slow=c.Far=0; c.Count=0; c.Low=double.PositiveInfinity;
                c.Raised=c.In=c.Out=c.Done=c.Known=false;
                c.Bid=c.Price;
                used[n++]=i;
            }
            for(int j=begin;j<end;j++)
            {
                ref Route r=ref routes[j];
                Touch(r.Src);Touch(r.Dst);
                r.Landed=r.Factor*cells[r.Src].Price+r.Fixed;
                r.Order=r.Guarantee;
                r.Done=false;
                if(r.Guarantee>0)
                {
                    cells[r.Dst].Booked+=r.Guarantee;
                    cells[r.Src].Taken+=r.Guarantee;
                    cells[r.Dst].Arriving=cells[r.Src].Leaving=true;
                }
            }
            for(int j=begin;j<end;j++)
            {
                ref Route r=ref routes[j];
                ref Cell d=ref cells[r.Dst];
                if(r.Guarantee>0 || !Usable(r) || !(r.Landed<d.Base*PriceCurve.Ceiling))continue;
                d.Low=Math.Min(d.Low,r.Landed); d.Far=Math.Max(d.Far,r.Lag);
                if(Offers(cells,r))d.Count++;
            }
            int total=0;
            for(int i=0;i<n;i++)
            {
                ref Cell c=ref cells[used[i]];
                c.First=c.Booked;
                c.Start=total; total+=c.Count; c.Count=0;
            }
            var into=s.Into;
            for(int j=begin;j<end;j++)
            {
                ref Route r=ref routes[j];
                ref Cell d=ref cells[r.Dst];
                if(!(r.Guarantee>0) && Offers(cells,r) && r.Landed<d.Base*PriceCurve.Ceiling)into[d.Start+d.Count++]=j;
            }
            bool quiet=true;
            for(int i=0;i<n;i++)
            {
                ref Cell c=ref cells[used[i]];
                double low=double.PositiveInfinity;
                for(int j=0;j<c.Count;j++)
                {
                    ref Route r=ref routes[into[c.Start+j]];
                    if(j==0 || r.Landed<low || r.Landed==low && r.Lag<c.Pace)c.Pace=r.Lag;
                    low=Math.Min(low,r.Landed); c.Slow=Math.Max(c.Slow,r.Lag);
                }
                Settle(ref c,curve,low);
                c.Quiet=c.Far==0 || c.Sea==0 && !(Size(c,curve,c.Low,c.Far)>c.First);
                quiet&=c.Quiet;
            }
            if(quiet)
            {
                for(int i=0;i<n;i++)cells[used[i]].Seen=false;
                return 0;
            }
            // A route living on its subsidy can add only its source's surplus.
            for(int j=0;j<total;j++)
            {
                ref Route r=ref routes[into[j]];
                r.Cap=Pays(cells,r) ? r.Room : cells[r.Src].Arriving || cells[r.Dst].Leaving ? 0 :
                    Math.Min(r.Room,Surplus(cells[r.Src]));
            }
            int rounds=Auction(cells,routes,used,n,into,total,curve,s);
            for(int i=0;i<n;i++)
            {
                ref Cell c=ref cells[used[i]];
                if(c.Sea!=0 || c.Count==0)continue;
                c.Low=c.Quiet ? Lowest(cells,routes,into,c) : Price(c,curve,s);
            }
            // Settling changes what a source releases, so price every market first.
            for(int i=0;i<n;i++)
            {
                ref Cell c=ref cells[used[i]];
                if(c.Sea!=0 || c.Count==0)continue;
                Settle(ref c,curve,Math.Min(Math.Max(c.Low,c.Base*PriceCurve.Floor),c.Base*PriceCurve.Ceiling));
            }
            Orders(cells,routes,begin,end,curve,s);
            for(int i=0;i<n;i++)cells[used[i]].Seen=false;
            return rounds;
        }

        // A jammed route neither supplies a market nor sets its price.
        static bool Usable(in Route r) => r.Room>=Minimum;

        // Nor does a route that needs its subsidy at expected prices and
        // cannot use it this week.
        static bool Offers(Cell[] cells,in Route r)
        {
            if(!Usable(r))return false;
            if(r.PlainFactor==r.Factor && r.PlainFixed==r.Fixed)return true;
            ref Cell a=ref cells[r.Src]; ref Cell d=ref cells[r.Dst];
            return d.Price*(1+Eps)>=a.Price*r.PlainFactor+r.PlainFixed ||
                !(a.Arriving || d.Leaving) && Surplus(a)>0;
        }

        // The dearest delivery a market may pay for: under the ceiling and
        // within a legal price limit.
        static double Top(in Cell c) => Math.Min(c.Base*PriceCurve.Ceiling,c.Cap*(1+Eps));

        static double Surplus(in Cell c) => Math.Max(0,c.Output-c.Local);

        // Whether the trade is worth making without its subsidy.
        static bool Pays(Cell[] cells,in Route r) => r.PlainFactor==r.Factor && r.PlainFixed==r.Fixed ||
            cells[r.Dst].Value*(1+Eps)>=cells[r.Src].Value*r.PlainFactor+r.PlainFixed;

        static double Cost(Cell[] cells,in Route r) => cells[r.Src].Bid*r.Factor+r.Fixed;

        static double Lowest(Cell[] cells,Route[] routes,int[] into,in Cell c)
        {
            double low=double.PositiveInfinity;
            for(int j=0;j<c.Count;j++)low=Math.Min(low,Cost(cells,routes[into[c.Start+j]]));
            return low;
        }

        static double Need(in Cell d,in PriceCurve curve,double x) =>
            Math.Max(0,Size(d,curve,x,d.Pace)-(d.Sea==0 ? d.First : 0));

        // The cost of the last supplier a market needs, cheapest first. If the
        // supply so far already covers its need at the next supplier's cost,
        // the price settles between the two, where need equals that supply.
        static double Price(in Cell d,in PriceCurve curve,Scratch s)
        {
            double[] cost=s.Key,free=s.Weight;
            int count=d.Count;
            for(int j=0;j<count;j++)
            {
                cost[j]=s.Costs[d.Start+j];
                free[j]=s.Frees[d.Start+j];
            }
            Sort(cost,free,count);
            double top=Top(d),have=0;
            for(int j=0;j<=count;j++)
            {
                double x=j<count ? Math.Min(cost[j],top) : top;
                if(j>0 && Need(d,curve,x)<=have)
                {
                    double lo=cost[j-1],hi=x;
                    for(int step=0;step<30;step++)
                    {
                        double mid=(lo+hi)/2;
                        if(Need(d,curve,mid)<=have)hi=mid; else lo=mid;
                    }
                    return hi;
                }
                if(j==count || cost[j]>=top)return j>0 ? top : cost[0];
                have+=free[j];
                if(Need(d,curve,cost[j])<=have)return cost[j];
            }
            return top;
        }

        // What a source can still release at its current auction price.
        // Guaranteed cargo is already promised.
        static double Free(ref Cell a,in PriceCurve curve)
        {
            if(!a.Known){a.Known=true;a.Give=Math.Max(0,Release(a,curve,a.Bid)-a.Taken);}
            return a.Give;
        }

        // What one market asks of its suppliers at the current prices, left in
        // s.Asks. A group with little room is used up first and the rest of
        // the need moves on to dearer suppliers.
        static void Request(in Cell d,in PriceCurve curve,Scratch s)
        {
            double[] asks=s.Asks,cost=s.Key,part=s.Caps;
            int start=d.Start,count=d.Count;
            double low=double.PositiveInfinity,top=Top(d);
            for(int j=0;j<count;j++)
            {
                asks[start+j]=0;
                s.Watched[start+j]=0;
                double x=cost[j]=s.Costs[start+j];
                if(x<low)low=x;
            }
            double given=0;
            while(true)
            {
                // Even a price that stops buying can change the result.
                for(int j=0;j<count;j++)if(cost[j]==low)s.Watched[start+j]=1;
                if(!(low<top))return;
                double need=Math.Max(0,Need(d,curve,low)-given);
                if(!(need>0))return;
                double room=0,sum=0; int near=0;
                for(int j=0;j<count;j++)
                {
                    part[j]=-1;
                    // Used up, or dearer than this market may pay.
                    if(cost[j]>=top)continue;
                    double close=Near(cost[j],low);
                    if(!(close>0))continue;
                    s.Watched[start+j]=1;
                    part[j]=s.Frees[start+j]*close;
                    sum+=part[j]; room+=s.Rooms[start+j]; near++;
                }
                if(room<need)
                {
                    low=double.PositiveInfinity;
                    for(int j=0;j<count;j++)
                    {
                        if(part[j]>=0)
                        {
                            asks[start+j]=s.Rooms[start+j]; given+=asks[start+j];
                            cost[j]=double.PositiveInfinity;
                        }
                        else if(cost[j]<low)low=cost[j];
                    }
                    continue;
                }
                // No route is asked for more than its room.
                while(near>0)
                {
                    double each=sum>0 ? need/sum : need/near,spent=0; int full=0;
                    for(int j=0;j<count;j++)
                    {
                        if(!(part[j]>=0))continue;
                        double ask=sum>0 ? each*part[j] : each,cap=s.Rooms[start+j];
                        if(ask>cap){asks[start+j]=cap;spent+=cap;part[j]=-1;full++;}
                        else asks[start+j]=ask;
                    }
                    if(full==0)break;
                    need=Math.Max(0,need-spent); near-=full; sum=0;
                    for(int j=0;j<count;j++)if(part[j]>=0)sum+=part[j];
                }
                return;
            }
        }

        // Every market asks at once. A source asked for more than it can
        // release raises its price. Prices only rise and rounds are capped.
        static int Auction(Cell[] cells,Route[] routes,int[] used,int n,int[] into,int total,in PriceCurve curve,Scratch s)
        {
            var asks=s.Asks; var next=s.Tier; var order=s.Rest;
            for(int i=0;i<n;i++)cells[used[i]].Dirty=!cells[used[i]].Quiet;
            for(int p=0;p<total;p++)
            {
                ref Route r=ref routes[into[p]];
                s.From[p]=r.Src; s.Rooms[p]=r.Cap;
                s.Costs[p]=Cost(cells,r);
                s.Frees[p]=Math.Min(Free(ref cells[r.Src],curve),r.Cap);
                asks[p]=0; s.Watched[p]=0;
            }
            int round=0,m=0;
            while(round<Rounds)
            {
                round++;
                for(int i=0;i<n;i++)cells[used[i]].Asked=0;
                for(int i=0;i<n;i++)
                {
                    ref Cell d=ref cells[used[i]];
                    if(!d.Dirty)continue;
                    Request(d,curve,s);
                    d.Dirty=false;
                }
                // Slot order preserves the original sum for each source.
                for(int p=0;p<total;p++)if(asks[p]>0)cells[s.From[p]].Asked+=asks[p];
                bool more=false;
                for(int i=0;i<n;i++)
                {
                    ref Cell a=ref cells[used[i]];
                    if(!(a.Asked>a.Give*(1+1e-6)+1e-9))continue;
                    more=true;
                    if(m==0)
                    {
                        // Build ascending customer lists only if prices move.
                        for(int k=0;k<n;k++)cells[used[k]].Head=-1;
                        for(int p=total-1;p>=0;p--)
                        {
                            ref Cell b=ref cells[s.From[p]];
                            next[p]=b.Head; b.Head=p;
                        }
                    }
                    if(!a.Raised){a.Raised=true;order[m++]=used[i];}
                    a.Last=a.Bid;
                    double over=a.Give>0 ? a.Asked/a.Give : 8;
                    a.Bid*=1+Step*Math.Min(4,Math.Max(1,over/2));
                    Refresh(ref a,curve,true);
                }
                if(!more)break;
            }
            if(m==0)return round;
            // Settle each raised source inside its last step, where release
            // meets what its markets would ask at that same price.
            for(int i=0;i<m;i++)s.Key[i]=cells[order[i]].Id;
            Sort(s.Key,order,0,m-1);
            for(int i=0;i<m;i++)
            {
                int source=order[i];
                ref Cell a=ref cells[source];
                double lo=a.Last,hi=a.Bid;
                // Weight is free until Price. Only this source moves now.
                var skip=s.Weight;
                for(int p=a.Head;p>=0;p=next[p])skip[p]=double.PositiveInfinity;
                for(int step=0;step<10;step++)
                {
                    a.Bid=(lo+hi)/2;
                    Refresh(ref a,curve,false);
                    double asked=0;
                    for(int p=a.Head;p>=0;)
                    {
                        int first=p;
                        ref Cell d=ref cells[routes[into[p]].Dst];
                        int end=d.Start+d.Count;
                        bool check=!d.Quiet && a.Bid<skip[first],relevant=false;
                        if(check)Request(d,curve,s);
                        do
                        {
                            if(check)
                            {
                                relevant|=s.Watched[p]!=0;
                                if(asks[p]>0)asked+=asks[p];
                            }
                            p=next[p];
                        }while(p>=0 && p<end);
                        if(asked>a.Give)break;
                        // Every route stayed outside the groups at this bid.
                        if(check && !relevant)skip[first]=a.Bid;
                    }
                    if(a.Give>=asked)hi=a.Bid; else lo=a.Bid;
                }
                a.Bid=hi;
                Refresh(ref a,curve,false);
            }
            return round;

            void Refresh(ref Cell seller,in PriceCurve priceCurve,bool mark)
            {
                seller.Known=false;
                double give=Free(ref seller,priceCurve);
                for(int p=seller.Head;p>=0;p=next[p])
                {
                    ref Route r=ref routes[into[p]];
                    s.Costs[p]=Cost(cells,r);
                    s.Frees[p]=Math.Min(give,s.Rooms[p]);
                    if(mark && s.Watched[p]!=0)cells[r.Dst].Dirty=true;
                }
            }
        }

        static void Orders(Cell[] cells,Route[] routes,int begin,int end,PriceCurve curve,Scratch s)
        {
            var rank=s.Rank; var rest=s.Rest; var tier=s.Tier; var key=s.Key; var caps=s.Caps;
            int plain=0,late=0;
            for(int j=begin;j<end;j++)
            {
                ref Cell d=ref cells[routes[j].Dst];
                if(d.Known)d.Known=false;
            }
            for(int j=begin;j<end;j++)
            {
                ref Route r=ref routes[j];
                ref Cell d=ref cells[r.Dst];
                // The reserve at the market's own value serves every order.
                if(d.Quiet)continue;
                if(!d.Known && d.Sea==0){d.Known=true;d.Keep=Reserve(d,curve,d.Replace);}
                double value=d.Value;
                r.Bid=(value-r.Fixed)/r.Factor;
                r.Rate=value/r.Landed-1;
                if(r.Guarantee>0 || !Usable(r) || !(r.Landed<d.Base*PriceCurve.Ceiling) || !(r.Landed<=value*(1+Eps)))continue;
                // Stock and value are settled, so each bid needs one lookup.
                r.Most=r.Bid>0 ? Release(cells[r.Src],curve,r.Bid) : 0;
                if(Pays(cells,r))rank[plain++]=j; else rest[late++]=j;
            }
            Sort(rank,plain); Sort(rest,late);
            void Sort(int[] rows,int m)
            {
                for(int j=0;j<m;j++)key[j]=-routes[rows[j]].Rate;
                TradeModel.Sort(key,rows,0,m-1);
            }
            double Avail(in Route r) => Math.Max(0,Math.Min(r.Most-cells[r.Src].Taken,r.Room-r.Order));
            // A market waits for the mix it can get. Only the need that faster
            // suppliers leave open waits for a slower route.
            double Wants(in Route r,double met,double wait)
            {
                ref Cell d=ref cells[r.Dst];
                double lag=Math.Min(r.Lag,(1-met)*r.Lag+wait);
                return Math.Max(0,(d.Sea!=0 ? Size(d,curve,r.Landed,lag) : Size(d,d.Keep,lag))-d.Booked);
            }
            void Cover(in Route r,double amount,ref double met,ref double wait)
            {
                double need=cells[r.Dst].Short;
                if(!(need>0))return;
                double x=Math.Min(1-met,amount/need);
                met+=x; wait+=x*r.Lag;
            }
            // Share a market's wants over similar suppliers. Free is set.
            void Split(int m)
            {
                for(int j=1;j<m;j++)
                {
                    int k=tier[j],lag=routes[k].Lag,i=j-1;
                    while(i>=0 && routes[tier[i]].Lag>lag){tier[i+1]=tier[i];i--;}
                    tier[i+1]=k;
                }
                double low=double.PositiveInfinity,most=0;
                double met=cells[routes[tier[0]].Dst].Met,wait=cells[routes[tier[0]].Dst].Wait;
                for(int j=0;j<m;j++)
                {
                    ref Route r=ref routes[tier[j]];
                    r.Got=0; r.Cap=caps[j]=Wants(r,met,wait);
                    Cover(r,r.Order+r.Free,ref met,ref wait);
                    low=Math.Min(low,r.Landed); most=Math.Max(most,r.Cap);
                }
                if(!(most>0))return;
                TradeModel.Sort(caps,m);
                double level=0;
                for(int c=0;c<m;c++)
                {
                    if(c>0 && caps[c]==caps[c-1])continue;
                    double top=caps[c],left=Math.Max(0,top-level);
                    for(int pass=0;pass<4 && left>Eps;pass++)
                    {
                        double sum=0;
                        for(int j=0;j<m;j++)
                        {
                            ref Route r=ref routes[tier[j]];
                            r.Ask=r.Cap>=top && r.Free>r.Got*(1+Eps) ? r.Free*Near(r.Landed,low) : -1;
                            if(r.Ask>0)sum+=r.Ask;
                        }
                        if(!(sum>0))break;
                        double give=left;
                        for(int j=0;j<m;j++)
                        {
                            ref Route r=ref routes[tier[j]];
                            if(!(r.Ask>0))continue;
                            double x=Math.Min(r.Free-r.Got,give*r.Ask/sum);
                            r.Got+=x; left-=x; level+=x;
                        }
                    }
                }
            }
            // First call. Every market asks before any source is assigned.
            var into=s.Into;
            for(int j=begin;j<end;j++)cells[routes[j].Dst].Count=0;
            int groups=0;
            for(int j=0;j<plain;j++)cells[routes[rank[j]].Dst].Count++;
            for(int j=0;j<plain;j++)
            {
                ref Cell d=ref cells[routes[rank[j]].Dst];
                if(d.Done)continue;
                d.Done=true; d.Start=groups; groups+=d.Count; d.Count=0;
            }
            for(int j=0;j<plain;j++)
            {
                ref Cell d=ref cells[routes[rank[j]].Dst];
                into[d.Start+d.Count++]=rank[j];
            }
            var asks=s.Ask;
            int asked=0;
            for(int j=0;j<plain;j++)
            {
                ref Cell d=ref cells[routes[rank[j]].Dst];
                if(!d.Done)continue;
                d.Done=false;
                // Rows are in order of return, so the cheapest comes first.
                double low=routes[into[d.Start]].Landed;
                int m=0;
                for(int i=0;i<d.Count;i++)
                {
                    ref Route r=ref routes[into[d.Start+i]];
                    if(i>0 && !(Near(r.Landed,low)>0))break;
                    r.Free=Avail(r); tier[m++]=into[d.Start+i];
                }
                Split(m);
                for(int i=0;i<m;i++)if(routes[tier[i]].Got>0)
                {
                    asks[asked++]=tier[i];
                    routes[tier[i]].Ask=routes[tier[i]].Got;
                }
            }
            // A short source serves its highest bids first, as its market will.
            // A lower bid gets only what the source still releases at that bid.
            for(int j=0;j<asked;j++)key[j]=routes[asks[j]].Src;
            TradeModel.Sort(key,asks,0,asked-1);
            for(int j=0;j<asked;)
            {
                int e=j,source=routes[asks[j]].Src;
                while(e<asked && routes[asks[e]].Src==source){key[e]=-routes[asks[e]].Bid;e++;}
                if(e-j>1)TradeModel.Sort(key,asks,j,e-1);
                j=e;
            }
            for(int j=0;j<asked;)
            {
                ref Route first=ref routes[asks[j]];
                double limit=first.Bid*(1-1e-9),sum=0;
                int e=j;
                while(e<asked && routes[asks[e]].Src==first.Src && routes[asks[e]].Bid>=limit)sum+=routes[asks[e++]].Ask;
                // Each request already respects its own route's room.
                double share=sum>0 ? Math.Min(1,Math.Max(0,first.Most-cells[first.Src].Taken)/sum) : 0;
                for(;j<e;j++)Add(asks[j],routes[asks[j]].Ask*share);
            }
            void Add(int k,double q)
            {
                ref Route r=ref routes[k];
                r.Order+=q; cells[r.Dst].Booked+=q; cells[r.Src].Taken+=q;
            }
            // Leftovers, best return first. Each market's rows are in the same
            // order, so Head walks them once.
            for(int j=0;j<plain;j++)cells[routes[rank[j]].Dst].Head=0;
            for(int j=0;j<plain;j++)
            {
                ref Route r=ref routes[rank[j]];
                if(r.Done)continue;
                ref Cell d=ref cells[r.Dst];
                // Nothing more is wanted even at the longest delivery.
                if(d.Sea==0 && !(Size(d,d.Keep,d.Far)>d.Booked))continue;
                int m=0;
                for(int i=d.Head;i<d.Count;i++)
                {
                    int k=into[d.Start+i];
                    ref Route q=ref routes[k];
                    if(m>0 && !(Near(q.Landed,r.Landed)>0))break;
                    q.Free=Avail(q); q.Done=true; tier[m++]=k;
                }
                d.Head+=m;
                Split(m);
                for(int i=0;i<m;i++)
                {
                    // Two routes may share one source.
                    ref Route q=ref routes[tier[i]];
                    double x=Math.Min(q.Got,Avail(q));
                    if(x>0)Add(tier[i],x);
                }
                for(int i=0;i<m;i++)
                {
                    ref Route q=ref routes[tier[i]];
                    Cover(q,q.Order+Avail(q),ref d.Met,ref d.Wait);
                }
            }
            // Orders too small to ship join their market's largest one, as far
            // as its source can release them.
            for(int j=0;j<plain;j++)
            {
                ref Cell d=ref cells[routes[rank[j]].Dst];
                if(d.Head<0)continue;
                d.Head=-1;
                int big=-1; bool dust=false;
                for(int i=0;i<d.Count;i++)
                {
                    double q=routes[into[d.Start+i]].Order;
                    if(!(q>0))continue;
                    if(big<0 || q>routes[big].Order)big=into[d.Start+i];
                    dust|=q<Minimum;
                }
                if(!dust)continue;
                double spare=0;
                for(int i=0;i<d.Count;i++)
                {
                    int k=into[d.Start+i];
                    double q=routes[k].Order;
                    if(k==big || !(q>0) || !(q<Minimum))continue;
                    spare+=q; Add(k,-q); routes[k].Order=0;
                }
                double x=Math.Min(spare,Avail(routes[big]));
                if(x>0)Add(big,x);
                double kept=routes[big].Order;
                if(kept<Minimum){Add(big,-kept); routes[big].Order=0;}
            }
            // Routes that pay only through a subsidy: own surplus, one way.
            if(late==0)return;
            for(int j=begin;j<end;j++)
            {
                ref Route r=ref routes[j];
                ref Cell a=ref cells[r.Src];
                a.Own=Surplus(a);
                a.In|=a.Arriving; a.Out|=a.Leaving;
                cells[r.Dst].In|=cells[r.Dst].Arriving; cells[r.Dst].Out|=cells[r.Dst].Leaving;
                if(!(r.Order>0))continue;
                a.Out=true; cells[r.Dst].In=true;
            }
            for(int j=0;j<late;j++)
            {
                ref Route r=ref routes[rest[j]];
                ref Cell a=ref cells[r.Src];
                if(a.In || cells[r.Dst].Out)continue;
                ref Cell d=ref cells[r.Dst];
                double x=Math.Min(Math.Min(Wants(r,d.Met,d.Wait),Avail(r)),a.Own);
                // Too small to ship, so it leaves the need to the next supplier.
                if(r.Order+x<Minimum)continue;
                if(x>0){a.Own-=x; Add(rest[j],x); a.Out=true; d.In=true;}
                Cover(r,r.Order+Math.Min(Avail(r),a.Own),ref d.Met,ref d.Wait);
            }
        }

        // Small direct sorts. The library's generic ones go through a comparer
        // object in the player. Equal keys keep row order, so ties never
        // depend on the method.
        internal static void Sort(double[] key,int[] row,int lo,int hi)
        {
            while(hi-lo>16)
            {
                int mid=lo+(hi-lo)/2;
                if(Before(key,row,mid,lo))Swap(key,row,mid,lo);
                if(Before(key,row,hi,lo))Swap(key,row,hi,lo);
                if(Before(key,row,hi,mid))Swap(key,row,hi,mid);
                double pivot=key[mid]; int at=row[mid],i=lo,j=hi;
                while(i<=j)
                {
                    while(key[i]<pivot || key[i]==pivot && row[i]<at)i++;
                    while(key[j]>pivot || key[j]==pivot && row[j]>at)j--;
                    if(i<=j){Swap(key,row,i,j);i++;j--;}
                }
                // Recurse into the shorter side, so the stack stays small.
                if(j-lo<hi-i){Sort(key,row,lo,j);lo=i;}
                else{Sort(key,row,i,hi);hi=j;}
            }
            for(int i=lo+1;i<=hi;i++)
            {
                double k=key[i]; int r=row[i],j=i-1;
                while(j>=lo && (key[j]>k || key[j]==k && row[j]>r)){key[j+1]=key[j];row[j+1]=row[j];j--;}
                key[j+1]=k; row[j+1]=r;
            }
        }
        static bool Before(double[] key,int[] row,int a,int b) => key[a]<key[b] || key[a]==key[b] && row[a]<row[b];
        static void Swap(double[] key,int[] row,int a,int b)
        {
            double k=key[a]; key[a]=key[b]; key[b]=k;
            int r=row[a]; row[a]=row[b]; row[b]=r;
        }

        static void Sort(double[] value,int count)
        {
            if(count>64){Array.Sort(value,0,count);return;}
            for(int i=1;i<count;i++)
            {
                double v=value[i]; int j=i-1;
                while(j>=0 && value[j]>v){value[j+1]=value[j];j--;}
                value[j+1]=v;
            }
        }

        static void Sort(double[] key,double[] value,int count)
        {
            if(count>64){Array.Sort(key,value,0,count);return;}
            for(int i=1;i<count;i++)
            {
                double k=key[i],v=value[i]; int j=i-1;
                while(j>=0 && key[j]>k){key[j+1]=key[j];value[j+1]=value[j];j--;}
                key[j+1]=k; value[j+1]=v;
            }
        }
    }
}
