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
            double staffed = (double)NativeInvestment.SiteLimit(w, n)["staffed"];
            double share = state["politics"] is JObject ? Read(w, state["lawFx"]?["stateBuild"], n) : 0;
            double government = 0, other = 0;
            foreach (JObject site in state["sites"])
            {
                int s = (int)site["state"];
                if ((bool?)site["done"] == true || (bool?)site["abandoned"] == true ||
                    Read(w, state["states"]["nation"], s) != n) continue;
                double plan = NativeServices.SitePlan(w, site);
                if ((int?)site["ownerType"] == 4 && (string)site["purpose"] == "state") government += plan;
                else
                {
                    double price = NativeInvestment.CPPrice(w, s);
                    double cash = ((double?)site["cash"] ?? 0) + ((double?)site["credit"] ?? 0);
                    other += price > 0 ? Math.Min(plan, Math.Max(0, cash) / price) : plan;
                }
            }
            return Math.Max(0, Math.Max(staffed * share, staffed - other) - government);
        }

        static bool Live(JToken site) => (bool?)site["done"] != true && (bool?)site["abandoned"] != true &&
            (int?)site["ownerType"] == 4 && (string)site["purpose"] == "works";

        static string ChooseWorks(NativeWorld w, GameTables tables, int n, int s, out JToken line, out double bulk)
        {
            line = null;
            bulk = 0;
            if (tables.Find("buildings", "railway") != null && NativeConstruction.BuildingOpen(w, n, "railway"))
            {
                if (!tables.Has("methods")) return "railway";
                var recipes = new Recipes(tables);
                int rail = recipes.ServiceIndex("railfreight");
                var recipe = recipes.ForBuilding(new JObject { ["type"] = "railway" });
                bulk = (recipe.Outputs.FirstOrDefault(x => x.IsService && x.Index == rail)?.PerCapacity ?? 0) / .0125;
                if (w.State["legs"] is JObject && bulk > 0)
                {
                    line = NativeConstruction.LegsAt(w, tables, s)
                        .OrderByDescending(x => (double)x["gap"]).ThenByDescending(x => (double)x["want"])
                        .ThenBy(x => (int)x["leg"]).FirstOrDefault();
                    if ((double?)line?["gap"] > 0) return "railway";
                    line = null;
                }
                else
                {
                    string id = (string)tables["states"][s]["id"];
                    if (tables.Rows("legs").Any(l => ((string)l["from"] == id || (string)l["to"] == id) &&
                        l["modes"] is JArray modes && modes.Values<string>().Contains("rail"))) return "railway";
                }
            }
            if (tables.Find("buildings", "wagons") != null) return "wagons";
            return tables.Find("buildings", "wagonyard") != null ? "wagonyard" : null;
        }

        public static void Works(NativeWorld w, JArray reasons, JObject scratch, int n, int nextMonth)
        {
            var state = w.State;
            var f = state["fiscal"];
            var tables = NativeData.Tables(w.Data);
            string id = (string)tables["nations"][n]["id"];
            var actor = new JObject { ["type"] = "nation", ["id"] = id };
            var works = w.Column<byte>(f["works"]);
            var prev = w.Column<double>(f["avg3Prev"]);
            int week = (int)state["week"];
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
                reasons.Add(JObject.FromObject(new { week, kind = "budget", actor, act = enable ? "works_on" : "works_off",
                    amount = avg, because = new[] { new { factor = "unemployment_avg3", value = avg },
                        new { factor = "threshold", value = enable ? .07 : .055 } } }));
            }

            var jobs = w.Column<double>(f["jobs"]);
            double level = NativePublicFinance.LevelOf(w,n,8), crew = tables.Has("methods") ? 20 : 1;
            for (int s = 0; s < jobs.Length; s++)
            {
                if (Read(w,state["states"]["nation"],s) != n) continue;
                double labour = Math.Max(0,Read(w,state["households"]["labour"],s));
                double u = NativePublicFinance.Unemp(w,s);
                double target = works[n] == 1 ? level * .6 * Math.Max(0, u - .03) * labour / crew : 0;
                jobs[s] += .25 * (target - jobs[s]);
                if (works[n] != 1) continue;
                double live = 0;
                foreach (var site in state["sites"])
                    if ((int)site["state"] == s && Live(site))
                        live += Math.Min((double?)site["rate"] ?? 20, Math.Max(0, (double)site["crewWeeks"] - (double)site["workDone"]));
                double gap = jobs[s] - live;
                if (!(gap >= Math.Max(1, .05 * jobs[s]))) continue;
                string type = ChooseWorks(w, tables, n, s, out var line, out var bulk);
                if (type == null) continue;
                var row = tables["buildings"][type];
                double cpu = (double?)(row["output"]?.Type == JTokenType.String ? row["buildLabourWeeks"] : row["build"]?["crewWeeks"]) ?? 0;
                if (!(cpu > 0)) continue;
                double size = gap * Math.Max(1, Math.Ceiling(cpu / 20)) / cpu;
                if (line != null) size = Math.Min(size, (double)line["size"] * (double)line["gap"] / bulk);
                if (!(size > 0)) continue;
                var spec = JObject.FromObject(new { state = s, type, owner = n, ownerType = 4, purpose = "works", size,
                    cost = NativeInvestment.ProjectCost(w,type,s,size), equity = 0, loan = 0, bank = -1, priority = false });
                if (line != null) { spec["leg"] = line["leg"]; spec["end"] = line["end"]; }
                int index = NativeConstruction.StartSite(w,reasons,scratch,spec);
                reasons.Add(JObject.FromObject(new { week, kind = "invest", actor, act = "build",
                    target = new { type = "building", id = type }, where = new { state = s }, amount = size, site = index,
                    because = new[] { new { factor = "crews_target", value = jobs[s] }, new { factor = "crews_live", value = live },
                        new { factor = "unemployment", value = u } } }));
            }
            Fund(w,reasons,scratch,n,nextMonth);
        }

        static void Fund(NativeWorld w, JArray reasons, JObject scratch, int n, int nextMonth)
        {
            var state = w.State;
            var fiscal = state["fiscal"];
            int weeks = nextMonth % 3 == 2 ? 5 : 4;
            var payments = new List<(JToken site, double want)>();
            double total = 0;
            foreach (var site in state["sites"])
            {
                if ((int?)site["owner"] != n || !Live(site)) continue;
                double want = Math.Max(0, 1.2 * weeks * ((double?)site["cost"] ?? 0) / Math.Max(1, (double)site["weeks"]) - (double)site["cash"]);
                if (!(want > 0)) continue;
                payments.Add((site, want));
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
            foreach (var (site, want) in payments)
            {
                double amount = want * fraction;
                if (!(amount > 0)) continue;
                treasury[n] -= amount;
                site["cash"] = (double)site["cash"] + amount;
                if (state["flows"]["treasuryOut"] is JObject outgoing) w.Column<double>(outgoing)[n] += amount;
                NativePublicFinance.BookSpend(w,n,8,amount,(int?)site["state"] ?? -1);
                paid += amount;
            }
            w.Column<double>(fiscal["worksPaid"])[n] += paid;
        }
    }
}
