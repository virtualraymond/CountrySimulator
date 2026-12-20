# ProgressViewsJournal.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ProgressViewsJournal.cs`
- JavaScript reference: `ui/screens/paths.js`
- Model: claude-opus-5-5 (high effort); 7292 tokens in, 28359 out, about $0.60
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

Note: the JavaScript supplied (`ui/screens/paths.js`, the National paths screen) does not cover `Gazette` at all. The existing C# was therefore treated as the behavioural reference. Every change below keeps its observable order exactly: Reasons/Rows calls, casts, Actor/Mine calls, Format/Why/WhyTrail calls, grouping semantics, stable sort results and the point at which an exception would surface.

1. **Changes**
- **Hot-path restructuring / data layout: per-record memo arrays.** Each record's `kind`, `act`, key and actor are now cached in arrays indexed by sorted position, and each is computed at its original first-use point. The old code recomputed `Key` (two JToken lookups, two casts and a concat) up to 3–4 times per record, and `Actor` (Obj, two lookups and a switch) up to 4 times. Est. 2–4× on the record-filtering part (unmeasured).
- **Algorithmic: five section scans collapsed to one string pass.** `kind` is cast once, during the money pass, in the same order as before. It is mapped to an int section id. The other four sections then scan an `int[]` instead of re-casting `kind` and doing `string[].Contains` on every record. Est. 3–5× on section filtering (unmeasured).
- **Allocations: keep predicates and rival filter.** These used to allocate a fresh `new[]{...}` per record per call and search it linearly. They now use `switch` on strings, which removes about one array allocation per record per section. Est. 1.5–3× on predicate cost and much less GC (unmeasured).
- **Allocations / algorithmic: grouping.** LINQ `GroupBy`/`Last`/`First`/`Count` (with `Count()` called twice), plus the `Reverse().GroupBy().Take(3).Reverse()` chain, are replaced by one reusable `Dictionary` with index lists. A three-slot scan handles the rival selection. The comparers are unchanged (`EqualityComparer<string>/<JToken>.Default`, a separate null-key slot like `Lookup`). Est. 1.5–2× on grouping (unmeasured).
- **Algorithmic: crises and crisis-name lookup.** The `Where` / `Any` / `FirstOrDefault` passes over all records, each recomputing keys, are fused into one loop using memoised keys. Est. 3× on that tail (unmeasured).
- **Allocations: sorting.** `OrderBy(...).ThenBy(...)` and the per-section `OrderBy` are replaced by `Array.Sort` with an index tiebreak. For sections this is a packed `long` key (week<<32 | index). The comparison is a total order, so the result equals the stable LINQ order. Keys are computed at the same points: week first, then all `i` values. Est. 1.3–2× on sorting (unmeasured).
- **Overall:** the parts above are a large constant-factor gain on the C#-side bookkeeping, est. 3–6× (unmeasured). Total time is still bounded by the external `Reasons`/`Rows`/`ProgressText.Format`/`WhyTrail` calls, which are unchanged in count and order.

2. **Risks**
- Memoising `Actor`/`act`/`Key` assumes `Obj`/`Actor` are deterministic and that `ProgressText.Format`, `Mine` and `Exists` do not mutate record JObjects. The original re-read these values each time. `Mine` itself is not cached and is still called at exactly the original points.
- The new private nested type `GazetteRecordOrder` and static helpers (`GazetteSection` etc.) could clash by name with members in other partial files of `ProgressViews`. Rename them if the compiler reports a clash.
- No behaviour change is otherwise expected. A behavioural JS reference for `Gazette` was not provided, so the C# is treated as the spec.

3.
```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ProgressViews
    {
        static string Key(JObject r)=>(string)r["kind"]+"."+(string)r["act"];
        static string Reference(JObject r)=>Exists(r["i"])?$"reason:{r["week"]}:{r["i"]}":null;
        static JToken Actor(JObject r)
        {
            var actor=Obj(r["actor"]);
            return actor?[(string)actor["type"] switch {
                "nation" => "id", "bank" => "id", "owners" => "id", "central" => "id", "trader" => "id", _ => "nation"
            }];
        }

        static readonly string[] GazetteGroups={"bank bond central fx lend","invest default","trade","law politics event diplo research ai","harvest"};

        sealed class GazetteRecordOrder : IComparer<int>
        {
            readonly int[] weeks, idx;
            public GazetteRecordOrder(int[] weeks,int[] idx){ this.weeks=weeks; this.idx=idx; }
            public int Compare(int a,int b)
            {
                int c=weeks[a].CompareTo(weeks[b]);
                if (c!=0) return c;
                c=idx[a].CompareTo(idx[b]);
                if (c!=0) return c;
                return a.CompareTo(b);
            }
        }

        static int GazetteSection(string kind)
        {
            switch (kind)
            {
                case "bank": case "bond": case "central": case "fx": case "lend": return 0;
                case "invest": case "default": return 1;
                case "trade": return 2;
                case "law": case "politics": case "event": case "diplo": case "research": case "ai": return 3;
                case "harvest": return 4;
                default: return -1;
            }
        }

        static bool GazetteIndustryAct(string a)
        {
            switch (a)
            {
                case "build": case "finish": case "abandon": case "foreclose": case "bankrupt": case "sold": case "scrap": case "downsize": return true;
                default: return false;
            }
        }

        static bool GazetteTradeAct(string a)
        {
            switch (a)
            {
                case "route": case "blocked": case "drop": return true;
                default: return false;
            }
        }

        static bool GazetteWeatherAct(string a)
        {
            switch (a)
            {
                case "regime": case "blight": case "flood": case "drought": case "frost": return true;
                default: return false;
            }
        }

        static bool GazetteRivalKind(string k)
        {
            switch (k)
            {
                case "invest": case "central": case "bond": case "law": case "ai": case "diplo": case "trade": return true;
                default: return false;
            }
        }

        static bool GazetteCrisisKey(string k)
        {
            switch (k)
            {
                case "bank.panic": case "bank.fail": case "bank.crisis": case "bond.default": case "bond.partial_default": return true;
                default: return false;
            }
        }

        JObject Gazette(string id)
        {
            if (!int.TryParse(id,out int target) || target==0) target=new GameDate(week,start).Month==0 && year>start ? year-1 : year;
            int from=(target-start)*52;

            // Collect (same lazy group order as SelectMany + Where).
            var found=new List<JObject>();
            var foundWeeks=new List<int>();
            for (int gi=0;gi<GazetteGroups.Length;gi++)
            {
                foreach (var r in Rows(Reasons(GazetteGroups[gi].Split(' '),from)))
                {
                    int w=(int)r["week"];
                    if (w>=from && w<from+52) { found.Add(r); foundWeeks.Add(w); }
                }
            }

            // Stable sort by week, then i (index tiebreak == LINQ stable order).
            int n=found.Count;
            var rec=new JObject[n];
            var wk=new int[n];
            if (n>0)
            {
                var fw=foundWeeks.ToArray();
                var iKeys=new int[n];
                for (int k=0;k<n;k++) iKeys[k]=(int?)found[k]["i"]??0;
                var order=new int[n];
                for (int k=0;k<n;k++) order[k]=k;
                Array.Sort(order,new GazetteRecordOrder(fw,iKeys));
                for (int k=0;k<n;k++) { int o=order[k]; rec[k]=found[o]; wk[k]=fw[o]; }
            }

            // Per-record memo (computed at first use, same points as the original).
            var kinds=new string[n];
            var sec=new int[n];
            var acts=new string[n];
            var actDone=new bool[n];
            var keys=new string[n];
            var actors=new JToken[n];
            var actorDone=new bool[n];

            string ActOf(int k)
            {
                if (!actDone[k]) { acts[k]=(string)rec[k]["act"]; actDone[k]=true; }
                return acts[k];
            }
            string KeyOf(int k)=>keys[k]??(keys[k]=kinds[k]+"."+ActOf(k));
            JToken ActorOf(int k)
            {
                if (!actorDone[k]) { actors[k]=Actor(rec[k]); actorDone[k]=true; }
                return actors[k];
            }
            bool Owned(int k)
            {
                var a=ActorOf(k);
                return !Exists(a) || Mine(a);
            }
            bool KeepFor(int s,int k)
            {
                switch (s)
                {
                    case 0: return KeyOf(k)!="lend.loan";
                    case 1: return GazetteIndustryAct(ActOf(k));
                    case 2: return GazetteTradeAct(ActOf(k));
                    case 3: return true;
                    default: return GazetteWeatherAct(ActOf(k));
                }
            }

            var sections=new JArray();
            var items=new List<JObject>();
            var itemWeeks=new List<int>();

            void Append(string code,string title,string icon)
            {
                var arr=new JArray();
                int c=items.Count;
                if (c>1)
                {
                    var sortKeys=new long[c];
                    var sorted=new JObject[c];
                    for (int j=0;j<c;j++) { sortKeys[j]=((long)itemWeeks[j]<<32)|(long)(uint)j; sorted[j]=items[j]; }
                    Array.Sort(sortKeys,sorted);
                    for (int j=0;j<c;j++) arr.Add(sorted[j]);
                }
                else if (c==1) arr.Add(items[0]);
                sections.Add(new JObject { ["id"]=code,["title"]=title,["icon"]=icon,["items"]=arr });
            }
            JObject Item(JObject r,string key,int count)
            {
                var text=ProgressText.Format(world,r);
                return new JObject { ["key"]=key,["icon"]=text["icon"],["tone"]=text["tone"],
                    ["text"]=(string)text["text"]+(count>2?$" (and {count-1} more like it)":""),
                    ["count"]=count,["week"]=r["week"],["ref"]=Reference(r) };
            }

            var groupIndex=new Dictionary<string,int>();
            var gKey=new List<string>();
            var gFirst=new List<int>();
            var gLast=new List<int>();
            var gCount=new List<int>();

            void Admit(int k)
            {
                string key=KeyOf(k);
                if (groupIndex.TryGetValue(key,out int g)) { gLast[g]=k; gCount[g]++; }
                else
                {
                    groupIndex.Add(key,gKey.Count);
                    gKey.Add(key); gFirst.Add(k); gLast.Add(k); gCount.Add(1);
                }
            }
            void Emit(string code,string title,string icon)
            {
                items.Clear(); itemWeeks.Clear();
                for (int g=0;g<gKey.Count;g++)
                {
                    int last=gLast[g], cnt=gCount[g];
                    items.Add(Item(rec[last],gKey[g],cnt)); itemWeeks.Add(wk[last]);
                    if (cnt==2)
                    {
                        int first=gFirst[g];
                        items.Add(Item(rec[first],gKey[g]+".0",1)); itemWeeks.Add(wk[first]);
                    }
                }
                Append(code,title,icon);
                groupIndex.Clear(); gKey.Clear(); gFirst.Clear(); gLast.Clear(); gCount.Clear();
            }

            // Money pass: also casts kind for every record, in order.
            for (int k=0;k<n;k++)
            {
                string kind=(string)rec[k]["kind"];
                kinds[k]=kind;
                int s=GazetteSection(kind);
                sec[k]=s;
                if (s==0 && KeepFor(0,k) && Owned(k)) Admit(k);
            }
            Emit("money","Money and banks","bank");

            for (int k=0;k<n;k++) if (sec[k]==1 && KeepFor(1,k) && Owned(k)) Admit(k);
            Emit("industry","Building and industry","crane");

            for (int k=0;k<n;k++) if (sec[k]==2 && KeepFor(2,k) && Owned(k)) Admit(k);
            Emit("trade","Trade","trade");

            for (int k=0;k<n;k++) if (sec[k]==3 && KeepFor(3,k) && Owned(k)) Admit(k);
            Emit("politics","Politics and events","laws");

            for (int k=0;k<n;k++) if (sec[k]==4 && KeepFor(4,k) && Owned(k)) Admit(k);
            Emit("weather","Weather and harvests","grain");

            // Rivals: group by actor (EqualityComparer<JToken>.Default, null key kept separate like Lookup).
            var rgIndex=new Dictionary<JToken,int>();
            int nullGroup=-1;
            var rgKey=new List<JToken>();
            var rgMembers=new List<List<int>>();
            for (int k=0;k<n;k++)
            {
                var who=ActorOf(k);
                string kind=kinds[k];
                if (Exists(who) && !Mine(who) && (string)who!="unclaimed" &&
                    GazetteRivalKind(kind) &&
                    (kind!="invest" || ActOf(k)=="build") && (kind!="trade" || ActOf(k)=="route"))
                {
                    var actorKey=ActorOf(k);
                    int g;
                    if (ReferenceEquals(actorKey,null))
                    {
                        if (nullGroup<0) { nullGroup=rgKey.Count; rgKey.Add(null); rgMembers.Add(new List<int>()); }
                        g=nullGroup;
                    }
                    else if (!rgIndex.TryGetValue(actorKey,out g))
                    {
                        g=rgKey.Count;
                        rgIndex.Add(actorKey,g);
                        rgKey.Add(actorKey);
                        rgMembers.Add(new List<int>());
                    }
                    rgMembers[g].Add(k);
                }
            }
            items.Clear(); itemWeeks.Clear();
            var selRec=new int[3];
            var selKey=new string[3];
            for (int g=0;g<rgKey.Count;g++)
            {
                JToken groupKey=rgKey[g];
                var mem=rgMembers[g];
                // Browser keeps the last three distinct actions, newest record for each.
                int sel=0;
                for (int m=mem.Count-1;m>=0;m--)
                {
                    int k=mem[m];
                    string key=KeyOf(k);
                    if (sel<3)
                    {
                        bool seen=false;
                        for (int j=0;j<sel;j++) if (selKey[j]==key) { seen=true; break; }
                        if (!seen) { selKey[sel]=key; selRec[sel]=k; sel++; }
                    }
                }
                for (int j=sel-1;j>=0;j--)
                {
                    int k=selRec[j];
                    var r=rec[k];
                    string index=(string)r["i"]??"undefined";
                    var row=Item(r,$"{groupKey}.{r["week"]}.{index}",1);
                    row.Remove("count");
                    row["nation"]=groupKey;
                    string why=ProgressText.Why(r["because"]);
                    if (!string.IsNullOrEmpty(why)) row["text"]=(string)row["text"]+" (because: "+why+")";
                    items.Add(row); itemWeeks.Add(wk[k]);
                }
            }
            Append("rivals","Rivals' big moves","flag");

            // Crises (single pass; also finds bank.crisis / first bank.panic).
            var crises=new JArray();
            bool anyCrisis=false;
            int firstPanic=-1;
            for (int k=0;k<n;k++)
            {
                string key=KeyOf(k);
                if (GazetteCrisisKey(key))
                {
                    var r=rec[k];
                    crises.Add(new JObject {
                        ["week"]=r["week"],["ref"]=Reference(r),["text"]=ProgressText.Format(world,r)["text"],["rec"]=r
                    });
                    if (key=="bank.crisis") anyCrisis=true;
                    else if (firstPanic<0 && key=="bank.panic") firstPanic=k;
                }
            }
            foreach (var crisis in crises) if (Exists(crisis["ref"])) crisis["trail"]=WhyTrail((string)crisis["ref"]);
            string name=null;
            if (anyCrisis)
            {
                string who=firstPanic<0?"continental":ProgressText.Name(world,"nation",ActorOf(firstPanic));
                name=$"The {who} panic of {target}";
            }
            return new JObject { ["year"]=target,["sections"]=sections,["crises"]=crises,["crisisName"]=name };
        }
    }
}
```