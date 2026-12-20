using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Stage 2i. Private means are calculated after payroll, before the
    // servant adjustment, so its cap sees this week's laborer wage.
    public static class LabourWages
    {
        const double Rise = .25, Sticky = .99, ServantCap = 1.5, WageNote = .05;

        public static double TargetWage(double wage, double demand, double workers)
        {
            if (demand > 0 && workers > 0)
                return Math.Min(2 * wage, Math.Max(.5 * wage,
                    wage * (1 + .5 * (demand - workers) / Math.Min(demand, workers))));
            if (demand <= 0 && workers > 0) return .5 * wage;
            if (workers <= 0 && demand > 0) return 2 * wage;
            return wage;
        }

        struct ServantMarket
        {
            public double Wage, Month, Noted, Demand, CapWage, Workers;
        }

        public static JObject Derive(JObject packet)
        {
            int states = (int)packet["nS"], professions = (int)packet["nP"];
            int servant = (int)packet["sv"], cap = (int)packet["svCap"];
            int hands = (int)packet["ha"], cottager = (int)packet["co"], generic = (int)packet["generic"];
            int population = (int)packet["population"];
            using var input = new BinaryReader(new MemoryStream(Convert.FromBase64String((string)packet["data"])));
            double pw = 0, participation = 0, householdSize = 0;
            if (servant >= 0)
            {
                pw = input.ReadDouble();
                participation = input.ReadDouble();
                householdSize = input.ReadDouble();
            }
            var seeks = new bool[professions];
            var ladder = new double[professions];
            for (int p = 0; p < professions; p++)
            {
                seeks[p] = input.ReadBoolean();
                ladder[p] = input.ReadDouble();
            }
            var service = new ServantMarket[servant < 0 ? 0 : states];
            for (int s = 0; s < service.Length; s++)
            {
                ref var m = ref service[s];
                m.Wage = input.ReadDouble();
                m.Month = input.ReadDouble();
                m.Noted = input.ReadDouble();
                m.Demand = input.ReadDouble();
                if (cap >= 0) m.CapWage = input.ReadDouble();
                double heads = input.ReadDouble();
                if (population == 1) m.Workers = heads * pw;
                else if (population == 2)
                {
                    double young = input.ReadDouble(), adults = input.ReadDouble(), old = input.ReadDouble();
                    m.Workers = young + adults + old > 0 ? heads * adults * pw : heads * participation / householdSize;
                }
                else m.Workers = heads * participation / householdSize;
            }

            var pay = new double[checked(states * professions)];
            var staff = new double[pay.Length];
            while (input.BaseStream.Position < input.BaseStream.Length)
            {
                int offset = input.ReadInt32() * professions;
                double wage = input.ReadDouble();
                bool owned = input.ReadBoolean();
                int lines = input.ReadUInt16();
                for (int i = 0; i < lines; i++)
                {
                    int q = input.ReadInt16();
                    if (q < 0) q = generic;
                    int p = owned && q == hands ? cottager : q;
                    double employed = input.ReadDouble();
                    if (!(employed > 0) || !seeks[p] || p == servant) continue;
                    pay[offset + p] += employed * wage * ladder[q];
                    staff[offset + p] += employed;
                }
            }

            // Sparse private updates leave empty professions and plot values untouched.
            using var bytes = new MemoryStream();
            using var output = new BinaryWriter(bytes);
            output.Write(0);
            int count = 0;
            for (int g = 0; g < pay.Length; g++)
            {
                if (!(staff[g] > 0)) continue;
                pay[g] /= staff[g];
                output.Write(g);
                output.Write(pay[g]);
                count++;
            }
            for (int s = 0; s < service.Length; s++)
            {
                ref var m = ref service[s];
                double target = TargetWage(m.Wage, m.Demand, m.Workers);
                double next = target > m.Wage ? m.Wage + Rise * (target - m.Wage) :
                    target < m.Wage ? target : m.Wage;
                if (cap >= 0)
                {
                    int g = s * professions + cap;
                    double reference = staff[g] > 0 ? pay[g] : m.CapWage;
                    if (reference > 0) next = Math.Min(next, Math.Max(ServantCap * reference, m.Wage));
                }
                next = Math.Max(next, Sticky * m.Month);
                bool note = m.Noted > 0 ? Math.Abs(next / m.Noted - 1) >= WageNote : next > 0;
                output.Write(next);
                output.Write((sbyte)(!note ? 0 : next >= m.Noted ? 1 : -1));
                if (!note) continue;
                output.Write(m.Demand);
                output.Write(m.Workers);
            }
            bytes.Position = 0;
            output.Write(count);
            return new JObject { ["data"] = Convert.ToBase64String(bytes.GetBuffer(), 0, (int)bytes.Length) };
        }
    }
}
