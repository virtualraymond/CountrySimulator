# IndustryDirectory.cs (act)

- C# file: `Unity/Assets/Simulation/Native/IndustryDirectory.cs`
- JavaScript reference: `ui/screens/blist.js`
- Model: claude-opus-5-5 (high effort); 31617 tokens in, 28701 out, about $0.70
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

Ranked from largest to smallest expected gain. All speedups are estimates and unmeasured.

1. **Memoize `Reach` by (method, group, row id).** Area: caching / algorithmic.
   - Today every plate option and every Registry technique option deep-clones `parts` and runs up to six `Missing` passes, each doing `tables.Find` lookups.
   - Buildings that share a method now compute each reach once per read.
   - Estimate: **5–20×** on the `Reach` share of `Plates` and `Registry`. Most of the gain comes when many buildings share a method.
2. **Memoize `Lock` by (target, state) and `NativeMethodGates.MixLock` by (target, state).** Area: caching.
   - The lock text and gate check are recomputed for every option of every building, including the `Missing`, `Groups` and `Part` scans inside `Lock`.
   - They are now computed once per (mix, state).
   - Estimate: **3–10×** on lock evaluation.
3. **Precompiled effect terms plus per-state value memo in `Value`.** Area: data layout / allocations / hot-path hoisting.
   - The old `Value` re-read JToken fields for each effect entry. It also looked up `tables[..].Count`, `state["labour"]["wage"]` / `state["markets"]["price"]` and called `world.Column(...)` per item.
   - Effects are now compiled once into a struct array (sign, jobs, index, qty) when the effect is built.
   - Table counts and price/wage columns are cached lazily, in the same order they were first read.
   - Results are memoized per (effect, state). The summation order and arithmetic are unchanged.
   - Estimate: **3–8×** on `Value`.
4. **`Id(parts)` computed once per method instead of per row in `Effect` and the Registry option loop.** Area: hoisting / caching.
   - It was a `string.Join` over a LINQ pipeline with a table lookup per group, repeated 2–3 times per option row.
   - Estimate: **1.5–3×** on `Effect` cache hits.
5. **Memoize `Open(row)` by row reference.** Area: caching.
   - Avoids repeated `techs.IndexOf` scans and `world.Column<byte>` fetches for the same step row.
   - Estimate: **2–5×** on tech gating.
6. **`Effect` staff multiplier (`startMeta.staffMult`) cached once.** Area: hoisting.
   - It was a LINQ `FirstOrDefault` per effect build.
   - Estimate: small, **~1.1×** on `Effect` misses.
7. **`Registry` hoists `facts["byId"]`, `facts["worldAverage"]` and `facts["typeAverages"]` out of the building loop.** Area: hoisting.
   - The same JToken indexers are still used, so exception behaviour is unchanged.
   - Estimate: **~1.05×** on `Registry`.
8. **`Sale` caches the law flags (`privatize`, `privateInvest`, politics presence).** Area: hoisting.
   - These are nation-level values, previously fetched through two `world.Column` calls per building.
   - They are now computed lazily at the same point on the first building that reaches them.
   - Estimate: **~1.1×** on `Sale`.
9. **`Subsidised` caches the nation's `fullSubsidy` entry.** Area: hoisting.
   - The per-type `Values<string>().Contains` check is kept as-is so conversion and exception behaviour stay identical.
   - Estimate: small.
10. **`Plates` cleanup.** Area: allocations / hoisting.
    - The active-row lookup is now a plain loop with `parts[group]` read once; the closure and LINQ are gone.
    - The plate label is cached per (type, group).
    - The `Rank` closure is replaced by a static method.
    - Estimate: small, **~1.05×**.

## 2. Risks

- **Memoization (changes 1, 2, 3, 5)** assumes `methods.Parts`, `NativeMethodGates.MixLock`, `world.Column` and the tables are deterministic and side-effect free during one read.
  - The class header guarantees this ("No method toggles or share normalization occur during inspection"). Results are identical under that guarantee.
  - If another file made `MixLock` stateful, the cache would need removing.
- **Cached `requires` JArray (change 1):** it is now one object reused across options.
  - Newtonsoft clones any token that already has a parent when it is attached again. The first option holds the original and later options get clones.
  - The serialized output is identical, and nothing in the read mutates these arrays afterwards.

## 3. Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // A single read owns all temporary indexes. No method toggles or share normalization occur during inspection.
    public sealed class IndustryDirectory
    {
        sealed class RefEq : IEqualityComparer<JObject>
        {
            public static readonly RefEq Instance = new RefEq();
            public bool Equals(JObject a, JObject b) => ReferenceEquals(a, b);
            public int GetHashCode(JObject o) => RuntimeHelpers.GetHashCode(o);
        }

        struct EffectTerm
        {
            public bool Jobs;
            public double Sign;
            public int Index;
            public double Qty;
        }

        sealed class EffectInfo
        {
            public readonly JObject Json;
            public readonly EffectTerm[] Terms;
            public Dictionary<int,double> Values;
            public EffectInfo(JObject json, EffectTerm[] terms) { Json = json; Terms = terms; }
        }

        static readonly string[] EffectFields = { "inputs", "outputs", "staff" };

        readonly NativeWorld world;
        readonly JObject state;
        readonly GameTables tables;
        readonly ProductionMethods methods;
        readonly int nation;
        readonly Array countries;
        readonly Dictionary<int,JObject> pendingChanges = new Dictionary<int,JObject>();
        readonly Dictionary<(string,string),JObject[]> rows = new Dictionary<(string,string),JObject[]>();
        readonly Dictionary<(string,string,string),EffectInfo> effects = new Dictionary<(string,string,string),EffectInfo>();
        readonly Dictionary<(string,string,string),(string,JArray)> reaches = new Dictionary<(string,string,string),(string,JArray)>();
        readonly Dictionary<(string,int),string> mixLocks = new Dictionary<(string,int),string>();
        readonly Dictionary<(string,int),string> locks = new Dictionary<(string,int),string>();
        readonly Dictionary<string,string> methodIds = new Dictionary<string,string>();
        readonly Dictionary<JObject,bool> opens = new Dictionary<JObject,bool>(RefEq.Instance);
        readonly Dictionary<(string,string),string> labels = new Dictionary<(string,string),string>();
        double? staffScale;
        Array priceColumn, wageColumn;
        int goodsCount = -1, professionCount = -1;
        bool lawsReady, lawForced, lawBlocked;
        bool subsidyReady;
        JToken subsidyChoice;

        internal IndustryDirectory(NativeWorld w, int n)
        {
            world = w;
            state = w.State;
            nation = n;
            tables = NativeData.Tables(w.Data);
            methods = ProductionMethods.Shared(tables);
            countries = world.Column(state["states"]["nation"]);
            foreach (var x in Rows(state["sites"]))
                if (!Flag(x["done"]) && !Flag(x["abandoned"]) && x["retool"] is JObject job)
                    pendingChanges[(int)job["b"]] = x;
        }

        static bool Has(JToken token) => token != null && token.Type != JTokenType.Null;
        static bool Flag(JToken token) => Has(token) && (token is JContainer || (bool)token);
        static IEnumerable<JObject> Rows(JToken a) => (a as JArray)?.OfType<JObject>() ?? Enumerable.Empty<JObject>();
        static void Copy(JObject target, JToken source, params string[] keys)
        {
            if (!(source is JObject obj)) return;
            foreach (string key in keys) if (obj[key] != null) target[key] = obj[key];
        }
        bool Local(JToken b) => NativeWorld.IntegerAt(countries, (int)b["state"]) == nation;
        public static void Read(NativeWorld w, int n, JObject view) => new IndustryDirectory(w,n).Registry(view);
        public static JObject Facts(NativeWorld w, int n, bool worldAverages = false) =>
            new IndustryDirectory(w,n).DirectoryFacts(worldAverages);

        internal (double staff, double need) Staff(JObject b)
        {
            if (!(Employment.View(b["emp"]) is JArray emp)) return (0,0);
            var lines = NativeLabour.Lines(world,b);
            bool active = NativeLabour.IsActive(b);
            double cap = Math.Max(0,(double)b["capacity"]), run = BuildingMetrics.Read(b,BuildingMetrics.Field.Run) ?? 0;
            if (active && (double?)b["moth"] > 0)
            {
                double total = cap;
                cap = Math.Max(0,cap - (double)b["moth"]);
                run = cap > 0 ? Math.Min(1,run * total / cap) : 0;
            }
            double staff = 0, need = 0;
            for (int i = 0; i < lines.Count; i++)
            {
                if (emp.Count == lines.Count) staff += (double?)emp[i] ?? 0;
                if (active) need += (double)lines[i]["perCap"] * cap * Math.Max(.35,run);
            }
            return (staff, need);
        }

        JObject DirectoryFacts(bool averages)
        {
            var byId = new JObject();
            var pending = new Dictionary<(string,int),double>();
            var types = new Dictionary<string,(double staff,double value)>();
            double queued = 0, staff = 0, value = 0;
            int unfunded = 0;
            void Add(JObject x)
            {
                if ((int?)x["nation"] != nation || !((double?)x["size"] > 0)) return;
                var key = ((string)x["type"],(int)x["state"]);
                double amount = (double)x["size"];
                queued += amount;
                pending.TryGetValue(key,out double previous);
                pending[key] = previous + amount;
            }
            foreach (var x in Rows(state["sites"]))
            {
                if (Flag(x["done"]) || Flag(x["abandoned"]) || Flag(x["retool"])) continue;
                Add(x);
                if ((int?)x["nation"] == nation && Flag(x["stall"])) unfunded++;
            }
            foreach (var x in Rows((state["fiscal"] as JObject)?["queue"]))
                if (x["leg"] == null || (int?)x["leg"] < 0) Add(x);
            var strikes = new HashSet<int>(Rows((state["politics"] as JObject)?["strikes"])
                .Where(x => (int?)x["until"] > (int)state["week"]).Select(x => (int)x["state"]));
            var buildings = (JArray)state["buildings"];
            var slots=new Dictionary<(int,string),double>();
            foreach(var b in buildings)
            {
                string slot=IndustryViews.LevelSlot((string)b["type"]);
                if(slot==null || Flag(b["plot"])) continue;
                var key=((int)b["state"],slot);
                slots[key]=slots.GetValueOrDefault(key)+(double)b["capacity"];
            }
            for (int i = 0; i < buildings.Count; i++)
            {
                var b = (JObject)buildings[i];
                bool local = Local(b);
                string type = (string)b["type"];
                if (Flag(b["plot"]) || type == "plots" || (!local && !averages)) continue;
                var (e,need) = Staff(b);
                if (averages && e > 0)
                {
                    var acct = b["acct"] as JObject;
                    double amount = (WeeklyAccount.Optional(acct,WeeklyAccount.Field.Revenue) ?? 0) - (WeeklyAccount.Optional(acct,WeeklyAccount.Field.Inputs) ?? 0);
                    amount *= 52;
                    types.TryGetValue(type, out var old);
                    types[type] = (old.staff + e,old.value + amount);
                    staff += e;
                    value += amount;
                }
                if (!local || Has(b["into"])) continue;
                int s = (int)b["state"];
                var fact = new JObject();
                if (!averages) fact["plates"] = Plates(b,i);
                fact["limit"]=IndustryViews.LevelLimit(tables,b,slots);
                fact["staff"] = e;
                fact["need"] = need;
                fact["staffFill"] = need > 0 ? Math.Min(1,Math.Max(0,e / need)) : (double?)null;
                fact["reserve"] = b["emp"] is JArray ? NativeLabour.Reserve(world,i) : (double?)null;
                fact["strike"] = strikes.Contains(s) && NativeWages.Stopped(world,i);
                pending.TryGetValue((type,s),out double waiting);
                fact["queued"] = waiting;
                pending.Remove((type,s));
                byId[b["id"].ToString()] = fact;
            }
            var means = new JObject();
            foreach (var p in types) means[p.Key] = p.Value.value / p.Value.staff;
            return new JObject { ["byId"]=byId, ["queuedLevels"]=queued, ["unfunded"]=unfunded,
                ["worldAverage"]=staff > 0 ? value / staff : (double?)null, ["typeAverages"]=means };
        }

        double Law(string name) => (state["lawFx"] as JObject)?[name] is JObject column
            ? NativeWorld.NumberAt(world.Column(column), nation) : double.NaN;

        JObject Sale(JObject b)
        {
            string type = (string)b["type"];
            if (Flag(b["closed"]) || !((double?)b["capacity"] > 0) ||
                type is "railway" or "port" or "wagons" or "wagonyard" or "canal" or "levee" or "school" or "harbour" or "construction" or "trade_centre"
                || (bool?)tables.Find("buildings",type)?["public"] == true) return null;
            var share = b["shares"] is JArray shares && shares.Count > 1
                ? Rows(shares).FirstOrDefault(x => (int)x["type"] == 4 && (int)x["id"] == nation && !Has(x["heldBy"]))
                : (int?)b["ownerType"] == 4 && ((int?)b["ownerNation"] ?? nation) == nation && !Flag(b["bankHeld"]) ? b : null;
            double levels = (double?)share?["lv"] ?? 0;
            if (share == b) levels = (double?)b["levels"] > 0 ? (double)b["levels"] :
                Math.Max(1,Math.Ceiling(Math.Max((double?)b["built"] ?? 0,(double)b["capacity"]) - 1e-6));
            if (!lawsReady)
            {
                lawForced = Law("privatize") > 0;
                lawBlocked = !(state["politics"] is JObject) || Law("privateInvest") == 0;
                lawsReady = true;
            }
            bool forced = lawForced, blocked = lawBlocked;
            double price = levels > 0 ? NativeFirms.PrivatizationPrice(world,b) : 0;
            string wait = levels == 0 ? "" : share["loanIds"]?.HasValues == true && levels == 1 ? "The last level secures a loan."
                : !(BuildingMetrics.Read(b,BuildingMetrics.Field.Revenue) > BuildingMetrics.Read(b,BuildingMetrics.Field.Cost)) ? "Waiting for a profit."
                : !(price > 0) || world.Column<double>(state["nations"]["ownersCash"])[nation] < price ? "Waiting for investment funds." : "";
            return new JObject { ["levels"]=levels, ["price"]=price, ["wait"]=wait, ["forced"]=forced,
                ["blocked"]=blocked, ["on"]=!blocked && (forced || (int?)b["saleNation"] == nation) };
        }

        bool Subsidised(JObject b)
        {
            string type = (string)b["type"];
            if (Flag(b["closed"]) || type == "construction") return false;
            if (Has(b["subsidyOrder"])) return Flag(b["subsidyOrder"]);
            if (!subsidyReady)
            {
                var list = (state["fiscal"] as JObject)?["fullSubsidy"];
                subsidyChoice = list is JObject map ? map[nation.ToString()] : list is JArray a && nation < a.Count ? a[nation] : null;
                subsidyReady = true;
            }
            var chosen = subsidyChoice;
            return chosen is JArray selected ? selected.Values<string>().Contains(type) : type is "wagonyard" or "railway" or "port";
        }

        void Registry(JObject view)
        {
            var facts = DirectoryFacts(true);
            JToken byId = facts["byId"], worldAverage = facts["worldAverage"], typeAverages = facts["typeAverages"];
            var sites = new JArray();
            var buildings = (JArray)state["buildings"];
            for (int i = 0; i < buildings.Count; i++)
            {
                var b = (JObject)buildings[i];
                string type = (string)b["type"], method = (string)b["method"];
                if (!Local(b) || Flag(b["plot"]) || type == "plots" || Has(b["into"])) continue;
                int s = (int)b["state"];
                var item = new JObject();
                Copy(item,b,"id","type","method","capacity","levels");
                Copy(item,byId[b["id"].ToString()],"limit","staff","need","staffFill","reserve","strike","queued");
                item["worldAverage"] = worldAverage;
                if (typeAverages[type] is JToken mean) item["typeAverage"] = mean;
                BuildingMetrics.Project(b,item,BuildingMetrics.Field.Run);
                item["state"] = tables["states"][s]["id"];
                item["owner"] = (int?)b["ownerType"] == 4 ? "Government"
                    : Has(b["ownerNation"]) && (int)b["ownerNation"] != nation ? "Foreign" : "Private";
                Copy(item,b,"cash");
                Copy(item,WeeklyAccount.View(b["acct"]),"profit","inputs","wages");
                var recipe = methods.Compose(method) ?? tables.Find("methods",method)
                    ?? Choices(type,"technique").OrderBy(x => (int?)x["order"] ?? 0).FirstOrDefault();
                JArray Goods(string field) => new JArray(Rows(recipe?[field]).Select(x => x["good"]));
                item["consumes"] = Goods("inputs");
                item["makes"] = Goods("outputs");
                item["subsidised"] = Subsidised(b);
                item["idle"] = Flag(b["mothballed"]);
                Copy(item,WeeklyAccount.View(b["acct"]),"revenue");
                item["closed"] = Flag(b["closed"]);
                item["short"] = Flag(b["short"]);
                if (Sale(b) is JObject sale) item["sale"] = sale;
                var options = new JArray();
                var parts = methods.Parts(method);
                item["plates"]=parts==null?new JArray():new JArray(Groups(parts)
                    .Where(group=>group=="technique" || Choices(type,group).Length>1).Select(group=>parts[group]));
                if (!pendingChanges.ContainsKey(i) && !Flag(b["bankHeld"]) && parts != null)
                {
                    string baseId = null;
                    foreach (var m in Choices(type,"technique"))
                    {
                        var (target,requires) = Reach(method,parts,"technique",m);
                        if (baseId == null) baseId = MethodId(method,parts);
                        if (target == baseId || MixLock(target,s) != null) continue;
                        options.Add(new JObject { ["id"]=m["id"], ["name"]=m["name"], ["method"]=target, ["requires"]=requires });
                    }
                }
                item["options"] = options;
                sites.Add(item);
            }
            view["sites"] = sites;
            Copy(view,facts,"queuedLevels","unfunded");
        }

        JObject[] Choices(string type, string group)
        {
            if (rows.TryGetValue((type,group),out var result)) return result;
            return rows[(type,group)] = group == "technique"
                ? tables.Rows("methods").Where(x => (string)x["building"] == type).ToArray()
                : tables.Rows("methodsteps").Where(x => (string)x["building"] == type && (string)x["group"] == group)
                    .OrderBy(x => (int)x["step"]).ToArray();
        }

        static IEnumerable<string> Groups(JObject parts) => parts.Properties().Skip(1).Select(x => x.Name);
        JObject Part(JObject parts,string group) => tables.Find(group == "technique" ? "methods" : "methodsteps",(string)parts[group]);
        string Id(JObject parts) => string.Join("+",Groups(parts).Where(g => g == "technique" || (int?)Part(parts,g)?["step"] > 0)
            .Select(g => (string)parts[g]));

        // Id of the parts of a method string; Parts is a pure function of the method within one read.
        string MethodId(string method, JObject parts)
        {
            if (method == null) return Id(parts);
            if (methodIds.TryGetValue(method,out var id)) return id;
            return methodIds[method] = Id(parts);
        }

        string MixLock(string id, int s)
        {
            var key = (id,s);
            if (mixLocks.TryGetValue(key,out var reason)) return reason;
            reason = NativeMethodGates.MixLock(world,tables,nation,id,s);
            mixLocks[key] = reason;
            return reason;
        }

        IEnumerable<(string group,int min)> Missing(JObject parts)
        {
            foreach (string g in Groups(parts))
                foreach (var gate in Rows(Part(parts,g)?["gates"]))
                {
                    string group = (string)gate["group"];
                    int rank = (int?)Part(parts,group)?[group == "technique" ? "order" : "step"] ?? 0;
                    if (rank < (int)gate["min"]) yield return (group,(int)gate["min"]);
                }
        }

        bool Held(JObject rule)
        {
            if (rule == null) return true;
            if (!(state["diplo"] is JObject d) || !(d["union"] is JObject marker)) return false;
            int leader = NativeWorld.IntegerAt(world.Column(marker), nation);
            if (leader < 0) return false;
            var bloc = Rows(d["blocs"]).FirstOrDefault(x => (int)x["leader"] == leader);
            return (int?)bloc?["principles"]?[(string)rule["group"]] >= (int)rule["level"];
        }

        bool Open(JObject row)
        {
            if (row == null) return OpenUncached(row);
            if (opens.TryGetValue(row,out bool open)) return open;
            open = OpenUncached(row);
            opens[row] = open;
            return open;
        }

        bool OpenUncached(JObject row)
        {
            if (!Held(row["principle"] as JObject)) return false;
            if (!tables.Has("techs")) return true;
            if (Flag(row["openTech"])) return false;
            if (Flag(row["start"]) || !(row["needs"] is JArray needs)) return true;
            var techs = tables["techs"];
            foreach (string tech in needs)
            {
                int index = techs.IndexOf(tech);
                if (index < 0 || !(state["nations"]["tech"] is JObject marker)
                    || world.Column<byte>(marker)[nation * techs.Count + index] != 1) return false;
            }
            return true;
        }

        (string id,JArray requires) Reach(string method,JObject parts,string group,JObject row)
        {
            var key = (method,group,(string)row["id"]);
            if (reaches.TryGetValue(key,out var cached)) return cached;
            var result = ComputeReach(parts,group,row);
            reaches[key] = result;
            return result;
        }

        (string id,JArray requires) ComputeReach(JObject parts,string group,JObject row)
        {
            var next = (JObject)parts.DeepClone();
            next[group] = row["id"];
            var requires = new JArray();
            for (int i = 0; i < 6; i++)
            {
                var missing = Missing(next).ToArray();
                if (missing.Length == 0) break;
                foreach (var (g,min) in missing)
                {
                    if (g == group || g == "technique") continue;
                    var up = Choices((string)parts["type"],g).FirstOrDefault(x => (int)x["step"] >= min && Open(x));
                    if (up == null) continue;
                    next[g] = up["id"];
                    if (!requires.Values<string>().Contains((string)up["name"])) requires.Add(up["name"]);
                }
            }
            return (Id(next),requires);
        }

        string Lock(string id,int s)
        {
            var key = (id,s);
            if (locks.TryGetValue(key,out var why)) return why;
            why = ComputeLock(id,s);
            locks[key] = why;
            return why;
        }

        string ComputeLock(string id,int s)
        {
            string reason = MixLock(id,s);
            if (reason == null) return null;
            if (reason == "river") return "needs a river in the state";
            var parts = methods.Parts(id);
            if (parts == null) return "unknown method";
            var constants = world.Data["politicsConstants"];
            if (reason == "gate")
            {
                var (group,min) = Missing(parts).First();
                var first = Choices((string)parts["type"],group).FirstOrDefault(x => (int?)x["step"] >= min);
                return "needs " + ((string)first?["name"] ?? $"{group} step {min}") + " here";
            }
            foreach (string g in Groups(parts))
            {
                var row = Part(parts,g);
                if (reason == "principle" && row["principle"] is JObject rule && !Held(rule))
                {
                    string group = (string)rule["group"];
                    string name = (string)constants["PRINCIPLES"]["GROUPS"][group]?["name"] ?? group;
                    return "needs the Trade League principle " + name + " " + (int)rule["level"];
                }
                if (reason == "tech" && !Open(row)) return "needs " + ((string)row["needsText"] ?? "a technology");
                if (reason == "law" && g != "technique" && row["forbiddenBy"] is JArray bans)
                {
                    var groups = constants["LG_IDS"].ToObject<string[]>();
                    foreach (string ban in bans)
                    {
                        var law = tables.Find("laws",ban);
                        int group = Array.IndexOf(groups,(string)law?["group"]);
                        if (group >= 0 && NativeWorld.IntegerAt(world.Column(state["politics"]["law"]), nation * groups.Length + group) == (int)law["order"] - 1)
                            return "forbidden by " + (string)law["name"];
                    }
                }
            }
            throw new InvalidOperationException($"Unresolved method lock {id} ({reason})");
        }

        double StaffScale()
        {
            if (staffScale is double cached) return cached;
            double scale = (double?)tables.Rows("startMeta").FirstOrDefault()?["staffMult"] ?? 1;
            if (scale == 0) scale = 1;
            staffScale = scale;
            return scale;
        }

        EffectInfo Effect(JObject parts,string baseId,string group,JObject row)
        {
            var key = (baseId,group,(string)row["id"]);
            if (effects.TryGetValue(key,out var cached)) return cached;
            string type = (string)parts["type"];
            var changed = (JObject)parts.DeepClone();
            changed[group] = row["id"];
            var baseline = (JObject)parts.DeepClone();
            bool technique = group == "technique";
            if (technique)
            {
                foreach (string g in Groups(parts).Skip(1)) changed[g] = Choices(type,g)[0]["id"];
            }
            else baseline[group] = Choices(type,group)[0]["id"];
            var recipe = methods.Compose(Id(changed));
            var prior = technique ? null : methods.Compose(Id(baseline));
            var changes = new JArray();
            var terms = new List<EffectTerm>();
            double scale = StaffScale();
            foreach (string field in EffectFields)
            {
                bool jobs = field == "staff";
                string name = jobs ? "profession" : "good";
                var sums = new Dictionary<string,double>();
                var order = new List<string>();
                void Add(JObject r,double sign)
                {
                    foreach (var x in Rows(r?[field]))
                    {
                        string id = (string)x[name];
                        if (!sums.TryGetValue(id,out double previous)) order.Add(id);
                        sums[id] = previous + sign * (double)x["qty"] * scale * (jobs ? 1 : 12.0 / 52);
                    }
                }
                Add(recipe,1);
                Add(prior,-1);
                foreach (string id in order)
                {
                    double qty = sums[id];
                    if (Math.Abs(qty) <= .0005) continue;
                    var table = tables[jobs ? "professions" : "goods"];
                    int index = table.IndexOf(id);
                    var entry = new JObject { ["field"]=field };
                    if (index >= 0) entry["index"] = index;
                    entry["name"] = index >= 0 ? (string)table[index]["name"] ?? id : id;
                    entry["qty"] = qty;
                    changes.Add(entry);
                    if (index >= 0)
                        terms.Add(new EffectTerm { Jobs = jobs, Sign = field == "outputs" ? 1 : -1, Index = index, Qty = qty });
                }
            }
            var result = new JObject { ["effects"]=changes };
            if (technique) Copy(result,row,"bureaucracy");
            else result["bureaucracy"] = 0;
            var info = new EffectInfo(result,terms.ToArray());
            effects[key] = info;
            return info;
        }

        int TableCount(bool jobs)
        {
            if (jobs)
            {
                if (professionCount < 0) professionCount = tables["professions"].Count;
                return professionCount;
            }
            if (goodsCount < 0) goodsCount = tables["goods"].Count;
            return goodsCount;
        }

        Array MarketColumn(bool jobs)
        {
            if (jobs) return wageColumn ?? (wageColumn = world.Column(state["labour"]["wage"]));
            return priceColumn ?? (priceColumn = world.Column(state["markets"]["price"]));
        }

        double Value(int s,EffectInfo info)
        {
            if (info.Values == null) info.Values = new Dictionary<int,double>();
            else if (info.Values.TryGetValue(s,out double cached)) return cached;
            double value = 0;
            var terms = info.Terms;
            for (int t = 0; t < terms.Length; t++)
            {
                bool jobs = terms[t].Jobs;
                int k = s * TableCount(jobs) + terms[t].Index;
                double price = NativeWorld.NumberAt(MarketColumn(jobs), k);
                value += terms[t].Sign * terms[t].Qty * price;
            }
            info.Values[s] = value;
            return value;
        }

        static double Rank(JObject row,string field) => (double?)row[field] ?? 0;

        string Label(string type,string group,JObject[] choices)
        {
            var key = (type,group);
            if (labels.TryGetValue(key,out var label)) return label;
            label = choices.Select(x => (string)x["groupName"]).FirstOrDefault(x => !string.IsNullOrEmpty(x))
                ?? char.ToUpperInvariant(group[0]) + group.Substring(1).Replace('_',' ');
            labels[key] = label;
            return label;
        }

        JArray Plates(JObject b,int index)
        {
            var plates = new JArray();
            pendingChanges.TryGetValue(index,out var change);
            var pending = (string)change?["retool"]?["method"] is string next ? methods.Parts(next) : null;
            // Each material is capped separately. A surplus cannot cover a missing input.
            double required=0, delivered=0;
            if (change?["mat"] is JObject materials)
                foreach (var entry in materials.Properties())
                {
                    double qty=(double?)entry.Value??0;
                    required+=qty;
                    delivered+=Math.Min(qty,(double?)change["got"]?[entry.Name]??0);
                }
            double fraction=required>0 ? Math.Floor(delivered/required*20)/20 : 1;
            string method = (string)b["method"];
            var parts = methods.Parts(method);
            if (parts == null) return plates;
            string type = (string)b["type"];
            int s = (int)b["state"];
            string baseId = null;
            foreach (string group in Groups(parts))
            {
                bool technique = group == "technique";
                var choices = Choices(type,group);
                if (choices.Length < (technique ? 1 : 2)) continue;
                string currentId = (string)parts[group];
                JObject active = null;
                for (int c = 0; c < choices.Length; c++)
                    if ((string)choices[c]["id"] == currentId) { active = choices[c]; break; }
                if (active == null) active = choices[0];
                if (baseId == null) baseId = MethodId(method,parts);
                double current = Value(s,Effect(parts,baseId,group,active));
                var options = new JArray();
                var fresh = new JArray();
                string rankField = technique ? "order" : "step";
                foreach (var row in choices)
                {
                    var (target,requires) = Reach(method,parts,group,row);
                    string why = change!=null ? "Retooling is underway" : Flag(b["bankHeld"]) ? "Bank controlled" : Lock(target,s);
                    var info = Effect(parts,baseId,group,row);
                    var option = new JObject { ["id"]=row["id"], ["name"]=row["name"], ["method"]=target };
                    if (why != null) option["lock"] = why;
                    option["delivery"] = (string)pending?[group]==(string)row["id"] ? fraction : (double?)null;
                    if (string.IsNullOrEmpty(why) && !Flag(row["start"]) && Rank(row,rankField)>Rank(active,rankField))
                        fresh.Add(row["name"]);
                    option["requires"] = requires;
                    Copy(option,info.Json,"effects","bureaucracy");
                    option["delta"] = Value(s,info) - current;
                    options.Add(option);
                }
                string label = technique ? "Technique" : Label(type,group,choices);
                plates.Add(new JObject { ["group"]=group, ["label"]=label, ["id"]=active["id"], ["name"]=active["name"],
                    ["options"]=options, ["fresh"]=fresh });
            }
            return plates;
        }
    }
}
```