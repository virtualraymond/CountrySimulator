# ResearchViews.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ResearchViews.cs`
- JavaScript reference: `ui/screens/techtree.js`
- Model: claude-opus-5-5 (high effort); 31023 tokens in, 23967 out, about $0.60
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked by expected gain. None of these figures were measured.

1. **Hot path: patents and sells columns.** In `Read`, the tech × nation loop called `Number(state["nations"]["patents"], m, 1)` and `Number(r["sells"], m, 1)` for every rival that knows a tech. Each call re-decoded a whole column through `w.Column`. Now the column is decoded once, on first use, and each nation's value is cached. Cost drops from O(T·N) column decodes to at most 1. Estimated 5–50× on that loop (unmeasured).
2. **Algorithmic: method-step upgrade search.** `tables.Rows("methodsteps").Where(..).OrderBy(..).FirstOrDefault()` ran a full scan and sort for every failing gate in every pass of every `Profit` call. It is replaced by a lazily built index keyed by (building, group). A linear min-scan keeps the stable `OrderBy` tie-break (first row in table order). Estimated 3–20× on gate fixing (unmeasured).
3. **Caching: fertility column in `Profit`.** `w.Column<double>(fertility)` decoded the full column on every `Profit` call that applies yield. It is now resolved and decoded once per `Economy` call. Estimated 2–10× per yield recipe (unmeasured).
4. **Caching: baseline profit.** The building's current-technique profit was recomputed for every method row of that building type. It is now memoised per building object, using reference equality. `methods.Parts(bd["method"])` is memoised the same way. Cuts `Profit` calls by about half. Estimated ~2× on `Economy` (unmeasured).
5. **Allocations: tech and nation ids.** `(string)techs[i]["id"]` and `(string)nations[m]["id"]` were evaluated many times per tech and per rival. They are now memoised lazily into arrays. Out-of-range indexes fall through to the original lookup, so exceptions are unchanged. Estimated 1.3–2× on the row loop (unmeasured).
6. **Allocations: LINQ in `Profit` and `alsoNeeds`.**
   - The `Skip(1)` LINQ call is replaced by a counter.
   - The per-pass `bad` list is now reused.
   - `?? new JArray()` for missing gates is replaced by an `is` check.
   - The `alsoNeeds` filter now calls `IndexOf` once per tech instead of twice, and uses a plain list instead of LINQ.

   Estimated 1.1–1.3× (unmeasured).
7. **Allocations: per-tech `needs` handling.** The `Select/Where/ToArray` chain and the `needs`/`missing` LINQ are replaced by a reused `List<int>` and plain loops. The `JArray`s are still built at the same initializer positions from `IEnumerable` content, so the JSON tokens are identical. Estimated ~1.1× (unmeasured).
8. **Hoisting.** `w.Data["techUnlocks"]`, `Knows(n, i)` per tech, and `(string)bd["type"]` are now evaluated once per scope. Minor gain.

## Risks

- **Purity assumption.** Changes 1, 3 and 4 assume that `w.Column`, `NativeWorld.NumberAt`, `methods.Parts`, `recipes.Find` and `tables.Find` have no side effects and do not change state during one `Read`. Nothing in this file mutates state.
- **Exception order.** Where an original call could throw, the throw still happens at the same first point of use, because values are cached only after they succeed.
- **Left out on purpose.** `techs.IndexOf` is not replaced by a local dictionary, because its matching rules live in another file. `Catalog`'s file reads are not cached, because the file contents could change between calls.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using System.IO;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class ResearchViews
    {
        static readonly string[] Colours = { "#c9a27a", "#8fb0cc", "#b994e0", "#8fae5a", "#e09a55", "#6fb6de", "#d8b45a", "#c8735a" };

        readonly string directory;
        readonly Dictionary<int,HashSet<string>> seen = new Dictionary<int,HashSet<string>>();
        readonly Dictionary<int,List<string>> history = new Dictionary<int,List<string>>();
        public ResearchViews(string directory) { this.directory=directory; }

        sealed class RefComparer : IEqualityComparer<JToken>
        {
            public static readonly RefComparer Instance = new RefComparer();
            public bool Equals(JToken a, JToken b) => ReferenceEquals(a, b);
            public int GetHashCode(JToken t) => RuntimeHelpers.GetHashCode(t);
        }

        sealed class Deferred<T>
        {
            readonly Func<T> make; T value; bool ready;
            public Deferred(Func<T> make) { this.make = make; }
            public T Value { get { if (!ready) { value = make(); ready = true; } return value; } }
        }
        static Deferred<T> Defer<T>(Func<T> make) => new Deferred<T>(make);

        JObject Catalog(NativeWorld w)
        {
            string path=Path.Combine(directory,"aurelith.trees.json");
            if (!File.Exists(path)) return null;
            var source=GameTables.ReadJson(File.ReadAllText(Path.Combine(directory,"aurelith.runtime.json")));
            var catalog=new JObject();
            var rows=new JArray();
            foreach (var row in source["techs"]["rows"])
            {
                string id=(string)row["id"];
                catalog[id]=row;
                if ((string)row["tier"]=="retired") continue;
                var needs=row["needs"] as JArray ?? new JArray();
                var entry=new JObject { ["id"]=id, ["known"]=false, ["open"]=false, ["needs"]=needs, ["missing"]=needs,
                    ["items"]=w.Data["techUnlocks"][id], ["holders"]=new JArray(), ["rivals"]=new JArray() };
                int basis=Basis(row);
                if (basis!=0) entry["base"]=basis;
                rows.Add(entry);
            }
            return new JObject { ["catalog"]=catalog, ["trees"]=GameTables.ReadJson(File.ReadAllText(path)),
                ["techs"]=rows, ["queue"]=new JArray(), ["recent"]=new JArray(), ["limit"]=4, ["auto"]=false, ["methods"]=false };
        }
        static int Basis(JToken row) => (string)row["tier"] switch { "I" or "II" or "III"=>10000, "IV" or "V"=>12500, "VI"=>15000, _=>0 };

        // Price the same technique cards as the building desk, at full capacity and today's local wages.
        static Dictionary<string,JArray> Economy(NativeWorld w,int n,GameTables tables,byte[] known)
        {
            var result=new Dictionary<string,JArray>();
            if (!tables.Has("methods")) return result;
            var recipes=Recipes.Shared(tables);
            var methods=ProductionMethods.Shared(tables);
            var state=w.State;
            var owners=w.Column(state["states"]["nation"]);
            var prices=w.Column<double>(state["markets"]["price"]);
            var wages=w.Column<double>(state["labour"]["wage"]);
            var services=state["services"] is JObject svc && svc["price"] is JObject sp ? w.Column<double>(sp) : Array.Empty<double>();
            int ng=(int)state["dims"]["nGoods"], np=(int)w.Data["labourParams"]["nP"], generic=(int)w.Data["labourParams"]["generic"];
            var techTable=tables["techs"];
            int count=techTable.Count;
            var local=state["buildings"].Where(b=>(bool?)b["closed"]!=true && (bool?)b["plot"]!=true &&
                NativeWorld.IntegerAt(owners, (int)b["state"])==n).ToLookup(b=>(string)b["type"]);

            var bad=new List<JToken>();
            var upgrades=new Dictionary<(string,string),List<(int step,JToken row)>>();
            bool fertilityResolved=false;
            JObject fertilityColumn=null;
            double[] fertility=null;

            JToken Upgrade(string building,string group,int min)
            {
                var key=(building,group);
                if (!upgrades.TryGetValue(key,out var list))
                {
                    list=new List<(int,JToken)>();
                    foreach (var x in tables.Rows("methodsteps"))
                        if ((string)x["building"]==building && (string)x["group"]==group) list.Add(((int)x["step"],x));
                    upgrades[key]=list;
                }
                JToken best=null; int bestStep=0;
                for (int i=0; i<list.Count; i++)
                {
                    var (step,x)=list[i];
                    if (step>=min && (best==null || step<bestStep)) { best=x; bestStep=step; }
                }
                return best;
            }

            double Profit(JToken bd,JObject initial,string id)
            {
                int s=(int)bd["state"];
                var parts=(JObject)initial.DeepClone();
                parts["technique"]=id;
                for (int pass=0; pass<6; pass++)
                {
                    bad.Clear();
                    bool first=true;
                    foreach (var prop in parts.Properties())
                    {
                        if (first) { first=false; continue; }
                        var row=tables.Find(prop.Name=="technique"?"methods":"methodsteps",(string)prop.Value);
                        if (row?["gates"] is JArray gates)
                            foreach (var gate in gates)
                            {
                                string g=(string)gate["group"];
                                var choice=tables.Find(g=="technique"?"methods":"methodsteps",(string)parts[g]);
                                if (((int?)choice?[g=="technique"?"order":"step"] ?? 0)<(int)gate["min"]) bad.Add(gate);
                            }
                    }
                    if (bad.Count==0) break;
                    if (bad.Count>0)
                    {
                        string type=(string)bd["type"];
                        for (int bi=0; bi<bad.Count; bi++)
                        {
                            var gate=bad[bi];
                            string g=(string)gate["group"];
                            var up=Upgrade(type,g,(int)gate["min"]);
                            if (up!=null) parts[g]=up["id"];
                        }
                    }
                }
                string mix=id;
                foreach (var p in parts.Properties().Skip(2))
                    if ((int?)tables.Find("methodsteps",(string)p.Value)?["step"]>0) mix+="+"+(string)p.Value;
                var recipe=recipes.Find(mix) ?? recipes.Find(id);
                var location=tables["states"][s];
                double factor;
                if (!recipe.YieldApplies) factor=1;
                else
                {
                    if (!fertilityResolved) { fertilityColumn=state["states"]["fertility"] as JObject; fertilityResolved=true; }
                    if (fertilityColumn!=null)
                    {
                        if (fertility==null) fertility=w.Column<double>(fertilityColumn);
                        factor=fertility[s];
                    }
                    else factor=(double?)location["farmYield"] ?? (double?)location["fertility"] ?? 1;
                }
                double Price(Recipe.Flow flow)
                {
                    if (!flow.IsService) return prices[s*ng+flow.Index];
                    int i=s*(services.Length/owners.Length)+flow.Index;
                    return i>=0 && i<services.Length ? services[i] : 0;
                }
                double capacity=(double)bd["capacity"], revenue=0, cost=0, pay=0;
                foreach (var x in recipe.Outputs) revenue+=x.PerCapacity*capacity*factor*Price(x);
                foreach (var x in recipe.Inputs) cost+=x.PerCapacity*capacity*Price(x);
                foreach (var x in recipe.Staff) pay+=x.PerCapacity*capacity*wages[s*np+(x.Profession<0?generic:x.Profession)];
                return revenue-cost-pay;
            }

            var partsOf=new Dictionary<JToken,JObject>(RefComparer.Instance);
            var baseline=new Dictionary<JToken,double>(RefComparer.Instance);
            var missing=new List<string>();
            foreach (var row in tables.Rows("methods"))
            {
                if (!(row["needs"] is JArray needs) || needs.Count==0) continue;
                string id=(string)row["id"];
                int sites=0,better=0;
                double gain=0;
                foreach (var bd in local[(string)row["building"]])
                {
                    if (!partsOf.TryGetValue(bd,out var p)) { p=methods.Parts((string)bd["method"]); partsOf[bd]=p; }
                    if (p==null || (string)p["technique"]==id) continue;
                    sites++;
                    double after=Profit(bd,p,id);
                    if (!baseline.TryGetValue(bd,out double before))
                    {
                        before=Profit(bd,p,(string)p["technique"]);
                        baseline[bd]=before;
                    }
                    double delta=after-before;
                    if (delta>0) { better++; gain+=delta; }
                }
                if (sites==0) continue;
                foreach (string tech in needs)
                {
                    if (!result.TryGetValue(tech,out var items)) result[tech]=items=new JArray();
                    missing.Clear();
                    foreach (var t in needs.Values<string>())
                    {
                        if (t==tech) continue;
                        int ix=techTable.IndexOf(t);
                        if (ix<0 || known[n*count+ix]==0) missing.Add(t);
                    }
                    items.Add(new JObject { ["method"]=id, ["name"]=row["name"], ["building"]=row["building"], ["sites"]=sites,
                        ["better"]=better, ["gain"]=gain, ["canSwitch"]=better, ["alsoNeeds"]=new JArray(missing) });
                }
            }
            return result;
        }

        // Track discoveries only on visits to this desk. Queue edits come from the live inbox.
        public void Record(NativeWorld w, int n, JObject scratch, JArray reasons) { }

        public void Read(NativeWorld w, int n, string panel, JObject view)
        {
            if (panel != "research") return;
            var tables = NativeData.Tables(w.Data);
            var state = w.State;
            if (!(state["research"] is JObject r) || !tables.Has("techs"))
            {
                view["research"] = Catalog(w);
                return;
            }
            var techs = tables["techs"];
            var nations = tables["nations"];
            var known = w.Column<byte>(state["nations"]["tech"]);
            var q = w.Column<short>(r["queue"]);
            var cost = w.Column<double>(r["cost"]);
            var prog = w.Column<double>(r["prog"]);
            int techCount = techs.Count;
            bool Knows(int nation, int tech) => known[nation*techCount+tech] == 1;

            var techIds = new string[techCount];
            var techIdDone = new bool[techCount];
            string Id(int tech)
            {
                if ((uint)tech >= (uint)techCount) return (string)techs[tech]["id"];
                if (!techIdDone[tech]) { techIds[tech] = (string)techs[tech]["id"]; techIdDone[tech] = true; }
                return techIds[tech];
            }
            string[] nationIds = null; bool[] nationDone = null;
            string Nation(int i)
            {
                if (nationIds == null) { int c = nations.Count; nationIds = new string[c]; nationDone = new bool[c]; }
                if ((uint)i >= (uint)nationIds.Length) return (string)nations[i]["id"];
                if (!nationDone[i]) { nationIds[i] = (string)nations[i]["id"]; nationDone[i] = true; }
                return nationIds[i];
            }
            double Number(JToken column, int index, double fallback=0) => column is JObject
                ? NativeWorld.NumberAt(w.Column(column), index) : column is JArray list && index<list.Count ? (double?)list[index] ?? fallback : fallback;
            var pending = new HashSet<string>();
            foreach (var order in r["orders"] as JArray ?? new JArray())
                if ((int)order["nation"] == n) pending.Add(Id((int)order["tech"]));
            var queue = new JArray();
            for (int i=0; i<4; i++) if (q[4*n+i]>=0) queue.Add(Id(q[4*n+i]));
            string studying = q[4*n] >= 0 ? Id(q[4*n]) : null;
            bool auto = Number(r["auto"],n)!=0, methods = Number(r["autoPM"],n)!=0, submitted = false;
            foreach (var cmd in w.Inbox)
            {
                if ((string)cmd["nation"] != Nation(n) || (string)cmd["src"] == "ai") continue;
                var args = cmd["args"];
                switch ((string)cmd["kind"])
                {
                    case "researchQueue":
                        if (!(args?["ids"] is JArray ids)) continue;
                        queue = (JArray)ids.DeepClone();
                        break;
                    case "setResearchAuto": auto = (bool?)args?["on"] == true; break;
                    case "setAutoMethods": methods = (bool?)args?["on"] == true; break;
                    case "buyLicence": pending.Add((string)args?["tech"]); break;
                    default: continue;
                }
                submitted = true;
            }

            int year = new GameDate((int)state["week"],(int?)state["startYear"] ?? 1836).Year;
            var colours = new JArray(nations.Rows.Select((row,i)=>(string)row["colour"] ?? Colours[i%Colours.Length]));
            var par = Number(state["nations"]["par"],n,1);
            var rows = new JArray();
            var economy=Economy(w,n,tables,known);
            var now=new HashSet<string>();
            seen.TryGetValue(n,out var last);
            if (!history.TryGetValue(n,out var recent)) history[n]=recent=new List<string>();

            int nationCount = nations.Count;
            var patentsColumn = state["nations"]["patents"];
            var sellsColumn = r["sells"];
            var patentsData = Defer(() => w.Column(patentsColumn));
            var sellsData = Defer(() => w.Column(sellsColumn));
            var patents = new double[nationCount]; var patentsDone = new bool[nationCount];
            var sells = new double[nationCount]; var sellsDone = new bool[nationCount];
            double Patents(int m)
            {
                if (!patentsDone[m])
                {
                    patents[m] = patentsColumn is JObject ? NativeWorld.NumberAt(patentsData.Value, m)
                        : patentsColumn is JArray list && m<list.Count ? (double?)list[m] ?? 1 : 1;
                    patentsDone[m] = true;
                }
                return patents[m];
            }
            double Sells(int m)
            {
                if (!sellsDone[m])
                {
                    sells[m] = sellsColumn is JObject ? NativeWorld.NumberAt(sellsData.Value, m)
                        : sellsColumn is JArray list && m<list.Count ? (double?)list[m] ?? 1 : 1;
                    sellsDone[m] = true;
                }
                return sells[m];
            }
            var unlocks = w.Data["techUnlocks"];
            var needIdx = new List<int>();
            var idBuffer = new List<string>();
            JArray NeedIds()
            {
                idBuffer.Clear();
                for (int a=0; a<needIdx.Count; a++) idBuffer.Add(Id(needIdx[a]));
                return new JArray(idBuffer);
            }
            JArray MissingIds()
            {
                idBuffer.Clear();
                for (int a=0; a<needIdx.Count; a++) { int j=needIdx[a]; if (!Knows(n,j)) idBuffer.Add(Id(j)); }
                return new JArray(idBuffer);
            }

            for (int i=0; i<techCount; i++)
            {
                var row = techs[i];
                int basis = Basis(row);
                if (basis == 0) continue;
                bool knowsIt = Knows(n,i);
                string tid = Id(i);
                if (knowsIt)
                {
                    now.Add(tid);
                    if (last!=null && !last.Contains(tid)) recent.Insert(0,tid);
                }
                var holders = new JArray();
                var rivals = new JArray();
                var sellers = new JArray();
                for (int m=0; m<nationCount; m++)
                {
                    if (!Knows(m,i)) continue;
                    holders.Add(Nation(m));
                    if (m==n) continue;
                    rivals.Add(Nation(m));
                    if (!knowsIt && Patents(m)!=0 && Sells(m)!=0)
                        sellers.Add(Nation(m));
                }
                needIdx.Clear();
                if (row["needs"] is JArray needArr)
                    foreach (var id in needArr)
                    {
                        int j = techs.IndexOf((string)id);
                        if (j>=0) needIdx.Add(j);
                    }
                int k = n*techCount+i;
                rows.Add(new JObject {
                    ["holders"]=holders, ["items"]=unlocks[tid], ["economy"]=economy.TryGetValue(tid,out var estimates)?estimates:new JArray(),
                    ["id"]=tid, ["rivals"]=rivals, ["ahead"]=studying==tid && year<(int?)row["decade"],
                    ["known"]=knowsIt, ["open"]=Innovation.Researchable(techs,known,n,i),
                    ["needs"]=NeedIds(), ["missing"]=MissingIds(),
                    ["base"]=basis, ["cost"]=cost[k], ["progress"]=prog[k], ["price"]=.4*basis*3/(par==0?1:par),
                    ["pending"]=pending.Contains(tid), ["sellers"]=sellers
                });
            }
            var owners = w.Column(state["states"]["nation"]);
            var pop = w.Column<double>(state["households"]["pop"]);
            var lit = w.Column<double>(r["lit"]);
            double people=0, literate=0;
            for (int s=0; s<owners.Length; s++) if (NativeWorld.IntegerAt(owners, s)==n)
            {
                people += pop[s]*1000;
                literate += pop[s]*1000*lit[s];
            }
            double cap = Innovation.InnovationCap(people>0 ? 100*literate/people : 0);
            if (state["diplo"] is JObject diplomacy && diplomacy["blocs"] is JArray blocs)
            {
                var leader = Number(diplomacy["union"],n,-1);
                var bloc = leader>=0 ? blocs.FirstOrDefault(b=>(int)b["leader"]==leader) : null;
                if ((int?)bloc?["principles"]?["advanced_research"] == 3 && state["schools"] is JObject schools)
                {
                    double size = Number(schools["size"],n);
                    if (size>0) cap += 5*Math.Max(1,Math.Min(5,size));
                }
            }
            seen[n]=now;
            if (recent.Count>6) recent.RemoveRange(6,recent.Count-6);
            view["research"] = new JObject {
                ["recent"]=new JArray(recent),
                ["techs"]=rows, ["queue"]=queue, ["studying"]=studying, ["colours"]=colours,
                ["auto"]=auto, ["methods"]=methods, ["submitted"]=submitted, ["limit"]=4,
                ["rate"]=Number(r["rate"],n), ["cap"]=cap, ["pool"]=Number(r["pool"],n),
                ["royalty"]=.01, ["years"]=10, ["treasury"]=Number(state["nations"]["treasury"],n)
            };
        }
    }
}
```