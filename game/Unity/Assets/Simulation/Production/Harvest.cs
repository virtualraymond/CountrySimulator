using System;
using System.Collections.Generic;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // core/events/harvest.js. Runs before production planning. No other
    // calendar dates should materialize a stream or rewrite a save array.
    public static class Harvest
    {
        static readonly double[] Variance = { 1.25, .75, 1.5, 1.25, 1, 1 };
        static readonly int[] Exposure = { 1, 1, 2, 2, 1, 0 };
        static readonly string[] Regimes = { "normal", "wet", "dry" };
        static readonly string[] Disasters = { "none", "flood", "drought", "frost" };
        static readonly double[] LossFactor = { 1, .6, .7, .8 };
        const byte Farm = 1, Fish = 2;
        static readonly ConditionalWeakTable<GameTables, byte[]> Kinds = new ConditionalWeakTable<GameTables, byte[]>();

        static byte[] GoodKinds(GameTables tables)
        {
            var result = new byte[tables["goods"].Count];
            foreach (var recipe in Recipes.Shared(tables).All)
                foreach (var output in recipe.Outputs)
                {
                    if (output.IsService) continue;
                    if (recipe.YieldApplies) result[output.Index] = Farm;
                    else if (recipe.Type == "fishery" && result[output.Index] == 0) result[output.Index] = Fish;
                }
            return result;
        }

        static int Outlook(double q) => q >= 1.03 ? 1 : q <= .95 ? -1 : 0;
        public static void Run(SaveEnvelope save, GameTables tables, JArray reasons) =>
            Run(save.State,save.Random,tables,reasons);

        public static void Run(JObject w, RandomStreams random, GameTables tables, JArray reasons, NativeWorld native = null)
        {
            if (!(w["harvest"] is JObject h) || (int?)h["on"] != 1) return;
            var date = new GameDate((int)w["week"], (int?)w["startYear"] ?? 1836);
            if (date.WeekOfMonth != 0 || (date.Month != 3 && (date.Month != 7 || (int)h["year"] != date.Year))) return;
            var stage = new Draw(w,random,tables,reasons,date,h,native);
            if (date.Month == 3) stage.April();
            else stage.August();
            stage.StoreCards();
        }

        sealed class Draw
        {
            readonly GameTables tables;
            readonly JObject w, h;
            readonly JArray reasons;
            readonly GameDate date;
            readonly RandomStreams random;
            readonly int[] nation;
            readonly int nN, nS, nG;
            readonly double[] q;
            readonly sbyte[] outlook;
            short[] cardsYear;
            readonly NativeWorld native;

            T[] Read<T>(JToken value) => value is JArray list ? list.ToObject<T[]>() :
                value is JObject packed ? native == null ? (T[])SaveArrays.Decode(packed) : native.Column<T>(packed) : null;

            void Store(JObject parent, string field, string type, Array values)
            {
                if (native == null) parent[field] = SaveArrays.Encode(type, values);
                else if (parent[field] is JObject marker) values.CopyTo(native.Column(marker), 0);
                else parent[field] = native.AddColumn(values, type);
            }

            internal Draw(JObject world, RandomStreams streams, GameTables tables, JArray reasons, GameDate date, JObject h, NativeWorld native)
            {
                this.native = native;
                this.tables = tables;
                this.reasons = reasons;
                this.date = date;
                this.h = h;
                w = world;
                random = streams;
                nation = Read<int>(w["states"]["nation"]);
                nN = (int)w["dims"]["nNations"];
                nS = (int)w["dims"]["nStates"];
                nG = (int)w["dims"]["nGoods"];
                q = Read<double>(h["q"]);
                outlook = Read<sbyte>(h["outlook"]);
            }

            string Id(string table, int i) => (string)tables[table][i]["id"];

            void Reason(string type, string id, string act, double amount, JObject target = null,
                        string factor = null, double value = 0)
            {
                var row = new JObject { ["week"]=date.Week, ["kind"]="harvest", ["actor"]=new JObject { ["type"]=type, ["id"]=id },
                    ["act"]=act, ["amount"]=amount };
                if (target != null) row["target"] = target;
                if (factor != null) row["because"] = new JArray(new JObject { ["factor"]=factor, ["value"]=value });
                reasons.Add(row);
            }

            // Harvest events all default to A, which has no side effects beyond
            // the auto-choice reason. Only ordinary events consume the yearly cap.
            void Card(string code, int n, int unit, string kind = "event")
            {
                if ((bool?)tables["nations"][n]["playable"] == false) return;
                if (w["politics"] is JObject p && ((int?)p["eventsOff"] ?? 1) == 1) return;
                var events = w["events"];
                if (cardsYear == null) cardsYear = Read<short>(events["cardsYear"]);
                if ((int?)events["capYear"] != date.Year)
                {
                    Array.Clear(cardsYear,0,cardsYear.Length);
                    events["capYear"] = date.Year;
                }
                int id = (int)events["nextId"];
                events["nextId"] = id + 1;
                bool capped = kind == "event" && cardsYear[n] >= 6;
                if (kind == "event") cardsYear[n]++;
                string name = Id("nations",n);
                var alerts = (JArray)w["alerts"];
                if (capped) alerts.Add(new JObject { ["week"]=date.Week, ["kind"]="gazette", ["event"]=code, ["nation"]=name,
                    ["card"]=id });
                if (capped || ((int?)(w["setup"] as JObject)?["player"] != n && !(w["ai"] is JObject)))
                {
                    reasons.Add(new JObject { ["week"]=date.Week, ["kind"]="event", ["actor"]=new JObject { ["type"]="nation",
                        ["id"]=name }, ["act"]="auto", ["target"]=new JObject { ["type"]="event", ["id"]=code }, ["amount"]=id,
                        ["because"]=new JArray { new JObject { ["factor"]="choice", ["value"]="A" } } });
                    return;
                }
                ((JArray)events["cards"]).Add(new JObject { ["id"]=id, ["event"]=code, ["kind"]=kind, ["unit"]=unit, ["nation"]=n,
                    ["week"]=date.Week, ["due"]=date.Week+4, ["stage"]=1, ["choice"]=-1 });
                alerts.Add(new JObject { ["week"]=date.Week, ["kind"]="event-card", ["event"]=code, ["nation"]=name, ["unit"]=unit,
                    ["card"]=id });
            }

            internal void StoreCards()
            {
                if (cardsYear != null) Store((JObject)w["events"], "cardsYear", "Int16Array",cardsYear);
            }

            internal void April()
            {
                var r = random["harvest"];
                int regime = (int)h["regime"], years = 1;
                if ((int)h["year"] >= 0)
                {
                    int old = regime;
                    if (!r.Chance(old == 0 ? .84 : .60))
                        regime = old != 0 ? 0 : r.Next() < .5 ? 1 : 2;
                    if (regime == old) years = (int)h["runYears"] + 1;
                    else Reason("continent","aurelith","regime",regime,new JObject { ["type"]="regime", ["id"]=Regimes[regime] });
                }
                h["regime"] = regime;
                h["runYears"] = years;
                h["year"] = date.Year;
                double cont = (regime == 0 ? 0 : -.10) + .06 * r.Normal();
                NativeWorld.Put(h, "cont", cont);
                var shocks = new double[Variance.Length];
                for (int z = 0; z < shocks.Length; z++)
                    shocks[z] = (regime != 0 && Exposure[z] == regime ? -.05 : 0) + .08 * Variance[z] * r.Normal();
                var zones = Read<sbyte>(h["zone"]);
                for (int s = 0; s < nS; s++)
                {
                    int z = zones[s];
                    q[s] = Math.Min(1.3, Math.Max(.5, 1 + cont + shocks[z] + .05 * Variance[z] * r.Normal()));
                }
                Store((JObject)h, "q", "Float64Array",q);
                var kinds = Kinds.GetValue(tables, GoodKinds);
                int blight = Blight(r,kinds);
                var factors = Disaster(r,regime);
                var poor = new int[nN];
                for (int s = 0; s < nS; s++)
                {
                    int truth = Outlook(q[s]), forecast = truth;
                    if (!r.Chance(.7))
                    {
                        forecast = r.Int(2) - 1;
                        if (forecast >= truth) forecast++;
                    }
                    outlook[s] = (sbyte)forecast;
                    if (forecast >= 0) continue;
                    Reason("state",Id("states",s),"outlook",-1,new JObject { ["type"]="outlook", ["id"]="poor" });
                    if (poor[nation[s]] == 0) poor[nation[s]] = s + 1;
                }
                Store((JObject)h, "outlook", "Int8Array",outlook);
                for (int n = 0; n < nN; n++) if (poor[n] != 0) Card("H01",n,poor[n]-1);
                if (regime != 0 && years == 2)
                    for (int n = 0; n < nN; n++) Card("H07",n,regime,"situation");

                var mult = Read<double>(h["mult"]);
                var output = Read<double>(w["mods"]["output"]);
                for (int s = 0; s < nS; s++)
                    for (int g = 0; g < nG; g++)
                    {
                        if (kinds[g] == 0) continue;
                        int i = s * nG + g;
                        double next = kinds[g] == Farm ? q[s] * factors[s] * (g == blight ? .65 : 1) : 1 + .25 * (q[s] - 1);
                        if (mult[i] == next) continue;
                        output[i] = mult[i] > 0 ? output[i] / mult[i] * next : next;
                        mult[i] = next;
                    }
                Store((JObject)h, "mult", "Float64Array",mult);
                Store((JObject)w["mods"], "output", "Float64Array",output);
            }

            int Blight(RandomStreams.Stream r, byte[] kinds)
            {
                int crop = (int)h["blightGood"];
                if (crop >= 0 && date.Year >= (int)h["blightUntil"]) crop = -1;
                if (crop < 0 && r.Chance(.04))
                {
                    var crops = new List<int>();
                    for (int g = 0; g < nG; g++) if (kinds[g] == Farm) crops.Add(g);
                    if (crops.Count > 0)
                    {
                        crop = r.Pick(crops);
                        int duration = 1 + r.Int(3);
                        h["blightUntil"] = date.Year + duration;
                        Reason("continent","aurelith","blight",duration,new JObject { ["type"]="good", ["id"]=Id("goods",crop) });
                        var qty = Read<double>(w["stocks"]["qty"]);
                        var made = Read<double>(w["flows"]["made"]);
                        var growers = new bool[nN];
                        for (int s = 0; s < nS; s++)
                            if (qty[s*nG+crop] > 0 || made[s*nG+crop] > 0) growers[nation[s]] = true;
                        for (int n = 0; n < nN; n++) if (growers[n]) Card("H03",n,crop,"situation");
                    }
                }
                h["blightGood"] = crop;
                return crop;
            }

            double[] Disaster(RandomStreams.Stream r, int regime)
            {
                var levee = Read<byte>((w["fiscal"] as JObject)?["levee"]);
                var water = Read<byte>((w["fiscal"] as JObject)?["irrigation"]);
                var security = Read<byte>((w["nations"] as JObject)?["internalSecurity"]);
                var home = (w["security"] as JObject)?["home_affairs"] as JObject;
                var size = Read<double>(home?["size"]);
                var disaster = new sbyte[nS];
                var factors = new double[nS];
                for (int s = 0; s < nS; s++)
                {
                    var risk = tables["states"][s]["risks"] as JObject;
                    double flood = .02 * ((double?)risk?["flood"] ?? 0) * ((levee?[s] ?? 0) == 0 ? 1 : 0);
                    double drought = .025 * ((double?)risk?["drought"] ?? 0) * (regime == 2 ? 3 : 1);
                    double frost = .02 * ((double?)risk?["frost"] ?? 0);
                    // Draw all three even when levees preclude a flood or the first risk wins.
                    double f = r.Next(), d = r.Next(), t = r.Next();
                    int code = f < flood ? 1 : d < drought ? 2 : t < frost ? 3 : 0;
                    disaster[s] = (sbyte)code;
                    int n = nation[s];
                    double m = LossFactor[code];
                    if ((code == 1 || code == 2) && security?[n] == 1)
                        m += (1-m) * (.05 * Math.Max(1,size?[n] ?? 0));
                    if (code == 2 && water?[s] > 0) m = 1 - (1-m) / 2;
                    factors[s] = m;
                    if (code == 0) continue;
                    Reason("state",Id("states",s),Disasters[code],m);
                    if (code == 1) Card("H08",n,s);
                    else if (code == 2) Card("H09",n,s);
                }
                Store((JObject)h, "disaster", "Int8Array",disaster);
                Store((JObject)h, "dMult", "Float64Array",factors);
                return factors;
            }

            internal void August()
            {
                var pop = Read<double>(w["households"]["pop"]);
                double weight = 0, sum = 0;
                for (int s = 0; s < nS; s++)
                {
                    double p = pop[s] > 0 ? pop[s] : 0;
                    weight += p;
                    sum += p * q[s];
                    if (Outlook(q[s]) != outlook[s])
                        Reason("state",Id("states",s),"quality",q[s],factor:"outlook",value:outlook[s]);
                    if (q[s] < .80) Card("H02",nation[s],s);
                }
                double mean = weight > 0 ? sum / weight : 1;
                NativeWorld.Put(h, "contQ", mean);
                if (mean >= .88 || !(w["fin"] is JObject) || !(w["banks"] is JObject banks) || !(banks["conf"] is JContainer)) return;
                var confidence = Read<double>(banks["conf"]);
                var r = random["harvest"];
                for (int n = 0; n < nN; n++)
                {
                    double hit = 5 + 5 * r.Next(), c = confidence[n];
                    double next = Math.Max(c-hit, Math.Min(c,20));
                    if (next >= c) continue;
                    confidence[n] = next;
                    Reason("nation",Id("nations",n),"confidence",next-c,factor:"continent_harvest",value:mean);
                }
                Store((JObject)banks, "conf", "Float64Array",confidence);
            }
        }
    }
}
