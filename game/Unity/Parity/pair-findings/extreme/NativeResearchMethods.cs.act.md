# NativeResearchMethods.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeResearchMethods.cs`
- JavaScript reference: `core/research/automethods.js`
- Model: claude-opus-5-5 (high effort); 8485 tokens in, 16357 out, about $0.36
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

Ranked by expected gain, largest first. All speedups are estimates and unmeasured.

1. **Cache candidate rows per (building type, group) for one `Upgrade` call** (algorithmic complexity / caching). `Options` scanned and filtered the whole `methods` or `methodsteps` table, and sorted it, on every call. It was called once per group per building, and again inside `Reach` for every failing gate on each of up to 6 passes. Each list is now built once per call to `Upgrade`, by the original `Options` code, so the order is the same stable `OrderBy` order. Estimated **5–50×** on the upgrade pass, depending on table size.
2. **Precompute each candidate's rank alongside the cached rows** (data layout / avoid repeated parsing). `Rank` re-read and re-parsed `order`/`step` from the JSON on every comparison. It is now an int stored next to the row. Estimated **1.5–3×** on the remaining comparison work.
3. **Remember `Open(n,row)` results for each building's `Unlock` run** (caching). `Open` repeats `tables["techs"].IndexOf` for every needed tech, plus the principle and flag lookups. The same rows were re-checked across the attempt loop and every `Reach` pass. The cache is a reference-keyed dictionary, cleared for each building. Estimated **1.5–4×** on the `Reach` and choice loops.
4. **Turn `learned` into a hash set once per `Upgrade` call** (hash lookup). This replaces a linear `string[].Contains` for every needed tech of every candidate row. Estimated **1.1–2×** on the "something new in this group" test, more when many techs are learned at once.
5. **Track already-added ids in a `HashSet<string>`** (hash lookup). This replaces `ids.Values<string>().Contains(id)`, which converted and scanned the whole array for each attempt. Estimated **1.1–1.5×** for buildings with many options.
6. **Remove LINQ, closures, iterators and temporary arrays on the hot path** (allocations). This covers the `Skip`/`Select`/`ToArray` group list, the `Failures(...).ToArray()` array on every `Reach` pass, `Where`/`OrderByDescending`, and `FirstOrDefault` lambdas. The working lists are now reused, and the descending order uses a stable insertion sort, so ties stay in the same order. Estimated **1.1–1.3×**, plus much less garbage-collector pressure in Unity.
7. **Minor hoisting** (hot path):
   - `Scalar.Integer(gate["min"])` is read once per gate. The value was already read for that gate by the failure check.
   - The state's river flag is computed lazily, once per building, so it is still read only when a river row is actually tested.
   - The final `Id(parts)` is computed once instead of twice.
   
   Estimated **<1.1×**.

The original private helpers (`Row`, `Rank`, `Id`, `Options`, `Open`, `Failures`, `Reach` and the 4-argument `Unlock`) are kept with the same signatures and behaviour, in case other partial-class files call them.

## 2. Risks

- **Change 1:** assumes the `methods`/`methodsteps` rows (their `building`, `group` and rank fields) are not changed by `NativeFirms.SwitchNow` or `NativeInvestment.UpgradeOnUnlock` during one `Upgrade` call. They are static game data, and the cache lives for only one call.
- **Change 3:** assumes `Open`'s inputs (`known`, `principles`, the row data) are not changed by `NativeMethodGates.MixLock` while one building is processed. `MixLock` is a legality check, and the cache is reset for every building.
- **Changes 2, 4, 5, 6 and 7:** none. These give identical results, the same evaluation order and the same exception points, including null `learned` and null ids.

## 3. Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeResearch
    {
        JObject Row(string g, string id) => tables.Find(g=="technique"?"methods":"methodsteps",id);
        int Rank(string g, JObject row) => Scalar.OptionalInteger(row?[g=="technique"?"order":"step"]) ?? 0;
        string Id(JObject parts)
        {
            string id=Scalar.Text(parts["technique"]);
            int k=0;
            foreach (var p in parts.Properties())
            {
                if (k++<2) continue;
                string v=Scalar.Text(p.Value);
                if (Rank(p.Name,Row(p.Name,v))>0) id+="+"+Scalar.Text(p.Value);
            }
            return id;
        }
        IEnumerable<JObject> Options(string type, string g)
        {
            if (g=="technique") return tables.Rows("methods").Where(x=>Scalar.Text(x["building"])==type);
            return tables.Rows("methodsteps").Where(x=>Scalar.Text(x["building"])==type && Scalar.Text(x["group"])==g).OrderBy(x=>Rank(g,x));
        }
        bool Open(int n, JObject row)
        {
            if (Scalar.OptionalFlag(row["openTech"])==true) return false;
            if (row["principle"] is JObject rule && (Scalar.OptionalInteger(principles[n]?[Scalar.Text(rule["group"])]) ?? 0)<Scalar.Integer(rule["level"])) return false;
            return Scalar.OptionalFlag(row["start"])==true || !(row["needs"] is JArray needs) ||
                needs.All(t=>tables["techs"].IndexOf(Scalar.Text(t)) is int i && i>=0 && known[n*nt+i]==1);
        }
        IEnumerable<JToken> Failures(JObject parts)
        {
            foreach (var part in parts.Properties().Skip(1))
                if (Row(part.Name,Scalar.Text(part.Value))?["gates"] is JArray gates)
                    foreach (var gate in gates)
                    {
                        string g=Scalar.Text(gate["group"]);
                        if (Rank(g,Row(g,Scalar.Text(parts[g])))<Scalar.Integer(gate["min"])) yield return gate;
                    }
        }
        void Reach(int n, int s, JObject parts, string group)
        {
            for (int i=0; i<6; i++)
            {
                var bad=Failures(parts).ToArray();
                if (bad.Length==0) return;
                foreach (var gate in bad)
                {
                    string g=Scalar.Text(gate["group"]);
                    if (g==group) continue;
                    var up=Options(Scalar.Text(parts["type"]),g).FirstOrDefault(x=>Rank(g,x)>=Scalar.Integer(gate["min"]) &&
                        Open(n,x) && (Scalar.OptionalFlag(x["river"])!=true || Scalar.OptionalFlag(tables["states"][s]["river"])==true));
                    if (up!=null) parts[g]=up["id"];
                }
            }
        }
        JArray Unlock(int n,JToken bd,string[] learned,bool auto)
        {
            return UnlockFast(n,bd,new AutoMethodsCache(learned),auto);
        }

        // ---- fast path (per-Upgrade caches) ----

        struct AutoMethodsRankedRow
        {
            public readonly JObject Row;
            public readonly int Rank;
            public AutoMethodsRankedRow(JObject row, int rank) { Row=row; Rank=rank; }
        }

        sealed class AutoMethodsRowRef : IEqualityComparer<JObject>
        {
            public static readonly AutoMethodsRowRef Instance=new AutoMethodsRowRef();
            public bool Equals(JObject a, JObject b) => ReferenceEquals(a,b);
            public int GetHashCode(JObject o) => RuntimeHelpers.GetHashCode(o);
        }

        sealed class AutoMethodsCache
        {
            public readonly HashSet<string> Learned;
            public readonly Dictionary<(string,string),AutoMethodsRankedRow[]> OptionsMap=new Dictionary<(string,string),AutoMethodsRankedRow[]>();
            public readonly Dictionary<JObject,bool> OpenMemo=new Dictionary<JObject,bool>(AutoMethodsRowRef.Instance);
            public readonly List<JToken> Bad=new List<JToken>();
            public readonly List<AutoMethodsRankedRow> Above=new List<AutoMethodsRankedRow>();
            public readonly List<AutoMethodsRankedRow> Choices=new List<AutoMethodsRankedRow>();
            public readonly List<string> Groups=new List<string>();
            public readonly HashSet<string> Seen=new HashSet<string>();
            public bool RiverKnown, River;
            public AutoMethodsCache(string[] learned)
            {
                Learned=learned==null ? null : new HashSet<string>(learned);
            }
            public void BeginBuilding()
            {
                OpenMemo.Clear();
                Seen.Clear();
                RiverKnown=false;
                River=false;
            }
        }

        AutoMethodsRankedRow[] CachedOptions(AutoMethodsCache c, string type, string g)
        {
            var key=(type,g);
            if (!c.OptionsMap.TryGetValue(key,out var arr))
            {
                var list=new List<AutoMethodsRankedRow>();
                foreach (var x in Options(type,g)) list.Add(new AutoMethodsRankedRow(x,Rank(g,x)));
                arr=list.ToArray();
                c.OptionsMap[key]=arr;
            }
            return arr;
        }

        bool OpenCached(AutoMethodsCache c, int n, JObject row)
        {
            if (c.OpenMemo.TryGetValue(row,out bool v)) return v;
            v=Open(n,row);
            c.OpenMemo[row]=v;
            return v;
        }

        bool StateRiverCached(AutoMethodsCache c, int s)
        {
            if (!c.RiverKnown)
            {
                c.River=Scalar.OptionalFlag(tables["states"][s]["river"])==true;
                c.RiverKnown=true;
            }
            return c.River;
        }

        void CollectFailures(JObject parts, List<JToken> into)
        {
            int k=0;
            foreach (var part in parts.Properties())
            {
                if (k++==0) continue;
                if (Row(part.Name,Scalar.Text(part.Value))?["gates"] is JArray gates)
                    foreach (var gate in gates)
                    {
                        string g=Scalar.Text(gate["group"]);
                        if (Rank(g,Row(g,Scalar.Text(parts[g])))<Scalar.Integer(gate["min"])) into.Add(gate);
                    }
            }
        }

        void ReachFast(int n, int s, JObject parts, string group, AutoMethodsCache c)
        {
            var bad=c.Bad;
            for (int i=0; i<6; i++)
            {
                bad.Clear();
                CollectFailures(parts,bad);
                if (bad.Count==0) return;
                for (int k=0; k<bad.Count; k++)
                {
                    var gate=bad[k];
                    string g=Scalar.Text(gate["group"]);
                    if (g==group) continue;
                    var opts=CachedOptions(c,Scalar.Text(parts["type"]),g);
                    if (opts.Length==0) continue;
                    int min=Scalar.Integer(gate["min"]);
                    JObject up=null;
                    for (int o=0; o<opts.Length; o++)
                    {
                        var x=opts[o];
                        if (x.Rank>=min && OpenCached(c,n,x.Row) &&
                            (Scalar.OptionalFlag(x.Row["river"])!=true || StateRiverCached(c,s)))
                        { up=x.Row; break; }
                    }
                    if (up!=null) parts[g]=up["id"];
                }
            }
            bad.Clear();
        }

        bool AnyNeedLearned(AutoMethodsCache c, List<AutoMethodsRankedRow> above)
        {
            for (int a=0; a<above.Count; a++)
            {
                if (above[a].Row["needs"] is JArray needs)
                    foreach (var t in needs)
                        if (c.Learned.Contains(Scalar.Text(t))) return true;
            }
            return false;
        }

        JArray UnlockFast(int n, JToken bd, AutoMethodsCache c, bool auto)
        {
            var ids=new JArray();
            var parts=NativeMethodGates.Parts(tables,Scalar.Text(bd["method"]));
            if (parts==null) return ids;
            c.BeginBuilding();
            string current=Id(parts);
            int s=Scalar.Integer(bd["state"]);
            var groups=c.Groups;
            groups.Clear();
            {
                int k=0;
                foreach (var p in parts.Properties())
                    if (k++>0) groups.Add(p.Name);
            }
            var above=c.Above;
            var choicesBuf=c.Choices;
            var seen=c.Seen;
            for (int gi=0; gi<groups.Count; gi++)
            {
                string g=groups[gi];
                int rank=Rank(g,Row(g,Scalar.Text(parts[g])));
                var opts=CachedOptions(c,Scalar.Text(parts["type"]),g);
                above.Clear();
                for (int o=0; o<opts.Length; o++)
                    if (opts[o].Rank>rank) above.Add(opts[o]);
                if (!AnyNeedLearned(c,above)) continue;
                if (auto)
                {
                    choicesBuf.Clear();
                    for (int a=0; a<above.Count; a++)
                        if (OpenCached(c,n,above[a].Row)) choicesBuf.Add(above[a]);
                    // stable descending sort by rank (matches OrderByDescending)
                    for (int a=1; a<choicesBuf.Count; a++)
                    {
                        var item=choicesBuf[a];
                        int b=a-1;
                        while (b>=0 && choicesBuf[b].Rank<item.Rank) { choicesBuf[b+1]=choicesBuf[b]; b--; }
                        choicesBuf[b+1]=item;
                    }
                    for (int a=0; a<choicesBuf.Count; a++)
                    {
                        var choice=choicesBuf[a].Row;
                        var attempt=(JObject)parts.DeepClone();
                        attempt[g]=choice["id"];
                        ReachFast(n,s,attempt,g,c);
                        string id=Id(attempt);
                        if (NativeMethodGates.MixLock(w,tables,n,id,s)!=null) continue;
                        parts=attempt;
                        break;
                    }
                }
                else
                {
                    for (int a=0; a<above.Count; a++)
                    {
                        var choice=above[a].Row;
                        if (!OpenCached(c,n,choice)) continue;
                        var attempt=(JObject)parts.DeepClone();
                        attempt[g]=choice["id"];
                        ReachFast(n,s,attempt,g,c);
                        string id=Id(attempt);
                        if (NativeMethodGates.MixLock(w,tables,n,id,s)!=null) continue;
                        if (id!=current && seen.Add(id)) ids.Add(id);
                    }
                }
            }
            above.Clear();
            choicesBuf.Clear();
            if (auto)
            {
                string finalId=Id(parts);
                if (finalId!=current) ids.Add(finalId);
            }
            return ids;
        }

        void Upgrade(int n,string[] learned)
        {
            var buildings=(JArray)state["buildings"];
            bool Eligible(JToken bd) => owners[Scalar.Integer(bd["state"])]==n && Scalar.OptionalFlag(bd["closed"])!=true && Scalar.OptionalFlag(bd["plot"])!=true;
            var cache=new AutoMethodsCache(learned);
            if (Value("research","autoPM",n)>0)
            {
                var busy=new HashSet<int>();
                foreach (var site in state["sites"] as JArray ?? new JArray())
                    if (site["retool"] is JObject retool && Scalar.OptionalFlag(site["done"])!=true && Scalar.OptionalFlag(site["abandoned"])!=true)
                        busy.Add(Scalar.Integer(retool["b"]));
                int count=0;
                for (int b=0; b<buildings.Count; b++)
                {
                    var bd=buildings[b];
                    if (!Eligible(bd) || Scalar.OptionalFlag(bd["bankHeld"])==true || busy.Contains(b)) continue;
                    var ids=UnlockFast(n,bd,cache,true);
                    if (ids.Count==0) continue;
                    bd["playerMethod"]=true;
                    NativeFirms.SwitchNow(w,reasons,scratch,b,Scalar.Text(ids[0]));
                    reasons.Add(new JObject { ["week"]=Week, ["kind"]="invest", ["actor"]=new JObject { ["type"]="nation",
                        ["id"]=Nation(n) }, ["act"]="retool", ["target"]=new JObject { ["type"]="building",
                        ["id"]=Scalar.Text(bd["type"]) }, ["where"]=new JObject { ["state"]=Scalar.Integer(bd["state"]) },
                        ["amount"]=0, ["because"]=new JArray { new JObject { ["factor"]="auto_methods", ["value"]=1 } } });
                    count++;
                }
                if (count>0) Alert(new JObject { ["kind"]="methods-auto", ["nation"]=Nation(n), ["count"]=count,
                    ["techs"]=new JArray(learned) });
            }
            for (int b=0; b<buildings.Count; b++)
            {
                var bd=buildings[b];
                if (!Eligible(bd) || Scalar.OptionalFlag(bd["playerMethod"])==true) continue;
                var ids=UnlockFast(n,bd,cache,false);
                if (ids.Count>0) NativeInvestment.UpgradeOnUnlock(w,reasons,scratch,n,b,ids,"tech_unlock");
            }
        }
    }
}
```