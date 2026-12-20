# NativePublicWorks.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePublicWorks.cs`
- JavaScript reference: `core/ai/gaps.js`
- Model: claude-opus-5-5 (high effort); 17029 tokens in, 11636 out, about $0.30
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

1. **Changes**

1. **Algorithmic complexity, `Works` district loop.** Each district used to scan every site to sum the crews of its live works sites, which is O(districts × sites). Sites are now bucketed by `state` once, lazily, at the same point the original would first scan them. Each district then walks only its own bucket, in the original site order, so the floating-point summation order is unchanged. The index is rebuilt after every `StartSite` call, and also if `state["sites"]` is replaced, because the original rescanned each time. Expected speedup on that loop is about 10–100× for typical site and district counts (estimate, unmeasured).
2. **Algorithmic complexity and allocations, `ChooseWorks` leg pick.** `OrderByDescending(...).ThenByDescending(...).ThenBy(...).FirstOrDefault()` did a full stable sort with buffer and key arrays. It is replaced by one pass that keeps the best leg. The comparison is the same three-key `CompareTo`, including NaN ordering, and the earliest element wins ties, exactly as a stable sort's first element would. All three keys are still evaluated for every leg. Expected 2–5× on that call, with no allocations (estimate, unmeasured).
3. **Hot-path hoisting, `Works` and `GovernmentGap`.** The nested lookups `state["states"]["nation"]` and `state["households"]["labour"]` were repeated for every district or site. They are now fetched once, lazily at their first original use, so a missing key still throws at the same point. Expect roughly 1.1–1.3× on those loops (estimate, unmeasured).
4. **Allocations.** The bucket lists are cleared and reused on rebuild rather than reallocated. This is a small gain in GC pressure (estimate, unmeasured).

`Fund`, `Live`, the alert and reason objects, and the `legs` fallback branch are left as they were. They are either not hot or their LINQ/Newtonsoft conversion semantics (`Values<string>`) are safer kept verbatim.

2. **Risks**

- **Site index (change 1):** results stay identical only if nothing called inside the district loop mutates `state["sites"]` or a site's `state`/`done`/`abandoned`/`ownerType`/`purpose` fields, other than `StartSite`. The calls in question are `Unemp`, `ChooseWorks`/`LegsAt`, `ProjectCost` and `CapacityFor`. The index is rebuilt after `StartSite` and when the array reference changes. A read-only contract for the other calls cannot be verified from this file.
- **Leg pick (change 2):** if `Scalar.Real` or `Scalar.Integer` throws on a malformed leg, a different key's exception may surface first, because the original sorter computes all keys level by level. Normal results are identical.

3. **Optimised file**

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePublicServices
    {
        public static double GovernmentGap(NativeWorld w, int n)
        {
            var state = w.State;
            double staffed = NativeInvestment.CapacityFor(w, n).Staffed;
            double share = state["politics"] is JObject ? Read(w, state["lawFx"]?["stateBuild"], n) : 0;
            double government = 0, other = 0;
            JToken nationTok = null;
            bool nationFetched = false;
            foreach (JObject site in state["sites"])
            {
                int s = Scalar.Integer(site["state"]);
                if (Scalar.OptionalFlag(site["done"]) == true || Scalar.OptionalFlag(site["abandoned"]) == true) continue;
                if (!nationFetched) { nationTok = state["states"]["nation"]; nationFetched = true; }
                if (Read(w, nationTok, s) != n) continue;
                double plan = NativeServices.SitePlan(w, site);
                if (Scalar.OptionalInteger(site["ownerType"]) == 4 && Scalar.Text(site["purpose"]) == "state") government += plan;
                else
                {
                    double price = NativeInvestment.CPPrice(w, s);
                    double cash = (Scalar.OptionalReal(site["cash"]) ?? 0) + (Scalar.OptionalReal(site["credit"]) ?? 0);
                    other += price > 0 ? Math.Min(plan, Math.Max(0, cash) / price) : plan;
                }
            }
            return Math.Max(0, Math.Max(staffed * share, staffed - other) - government);
        }

        static bool Live(JToken site) => Scalar.OptionalFlag(site["done"]) != true && Scalar.OptionalFlag(site["abandoned"]) != true &&
            Scalar.OptionalInteger(site["ownerType"]) == 4 && Scalar.Text(site["purpose"]) == "works";

        static string ChooseWorks(NativeWorld w, GameTables tables, int n, int s, out JToken line, out double bulk)
        {
            line = null;
            bulk = 0;
            if (tables.Find("buildings", "railway") != null && NativeConstruction.BuildingOpen(w, n, "railway"))
            {
                if (!tables.Has("methods")) return "railway";
                var recipes = Recipes.Shared(tables);
                int rail = recipes.ServiceIndex("railfreight");
                var recipe = recipes.ForType("railway");
                bulk = (recipe.Outputs.FirstOrDefault(x => x.IsService && x.Index == rail)?.PerCapacity ?? 0) / .0125;
                if (w.State["legs"] is JObject && bulk > 0)
                {
                    // single pass equivalent of OrderByDescending(gap).ThenByDescending(want).ThenBy(leg).FirstOrDefault()
                    JToken best = null;
                    double bestGap = 0, bestWant = 0;
                    int bestLeg = 0;
                    foreach (JToken x in NativeConstruction.LegsAt(w, tables, s))
                    {
                        double g = Scalar.Real(x["gap"]);
                        double wt = Scalar.Real(x["want"]);
                        int l = Scalar.Integer(x["leg"]);
                        if (best == null)
                        {
                            best = x; bestGap = g; bestWant = wt; bestLeg = l;
                            continue;
                        }
                        int c = g.CompareTo(bestGap);              // descending: better when > 0
                        if (c == 0)
                        {
                            c = wt.CompareTo(bestWant);            // descending
                            if (c == 0) c = bestLeg.CompareTo(l);  // ascending: better when l < bestLeg
                        }
                        if (c > 0) { best = x; bestGap = g; bestWant = wt; bestLeg = l; }
                    }
                    line = best;
                    if (Scalar.OptionalReal(line?["gap"]) > 0) return "railway";
                    line = null;
                }
                else
                {
                    string id = Scalar.Text(tables["states"][s]["id"]);
                    if (tables.Rows("legs").Any(l => (Scalar.Text(l["from"]) == id || Scalar.Text(l["to"]) == id) &&
                        l["modes"] is JArray modes && modes.Values<string>().Contains("rail"))) return "railway";
                }
            }
            if (tables.Find("buildings", "wagons") != null) return "wagons";
            return tables.Find("buildings", "wagonyard") != null ? "wagonyard" : null;
        }

        static void IndexSitesByState(JToken sites, Dictionary<int, List<JToken>> map)
        {
            foreach (var list in map.Values) list.Clear();
            foreach (var site in sites)
            {
                int st = Scalar.Integer(site["state"]);
                if (!map.TryGetValue(st, out var list)) { list = new List<JToken>(); map[st] = list; }
                list.Add(site);
            }
        }

        public static void Works(NativeWorld w, JArray reasons, JObject scratch, int n, int nextMonth, List<int> districts = null)
        {
            var state = w.State;
            var f = state["fiscal"];
            var tables = NativeData.Tables(w.Data);
            string id = Scalar.Text(tables["nations"][n]["id"]);
            var actor = new JObject { ["type"] = "nation", ["id"] = id };
            var works = w.Column<byte>(f["works"]);
            var prev = w.Column<double>(f["avg3Prev"]);
            int week = Scalar.Integer(state["week"]);
            double avg = NativePublicFinance.AvgU(w,n,3), previous = prev[n];
            prev[n] = avg;
            if (Read(w,f["forced"],n) != 0) works[n] = 0;
            else if (Read(w,f["auto"],n) == 0)
            {
                if (avg > .07 && !(previous > .07))
                    ((JArray)state["alerts"]).Add(new JObject { ["week"] = week, ["kind"] = "works-advice",
                        ["nation"] = id, ["avg3"] = avg });
            }
            else if (works[n] == 0 ? avg > .07 : avg < .055)
            {
                bool enable = works[n] == 0;
                works[n] = (byte)(enable ? 1 : 0);
                reasons.Add(new JObject { ["week"]=week, ["kind"]="budget", ["actor"]=actor,
                    ["act"]=enable ? "works_on" : "works_off", ["amount"]=avg,
                    ["because"]=new JArray { new JObject { ["factor"]="unemployment_avg3", ["value"]=avg },
                    new JObject { ["factor"]="threshold", ["value"]=enable ? .07 : .055 } } });
            }

            var jobs = w.Column<double>(f["jobs"]);
            double level = NativePublicFinance.LevelOf(w,n,8), crew = tables.Has("methods") ? 20 : 1;
            int count = districts?.Count ?? jobs.Length;

            JToken nationTok = null, labourTok = null;
            bool nationFetched = false, labourFetched = false;

            // per-state buckets of sites (in original order), built lazily and invalidated after StartSite
            Dictionary<int, List<JToken>> byState = null;
            JToken indexedSites = null;
            bool indexValid = false;

            for (int i = 0; i < count; i++)
            {
                int s = districts == null ? i : districts[i];
                if (districts == null)
                {
                    if (!nationFetched) { nationTok = state["states"]["nation"]; nationFetched = true; }
                    if (Read(w,nationTok,s) != n) continue;
                }
                if (!labourFetched) { labourTok = state["households"]["labour"]; labourFetched = true; }
                double labour = Math.Max(0,Read(w,labourTok,s));
                double u = NativePublicFinance.Unemp(w,s);
                double target = works[n] == 1 ? level * .6 * Math.Max(0, u - .03) * labour / crew : 0;
                jobs[s] += .25 * (target - jobs[s]);
                if (works[n] != 1) continue;

                var sitesTok = state["sites"];
                if (!indexValid || !ReferenceEquals(sitesTok, indexedSites))
                {
                    if (byState == null) byState = new Dictionary<int, List<JToken>>();
                    IndexSitesByState(sitesTok, byState);
                    indexedSites = sitesTok;
                    indexValid = true;
                }
                double live = 0;
                if (byState.TryGetValue(s, out var bucket))
                {
                    for (int k = 0; k < bucket.Count; k++)
                    {
                        var site = bucket[k];
                        if (Live(site))
                            live += Math.Min(Scalar.OptionalReal(site["rate"]) ?? 20, Math.Max(0, Scalar.Real(site["crewWeeks"]) - Scalar.Real(site["workDone"])));
                    }
                }
                double gap = jobs[s] - live;
                if (!(gap >= Math.Max(1, .05 * jobs[s]))) continue;
                string type = ChooseWorks(w, tables, n, s, out var line, out var bulk);
                if (type == null) continue;
                var row = tables["buildings"][type];
                double cpu = Scalar.OptionalReal((row["output"]?.Type == JTokenType.String ? row["buildLabourWeeks"] : row["build"]?["crewWeeks"])) ?? 0;
                if (!(cpu > 0)) continue;
                double size = gap * Math.Max(1, Math.Ceiling(cpu / 20)) / cpu;
                if (line != null) size = Math.Min(size, Scalar.Real(line["size"]) * Scalar.Real(line["gap"]) / bulk);
                if (!(size > 0)) continue;
                var spec = new JObject { ["state"]=s, ["type"]=type, ["owner"]=n, ["ownerType"]=4, ["purpose"]="works",
                    ["size"]=size, ["cost"]=NativeInvestment.ProjectCost(w,type,s,size), ["equity"]=0, ["loan"]=0, ["bank"]=-1,
                    ["priority"]=false };
                if (line != null) { spec["leg"] = line["leg"]; spec["end"] = line["end"]; }
                int index = NativeConstruction.StartSite(w,reasons,scratch,spec);
                indexValid = false; // sites may have changed: rescan on next use, as the original did every district
                reasons.Add(new JObject { ["week"]=week, ["kind"]="invest", ["actor"]=actor, ["act"]="build",
                    ["target"]=new JObject { ["type"]="building", ["id"]=type }, ["where"]=new JObject { ["state"]=s },
                    ["amount"]=size, ["site"]=index, ["because"]=new JArray { new JObject { ["factor"]="crews_target",
                    ["value"]=jobs[s] }, new JObject { ["factor"]="crews_live", ["value"]=live },
                    new JObject { ["factor"]="unemployment", ["value"]=u } } });
            }
            Fund(w,reasons,scratch,n,nextMonth);
        }

        static void Fund(NativeWorld w, JArray reasons, JObject scratch, int n, int nextMonth)
        {
            var state = w.State;
            var fiscal = state["fiscal"];
            int weeks = nextMonth % 3 == 2 ? 5 : 4;
            var payments = new List<(int index, double want)>();
            double total = 0;
            var sites = (JArray)state["sites"];
            for (int i = 0; i < sites.Count; ++i)
            {
                var site = sites[i];
                if (Scalar.OptionalInteger(site["owner"]) != n || !Live(site)) continue;
                double want = Math.Max(0, 1.2 * weeks * (Scalar.OptionalReal(site["cost"]) ?? 0) / Math.Max(1, Scalar.Real(site["weeks"])) - Scalar.Real(site["cash"]));
                if (!(want > 0)) continue;
                payments.Add((i, want));
                total += want;
            }
            if (!(total > 0)) return;
            var treasury = w.Column<double>(state["nations"]["treasury"]);
            double fraction = 1;
            if (NativeCurrency.InSpell(w,n))
            {
                int prior = nextMonth % 3 == 0 ? 5 : 4;
                double available = Math.Max(0, NativePublicFinance.MonthTax(w,n,prior) + Math.Min(0, treasury[n]) -
                    NativePublicFinance.MonthInterest(w,n,prior));
                fraction = Math.Min(1, available / total);
            }
            else
            {
                var debt = w.Column<double>(state["nations"]["debt"]);
                double before = debt[n];
                NativeCurrency.Issue(w,reasons,scratch,n,total,"20y","works");
                double sold = Math.Max(0, debt[n] - before);
                w.Column<double>(fiscal["worksIssued"])[n] += sold >= total * (1 - 1e-9) ? total : sold;
            }
            double paid = 0;
            for (int p = 0; p < payments.Count; p++)
            {
                var (index, want) = payments[p];
                double amount = want * fraction;
                if (!(amount > 0)) continue;
                NativeMoney.Pay(w,4,n,6,index,amount);
                NativePublicFinance.BookSpend(w,n,8,amount,Scalar.OptionalInteger(sites[index]["state"]) ?? -1);
                paid += amount;
            }
            w.Column<double>(fiscal["worksPaid"])[n] += paid;
        }
    }
}
```