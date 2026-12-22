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

        // Input from the live simulation. Only opening totals and the ownership
        // accumulator outlive a read or receive writes.
        internal sealed class Columns
        {
            internal double[] Qty, Stock, Transit, Made, Used, ShippedIn, ShippedOut, Owned, Inside, Opening;
            internal Action<double[],double[]> Inventory;
            internal readonly System.Collections.Generic.List<(string Name,int Length,int Cell,double Value)> Invalid =
                new System.Collections.Generic.List<(string,int,int,double)>();
        }

        static BinaryReader Read(JToken packet)
        {
            byte[] bytes = (byte[])packet["data"];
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
            var live=packet.Annotation<Columns>();
            using var input = live==null ? Read(packet) : null;
            var qty = live==null ? Column(input) : live.Qty;
            var stock = live==null ? Column(input) : live.Stock;
            var transit = live==null ? Column(input) : live.Transit;
            var snapshot=live==null ? qty : live.Opening ?? new double[qty.Length];
            bool round = stock != null && (bool)packet["qty32"];
            // Ordinary live campaigns have complete double columns. Leave
            // Float32 rounding and short-column diagnostics on the general path.
            if(!round && stock!=null && stock.Length>=qty.Length && transit!=null && transit.Length>=qty.Length)
            {
                for(int i=0;i<qty.Length;i++)snapshot[i]=qty[i]+stock[i]+transit[i];
            }
            else for (int i = 0; i < qty.Length; i++)
            {
                double total = stock == null ? qty[i] : qty[i] + At(stock, i);
                // TypedArray.map rounds the opening sum only when qty is a Float32Array.
                snapshot[i] = (round ? (double)(float)total : total) + At(transit, i);
            }
            opening = snapshot;
        }

        [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.AggressiveInlining)]
        static bool Near(double x, double y)
        {
            // The relative tolerance always has a scale of at least one.
            // Nonfinite differences still take the original comparison.
            double delta=Math.Abs(x-y);
            return delta<=1e-6 || delta<=1e-6*Math.Max(1,Math.Max(Math.Abs(x),Math.Abs(y)));
        }

        public JArray End(JToken packet, GameTables tables)
        {
            if (opening == null) throw new InvalidOperationException("ledger.end called without begin");
            var live=packet.Annotation<Columns>();
            using var input = live==null ? Read(packet) : null;
            var qty = live==null ? Column(input) : live.Qty;
            var stock = live==null ? Column(input) : live.Stock;
            var transit = live==null ? Column(input) : live.Transit;
            var made = live==null ? Column(input) : live.Made;
            var used = live==null ? Column(input) : live.Used;
            var shippedIn = live==null ? Column(input) : live.ShippedIn;
            var shippedOut = live==null ? Column(input) : live.ShippedOut;
            var owned = live==null ? Column(input) : live.Owned;
            var inside = stock == null ? null : live?.Inside ?? new double[stock.Length];
            int goods = (int)packet["dims"]["nGoods"], states = (int)packet["dims"]["nStates"];
            int nations = (int)packet["dims"]["nNations"], week = (int)packet["week"];
            var breaks = new JArray();

            string Id(string table, int i) => tables.Has(table) && i < tables[table].Count
                ? (string)tables[table][i]["id"] : "#" + i;
            string Cell(int i) => "state:" + Id("states", i / goods) + " good:" + Id("goods", i % goods);
            void Report(string check, JToken expected, double actual, string holder) =>
                breaks.Add(new JObject { ["check"] = check, ["week"] = week,
                    ["expected"] = expected, ["actual"] = actual, ["holder"] = holder });

            int cells=qty.Length;
            var initial=opening;
            if(initial.Length>=cells && made!=null && made.Length>=cells && used!=null && used.Length>=cells &&
                shippedIn!=null && shippedIn.Length>=cells && shippedOut!=null && shippedOut.Length>=cells &&
                stock!=null && stock.Length>=cells && transit!=null && transit.Length>=cells)
            {
                for(int i=0;i<cells;i++)
                {
                    double expected=initial[i]+made[i]-used[i]+(shippedIn[i]-shippedOut[i]);
                    double actual=qty[i]+stock[i]+transit[i];
                    if(!Near(expected,actual))Report("goods",expected,actual,Cell(i));
                }
            }
            else for (int i = 0; i < qty.Length; i++)
            {
                double expected = At(opening, i) + At(made, i) - At(used, i)
                    + (shippedIn == null ? 0 : At(shippedIn, i) - At(shippedOut, i));
                double actual = qty[i] + (stock == null ? 0 : At(stock, i)) + At(transit, i);
                if (!Near(expected, actual)) Report("goods", expected, actual, Cell(i));
            }

            void Invalid(string name,int length,int i,double x)
            {
                string where = length == states * goods ? Cell(i)
                    : length == states ? "state:" + Id("states", i)
                    : length == nations ? "nation:" + Id("nations", i) : "[" + i + "]";
                Report("finite", "a finite number", x, name + " " + where);
            }
            if (live!=null)
            {
                live.Inventory(owned,inside);
                foreach (var bad in live.Invalid) Invalid(bad.Name,bad.Length,bad.Cell,bad.Value);
            }
            else
            {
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
                        Invalid((string)band[0] + "." + (string)band[1],length,i,x);
                        reported = true;
                    }
                }
                if (input.BaseStream.Position != input.BaseStream.Length)
                    throw new InvalidDataException("Unexpected goods ledger data");

            }

            int shared=qty.Length==0 ? 0 : Math.Min(qty.Length,owned.Length);
            for(int i=0;i<shared;i++)
                if(!Near(qty[i],owned[i]))Report("stock-owners",owned[i],qty[i],Cell(i));
            for(int i=shared;i<qty.Length;i++)
                Report("stock-owners",double.NaN,qty[i],Cell(i));
            if (stock != null)
                for (int i = 0; i < stock.Length; i++)
                    if (!Near(stock[i], inside[i])) Report("stock-owners", inside[i], stock[i], "inputs " + Cell(i));
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.GoodsLedgerChecks, qty.Length + (long)(stock?.Length ?? 0));
            opening = null;
            return breaks;
        }
    }
}
