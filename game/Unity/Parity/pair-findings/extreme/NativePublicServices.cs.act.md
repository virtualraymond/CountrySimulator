# NativePublicServices.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePublicServices.cs`
- JavaScript reference: `core/progress/public.js`
- Model: claude-opus-5-5 (high effort); 8005 tokens in, 24503 out, about $0.52
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Most of this module's real cost sits in code this file only calls: `NativeFirms.Scrap`, `PublicServices.Apply/Access`, `Transactions.AdvanceServices`, `w.Column`. The gains below are local to `Run` and its helpers. All estimates are unmeasured.

1. **Per-nation institution loop, invariant hoisting / data layout.** Each `nations.*` law marker is now resolved to its column once, through a small reader (`ColumnReader`). Before, `w.Column(marker)` was called three times per nation. The `schools.size` token and the six `"level"` tokens are also looked up once instead of about 15 JSON key lookups per nation. Each is resolved at the point where nation 0 first used it, so the evaluation order is unchanged. Expected: ~3–5× on that loop.
2. **`ResearchDiscount` inside `Run`, algorithmic.** The original rescanned every bloc for every nation, O(N·B), and re-read `diplo`/`union` each time. `BlocDiscounts` scans the blocs lazily and only once. It keeps the first bloc per leader and caches each matching bloc's discount. Leaders are still read in the same bloc order, so it gives the same results and fails the same way. Expected: ~B× on that part, so ~5–20× for typical bloc counts.
3. **Government-office bureaucracy rate, caching.** The rate is cached per method id for the run. This removes two table `Find` calls and a `string.Split` (array plus string allocations) per office. `Split('+')[0]` is replaced by `IndexOf`/`Substring`, which is equivalent and also allocates less. Expected: ~2–4× per office.
4. **Public-building row data, caching.** Whether the type is public and its `unit` value are cached per kind. That is three possible types, each first worked out at the same point the original did it. This removes a `tables.Find("buildings", …)` and a `tables.Has("methods")` call per public building. Expected: ~1.5–2× per public building.
5. **Enumerator removal, allocations.** Every `foreach` over a `JArray` is now an indexed loop: buildings (×2), shares, blocs, and fill lists in `Minimum`. This removes one enumerator allocation per loop and per building or fill list. Expected: 5–15% on those loops.
6. **`Minimum` per-element work, hot path.** `Scalar.Real(x)` is called once per element instead of twice when the value is a new minimum. Expected: small, ≤10%.
7. **Office `admin.run`, redundant work.** The `runPlan ?? run` value already computed for `Apply` is reused. It is captured inside the argument list so evaluation order stays the same. This saves two `BuildingMetrics.Read` calls per office. Expected: small.
8. **`bureau.k` to `double[]`, LINQ removal.** When every element is a `JValue`, a direct loop is used. Its conversion (`Value<double>()`) is the same one `Values<double>()` uses. Any other shape falls back to the original LINQ. Expected: small, one N-sized iterator and buffer saved per run.

Not done:
- Fusing the retire, public and treasury building passes. `Scrap` and `AdvanceServices` run between them and may change buildings, so this could change results.
- Changing `PublicServices.Apply/Access` signatures to avoid the `List<double>` round-trip. That would need other files to change.

## Risks

- **Changes 1 and 2:** these assume `w.Column(marker)` is pure and returns the same storage on repeated calls. This is consistent with how it is used elsewhere, e.g. `Array.Clear(w.Column(...))`. They also assume nothing in the per-nation loop changes `state`; nothing in that loop writes to it.
- **Changes 1 and 2, compile assumption only:** they assume the non-generic `w.Column(JToken)` returns `System.Array`, as its uses with `.Length`, `as double[]` and `Array.Clear` imply.
- **Changes 3 and 4:** these assume `tables` is not modified during `Run`, since it is static data. Lookups still happen first at the same building, so any error is raised at the same place.
- **Otherwise none:** values, order of operations, floating-point arithmetic, errors and saved JSON are unchanged.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePublicServices
    {
        static double Read(NativeWorld w, JToken marker, int i)
        {
            if (marker == null || marker.Type == JTokenType.Null) return 0;
            if (marker is JArray list) return Scalar.Real(list[i]);
            return NativeWorld.NumberAt(w.Column(marker), i);
        }

        /// <summary>Read(w, marker, i) with the marker classified once and its column resolved on first use.</summary>
        sealed class ColumnReader
        {
            readonly NativeWorld w;
            readonly JToken marker;
            readonly JArray list;
            readonly bool none;
            Array column;

            public ColumnReader(NativeWorld w, JToken marker)
            {
                this.w = w;
                this.marker = marker;
                none = marker == null || marker.Type == JTokenType.Null;
                list = none ? null : marker as JArray;
            }

            public double At(int i)
            {
                if (none) return 0;
                if (list != null) return Scalar.Real(list[i]);
                return NativeWorld.NumberAt(column ??= w.Column(marker), i);
            }
        }

        /// <summary>ResearchDiscount(w, n) for every n of one run: blocs scanned once, lazily, in order; first bloc per leader wins.</summary>
        sealed class BlocDiscounts
        {
            readonly NativeWorld w;
            bool ready, active;
            JArray blocs;
            ColumnReader union;
            int scanned;
            Dictionary<int, int> first;
            Dictionary<int, double> discounts;

            public BlocDiscounts(NativeWorld w) { this.w = w; }

            public double Get(int n)
            {
                if (!ready)
                {
                    var d = w.State["diplo"];
                    if (!(d?["blocs"] is JArray b) || d["union"] == null) active = false;
                    else
                    {
                        active = true;
                        blocs = b;
                        union = new ColumnReader(w, d["union"]);
                        first = new Dictionary<int, int>();
                        discounts = new Dictionary<int, double>();
                    }
                    ready = true;
                }
                if (!active) return 0;
                int leader = (int)union.At(n);
                if (leader < 0) return 0;
                if (first.TryGetValue(leader, out int found)) return DiscountOf(found);
                while (scanned < blocs.Count)
                {
                    int i = scanned;
                    int? l = Scalar.OptionalInteger(blocs[i]["leader"]);
                    scanned = i + 1;
                    if (l is int li && !first.ContainsKey(li)) first[li] = i;
                    if (l == leader) return DiscountOf(i);
                }
                return 0;
            }

            double DiscountOf(int i)
            {
                if (discounts.TryGetValue(i, out double v)) return v;
                int level = Scalar.OptionalInteger(blocs[i]["principles"]?["advanced_research"]) ?? 0;
                v = level >= 3 ? -.5 : level == 2 ? -.25 : level == 1 ? -.1 : 0;
                discounts[i] = v;
                return v;
            }
        }

        static double TreasuryLevels(JToken b)
        {
            if (Scalar.OptionalFlag(b["closed"]) == true || BuildingMetrics.Plot(b)) return 0;
            if (b["shares"] is JArray shares && shares.Count > 1)
            {
                double levels = 0;
                for (int k = 0, c = shares.Count; k < c; k++)
                {
                    var share = shares[k];
                    if (Scalar.OptionalInteger(share["type"]) == 4 && Scalar.OptionalInteger(share["heldBy"]) == null) levels += Scalar.Real(share["lv"]);
                }
                return levels;
            }
            if (Scalar.OptionalInteger(b["ownerType"]) != 4) return 0;
            if (Scalar.OptionalReal(b["levels"]) is double size && size>0) return size;
            return Math.Max(1, Math.Ceiling(Math.Max(Scalar.OptionalReal(b["built"]) ?? 0, Scalar.OptionalReal(b["capacity"]) ?? 0) - 1e-6));
        }

        public static double Discount(int step) => step == 1 ? -.2 : step == 2 ? -.4 : 0;

        public static double ResearchDiscount(NativeWorld w, int n)
        {
            var d = w.State["diplo"];
            if (!(d?["blocs"] is JArray blocs) || d["union"] == null) return 0;
            int leader = (int)Read(w, d["union"], n);
            if (leader < 0) return 0;
            for (int k = 0; k < blocs.Count; k++)
            {
                var b = blocs[k];
                if (Scalar.OptionalInteger(b["leader"]) == leader)
                {
                    int level = Scalar.OptionalInteger(b["principles"]?["advanced_research"]) ?? 0;
                    return level >= 3 ? -.5 : level == 2 ? -.25 : level == 1 ? -.1 : 0;
                }
            }
            return 0;
        }

        static readonly double[] Rates = { 0, .10, 0, .125, .125 };
        static readonly double[] WealthRates = { 0, 0, .005, 0, 0 };

        internal static double Minimum(NativeWorld w, JToken fill, double minimum)
        {
            if (fill is JArray list)
            {
                if(list.Annotation<InputFills>() is InputFills row)return row.Minimum(minimum);
                for (int k = 0, c = list.Count; k < c; k++)
                {
                    var x = list[k];
                    if (x.Type is JTokenType.Integer or JTokenType.Float)
                    {
                        double v = Scalar.Real(x);
                        if (v < minimum) minimum = v;
                    }
                }
            }
            else if (fill is JObject)
            {
                var values = w.Column(fill);
                for (int i = 0; i < values.Length; i++)
                {
                    double x = NativeWorld.NumberAt(values, i);
                    if (x < minimum) minimum = x;
                }
            }
            return minimum;
        }

        public static void Run(NativeWorld w, JArray reasons, JObject scratch)
        {
            var state = w.State;
            var tables = NativeData.Tables(w.Data);
            var svc = state["progress"]["svc"];
            int S = Scalar.Integer(state["dims"]["nStates"]), N = Scalar.Integer(state["dims"]["nNations"]);
            var owner = new double[S];
            var hosts = new NativeWorld.NumericColumn(w, state["states"]["nation"]);
            for (int s = 0; s < S; s++) owner[s] = (int)hosts.At(s);
            var buildings = (JArray)state["buildings"];
            var admin = w.Column<double>(svc["adminCap"]);
            Array.Clear(admin, 0, N);
            for (int i = 0; i < buildings.Count; i++)
            {
                var bi = buildings[i];
                if (BuildingMetrics.KindOf(bi) is "school" or "hospital" or "sanitation_works" &&
                    Scalar.OptionalFlag(bi["closed"]) != true) NativeFirms.Scrap(w, reasons, scratch, i);
            }

            var offices = new List<JToken>();
            var officeRuns = new List<double>();
            var output = new List<double>();
            var trade = new double[S];
            var tax = new double[S];
            // Per kind (2 trade_school, 6 tax_offices, 7 government_offices): the type row's public flag and unit, resolved
            // the first time a building of that kind needs them (the type string maps 1:1 to the kind).
            var kindResolved = new bool[8];
            var kindPublic = new bool[8];
            var unitResolved = new bool[8];
            var kindUnit = new double[8];
            Dictionary<string, double> methodRates = null;
            for (int bi = 0; bi < buildings.Count; bi++)
            {
                var b = buildings[bi];
                string type = BuildingMetrics.KindOf(b);
                int kind = type switch { "trade_school" => 2, "tax_offices" => 6, "government_offices" => 7, _ => 0 };
                if (kind == 0) continue;
                if (!kindResolved[kind])
                {
                    var row = tables.Find("buildings", type);
                    kindPublic[kind] = Scalar.OptionalFlag(row?["public"]) == true;
                    kindResolved[kind] = true;
                }
                if (!kindPublic[kind]) continue;
                double rate = 0;
                if (kind == 7)
                {
                    offices.Add(b);
                    string id = Scalar.Text(b["method"]);
                    if (id == null || !(methodRates ??= new Dictionary<string, double>()).TryGetValue(id, out rate))
                    {
                        var alias = tables.Find("methodsteps", id);
                        string technique;
                        if (Scalar.Text(alias?["group"]) == "alias") technique = Scalar.Text(alias["parts"][0]);
                        else if (id == null) technique = null;
                        else
                        {
                            int plus = id.IndexOf('+');
                            technique = plus < 0 ? id : id.Substring(0, plus);
                        }
                        rate = Scalar.OptionalReal(tables.Find("methods", technique)?["bureaucracy"]) ?? 0;
                        if (rate == 0) rate = 10;
                        if (id != null) methodRates[id] = rate;
                    }
                }
                if (!unitResolved[kind])
                {
                    var row = tables.Find("buildings", type);
                    kindUnit[kind] = !tables.Has("methods") && Scalar.OptionalReal(row["jobsPerLevel"]) > 0 ? Scalar.Real(row["jobsPerLevel"]) : 1;
                    unitResolved[kind] = true;
                }
                double unit = kindUnit[kind];
                double run = (BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0);
                double minimum = Minimum(w, b["runFill"], Minimum(w, b["inFill"], 1));
                double plan;
                PublicServices.Apply(kind, BuildingMetrics.StateOf(b), unit,
                    Scalar.OptionalFlag(b["closed"]) != true && Scalar.OptionalFlag(b["mothballed"]) != true,
                    Scalar.Real(b["capacity"]), run, plan = BuildingMetrics.Read(b,BuildingMetrics.Field.RunPlan) ?? run,
                    BuildingMetrics.Read(b,BuildingMetrics.Field.StaffFill) ?? 1, rate, minimum, owner, admin, trade, tax, output);
                if (kind == 7) officeRuns.Add(plan);
            }
            int offset = 0;
            for (int k = 0; k < offices.Count; k++)
                offices[k]["admin"] = new JObject { ["effective"] = output[offset++], ["rate"] = output[offset++],
                    ["points"] = output[offset++], ["staff"] = output[offset++], ["inputs"] = output[offset++],
                    ["run"] = officeRuns[k] };

            Transactions.AdvanceServices(w, 7 - (Scalar.OptionalInteger(state["institutionDays"]) ?? 0), false);
            Array.Clear(w.Column(svc["places"]), 0, S);
            for (int s = 0; s < S; s++) trade[s] = Math.Min(2, trade[s]);
            Array.Copy(trade, w.Column(svc["tradeSchool"]), S);
            Array.Copy(tax, w.Column(svc["collectCap"]), S);
            var H = state["households"];
            var heads = w.Column<double>(H["heads"]);
            int P = heads.Length / S;
            var bureau = state["bureau"] as JObject;
            if (bureau?["produced"] is not JArray prod || prod.Count != N || bureau["k"] is not JArray scales || scales.Count != S)
            {
                var scale = new JArray();
                for (int s = 0; s < S; ++s)
                {
                    double total = 0;
                    for (int p = 0; p < P; ++p) total += heads[s * P + p];
                    double pop = Scalar.OptionalReal(tables["states"][s]["pop"]) ?? 0;
                    scale.Add(pop > 0 && total > 0 ? pop / total : 1);
                }
                state["bureau"] = bureau = new JObject { ["k"] = scale };
            }
            var wealth = H["wl"] == null ? null : w.Column(H["wl"]);
            var values = wealth as double[];
            if (wealth != null && values == null) values = NativeWorld.Numbers(wealth);
            var rows = new double[N * 15];
            int index = 0;
            var laws = state["nations"];
            // Tokens and columns resolved at the point nation 0 first touched them in the reference order, then reused.
            ColumnReader eduR = null, bureaucracyR = null, healthR = null;
            var research = new BlocDiscounts(w);
            JToken sizes = null, schoolsLv = null, workLv = null, socLv = null, healthLv = null, policeLv = null, homeLv = null;
            for (int n = 0; n < N; n++)
            {
                bool firstNation = n == 0;
                if (firstNation) eduR = new ColumnReader(w, laws["education"] ?? state["progress"]["eduLaw"]);
                int edu = (int)eduR.At(n);
                rows[index++] = edu;
                if (firstNation) sizes = state["schools"]["size"];
                rows[index++] = Scalar.Real(sizes[n]);
                if (firstNation) bureaucracyR = new ColumnReader(w, laws["bureaucracy"]);
                rows[index++] = bureaucracyR.At(n) == 3 ? 1 : 0;

                double schoolDiscount = Discount(edu) + research.Get(n);
                if (firstNation) schoolsLv = state["schools"]?["level"];
                rows[index++] = Scalar.OptionalReal(schoolsLv?[n]) ?? 0;
                rows[index++] = schoolDiscount;

                if (firstNation) workLv = state["workplace"]?["level"];
                rows[index++] = Scalar.OptionalReal(workLv?[n]) ?? 0;
                rows[index++] = 0;

                if (firstNation) socLv = state["socsec"]?["level"];
                rows[index++] = Scalar.OptionalReal(socLv?[n]) ?? 0;
                rows[index++] = 0;

                if (firstNation) healthR = new ColumnReader(w, laws["healthSystem"]);
                double healthDiscount = Discount((int)healthR.At(n));
                if (firstNation) healthLv = state["health"]?["level"];
                rows[index++] = Scalar.OptionalReal(healthLv?[n]) ?? 0;
                rows[index++] = healthDiscount;

                if (firstNation) policeLv = state["security"]["police"]?["level"];
                rows[index++] = Scalar.OptionalReal(policeLv?[n]) ?? 0;
                rows[index++] = 0;

                if (firstNation) homeLv = state["security"]["home_affairs"]?["level"];
                rows[index++] = Scalar.OptionalReal(homeLv?[n]) ?? 0;
                rows[index++] = 0;
            }
            var levels = new double[N];
            for (int bi = 0; bi < buildings.Count; bi++)
            {
                var b = buildings[bi];
                double amount = TreasuryLevels(b);
                if (amount == 0) continue;
                int n = (int)owner[BuildingMetrics.StateOf(b)];
                if (n >= 0) levels[n] += amount;
            }
            var kToken = bureau["k"];
            double[] k = null;
            if (kToken is JArray kArray)
            {
                bool plain = true;
                for (int i = 0, c = kArray.Count; i < c; i++)
                    if (!(kArray[i] is JValue)) { plain = false; break; }
                if (plain)
                {
                    k = new double[kArray.Count];
                    for (int i = 0; i < k.Length; i++) k[i] = kArray[i].Value<double>();
                }
            }
            if (k == null) k = kToken.Values<double>().ToArray();
            PublicServices.Access(owner, P, 6, heads, values, k,
                admin, rows, levels, Rates, WealthRates, w.Column<double>(svc["schoolRate"]),
                out var produced, out var used, out var deficit, out var surplus);
            bureau["produced"] = new JArray(produced);
            bureau["used"] = new JArray(used);
            bureau["d"] = new JArray(deficit);
            bureau["s"] = new JArray(surplus);
        }
    }
}
```