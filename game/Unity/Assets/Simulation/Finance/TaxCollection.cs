using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class TaxCollection
    {
        const int Head = 0, Land = 1, Duty = 2, Income = 4, Taxes = 5;
        const int Cash = -1, Adults = -2, Wages = -3;
        static readonly int[] Points = { 1, 2, 0, 3, 5 };

        internal sealed class Nation
        {
            public int Capital, Need;
            public bool Tariff;
            public double Farm, Waste, Lower, Upper, Payout, DivHH, DivPool, Cash, Output;
            public readonly bool[] On = new bool[Taxes];
            public readonly double[] Ramp = new double[Taxes], Rate = new double[Taxes];
            public readonly List<int> States = new List<int>();
            internal void SetTax(int t,double on,double start,double rate,int week)
            {
                Rate[t]=rate;
                On[t]=on==1;
                Ramp[t]=start<0?1:Math.Min(1,.6+(1-.6)*(week-start)/52);
                if(on!=0)Need+=Points[t];
            }
        }

        internal struct State
        {
            public Nation Nation;
            public bool Border;
            public double Cap, Bonus, Mult, Adults, Wage, DutyBase, WageBase, Peasants, Farmers, Collection;

            public double Effective(Nation nation, int tax)
            {
                double e = Math.Min(Collection * Mult, nation.Ramp[tax]);
                if (tax == Land) e *= nation.Farm;
                return e * (1 - nation.Waste);
            }
        }

        public static double MintingWeek(int states, double output) =>
            Math.Max(states * (500 * .035), Math.Min(200000 * .035, Math.Max(0, output) / 1000));

        public static JObject Run(JObject packet, GameTables tables)
        {
            if ((packet["data"] == null || packet["data"].Type==JTokenType.Null)) return new JObject();
            int ns = tables["states"].Count, nn = tables["nations"].Count, ng = tables["goods"].Count;
            int np = (int)packet["np"], co = (int)packet["co"], fm = (int)packet["fm"];
            int week = (int)packet["week"];
            bool mint = (bool)packet["mint"], full = tables.Has("methods");
            using var input = new BinaryReader(new MemoryStream((byte[])packet["data"]));
            using var stream = new MemoryStream();
            using var writer = new BinaryWriter(stream);
            double Read() => input.ReadDouble();

            var nations = new Nation[nn];
            for (int i = 0; i < nn; i++)
            {
                var n = nations[i] = new Nation {
                    Capital = (int)Read(), Tariff = Read() > 0, Need = Read() > 0 ? 1 : 0,
                    Farm = Read(), Waste = Read(), Lower = Read(), Upper = Read(), Payout = Read(),
                    DivHH = Read(), DivPool = Read(), Cash = Read(), Output = Read()
                };
                for (int t = 0; t < Taxes; t++)
                {
                    n.SetTax(t,Read(),Read(),Read(),week);
                }
                for (int g = 0; g < ng; g++) if (Read() > 0 && n.On[Duty]) n.Need++;
            }
            var states = new State[ns];
            var adults = new double[ns * np];
            var dividends = new double[ns * np];
            for (int s = 0; s < ns; s++)
            {
                int i = (int)Read();
                var nation = i >= 0 && i < nn ? nations[i] : null;
                nation?.States.Add(s);
                states[s] = new State {
                    Nation = nation, Border = Read() != 0, Cap = Read(), Bonus = Read(), Mult = Read(),
                    Adults = Read(), Wage = Read(), DutyBase = Read(), WageBase = Read(), Peasants = Read(), Farmers = Read()
                };
                for (int g = s * np; g < (s + 1) * np; g++) { adults[g] = Read(); dividends[g] = Read(); }
            }

            // Legacy saves without progress.svc.collectCap use working tax offices.
            var office = tables.Find("buildings", "tax_offices");
            double jobs = (double?)office?["jobsPerLevel"] ?? 0;
            double per = !full && jobs > 0 ? jobs : 1;
            while (input.BaseStream.Position < input.BaseStream.Length)
            {
                int s = (int)Read();
                double capacity = Read(), run = Read();
                if (office != null) states[s].Cap += capacity / per * run;
            }
            var result=Calculate(nations,states,adults,dividends,np,co,fm,full,mint);
            foreach(double value in result.Collection)writer.Write(value);
            foreach(double value in result.Rates)writer.Write(value);
            foreach(var (s,tax,prof,due,amount) in result.Assessments)
            {
                writer.Write(s);writer.Write(tax);writer.Write(prof);writer.Write(due);writer.Write(amount);
            }
            foreach(var (i,due,pool,start,count) in result.Upper)
            {
                writer.Write(i);writer.Write(due);writer.Write(pool);writer.Write(count);
                for(int j=start;j<start+count;j++)
                {
                    var (s,p,value)=result.Payments[j];
                    writer.Write(s);writer.Write(p);writer.Write(value);
                }
            }
            if(mint)foreach(double value in result.Mint)writer.Write(value);
            return new JObject {
                ["data"]=stream.ToArray(),["assessments"]=result.Assessments.Count,
                ["upper"]=result.Upper.Count,["mint"]=mint
            };
        }

        internal sealed class Result
        {
            internal double[] Collection,Rates,Mint;
            internal readonly List<(int State,int Tax,int Profession,double Due,double Amount)> Assessments=new();
            internal readonly List<(int Nation,double Due,double Pool,int Start,int Count)> Upper=new();
            internal readonly List<(int State,int Profession,double Amount)> Payments=new();
        }

        internal static Result Calculate(Nation[] nations,State[] states,double[] adults,double[] dividends,
            int np,int co,int fm,bool full,bool mint)
        {
            int ns=states.Length,nn=nations.Length;
            var result=new Result { Collection=new double[ns],Rates=new double[nn*Taxes],Mint=mint?new double[nn]:null };
            int rate=0;
            for (int s = 0; s < ns; s++)
            {
                ref var state = ref states[s];
                var n = state.Nation;
                int need = (n?.Need ?? 0) + (state.Border && n?.Tariff == true ? 1 : 0);
                double ratio = need > 0 ? Math.Min(1, (state.Cap + state.Bonus) / need) : 1;
                state.Collection = .60 + .35 * ratio;
                result.Collection[s]=state.Collection;
            }
            foreach (var n in nations)
                for (int t = 0; t < Taxes; t++)
                    result.Rates[rate++]=n.Capital >= 0 ? states[n.Capital].Effective(n, t) : 0;

            // Duty first, then poll and land in state order, then both income bands.
            void Assess(int s, int tax, int prof, double due)
            {
                if (!(due > 0)) return;
                var state = states[s];
                result.Assessments.Add((s,tax,prof,due,state.Effective(state.Nation,tax)*due));
            }
            for (int s = 0; s < ns; s++)
                if (states[s].Nation?.On[Duty] == true) Assess(s, Duty, Cash, states[s].DutyBase);
            for (int s = 0; s < ns; s++)
            {
                var state = states[s];
                var n = state.Nation;
                if (n == null) continue;
                if (n.On[Head])
                {
                    double unit = state.Wage / 28.8;
                    if (!full) Assess(s, Head, Adults, n.Rate[Head] * (unit * state.Adults));
                    else for (int p = 0; p < np; p++)
                    {
                        double a = adults[s * np + p];
                        if (p != co && p != fm && a > 0) Assess(s, Head, p, n.Rate[Head] * (unit * a));
                    }
                }
                if (full && n.On[Land])
                {
                    if (co >= 0) Assess(s, Land, co, n.Rate[Land] * (state.Peasants / 52));
                    if (fm >= 0) Assess(s, Land, fm, n.Rate[Land] * (state.Farmers / 52));
                }
            }
            for (int s = 0; s < ns; s++)
            {
                var n = states[s].Nation;
                if (n?.On[Income] == true) Assess(s, Income, Wages, n.Lower * states[s].WageBase);
            }
            for (int i = 0; i < nn; i++)
            {
                var n = nations[i];
                double due = n.Upper * n.Payout;
                if (!n.On[Income] || !(due > 0)) continue;
                double weight = 0, collected = 0;
                foreach (int s in n.States)
                {
                    double a = Math.Max(0, states[s].Adults);
                    weight += a;
                    collected += a * states[s].Collection * states[s].Mult;
                }
                double mean = weight > 0 ? collected / weight : .60;
                double amount = Math.Min(mean, n.Ramp[Income]) * (1 - n.Waste) * due;
                double gross = n.DivHH + n.DivPool, share = gross > 0 ? n.DivHH / gross : 0;
                double pool=Math.Min(amount*(1-share),Math.Max(0,n.Cash));
                int start=result.Payments.Count;
                if (share > 0)
                    foreach (int s in n.States)
                        for (int p = 0; p < np; p++)
                        {
                            double x = dividends[s * np + p];
                            if (!(x > 0)) continue;
                            result.Payments.Add((s,p,amount*share*x/n.DivHH));
                        }
                result.Upper.Add((i,due,pool,start,result.Payments.Count-start));
            }
            if(mint)for(int i=0;i<nn;i++)result.Mint[i]=MintingWeek(nations[i].States.Count,nations[i].Output);
            return result;
        }
    }
}
