using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeFreight
    {
        sealed partial class Planner
        {
            // One compact pass over keys instead of chasing route objects at each
            // serial reduction. Targets replaces keys with first-touch cell IDs.
            internal struct Lane
            {
                internal int Src,Dst,Good,Nation;
                internal bool Kept,Blocked;
            }

            // The existing native planning kernels accept compact, first-touch
            // cell indices. Keep insertion order explicit across runtimes.
            internal sealed class Cells
            {
                // The same two passes run in sequence. Reuse their dense cell map
                // and value buffers, never a price, order or allocation result.
                int[] domestic=Array.Empty<int>(),abroad=Array.Empty<int>();
                internal readonly List<int> Keys=new List<int>();
                internal Lane[] Lanes;
                internal ImportNeeds.Route[] Needs;
                internal ImportNeeds.Cell[] Imports;
                internal FlowPlanning.Route[] Targets;
                internal FlowPlanning.Cell[] FlowCells;
                internal double[] Rates,Pipe,Need,Landed,Flows,Waiting,Orders,Margin,Basis;
                internal bool[] Prior;
                internal int[] Guarantees,Sort,Order,Starts,Sequence;
                internal TradeRow[] Active;
                internal RouteUnits.Route[] Paths;
                internal RouteUnits.Steps[] Units;
                internal readonly Dictionary<int,double> ExportBids=new Dictionary<int,double>();
                internal double[] Needed,FundingRates,Capacity;
                internal bool[] Closed,Legacy;
                internal byte[] Open;
                internal readonly List<int> Pending=new List<int>();
                internal FreightCapacity.Book Allocation;

                internal static T[] References<T>(ref T[] values,int count)
                {
                    if(values!=null && values.Length>count)
                        Array.Clear(values,count,values.Length-count);
                    return Buffer(ref values,count);
                }
                internal FreightCapacity.Route[] CapacityRows;
                internal FreightCapacity.Batch[] Batches;
                internal NativeDispatch.Delivery[] Deliveries;
                internal double[] Paid;
                internal List<int>[] Countries,Returns;
                internal List<(int Route,string Action,double Amount,string Block,double Paid)>[] Reports;
                internal string[] NationIds,GoodIds,StateIds;
                internal readonly List<(int Route,string Action,double Amount,string Block,double Paid)> Changes=new();
                internal readonly NativeTraders.FreightOrders Freight=new NativeTraders.FreightOrders();
                internal readonly Dictionary<string,TradeRow> Arrivals=new Dictionary<string,TradeRow>();
                internal readonly Dictionary<string,double> Queued=new Dictionary<string,double>();
                internal readonly List<int> Plan=new List<int>(),Solo=new List<int>();

                // For ranges overwritten before their first read this week.
                internal static T[] Buffer<T>(ref T[] rows,int count)
                {
                    if(rows==null || rows.Length<count)
                        rows=new T[Math.Max(count,(rows?.Length??0)*2)];
                    return rows;
                }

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
                var cells=workspace.Begin(S*G);
                var routes=cells.Needs;
                int total=plan.Count+solo.Count;
                var dense=cells.Sequence;
                bool domestic=false;
                for(int pos=0;pos<total;pos++)
                {
                    int k=pos<plan.Count ? plan[pos] : dense[pos];
                    ref var lane=ref cells.Lanes[k];
                    ref var r=ref routes[k];
                    r.Src=lane.Src<0 ? -1 : cells.Index(lane.Src);
                    r.Dst=lane.Dst<0 ? -1 : cells.Index(lane.Dst);
                    if(r.Dst>=0)domestic=true;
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
                ImportNeeds.Allocate(routes,data,order,dense,plan.Count,total,starts,G);
                for(int j=0;j<cells.Keys.Count;j++)
                {
                    ref var changed=ref data[j];
                    if(changed.Spare!=changed.Original)spare[changed.Index]=changed.Spare;
                }
                // FirstOrder is visible at the needs yield. Only open plans seed.
                for(int pos=0;pos<plan.Count;pos++)
                {
                    int k=plan[pos];
                    if(routes[k].Seed)rows[k].FirstOrder=routes[k].First;
                }
            }

            int capacityBlocks;

            void Targets()
            {
                var cells=workspace.Begin(S*G);
                var sequence=Cells.Buffer(ref workspace.Sequence,solo.Count+plan.Count);
                solo.CopyTo(sequence); Array.Copy(order,0,sequence,solo.Count,plan.Count);
                var routes=Cells.Buffer(ref cells.Targets,activeCount);
                for(int k=0;k<activeCount;k++)
                {
                    ref var lane=ref cells.Lanes[k];
                    int i=lane.Dst;
                    lane.Src=cells.Index(lane.Src); lane.Dst=cells.Index(i);
                    if(guarantees[k]<0) continue;
                    routes[k].Target=basis[k]+(markets["localWait"] is JObject wait ? A(wait)[i] :
                        A(markets["demand"])[i]*(1-A(markets["fill"])[i]));
                }
                // Keep first-touch indexing and market column access serial.
                // Populate the remaining route fields in disjoint ranges.
                int blocks=capacityBlocks=Blocks;
                if(blocks==1) Populate(0);
                else System.Threading.Tasks.Parallel.For(0,blocks,Populate);
                void Populate(int block)
                {
                    int end=activeCount*(block+1)/blocks;
                    for(int k=activeCount*block/blocks;k<end;k++)
                    {
                        var r=rows[k];
                        int src=r.Src,dst=r.Dst;
                        ref var route=ref routes[k];
                        ref var lane=ref cells.Lanes[k];
                        double target=guarantees[k]>=0 ? route.Target : 0;
                        route=default;
                        route.Src=lane.Src; route.Dst=lane.Dst; route.Target=target;
                        route.Kept=lane.Kept; route.Blocked=lane.Blocked; route.Guaranteed=guarantees[k]>=0;
                        route.New=route.Kept && r.Age==0 && r.Margin>0;
                        if(route.Kept) { route.Margin=margin[k]; route.Conv=r.Conv; }
                        route.Flow=flows[k]; route.Waiting=waitingQty[k];
                        // Consume the finished import allocation directly. Neither
                        // scratch table is changed by the second cell-map reset.
                        route.Anchor=basis[k];
                        if(route.Kept && dst>=0)
                        {
                            ref var need=ref cells.Needs[k];
                            ref var cell=ref cells.Imports[need.Dst];
                            route.Anchor=need.Anchor;
                            route.Extra=cell.Pipe-cell.Wanted;
                        }
                        route.Seed=r.SeedAnchor; route.First=r.FirstOrder;
                        if(dst<0) route.Average=r.Avg52;
                        if(src<0 || dst<0) route.Cost=r.CostUnit;
                    }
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
                int offset=solo.Count;
                FlowPlanning.Allocate(curves,data,routes,sequence,offset,0,offset);
                EachGood(g=>FlowPlanning.Allocate(curves,data,routes,sequence,offset,
                    offset+starts[g],offset+starts[g+1]));
                // Prepare allocation inputs while the result is hot. Only
                // blocked domestic sources can return waiting goods. Drain
                // these exceptions in route order after all writers finish.
                var capacity=Cells.References(ref cells.CapacityRows,blocks>1?0:activeCount);
                var batches=blocks>1 ? Cells.Buffer(ref cells.Batches,blocks) : null;
                var open=batches==null ? null : OpenPorts();
                var closed=batches==null ? null : B(legs["closed"]);
                var returns=Cells.Buffer(ref cells.Returns,blocks);
                for(int block=0;block<blocks;block++) returns[block]?.Clear();
                if(blocks==1) Finish(0);
                else System.Threading.Tasks.Parallel.For(0,blocks,Finish);
                void Finish(int block)
                {
                    FreightCapacity.Batch batch=null;
                    if(batches!=null)
                    {
                        batch=batches[block]??=new FreightCapacity.Batch();
                        batch.Count=0;
                        batch.Replay=false;
                    }
                    int end=activeCount*(block+1)/blocks;
                    for(int k=activeCount*block/blocks;k<end;k++)
                    {
                        var r=rows[k];
                        ref var route=ref routes[k];
                        var result=route.Result(data);
                        r.SeedAnchor = result.Seed;
                        r.Anchor = route.Anchor;
                        r.Target = route.Target;
                        r.Flow = flows[k]=result.Flow;
                        if(rows[k].Dst<0) r.Avg52 = result.Average;
                        r.Age=r.Age+1;
                        if(result.Unship) (returns[block]??=new List<int>()).Add(k);
                        r.Order = orders[k]=result.Order;
                        var path=paths[k];
                        double waiting=result.Unship ? 0 : Math.Max(0,waitingQty[k]);
                        double bulk=graph.BulkAt(path.Good);
                        int port=path.Sea?.Port??-1;
                        if(batch!=null)batch.Pack(ref orders[k],waiting,bulk,port,path.Legs,path.Modes,closed,open);
                        else capacity[k]=new FreightCapacity.Route { Order=result.Order, Waiting=waiting,
                            Bulk=bulk, Port=port, Path=path.Legs, Modes=path.Modes };
                    }
                }
                for(int block=0;block<blocks;block++)
                {
                    if(returns[block]==null) continue;
                    foreach(int k in returns[block])
                    {
                        var r=rows[k];
                        int i=(rows[k].Nation*S+rows[k].Src)*G+rows[k].Good;
                        w.TradeValues(trade["held"])[i]+=waitingQty[k];
                        Reason(k,"unship",waitingQty[k],r.Blocked);
                        waitingQty[k]=0;
                        r.Waiting=0; r.Unpaid = 0;
                    }
                }
            }
        }
    }
}
