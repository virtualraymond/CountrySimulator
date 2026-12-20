using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class PoliticalEvents
    {
        const int Mill = 0, Squires = 1, Leagues = 3, Grange = 4;

        sealed class Trigger
        {
            readonly string code;
            readonly int week;
            readonly HashSet<(int, int)> cooling = new HashSet<(int, int)>();
            readonly byte[] flags;
            readonly JArray actions = new JArray();

            public Trigger(JObject packet, string id, double[] old = null)
            {
                code = id;
                week = (int)packet["week"];
                if (old != null) flags = Array.ConvertAll(old, x => (byte)x);
                foreach (var item in packet["cool"])
                    if ((string)item["code"] == id && (int)item["until"] > week)
                        cooling.Add(((int)item["nation"], (int)item["state"]));
            }

            public bool Ready(int index, int n, int s, bool on)
            {
                if (flags != null)
                {
                    bool previous = flags[index] == 1;
                    flags[index] = (byte)(on ? 1 : 0);
                    if (!previous) return false;
                }
                return on && !cooling.Contains((n, -1)) && !cooling.Contains((n, s));
            }

            public void Fire(int index, int n, int s, int unit, int group = -1, int law = -1)
            {
                cooling.Add((n, s));
                actions.Add(new JObject { ["index"] = index, ["code"] = code, ["n"] = n, ["s"] = s, ["unit"] = unit,
                    ["until"] = week + (s == -1 ? 156 : 104), ["group"] = group, ["law"] = law });
            }

            public JObject Result() => new JObject { ["code"] = code,
                ["bits"] = flags == null ? null : Convert.ToBase64String(flags), ["actions"] = actions };
        }

        public static JObject Run(JObject packet)
        {
            using var source = new MemoryStream(Convert.FromBase64String((string)packet["data"]), false);
            using var input = new BinaryReader(source);
            double[] Read(int count)
            {
                var column = new double[count];
                for (int i = 0; i < count; i++) column[i] = input.ReadDouble();
                return column;
            }
            int stage = (int)packet["stage"], week = (int)packet["week"], N = (int)packet["N"],
                S = (int)packet["S"], groups = (int)packet["NG"];
            var owner = Array.ConvertAll(Read(S), x => (int)x);
            var unrest = Read(S);
            var result = new JArray();
            var clear = new JArray();
            var strikes = new int[N];
            var holding = new bool[N];
            if (stage < 2)
            {
                var seen = new HashSet<int>();
                foreach (var row in packet["strikes"])
                {
                    int s = (int)row[0];
                    if ((int)row[1] > week && s >= 0 && s < S && owner[s] >= 0 && seen.Add(s)) strikes[owner[s]]++;
                }
                foreach (int n in packet["hold"].Values<int>()) if (n >= 0 && n < N) holding[n] = true;
            }
            if (stage == 0)
            {
                int months = (int)packet["months"], P = (int)packet["P"];
                var league = packet["league"].ToObject<int[]>();
                var strike = new Trigger(packet, "L01", Read(S));
                var lockout = new Trigger(packet, "L02", Read(N));
                double[] mood = Read(N * groups), history = Read(S * 4), works = Read(N * 12),
                    law = Read(N), heads = Read(S * P), real = Read(S * P);
                var active = new bool[S];
                var wages = new double[S];
                while (source.Position < source.Length)
                {
                    int s = (int)input.ReadDouble();
                    bool factory = input.ReadDouble() != 0, closed = input.ReadDouble() != 0;
                    double bill = input.ReadDouble();
                    if (s < 0 || s >= S) continue;
                    if (!closed) active[s] = true;
                    if (factory) wages[s] += bill;
                }
                for (int n = 0; n < N; n++) if (holding[n] && strikes[n] < 3) clear.Add(n);
                for (int s = 0; s < S; s++)
                {
                    int n = owner[s];
                    if (n < 0) continue;
                    double rate = 0, count = 0;
                    foreach (int p in league)
                    {
                        if (p < 0) continue;
                        int i = s * P + p;
                        rate += heads[i] * real[i];
                        count += heads[i];
                    }
                    double now = count > 0 ? rate / count : 1;
                    double prior = months >= 3 ? history[s * 4 + (months - 3) % 4] : now;
                    double threshold = mood[n * groups + Leagues] < 0 ? 15 : 25;
                    if (strike.Ready(s, n, s, unrest[s] >= threshold && active[s] && now < prior))
                        strike.Fire(s, n, s, s, law: (int)law[n]);
                }
                for (int n = 0; n < N; n++)
                {
                    double Quarter(int j)
                    {
                        double sum = 0;
                        for (int k = 3 * j; k < 3 * j + 3; k++) sum += works[n * 12 + (months - 1 - k + 1200) % 12];
                        return sum;
                    }
                    bool down = months >= 9 && Quarter(0) < Quarter(1) && Quarter(1) < Quarter(2);
                    if (!lockout.Ready(n, n, -1, mood[n * groups + Mill] < 0 && down)) continue;
                    int best = -1;
                    double highest = -1;
                    for (int s = 0; s < S; s++)
                        if (owner[s] == n && wages[s] > highest) { best = s; highest = wages[s]; }
                    if (best >= 0) lockout.Fire(n, n, -1, best);
                }
                result.Add(strike.Result());
                result.Add(lockout.Result());
            }
            else if (stage == 1)
            {
                var riot = new Trigger(packet, "H05", Read(S));
                var rural = new Trigger(packet, "L06", Read(N));
                var general = new Trigger(packet, "L03");
                double[] mood = Read(N * groups), grain = Read(N * 4), clout = Read(N * groups), bread = Read(S);
                for (int s = 0; s < S; s++)
                {
                    int n = owner[s];
                    if (n >= 0 && riot.Ready(s, n, s, bread[s] != 0 && unrest[s] >= 25)) riot.Fire(s, n, s, s);
                }
                for (int n = 0; n < N; n++)
                {
                    int i = n * 4, k = n * groups;
                    bool fell = (int)packet["grainN"] >= 4 && grain[i] < grain[i + 1] &&
                        grain[i + 1] < grain[i + 2] && grain[i + 2] < grain[i + 3];
                    if (rural.Ready(n, n, -1, fell && (mood[k + Grange] < 0 || mood[k + Squires] < 0)))
                        rural.Fire(n, n, -1, n);
                    if (general.Ready(n, n, -1, strikes[n] >= 3 && clout[k + Leagues] >= .25 && !holding[n]))
                        general.Fire(n, n, -1, strikes[n]);
                }
                result.Add(riot.Result());
                result.Add(rural.Result());
                result.Add(general.Result());
            }
            else
            {
                var petition = new Trigger(packet, "L07", Read(N * groups));
                var secession = new Trigger(packet, "L10", Read(S));
                double[] clout = Read(N * groups), demand = Read(N * groups), since = Read(N * groups),
                    weights = Read(S * groups), capital = Read(N);
                var total = new double[N * groups];
                var weighted = new double[N * groups];
                for (int s = 0; s < S; s++)
                {
                    int n = owner[s];
                    if (n < 0) continue;
                    for (int g = 0; g < groups; g++)
                    {
                        int k = n * groups + g;
                        double x = weights[s * groups + g];
                        weighted[k] += x * unrest[s];
                        total[k] += x;
                    }
                }
                for (int n = 0; n < N; n++)
                    for (int g = 0; g < groups; g++)
                    {
                        int k = n * groups + g;
                        bool on = clout[k] >= .15 && demand[k] >= 0 && week - since[k] >= 104 &&
                            total[k] > 0 && weighted[k] / total[k] >= 25;
                        if (petition.Ready(k, n, -1, on)) petition.Fire(k, n, -1, (int)demand[k], g);
                    }
                for (int s = 0; s < S; s++)
                {
                    int n = owner[s];
                    if (n >= 0 && capital[n] != s && secession.Ready(s, n, s, unrest[s] >= 75)) secession.Fire(s, n, s, s);
                }
                result.Add(petition.Result());
                result.Add(secession.Result());
            }
            if (source.Position != source.Length) throw new InvalidDataException("Political events input size mismatch");
            return new JObject { ["groups"] = result, ["clear"] = clear };
        }
    }
}
