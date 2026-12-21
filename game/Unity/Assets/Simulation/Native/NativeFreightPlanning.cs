using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeFreight
    {
        sealed partial class Planner
        {
            // The existing native planning kernels accept compact, first-touch
            // cell indices. Keep insertion order explicit across runtimes.
            internal sealed class Cells
            {
                // The same two passes run in sequence. Reuse their dense cell map
                // and value buffers, never a price, order or allocation result.
                int[] domestic=Array.Empty<int>(),abroad=Array.Empty<int>();
                internal readonly List<int> Keys=new List<int>();
                internal ImportNeeds.Route[] Needs;
                internal ImportNeeds.Cell[] Imports;
                internal FlowPlanning.Route[] Targets;
                internal FlowPlanning.Cell[] FlowCells;
                internal double[] Rates,Pipe,Need,Landed,Flows,Waiting,Orders,Margin,Basis,Anchor,Extra;
                internal bool[] Prior;
                internal int[] Guarantees,Sort,Order,Starts,Sequence;
                internal TradeRow[] Active;
                internal RouteUnits.Route[] Paths;
                internal RouteUnits.Steps[] Units;
                internal readonly Dictionary<int,double> ExportBids=new Dictionary<int,double>();
                internal RouteCosts.Breakdown[] Quotes;
                internal DeliveryMargin[] Margins;
                internal double[] Bids,Surplus;
                internal double[] Needed,Capacity;
                internal bool[] Closed,Legacy;
                internal byte[] Open;
                internal FreightCapacity.Book Allocation;

                internal static T[] References<T>(ref T[] values,int count)
                {
                    if(values!=null && values.Length>count)
                        Array.Clear(values,count,values.Length-count);
                    return Reset(ref values,count);
                }
                internal FreightCapacity.Route[] CapacityRows;
                internal readonly NativeTraders.FreightOrders Freight=new NativeTraders.FreightOrders();
                internal readonly Dictionary<string,TradeRow> Arrivals=new Dictionary<string,TradeRow>();
                internal readonly Dictionary<string,double> Queued=new Dictionary<string,double>();
                internal readonly List<int> Plan=new List<int>(),Solo=new List<int>();

                internal static T[] Reset<T>(ref T[] rows,int count)
                {
                    if(rows==null || rows.Length<count)
                        rows=new T[Math.Max(count,(rows?.Length??0)*2)];
                    else Array.Clear(rows,0,count);
                    return rows;
                }

                internal Cells Begin(int size)
                {
                    if(domestic.Length<size)domestic=new int[size];
                    else Array.Clear(domestic,0,domestic.Length);
                    Array.Clear(abroad,0,abroad.Length);
                    Keys.Clear();
                    return this;
                }
                public int Index(int key)
                {
                    int slot=key<0 ? ~key : key;
                    if(key<0 && slot>=abroad.Length)
                        Array.Resize(ref abroad,Math.Max(slot+1,Math.Max(64,abroad.Length*2)));
                    var map=key<0 ? abroad : domestic;
                    if(map[slot]!=0)return map[slot]-1;
                    Keys.Add(key);
                    map[slot]=Keys.Count;
                    return Keys.Count-1;
                }
            }

            void Needs()
            {
                Array.Copy(basis,anchor,activeCount);
                var cells=workspace.Begin(S*G);
                var routes=Cells.Reset(ref cells.Needs,activeCount);
                int total=plan.Count+solo.Count;
                var dense=Cells.Reset(ref cells.Sequence,total);
                plan.CopyTo(dense); solo.CopyTo(dense,plan.Count);
                bool domestic=false;
                for(int pos=0;pos<total;pos++)
                {
                    int k=dense[pos];
                    int src=rows[k].Src,dst=rows[k].Dst,g=rows[k].Good;
                    ref var r=ref routes[k];
                    r.Src=src<0 ? -1 : cells.Index(src*G+g);
                    r.Dst=dst<0 ? -1 : cells.Index(dst*G+g);
                    r.Base=basis[k]; r.Previous=rows[k].Anchor;
                    if(dst<0) continue;
                    domestic=true;
                    r.Landed=landed[k]; r.Lag=graph.LagOf(paths[k]);
                }
                if(!domestic) return;
                var spare=A(inventory["spare"]);
                var local=markets["localWanted"]??markets["buyLocal"];
                var own=A(inventory["own"]); var gap=A(inventory["gap"]);
                var makers=B(inventory["makers"]); var average=A(markets["flowAvg"]);
                var wanted=local is JObject ? A(local) : null;
                var cover=ImportNeeds.Cover(tables);
                var data=Cells.Reset(ref cells.Imports,cells.Keys.Count);
                for(int j=0;j<cells.Keys.Count;j++)
                {
                    int c=cells.Keys[j];
                    ref var cell=ref data[j];
                    cell.Index=c; cell.Head=-1; cell.Maker=makers[c]!=0;
                    cell.Spare=cell.Original=spare[c];
                    cell.Need=gap[c]-Math.Max(0,shelf[c]-cover[c%G]*average[c])/8;
                    cell.Local=(wanted?[c]??0)-own[c]; cell.Pipe=pipe[c];
                }
                ImportNeeds.Allocate(routes,data,order,dense,plan.Count,total);
                for(int j=0;j<cells.Keys.Count;j++)
                {
                    ref var changed=ref data[j];
                    if(changed.Spare!=changed.Original)spare[changed.Index]=changed.Spare;
                }
                for(int pos=0;pos<total;pos++)
                {
                    int k=dense[pos];
                    ref var r=ref routes[k];
                    if(r.Dst<0) continue;
                    anchor[k]=r.Anchor;
                    extra[k]=data[r.Dst].Pipe-data[r.Dst].Wanted;
                    if(r.Seed) rows[k].FirstOrder = r.First;
                }
            }

            void Targets()
            {
                var cells=workspace.Begin(S*G);
                var sequence=Cells.Reset(ref workspace.Sequence,solo.Count+plan.Count);
                solo.CopyTo(sequence); Array.Copy(order,0,sequence,solo.Count,plan.Count);
                var routes=Cells.Reset(ref cells.Targets,activeCount);
                var requests=Cells.Reset(ref cells.Margins,activeCount);
                var bids=Cells.Reset(ref cells.Bids,activeCount);
                var surplus=Cells.Reset(ref cells.Surplus,activeCount);
                for(int k=0;k<activeCount;k++)
                {
                    var r=rows[k];
                    int src=rows[k].Src,dst=rows[k].Dst,g=rows[k].Good;
                    ref var route=ref routes[k];
                    route.Src=cells.Index(src*G+g); route.Dst=cells.Index(dst*G+g);
                    route.Kept=Kept(r); route.Blocked=Blocked(r); route.Guaranteed=guarantees[k]>=0;
                    route.Current=src>=0 && dst>=0 && route.Kept && !route.Blocked && !route.Guaranteed;
                    r.OriginBid=null;
                    r.SharedNeed=0;
                    route.New=route.Kept && r.Age==0 && r.Margin>0;
                    if(route.Kept) { route.Margin=margin[k]; route.Conv=r.Conv; }
                    route.Flow=flows[k]; route.Waiting=waitingQty[k];
                    route.Anchor=anchor[k]; route.Extra=extra[k];
                    route.Seed=r.SeedAnchor; route.First=r.FirstOrder;
                    if(dst<0) route.Average=r.Avg52;
                    if(src<0 || dst<0) route.Cost=r.CostUnit;
                    if(!route.Guaranteed) continue;
                    int i=dst*G+g;
                    route.Target=basis[k]+(markets["localWait"] is JObject wait ? A(wait)[i] :
                        A(markets["demand"])[i]*(1-A(markets["fill"])[i]));
                }
                var bullion=w.State["continent"]?["bullion"];
                double gold=Scalar.OptionalReal(bullion?["goldStock"])??0,start=Scalar.OptionalReal(bullion?["goldStock0"])??0;
                double growth=gold>0 && start>0 ? gold/start : 1;
                var o=w.State["continent"]?["overseas"];
                var data=Cells.Reset(ref cells.FlowCells,cells.Keys.Count);
                var bases=A(markets["base"]); var averages=A(markets["flowAvg"]); var prices=A(markets["pe"]);
                double[] shipments=null;
                for(int j=0;j<cells.Keys.Count;j++)
                {
                    int key=cells.Keys[j],end=(int)Math.Floor((double)key/G),g=key-end*G;
                    ref var cell=ref data[j];
                    cell.Good=g;
                    if(end>=0)
                    {
                        cell.Base=bases[key]; cell.Avg=averages[key];
                        cell.Shelf=shelf[key]; cell.Price=prices[key];
                        continue;
                    }
                    int region=~end,i=region*G+g;
                    cell.Region=true;
                    double normal=A(o["normal"])[i],price=A(o["price"])[i];
                    cell.Offer(normal,price);
                    if(w.Column<sbyte>(o["side"])[i]!=1) continue;
                    shipments??=A(o["shipped"]);
                    double shipped=0;
                    for(int h=0;h<52;h++) shipped+=shipments[i*52+h];
                    cell.Bid(normal,price,A(o["purse"])[region],A(o["normalPurse"])[region]*growth,
                        A(o["ref"])[i],A(o["cycle"])[i],A(o["inbound"])[i],shipped);
                }
                // Solo decisions set direction flags before any open booking.
                // Each remaining range owns disjoint (endpoint, good) cells.
                var curves=FlowPlanning.Prices(tables);
                var wanted=(markets["localWanted"]??markets["buyLocal"]) is JObject local ? A(local) : null;
                var exports=markets["exportAvg"] is JObject foreign ? A(foreign) : null;
                var cash=A(w.State["nations"]["ownersCash"]);
                DeliveryMargin.Market Forecast(int key)
                {
                    double sales=Math.Max(0,averages[key]-(exports?[key]??0));
                    return new DeliveryMargin.Market {
                        Curve=curves[key%G], Stock=shelf[key], Basis=bases[key], Expected=prices[key],
                        Sales=sales, Use=Math.Max(0,wanted?[key]??sales)
                    };
                }
                foreach(int k in plan)
                {
                    if(!routes[k].Current)continue;
                    var r=rows[k];
                    requests[k]=new DeliveryMargin {
                        Source=Forecast(r.Src*G+r.Good), Destination=Forecast(r.Dst*G+r.Good),
                        SourceShare=1,DestinationShare=1,Cost=cells.Quotes[k],Cash=cash[r.Nation],
                        Waiting=Math.Max(0,waitingQty[k])
                    };
                }
                FlowPlanning.Compete(requests,data,routes,order,plan.Count);
                int offset=solo.Count;
                FlowPlanning.Allocate(curves,data,routes,sequence,offset,0,offset);
                EachGood(g=>FlowPlanning.Allocate(curves,data,routes,sequence,offset,
                    offset+starts[g],offset+starts[g+1]));
                for(int k=0;k<activeCount;k++)
                {
                    var r=rows[k];
                    ref var route=ref routes[k];
                    var cost=cells.Quotes[k];
                    double destination=data[route.Dst].Price;
                    if(route.Current)
                    {
                        ref var request=ref requests[k];
                        destination=request.Value(route.Target);
                        route.Waiting=waitingQty[k]=Math.Min(route.Target,request.Waiting);
                        r.SharedNeed=data[route.Dst].Imports;
                        r.OriginBid=cost.MaxBid(destination);
                        surplus[k]=(destination-cost.Landed-cost.Conversion*
                            (request.Ask(route.Target)-cost.SrcPrice))*cost.ToTrader;
                    }
                    else surplus[k]=margin[k]*cost.ToTrader;
                    bids[k]=r.Src<0 ? cost.SrcPrice : cost.MaxBid(destination);
                    var result=route.Result(data);
                    r.SeedAnchor = result.Seed;
                    r.Anchor = route.Anchor;
                    r.Target = route.Target;
                    r.Flow = flows[k]=result.Flow;
                    if(rows[k].Dst<0) r.Avg52 = result.Average;
                    r.Age=r.Age+1;
                    if (result.Unship)
                    {
                        int i=(rows[k].Nation*S+rows[k].Src)*G+rows[k].Good;
                        NativeTraders.AddStock(w,i,waitingQty[k],-1);
                        Reason(k,"unship",waitingQty[k],r.Blocked);
                        waitingQty[k]=0;
                        r.Waiting=0; r.Unpaid = 0;
                    }
                    r.Order = orders[k]=result.Order;
                }
            }
        }
    }
}
