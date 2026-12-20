using System;
using System.IO;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class Bread
    {
        const int GrainWeeks = 60;

        public static JObject Flags(JObject packet)
        {
            using var source = new MemoryStream(Convert.FromBase64String((string)packet["data"]), false);
            using var input = new BinaryReader(source);
            bool grain = (int)packet["grain"] >= 0;
            var flags = new byte[(int)packet["count"]];
            for (int s = 0; s < flags.Length; s++)
            {
                double pin = input.ReadDouble();
                if (pin >= 0) flags[s] = unchecked((byte)(int)pin);
                if (!grain) continue;
                double price = input.ReadDouble(), sum = 0;
                for (int k = 0; k < GrainWeeks; k++) sum += input.ReadDouble();
                if (!(pin >= 0) && price > 1.4 * (sum / GrainWeeks)) flags[s] = 1;
            }
            if (source.Position != source.Length) throw new InvalidDataException("Grain index size mismatch");
            return new JObject { ["data"] = Convert.ToBase64String(flags) };
        }

        static (double rate, double cap) Hunger(double fed)
        {
            if (!(fed < .4)) return (0, 0);
            double t = (Math.Max(0, fed) - (fed >= .2 ? .2 : 0)) / .2;
            return fed >= .2 ? (.008 + (.002 - .008) * t, .5 + (.15 - .5) * t)
                : (.02 + (.008 - .02) * t, .75 + (.5 - .75) * t);
        }

        static int Level(double value) => value >= 75 ? 3 : value >= 50 ? 2 : value >= 25 ? 1 : 0;

        public static JObject Unrest(JObject packet)
        {
            using var source = new MemoryStream(Convert.FromBase64String((string)packet["data"]), false);
            using var input = new BinaryReader(source);
            using var bytes = new MemoryStream();
            using var writer = new BinaryWriter(bytes);
            int S = (int)packet["S"], N = (int)packet["N"], P = (int)packet["P"], G = S * P;
            int groups = (int)packet["NG"], peasant = (int)packet["peasant"];
            bool history = (bool)packet["history"];
            double[] Read(int size, int optional = -1)
            {
                if (optional >= 0 && !(bool)packet["optional"][optional]) return null;
                var values = new double[size];
                Buffer.BlockCopy(input.ReadBytes(size * 8), 0, values, 0, size * 8);
                return values;
            }
            void Write(double[] values, int start, int count)
            {
                for (int i = start; i < start + count; i++) writer.Write(values[i]);
            }
            var nations = Read(6 * N); var nation = Read(S); var fix = Read(S);
            var priorUnrest = Read(S); var tax = Read(S); var revolution = Read(S);
            var events = Read(4 * S); var headEvents = Read(4 * S); var movements = Read(4 * S);
            var previous = Read(2 * S);
            var heads = Read(G); var expected = Read(G);
            var rad = Read(G); var loy = Read(G); var oldHeads = Read(G);
            var prior = Read(G); var fired = Read(G);
            var wealth = Read(G, 0); var health = Read(G, 1); var fed = Read(G, 2); var members = Read(G * groups, 3);
            var origins = new Dictionary<int, (int from, double heads)[]>();
            while (source.Position < source.Length)
            {
                int g = input.ReadInt32(), count = input.ReadInt32();
                var row = new (int, double)[count];
                for (int i = 0; i < count; i++) row[i] = (input.ReadInt32(), input.ReadDouble());
                origins.Add(g, row);
            }

            var police = new double[S];
            var multiplier = new double[S];
            for (int s = 0; s < S; s++)
            {
                int i = (int)nation[s] * 6;
                if (i >= 0 && nations[i] != 0)
                    police[s] = Math.Max(1, nations[i + 1]) * (nations[i] == 1 ? .15 : .10);
                multiplier[s] = 1;
            }
            foreach (var mod in packet["mods"]) multiplier[(int)mod[0]] *= (double)mod[1];
            Write(police, 0, S);
            Write(multiplier, 0, S);
            var sol = new double[G];
            var gr = new double[11];
            var gl = new double[7];
            var order = new int[gr.Length];
            for (int s = 0; s < S; s++)
            {
                int n = (int)nation[s] * 6;
                if (n < 0) continue;
                double relief = nations[n + 2], bonus = nations[n + 3], legitimacy = nations[n + 5];
                double rate = nations[n + 4] == 4 ? 0 : legitimacy < 50 ? (legitimacy - 50) * .0006 :
                    legitimacy >= 75 ? (legitimacy - 74) * .0005 : 0;
                int start = s * P, e = 4 * s;
                double total = 0;
                for (int p = 0; p < P; p++) total += heads[start + p];
                double scale = total > 0 ? 100 / total : 0;
                Array.Clear(gr, 0, gr.Length);
                Array.Clear(gl, 0, gl.Length);
                gr[4] = events[e] + headEvents[e] * scale;
                gr[5] = -events[e + 1] - headEvents[e + 1] * scale;
                gl[1] = events[e + 2] + headEvents[e + 2] * scale;
                gl[2] = -events[e + 3] - headEvents[e + 3] * scale;
                gr[8] = movements[e] * scale;
                gr[5] -= movements[e + 1] * scale;
                gl[5] = movements[e + 2] * scale;
                gl[2] -= movements[e + 3] * scale;
                gr[10] = -revolution[s] * scale;
                for (int p = 0; p < P; p++)
                {
                    int g = start + p;
                    double h = heads[g], hp = oldHeads[g], weight = total > 0 ? 100 * h / total : 0;
                    void Push(bool radical, int factor, double x)
                    {
                        if (!(x > 0)) return;
                        var opposite = radical ? loy : rad;
                        double lost = Math.Min(opposite[g], x);
                        opposite[g] -= lost;
                        double gain = Math.Min(x - lost, Math.Max(0, 1 - rad[g] - loy[g]));
                        if (radical) { rad[g] += gain; gr[factor] += weight * gain; gl[2] -= weight * lost; }
                        else { loy[g] += gain; gl[factor] += weight * gain; gr[5] -= weight * lost; }
                    }
                    if (hp > 0 && h > hp)
                    {
                        double k = h / hp;
                        gr[6] -= weight * rad[g] * (1 - 1 / k);
                        gl[3] -= weight * loy[g] * (1 - 1 / k);
                        rad[g] /= k;
                        loy[g] /= k;
                    }
                    double living = sol[g] = Math.Max(0, Math.Min(99, (wealth?[g] ?? 0) + (health?[g] ?? 0)));
                    if (!(h > 0)) { fired[g] = rad[g] = loy[g] = 0; continue; }
                    if (hp > 0)
                    {
                        double damp = Math.Min(1, Math.Max(0, (living - 15) / 15));
                        double impact = (p == peasant ? .01 : .03) / (1 + 9 * damp);
                        void Compare(int origin, double share)
                        {
                            double d = (living - prior[origin]) * impact * share;
                            if (d < 0) Push(true, origin == g ? 0 : 9, -d);
                            if (d > 0) Push(false, origin == g ? 0 : 6, d);
                        }
                        if (origins.TryGetValue(g, out var row))
                            foreach (var part in row) Compare(part.from, part.heads / h);
                        else Compare(g, Math.Min(hp / h, 1));
                    }
                    if (members != null && rate != 0)
                    {
                        double share = 0;
                        for (int i = 0; i < groups; i++) share += members[g * groups + i];
                        if (rate > 0) Push(false, 4, rate * share);
                        else Push(true, 7, -rate * share);
                    }
                    double gap = Math.Max(0, expected[g] - living), cap = .075 * gap;
                    if (rad[g] < cap) Push(true, 1, Math.Min(.003 * gap, cap - rad[g]));
                    var hunger = Hunger((fed?[g] ?? 1) + bonus);
                    if (rad[g] < hunger.cap) Push(true, 2, Math.Min(hunger.rate, hunger.cap - rad[g]));
                    if (fired[g] > 0) { Push(true, 3, .1 * fired[g] / h * relief); fired[g] = 0; }
                }
                double unrest = 0, loyal = 0;
                void Shares()
                {
                    double h = 0, r = 0, l = 0;
                    for (int g = start; g < start + P; g++)
                    {
                        double x = heads[g] > 0 ? heads[g] : 0;
                        h += x; r += x * rad[g]; l += x * loy[g];
                    }
                    if (!(h > 0))
                    {
                        for (int g = start; g < start + P; g++) { r += rad[g]; l += loy[g]; }
                        h = P;
                    }
                    unrest = Math.Max(0, Math.Min(100, 100 * r / h));
                    loyal = Math.Max(0, Math.Min(100, 100 * l / h));
                }
                Shares();
                if (history)
                {
                    // Account for net migration and deaths in people before
                    // any scenario override changes the displayed state share.
                    gr[6] = gl[3] = 0;
                    double r = unrest * total / 100, l = loyal * total / 100, sr = 0, sl = 0;
                    foreach (double v in gr) sr += v;
                    foreach (double v in gl) sl += v;
                    gr[6] = (r - previous[2 * s]) * scale - sr;
                    gl[3] = (l - previous[2 * s + 1]) * scale - sl;
                    previous[2 * s] = r; previous[2 * s + 1] = l;
                }
                if (!double.IsNaN(fix[s]))
                {
                    double value = Math.Min(100, Math.Max(0, fix[s])) / 100;
                    for (int g = start; g < start + P; g++) { rad[g] = value; loy[g] = 0; }
                    Shares();
                }
                Write(rad, start, P); Write(loy, start, P); Write(sol, start, P); Write(fired, start, P);
                Write(gr, 0, gr.Length); Write(gl, 0, gl.Length);
                if (history) Write(previous, 2 * s, 2);
                int level = Level(unrest);
                double Reduce(double x) => level == 0 ? 1 : x + (1 - x) * police[s];
                tax[s] = Reduce(level == 1 ? .75 : level == 2 ? .5 : .25);
                writer.Write(total); writer.Write(unrest); writer.Write(loyal); writer.Write(tax[s]);
                writer.Write(Reduce(level == 1 ? .67 : level == 2 ? .5 : .25));
                writer.Write(Reduce(level == 1 ? .85 : level == 2 ? .75 : .5));
                int crossings = Math.Abs(level - Level(priorUnrest[s]));
                writer.Write((byte)crossings);
                if (crossings > 0)
                {
                    for (int i = 0; i < order.Length; i++) order[i] = i;
                    Array.Sort(order, (a, b) => gr[b] == gr[a] ? a.CompareTo(b) : gr[b].CompareTo(gr[a]));
                    for (int i = 0; i < 3; i++) writer.Write((byte)order[i]);
                }
            }
            for (int s = 0; s < S; s++) writer.Write(multiplier[s] * tax[s]);
            return new JObject { ["data"] = Convert.ToBase64String(bytes.GetBuffer(), 0, (int)bytes.Length) };
        }
    }
}
