using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class SiteCapacity
    {
        // Live sites are state x building type. Each following host-state row
        // holds profession reservations in order and the remaining peasant pool.
        public static JObject Run(JObject packet)
        {
            int states = (int)packet["states"], types = (int)packet["nT"], count = (int)packet["P"];
            int cells = states * types, stride = count + 1;
            int generic = (int)packet["generic"];
            bool asked = (bool)packet["asked"];
            var output = new double[cells + states * stride];
            using var stream = new MemoryStream(Convert.FromBase64String((string)packet["data"]), false);
            using var reader = new BinaryReader(stream);
            int state;
            while ((state = reader.ReadInt32()) >= 0)
            {
                int cell = reader.ReadInt32();
                if (cell >= 0) output[cell]++;
                double size = reader.ReadDouble();
                int lines = reader.ReadInt32(), start = cells + state * stride;
                for (int i = 0; i < lines; i++)
                {
                    int p = reader.ReadInt32();
                    if (p < 0) p = generic;
                    double perCap = reader.ReadDouble();
                    if (p >= 0) output[start + p] += size * perCap;
                }
            }
            while ((state = reader.ReadInt32()) >= 0)
            {
                int lines = reader.ReadInt32(), start = cells + state * stride;
                double capacity = 0, run = 0;
                if (!asked)
                {
                    capacity = reader.ReadDouble();
                    run = Math.Min(reader.ReadDouble() / capacity, reader.ReadDouble());
                }
                for (int i = 0; i < lines; i++)
                {
                    int p = reader.ReadInt32();
                    double need = reader.ReadDouble(), filled = reader.ReadDouble();
                    double vacancy = (asked ? need : need * capacity * run) - filled;
                    if (p >= 0 && vacancy > 0) output[start + p] += vacancy;
                }
            }
            if (stream.Position < stream.Length) ReservePeasants(packet, reader, count, output, cells);
            var bytes = new byte[output.Length * 8];
            Buffer.BlockCopy(output, 0, bytes, 0, bytes.Length);
            return new JObject { ["data"] = Convert.ToBase64String(bytes) };
        }

        static void ReservePeasants(JObject packet, BinaryReader reader, int count, double[] output, int cells)
        {
            int co = (int)packet["co"], hands = (int)packet["ha"], servants = (int)packet["sv"];
            var wp = packet["wp"].ToObject<int[]>();
            var pw = packet["pw"].ToObject<double[]>();
            var donors = packet["donors"].ToObject<int[][]>();
            var jobless = new double[count];
            var plots = new double[count];
            var stock = (bool)packet["stock"] ? new double[count * count] : null;
            double Qualified(int q, int p)
            {
                if (p == q || wp[p] == 0 || p == servants) return 0;
                if (p == hands) return double.PositiveInfinity;
                return stock == null ? 0 : stock[q * count + p] * pw[p];
            }
            while (reader.BaseStream.Position < reader.BaseStream.Length)
            {
                int start = cells + reader.ReadInt32() * (count + 1);
                double own = reader.ReadDouble(), crew = reader.ReadDouble(), left = 0;
                for (int p = 0; p < count; p++)
                {
                    double workers = reader.ReadDouble(), employed = reader.ReadDouble();
                    plots[p] = reader.ReadDouble();
                    jobless[p] = Math.Max(0, workers - employed - plots[p]);
                    if (p == co) left = Math.Max(0, workers - own - crew);
                }
                if (stock != null)
                    for (int i = 0; i < stock.Length; i++) stock[i] = reader.ReadDouble();
                // One shared pool per state. Spend it once, in profession order.
                for (int p = 0; p < count && left > 0; p++)
                {
                    double promised = output[start + p];
                    if (!(promised > 0) || wp[p] == 0 || p == servants) continue;
                    double free = jobless[p] + plots[p];
                    for (int q = 0; q < count; q++)
                        if (q != p && wp[q] != 0)
                            free += Math.Min(Qualified(q, p), jobless[q] * pw[p] / pw[q]);
                    foreach (int q in donors[p]) free += jobless[q];
                    left -= Math.Min(Qualified(co, p), Math.Max(0, promised - free));
                }
                output[start + count] = Math.Max(0, left);
            }
        }
    }
}
