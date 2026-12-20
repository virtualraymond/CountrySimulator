using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class HouseholdMigration
    {
        // Historical order for saves written before the needSlots header.
        static readonly string[] OldNeedSlots = {
            "staple_food/grain", "staple_food/fish", "staple_food/meat", "staple_food/groceries",
            "clothing/fabric", "clothing/clothes", "heat_and_light/timber", "heat_and_light/coal",
            "heat_and_light/oil", "heat_and_light/electricity", "lodging/lodging",
            "household_goods/furniture", "household_goods/glass", "household_goods/paper",
            "stimulants/sugar", "stimulants/tea", "stimulants/coffee", "stimulants/tobacco",
            "intoxicants/liquor", "intoxicants/tobacco", "intoxicants/wine",
            "luxury_drinks/tea", "luxury_drinks/coffee", "luxury_drinks/wine",
            "luxury_food/meat", "luxury_food/groceries", "luxury_food/sugar",
            "fine_goods/silk", "fine_goods/porcelain", "fine_goods/luxury_furniture", "fine_goods/wine",
            "fine_goods/gold", "fine_goods/silver", "modern_goods/telephones", "modern_goods/autos"
        };

        static void ConvertLand(JObject packet, JObject changes)
        {
            const int stride = 5, land = 1;
            int nations = (int)packet["nations"];
            if (packet["rate"] is JObject rates)
            {
                var values = (double[])SaveArrays.Decode(rates);
                bool changed = false;
                for (int n = 0; n < nations; n++)
                {
                    int i = n * stride + land;
                    if (i >= values.Length || !(values[i] > 0)) continue;
                    // Math.round for positive values, including exact half units.
                    double scaled = (.25 + 3 * values[i]) * 1e6;
                    double floor = Math.Floor(scaled);
                    double next = (scaled - floor >= .5 ? floor + 1 : floor) / 1e6;
                    if (next == values[i]) continue;
                    values[i] = next;
                    changed = true;
                }
                if (changed) changes["rate"] = SaveArrays.Encode("Float64Array",values);
            }
            // Historical head, land and profit yields are invalid even when
            // the nation had no land tax. Leave duty and income forecasts alone.
            if (packet["taxBaseOk"] is JObject flags)
            {
                var ok = (byte[])SaveArrays.Decode(flags);
                bool changed = false;
                int[] clear = { 0, land, 3 };
                for (int n = 0; n < nations; n++)
                    foreach (int tax in clear)
                    {
                        int i = n * stride + tax;
                        if (i >= ok.Length || ok[i] == 0) continue;
                        ok[i] = 0;
                        changed = true;
                    }
                if (changed) changes["taxBaseOk"] = SaveArrays.Encode((string)flags["$ta"],ok);
            }
        }

        public static JObject Run(JObject packet)
        {
            var changes = new JObject();
            if ((bool?)packet["landChanged"] == true) ConvertLand(packet,changes);
            if (!(packet["mix"] is JObject mix) || !(packet["initialMix"] is JObject initial)) return changes;
            var slots = (JArray)packet["slots"];
            var priorSlots = packet["priorSlots"] as JArray;
            var prior = SaveArrays.Decode(mix);
            var next = SaveArrays.Decode(initial);
            if (prior.Length == next.Length && (priorSlots == null || JToken.DeepEquals(priorSlots,slots))) return changes;

            int states = (int)packet["states"];
            var previous = priorSlots == null ? OldNeedSlots : priorSlots.ToObject<string[]>();
            if (prior.Length == (long)states * previous.Length && next.Length == (long)states * slots.Count)
            {
                for (int i = 0; i < slots.Count; i++)
                {
                    int j = Array.IndexOf(previous,(string)slots[i]);
                    if (j < 0) continue;
                    for (int s = 0; s < states; s++)
                        Array.Copy(prior,s * previous.Length + j,next,s * slots.Count + i,1);
                }
            }
            // A malformed old stride resets the whole mix to the fresh values.
            // The adapter clears needSpend and notes the layout change on this key.
            changes["mix"] = SaveArrays.Encode((string)initial["$ta"],next);
            return changes;
        }
    }
}
