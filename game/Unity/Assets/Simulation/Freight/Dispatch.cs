using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class Dispatch
    {
        static readonly ConditionalWeakTable<GameTables, RouteUnits> Graphs =
            new ConditionalWeakTable<GameTables, RouteUnits>();

        // One reusable path per length. The dispatch packet only carries fills
        // below one, ordered by main carrier, road overflow and second railway.
        sealed class Path
        {
            public readonly RouteUnits.Route Route;
            readonly byte[] sellers;
            readonly RouteUnits.Voyage voyage = new RouteUnits.Voyage();
            public Path(int length)
            {
                Route = new RouteUnits.Route {
                    Legs = new int[length], Modes = new int[length], Dir = new int[length], LegMode = new int[length]
                };
                sellers = new byte[length];
            }

            public void Read(BinaryReader input, int port, bool steam, double weeks)
            {
                voyage.Port = port;
                voyage.Steam = steam;
                voyage.SailWeeks = weeks;
                Route.Sea = port >= 0 ? voyage : null;
                for (int i = 0; i < Route.Legs.Length; i++)
                {
                    Route.Legs[i] = input.ReadInt16();
                    int code = input.ReadByte();
                    Route.Modes[i] = code & 7;
                    Route.LegMode[i] = (code >> 3) & 7;
                    Route.Dir[i] = (code & 64) != 0 ? 1 : -1;
                    sellers[i] = input.ReadByte();
                }
            }

            public double Fill(BinaryReader input, RouteUnits graph, out int held)
            {
                double fill = 1, worst = 1;
                held = -1;
                for (int group = 0; group < 3; group++)
                {
                    int entries = input.ReadUInt16();
                    for (int j = 0; j < entries; j++)
                    {
                        int i = input.ReadInt16();
                        double f = input.ReadDouble();
                        if (f < fill) fill = f;
                        if (!(f < worst)) continue;
                        if (i >= Route.Legs.Length)
                        {
                            if (group == 0 && Route.Sea != null)
                            {
                                worst = f;
                                held = Route.Sea.Port * 4 + 2;
                            }
                            continue;
                        }
                        worst = f;
                        int state = graph.LegStart(Route, i);
                        int mode = group == 0 ? Route.LegMode[i] : group == 1 ? RouteUnits.Road : RouteUnits.Rail;
                        if (mode == RouteUnits.Rail && sellers[i] != 0)
                        {
                            var leg = graph.GetLeg(Route.Legs[i]);
                            // Single seller at from/to, or two in descending weight.
                            if (group == 2)
                            {
                                if (sellers[i] == 3) state = leg.From;
                                if (sellers[i] == 4) state = leg.To;
                            }
                            else state = sellers[i] == 1 || sellers[i] == 4 ? leg.From : leg.To;
                        }
                        int service = mode == RouteUnits.Rail ? 1 :
                            mode == RouteUnits.Coast || mode == RouteUnits.Sea ? 2 : 0;
                        held = state * 4 + service;
                    }
                }
                return fill;
            }
        }

        public static JObject Run(JObject packet, GameTables tables)
        {
            int week = (int)packet["week"];
            int version=(int?)packet["deliveryVersion"]??0;
            if(version!=0 && version!=1)throw new InvalidDataException("Unsupported delivery packet");
            var par = packet["par"].ToObject<double[]>();
            double share = (double)packet["share"];
            var graph = Graphs.GetValue(tables, t => new RouteUnits(t));
            var paths = new Dictionary<int, Path>();
            var pools = new Dictionary<int, double>();
            using var stream = new MemoryStream(Convert.FromBase64String((string)packet["data"]), false);
            using var input = new BinaryReader(stream);
            using var output = new MemoryStream();
            using var w = new BinaryWriter(output);
            int Int() => input.ReadInt16();
            double Num() => input.ReadDouble();
            double Fx(int from, int to) => Tariffs.FxRate(par, from, to);
            while (stream.Position < stream.Length)
            {
                int flags = input.ReadByte();
                if (flags == 0) { w.Write((byte)0); continue; }
                bool imported = (flags & 2) != 0, export = (flags & 64) != 0, value = (flags & 192) != 0;
                int a = Int(), b = Int(), n = Int();
                double quantity = Num(), unpaid = (flags & 4) != 0 ? Num() : 0;
                int cell = -1;
                double ask = 0, normal = 0, pool = 0;
                if (imported)
                {
                    cell = input.ReadInt32();
                    ask = Num(); normal = Num(); pool = Num();
                }
                double border = a != b ? Num() : 0;
                double source = a != b && value ? Num() : 0;
                double rate = a != b && export ? Num() : 0;
                int port = -1, carrier = -1;
                double sail = 0, seaUnits = 0, shipping = 0;
                bool steam = false;
                if ((flags & 8) != 0)
                {
                    port = Int(); sail = Num(); steam = input.ReadBoolean();
                    if ((flags & 16) != 0) { carrier = Int(); seaUnits = Num(); shipping = Num(); }
                }
                int guarantor = -1;
                double cost = 0, price = 0;
                if ((flags & 32) != 0) { guarantor = Int(); cost = Num(); price = Num(); }
                int length = Int();
                if (!paths.TryGetValue(length, out var path)) paths[length] = path = new Path(length);
                path.Read(input, port, steam, sail);
                double fill = path.Fill(input, graph, out int held);
                double basis = imported ? quantity : Math.Max(0, quantity - unpaid);
                if (!(basis > 0)) { w.Write((byte)0); continue; }
                double request = fill > 0 ? basis * fill : 0, q = request;
                // buyFrom replays payments, refill and history in the runtime.
                // Track the remaining pool here so later routes are priced on
                // what they can actually take, including zero-normal regions.
                if (imported && fill > 0)
                {
                    if (double.IsInfinity(ask) || double.IsNaN(ask)) q = 0;
                    else
                    {
                        if (pools.TryGetValue(cell, out var prior)) pool = prior;
                        if (normal > 0 && request > pool) pool += request - Math.Max(0, pool);
                        q = Math.Min(request, Math.Max(0, pool));
                        pools[cell] = pool - q;
                    }
                }
                bool ship = imported ? q > 0 : fill > 0;
                double amount = carrier >= 0 && ship ? share * q * seaUnits * shipping * Fx(carrier, n) : 0;
                double loss = guarantor >= 0 && ship ? Math.Max(0, cost - price) * q : 0;
                int code = 1 | (fill < 1 ? 2 : 0) | (imported && fill > 0 ? 4 : 0) | (ship ? 8 : 0) |
                    (ship && a != b ? 16 : 0) | (amount > 0 ? 32 : 0) | (loss > 0 ? 64 : 0);
                w.Write((byte)code);
                if (fill < 1) { w.Write(basis * (1 - fill)); w.Write(held); }
                if (imported && fill > 0)
                {
                    w.Write(request); w.Write(q);
                    if (q > 0) w.Write(q * ask * Fx(Tariffs.Gold, n));
                }
                if (!ship) continue;
                if (!imported)
                {
                    w.Write(q);
                    double waiting = quantity - q;
                    w.Write(waiting < 1e-12 ? 0 : waiting);
                }
                if (a != b)
                {
                    w.Write(q * border);
                    if (a != Tariffs.Gold && b != Tariffs.Gold) w.Write(q * border * par[b]);
                    if (a != Tariffs.Gold && value)
                    {
                        w.Write(q * source);
                        if (export) w.Write(q * source * rate * Fx(a, n));
                    }
                }
                if (amount > 0) w.Write(amount);
                if (loss > 0) { w.Write(loss); w.Write(loss * Fx(b, guarantor)); }
                if(version==0) w.Write(week + graph.LagOf(path.Route));
            }
            var result=new JObject { ["data"] = Convert.ToBase64String(output.GetBuffer(), 0, (int)output.Length) };
            if(version==1) result["deliveryVersion"]=version;
            return result;
        }
    }
}
