using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeFreight
    {
        sealed partial class Planner
        {
            // Merchant planning buffers, reused every week.
            internal sealed class MerchantBuffers
            {
                internal TradeModel.Cell[] Cells;
                internal TradeModel.Route[] Routes;
                internal double[] Position,Limits;
                internal bool[] Leaving;
                internal int[] Starts,Slots;
                internal readonly List<int> Abroad=new List<int>();
                internal readonly TradeModel.Values Values=new TradeModel.Values();
            }
            TradeModel.Values worth;

            // Only the ends of this week's routes are visited, using their
            // compact indices. Guaranteed rows keep the target set before.
            // A route outside the plan orders nothing and ships what waits.
            void Merchants(Markets.PriceCurve[] curves,FlowPlanning.Cell[] ends,FlowPlanning.Route[] targets)
            {
                var cells=workspace;
                var buffers=cells.Merchants??=new MerchantBuffers();
                int size=S*G,count=cells.Keys.Count;
                var data=Cells.Buffer(ref buffers.Cells,count);
                var bases=A(markets["base"]); var price=A(markets["pe"]); var sales=A(markets["flowAvg"]);
                var exports=markets["exportAvg"] is JObject x ? A(x) : null;
                var own=A(inventory["own"]);
                var idle=inventory["idle"] is JObject y ? A(y) : null;
                var cover=ImportNeeds.Cover(tables);
                var stock=A(inventory["merchants"]);
                var position=Cells.Reset(ref buffers.Position,size);
                // Cargo counts by destination even when its route has expired.
                // Sources with goods on the way out matter to subsidised trade.
                var leaving=Cells.Reset(ref buffers.Leaving,size);
                foreach(var lot in trade["lots"])
                {
                    int dst=I(lot,"dst"),src=Scalar.OptionalInteger(lot["src"])??-1,good=I(lot,"good");
                    if(dst>=0)position[dst*G+good]+=D(lot,"qty");
                    if(src>=0)leaving[src*G+good]=true;
                }
                if(w.Dispatched!=null)foreach(var lot in w.Dispatched)
                {
                    if(lot.Destination>=0)position[lot.Destination*G+lot.Good]+=lot.Quantity;
                    if(lot.Source>=0)leaving[lot.Source*G+lot.Good]=true;
                }
                worth=buffers.Values;
                if(worth.Parity==null || worth.Parity.Length!=size){worth.Parity=new double[size];worth.Worth=new double[size];}
                Array.Fill(worth.Parity,double.PositiveInfinity);
                Array.Copy(price,worth.Worth,size);
                scratch.RemoveAnnotations<TradeModel.Values>();
                scratch.AddAnnotation(worth);

                var routes=buffers.Routes;
                var first=buffers.Starts; var slots=buffers.Slots;
                bool returned=false;
                for(int k=0;k<activeCount;k++)
                {
                    if(!(waitingQty[k]>0))continue;
                    ref var lane=ref cells.Lanes[k];
                    int dst=cells.Keys[lane.Dst],src=cells.Keys[lane.Src];
                    // Goods on a blocked route return to their source this week.
                    bool back=lane.Blocked && src>=0;
                    returned|=back;
                    if(back)continue;
                    if(dst>=0)position[dst]+=waitingQty[k];
                    if(src>=0)leaving[src]=true;
                }
                // Each block fills its own cells and routes. Overseas ends sum
                // several routes, so they stay serial and in route order.
                void Blocked(int total,Action<int,int> fill)
                {
                    int blocks=capacityBlocks;
                    if(blocks<=1 || total<2048){fill(0,total);return;}
                    System.Threading.Tasks.Parallel.For(0,blocks,b=>fill(total*b/blocks,total*(b+1)/blocks));
                }
                var keys=cells.Keys;
                var limits=PriceLimits();
                var withheld=inventory["withheld"] is JObject z ? A(z) : null;
                Blocked(count,(begin,end)=>
                {
                    for(int j=begin;j<end;j++)
                    {
                        ref var c=ref data[j];
                        c=default;
                        int i=c.Id=keys[j];
                        if(i<0)
                        {
                            // A region never uses the price limits of a state.
                            c.Base=double.MaxValue/4; c.Parity=c.Cap=double.PositiveInfinity;
                            continue;
                        }
                        double made=Math.Max(0,own[i]),open=exports?[i]??0;
                        c.Cap=limits==null || !(limits[i]>0) ? double.PositiveInfinity : limits[i];
                        c.Base=bases[i]; c.Cover=cover[i%G]; c.Price=Math.Min(price[i],c.Cap);
                        c.Sales=Math.Max(0,sales[i]); c.Local=Math.Max(0,sales[i]-open);
                        c.Output=made;
                        if(idle!=null)c.Idle=TradeModel.Ready(made,idle[i]);
                        c.Held=stock[i];
                        c.Stock=Math.Max(0,shelf[i]-c.Held);
                        if(withheld!=null)c.Withheld=Math.Min(c.Stock,withheld[i]);
                        c.Position=c.Held+position[i];
                        c.Arriving=position[i]>0; c.Leaving=leaving[i];
                    }
                });
                if(returned)for(int k=0;k<activeCount;k++)
                {
                    ref var lane=ref cells.Lanes[k];
                    if(!lane.Blocked || !(waitingQty[k]>0) || keys[lane.Src]<0)continue;
                    ref var c=ref data[lane.Src];
                    c.Held+=waitingQty[k]; c.Position+=waitingQty[k];
                }
                void Abroad(int k,int j,bool seller)
                {
                    var r=rows[k];
                    ref var c=ref data[j];
                    c.Sea=seller ? 1 : -1;
                    c.Slope=seller ? ends[j].SellSlope : ends[j].BuySlope;
                    c.Price=c.Replace=seller ? r.SrcPrice :
                        cells.ExportBids.TryGetValue((~r.Dst)*G+r.Good,out double bid) ? bid : ends[j].Price;
                    c.Flow+=Math.Max(0,r.Avg??0);
                }
                foreach(int k in buffers.Abroad)
                {
                    ref var lane=ref cells.Lanes[k];
                    if(keys[lane.Src]<0)Abroad(k,lane.Src,true);
                    if(keys[lane.Dst]<0)Abroad(k,lane.Dst,false);
                }
                for(int k=0;k<activeCount;k++)
                    if(guarantees[k]>=0 && slots[k]>=0)
                    {
                        ref var t=ref routes[slots[k]];
                        t.Guarantee=t.Promise=Math.Max(0,targets[k].Result(ends).Order);
                    }
                // First what merchants would move if freight had room, which the
                // freight markets must see. Then what can be moved.
                EachGood(g=>
                {
                    int from=first[g],to=first[g+1];
                    if(to<=from)return;
                    TradeModel.Book(data,routes,from,to,curves[g],TradeModel.Local);
                    bool limited=false;
                    for(int j=from;j<to;j++)
                    {
                        ref var t=ref routes[j];
                        t.Wish=t.Order>=FlowPlanning.Minimum ? t.Order : 0;
                        // A promise that cannot arrive covers no need.
                        if(t.Promise>t.Reach){limited=true;t.Guarantee=t.Reach>=FlowPlanning.Minimum ? t.Reach : 0;}
                        limited|=t.Reach<t.Room;
                        t.Room=Math.Min(t.Room,t.Reach);
                    }
                    if(limited)TradeModel.Book(data,routes,from,to,curves[g],TradeModel.Local);
                });
                for(int j=0;j<count;j++)
                {
                    int i=cells.Keys[j];
                    // Untouched ends keep their expected price and no parity.
                    if(i<0 || !(data[j].Replace>0))continue;
                    worth.Parity[i]=data[j].Parity;
                    worth.Worth[i]=data[j].Value;
                }
            }

            // Read back beside the route's other results, in parallel.
            void Ordered(int k,in TradeModel.Route t,ref FlowPlanning.Route target)
            {
                margin[k]=workspace.Merchants.Cells[t.Dst].Value-landed[k];
                wishes[k]=t.Wish;
                if(t.Promise>0)return;
                target.Direct=true; target.New=false;
                double q=t.Order>=FlowPlanning.Minimum ? t.Order : 0;
                // Goods already waiting are in the market's position.
                target.Target=rows[k].Src<0 ? q : waitingQty[k]+q;
            }

            // Filled beside the route's own planning fields, while its record is
            // in cache. A route outside the plan orders nothing and ships what
            // waits.
            void Merchant(int k,TradeRow r,TradeModel.Route[] routes,int slot,ref FlowPlanning.Route target)
            {
                ref var lane=ref workspace.Lanes[k];
                if(guarantees[k]<0 && !lane.Blocked)
                {
                    target.Direct=true; target.New=false;
                    target.Target=r.Src<0 ? 0 : waitingQty[k];
                }
                if(slot<0)return;
                ref var t=ref routes[slot];
                t=default;
                t.Src=lane.Src; t.Dst=lane.Dst;
                t.Lag=lane.Kept ? workspace.Lags[k] : 1;
                t.Factor=t.PlainFactor=r.Conv;
                t.Fixed=t.PlainFixed=r.Landed-r.Conv*r.SrcPrice;
                if(r.ImpSub>0 || r.Subsidy>0)
                {
                    int from=costs.NationOfEnd(r.Src),to=costs.NationOfEnd(r.Dst);
                    if(from!=to)
                    {
                        double fx=Tariffs.FxRate(book.Par,from,to),fee=1-Tariffs.ExchangeFee;
                        t.PlainFactor+=fx*(r.ImpSub/fee+r.Subsidy);
                        t.PlainFixed+=r.ImpSub*(r.Border-fx*r.SrcPrice/fee);
                    }
                }
                t.Room=waitingQty[k]>1e-6 ? Math.Max(0,(r.Avg??0)-waitingQty[k]) : double.PositiveInfinity;
                // A supplier that no freight can reach supplies nobody.
                t.Reach=Math.Max(0,Reach(k)-waitingQty[k]);
            }

            // The most this route could move if it had every leg to itself.
            // Several legs may use one freight market, so add their needs.
            double Reach(int k)
            {
                var path=paths[k]; var u=units[k];
                Span<int> cells=stackalloc int[48]; Span<double> needs=stackalloc double[48];
                int n=0;
                for(int i=0;i<path.Legs.Length;i++)
                {
                    int mode=(path.LegMode??path.Modes)[i],start=u.Start[i],l=path.Legs[i];
                    double here=RouteUnits.StepUnits(u,path,i,mode),share=path.LegMode==null ? 1 : path.LegShare?[i]??1;
                    if(mode==RouteUnits.Rail && book.LegacyRail[l]==0 && book.RailCapacity[l]>0)
                    {
                        var edge=graph.GetLeg(l);
                        double a=book.RailWeight[l*2],b=book.RailWeight[l*2+1];
                        bool both=a>0 && b>0;
                        Need(cells,needs,ref n,b>a ? edge.To : edge.From,mode,here*share*(both ? Math.Max(a,b) : 1));
                        if(both)Need(cells,needs,ref n,b>a ? edge.From : edge.To,mode,here*share*Math.Min(a,b));
                    }
                    else Need(cells,needs,ref n,start,mode,here*share);
                    if(share<1)Need(cells,needs,ref n,start,RouteUnits.Road,u.Road[i]*(1-share));
                }
                if(path.Sea!=null)Need(cells,needs,ref n,path.Sea.Port,RouteUnits.Sea,rows[k].SeaUnits*(path.Sea.Steam ? 1 : .5));
                double most=double.PositiveInfinity;
                for(int i=0;i<n;i++)most=Math.Min(most,freightRoom[cells[i]]/needs[i]);
                return most;
            }

            void Need(Span<int> cells,Span<double> needs,ref int n,int state,int mode,double amount)
            {
                int service=modeService[mode];
                if(service<0 || !(amount>0))return;
                int cell=state*serviceCount+service;
                for(int i=0;i<n;i++)if(cells[i]==cell){needs[i]+=amount;return;}
                if(n==cells.Length)throw new InvalidOperationException("Freight path is too long");
                cells[n]=cell; needs[n++]=amount;
            }

            // Active price caps by state and good, or null when there are none.
            double[] PriceLimits()
            {
                if(!(w.State["politics"]?["priceCap"] is JArray caps) || caps.Count==0)return null;
                int week=Scalar.Integer(w.State["week"]);
                double[] limits=null;
                foreach(var r in caps)
                {
                    if(Scalar.Integer(r["until"])<=week)continue;
                    int s=Scalar.Integer(r["state"]),g=Scalar.Integer(r["good"]);
                    if((uint)s>=(uint)S || (uint)g>=(uint)G)continue;
                    limits??=Cells.Reset(ref workspace.Merchants.Limits,S*G);
                    ref double limit=ref limits[s*G+g];
                    double price=Scalar.Real(r["price"]);
                    limit=limit>0 ? Math.Min(limit,price) : price;
                }
                return limits;
            }

            // Earnings before freight for each unit of freight cost. Guaranteed
            // food goes first. Equal earnings share a shortage equally.
            double[] CargoRanks()
            {
                var ranks=Cells.Buffer(ref workspace.Ranks,Math.Max(1,activeCount));
                for(int k=0;k<activeCount;k++)
                {
                    var r=rows[k];
                    double value=r.Dst<0 ? RegionBid(r) :
                        worth!=null ? worth.Worth[r.Dst*G+r.Good] : book.Expected[r.Dst*G+r.Good];
                    ranks[k]=guarantees[k]>=0 ? double.MaxValue :
                        r.FreightUnit>0 ? (value-r.Landed+r.FreightUnit)/r.FreightUnit : double.MaxValue/2;
                    if(double.IsNaN(ranks[k]))ranks[k]=double.MinValue;
                }
                return ranks;
            }
            double RegionBid(TradeRow r) => workspace.ExportBids.TryGetValue((~r.Dst)*G+r.Good,out double bid) ?
                bid : NativeRoutes.Bid(w,~r.Dst,r.Good);
        }
    }
}
