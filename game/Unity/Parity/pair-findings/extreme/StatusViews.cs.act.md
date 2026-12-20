# StatusViews.cs (act)

- C# file: `Unity/Assets/Simulation/Native/StatusViews.cs`
- JavaScript reference: `ui/screens/topbar.js`
- Model: claude-opus-5-5 (high effort); 18400 tokens in, 22536 out, about $0.52
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Population head loop (hot-path restructuring / data layout).** Each state×profession cell used to make up to five `At(...)` calls. Every call did two string-keyed `JObject` lookups and a `world.Column(...)` conversion before reading one element. The columns `rad`, `loy`, `fE`, `pop.lit` and `lit0`, plus the per-state `famState` and `unrest`, are now fetched once into local `Array`s and the loop reads elements directly. Each column is fetched lazily at the exact point where the original first called it, so the first-call order is unchanged. Estimated **10–50× on this loop** (unmeasured); it is usually the largest cost in `Status()`.
2. **Growth goods × own-states loop (hot-path restructuring).** `At("markets","demand",…)` ran inside a nested goods × states loop, and `base`/`price` ran once per good. These are now three lazily hoisted columns. `gdpQ` and `pxQ` are also fetched once. Estimated **10–30× on `Growth`** (unmeasured).
3. **`Best` and `standingRank` (allocations / boxing).** `Cast<object>().Select(Convert.ToDouble).Append(0).Max()` boxed every element and ran through LINQ iterators. It is now a typed loop that switches on the exact array type. It keeps `Enumerable.Max` semantics exactly: first value, NaN replaced by later values, strict `>`, and `0` appended last. Unknown element types fall back to `Convert.ToDouble`, so the same exceptions are thrown. `Best(standing)` was computed twice and is now computed once. `Value(standing,n)`, which was re-evaluated for every element inside `Count`, is now hoisted. Estimated **5–15× for these parts** (unmeasured).
4. **Repeated column fetches in `Status` (hoisting).** The `banks.conf`, `research.rate`, `nations.outputYear`, `politics.clout`/`mood` and `verdict.rank` columns are each fetched once instead of two or more times. In `Population`, the `jobless`, `onPlotS`, `uOverride` and `labour` columns are fetched once and summed with plain loops instead of `Sum` lambdas over `At`. Estimated **2–4× for that code** (unmeasured).
5. **Watch prices (hoisting).** `t["goods"]` and the price column are fetched once instead of once per good. Estimated **2–5× for `Watch`** (unmeasured).
6. **Constructor and fiscal queue (allocations).** `Enumerable.Range().Where().ToArray()`, which allocated a closure and iterators, is now a two-pass loop. The fiscal queue `Count(lambda)` is now a `foreach` count. Estimated **2–3× for these bits** (unmeasured, small in absolute terms).
7. **Phase lookup (allocations).** The phase-name array was allocated on every `Status()` call and is now a `static readonly` field. `ElementAtOrDefault` is replaced by an explicit bounds check with identical semantics. Negligible gain.

## Risks

- **Changes 1, 2, 4 and 5 depend on `world.Column(...)` being deterministic.** It must return stable contents for an unchanged state object and must not reuse buffers. The original already relies on this: it holds `heads`, `spend` and `owner` across other `Column` calls. If `Column` can throw for malformed data, the first-call order of each column is preserved.
- **Change 5 also assumes `t["goods"]` returns the same table on each call.** This is a pure indexer read.
- **Not done: caching columns across `Status`, `Watch` and `Outliner` (in another file).** `construction.WorksQueue` runs between them and might change state, so this needs a guarantee from `NativeWorld`/`ConstructionViews` before it is safe.

## Optimised file

```csharp
using System;
using System.Linq;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class StatusViews
    {
        readonly ConstructionViews construction;
        readonly bool ownHistory;

        public StatusViews(ConstructionViews existing = null)
        {
            construction = existing ?? new ConstructionViews();
            ownHistory = existing == null;
        }

        public void Record(NativeWorld w, int n, JObject scratch, JArray reasons)
        {
            if (ownHistory) construction.Record(w,n,scratch,reasons);
        }
        public void Read(NativeWorld w, int n, string panel, JObject view)
        {
            if (panel=="ui/watch" || panel?.StartsWith("ui/watch|",StringComparison.Ordinal)==true)
            {
                foreach (var item in new Reader(w,n).Watch().Properties()) view[item.Name]=item.Value;
                return;
            }
            if (!string.IsNullOrEmpty(panel)) return;
            var reader = new Reader(w, n);
            view["statusUI"] = reader.Status();
            view["watch"] = reader.Watch();
            view["outliner"] ??= new JObject();
            reader.Outliner((JObject)view["outliner"],construction.WorksQueue(w,n));
        }

        sealed partial class Reader
        {
            static readonly string[] Phases = { "recovery", "expansion", "overheating", "panic", "depression" };

            readonly NativeWorld world;
            readonly JObject state;
            readonly GameTables t;
            readonly int n, week, capital;
            readonly int[] own;
            int underway;

            public Reader(NativeWorld w, int nation)
            {
                world = w;
                state = w.State;
                t = NativeData.Tables(w.Data);
                n = nation;
                week = (int)state["week"];
                var owner = w.Column<int>(state["states"]["nation"]);
                int c = 0;
                for (int i = 0; i < owner.Length; i++) if (owner[i] == n) c++;
                var list = new int[c];
                for (int i = 0, j = 0; i < owner.Length; i++) if (owner[i] == n) list[j++] = i;
                own = list;
                capital = t["states"].IndexOf((string)t["nations"][n]["capital"] ?? "");
                if (state["sites"] is JArray sites)
                    foreach (var site in sites)
                    {
                        int s = (int)site["state"];
                        if ((bool?)site["done"] == true || (bool?)site["abandoned"] == true || owner[s] != n) continue;
                        underway++;
                    }
            }

            Array Col(string section, string key) =>
                (state[section] as JObject)?[key] is JObject column ? world.Column(column) : null;
            static double? Value(Array a, int i) =>
                a != null && i >= 0 && i < a.Length ? NativeWorld.NumberAt(a, i) : (double?)null;
            public double? At(string section, string key, int i) => Value(Col(section,key),i);

            [MethodImpl(MethodImplOptions.AggressiveInlining)]
            static void MaxStep(ref double value, ref bool has, double x)
            {
                if (has) { if (x > value || double.IsNaN(value)) value = x; }
                else { value = x; has = true; }
            }

            // Same result as a.Cast<object>().Select(x => Convert.ToDouble(x)).Append(0).Max()
            static double? Best(Array a)
            {
                if (a == null) return null;
                double value = 0; bool has = false;
                var type = a.GetType();
                if (type == typeof(double[])) { var d = (double[])a; for (int i = 0; i < d.Length; i++) MaxStep(ref value, ref has, d[i]); }
                else if (type == typeof(float[])) { var d = (float[])a; for (int i = 0; i < d.Length; i++) MaxStep(ref value, ref has, d[i]); }
                else if (type == typeof(int[])) { var d = (int[])a; for (int i = 0; i < d.Length; i++) MaxStep(ref value, ref has, d[i]); }
                else if (type == typeof(sbyte[])) { var d = (sbyte[])a; for (int i = 0; i < d.Length; i++) MaxStep(ref value, ref has, d[i]); }
                else if (type == typeof(byte[])) { var d = (byte[])a; for (int i = 0; i < d.Length; i++) MaxStep(ref value, ref has, d[i]); }
                else if (type == typeof(short[])) { var d = (short[])a; for (int i = 0; i < d.Length; i++) MaxStep(ref value, ref has, d[i]); }
                else if (type == typeof(ushort[])) { var d = (ushort[])a; for (int i = 0; i < d.Length; i++) MaxStep(ref value, ref has, d[i]); }
                else if (type == typeof(long[])) { var d = (long[])a; for (int i = 0; i < d.Length; i++) MaxStep(ref value, ref has, d[i]); }
                else foreach (object x in a) MaxStep(ref value, ref has, Convert.ToDouble(x));
                MaxStep(ref value, ref has, 0);
                return value;
            }

            // Same result as a.Cast<object>().Count(x => Convert.ToDouble(x) > v)
            static int CountAbove(Array a, double v)
            {
                int c = 0;
                var type = a.GetType();
                if (type == typeof(double[])) { var d = (double[])a; for (int i = 0; i < d.Length; i++) if (d[i] > v) c++; }
                else if (type == typeof(float[])) { var d = (float[])a; for (int i = 0; i < d.Length; i++) if ((double)d[i] > v) c++; }
                else if (type == typeof(int[])) { var d = (int[])a; for (int i = 0; i < d.Length; i++) if ((double)d[i] > v) c++; }
                else if (type == typeof(sbyte[])) { var d = (sbyte[])a; for (int i = 0; i < d.Length; i++) if ((double)d[i] > v) c++; }
                else if (type == typeof(byte[])) { var d = (byte[])a; for (int i = 0; i < d.Length; i++) if ((double)d[i] > v) c++; }
                else if (type == typeof(short[])) { var d = (short[])a; for (int i = 0; i < d.Length; i++) if ((double)d[i] > v) c++; }
                else if (type == typeof(ushort[])) { var d = (ushort[])a; for (int i = 0; i < d.Length; i++) if ((double)d[i] > v) c++; }
                else if (type == typeof(long[])) { var d = (long[])a; for (int i = 0; i < d.Length; i++) if ((double)d[i] > v) c++; }
                else foreach (object x in a) if (Convert.ToDouble(x) > v) c++;
                return c;
            }

            static void Put(JObject row, string key, double? value)
            {
                if (value.HasValue) row[key] = value.Value;
            }

            public JObject Watch()
            {
                var prices = new JObject();
                var result = new JObject { ["prices"] = prices };
                if (own.Length == 0) return result;
                int s = Array.IndexOf(own, capital) >= 0 ? capital : own[0];
                result["place"] = t["states"][s]["name"];
                result["stateId"] = t["states"][s]["id"];
                var goods = t["goods"];
                int width = goods.Count;
                Array price = width > 0 ? Col("markets","price") : null;
                for (int g = 0; g < width; g++)
                    prices[(string)goods[g]["id"]] = Value(price,s*width+g);
                return result;
            }

            public JObject Status()
            {
                var m = new JObject { ["nid"] = t["nations"][n]["id"] };
                var treasury = new JObject { ["cash"] = At("nations","treasury",n), ["week"] = null };
                int count = (int)state["dims"]["nNations"];
                var spend = Col("flows","spendWeek");
                var tax = Col("flows","taxWeek");
                double Sum(Array column)
                {
                    int width = column.Length / count;
                    double sum = 0;
                    for (int i = 0; i < width; i++) sum += Value(column,n*width+i) ?? 0;
                    return sum;
                }
                if (spend != null)
                {
                    double cost = Sum(spend);
                    treasury["spend"] = cost;
                    if (tax != null && tax.Length % count == 0 && spend.Length % count == 0)
                        treasury["week"] = Sum(tax) + (At("flows","levyWeek",n) ?? 0) + (At("flows","mintWeek",n) ?? 0) - cost;
                }
                m["treasury"] = treasury;
                var credit = new JObject { ["panic"] = 0, ["strain"] = 0, ["on"] = false };
                if (state["fin"] is JObject && state["banks"] is JObject)
                {
                    var conf = Col("banks","conf");
                    Put(credit,"conf",Value(conf,n));
                    credit["on"] = conf != null;
                    if (At("banks","phase",n) is double phase)
                    {
                        int p = (int)phase;
                        credit["phase"] = p >= 0 && p < Phases.Length ? Phases[p] : null;
                    }
                    credit["panic"] = At("banks","panic",n) ?? 0;
                    credit["strain"] = Math.Max(0,(At("banks","strainUntil",n) ?? 0) - week);
                    credit["bankRate"] = At("central","on",n) > 0 ? At("central","rate",n) :
                        (double?)(state["continent"] as JObject)?["rate"] ?? .05;
                }
                m["credit"] = credit;
                var groups = t.Rows("interest_groups").ToArray();
                var clout = Col("politics","clout");
                if (clout != null && groups.Length > 0)
                {
                    var voices = new JArray();
                    Array mood = null;
                    bool moodReady = false;
                    for (int k = 0; k < groups.Length; k++)
                    {
                        int index = n * groups.Length + k;
                        var group = new JObject { ["id"] = groups[k]["id"] };
                        Put(group,"voice",Value(clout,index));
                        if (!moodReady) { mood = Col("politics","mood"); moodReady = true; }
                        Put(group,"mood",Value(mood,index));
                        voices.Add(group);
                    }
                    m["voice"] = voices;
                }
                var research = new JObject();
                var rate = Col("research","rate");
                Put(research,"rp",Value(rate,n));
                Put(research,"best",Best(rate));
                var queue = Col("research","queue");
                if (queue != null)
                {
                    int idx = (int)(Value(queue,n*queue.Length/count) ?? -1);
                    if (idx >= -1) research["studying"] = idx >= 0 ? t.Rows("techs").ElementAtOrDefault(idx)?["id"] : null;
                }
                m["research"] = research;
                var standing = Col("verdict","standing") ?? Col("progress","standing");
                double? standingBest = Best(standing);
                Put(m,"standingBest",standingBest);
                if (standingBest > 0)
                {
                    double? mine = Value(standing,n);
                    Put(m,"standing",mine);
                    if (mine > 0)
                        m["standingRank"] = 1 + CountAbove(standing, mine.Value);
                }
                var econ = new JObject();
                var output = Col("nations","outputYear");
                Put(econ,"gdp",Value(output,n));
                Put(econ,"gdpBest",Best(output));
                Put(econ,"debt",At("nations","debt",n));
                Put(econ,"rev",At("nations","revenueYear",n));
                Growth(econ);
                m["econ"] = econ;
                Population(m);
                m["display"] = Display(m);
                var rankCol = Col("verdict","rank");
                int rank = (int)(Value(rankCol,n) ?? 0);
                m["rank"] = rank < 0 && rankCol is sbyte[] ? rank + 256 : rank;
                int waiting = 0;
                if ((state["fiscal"] as JObject)?["queue"] is JArray fq)
                    foreach (var x in fq)
                        if ((int?)x["nation"] == n) waiting++;
                m["works"] = new JObject { ["underway"] = underway, ["waiting"] = waiting };
                return m;
            }

            void Growth(JObject econ)
            {
                var records = Col("nations","wkQ");
                if (records == null || !((double?)econ["gdp"] > 0)) return;
                int age = 0, slot = -1;
                Array gdpQ = null;
                bool gdpQReady = false;
                for (int i = 5*n; i < 5*n+5; i++)
                {
                    int recorded = (int)Value(records,i).Value;
                    int weeks = week - recorded;
                    if (recorded >= 0 && weeks >= 13 && weeks <= 52 && weeks > age)
                    {
                        if (!gdpQReady) { gdpQ = Col("nations","gdpQ"); gdpQReady = true; }
                        if (Value(gdpQ,i) > 0) { age = weeks; slot = i; }
                    }
                }
                if (slot < 0) return;
                econ["gReal"] = null;
                if (capital < 0) return;
                var pxQ = Col("nations","pxQ");
                if (!(Value(pxQ,slot) > 0)) return;
                int width = t["goods"].Count;
                double a = 0, b = 0;
                Array demand = null, basisCol = null, priceCol = null;
                bool ready = false;
                int[] mine = own;
                int capBase = capital * width;
                for (int g = 0; g < width; g++)
                {
                    if (MarketOrder.ServiceSlot(t,g)) continue;
                    if (!ready)
                    {
                        demand = mine.Length > 0 ? Col("markets","demand") : null;
                        basisCol = Col("markets","base");
                        priceCol = Col("markets","price");
                        ready = true;
                    }
                    double want = 0;
                    for (int k = 0; k < mine.Length; k++) want += Value(demand,mine[k]*width+g) ?? 0;
                    double basis = Value(basisCol,capBase+g) ?? 0;
                    double price = Value(priceCol,capBase+g) ?? 0;
                    if (want > 0 && basis > 0 && price > 0) { a += price * want; b += basis * want; }
                }
                if (b > 0)
                {
                    double ratio = (double)econ["gdp"] / Value(gdpQ,slot).Value;
                    double prices = (a / b) / Value(pxQ,slot).Value;
                    econ["gReal"] = DMath.Pow(ratio / prices,52d / age) - 1;
                }
            }

            void Population(JObject m)
            {
                var jobs = new JObject { ["works"] = At("fiscal","works",n) > 0 ? 1 : 0 };
                int[] mine = own;
                var jl = Col("households","jobless");
                if (jl != null)
                {
                    double sum = 0;
                    for (int k = 0; k < mine.Length; k++) sum += Value(jl,mine[k]) ?? 0;
                    jobs["count"] = sum;
                }
                var op = Col("households","onPlotS");
                if (op != null)
                {
                    double sum = 0;
                    for (int k = 0; k < mine.Length; k++) sum += Value(op,mine[k]) ?? 0;
                    jobs["onPlot"] = sum;
                }
                var uo = Col("fiscal","uOverride");
                if (uo != null)
                {
                    double workers = 0, unemployed = 0;
                    Array labour = mine.Length > 0 ? Col("households","labour") : null;
                    for (int k = 0; k < mine.Length; k++)
                    {
                        int s = mine[k];
                        double force = Math.Max(0,Value(labour,s) ?? 0);
                        double rate = Value(uo,s) ?? -1;
                        if (rate < 0) rate = force > 0 ? Math.Min(1,Math.Max(0,(Value(jl,s) ?? 0) / force)) : 0;
                        workers += force;
                        unemployed += force * rate;
                    }
                    jobs["rate"] = workers > 0 ? unemployed / workers : 0;
                }
                m["jobless"] = jobs;
                var food = new JObject();
                var people = new JObject();
                m["food"] = food;
                m["people"] = people;
                var heads = Col("households","heads");
                if (heads == null || mine.Length == 0) return;
                int width = heads.Length / (int)state["dims"]["nStates"];
                bool pop = state["pop"] is JObject;
                Array litCol = null;
                bool lit = false;
                if (pop && (bool?)state["pop"]["on"] == true)
                {
                    litCol = Col("pop","lit");
                    lit = litCol?.Length == heads.Length;
                }
                Array radCol = Col("politics","rad"), loyCol = null;
                bool political = false;
                if (radCol?.Length == heads.Length)
                {
                    loyCol = Col("politics","loy");
                    political = loyCol?.Length == heads.Length;
                }
                int step = Math.Min(3,Math.Max(0,(int)(At("nations","poorRelief",n) ?? 0)));
                double size = At("socsec","size",n) ?? 2;
                double bonus = (At("health","food",n) ?? 0) + (step == 0 || size <= 0 ? 0 : Math.Max(1,Math.Min(5,size)) * (step == 3 ? .03 : .02));
                double total = 0, reading = 0, unrest = 0, rad = 0, loy = 0, starving = 0, worst = -1;
                int famines = 0, worstState = mine[0];
                Array fE = null, lit0 = null, famCol = null, unrestCol = null;
                bool fEReady = false, lit0Ready = false, stateReady = false;
                for (int k = 0; k < mine.Length; k++)
                {
                    int s = mine[k];
                    double h = 0, hungry = 0, educated = 0;
                    int baseIndex = s * width;
                    for (int p = 0; p < width; p++)
                    {
                        int i = baseIndex + p;
                        double count = Value(heads,i) ?? 0;
                        h += count;
                        if (political)
                        {
                            rad += count * (Value(radCol,i) ?? 0);
                            loy += count * (Value(loyCol,i) ?? 0);
                        }
                        if (count <= 0) continue;
                        if (!fEReady) { fE = Col("households","fE"); fEReady = true; }
                        if ((Value(fE,i) ?? 1) + bonus < .4) hungry += count;
                        double edu;
                        if (lit) edu = Value(litCol,i).Value;
                        else
                        {
                            if (!lit0Ready) { lit0 = Col("households","lit0"); lit0Ready = true; }
                            edu = Value(lit0,s) ?? .30;
                        }
                        educated += count * edu;
                    }
                    total += h;
                    double share = h > 0 ? hungry / h : 0;
                    starving += h * share;
                    if (share > worst) { worst = share; worstState = s; }
                    if (!stateReady)
                    {
                        famCol = Col("pop","famState");
                        unrestCol = Col("politics","unrest");
                        stateReady = true;
                    }
                    if (Value(famCol,s) > 0) famines++;
                    if (h > 0) reading += h * (educated / h);
                    unrest += h * (Value(unrestCol,s) ?? 0);
                }
                people["pop"] = total;
                if (pop)
                {
                    food["starving"] = total > 0 ? starving / total : 0;
                    food["famines"] = famines;
                    food["state"] = t["states"][worstState]["id"];
                    if (total > 0) people["literacy"] = reading / total;
                }
                if (total > 0 && unrestCol != null) people["unrest"] = unrest / total;
                if (total > 0 && political) { people["rad"] = rad / total; people["loy"] = loy / total; }
            }
        }
    }
}
```