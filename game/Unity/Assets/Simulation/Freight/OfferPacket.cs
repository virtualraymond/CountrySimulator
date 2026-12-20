using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Merchant offers are based on the snapshot before this week's orders.
    // Keep their inventory separate from the post-arrival route allocation.
    public static class OfferPacket
    {
        const int Keep = 3, MaxLand = 8, Local = 3, Self = 4;
        const double Margin = .03;

        static int FreightClass(JObject row)
        {
            switch ((string)row["bulkClass"])
            {
                case "bulk": return 0;
                case "general": return 1;
                case "fine": return 2;
                case "local": return Local;
                case "self": return Self;
            }
            string kind = (string)row["kind"], id = (string)row["id"];
            if ((bool?)row["local"] == true || kind == "freight" || kind == "service") return Local;
            if (id == "clippers" || id == "steamers") return Self;
            var value = row["bulk"];
            if (value?.Type != JTokenType.Integer && value?.Type != JTokenType.Float) return Local;
            double bulk = (double)value;
            return bulk >= .8 ? 0 : bulk <= .1 ? 2 : 1;
        }

        // Only these two fields of the route snapshot determine eligible sellers.
        static void Sellers(JObject inventory, bool[] spare, bool[] makers)
        {
            using var input = new BinaryReader(new MemoryStream(Convert.FromBase64String((string)inventory["data"])));
            for (int i = 0; i < spare.Length; i++)
            {
                int flags = input.ReadByte();
                makers[i] = (flags & 1) != 0;
                if ((flags & 2) != 0) input.ReadDouble();
                if ((flags & 4) != 0) input.ReadDouble();
                if ((flags & 8) != 0) spare[i] = input.ReadDouble() > 0;
                if ((flags & 16) != 0) input.ReadDouble();
                if ((flags & 32) != 0) input.ReadDouble();
            }
            if (input.BaseStream.Position != input.BaseStream.Length) throw new InvalidDataException("Offer inventory length");
        }

        public static JObject Build(JObject packet, GameTables tables)
        {
            if (packet == null) return null;
            int n = tables["states"].Count, goods = tables["goods"].Count, nations = tables["nations"].Count;
            int stride = (int)packet["stride"], first = (int)packet["first"];
            var spare = new bool[n * goods];
            var makers = new bool[n * goods];
            Sellers(Inventory.Compute((JObject)packet["inventory"], tables), spare, makers);
            using var input = new BinaryReader(new MemoryStream(Convert.FromBase64String((string)packet["data"])));
            var par = new double[nations];
            var imports = new double[nations * goods];
            var exports = new double[nations * goods];
            for (int j = 0; j < nations; j++)
            {
                par[j] = input.ReadDouble();
                int law = input.ReadByte();
                for (int i = j * goods; i < (j + 1) * goods; i++)
                {
                    imports[i] = Tariffs.ImportSubventionRate(j, law, input.ReadSByte());
                    exports[i] = Tariffs.SubsidyRate(j, input.ReadSByte());
                }
            }
            var nation = new int[n];
            var price = new double[n * goods];
            var demand = new bool[n * goods];
            for (int s = 0; s < n; s++)
            {
                int home = nation[s] = input.ReadInt16();
                for (int i = s * goods; i < (s + 1) * goods; i++)
                {
                    price[i] = input.ReadDouble() * par[home];
                    demand[i] = input.ReadByte() != 0 && s % stride == first;
                }
            }
            if (input.BaseStream.Position != input.BaseStream.Length) throw new InvalidDataException("Offer input length");

            // Order graphs by first good with a buyer, exactly as relayInputs.
            var graphs = new List<int>();
            var selected = new List<(int Good, int Graph, double Bulk, bool FirstExporter)>();
            for (int g = 0; g < goods; g++)
            {
                var row = tables["goods"][g];
                int kind = FreightClass(row);
                if (kind == Local) continue;
                bool sellers = false, buyers = false;
                for (int i = g; i < demand.Length; i += goods)
                {
                    sellers |= spare[i];
                    buyers |= demand[i];
                }
                if (!buyers) continue;
                int graph = (int)packet["classes"][kind];
                int index = graphs.IndexOf(graph);
                if (index < 0) { index = graphs.Count; graphs.Add(graph); }
                selected.Add((g, index, kind == Self ? 0 : (double?)row["bulk"] ?? 0, !sellers));
            }

            using var buffer = new MemoryStream();
            using var output = new BinaryWriter(buffer);
            output.Write(n);
            output.Write(Keep);
            output.Write(MaxLand);
            output.Write(stride);
            output.Write(first);
            output.Write(1);
            output.Write(Margin);
            output.Write(graphs.Count);
            foreach (int graph in graphs)
                output.Write(Convert.FromBase64String((string)packet["graphs"][graph.ToString(CultureInfo.InvariantCulture)]));
            output.Write(selected.Count);
            foreach (var item in selected)
            {
                int g = item.Good;
                output.Write(g);
                output.Write(item.Graph);
                output.Write(item.Bulk);
                output.Write(nations);
                for (int j = 0; j < nations; j++) output.Write(exports[j * goods + g]);
                for (int s = 0; s < n; s++)
                {
                    int i = s * goods + g;
                    double ask = (item.FirstExporter ? makers[i] : spare[i]) ? price[i] : double.PositiveInfinity;
                    double bid = demand[i] ? price[i] / (1 - imports[nation[s] * goods + g]) : 0;
                    output.Write((byte)((ask != double.PositiveInfinity ? 1 : 0) | (bid != 0 ? 2 : 0)));
                    if (ask != double.PositiveInfinity) output.Write(ask);
                    if (bid != 0) output.Write(bid);
                }
            }
            return new JObject { ["data"] = Convert.ToBase64String(buffer.GetBuffer(), 0, (int)buffer.Length) };
        }
    }
}
