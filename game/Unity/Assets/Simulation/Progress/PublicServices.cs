using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class PublicServices
    {
        const int Trade = 2, Tax = 6, Government = 7;

        static double[] Read(BinaryReader input, int length)
        {
            var data = new double[length];
            for (int i = 0; i < length; i++) data[i] = input.ReadDouble();
            return data;
        }

        static void Buildings(BinaryReader input, BinaryWriter output, int states, int nations, double[] owner)
        {
            var admin = new double[nations];
            var trade = new double[states];
            var tax = new double[states];
            var office = new List<double>();
            while (input.BaseStream.Position < input.BaseStream.Length)
            {
                int kind = (int)input.ReadDouble(), s = (int)input.ReadDouble();
                double perLevel = input.ReadDouble();
                bool active = input.ReadDouble() != 0;
                double capacity = input.ReadDouble(), run = input.ReadDouble(), planned = input.ReadDouble(),
                    staff = input.ReadDouble(), rate = input.ReadDouble();
                int fills = (int)input.ReadDouble();
                double minimum = 1;
                for (int i = 0; i < fills; i++)
                {
                    double x = input.ReadDouble();
                    if (x < minimum) minimum = x;
                }
                double factor = minimum >= 1 ? 1 : .5 + .5 * Math.Max(0, minimum);
                double staffed = kind == Government ? Math.Min(run, planned * staff) : run * staff;
                double effective = active ? capacity / perLevel * staffed * factor : 0;
                switch (kind)
                {
                    case Trade: trade[s] += effective; break;
                    case Tax: tax[s] += effective; break;
                    case Government:
                        double points = effective * rate;
                        int n = (int)owner[s];
                        if (n >= 0) admin[n] += points;
                        office.Add(effective); office.Add(rate); office.Add(points); office.Add(staff); office.Add(factor);
                        break;
                }
            }
            foreach (double value in admin) output.Write(value);
            foreach (double value in office) output.Write(value);
            foreach (double value in trade) output.Write(Math.Min(2, value));
            foreach (double value in tax) output.Write(value);
        }

        static double Fraction(double x) => Math.Max(0, Math.Min(1, x));

        static void Access(JObject packet, BinaryReader input, BinaryWriter output, int states, int nations, double[] owner)
        {
            int professions = (int)packet["P"], institutions = (int)packet["I"], width = 3 + 2 * institutions;
            var heads = Read(input, states * professions);
            var wealth = (bool)packet["wealth"] ? Read(input, heads.Length) : null;
            var scale = Read(input, states);
            var admin = Read(input, nations);
            var rows = Read(input, nations * width);
            var levels = new double[nations];
            while (input.BaseStream.Position < input.BaseStream.Length)
            {
                int n = (int)input.ReadDouble();
                double amount = input.ReadDouble();
                if (n >= 0) levels[n] += amount;
            }
            var population = new double[nations];
            var used = new double[nations];
            var rates = packet["rates"].ToObject<double[]>();
            var wealthRates = packet["wealthRates"].ToObject<double[]>();
            for (int s = 0; s < states; s++)
            {
                int n = (int)owner[s];
                if (n < 0) { output.Write(0.0); continue; }
                int step = Math.Max(0, Math.Min(rates.Length - 1, (int)rows[n * width]));
                double size = rows[n * width + 1], rate = rates[step], byWealth = wealthRates[step];
                double total = 0, numerator = 0, denominator = 0;
                for (int p = 0; p < professions; p++)
                {
                    int g = s * professions + p;
                    double h = heads[g];
                    total += h;
                    if (!(h > 0) || byWealth <= 0) continue;
                    numerator += h * Math.Min(1, (rate + byWealth * (wealth?[g] ?? 0)) * size);
                    denominator += h;
                }
                output.Write(byWealth > 0 ? denominator > 0 ? numerator / denominator : 0 : Math.Min(1, rate * size));
                double people = total * 1000 * scale[s];
                population[n] += people;
                used[n] += 10 + people * (1.0 / 25000);
            }
            var deficit = new double[nations];
            var surplus = new double[nations];
            for (int n = 0; n < nations; n++)
            {
                double produced = 100 + admin[n];
                output.Write(produced);
                double cost = Math.Max(10, population[n] * (1.0 / 100000)) * (rows[n * width + 2] != 0 ? .85 : 1);
                for (int i = 0; i < institutions; i++)
                {
                    int j = n * width + 3 + i * 2;
                    double level = rows[j], per = cost * Math.Max(0, 1 + rows[j + 1]);
                    if (level > 0) used[n] += level * per;
                }
                used[n] += levels[n];
                deficit[n] = produced > 0 ? Fraction((used[n] - produced) / produced) : 1;
                surplus[n] = produced > 0 ? Fraction(2 * (produced - used[n]) / produced) : 0;
            }
            foreach (double value in used) output.Write(value);
            foreach (double value in deficit) output.Write(value);
            foreach (double value in surplus) output.Write(value);
        }

        public static JObject Run(JObject packet)
        {
            using var input = new BinaryReader(new MemoryStream(Convert.FromBase64String((string)packet["data"]), false));
            using var bytes = new MemoryStream();
            using var output = new BinaryWriter(bytes);
            int states = (int)packet["S"], nations = (int)packet["N"];
            var owner = Read(input, states);
            if ((bool?)packet["access"] == true) Access(packet, input, output, states, nations, owner);
            else Buildings(input, output, states, nations, owner);
            return new JObject { ["data"] = Convert.ToBase64String(bytes.ToArray()) };
        }
    }
}
