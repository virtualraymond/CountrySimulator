using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.CompilerServices;
using System.Text.RegularExpressions;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class TraderSettlement
    {
        static readonly ConditionalWeakTable<GameTables, MarketGoods> Goods = new ConditionalWeakTable<GameTables, MarketGoods>();

        sealed class Cell
        {
            public double Stock, Used, Spoiled;
            public bool Changed;
            public void Lose(double amount)
            {
                Stock -= amount;
                Used += amount;
                Spoiled += amount;
                Changed = true;
            }
        }

        public static JObject Spoil(JObject packet, GameTables tables)
        {
            var rates = Goods.GetValue(tables, t => new MarketGoods(t)).SpoilRates;
            int area = (int)packet["area"], nGoods = (int)packet["nGoods"];
            using var reader = new BinaryReader(new MemoryStream(Convert.FromBase64String((string)packet["data"])));
            var cells = new Dictionary<int, Cell>();
            for (int k = (int)packet["cells"]; k > 0; k--)
                cells.Add(reader.ReadInt32(), new Cell { Stock = reader.ReadDouble(), Used = reader.ReadDouble(), Spoiled = reader.ReadDouble() });

            using var stream = new MemoryStream();
            using var writer = new BinaryWriter(stream);
            int lots = 0, queues = 0;
            var remaining = new Dictionary<int, double>();
            for (int k = (int)packet["lots"]; k > 0; k--)
            {
                int j = reader.ReadInt32();
                double qty = reader.ReadDouble(), rate = rates[j % nGoods];
                if (remaining.TryGetValue(j, out double left)) qty = left;
                if (!(rate > 0 && qty > 0)) continue;
                double loss = qty * rate;
                if (loss > 0)
                {
                    left = qty - loss;
                    if (left < -1e-9 * Math.Max(1, loss)) throw new InvalidDataException("Trader stock underflow");
                    remaining[j] = left > 0 ? left : 0;
                    writer.Write(j);
                    writer.Write(remaining[j]);
                    lots++;
                }
                cells[j % area].Lose(loss);
            }
            for (int k = (int)packet["queues"]; k > 0; k--)
            {
                int route = reader.ReadInt32(), i = reader.ReadInt32();
                double qty = reader.ReadDouble(), unpaid = reader.ReadDouble(), rate = rates[i % nGoods];
                if (!(rate > 0 && qty > 0)) continue;
                double loss = qty * rate;
                writer.Write(route);
                writer.Write(qty - loss);
                writer.Write(unpaid * (1 - rate));
                queues++;
                cells[i].Lose(loss);
            }
            foreach (var pair in cells)
            {
                var cell = pair.Value;
                if (!cell.Changed) continue;
                writer.Write(pair.Key);
                writer.Write(cell.Stock);
                writer.Write(cell.Used);
                writer.Write(cell.Spoiled);
            }
            return new JObject { ["lots"] = lots, ["queues"] = queues, ["data"] = Convert.ToBase64String(stream.ToArray()) };
        }

        public static JObject Settle(JObject packet, GameTables tables)
        {
            var result = new JObject { ["publish"] = (bool)packet["publish"] };
            if ((int)packet["week"] != 0 || (bool)packet["overseas"]) return result;
            int ng = (int)packet["nGoods"];
            var yearly = new double[ng];
            using var stream = new MemoryStream(Convert.FromBase64String((string)packet["made"]));
            using var input = new BinaryReader(stream);
            for (int i = 0; stream.Position < stream.Length; i++)
                yearly[i % ng] += 52 * input.ReadDouble();
            result["overseas"] = Initialize(yearly, tables);
            return result;
        }

        static double Volume(JToken value)
        {
            if (value?.Type == JTokenType.Float || value?.Type == JTokenType.Integer) return (double)value;
            var match = Regex.Match((string)value ?? "", @"-?[0-9]+(?:\.[0-9]+)?");
            return match.Success ? double.Parse(match.Value, CultureInfo.InvariantCulture) / 100 : 0;
        }

        internal static JObject Initialize(double[] yearly, GameTables tables,Func<string,Array,JObject> store=null)
        {
            const int ring = 52;
            int regions = tables.Has("overseas_regions") ? tables["overseas_regions"].Count : 0;
            int ng = yearly.Length, n = regions * ng;
            var side = new sbyte[n];
            var price = new double[n];
            var normal = new double[n];
            var pool = new double[n];
            var purse = new double[regions];
            var shipped = new double[n * ring];
            var bought = new double[n * ring];
            var cycle = new double[n];
            for (int i = 0; i < n; i++) cycle[i] = 1;
            var goods = tables["goods"];
            for (int r = 0; r < regions; r++)
            {
                if (!(tables["overseas_regions"][r]["trade"] is JArray trade)) continue;
                foreach (var row in trade)
                {
                    int g = goods.IndexOf((string)row["good"] ?? "");
                    double? reference = (double?)row["refPrice"];
                    if (g < 0 || g >= ng || reference == null) continue;
                    int i = r * ng + g;
                    side[i] = (sbyte)((string)row["side"] == "buys" ? 1 : -1);
                    price[i] = reference.Value * ((double?)goods[g]["basePrice"] ?? 1);
                    normal[i] = Volume(row["volume"]) * yearly[g];
                    if (side[i] < 0) pool[i] = normal[i] / 4;
                    else purse[r] += 2 * normal[i] * price[i];
                    var history = side[i] > 0 ? shipped : bought;
                    for (int k = 0; k < ring; k++) history[i * ring + k] = normal[i] / ring;
                }
            }
            store??=SaveArrays.Encode;
            JObject F(double[] values) => store("Float64Array", values);
            var result = new JObject
            {
                ["side"] = store("Int8Array", side), ["ref"] = F(price), ["price"] = F(price),
                ["normal"] = F(normal), ["pool"] = F(pool), ["inbound"] = F(new double[n]),
                ["shipped"] = F(shipped), ["bought"] = F(bought), ["purse"] = F(purse),
                ["normalPurse"] = F(purse), ["cycle"] = F(cycle), ["cycleOn"] = 1,
                ["status"] = store("Int8Array", new sbyte[n])
            };
            foreach (string key in new[] { "wkRefill", "wkBought", "wkSent", "wkSold", "wkSpoil", "soldCum", "paidCum" })
                result[key] = F(new double[n]);
            return result;
        }
    }
}
