using System;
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
            var bytes = Convert.FromBase64String((string)token);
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

        public static JObject Run(JObject packet)
        {
            int N = (int)packet["N"], S = (int)packet["S"], P = (int)packet["P"];
            int week = (int)packet["week"], months = (int)packet["months"], grainPos = (int)packet["grainPos"];
            double[] Read(string name) => Unpack(packet[name]);
            double[] owner = Read("owner"), heads = Read("heads"), lsr = Read("lsr"), jobless = Read("jobless"),
                bread = Read("bread"), grain = Read("grain"), profit = Read("profit"), weight = Read("weight"),
                local = Read("local"), rad = Read("rad"), loy = Read("loy");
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

            double[] law = Read("law"), leader = Read("leader"), opposition = Read("opposition"),
                cabinet = Read("cabinet"), rank = Read("rank"), mood = Read("mood"), clout = Read("clout"),
                fix = Read("fix"), ended = Read("ended"), phaseEnd = Read("phaseEnd"), phase = Read("phase"),
                lent = Read("lent"), debt = Read("debt"), output = Read("output"), union = Read("union"),
                rate = Read("rate"), spend = Read("spend"), works = Read("works");
            int nL = (int)packet["nL"], tariff = (int)packet["tariff"], spending = (int)packet["spending"];
            var calc = Convert.FromBase64String((string)packet["calc"]);
            var shifts = packet["shifts"];
            var phases = (JArray)packet["phases"];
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
                        double stance = c == 127 ? (double)packet["stance"][row * Groups + g] : c;
                        if (leader[k] != 255)
                            foreach (var shift in shifts[g][(int)leader[k]]) if ((int)shift == row) stance++;
                        foreach (var mod in packet["stanceMods"])
                            if ((int)mod["nation"] == n && (int)mod["group"] == g && (int)mod["step"] == row &&
                                (int)mod["until"] > week) stance += (double)mod["add"];
                        if (current == Depression && g == Mill && (row == tariff || row == spending)) stance++;
                        sum += Clamp(stance, -2, 2);
                    }
                    parts[0] = Clamp(2 * sum / 2, -5, 5);
                    parts[1] = ((int)cabinet[n] & (1 << g)) != 0 ? 0 : opposition[n] - (rank[k] == 2 ? 1 : 0);
                    double tax = 0;
                    for (int t = 0; t < 5; t++)
                        tax += Clamp((double)packet["tax"][t][g] * rate[n * 5 + t] / units[t], -2, 2);
                    parts[2] = tax;
                    parts[3] = (double)packet["budget"][g] * Clamp((spend[n] - 1) / .25, -2, 2);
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
                        f >= 0 && f < phases.Count ? (double)phases[f][g] : 0;
                    double ph = PhaseValue(current);
                    if (ended[n] >= 0 && ended[n] != current)
                    {
                        double fade = 1 - (week - phaseEnd[n]) / 26;
                        if (fade > 0) ph += PhaseValue((int)ended[n]) * fade;
                    }
                    parts[6] = ph;
                    double memory = 0;
                    foreach (var m in packet["memory"])
                        if ((int)m["nation"] == n && (int)m["group"] == g && (int)m["until"] > week)
                            memory += (double)m["value"];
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
            var data = new byte[values.Length * 8];
            Buffer.BlockCopy(values, 0, data, 0, data.Length);
            return new JObject { ["data"] = Convert.ToBase64String(data), ["changes"] = Convert.ToBase64String(changes) };
        }
    }
}
