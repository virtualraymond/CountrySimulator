using System;

namespace Ledger.Simulation.Markets
{
    // Compile once per good. Forecasting and clearing use the same shelf curve.
    public readonly struct PriceCurve
    {
        public const double Floor = .25, Ceiling = 1.75, ServiceCover = .2;
        public const int OutputWindow = 13;
        public readonly double Cover, Eta, Top;
        readonly double join, ratio, slope;
        readonly bool tapered;

        public static PriceCurve ForGood(string id, string spoil, double spoilWeek = 0, double cover = 0, double eta = 0)
        {
            if (!(cover > 0))
                cover = spoil == "Never stored" ? ServiceCover : id == "grain" ? 13 :
                    spoil == "Fast" || spoilWeek >= .03 ? 2 : 6;
            return new PriceCurve(cover, eta > 0 ? eta : 4);
        }

        public PriceCurve(double cover, double eta = 4, bool service = false)
        {
            Cover = cover;
            Eta = eta;
            tapered = !service && cover != ServiceCover;
            join = tapered ? Ceiling * eta / (eta + 1) : 0;
            ratio = tapered ? DMath.Pow(join, -eta) : 0;
            slope = ratio / (Ceiling - join);
            Top = tapered ? Ceiling : Math.Min(Ceiling, DMath.Pow(.05, -1 / eta));
        }

        public double ReserveRatio(double x)
        {
            if(tapered && x>=join)return Math.Max(0,Ceiling-x)*slope;
            // Preserve the repeated-squaring order used by DMath.Pow.
            if(Eta==4)
            {
                double square=x*x;
                return 1/(square*square);
            }
            return DMath.Pow(x,-Eta);
        }

        public double ShelfPrice(double anchor, double shelf, double sales)
        {
            double norm = sales * Cover;
            double r = norm > 0 ? shelf / norm : shelf > 0 ? double.PositiveInfinity : 0;
            double x = tapered && r <= ratio ? Ceiling - r / slope
                : DMath.Pow(tapered ? r : Math.Max(.05, r), -1 / Eta);
            return Math.Min(anchor * Ceiling, Math.Max(anchor * Floor, anchor * x));
        }

        // One endpoint of a freight solve. Sales, basis and curve stay fixed
        // while each trial changes only the stock. Keep both divisions exact.
        internal readonly struct Shelf
        {
            readonly double basis,norm,low,high,exponent;
            readonly bool fractional;

            internal Shelf(in PriceCurve curve,double anchor,double sales)
            {
                basis=anchor;
                norm=sales*curve.Cover;
                low=anchor*Floor;
                high=anchor*Ceiling;
                exponent=-1/curve.Eta;
                fractional=exponent<0 && exponent>-1;
            }

            [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.AggressiveInlining)]
            internal double Price(in PriceCurve curve,double stock)
            {
                double r=norm>0 ? stock/norm : stock>0 ? double.PositiveInfinity : 0;
                double x;
                if(curve.tapered && r<=curve.ratio) x=Ceiling-r/curve.slope;
                else
                {
                    double input=curve.tapered ? r : Math.Max(.05,r);
                    // The positive-base, strictly fractional branch of DMath.Pow.
                    x=fractional && input>0 ? DMath.Exp(exponent*DMath.Log(input)) : DMath.Pow(input,exponent);
                }
                return Math.Min(high,Math.Max(low,basis*x));
            }
        }

        public double? PriceAfter(double basis, double price, double sales, double demand,
            double addedSupply = 0, double addedDemand = 0)
        {
            if (!(basis > 0)) return null;
            double f = Math.Max(0, sales + addedSupply), d = Math.Max(0, demand + addedDemand);
            if (f <= 0 && d <= 0) return basis;
            double kept = Cover * Math.Max(0, sales) * ReserveRatio((price > 0 ? price : basis) / basis);
            return ShelfPrice(basis, Math.Max(0, kept + OutputWindow * (f - d)), Math.Min(f, d));
        }
    }
}
