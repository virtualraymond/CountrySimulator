# ConstructionViewsEfficiency.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ConstructionViewsEfficiency.cs`
- JavaScript reference: `ui/screens/works.js`
- Model: claude-opus-5-5 (high effort); 30526 tokens in, 26309 out, about $0.65
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Returns: stop deep-cloning `ranking` and `excluded` only to overwrite them** (allocations). The original cloned the whole plan and then replaced both arrays. The result is now built property by property, in the same order. Every other property is deep-cloned. `ranking` and `excluded` are put in their original slots. Estimated 1.5–3× on `Returns` when the ranking is large (unmeasured).
2. **Details: de-duplicate `later` with a per-type `HashSet` instead of `Values<string>().Contains`** (algorithmic). Each check was a linear scan with string conversion of every element, so the section was O(n²); it is now O(n). The same items are added in the same order, as clones of the same tokens. Estimated 2–10× on that section, depending on how many techs each building type needs (unmeasured).
3. **Memoise `Host(w,s)` per state (`HostMemo`)** (caching). It was called once per building in both building loops and again in the final state scan. It is now called once per distinct state. Estimated 1.2–2× on the building loops (unmeasured).
4. **Details: hoist values that do not change inside the loops** (hot-path hoisting). These are the tech column, the tech index, the `econ` flag, `w.Column(heads).Length` and the state index. Each is read lazily at its first original use, so missing data still throws at the same point. `Where(Unknown)` is replaced by plain loops, and the delegate and enumerator allocations go with it. Estimated 1.3–2× on that section (unmeasured).
5. **Efficiency per-building work** (hoisting and lookups):
   - cache `Num(b,"built")`, which was read 3–4 times;
   - read `b["inFill"]` once per building;
   - cache good ids by index, replacing three JToken lookups per input;
   - replace `FirstOrDefault` and its capturing lambda with a `foreach`.

   Estimated 1.2–1.5× on `Efficiency` (unmeasured).
6. **Replace LINQ `OrderBy`/`OrderByDescending` with one index sort that breaks ties by index** (allocations). It uses the same `double.CompareTo` keys taken from `Num`, so the result is identical to LINQ's stable sort. Estimated small gain, about 1.05× (unmeasured).
7. **Build the `date` JObject directly instead of `JObject.FromObject`** (no reflection or serializer). Same property names, order and token types. Estimated small per call, a few µs (unmeasured).
8. **Population: plain loop instead of `Enumerable.Range(...).Sum(lambda)`** (allocations). It adds in the same order, so the floating-point result is identical. Estimated small (unmeasured).

## Risks

- **`HostMemo` (change 3):** assumes `Host(w,s)` is a pure read with no side effects during one call. If that holds, results are identical.
- **Manual `date` JObject (change 7):** assumes `GameDate`'s `Week`, `Year`, `Month`, `WeekOfYear` and `WeekOfMonth` are int/long/double/string and `MonthEnd` is bool. With those types the tokens match `FromObject`. If any is an enum, this will not compile; revert that line in that case.
- **Returns root object (change 1):** the root `result` no longer copies Json.NET annotations from `source`. Children are still deep-cloned, and serialized output and values are unchanged.
- **`r.Outputs` null check (change 5):** a null `r.Outputs` explicitly throws `ArgumentNullException`, the same exception `FirstOrDefault` threw.

## Optimised file

```csharp
using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ConstructionViews
    {
        /// <summary>Per-call memo of Host(w,s): one evaluation per distinct state.</summary>
        sealed class HostMemo
        {
            readonly NativeWorld w; int[] host; bool[] known;
            public HostMemo(NativeWorld w,int size)
            {
                this.w=w; if (size<1) size=1;
                host=new int[size]; known=new bool[size];
            }
            public int Get(int s)
            {
                if (s<0) return Host(w,s);
                if (s>=host.Length)
                {
                    int len=Math.Max(s+1,host.Length*2);
                    Array.Resize(ref host,len); Array.Resize(ref known,len);
                }
                if (!known[s]) { host[s]=Host(w,s); known[s]=true; }
                return host[s];
            }
        }

        /// <summary>Indices in the order a stable LINQ OrderBy/OrderByDescending on these keys would give.</summary>
        static int[] StableOrder(List<double> keys,bool descending)
        {
            int len=keys.Count; var idx=new int[len];
            for (int i=0;i<len;i++) idx[i]=i;
            if (len>1)
            {
                var ks=keys.ToArray();
                Array.Sort(idx,(a,b)=>
                {
                    int c=ks[a].CompareTo(ks[b]);
                    if (descending) c=-c;
                    return c!=0?c:a.CompareTo(b);
                });
            }
            return idx;
        }

        static JObject Efficiency(NativeWorld w,int n)
        {
            var sectors=new List<JObject>(); var sectorKeys=new List<double>();
            var result=new JObject {["full"]=0,["made"]=0,["run"]=1,["input"]=1,["shorts"]=new JArray(),
                ["used"]=0,["offered"]=0,["dry"]=false,["levels"]=0,["sectors"]=new JArray()};
            int k=NativeServices.ServiceOf(w);
            if (k<0) return result;
            var recipes=Recipes.Shared(NativeData.Tables(w.Data));
            var fill=new Dictionary<string,(double delivered,double demand)>();
            var switches=new Dictionary<int,JObject>();
            foreach (var a in Sites(w)) if (a["retool"] is JObject retool)
            {
                double need=0,got=0;
                if (a["mat"] is JObject mat) foreach (var p in mat.Properties())
                {
                    double qty=(double)p.Value;
                    need+=qty; got+=Math.Min(qty,Num(a["got"],p.Name));
                }
                switches[(int)retool["b"]]=new JObject {["to"]=retool["method"],["got"]=need>0?Math.Floor(got/need*20)/20:1};
            }
            double total=0,ran=0,made=0,levels=0;
            var buildings=(JArray)w.State["buildings"];
            JObject Gap(string id,double d) => new JObject {["good"]=id,["fill"]=d};
            var hosts=new HostMemo(w,16);
            JToken goodsRows=null; Dictionary<int,string> goodIds=null;
            for (int i=0;i<buildings.Count;i++)
            {
                var b=(JObject)buildings[i];
                int s=(int)b["state"];
                if ((string)b["type"]!="construction" || hosts.Get(s)!=n) continue;
                double builtLevels=Num(b,"built");
                if (builtLevels<=0) continue;
                var r=recipes.ForBuilding(b);
                var outs=r.Outputs;
                if (outs==null) throw new ArgumentNullException("source");
                foreach (var output in outs)
                {
                    if (!(output.IsService && output.Index==k)) continue;
                    double full=output.PerCapacity*builtLevels;
                    double open=output.PerCapacity*Math.Max(0,Num(b,"capacity"))*(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??1), actual=open*(BuildingMetrics.Read(b,BuildingMetrics.Field.InputFactor)??1);
                    levels+=builtLevels; total+=full; ran+=open; made+=actual;
                    var shorts=new JArray();
                    switches.TryGetValue(i,out var change);
                    var sector=new JObject {["id"]=b["id"],["state"]=State(w,s),["levels"]=b["built"],["full"]=full,
                        ["made"]=actual,["to"]=change?["to"],["got"]=Num(change,"got"),["shorts"]=shorts};
                    if (b["method"]!=null) sector["method"]=b["method"];
                    sectors.Add(sector);
                    sectorKeys.Add(Num(sector,"made"));
                    var inputs=r.Inputs;
                    var inFill=b["inFill"] as JArray;
                    for (int j=0;j<inputs.Length;j++)
                    {
                        var input=inputs[j];
                        if (input.IsService || input.PerCapacity<=0) continue;
                        if (goodIds==null) goodIds=new Dictionary<int,string>();
                        int gi=input.Index;
                        if (!goodIds.TryGetValue(gi,out var id))
                        {
                            if (goodsRows==null) goodsRows=w.Data["goods"]["rows"];
                            id=(string)goodsRows[gi]["id"];
                            goodIds[gi]=id;
                        }
                        double d=InputFills.Read(inFill,j);
                        fill.TryGetValue(id,out var pair);
                        fill[id]=(pair.delivered+open*d,pair.demand+open);
                        if (d<.95) shorts.Add(Gap(id,d));
                    }
                    break;
                }
            }
            result["levels"]=levels; result["full"]=total; result["made"]=made;
            result["run"]=total>0?ran/total:1; result["input"]=ran>0?made/ran:1;

            var gaps=new List<JObject>(); var gapKeys=new List<double>();
            foreach (var p in fill)
            {
                if (p.Value.demand>0 && p.Value.delivered/p.Value.demand<.95)
                {
                    var g=Gap(p.Key,p.Value.delivered/p.Value.demand);
                    gaps.Add(g); gapKeys.Add(Num(g,"fill"));
                }
            }
            var allShorts=new JArray();
            foreach (int x in StableOrder(gapKeys,false)) allShorts.Add(gaps[x]);
            result["shorts"]=allShorts;

            var sortedSectors=new JArray();
            foreach (int x in StableOrder(sectorKeys,true)) sortedSectors.Add(sectors[x]);
            result["sectors"]=sortedSectors;

            int count=(int)w.State["dims"]["nStates"];
            for (int s=0;s<count;s++) if (hosts.Get(s)==n)
            {
                var services=w.State["services"];
                int i=s*(w.Column(services["band"]).Length/count)+k;
                double used=At(w,services["sold"],i),offered=At(w,services["supply"],i);
                result["used"]=used; result["offered"]=offered; result["dry"]=offered>.05 && used>=offered-.05;
                break;
            }
            return result;
        }

        JObject plan;
        NativeInvestmentAudit.Summary summary;
        JObject Returns(NativeWorld w,int n)
        {
            var source=plan??summary?.View();
            if (source==null)
            {
                var scratch=new JObject();
                var audit=NativeInvestmentAudit.Begin(w,scratch,n,"preview");
                if ((w.State["invest"] as JObject)?["profitRing"] is JObject)
                    foreach (JObject c in NativeInvestment.Candidates(w,new JArray(),scratch,n,n,true))
                    {
                        if (c["place"] is JObject place && place["room"]!=null && c["leg"]==null)
                            place["room"]=Math.Max(0,Num(place,"room")-NativeInvestment.QueuedLevels(w,(int)c["state"],(string)c["type"]));
                        audit.Record(c,(string)NativeInvestment.PrivateQuote(w,n,c)["why"]??"forecast");
                    }
                audit.Finish(Yes(w.State["invest"]?["banPrivate"])?"private_disabled":null);
                source=(JObject)scratch["ownerPlan"];
                if (source["why"]==null) source["why"]=null;
            }
            JToken stateIndex=null;
            bool Fits(JToken row)
            {
                if ((int?)row["leg"]!=null) return true;
                if (stateIndex==null) stateIndex=w.Data["states"]["index"];
                int s=(int)stateIndex[(string)row["state"]]; string type=(string)row["type"];
                return NativeConstruction.LimitRoom(w,s,type)-NativeInvestment.QueuedLevels(w,s,type)>=1;
            }
            var ranking=new JArray();
            foreach (var row in source["ranking"])
            {
                if ((string)row["why"]!="limit" && Fits(row)) ranking.Add(row);
                else if (Yes(row["selected"])) { var copy=(JObject)row.DeepClone(); copy["full"]=true; ranking.Add(copy); }
            }
            var excluded=new JArray(source["excluded"].Where(Fits));
            // Same property order as source.DeepClone() followed by in-place replacement of ranking / excluded,
            // without cloning the two arrays that are thrown away.
            var result=new JObject(); bool hasRanking=false;
            foreach (var p in source.Properties())
            {
                if (p.Name=="ranking") { result.Add(p.Name,ranking); hasRanking=true; }
                else if (p.Name=="excluded") result.Add(p.Name,excluded);
                else result.Add(p.Name,p.Value.DeepClone());
            }
            if (!hasRanking) result["ranking"]=ranking;
            var date=new GameDate((int)source["week"],(int?)w.State["startYear"]??1836);
            result["date"]=new JObject {["week"]=date.Week,["year"]=date.Year,["month"]=date.Month,["weekOfYear"]=date.WeekOfYear,
                ["weekOfMonth"]=date.WeekOfMonth,["monthEnd"]=date.MonthEnd};
            return result;
        }
        static void Details(NativeWorld w,int n,JObject q,JObject[] rows)
        {
            var output=new double[(int)w.State["dims"]["nStates"]];
            var built=new JObject();
            var hosts=new HostMemo(w,output.Length);
            foreach (var b in w.State["buildings"])
            {
                int s=(int)b["state"]; string type=(string)b["type"];
                var acct=b["acct"] as JObject;
                output[s]+=WeeklyAccount.Read(acct,WeeklyAccount.Field.Revenue)-WeeklyAccount.Read(acct,WeeklyAccount.Field.Inputs);
                if (hosts.Get(s)==n) built[type]=Num(built,type)+Num(b,Yes(b["plot"])?"built":"levels");
            }
            var later=new JObject(); var sold=new JArray(); var missing=new JObject();
            int count=(w.Data["techs"]?["rows"] as JArray)?.Count??0;
            JObject techColumn=null; bool techColumnRead=false;
            JToken techIndex=null; bool techIndexRead=false;
            bool Unknown(JToken id)
            {
                if (count<=0) return false;
                if (!techColumnRead) { techColumn=w.State["nations"]["tech"] as JObject; techColumnRead=true; }
                if (techColumn==null) return false;
                if (!techIndexRead) { techIndex=w.Data["techs"]["index"]; techIndexRead=true; }
                return !((int?)techIndex[(string)id] is int i) || At(w,techColumn,n*count+i)!=1;
            }
            int econ=-1;
            foreach (var b in rows)
            {
                string type=(string)b["id"];
                var unlock=b["unlockTechs"] as JArray;
                var miss=new JArray();
                if (unlock!=null) foreach (var id in unlock) if (Unknown(id)) miss.Add(id);
                missing[type]=miss;
                if (econ<0) econ=At(w,w.State["nations"]["econ"],n)==1?1:0;
                if (econ==1 && !NativeConstruction.IsInfrastructure(w,type)) sold.Add(type);
            }
            if (w.Data["methods"]?["rows"] is JArray methods)
            {
                Dictionary<string,(JArray arr,HashSet<string> ids)> seen=null;
                foreach (var m in methods) if (m["needs"] is JArray needs) foreach (var id in needs)
                {
                    if (!Unknown(id)) continue;
                    string type=(string)m["building"];
                    if (seen==null) seen=new Dictionary<string,(JArray arr,HashSet<string> ids)>();
                    if (!seen.TryGetValue(type,out var entry))
                    {
                        var arr=new JArray();
                        later[type]=arr;
                        entry=(arr,new HashSet<string>());
                        seen.Add(type,entry);
                    }
                    if (entry.ids.Add((string)id)) entry.arr.Add(id);
                }
            }
            int jobs=(w.Data["professions"]?["rows"] as JArray)?.Count??0;
            var heads=w.State["households"]?["heads"];
            bool headsObject=heads is JObject;
            int headsLength=-1;
            JToken statesIndex=null;
            foreach (var row in q["states"])
            {
                if (statesIndex==null) statesIndex=w.Data["states"]["index"];
                int s=(int)statesIndex[(string)row["state"]];
                row["gdp"]=output[s]*52;
                double? population=null;
                if (jobs>0 && headsObject)
                {
                    if (headsLength<0) headsLength=w.Column(heads).Length;
                    if (headsLength>=(s+1)*jobs)
                    {
                        double sum=0;
                        int baseIndex=s*jobs;
                        for (int i=0;i<jobs;i++) sum+=At(w,heads,baseIndex+i);
                        population=sum;
                    }
                }
                row["population"]=population;
            }
            q["later"]=later; q["sold"]=sold; q["missing"]=missing; q["builtByType"]=built;
        }
    }

    public static partial class NativeConstruction
    {
        internal static bool IsInfrastructure(NativeWorld w,string type) => Infra(w,type);
    }
}
```