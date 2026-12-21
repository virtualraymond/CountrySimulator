# NativeFreightOrders.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeFreightOrders.cs`
- JavaScript reference: `core/trade/traders.js`
- Model: claude-opus-5-5 (high effort); 72414 tokens in, 18466 out, about $0.66
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Lazy id lookups in `Capacity` (hot-path restructuring / data layout).** Every week the original built a `tables["legs"][l]["id"]` JToken lookup plus a `Scalar.Text` string for every leg × 3 modes, and one for every state, before `Record` checked whether the full/free flag had changed. Flags rarely change, so almost all of that work was thrown away. The flag test now runs first, and the leg id is fetched at most once per leg, only when a flag flips. The reasons emitted and their order are unchanged. Estimated speedup: 3–10× on the post-allocation part of `Capacity` (unmeasured).
2. **`Pay`: LINQ sort replaced by a pooled sort (allocations / algorithmic constant).** `OrderByDescending(...).ThenByDescending(Rate)` allocated an enumerable, key buffers and closures, and `pending` was a new list per short-of-cash nation. It is now one pooled index buffer and one reusable comparer. The comparer reproduces LINQ's stable order exactly: guaranteed first, then `Rate` descending by `double.CompareTo` (same NaN placement as `Comparer<double>.Default`), then original position. Keys are computed once per element and in the same order as LINQ computes them. Estimated speedup: 3–8× on the cash-limit path, with zero per-call garbage (unmeasured).
3. **`Capacity` route loop: allocation arrays hoisted and the share computation fused (hoisting / fusion).** `allocation.Share/Used/Request/...` are read once per call instead of once per element. Each step's selected mode and share are computed once into a reusable scratch buffer, then copied into the new `LegMode`/`LegShare` arrays, instead of being recomputed in a second pass. The values are identical. Estimated speedup: 1.3–2× on that loop (unmeasured).
4. **`Orders`: LINQ service-id pipeline replaced by a direct loop; `ids.Length` and the "can ship" test hoisted per route (allocations / hoisting).** The `Where`/`Select`/`ToArray` pipeline became a plain loop with the same evaluation order: `ServiceSlot` then `Scalar.Text`, row by row. Estimated speedup: small, about 1.05–1.2× on `Orders` (unmeasured).
5. **`FlushReasons`: table lookups hoisted.** `tables["nations"]` and `tables["goods"]` are looked up once per flush, only when there are events, and the row is read once per event. Estimated speedup: small (unmeasured).
6. **`Ensure`: one dictionary lookup and one `A()` call on the common path instead of three lookups and two calls.** Estimated speedup: tiny (unmeasured).

## Risks

- **Change 1:** The leg/state `id` is now read only when a flag changes. If a table row had a missing or invalid `id` that made `Scalar.Text` throw, the original threw every week and this version throws only when that flag flips. Results are identical for valid data.
- **Change 3:** This assumes the `FreightCapacity.Book` result properties (`Share`, `Used`, `Request`, `Traffic`, `PortUsage`, `PortExcess`) are plain accessors with no side effects. Hoisting them changes nothing if so.
- **Change 6:** This assumes `A(token)` is a deterministic accessor, so calling it once instead of twice returns the same array.
- **Change 2:** This assumes `Rate(int)` returns `double` and is pure, as JS `rateOf` is. It is still called for every pending route, in the same order as LINQ calls it.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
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
            readonly List<(int Route,string Action,double Amount,string Block,double Paid)> changes=new();
            void Reason(int k,string act,double amount,string block=null,double paid=0) =>
                changes.Add((k,act,amount,block,paid));

            // Scratch buffers (never saved; overwritten before every read).
            int[] capacitySelBuf;
            double[] capacityShareBuf;
            int[] payPendingBuf;
            int[] payOrderBuf;
            bool[] payGuarBuf;
            double[] payRateBuf;
            PayOrderComparer payComparer;

            // Stable order identical to OrderByDescending(guaranteed).ThenByDescending(Rate):
            // keys compared with the default comparers, ties by original position.
            sealed class PayOrderComparer : IComparer<int>
            {
                public bool[] Guar;
                public double[] Rate;
                public int Compare(int a,int b)
                {
                    bool ga=Guar[a], gb=Guar[b];
                    if (ga!=gb) return ga ? -1 : 1;
                    int c=Rate[b].CompareTo(Rate[a]);
                    if (c!=0) return c;
                    return a.CompareTo(b);
                }
            }

            void FlushReasons()
            {
                if (changes.Count>0)
                {
                    var nations=tables["nations"];
                    var goods=tables["goods"];
                    foreach(var change in changes)
                    {
                        int k=change.Route;
                        var row=rows[k];
                        new ReportEvent {
                            Kind="trade",Freight=true,Actor=Scalar.Text(nations[row.Nation]["id"]),
                            Target="good",Item=Scalar.Text(goods[row.Good]["id"]),
                            From=NativeRoutes.End(tables,row.Src),To=NativeRoutes.End(tables,row.Dst),
                            Act=change.Action,Amount=change.Amount,Block=change.Block,
                            A=row.Margin,B=row.Target,C=change.Paid
                        }.Emit(reasons);
                    }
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

            static bool FlagChanges(byte[] values,int i,double amount) => values[i]!=(byte)(amount>0?1:0);

            double[] Ensure(string key,int count)
            {
                var current=legs[key];
                if (current is JObject)
                {
                    var existing=A(current);
                    if (existing.Length==count) return existing;
                }
                legs[key]=w.AddColumn(new double[count]);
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
                var routes=Cells.Reset(ref workspace.CapacityRows,rows.Length);
                for (int k=0;k<rows.Length;k++)
                {
                    var path=paths[k];
                    routes[k]=new FreightCapacity.Route { Order=orders[k],Waiting=Math.Max(0,waitingQty[k]),
                        Bulk=graph.BulkAt(path.Good), Port=path.Sea?.Port??-1, Path=path.Legs, Modes=path.Modes };
                }
                var allocation=new FreightCapacity.Book(open,closed,legacy,cap,routes,rows.Length);
                var used=A(legs["used"]);
                var over=Ensure("over",used.Length);
                var weekly=Ensure("heldWk",4*S);
                Ensure("held",4*S); Ensure("shortPts",3*S);
                Array.Clear(weekly,0,weekly.Length);
                var portUsed=A(legs["portUsed"]);var portFull=B(legs["portFull"]);
                var full=B(legs["full"]);
                var demand=legs["want"] is JObject want?A(want):null;
                var railBulk=legs["railBulk"] is JObject bulk?A(bulk):null;
                var aPortUsage=allocation.PortUsage;
                var aPortExcess=allocation.PortExcess;
                for (int s=0;s<S;s++)
                {
                    portUsed[s]=aPortUsage[s];
                    double amount=weekly[4*s+3]=aPortExcess[s];
                    // id looked up only when the flag flips (Record would return at once otherwise)
                    if (FlagChanges(portFull,s,amount))
                        Record(portFull,s,"state",Scalar.Text(tables["states"][s]["id"]),4,amount);
                }
                var aTraffic=allocation.Traffic;
                var aRequest=allocation.Request;
                var aUsed=allocation.Used;
                for (int l=0;l<L;l++)
                {
                    if(demand!=null)demand[l]+=.25*(aTraffic[l]-demand[l]);
                    if(railBulk!=null)railBulk[l]=Math.Min(aRequest[4*l+3],cap[4*l+3]);
                    used[6*l]=aUsed[4*l];
                    string legId=null;
                    for (int m=1;m<=3;m++)
                    {
                        int i=l*6+m;
                        int j=4*l+m;
                        used[i]=aUsed[j];
                        double req=aRequest[j], cj=cap[j];
                        double ov=over[i]=req>cj?req-cj:0;
                        if (FlagChanges(full,i,ov))
                        {
                            legId??=Scalar.Text(tables["legs"][l]["id"]);
                            Record(full,i,"leg",legId,m,ov);
                        }
                    }
                }
                var aShare=allocation.Share;
                for (int k=0;k<rows.Length;k++)
                {
                    var r=rows[k]; var path=paths[k];
                    r.Order = orders[k]=routes[k].Order;
                    var pModes=path.Modes; var pLegs=path.Legs;
                    int count=pModes.Length;
                    if (capacitySelBuf==null || capacitySelBuf.Length<count)
                    {
                        int size=Math.Max(count,16);
                        capacitySelBuf=new int[size];
                        capacityShareBuf=new double[size];
                    }
                    var sel=capacitySelBuf; var shr=capacityShareBuf;
                    var previousModes=path.LegMode;
                    var previousShares=path.LegShare;
                    bool replaceModes=previousModes?.Length!=count;
                    bool replaceShares=previousShares?.Length!=count;
                    bool changed=false;
                    for (int i=0;i<count;i++)
                    {
                        int mode=pModes[i];
                        double fraction=mode>0 && mode<=3 ? aShare[4*pLegs[i]+mode] : 1;
                        int selected=fraction>0 ? mode : 0;
                        double share=fraction>0 ? fraction : 1;
                        sel[i]=selected; shr[i]=share;
                        int priorMode=previousModes==null ? mode : i<previousModes.Length ? previousModes[i] : -1;
                        double priorShare=previousModes==null || previousShares==null || priorMode==RouteUnits.Road
                            ? 1 : i<previousShares.Length ? previousShares[i] : double.NaN;
                        if (selected!=priorMode || share!=priorShare) changed=true;
                        if (!replaceModes && previousModes[i]!=selected) replaceModes=true;
                        if (!replaceShares && previousShares[i]!=share) replaceShares=true;
                    }
                    // Preserve existing vectors when capacity did not
                    // change the allocation. Do not mutate potentially shared columns.
                    if (replaceModes)
                    {
                        var nm=new int[count];
                        Array.Copy(sel,nm,count);
                        path.LegMode=nm;
                    }
                    if (replaceShares)
                    {
                        var ns=new double[count];
                        Array.Copy(shr,ns,count);
                        path.LegShare=ns;
                    }
                    if (changed) Quote(k);
                }
            }

            double[] Pay()
            {
                var cash=A(w.State["nations"]["ownersCash"]);
                var noCash=B(trade["noCash"]);
                var needed=new double[N];
                if(workspace.Countries?.Length!=N)workspace.Countries=new List<int>[N];
                var countryRows=workspace.Countries;
                foreach(var list in countryRows)list?.Clear();
                var need=Cells.Reset(ref workspace.Need,rows.Length);
                var share=Cells.Reset(ref workspace.Paid,rows.Length);
                Array.Fill(share,1d,0,rows.Length);
                for (int k=0;k<rows.Length;k++)
                {
                    var r=rows[k];
                    int n=r.Nation;
                    (countryRows[n]??=new List<int>()).Add(k);
                    if (orders[k]>0) need[k]=orders[k]*r.CostN;
                    if (r.Src>=0 && waitingQty[k]>0)
                        need[k]+=waitingQty[k]*(r.FreightUnit*Tariffs.FxRate(book.Par,costs.NationOfEnd(r.Dst),n));
                    needed[n]+=need[k];
                    if (!Kept(r)) margin[k]=r.Margin;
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
                    var listN=countryRows[n];
                    int total=listN.Count;
                    if (payPendingBuf==null || payPendingBuf.Length<total)
                    {
                        int size=Math.Max(total,16);
                        payPendingBuf=new int[size]; payOrderBuf=new int[size];
                        payGuarBuf=new bool[size]; payRateBuf=new double[size];
                    }
                    var pending=payPendingBuf;
                    int cnt=0;
                    for (int j=0;j<total;j++)
                    {
                        int k=listN[j];
                        if (need[k]>0) pending[cnt++]=k; else share[k]=scale;
                    }
                    double left=Math.Max(0,cash[n]);
                    if (cnt==0) continue;
                    var guar=payGuarBuf; var rate=payRateBuf; var ord=payOrderBuf;
                    for (int j=0;j<cnt;j++) guar[j]=guarantees[pending[j]]>=0;
                    for (int j=0;j<cnt;j++) rate[j]=Rate(pending[j]);
                    for (int j=0;j<cnt;j++) ord[j]=j;
                    if (cnt>1)
                    {
                        payComparer??=new PayOrderComparer();
                        payComparer.Guar=guar; payComparer.Rate=rate;
                        Array.Sort(ord,0,cnt,payComparer);
                    }
                    for (int j=0;j<cnt;j++)
                    {
                        int k=pending[ord[j]];
                        share[k]=left>=need[k] ? 1 : left/need[k];
                        left=Math.Max(0,left-need[k]);
                    }
                }
                return share;
            }

            void Orders()
            {
                var paid=Pay();
                var ids=new List<string>();
                if (tables.Has("services"))
                {
                    foreach (var s in tables.Rows("services")) ids.Add(Scalar.Text(s["id"]));
                }
                else
                {
                    int gi=0;
                    foreach (var s in tables.Rows("goods"))
                    {
                        if (MarketOrder.ServiceSlot(tables,gi)) ids.Add(Scalar.Text(s["id"]));
                        gi++;
                    }
                }
                int nSvc=ids.Count;
                int road=ids.IndexOf("haulage"), ship=ids.IndexOf("shipping");
                int[] svc={road,road,road,ids.IndexOf("railfreight"),ship,ship};
                // Scoped to the campaign's current week through service settlement.
                var freight=workspace.Freight;
                freight.Reset(S*nSvc,rows.Length);
                scratch.RemoveAnnotations<NativeTraders.FreightOrders>();
                scratch.AddAnnotation(freight);
                for (int k=0;k<rows.Length;k++)
                {
                    var r=rows[k]; var path=paths[k]; var u=units[k];
                    double order=orders[k]*paid[k], waiting=waitingQty[k];
                    r.Order = order; r.SeedFlow = freight.Seeds[k]=Math.Min(order,r.SeedAnchor);
                    r.Unpaid = waiting-waiting*paid[k];
                    bool canShip=order>0 || waiting>0;
                    var pLegs=path.Legs; var legMode=path.LegMode; var legShare=path.LegShare;
                    int count=pLegs.Length;
                    // The weekly fork owns these buffers. Every slot is
                    // overwritten below, including a possible sea extension.
                    int size=count+(path.Sea==null?0:1);
                    var fill=r.Fill?.Length==size?r.Fill:new double[size];
                    var overflow=r.FillRoad?.Length==count?r.FillRoad:new double[count];
                    var rail=r.FillRail2?.Length==count?r.FillRail2:new double[count];
                    void Post(int state,int service,int slot,double a,double b)
                    {
                        if (service<0 || !canShip) return;
                        freight.Add(state*nSvc+service,k,k*64+slot,a,b);
                    }
                    for (int i=0;i<count;i++)
                    {
                        int mode=legMode[i], service=svc[mode], start=u.Start[i], l=pLegs[i];
                        double unitsHere=RouteUnits.StepUnits(u,path,i,mode), share=legShare[i];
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
                    double flow=flows[k];
                    if (Blocked(r) && !prior[k]) Reason(k,"blocked",flow,r.Blocked);
                    double noted=r.Noted??double.NaN;
                    string act=noted==0 && flow>0 ? "start" : noted>0 && flow==0 ? "stop" :
                        noted>0 && Math.Abs(flow-noted)>=.25*noted ? (flow>noted ? "raise" : "cut") : null;
                    if (act==null) continue;
                    r.Noted = flow;
                    Reason(k,act,flow,paid:paid[k]);
                }
            }
        }
    }
}
```