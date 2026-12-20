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

        internal sealed class Week
        {
            internal int Year, Rush, Fields, Era;
            internal int? PreviousEra;
            internal double GoldStock, SilverStock, SilverPrice, Timeline, Mined, Output;
            internal double? Rate, OpeningStock;
            internal double[] Miners, Par, Gold, Silver, Made, Purse, Normal, UpdatedPurse;
            internal JObject Reason;
            internal readonly Dictionary<int,(double Stock,double Used)> Cells=new();
            internal readonly List<(int Building,int Nation,int Cell,int Metal,double Held)> Lots=new();
            internal readonly List<(int Nation,int Building,double Value)> Payments=new();
            internal readonly List<(int Building,int Metal)> Consumed=new();

            internal void Apply(GameTables tables)
            {
                int era = EraOf(Year, Rush, Fields);
                double stock = GoldStock, silver = SilverStock;
                double price = SilverPrice;
                double timeline = stock * (Rate ?? Rates[era]) / 52;
                double mined = 0, output = 0;
                Era = era; Timeline = timeline;
                if (PreviousEra != era)
                    Reason = JObject.FromObject(new
                    {
                        kind = "fx", actor = new { type = "continent" }, act = "era",
                        target = new { type = "era", id = Eras[era] }, amount = Rates[era],
                        because = new[] { new { factor = "gold_stock", value = stock } }
                    });

                // The live bank ledger books each MINT in this same order.
                void Mint(int n, int metal, double quantity, int building)
                {
                    if (!(quantity > 0)) return;
                    double value = quantity * (metal == 0 ? 1 : price) / Par[n];
                    if (metal == 0)
                    {
                        Gold[n] += quantity;
                        mined += quantity;
                        stock += quantity;
                    }
                    else
                    {
                        Silver[n] += quantity;
                        silver += quantity;
                    }
                    Made[metal] += quantity;
                    Payments.Add((n, building, value));
                }

                bool fixedMiners = false;
                for (int n = 0; n < Miners.Length; n++)
                {
                    if (!(Miners[n] > 0)) continue;
                    fixedMiners = true;
                    Mint(n, 0, Miners[n] * HomeShare * timeline, -1);
                }
                if (!fixedMiners && Cells.Count > 0)
                {
                    double goldUnit = (double?)tables.Find("goods", "gold")?["basePrice"] ?? 1;
                    double silverUnit = ((double?)tables.Find("goods", "silver")?["basePrice"] ?? 1) * 15.5;
                    foreach (var (building,n,index,metal,held) in Lots)
                    {
                        var cell = Cells[index];
                        Cells[index] = (cell.Stock-held, cell.Used+held);
                        Consumed.Add((building, metal));
                        Mint(n, metal, held * (metal == 0 ? goldUnit : silverUnit), building);
                    }
                }

                // Only the trading purses' fraction enters the game ledger.
                if (Purse!=null && Purse.Length > 0)
                {
                    output = Math.Max(0, timeline - mined);
                    if (output > 0)
                    {
                        double normal = 0;
                        if (Normal is double[] initial)
                            foreach (var x in initial) normal += (double)x;
                        double away = (OpeningStock ?? stock) * (1 - HomeShare);
                        double toPurses = output * (normal > 0 && away > 0 ? Math.Min(1, normal / away) : 1);
                        var shares = Shares(tables, Purse.Length);
                        for (int i = 0; i < shares.Length; i++) shares[i] = Purse[i] + toPurses * shares[i];
                        UpdatedPurse = shares;
                        stock += output;
                        Made[0] += toPurses;
                    }
                }
                GoldStock=stock; SilverStock=silver; Mined=mined; Output=output;
            }
        }

        public static JObject Run(JObject packet, GameTables tables)
        {
            var week=new Week {
                Year=(int)packet["year"], Rush=(int)packet["rushStart"], Fields=(int)packet["newFields"],
                GoldStock=(double)packet["goldStock"], SilverStock=(double)packet["silverStock"],
                SilverPrice=(double)packet["silverPrice"], Rate=(double?)packet["rate"],
                OpeningStock=(double?)packet["goldStock0"], PreviousEra=(int?)packet["era"],
                Miners=packet["miners"].ToObject<double[]>(), Par=packet["par"].ToObject<double[]>(),
                Gold=packet["gold"].ToObject<double[]>(), Silver=packet["silver"].ToObject<double[]>(),
                Made=packet["made"].ToObject<double[]>(), Purse=(packet["purse"] as JArray)?.ToObject<double[]>(),
                Normal=(packet["normal"] as JArray)?.ToObject<double[]>()
            };
            var cells=(JArray)packet["cells"].DeepClone();
            foreach(var c in cells)week.Cells.Add((int)c[0],((double)c[1],(double)c[2]));
            foreach(var lot in packet["lots"] as JArray??new JArray())
                week.Lots.Add(((int)lot[0],(int)lot[1],(int)lot[2],(int)lot[3],(double)lot[4]));
            week.Apply(tables);
            var result=new JObject { ["era"]=week.Era, ["timelineWeek"]=week.Timeline };
            if(week.Reason!=null)result["reason"]=week.Reason;
            if(week.UpdatedPurse!=null)result["purse"]=new JArray(week.UpdatedPurse);
            var payments=new JArray();
            var consumed=new JArray();
            foreach(var row in week.Payments)payments.Add(new JArray(row.Nation,row.Building,row.Value));
            foreach(var row in week.Consumed)consumed.Add(new JArray(row.Building,row.Metal));
            foreach(var cell in cells)
            {
                var values=week.Cells[(int)cell[0]];
                if((double)cell[1]!=values.Stock)cell[1]=values.Stock;
                if((double)cell[2]!=values.Used)cell[2]=values.Used;
            }
            result["goldStock"] = week.GoldStock;
            result["silverStock"] = week.SilverStock;
            result["minedWeek"] = week.Mined;
            result["outputWeek"] = week.Output;
            result["gold"] = new JArray(week.Gold);
            result["silver"] = new JArray(week.Silver);
            result["made"] = new JArray(week.Made);
            result["cells"] = cells;
            result["consumed"] = consumed;
            result["payments"] = payments;
            return result;
        }
    }
}
