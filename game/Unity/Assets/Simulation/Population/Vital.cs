using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Natural change uses the post-disease population. Newborns join the
    // destination profession after this month's ageing has been applied.
    public static class Vital
    {
        const double MaxBirth = .0045, MinBirth = .0006;
        const double MortAt15 = (5 * ((MinBirth - MaxBirth) / 15) + MaxBirth) * .35;
        static readonly double[] AgeMortality = { 1.5, .4, 3.1 };

        public static double BirthRate(double sol)
        {
            if (sol < 10) return MaxBirth;
            return sol < 25 ? MaxBirth + (sol - 10) * (MinBirth - MaxBirth) / 15 : MinBirth;
        }

        public static double Mortality(double sol)
        {
            if (sol < 5) return .0055 + sol * (MaxBirth - .0055) / 5;
            if (sol < 15) return MaxBirth + (sol - 5) * (MortAt15 - MaxBirth) / 10;
            if (sol < 25) return MortAt15 + (sol - 15) * (.00045 - MortAt15) / 10;
            return .00045;
        }

        static (double births, double deaths) Hunger(double food)
        {
            if (double.IsNaN(food) || double.IsInfinity(food) || food >= .4) return (1, 1);
            double severity = Math.Max(0, Math.Min(1, (.4 - food) / .4));
            return food < .2 ? (1 - .9 * severity, 1 + severity) : (1 - .7 * severity, 1 + .6 * severity);
        }

        internal struct State
        {
            public double Land, City, Servants, Slums, Police, Principle, Food, Health, Wealth, Conditions;
            public double Born, Died;
        }

        internal struct Group
        {
            public double Lit, Slum, Food, Sol, Risk, DeathRate, Survivors, Born;
        }

        public static JObject Run(JObject packet)
        {
            int ns = (int)packet["states"];
            var pw = packet["pw"].ToObject<double[]>();
            var city = packet["city"].ToObject<int[]>();
            var birthFactor = packet["births"].ToObject<double[]>();
            var destination = packet["to"].ToObject<int[]>();
            int np = pw.Length;
            var states = new State[ns];
            var groups = new Group[ns * np];
            var ages = new double[ns * np * 3];
            using var input = new BinaryReader(new MemoryStream((byte[])packet["data"]));
            double Read() => input.ReadDouble();
            double k = Read() / 12;
            for (int s = 0; s < ns; s++)
            {
                states[s] = new State {
                    Land = Read(), City = Read(), Servants = Read(), Slums = Read() == 1 ? .1 : .2,
                    Police = Read() * Read(), Principle = Read(), Food = Read(),
                    Health = Read(), Wealth = Read(), Conditions = Read(), Born = Read(), Died = Read()
                };
                for (int g = s * np; g < (s + 1) * np; g++)
                {
                    int o = 3 * g;
                    ages[o] = Read(); ages[o + 1] = Read(); ages[o + 2] = Read();
                    groups[g] = new Group { Lit = Read(), Slum = Read(), Food = Read(), Sol = Read() };
                }
            }
            while (input.BaseStream.Position < input.BaseStream.Length)
            {
                int g = input.ReadInt32();
                double extra = Read() + states[g / np].Conditions * Read(), employed = Read();
                if (extra > 0) groups[g].Risk += extra * employed;
            }
            using var stream = new MemoryStream(ns * (6 * np + 2) * 8);
            using var writer = new BinaryWriter(stream);
            Calculate(states,groups,ages,k,pw,city,birthFactor,destination);
            for(int s=0;s<ns;s++)
            {
                for(int g=s*np;g<(s+1)*np;g++)
                {
                    writer.Write(groups[g].DeathRate);
                    writer.Write(groups[g].Survivors);
                }
                writer.Write(states[s].Born);
                writer.Write(states[s].Died);
                for(int g=s*np;g<(s+1)*np;g++)
                {
                    writer.Write(groups[g].Born);
                    for(int j=0;j<3;j++)writer.Write(ages[g*3+j]);
                }
            }
            return new JObject { ["data"] = stream.ToArray() };
        }

        internal static void Calculate(State[] states,Group[] groups,double[] ages,double k,double[] pw,
            int[] city,double[] birthFactor,int[] destination)
        {
            int np=pw.Length,ns=states.Length;
            var born = new double[np];
            var removed = new double[3];
            for (int s = 0; s < ns; s++)
            {
                var a = states[s];
                double workers = 0;
                for (int p = 0; p < np; p++) workers += ages[(s * np + p) * 3 + 1] * pw[p];
                double frontier = 1 + .10 * (a.Land > 0 ? workers > 0 ? Math.Min(1, a.Land / (.1 * workers)) : 1 : 0);
                Array.Clear(born, 0, born.Length);
                for (int p = 0; p < np; p++)
                {
                    int g = s * np + p, o = g * 3;
                    var b = groups[g];
                    double size = ages[o] + ages[o + 1] + ages[o + 2];
                    if (!(size > 0)) { groups[g].DeathRate=0; groups[g].Survivors=size; continue; }
                    var hunger = Hunger(b.Food + a.Food);
                    double birth = BirthRate(b.Sol) * 12000 * hunger.births * (1 - .25 * b.Lit) *
                        (1 - .15 * a.City) * frontier * birthFactor[p];
                    double births = birth / 1000 * size * k;
                    double urban = city[p] == 1 ? 1.25 * (1 + a.Slums * (b.Slum / size)) :
                        city[p] == 2 ? a.Servants * 1.25 + (1 - a.Servants) : 1;
                    double risk = b.Risk > 0 && ages[o + 1] > 0 ? Math.Min(1, b.Risk / ages[o + 1]) : 0;
                    double modifier = Math.Max(0, 1 + a.Principle + a.Police + (a.Health + a.Wealth * b.Sol));
                    double rate = Mortality(b.Sol) * 12000 * hunger.deaths * urban * (1 + risk) * modifier;
                    double deaths = 0;
                    for (int i = 0; i < 3; i++)
                    {
                        removed[i] = AgeMortality[i] * rate / 1000 * ages[o + i] * k;
                        deaths += removed[i];
                    }
                    double low = -.04 * size * k, high = .03 * size * k;
                    if (births - deaths < low && deaths > 0)
                    {
                        double scale = (births - low) / deaths;
                        for (int i = 0; i < 3; i++) removed[i] *= scale;
                        deaths = births - low;
                    }
                    else if (births - deaths > high) births = deaths + high;
                    for (int i = 0; i < 3; i++) ages[o + i] = Math.Max(0, ages[o + i] - removed[i]);
                    groups[g].DeathRate=rate;
                    groups[g].Survivors=ages[o]+ages[o+1]+ages[o+2];
                    born[destination[p]] += births;
                    a.Born += births;
                    a.Died += deaths;
                }
                states[s]=a;
                for (int p = 0; p < np; p++)
                {
                    int o = (s * np + p) * 3;
                    double up1 = .049 * ages[o] * k, up2 = .013 * ages[o + 1] * k;
                    groups[s*np+p].Born=born[p];
                    ages[o]+=born[p]-up1;
                    ages[o+1]+=up1-up2;
                    ages[o+2]+=up2;
                }
            }
        }
    }
}
