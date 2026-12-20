using System;
using System.Collections.Generic;

namespace Ledger.Simulation
{
    public static class WorksOrders
    {
        static bool Short(int band) => band == -1 || band == -2;
        static double ProjectSize(double scale, double rate, double need) =>
            rate > need ? scale * .02 * Math.Min(5, (rate - need) / .05) : 0;

        public static (double? Size,string Why) Build(int band,bool queued,int sites,double cp,
            bool rail,bool whole,bool capped,bool staffed,double ratio,double bar,double scale,
            double rate,double hurdle,double maximum,double room,double staff,double free,double legSize)
        {
            if (!(ratio >= bar)) return default;
            if (Short(band)) return (null,"budget_band");
            if (queued) return (null,"waiting_queue");
            if (!(sites < 1 + .05 * cp))
                return (null,"government_capacity");

            double size;
            if (rail)
            {
                double capacity = Math.Max(.5, ProjectSize(scale, ratio * hurdle, hurdle));
                size = Math.Max(.1, Math.Min(capacity, maximum) / legSize);
            }
            else
            {
                if (!(rate > hurdle)) size = 0;
                else if (whole) size = room >= 1 ? 1 : 0;
                else
                {
                    double project = ProjectSize(scale, rate, hurdle);
                    size = capped ? Math.Min(project, maximum) : Math.Min(Math.Max(.5, project), room);
                }
                if (staffed && staff > 0) size = Math.Min(size, Math.Max(0, free) / staff);
                if (size < (whole ? 1 : .5)) return (null,"minimum_size");
            }
            return (size,null);
        }

        public struct Industry
        {
            public string Name;
            public double Weight, Revenue;
            public bool Active, Full;
        }

        public struct Candidate
        {
            public int Type;
            public double Hurdle, Return, Signal;
        }

        public readonly struct Proposal
        {
            public readonly string Type;
            public readonly bool Subsidy;
            public readonly double Gap, Signal, Cost, Weeks;
            internal Proposal(string type,double weeks)
            {
                Type=type; Weeks=weeks; Subsidy=false; Gap=Signal=Cost=0;
            }
            internal Proposal(string type,double gap,double signal,double cost)
            {
                Type=type; Gap=gap; Signal=signal; Cost=cost; Subsidy=true; Weeks=0;
            }
        }

        public static IEnumerable<Proposal> Nudge(int band,double spend,IReadOnlyList<Industry> types,
            Candidate[] candidates,List<(int Type,double Weeks)> licences)
        {
            if (!Short(band))
            {
                int best=-1;
                double gap=0, signal=0;
                foreach(var c in candidates)
                {
                    double distance=c.Hurdle-c.Return;
                    var t=types[c.Type];
                    if (!(distance>0 && distance<=.03 && c.Signal>0 && t.Weight>1)) continue;
                    if (t.Active || t.Full || (best>=0 && distance>=gap)) continue;
                    best=c.Type;
                    gap=distance;
                    signal=c.Signal;
                }
                // Only the closest project competes with the licence alternatives.
                if (best>=0)
                {
                    var t=types[best];
                    double cost=.05*t.Revenue;
                    if(cost<=.05*spend) yield return new Proposal(t.Name,gap,signal,cost);
                }
            }
            if (band==2 || licences.Count==0) yield break;
            var eligible=new SortedDictionary<string,double>(StringComparer.Ordinal);
            foreach (var site in licences)
            {
                var t=types[site.Type];
                if (site.Weeks>=26 && !t.Active) eligible[t.Name]=site.Weeks;
            }
            foreach (var entry in eligible) yield return new Proposal(entry.Key,entry.Value);
        }
    }
}
