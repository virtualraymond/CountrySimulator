using System;
using System.Collections.Generic;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeClearing
    {
        // Reused on the weekly freight workspace. Routes remain separate throughout payment.
        internal sealed class Bookings
        {
            internal double[] Gain,Cash,UnitCash,Origin;
            internal DeliveryMargin[] Margins;
            internal List<FreightBundles.Gap> Gaps;
            internal int Truncated;
            internal bool Redistributed;
            internal int OriginalCount;
            internal int[] MissingAt;
            internal readonly Dictionary<int,(int Main,int Alternate,double Limit)> Alternatives=new();

            internal void Pair(int main,int alternate,double limit)
            {
                Alternatives.Add(main,(main,alternate,limit));
                Alternatives.Add(alternate,(main,alternate,limit));
            }

            internal void Extend(int k)
            {
                static void Grow<T>(ref T[] a,int i)
                {
                    if(a.Length<=i) Array.Resize(ref a,Math.Max(i+1,a.Length*2));
                }
                Grow(ref Gain,k); Grow(ref UnitCash,k); Grow(ref Origin,k); Grow(ref Margins,k);
                Grow(ref Desired,k); Grow(ref First,k); Grow(ref Extra,k);
                First[k]=Extra[k]=0;
            }
            internal double[] Price,Demand,Grant,Spare,Remaining,Desired,First,Extra;
            internal List<(int Building,double Quantity)>[] Sellers;
            internal void Reset(int cells,int routes)
            {
                Redistributed=false;
                OriginalCount=routes;
                if(MissingAt==null || MissingAt.Length<routes)MissingAt=new int[routes];
                Array.Fill(MissingAt,-1,0,routes);
                Alternatives.Clear();
                Gaps=null;
                static void Size(ref double[] a,int length)
                {
                    if(a==null || a.Length<length) a=new double[length];
                    else Array.Clear(a,0,length);
                }
                if(Sellers==null || Sellers.Length!=cells) Sellers=new List<(int,double)>[cells];
                else foreach(var cell in Sellers) cell?.Clear();
                Size(ref Price,cells); Size(ref Demand,cells); Size(ref Grant,cells);
                Size(ref Spare,cells); Size(ref Remaining,cells);
                // Active route entries are overwritten before use. Grow the three
                // buffers together so another route need not allocate three arrays.
                if(Desired==null || Desired.Length<routes)
                {
                    int capacity=Math.Max(routes,(Desired?.Length??0)*2);
                    Desired=new double[capacity];
                    First=new double[capacity];
                    Extra=new double[capacity];
                }
            }
        }

        static Bookings ReserveFreight(NativeWorld w,JArray reasons,JObject scratch,TradeRows rows)
        {
            var freight=scratch.Annotation<NativeTraders.FreightOrders>();
            if(freight==null || rows==null || freight.Width==0) return null;
            var plan=freight.Reservations??=new Bookings();
            plan.Reset(freight.Width,rows.Count);
            var sv=w.State["services"];
            var prices=w.Column<double>(sv["price"]);
            var bases=w.Column<double>(sv["base"]);
            var names=NativeServices.Names(NativeData.Tables(w.Data));
            int width=names.Length;
            var curve=new PriceCurve(PriceCurve.ServiceCover,4,true);
            var book=Buffers(w,scratch).Book;
            var production=NativePosting.Active(w,reasons,scratch);
            var households=NativeHouseholds.OrdersFor(w,scratch);
            // Carrier output consumes opening inventory once. Reuse actual seller lots
            // for both quoting and payment. Goods bought later replenish next week.
            for(int k=0;k<width;k++)
            {
                if(names[k]!="haulage" && names[k]!="railfreight" && names[k]!="shipping") continue;
                for(int c=k;c<freight.Width;c+=width)
                {
                    if(!(production.Plan.ServiceSellers[c]?.Count>0)) continue;
                    book.Reset(c/width,k,true);
                    NativePosting.PostServiceSells(production,book,c/width,k);
                    var sellers=plan.Sellers[c]??=new List<(int,double)>(book.SellCount);
                    foreach(ref readonly var seller in book.Sellers) sellers.Add((seller.Id,seller.Quantity));
                }
            }
            for(int i=0;i<rows.Count;i++)
            {
                var r=rows[i];
                r.Bottleneck=-1;
                plan.First[i]=plan.Desired[i]=r.Order+(r.Src<0?0:Math.Max(0,r.Waiting-r.Unpaid));
            }
            var held=w.State["legs"]?["heldWk"] is JObject marker ? w.Column<double>(marker) : null;
            IndexDemand(rows,freight,plan,names,held);
            // All trader bids in one cell have the same price and ration priority.
            // Quote their combined entitlement only. The final book keeps individual payers.
            void QuoteCell(int c)
            {
                double request=plan.Demand[c];
                if(!(request>0)) return;
                int s=c/width,k=c%width;
                book.Reset(s,k,true);
                if(plan.Sellers[c]!=null) foreach(var seller in plan.Sellers[c])
                    book.AddSell(Holder.Building,seller.Building,seller.Quantity,-1,seller.Quantity);
                if(production.Plan.ServiceBuyers[c]?.Count>0) NativePosting.PostBuys(production,book,s,k,true,true);
                NativeHouseholds.Post(w,households,book,s,k,true);
                book.AddBuy(Holder.Trader,0,request,prices[c]*1.75,BuyerClass.Trader);
                var policy=Policy(w,reasons,scratch,book);
                policy.OnRation=null;
                book.ClearUniform(bases[c],curve,policy,current:prices[c],floor:prices[c],cap:prices[c]);
                plan.Price[c]=book.Price;
                plan.Grant[c]=book.Buyers[book.BuyCount-1].Got;
            }
            for(int c=0;c<freight.Width;c++) QuoteCell(c);
            AllocateJourneys(rows,freight,plan,true,w);
            AddRoadAlternatives(w,rows,freight,plan,width,Array.IndexOf(names,"haulage"),QuoteCell);
            freight.BookedThisWeek=true;
            return plan;
        }

        // Alternative rows exist only on this transaction. A separate tag is
        // needed for each paid leg, but both itineraries draw on ONE order.
        // The first preview uses only the original grant. The alternate can
        // enter the single redistribution after all first fills are known.
        internal static void AddRoadAlternatives(NativeWorld w,TradeRows rows,NativeTraders.FreightOrders freight,
            Bookings plan,int width,int road,Action<int> quoteCell)
        {
            if(road<0 || plan.Margins==null)return;
            NativePaths paths=null;
            RouteCosts.Book book=null;
            RouteCosts costs=null;
            RouteUnits graph=null;
            var steps=new RouteUnits.Steps();
            var dirty=new SortedSet<int>();
            int count=rows.Count;
            for(int i=0;i<count;i++)
            {
                var r=rows[i];
                double granted=plan.First[i];
                if(!(r.Src>=0 && r.Dst>=0 && r.Order>granted+1e-10 && r.Waiting==0 &&
                    r.Bottleneck>=0 && r.Guaranteed<0 && r.Blocked==null)) continue;
                int slot=r.Bottleneck%16;
                var modes=r.Path.LegMode??r.Path.Modes;
                if(slot>=modes.Length || modes[slot]<RouteUnits.Rail ||
                    (r.Bottleneck>=16 && r.Bottleneck<32))continue;
                var request=plan.Margins[i];
                if(!(request.SourceShare>0 && request.DestinationShare>0))continue;
                if(paths==null)
                {
                    var t=NativeData.Tables(w.Data);
                    book=NativeRoutes.Book(w);
                    if(book.Free)return;
                    graph=RouteUnits.For(t);
                    costs=new RouteCosts(t,graph,book);
                    // Discovery has finished. Borrow its matrix storage, not its
                    // quotes. RouteStorage.Begin clears every ready bit before
                    // the surface graph writes a new predecessor or path cost.
                    var available=new bool[book.Nation.Length];
                    for(int s=0;s<available.Length;s++)
                    {
                        var sellers=plan.Sellers[s*width+road];
                        if(sellers==null)continue;
                        foreach(var seller in sellers)
                            if(seller.Quantity>0){available[s]=true;break;}
                    }
                    paths=new NativePaths(w,book,false,w.RouteBuffers,wagonSellers:available);
                }
                var path=paths.Path(r.Good,r.Src,r.Dst);
                if(path==null || path.Legs.Length==0)continue;
                // Physical rail, canal and river slots have already been
                // allocated. The road is eligible only at real wagon prices.
                var units=graph.StepUnitsNow(path,book.Steam,false,steps);
                bool possible=true;
                for(int j=0;j<path.Legs.Length;j++)
                {
                    int cell=units.Start[j]*width+road;
                    if(!(units.Plan[j]>0 && units.Plan[j]<double.PositiveInfinity &&
                        plan.Sellers[cell]?.Count>0)){possible=false;break;}
                }
                if(!possible)continue;
                var quote=costs.Quote(r.Nation,r.Src,r.Dst,path,units);
                request.Cost=quote;
                double limit=Math.Min(r.Order,request.Solve());
                if(!(limit>granted+1e-10))continue;
                double value=request.Value(limit),bid=quote.MaxBid(value);
                double gain=(value-quote.Landed-quote.Conversion*(request.Ask(limit)-quote.SrcPrice))*quote.ToTrader;
                if(!(bid>0 && gain>=-1e-10))continue;
                int k=rows.Count;
                var alt=new TradeRow {
                    Key=r.Key+"#road",Nation=r.Nation,Good=r.Good,Src=r.Src,Dst=r.Dst,Path=path,
                    Guaranteed=-1,Bottleneck=-1,Booked=0,Order=limit-granted,OriginBid=bid,
                    SharedNeed=r.SharedNeed,Conv=quote.Conversion,Fill=new double[path.Legs.Length]
                };
                NativeRoutes.StoreCosts(alt,quote,value);
                rows.Add(alt);
                plan.Extend(k);
                plan.Pair(i,k,limit);
                plan.Desired[k]=alt.Order;
                plan.Origin[k]=bid;
                plan.UnitCash[k]=quote.GrossN(bid);
                plan.Margins[k]=request;
                plan.Gain[k]=Math.Max(0,gain)*Tariffs.FxRate(book.Par,r.Nation,Tariffs.Gold);
                if(k<freight.Seeds.Length)freight.Seeds[k]=0;
                for(int j=0;j<path.Legs.Length;j++)
                {
                    int c=units.Start[j]*width+road;
                    freight.Add(c+(freight.Blocks-1)*freight.Width,k,k*64+j,1,units.Plan[j]);
                    plan.Demand[c]+=alt.Order*units.Plan[j];
                    dirty.Add(c);
                }
            }
            foreach(int c in dirty)quoteCell(c);
        }

        // Quoting an optional wagon leg must not turn one order into two
        // pressure signals. Charge actual wagon work to its own cells. Only
        // cargo not rerouted can remain a request on the original itinerary.
        internal static void ReconcileAlternativeDemand(List<TradeRow> rows,NativeTraders.FreightOrders freight,double[] held)
        {
            var plan=freight.Reservations;
            if(plan.Alternatives.Count==0)return;
            for(int j=0;j<freight.Cells.Length;j++)
            {
                var list=freight.Cells[j];
                if(list==null)continue;
                int c=j%freight.Width;
                foreach(var o in list)
                {
                    if(!plan.Alternatives.TryGetValue(o.Route,out var pair))continue;
                    bool alternate=o.Route==pair.Alternate;
                    if(!alternate && plan.MissingAt[o.Route]!=-1 && plan.Sellers[c]?.Count>0)continue;
                    double moved=rows[pair.Alternate].Confirmed??0;
                    double release=alternate?Math.Max(0,plan.Desired[o.Route]-moved):moved;
                    plan.Demand[c]=Math.Max(0,plan.Demand[c]-release*o.Share*o.Units);
                }
            }
            if(held==null)return;
            for(int i=plan.OriginalCount;i<rows.Count;i++)
            {
                int at=plan.MissingAt[plan.Alternatives[i].Main];
                if(at>=0)held[at]=Math.Max(0,held[at]-(rows[i].Confirmed??0));
            }
        }

        internal static void FoldAlternatives(List<TradeRow> rows,Bookings plan,NativeFreightAudit audit=null)
        {
            if(plan.Alternatives.Count==0)return;
            double primary=0,road=0,total=0;
            JArray detail=audit!=null ? new JArray() : null;
            for(int i=plan.OriginalCount;i<rows.Count;i++)
            {
                var pair=plan.Alternatives[i];
                var r=rows[pair.Main];
                var alt=rows[i];
                double first=r.Shipped??0,second=alt.Shipped??0;
                double ceiling=second>0?pair.Limit:r.Order;
                if(alt.Waiting>1e-10 || (first+second>ceiling && !NativeFreightAudit.Equal(first+second,ceiling)))
                    throw new InvalidOperationException("Alternate route exceeded its order");
                if(audit!=null && audit.Selected(r.Key))
                    detail.Add(new JObject { ["route"]=r.Key,["main"]=first,["road"]=second,["limit"]=ceiling });
                primary+=first;
                road+=second;
                r.Shipped=first+second;
                total+=r.Shipped.Value;
                r.Bought+=alt.Bought;
                r.Arrived+=alt.Arrived;
                r.Booked=(r.Booked??0)+(alt.Booked??0);
                r.Confirmed=(r.Confirmed??0)+(alt.Confirmed??0);
                if(NativeFreightAudit.Equal(r.Shipped.Value,r.Order))r.Bottleneck=-1;
            }
            if(audit!=null)audit.Result["alternativeReceipts"]=new JObject {
                ["candidates"]=rows.Count-plan.OriginalCount,["main"]=primary,["road"]=road,
                ["combined"]=total,["detail"]=detail };
            rows.RemoveRange(plan.OriginalCount,rows.Count-plan.OriginalCount);
            plan.Alternatives.Clear();
        }

        // Visit each leg once. Missing cells keep their own demand for price and
        // construction signals. A trip missing any seller cannot bid on supplied legs.
        internal static void IndexDemand(List<TradeRow> rows,NativeTraders.FreightOrders freight,Bookings plan,
            string[] names,double[] held)
        {
            for(int pass=0;pass<2;pass++)
            for(int c=0;c<freight.Width;c++)
            {
                bool supplied=plan.Sellers[c]?.Count>0;
                if(supplied!=(pass==1)) continue;
                double request=0;
                int kind=names[c%names.Length] switch { "haulage"=>0, "railfreight"=>1, "shipping"=>2, _=>-1 };
                for(int j=c;j<freight.Cells.Length;j+=freight.Width)
                {
                    var list=freight.Cells[j];
                    if(list==null) continue;
                    foreach(var o in list)
                    {
                        int i=o.Route;
                        double qty=supplied?plan.First[i]:plan.Desired[i];
                        if(!(qty>0 && o.Share>0 && o.Units>0)) continue;
                        request+=qty*o.Share*o.Units;
                        if(supplied) continue;
                        // Count a refused domestic purchase once, even if several services are missing.
                        // Dispatch separately accounts for goods already paid for and for regional imports.
                        if(plan.First[i]>0)plan.MissingAt[i]=held!=null && kind>=0 && rows[i].Src>=0 && rows[i].Order>0
                            ? 4*(c/names.Length)+kind : -2;
                        if(plan.First[i]>0 && held!=null && kind>=0 && rows[i].Src>=0 && rows[i].Order>0)
                            held[4*(c/names.Length)+kind]+=rows[i].Order;
                        plan.First[i]=0;
                        int slot=o.Tag%64;
                        if(rows[i].Bottleneck<0 || rows[i].Bottleneck>slot) rows[i].Bottleneck=slot;
                    }
                }
                plan.Demand[c]=request;
            }
        }

        internal static void RedistributeFreight(NativeWorld w,TradeRows rows,NativeTraders.FreightOrders freight,double[] caps)
        {
            var plan=freight.Reservations;
            if(plan.Redistributed) throw new InvalidOperationException("Second freight redistribution");
            plan.Redistributed=true;
            AllocateJourneys(rows,freight,plan,true,w,caps);
        }

        internal static void DiagnoseFreight(NativeWorld w,TradeRows rows,NativeTraders.FreightOrders freight,double[] residual)
        {
            AllocateJourneys(rows,freight,freight.Reservations,true,w,null,residual);
            NativeServices.ApplyFreightEvidence(w,freight.Reservations.Gaps);
            if(w.FreightAudit==null) return;
            var gaps=new JArray();
            w.FreightAudit.Result["freightGaps"]=gaps;
            w.FreightAudit.Result["pairSearchCuts"]=freight.Reservations.Truncated;
            var totals=new JObject();
            w.FreightAudit.Result["gapCargo"]=totals;
            foreach(var gap in freight.Reservations.Gaps)
            {
                string cause=gap.AllocationMiss?"unused":gap.SingleService(freight.Width)?"single":"joint";
                totals[cause]=((double?)totals[cause]??0)+gap.Cargo;
                if(!w.FreightAudit.Selected(rows[gap.Key].Key))continue;
                gaps.Add(new JObject { ["route"]=rows[gap.Key].Key,["cargo"]=gap.Cargo,
                    ["reason"]=cause,["missing"]=JObject.FromObject(gap.Missing),
                    ["additionalGold"]=gap.AdditionalBudget });
            }
        }

        internal static void AllocateJourneys(List<TradeRow> rows,NativeTraders.FreightOrders freight,Bookings plan,
            bool indexed=false,NativeWorld w=null,double[] caps=null,double[] residual=null)
        {
            bool diagnostic=residual!=null;
            int width=freight.Width;
            var left=new List<double>(plan.Grant);
            var shared=new Dictionary<(int kind,int index),int>();
            int Resource(int kind,int index,double available)
            {
                if(!shared.TryGetValue((kind,index),out int id))
                {
                    id=left.Count;
                    shared.Add((kind,index),id);
                    left.Add(Math.Max(0,available));
                }
                else left[id]=Math.Min(left[id],Math.Max(0,available));
                return id;
            }
            if(diagnostic)
            {
                var sv=w.State["services"];
                var supply=w.Column<double>(sv["supply"]);
                var sold=w.Column<double>(sv["sold"]);
                for(int c=0;c<width;c++) left[c]=Math.Max(0,supply[c]-sold[c]);
            }
            int goods=w==null?0:Scalar.Integer(w.State["dims"]["nGoods"]);
            var overseas=w?.State["continent"]?["overseas"];
            var byRoute=new FreightBundles.Bid[rows.Count];
            var bids=new List<FreightBundles.Bid>();
            var funds=plan.Cash==null?null:(double[])plan.Cash.Clone();
            if(diagnostic && funds!=null)
                for(int i=0;i<rows.Count;i++)
                    if(rows[i].Confirmed>0) funds[rows[i].Nation]-=plan.UnitCash[i]*rows[i].Confirmed.Value;
            var delivered=new Dictionary<(int,int),double>();
            var exported=new Dictionary<int,double>();
            var imported=new Dictionary<int,double>();
            var paid=diagnostic?new FreightBundles.Bid[rows.Count]:null;
            var prices=diagnostic?w.Column<double>(w.State["markets"]["price"]):null;
            if(diagnostic)
                foreach(var r in rows)
                {
                    delivered.TryGetValue((r.Dst,r.Good),out double d);
                    double done=r.Confirmed??0;
                    delivered[(r.Dst,r.Good)]=d+done;
                    if(r.Dst<0 && done>0)
                    {
                        exported.TryGetValue(~r.Dst,out double used);
                        exported[~r.Dst]=used+done*NativeTrade.BidPrice(w,~r.Dst,r.Good);
                    }
                    if(r.Src<0)
                    {
                        int a=(~r.Src)*goods+r.Good;
                        imported.TryGetValue(a,out double used);
                        imported[a]=used+done;
                    }
                }
            for(int i=0;i<rows.Count;i++)
            {
                var r=rows[i];
                double q=plan.Desired[i];
                if(!diagnostic) plan.First[i]=plan.Extra[i]=0;
                if(caps!=null) q=Math.Min(q,caps[i]);
                if(diagnostic) q-=r.Confirmed??0;
                if(!(q>0)) continue;
                double gain=plan.Gain?[i]??0;
                if(plan.Alternatives.TryGetValue(i,out var parent) && parent.Alternate==i)
                    gain=Math.Min(gain,plan.Gain[parent.Main]);
                var bid=new FreightBundles.Bid(i,r.Guaranteed>=0?0:1,q,gain){Identity=r.Key};
                if(plan.Alternatives.TryGetValue(i,out var pair))
                {
                    double main=rows[pair.Main].Order;
                    double booked=diagnostic?(rows[pair.Main].Confirmed??0)+(rows[pair.Alternate].Confirmed??0):0;
                    bool usingRoad=diagnostic && rows[pair.Alternate].Confirmed>0;
                    int pool=Resource(5,pair.Main,(usingRoad?pair.Limit:main)-booked);
                    bid.Add(pool,1);
                    bid.Journey=pool;
                    bid.Road=i==pair.Alternate;
                    bid.Reserve=usingRoad?0:Math.Max(0,main-pair.Limit);
                    if(bid.Road && byRoute[pair.Main]!=null)
                        byRoute[pair.Main].Fallback=bid;
                }
                if(funds!=null && plan.UnitCash[i]>0)
                {
                    if(double.IsInfinity(plan.UnitCash[i])) continue;
                    bid.Add(Resource(4,r.Nation,funds[r.Nation]),plan.UnitCash[i]);
                }
                if(r.SharedNeed>0)
                {
                    double need=r.SharedNeed-(diagnostic?delivered[(r.Dst,r.Good)]:0);
                    bid.Add(Resource(0,r.Dst*goods+r.Good,need),1);
                }
                if(w!=null && r.Src<0)
                {
                    int region=~r.Src,a=region*goods+r.Good;
                    double ask=NativeTrade.AskPrice(w,region,r.Good);
                    if(overseas==null || double.IsNaN(ask) || double.IsInfinity(ask)) continue;
                    if(!(w.Column<double>(overseas["normal"])[a]>0))
                        {
                            imported.TryGetValue(a,out double used);
                            bid.Add(Resource(1,a,w.Column<double>(overseas["pool"])[a]-used),1);
                        }
                }
                if(w!=null && r.Dst<0)
                {
                    int region=~r.Dst;
                    double price=NativeTrade.BidPrice(w,region,r.Good);
                    if(!(price>0)) continue;
                    exported.TryGetValue(region,out double used);
                    bid.Add(Resource(3,region,w.Column<double>(overseas["purse"])[region]-used),price);
                }
                if(diagnostic && r.Src>=0)
                {
                    // Opening paid lots require no residual seller. Keep their
                    // identity separate from price-qualified new purchases.
                    double waiting=Math.Min(q,Math.Max(0,plan.Desired[i]-r.Order-(r.Confirmed??0)));
                    if(waiting>0)
                    {
                        var lot=paid[i]=new FreightBundles.Bid(i,bid.Priority,waiting,gain){Identity=r.Key};
                        foreach(var u in bid.Uses) lot.Add(u.Key,u.Value);
                        bids.Add(lot);
                        q-=waiting;
                        var purchase=new FreightBundles.Bid(i,bid.Priority,q,gain){Identity=r.Key};
                        foreach(var u in bid.Uses) purchase.Add(u.Key,u.Value);
                        bid=purchase;
                    }
                    int a=r.Src*goods+r.Good;
                    if(!(q>0 && prices[a]>0 && plan.Origin[i]>=prices[a])) continue;
                    bid.Add(Resource(2,a,residual[a]),1);
                }
                byRoute[i]=bid;
                bids.Add(bid);
            }
            for(int j=0;j<freight.Cells.Length;j++)
            {
                var list=freight.Cells[j];
                if(list==null) continue;
                foreach(var o in list)
                {
                    if(o.Share==0 || o.Units==0) continue;
                    if(o.Share<0 || o.Units<0) throw new InvalidOperationException("Invalid freight posting");
                    byRoute[o.Route]?.Add(j%width,o.Share*o.Units);
                    if(diagnostic) paid[o.Route]?.Add(j%width,o.Share*o.Units);
                }
            }
            double[] balances=left.ToArray();
            if(diagnostic)
            {
                plan.Gaps=FreightBundles.Diagnose(balances,bids,width,width);
                return;
            }
            bool final=caps!=null || w==null;
            plan.Truncated=FreightBundles.Allocate(balances,bids,final);
            foreach(var b in bids) plan.First[b.Key]=b.Filled;
            var refused=new bool[rows.Count];
            for(int i=0;i<rows.Count;i++)
            {
                rows[i].Booked=plan.First[i];
                rows[i].Bottleneck=-1;
            }
            for(int j=0;j<freight.Cells.Length;j++)
            {
                var list=freight.Cells[j];
                if(list==null) continue;
                int kept=0;
                for(int k=0;k<list.Count;k++)
                {
                    var o=list[k];
                    int i=o.Route,slot=o.Tag%64;
                    if(!(o.Share>0 && o.Units>0)) continue;
                    // A leg refused from the start precedes one that only
                    // became saturated after the blocked trip was excluded.
                    bool zero=plan.Grant[j%width]<=0;
                    if(plan.First[i]<plan.Desired[i] && balances[j%width]<=1e-12 &&
                        (rows[i].Bottleneck<0 || (zero && !refused[i]) ||
                            (zero==refused[i] && rows[i].Bottleneck>slot)))
                    {
                        rows[i].Bottleneck=slot;
                        refused[i]=zero;
                    }
                    // Keep all receipt tags through goods preview and residual diagnosis.
                    // An unfilled alternative still needs its original tags to
                    // release the provisional demand during reconciliation.
                    if(w==null && !(plan.First[i]>0) && !plan.Alternatives.ContainsKey(i)) continue;
                    list[kept++]=o;
                }
                if(kept<list.Count) list.RemoveRange(kept,list.Count-kept);
            }
        }
    }
}
