using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // One market snapshot, shared by every advertised freight class.
    public sealed class TransportEdges
    {
        static readonly ConditionalWeakTable<GameTables, Map> Maps = new ConditionalWeakTable<GameTables, Map>();

        sealed class Map
        {
            internal readonly RouteUnits Units;
            internal readonly int[] Start, To, Leg, Zone;
            internal readonly bool[] NeedsPass;
            internal readonly int Services, Haulage, Rail, Shipping;

            internal Map(GameTables tables)
            {
                Units = new RouteUnits(tables);
                int n = tables["states"].Count;
                var rows = tables.Has("services") ? tables.Rows("services") :
                    tables.Rows("goods").Where(g => (string)g["kind"] == "freight" || (string)g["kind"] == "service");
                var ids = rows.Select(r => (string)r["id"]).ToList();
                Services = ids.Count;
                Haulage = ids.IndexOf("haulage");
                Rail = ids.IndexOf("railfreight");
                Shipping = ids.IndexOf("shipping");

                Zone = new int[n];
                var zones = new Dictionary<string, int>();
                for (int s = 0; s < n; s++)
                {
                    var id = tables["states"][s]["seaZone"];
                    if (id?.Type == JTokenType.Integer || id?.Type == JTokenType.Float) Zone[s] = (int)id;
                    else if (string.IsNullOrEmpty((string)id)) Zone[s] = -1;
                    else if (tables.Has("sea_zones")) Zone[s] = tables["sea_zones"].IndexOf((string)id);
                    else
                    {
                        if (!zones.ContainsKey((string)id)) zones.Add((string)id, zones.Count);
                        Zone[s] = zones[(string)id];
                    }
                }
                // Each state's incident legs occur in table order, in both directions.
                NeedsPass = tables.Rows("legs").Select(r => (bool?)r["needsPass"] == true).ToArray();
                Start = new int[n + 1];
                for (int i = 0; i < NeedsPass.Length; i++)
                {
                    var edge = Units.GetLeg(i);
                    Start[edge.From + 1]++;
                    Start[edge.To + 1]++;
                }
                for (int s = 1; s <= n; s++) Start[s] += Start[s - 1];
                var cursor = (int[])Start.Clone();
                To = new int[Start[n]];
                Leg = new int[To.Length];
                for (int i = 0; i < NeedsPass.Length; i++)
                {
                    var edge = Units.GetLeg(i);
                    int j = cursor[edge.From]++;
                    To[j] = edge.To;
                    Leg[j] = i;
                    j = cursor[edge.To]++;
                    To[j] = edge.From;
                    Leg[j] = i;
                }
            }
        }

        readonly Map map;
        readonly short[] nations;
        readonly double[] gold, prices, fromWeight, toWeight;
        readonly byte[] ports, flags;
        readonly List<int> portList = new List<int>();

        public TransportEdges(NativeWorld world, RouteCosts.Book book, double[] levels)
        {
            var tables = NativeData.Tables(world.Data);
            map = Maps.GetValue(tables, t => new Map(t));
            var legs = world.State["legs"] as JObject;
            byte[] Column(string name) => legs?[name] is JObject data ? world.Column<byte>(data) : null;
            var full = Column("portFull");
            int n = map.Zone.Length, count = map.NeedsPass.Length;
            nations = new short[n];
            gold = new double[n];
            ports = new byte[n];
            for (int s = 0; s < n; s++)
            {
                nations[s] = checked((short)book.Nation[s]);
                gold[s] = book.Par?[nations[s]] ?? 1;
                ports[s] = (byte)((levels[s] > 0 ? 1 : 0) | (book.Steam[s] == 1 ? 2 : 0) | (full?[s] > 0 ? 4 : 0));
                if (map.Zone[s] >= 0 && (ports[s] & 5) == 1) portList.Add(s);
            }
            prices = (double[])book.ServicePrice.Clone();
            var closed = Column("closed");
            var canal = Column("canal");
            var pass = Column("passBuilt");
            flags = new byte[count];
            fromWeight = new double[count];
            toWeight = new double[count];
            for (int i = 0; i < count; i++)
            {
                bool rail = book.RailCapacity?[i] > 0, owned = rail && book.LegacyRail[i] == 0;
                flags[i] = (byte)((closed?[i] > 0 ? 1 : 0) | (canal?[i] > 0 ? 2 : 0) |
                    (pass?[i] > 0 ? 4 : 0) | (rail ? 8 : 0) | (owned ? 16 : 0));
                if (!owned) continue;
                fromWeight[i] = book.RailWeight[2 * i];
                toWeight[i] = book.RailWeight[2 * i + 1];
            }
        }

        public byte[] OpenModes()
        {
            var mask = new byte[flags.Length];
            for (int i = 0; i < mask.Length; i++)
            {
                int bits = flags[i];
                if ((bits & 1) != 0) continue;
                var edge = map.Units.GetLeg(i);
                bool rail = (bits & 8) != 0 && (!double.IsNaN(edge.Rail) || (map.NeedsPass[i] && (bits & 4) != 0));
                mask[i] = (byte)(1 | (edge.River != 0 ? 2 : 0) | ((bits & 2) != 0 ? 4 : 0) | (rail ? 8 : 0));
            }
            return mask;
        }

        public TransportEdges(JObject packet, GameTables tables)
        {
            map = Maps.GetValue(tables, t => new Map(t));
            using var input = new BinaryReader(new MemoryStream(Convert.FromBase64String((string)packet["data"])));
            int n = map.Zone.Length, legs = map.NeedsPass.Length;
            nations = new short[n];
            gold = new double[n];
            ports = new byte[n];
            for (int s = 0; s < n; s++)
            {
                nations[s] = input.ReadInt16();
                gold[s] = input.ReadDouble();
                ports[s] = input.ReadByte();
                if (map.Zone[s] >= 0 && (ports[s] & 5) == 1) portList.Add(s);
            }
            prices = new double[n * map.Services];
            for (int i = 0; i < prices.Length; i++) prices[i] = input.ReadDouble();
            flags = new byte[legs];
            fromWeight = new double[legs];
            toWeight = new double[legs];
            for (int i = 0; i < legs; i++)
            {
                flags[i] = input.ReadByte();
                if ((flags[i] & 16) == 0) continue;
                fromWeight[i] = input.ReadDouble();
                toWeight[i] = input.ReadDouble();
            }
            if (input.BaseStream.Position != input.BaseStream.Length) throw new InvalidDataException("Transport observations length");
        }

        double ServicePrice(int s, int service) =>
            service < 0 ? double.PositiveInfinity : prices[s * map.Services + service];

        double RailPrice(int leg, int s)
        {
            var edge = map.Units.GetLeg(leg);
            double Value(int state, double share) => share * ServicePrice(state, map.Rail) * gold[state];
            double a = fromWeight[leg], b = toWeight[leg], price;
            if ((flags[leg] & 16) == 0) price = Value(s, 1);
            else if (!(b > 0)) price = Value(edge.From, 1);
            else if (!(a > 0)) price = Value(edge.To, 1);
            else price = b > a ? Value(edge.To, b) + Value(edge.From, a) : Value(edge.From, a) + Value(edge.To, b);
            return price / gold[s];
        }

        double LandUnits(int leg, int mode, int s, int kind, bool pass)
        {
            var edge = map.Units.GetLeg(leg);
            int direction = s == edge.From ? 1 : -1;
            if (!pass || kind == RouteUnits.Local || kind == RouteUnits.Self)
                return map.Units.LegUnits(leg, mode, direction, 1, kind);
            // Completed mountain passes replace both terrain multipliers.
            return mode switch
            {
                RouteUnits.Road => edge.Length * 2.5 * .1,
                RouteUnits.River => edge.Length * 2.5 * (edge.River * direction > 0 ? .025 : .04),
                RouteUnits.Canal => edge.Length * 2.5 * .02,
                RouteUnits.Rail => edge.Length * 3.5 * .0125,
                _ => throw new InvalidDataException("Unknown land mode")
            };
        }

        public byte[] Build(int kind)
        {
            using var stream = new MemoryStream();
            using var output = new BinaryWriter(stream);
            output.Write(nations.Length);
            output.Write(kind);
            foreach (int start in map.Start) output.Write(start);
            for (int s = 0; s < nations.Length; s++)
            {
                for (int j = map.Start[s]; j < map.Start[s + 1]; j++)
                {
                    int leg = map.Leg[j], bits = flags[leg];
                    var edge = map.Units.GetLeg(leg);
                    double best = double.PositiveInfinity;
                    sbyte choice = -1;
                    bool pass = map.NeedsPass[leg] && (bits & 4) != 0;
                    if ((bits & 1) == 0)
                    {
                        for (int mode = RouteUnits.Road; mode <= RouteUnits.Rail; mode++)
                        {
                            if (mode == RouteUnits.River && edge.River == 0) continue;
                            if (mode == RouteUnits.Canal && (bits & 2) == 0) continue;
                            if (mode == RouteUnits.Rail && ((bits & 8) == 0 || (!pass && double.IsNaN(edge.Rail)))) continue;
                            double units = LandUnits(leg, mode, s, kind, pass);
                            double local = units == 0 || double.IsPositiveInfinity(units) ? units :
                                units * (mode == RouteUnits.Rail ? RailPrice(leg, s) : ServicePrice(s, map.Haulage));
                            double cost = local * gold[s];
                            if (cost < best) { best = cost; choice = (sbyte)mode; }
                        }
                    }
                    output.Write(map.To[j]);
                    output.Write(leg);
                    output.Write(best);
                    output.Write(choice);
                }
            }
            foreach (short nation in nations) output.Write(nation);
            output.Write(portList.Count);
            foreach (int s in portList)
            {
                bool steam = (ports[s] & 2) != 0;
                double shipping = ServicePrice(s, map.Shipping);
                double units = map.Units.LegUnits(-1, RouteUnits.Coast, 1, 1, kind, steam);
                double price = units == 0 || double.IsPositiveInfinity(units) ? units : units * shipping;
                output.Write(s);
                output.Write(map.Zone[s]);
                output.Write(steam);
                output.Write(price * gold[s]);
                output.Write(shipping);
                output.Write(gold[s]);
            }
            return stream.ToArray();
        }
    }
}
