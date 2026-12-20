using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class LoanService
    {
        const double Epsilon = 1e-9;
        const double MetalEpsilon = 1e-12;

        public static double Instalment(double principal, int start, int week, bool called, bool interbank)
        {
            int left = Math.Max(1, start + (interbank ? 52 : 520) - week);
            return Math.Min(principal, principal / left * (called ? 2 : 1));
        }

        struct Holder
        {
            public double Cash, Credit;
        }

        // Mirror the two-metal vault while planning consecutive interbank
        // transfers. The runtime ships the metal once through currency.shipMetal.
        sealed class Vaults
        {
            readonly double price;
            readonly double[] par, gold, silver;
            readonly bool[] silverFirst;

            internal Vaults(BinaryReader reader, int n)
            {
                price = reader.ReadDouble();
                par = new double[n];
                gold = new double[n];
                silver = new double[n];
                silverFirst = new bool[n];
                for (int i = 0; i < n; i++)
                {
                    par[i] = reader.ReadDouble();
                    gold[i] = reader.ReadDouble();
                    silver[i] = reader.ReadDouble();
                    byte standard = reader.ReadByte();
                    silverFirst[i] = standard == 0 || standard == 1 && price > 1 / 15.5;
                }
            }

            internal bool Service(BinaryReader r, BinaryWriter w, int start, int week,
                double principal, double arrears, double interest)
            {
                int debtor = r.ReadInt32(), lender = r.ReadInt32(), cur = r.ReadInt32();
                double kn = par[cur] / par[debtor], km = par[cur] / par[lender];
                double instal = Instalment(principal, start, week, false, true);
                double vault = Math.Max(0, (gold[debtor] + silver[debtor] * price) / par[debtor]) / kn;
                double due = Math.Min(interest + arrears + instal, vault);
                double requested = due > 0 ? due * par[cur] : 0;
                double need = requested;
                void Move(double[] metal, double value)
                {
                    if (!(need > MetalEpsilon)) return;
                    double take = Math.Min(need, Math.Max(0, metal[debtor]) * value);
                    if (!(take > 0)) return;
                    double amount = take / value;
                    metal[debtor] -= amount;
                    metal[lender] += amount;
                    need -= take;
                }
                if (debtor != lender)
                {
                    if (silverFirst[debtor]) Move(silver, price);
                    Move(gold, 1);
                    if (!silverFirst[debtor]) Move(silver, price);
                }
                bool refresh = debtor != lender && need > MetalEpsilon;
                double shipped = debtor == lender ? 0 : refresh ? requested - need : requested;
                double paid = due > 0 ? shipped / par[cur] : 0;
                double pi = Math.Min(interest, paid);
                double pr = paid - pi;
                w.Write((byte)128);
                w.Write(requested); w.Write(shipped);
                w.Write(pi * kn); w.Write(pi * km);
                w.Write(pr * kn); w.Write(pr * km);
                double a = Math.Min(arrears, pr);
                w.Write(a);
                pr -= a;
                double missed = instal - Math.Min(instal, pr);
                w.Write(instal); w.Write(missed);
                return refresh;
            }
        }

        public static JObject Run(JObject packet)
        {
            int week = (int)packet["week"], n = (int)packet["vaults"];
            using var input = new MemoryStream(Convert.FromBase64String((string)packet["data"]), false);
            using var reader = new BinaryReader(input);
            using var output = new MemoryStream();
            using var writer = new BinaryWriter(output);
            var vaults = n > 0 ? new Vaults(reader, n) : null;
            var balances = new Dictionary<(byte, int), Holder>();
            bool refresh = false;
            while (input.Position < input.Length)
            {
                byte kind = reader.ReadByte();
                double principal = reader.ReadDouble(), arrears = reader.ReadDouble(), rate = reader.ReadDouble();
                int start = reader.ReadInt32();
                double interest = rate / 52 * (principal + arrears);
                if ((kind & 128) != 0)
                {
                    refresh = vaults.Service(reader, writer, start, week, principal, arrears, interest);
                    if (refresh) break;
                    continue;
                }

                var key = (reader.ReadByte(), reader.ReadInt32());
                bool overdraft = (kind & 2) != 0, site = (kind & 4) != 0;
                double opening = reader.ReadDouble(), credit = site ? reader.ReadDouble() : 0;
                double costs = overdraft ? reader.ReadDouble() + reader.ReadDouble() : 0;
                if (!balances.TryGetValue(key, out var holder))
                    holder = new Holder { Cash = opening, Credit = credit };
                bool draw = site && holder.Cash < interest;
                double request = 0;
                if (draw)
                {
                    request = interest - Math.Max(0, holder.Cash);
                    double got = Math.Min(request, holder.Credit);
                    if (got > Epsilon && (kind & 8) != 0)
                    {
                        holder.Cash += got;
                        holder.Credit -= got;
                    }
                }

                // Interest is forgone if unpaid. Only principal instalments
                // become arrears. Repeated borrowers share their remaining cash.
                double cash = Math.Max(0, holder.Cash);
                double instal = (kind & 1) != 0 ? Instalment(principal, start, week, (kind & 16) != 0, false) : 0;
                double pi = Math.Min(interest, cash);
                cash -= pi;
                double pa = Math.Min(arrears, cash);
                cash -= pa;
                double pp = overdraft ? Math.Min(principal, Math.Max(0, cash - costs)) :
                    instal > 0 ? Math.Min(instal, cash) : 0;
                double unpaid = instal - pp;
                if (pi > 0) holder.Cash -= pi;
                if (pa > 0) { holder.Cash -= pa; arrears -= Math.Min(arrears, pa); }
                if (pp > 0) { holder.Cash -= pp; arrears -= Math.Min(arrears, pp); }
                balances[key] = holder;
                if (unpaid > Epsilon) arrears += unpaid;
                bool late = pi < interest - Epsilon || arrears > Epsilon;

                int flags = (draw ? 1 : 0) | (instal != 0 ? 2 : 0) | (pa != 0 ? 4 : 0) |
                    (overdraft || instal > 0 ? 8 : 0) | (unpaid > Epsilon ? 16 : 0) | (late ? 32 : 0);
                writer.Write((byte)flags);
                if (draw) writer.Write(request);
                if (instal != 0) writer.Write(instal);
                writer.Write(pi);
                if (pa != 0) writer.Write(pa);
                if (overdraft || instal > 0) writer.Write(pp);
                if (unpaid > Epsilon) writer.Write(unpaid);
            }
            return new JObject {
                ["refresh"] = refresh,
                ["data"] = Convert.ToBase64String(output.GetBuffer(), 0, (int)output.Length)
            };
        }
    }
}
