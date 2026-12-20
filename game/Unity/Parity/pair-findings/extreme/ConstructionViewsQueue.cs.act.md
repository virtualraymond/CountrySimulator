# ConstructionViewsQueue.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ConstructionViewsQueue.cs`
- JavaScript reference: `ui/screens/works.js`
- Model: claude-opus-5-5 (high effort); 30526 tokens in, 23300 out, about $0.59
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Most of this method's time goes into building the output `JObject`/`JArray` tree. That tree is the serialized format, so it stays exactly as it is. The gains below are constant-factor reductions in repeated JSON lookups, LINQ machinery and allocations around it. **All estimates are unmeasured.** Taken together I expect roughly 10–30% off `QueueView`, more for nations with many receipts or materials.

1. **Hot-path restructuring / algorithmic (`Goods`):** `receipts` was enumerated twice, once per `Side(true)` and once per `Side(false)`. Each pass re-ran `OfType`, `Host(...)` and `Public(...)` for every receipt, and the body re-read `payLast` after the filter had already read it.
   - Now one pass handles the government receipts in order and stores the private ones.
   - A second pass over just that stored list handles the private side.
   - Calls happen in the same order, sums use the same order and the output is identical.
   - The bill's `wage` and its goods `(name, value)` are read once instead of per receipt.
   - Estimate: ~1.7–2× for `Goods`.
2. **Hoisting invariants (materials loop):** `w.Data["goods"]["index"]` and `world["markets"]["price"]` were looked up on every material of every site. They are now fetched once, lazily, at the same point where they were first evaluated before, so exception timing is unchanged. Estimate: ~2–3× for the materials loop.
3. **Hoisting invariants (orders loop):** `w.Data["buildings"]["index"]`, `w.Data["buildings"]["rows"]` and `At(w,f["forced"],n)` are cached lazily on first use. Estimate: ~1.5–2× for the orders loop.
4. **Allocations / LINQ (grouping):** `Where` + `GroupBy` + a tuple-keyed `Lookup` and its enumerators are replaced by one pass that fills a dictionary of lists. Groups keep first-occurrence order, and every predicate still runs before any `levels` write. Estimate: ~2–4× for this step.
5. **Allocations / LINQ (sort):** `Where` + `OrderByDescending` + `ThenByDescending` + `ToArray` is replaced by a key-array index sort with an index tie-break. This gives exactly the order LINQ's stable sort gives, and keys are computed in the same order (all `front` keys, then all `priority` keys). Estimate: ~1.5–2× for this step.
6. **Allocations / data layout (spending):** removed the per-site `new[]{"paid","left"}` array, the `ahead` string dictionary and the repeated `spend[side]` lookups. The two spending objects and two `ahead` doubles are held directly. The reads still go through `Num(...)` exactly as before, so stored values are bit-identical, including the integer `0` when a side has no sites. Estimate: small, ~5% of loop overhead.
7. **Allocations (final step):** the final `foreach` over `new[]{"gov","priv"}` is unrolled. Negligible gain.

## Risks

- **Assumed pure helpers:** changes 1, 3 and 5 assume these read-only helpers have no side effects and return the same value for the same input:
  - `Host`, `Public`, `Num`, `At`, `Yes`;
  - `NativeConstruction.ShareAllows` / `WaitingForPrivate` do not change `fiscal["forced"]`.
  
  Under that assumption every result, value, order and serialized output is identical.
- **Error messages on malformed data:** no ordering of errors changes, with one exception. `Num(site,"payLast")` is now read once per receipt instead of twice, so it can at most fail at the same point.

```csharp
using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ConstructionViews
    {
        public JObject WorksQueue(NativeWorld w,int n) => QueueView(w,n,true);
        JObject QueueView(NativeWorld w,int n,bool forecast=false)
        {
            var world=w.State; var f=world["fiscal"] as JObject;
            bool empty=At(w,world["nations"]["treasury"],n)<=0;
            bool auto=At(w,f?["worksAutoPause"],n)!=0, manual=At(w,f?["worksPaused"],n)==1, paused=manual||auto&&empty;
            var queue=new JArray();
            double queued=0;

            // Sites hosted by this nation, sorted by front desc then priority desc (stable, as LINQ OrderBy/ThenBy).
            var picked=new List<JObject>();
            foreach (JObject a in Sites(w)) if (Host(w,(int)a["state"])==n) picked.Add(a);
            int m=picked.Count;
            var mine=new JObject[m];
            if (m>0)
            {
                var front=new double[m];
                for (int i=0;i<m;i++) front[i]=Num(picked[i],"front");
                var prio=new bool[m];
                for (int i=0;i<m;i++) prio[i]=Yes(picked[i]["priority"]);
                var order=new int[m];
                for (int i=0;i<m;i++) order[i]=i;
                Array.Sort(order,(x,y)=>
                {
                    int c=front[y].CompareTo(front[x]);
                    if (c!=0) return c;
                    c=prio[y].CompareTo(prio[x]);
                    if (c!=0) return c;
                    return x.CompareTo(y);
                });
                for (int i=0;i<m;i++) mine[i]=picked[order[i]];
            }

            var eff=Efficiency(w,n);
            int service=NativeServices.ServiceOf(w), ng=(int)world["dims"]["nGoods"];
            var sites=new JArray();
            var govSpend=new JObject {["paid"]=0,["week"]=0,["left"]=0};
            var privSpend=new JObject {["paid"]=0,["week"]=0,["left"]=0};
            var spend=new JObject {["gov"]=govSpend,["priv"]=privSpend};
            double aheadGov=0, aheadPriv=0;

            JToken goodsIndex=null; bool haveGoodsIndex=false;
            JToken prices=null; bool havePrices=false;

            foreach (var site in mine)
            {
                bool gov=Public(site), retool=Yes(site["retool"]);
                var sideSpend=gov?govSpend:privSpend;
                int s=(int)site["state"];
                double crew=Num(site,"crewWeeks"),done=Num(site,"workDone"),left=retool?0:Math.Max(0,crew-done);
                double got=Num(site,"cpLast"),post=Num(site,"cpPostLast");
                double remaining=service<0?0:left*NativeServices.CpPrice(w,s);
                if (!retool && site["mat"] is JObject mat)
                    foreach (var p in mat.Properties())
                    {
                        if (!haveGoodsIndex) { goodsIndex=w.Data["goods"]["index"]; haveGoodsIndex=true; }
                        if ((int?)goodsIndex[p.Name] is int g)
                        {
                            double need=Math.Max(0,Need(site,p.Name));
                            if (!havePrices) { prices=world["markets"]["price"]; havePrices=true; }
                            remaining+=need*At(w,prices,s*ng+g);
                        }
                    }
                var cost=new JObject {["paid"]=Num(site,"paid"),["week"]=Num(site,"payLast"),["left"]=remaining,
                    ["payer"]=gov?"treasury":Yes(site["foreclosed"])?"bank":"owners"};
                sideSpend["paid"]=Num(sideSpend,"paid")+Num(cost,"paid");
                sideSpend["left"]=Num(sideSpend,"left")+Num(cost,"left");
                var needs=new JArray();
                bool waiting=crew!=0 && done/crew<1 && !retool && got<=0;
                if (waiting && post<=0 && !Yes(site["stall"]) && site["want"] is JObject want)
                    foreach (var p in want.Properties()) if ((double)p.Value>1e-9) needs.Add(p.Name);
                double ahead=gov?aheadGov:aheadPriv;
                var row=new JObject {["cost"]=cost,["left"]=left,["type"]=site["type"],["state"]=State(w,s),
                    ["size"]=site["size"],["all"]=Num(site,"sizeAll",Num(site,"size")),["public"]=gov,["cancel"]=Cancellation(w,n,site),
                    ["work"]=crew!=0?done/crew:(double?)null,["waiting"]=waiting && post>0 && Yes(eff["dry"]),["needs"]=needs,
                    ["cp"]=crew>0?new JObject {["got"]=got,["rate"]=Num(site,"rate",20),["ahead"]=ahead,["priority"]=Yes(site["priority"])}:null,
                    ["stalled"]=Yes(site["stall"]),["stuck"]=Num(site,"stuck"),["limit"]=52,["shortages"]=Shortages(w,site),
                    ["got"]=crew>0?got:0,["active"]=crew>0&&got>0?1:0};
                if ((int?)site["leg"]>=0)
                {
                    int leg=(int)site["leg"]; double size=NativeConstruction.LegSize(w,leg);
                    row["levels"]=1; row["track"]=size>0?Num(site,"size")/size:0;
                    row["to"]=OtherEnd(w,leg,(int?)site["end"]??0);
                }
                if (forecast) { row.Merge(Forecast(site)); row["allWeeks"]=row["weeksLeft"]; }
                else if (crew-done>0 && got>0)
                {
                    row["workLeft"]=crew-done;
                    row["weeklyWork"]=new JArray(Samples(site));
                }
                sites.Add(row);
                if (gov) aheadGov+=got; else aheadPriv+=got;
                queued+=left;
            }

            // Single-level public sites of the same type in the same state: tell each cancel how many there are.
            Dictionary<(string,string),List<JToken>> groups=null;
            List<List<JToken>> groupOrder=null;
            foreach (var r in sites)
            {
                if (!(Yes(r["public"]) && r["to"]==null && Num(r,"size")==1 && Num(r,"all")==1)) continue;
                var key=((string)r["type"],(string)r["state"]);
                if (groups==null) { groups=new Dictionary<(string,string),List<JToken>>(); groupOrder=new List<List<JToken>>(); }
                if (!groups.TryGetValue(key,out var list))
                {
                    list=new List<JToken>();
                    groups.Add(key,list);
                    groupOrder.Add(list);
                }
                list.Add(r);
            }
            if (groupOrder!=null)
                foreach (var list in groupOrder)
                {
                    int count=list.Count;
                    if (count>1) foreach (var r in list) if (r["cancel"] is JObject c) c["levels"]=count;
                }

            if (f?["queue"] is JArray orders)
            {
                double forcedVal=0; bool haveForced=false;
                JToken bIndex=null; bool haveBIndex=false;
                JToken bRows=null; bool haveBRows=false;
                foreach (var q in orders)
                {
                    if ((int)q["nation"]!=n) continue;
                    string type=(string)q["type"];
                    int s=(int)q["state"];
                    bool stop=paused;
                    if (!stop)
                    {
                        if (!haveForced) { forcedVal=At(w,f["forced"],n); haveForced=true; }
                        stop=forcedVal!=0;
                    }
                    string why=stop?"paused":
                        !NativeConstruction.ShareAllows(w,n,type)?"share":
                        (int?)q["ai"]!=1 && !((int?)q["leg"]>=0) && NativeConstruction.WaitingForPrivate(w,s,type)?"private_site":null;
                    queue.Add(new JObject {["state"]=State(w,s),["type"]=type,["size"]=q["size"],["leg"]=q["leg"],["week"]=q["week"],["why"]=why});
                    if (!haveBIndex) { bIndex=w.Data["buildings"]["index"]; haveBIndex=true; }
                    if ((int?)bIndex[type] is int i)
                    {
                        if (!haveBRows) { bRows=w.Data["buildings"]["rows"]; haveBRows=true; }
                        queued+=Crew(bRows[i])*Num(q,"size")*((int?)q["leg"]>=0?NativeConstruction.LegSize(w,(int)q["leg"]):1);
                    }
                }
            }
            double made=Num(eff,"made");
            var points=new JObject {["made"]=made,["queued"]=queued,["weeks"]=queued>.05&&made>.05?Math.Ceiling(queued/made):(double?)null};
            var receipts=world["invest"]?["constructionReceipts"] as JArray;
            var goods=Goods(w,n,receipts?.OfType<JObject>().Where(a=>Host(w,(int)a["state"])==n)??mine);
            govSpend["week"]=goods["gov"]["total"];
            privSpend["week"]=goods["priv"]["total"];
            var values=Series("ownersCash",n,2);
            var pool=new JObject {["cash"]=At(w,world["nations"]["ownersCash"],n),
                ["change"]=values.Count==2?(double?)values[1]-(double?)values[0]:null};
            return new JObject {["week"]=world["week"],["eff"]=eff,["points"]=points,["queue"]=queue,["spend"]=spend,
                ["goods"]=goods,["pool"]=pool,["treasuryEmpty"]=empty,["paused"]=paused,["cashHold"]=!manual&&paused,
                ["autoPause"]=auto,["autoBuild"]=At(w,world["ai"]?["autoBuild"],n)!=0,["privateBan"]=Yes(world["invest"]?["banPrivate"]),["sites"]=sites};
        }

        /// <summary>Per-side tally of what construction paid this week (Goods for Construction).</summary>
        sealed class WorksGoodsTally
        {
            public double Total, Wage;
            readonly Dictionary<string,double> by=new Dictionary<string,double>();

            void Add(string id,double value) => by[id]=(by.TryGetValue(id,out double x)?x:0)+value;

            public void Receive(double paid,JObject site,double per,double billWage,string[] partNames,double[] partValues)
            {
                double own=0;
                Total+=paid;
                if (site["payLastG"] is JObject inputs) foreach (var ip in inputs.Properties())
                {
                    double v=(double)ip.Value;
                    own+=v; Add(ip.Name,v);
                }
                double pts=Math.Max(0,paid-own);
                if (pts<=0) return;
                if (per<=0) { Wage+=pts; return; }
                Wage+=pts*billWage/per;
                for (int i=0;i<partNames.Length;i++) Add(partNames[i],pts*partValues[i]/per);
            }

            public JObject ToJObject() => new JObject {["total"]=Total,["wage"]=Wage,["lines"]=new JArray(by.Where(kv=>kv.Value>.005)
                .OrderByDescending(kv=>kv.Value).Select(kv=>new JObject {["good"]=kv.Key,["value"]=kv.Value}))};
        }

        JObject Goods(NativeWorld w,int n,IEnumerable<JObject> receipts)
        {
            var bill=bills?[n.ToString()] as JObject;
            var parts=bill?["goods"] as JObject??new JObject();
            double billWage=Num(bill,"wage");
            var names=new List<string>(); var vals=new List<double>();
            double partSum=0;
            foreach (var pp in parts.Properties())
            {
                double v=(double)pp.Value;
                partSum+=v;
                names.Add(pp.Name); vals.Add(v);
            }
            double per=billWage+partSum;
            var partNames=names.ToArray(); var partValues=vals.ToArray();

            var gs=Series("conGov",n); var ps=Series("conPriv",n);
            var chart=new JObject {["fromWeek"]=(int)w.State["week"]-gs.Count+1,
                ["values"]=new JArray(gs.Zip(ps,(a,b)=>((double?)a??0)+((double?)b??0)))};

            // Government pass: walks the receipts once (in order) and keeps the private ones for the second pass.
            var govTally=new WorksGoodsTally();
            List<JObject> privSites=null;
            foreach (var site in receipts)
            {
                if (!Public(site)) { (privSites??=new List<JObject>()).Add(site); continue; }
                double paid=Num(site,"payLast");
                if (!(paid>0)) continue;
                govTally.Receive(paid,site,per,billWage,partNames,partValues);
            }
            var govObj=govTally.ToJObject();

            var privTally=new WorksGoodsTally();
            if (privSites!=null)
                foreach (var site in privSites)
                {
                    double paid=Num(site,"payLast");
                    if (!(paid>0)) continue;
                    privTally.Receive(paid,site,per,billWage,partNames,partValues);
                }
            var privObj=privTally.ToJObject();

            return new JObject {["gov"]=govObj,["priv"]=privObj,["chart"]=chart};
        }
    }

    public static partial class NativeConstruction
    {
        internal static bool WaitingForPrivate(NativeWorld w,int s,string type) =>
            LimitRoom(w,s,type)+1e-9<1 && PrivateLevels(w,s,type)>0;
    }
}
```