using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Reconstruct the recorded years once for all nations. Recorded population
    // and workers are means. A running year's accumulator still contains sums.
    public sealed class VerdictWindow : PathGoals.IWindow
    {
        readonly int nations, goods, services;
        readonly List<Year> years = new List<Year>();
        readonly List<Year> last;
        readonly double[] growth;
        readonly JObject world;
        readonly GameTables tables;
        readonly bool early;

        sealed class Year
        {
            public int Number, Offset;
            public double[] Weeks, Population, Workers, Output, Prices, Services, Median;
            public double[] ValueAdded, Income, Wage;
        }

        readonly ColumnAccess columns;
        double[] Numbers(JToken source, string key) =>
            (double[])columns.Read(source[key]);

        internal static double Median(IEnumerable<double> source)
        {
            var sorted = source.OrderBy(x => x).ToArray();
            int h = sorted.Length / 2;
            return sorted.Length == 0 ? 0 : sorted.Length % 2 == 1 ? sorted[h] : (sorted[h-1] + sorted[h]) / 2;
        }

        public VerdictWindow(SaveEnvelope save, GameTables tables, bool early = false) : this(save.State,tables,early) { }

        internal VerdictWindow(JObject state, GameTables tables, bool early,ColumnAccess columns=default)
        {
            this.columns=columns;
            world = state;
            this.tables = tables;
            this.early = early;
            var v = world["verdict"];
            nations = (int)world["dims"]["nNations"];
            goods = (int)world["dims"]["nGoods"];
            services = (int)v["nSv"];
            int start = (int)world["startYear"];
            var rec = (byte[])columns.Read(v["rec"]);
            var weeks = Numbers(v, "weeks");
            var pop = Numbers(v, "pop");
            var workers = Numbers(v, "workers");
            var made = Numbers(v, "made");
            var gp = Numbers(v, "gp");
            var svc = Numbers(v, "svcSold");
            var pmed = Numbers(v, "pmed");
            var va = Numbers(v, "va");
            var inc = Numbers(v, "inc");
            var wk = Numbers(v, "wkInc");
            for (int y = 0; y < rec.Length; y++)
                if (rec[y] != 0)
                    years.Add(new Year {
                        Number = start + y, Offset = y * nations, Weeks = weeks, Population = pop, Workers = workers,
                        Output = made, Prices = gp, Services = svc, Median = pmed.Skip(y * goods).Take(goods).ToArray(),
                        ValueAdded = va, Income = inc, Wage = wk
                    });
            int current = start + (int)world["week"] / 52;
            var acc = v["acc"];
            if (early && (int)acc["weeks"] >= 13 && (years.Count == 0 || years.Last().Number < current))
                years.Add(RunningYear(acc, current));
            Deflate();
            int cutoff = years.Count > 0 ? years.Last().Number - 4 : 0;
            last = years.Where(y => y.Number >= cutoff).ToList();
            var baseline = years.Where(y => y.Number >= 1848 && y.Number <= 1852).ToList();
            if (baseline.Count == 0) baseline = years.Take(5).ToList();
            growth = new double[nations];
            for (int n = 0; n < nations; n++)
            {
                double initial = Mean(baseline, n, true);
                growth[n] = initial > 0 ? Mean(last, n, true) / initial : 1;
            }
        }

        Year RunningYear(JToken acc, int current)
        {
            double w = (double)acc["weeks"];
            double[] Annual(string key) => Numbers(acc, key).Select(x => x * (52 / w)).ToArray();
            var stateP = Numbers(acc, "stateP");
            var owners = (int[])columns.Read(world["states"]["nation"]);
            var median = new double[goods];
            for (int g = 0; g < goods; g++)
                median[g] = Median(Enumerable.Range(0, owners.Length).Where(s => owners[s] >= 0).Select(s => stateP[s * goods + g] / w));
            return new Year {
                Number = current, Weeks = Enumerable.Repeat(52.0, nations).ToArray(),
                Population = Numbers(acc, "pop").Select(x => x / w).ToArray(),
                Workers = Numbers(acc, "workers").Select(x => x / w).ToArray(),
                Output = Annual("made"), Prices = Annual("gp"), Services = Annual("svcSold"), Median = median,
                ValueAdded = Annual("va"), Income = Annual("inc"), Wage = Annual("wkInc")
            };
        }

        void Deflate()
        {
            if (years.Count == 0) return;
            var basis = years.FirstOrDefault(y => y.Number == 1850) ?? years[0];
            var quantity = new double[goods];
            double denominator = 0;
            for (int g = 0; g < goods; g++)
            {
                string kind = (string)tables["goods"][g]["kind"];
                if (kind == "freight" || kind == "service") continue;
                for (int n = 0; n < nations; n++) quantity[g] += basis.Output[(basis.Offset + n) * goods + g];
                denominator += quantity[g] * basis.Median[g];
            }
            if (!(denominator > 0)) return;
            foreach (var y in years)
                for (int n = 0; n < nations; n++)
                {
                    int i = y.Offset + n;
                    if (!(y.Weeks[i] > 0)) continue;
                    double sum = 0;
                    for (int g = 0; g < goods; g++)
                        if (quantity[g] > 0) sum += quantity[g] * y.Prices[i * goods + g] / y.Weeks[i];
                    double index = sum / denominator;
                    if (!(index > 0) || double.IsInfinity(index)) continue;
                    y.ValueAdded[i] /= index;
                    y.Income[i] /= index;
                    y.Wage[i] /= index;
                }
        }

        static double Mean(IEnumerable<Year> window, int n, bool workers)
        {
            int count = 0;
            double total = 0;
            foreach (var y in window)
            {
                int i = y.Offset + n;
                double d = workers ? y.Workers[i] : y.Population[i];
                if (d <= 0) continue;
                total += (workers ? y.Wage[i] : y.Income[i]) / d;
                count++;
            }
            return count == 0 ? 0 : total / count;
        }

        double Share(int nation, int item, bool service)
        {
            double own = 0, total = 0;
            foreach (var y in last)
                for (int n = 0; n < nations; n++)
                {
                    double value = service ? y.Services[(y.Offset+n) * services + item] : y.Output[(y.Offset+n) * goods + item];
                    total += value;
                    if (nation == n) own += value;
                }
            return total > 0 ? own / total : 0;
        }

        public double MadeShare(int nation, int good) => Share(nation, good, false);
        public double ServiceShare(int nation, int service) => Share(nation, service, true);
        public double WageGrowth(int nation) => growth[nation];
        public double PopulationRatio(int nation)
        {
            if (years.Count == 0) return 0;
            double initial = years[0].Population[years[0].Offset + nation];
            return initial > 0 ? years.Last().Population[years.Last().Offset + nation] / initial : 0;
        }

        double[] OutputShares(IEnumerable<Year> window)
        {
            double sum = 0;
            var values = new double[nations];
            foreach (var y in window)
                for (int n = 0; n < nations; n++)
                {
                    double v = y.ValueAdded[y.Offset + n];
                    values[n] += v;
                    sum += v;
                }
            return values.Select(x => sum > 0 ? x / sum : 0).ToArray();
        }

        double[] Relative(List<Year> window, bool workers)
        {
            var means = Enumerable.Range(0, nations).Select(n => Mean(window, n, workers)).ToArray();
            double median = Median(means.Where((v, n) => window.Any(y =>
                (workers ? y.Workers : y.Population)[y.Offset + n] > 0)));
            return means.Select(x => median > 0 ? x / median : 0).ToArray();
        }

        static double Clamp(double x) => Math.Max(0, Math.Min(100, x));
        static double Log2(double x) => DMath.Log(x) / DMath.Log(2);

        public void Score(PathGoals paths, JArray reasons)
        {
            var v = world["verdict"];
            var p = world["progress"];
            int end = -1;
            if (early && p["over"] is JObject over)
            {
                end = (int)over["nation"];
                v["endLine"] = (string)over["kind"] + ":" + (years.LastOrDefault()?.Number ?? (int)world["startYear"]);
            }
            var first = years.Take(1).ToList();
            var share = OutputShares(last);
            var initialShare = OutputShares(first);
            var income = Relative(last, false);
            var initialIncome = Relative(first, false);
            var wage = Relative(last, true);
            var goalPoints = paths.Score(this);
            var literacy = Numbers(p["feed"], "literacy");
            var works = Numbers(p["feed"], "greatWorks");
            var marks = Numbers(p, "marks");
            int techs = tables.Has("techs") && tables["techs"].Count > 0 ? tables["techs"].Count : 124;
            var values = new Dictionary<string, double[]>();
            var grades = new sbyte[nations];
            for (int n = 0; n < nations; n++)
            {
                double Field(string key, double value)
                {
                    if (!values.TryGetValue(key, out var field)) values[key] = field = new double[nations];
                    field[n] = value;
                    return value;
                }
                double s = Field("share", share[n]), s0 = initialShare[n];
                double standing = Field("standing", 100 * Math.Min(1, Math.Sqrt(Math.Max(0, s) / 0.20)));
                double rise = Field("wRise", s > 0 ? s0 > 0 ? Clamp(50 + 50 * Log2(s / s0)) : 100 : 0);
                double weight = Field("weight", 0.6 * standing + 0.4 * rise);
                double r = Field("r", income[n]), r0 = initialIncome[n];
                double level = Field("pLevel", r > 0 ? Clamp(50 + 40 * Log2(r)) : 0);
                double increase = Field("pRise", r > 0 ? r0 > 0 ? Clamp(50 + 50 * Log2(r / r0)) : 100 : 0);
                double prosperity = Field("pros", 0.6 * level + 0.4 * increase);
                double g = Field("g", growth[n]);
                double gain = Field("growth", g > 0 ? Clamp(20 + 80 * DMath.Log(g) / DMath.Log(2.1)) : 0);
                double ratio = Field("wRatio", wage[n]);
                double wageLevel = Field("wLevel", ratio > 0 ? Clamp(50 + 50 * Log2(ratio)) : 0);
                double welfare = Field("welfare", 0.6 * gain + 0.4 * wageLevel);
                double tree = Field("tree", Clamp((paths.OwnedTechs(n) / (double)techs - .40) / .50 * 100));
                double lit = Field("lit", Clamp((literacy[n] - .15) / .75 * 100));
                double knowledge = Field("knowledge", .7 * tree + .3 * lit);
                double stability = Field("stability", n == end ? 0 : Clamp(100 - marks[n]));
                double work = Field("workPts", 12.5 * Math.Min(2, Math.Max(0, works[n])));
                double destiny = Field("destiny", Math.Min(100, Field("goalPts", goalPoints[n]) + work));
                double total = .2 * weight + .2 * prosperity + .2 * welfare + .15 * knowledge + .1 * stability + .15 * destiny;
                if (n == end) total = Math.Min(49, total);
                Field("total", total);
                grades[n] = (sbyte)(total >= 80 ? 0 : total >= 65 ? 1 : total >= 50 ? 2 : total >= 35 ? 3 : 4);
                var parts = new[] { ("weight", weight), ("prosperity", prosperity), ("welfare", welfare),
                    ("knowledge", knowledge), ("stability", stability), ("destiny", destiny) };
                reasons?.Add(new JObject { ["week"]=(int)world["week"], ["kind"]="verdict",
                    ["actor"]=new JObject { ["type"]="nation", ["id"]=(string)tables["nations"][n]["id"] },
                    ["act"]=early ? "early" : "year", ["amount"]=total,
                    ["because"]=new JArray(parts.OrderByDescending(pair => pair.Item2).Select(pair => new JObject { ["factor"]=pair.Item1,
                    ["value"]=pair.Item2 })) });
            }
            foreach (var pair in values) columns.Write(v,pair.Key,"Float64Array", pair.Value);
            var rank = new sbyte[nations];
            int position = 0;
            foreach (int n in Enumerable.Range(0, nations).Where(i => (bool?)tables["nations"][i]["playable"] != false)
                        .OrderByDescending(i => values["total"][i]))
                rank[n] = unchecked((sbyte)++position);
            columns.Write(v,"rank","Int8Array", rank);
            columns.Write(v,"grade","Int8Array", grades);
        }
    }
}
