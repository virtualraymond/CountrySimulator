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

        // File checks adapt their packed input above the same kernel used by live weeks.
        internal static void Accumulate(GameTables tables,double[] n,double[] heads,double[] food,double[] fed,
            double[] smooth,double[] wealth,double[] bonus,double[] sizes,double[] health,
            int[] relief,int[] owners,byte[] famine,JObject pins,double[] lodging,double[] traffic,
            double[] ports,double[] sold,double[] used,double[] portUsed,byte[] weeks,
            Action<int,byte,double,double> changed) =>
            Cache.GetValue(tables,t=>new WeeklyPopulation(t)).Apply(n,heads,food,fed,smooth,wealth,bonus,sizes,health,relief,
                owners,famine,pins,lodging,traffic,ports,sold,used,portUsed,weeks,changed);

        void Apply(double[] n,double[] heads,double[] food,double[] fed,
            double[] smooth,double[] wealth,double[] bonus,double[] sizes,double[] health,
            int[] relief,int[] owners,byte[] famine,JObject pins,double[] lodging,double[] traffic,
            double[] ports,double[] sold,double[] used,double[] portUsed,byte[] weeks,
            Action<int,byte,double,double> changed)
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

            // Famine is weighted by household heads and the smoothed fed
            // share. The monthly total instead uses this week's actual fill.
            int householdCount = (heads?.Length ?? 0) / ns;
            for (int s = 0; s < ns; s++)
            {
                for (int p = 0; p < np; p++)
                {
                    int g = s * np + p;
                    if (Inhabited(g)) fed[g] += Fed(pins, s, p, Value(food, g, double.NaN));
                }
                double total = 0, starving = 0, severe = 0;
                double add = FoodBonus(owners[s], relief, sizes, health);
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
                changed(s,on,share,acute);
            }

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
            var weeks=wealth==null?null:Bytes("distress")??new byte[ns*np];
            var stateOwners=new int[ns];
            for(int i=0;i<ns;i++)stateOwners[i]=BitConverter.ToInt16(owners,i*2);
            var changes=new System.Collections.Generic.List<(int State,byte On,double Share,double Acute)>();
            Apply(n,heads,food,fed,smooth,wealth,bonus,sizes,health,relief,stateOwners,famine,
                pins,lodging,traffic,ports,sold,used,portUsed,weeks,
                (s,on,share,acute)=>changes.Add((s,on,share,acute)));
            using var output = new MemoryStream();
            using var writer = new BinaryWriter(output);
            if(weeks!=null)writer.Write(weeks);
            writer.Write(changes.Count);
            int next=0;
            foreach(var change in changes)
            {
                writer.Write(change.State);
                while(next<(change.State+1)*np)writer.Write(fed[next++]);
                writer.Write(change.On);
                writer.Write(change.Share);
                writer.Write(change.Acute);
            }
            while(next<fed.Length)writer.Write(fed[next++]);
            foreach (double v in lodging) writer.Write(v);
            foreach (double v in traffic) writer.Write(v);
            foreach (double v in ports) writer.Write(v);
            writer.Write((int)packet["weeks"] + 1);
            return new JObject { ["data"] = output.ToArray() };
        }
    }
}
