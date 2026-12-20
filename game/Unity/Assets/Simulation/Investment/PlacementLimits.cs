using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class PlacementLimits
    {
        public static JObject Run(JObject packet)
        {
            var types = (JArray)packet["types"];
            var keys = new string[types.Count];
            for (int i = 0; i < types.Count; i++)
            {
                var limit = types[i][1] as JArray;
                keys[i] = (string)limit?[0] == "slot" ? "slot:" + (string)limit[1] : "type:" + (string)types[i][0];
            }

            int cells = (int)packet["cells"];
            var staff = new double[cells];
            var full = new double[cells];
            var hired = new bool[cells];
            double recent = (double)packet["week"] - 1;
            var used = new JArray();
            var index = new Dictionary<string,int>();
            void Add(int state, int type, double size)
            {
                string key = state.ToString(CultureInfo.InvariantCulture) + "|" + keys[type];
                if (!index.TryGetValue(key, out int row))
                {
                    index.Add(key, used.Count);
                    used.Add(new JArray(key, size));
                }
                else used[row][1] = (double)used[row][1] + size;
            }

            using var stream = new MemoryStream(Convert.FromBase64String((string)packet["data"]));
            using var reader = new BinaryReader(stream);
            int Integer() => (int)reader.ReadDouble();
            int buildings = (int)packet["buildings"];
            for (int b = 0; b < buildings; b++)
            {
                int state = Integer(), type = Integer();
                double capacity = reader.ReadDouble();
                int flags = Integer();
                double moth = reader.ReadDouble(), lastHire = reader.ReadDouble();
                int cell = Integer(), lines = Integer();
                bool built = (flags & 3) == 0 && capacity > 0;
                if (built) Add(state, type, capacity);
                // Mothballed levels count towards land limits but require no staff.
                bool open = built && (flags & 4) == 0 && cell >= 0 && cell < cells;
                double levels = capacity - (moth > 0 ? Math.Min(capacity, moth) : 0);
                for (int l = 0; l < lines; l++)
                {
                    double profession = reader.ReadDouble(), perCap = reader.ReadDouble(), employed = reader.ReadDouble();
                    if (!open || !(profession >= 0)) continue;
                    full[cell] += perCap * levels;
                    staff[cell] += employed;
                }
                if (open && ((flags & 8) == 0 || lastHire >= recent)) hired[cell] = true;
            }
            while (stream.Position < stream.Length)
            {
                int state = Integer(), type = Integer();
                double size = reader.ReadDouble();
                int flags = Integer();
                if (flags == 0) Add(state, type, size); // Unfinished, not abandoned and not retooling.
            }

            using var output = new MemoryStream();
            using var writer = new BinaryWriter(output);
            for (int i = 0; i < cells; i++)
            {
                if (!(full[i] > 0)) continue;
                writer.Write(i);
                writer.Write(staff[i] / full[i]);
                writer.Write(hired[i]);
            }
            return new JObject { ["used"] = used, ["staff"] = Convert.ToBase64String(output.ToArray()) };
        }
    }
}
