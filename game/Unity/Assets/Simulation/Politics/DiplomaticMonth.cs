using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class DiplomaticMonth
    {
        readonly JObject p;
        readonly GameTables tables;
        readonly int count, cells, goods, week, player;
        readonly bool[] real, embargo;
        readonly double[] rel, nativeTarget;
        static readonly string[] Kinds = { "treaty", "pact", "guarantee", "alliance" };
        static readonly int[] Bars = { 20, 40, 40, 60 };

        DiplomaticMonth(JObject packet, GameTables t,double[] relations=null,double[] targets=null)
        {
            p = packet;
            tables = t;
            count = t["nations"].Count;
            cells = count * count;
            goods = t["goods"].Count;
            week = (int?)p["week"] ?? 0;
            player = (int?)p["player"] ?? -1;
            real = t.Rows("nations").Select(r => (bool?)r["playable"] != false && (string)r["id"] != "unclaimed").ToArray();
            if (p["embargoes"] != null)
            {
                embargo = new bool[cells];
                foreach (var x in p["embargoes"]) Both(embargo, (int)x[0], (int)x[1]);
                if ((string)p["stage"]!="hegemon") rel = relations ?? Numbers("rel");
                nativeTarget=targets;
            }
        }

        static byte[] Bytes(JToken token) => (token?.Type is null or JTokenType.Null ? null : (byte[])token);
        double[] Numbers(string key)
        {
            if ((p[key] == null || p[key].Type==JTokenType.Null)) return new double[cells];
            byte[] bytes = Bytes(p[key]);
            double[] values = new double[bytes.Length / 8];
            Buffer.BlockCopy(bytes, 0, values, 0, bytes.Length);
            return values;
        }

        static byte[] Pack(double[] values)
        {
            var bytes = new byte[values.Length * 8];
            Buffer.BlockCopy(values, 0, bytes, 0, bytes.Length);
            return bytes;
        }

        void Both(bool[] mask, int a, int b)
        {
            if (a >= 0 && b >= 0 && a < count && b < count) mask[a * count + b] = mask[b * count + a] = true;
        }

        JObject Hegemon()
        {
            var output = p["output"].ToObject<double[]>();
            var par = p["par"].ToObject<double[]>();
            var gold = new double[count];
            int top = -1;
            double total = 0, second = 0;
            for (int i = 0; i < count; i++)
            {
                gold[i] = (i < output.Length ? output[i] : 0) * (i < par.Length ? par[i] : 1);
                if (!real[i]) continue;
                total += gold[i];
                if (top < 0 || gold[i] > gold[top]) top = i;
            }
            if (top < 0) top = 0;
            for (int i = 0; i < count; i++)
                if (i != top && real[i] && gold[i] > second) second = gold[i];
            bool leads = count > 1 && gold[top] > 0 && (gold[top] > 1.5 * second || gold[top] > .20 * total);
            return new JObject { ["hegemon"] = leads ? top : -1 };
        }

        double[] Shares(double[] year)
        {
            var shares = new double[cells];
            for (int a = 0; a < count; a++)
            {
                for (int b = a + 1; b < count; b++)
                {
                    int i = a * count + b, j = b * count + a;
                    double trade = 0;
                    for (int g = 0; g < goods; g++) trade += year[i * goods + g] + year[j * goods + g];
                    shares[i] = shares[j] = trade;
                }
                double total = 0;
                int start = a * count;
                for (int b = 0; b < count; b++) total += shares[start + b];
                for (int b = 0; b < count; b++) shares[start + b] = total > 0 ? shares[start + b] / total : 0;
            }
            return shares;
        }

        static double Limit(double x) => Math.Max(-100, Math.Min(100, x));

        double[] Targets(double[] year, bool[] war)
        {
            double[] shares = Shares(year), target = nativeTarget ?? Numbers("target"), goodwill = Numbers("goodwill");
            byte[] agree = Bytes(p["agree"]), ally = Bytes(p["ally"]), borders = Bytes(p["border"]);
            var controls = p["controls"].ToObject<int[]>();
            var held = new bool[cells];
            foreach (var bond in p["bonds"])
            {
                int owner = (int)bond[0], issuer = (int)bond[1];
                if ((bool)bond[2] && issuer >= 0 && issuer < controls.Length && controls[issuer] != 0)
                    Both(held, owner, issuer);
            }
            var commission = new bool[cells];
            foreach (var c in p["commissions"])
                if ((int)c["until"] > week) Both(commission, (int)c["debtor"], (int)c["creditor"]);
            var memories = new List<double>[cells];
            foreach (var m in p["memory"])
            {
                int a = (int)m["a"], b = (int)m["b"], age = week - (int)m["start"], fade = (int)m["fade"];
                if (age >= fade || a < 0 || b < 0 || a >= count || b >= count) continue;
                int pair = Math.Min(a, b) * count + Math.Max(a, b);
                (memories[pair] ??= new List<double>()).Add((double)m["value"] * (1 - (double)age / fade));
            }
            int leader = (int)p["hegemon"], weeks = (int)p["weeks"];
            double remaining = 1;
            for (int k = 0; k < weeks; k++) remaining *= .99;
            double factor = 1 - remaining;
            for (int a = 0; a < count; a++)
                for (int b = a + 1; b < count; b++)
                {
                    int i = a * count + b, j = b * count + a;
                    double value = Math.Min(20, 50 * (shares[i] + shares[j]) / 2);
                    value += agree[i] == 1 ? 10 : agree[i] == 2 ? 15 : agree[i] == 3 ? 25 : 0;
                    int alliance = Math.Max(ally[i], ally[j]);
                    value += alliance == 2 ? 30 : alliance == 1 ? 25 : 0;
                    if (borders[i] != 0) value -= 10;
                    if (war[i]) value -= 20;
                    if (embargo[i]) value -= 35;
                    if (leader >= 0 && leader != a && leader != b) value += 10;
                    value += goodwill[i] + goodwill[j];
                    if (held[i]) value -= 10;
                    if (commission[i]) value -= 20;
                    if (memories[i] != null) foreach (double effect in memories[i]) value += effect;
                    target[i] = target[j] = Limit(value);
                    rel[i] = rel[j] = Limit(rel[i] + (target[i] - rel[i]) * factor);
                }
            return target;
        }

        JArray Lapses()
        {
            byte[] agree = Bytes(p["agree"]), ally = Bytes(p["ally"]), strained = Bytes(p["strained"]);
            var edits = new JArray();
            for (int a = 0; a < count; a++)
                for (int b = 0; b < count; b++)
                {
                    if (a == b) continue;
                    int i = a * count + b;
                    void Check(int kind)
                    {
                        string action;
                        if (rel[i] >= Bars[kind] - 15)
                        {
                            if (strained[i] == 0) return;
                            action = "clear";
                            strained[i] = 0;
                        }
                        else if (a == player || b == player)
                        {
                            if (strained[i] != 0) return;
                            action = "alert";
                            strained[i] = 1;
                        }
                        else action = "lapse";
                        edits.Add(new JArray(a, b, Kinds[kind], action));
                    }
                    if (a < b && agree[i] > 0) Check(agree[i] - 1);
                    if (ally[i] == 1) Check(2);
                    if (a < b && ally[i] == 2) Check(3);
                }
            return edits;
        }

        void Wars(JObject result, double[] year, bool[] war)
        {
            var levels = (p["levels"] == null || p["levels"].Type==JTokenType.Null) ? null : Bytes(p["levels"]);
            var tariff = p["tariff"].ToObject<int[]>();
            var prev = p["prevTariff"].ToObject<int[]>();
            var policy = new JArray();
            var moves = new JArray();
            var conflicts = new List<(int a, int b, int? lastA, int? lastB)>();
            foreach (var x in p["wars"])
                conflicts.Add(((int)x["a"], (int)x["b"], (int?)x["lastA"], (int?)x["lastB"]));
            var exports = new double?[count];
            for (int a = 0; a < count; a++)
            {
                if (!real[a]) continue;
                int law = a < tariff.Length ? tariff[a] : 0;
                var ids = new List<string>();
                for (int g = 0; g < goods; g++)
                    if (levels != null && unchecked((sbyte)levels[a * goods + g]) > 1)
                        ids.Add((string)tables["goods"][g]["id"]);
                ids.Sort(StringComparer.Ordinal);
                string text = string.Join(",", ids);
                string before = (string)p["prevProtect"][a] ?? "";
                if (law == prev[a] && text == before) continue;
                var starts = new JArray();
                policy.Add(new JObject { ["a"] = a, ["level"] = law, ["protect"] = text, ["starts"] = starts });
                bool raised = law > prev[a];
                string[] previous = before.Split(',');
                var added = ids.Where(id => !previous.Contains(id)).Select(tables["goods"].IndexOf).ToArray();
                if (!raised && added.Length == 0) continue;
                for (int b = 0; b < count; b++)
                {
                    if (b == a || !real[b] || war[a * count + b]) continue;
                    double toA = 0;
                    for (int g = 0; g < goods; g++)
                        if (raised || added.Contains(g)) toA += year[(a * count + b) * goods + g];
                    if (!(toA > 0)) continue;
                    if (!exports[b].HasValue)
                    {
                        // War shares use goods order first, then importer order.
                        double sum = 0;
                        for (int g = 0; g < goods; g++)
                            for (int m = 0; m < count; m++)
                                if (m != b) sum += year[(m * count + b) * goods + g];
                        exports[b] = sum;
                    }
                    double total = exports[b].Value;
                    if (!(total > 0) || toA <= .10 * total) continue;
                    Both(war, a, b);
                    conflicts.Add((a, b, -999, -999));
                    starts.Add(new JArray(b, !raised && added.Length == 1 ? added[0] : -1, toA / total));
                }
            }

            var hits = new bool[cells];
            foreach (var pair in p["hits"]) hits[(int)pair[0] * count + (int)pair[1]] = true;
            void Move(int buyer, int seller, int? last)
            {
                if (buyer == player || !(week - last >= 13) || buyer >= tariff.Length ||
                    (tariff[buyer] != 1 && tariff[buyer] != 2)) return;
                int i = buyer * count + seller, good = -1;
                double best = -1;
                for (int g = 0; g < goods; g++)
                {
                    double value = year[i * goods + g];
                    if (value > best) { best = value; good = g; }
                }
                if (good < 0) return;
                hits[i] = true;
                moves.Add(new JArray(buyer, seller, good));
            }
            foreach (var x in conflicts)
            {
                if (rel[x.a * count + x.b] >= 0) continue;
                Move(x.b, x.a, x.lastB);
                if (hits[x.b * count + x.a]) Move(x.a, x.b, x.lastA);
            }
            result["policy"] = policy;
            result["moves"] = moves;
        }

        JArray Defaults()
        {
            var answers = new JArray();
            foreach (int issuer in p["pending"].Values<int>())
            {
                var creditors = new SortedSet<int>();
                foreach (string key in new[] { "bonds", "loans" })
                    foreach (var pair in p[key])
                        if ((int)pair[1] == issuer) creditors.Add((int)pair[0]);
                foreach (int creditor in creditors)
                    if (creditor >= 0 && creditor < count) answers.Add(new JArray(creditor, issuer));
            }
            return answers;
        }

        JObject Relations(double[] year=null)
        {
            if(year==null)
            {
                year = new double[cells * goods];
                using var stream = new MemoryStream(Bytes(p["trade"]), false);
                using var reader = new BinaryReader(stream);
                while (stream.Position < stream.Length) year[reader.ReadInt32()] = reader.ReadDouble();
            }
            var war = new bool[cells];
            foreach (var x in p["wars"]) Both(war, (int)x["a"], (int)x["b"]);
            var target = Targets(year, war);
            var result = new JObject { ["lapses"] = Lapses() };
            if(nativeTarget==null) { result["rel"]=Pack(rel); result["target"]=Pack(target); }
            Wars(result, year, war);
            result["defaults"] = Defaults();
            return result;
        }

        JObject Close()
        {
            var commissions = new JArray();
            var memory = new JArray();
            var flips = new JArray();
            int i = 0;
            foreach (int until in p["commissions"].Values<int>())
            {
                if (until > week) commissions.Add(i);
                i++;
            }
            i = 0;
            foreach (var entry in p["memory"])
            {
                if (week - (int)entry[0] < (int)entry[1]) memory.Add(i);
                i++;
            }
            var prev = Bytes(p["prev"]);
            for (int m = 0; m < count; m++)
                for (int n = 0; n < count; n++)
                {
                    if (m == n) continue;
                    int pair = m * count + n;
                    int open = rel[pair] >= -25 && !embargo[pair] ? 1 : 0;
                    if (prev[pair] != open) flips.Add(new JArray(m, n, open));
                }
            return new JObject { ["commissions"] = commissions, ["memory"] = memory, ["flips"] = flips };
        }

        internal static JObject Calculate(JObject packet,GameTables tables,double[] year,double[] relations,double[] targets)
        {
            var month=new DiplomaticMonth(packet,tables,relations,targets);
            return month.Relations(year??new double[month.cells*month.goods]);
        }

        internal static JObject Closing(JObject packet,GameTables tables,double[] relations)
            => new DiplomaticMonth(packet,tables,relations).Close();

        internal static JObject Relations(JObject packet,GameTables tables,double[] year)
        {
            var month=new DiplomaticMonth(packet,tables);
            return month.Relations(year??new double[month.cells*month.goods]);
        }

        public static JObject Run(JObject packet, GameTables tables)
        {
            var month = new DiplomaticMonth(packet, tables);
            return (string)packet["stage"] switch
            {
                "hegemon" => month.Hegemon(),
                "relations" => month.Relations(),
                "close" => month.Close(),
                _ => throw new InvalidDataException("Unknown diplomacy stage")
            };
        }
    }
}
