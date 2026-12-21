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
            foreach (JObject site in NativeInvestment.SitesFor(w,n))
            {
                int s = Scalar.Integer(site["state"]);
                if (Scalar.OptionalFlag(site["done"]) == true || Scalar.OptionalFlag(site["abandoned"]) == true ||
                    Read(w, state["states"]["nation"], s) != n) continue;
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

        static string ChooseWorks(NativeWorld w, GameTables tables, int n, int s, ref NativeConstruction.RailPlan railPlan, out JToken line, out double bulk)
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
                    line = NativeConstruction.LegsAt(w, tables, s, railPlan ??= new NativeConstruction.RailPlan())
                        .OrderByDescending(x => Scalar.Real(x["gap"])).ThenByDescending(x => Scalar.Real(x["want"]))
                        .ThenBy(x => Scalar.Integer(x["leg"])).FirstOrDefault();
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

        internal sealed class WorksSites
        {
            readonly Dictionary<int,List<int>> owners=new(), states=new();
            int next;
            internal IEnumerable<int> Rows(JArray sites,int key,bool owner)
            {
                Update(sites);
                return (owner?owners:states).TryGetValue(key,out var result)?(IEnumerable<int>)result:Array.Empty<int>();
            }
            void Update(JArray sites)
            {
                void Add(Dictionary<int,List<int>> map,int id,int index)
                {
                    if(!map.TryGetValue(id,out var rows)) map.Add(id,rows=new List<int>());
                    rows.Add(index);
                }
                while(next<sites.Count)
                {
                    var site=sites[next];
                    Add(states,Scalar.Integer(site["state"]),next);
                    if(Scalar.OptionalInteger(site["owner"]) is int n) Add(owners,n,next);
                    next++;
                }
            }
        }

        public static void Works(NativeWorld w, JArray reasons, JObject scratch, int n, int nextMonth, List<int> districts = null)
            => Works(w,reasons,scratch,n,nextMonth,districts,new WorksSites());

        internal static void Works(NativeWorld w,JArray reasons,JObject scratch,int n,int nextMonth,List<int> districts,WorksSites rows)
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
            NativeConstruction.RailPlan railPlan = null;
            int count = districts?.Count ?? jobs.Length;
            for (int i = 0; i < count; i++)
            {
                int s = districts == null ? i : districts[i];
                if (districts == null && Read(w,state["states"]["nation"],s) != n) continue;
                double labour = Math.Max(0,Read(w,state["households"]["labour"],s));
                double u = NativePublicFinance.Unemp(w,s);
                double target = works[n] == 1 ? level * .6 * Math.Max(0, u - .03) * labour / crew : 0;
                jobs[s] += .25 * (target - jobs[s]);
                if (works[n] != 1) continue;
                double live = 0;
                var sites=(JArray)state["sites"];
                foreach (int siteId in rows.Rows(sites,s,false))
                {
                    var site=sites[siteId];
                    if (Live(site))
                        live += Math.Min(Scalar.OptionalReal(site["rate"]) ?? 20, Math.Max(0, Scalar.Real(site["crewWeeks"]) - Scalar.Real(site["workDone"])));
                }
                double gap = jobs[s] - live;
                if (!(gap >= Math.Max(1, .05 * jobs[s]))) continue;
                string type = ChooseWorks(w, tables, n, s, ref railPlan, out var line, out var bulk);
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
                reasons.Add(new JObject { ["week"]=week, ["kind"]="invest", ["actor"]=actor, ["act"]="build",
                    ["target"]=new JObject { ["type"]="building", ["id"]=type }, ["where"]=new JObject { ["state"]=s },
                    ["amount"]=size, ["site"]=index, ["because"]=new JArray { new JObject { ["factor"]="crews_target",
                    ["value"]=jobs[s] }, new JObject { ["factor"]="crews_live", ["value"]=live },
                    new JObject { ["factor"]="unemployment", ["value"]=u } } });
            }
            Fund(w,reasons,scratch,n,nextMonth,rows);
        }

        static void Fund(NativeWorld w, JArray reasons, JObject scratch, int n, int nextMonth, WorksSites rows)
        {
            var state = w.State;
            var fiscal = state["fiscal"];
            int weeks = nextMonth % 3 == 2 ? 5 : 4;
            var payments = new List<(int index, double want)>();
            double total = 0;
            var sites = (JArray)state["sites"];
            foreach (int i in rows.Rows(sites,n,true))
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
            foreach (var (index, want) in payments)
            {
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
