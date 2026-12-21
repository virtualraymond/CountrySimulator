using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class WeeklyProgress
    {
        // Owned by one campaign. Never return these arrays from Pack.
        internal sealed class Workspace
        {
            internal (int Nation,bool Public,double Value,double Wage)[] Rows;
            internal double[] Population,Workers,Jobless,Hungry,Literacy,Weight,Fallback,Turmoil,Wages,Income,Prices,ValueAdded;
            internal int[] Danger,States;
            internal static T[] Clear<T>(ref T[] values,int length)
            {
                if(values==null || values.Length!=length)values=new T[length];
                else Array.Clear(values,0,length);
                return values;
            }
        }
        internal sealed class Columns
        {
            internal int[] Owners,Previous;
            internal Array Famine;
            internal JArray History;
            readonly byte[] data;
            readonly System.Collections.Generic.List<double[]> inputs;
            readonly Action<double[],double[]> accounts;
            internal double[][] Output { get; private set; }
            internal readonly Workspace Scratch;
            internal Columns(Action<double[],double[]> accounts,Workspace scratch)
            {
                inputs=new System.Collections.Generic.List<double[]>(36);
                this.accounts=accounts;
                Scratch=scratch;
            }
            internal void Add(Array values)
            {
                if(values==null || values.Length==0)return;
                if(values is double[] doubles){inputs.Add(doubles);return;}
                var row=new double[values.Length];
                for(int i=0;i<row.Length;i++)row[i]=NativeWorld.NumberAt(values,i);
                inputs.Add(row);
            }
            int offset;
            public Columns(byte[] bytes) { data = bytes; Scratch=new Workspace(); }
            public double[] Read(int count)
            {
                if(inputs!=null)
                {
                    if(count==0)return Array.Empty<double>();
                    var row=inputs[offset++];
                    if(row.Length!=count)throw new InvalidDataException("Invalid progress column length");
                    return row;
                }
                var values = new double[count];
                Buffer.BlockCopy(data, offset, values, 0, count * 8);
                offset += count * 8;
                return values;
            }
            public void Accounts(double[] income, double[] wages = null)
            {
                if(accounts!=null)
                {
                    if(offset!=inputs.Count)throw new InvalidDataException("Extra progress columns");
                    accounts(income,wages);
                    return;
                }
                // Public buildings encode the bitwise complement of their nation.
                if ((data.Length - offset) % 32 != 0) throw new InvalidDataException("Invalid progress accounts");
                while (offset < data.Length)
                {
                    int n = (int)BitConverter.ToDouble(data, offset);
                    double wage = BitConverter.ToDouble(data, offset + 8);
                    if (n < 0) income[~n] += wage;
                    else
                    {
                        if (wages != null) wages[n] += wage;
                        income[n] += BitConverter.ToDouble(data, offset + 16) - BitConverter.ToDouble(data, offset + 24);
                    }
                    offset += 32;
                }
            }
            public byte[] Pack(params double[][] columns)
            {
                if(inputs!=null){Output=columns;return null;}
                int bytes = 0;
                foreach (var column in columns) bytes += column.Length * 8;
                var data = new byte[bytes];
                int pos = 0;
                foreach (var column in columns)
                {
                    Buffer.BlockCopy(column, 0, data, pos, column.Length * 8);
                    pos += column.Length * 8;
                }
                return data;
            }
        }

        static bool Counts(JToken entry) => (string)entry["kind"] == "partial" || (string)entry["kind"] == "full";

        // NativeCurrency appends immutable records. A loaded or replaced list starts a new prefix.
        sealed class Prefix
        {
            int length,week;
            JToken last;
            bool ordered=true;
            internal bool Ordered(JArray list)
            {
                if(length>list.Count || (length>0 && !ReferenceEquals(last,list[length-1])))
                {
                    length=0;
                    ordered=true;
                }
                while(length<list.Count)
                {
                    last=list[length];
                    int next=(int)last["week"];
                    if(length>0 && next<week)ordered=false;
                    week=next;
                    length++;
                }
                return ordered;
            }
        }
        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<JArray,Prefix> Prefixes=
            new System.Runtime.CompilerServices.ConditionalWeakTable<JArray,Prefix>();

        static JArray Defaults(JObject packet,JArray history)
        {
            var entries = new JArray();
            var list=history ?? packet["defaults"] as JArray;
            if(list==null)return entries;
            bool ordered=history!=null && Prefixes.GetValue(list,_=>new Prefix()).Ordered(list);
            for (int i = (int)packet["seen"]; i < list.Count; i++)
            {
                int n = (int)list[i]["nation"], week = (int)list[i]["week"];
                var entry = new JObject { ["n"] = n, ["kind"] = list[i]["kind"] };
                if (Counts(list[i]))
                {
                    int count = 0;
                    for(int j=i;j>=0;j--)
                    {
                        if(ordered && (int)list[j]["week"]<=week-520)break;
                        if ((int)list[j]["nation"] == n && Counts(list[j]) &&
                            (int)list[j]["week"] > week - 520 && (int)list[j]["week"] <= week) count++;
                    }
                    entry["count"] = count;
                    entry["until"] = (count == 1 ? week : (int)packet["week"]) + 520;
                    entry["end"] = n == (int)packet["player"] && (int)packet["difficulty"] >= 1;
                }
                entries.Add(entry);
            }
            return entries;
        }

        static JObject Feed(JObject packet, Columns c, int N, int S)
        {
            int P = (int)packet["P"], U = (int)packet["U"];
            double[] owner = c.Owners==null?c.Read(S):null, previous = c.Previous==null?c.Read(S):null, heads = c.Read(S * P),
                labour = c.Read(S), jobless = c.Read(S), famine = c.Owners==null?c.Read(S):null;
            bool hasLit = (bool)packet["hasLit"];
            double[] lit = c.Read(hasLit ? S * P : S), unrest = c.Read(U),
                spending = (bool)packet["out"] ? c.Read(N) : null, works = (bool)packet["works"] ? c.Read(N) : null,
                ring = c.Read(N * 13), treasury = c.Read(N);
            const int fields = 10;
            var feed = new double[fields][];
            var pin = new double[fields][];
            for (int i = 0; i < fields; i++) feed[i] = c.Read(N);
            for (int i = 0; i < fields; i++) pin[i] = c.Read(N);
            void Set(int i, int n, double value) { if (pin[i][n] == 0) feed[i][n] = value; }

            double[] pop = Workspace.Clear(ref c.Scratch.Population,N), workers = Workspace.Clear(ref c.Scratch.Workers,N), outOfWork = Workspace.Clear(ref c.Scratch.Jobless,N), hungry = Workspace.Clear(ref c.Scratch.Hungry,N),
                literacy = Workspace.Clear(ref c.Scratch.Literacy,N), weight = Workspace.Clear(ref c.Scratch.Weight,N), fallback = Workspace.Clear(ref c.Scratch.Fallback,N), turmoil = Workspace.Clear(ref c.Scratch.Turmoil,N),
                wages = Workspace.Clear(ref c.Scratch.Wages,N), income = Workspace.Clear(ref c.Scratch.Income,N), average = new double[N];
            var changed = new JArray();
            for (int s = 0; s < S; s++)
            {
                int n=c.Owners==null?(int)owner[s]:c.Owners[s];
                if (c.Owners==null ? owner[s]!=previous[s] : n!=c.Previous[s]) changed.Add(s);
                if (n < 0) continue;
                bool starving=c.Famine!=null && NativeWorld.NumberAt(c.Famine,s)>0;
                double hunger=0;
                double total = 0;
                for (int p = 0; p < P; p++)
                {
                    int i = s * P + p;
                    double h = heads[i];
                    total += h;
                    if(starving)hunger+=Math.Max(0,h);
                    if (!(h > 0)) continue;
                    weight[n] += h;
                    literacy[n] += h * lit[hasLit ? i : s];
                }
                pop[n] += total;
                workers[n] += labour[s];
                outOfWork[n] += jobless[s];
                hungry[n] += famine==null?hunger:famine[s];
                fallback[n] += total * lit[hasLit ? s * P : s];
                if (U == S && U != N) turmoil[n] += total * unrest[s];
            }
            c.Accounts(income, wages);
            int slot = GameDate.Slot((int)packet["week"], 13), weeks = Math.Min(13, (int)packet["weeks"] + 1);
            var danger = Workspace.Clear(ref c.Scratch.Danger,N);
            for (int n = 0; n < N; n++)
            {
                Set(0, n, workers[n] > 0 ? outOfWork[n] / workers[n] : 0);
                if (U == N) Set(1, n, unrest[n]);
                else if (U == S && pop[n] > 0) Set(1, n, turmoil[n] / pop[n]);
                if (weight[n] > 0) Set(2, n, literacy[n] / weight[n]);
                else if (pop[n] > 0) Set(2, n, fallback[n] / pop[n]);
                Set(3, n, pop[n] * 1000);
                Set(4, n, workers[n] * 1000);
                Set(5, n, wages[n]);
                Set(6, n, income[n]);
                if (spending != null) Set(7, n, spending[n]);
                Set(8, n, pop[n] > 0 ? hungry[n] / pop[n] : 0);
                if (works != null) Set(9, n, works[n]);
                ring[n * 13 + slot] = feed[7][n];
                double sum = 0;
                for (int i = 0; i < 13; i++) sum += ring[n * 13 + i];
                average[n] = sum / weeks;
                danger[n] = feed[1][n] >= 45 && treasury[n] < 8 * average[n] ? 1 : 0;
            }
            return new JObject { ["data"] = c.Pack(feed[0], feed[1], feed[2], feed[3], feed[4], feed[5], feed[6],
                feed[7], feed[8], feed[9], ring, average), ["weeks"] = weeks, ["danger"] = new JArray(danger),
                ["defaults"] = Defaults(packet,c.History), ["changed"] = changed };
        }

        static JObject Accumulate(JObject packet, Columns c, int N, int S)
        {
            int G = (int)packet["G"], K = (int)packet["K"];
            double[] owners = c.Owners==null?c.Read(S):null, par = c.Read(N), goods = c.Read(G),
                prices = c.Read(S * G), production = c.Read(S * G), sold = c.Read(S * K),
                income = c.Read(N), wages = c.Read(N), workers = c.Read(N), population = c.Read(N),
                unemployment = c.Read(N), unrest = c.Read(N), famine = c.Read(N),
                va = c.Read(N), inc = c.Read(N), wk = c.Read(N), labour = c.Read(N), pop = c.Read(N),
                statePrices = c.Read(S * G), gp = c.Read(N * G), made = c.Read(N * G), services = c.Read(N * K),
                annualUnemployment = c.Read(N), annualUnrest = c.Read(N), annualFamine = c.Read(N);
            var valueAdded = Workspace.Clear(ref c.Scratch.ValueAdded,N);
            c.Accounts(valueAdded);
            var weeklyPrices = Workspace.Clear(ref c.Scratch.Prices,N * G);
            var states = Workspace.Clear(ref c.Scratch.States,N);
            for (int s = 0; s < S; s++)
            {
                int n=c.Owners==null?(int)owners[s]:c.Owners[s];
                if (n < 0) continue;
                states[n]++;
                double fx = par[n] == 0 ? 1 : par[n];
                for (int g = 0; g < G; g++)
                {
                    if (goods[g] == 0) continue;
                    int i = s * G + g, j = n * G + g;
                    double price = prices[i] * fx;
                    statePrices[i] += price;
                    weeklyPrices[j] += price;
                    made[j] += production[i];
                }
                for (int k = 0; k < K; k++) services[n * K + k] += sold[s * K + k];
            }
            var marks = new JArray();
            bool close = (bool)packet["close"];
            int yearWeeks = (int)packet["yearWeeks"] + 1;
            for (int n = 0; n < N; n++)
            {
                double fx = par[n] == 0 ? 1 : par[n];
                va[n] += valueAdded[n] * fx;
                inc[n] += income[n] * fx;
                wk[n] += wages[n] * fx;
                labour[n] += workers[n];
                pop[n] += population[n];
                if (states[n] > 0)
                    for (int g = 0; g < G; g++)
                        if (goods[g] != 0) gp[n * G + g] += weeklyPrices[n * G + g] / states[n];
                annualUnemployment[n] += unemployment[n];
                annualUnrest[n] += unrest[n];
                if (famine[n] > annualFamine[n]) annualFamine[n] = famine[n];
                if (!close || yearWeeks <= 0) continue;
                if (annualUnemployment[n] / yearWeeks > .15) marks.Add(new JArray(n, "ruinous"));
                if (annualFamine[n] >= .10) marks.Add(new JArray(n, "famine"));
                if (annualUnrest[n] / yearWeeks >= 50) marks.Add(new JArray(n, "turbulent"));
            }
            return new JObject { ["data"] = c.Pack(va, inc, wk, labour, pop, statePrices, gp, made, services,
                annualUnemployment, annualUnrest, annualFamine), ["weeks"] = (int)packet["weeks"] + 1,
                ["yearWeeks"] = yearWeeks, ["close"] = close, ["marks"] = marks };
        }

        public static JObject Run(JObject packet)=>Run(packet,new Columns((byte[])packet["data"]));

        internal static JObject Run(JObject packet,Columns c)
        {
            int n = (int)packet["N"], s = (int)packet["S"];
            return (bool?)packet["score"] == true ? Accumulate(packet, c, n, s) : Feed(packet, c, n, s);
        }
    }
}
