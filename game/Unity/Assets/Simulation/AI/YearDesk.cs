using System;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class YearDesk
    {
        readonly JArray commands = new JArray();
        readonly double treasury;

        YearDesk(double cash) { treasury = cash; }

        void Queue(string kind, JObject args, string act, string type, string id, double amount,
            params (string factor, JToken value)[] factors)
        {
            var because = new JArray();
            foreach (var x in factors) because.Add(new JObject { ["factor"] = x.factor, ["value"] = x.value });
            var why = new JObject { ["target"] = new JObject { ["type"] = type, ["id"] = id },
                ["amount"] = amount, ["because"] = because };
            commands.Add(new JObject { ["kind"] = kind, ["args"] = args, ["act"] = act, ["reason"] = why });
        }

        static int Opponent(JObject p)
        {
            if ((double)p["win"] >= .40) return -1;
            var votes = (JArray)p["votes"];
            var clout = p["clout"];
            int opponent = -1;
            for (int i = 0; i < votes.Count; i++)
                if ((double)votes[i] < 0 && !p["patrons"].Values<int>().Contains(i) &&
                    (opponent < 0 || (double)clout[i] > (double)clout[opponent])) opponent = i;
            return opponent;
        }

        int Concede(JObject p)
        {
            if (!(p["promises"] is JArray promises)) return 1;
            if ((double)p["after"] <= .60) return 2;
            JToken best = null;
            foreach (var row in promises)
                if ((double)row[2] > (best == null ? 0 : (double)best[2])) best = row;
            if (best != null)
            {
                string group = (string)p["group"];
                Queue("concede", new JObject { ["group"] = group, ["lawGroup"] = best[0], ["step"] = best[1] },
                    "concede", "group", group, (double)p["after"], ("odds_before", p["before"]),
                    ("odds_after", p["after"]), ("promise", best[1]));
            }
            return 2;
        }

        int Laws(JObject p)
        {
            var clout = p["clout"].ToObject<double[]>();
            int angry = -1, ruling = (int)p["ruling"];
            for (int g = 0; g < clout.Length; g++)
                if ((int)p["mood"][g] < 0 && clout[g] >= .20 && (angry < 0 || clout[g] > clout[angry])) angry = g;
            var lean = p["lean"].Values<string>().ToArray();
            double spare = treasury - (double)p["low"], mult = (double)p["mult"];
            // The live affordability check uses the reduced weekly charge.
            // The AI scoring rule still uses its original 0.012 denominator.
            double weekly = .006 * (double)p["output"] * mult;
            var options = (JArray)p["options"];
            JToken best = null;
            double score = 0;
            foreach (var row in options)
            {
                if (row.Type == JTokenType.Null || (double)row["win"] < .40) continue;
                double weeks = (double?)row["weeks"] ?? double.PositiveInfinity;
                if (!(weeks > 0) || !(spare >= weekly * weeks)) continue;
                double value = 0;
                for (int g = 0; g < clout.Length; g++) value += clout[g] * (double)row["votes"][g];
                if (lean.Contains((string)row["id"])) value += .25;
                if (lean.Contains((string)row["current"])) value -= .25;
                int index = (int)row["row"];
                if (ruling >= 0 && (int)p["demand"][ruling] == index) value += .25;
                if (angry >= 0 && (int)p["demand"][angry] == index && value > 0) value *= 1.5;
                if ((bool)row["window"]) value *= 1.5;
                double ratio = value * .0006 * 52 * (double)p["horizon"] * (double)p["hf"] / (.012 * mult * weeks);
                if (ratio >= 1.2 && ratio > score) { score = ratio; best = row; }
            }
            if (best != null)
            {
                string id = (string)best["id"];
                Queue("startCampaign", new JObject { ["lawGroup"] = best["group"], ["step"] = id },
                    "campaign", "law", id, score, ("value_ratio", score), ("odds", best["win"]),
                    ("support", best["support"]), ("weeks", best["weeks"]));
            }
            return options.Count;
        }

        static double Agreement(int level) => level == 1 ? .7 : level == 2 ? .4 : level == 3 ? 0 : 1;
        internal struct Partner
        {
            internal string Id,Proposal;
            internal int Level,Tariff;
            internal bool Open,Embassy;
            internal double Goodwill;
        }

        internal sealed class Relations
        {
            internal Partner[] Partners;
            internal int Goods,Player,Appetite;
            internal double Revenue,Par;
            internal double? Cost;
            internal bool Recall,Improve;
            internal byte[] Flows;

            internal static Relations FromPacket(JObject p)=>new Relations {
                Partners=p["partners"].Select(row=>new Partner {
                    Id=(string)row["id"],Proposal=(string)row["proposal"],Level=(int)row["level"],Tariff=(int)row["tariff"],
                    Open=(bool?)row["open"]??false,Embassy=(bool?)row["embassy"]??false,Goodwill=(double?)row["goodwill"]??0
                }).ToArray(),
                Goods=(int)p["goods"],Player=(int)p["player"],Appetite=(int)p["appetite"],
                Revenue=(double)p["revenue"],Par=(double)p["par"],Cost=(double?)p["cost"],
                Recall=(bool?)p["recall"]??false,Improve=(bool?)p["improve"]??false,Flows=(byte[])p["flows"]
            };
        }

        static double Tariff(Partner row)=>row.Tariff==1 || row.Tariff==2 ? .5 : 0;

        int Diplomacy(Relations p, int n, double[] year)
        {
            var partners=p.Partners;
            int count=partners.Length,goods=p.Goods,player=p.Player;
            double revenue=p.Revenue,par=p.Par;
            double Ratio(double saving) => revenue > 0 ? saving / (.01 * revenue) : 0;
            var value = new double[count];
            var purchases = new double[count];
            // Comparison packets carry packed partner rows. Campaigns already
            // own the full buyer × seller × good grid in native order.
            using var reader = year==null ? new BinaryReader(new MemoryStream(p.Flows, false)) : null;
            var sold = year==null ? new double[goods] : null;
            double home = Tariff(partners[n]);
            for (int m = 0; m < count; m++)
            {
                double away = Tariff(partners[m]);
                if(year!=null)
                {
                    if(year.Length==0)continue;
                    int exports=(m*count+n)*goods, imports=(n*count+m)*goods;
                    for(int g=0;g<goods;g++)value[m]+=year[exports+g]*away+year[imports+g]*home;
                    if(player>=0)
                    {
                        int start=(m*count+player)*goods;
                        for(int g=0;g<goods;g++)purchases[m]+=year[start+g];
                    }
                    continue;
                }
                for (int g = 0; g < goods; g++) sold[g] = reader.ReadDouble();
                for (int g = 0; g < goods; g++) value[m] += sold[g] * away + reader.ReadDouble() * home;
                if (player >= 0) for (int g = 0; g < goods; g++) purchases[m] += reader.ReadDouble();
            }
            double Saving(int m, string kind)
            {
                double now = Agreement(partners[m].Level);
                double after = Agreement(kind == "treaty" ? 1 : 2);
                return value[m] * Math.Max(0, now - after) / par;
            }

            int units = 0;
            var others = Enumerable.Range(0, count).Where(m => m != n).ToArray();
            if (others.Count(m => partners[m].Level > 0) < p.Appetite)
            {
                var buyers = Enumerable.Range(0, count).Where(m => m != player && purchases[m] > 0)
                    .OrderByDescending(m => purchases[m]).Take(3).ToArray();
                double high = 0, saving = 0;
                int best = -1;
                foreach (int m in others)
                {
                    string kind = partners[m].Proposal;
                    if (kind == null) continue;
                    units++;
                    double saved = Saving(m, kind);
                    double ratio = Ratio(saved) * (buyers.Contains(m) ? 1.25 : 1);
                    if (ratio >= 1.2 && ratio > high) { high = ratio; saving = saved; best = m; }
                }
                if (best >= 0)
                {
                    string id = partners[best].Id, kind = partners[best].Proposal;
                    Queue("proposeAgreement", new JObject { ["to"] = id, ["kind"] = kind },
                        "pact", "nation", id, high, ("tariff_saving", saving), ("ratio", high), ("kind", kind));
                }
            }

            if (p.Cost == null) return units;
            double cost = p.Cost.Value;
            var mine = others.Where(m => partners[m].Embassy).OrderBy(m => partners[m].Goodwill).ToArray();
            int remaining = mine.Length;
            foreach (int m in mine)
            {
                if (!(treasury < 2 * cost * remaining) || !p.Recall) break;
                string id = partners[m].Id;
                Queue("recallEmbassy", new JObject { ["to"] = id }, "embassy_recall", "nation", id,
                    cost, ("treasury", treasury));
                remaining--;
                units++;
            }
            if (cost > 0 && treasury >= 26 * cost * (remaining + 1) && p.Improve)
            {
                double high = 0, saving = 0;
                int best = -1;
                foreach (int m in others)
                {
                    if (!partners[m].Open) continue;
                    double saved = Saving(m, "treaty"), ratio = Ratio(saved);
                    if (ratio >= 1.2 && ratio > high) { high = ratio; saving = saved; best = m; }
                }
                if (best >= 0)
                {
                    string id = partners[best].Id;
                    Queue("improveRelations", new JObject { ["to"] = id }, "embassy", "nation", id,
                        high, ("tariff_saving", saving), ("ratio", high), ("weekly_cost", cost));
                    units++;
                }
            }
            return units;
        }

        public static JObject Run(JObject packet) => Run(packet,null);

        internal static JObject Run(JObject packet,double[] year,Relations relations=null)
        {
            if ((bool?)packet["opponent"] == true) return new JObject { ["opponent"] = Opponent(packet) };
            var desk = new YearDesk((double)packet["cash"]);
            int units = 1;
            if (packet["laws"] is JObject laws) units += desk.Laws(laws);
            if (packet["campaign"] is JObject campaign) units += desk.Concede(campaign);
            if(relations==null && packet["diplo"] is JObject diplo)relations=Relations.FromPacket(diplo);
            if(relations!=null)units+=desk.Diplomacy(relations,(int)packet["n"],year);
            return new JObject { ["commands"] = desk.commands, ["units"] = units };
        }
    }
}
