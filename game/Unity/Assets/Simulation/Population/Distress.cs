using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Distress exits follow ordinary migration. The household's current age
    // distribution and cash determine its family take and proportional savings.
    public static class Distress
    {
        public static JObject Run(JObject packet)
        {
            if ((string)packet["data"] == null) return new JObject();
            using var input = new BinaryReader(new MemoryStream(Convert.FromBase64String((string)packet["data"])));
            double year = input.ReadDouble(), hand = input.ReadDouble(), mf = input.ReadDouble();
            int region = -1;
            double best = 0;
            var profiles = (JArray)packet["profiles"];
            for (int r = 0; r < profiles.Count; r++)
            {
                double prospect = Emigration.Prospects(profiles[r], year, hand, 1);
                if (prospect > best) { best = prospect; region = r; }
            }
            if (region < 0) return new JObject();
            using var stream = new MemoryStream();
            using var writer = new BinaryWriter(stream);
            while (input.BaseStream.Position < input.BaseStream.Length)
            {
                int group = input.ReadInt32();
                int weeks = input.ReadByte();
                double sol = input.ReadDouble(), child = input.ReadDouble(), work = input.ReadDouble();
                double old = input.ReadDouble(), cash = Math.Max(0, input.ReadDouble());
                if (weeks < 8 || !(work > 0)) continue;
                double scale = Math.Max(0, Math.Min(1, 1 - sol / 5));
                if (!(scale > 0)) continue;
                double count = .005 * scale * mf * work;
                double ratio = count > 0 ? Math.Min(1, count / work) : 0;
                double a = ratio * child, b = ratio * work, c = .25 * ratio * old;
                double moved = Math.Max(0, Math.Min(a, child)) + Math.Max(0, Math.Min(b, work)) + Math.Max(0, Math.Min(c, old));
                double people = child + work + old;
                writer.Write(group); writer.Write(scale);
                writer.Write(a); writer.Write(b); writer.Write(c);
                writer.Write(people > 0 ? cash * moved / people : 0);
            }
            return new JObject { ["data"] = Convert.ToBase64String(stream.ToArray()), ["region"] = region };
        }
    }
}
