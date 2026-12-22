using System;
using System.Collections.Generic;
using System.Linq;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeFreight
    {
        sealed partial class Planner
        {
            static readonly string[] Modes={"road","river","canal","rail","coast","sea"};
            // Keep decisions in route order. Export before the next phase can append events.
            void Reason(int k,string act,double amount,string block=null,double paid=0) =>
                workspace.Changes.Add((k,act,amount,block,paid));

            void FlushReasons()
            {
                var changes=workspace.Changes;
                if(changes.Count==0) return;
                // Resolve IDs once per distinct participant in this event batch.
                var actors=Cells.Reset(ref workspace.NationIds,N);
                var goods=Cells.Reset(ref workspace.GoodIds,G);
                var states=Cells.Reset(ref workspace.StateIds,S);
                string End(int x) => x<0 ? NativeRoutes.End(tables,x) :
                    (states[x]??=NativeRoutes.End(tables,x));
                foreach(var change in changes)
                {
                    var r=rows[change.Route];
                    new ReportEvent {
                        Kind="trade",Freight=true,Actor=(actors[r.Nation]??=Scalar.Text(tables["nations"][r.Nation]["id"])),
                        Target="good",Item=(goods[r.Good]??=Scalar.Text(tables["goods"][r.Good]["id"])),
                        From=End(r.Src),To=End(r.Dst),
                        Act=change.Action,Amount=change.Amount,Block=change.Block,
                        A=r.Margin,B=r.Target,C=change.Paid
                    }.Emit(reasons);
                }
                changes.Clear();
            }

            void Record(byte[] values,int i,string type,string table,int row,int mode,double amount)
            {
                byte full=(byte)(amount>0?1:0);
                if (values[i]==full) return;
                values[i]=full;
                string id=Scalar.Text(tables[table][row]["id"]);
                reasons.Add(new JObject { ["kind"]="freight", ["actor"]=new JObject { ["type"]=type,["id"]=id },
                    ["act"]=full>0?"full":"free",["target"]=new JObject { ["type"]="mode",["id"]=Modes[mode] },["amount"]=amount });
            }

            double[] Ensure(string key,int count)
            {
                if (!(legs[key] is JObject) || A(legs[key]).Length!=count) legs[key]=w.AddColumn(new double[count]);
                return A(legs[key]);
            }

            // Only live campaigns own independent route buffers. Standalone
            // packets may alias columns and must keep their original traversal.
            int Blocks => w.LiveAccounts && activeCount>=4096 ?
                Math.Min(16,Math.Max(1,Environment.ProcessorCount/2)) : 1;

            byte[] OpenPorts()
            {
                var levels=NativeRoutes.Ports(w);
                var open=Cells.Reset(ref workspace.Open,S);
                for(int i=0;i<S;i++) if(levels[i]>0) open[i]=1;
                return open;
            }

            void Capacity()
            {
                int L=tables["legs"].Count;
                int blocks=capacityBlocks;
                var open=blocks>1 ? workspace.Open : OpenPorts();
                var closed=Cells.Reset(ref workspace.Closed,L);
                var legacy=Cells.Reset(ref workspace.Legacy,L);
                var cap=Cells.Reset(ref workspace.Capacity,L*4);
                var closures=B(legs["closed"]); var canals=B(legs["canal"]);
                var passes=legs["passBuilt"] is JObject built ? B(built) : null;
                double Cap(double q) => book.Free && q>0 ? double.PositiveInfinity : q;
                for (int l=0;l<L;l++)
                {
                    var edge=graph.GetLeg(l);
                    closed[l]=closures[l]!=0; legacy[l]=book.LegacyRail[l]!=0;
                    cap[4*l+1]=Cap(!closed[l] && edge.River!=0 ? 400 : 0);
                    cap[4*l+2]=Cap(!closed[l] && canals[l]!=0 ? 600 : 0);
                    bool pass=passes!=null && passes[l]!=0;
                    cap[4*l+3]=Cap(closed[l] || (double.IsNaN(edge.Rail) && !pass) ? 0 : book.RailCapacity[l]);
                }
                var routes=workspace.CapacityRows;
                var allocation=workspace.Allocation;
                if(allocation==null || allocation.Traffic.Length!=closed.Length || allocation.PortUsage.Length!=open.Length)
                    allocation=workspace.Allocation=new FreightCapacity.Book(closed.Length,open.Length);
                if(blocks>1)allocation.Fold(workspace.Batches,blocks,legacy,cap);
                else allocation.Reuse(open,closed,legacy,cap,routes,activeCount);
                var used=A(legs["used"]);
                var over=Ensure("over",used.Length);
                var weekly=Ensure("heldWk",4*S);
                Ensure("held",4*S); Ensure("shortPts",3*S);
                Array.Clear(weekly,0,weekly.Length);
                var portUsed=A(legs["portUsed"]);var portFull=B(legs["portFull"]);
                var full=B(legs["full"]);
                var demand=legs["want"] is JObject want?A(want):null;
                var railBulk=legs["railBulk"] is JObject bulk?A(bulk):null;
                for (int s=0;s<S;s++)
                {
                    portUsed[s]=allocation.PortUsage[s];
                    double amount=weekly[4*s+3]=allocation.PortExcess[s];
                    Record(portFull,s,"state","states",s,4,amount);
                }
                for (int l=0;l<L;l++)
                {
                    if(demand!=null)demand[l]+=.25*(allocation.Traffic[l]-demand[l]);
                    if(railBulk!=null)railBulk[l]=Math.Min(allocation.Request[4*l+3],cap[4*l+3]);
                    used[6*l]=allocation.Used[4*l];
                    for (int m=1;m<=3;m++)
                    {
                        int i=l*6+m;
                        int j=4*l+m;
                        used[i]=allocation.Used[j];
                        over[i]=allocation.Request[j]>cap[j]?allocation.Request[j]-cap[j]:0;
                        Record(full,i,"leg","legs",l,m,over[i]);
                    }
                }
                // Allocation has finished all shared reductions. Requote only
                // the affected routes, just as in Prepare's independent pass.
                var need=Cells.Buffer(ref workspace.Need,activeCount);
                if(blocks==1)Apply(0);
                else System.Threading.Tasks.Parallel.For(0,blocks,Apply);
                void Apply(int block)
                {
                    int end=activeCount*(block+1)/blocks;
                    for(int k=activeCount*block/blocks;k<end;k++)
                    {
                        var r=rows[k]; var path=paths[k];
                        if(blocks==1)orders[k]=routes[k].Order;
                        r.Order=orders[k];
                        int count=path.Modes.Length;
                        var previousModes=path.LegMode;
                        var previousShares=path.LegShare;
                        bool replaceModes=previousModes?.Length!=count;
                        bool replaceShares=previousShares?.Length!=count;
                        bool changed=false;
                        if(!replaceModes && !replaceShares)
                        {
                            // Complete vectors are the normal retained case.
                            // Road shares are ignored by the prior quote, even
                            // when a stale stored share needs normalization.
                            for(int i=0;i<count;i++)
                            {
                                int mode=path.Modes[i];
                                double fraction=mode>0 && mode<=3 ? allocation.Share[4*path.Legs[i]+mode] : 1;
                                int selected=fraction>0 ? mode : 0;
                                double share=fraction>0 ? fraction : 1;
                                if(previousModes[i]!=selected)replaceModes=changed=true;
                                if(previousShares[i]!=share)
                                {
                                    replaceShares=true;
                                    if(previousModes[i]!=RouteUnits.Road)changed=true;
                                }
                            }
                        }
                        else
                        {
                            for (int i=0;i<count;i++)
                            {
                                int mode=path.Modes[i];
                                double fraction=mode>0 && mode<=3 ? allocation.Share[4*path.Legs[i]+mode] : 1;
                                int selected=fraction>0 ? mode : 0;
                                double share=fraction>0 ? fraction : 1;
                                int priorMode=previousModes==null ? mode : i<previousModes.Length ? previousModes[i] : -1;
                                double priorShare=previousModes==null || previousShares==null || priorMode==RouteUnits.Road
                                    ? 1 : i<previousShares.Length ? previousShares[i] : double.NaN;
                                if (selected!=priorMode || share!=priorShare) changed=true;
                                if (!replaceModes && previousModes[i]!=selected) replaceModes=true;
                                if (!replaceShares && previousShares[i]!=share) replaceShares=true;
                            }
                        }
                        // Preserve existing vectors when capacity did not
                        // change the allocation. Do not mutate potentially shared columns.
                        if (replaceModes || replaceShares)
                        {

                            if (replaceModes) path.LegMode=new int[count];
                            if (replaceShares) path.LegShare=new double[count];
                            for (int i=0;i<count;i++)
                            {
                                int mode=path.Modes[i];
                                double fraction=mode>0 && mode<=3 ? allocation.Share[4*path.Legs[i]+mode] : 1;
                                if (replaceModes) path.LegMode[i]=(fraction>0 ? mode : 0);
                                if (replaceShares) path.LegShare[i]=fraction>0 ? fraction : 1;
                            }


                        }
                        if (changed) Quote(k,costs.NationOfEnd(r.Src),costs.NationOfEnd(r.Dst));
                        if (!Kept(r)) margin[k]=r.Margin;
                    }
                }
            }

            double[] Pay()
            {
                var cash=A(w.State["nations"]["ownersCash"]);
                var noCash=B(trade["noCash"]);
                var needed=Cells.Reset(ref workspace.Needed,N);
                if(workspace.Countries?.Length!=N)workspace.Countries=new List<int>[N];
                var countryRows=workspace.Countries;
                foreach(var list in countryRows)list?.Clear();
                var need=workspace.Need;
                var share=Cells.Buffer(ref workspace.Paid,activeCount);
                Array.Fill(share,1d,0,activeCount);
                for (int k=0;k<activeCount;k++)
                {
                    int n=workspace.Lanes[k].Nation;
                    (countryRows[n]??=new List<int>()).Add(k);
                    needed[n]+=need[k];
                }
                for (int n=0;n<N;n++)
                {
                    double scale=FlowPlanning.CashScale(cash[n],needed[n]);
                    byte no=(byte)(needed[n]>0 && scale==0?1:0);
                    if (no!=noCash[n])
                    {
                        noCash[n]=no;
                        new ReportEvent { Kind="trade",Freight=true,Actor=Scalar.Text(tables["nations"][n]["id"]),
                            Act=no!=0?"no_cash":"cash_ok",Amount=cash[n],A=needed[n] }.Emit(reasons);
                    }
                    if (scale>=1 || countryRows[n]==null) continue;
                    var pending=workspace.Pending;
                    pending.Clear();
                    var rates=workspace.FundingRates;
                    if(rates==null || rates.Length<activeCount)
                        rates=Cells.Reset(ref workspace.FundingRates,activeCount);
                    foreach(int k in countryRows[n])
                    {
                        if (need[k]>0) { pending.Add(k); rates[k]=Rate(k); } else share[k]=scale;
                    }
                    double left=Math.Max(0,cash[n]);
                    pending.Sort((a,b)=>{
                        int priority=(guarantees[b]>=0).CompareTo(guarantees[a]>=0);
                        if(priority!=0)return priority;
                        int rate=rates[b].CompareTo(rates[a]);
                        return rate!=0 ? rate : a.CompareTo(b);
                    });
                    foreach (int k in pending)
                    {
                        share[k]=left>=need[k] ? 1 : left/need[k];
                        left=Math.Max(0,left-need[k]);
                    }
                }
                return share;
            }

            void Orders()
            {
                var svc=modeService;
                int road=svc[RouteUnits.Road],ship=svc[RouteUnits.Sea];
                // Scoped to the campaign's current week through service settlement.
                var freight=workspace.Freight;
                // Network pooling groups across routes, so it uses one list per cell.
                int blocks=Scalar.OptionalFlag(trade["network"])==true ? 1 : Blocks;
                int width=S*serviceCount;
                freight.Reset(width,activeCount,blocks);
                freight.Ranks=CargoRanks();
                scratch.RemoveAnnotations<NativeTraders.FreightOrders>();
                scratch.AddAnnotation(freight);
                var room=freightRoom;
                var cash=A(w.State["nations"]["ownersCash"]);
                var bookings=workspace.Bookings??=new FreightBookings();
                bookings.Begin(activeCount,blocks);
                if(blocks==1)PostRange(0);
                else System.Threading.Tasks.Parallel.For(0,blocks,PostRange);
                // A merchant buys only what every leg of its route can carry.
                bookings.Book(freight.Ranks,orders,waitingQty,room,activeCount,blocks);
                var need=workspace.Need;
                Spread(blocks,(begin,end)=>
                {
                    for(int k=begin;k<end;k++)
                    {
                        need[k]=bookings.Bought[k]>0 ? bookings.Bought[k]*rows[k].CostN : 0;
                        if(bookings.Moved[k]>0)need[k]+=bookings.Moved[k]*
                            (rows[k].FreightUnit*Tariffs.FxRate(book.Par,costs.NationOfEnd(rows[k].Dst),rows[k].Nation));
                    }
                });
                var paid=Pay();
                freight.Unserved=bookings.Leftover(orders,wishes,waitingQty,paid,width,serviceSlots,A(legs["heldWk"]));
                var reports=Cells.Buffer(ref workspace.Reports,blocks);
                if(blocks==1)Finish(0);
                else System.Threading.Tasks.Parallel.For(0,blocks,Finish);
                void Spread(int count,Action<int,int> run)
                {
                    if(count<=1){run(0,activeCount);return;}
                    System.Threading.Tasks.Parallel.For(0,count,b=>run(activeCount*b/count,activeCount*(b+1)/count));
                }
                void PostRange(int block)
                {
                    int offset=block*width;
                    int end=activeCount*(block+1)/blocks;
                    for(int k=activeCount*block/blocks;k<end;k++)
                    {
                        var r=rows[k]; var path=paths[k]; var u=units[k];
                        bool posting=orders[k]>0 || waitingQty[k]>0 || wishes[k]>0;
                        int count=path.Legs.Length;
                        // The weekly fork owns these buffers. Every slot is
                        // overwritten below, including a possible sea extension.
                        int size=count+(path.Sea==null?0:1);
                        var fill=r.Fill?.Length==size?r.Fill:new double[size];
                        var overflow=r.FillRoad?.Length==count?r.FillRoad:new double[count];
                        var rail=r.FillRail2?.Length==count?r.FillRail2:new double[count];
                        bookings.Open(block,k);
                        void Post(int state,int service,int slot,double a,double b)
                        {
                            if (service<0 || !posting) return;
                            int cell=state*serviceCount+service;
                            if(orders[k]>0 || waitingQty[k]>0)freight.Add(offset+cell,k,k*64+slot,a,b);
                            if(a*b>0)bookings.Add(block,cell,a*b);
                        }
                        for (int i=0;i<count;i++)
                        {
                            int mode=path.LegMode[i], service=svc[mode], start=u.Start[i], l=path.Legs[i];
                            double unitsHere=RouteUnits.StepUnits(u,path,i,mode), share=path.LegShare[i];
                            bool buy=unitsHere>0 && service>=0, second=false;
                            fill[i]=buy?0:1;
                            overflow[i]=share<1 && u.Road[i]>0 && road>=0 ? 0 : 1;
                            if (mode==RouteUnits.Rail && book.LegacyRail[l]==0 && book.RailCapacity[l]>0)
                            {
                                var edge=graph.GetLeg(l);
                                double a=book.RailWeight[l*2], b=book.RailWeight[l*2+1];
                                second=a>0 && b>0;
                                Post(b>a ? edge.To : edge.From,service,i,share*(second?Math.Max(a,b):1),unitsHere);
                                if (second) Post(b>a ? edge.From : edge.To,service,32+i,share*Math.Min(a,b),unitsHere);
                            }
                            else Post(start,service,i,share,unitsHere);
                            rail[i]=buy && second ? 0 : 1;
                            if (share<1) Post(start,road,16+i,1-share,u.Road[i]);
                        }
                        if (path.Sea!=null)
                        {
                            fill[count]=r.SeaUnits>0 && ship>=0 ? 0 : 1;
                            Post(path.Sea.Port,ship,count,r.SeaUnits,path.Sea.Steam ? 1 : .5);
                        }
                        r.Fill=fill; r.FillRoad=overflow; r.FillRail2=rail;
                        bookings.Close(block,k,orders[k]+waitingQty[k],room,cash[r.Nation]>0);
                    }
                }
                void Finish(int block)
                {
                    var changes=reports[block]??=new List<(int,string,double,string,double)>();
                    changes.Clear();
                    int end=activeCount*(block+1)/blocks;
                    for(int k=activeCount*block/blocks;k<end;k++)
                    {
                        var r=rows[k];
                        double order=bookings.Bought[k]*paid[k];
                        r.Order = order; r.SeedFlow = freight.Seeds[k]=Math.Min(order,r.SeedAnchor);
                        // Goods without a booking stay at their source unpaid.
                        r.Unpaid = waitingQty[k]-bookings.Moved[k]*paid[k];
                        r.FreightWait = bookings.Turned[k];
                        double flow=flows[k];
                        if (Blocked(r) && !prior[k]) changes.Add((k,"blocked",flow,r.Blocked,0));
                        double noted=r.Noted??double.NaN;
                        string act=noted==0 && flow>0 ? "start" : noted>0 && flow==0 ? "stop" :
                            noted>0 && Math.Abs(flow-noted)>=.25*noted ? (flow>noted ? "raise" : "cut") : null;
                        if (act==null) continue;
                        r.Noted=flow;
                        changes.Add((k,act,flow,null,paid[k]));
                    }
                }
                // Contiguous blocks keep the original event order, including
                // a block notice immediately before an action for the same row.
                for(int b=0;b<blocks;b++)
                {
                    workspace.Changes.AddRange(reports[b]);
                    reports[b].Clear();
                }
            }
        }
    }
}
