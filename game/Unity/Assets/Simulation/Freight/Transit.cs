using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.CompilerServices;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Stage 3: spoil every lot before any landings, then process arrivals in
    // the original lot order. Overseas payments stay with the existing ledger.
    public static class Transit
    {
        static readonly ConditionalWeakTable<GameTables, MarketGoods> Goods = new ConditionalWeakTable<GameTables, MarketGoods>();

        sealed class Stock
        {
            public double InTransit, Quantity, Used, Spoiled;
        }

        sealed class Trader
        {
            public double Held, Landed;
        }

        struct Lot
        {
            public int Destination, Route, Cell, Holder, Arrival;
            public double Quantity;
        }

        public static JObject Run(JObject packet, GameTables tables)
        {
            int week = (int)packet["week"], states = (int)packet["states"];
            bool landed = (bool)packet["landed"];
            var rates = Goods.GetValue(tables, t => new MarketGoods(t)).SpoilRates;
            var lots = new Lot[(int)packet["lots"]];
            var arrived = new double[(int)packet["routes"]];
            var stock = new Dictionary<int, Stock>();
            var traders = new Dictionary<int, Trader>();
            using var input = new BinaryReader(new MemoryStream(Convert.FromBase64String((string)packet["data"])));
            using var buffer = new MemoryStream();
            using var output = new BinaryWriter(buffer);

            // The packet starts with the sparse set of seeded routes. Replay
            // these records after spoilage, before adding the incoming lots.
            int seeds = input.ReadInt32();
            input.BaseStream.Position += checked(16L * seeds);
            for (int j = 0; j < lots.Length; j++)
            {
                ref var lot = ref lots[j];
                int dst = lot.Destination = input.ReadInt32();
                int good = input.ReadUInt16(), nation = input.ReadUInt16();
                lot.Arrival = input.ReadInt32();
                lot.Route = input.ReadInt32();
                lot.Quantity = input.ReadDouble();
                int flags = input.ReadByte();
                bool sea = dst < 0;
                int index = checked((sea ? -1 - dst : dst) * rates.Length + good);
                // Negative keys keep overseas inbound balances separate from land.
                lot.Cell = sea ? ~index : index;
                if ((flags & 1) != 0)
                {
                    var cell = new Stock { InTransit = input.ReadDouble() };
                    if (!sea)
                    {
                        cell.Quantity = input.ReadDouble();
                        cell.Used = input.ReadDouble();
                    }
                    cell.Spoiled = input.ReadDouble();
                    stock.Add(lot.Cell, cell);
                }
                if (!sea)
                {
                    lot.Holder = checked(nation * states * rates.Length + index);
                    if ((flags & 2) != 0)
                        traders.Add(lot.Holder, new Trader { Held = input.ReadDouble(), Landed = landed ? input.ReadDouble() : 0 });
                }

                double rate = rates[good];
                if (!(rate > 0 && lot.Quantity > 0))
                {
                    output.Write((byte)0);
                    continue;
                }
                double loss = lot.Quantity * rate;
                lot.Quantity -= loss;
                var balance = stock[lot.Cell];
                output.Write((byte)(sea ? 2 : 1));
                output.Write(index);
                output.Write(lot.Quantity);
                output.Write(balance.InTransit -= loss);
                if (!sea) output.Write(balance.Used += loss);
                output.Write(balance.Spoiled += loss);
            }
            if (input.BaseStream.Position != input.BaseStream.Length) throw new InvalidDataException("Transit packet length");

            input.BaseStream.Position = sizeof(int);
            output.Write(seeds);
            for (int i = 0; i < seeds; i++)
            {
                int route = input.ReadInt32();
                output.Write(route);
                output.Write(input.ReadInt32() - 1);
                output.Write(arrived[route] = input.ReadDouble());
            }
            foreach (var lot in lots)
            {
                if (lot.Arrival > week)
                {
                    output.Write((byte)0);
                    continue;
                }
                bool sea = lot.Destination < 0, positive = lot.Quantity > 0;
                bool known = positive && lot.Route >= 0;
                output.Write((byte)(1 | (sea ? 2 : 0) | (known ? 4 : 0) | (positive ? 8 : 0)));
                if (known)
                {
                    output.Write(lot.Route);
                    output.Write(arrived[lot.Route] += lot.Quantity);
                }
                if (sea)
                {
                    if (positive) output.Write(-1 - lot.Destination);
                    continue;
                }
                var cell = stock[lot.Cell];
                output.Write(lot.Cell);
                output.Write(cell.InTransit -= lot.Quantity);
                if (!positive) continue;
                var trader = traders[lot.Holder];
                output.Write(lot.Holder);
                output.Write(trader.Held += lot.Quantity);
                output.Write(cell.Quantity += lot.Quantity);
                if (landed) output.Write(trader.Landed += lot.Quantity);
            }
            return new JObject { ["data"] = Convert.ToBase64String(buffer.GetBuffer(), 0, (int)buffer.Length) };
        }
    }
}
