using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class GovernmentRefresh
    {
        internal static double Weight(string law)
        {
            switch (law)
            {
                case "economic_system": case "franchise": return 2;
                case "press": case "working_hours": case "combination": return .5;
                case "poor_relief": case "immigration": case "education":
                case "health_system": case "bureaucracy": return .25;
                default: return 1;
            }
        }

        static int Tier(double x, double a, double b, double c, double d)
            => x >= d ? 4 : x >= c ? 3 : x >= b ? 2 : x >= a ? 1 : 0;

        public static int Pressure(JObject tax, JObject packet)
        {
            if (tax == null) return 2;
            return Pressure((double)tax["head"],(double)tax["land"],(double)tax["profit"],
                tax["income"].Values<double>().ToArray(),tax["duty"].Values<double>().ToArray(),
                (double)packet["headMax"],packet["bandMax"].Values<double>().ToArray());
        }

        static readonly double[] BandLimits={.05,.10,.20};
        internal static int FiscalTier(int n,int goods,byte[] on,double[] rates,double[] bands,double[] duties)
        {
            int start=5*n;
            double Rate(int k)=>on[start+k]!=0?rates[start+k]:0;
            var income=on[start+4]==0?default:bands.AsSpan(n*3,3);
            var duty=on[start+2]==0?default:duties.AsSpan(n*goods,goods);
            return Pressure(Rate(0),Rate(1),Rate(3),income,duty,1.5,BandLimits);
        }

        static int Pressure(double head,double land,double profit,
            ReadOnlySpan<double> income,ReadOnlySpan<double> duty,double headMax,ReadOnlySpan<double> bandMax)
        {
            double level=Math.Max(head/headMax,land);
            for(int i=0;i<income.Length;i++)level=Math.Max(level,income[i]/bandMax[i]);
            int tier=Math.Max(Tier(level,.475,.625,.775,.925),Tier(profit,.0375,.075,.125,.175));
            double sum = 0;
            int count = 0;
            foreach (double rate in duty)
                if (rate > 0) { sum += rate; count++; }
            return count == 0 ? tier : Math.Max(tier, Tier(sum / count,.175,.225,.275,.325));
        }

        static int Strongest(int mask, double[] clout)
        {
            int best = -1;
            for (int g = 0; g < clout.Length; g++)
                if ((mask & (1 << g)) != 0 && (best < 0 || clout[g] > clout[best])) best = g;
            return best;
        }

        // Each law occupies eight consecutive group scores. Once a nation has
        // been evaluated this table is immutable and safe to share across forks.
        internal sealed class Positions
        {
            internal readonly int[] Laws,Values,Starts;
            internal readonly double[] Weights;
            internal int Count,Groups;
            internal Positions(int laws,int groups)
            {
                Laws=new int[laws];Values=new int[8*laws];
                Starts=new int[groups+1];Weights=new double[groups];
            }

            internal JArray Export(JToken laws)
            {
                var result=new JArray();
                for(int group=0;group<Groups;group++)
                {
                    var rows=new JArray();
                    for(int i=Starts[group];i<Starts[group+1];i++)
                    {
                        var law=laws[Laws[i]];
                        var values=new JArray();
                        for(int g=0;g<8;g++)values.Add(Values[i*8+g]);
                        rows.Add(new JObject { ["weight"]=Weights[group],["group"]=law["groupName"]??law["group"],
                            ["name"]=law["name"]??law["id"],["values"]=values });
                    }
                    result.Add(rows);
                }
                return result;
            }

            internal double Penalty(int mask,int[] whip,double mult)
            {
                double result=0;
                for(int group=0;group<Groups;group++)
                {
                    double worst=0;
                    for(int i=Starts[group]*8;i<Starts[group+1]*8;i+=8)
                    {
                        double high=double.NegativeInfinity,low=double.PositiveInfinity;
                        for(int g=0;g<8;g++)
                        {
                            if((mask&(1<<g))==0)continue;
                            double value=((double)Values[i+g]+Values[i+whip[g]])/2;
                            high=Math.Max(high,value);
                            low=Math.Min(low,value);
                        }
                        worst=Math.Max(worst,(high-low)*Weights[group]);
                    }
                    result-=worst*2.5*mult;
                }
                return result;
            }
        }

        // An existing ideology already holds values and weights together.
        // A live refresh borrows those rows for this call only.
        internal sealed class CachedGroups
        {
            internal readonly JArray Positions;
            internal int? TaxTier;
            internal readonly double[] Clout=new double[8],Votes=new double[8];
            internal readonly int[] Party=new int[8];
            internal CachedGroups(JArray positions,int n,double[] clout,double[] votes,sbyte[] party)
            {
                Positions=positions;
                Array.Copy(clout,n*8,Clout,0,8);
                Array.Copy(votes,n*8,Votes,0,8);
                for(int i=0;i<8;i++)Party[i]=party[n*8+i];
            }
        }

        internal static int Score(JToken nation, double[] weights, int head, int tax, double relief, double bonus, out double incoherence)
        {
            int mask = (int)nation["mask"], kind = (int)nation["kind"], fr = (int)nation["franchise"];
            return Score(nation.Annotation<CachedGroups>(),mask,kind,fr,0,
                head,tax,relief,bonus,out incoherence,nation,weights);
        }

        internal static int Score(CachedGroups live,int mask,int kind,int fr,double confidence,
            int head,int tax,double relief,double bonus,out double incoherence,JToken nation=null,double[] weights=null)
        {
            double[] clout = live?.Clout ?? nation["clout"].Values<double>().ToArray();
            int[] party = live?.Party ?? nation["party"].Values<int>().ToArray();
            int[] whip = new int[party.Length];
            int seen = 0, entities = 0, members = 0;
            double power = 0, votes = 0;
            for (int g = 0; g < party.Length; g++)
            {
                int bit = 1 << g;
                if ((mask & bit) == 0) continue;
                int bloc = bit;
                if (party[g] >= 0)
                    for (int i = 0; i < party.Length; i++)
                        if (party[g] == party[i]) bloc |= 1 << i;
                // The whip can belong to the party without sitting in cabinet.
                whip[g] = Strongest(bloc, clout);
                if ((seen & bit) == 0) { entities++; seen |= bloc; }
                members++;
                power += clout[g];
                votes += live==null ? (double)nation["votes"][g] : live.Votes[g];
            }
            int allowed = 1 + (fr == 0 ? 0 : 1) + (kind == 3 ? 1 : 0);
            if (kind == 3) head = Strongest(mask, clout);
            int headBonus = (fr == 0 ? 30 : 0) + (kind == 1 ? 20 : kind == 2 ? 10 : 0);
            double mult = 1 + (fr == 0 ? .5 : fr == 1 ? .2 : 0) + (kind == 1 ? .1 : kind == 2 ? .2 : 0);
            incoherence = 0;
            var stored=live?.Positions;
            if(members>1 && stored?.Annotation<Positions>() is Positions scores)
                incoherence=scores.Penalty(mask,whip,mult);
            else if (members > 1)
            foreach (JToken group in stored ?? nation["groups"])
            {
                double worst = 0;
                int row = 0;
                JToken cached = stored==null ? group["weights"] : null;
                foreach (JToken item in stored==null ? group["values"] : group)
                {
                    var values=stored==null ? item : item["values"];
                    double high = double.NegativeInfinity, low = double.PositiveInfinity;
                    for (int g = 0; g < party.Length; g++)
                    {
                        if ((mask & (1 << g)) == 0) continue;
                        double value = ((double)values[g] + (double)values[whip[g]]) / 2;
                        high = Math.Max(high, value);
                        low = Math.Min(low, value);
                    }
                    double weight = stored!=null ? (double)item["weight"] : cached == null ? weights[(int)group["lg"]] : (double)cached[row++];
                    worst = Math.Max(worst, (high - low) * weight);
                }
                incoherence -= worst * 2.5 * mult;
            }
            if(fr!=0 && nation!=null)confidence=(double)nation["confidence"];
            double loss = fr == 0 ? 0 : (1 - confidence) * Math.Max(0, (fr == 1 ? .8 : 1) - relief);
            double total = power * (fr == 0 ? 120 : fr == 1 ? 75 : 25);
            total += votes * ((fr == 0 ? 0 : fr == 1 ? 65 : 110) + (kind == 2 ? 10 : kind == 3 ? 20 : 0));
            total += Math.Min(0, 20 * (allowed - entities));
            if (head >= 0 && (mask & (1 << head)) != 0) total += headBonus;
            total += tax == 0 ? 10 : tax == 1 ? 5 : tax == 2 ? 0 : tax == 3 ? -10 : -20;
            total += -50 * loss;
            total += bonus;
            total += incoherence;
            if (total <= 0) return 0;
            if (total >= 100) return 100;
            int lower = (int)total;
            return total - lower >= .5 ? lower + 1 : lower;
        }

        internal static double Relief(double relief,double end,double week) => relief * Math.Max(0, end - week) / 1040;
        internal static double Bonus(double until,double week) => 10 * Math.Max(0, until - week) / 260;

        public static JObject Run(JObject packet)
        {
            double[] weights = packet["laws"].Values<string>().Select(Weight).ToArray();
            double week = (double)packet["week"];
            var rows = new JArray();
            foreach (JToken nation in packet["nations"])
            {
                int n = (int)nation["n"], rebels = 0, head = (int)nation["head"];
                foreach (JToken card in packet["cards"])
                    if ((int?)card[0] == n)
                        foreach (int g in card[1].Values<int>()) rebels |= 1 << g;
                bool appoint = (bool)nation["appoint"];
                if (appoint && head < 0) head = (int)nation["ruling"];
                int tax=nation.Annotation<CachedGroups>()?.TaxTier??Pressure(nation["tax"] as JObject,packet);
                double relief = Relief((double)nation["relief"],(double)nation["end"],week);
                double bonus = Bonus((double)nation["until"],week);
                rows.Add(new JObject {
                    ["rebels"] = rebels, ["appoint"] = appoint ? (int?)head : null, ["tax"] = tax,
                    ["relief"] = relief, ["bonus"] = bonus,
                    ["score"] = Score(nation, weights, head, tax, relief, bonus, out _)
                });
            }
            return new JObject { ["rows"] = rows, ["weights"] = new JArray(weights) };
        }
    }
}
