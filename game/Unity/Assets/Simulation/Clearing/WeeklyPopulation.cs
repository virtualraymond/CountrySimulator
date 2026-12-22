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
        readonly bool[] watched;

        WeeklyPopulation(GameTables tables)
        {
            states = tables.Rows("states").Select(s => (string)s["id"]).ToArray();
            professions = tables.Rows("professions").Select(p => (string)p["id"]).ToArray();
            if (professions.Length == 0) professions = new[] { "people" };
            watched = professions.Select(p => p == "cottagers" || p == "hands" || p == "farmers").ToArray();
        }

        public static JObject Run(JObject packet, GameTables tables) =>
            Cache.GetValue(tables, t => new WeeklyPopulation(t)).Compute(packet);

        static double Value(double[] array, int i, double fallback = 0) =>
            array != null && (uint)i < array.Length ? array[i] : fallback;

        double Fed(JObject pins, int s, int p, double fallback)
        {
            if (pins == null) return fallback;
            string sid = states[s], pid = professions[p];
            var value = pins[sid + ":" + pid] ?? pins[sid] ?? pins["*:" + pid] ?? pins["*"];
            return value == null ? fallback : (double?)value ?? 0;
        }

        // File checks adapt their packed input above the same kernel used by live weeks.
        internal static void Accumulate(GameTables tables,double[] n,double[] food,double[] fed,
            double[] wealth,double[] bonus,
            JObject pins,double[] lodging,double[] sold,byte[] weeks) =>
            Cache.GetValue(tables,t=>new WeeklyPopulation(t)).Apply(n,food,fed,wealth,bonus,
                pins,lodging,sold,weeks);

        void Apply(double[] n,double[] food,double[] fed,
            double[] wealth,double[] bonus,
            JObject pins,double[] lodging,double[] sold,byte[] weeks)
        {
            int ns=states.Length,np=professions.Length;
            bool Inhabited(int g)
            {
                int offset = g * 3;
                return n[offset] + n[offset + 1] + n[offset + 2] > 0;
            }

            if (wealth != null)
            {
                for (int s = 0; s < ns; s++)
                    for (int p = 0; p < np; p++)
                    {
                        if (!watched[p]) continue;
                        int g = s * np + p;
                        double living = Math.Max(0, Math.Min(99, Value(wealth, g) + Value(bonus, g)));
                        weeks[g] = Inhabited(g) && living < 5 ? (byte)Math.Min(255, weeks[g] + 1) : (byte)0;
                    }
            }

            for (int s = 0; s < ns; s++)
            {
                for (int p = 0; p < np; p++)
                {
                    int g = s * np + p;
                    if (Inhabited(g)) fed[g] += Fed(pins, s, p, Value(food, g, double.NaN));
                }
            }

            if (sold != null)
                for (int s = 0; s < ns; s++) lodging[s] += sold[s];
        }

        JObject Compute(JObject packet)
        {
            byte[] Bytes(string key) => (packet[key]?.Type is null or JTokenType.Null ? null : (byte[])packet[key]);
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
            var food = Read("food");
            var fed = Read("fed");
            var wealth = Read("wealth");
            var bonus = Read("bonus");
            var pins = packet["pins"] as JObject;
            var lodging = Read("lodging");
            var sold = Read("sold");
            var weeks=wealth==null?null:Bytes("distress")??new byte[ns*np];
            Apply(n,food,fed,wealth,bonus,pins,lodging,sold,weeks);
            using var output = new MemoryStream();
            using var writer = new BinaryWriter(output);
            if(weeks!=null)writer.Write(weeks);
            writer.Write(0); // Legacy change count.
            foreach (double v in fed) writer.Write(v);
            foreach (double v in lodging) writer.Write(v);
            writer.Write((int)packet["weeks"] + 1);
            return new JObject { ["data"] = output.ToArray() };
        }
    }
}
