# ProgressViews.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ProgressViews.cs`
- JavaScript reference: `ui/screens/situation.js`
- Model: claude-opus-5-5 (high effort); 10326 tokens in, 12404 out, about $0.29
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

**Note on the reference.** `ui/screens/situation.js` is the Current Situation popover: alert grouping and HTML. It does not cover anything this C# file does (history samples, yearly verdict snapshots, event notices, the history panel). So behaviour is preserved against the **existing C#**: same values, same float accumulation, same evaluation order, same exceptions and same JSON output. `Record`'s `scratch` parameter is unused, as before. The speedup figures below are estimates and have not been measured.

## 1. Changes

1. **Construction-site loop in `Record`: column lookup hoisted** (hot-path restructuring / hoisting).
   - Before: every site re-evaluated `state["states"]["nation"]` (two string-keyed JObject lookups) and called `world.Column(...)` again inside `At`.
   - After: the token is fetched once, on the first object row, which is the point where the original first evaluated it. The column is fetched once, on first need, after that site's `(int)site["state"]` cast, as in the original.
   - Short-circuit order and exception order are unchanged.
   - Estimated ~2–10× on this loop, depending on what `Column` costs.
2. **Site rows iterated by index instead of `OfType<JObject>()`** (allocations, LINQ removed). Avoids the LINQ iterator and the boxed `JArray` enumerator. `payLast` is read once instead of twice, and the float accumulation stays in two locals with the identical `(float)(acc + double)` expression. Estimated ~1.2–1.5× on the loop.
3. **Yearly verdict snapshot built with a direct loop into a `double[7]`** (allocations). Previously `new[]{"total"}.Concat(Scores).Select(...).ToArray()`. Evaluation order is the same. The oldest-year removal now uses the struct enumerator of the sorted keys instead of LINQ `First()`. Estimated ~3–5× on that block, which runs rarely.
4. **Event-notice scan** (allocations).
   - The per-entry `new[]{"choose","default","auto"}.Contains(...)` is replaced by direct string comparisons.
   - `Rows(r["because"]).FirstOrDefault(lambda)` becomes an indexed loop that stops at the first match, as before.
   - Estimated ~1.5–2× per journal entry processed.
5. **`state["nations"]` hoisted out of the 3-series sample loop** (hoisting). Saves two lookups per call; a minor gain.
6. **History panel built without a LINQ `Select` and closure** (allocations). Each `JArray` is filled directly via `Add((object)(double?)value)`. This is the same `JContainer` path the `IEnumerable` constructor takes, so the output tokens are identical. Estimated ~1.5×, but the data is only 5×52 values.

**Left out on purpose:**
- **`Options(...).FirstOrDefault`:** kept, because its return type lives in another partial file.
- **Caching the nation id in `Bind`:** skipped, because data rows could change between calls.
- **Ring buffer for `history`:** not worth it at 52 entries.
- **Shared helpers (`Rows`, `Obj`, `Lookup`, etc.):** left untouched, since other partial files may use them.

## 2. Risks

- **Change 1:** this assumes `world.Column(token)` is a pure accessor, which is how `At` already treats it. It is now called once per `Record` instead of once per site. Nothing in the loop mutates state, so the results are identical. If `Column` had side effects per call, those side effects would happen fewer times.
- **All other changes:** none.

## 3. Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // One instance per campaign. History belongs to the display and must never enter a save.
    public sealed partial class ProgressViews
    {
        readonly List<ReportEvent.Entry> journal=new List<ReportEvent.Entry>();
        readonly List<JObject> notices=new List<JObject>();
        readonly List<float?[]> history=new List<float?[]>();
        readonly SortedDictionary<int,double[]> years=new SortedDictionary<int,double[]>();
        static readonly string[] Series={"treasury","debt","ownersCash","conGov","conPriv"};
        static readonly string[] Scores={"weight","pros","welfare","knowledge","stability","destiny"};
        static readonly double[] Weights={.20,.20,.20,.15,.10,.15};
        NativeWorld world;
        JObject state, data;
        int n,week,start,year;
        string nation;
        void Bind(NativeWorld w,int player)
        {
            world=w; state=w.State; data=w.Data; n=player;
            week=(int)state["week"]; start=(int)state["startYear"]; year=start+week/52;
            nation=(string)data["nations"]["rows"][n]["id"];
        }
        static JObject Obj(JToken token) => token as JObject;
        static IEnumerable<JObject> Rows(JToken token) => (token as JArray)?.OfType<JObject>() ?? Enumerable.Empty<JObject>();
        static bool Exists(JToken value) => value!=null && value.Type!=JTokenType.Null;
        double At(JToken a,int i,double fallback=0)
        {
            if (a is JArray list) return (double?)list[i] ?? fallback;
            if (!(a is JObject)) return fallback;
            var array=world.Column(a);
            return i<0 || i>=array.Length ? fallback : NativeWorld.NumberAt(array, i);
        }
        JObject Lookup(string table,string id)
        {
            int? index=id==null?null:(int?)data[table]?["index"]?[id];
            return index.HasValue ? (JObject)data[table]["rows"][index.Value] : null;
        }
        bool Mine(JToken id) => id?.Type==JTokenType.Integer ? (int)id==n : (string)id==nation;
        static void Trim<T>(List<T> list,int limit)
        {
            if (list.Count>limit) list.RemoveRange(0,list.Count-limit);
        }

        public void Record(NativeWorld w,int n,JObject scratch,JArray reasons)
        {
            Bind(w,n);
            var sample=new float?[5];
            var nations=state["nations"];
            for (int i=0;i<3;i++)
            {
                var column=nations[Series[i]];
                if (Exists(column)) sample[i]=(float)At(column,n);
            }
            sample[3]=sample[4]=0;
            float conGov=0, conPriv=0;
            var sites=(Obj(state["invest"])?["constructionReceipts"] as JArray ?? state["sites"]) as JArray;
            if (sites!=null)
            {
                JToken owner=null;
                bool haveOwner=false, haveCol=false;
                // Typed slot for the column; filled on first need (haveCol is false here, Column is not called).
                var col=haveCol ? world.Column(owner) : default;
                for (int k=0;k<sites.Count;k++)
                {
                    if (!(sites[k] is JObject site)) continue;
                    if (!haveOwner) { owner=state["states"]["nation"]; haveOwner=true; }
                    int st=(int)site["state"];
                    double nat;
                    if (owner is JArray list) nat=(double?)list[st] ?? 0;
                    else if (!(owner is JObject)) nat=0;
                    else
                    {
                        if (!haveCol) { col=world.Column(owner); haveCol=true; }
                        nat=st<0 || st>=col.Length ? 0 : NativeWorld.NumberAt(col, st);
                    }
                    if (nat!=n || (bool?)site["done"]==true || (bool?)site["abandoned"]==true) continue;
                    double? pay=(double?)site["payLast"];
                    if (!(pay>0)) continue;
                    if ((int?)site["ownerType"]==4 && (string)site["purpose"]=="state") conGov=(float)(conGov+pay.Value);
                    else conPriv=(float)(conPriv+pay.Value);
                }
            }
            sample[3]=conGov; sample[4]=conPriv;
            var v=Obj(state["verdict"]);
            if ((history.Count==0 || new GameDate(week-1,start).MonthEnd) && week>=52 && v?["weight"]!=null)
            {
                var snap=new double[Scores.Length+1];
                snap[0]=At(v["total"],n);
                for (int i=0;i<Scores.Length;i++) snap[i+1]=At(v[Scores[i]],n);
                years[year]=snap;
                if (years.Count>64)
                {
                    int first;
                    using (var e=years.Keys.GetEnumerator()) { e.MoveNext(); first=e.Current; }
                    years.Remove(first);
                }
            }
            history.Add(sample); Trim(history,52);
            IEnumerable<ReportEvent.Entry> Copies()
            {
                int index=0;
                foreach(var row in Rows(reasons))
                    yield return new ReportEvent.Entry((JObject)row.DeepClone(),index++);
            }
            foreach(var entry in reasons.Annotation<ReportEvent.Journal>() ?? Copies())
            {
                Remember(entry);
                string kind=entry.Kind;
                var r=entry.Record;
                if (kind!="event" || !Mine(Obj(r["actor"])?["id"])) continue;
                string act=(string)r["act"];
                if (act!="choose" && act!="default" && act!="auto") continue;
                string id=(string)r["target"]["id"], choice=null;
                if (r["because"] is JArray because)
                {
                    for (int b=0;b<because.Count;b++)
                    {
                        if (because[b] is JObject bo && (string)bo["factor"]=="choice") { choice=(string)bo["value"]; break; }
                    }
                }
                var opt=Options(id,null).FirstOrDefault(o=>(string)o["id"]==choice);
                var notice=new JObject { ["nation"]=nation,["event"]=Title(id),["week"]=r["week"],["act"]=r["act"] };
                if (choice!=null) notice["choice"]=(string)opt?["label"]??choice;
                notice["ref"]=Reference(r);
                notices.Add(notice);
            }
            Trim(journal,4000); foreach (var list in kept.Values) Trim(list,1000); Trim(notices,3);
        }

        public void Read(NativeWorld w,int n,string panel,JObject view)
        {
            Bind(w,n);
            if (panel?.StartsWith("ui/",StringComparison.Ordinal)==true)
            {
                string[] parts=panel.Substring(3).Split(new[]{'|'},2);
                string id=parts.Length==2?parts[1]:"";
                if (parts[0]=="log") Log(view,id);
                if (parts[0]=="gazette") { view["paper"]=Gazette(id); view["startYear"]=start; view["currentYear"]=year; }
                return;
            }
            var cards=OwnCards();
            var status=Status(cards);
            view["eventStatus"]=status;
            if (panel=="events") view["events"]=Cards(cards,status);
            if (panel=="verdict") view["verdict"]=Verdict();
            if (panel=="history")
            {
                var fields=new JObject();
                int count=history.Count;
                for (int i=0;i<Series.Length;i++)
                {
                    var arr=new JArray();
                    for (int k=0;k<count;k++) arr.Add((object)(double?)history[k][i]);
                    fields[Series[i]]=arr;
                }
                view["history"]=fields;
            }
        }
    }
}
```