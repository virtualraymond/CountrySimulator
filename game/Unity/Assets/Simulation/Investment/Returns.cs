using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class Returns
    {
        const int Ring = 36;
        const double PriceWeek = 1.0 / 52, SupplyMonth = 1.0 / 6, SellThrough = .5;

        static double[] Dense(BinaryReader input, int count)
        {
            byte[] raw = input.ReadBytes(count * 8);
            var values = new double[count];
            Buffer.BlockCopy(raw, 0, values, 0, count * 8);
            return values;
        }

        static double[] Sparse(BinaryReader input, int count, double[] baseline = null)
        {
            int size = input.ReadInt32();
            var values = baseline == null ? new double[count] : (double[])baseline.Clone();
            if (size == 0) return values;
            if (size != (count + 7) / 8) throw new InvalidDataException("Investment column size mismatch");
            var flags = input.ReadBytes(size);
            for (int i = 0; i < count; i++)
                if ((flags[i >> 3] & 1 << (i & 7)) != 0) values[i] = input.ReadDouble();
            return values;
        }

        static void Write(BinaryWriter output, double[] values)
        {
            var flags = new byte[(values.Length + 7) / 8];
            for (int i = 0; i < values.Length; i++)
                if (BitConverter.DoubleToInt64Bits(values[i]) != 0) flags[i >> 3] |= (byte)(1 << (i & 7));
            output.Write(flags);
            foreach (double v in values) if (BitConverter.DoubleToInt64Bits(v) != 0) output.Write(v);
        }

        public static JObject Run(JObject packet, GameTables tables)
        {
            using var stream = new MemoryStream(Convert.FromBase64String((string)packet["data"]), false);
            using var input = new BinaryReader(stream);
            using var bytes = new MemoryStream();
            using var output = new BinaryWriter(bytes);
            var result = new JObject();
            switch ((string)packet["mode"])
            {
                case "profits": Record(packet, input, output, result); break;
                case "fresh": Fresh(input, output); break;
                case "pipeline": Pipeline(input, output); break;
                default: throw new InvalidDataException("Unknown investment stage");
            }
            if (stream.Position != stream.Length) throw new InvalidDataException("Trailing investment data");
            result["data"] = Convert.ToBase64String(bytes.GetBuffer(), 0, (int)bytes.Length);
            return result;
        }

        static void Record(JObject packet, BinaryReader input, BinaryWriter output, JObject result)
        {
            int states = (int)packet["S"], nations = (int)packet["N"], goods = (int)packet["G"];
            int types = (int)packet["T"], services = (int)packet["K"], items = goods + services;
            int cells = states * goods, market = nations * goods, firms = nations * types;
            bool month = (bool)packet["month"], history = (bool)packet["history"];
            var nation = new int[states];
            for (int i = 0; i < states; i++) nation[i] = input.ReadInt32();
            var profit = Sparse(input, states * types);
            var national = Dense(input, nations);
            var revenue = history ? Sparse(input, firms) : new double[firms];
            var value = history ? Sparse(input, firms) : new double[firms];
            var seen = history ? input.ReadBytes(firms) : new byte[firms];
            var last = (bool)packet["last"] ? Sparse(input, profit.Length) : null;
            var cap = month ? new double[profit.Length] : null;
            var sold = new double[firms];
            var made = new double[firms];
            var eaten = new List<(int state, double amount)>();
            for (int s = input.ReadInt32(); s >= 0; s = input.ReadInt32())
            {
                int t = input.ReadInt32(), flags = input.ReadInt32(), n = nation[s];
                double p = input.ReadDouble();
                if ((flags & 2) != 0)
                {
                    double amount = input.ReadDouble();
                    if (amount > 0) eaten.Add((s, amount));
                }
                else
                {
                    double r = input.ReadDouble(), m = input.ReadDouble();
                    if (t >= 0) { sold[n * types + t] += r; made[n * types + t] += m; }
                    national[n] += p;
                }
                double open = month ? input.ReadDouble() : 0;
                if ((flags & 1) != 0 || t < 0) continue;
                profit[s * types + t] += p;
                if (month) cap[s * types + t] += open;
            }
            for (int i = 0; i < firms; i++)
            {
                if (!(made[i] > 0)) continue;
                if (seen[i] == 0)
                {
                    revenue[i] = sold[i]; value[i] = made[i]; seen[i] = 1;
                    continue;
                }
                revenue[i] += SellThrough * (sold[i] - revenue[i]);
                value[i] += SellThrough * (made[i] - value[i]);
            }
            Write(output, revenue); Write(output, value); output.Write(seen);

            var avg = Dense(input, cells);
            var price = Sparse(input, cells, avg);
            var fill = Sparse(input, cells);
            var orders = Sparse(input, cells);
            var wait = Sparse(input, cells);
            bool wanted = (bool)packet["wanted"];
            for (int i = 0; i < cells; i++)
            {
                avg[i] += (price[i] - avg[i]) * PriceWeek;
                output.Write(avg[i]);
                fill[i] += !wanted ? wait[i] : orders[i] > 0 ? Math.Max(0, 1 - wait[i] / orders[i]) : 1;
            }
            if ((bool)packet["cp"])
            {
                var now = Dense(input, states);
                var prior = (bool)packet["avg"] ? Dense(input, states) : now;
                for (int s = 0; s < states; s++) output.Write(prior[s] + (now[s] - prior[s]) * PriceWeek);
            }
            var supply = Sparse(input, market);
            var production = Sparse(input, cells);
            var incoming = Sparse(input, cells);
            var outgoing = Sparse(input, cells);
            var normal = month ? Sparse(input, market) : null;
            var buy = Sparse(input, states * items);
            var make = Sparse(input, states * items);
            var demand = Sparse(input, states * services);
            var provided = Sparse(input, states * services);
            var unmet = Sparse(input, cells);
            for (int s = 0; s < states; s++)
            {
                for (int g = 0; g < goods; g++)
                {
                    int i = s * goods + g;
                    supply[nation[s] * goods + g] += production[i] + (incoming[i] - outgoing[i]);
                    buy[s * items + g] += orders[i];
                    make[s * items + g] += production[i];
                    buy[s * items + g] += unmet[i];
                }
                for (int k = 0; k < services; k++)
                {
                    buy[s * items + goods + k] += demand[s * services + k];
                    make[s * items + goods + k] += provided[s * services + k];
                }
            }
            int plot = (int)packet["plot"];
            if (plot >= 0) foreach (var entry in eaten)
            {
                int i = entry.state * items + plot;
                make[i] = Math.Max(0, make[i] - entry.amount);
            }
            int weeks = (int)packet["weeks"] + 1;
            output.Write(month ? 0 : weeks);
            if (!month)
            {
                Write(output, profit);
                foreach (double p in national) output.Write(p);
                Write(output, fill); Write(output, supply); Write(output, buy); Write(output, make);
                return;
            }
            Write(output, buy); Write(output, make); Write(output, cap);
            var fresh = new JArray();
            for (int c = 0; c < cap.Length; c++)
            {
                if (!(cap[c] > 0)) continue;
                output.Write(profit[c] / cap[c]);
                if (last == null || last[c] > 0) continue;
                // Only pre-existing open peers seed the first 35 months.
                var request = new JArray(c);
                for (int s = 0; s < states; s++)
                {
                    int peer = s * types + c % types;
                    if (nation[s] == nation[c / types] && cap[peer] > 0 && last[peer] > 0) request.Add(peer);
                }
                fresh.Add(request);
            }
            result["fresh"] = fresh;
            foreach (double p in national) output.Write(p);
            foreach (double f in fill) output.Write(f / Math.Max(1, weeks));
            for (int i = 0; i < market; i++)
                normal[i] += (Math.Max(0, supply[i]) - normal[i]) * SupplyMonth;
            Write(output, normal);
        }

        static double Output(BinaryReader input) => input.ReadDouble() * input.ReadDouble() * input.ReadDouble();

        static void Fresh(BinaryReader input, BinaryWriter output)
        {
            while (input.BaseStream.Position < input.BaseStream.Length)
            {
                input.ReadInt32(); // destination cell in request order
                int count = input.ReadInt32();
                if (count == 0)
                {
                    double margin = 0;
                    for (int n = input.ReadInt32(); n > 0; n--) margin += Output(input) * input.ReadDouble();
                    for (int n = input.ReadInt32(); n > 0; n--) margin -= input.ReadDouble() * input.ReadDouble();
                    for (int j = 0; j < Ring - 1; j++) output.Write(margin * 52 / 12);
                    continue;
                }
                var total = new double[Ring - 1];
                double sum = 0;
                for (int i = 0; i < count; i++)
                {
                    double weight = input.ReadDouble();
                    sum += weight;
                    for (int j = 0; j < total.Length; j++) total[j] += weight * input.ReadDouble();
                }
                foreach (double v in total) output.Write(v / sum);
            }
        }

        static void Pipeline(BinaryReader input, BinaryWriter output)
        {
            Dictionary<int, double> ReadFlows()
            {
                var amounts = new Dictionary<int, double>();
                for (int i = input.ReadInt32(); i >= 0; i = input.ReadInt32())
                {
                    amounts.TryGetValue(i, out double old);
                    amounts[i] = old + input.ReadDouble() * input.ReadDouble() * Output(input);
                }
                return amounts;
            }
            var building = ReadFlows();
            var current = ReadFlows();
            foreach (var entry in building)
            {
                current.TryGetValue(entry.Key, out double cur);
                double b = entry.Value;
                output.Write(entry.Key); output.Write(b);
                output.Write(b > 0 ? cur > 0 ? b / cur : 1 : 0);
            }
            output.Write(-1);
            var owed = new Dictionary<int, double>();
            while (input.BaseStream.Position < input.BaseStream.Length)
            {
                int i = input.ReadInt32();
                owed.TryGetValue(i, out double old);
                owed[i] = old + Math.Max(0, input.ReadDouble() - input.ReadDouble() - input.ReadDouble());
            }
            foreach (var entry in owed) { output.Write(entry.Key); output.Write(entry.Value); }
            output.Write(-1);
        }
    }
}
