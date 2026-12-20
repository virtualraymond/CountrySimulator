using System;

namespace Ledger.Simulation
{
    // Keep operation order identical to core/dmath.js across saves and replays.
    public static class DMath
    {
        const double Hi = 0.6931471803691238, Lo = 1.9082149292705877e-10;
        const double Tau = 6.283185307179586;
        static readonly double[] OddReciprocals = new double[11];
        static readonly double[] BinaryScale = new double[2001];
        static readonly double Large, Small;

        static DMath()
        {
            for (int i = 0; i < OddReciprocals.Length; i++)
                OddReciprocals[i] = 1.0 / (23 - 2 * i);
            for (int i = 0; i < BinaryScale.Length; i++)
                BinaryScale[i] = BitConverter.Int64BitsToDouble((long)(1023 + i - 1000) << 52);
            Large = BinaryScale[1064];
            Small = BinaryScale[936];
        }

        // JS rounds halfway toward positive infinity.
        static double Round(double x)
        {
            double whole = Math.Floor(x);
            return x - whole >= .5 ? whole + 1 : whole;
        }

        public static double Log(double m)
        {
            if (!(m > 0)) return m == 0 ? double.NegativeInfinity : double.NaN;
            if (double.IsInfinity(m)) return m;
            int e = 0;
            while (m >= Large) { m /= Large; e += 64; }
            while (m < Small) { m *= Large; e -= 64; }
            while (m >= 2) { m /= 2; e++; }
            while (m < 1) { m *= 2; e--; }
            if (m > 2 * 0.7071067811865476) { m /= 2; e++; }
            double s = (m - 1) / (m + 1), s2 = s * s, sum = 0;
            foreach (double reciprocal in OddReciprocals) sum = (sum + reciprocal) * s2;
            return e * Hi + (e * Lo + 2 * s * (1 + sum));
        }

        public static double Exp(double x)
        {
            if (double.IsNaN(x)) return double.NaN;
            if (x > 709.782712893384) return double.PositiveInfinity;
            if (x < -745.1332191019412) return 0;
            int k = (int)Round(x / 0.6931471805599453);
            double r = (x - k * Hi) - k * Lo, term = 1, sum = 1;
            for (int n = 1; n <= 22; n++)
            {
                term = term * r / n;
                double next = sum + term;
                if (next == sum) break;
                sum = next;
            }
            if (k >= -1000 && k <= 1000) return sum * BinaryScale[k + 1000];
            while (k != 0)
            {
                int step = Math.Max(-1000, Math.Min(k, 1000));
                sum *= BinaryScale[step + 1000];
                k -= step;
            }
            return sum;
        }

        static double Trig(double x, bool sine)
        {
            if (double.IsInfinity(x) || double.IsNaN(x)) return double.NaN;
            double t = x - Round(x / Tau) * Tau;
            double q = Round(t / (Tau / 4));
            double r = t - q * (Tau / 4), r2 = r * r;
            int phase = ((int)q + (sine ? 3 : 0)) & 3;
            int start = phase & 1;
            double term = start == 1 ? r : 1, sum = term;
            for (int n = start + 1; n < 30; n += 2)
            {
                term = -term * r2 / (n * (n + 1));
                sum += term;
            }
            return phase == 1 || phase == 2 ? -sum : sum;
        }

        public static double Cos(double x) => Trig(x, false);
        public static double Sin(double x) => Trig(x, true);

        public static double Pow(double x, double y)
        {
            if (Math.Abs(y) <= 64 && Math.Truncate(y) == y)
            {
                double p = 1;
                for (int n = (int)Math.Abs(y); n > 0; n >>= 1)
                {
                    if ((n & 1) != 0) p *= x;
                    x *= x;
                }
                return y < 0 ? 1 / p : p;
            }
            if (x == 0) return y > 0 ? 0 : double.PositiveInfinity;
            return x < 0 ? double.NaN : Exp(y * Log(x));
        }
    }
}
