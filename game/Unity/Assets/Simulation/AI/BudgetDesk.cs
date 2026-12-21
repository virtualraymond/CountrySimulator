using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // One nation at a time. A missing optional observation suspends planning.
    // Orders are only returned once their complete sequence is known.
    public static class BudgetDesk
    {
        const int Head = 0, Land = 1, Duty = 2, Profit = 3, Income = 4, Taxes = 5;
        const int StateWorks = 6, Relief = 7, Guarantee = 11, Subsidy = 12;

        static double Round6(double x)
        {
            double scaled = x * 1e6, lower = Math.Floor(scaled);
            return (scaled - lower >= .5 ? lower + 1 : lower) / 1e6;
        }
        static JObject Factor(string factor, double value) => new JObject { ["factor"] = factor, ["value"] = value };
        static JObject Target(string type, JToken id) => new JObject { ["type"] = type, ["id"] = id };
        static JObject Need(string name) => new JObject { ["need"] = name };

        static JObject Track(JObject p)
        {
            int last = (int)p["last"], elapsed = (int)p["week"] - last;
            double[] basis = p["base"].ToObject<double[]>();
            int[] ok = p["ok"].ToObject<int[]>();
            double other = (double)p["other"];
            int otherOk = (int)p["otherOk"];
            if (last >= 0 && elapsed > 0)
            {
                double sum = 0;
                const double ema = 1.0 / 3;
                for (int i = 0; i < ((JArray)p["total"]).Count; i++)
                {
                    double rev = (double)p["total"][i] - (double)p["seen"][i];
                    if (i >= Taxes || i == Duty || (int)p["on"][i] == 0) { sum += rev / elapsed; continue; }
                    double rate = i == Income ? (double)p["upper"] : (double)p["rate"][i];
                    if (!(rate > 0)) continue;
                    double next = rev / elapsed / rate;
                    basis[i] = ok[i] == 0 ? next : basis[i] + ema * (next - basis[i]);
                    ok[i] = 1;
                }
                other = otherOk == 0 ? sum : other + ema * (sum - other);
                otherOk = 1;
            }
            return new JObject { ["base"] = new JArray(basis), ["ok"] = new JArray(ok), ["other"] = other, ["otherOk"] = otherOk };
        }

        public static JObject Run(JObject packet) =>
            (bool?)packet["track"] == true ? Track(packet) : new Orders(packet).Plan();

        internal sealed class Orders
        {
            readonly JObject p;
            JArray effects = new JArray();
            readonly HashSet<string> commands;
            double[] rate;
            readonly double[] min = new double[Taxes], max = new double[Taxes],
                weight = new double[Taxes], basis = new double[Taxes];
            readonly bool[] on = new bool[Taxes], locked = new bool[Taxes];
            readonly int week, band;
            readonly double cash, hi, debt, output, revenue, yearly, spending;
            readonly bool guard, emergency, needs, free;
            int lastTax;
            JObject Done() => new JObject { ["effects"] = effects };

            public Orders(JObject packet)
            {
                p = packet;
                commands = new HashSet<string>(p["commands"].Values<string>());
                week = (int)p["week"]; band = (int)p["st"]; lastTax = (int)p["lastTax"];
                cash = (double)p["cash"]; hi = (double)p["hi"]; spending = 52 * (double)p["S"];
                debt = (double)p["debt"]; output = (double)p["output"]; revenue = (double)p["revenue"];
                guard = output > 0 && debt / output >= .7;
                emergency = band == -2 || guard;
                needs = band == -1 || band == -2;
                free = week - (int)p["lastStep"] >= 13;
                rate = p["rate"].ToObject<double[]>();
                rate[Income] = (double)p["upper"];
                double current = (double)p["other"];
                bool measured = (int)p["otherOk"] != 0;
                for (int t = 0; t < Taxes; t++)
                {
                    on[t] = t != Duty && (int)p["on"][t] != 0;
                    locked[t] = (int)p["lastQ"][t] == (int)p["quarter"];
                    double legal = t == Income ? (double)p["upperMax"] : (double)p["maximum"][t];
                    max[t] = emergency || t == Duty ? legal : t == Profit ? .15 : .85 * legal;
                    min[t] = t == Income ? (double)p["upperMin"] : Math.Max((double)p["minimum"][t], (double)p["aiMin"][t]);
                    for (int g = 0; g < ((JArray)p["clout"]).Count; g++)
                        weight[t] += (double)p["clout"][g] * Math.Max(0, -(double)p["stance"][t][g]);
                    bool known = (int)p["ok"][t] != 0;
                    double b = (double)p["base"][t];
                    basis[t] = known ? 52 * b : rate[t] > 0 ? (double)p["total"][t] / Math.Max(1, week + 1) * 52 / rate[t] : 0;
                    if (on[t] && known) current += rate[t] * b;
                    if (on[t] && !known && rate[t] > 0) measured = false;
                }
                yearly = measured ? 52 * current : revenue;
            }

            int Pick(bool raise)
            {
                int best = -1;
                double value = raise ? double.PositiveInfinity : 0;
                for (int t = 0; t < Taxes; t++)
                {
                    if (!on[t]) continue;
                    if (raise)
                    {
                        if (rate[t] + .01 <= max[t] + 1e-12 && weight[t] < value - 1e-12) { value = weight[t]; best = t; }
                    }
                    else if (rate[t] - .01 >= min[t] - 1e-12 && weight[t] > 0)
                    {
                        double hated = weight[t] / Math.Max(1e-9, basis[t]);
                        if (hated > value + 1e-15) { value = hated; best = t; }
                    }
                }
                return best;
            }

            JObject Add(string cmd, JObject args, string act, JObject target, double amount, params JObject[] because)
            {
                var e = new JObject { ["cmd"] = cmd, ["args"] = args, ["act"] = act, ["target"] = target,
                    ["amount"] = amount, ["because"] = new JArray(because) };
                if (cmd == "set_tax" || cmd == "set_tax_on" || cmd == "set_duty")
                {
                    lastTax = week;
                    e["tax"] = true;
                }
                effects.Add(e);
                return e;
            }

            bool Tax(int t, int dir, string why, double points, params JObject[] extra)
            {
                if (t < 0 || locked[t] || !commands.Contains("set_tax")) return false;
                double next = Round6(rate[t] + .01 * points * dir);
                next = dir > 0 ? Math.Min(next, max[t]) : Math.Max(next, min[t]);
                if (dir * (next - rate[t]) <= 1e-9) return false;
                var id = p["taxIds"][t];
                var args = new JObject { ["tax"] = id };
                if (t == Income) args["band"] = "upper";
                args["rate"] = next;
                var e = Add("set_tax", args, "tax", Target("tax", id), next, Factor(why, dir), Factor("payers_clout", weight[t]));
                foreach (var x in extra) ((JArray)e["because"]).Add(x);
                return true;
            }

            void Step(bool reset)
            {
                effects.Last["step"] = true;
                if (reset) effects.Last["reset"] = true;
            }

            bool Institution(int dir, double gap)
            {
                var bu = p["bureau"];
                double produced = (double)bu["produced"], used = (double)bu["used"];
                if (dir < 0 && !(used > produced)) return false;
                JToken best = null;
                double score = 0;
                foreach (var row in bu["rows"])
                {
                    int lv = (int)row["level"], to = lv + dir;
                    if ((int)row["hi"] == 0 || to < (int)row["lo"] || to > (int)row["hi"]) continue;
                    if (dir > 0 && produced < used + (double)row["cost"]) continue;
                    double s = (double)row["score"] / (1 + .25 * Math.Max(0, lv - 1));
                    if (best == null || (dir > 0 ? s > score : s < score)) { best = row; score = s; }
                }
                if (best == null || !(bool)best["enabled"]) return false;
                int next = (int)best["level"] + dir;
                string id = (string)best["id"];
                var e = Add((string)best["cmd"], new JObject { ["level"] = next }, dir > 0 ? id : id + "_cut",
                    Target("institution", id), next, Factor("cost_level", (double)best["cost"]), Factor("ai_score", score),
                    Factor("bureaucracy_produced", produced), Factor("bureaucracy_used", used));
                if (gap > 0) ((JArray)e["because"]).Add(Factor("gap_year", gap));
                return true;
            }

            JObject Surplus()
            {
                if (debt > 0 && cash > hi && commands.Contains("repay_now"))
                {
                    Add("repay_now", new JObject { ["amount"] = cash - hi }, "repay", null, cash - hi,
                        Factor("cash", cash), Factor("band_high", hi), Factor("debt", debt));
                    return null;
                }
                int hated = Pick(false);
                if (hated >= 0 && Tax(hated, -1, "surplus", 1, Factor("hated_per_pound", weight[hated] / Math.Max(1e-9, basis[hated]))))
                    return null;
                double cap = Math.Min(1, (double)p["cap"]), gap = 0;
                int line = -1;
                for (int l = 0; l <= Relief; l++)
                {
                    if (l == StateWorks) continue;
                    double lv = (double)p["level"][l], g = (cap - lv) * (double)p["need"][l];
                    if (lv < cap - 1e-9 && g > gap) { gap = g; line = l; }
                }
                if (line >= 0 && !(bool)p["forced"] && commands.Contains("set_spending"))
                {
                    double next = Math.Min(cap, Round6((double)p["level"][line] + .10));
                    var id = p["lineIds"][line];
                    Add("set_spending", new JObject { ["line"] = id, ["level"] = next }, "spend", Target("line", id),
                        next, Factor("underfunded", gap), Factor("need_week", (double)p["need"][line]));
                    return null;
                }
                if (p["bureau"] == null) return Need("bureau");
                if (Institution(1, 0)) return null;
                int highest = -1, off = -1;
                for (int t = 0; t < Taxes; t++)
                {
                    if (!on[t]) continue;
                    if (rate[t] - .01 >= min[t] - 1e-12 && (highest < 0 || rate[t] > rate[highest] + 1e-12)) highest = t;
                    if (off < 0 && t >= Profit && min[t] > 0 && rate[t] <= min[t] + 1e-12) off = t;
                }
                if (highest >= 0 && Tax(highest, -1, "surplus", 1, Factor("highest_rate", rate[highest]))) return null;
                if (p["duties"] == null) return Need("duties");
                JToken duty = null;
                double was = 0;
                foreach (var item in p["duties"])
                {
                    double r = (double)item["rate"];
                    if (r > 1e-12 && (duty == null || r > was + 1e-12 ||
                        (Math.Abs(r - was) <= 1e-12 && (int)item["g"] < (int)duty["g"])))
                    { duty = item; was = r; }
                }
                if (duty != null && !locked[Duty] && commands.Contains("set_duty"))
                {
                    double next = Math.Max((double)p["dutyMin"], Round6(was - .01));
                    Add("set_duty", new JObject { ["good"] = duty["id"], ["rate"] = next }, "duty",
                        Target("good", duty["id"]), next, Factor("surplus", -1), Factor("duty_was", was));
                    return null;
                }
                if (off >= 0 && !locked[off] && commands.Contains("set_tax_on"))
                {
                    var id = p["taxIds"][off];
                    Add("set_tax_on", new JObject { ["tax"] = id, ["on"] = false }, "drop_tax", Target("tax", id), 0,
                        Factor("surplus", -1), Factor("rate_floor", min[off]));
                    return null;
                }
                if (p["licences"] == null) return Need("licences");
                int oldest = -1;
                foreach (var item in p["licences"]) if (oldest < 0 || (int)item < oldest) oldest = (int)item;
                if (oldest >= 0 && commands.Contains("nudge"))
                {
                    Add("nudge", new JObject { ["cancel"] = oldest }, "licence_off", Target("nudge", oldest), 0, Factor("surplus", -1));
                    return null;
                }
                int lvl = (int)p["tariff"];
                if ((bool)p["noTariff"] || lvl <= 0 || (bool)p["campaign"] || (bool)p["member"] ||
                    hated >= 0 || highest >= 0 || duty != null || off >= 0 || oldest >= 0 || line >= 0) return null;
                bool direct = (bool)p["direct"];
                if (!direct && p["campaignGate"] == null) return Need("campaignGate");
                string command = direct ? "setTariff" : "startCampaign";
                if (!commands.Contains(command) || (!direct && !(bool)p["campaignGate"])) return null;
                int step = (direct ? lvl : (int)p["law"]) - 1;
                var lawId = p["tariffs"][step];
                var args = direct ? new JObject { ["level"] = step } : new JObject { ["lawGroup"] = p["lawGroup"], ["step"] = lawId };
                Add(command, args, direct ? "tariff" : "tariff_campaign", Target("law", lawId), step,
                    Factor("surplus", cash - hi), Factor("tariff_was", (double)p["levels"][lvl]), Factor("band_high", hi));
                return null;
            }

            JObject Deficit()
            {
                double rev = revenue / 52;
                double guar = (double)p["need"][Guarantee], sub = (double)p["need"][Subsidy];
                if (rev > 0 && guar > .25 * rev && week - (int)p["lastNote"] >= 13)
                {
                    var e = Add(null, null, "guarantee_cost", null, guar / rev, Factor("guarantee_share", guar / rev),
                        Factor("guarantee_week", guar), Factor("revenue_week", rev));
                    e["note"] = true;
                }
                if (rev > 0 && sub > 0 && guar + sub > .10 * rev)
                {
                    if (p["subsidies"] == null) return Need("subsidies");
                    JToken best = null;
                    double cost = -1;
                    foreach (var row in p["subsidies"])
                    {
                        double c = (double)row["part"] * (double)row["trade"];
                        if (c > cost) { cost = c; best = row; }
                    }
                    if (best != null && commands.Contains("setTariffLevel"))
                    {
                        Add("setTariffLevel", new JObject { ["good"] = best["good"], ["dir"] = best["dir"], ["level"] = best["level"] },
                            "drop_subsidy", Target("good", best["good"]), cost, Factor("obligations_share", (guar + sub) / rev),
                            Factor("bar", .10), Factor("subsidy_week", sub));
                        Step(false);
                        return null;
                    }
                }
                double gap = spending - yearly;
                if (!(gap > 0)) return null;
                int t = Pick(true);
                if (t >= 0)
                {
                    double points = basis[t] > 0 ? Math.Min(5, Math.Max(1, Math.Ceiling(100 * gap / basis[t] / 4 - 1e-9))) : 1;
                    if (Tax(t, 1, "deficit", points, Factor("cash", cash), Factor("gap_year", gap))) Step(false);
                }
                else
                {
                    if (p["bureau"] == null) return Need("bureau");
                    if (Institution(-1, gap)) Step(false);
                }
                return null;
            }

            // Lookups extend p. Discard provisional actions, rates and lastTax on retry.
            internal JObject Attempt()
            {
                var attempt = (Orders)MemberwiseClone();
                attempt.effects = new JArray();
                attempt.rate = (double[])rate.Clone();
                return attempt.Plan();
            }

            public JObject Plan()
            {
                for (int t = 0; t < Income; t++)
                    if (on[t] && rate[t] < min[t] - 1e-9 &&
                        Tax(t, 1, "tax_floor", Math.Ceiling(100 * (min[t] - rate[t]) - 1e-9))) rate[t] = min[t];
                if (!emergency && free && band != -1 && yearly >= spending)
                    for (int t = 0; t < Taxes; t++)
                        if (on[t] && rate[t] > max[t] + 1e-9 && Tax(t, -1, "tax_recovery", 100 * (rate[t] - max[t])))
                        {
                            Step(true);
                            return Done();
                        }
                if (free && (int)p["surplus"] >= 13)
                {
                    int before = effects.Count;
                    var request = Surplus();
                    if (request != null) return request;
                    if (effects.Count > before) Step(true);
                }
                else if (free && needs && (int)p["short"] >= (int)p["lag"])
                {
                    var request = Deficit();
                    if (request != null) return request;
                }
                if (guard && week - lastTax >= 13)
                    Tax(Pick(true), 1, "debt_output", 1, Factor("debt_output", debt / output));
                if (needs && week - lastTax >= 13 && !(bool)p["campaign"])
                {
                    if (p["adopt"] == null) return Need("adopt");
                    double collection = 0;
                    var rows = (JArray)p["adopt"]["collect"];
                    foreach (var c in rows) collection += (double)c;
                    if (rows.Count > 0) collection /= rows.Count;
                    for (int t = Profit; t <= Income; t++)
                    {
                        var id = p["taxIds"][t];
                        if (on[t] || collection < .8 || !(bool)p["adopt"][(string)id] || locked[t] || !commands.Contains("set_tax_on")) continue;
                        Add("set_tax_on", new JObject { ["tax"] = id, ["on"] = true }, "adopt_tax", Target("tax", id), collection,
                            Factor("collection", collection), Factor("bar", .8));
                        break;
                    }
                }
                return Done();
            }
        }
    }
}
