using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Stage 2g. Preserve every building debit and recipient credit separately.
    // Combining transfers changes rounding and how many servants employers can pay.
    public static class LabourPayments
    {
        public static JObject Pay(JObject packet)
        {
            int nP = (int)packet["nP"], nS = (int)packet["nS"], sv = (int)packet["sv"];
            int ha = (int)packet["ha"], co = (int)packet["co"], generic = (int)packet["generic"];
            using var input = new BinaryReader(new MemoryStream(Convert.FromBase64String((string)packet["data"])));
            int groups = checked(nP * nS);
            var ladder = new double[nP];
            var want = new double[groups];
            var cash = new double[groups];
            var fill = new double[nS];
            var wage = new double[nS];
            var offsets = new int[groups + 1];
            var donors = new List<(ushort profession, double share)>(groups);
            for (int p = 0; p < nP; p++) ladder[p] = input.ReadDouble();
            for (int s = 0; s < nS; s++)
            {
                if (sv >= 0)
                {
                    wage[s] = input.ReadDouble();
                    double need = input.ReadDouble(), got = input.ReadDouble();
                    fill[s] = need > 0 ? got / need : 1;
                }
                for (int p = 0; p < nP; p++)
                {
                    int g = s * nP + p;
                    if (sv >= 0 && input.ReadBoolean())
                    {
                        want[g] = input.ReadDouble();
                        cash[g] = input.ReadDouble();
                    }
                    int count = input.ReadUInt16();
                    if (count > 0)
                    {
                        double hired = input.ReadDouble();
                        for (int i = 0; i < count; i++)
                            donors.Add((input.ReadUInt16(), input.ReadDouble() / hired));
                    }
                    offsets[g + 1] = donors.Count;
                }
            }

            using var bytes = new MemoryStream();
            using var output = new BinaryWriter(bytes);
            int buildings = 0;
            output.Write(0);
            var transfers = new List<(ushort profession, double amount)>();
            while (input.BaseStream.Position < input.BaseStream.Length)
            {
                int index = input.ReadInt32(), offset = input.ReadInt32() * nP;
                double rate = input.ReadDouble();
                bool coOwned = input.ReadBoolean();
                int lines = input.ReadUInt16();
                transfers.Clear();
                double total = 0;
                for (int j = 0; j < lines; j++)
                {
                    int q = input.ReadInt16();
                    if (q < 0) q = generic;
                    double amount = input.ReadDouble() * rate * ladder[q];
                    if (!(amount > 0)) continue;
                    int p = coOwned && q == ha ? co : q;
                    int g = offset + p;
                    if (offsets[g] == offsets[g + 1]) transfers.Add(((ushort)p, amount));
                    else for (int i = offsets[g]; i < offsets[g + 1]; i++)
                    {
                        var (recipient, share) = donors[i];
                        double payment = amount * share;
                        if (payment > 0) transfers.Add((recipient, payment));
                    }
                    total += amount;
                }
                if (!(total > 0)) continue;
                output.Write(index);
                output.Write(total);
                output.Write(transfers.Count);
                foreach (var (recipient, amount) in transfers)
                {
                    output.Write(recipient);
                    output.Write(amount);
                    cash[offset + recipient] += amount;
                }
                buildings++;
            }

            // Servant employers are visited in state then profession order. A
            // servant household can itself hire after earning earlier payments.
            for (int g = 0; sv >= 0 && g < groups; g++)
            {
                if (!(want[g] > 0)) continue;
                int s = g / nP;
                double hired = fill[s] * want[g], rate = wage[s], available = Math.Max(0, cash[g]);
                bool reduce = hired * rate > available;
                double cut = 0;
                if (reduce)
                {
                    cut = hired - (rate > 0 ? available / rate : hired);
                    hired -= cut;
                }
                bool paid = hired > 0 && rate > 0;
                output.Write(g);
                output.Write((byte)((reduce ? 1 : 0) | (paid ? 2 : 0)));
                output.Write(hired);
                if (reduce) output.Write(cut);
                if (paid)
                {
                    double amount = hired * rate;
                    output.Write(amount);
                    cash[g] -= amount;
                    cash[s * nP + sv] += amount;
                }
            }
            bytes.Position = 0;
            output.Write(buildings);
            return new JObject { ["data"] = Convert.ToBase64String(bytes.GetBuffer(), 0, (int)bytes.Length) };
        }
    }
}
