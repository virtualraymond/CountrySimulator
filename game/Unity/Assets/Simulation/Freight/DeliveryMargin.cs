using System;
using Ledger.Simulation.Markets;

namespace Ledger.Simulation
{
    // One current-window stock balance. Incoming goods can satisfy local use
    // but never increase the quantity available for export in this wave.
    internal struct DeliveryMargin
    {
        internal struct Market
        {
            internal PriceCurve Curve;
            internal double Stock, Use, Sales, Basis, Expected, Inbound, Outbound;
            internal double Available => Math.Max(0,Stock-Use-Outbound);

            internal double Ask(double quantity) =>
                Curve.ShelfPrice(Basis,Math.Max(0,Available-quantity),Sales);

            internal double Value(double quantity)
            {
                double balance=Stock+Inbound+quantity-Use;
                if (!(Sales>0) && (!(Use>0) || balance>0)) return 0;
                double shelf=Curve.ShelfPrice(Basis,Math.Max(0,balance),Sales);
                return Math.Min(Expected,shelf);
            }
        }

        internal Market Source, Destination;
        internal RouteCosts.Breakdown Cost;
        internal double Cash, Waiting, SourceShare, DestinationShare;

        // For repricing, these balances include every confirmed shipment.
        // A remaining unit must cover the actual source price at a minimum.
        internal double SettledPrice,ToGold;

        internal double Gain(double additional)
        {
            double cost=Waiting>0 && additional<=Waiting ?
                Cost.CostUnit-Cost.SrcPrice*Cost.Fx+Source.Expected*Cost.Fx :
                Cost.Landed+Cost.Conversion*(Math.Max(SettledPrice,Ask(additional))-Cost.SrcPrice);
            double gain=(Value(additional)-cost)*Cost.ToTrader*ToGold;
            return gain>0 && gain<double.PositiveInfinity ? gain : 0;
        }

        internal void Commit(double cargo,double purchased)
        {
            SourceShare=DestinationShare=1;
            Source.Outbound+=purchased;
            Destination.Inbound+=cargo;
            Waiting=Math.Max(0,Waiting-cargo);
        }

        internal double Ask(double q) => Source.Ask(Math.Max(0,q-Waiting)*SourceShare);
        internal double Value(double q) => Destination.Value(q*DestinationShare);

        internal bool Accept(double q)
        {
            double value=Value(q);
            if (!(value>0 && value<double.PositiveInfinity)) return false;
            double paid=Math.Min(q,Waiting);
            double bill=paid*Cost.GrossN(Cost.SrcPrice,true);
            // Compare the next shipment against retaining the goods locally.
            if (Waiting>0 && !(value>=Cost.CostUnit-Cost.SrcPrice*Cost.Fx+
                               Source.Expected*Cost.Fx)) return false;
            if (q>Waiting || Waiting==0)
            {
                double ask=Ask(q);
                if (!(ask>0 && ask<=Cost.MaxBid(value))) return false;
                bill+=(q-paid)*Cost.GrossN(ask);
            }
            return bill<=Cash;
        }

        internal double Solve()
        {
            double hi=Waiting+Source.Available/SourceShare,lo=0;
            if (!(Cash>=0 && Cash<double.PositiveInfinity && hi>0 &&
                  hi<double.PositiveInfinity && DestinationShare>0 && Accept(0))) return 0;
            if (Accept(hi)) return hi;
            for(int i=0;i<60 && hi-lo>1e-12*Math.Max(1,hi);i++)
            {
                double mid=(lo+hi)*.5;
                if (Accept(mid)) lo=mid;
                else hi=mid;
            }
            return lo;
        }
    }
}
