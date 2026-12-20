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
            static JObject Factor(string factor,double value) => new JObject { ["factor"]=factor, ["value"]=value };
            JObject Trader(int nation) => new JObject { ["type"]="trader",["id"]=tables["nations"][nation]["id"] };

            // Keep decisions in route order. Export before the next phase can append events.
            readonly List<(int Route,string Action,double Amount,string Block,double Paid)> changes=new();
            void Reason(int k,string act,double amount,string block=null,double paid=0) =>
                changes.Add((k,act,amount,block,paid));

            void FlushReasons()
            {
                foreach(var change in changes)
                {
                    int k=change.Route;
                    var because=change.Action=="blocked" || change.Action=="unship"
                        ? new JArray(Factor(change.Block,1))
                        : new JArray(Factor("margin",D(rows[k],"margin")),
                            Factor("target_flow",D(rows[k],"target")),Factor("cash_scale",change.Paid));
                    reasons.Add(new JObject {
                        ["kind"]="trade",["actor"]=Trader(nations[k]),
                        ["target"]=new JObject { ["type"]="good",["id"]=tables["goods"][goods[k]]["id"] },
                        ["where"]=new JObject { ["from"]=NativeRoutes.End(tables,sources[k]),["to"]=NativeRoutes.End(tables,destinations[k]) },
                        ["act"]=change.Action,["amount"]=change.Amount,["because"]=because });
                }
                changes.Clear();
            }

            void Record(byte[] values,int i,string type,string id,int mode,double amount)
            {
                byte full=(byte)(amount>0?1:0);
                if (values[i]==full) return;
                values[i]=full;
                reasons.Add(new JObject { ["kind"]="freight", ["actor"]=new JObject { ["type"]=type,["id"]=id },
                    ["act"]=full>0?"full":"free",["target"]=new JObject { ["type"]="mode",["id"]=Modes[mode] },["amount"]=amount });
            }

            double[] Ensure(string key,int count)
            {
                if (!(legs[key] is JObject) || A(legs[key]).Length!=count) legs[key]=w.AddColumn(new double[count]);
                return A(legs[key]);
            }

            void Capacity()
            {
                int L=tables["legs"].Count;
                var levels=NativeRoutes.Ports(w);
                var open=new byte[S];
                for(int i=0;i<S;i++) if(levels[i]>0) open[i]=1;
                var closed=new bool[L]; var legacy=new bool[L]; var cap=new double[L*4];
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
                var routes=new FreightCapacity.Route[rows.Length];
                for (int k=0;k<rows.Length;k++)
                {
                    var path=paths[k];
                    routes[k]=new FreightCapacity.Route { Order=orders[k],Waiting=Math.Max(0,waitingQty[k]),
                        Bulk=graph.BulkAt(path.Good), Port=path.Sea?.Port??-1, Path=path.Legs, Modes=path.Modes };
                }
                var allocation=new FreightCapacity.Book(open,closed,legacy,cap,routes);
                var used=A(legs["used"]);
                var over=Ensure("over",used.Length);
                var weekly=Ensure("heldWk",4*S);
                Ensure("held",4*S); Ensure("shortPts",3*S);
                Array.Clear(weekly,0,weekly.Length);
                for (int s=0;s<S;s++)
                {
                    A(legs["portUsed"])[s]=allocation.PortUsage[s];
                    double amount=weekly[4*s+3]=allocation.PortExcess[s];
                    Record(B(legs["portFull"]),s,"state",(string)tables["states"][s]["id"],4,amount);
                }
                for (int l=0;l<L;l++)
                {
                    if (legs["want"] is JObject want)
                    {
                        var values=A(want);
                        values[l]+=.25*(allocation.Traffic[l]-values[l]);
                    }
                    if (legs["railBulk"] is JObject bulk) A(bulk)[l]=Math.Min(allocation.Request[4*l+3],cap[4*l+3]);
                    used[6*l]=allocation.Used[4*l];
                    for (int m=1;m<=3;m++)
                    {
                        int i=l*6+m;
                        int j=4*l+m;
                        used[i]=allocation.Used[j];
                        over[i]=allocation.Request[j]>cap[j]?allocation.Request[j]-cap[j]:0;
                        Record(B(legs["full"]),i,"leg",(string)tables["legs"][l]["id"],m,over[i]);
                    }
                }
                for (int k=0;k<rows.Length;k++)
                {
                    var r=rows[k]; var path=paths[k];
                    NativeWorld.Put(r,"order",orders[k]=routes[k].Order);
                    int count=path.Modes.Length;
                    var previousModes=path.LegMode;
                    var previousShares=path.LegShare;
                    bool replaceModes=previousModes?.Length!=count || r["legMode"] is not JObject;
                    bool replaceShares=previousShares?.Length!=count || r["legShare"] is not JObject;
                    bool changed=false;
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
                    // Preserve existing marker identities when capacity did not
                    // change the allocation. Do not mutate potentially shared columns.
                    if (replaceModes || replaceShares)
                    {
                        var modes=replaceModes ? new sbyte[count] : null;
                        if (replaceModes) path.LegMode=new int[count];
                        if (replaceShares) path.LegShare=new double[count];
                        for (int i=0;i<count;i++)
                        {
                            int mode=path.Modes[i];
                            double fraction=mode>0 && mode<=3 ? allocation.Share[4*path.Legs[i]+mode] : 1;
                            if (replaceModes) path.LegMode[i]=modes[i]=(sbyte)(fraction>0 ? mode : 0);
                            if (replaceShares) path.LegShare[i]=fraction>0 ? fraction : 1;
                        }
                        if (replaceModes) r["legMode"]=w.AddColumn(modes);
                        if (replaceShares) r["legShare"]=w.AddColumn(path.LegShare);
                    }
                    if (changed) Quote(k);
                }
            }

            double[] Pay()
            {
                var cash=A(w.State["nations"]["ownersCash"]);
                var noCash=B(trade["noCash"]);
                var needed=new double[N];
                var countryRows=new List<int>[N];
                var need=new double[rows.Length];
                var share=Enumerable.Repeat(1d,rows.Length).ToArray();
                for (int k=0;k<rows.Length;k++)
                {
                    var r=rows[k];
                    int n=nations[k];
                    (countryRows[n]??=new List<int>()).Add(k);
                    if (orders[k]>0) need[k]=orders[k]*D(r,"costN");
                    if (sources[k]>=0 && waitingQty[k]>0)
                        need[k]+=waitingQty[k]*(D(r,"freightUnit")*Tariffs.FxRate(book.Par,costs.NationOfEnd(destinations[k]),n));
                    needed[n]+=need[k];
                    if (!Kept(r)) margin[k]=D(r,"margin");
                }
                for (int n=0;n<N;n++)
                {
                    double scale=FlowPlanning.CashScale(cash[n],needed[n]);
                    byte no=(byte)(needed[n]>0 && scale==0?1:0);
                    if (no!=noCash[n])
                    {
                        noCash[n]=no;
                        reasons.Add(new JObject { ["kind"]="trade",["actor"]=Trader(n),["act"]=no!=0?"no_cash":"cash_ok",
                            ["amount"]=cash[n],["because"]=new JArray(Factor("needed",needed[n])) });
                    }
                    if (scale>=1 || countryRows[n]==null) continue;
                    var pending=new List<int>(countryRows[n].Count);
                    foreach(int k in countryRows[n])
                    {
                        if (need[k]>0) pending.Add(k); else share[k]=scale;
                    }
                    double left=Math.Max(0,cash[n]);
                    foreach (int k in pending.OrderByDescending(i=>guarantees[i]>=0).ThenByDescending(Rate))
                    {
                        share[k]=left>=need[k] ? 1 : left/need[k];
                        left=Math.Max(0,left-need[k]);
                    }
                }
                return share;
            }

            void Orders()
            {
                var paid=Pay();
                var services=tables.Has("services") ? tables.Rows("services") :
                    tables.Rows("goods").Where((_,i)=>MarketOrder.ServiceSlot(tables,i));
                var ids=services.Select(s=>(string)s["id"]).ToArray();
                int road=Array.IndexOf(ids,"haulage"), ship=Array.IndexOf(ids,"shipping");
                int[] svc={road,road,road,Array.IndexOf(ids,"railfreight"),ship,ship};
                var freight=new NativeTraders.FreightOrders { Seeds=new double[rows.Length] };
                scratch.RemoveAnnotations<NativeTraders.FreightOrders>();
                scratch.AddAnnotation(freight);
                for (int k=0;k<rows.Length;k++)
                {
                    var r=rows[k]; var path=paths[k]; var u=units[k];
                    double order=orders[k]*paid[k], waiting=waitingQty[k];
                    NativeWorld.Put(r,"order",order); NativeWorld.Put(r,"seedFlow",freight.Seeds[k]=Math.Min(order,D(r,"seedAnchor")));
                    NativeWorld.Put(r,"unpaid",waiting-waiting*paid[k]);
                    int count=path.Legs.Length;
                    var fill=new JArray(); var overflow=new JArray(); var rail=new JArray();
                    void Post(int state,int service,int slot,double a,double b)
                    {
                        if (service<0 || !(order>0 || waiting>0)) return;
                        freight.Add(state*ids.Length+service,k,k*64+slot,a,b);
                    }
                    for (int i=0;i<count;i++)
                    {
                        int mode=path.LegMode[i], service=svc[mode], start=u.Start[i], l=path.Legs[i];
                        double unitsHere=RouteUnits.StepUnits(u,path,i,mode), share=path.LegShare[i];
                        bool buy=unitsHere>0 && service>=0, second=false;
                        fill.Add(buy?0:1);
                        overflow.Add(share<1 && u.Road[i]>0 && road>=0 ? 0 : 1);
                        if (mode==RouteUnits.Rail && book.LegacyRail[l]==0 && book.RailCapacity[l]>0)
                        {
                            var edge=graph.GetLeg(l);
                            double a=book.RailWeight[l*2], b=book.RailWeight[l*2+1];
                            second=a>0 && b>0;
                            Post(b>a ? edge.To : edge.From,service,i,share*(second?Math.Max(a,b):1),unitsHere);
                            if (second) Post(b>a ? edge.From : edge.To,service,32+i,share*Math.Min(a,b),unitsHere);
                        }
                        else Post(start,service,i,share,unitsHere);
                        rail.Add(buy && second ? 0 : 1);
                        if (share<1) Post(start,road,16+i,1-share,u.Road[i]);
                    }
                    if (path.Sea!=null)
                    {
                        fill.Add(D(r,"seaUnits")>0 && ship>=0 ? 0 : 1);
                        Post(path.Sea.Port,ship,count,D(r,"seaUnits"),path.Sea.Steam ? 1 : .5);
                    }
                    r["fill"]=fill; r["fillRoad"]=overflow; r["fillRail2"]=rail;
                    double flow=flows[k];
                    if (Blocked(r) && !prior[k]) Reason(k,"blocked",flow,(string)r["blocked"]);
                    double noted=(double?)r["noted"]??double.NaN;
                    string act=noted==0 && flow>0 ? "start" : noted>0 && flow==0 ? "stop" :
                        noted>0 && Math.Abs(flow-noted)>=.25*noted ? (flow>noted ? "raise" : "cut") : null;
                    if (act==null) continue;
                    NativeWorld.Put(r,"noted",flow);
                    Reason(k,act,flow,paid:paid[k]);
                }
            }
        }
    }
}
