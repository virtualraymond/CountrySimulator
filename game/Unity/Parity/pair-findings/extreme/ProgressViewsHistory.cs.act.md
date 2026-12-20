# ProgressViewsHistory.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ProgressViewsHistory.cs`
- JavaScript reference: `ui/screens/log.js`
- Model: claude-opus-5-5 (high effort); 7287 tokens in, 23133 out, about $0.49
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Reasons – bounded backward walks instead of `Enumerable.Reverse()`** (algorithmic complexity / allocations). The original copied the whole journal into an array on every call. It also copied every included kept list, and those lists hold the full history per kind. The new code walks each list backwards by index and stops after `count` accepted rows. Cost drops from O(total history) to O(count × kinds) when nothing is filtered. Estimated **10–100×** on long histories (unmeasured).

2. **Reasons – skip the journal scan when it cannot yield anything** (hot-path short-circuit). This applies when there is no actor/target/where/acts filter, so no `Resolve` calls and no side effects. It also requires every requested kind to be a non-null, non-"trade" key of `kept`. In that case every journal row that passes `Include` would be dropped by the kept check, so the result is empty and nothing can throw. The Log screen's chip filter hits exactly this case. Estimated **5–20×** for that request (unmeasured).

3. **ReasonAt – search kept lists from the end** (algorithmic complexity). The original used forward `SelectMany(...).LastOrDefault`, which visits every kept entry. The new code takes a snapshot of the dictionary values, walks lists last to first and each list from its end, and stops at the first hit. That hit is the same element `LastOrDefault` would return. Goes from O(all kept) to roughly O(distance from end), typically **10–100×** (unmeasured).

4. **Reasons – precomputed query fields, no LINQ or closures per row** (hot-path restructuring / allocations). `Properties()`, `All` and `Exists` checks on the query are done once per call instead of per row. Matching becomes a plain loop over (name, value) pairs with `DeepEquals`. Estimated **2–4×** on the matching cost of filtered queries (unmeasured).

5. **Reasons – struct array sort replaces the `Concat/Where/OrderByDescending/ThenByDescending/Take/Select` chain** (allocations / data layout). The tie-break is the explicit insertion order, so it reproduces LINQ's stable ordering exactly. Estimated **~2×** on the merge stage (unmeasured).

6. **WalksBack – `switch` sets instead of two new arrays plus LINQ `Contains` on every call; loop instead of `Any`** (allocations). Called once per log row. Estimated **~3×** for this function (unmeasured).

7. **Log – `HashSet` plus one ordinal `List.Sort` instead of a `Concat/Select/Distinct/OrderBy/ToArray` chain; explicit loop for words** (allocations). Small gain, **~1.5–2×** for this step (unmeasured).

8. **Log – skip the records loop when the filter is "alerts"** (short-circuit). The original visited every row only to `continue`. Its only possible throw, the `(string)r["kind"]` cast, was already exercised on the same rows while building `kinds`. Small gain (unmeasured).

9. **Note – plain `foreach` instead of `FirstOrDefault` with a closure** (allocations). Same first-match semantics, including the cast exception. Small gain, **~1.5×** (unmeasured).

**Left out deliberately:** reusing the `JObject` from `Resolve()` that was already computed during filtering instead of calling `Resolve()` again for the output. Its semantics are defined in another file, so call counts and order of `Resolve` are kept exactly as in the original.

## Risks

- **Index walks instead of snapshots (changes 1 and 3):** the original iterated a snapshot copy of the journal and kept lists. Results differ only if `Resolve()` adds to or removes from the journal or kept lists in the middle of a query, which it should not.
- **ReasonAt backward search (change 3):** assumes the `Week`/`Index` getters on entries have no side effects and that the lists hold no null entries. `Remember` guarantees non-null entries, since it reads `reason.Kind` before adding.
- **Exists called once per field (change 4):** `Exists` is now called once per query field rather than once per row. This assumes `Exists` is pure, which matches its use as a static predicate.
- **Sort comparisons (change 5):** `Week`/`Index` getters are read inside the comparer rather than once per element. This assumes they are pure, like auto-properties.
- **Skipped records loop (change 8):** assumes `Rows()` has no side effects.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ProgressViews
    {
        public Func<string,JObject> WhyTrail {get;set;}
        readonly Dictionary<string,List<ReportEvent.Entry>> kept=new Dictionary<string,List<ReportEvent.Entry>>();
        internal readonly ReportEvent.TradeHistory lastTrade=new ReportEvent.TradeHistory();
        readonly Queue<JObject> notes=new Queue<JObject>();
        int nextNote;
        public JArray Notes=>new JArray(notes);
        public JObject Note(int index)
        {
            foreach (var a in notes)
                if ((int)a["index"]==index) return a;
            return null;
        }
        public void RecordNotes(JArray alerts)
        {
            foreach (var alert in Rows(alerts))
            {
                var copy=(JObject)alert.DeepClone();
                copy["index"]=nextNote;
                notes.Enqueue(copy);
                if (notes.Count>500) notes.Dequeue();
                alert["journalIndex"]=nextNote++;
            }
        }
        void Remember(ReportEvent.Entry reason)
        {
            if(reason.Record!=null)reason.Record["i"]=reason.Index;
            journal.Add(reason);
            string kind=reason.Kind;
            lastTrade.Remember(reason);
            if (string.IsNullOrEmpty(kind) || kind=="trade") return;
            if (!kept.TryGetValue(kind,out var list)) kept[kind]=list=new List<ReportEvent.Entry>();
            list.Add(reason);
        }
        public JObject ReasonAt(int week,int index)
        {
            ReportEvent.Entry found=null;
            IEnumerable<ReportEvent.Entry> source=journal;
            if (source is IList<ReportEvent.Entry> rows)
            {
                for (int i=rows.Count-1;i>=0;i--)
                {
                    var r=rows[i];
                    if (r.Week==week && r.Index==index) { found=r; break; }
                }
            }
            else
            {
                foreach (var r in source)
                    if (r.Week==week && r.Index==index) found=r;
            }
            if (found==null && kept.Count>0)
            {
                var lists=new List<ReportEvent.Entry>[kept.Count];
                kept.Values.CopyTo(lists,0);
                for (int l=lists.Length-1;l>=0 && found==null;l--)
                {
                    var list=lists[l];
                    for (int i=list.Count-1;i>=0;i--)
                    {
                        var r=list[i];
                        if (r.Week==week && r.Index==index) { found=r; break; }
                    }
                }
            }
            return found?.Resolve();
        }

        readonly struct HistoryQueryField
        {
            public readonly string Name; public readonly JToken Value;
            public HistoryQueryField(string name,JToken value){Name=name;Value=value;}
        }
        static readonly HistoryQueryField[] NoHistoryQueryFields=new HistoryQueryField[0];
        static HistoryQueryField[] HistoryQueryFields(JObject query)
        {
            if (query==null) return null;
            List<HistoryQueryField> list=null;
            foreach (var field in query.Properties())
                if (Exists(field.Value)) (list ?? (list=new List<HistoryQueryField>())).Add(new HistoryQueryField(field.Name,field.Value));
            return list==null?NoHistoryQueryFields:list.ToArray();
        }
        static bool HistoryFields(JToken value,HistoryQueryField[] fields)
        {
            if (fields==null) return true;
            if (!(value is JObject o)) return false;
            for (int i=0;i<fields.Length;i++)
                if (!JToken.DeepEquals(o[fields[i].Name],fields[i].Value)) return false;
            return true;
        }
        static bool HistoryHas(string[] set,string k)
        {
            for (int i=0;i<set.Length;i++) if (string.Equals(set[i],k)) return true;
            return false;
        }
        static bool HistoryInclude(string[] kinds,string k)=>kinds==null || HistoryHas(kinds,k);
        static bool HistoryMatch(JObject r,HistoryQueryField[] af,HistoryQueryField[] tf,HistoryQueryField[] wf,string[] acts)
            =>HistoryFields(r["actor"],af) && HistoryFields(r["target"],tf) && HistoryFields(r["where"],wf)
              && (acts==null || HistoryHas(acts,(string)r["act"]));
        bool HistoryAllKept(string[] kinds)
        {
            for (int i=0;i<kinds.Length;i++)
            {
                string k=kinds[i];
                if (k==null || k=="trade" || !kept.ContainsKey(k)) return false;
            }
            return true;
        }
        struct HistoryRank
        {
            public ReportEvent.Entry Entry; public int Seq;
            public HistoryRank(ReportEvent.Entry entry,int seq){Entry=entry;Seq=seq;}
        }
        sealed class HistoryRankOrder : IComparer<HistoryRank>
        {
            public static readonly HistoryRankOrder Instance=new HistoryRankOrder();
            public int Compare(HistoryRank x,HistoryRank y)
            {
                int c=y.Entry.Week.CompareTo(x.Entry.Week);
                if (c!=0) return c;
                c=y.Entry.Index.CompareTo(x.Entry.Index);
                if (c!=0) return c;
                return x.Seq.CompareTo(y.Seq);
            }
        }

        public JArray Reasons(string[] kinds=null,int from=0,int limit=200,JObject actor=null,JObject target=null,string[] acts=null,JObject where=null)
        {
            int count=limit==0?200:Math.Max(1,Math.Min(200,limit));
            // Route inspectors retain the latest movement even after high-volume trade has filled the global journal.
            if (kinds?.Length==1 && kinds[0]=="trade" && Exists(target?["id"]) && Exists(where?["from"]) && Exists(where?["to"]))
            {
                var result=new JArray();
                if (lastTrade.Find(target["id"],where["from"],where["to"]) is ReportEvent.Entry latest)
                {
                    var r=latest.Resolve();
                    if ((int)r["week"]>=from && (acts==null || HistoryHas(acts,(string)r["act"])) &&
                        (!Exists(actor?["id"]) || JToken.DeepEquals(actor["id"],r["actor"]?["id"]))) result.Add(r);
                }
                return result;
            }
            bool filter=actor!=null || target!=null || where!=null || acts!=null;
            HistoryQueryField[] af=null,tf=null,wf=null;
            if (filter){af=HistoryQueryFields(actor);tf=HistoryQueryFields(target);wf=HistoryQueryFields(where);}
            var picked=new List<ReportEvent.Entry>();
            // Loud rows: newest journal entries; Take(count) counts every accepted row before the kept-kind filter drops it.
            // Without a filter (no Resolve calls) and with only kept kinds requested, no journal row can survive: skip the scan.
            if (filter || kinds==null || !HistoryAllKept(kinds))
            {
                IEnumerable<ReportEvent.Entry> source=journal;
                var rows=source as IList<ReportEvent.Entry> ?? source.ToArray();
                int taken=0;
                for (int i=rows.Count-1;i>=0 && taken<count;i--)
                {
                    var r=rows[i];
                    if (!(r.Week>=from) || !HistoryInclude(kinds,r.Kind)) continue;
                    if (filter && !HistoryMatch(r.Resolve(),af,tf,wf,acts)) continue;
                    taken++;
                    string k=r.Kind;
                    if (k=="trade" || !kept.ContainsKey(k)) picked.Add(r);
                }
            }
            // Quiet rows: newest `count` accepted rows per kept kind; the week bound applies after the take.
            foreach (var pair in kept)
            {
                if (!HistoryInclude(kinds,pair.Key)) continue;
                var list=pair.Value;
                int taken=0;
                for (int i=list.Count-1;i>=0 && taken<count;i--)
                {
                    var r=list[i];
                    if (filter && !HistoryMatch(r.Resolve(),af,tf,wf,acts)) continue;
                    taken++;
                    if (r.Week>=from) picked.Add(r);
                }
            }
            int n=picked.Count;
            var ranked=new HistoryRank[n];
            for (int i=0;i<n;i++) ranked[i]=new HistoryRank(picked[i],i);
            Array.Sort(ranked,HistoryRankOrder.Instance);
            var output=new JArray();
            int take=Math.Min(count,n);
            for (int i=0;i<take;i++) output.Add(ranked[i].Entry.Resolve());
            return output;
        }
        static string Word(string kind)=>kind switch {
            "default"=>"closures","ai"=>"AI decisions","produce"=>"production","ration"=>"rationing",_=>kind
        };
        static bool WhyKind(string kind)
        {
            switch (kind)
            {
                case "central": case "bond": case "ai": case "law": case "politics": return true;
                default: return false;
            }
        }
        static bool WhyKey(string key)
        {
            switch (key)
            {
                case "invest.build": case "invest.hold": case "trade.route": case "trade.blocked": case "crisis.card": return true;
                default: return false;
            }
        }
        static bool WalksBack(JObject r)
        {
            string kind=(string)r["kind"];
            if (WhyKind(kind) || WhyKey(Key(r)))
            {
                foreach (var b in Rows(r["because"]))
                    if (Exists(b["factor"])) return true;
                return false;
            }
            var a=Obj(r["actor"]); var t=Obj(r["target"]);
            string actor=(string)a?["type"], target=(string)t?["type"];
            if (kind=="finance" || kind=="produce" || kind=="default")
                return actor=="building" && Exists(a["id"]) || target=="building" && Exists(t["id"]);
            return (kind=="ration" || kind=="price") && actor=="state" && (target=="good" || target=="service")
                || kind=="pop" && actor=="state" || kind=="bank" && (actor=="nation" || actor=="bank");
        }
        void Log(JObject view,string filter)
        {
            var all=Reasons();
            var rows=filter!="" && filter!="alerts"?Reasons(new[]{filter}):all;
            var seen=new HashSet<string>();
            var kinds=new List<string>();
            foreach (var r in all) { string k=(string)r["kind"]; if (seen.Add(k)) kinds.Add(k); }
            if (!ReferenceEquals(rows,all))
                foreach (var r in rows) { string k=(string)r["kind"]; if (seen.Add(k)) kinds.Add(k); }
            kinds.Sort(StringComparer.Ordinal);
            var kindArray=new JArray();
            var wordArray=new JArray();
            for (int i=0;i<kinds.Count;i++) kindArray.Add(kinds[i]);
            for (int i=0;i<kinds.Count;i++) wordArray.Add(Word(kinds[i]));
            view["kinds"]=kindArray;
            view["words"]=wordArray;
            view["startYear"]=start;
            var records=new JArray();
            if (filter!="alerts")
            {
                foreach (var r in Rows(rows))
                {
                    string kind=(string)r["kind"];
                    if (kind=="ai" && (string)Actor(r)=="unclaimed") continue;
                    var text=ProgressText.Format(world,r);
                    records.Add(new JObject { ["week"]=r["week"],["kind"]=kind,["act"]=r["act"],["icon"]=text["icon"],["text"]=text["text"],
                        ["tone"]=text["tone"],["ref"]=WalksBack(r)?Reference(r):null,["src"]="reason",["order"]=(int)r["week"]*100000+(int)r["i"],
                        ["mine"]=Mine(Actor(r)),["word"]=Word(kind) });
                }
            }
            view["records"]=records;
        }
    }
}
```