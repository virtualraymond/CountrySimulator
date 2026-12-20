using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class WorksDesk
    {
        internal sealed class Option
        {
            public int Index, State, Type;
            public double Profit, Cost, Signal, Horizon, Weight, Initial, Score, Noise;
            public bool Scored;
            public string Excluded;

            public double Ratio(double factor, double noise)
            {
                if (!(Cost > 0)) return 0;
                double cut = 1 - .5 * Math.Max(0, Math.Min(1, Signal));
                return Profit * factor * Horizon * cut * Weight * (1 + noise) / Cost;
            }
        }

        public static JObject Run(JObject packet, RandomStreams.Stream stream = null)
        {
            int goods = (int)packet["G"];
            var states = packet["states"].Values<int>().ToArray();
            using var source = new MemoryStream((byte[])packet["data"], false);
            using var input = new BinaryReader(source);
            var markets = new List<(int state, double signal)>(states.Length);
            foreach (int s in states)
            {
                double signal = 0;
                for (int g = 0; g < goods; g++)
                {
                    double basis = input.ReadDouble(), price = input.ReadDouble(), demand = input.ReadDouble();
                    signal += Math.Max(0, price / basis - 1) * demand * basis;
                }
                markets.Add((s, signal));
            }
            var options = new List<Option>();
            while (source.Position < source.Length)
            {
                var c = new Option {
                    Index = input.ReadInt32(), State = input.ReadInt32(), Type = input.ReadInt32(),
                    Profit = input.ReadDouble(), Cost = input.ReadDouble(), Signal = input.ReadDouble()
                };
                options.Add(c);
            }
            return Score(packet,stream,states,markets,options);
        }

        internal static JObject Score(JObject packet,RandomStreams.Stream stream,int[] states,
            List<(int state,double signal)> markets,List<Option> options)
        {
            var types=packet["types"].Select(t=>new {
                Id=(string)t[0], Weight=(double)t[1], Infrastructure=(bool)t[2]
            }).ToArray();
            markets.Sort((a,b) => b.signal != a.signal ? b.signal.CompareTo(a.signal) : a.state.CompareTo(b.state));
            var selected = new HashSet<int>(markets.Take(6).Select(x => x.state));
            var margins = new Dictionary<int, double>();
            foreach(var c in options)
            {
                if (!selected.Contains(c.State)) { c.Excluded = "state_shortlist"; continue; }
                double margin = c.Cost > 0 ? c.Profit / c.Cost : double.NegativeInfinity;
                if (!margins.TryGetValue(c.Type, out double prior) || margin > prior) margins[c.Type] = margin;
            }

            var shortlist = new HashSet<int>(margins.Keys.OrderByDescending(i => margins[i])
                .ThenBy(i => types[i].Id, StringComparer.Ordinal).Take(8));
            bool works = (bool)packet["works"];
            bool routes = (string)packet["arch"] is "frontier_union" or "bullion_state";
            double horizon = (double)packet["H"], factor = (double)packet["Hf"];
            var pre = new List<Option>();
            foreach (var c in options)
            {
                if (c.Excluded != null) continue;
                if (!shortlist.Contains(c.Type)) { c.Excluded = "type_shortlist"; continue; }
                var type = types[c.Type];
                c.Horizon = horizon * (routes && (type.Id == "railway" || type.Id == "port") ? 1.25 : 1);
                c.Weight = type.Weight;
                if (works && type.Infrastructure) c.Weight *= 1 + .5 * (double)packet["jobless"];
                c.Initial = c.Ratio(factor, 0);
                pre.Add(c);
            }
            // Distinct rail lines can have identical state, type and score.
            // JS sort is stable, so original posting order breaks that final tie.
            pre.Sort((a,b) => {
                int cmp = b.Initial.CompareTo(a.Initial);
                if (cmp == 0) cmp = a.State.CompareTo(b.State);
                if (cmp == 0) cmp = string.CompareOrdinal(types[a.Type].Id, types[b.Type].Id);
                return cmp == 0 ? a.Index.CompareTo(b.Index) : cmp;
            });
            var rng = stream ?? new RandomStreams.Stream(packet["rng"].Values<uint>().ToArray());
            int count = Math.Min(pre.Count, (int)packet["K"]);
            double amplitude = (double)packet["noise"];
            Option best = null;
            for (int i = 0; i < count; i++)
            {
                var c = pre[i];
                c.Scored = true;
                c.Noise = rng.Range(-amplitude, amplitude);
                c.Score = c.Ratio(factor, c.Noise);
                if (best == null || c.Score > best.Score) best = c;
            }
            int band = (int)packet["band"];
            double bar = works || band == 1 || band == 2 ? .8 : 1.2;
            bool intent = best != null && best.Score >= bar;
            if (intent && packet["previous"] is JArray previous && (string)previous[0] == types[best.Type].Id)
                intent = !JToken.DeepEquals(previous[1], packet["stateIds"][Array.IndexOf(states, best.State)]);
            var result = new JObject {
                ["index"] = best?.Index ?? -1, ["score"] = best?.Score ?? 0, ["bar"] = bar,
                ["intent"] = intent, ["units"] = selected.Count + count, ["rng"] = new JArray(rng.Capture())
            };
            if ((bool)packet["audit"])
            {
                var rows = new JArray();
                foreach (var c in options)
                {
                    var row = new JObject { ["index"] = c.Index };
                    if (!c.Scored) row["why"] = c.Excluded ?? "outside_top_k";
                    else
                    {
                        row["score"] = new JObject {
                            ["score"] = c.Score, ["noise"] = c.Noise, ["G"] = c.Profit, ["Hf"] = factor,
                            ["H"] = c.Horizon, ["sig"] = c.Signal, ["wt"] = c.Weight, ["cost"] = c.Cost
                        };
                        if (c != best) row["why"] = c.Score == best.Score ? "score_tie" : "lower_score";
                        else if (c.Score < bar) row["why"] = "below_bar";
                    }
                    rows.Add(row);
                }
                result["audit"] = rows;
            }
            return result;
        }
    }
}
