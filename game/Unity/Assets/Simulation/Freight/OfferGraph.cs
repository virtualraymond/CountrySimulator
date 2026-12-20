using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.CompilerServices;

namespace Ledger.Simulation
{
    // Encode one relay graph in the same order as legs.offerGraph and
    // relayGraph. First occurrence determines both zone and domestic hub IDs.
    public static class OfferGraph
    {
        static readonly ConditionalWeakTable<GameTables, RouteUnits> Routes = new ConditionalWeakTable<GameTables, RouteUnits>();

        struct Port
        {
            public bool Active, Steam;
            public double Coast, Shipping, Gold;
        }

        static void WriteGroups(BinaryWriter output, List<List<int>> groups)
        {
            output.Write(groups.Count);
            foreach (var ports in groups)
            {
                output.Write(ports.Count);
                foreach (int p in ports) output.Write(p);
            }
        }

        public static byte[] Build(string snapshot, GameTables tables)
        {
            var routes = Routes.GetValue(tables, t => new RouteUnits(t));
            var data = Convert.FromBase64String(snapshot);
            using var input = new BinaryReader(new MemoryStream(data));
            int n = input.ReadInt32(), kind = input.ReadInt32();
            if (n != tables["states"].Count) throw new InvalidDataException("Transport state count");
            using var graph = new MemoryStream();
            using var output = new BinaryWriter(graph);
            // The frozen adjacency lists and edge prices already use relay format.
            int start = (int)input.BaseStream.Position;
            input.BaseStream.Position += n * sizeof(int);
            int edges = input.ReadInt32();
            int bytes = checked((n + 1) * sizeof(int) + 17 * edges);
            output.Write(data, start, bytes);
            input.BaseStream.Position = start + bytes;
            var nations = new int[n];
            for (int i = 0; i < n; i++) nations[i] = input.ReadInt16();

            var ports = new Port[n];
            var zones = new List<List<int>>();
            var zoneIds = new Dictionary<int, int>();
            int count = input.ReadInt32();
            for (int i = 0; i < count; i++)
            {
                int state = input.ReadInt32(), zone = input.ReadInt32();
                ports[state] = new Port { Active = true, Steam = input.ReadBoolean(),
                    Coast = input.ReadDouble(), Shipping = input.ReadDouble(), Gold = input.ReadDouble() };
                if (!zoneIds.TryGetValue(zone, out int index))
                {
                    index = zones.Count;
                    zoneIds.Add(zone, index);
                    zones.Add(new List<int>());
                }
                zones[index].Add(state);
            }
            if (input.BaseStream.Position != data.Length) throw new InvalidDataException("Transport edge packet length");

            var domestic = new List<List<int>>();
            var home = new Dictionary<int, List<(int Hub, int Zone)>>();
            for (int z = 0; z < zones.Count; z++)
            {
                var hubs = new Dictionary<int, int>();
                foreach (int p in zones[z])
                {
                    int nation = nations[p];
                    if (!hubs.TryGetValue(nation, out int hub))
                    {
                        hub = domestic.Count;
                        hubs.Add(nation, hub);
                        domestic.Add(new List<int>());
                        if (!home.TryGetValue(nation, out var links))
                            home.Add(nation, links = new List<(int, int)>());
                        links.Add((hub, z));
                    }
                    domestic[hub].Add(p);
                }
            }
            WriteGroups(output, zones);
            WriteGroups(output, domestic);
            var sail = new double[zones.Count];
            for (int s = 0; s < n; s++)
            {
                var port = ports[s];
                output.Write(nations[s]);
                output.Write(port.Active ? port.Coast : double.PositiveInfinity);
                if (!port.Active) { output.Write(-1); continue; }
                var links = home[nations[s]];
                output.Write(links.Count);
                for (int z = 0; z < zones.Count; z++)
                {
                    double weeks = routes.SeaHopWeeks(s, zones[z][0]);
                    double units = routes.LegUnits(-1, RouteUnits.Sea, 1, 1, kind, port.Steam, weeks);
                    // A zero-length or self-propelled voyage costs zero even
                    // when there is no local seller of the shipping service.
                    double price = units == 0 || double.IsPositiveInfinity(units) ? units : units * port.Shipping;
                    sail[z] = port.Coast + price * port.Gold;
                    output.Write(sail[z]);
                }
                foreach (var link in links)
                {
                    output.Write(link.Hub);
                    output.Write(sail[link.Zone]);
                }
            }
            return graph.ToArray();
        }
    }
}
