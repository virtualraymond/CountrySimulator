using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Stage 6.2. Transfer physical reserves and adjust both sides of the
    // central bank loan by the same signed value in domestic currency.
    public static class CentralBank
    {
        public enum Climate { Normal, Hot, Cold }
        const int Central = 3, Ring = 13;
        static readonly string[] Cards = { "none", "lend", "bailout", "fail", "suspend_gold" };

        static double Clamp(double x, double lo, double hi) => x < lo ? lo : x > hi ? hi : x;
        public static double StepRate(double rate, double target) =>
            Clamp(rate + Clamp(Clamp(target, .02, .1) - rate, -.005, .005), .02, .1);
        public static double LendGrowth(double now, double then) => then > 0 ? now / then - 1 : 0;

        public static Climate Classify(double growth, double? unemployment, double conf)
        {
            double un = unemployment ?? .05;
            if (growth > .10 && un < .06) return Climate.Hot;
            return un > .08 || conf < 30 ? Climate.Cold : Climate.Normal;
        }

        public static double AiRateTarget(double rate, double baseline, Climate climate) =>
            climate == Climate.Hot ? rate + .005 : climate == Climate.Cold ? rate - .0025 :
            rate + .02 * (baseline - rate);

        public static double StepLimitFactor(double factor, Climate climate)
        {
            double delta = climate == Climate.Hot ? .03 : climate == Climate.Cold ? -.03 : Clamp(1 - factor, -.03, .03);
            return Clamp(factor + delta, .75, 1.75);
        }

        public static double LolrNeed(double reserves, double deposits, double reserveRatio, double capital) =>
            capital > 0 && reserveRatio != 0 ? Math.Max(0, 1.2 * reserveRatio * deposits - reserves) : 0;

        struct Metal
        {
            public double Gold, Silver;
            public Metal(double gold, double silver) { Gold = gold; Silver = silver; }
            public double Value(double price, double par) => (Gold + Silver * price) / par;
        }

        static double Transfer(ref Metal from, ref Metal to, double value, double par, double price)
        {
            double want = value * par;
            double gold = Math.Min(want, Math.Max(0, from.Gold));
            from.Gold -= gold;
            to.Gold += gold;
            want -= gold;
            double silverValue = 0;
            if (want > 0 && price > 0)
            {
                double silver = Math.Min(want / price, Math.Max(0, from.Silver));
                from.Silver -= silver;
                to.Silver += silver;
                silverValue = silver * price;
            }
            return (gold + silverValue) / par;
        }

        static JObject Factor(string name, JToken value) => new JObject { ["factor"] = name, ["value"] = value };

        public static JObject Run(JObject packet, GameTables tables)
        {
            string data = (string)packet["data"];
            if (data == null) return new JObject();
            int count = tables["nations"].Count, week = (int)packet["week"];
            bool end = (bool)packet["monthEnd"], banks = (bool)packet["banks"], labour = (bool)packet["labour"];
            int? head = end && banks ? ((int)packet["ringHead"] + 1) % Ring : (int?)null;
            var tech = Convert.FromBase64String((string)packet["tech"]);
            var techs = tables.Has("techs") ? tables["techs"] : null;
            int rescue = techs?.IndexOf("T-38") ?? -1, inspect = techs?.IndexOf("T-44") ?? -1;
            bool Knows(int n, int t) => t >= 0 && n * techs.Count + t < tech.Length && tech[n * techs.Count + t] == 1;

            var bytes = Convert.FromBase64String(data);
            using var input = new BinaryReader(new MemoryStream(bytes));
            using var output = new MemoryStream();
            using var writer = new BinaryWriter(output);
            var reasons = new JArray();
            double Read() => input.ReadDouble();
            double price = Read(), sum = 0;
            int active = 0;
            var unemployed = new double[count];
            var workforce = new double[count];
            long stateOffset = 8L * (1 + 21 * count);
            if (labour)
            {
                input.BaseStream.Position = stateOffset;
                for (int s = 0; s < tables["states"].Count; s++)
                {
                    int n = (int)Read();
                    double jobs = Read(), workers = Read();
                    if (n < 0 || n >= count) continue;
                    unemployed[n] += jobs;
                    workforce[n] += workers;
                }
                input.BaseStream.Position = 8;
            }
            for (int n = 0; n < count; n++)
            {
                bool on = Read() == Central;
                double par = Read(), rate = Read(), target = Read(), moved = Read(), limit = Read();
                var central = new Metal(Read(), Read());
                double lent = Read();
                int manual = (int)Read(), card = (int)Read();
                double growth = LendGrowth(Read(), Read()), conf = Read();
                bool panic = Read() == 1;
                var vault = new Metal(Read(), Read());
                double debt = Read(), deposits = Read(), capital = Read(), loans = Read();
                double? un = labour ? (workforce[n] > 0 ? unemployed[n] / workforce[n] : 0) : (double?)null;
                var climate = Classify(growth, un, conf);
                void Reason(string act, double amount)
                {
                    var why = act == "lolr" ?
                        new JArray(Factor("conf", conf), Factor("lend_growth", growth),
                            Factor("unemployment", un), Factor("card", Cards[card])) :
                        new JArray(Factor("lend_growth", growth), Factor("unemployment", un), Factor("conf", conf));
                    reasons.Add(new JObject {
                        ["kind"] = "central",
                        ["actor"] = new JObject { ["type"] = "nation", ["id"] = (string)tables["nations"][n]["id"] },
                        ["act"] = act, ["amount"] = amount, ["because"] = why
                    });
                }

                if (on && week % 4 == 0)
                {
                    if ((manual & 1) == 0) target = Clamp(AiRateTarget(rate, .02, climate), .02, .1);
                    double next = StepRate(rate, target);
                    if (Math.Abs(next - rate) > 1e-12)
                    {
                        rate = next;
                        moved = week;
                        Reason("rate", rate);
                    }
                }
                if (banks && on && Knows(n, rescue))
                {
                    if (panic || conf < 30)
                    {
                        double need = LolrNeed(vault.Value(price, par), deposits, .25, capital);
                        if (need > 0)
                        {
                            double amount = Transfer(ref central, ref vault, need, par, price);
                            debt += amount;
                            lent += amount;
                            if (amount > 0) Reason("lolr", amount);
                        }
                    }
                    else if (end && conf > 40 && lent > 0)
                    {
                        double due = lent < 1e-9 ? lent : .05 * lent;
                        double back = Transfer(ref vault, ref central, due, par, price);
                        debt -= back;
                        lent -= back;
                        if (back > 0) Reason("lolr_repaid", back);
                    }
                }
                if (banks && !panic) card = 0;
                if (end && on && Knows(n, inspect) && (manual & 2) == 0)
                {
                    double next = StepLimitFactor(limit, climate);
                    if (Math.Abs(next - limit) > 1e-12)
                    {
                        limit = next;
                        Reason("limit", limit);
                    }
                }
                if (on) { sum += rate; active++; }
                writer.Write(on ? 1.0 : 0.0);
                writer.Write(rate); writer.Write(target); writer.Write(moved); writer.Write(limit);
                writer.Write(central.Gold); writer.Write(central.Silver); writer.Write(lent); writer.Write((double)card);
                if (banks)
                {
                    writer.Write(vault.Gold); writer.Write(vault.Silver); writer.Write(debt);
                    if (head.HasValue) writer.Write(loans);
                }
            }
            if (input.BaseStream.Position != stateOffset) throw new InvalidDataException("Central bank packet dimensions");
            writer.Write(active > 0 ? sum / active : .05);
            return new JObject {
                ["data"] = Convert.ToBase64String(output.ToArray()), ["ringHead"] = head, ["reasons"] = reasons
            };
        }
    }
}
