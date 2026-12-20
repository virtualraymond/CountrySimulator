using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Before P10, level already measured the basket position. A P10 save's
    // wl divisor would incorrectly reduce that position a second time.
    public static class StaffMigration
    {
        public static JObject Run(JObject packet)
        {
            var plan = new HouseholdPlan(Array.Empty<double>(), 0, 1, packet["pkg"].Values<double>().ToArray());
            double min = (double)packet["min"], max = (double)packet["max"];
            var old = (double[])SaveArrays.Decode((JObject)packet["level"]);
            var levels = new byte[old.Length];
            var notes = (bool)packet["notes"] ? new sbyte[old.Length] : null;
            for (int i = 0; i < old.Length; i++)
            {
                double level = Math.Floor(plan.WlOfLam(old[i]) + 1e-9);
                levels[i] = (byte)Math.Max(min, Math.Min(max, level));
                if (notes != null) notes[i] = (sbyte)Math.Floor(plan.LamOfWl(levels[i]));
            }

            var opened = (double[])SaveArrays.Decode((JObject)packet["opened"]);
            double cutoff = (double)packet["week"] - 52;
            for (int i = 0; i < opened.Length; i++) opened[i] = Math.Min(opened[i], cutoff);
            var result = new JObject {
                ["wl"] = SaveArrays.Encode("Uint8Array", levels),
                ["opened"] = SaveArrays.Encode("Float64Array", opened),
                ["p10"] = 3
            };
            if (notes != null) result["lvlNote"] = SaveArrays.Encode("Int8Array", notes);
            return result;
        }
    }
}
