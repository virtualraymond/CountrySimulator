using System;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // core/ledger.js. Capture opening goods before any transactions, then
    // report conservation, finite arrays and ownership in reference order.
    public sealed class GoodsLedger
    {
        double[] opening;

        static BinaryReader Read(JToken packet)
        {
            byte[] bytes = Convert.FromBase64String((string)packet["data"]);
            return new BinaryReader(new MemoryStream(bytes, 0, bytes.Length, false, true));
        }

        static double[] Column(BinaryReader reader)
        {
            int length = reader.ReadInt32();
            if (length < 0) return null;
            var values = new double[length];
            int count = reader.ReadInt32();
            if (count < 0)
            {
                var stream = (MemoryStream)reader.BaseStream;
                int bytes = length * 8;
                Buffer.BlockCopy(stream.GetBuffer(), (int)stream.Position, values, 0, bytes);
                stream.Position += bytes;
            }
            else for (int k = 0; k < count; k++) values[reader.ReadInt32()] = reader.ReadDouble();
            return values;
        }

        static double At(double[] values, int i) => i < values.Length ? values[i] : double.NaN;

        public void Begin(JToken packet, GameTables tables)
        {
            using var input = Read(packet);
            var qty = Column(input);
            var stock = Column(input);
            var transit = Column(input);
            bool round = stock != null && (bool)packet["qty32"];
            for (int i = 0; i < qty.Length; i++)
            {
                double total = stock == null ? qty[i] : qty[i] + At(stock, i);
                // TypedArray.map rounds the opening sum only when qty is a Float32Array.
                qty[i] = (round ? (double)(float)total : total) + At(transit, i);
            }
            opening = qty;
        }

        static bool Near(double x, double y) =>
            Math.Abs(x - y) <= 1e-6 * Math.Max(1, Math.Max(Math.Abs(x), Math.Abs(y)));

        public JArray End(JToken packet, GameTables tables)
        {
            if (opening == null) throw new InvalidOperationException("ledger.end called without begin");
            using var input = Read(packet);
            var qty = Column(input);
            var stock = Column(input);
            var transit = Column(input);
            var made = Column(input);
            var used = Column(input);
            var shippedIn = Column(input);
            var shippedOut = Column(input);
            var owned = Column(input);
            var inside = stock == null ? null : new double[stock.Length];
            int goods = (int)packet["dims"]["nGoods"], states = (int)packet["dims"]["nStates"];
            int nations = (int)packet["dims"]["nNations"], week = (int)packet["week"];
            var breaks = new JArray();

            string Id(string table, int i) => tables.Has(table) && i < tables[table].Count
                ? (string)tables[table][i]["id"] : "#" + i;
            string Cell(int i) => "state:" + Id("states", i / goods) + " good:" + Id("goods", i % goods);
            void Report(string check, JToken expected, double actual, string holder) =>
                breaks.Add(new JObject { ["check"] = check, ["week"] = week,
                    ["expected"] = expected, ["actual"] = actual, ["holder"] = holder });

            for (int i = 0; i < qty.Length; i++)
            {
                double expected = At(opening, i) + At(made, i) - At(used, i)
                    + (shippedIn == null ? 0 : At(shippedIn, i) - At(shippedOut, i));
                double actual = qty[i] + (stock == null ? 0 : At(stock, i)) + At(transit, i);
                if (!Near(expected, actual)) Report("goods", expected, actual, Cell(i));
            }

            var index = packet["gids"].Values<string>().Select(tables["goods"].IndexOf).ToArray();
            int state;
            while ((state = input.ReadInt32()) != int.MinValue)
            {
                int tag = input.ReadInt32(), good = index[tag >> 1];
                double quantity = input.ReadDouble();
                if (good < 0) continue;
                var target = (tag & 1) == 0 ? owned : inside;
                int i = state * goods + good;
                if ((uint)i < (uint)target.Length) target[i] += quantity;
            }
            int k;
            while ((k = input.ReadInt32()) >= 0)
            {
                double quantity = input.ReadDouble();
                if (owned.Length != 0) owned[k % owned.Length] += quantity;
            }
            int routes = input.ReadInt32();
            for (int j = 0; j < routes; j++)
            {
                int src = input.ReadInt32(), good = input.ReadInt32();
                double waiting = input.ReadDouble();
                int i = src * goods + good;
                if (waiting > 0 && src >= 0 && (uint)i < (uint)owned.Length) owned[i] += waiting;
            }

            foreach (var band in packet["bands"])
            {
                int length = (int)band[2], count = (int)band[3];
                bool reported = false;
                for (int j = 0; j < count; j++)
                {
                    int i = input.ReadInt32();
                    double x = input.ReadDouble();
                    if (reported || (!double.IsNaN(x) && !double.IsInfinity(x))) continue;
                    string where = length == states * goods ? Cell(i)
                        : length == states ? "state:" + Id("states", i)
                        : length == nations ? "nation:" + Id("nations", i) : "[" + i + "]";
                    Report("finite", "a finite number", x, (string)band[0] + "." + (string)band[1] + " " + where);
                    reported = true;
                }
            }
            if (input.BaseStream.Position != input.BaseStream.Length)
                throw new InvalidDataException("Unexpected goods ledger data");

            for (int i = 0; i < qty.Length; i++)
                if (!Near(qty[i], At(owned, i))) Report("stock-owners", At(owned, i), qty[i], Cell(i));
            if (stock != null)
                for (int i = 0; i < stock.Length; i++)
                    if (!Near(stock[i], inside[i])) Report("stock-owners", inside[i], stock[i], "inputs " + Cell(i));
            opening = null;
            return breaks;
        }
    }
}
