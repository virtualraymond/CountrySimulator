using System;

namespace Ledger.Simulation
{
    // One instance per state price vector. Share the immutable package tables
    // between states and the unit price curve between professions in a state.
    public sealed class HouseholdPlan
    {
        const int Max = 99;
        static readonly int[] Levels = { 5, 10, 15, 25 };
        readonly double[] prices, pkg, packages, unit;
        readonly double servicePrice, hps;
        readonly int fine;
        readonly double[][][] v3Needs;

        public readonly struct Quantities
        {
            public readonly double[] Q, Ds;
            public readonly double Dc, Market;
            public Quantities(double[] q, double[] ds, double dc = 1, double market = 1)
            {
                Q = q;
                Ds = ds;
                Dc = dc;
                Market = market;
            }
        }

        public readonly struct Basket
        {
            public readonly double[] Values, Curve;
            internal readonly int Offset;
            public double this[int k] => Values[k];
            public Basket(double[] values, double[] curve = null, int offset=0)
            {
                Values = values;
                Curve = curve;
                Offset = offset;
            }
        }

        // v3Pkg = V3_PKG. packages is wealth-major. For four-basket data
        // v3Needs[i] holds the V3_NEED_PKG rows mapped to need i, in order.
        public HouseholdPlan(double[] pn, double psv, double hps, double[] v3Pkg,
            double[] packages = null, int fine = -1, double[][][] v3Needs = null, double[] unitBuffer=null)
        {
            prices = pn;
            servicePrice = psv;
            this.hps = hps;
            pkg = v3Pkg;
            this.packages = packages;
            this.fine = fine;
            this.v3Needs = v3Needs;
            if (packages == null) return;
            unit = unitBuffer ?? new double[Max + 1];
            for (int l = 1; l <= Max; l++)
            {
                double sum=0;
                for (int i = 0; i < pn.Length; i++)
                    sum += packages[l * pn.Length + i] * pn[i];
                unit[l]=sum;
            }
        }

        public Basket Costs(Quantities group, double heads) => Costs(group,heads,new double[4],null);

        internal Basket Costs(Quantities group,double heads,double[] values,double[] curve,int offset=0)
        {
            if (unit != null)
            {
                curve ??= new double[Max + 1];
                for (int l = 1; l <= Max; l++) curve[offset+l] = unit[l] * heads * group.Dc;
                for (int k = 0; k < 4; k++) values[k] = curve[offset+Levels[k]];
                return new Basket(values, curve, offset);
            }
            for (int k = 0; k < 4; k++)
            {
                double c = group.Ds[k] / hps * servicePrice;
                for (int i = 0; i < prices.Length; i++) c += group.Q[i * 4 + k] * prices[i];
                values[k] = heads * c;
            }
            return new Basket(values);
        }

        static double Fraction(double x, double low, double high) => high > low ? (x - low) / (high - low) : 1;

        public static double LevelOf(double x, Basket c)
        {
            if (!(c[0] > 0)) return x > 0 ? 4 : 0;
            if (x < c[0]) return Math.Max(0, x) / c[0];
            for (int k = 0; k < 3; k++)
                if (x < c[k + 1]) return k + 1 + Fraction(x, c[k], c[k + 1]);
            return 4;
        }

        double PackageAt(double level)
        {
            if (!(level > 0)) return 0;
            if (level >= Max) return pkg[Max];
            int i = (int)level;
            return pkg[i] + (level - i) * (pkg[i + 1] - pkg[i]);
        }

        double PackageLevel(double value)
        {
            if (!(value > 0)) return 0;
            if (value >= pkg[Max]) return Max;
            int i = 0;
            while (pkg[i + 1] <= value) i++;
            return i + (value - pkg[i]) / (pkg[i + 1] - pkg[i]);
        }

        public double LamOfWl(double level)
        {
            double v = PackageAt(level);
            if (v <= pkg[Levels[0]]) return v / pkg[Levels[0]];
            for (int k = 0; k < 3; k++)
                if (level < Levels[k + 1])
                    return k + 1 + (v - pkg[Levels[k]]) / (pkg[Levels[k + 1]] - pkg[Levels[k]]);
            return 4;
        }

        public double WlOfLam(double lam)
        {
            if (!(lam > 0)) return 0;
            if (lam < 1) return PackageLevel(lam * pkg[Levels[0]]);
            if (lam >= 4) return Levels[3];
            int k = (int)lam - 1;
            return PackageLevel(pkg[Levels[k]] + (lam - k - 1) * (pkg[Levels[k + 1]] - pkg[Levels[k]]));
        }

        public double BasketAt(Basket c, double level)
        {
            if (c.Curve != null) return c.Curve[c.Offset+(int)Math.Max(0, Math.Min(Max, level))];
            double v = PackageAt(level);
            if (level <= Levels[0]) return c[0] * v / pkg[Levels[0]];
            for (int k = 0; k < 3; k++)
                if (level <= Levels[k + 1])
                    return c[k] + (c[k + 1] - c[k]) * (v - pkg[Levels[k]]) / (pkg[Levels[k + 1]] - pkg[Levels[k]]);
            return c[3] * v / pkg[Levels[3]];
        }

        internal double LevelOfCost(double[] curve,int offset,double x)
        {
            for(int l=Max;l>0;l--)
                if(curve[offset+l]>0 && curve[offset+l]<=x)return l;
            return 0;
        }

        public double LevelOfCost(Basket c, double x)
        {
            if (c.Curve != null) return LevelOfCost(c.Curve,c.Offset,x);
            if (!(c[0] > 0) || !(x > 0)) return 0;
            if (x >= c[3]) return PackageLevel(x / c[3] * pkg[Levels[3]]);
            return WlOfLam(LevelOf(x, c));
        }

        public int TopLevel(Basket c, double x)
        {
            // Sparse packages and local prices can make costs non-monotonic.
            if(c.Curve!=null)
            {
                for(int l=Max;l>0;l--)if(c.Curve[c.Offset+l]<=x)return l;
            }
            else for (int l = Max; l > 0; l--) if (BasketAt(c, l) <= x) return l;
            return 0;
        }

        public int LevelStep(int wl, double incE, Basket c, double? target = null, bool deep = false)
        {
            const double climb = 1.02, hold = .98;
            double t;
            if (target.HasValue)
            {
                t = Math.Max(1, Math.Min(Max, target.Value));
                if (t == wl) return wl;
            }
            else if (wl < Max && incE >= climb * BasketAt(c, wl + 1))
                return Rise(wl, TopLevel(c, incE / climb));
            else if (wl > 1 && incE < hold * BasketAt(c, wl))
            {
                deep = incE < .75 * BasketAt(c, wl);
                return Fall(wl, TopLevel(c, incE / hold), deep);
            }
            else return wl;
            return t > wl ? Rise(wl, t) : Fall(wl, t, deep);
        }

        static int Delta(double d) => Math.Max(1, (int)Math.Floor(d + .5));
        static int Rise(int wl, double t) => Math.Min(Max, wl + Delta(.2 * (t - wl)));
        static int Fall(int wl, double t, bool deep) => Math.Max(1, wl - Delta((deep ? .5 : .1) * (wl - t)));

        public (double Lam, double[] Qh, double Ds, double Spend) Plan(
            Quantities group, Basket c, double heads, double x, double f, int? wealth = null) =>
            Plan(group,c,heads,x,f,wealth,new double[prices.Length]);

        internal (double Lam, double[] Qh, double Ds, double Spend) Plan(
            Quantities group,Basket c,double heads,double x,double f,int? wealth,double[] qh)
        {
            int n = prices.Length;
            // A funded package writes every quantity. Legacy baskets may stop
            // at a partially affordable need and still require a cleared tail.
            if(packages==null || !(heads>0) || !(x>0))Array.Clear(qh,0,n);
            if (!(heads > 0) || !(x > 0)) return (0, qh, 0, 0);
            if (packages != null)
            {
                int l = wealth ?? Math.Max(1, TopLevel(c, x));
                double target = c.Curve[c.Offset+l] * group.Market;
                double fraction = target > 0 ? Math.Min(1, x / target) : 0;
                for (int i = 0; i < n; i++)
                    qh[i] = packages[l * n + i] * group.Dc * group.Market * fraction;
                return (LamOfWl(l), qh, 0, target * fraction);
            }

            var q = group.Q;
            if (c[0] > 0 && x < c[0])
            {
                double left = x;
                for (int i = 0; i < n && left > 0; i++)
                {
                    double cost = heads * q[4 * i] * prices[i];
                    if (cost <= left) { qh[i] = q[4 * i]; left -= cost; }
                    else { qh[i] = q[4 * i] * left / cost; break; }
                }
                return (x / c[0], qh, 0, x);
            }
            var ds = group.Ds;
            for (int k = 0; k < 3; k++)
            {
                if (x >= c[k + 1]) continue;
                double phi = Fraction(x, c[k], c[k + 1]);
                for (int i = 0; i < n; i++)
                {
                    int j = 4 * i + k;
                    qh[i] = q[j] + phi * (q[j + 1] - q[j]);
                }
                return (k + 1 + phi, qh, ds[k] + phi * (ds[k + 1] - ds[k]), x);
            }
            for (int i = 0; i < n; i++) qh[i] = q[4 * i + 3];
            double spend = c[3], extra = x - spend;
            if (extra > 0)
            {
                var w = AboveTopWeights(LevelOfCost(c, x));
                double total = 0;
                for (int i = 0; i < n; i++) if (prices[i] > 0 && w[i] > 0) total += w[i];
                if (total > 0)
                {
                    for (int i = 0; i < n; i++)
                        if (prices[i] > 0 && w[i] > 0) qh[i] += f * extra * (w[i] / total) / (heads * prices[i]);
                    spend += f * extra;
                }
                else if (fine >= 0 && prices[fine] > 0)
                {
                    qh[fine] += f * extra / (heads * prices[fine]);
                    spend += f * extra;
                }
            }
            return (4, qh, ds[3], spend);
        }

        double[] AboveTopWeights(double level)
        {
            int top = Levels[3];
            double x = Math.Min(Max, Math.Max(top + 1, level)) - top;
            int i = Math.Min((int)x, Max - top - 1);
            double f = x - i;
            var weights = new double[prices.Length];
            if (v3Needs != null)
                for (int n = 0; n < v3Needs.Length; n++)
                    foreach (var a in v3Needs[n])
                        weights[n] += Math.Max(0, a[i] + f * (a[i + 1] - a[i]) - a[0]);
            return weights;
        }
    }
}
