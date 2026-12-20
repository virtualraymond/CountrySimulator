using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class BlocMonth
    {
        static double Clamp(double x, double lo, double hi) => x < lo ? lo : x > hi ? hi : x;

        internal sealed class Inputs
        {
            public int[] Owner;
            public double[] Population,Made;
            public Func<int,(double Gold,double Laws,int Rank)> Country;
            public Func<int,(double Cohesion,double Mandates,double Progress,double Bonus,int Capital)> Details;
            public Func<int,int,double> Band;
            public Func<int,int,(double Leverage,double Relation,double Dependency,bool Border,bool Agreement)> Ties;
            public readonly List<Bloc> Results=new List<Bloc>();
        }

        internal sealed class Bloc
        {
            public int Index, Leader;
            public readonly List<int> Members = new List<int>();
            public double Cohesion, Output, Progress, Mandates, MandateFactor;
            public double[] Leverage, Generation;
            public bool Active => Members.Count >= 2;

            public void Observe(BinaryReader input, Inputs live, int weeks, bool[] organized, double[] gdp, double total,
                int[] top, double[] sum)
            {
                int n = organized.Length;
                int cap=-1;
                double depBonus;
                if(live==null)
                {
                    Cohesion=input.ReadDouble(); Mandates=input.ReadDouble();
                    Progress=input.ReadDouble(); depBonus=input.ReadDouble();
                }
                else (Cohesion,Mandates,Progress,depBonus,cap)=live.Details(Index);
                int shortages=0, leaders=0;
                for(int g=0;g<top.Length;g++)
                {
                    int producer=top[g];
                    if((live==null?input.ReadDouble():live.Band(cap,g))==1) shortages++;
                    if (producer >= 0 && Members.Contains(producer)) leaders++;
                }
                foreach (int m in Members) Output += gdp[m];
                double worstRel = 0, worstDep = double.PositiveInfinity;
                Leverage = new double[n];
                Generation = new double[n];
                for (int t = 0; t < n; t++)
                {
                    double rel,dep;
                    bool border,agreement;
                    if(live==null)
                    {
                        Leverage[t]=input.ReadDouble();
                        rel=input.ReadDouble(); dep=input.ReadDouble();
                        border=input.ReadDouble()!=0; agreement=input.ReadDouble()>=1;
                    }
                    else (Leverage[t],rel,dep,border,agreement)=live.Ties(Leader,t);
                    if (t == Leader || !organized[t]) continue;
                    bool member = Members.Contains(t);
                    if (member)
                    {
                        worstRel = Math.Min(worstRel, rel);
                        worstDep = Math.Min(worstDep, dep);
                    }
                    Generation[t] = 100 + (member ? 300 : 0) + 200 * dep * (1 + depBonus)
                        + (border ? 150 : 0) + (agreement ? 300 : 0);
                }
                if (double.IsPositiveInfinity(worstDep)) worstDep = 3.5;
                double share = total > 0 ? Output / total : 0;
                double target = Clamp(15 - 5 * shortages + 3 * leaders + 50 * share + worstRel
                    + 50 * (worstDep - 3.5) / 5 - Members.Count, 0, 100);
                Cohesion = Clamp(Cohesion + Clamp(target - Cohesion, -weeks, weeks), 0, 100);
                double leverageFactor = 1 + (Cohesion >= 80 ? .2 : Cohesion >= 60 ? .1 : Cohesion >= 40 ? 0 : Cohesion >= 20 ? -.2 : -.5);
                MandateFactor = 1 + (Cohesion >= 80 ? .25 : Cohesion >= 60 ? .1 : Cohesion >= 40 ? -.1 : Cohesion >= 20 ? -.3 : -.6);
                for (int t = 0; t < n; t++)
                {
                    Generation[t] *= leverageFactor;
                    sum[t] += Generation[t];
                }
            }

            public void Advance(BinaryWriter output, List<Bloc> blocs, int[] ranks, double[] resistance, double[] sum, int weeks)
            {
                output?.Write(Cohesion);
                if (Active && Mandates < 3)
                {
                    int rank = 1;
                    foreach (var other in blocs) if (other != this && other.Active && other.Output > Output) rank++;
                    int raw = Math.Max(1, 6 - rank);
                    foreach (int m in Members)
                        if (m != Leader) raw += ranks[m] == 7 ? 10 : ranks[m] == 6 ? 5 : ranks[m] == 4 ? 2 : 0;
                    Progress += weeks * (raw * MandateFactor);
                    while (Progress >= 2000 && Mandates < 3) { Progress -= 2000; Mandates++; }
                    if (Mandates >= 3) Progress = 0;
                    output?.Write(Mandates);
                    output?.Write(Progress);
                }
                for (int t = 0; t < Leverage.Length; t++)
                {
                    double target = Generation[t] == 0 ? 0 : 1000 * Generation[t] / (resistance[t] + sum[t]);
                    double value = Leverage[t];
                    for (int k = 0; k < weeks; k++)
                    {
                        double gap = target - value, step = Math.Max(1, Math.Abs(gap) * .02);
                        value = Math.Abs(gap) <= step ? target : value + Math.Sign(gap) * step;
                    }
                    Leverage[t]=t==Leader?0.0:value;
                    output?.Write(Leverage[t]);
                }
            }
        }

        public static JObject Run(JObject packet) => Run(packet,null);

        internal static JObject Run(JObject packet,Inputs live)
        {
            int n = (int)packet["N"], states = (int)packet["S"], goods = (int)packet["G"], weeks = (int)packet["weeks"];
            var organized = packet["organized"].ToObject<bool[]>();
            bool Active(int i) => i >= 0 && i < n && organized[i];
            var union = new int[n];
            for (int i = 0; i < n; i++) union[i] = -1;
            var blocs = new List<Bloc>();
            int index = 0;
            foreach (var row in packet["blocs"])
            {
                var b = new Bloc { Index = index++, Leader = (int)row["leader"] };
                if (!Active(b.Leader)) continue;
                foreach (int member in row["members"].Values<int>()) if (Active(member)) b.Members.Add(member);
                if (b.Active) foreach (int m in b.Members) union[m] = b.Leader;
                blocs.Add(b);
            }
            var rows = new JArray();
            var result = new JObject { ["blocs"] = rows, ["union"] = new JArray(union), ["data"] = "" };
            if (blocs.Count == 0) return result;
            using var input = live!=null?null:new BinaryReader(new MemoryStream((byte[])packet["data"], false));
            var owner = live?.Owner ?? new int[states];
            var population = new double[n];
            var made = new double[n * goods];
            if(live==null) for (int s = 0; s < states; s++) owner[s] = (int)input.ReadDouble();
            for (int s = 0; s < states; s++)
            {
                double pop = live?.Population[s] ?? input.ReadDouble();
                if (owner[s] >= 0) population[owner[s]] += pop;
            }
            for (int s = 0; s < states; s++)
                for (int g = 0; g < goods; g++)
                {
                    double quantity = live?.Made[s*goods+g] ?? input.ReadDouble();
                    if (owner[s] >= 0) made[owner[s] * goods + g] += quantity;
                }
            var gdp = new double[n];
            var resistance = new double[n];
            var ranks = new int[n];
            double total = 0;
            for (int i = 0; i < n; i++)
            {
                double laws;
                if(live==null)
                {
                    gdp[i]=input.ReadDouble(); laws=input.ReadDouble(); ranks[i]=(int)input.ReadDouble();
                }
                else (gdp[i],laws,ranks[i])=live.Country(i);
                if (!organized[i]) continue;
                total += gdp[i];
                resistance[i] = (25 + 25 * Math.Min(100, population[i] * 1000 / 1e6)) * Math.Max(0, 1 + laws);
            }
            var top = new int[goods];
            for (int g = 0; g < goods; g++)
            {
                top[g] = -1;
                double best = 0;
                for (int i = 0; i < n; i++)
                    if (organized[i] && made[i * goods + g] > best)
                    { top[g] = i; best = made[i * goods + g]; }
            }
            var sum = new double[n];
            foreach (var b in blocs)
            {
                b.Observe(input, live, weeks, organized, gdp, total, top, sum);
                rows.Add(new JObject { ["index"] = b.Index, ["members"] = new JArray(b.Members),
                    ["advance"] = b.Active && b.Mandates < 3 });
            }
            if(live!=null)
            {
                foreach(var b in blocs) b.Advance(null,blocs,ranks,resistance,sum,weeks);
                live.Results.AddRange(blocs);
                return result;
            }
            if (input.BaseStream.Position != input.BaseStream.Length) throw new InvalidDataException("Bloc month input size mismatch");
            using var bytes = new MemoryStream();
            using var writer = new BinaryWriter(bytes);
            foreach (var b in blocs) b.Advance(writer, blocs, ranks, resistance, sum, weeks);
            result["data"] = bytes.ToArray();
            return result;
        }
    }
}
