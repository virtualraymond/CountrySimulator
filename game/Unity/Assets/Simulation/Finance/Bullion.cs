using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class Bullion
    {
        static readonly string[] Eras = { "scarce", "rushes", "plateau", "famine", "new_fields" };
        static readonly double[] Rates = { .022, .043, .028, .010, .038 };
        const double HomeShare = .15;

        static int EraOf(int year, int rush, int fields) =>
            year < rush ? 0 : year < rush + 19 ? 1 : year < rush + 25 ? 2 : year < fields ? 3 : 4;

        static double[] Shares(GameTables tables, int count)
        {
            var shares = new double[count];
            double total = 0;
            if (tables.Has("overseas_regions") && tables["overseas_regions"].Count == count)
            {
                for (int i = 0; i < count; i++)
                {
                    string region = (string)tables["overseas_regions"][i]["id"];
                    shares[i] = region switch
                    {
                        "far_prairies" => .45, "southern_isles" => .20, "old_realms" => .25, "jade_coast" => .10, _ => 0
                    };
                    if (shares[i] == 0) { total = 0; break; }
                    total += shares[i];
                }
            }
            for (int i = 0; i < count; i++) shares[i] = total > 0 ? shares[i] / total : 1d / count;
            return shares;
        }

        public static JObject Run(JObject packet, GameTables tables)
        {
            int era = EraOf((int)packet["year"], (int)packet["rushStart"], (int)packet["newFields"]);
            double stock = (double)packet["goldStock"], silver = (double)packet["silverStock"];
            double price = (double)packet["silverPrice"];
            double timeline = stock * ((double?)packet["rate"] ?? Rates[era]) / 52;
            double mined = 0, output = 0;
            var result = new JObject { ["era"] = era, ["timelineWeek"] = timeline };
            if ((int?)packet["era"] != era)
                result["reason"] = JObject.FromObject(new
                {
                    kind = "fx", actor = new { type = "continent" }, act = "era",
                    target = new { type = "era", id = Eras[era] }, amount = Rates[era],
                    because = new[] { new { factor = "gold_stock", value = stock } }
                });

            var miners = packet["miners"].ToObject<double[]>();
            var par = packet["par"].ToObject<double[]>();
            var goldVault = packet["gold"].ToObject<double[]>();
            var silverVault = packet["silver"].ToObject<double[]>();
            var made = packet["made"].ToObject<double[]>();
            var payments = new JArray();
            var consumed = new JArray();
            var cells = (JArray)packet["cells"].DeepClone();

            // The live bank ledger books each MINT in this same order.
            void Mint(int n, int metal, double quantity, int building)
            {
                if (!(quantity > 0)) return;
                double value = quantity * (metal == 0 ? 1 : price) / par[n];
                if (metal == 0)
                {
                    goldVault[n] += quantity;
                    mined += quantity;
                    stock += quantity;
                }
                else
                {
                    silverVault[n] += quantity;
                    silver += quantity;
                }
                made[metal] += quantity;
                payments.Add(new JArray(n, building, value));
            }

            bool fixedMiners = false;
            for (int n = 0; n < miners.Length; n++)
            {
                if (!(miners[n] > 0)) continue;
                fixedMiners = true;
                Mint(n, 0, miners[n] * HomeShare * timeline, -1);
            }
            if (!fixedMiners && cells.Count > 0)
            {
                var byIndex = new Dictionary<int, JToken>();
                foreach (var cell in cells) byIndex.Add((int)cell[0], cell);
                double goldUnit = (double?)tables.Find("goods", "gold")?["basePrice"] ?? 1;
                double silverUnit = ((double?)tables.Find("goods", "silver")?["basePrice"] ?? 1) * 15.5;
                foreach (var lot in packet["lots"])
                {
                    int building = (int)lot[0], n = (int)lot[1], metal = (int)lot[3];
                    double held = (double)lot[4];
                    var cell = byIndex[(int)lot[2]];
                    cell[1] = (double)cell[1] - held;
                    cell[2] = (double)cell[2] + held;
                    consumed.Add(new JArray(building, metal));
                    Mint(n, metal, held * (metal == 0 ? goldUnit : silverUnit), building);
                }
            }

            // Only the trading purses' fraction enters the game ledger.
            if (packet["purse"] is JArray purse && purse.Count > 0)
            {
                output = Math.Max(0, timeline - mined);
                if (output > 0)
                {
                    double normal = 0;
                    if (packet["normal"] is JArray initial)
                        foreach (var x in initial) normal += (double)x;
                    double away = ((double?)packet["goldStock0"] ?? stock) * (1 - HomeShare);
                    double toPurses = output * (normal > 0 && away > 0 ? Math.Min(1, normal / away) : 1);
                    var shares = Shares(tables, purse.Count);
                    for (int i = 0; i < shares.Length; i++) shares[i] = (double)purse[i] + toPurses * shares[i];
                    result["purse"] = new JArray(shares);
                    stock += output;
                    made[0] += toPurses;
                }
            }
            result["goldStock"] = stock;
            result["silverStock"] = silver;
            result["minedWeek"] = mined;
            result["outputWeek"] = output;
            result["gold"] = new JArray(goldVault);
            result["silver"] = new JArray(silverVault);
            result["made"] = new JArray(made);
            result["cells"] = cells;
            result["consumed"] = consumed;
            result["payments"] = payments;
            return result;
        }
    }
}
