using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Stage 6.4 uses two snapshots. The second includes actual proceeds, new
    // debt and defaults from sequential deficit issues in the accounting layer.
    public static class Bonds
    {
        const int Year = 52;
        const int Live = 1, Coupon = 2, Mature = 4;
        const int EndSpell = 1, CrisisAlert = 2, Crisis = 4, ClearBreach = 8, DefaultTest = 16;

        public static JObject Run(JObject packet, GameTables tables)
        {
            if ((string)packet["data"] == null) return new JObject();
            int count = tables["nations"].Count, week = (int)packet["week"];
            bool fiscal = (bool)packet["fiscal"];
            int slots = (int)packet["slots"], buildings = (int)packet["buildings"];
            using var input = new BinaryReader(new MemoryStream(Convert.FromBase64String((string)packet["data"])));
            using var stream = new MemoryStream();
            using var writer = new BinaryWriter(stream);
            var issuers = new JArray();
            var production = new double[count];
            var reserves = new double[count];
            var service = new double[count];
            double Read() => input.ReadDouble();
            for (int i = 0; i < buildings; i++)
            {
                int n = input.ReadInt32();
                double output = Read() - Read(), cash = Read();
                if (n < 0 || n >= count) continue;
                production[n] += output;
                reserves[n] += cash;
            }
            for (int n = 0; n < count; n++)
            {
                double sum = Read(), previous = Read();
                bool seeded = Read() != 0;
                double revAvg = Read(), outAvg = Read(), revenueYear = Read(), outputYear = Read();
                double revenue = Read();
                for (int k = 0; k < slots; k++) revenue += Read();
                sum += reserves[n] - previous;
                if (seeded)
                {
                    revAvg += (revenue - revAvg) / 13;
                    outAvg += (production[n] - outAvg) / 13;
                }
                else
                {
                    revAvg = revenueYear > 0 ? revenueYear / Year : revenue;
                    outAvg = outputYear > 0 ? outputYear / Year : production[n];
                }
                writer.Write(sum); writer.Write(reserves[n]);
                writer.Write(revAvg); writer.Write(outAvg);
                writer.Write(Year * revAvg); writer.Write(Year * outAvg);
                if ((bool?)tables["nations"][n]["playable"] != false) issuers.Add(n);
            }

            // Emit each coupon and maturity in book order. The running service
            // values remain observable by subsequent payment callbacks.
            while (input.BaseStream.Position < input.BaseStream.Length)
            {
                int n = input.ReadInt32();
                double face = Read(), rate = Read(), start = Read(), term = Read();
                if (!(face > 0)) { writer.Write(0); continue; }
                bool coupon = start != week;
                bool mature = term > 0 && week >= start + term;
                writer.Write(Live | (coupon ? Coupon : 0) | (mature ? Mature : 0));
                if (coupon) writer.Write(rate / Year * face);
                if (mature) continue;
                service[n] += face * (rate + (term > 0 && !fiscal ? Year / term : 0));
                writer.Write(service[n]);
            }
            return new JObject {
                ["data"] = Convert.ToBase64String(stream.ToArray()), ["issuers"] = issuers,
                ["ringWeeks"] = Math.Min(Year, (int)packet["ringWeeks"] + 1),
                ["resWeeks"] = Math.Min(Year, (int)packet["resWeeks"] + 1)
            };
        }

        public static double CreditLimit(double output, double reserves) =>
            Math.Max(0, reserves) + .5 * Math.Max(0, output);

        public static double Premium(double debt, double revenue, double output, double limit,
            double defaults, double confidence, double standard, double politics)
        {
            double total = .005;
            if (revenue > 0) total += .01 * Math.Max(0, debt / revenue - 1) / .5;
            total += .03 * defaults;
            if (confidence < 30) total += .02;
            total += standard == 3 ? .015 : standard == 2 ? -.005 : 0;
            if (output > 0 && debt > limit) total += .01 * (debt - limit) / (.1 * output);
            return total + politics;
        }

        public static bool MustDefault(double service, double revenue, bool paid) =>
            !paid || (revenue > 0 ? service / revenue > .4 : service > 0);

        public static JObject Month(JObject packet, GameTables tables)
        {
            if ((string)packet["data"] == null) return new JObject();
            int count = tables["nations"].Count, week = (int)packet["week"];
            int weeks = (int)packet["resWeeks"];
            bool fiscal = (bool)packet["fiscal"];
            using var input = new BinaryReader(new MemoryStream(Convert.FromBase64String((string)packet["data"])));
            using var stream = new MemoryStream();
            using var writer = new BinaryWriter(stream);
            double Read() => input.ReadDouble();
            var defaults = new double[count];
            input.BaseStream.Position = 14L * 8 * count;
            while (input.BaseStream.Position < input.BaseStream.Length)
            {
                int n = input.ReadInt32();
                double date = Read(), weight = Read();
                if (date > week - 30 * Year && n >= 0 && n < count) defaults[n] += weight;
            }
            input.BaseStream.Position = 0;
            for (int n = 0; n < count; n++)
            {
                double debt = Read(), revenue = Read(), output = Read(), reserves = Read() / weeks;
                double confidence = Read(), standard = Read(), politics = Read(), treasury = Read();
                bool spell = Read() == 1;
                double spellWeek = Read();
                bool previous = Read() != 0;
                double service = Read();
                bool paid = Read() == 0, breach = Read() != 0;
                double limit = CreditLimit(output, reserves);
                writer.Write(Premium(debt, fiscal ? 0 : revenue, output, limit, defaults[n], confidence, standard, politics));
                bool exit = spell && debt <= .9 * limit + 1e-9 && treasury >= 0;
                bool crisis = output > 0 && debt / output > .8;
                bool test = debt > 0 && (fiscal || revenue > 0) && MustDefault(service, revenue, paid);
                int flags = exit ? EndSpell : 0;
                if (crisis) flags |= Crisis | (previous ? 0 : CrisisAlert);
                if (!test) flags |= ClearBreach;
                else if (!breach && (!spell || exit)) flags |= DefaultTest;
                writer.Write(flags);
                if (exit) { writer.Write(limit); writer.Write(week - spellWeek); }
                if (crisis && !previous) writer.Write(debt / output);
            }
            return new JObject { ["data"] = Convert.ToBase64String(stream.ToArray()) };
        }
    }
}
