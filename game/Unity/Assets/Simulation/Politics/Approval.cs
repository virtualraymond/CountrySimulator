using System.Collections.Generic;
using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class Approval
    {
        const int Groups = 8, Parts = 10, Laws = 21, Mill = 0, Squires = 1, Leagues = 3, Grange = 4;
        const int Panic = 3, Depression = 4;
        static double Clamp(double x, double low, double high) => x < low ? low : x > high ? high : x;
        static double[] Unpack(JToken token)
        {
            if (token == null || token.Type == JTokenType.Null) return null;
            var bytes = (byte[])token;
            var a = new double[bytes.Length / 8];
            Buffer.BlockCopy(bytes, 0, a, 0, bytes.Length);
            return a;
        }

        static double Profit(double[] ring, int n, int months)
        {
            if (months < 24) return 0;
            double recent = 0, previous = 0;
            for (int k = 0; k < 24; k++)
            {
                double value = ring[n * 24 + (months - 1 - k + 2400) % 24];
                if (k < 12) recent += value; else previous += value;
            }
            if (!(previous > 0)) return 0;
            return recent < .8 * previous ? -2 : recent > 1.2 * previous ? 1 : 0;
        }

        static void Mood(double[] parts, double approval, double old, double clout, byte[] changes, int offset)
        {
            int mood = approval <= -10 ? -2 : approval <= -5 ? -1 : approval >= 5 ? 1 : 0;
            changes[offset] = unchecked((byte)mood);
            if (old == mood) return;
            if (mood == -2 && clout >= .15) changes[offset + 1] = 1;
            // A stable top three preserves the source ordering for equal magnitudes.
            int start = offset + 2;
            for (byte i = 0; i < Parts; i++)
            {
                int pos = Math.Min(3, (int)i);
                while (pos > 0 && Math.Abs(parts[i]) > Math.Abs(parts[changes[start + pos - 1]]))
                {
                    if (pos < 3) changes[start + pos] = changes[start + pos - 1];
                    pos--;
                }
                if (pos < 3) changes[start + pos] = i;
            }
        }

        internal sealed class Inputs
        {
            internal int N,S,P,Week,Months,GrainPos,LawCount,Tariff,Spending;
            internal double[] owner,heads,lsr,jobless,bread,grain,profit,weight,local,rad,loy;
            internal double[] law,leader,opposition,cabinet,rank,mood,clout,fix,ended,phaseEnd,phase;
            internal double[] lent,debt,output,union,rate,spend,works;
            internal sbyte[] Calc;
            internal double[] Stance,Budget;
            internal double[][] Tax,Phases;
            internal int[][][] Shifts;
            internal (int Nation,int Group,int Step,int Until,double Add)[] Mods;
            internal (int Nation,int Group,int Until,double Value)[] Memory;

            internal static double[][] Grid(JToken rows) => rows.Select(row=>row.Values<double>().ToArray()).ToArray();
            internal void Events(JToken mods,JToken memory)
            {
                Mods=mods.Select(m=>((int)m["nation"],(int)m["group"],(int)m["step"],(int)m["until"],(double)m["add"])).ToArray();
                Memory=memory.Select(m=>((int)m["nation"],(int)m["group"],(int)m["until"],(double)m["value"])).ToArray();
            }
        }

        // Packet compatibility for standalone checks.
        public static JObject Run(JObject packet)
        {
            var bytes=(byte[])packet["calc"];
            var input=new Inputs {
                N=(int)packet["N"],S=(int)packet["S"],P=(int)packet["P"],Week=(int)packet["week"],
                Months=(int)packet["months"],GrainPos=(int)packet["grainPos"],LawCount=(int)packet["nL"],
                Tariff=(int)packet["tariff"],Spending=(int)packet["spending"],Calc=new sbyte[bytes.Length],
                Stance=packet["stance"].Values<double>().ToArray(),Budget=packet["budget"].Values<double>().ToArray(),
                Tax=Inputs.Grid(packet["tax"]),Phases=Inputs.Grid(packet["phases"]),
                Shifts=packet["shifts"].Select(group=>group.Select(list=>list.Values<int>().ToArray()).ToArray()).ToArray(),
                owner=Unpack(packet["owner"]),
                heads=Unpack(packet["heads"]),
                lsr=Unpack(packet["lsr"]),
                jobless=Unpack(packet["jobless"]),
                bread=Unpack(packet["bread"]),
                grain=Unpack(packet["grain"]),
                profit=Unpack(packet["profit"]),
                weight=Unpack(packet["weight"]),
                local=Unpack(packet["local"]),
                rad=Unpack(packet["rad"]),
                loy=Unpack(packet["loy"]),
                law=Unpack(packet["law"]),
                leader=Unpack(packet["leader"]),
                opposition=Unpack(packet["opposition"]),
                cabinet=Unpack(packet["cabinet"]),
                rank=Unpack(packet["rank"]),
                mood=Unpack(packet["mood"]),
                clout=Unpack(packet["clout"]),
                fix=Unpack(packet["fix"]),
                ended=Unpack(packet["ended"]),
                phaseEnd=Unpack(packet["phaseEnd"]),
                phase=Unpack(packet["phase"]),
                lent=Unpack(packet["lent"]),
                debt=Unpack(packet["debt"]),
                output=Unpack(packet["output"]),
                union=Unpack(packet["union"]),
                rate=Unpack(packet["rate"]),
                spend=Unpack(packet["spend"]),
                works=Unpack(packet["works"]),
            };
            Buffer.BlockCopy(bytes,0,input.Calc,0,bytes.Length);
            input.Events(packet["stanceMods"],packet["memory"]);
            var (values,changes)=Calculate(input);
            var data = new byte[values.Length * 8];
            Buffer.BlockCopy(values, 0, data, 0, data.Length);
            return new JObject { ["data"] = data, ["changes"] = changes };
        }

        internal static (double[] Values,byte[] Changes) Calculate(Inputs input)
        {
            int N=input.N,S=input.S,P=input.P;
            int week=input.Week,months=input.Months,grainPos=input.GrainPos;
            Dictionary<(int,int,int),List<double>> mods=null;
            Dictionary<(int,int),double> memories=null;
            foreach(var mod in input.Mods) if(mod.Until>week)
            {
                mods??=new Dictionary<(int,int,int),List<double>>();
                var key=(mod.Nation,mod.Group,mod.Step);
                if(!mods.TryGetValue(key,out var list)) mods[key]=list=new List<double>();
                list.Add(mod.Add);
            }
            foreach(var item in input.Memory) if(item.Until>week)
            {
                memories??=new Dictionary<(int,int),double>();
                var key=(item.Nation,item.Group);
                memories.TryGetValue(key,out double previous);
                memories[key]=previous+item.Value;
            }
            double[] owner = input.owner, heads = input.heads, lsr = input.lsr, jobless = input.jobless,
                bread = input.bread, grain = input.grain, profit = input.profit, weight = input.weight,
                local = input.local, rad = input.rad, loy = input.loy;
            var real = new double[N * P];
            var people = new double[N * P];
            var population = new double[N];
            var unemployed = new double[N];
            var grain12 = new double[N];
            var grain60 = new double[N];
            var hunger = new bool[N];
            var strength = new double[N * Groups];
            var difference = new double[N * Groups];
            // Interleave independent nations and groups without changing addition order.
            for (int s = 0; s < S; s++)
            {
                int n = (int)owner[s];
                if (n < 0 || n >= N) continue;
                double h = 0;
                if ((bread?[s] ?? 0) != 0) hunger[n] = true;
                for (int p = 0; p < P; p++)
                {
                    int i = s * P + p;
                    h += heads[i];
                    if (weight != null)
                    {
                        real[n * P + p] += heads[i] * lsr[i];
                        people[n * P + p] += heads[i];
                    }
                    if (local != null)
                        for (int g = 0; g < Groups; g++)
                        {
                            double x = local[i * Groups + g];
                            if (!(x > 0)) continue;
                            strength[n * Groups + g] += x;
                            difference[n * Groups + g] += x * (loy[i] - rad[i]);
                        }
                }
                population[n] += h;
                unemployed[n] += jobless[s] * h;
                double m12 = 0, m60 = 0;
                for (int k = 0; k < 60; k++)
                {
                    double v = grain[s * 60 + (grainPos - 1 - k + 600) % 60];
                    m60 += v;
                    if (k < 12) m12 += v;
                }
                if (h == 0) h = 1;
                grain12[n] += h * m12 / 12;
                grain60[n] += h * m60 / 60;
            }

            double[] law = input.law, leader = input.leader, opposition = input.opposition,
                cabinet = input.cabinet, rank = input.rank, mood = input.mood, clout = input.clout,
                fix = input.fix, ended = input.ended, phaseEnd = input.phaseEnd, phase = input.phase,
                lent = input.lent, debt = input.debt, output = input.output, union = input.union,
                rate = input.rate, spend = input.spend, works = input.works;
            int nL=input.LawCount, tariff=input.Tariff, spending=input.Spending;
            var calc=input.Calc;
            var shifts=input.Shifts;
            var phases=input.Phases;
            double[] units = { .75, .55, .10, .10, .10 };
            var parts = new double[Parts];
            var values = new double[N * Groups * (Parts + 1)];
            var changes = new byte[N * Groups * 5];
            for (int n = 0; n < N; n++)
            {
                double j = population[n] > 0 ? unemployed[n] / population[n] : 0;
                double ratio = grain60[n] > 0 ? grain12[n] / grain60[n] : 1;
                int current = (int)(phase?[n] ?? -1);
                bool slump = j >= .055 || current == Depression;
                bool orbit = union[n] >= 0 && union[n] != n;
                for (int g = 0; g < Groups; g++)
                {
                    int k = n * Groups + g;
                    double sum = 0;
                    for (int lg = 0; lg < Laws; lg++)
                    {
                        int row = (int)law[n * Laws + lg];
                        if (row < 0) continue;
                        int c = unchecked((sbyte)calc[k * nL + row]);
                        double stance = c == 127 ? (double)input.Stance[row * Groups + g] : c;
                        if (leader[k] != 255)
                            foreach (var shift in shifts[g][(int)leader[k]]) if ((int)shift == row) stance++;
                        if(mods!=null&&mods.TryGetValue((n,g,row),out var additions))
                            foreach(double add in additions) stance+=add;
                        if (current == Depression && g == Mill && (row == tariff || row == spending)) stance++;
                        sum += Clamp(stance, -2, 2);
                    }
                    parts[0] = Clamp(2 * sum / 2, -5, 5);
                    parts[1] = ((int)cabinet[n] & (1 << g)) != 0 ? 0 : opposition[n] - (rank[k] == 2 ? 1 : 0);
                    double tax = 0;
                    for (int t = 0; t < 5; t++)
                        tax += Clamp((double)input.Tax[t][g] * rate[n * 5 + t] / units[t], -2, 2);
                    parts[2] = tax;
                    parts[3] = (double)input.Budget[g] * Clamp((spend[n] - 1) / .25, -2, 2);
                    double program = 0;
                    if (works[n] != 0 && slump)
                        program += g == Leagues ? 2 : g == Grange ? 1 : g == Squires && rate[n * 5 + 1] > 0 ? -1 : 0;
                    if ((g == Mill || g == Squires) && (output?[n] ?? 0) > 0)
                        program -= Clamp(((debt?[n] ?? 0) / output[n] - .5) / .1, 0, 3);
                    parts[4] = program;
                    double rwS = 0, rwW = 0;
                    if (weight != null)
                        for (int p = 0; p < P; p++)
                        {
                            int i = n * P + p;
                            double wt = weight[i * Groups + g];
                            if (!(wt > 0 && people[i] > 0)) continue;
                            rwS += wt * (real[i] / people[i] - 1);
                            rwW += wt;
                        }
                    double condition = Clamp(20 * (rwW > 0 ? rwS / rwW : 0), -3, 2);
                    if (g == Leagues) condition -= Clamp((j - .06) * 50, 0, 3);
                    if (g == Squires) condition += ratio < .7 ? -3 : ratio > 1.3 ? 2 : 0;
                    if (g == Grange && ratio < .8) condition -= 2;
                    if (g == Leagues && hunger[n]) condition -= 2;
                    if (g == Mill) condition += Profit(profit, n, months);
                    parts[5] = condition;
                    double PhaseValue(int f) => f == Panic && g == Mill && (lent?[n] ?? 0) > 0 ? -1 :
                        f >= 0 && f < phases.Length ? (double)phases[f][g] : 0;
                    double ph = PhaseValue(current);
                    if (ended[n] >= 0 && ended[n] != current)
                    {
                        double fade = 1 - (week - phaseEnd[n]) / 26;
                        if (fade > 0) ph += PhaseValue((int)ended[n]) * fade;
                    }
                    parts[6] = ph;
                    double memory=0;
                    memories?.TryGetValue((n,g),out memory);
                    parts[7] = memory;
                    parts[8] = orbit && (g == Squires || g == Leagues || g == Grange) ? -2 : 0;
                    parts[9] = strength[k] > 0 ? 15 * difference[k] / strength[k] : 0;
                    double a = 0;
                    for (int i = 0; i < Parts; i++) a += parts[i];
                    a = fix != null && !double.IsNaN(fix[k]) ? fix[k] : Clamp(a, -20, 20);
                    Array.Copy(parts, 0, values, k * (Parts + 1), Parts);
                    values[k * (Parts + 1) + Parts] = a;
                    Mood(parts, a, mood[k], clout[k], changes, k * 5);
                }
            }
            return (values,changes);
        }
    }
}
