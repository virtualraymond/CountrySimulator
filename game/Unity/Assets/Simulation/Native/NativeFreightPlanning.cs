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
            sealed class Cells
            {
                readonly Dictionary<int,int> ids=new Dictionary<int,int>();
                public readonly List<int> Keys=new List<int>();
                public int Index(int key)
                {
                    if (ids.TryGetValue(key,out int i)) return i;
                    ids.Add(key,Keys.Count);
                    Keys.Add(key);
                    return Keys.Count-1;
                }
            }

            void Needs()
            {
                Array.Copy(basis,anchor,basis.Length);
                var cells=new Cells();
                var routes=new ImportNeeds.Route[rows.Length];
                var dense=new int[plan.Count+solo.Count];
                plan.CopyTo(dense); solo.CopyTo(dense,plan.Count);
                bool domestic=false;
                foreach(int k in dense)
                {
                    int src=sources[k],dst=destinations[k],g=goods[k];
                    ref var r=ref routes[k];
                    r.Src=src<0 ? -1 : cells.Index(src*G+g);
                    r.Dst=dst<0 ? -1 : cells.Index(dst*G+g);
                    r.Base=basis[k]; r.Previous=D(rows[k],"anchor");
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
                var data=new ImportNeeds.Cell[cells.Keys.Count];
                for(int j=0;j<data.Length;j++)
                {
                    int c=cells.Keys[j];
                    ref var cell=ref data[j];
                    cell.Index=c; cell.Head=-1; cell.Maker=makers[c]!=0;
                    cell.Spare=cell.Original=spare[c];
                    cell.Need=gap[c]-Math.Max(0,shelf[c]-cover[c%G]*average[c])/8;
                    cell.Local=(wanted?[c]??0)-own[c]; cell.Pipe=pipe[c];
                }
                ImportNeeds.Allocate(routes,data,order,dense);
                foreach(var c in data) if(c.Spare!=c.Original) spare[c.Index]=c.Spare;
                foreach(int k in dense)
                {
                    ref var r=ref routes[k];
                    if(r.Dst<0) continue;
                    anchor[k]=r.Anchor;
                    extra[k]=data[r.Dst].Pipe-data[r.Dst].Wanted;
                    if(r.Seed) NativeWorld.Put(rows[k],"firstOrder",r.First);
                }
            }

            void Targets()
            {
                var cells=new Cells();
                var sequence=new int[solo.Count+order.Length];
                solo.CopyTo(sequence); order.CopyTo(sequence,solo.Count);
                var routes=new FlowPlanning.Route[rows.Length];
                for(int k=0;k<rows.Length;k++)
                {
                    var r=rows[k];
                    int src=sources[k],dst=destinations[k],g=goods[k];
                    ref var route=ref routes[k];
                    route.Src=cells.Index(src*G+g); route.Dst=cells.Index(dst*G+g);
                    route.Kept=Kept(r); route.Blocked=Blocked(r); route.Guaranteed=guarantees[k]>=0;
                    route.New=route.Kept && D(r,"age")==0 && D(r,"margin")>0;
                    if(route.Kept) { route.Margin=margin[k]; route.Conv=D(r,"conv"); }
                    route.Flow=flows[k]; route.Waiting=waitingQty[k];
                    route.Anchor=anchor[k]; route.Extra=extra[k];
                    route.Seed=D(r,"seedAnchor"); route.First=D(r,"firstOrder");
                    if(dst<0) route.Average=(double?)r["avg52"];
                    if(src<0 || dst<0) route.Cost=D(r,"costUnit");
                    if(!route.Guaranteed) continue;
                    int i=dst*G+g;
                    route.Target=basis[k]+(markets["localWait"] is JObject wait ? A(wait)[i] :
                        A(markets["demand"])[i]*(1-A(markets["fill"])[i]));
                }
                var bullion=w.State["continent"]?["bullion"];
                double gold=(double?)bullion?["goldStock"]??0,start=(double?)bullion?["goldStock0"]??0;
                double growth=gold>0 && start>0 ? gold/start : 1;
                var o=w.State["continent"]?["overseas"];
                var data=new FlowPlanning.Cell[cells.Keys.Count];
                var bases=A(markets["base"]); var averages=A(markets["flowAvg"]); var prices=A(markets["pe"]);
                double[] shipments=null;
                for(int j=0;j<data.Length;j++)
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
                FlowPlanning.Allocate(FlowPlanning.Prices(tables),data,routes,sequence,solo.Count);
                for(int k=0;k<rows.Length;k++)
                {
                    var r=rows[k];
                    ref var route=ref routes[k];
                    var result=route.Result(data);
                    NativeWorld.Put(r,"seedAnchor",result.Seed);
                    NativeWorld.Put(r,"anchor",route.Anchor);
                    NativeWorld.Put(r,"target",route.Target);
                    NativeWorld.Put(r,"flow",flows[k]=result.Flow);
                    if(destinations[k]<0) NativeWorld.Put(r,"avg52",result.Average);
                    r["age"]=I(r,"age")+1;
                    if (result.Unship)
                    {
                        int i=(nations[k]*S+sources[k])*G+goods[k];
                        A(trade["held"])[i]+=waitingQty[k];
                        Reason(k,"unship",waitingQty[k],(string)r["blocked"]);
                        waitingQty[k]=0;
                        r["waiting"]=0; NativeWorld.Put(r,"unpaid",0);
                    }
                    NativeWorld.Put(r,"order",orders[k]=result.Order);
                }
            }
        }
    }
}
