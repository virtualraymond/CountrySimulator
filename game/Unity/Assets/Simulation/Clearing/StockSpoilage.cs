using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.CompilerServices;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Sparse bridge from the live clearing world to the existing native
    // stock ledger. MarketStocks owns the order of spoilage and rounding.
    public static class StockSpoilage
    {
        static readonly ConditionalWeakTable<GameTables, MarketGoods> Goods = new ConditionalWeakTable<GameTables, MarketGoods>();

        public static JObject Run(JObject packet, GameTables tables)
        {
            var goods = Goods.GetValue(tables, t => new MarketGoods(t));
            int width = goods.Id.Length, cells = checked(tables["states"].Count * width);
            var qty = new double[cells];
            var inQty = new double[cells];
            var store = new double[cells];
            var used = new double[cells];
            var spoiled = new double[cells];
            var columns = new[] { qty, inQty, store, used, spoiled };
            var stocks = new MarketStocks(goods, qty, inQty, store);
            var data = Convert.FromBase64String((string)packet["data"]);
            using var input = new BinaryReader(new MemoryStream(data));
            int count = input.ReadInt32();
            var buildings = new List<JObject>(count);
            var entries = new List<(int Building, short Code, JObject Shelf, string Id, double Initial)>();
            for (int i = 0; i < count; i++)
            {
                int index = input.ReadInt32(), state = input.ReadInt32(), items = input.ReadUInt16();
                JObject held = null, inputs = null;
                for (int j = 0; j < items; j++)
                {
                    short code = input.ReadInt16();
                    int g = code < 0 ? ~code : code;
                    double value = input.ReadDouble();
                    if (!(goods.SpoilRates[g] > 0)) continue;
                    var shelf = code < 0 ? (inputs ??= new JObject()) : (held ??= new JObject());
                    string id = goods.Id[g];
                    shelf[id] = value;
                    entries.Add((index, code, shelf, id, value));
                }
                if (held == null && inputs == null) continue;
                var building = new JObject { ["id"] = index, ["state"] = state, ["held"] = held ?? new JObject() };
                if (inputs != null) building["inStock"] = inputs;
                buildings.Add(building);
            }
            long balances = input.BaseStream.Position;
            while (input.BaseStream.Position < data.Length)
            {
                int i = input.ReadInt32(), mask = input.ReadByte();
                for (int k = 0; k < columns.Length; k++)
                    if ((mask & (1 << k)) != 0) columns[k][i] = input.ReadDouble();
            }
            stocks.Spoil(buildings, used, spoiled);

            using var buffer = new MemoryStream();
            using var output = new BinaryWriter(buffer);
            int changes = 0;
            output.Write(changes);
            foreach (var entry in entries)
            {
                double left = (double?)entry.Shelf[entry.Id] ?? 0;
                if (left == entry.Initial) continue;
                output.Write(entry.Building);
                output.Write(entry.Code);
                output.Write(left);
                changes++;
            }
            // Compare against the original encoded columns without allocating
            // a second dense grid. A set output bit also carries exact zeros.
            input.BaseStream.Position = balances;
            while (input.BaseStream.Position < data.Length)
            {
                int i = input.ReadInt32(), mask = input.ReadByte(), changed = 0;
                for (int k = 0; k < columns.Length; k++)
                {
                    double initial = (mask & (1 << k)) != 0 ? input.ReadDouble() : 0;
                    if (columns[k][i] != initial) changed |= 1 << k;
                }
                if (changed == 0) continue;
                output.Write(i);
                output.Write((byte)changed);
                for (int k = 0; k < columns.Length; k++)
                    if ((changed & (1 << k)) != 0) output.Write(columns[k][i]);
            }
            buffer.Position = 0;
            output.Write(changes);
            return new JObject { ["data"] = Convert.ToBase64String(buffer.GetBuffer(), 0, (int)buffer.Length) };
        }
    }
}
