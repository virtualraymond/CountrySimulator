# ProgressViewsVerdict.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ProgressViewsVerdict.cs`
- JavaScript reference: `ui/screens/verdict.js`
- Model: claude-opus-5-5 (high effort); 16924 tokens in, 18613 out, about $0.44
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

1. **Changes** (largest expected gain first; all speedups are unmeasured estimates)

1. **Risk: owned-state index** (algorithmic complexity). The owners column is scanned once to build an `owned[]` list. Before, all states were rescanned for every profession (`ids.Count × states` iterations). The gap and unrest loops now touch only owned states, in the same order, so every float sum is unchanged. Estimated 3–10× on `Risk`, scaling with the number of nations.
2. **Risk: hoisted lookups and a heads cache** (data layout / hot-path hoisting). `h["heads"]`, `h["wl"]`, `h["wlE"]` and similar were string-keyed `JObject` lookups repeated on every inner iteration; each is now looked up once. Head counts are read once into a contiguous `double[]` shared by the gap loop and the unrest loop, which halves the `At(heads,…)` calls. Estimated 2–3× on top of change 1.
3. **Verdict measures: no JSON round-trips or LINQ** (data layout / allocations). Per-nation scores are kept in `double[]` as they are written. Each measure previously re-read `(double)r["scores"][j]` through JTokens, then ran LINQ `Select/OrderBy/ToArray/Count×2`. It now uses one reused buffer, a stable insertion sort (same order as `OrderBy`, including NaN and ±0 placement) and plain counting loops. The `v[k]` score columns are fetched once instead of once per nation. Estimated 3–5× on the ranking and measures section.
4. **Verdict rows and Risk gaps: no hidden clones** (allocations). The old code built rows into a `JArray` and then `new JArray(rows.OrderBy(…))`. Because each row already had a parent, Json.NET deep-cloned every row. Rows and gaps are now kept in a `List`, stable-sorted with a parallel key list, and attached once. The output is identical. Estimated 1.5–2× fewer allocations in this section.
5. **Causes: single evaluation per record** (hot-path restructuring / hashing). `Key(r)` was computed twice and `Priority(r)` up to twice per record, and `string[].Contains` did a linear scan. Each record now gets one key computation and one `HashSet` lookup. The sort is a stable struct sort (priority ascending, week descending, original index) instead of `OrderBy/ThenByDescending`. Estimated 2× on `Causes` for 400 records.
6. **Trends: invariant hoisting** (hot-path hoisting). `years.LastOrDefault()` and `FirstOrDefault(…)` were re-enumerated in each of 7 iterations; they now run once. Estimated about 7× on that block.
7. **Defaults: one fused pass** (allocations / single pass). The `Where/ToArray/Select/DefaultIfEmpty/Max` chain is replaced by one loop that counts and takes the max. `kind` and `week` are cast once each, and the short-circuit order is kept. Estimated 2–3× on that block.
8. **Counterweight: hoisted column lookups** (hot-path hoisting). `nations["outputYear"]` and `nations["par"]` are fetched once, and the local-function closure is removed. Small gain.
9. **Rank column type check cached** (hot-path hoisting). `world.Column(v["rank"]) is sbyte[]` is evaluated at most once, lazily, on the first negative rank. Small gain.

2. **Risks**

1. The heads cache assumes `At(token,i)` is pure for a fixed token and index. The cache reads in state-major order, whereas the original interleaved those reads with the `wl`/`wlE` reads. Values are identical if `At` has no side effects.
2. Change 9 assumes `world.Column(token)` returns the same array type on repeated calls for the same token.
3. Change 5 assumes `Key(r)` is pure (it was already called twice per record).
4. The current C# already differs from `verdict.js` in several places. Examples: Counterweight sums `outputYear*par` over all rows and returns `lead=null`, where JS returns `Infinity` and `null` when the total is 0. Trends do not filter non-finite years. Measure rank is computed over all ranked rows, not "rank among rows with a valid score". Rows are sorted by rank without the JS `?? 99` handling. These differences are preserved exactly, because changing them would alter current saved and displayed output. Aligning them with the JS needs a coordinated change and test update.

3. **Optimised file**

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ProgressViews
    {
        static readonly HashSet<string> VerdictCauseKeys=new HashSet<string>(StringComparer.Ordinal)
            {"bank.crisis","bank.panic","bond.default","bond.partial_default","bond.reschedule","bond.default_spell","event.revolution","event.regime_fall"};

        struct VerdictCause
        {
            public JObject Row; public int Priority, Week, Index;
        }

        // priority ascending, then week descending, then original order (== stable OrderBy.ThenByDescending)
        static readonly Comparison<VerdictCause> VerdictCauseOrder=(x,y)=>
            x.Priority!=y.Priority ? x.Priority.CompareTo(y.Priority)
            : x.Week!=y.Week ? y.Week.CompareTo(x.Week)
            : x.Index.CompareTo(y.Index);

        // stable insertion sort with double.CompareTo (== Comparer<double>.Default used by OrderBy)
        static void VerdictStableSort(double[] a, int count)
        {
            for (int i=1;i<count;i++)
            {
                double x=a[i]; int j=i-1;
                while (j>=0 && a[j].CompareTo(x)>0) { a[j+1]=a[j]; j--; }
                a[j+1]=x;
            }
        }

        static void VerdictStableSort(List<JObject> items, List<double> keys)
        {
            for (int i=1;i<items.Count;i++)
            {
                double x=keys[i]; var o=items[i]; int j=i-1;
                while (j>=0 && keys[j].CompareTo(x)>0) { keys[j+1]=keys[j]; items[j+1]=items[j]; j--; }
                keys[j+1]=x; items[j+1]=o;
            }
        }

        static void VerdictStableSort(List<JObject> items, List<int> keys)
        {
            for (int i=1;i<items.Count;i++)
            {
                int x=keys[i]; var o=items[i]; int j=i-1;
                while (j>=0 && keys[j]>x) { keys[j+1]=keys[j]; items[j+1]=items[j]; j--; }
                keys[j+1]=x; items[j+1]=o;
            }
        }

        double[] VerdictHeads(JToken headsT, int[] owned, int m)
        {
            var pops=new double[owned.Length*m];
            for (int k=0;k<owned.Length;k++)
            {
                int b=owned[k]*m, o=k*m;
                for (int j=0;j<m;j++) pops[o+j]=At(headsT,b+j);
            }
            return pops;
        }

        JObject Risk()
        {
            int count=0,last=-1;
            int from=week-520;
            foreach (var d in Rows(Obj(state["credit"])?["defaults"]))
            {
                if ((int)d["nation"]!=n) continue;
                string kind=(string)d["kind"];
                if (kind!="partial" && kind!="full") continue;
                int w=(int)d["week"];
                if (w>from && w<=week)
                {
                    if (count==0 || w>last) last=w;
                    count++;
                }
            }
            var p=Obj(state["progress"]);
            double spend=At(p?["spend13"],n), until=At(p?["commissionUntil"],n);
            var owners=world.Column<int>(state["states"]["nation"]);
            var h=state["households"];
            var ids=(JArray)data["labourParams"]["ids"];
            int m=ids.Count;
            var sol=Obj(state["health"])?["solAdd"];

            int ownedCount=0;
            for (int s=0;s<owners.Length;s++) if (owners[s]==n) ownedCount++;
            var owned=new int[ownedCount];
            for (int s=0,k=0;s<owners.Length;s++) if (owners[s]==n) owned[k++]=s;

            double[] pops=null;
            var gapRows=new List<JObject>();
            var gapKeys=new List<double>();
            var wlT=h["wl"];
            if (Exists(wlT) && Exists(h["wlE"]))
            {
                var wleT=h["wlE"];
                pops=VerdictHeads(h["heads"],owned,m);
                for (int j=0;j<m;j++)
                {
                    double heads=0,actual=0,expected=0;
                    for (int k=0;k<owned.Length;k++)
                    {
                        int i=owned[k]*m+j;
                        double pop=pops[k*m+j];
                        heads+=pop;
                        actual+=pop*Math.Max(0,Math.Min(99,At(wlT,i)+At(sol,i)));
                        expected+=pop*At(wleT,i);
                    }
                    if (heads>.001 && expected>0)
                    {
                        double wlAvg=actual/heads, expAvg=expected/heads, gap=wlAvg-expAvg;
                        gapRows.Add(new JObject { ["prof"]=ids[j],["heads"]=heads,
                            ["wl"]=wlAvg,["expect"]=expAvg,["gap"]=gap });
                        gapKeys.Add(gap);
                    }
                }
            }
            VerdictStableSort(gapRows,gapKeys);
            var gapsSorted=new JArray();
            for (int k=0;k<gapRows.Count;k++) gapsSorted.Add(gapRows[k]);

            var unrest=Obj(state["politics"])?["unrest"];
            double people=0,total=0;
            if (Exists(unrest))
            {
                if (pops==null) pops=VerdictHeads(h["heads"],owned,m);
                for (int k=0;k<owned.Length;k++)
                {
                    double pop=0;
                    int o=k*m;
                    for (int j=0;j<m;j++) pop+=pops[o+j];
                    people+=pop; total+=pop*At(unrest,owned[k]);
                }
            }
            return new JObject { ["defaults"]=count,["lastDefault"]=last<0?null:new JValue(last),
                ["windowWeeks"]=520,["until"]=last<0?null:new JValue(last+520),["untilYear"]=last<0?null:new JValue(start+(last+520)/52),
                ["lastYear"]=last<0?null:new JValue(start+last/52),["treasuryWeeks"]=spend>0?new JValue(At(state["nations"]["treasury"],n)/spend):null,
                ["collapseWeeks"]=2,["unrest"]=people>0?new JValue(total/people):null,["dangerUnrest"]=45,
                ["commissionUntil"]=until>week?new JValue(until):null,["gap"]=gapsSorted };
        }

        JObject Counterweight()
        {
            var nations=state["nations"];
            var rows=(JArray)data["nations"]["rows"];
            var outT=nations["outputYear"];
            var parT=nations["par"];
            double mine=At(outT,n)*At(parT,n,1),total=0,second=0;
            if (!(mine>0)) return null;
            JToken next=null;
            int count=rows.Count;
            for (int i=0;i<count;i++)
            {
                double x=At(outT,i)*At(parT,i,1);
                if (x>0) total+=x;
                if (i!=n && x>second) { second=x; next=rows[i]["id"]; }
            }
            double lead=mine/second, share=mine/total;
            return new JObject { ["lead"]=second>0?new JValue(lead):null,["share"]=share,["next"]=next,
                ["tone"]=lead>1.5 || share>.20?"neg":lead>.8*1.5 || share>.8*.20?"warn":"pos",
                ["line"]=1.5,["limit"]=.20,["bonus"]=10 };
        }

        JArray Causes()
        {
            var picked=new List<VerdictCause>();
            int idx=0;
            foreach (var r in Rows(Reasons(new[]{"bank","bond","event"},0,400)))
            {
                string key=Key(r);
                if (!VerdictCauseKeys.Contains(key)) continue;
                int pri=key=="bank.crisis"?0:(string)Obj(r["actor"])?["id"]==nation?1:2;
                if (pri>=2) continue;
                picked.Add(new VerdictCause { Row=r, Priority=pri, Week=(int)r["week"], Index=idx++ });
            }
            if (picked.Count>1) picked.Sort(VerdictCauseOrder);
            var result=new JArray();
            int take=Math.Min(5,picked.Count);
            for (int k=0;k<take;k++)
            {
                var r=picked[k].Row;
                var label=ProgressText.Format(world,r);
                result.Add(new JObject { ["week"]=r["week"],["year"]=start+picked[k].Week/52,
                    ["icon"]=label["icon"],["text"]=label["text"],["ref"]=Reference(r),["why"]=ProgressText.Why(r["because"]) });
            }
            return result;
        }

        JObject Verdict()
        {
            var p=Obj(state["progress"]);
            var v=Obj(state["verdict"]);
            var over=Obj(p?["over"]);
            bool present=Exists(v?["weight"]), scored=present && (week>=52 || over!=null);
            int a=(int)At(p?["archetype"],n,-1), fork=(int)At(p?["fork"],n,-1), active=fork==1?1:0;
            string arch=a<0?null:(string)data["archetypes"]?["rows"]?[a]?["id"];
            var pending=Rows(world.Inbox).FirstOrDefault(c=>(string)c["kind"]=="choose_path" && (string)c["nation"]==nation);
            var paths=arch==null?null:data["pathGoals"][arch]?.DeepClone() as JArray;
            bool open=paths!=null && fork<0 && pending==null && over==null && year>=1851 && year<=1865;
            bool current=scored && week>=52 && (active==0 || At(p["forkWeek"],n)<week-week%52 || over!=null);
            paths??=new JArray();
            JToken goalT=null;
            for (int j=0;j<paths.Count;j++)
            {
                int i=0;
                bool live=j==active && current;
                if (live && goalT==null) goalT=v["goal"];
                foreach (var goal in paths[j])
                {
                    double? progress=live ? At(goalT,n*3+i) : (double?)null;
                    goal["progress"]=progress;
                    goal["points"]=progress.HasValue?new JValue(PathGoals.Points(progress.Value)):null;
                    i++;
                }
            }
            int sc=Scores.Length;
            var rowList=new List<JObject>();
            var rowRanks=new List<int>();
            var rankedScores=new List<double[]>();
            double[] mineScores=null;
            int mineRank=0;
            bool haveMine=false;
            if (scored)
            {
                var countries=(JArray)data["nations"]["rows"];
                var rankT=v["rank"];
                var gradeT=v["grade"];
                var totalT=v["total"];
                var standingT=v["standing"];
                var scoreT=new JToken[sc];
                for (int k=0;k<sc;k++) scoreT[k]=v[Scores[k]];
                int sbyteRank=-1;
                int count=countries.Count;
                for (int i=0;i<count;i++)
                {
                    int rank=(int)At(rankT,i);
                    if (rank<0)
                    {
                        if (sbyteRank<0) sbyteRank=world.Column(rankT) is sbyte[] ? 1 : 0;
                        if (sbyteRank==1) rank+=256;
                    }
                    if (rank<=0 && i!=n) continue;
                    var id=countries[i]["id"];
                    double grade=At(gradeT,i), tot=At(totalT,i), standing=At(standingT,i);
                    var values=new double[sc];
                    var scoreArr=new JArray();
                    for (int k=0;k<sc;k++) { double x=At(scoreT[k],i); values[k]=x; scoreArr.Add(new JValue(x)); }
                    var row=new JObject { ["id"]=id,["rank"]=rank,["grade"]=grade,["total"]=tot,
                        ["standing"]=standing,["scores"]=scoreArr };
                    rowList.Add(row);
                    rowRanks.Add(rank);
                    if (rank>0) rankedScores.Add(values);
                    if (i==n) { haveMine=true; mineScores=values; mineRank=rank; }
                }
            }
            int rankedCount=rankedScores.Count;
            var measures=new JArray();
            var buf=new double[rankedCount];
            for (int j=0;j<sc;j++)
            {
                var m=new JObject { ["key"]=Scores[j],["weight"]=Weights[j] };
                if (haveMine)
                {
                    double score=mineScores[j], rounded=Math.Floor(score+.5);
                    int above=0, same=0;
                    for (int r=0;r<rankedCount;r++)
                    {
                        double x=rankedScores[r][j];
                        buf[r]=x;
                        double fx=Math.Floor(x+.5);
                        if (fx>rounded) above++;
                        if (fx==rounded) same++;
                    }
                    VerdictStableSort(buf,rankedCount);
                    m["score"]=score;
                    m["median"]=rankedCount==0?null:new JValue(buf[rankedCount/2]);
                    m["rank"]=mineRank==0?null:new JValue(1+above);
                    m["tied"]=mineRank==0?0:same-1;
                }
                measures.Add(m);
            }
            var trends=new JArray();
            var lastYear=years.LastOrDefault();
            var firstYear=years.FirstOrDefault(k=>k.Key>=lastYear.Key-5);
            for (int j=0;j<7;j++)
            {
                trends.Add(firstYear.Key==lastYear.Key?null:new JObject { ["from"]=firstYear.Key,["d"]=lastYear.Value[j]-firstYear.Value[j] });
            }
            var events=Causes();
            var counterweight=Counterweight();
            VerdictStableSort(rowList,rowRanks);
            var rowsSorted=new JArray();
            for (int k=0;k<rowList.Count;k++) rowsSorted.Add(rowList[k]);
            return new JObject { ["events"]=events,["counterweight"]=counterweight,["trends"]=trends,
                ["pathsRunning"]=Exists(p?["archetype"]),["present"]=present,["year"]=year,["scored"]=scored,["arch"]=arch,["fork"]=fork,["active"]=active,
                ["open"]=open,["pending"]=pending?["args"]?["set"],["from"]=1851,["to"]=1865,["paths"]=paths,
                ["rows"]=rowsSorted,["measures"]=measures,["ranked"]=rankedCount,
                ["over"]=over?["kind"],["earlyCap"]=49,["endLine"]=(string)v?["endLine"]??"",
                ["marks"]=At(p?["marks"],n),["goalPts"]=scored?new JValue(At(v["goalPts"],n)):null,
                ["workPts"]=scored?new JValue(At(v["workPts"],n)):null,["risk"]=Risk() };
        }
    }
}
```