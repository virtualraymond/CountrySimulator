using System;
using System.IO;
using System.Linq;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class WeeklyPopulation
    {
        static readonly ConditionalWeakTable<GameTables, WeeklyPopulation> Cache =
            new ConditionalWeakTable<GameTables, WeeklyPopulation>();
        readonly string[] states, professions;
        readonly int[] from, to;
        readonly bool[] watched;

        WeeklyPopulation(GameTables tables)
        {
            states = tables.Rows("states").Select(s => (string)s["id"]).ToArray();
            professions = tables.Rows("professions").Select(p => (string)p["id"]).ToArray();
            if (professions.Length == 0) professions = new[] { "people" };
            watched = professions.Select(p => p == "cottagers" || p == "hands" || p == "farmers").ToArray();
            from = tables.Rows("legs").Select(l => tables["states"].IndexOf((string)l["from"])).ToArray();
            to = tables.Rows("legs").Select(l => tables["states"].IndexOf((string)l["to"])).ToArray();
        }

        public static JObject Run(JObject packet, GameTables tables) =>
            Cache.GetValue(tables, t => new WeeklyPopulation(t)).Compute(packet);

        static double Value(double[] array, int i, double fallback = 0) =>
            array != null && (uint)i < array.Length ? array[i] : fallback;

        static double FoodBonus(int n, int[] relief, double[] sizes, double[] health)
        {
            int step = (uint)n < relief.Length ? Math.Max(0, Math.Min(3, relief[n])) : 0;
            double size = Value(sizes, n, 2);
            double level = size <= 0 ? 0 : Math.Max(1, Math.Min(5, size));
            return Value(health, n) + (step == 0 ? 0 : level * (step == 3 ? .03 : .02));
        }

        double Fed(JObject pins, int s, int p, double fallback)
        {
            if (pins == null) return fallback;
            string sid = states[s], pid = professions[p];
            var value = pins[sid + ":" + pid] ?? pins[sid] ?? pins["*:" + pid] ?? pins["*"];
            return value == null ? fallback : (double?)value ?? 0;
        }

        JObject Compute(JObject packet)
        {
            byte[] Bytes(string key) => (string)packet[key] is string data ? Convert.FromBase64String(data) : null;
            double[] Read(string key)
            {
                byte[] data = Bytes(key);
                if (data == null) return null;
                var numbers = new double[data.Length / 8];
                Buffer.BlockCopy(data, 0, numbers, 0, data.Length);
                return numbers;
            }
            int ns = states.Length, np = professions.Length;
            var n = Read("n");
            var heads = Read("heads");
            var food = Read("food");
            var fed = Read("fed");
            var smooth = Read("smoothed");
            var wealth = Read("wealth");
            var bonus = Read("bonus");
            var sizes = Read("size");
            var health = Read("health");
            var relief = packet["relief"].ToObject<int[]>();
            var owners = Bytes("owners");
            var famine = Bytes("famine") ?? new byte[ns];
            var pins = packet["pins"] as JObject;
            var lodging = Read("lodging");
            var traffic = Read("traffic");
            var ports = Read("ports");
            var sold = Read("sold");
            var used = Read("used");
            var portUsed = Read("portUsed");
            bool Inhabited(int g)
            {
                int offset = g * 3;
                return n[offset] + n[offset + 1] + n[offset + 2] > 0;
            }

            using var output = new MemoryStream();
            using var writer = new BinaryWriter(output);
            if (wealth != null)
            {
                var weeks = Bytes("distress") ?? new byte[ns * np];
                for (int s = 0; s < ns; s++)
                    for (int p = 0; p < np; p++)
                    {
                        if (!watched[p]) continue;
                        int g = s * np + p;
                        double living = Math.Max(0, Math.Min(99, Value(wealth, g) + Value(bonus, g)));
                        weeks[g] = Inhabited(g) && living < 5 ? (byte)Math.Min(255, weeks[g] + 1) : (byte)0;
                    }
                writer.Write(weeks);
            }

            // Famine is weighted by household heads and the smoothed fed
            // share. The monthly total instead uses this week's actual fill.
            long countPosition = output.Position;
            int changes = 0, next = 0, householdCount = (heads?.Length ?? 0) / ns;
            writer.Write(changes);
            for (int s = 0; s < ns; s++)
            {
                for (int p = 0; p < np; p++)
                {
                    int g = s * np + p;
                    if (Inhabited(g)) fed[g] += Fed(pins, s, p, Value(food, g, double.NaN));
                }
                double total = 0, starving = 0, severe = 0;
                double add = FoodBonus(BitConverter.ToInt16(owners, s * 2), relief, sizes, health);
                for (int p = 0; p < householdCount; p++)
                {
                    int g = s * householdCount + p;
                    double h = heads[g];
                    if (!(h > 0)) continue;
                    total += h;
                    double f = Value(smooth, g, double.NaN) + add;
                    if (double.IsInfinity(f) || double.IsNaN(f)) continue;
                    if (f < .4) starving += h;
                    if (f < .2) severe += h;
                }
                double share = starving / total, acute = severe / total;
                byte on = total > 0 && share >= .35 && acute >= .15 ? (byte)1 : (byte)0;
                if (on == famine[s]) continue;
                changes++;
                writer.Write(s);
                while (next < (s + 1) * np) writer.Write(fed[next++]);
                writer.Write(on);
                writer.Write(share);
                writer.Write(acute);
            }
            long end = output.Position;
            output.Position = countPosition;
            writer.Write(changes);
            output.Position = end;
            while (next < fed.Length) writer.Write(fed[next++]);

            if (sold != null)
                for (int s = 0; s < ns; s++) lodging[s] += sold[s];
            if (used != null)
            {
                int modes = from.Length > 0 ? used.Length / from.Length : 0;
                for (int leg = 0; leg < from.Length; leg++)
                {
                    double volume = 0;
                    for (int k = 0; k < modes; k++) volume += used[leg * modes + k];
                    traffic[from[leg]] += volume;
                    traffic[to[leg]] += volume;
                }
                for (int s = 0; s < ns; s++)
                {
                    traffic[s] += portUsed[s];
                    ports[s] += portUsed[s];
                }
            }
            foreach (double v in lodging) writer.Write(v);
            foreach (double v in traffic) writer.Write(v);
            foreach (double v in ports) writer.Write(v);
            writer.Write((int)packet["weeks"] + 1);
            return new JObject { ["data"] = Convert.ToBase64String(output.GetBuffer(), 0, (int)output.Length) };
        }
    }
}
