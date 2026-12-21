using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class TradeDesk
    {
        internal sealed class Inputs
        {
            internal double[] Losses, Year, Price, Expensive;
            internal bool[] Home;
            internal short[][] Counters;
            internal int[] Food, Services;
            internal Totals Sales;
            internal bool[] High, Low, Dear, Member;
            internal Array Bands, Fill, Unrest;
            internal List<int> States;
            internal short[] StateLow, StateOk;
        }
        internal sealed class Totals
        {
            internal double[] Book, All, PlayerSales, LeaderSales;
            internal int Player, Leader;
        }

        readonly struct Counter
        {
            readonly short[] column;
            readonly int[] packet;
            readonly int start;
            internal Counter(short[] column, int[] packet, int start)
            {
                this.column = column;
                this.packet = packet;
                this.start = start;
            }
            internal int this[int i]
            {
                get => column == null ? packet[i] : column[start + i];
                set { if (column == null) packet[i] = value; else column[start + i] = (short)value; }
            }
        }

        readonly Inputs live;
        readonly GameTables tables;
        readonly JObject p;
        readonly int n, goods, nations;
        readonly JArray commands = new JArray(), overrides, cancels;
        readonly double[] losses;
        readonly bool[] home;
        readonly HashSet<int> added = new HashSet<int>();
        JArray levels, aimed, embargoes;
        double[] imports, exports, all, playerSales, leaderSales;
        int player, hegemon, law, impDefault, expDefault;
        double par;

        TradeDesk(JObject packet, GameTables t)
        {
            p = packet;
            tables = t;
            n = (int)p["n"];
            goods = t["goods"].Count;
            nations = t["nations"].Count;
            overrides = (JArray)p["overrides"];
            cancels = (JArray)p["cancels"];
            live=p.Annotation<Inputs>();
            losses=live?.Losses ?? new double[goods];
            home=live?.Home ?? new bool[goods];
            if(live==null)
            foreach (var firm in p["firms"])
            {
                int g = (int)firm[0];
                losses[g] += -(double)firm[1] * 52;
                if ((bool)firm[2]) home[g] = true;
            }
        }

        string Good(int g) => (string)tables["goods"][g]["id"];
        string Nation(int m) => (string)tables["nations"][m]["id"];
        static JObject Why(string type, string id, double? amount, params (string factor, double value)[] values)
        {
            var because = new JArray();
            foreach (var x in values) because.Add(new JObject { ["factor"] = x.factor, ["value"] = x.value });
            return new JObject { ["target"] = new JObject { ["type"] = type, ["id"] = id },
                ["amount"] = amount, ["because"] = because };
        }

        bool Issue(string kind, JObject args, string act = null, JObject reason = null)
        {
            if (!(bool)p[kind == "setTariffLevel" ? "tariff" : kind]) return false;
            commands.Add(new JObject { ["kind"] = kind, ["args"] = args, ["act"] = act, ["reason"] = reason });
            return true;
        }

        bool Cancel(JToken order, string act, JObject reason)
        {
            int index = (int)order["index"];
            if (cancels.Values<int>().Contains(index)) return false;
            int shift = cancels.Values<int>().Count(i => i < index);
            cancels.Add(index);
            return Issue("override", new JObject { ["cancel"] = index - shift }, act, reason);
        }

        static int Inc(int value, bool active) => active ? Math.Min(32000, value + 1) : 0;

        int Watch(JObject result)
        {
            int lag = (int)p["lag"], staple = (int)p["staple"];
            var states = (JArray)p["states"];
            var counters = live == null ? p["counters"].ToObject<int[][]>() : null;
            Counter Slice(int k) => new Counter(live?.Counters[k], counters?[k], n * goods);
            var ceil = Slice(0); var below = Slice(1); var floor = Slice(2);
            var loss = Slice(3); var ban = Slice(4); var cool = Slice(5);
            bool[] high = live?.High ?? new bool[goods], low = live?.Low ?? new bool[goods], expensive = live?.Dear ?? new bool[goods];
            using var reader = live==null ? new BinaryReader(new MemoryStream((byte[])p["cells"], false)) : null;
            int capital = (int)p["capital"], worst = -1;
            double unrest = double.NegativeInfinity;
            var byState = live == null ? new Dictionary<int, JToken>() : null;
            double Fill(int state) => live.Fill == null ? 0 : NativeWorld.NumberAt(live.Fill,state*goods+staple);
            for (int i=0;i<(live?.States.Count ?? states.Count);i++)
            {
                var row = states?[i];
                int s = live == null ? (int)row[0] : live.States[i];
                double? instability;
                if (live == null)
                {
                    byState[s] = row;
                    if (staple >= 0)
                    {
                        row[1] = Inc((int)row[1], (double)row[3] < .9);
                        row[2] = Inc((int)row[2], (double)row[3] >= 1 - 1e-9);
                    }
                    instability = (double?)row[4];
                }
                else
                {
                    if (staple >= 0)
                    {
                        double fill = Fill(s);
                        live.StateLow[s] = (short)Inc(live.StateLow[s], fill < .9);
                        live.StateOk[s] = (short)Inc(live.StateOk[s], fill >= 1 - 1e-9);
                    }
                    instability = live.Unrest == null ? (double?)null : NativeWorld.NumberAt(live.Unrest,s);
                }
                if (instability > unrest) { unrest = instability.Value; worst = s; }
                for (int g = 0; g < goods; g++)
                {
                    int band = live==null ? reader.ReadSByte() : (sbyte)NativeWorld.NumberAt(live.Bands,s*goods+g);
                    high[g] |= band == 1;
                    low[g] |= band == -1;
                    expensive[g] |= live==null ? reader.ReadDouble() >= 1.3 * ((double?)tables["goods"][g]["basePrice"] ?? 1)
                        : live.Price[s*goods+g] >= live.Expensive[g];
                }
            }
            for (int g = 0; g < goods; g++)
            {
                if ((live == null ? (int)p["services"][g] : live.Services[g]) != 0) continue;
                ceil[g] = Inc(ceil[g], high[g]); below[g] = Inc(below[g], !expensive[g]);
                floor[g] = Inc(floor[g], low[g]); loss[g] = Inc(loss[g], losses[g] > 0);
                if ((live == null ? (int)p["food"][g] : live.Food[g]) == 0) continue;
                string id = Good(g);
                var order = overrides.FirstOrDefault(o => (string)o["kind"] == "export_ban" &&
                    (string)o["good"] == id && (string)o["state"] == null);
                if (order != null)
                {
                    ban[g] = Inc(ban[g], true);
                    if ((below[g] >= 8 || ban[g] >= 26) && Cancel(order, "lift_ban",
                        Why("good", id, null, ("weeks_below", below[g]), ("ban_weeks", ban[g]))))
                    { ban[g] = 0; cool[g] = 13; }
                    continue;
                }
                if (ban[g] > 0) { ban[g] = 0; cool[g] = 13; }
                else if (cool[g] > 0) cool[g]--;
                if (cool[g] == 0 && ceil[g] >= Math.Max(4, lag))
                    Issue("override", new JObject { ["kind"] = "export_ban", ["good"] = id, ["weeks"] = 26 },
                        "export_ban", Why("good", id, null, ("weeks_at_ceiling", ceil[g]), ("lag", lag)));
            }
            if (live==null) result["counters"] = JArray.FromObject(counters);
            if (live == null) result["states"] = new JArray(states.Select(row => new JArray(row[0], row[1], row[2])));
            if (staple < 0) return 1;
            string food = Good(staple);
            int count = overrides.Count(o => (string)o["kind"] == "guarantee");
            foreach (int s in new[] { capital, worst }.Distinct())
            {
                if (s < 0) continue;
                var row = byState?[s];
                int ok = live == null ? (int)row[2] : live.StateOk[s];
                int hungry = live == null ? (int)row[1] : live.StateLow[s];
                string id = (string)tables["states"][s]["id"];
                var order = overrides.FirstOrDefault(o => (string)o["kind"] == "guarantee" &&
                    (string)o["state"] == id && (string)o["good"] == food);
                if (order != null)
                {
                    if (ok >= 8) Cancel(order, "guarantee", Why("state", id, 0, ("weeks_fed", ok)));
                }
                else if (count < 2 && hungry >= lag && Issue("override",
                    new JObject { ["kind"] = "guarantee", ["state"] = id, ["good"] = food, ["weeks"] = 26 },
                    "guarantee", Why("state", id, 1, ("food_fill", live == null ? (double)row[3] : Fill(s)), ("weeks_low", hungry)))) count++;
            }
            return 1;
        }

        double Sale(bool importing, int partner, int good)
        {
            if (live == null) return (importing ? imports : exports)[partner * goods + good];
            int pair = importing ? n * nations + partner : partner * nations + n;
            int i = pair * goods + good;
            return live.Year != null && i < live.Year.Length && live.Year[i] != 0 ? live.Year[i] : 0;
        }

        void Annual()
        {
            if (live == null)
            {
                imports = new double[nations * goods]; exports = new double[nations * goods];
            }
            else if (live.Sales.All != null && live.Sales.Book == live.Year &&
                     live.Sales.Player == player && live.Sales.Leader == hegemon)
            {
                all = live.Sales.All;
                playerSales = live.Sales.PlayerSales;
                leaderSales = live.Sales.LeaderSales;
                return;
            }
            all = new double[goods]; playerSales = new double[goods]; leaderSales = new double[goods];
            if (live!=null)
            {
                // Reviews only queue commands. Settlement writes the book outside this pass.
                var totals = live.Sales;
                totals.Book = live.Year;
                totals.Player = player;
                totals.Leader = hegemon;
                totals.All = all;
                totals.PlayerSales = playerSales;
                totals.LeaderSales = leaderSales;
                var values=live.Year;
                if (values!=null) for (int i=0;i<values.Length;i++) if(values[i]!=0) Record(i,values[i]);
            }
            else
            {
                using var stream = new MemoryStream((byte[])p["year"], false);
                using var reader = new BinaryReader(stream);
                while (stream.Position < stream.Length) Record(reader.ReadInt32(),reader.ReadDouble());
            }
            void Record(int i,double value)
            {
                int g=i%goods, seller=(i/goods)%nations, buyer=i/goods/nations;
                if (live == null && buyer == n) imports[seller * goods + g] = value;
                if (live == null && seller == n) exports[buyer * goods + g] = value;
                if (buyer == seller) return;
                all[g] += value;
                if (seller == player) playerSales[g] += value;
                if (seller == hegemon) leaderSales[g] += value;
            }
        }

        IEnumerable<int> ReviewList()
        {
            var own = new List<int>();
            var member = live?.Member ?? new bool[goods];
            for (int g = 0; g < goods; g++)
            {
                int imp = (int)levels[g][0], exp = (int)levels[g][1];
                if (imp > 1 || imp < 0 || exp > 1 || exp < 0) { member[g] = true; own.Add(g); }
            }
            foreach (string id in p["exceptions"].Values<string>())
            {
                int g = tables["goods"].IndexOf(id);
                if (g >= 0 && !member[g]) { member[g] = true; own.Add(g); }
            }
            int Weeks(int g)
            {
                int loss = (int)levels[g][4], floor = (int)levels[g][5];
                return Math.Max(loss >= 13 ? loss : 0, floor >= 8 ? floor : 0);
            }
            var candidates = Enumerable.Range(0, goods).Where(g => !member[g] && Weeks(g) > 0)
                .OrderByDescending(Weeks);
            return own.Concat(candidates).Take((int)p["limit"]);
        }

        void Score(int g)
        {
            string id = Good(g);
            if (aimed.Any(a => (int)a["n"] == n && (string)a["good"] == id)) return;
            var l = levels[g];
            int imp = (int)l[0], exp = (int)l[1];
            double revenue = (double)p["revenue"];
            double Year(bool importing)
            {
                double sum = 0;
                for (int m = 0; m < nations; m++) if (m != n) sum += Sale(importing, m, g);
                return sum / par;
            }
            double Review(double gain, double cost) => revenue > 0 ? (gain - cost) / (.01 * revenue) : 0;
            double Protect(int level)
            {
                if ((int)l[4] < 13 || impDefault == 0) return 0;
                double rate = Tariffs.TariffRate(n, -1, law, level, false, law)
                    - Tariffs.TariffRate(n, -1, law, Math.Min(1, imp), false, law);
                double revenueAtRate = rate * Math.Max(0, Year(true));
                return Review(Math.Min(losses[g], revenueAtRate), revenueAtRate * .5);
            }
            double Subsidise(int level)
            {
                if ((int)l[5] < 8 || (double)p["subsidy"] > .05 * (double)p["band"]) return 0;
                return Review(Tariffs.SubsidyRate(n, level) * Math.Max(0, Year(false)), 0);
            }
            void Set(bool inbound, int target, string act, double score)
            {
                if ((inbound ? imp : exp) == target || (bool)l[inbound ? 2 : 3]) return;
                if (Issue("setTariffLevel", new JObject { ["good"] = id, ["dir"] = inbound ? "import" : "export",
                    ["level"] = target }, act, Why("good", id, score, ("score", score), ("level", target)))) added.Add(g);
            }
            double mid = Protect(2), max = Protect(3);
            if (imp == 3 && max < 1) Set(true, mid >= 1 ? 2 : impDefault, "drop", max);
            else if (imp == 2 && mid < 1) Set(true, impDefault, "drop", mid);
            else if (imp == 2 && max >= 2.4) Set(true, 3, "protect", max);
            else if ((imp == 0 || imp == impDefault) && mid >= 1.2) Set(true, 2, "protect", mid);
            double first = Subsidise(-1), second = Subsidise(-2);
            if (exp == -2 && second < 1) Set(false, first >= 1 ? -1 : expDefault, "drop", second);
            else if (exp == -1 && first < 1) Set(false, expDefault, "drop", first);
            else if (exp == -1 && second >= 2.4) Set(false, -2, "subsidise", second);
            else if ((exp == 0 || exp == expDefault) && first >= 1.2) Set(false, -1, "subsidise", first);
        }

        int Diplo()
        {
            if (p["relations"] == null) return 0;
            // Each target is visited once. Rebuild from current records on the next review.
            var restrictions = overrides.Where(o => (string)o["kind"] == "embargo" && (string)o["good"] == null)
                .ToLookup(o => (string)o["target"]);
            var existing = embargoes.Where(o => (int)o["n"] == n).ToLookup(o => (int)o["target"]);
            int units = 0;
            for (int m = 0; m < nations; m++)
            {
                if ((bool)p["blocked"][m]) continue;
                units++;
                string id = Nation(m);
                double rel = (double)p["relations"][m];
                bool famine = (bool)p["famine"][n] || (bool)p["famine"][m];
                var order = restrictions[id].FirstOrDefault();
                var mine = existing[m].FirstOrDefault();
                if (order == null && mine != null) mine.Remove();
                var args = new JObject { ["kind"] = "embargo", ["target"] = id, ["weeks"] = 26 };
                if (order != null)
                {
                    if (mine == null) continue;
                    if ((rel > -30 || famine) && Cancel(order, "drop",
                        Why("nation", id, rel, ("relations", rel), ("famine", famine ? 1 : 0)))) mine.Remove();
                    else if (rel <= -30 && !famine && (int?)order["until"] - (int)p["week"] <= 13)
                        Issue("override", args);
                }
                else if (rel < -40 && !famine && Issue("override", args, "embargo",
                    Why("nation", id, rel, ("relations", rel), ("bar", -40))))
                    embargoes.Add(new JObject { ["n"] = n, ["target"] = m });
            }
            foreach (var war in p["wars"])
            {
                int m = (int)war["a"] == n ? (int)war["b"] : (int)war["a"];
                int rounds = (int)war["rounds"];
                if (rounds < 2) continue;
                double sold = 0, bought = 0;
                foreach (var x in p["points"])
                {
                    int g = (int)x["good"];
                    if ((int)x["importer"] == m && (int)x["exporter"] == n) sold += Sale(false, m, g);
                    if ((int)x["importer"] == n && (int)x["exporter"] == m) bought += Sale(true, m, g);
                }
                double cost = .25 * (Math.Max(0, sold / par) + Math.Max(0, bought / par));
                double bar = .005 * (double)p["output"][n];
                if (bar <= 0 || cost <= bar || (m != player && (double)p["relations"][m] < -40)) continue;
                string id = Nation(m);
                Issue("truce", new JObject { ["with"] = id }, "truce",
                    Why("nation", id, cost, ("war_cost", cost), ("bar", bar), ("rounds", rounds)));
            }
            return units;
        }

        int Aims()
        {
            var targets = new List<(int at, string why, int[] goods)>();
            IEnumerable<int> Top(Func<int, double> sales) => Enumerable.Range(0, goods)
                .Where(g => sales(g) > 0).OrderByDescending(g => sales(g)).Take(3);
            double Share(int m, int g) => all[g] > 0 ? (m == player ? playerSales[g] : leaderSales[g]) / all[g] : 0;
            if (hegemon >= 0 && hegemon != n)
                targets.Add((hegemon, "hegemon", Top(g => Sale(true, hegemon, g)).ToArray()));
            if ((bool)p["reacts"] && player >= 0 && player != n &&
                Enumerable.Range(0, nations).Where(m => (int)p["isAI"][m] != 0)
                    .OrderByDescending(m => (double)p["output"][m]).Take(3).Contains(n))
                targets.Add((player, "player", Top(g => playerSales[g])
                    .Where(g => Share(player, g) > .40 && Sale(true, player, g) > 0).ToArray()));
            int units = 1;
            foreach (var a in aimed.Where(a => (int)a["n"] == n).ToArray())
            {
                string why = (string)a["why"], id = (string)a["good"];
                int g = tables["goods"].IndexOf(id);
                if (targets.Any(t => t.at == (int)a["at"] && t.why == why && t.goods.Contains(g))) continue;
                a.Remove();
                if (g >= 0 && (int)levels[g][0] == 2 && !(bool)levels[g][2])
                    Issue("setTariffLevel", new JObject { ["good"] = id, ["dir"] = "import", ["level"] = impDefault },
                        "drop", Why("good", id, null, (why, 0)));
            }
            foreach (var target in targets)
            {
                int m = target.at;
                int count = aimed.Count(a => (int)a["n"] == n && (int)a["at"] == m);
                foreach (int g in target.goods)
                {
                    units++;
                    if (count >= 2) break;
                    int level = (int)levels[g][0];
                    if (added.Contains(g) || (level != 0 && level != 1) || impDefault <= 0 || (bool)levels[g][2] || !home[g]) continue;
                    string id = Good(g);
                    if (Issue("setTariffLevel", new JObject { ["good"] = id, ["dir"] = "import", ["level"] = 2 },
                        "protect", Why("good", id, null, (target.why, 1),
                            ("imports_from", Sale(true, m, g)), ("export_share", Share(m, g)))))
                    {
                        count++;
                        added.Add(g);
                        aimed.Add(new JObject { ["n"] = n, ["good"] = id, ["at"] = m, ["why"] = target.why });
                    }
                }
            }
            return units;
        }

        int Review(JObject result)
        {
            player = (int)p["player"]; hegemon = (int)p["hegemon"]; par = (double)p["par"];
            impDefault = (int)p["imp"]; expDefault = (int)p["exp"]; law = (int)p["law"];
            levels = (JArray)p["levels"]; aimed = (JArray)p["aimed"]; embargoes = (JArray)p["embargoes"];
            Annual();
            int count = 0;
            foreach (int g in ReviewList()) { count++; Score(g); }
            int units = Math.Max(1, count) + Diplo() + Aims();
            result["aimed"] = aimed;
            result["embargoes"] = embargoes;
            return units;
        }

        public static JObject Run(JObject packet, GameTables tables)
        {
            var desk = new TradeDesk(packet, tables);
            var result = new JObject();
            result["units"] = (bool)packet["watch"] ? desk.Watch(result) : desk.Review(result);
            result["commands"] = desk.commands;
            result["cancels"] = desk.cancels;
            return result;
        }
    }
}
