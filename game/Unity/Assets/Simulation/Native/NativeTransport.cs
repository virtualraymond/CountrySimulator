using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class TransportEdges
    {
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
    }
}
