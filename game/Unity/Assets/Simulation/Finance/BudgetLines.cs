using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class BudgetLines
    {
        const int Lines = 18, Admin = 0, Education = 1, Health = 2, Infra = 5, StateWorks = 6,
            Relief = 7, Works = 8, Interest = 9, Repay = 10;
        static readonly int[] Obligations = { 4, 11, 12, 13, 14, 15, 16, 17 };

        readonly struct Building
        {
            public readonly int Line;
            public readonly bool StateOwned, Capped;
            public Building(GameTables tables, string type)
            {
                var row = tables.Find("buildings", type);
                bool isPublic = (bool?)row?["public"] == true;
                StateOwned = type == "construction" || isPublic;
                Line = type switch {
                    "tax_offices" or "government_offices" => Admin,
                    "school" or "trade_school" or "university" => Education,
                    "hospital" or "sanitation_works" => Health,
                    "telegraph_office" or "cable_station" or "telephone_exchange" or "tramway" => Infra,
                    _ when isPublic => (string)row["line"] switch {
                        "education" => Education, "health" => Health,
                        "infra" or "infrastructure" => Infra, _ => Admin
                    },
                    "railway" or "port" or "wagons" or "wagonyard" => Infra,
                    _ => StateWorks
                };
                Capped = Line <= Health || (Line == Infra && isPublic);
            }
        }

        static double ReliefRate(int step, double size)
        {
            double level = size <= 0 ? 0 : Math.Max(1, Math.Min(5, size));
            return step > 0 ? (.2 + (step >= 3 ? .1 : 0)) * level : 0;
        }

        public static JObject Run(JObject packet, GameTables tables)
        {
            int nations = (int)packet["nations"], states = (int)packet["states"], professions = (int)packet["professions"];
            var types = packet["types"].Values<string>().Select(type => new Building(tables, type)).ToArray();
            using var input = new MemoryStream(Convert.FromBase64String((string)packet["data"]), false);
            using var reader = new BinaryReader(input);
            using var output = new MemoryStream();
            using var writer = new BinaryWriter(output);
            int Int() => reader.ReadInt16();
            double Num() => reader.ReadDouble();

            var levels = new double[nations * Lines];
            var need = new double[nations * Lines];
            var reliefStep = new int[nations];
            var rate = new double[nations];
            bool records = (bool)packet["records"];
            for (int n = 0; n < nations; n++)
            {
                double cap = reader.ReadByte() switch { 1 => 1.25, 2 => 1.5, _ => 1 };
                bool forced = reader.ReadBoolean();
                reliefStep[n] = Int();
                rate[n] = ReliefRate(reliefStep[n], Num());
                double pace = Num(), debt = Num();
                int offset = n * Lines, changed = forced ? 512 : 0;
                for (int l = 0; l <= Works; l++)
                {
                    double original = Num();
                    double level = l == StateWorks ? 1 : Math.Min(original, forced && l <= Relief ? .8 : cap);
                    levels[offset + l] = level;
                    if (l == StateWorks || level != original) changed |= 1 << l;
                }
                writer.Write(changed);
                for (int l = 0; l <= Works; l++) if ((changed & (1 << l)) != 0) writer.Write(levels[offset + l]);
                if (records) foreach (int line in Obligations) need[offset + line] = (Num() + Num() + Num() + Num()) / 4;
                need[offset + Repay] = pace * debt;
            }

            var covered = reader.ReadBytes(professions);
            var owner = new int[states];
            var floor = new double[states];
            var relief = new double[states * professions];
            for (int s = 0; s < states; s++)
            {
                int n = owner[s] = Int();
                double wage = Num();
                if (reliefStep[n] <= 0) continue;
                double threshold = floor[s] = rate[n] * wage;
                for (int p = 0; p < professions; p++)
                {
                    if (covered[p] == 0) continue;
                    double supply = Num(), jobs = Num(), plot = Num();
                    if (rate[n] > 0) relief[s * professions + p] = threshold * Math.Max(0, supply - jobs - plot);
                }
            }
            for (int i = 0; i < (int)packet["bonds"]; i++)
            {
                int issuer = Int();
                double coupon = Num(), face = Num();
                if (face > 0) need[issuer * Lines + Interest] += coupon / 52 * face;
            }

            // Works need includes both the loss at operating plants and the
            // sites under construction. Preserve building-before-site addition.
            long projects = input.Position;
            int projectsCount = (int)packet["projects"];
            input.Position += projectsCount * 19;
            var bonuses = new List<(int building, int line, double amount)>();
            while (input.Position < input.Length)
            {
                int index = reader.ReadInt32(), s = Int(), flags = reader.ReadByte();
                if ((flags & 1) != 0)
                {
                    var b = types[Int()];
                    int n = Int();
                    double run = Num(), wages = Num(), inputs = Num(), revenue = Num();
                    bool assign = (flags & 2) != 0 && b.StateOwned;
                    bool treasury = assign || (flags & 4) != 0;
                    double fraction = treasury ? 1 : 0;
                    if ((flags & 8) != 0)
                    {
                        double owned = 0, all = 0;
                        int count = Int();
                        for (int i = 0; i < count; i++)
                        {
                            bool direct = reader.ReadBoolean();
                            double levelsHeld = Num();
                            all += levelsHeld;
                            if (direct) owned += levelsHeld;
                        }
                        fraction = all > 0 ? owned / all : 0;
                    }
                    int key = n * Lines + b.Line;
                    double f = levels[key];
                    bool setCap = fraction > 0 && b.Capped;
                    if (assign || setCap)
                    {
                        writer.Write(index);
                        writer.Write((byte)((assign ? 1 : 0) | (setCap ? 2 : 0)));
                        if (setCap) writer.Write(Math.Min(1, f));
                    }
                    if (fraction > 0)
                    {
                        double costs = (wages + inputs) * fraction;
                        need[key] += setCap ? costs / Math.Max(run, .01) : Math.Max(0, costs - revenue * fraction);
                    }
                    if (treasury && fraction > 0 && b.Line <= Health && f > 1)
                        bonuses.Add((index, b.Line, (f - 1) * wages));
                }
                int staff = Int();
                if (staff == 0) continue;
                double wage = Num();
                for (int i = 0; i < staff; i++)
                {
                    int p = Int();
                    double paid = wage * Num(), employed = Num();
                    if (floor[s] > 0 && paid < floor[s])
                        relief[s * professions + p] += (floor[s] - paid) * employed;
                }
            }
            writer.Write(-1);
            for (int s = 0; s < states; s++)
                for (int p = 0; p < professions; p++)
                    need[owner[s] * Lines + Relief] += relief[s * professions + p];
            input.Position = projects;
            for (int i = 0; i < projectsCount; i++)
            {
                int n = Int(), line = reader.ReadBoolean() ? StateWorks : Works;
                need[n * Lines + line] += Num() / Math.Max(1, Num());
            }
            for (int n = 0; n < nations; n++)
            {
                writer.Write(Math.Min(1, levels[n * Lines + Education]));
                for (int l = 0; l < Lines; l++) writer.Write(need[n * Lines + l]);
            }
            // The runtime pays in this order so the household ledger observes
            // building bonuses before any profession's relief top-up.
            foreach (var bonus in bonuses)
            {
                writer.Write(bonus.building);
                writer.Write((byte)bonus.line);
                writer.Write(bonus.amount);
            }
            writer.Write(-1);
            for (int s = 0; s < states; s++)
            {
                double level = levels[owner[s] * Lines + Relief];
                if (level > 0) for (int p = 0; p < professions; p++)
                {
                    double amount = level * relief[s * professions + p];
                    if (!(amount > 0)) continue;
                    writer.Write(p);
                    writer.Write(amount);
                }
                writer.Write(-1);
            }
            return new JObject { ["data"] = Convert.ToBase64String(output.GetBuffer(), 0, (int)output.Length) };
        }
    }
}
