using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class BankMonth
    {
        sealed class Bank
        {
            public double Capital, Deposits, Conf, Par;
            public int PanicWeek;
            public bool Clearing;

            public Bank(JToken row)
            {
                Capital = (double)row["capital"];
                Deposits = (double)row["deposits"];
                Conf = (double)row["conf"];
                Par = (double)row["par"];
                PanicWeek = (int)row["panicWeek"];
                Clearing = (bool)row["clearing"];
            }
        }

        static double Surprise(JToken profit, double? average)
        {
            double older = 0, recent = 0;
            for (int i = 0; i < 33; i++) older += (double)profit[i];
            for (int i = 33; i < 36; i++) recent += (double)profit[i];
            double expected = older / 33 * 3;
            double size = average.HasValue ? 13 * average.Value : 1;
            return (recent - expected) / Math.Max(Math.Max(Math.Abs(expected), size), 1);
        }

        static int Phase(int previous, double conf, bool rising, double growth, bool panic)
        {
            if (panic) return 3;
            bool low = previous == 3 || previous == 4;
            if (low && conf < 40 && !rising) return 4;
            if (growth > .15) return 2;
            if ((low || previous == 0) && growth < .05) return 0;
            return growth >= .05 ? 1 : previous;
        }

        static JArray Contagion(JObject packet, Bank[] banks, int n)
        {
            var exposure = new double[banks.Length];
            foreach (var loan in packet["loans"])
            {
                if ((int)loan[0] != n) continue;
                int m = (int)loan[1];
                exposure[m] += ((double)loan[2] + (double)loan[3]) * (banks[n].Par / banks[m].Par);
            }
            foreach (var bond in packet["bonds"])
            {
                if ((int)bond[0] != n) continue;
                int m = (int)bond[1];
                exposure[m] += (double)bond[2] * (banks[n].Par / banks[m].Par);
            }
            var hits = new JArray();
            for (int m = 0; m < banks.Length; m++)
            {
                if (m == n || !(exposure[m] > 0)) continue;
                Bank lender = banks[m];
                double hit = Math.Min(50, 150 * exposure[m] / Math.Max(lender.Capital, 1));
                if (lender.Clearing) hit /= 2;
                if (!(hit > 0)) continue;
                lender.Conf = Math.Max(2, lender.Conf - hit);
                hits.Add(new JArray(m, lender.Conf, hit, exposure[m]));
            }
            return hits;
        }

        // Mirror the live accounting order for subsequent contagion and crisis
        // decisions. Only bankOp changes the actual capital and deposit balances.
        static JObject Failure(JToken row, Bank bank, double dividend, int week)
        {
            var holders = (JArray)row["cash"];
            var balances = new double[holders.Count];
            int owner = -1, treasury = -1;
            double positive = 0;
            for (int i = 0; i < holders.Count; i++)
            {
                int kind = (int)holders[i][0];
                balances[i] = (double)holders[i][1];
                if (kind == 1) { owner = i; balances[i] += dividend; }
                if (kind == 2) treasury = i;
                positive += Math.Max(0, balances[i]);
            }
            bool bailout = (bool)row["bailout"];
            double deposits = Math.Max(0, bank.Deposits);
            double need = (.016 * deposits - bank.Capital) / (1 + .016);
            double recap = Math.Min(Math.Min(need, Math.Max(0, balances[owner])), deposits);
            double rescued = bailout ? Math.Min(Math.Min(need - recap, Math.Max(0, balances[treasury])), deposits - recap) : 0;
            double eligible = Math.Max(0, positive - recap - rescued);
            double gap = need - recap - rescued;
            double cut = Math.Min(gap, .30 * Math.Min(deposits - recap - rescued, eligible));
            double share = eligible > 0 ? cut / eligible : 0;
            void Charge(int i, double amount)
            {
                if (!(amount > 0)) return;
                balances[i] -= amount;
                bank.Capital += amount;
                bank.Deposits -= amount;
            }
            Charge(owner, recap);
            Charge(treasury, rescued);
            var cuts = new JArray();
            if (share > 0)
            {
                for (int i = 0; i < balances.Length; i++)
                {
                    if (!(balances[i] > 0)) continue;
                    double amount = balances[i] * share;
                    cuts.Add(new JArray(i, amount));
                    Charge(i, amount);
                }
            }
            bank.Conf = Math.Max(bank.Conf, 10);
            return new JObject
            {
                ["recap"] = recap, ["rescued"] = rescued, ["bailout"] = bailout, ["cuts"] = cuts,
                ["cut"] = cut, ["share"] = share, ["shortfall"] = (gap - cut) * (1 + .016),
                ["conf"] = bank.Conf, ["freeze"] = week + 26, ["until"] = week + 104
            };
        }

        public static JObject Run(JObject packet, GameTables tables)
        {
            int week = (int)packet["week"];
            var rows = (JArray)packet["rows"];
            var banks = new Bank[rows.Count];
            for (int n = 0; n < banks.Length; n++) banks[n] = new Bank(rows[n]);
            var actions = new JArray();
            for (int n = 0; n < banks.Length; n++)
            {
                Bank bank = banks[n];
                var row = rows[n];
                double lend = (double)row["loans"] + (double)row["foreign"] + (double)row["bonds"] + (double)row["foreignBonds"];
                double threshold = .10 * Math.Max(lend, .2 * bank.Deposits);
                double dividend = bank.Capital > threshold ? .10 * (bank.Capital - threshold) : 0;
                bank.Capital -= dividend;
                bank.Deposits += dividend;

                double loss = 0;
                foreach (var item in row["loss"]) loss += (double)item;
                double norm = Math.Max(bank.Capital, .08 * lend);
                double share = loss / Math.Max(norm, 1);
                double surprise = Surprise(row["profit"], (double?)row["avg"]);
                double target = Math.Min(95, Math.Max(2, 60 + 100 * surprise - 300 * loss / Math.Max(norm, 1) + (double)row["extra"]));
                double speed = (double)row["speed"];
                double current = bank.Conf;
                double next = current + (target > current ? .05 : .15) * (target - current);
                bank.Conf = speed == 1 ? next : current + speed * (next - current);
                var action = new JObject
                {
                    ["dividend"] = dividend, ["lend"] = lend, ["loss"] = loss, ["norm"] = norm,
                    ["share"] = share, ["target"] = target
                };
                bool panic = (bool)row["panic"];
                if (!panic && loss > (1d / 3) * norm)
                {
                    panic = true;
                    bank.Conf = Math.Min(bank.Conf, 10);
                    bank.PanicWeek = week;
                    action["act"] = "panic";
                    action["hits"] = Contagion(packet, banks, n);
                }
                else if (panic && loss < (1d / 6) * norm)
                {
                    panic = false;
                    action["act"] = "calm";
                    action["hits"] = new JArray();
                }
                action["beforeFailure"] = bank.Conf;
                if (bank.Capital < 0 && week >= (int)row["noFail"])
                {
                    action["failure"] = Failure(row, bank, dividend, week);
                    panic = false;
                }
                if (!panic) bank.Conf = Math.Max(bank.Conf, 20);
                double oldLend = (double)row["oldLend"];
                double growth = oldLend > 1 ? lend / oldLend - 1 : 0;
                action["growth"] = growth;
                action["conf"] = bank.Conf;
                action["phase"] = Phase((int)row["phase"], bank.Conf, bank.Conf > (double)row["lastConf"], growth, panic);
                double drop = (double)row["oldConf"] - bank.Conf;
                if (drop >= 5 && week >= (int)row["strain"])
                {
                    action["timer"] = 13;
                    action["drop"] = drop;
                }
                actions.Add(action);
            }
            double total = 0, affected = 0;
            foreach (var bank in banks)
            {
                total += Math.Max(0, bank.Deposits);
                if (bank.PanicWeek > week - 52) affected += Math.Max(0, bank.Deposits);
            }
            var result = new JObject { ["rows"] = actions };
            double fraction = total > 0 ? affected / total : 0;
            if (fraction >= .4 && week - (int)packet["last"] >= 52) result["crisis"] = fraction;
            return result;
        }
    }
}
