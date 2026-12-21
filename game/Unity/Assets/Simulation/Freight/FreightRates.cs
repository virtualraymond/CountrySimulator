using System;
using System.Collections.Generic;
using Ledger.Simulation.Markets;

namespace Ledger.Simulation
{
    internal static class FreightRates
    {
        internal static double Step(double price,double offer,double pressure,double floor,double ceiling,
            double speed=.1)
        {
            double scale=Math.Max(offer,pressure);
            double next=scale>0 ? price*(1+speed*((pressure-offer)/scale)) : price;
            return Math.Min(ceiling,Math.Max(floor,next));
        }

        // Bound each part of the residual by its own end-of-segment gain.
        // The first part is small so a nearly exhausted spread still signals
        // the next affordable shipment. Never credit each joint service with
        // the same budget. Return the aggregate conservative value in gold.
        internal static (double Budget,double Cargo) Offer(in DeliveryMargin request,double cargo,double units,double par,Schedule service,FreightRepricing.Trip trip=null,int cell=-1)
        {
            if(!(cargo>0 && units>0 && par>0))return default;
            double budget=0,start=0;
            for(int i=1;i<=16;i++)
            {
                double end=cargo*(i*i/256d);
                double gain=request.Gain(end);
                bool final=!(gain>0);
                if(final)
                {
                    double lo=start,hi=end;
                    if(!(request.Gain(lo)>0))break;
                    for(int j=0;j<40;j++)
                    {
                        double mid=(lo+hi)*.5;
                        if(request.Gain(mid)>0)lo=mid;
                        else hi=mid;
                    }
                    if(!(lo>start))break;
                    end=lo;
                    gain=request.Gain(end);
                }
                double quantity=units*((end-start)/cargo);
                budget+=(end-start)*gain;
                if(service!=null)trip?.Tranche(end-start,gain,cell);
                if(service!=null)
                    service.Extra.Add((quantity,service.Price+gain*cargo/(units*par)));
                start=end;
                if(final)break;
            }
            return (budget,start);
        }

        // Retain local schedules through the residual diagnosis. The
        // reusable order book changes on the next cell.
        internal sealed class Schedule
        {
            readonly Buy[] buyers;
            readonly Sell[] sellers;
            readonly PriceCurve curve=new PriceCurve(PriceCurve.ServiceCover,4,true);
            internal readonly double Price,Supply,Floor,Ceiling;
            List<(double Quantity,double Limit)> extra,winners;
            internal List<(double Quantity,double Limit)> Extra => extra??=new();
            internal List<(double Quantity,double Limit)> Winners => winners??=new();

            internal Schedule(OrderBook book,double floor,double ceiling)
            {
                Price=book.Price;
                Supply=book.OfferAtPrice??book.SellTotal;
                Floor=floor;
                Ceiling=ceiling;
                buyers=book.Buyers.ToArray();
                sellers=book.Sellers.ToArray();
            }

            internal double Available(double p)
            {
                double supply=0,local=0;
                foreach(var s in sellers)
                {
                    double keep=p<s.Price*curve.Top ? s.Normal*curve.Cover*curve.ReserveRatio(p/s.Price) : 0;
                    supply+=Math.Max(0,s.Quantity-keep);
                }
                foreach(var b in buyers)
                    if(b.Type!=Holder.Trader)local+=Math.Max(b.Wanted,b.Demand(p));
                return Math.Max(0,supply-local);
            }

            internal bool RetainsLocal(double p)
            {
                foreach(var b in buyers)
                    if(b.Type!=Holder.Trader && b.Demand(p)+1e-10<b.Got)return false;
                return true;
            }

            internal double ProtectedCeiling(double speed)
            {
                double hi=Math.Min(Ceiling,Price*(1+speed));
                foreach(var b in buyers)
                {
                    if(b.Type==Holder.Trader || !(b.Got>0))continue;
                    double limit=b.Type==Holder.Households?b.Bid*b.Quantity/b.Got:b.Bid;
                    hi=Math.Min(hi,limit);
                }
                return Math.Max(Price,hi);
            }

            // Invert the actual seller schedules after protecting local use.
            internal bool Release(double floor,double needed,double speed,out double next)
            {
                double lo=floor,hi=ProtectedCeiling(speed);
                next=lo;
                if(Available(lo)>=needed)return RetainsLocal(lo);
                if(!(hi>lo) || Available(hi)<needed)return false;
                for(int i=0;i<48;i++)
                {
                    double mid=(lo+hi)*.5;
                    if(Available(mid)>=needed)hi=mid;
                    else lo=mid;
                }
                next=hi;
                return RetainsLocal(next);
            }

            internal bool Supported(double p)
            {
                double demand=0, supply=0;
                foreach(var b in buyers)
                    if(b.Type!=Holder.Trader) demand+=b.Demand(p);
                if(winners!=null)foreach(var x in winners) if(p<=x.Limit)demand+=x.Quantity;
                if(extra!=null)foreach(var x in extra) if(p<=x.Limit)demand+=x.Quantity;
                foreach(var s in sellers)
                {
                    double keep=p<s.Price*curve.Top ? s.Normal*curve.Cover*curve.ReserveRatio(p/s.Price) : 0;
                    supply+=Math.Max(0,s.Quantity-keep);
                }
                return demand>supply+1e-12;
            }

            internal double Next(double pressure,double speed=.1)
            {
                double lo=Price,hi=Step(Price,Supply,pressure,Floor,Ceiling,speed);
                if(hi<=lo || Supported(hi))return hi;
                for(int step=0;step<48;step++)
                {
                    double mid=(lo+hi)*.5;
                    if(Supported(mid))lo=mid;
                    else hi=mid;
                }
                return Math.Max(Floor,lo);
            }
        }
    }
}
