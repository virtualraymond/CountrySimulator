# ConstructionViews.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ConstructionViews.cs`
- JavaScript reference: `ui/screens/works.js`
- Model: claude-opus-5-5 (high effort); 30894 tokens in, 30894 out, about $0.74
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

All speedups below are estimates and have not been measured.

1. **Per-`Read` lookup cache for `Choice`** (caching / hot-path restructuring).
   - `Read` builds one `ChoiceLookups` per panel read. Its state × building `Choice` calls share it.
   - `RouteUnits` is built once, not once per railway choice. The goods index is looked up once, not per material. The state id is fetched once per state, not once per building row.
   - Estimated **1.5–5× on `Read`** when railways are on; less without them.
2. **Railway leg pick is one pass** (algorithmic complexity / allocations).
   - `OrderByDescending(gap).ThenByDescending(want).ThenBy(leg).FirstOrDefault()` becomes a single O(k) scan.
   - The scan uses the same `double.CompareTo` ordering (so NaN is treated the same) and the same stable rule that the earliest element wins ties.
   - It drops the sorter, its key arrays and the delegates. Estimated **2–4× on that step** per railway choice.
3. **Nation column hoisted for host lookups** in `Record` and `Read` (hoisting invariant work).
   - The column is read once and lazily, at the same point where it was first evaluated before.
   - Previously each site or state did two `JObject` lookups plus a `w.Column()` call.
   - The `nStates` lookup is also hoisted out of the loop condition. Estimated **2–5× on those loops**.
4. **Market band column and `nGoods` cached inside one `Choice`/`Shortages` call** (hoisting).
   - They are read lazily on the first material that needs them, in the original evaluation order.
   - Nothing outside the materials loop runs between uses, so the cached values cannot go stale. Estimated **1.5–3× on material building**.
5. **`Record` site-sample upkeep** (allocations / short-circuit).
   - The LINQ `OfType`/`Where` pipeline is gone, and `Num(site,"age")` is read only once.
   - The live set and stale-key list are reused fields.
   - The stale-key scan is skipped when every recent key is still live (the live set is always a subset of `recent`). Removal order is unchanged when it does run. Estimated **1.3–2× on that section** and no per-week garbage.
6. **`Series` and `Forecast` without LINQ or arrays** (allocations).
   - `Series` uses a manual skip counter instead of `Skip`.
   - `Forecast` sums the queue in place with the same sequential summation `Enumerable.Sum` does, instead of `ToArray()` + `Sum()`. Estimated **1.2–2×** on those calls.
7. **`Read` choices built with a plain loop** (allocations).
   - The loop adds to the `JArray` directly instead of using `rows.Select(closure)`. The state id is evaluated before the choices, as before. Small gain.
8. **`Shortages` and `Record` minor work removed** (hoisting).
   - `Shortages` looks up `got`/`skip` once and passes the already-cast `mat`.
   - `Record` reads `payLast` once per site. Small gain.

## Risks

- **Change 3 (`Read` part):** `nStates` and the nation column are now read once while `Choice` runs on the snapshot. Results stay identical as long as `ReportFork` keeps inspection writes off `w`, which the existing code comment already requires.
- **Change 1:** `RouteUnits`, the goods index and state ids are reused across one `Read`. Results stay identical as long as the inspection calls (`Check`, `LegsAt`, `OrderRoom`, …) do not mutate `snapshot.Data` and `RouteUnits` depends only on the tables.
- **Change 2:** keys are now computed per element, not level by level. This can only change *which* exception surfaces when a leg entry is malformed (a non-object entry, or a missing or non-numeric `"leg"`). Valid data gives the same result.

```csharp
using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ConstructionViews
    {
        readonly Dictionary<string,Queue<double>> recent=new Dictionary<string,Queue<double>>();
        readonly Queue<Dictionary<string,float[]>> history=new Queue<Dictionary<string,float[]>>();
        // Reused scratch buffers for Record (cleared every call; never observable outside it).
        readonly HashSet<string> recordLive=new HashSet<string>();
        readonly List<string> recordStale=new List<string>();
        JObject bills;
        static double Num(JToken t,string k,double d=0) => (double?)t?[k]??d;
        static bool Yes(JToken t) => t!=null && t.Type!=JTokenType.Null && (t is JContainer || (t.Type==JTokenType.String?(string)t!="":(bool)t));
        static double At(NativeWorld w,JToken t,int i) => t is JObject ? NativeWorld.NumberAt(w.Column(t), i) : (double?)t?[i]??0;
        static int Host(NativeWorld w,int s) => (int)At(w,w.State["states"]["nation"],s);
        static string State(NativeWorld w,int s) => (string)w.Data["states"]["rows"][s]["id"];
        static bool Public(JToken a) => (int?)a["ownerType"]==4 && (string)a["purpose"]=="state";
        static bool Live(JToken a) => !Yes(a["done"]) && !Yes(a["abandoned"]);
        static string Key(JToken site) => $"{site["id"]}/{site["state"]}/{site["type"]}";
        static double Crew(JToken row) => row?["output"]?.Type==JTokenType.String?Num(row,"buildLabourWeeks"):Num(row?["build"],"crewWeeks");
        static IEnumerable<JObject> Sites(NativeWorld w) => (w.State["sites"] as JArray??new JArray()).OfType<JObject>().Where(Live);

        /// Lookups shared by the Choice calls of one Read (static game data only).
        sealed class ChoiceLookups
        {
            public int StateFor=-1;
            public string StateId;
            public bool GoodsReady;
            public JToken GoodsIndex;
            public bool RoutesReady;
            public RouteUnits Routes;
        }

        public void Record(NativeWorld w,int n,JObject scratch,JArray reasons)
        {
            int size=(int)w.State["dims"]["nNations"];
            var gov=new float[size]; var priv=new float[size];
            var receipts=w.State["invest"]?["constructionReceipts"] as JArray;
            var paidSites=receipts??w.State["sites"] as JArray;
            if (paidSites!=null)
            {
                JToken nation=null; bool nationReady=false;
                // typed like w.Column's result; the first branch is never evaluated
                var nationCol=false?w.Column((JToken)null):default;
                foreach (var site in paidSites)
                {
                    int st=(int)site["state"];
                    if (!nationReady)
                    {
                        nation=w.State["states"]["nation"];
                        if (nation is JObject) nationCol=w.Column(nation);
                        nationReady=true;
                    }
                    double hv=nation is JObject?NativeWorld.NumberAt(nationCol,st):(double?)nation?[st]??0;
                    int host=(int)hv;
                    if (host<0 || !Live(site)) continue;
                    double pay=Num(site,"payLast");
                    if (pay<=0) continue;
                    var a=Public(site)?gov:priv;
                    a[host]=(float)(a[host]+pay);
                }
            }
            float[] Copy(JToken t)
            {
                if(!(t is JObject))return Array.Empty<float>();
                var source=w.Column(t);
                var result=new float[source.Length];
                if(source is double[] values)
                    for(int i=0;i<values.Length;i++)result[i]=(float)values[i];
                else for(int i=0;i<source.Length;i++)result[i]=(float)NativeWorld.NumberAt(source,i);
                return result;
            }
            var nations=w.State["nations"];
            history.Enqueue(new Dictionary<string,float[]> {["conGov"]=gov,["conPriv"]=priv,["price"]=Copy(w.State["markets"]["price"]),
                ["ownersCash"]=Copy(nations["ownersCash"]),["treasury"]=Copy(nations["treasury"]),["debt"]=Copy(nations["debt"])});
            if (history.Count>52) history.Dequeue();
            if(scratch?.Annotation<NativeInvestmentAudit.Summary>() is NativeInvestmentAudit.Summary current && current.Nation==n)
            {
                summary=current;
                plan=null;
            }
            else if(scratch?["ownerPlan"] is JObject p && (int?)p["nation"]==n)
            {
                summary=null;
                plan=p;
            }
            bills=scratch?["cpBill"] as JObject;
            var live=recordLive;
            live.Clear();
            if (w.State["sites"] is JArray allSites)
            {
                foreach (var token in allSites)
                {
                    if (!(token is JObject site) || !Live(site)) continue;
                    double age=Num(site,"age");
                    if (age==0) continue;
                    string key=Key(site); live.Add(key);
                    if (!recent.TryGetValue(key,out var samples) || age==1) recent[key]=samples=new Queue<double>();
                    samples.Enqueue(Num(site,"cpLast"));
                    if (samples.Count>4) samples.Dequeue();
                }
            }
            // live is always a subset of recent's keys: equal counts mean nothing is stale.
            if (live.Count!=recent.Count)
            {
                var stale=recordStale;
                stale.Clear();
                foreach (string key in recent.Keys) if (!live.Contains(key)) stale.Add(key);
                for (int i=0;i<stale.Count;i++) recent.Remove(stale[i]);
                stale.Clear();
            }
            live.Clear();
        }

        public JArray Series(string field,int index,int weeks=52)
        {
            var values=new JArray();
            int skip=Math.Max(0,history.Count-weeks), i=0;
            foreach (var sample in history)
            {
                if (i++<skip) continue;
                values.Add(sample.TryGetValue(field,out var row) && index>=0 && index<row.Length?(double?)row[index]:null);
            }
            return values;
        }

        double[] Samples(JObject site) => recent.TryGetValue(Key(site),out var list)?list.ToArray():new[]{Num(site,"cpLast")};
        public JObject Forecast(JObject site)
        {
            double left=Num(site,"crewWeeks")-Num(site,"workDone");
            if (left<=0) return new JObject {["weeksLeft"]=null};
            double last=Num(site,"cpLast");
            if (last<=0) return new JObject {["weeksLeft"]=null};
            double sum=0; int count;
            if (recent.TryGetValue(Key(site),out var list))
            {
                foreach (var v in list) sum+=v;
                count=list.Count;
            }
            else
            {
                sum+=last;
                count=1;
            }
            double pace=sum/count;
            return new JObject {["weeksLeft"]=Math.Ceiling(left/pace),["pace"]=pace,["paceWeeks"]=count};
        }
        public static JObject Cancellation(NativeWorld w,int n,JObject site)
        {
            int s=(int)site["state"];
            if (!Live(site) || !Public(site) || (int?)site["owner"]!=n || Host(w,s)!=n) return null;
            var c=new JObject {["site"]=site["id"],["started"]=(int)w.State["week"]-Num(site,"age"),["state"]=State(w,s),
                ["type"]=site["type"],["size"]=site["size"]};
            if (site["cash"]!=null) c["cash"]=site["cash"];
            return c;
        }
        static bool Short(NativeWorld w,int s,int g) => At(w,w.State["markets"]["band"],s*(int)w.State["dims"]["nGoods"]+g)==1;
        static double Need(JToken a,string id) => Num(a["mat"],id)-Num(a["got"],id)-Num(a["skip"],id);
        public static JArray Shortages(NativeWorld w,JObject site)
        {
            var result=new JArray();
            if (site["mat"] is JObject mat)
            {
                JToken got=site["got"], skip=site["skip"];
                JToken index=null; bool indexReady=false;
                int st=0; bool stReady=false;
                JToken band=null; bool bandReady=false; int nGoods=0;
                var bandCol=false?w.Column((JToken)null):default;
                foreach (var p in mat.Properties())
                {
                    string name=p.Name;
                    if (!(Num(mat,name)-Num(got,name)-Num(skip,name)>1e-9)) continue;
                    if (!indexReady) { index=w.Data["goods"]["index"]; indexReady=true; }
                    if (!((int?)index[name] is int g)) continue;
                    if (!stReady) { st=(int)site["state"]; stReady=true; }
                    if (!bandReady)
                    {
                        band=w.State["markets"]["band"];
                        nGoods=(int)w.State["dims"]["nGoods"];
                        if (band is JObject) bandCol=w.Column(band);
                        bandReady=true;
                    }
                    int i=st*nGoods+g;
                    double v=band is JObject?NativeWorld.NumberAt(bandCol,i):(double?)band?[i]??0;
                    if (v==1) result.Add(name);
                }
            }
            return result;
        }
        static string OtherEnd(NativeWorld w,int leg,int end)
        {
            var link=new RouteUnits(NativeData.Tables(w.Data)).GetLeg(leg);
            return State(w,end==1?link.From:link.To);
        }
        static string OtherEnd(NativeWorld w,int leg,int end,ChoiceLookups cache)
        {
            if (!cache.RoutesReady)
            {
                cache.Routes=new RouteUnits(NativeData.Tables(w.Data));
                cache.RoutesReady=true;
            }
            var link=cache.Routes.GetLeg(leg);
            return State(w,end==1?link.From:link.To);
        }
        public static JObject Choice(NativeWorld w,int n,int s,JObject row) => ChoiceCore(w,n,s,row,new ChoiceLookups());

        static JObject ChoiceCore(NativeWorld w,int n,int s,JObject row,ChoiceLookups cache)
        {
            string type=(string)row["id"];
            string stateId;
            if (cache.StateFor==s) stateId=cache.StateId;
            else { stateId=State(w,s); cache.StateId=stateId; cache.StateFor=s; }
            var args=new JObject {["type"]=type,["size"]=1,["state"]=stateId};
            string reason=w.State["fiscal"] is JObject?NativeConstruction.Check(w,n,args):"no_fiscal";
            bool rail=type=="railway" && NativeConstruction.LinesOn(w);
            JToken link=null;
            if (rail)
            {
                // Same as OrderByDescending(gap).ThenByDescending(want).ThenBy(leg).FirstOrDefault(): stable, first wins ties.
                double bestGap=0, bestWant=0; int bestLeg=0; bool any=false;
                foreach (var x in NativeConstruction.LegsAt(w,NativeData.Tables(w.Data),s))
                {
                    double gap=Num(x,"gap"), want=Num(x,"want");
                    int leg=(int)x["leg"];
                    bool better;
                    if (!any) better=true;
                    else
                    {
                        int c=gap.CompareTo(bestGap);
                        if (c==0) c=want.CompareTo(bestWant);
                        better=c>0 || (c==0 && leg<bestLeg);
                    }
                    if (better) { link=x; bestGap=gap; bestWant=want; bestLeg=leg; any=true; }
                }
            }
            double size=Num(link,"size",1), scale=NativeConstruction.BuildMult(w,type,s);
            double? cost=rail && link==null?(double?)null:NativeInvestment.ProjectCost(w,type,s,size);
            double room=rail?double.PositiveInfinity:NativeConstruction.OrderRoom(w,s,type);
            var materials=new JArray();
            JToken band=null; bool bandReady=false; int nGoods=0;
            var bandCol=false?w.Column((JToken)null):default;
            bool ShortAt(int g)
            {
                if (!bandReady)
                {
                    band=w.State["markets"]["band"];
                    nGoods=(int)w.State["dims"]["nGoods"];
                    if (band is JObject) bandCol=w.Column(band);
                    bandReady=true;
                }
                int i=s*nGoods+g;
                double v=band is JObject?NativeWorld.NumberAt(bandCol,i):(double?)band?[i]??0;
                return v==1;
            }
            void Include(string id,double q)
            {
                if (!cost.HasValue || !(q>0)) return;
                if (!cache.GoodsReady) { cache.GoodsIndex=w.Data["goods"]["index"]; cache.GoodsReady=true; }
                if ((int?)cache.GoodsIndex[id] is int g)
                    materials.Add(new JObject {["good"]=id,["qty"]=q*size*scale,["shortage"]=ShortAt(g)});
            }
            if (row["output"]?.Type==JTokenType.String) Include("iron",Num(row,"buildIron"));
            else if (row["build"]?["materials"] is JArray mats) foreach (var m in mats) Include((string)m["good"],Num(m,"qty"));
            return new JObject {["type"]=type,["reason"]=reason,["leg"]=link?["leg"],
                ["end"]=link==null?null:OtherEnd(w,(int)link["leg"],(int)link["end"],cache),["cost"]=cost,
                ["weeks"]=Math.Max(1,Math.Ceiling(Crew(row)*scale/NativeServices.ProjectRate(w,s))),
                ["room"]=double.IsInfinity(room)||double.IsNaN(room)?(double?)null:room,["materials"]=materials};
        }

        public void Read(NativeWorld w,int n,string panel,JObject view)
        {
            if (panel!="construction") return;
            // Rail eligibility can initialize older rail columns. Keep all such writes private to inspection.
            var snapshot=NativeInvestment.ReportFork(w);
            var q=QueueView(snapshot,n);
            var states=new JArray();
            var rows=w.Data["buildings"]["rows"].OfType<JObject>().Where(b=>(string)b["id"]!="trade_centre" &&
                (string)b["id"]!="school" && Crew(b)>0).ToArray();
            var cache=new ChoiceLookups();
            int nStates=(int)w.State["dims"]["nStates"];
            JToken nation=null; bool nationReady=false;
            var nationCol=false?w.Column((JToken)null):default;
            for (int s=0;s<nStates;s++)
            {
                if (!nationReady)
                {
                    nation=w.State["states"]["nation"];
                    if (nation is JObject) nationCol=w.Column(nation);
                    nationReady=true;
                }
                double hv=nation is JObject?NativeWorld.NumberAt(nationCol,s):(double?)nation?[s]??0;
                if ((int)hv!=n) continue;
                string id=State(w,s);
                var choices=new JArray();
                for (int i=0;i<rows.Length;i++) choices.Add(ChoiceCore(snapshot,n,s,rows[i],cache));
                states.Add(new JObject {["state"]=id,["choices"]=choices});
            }
            q["states"]=states;
            Details(w,n,q,rows);
            q["returns"]=Returns(snapshot,n);
            var f=w.State["fiscal"] as JObject;
            bool forced=At(w,f?["forced"],n)!=0;
            double step=At(w,w.State["nations"]["publicSpending"],n);
            double cap=step==2?1.5:step==1?1.25:1;
            int weeks=new GameDate((int)w.State["week"]).Month%3==2?5:4;
            q["cap"]=f==null?0:forced ? .8 : cap;
            q["budgetRoom"]=f==null?0:At(w,w.State["nations"]["treasury"],n)-At(w,f["keep"],n)*At(w,f["spendMonth"],n)/weeks;
            q["forced"]=forced;
            view["construction"]=q;
        }
    }
}
```