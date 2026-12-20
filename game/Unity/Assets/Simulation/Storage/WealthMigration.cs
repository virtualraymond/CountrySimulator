using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // core/labour/init.js upgradeWl99. Keep the household's old basket
    // position, using the same cost curve as weekly household planning.
    public static class WealthMigration
    {
        public static JObject Run(JObject packet)
        {
            int version = (int)packet["p10"];
            double per = version == 1 ? 10 : 99d / 4;
            var plan = new HouseholdPlan(Array.Empty<double>(), 0, 1, packet["pkg"].Values<double>().ToArray());
            double min = (double)packet["min"], max = (double)packet["max"];
            var old = SaveArrays.Decode((JObject)packet["wl"]);
            var levels = new byte[old.Length];
            var notes = (bool)packet["notes"] ? new sbyte[old.Length] : null;
            for (int i = 0; i < old.Length; i++)
            {
                double position = Convert.ToDouble(old.GetValue(i)) / per;
                double level = Math.Floor(plan.WlOfLam(position) + 1e-9);
                levels[i] = (byte)Math.Max(min, Math.Min(max, level));
                if (notes != null) notes[i] = (sbyte)Math.Floor(plan.LamOfWl(levels[i]));
            }
            var result = new JObject { ["wl"] = SaveArrays.Encode("Uint8Array", levels), ["p10"] = 3 };
            if (notes != null) result["lvlNote"] = SaveArrays.Encode("Int8Array", notes);
            return result;
        }
    }
}
