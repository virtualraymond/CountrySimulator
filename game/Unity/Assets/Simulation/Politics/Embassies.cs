using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class Embassies
    {
        // Mirror the treasury side of hhPayIn for the next affordability test.
        // The actual ledger transfers are made in order by the adapter.
        sealed class Sender
        {
            public readonly int Capital;
            public readonly double Cost;
            public double Cash;
            readonly double[] shares;

            public Sender(JToken row)
            {
                Capital = (int)row["cap"];
                Cash = (double)row["cash"];
                Cost = .0015 * (double)row["output"];
                if (row["heads"] == null) return;
                shares = row["heads"].ToObject<double[]>();
                double sum = 0;
                for (int i = 0; i < shares.Length; i++) sum += shares[i] = Math.Max(0, shares[i]);
                if (sum <= 0) { shares[0] = 1; sum = 1; }
                for (int i = 0; i < shares.Length; i++) shares[i] /= sum;
            }

            public void Pay()
            {
                if (shares == null) Cash -= Cost;
                else foreach (double share in shares) if (share > 0) Cash -= Cost * share;
            }
        }

        public static JObject Run(JObject packet, GameTables tables)
        {
            var senders = packet["senders"].ToDictionary(x => (int)x["a"], x => new Sender(x));
            var war = new HashSet<(int,int)>();
            foreach (var pair in packet["wars"])
            {
                int x = (int)pair[0], y = (int)pair[1];
                war.Add((x,y));
                war.Add((y,x));
            }
            var gains = new Dictionary<(int,int),double>();
            var relations = new Dictionary<(int,int),double>();
            bool Decentralized(int n)
            {
                var row = tables["nations"][n];
                return (bool?)row["playable"] == false || (string)row["id"] == "unclaimed";
            }
            var orders = new JArray();
            foreach (var m in packet["missions"])
            {
                int a = (int)m["a"], b = (int)m["b"];
                var sender = senders[a];
                int steps = Math.Min((int)packet["weeks"], (int)packet["week"] + 1 - (int)m["from"]);
                int stall = (int)m["stall"], payments = 0;
                bool notify = false, changed = false;
                string why = Decentralized(a) || Decentralized(b) ? "decentralized" : "";
                double earned = (double)m["earned"];
                // A reciprocal embassy sees all earlier gains, even on a recalled mission.
                if (!gains.TryGetValue((b,a), out double reverse)) reverse = (double)m["reverse"];
                if (!relations.TryGetValue((b,a), out double rel)) rel = (double)m["rel"];
                for (int s = 0; s < steps && why.Length == 0; s++)
                {
                    if (rel >= 50) { why = "amicable"; break; }
                    if (sender.Cash < sender.Cost)
                    {
                        if (stall == 0) { stall = 1; notify = true; }
                        break;
                    }
                    if (sender.Cost > 0 && sender.Capital >= 0)
                    {
                        sender.Pay();
                        payments++;
                    }
                    stall = 0;
                    double gain = Math.Min(.21, 50 - (earned + reverse));
                    if (gain > 0)
                    {
                        earned += gain;
                        rel = Math.Max(-100, Math.Min(100, rel + gain));
                        changed = true;
                    }
                    if (earned + reverse >= 50 - 1e-9) why = "goodwill";
                    else if (rel >= 50) why = "amicable";
                }
                if (why.Length == 0 && war.Contains((a,b))) why = "war";
                if (why.Length == 0 && (bool)m["embargo"]) why = "embargo";
                gains[(a,b)] = earned;
                if (changed) relations[(a,b)] = rel;
                var order = new JObject {
                    ["a"] = a, ["b"] = b, ["cost"] = sender.Cost, ["cap"] = sender.Capital,
                    ["payments"] = payments, ["stall"] = stall, ["notify"] = notify,
                    ["earned"] = earned, ["why"] = why
                };
                if (changed) order["rel"] = rel;
                orders.Add(order);
            }
            return new JObject { ["orders"] = orders };
        }
    }
}
