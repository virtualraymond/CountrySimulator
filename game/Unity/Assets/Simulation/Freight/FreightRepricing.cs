using System;
using System.Collections.Generic;
using static Ledger.Simulation.FreightRates;

namespace Ledger.Simulation
{
    // The vector is a next-week quote only. Nothing here books freight or
    // changes current fills, goods, carrier revenue or owner balances.
    internal sealed class FreightRepricing
    {
        internal sealed class Trip
        {
            internal int Owner,Source=-1,Destination=-1;
            internal double Principal,Confirmed,Margin,Joint;
            internal DeliveryMargin Curve;
            internal readonly Dictionary<int,double> Uses=new();
            internal Dictionary<int,double> Missing;
            internal bool Contested;
            internal double Quantity,Limit,BaselineRise;
            internal List<(double Cargo,double Gain,int Cell)> Offers;

            internal void Tranche(double cargo,double gain,int cell)
            {
                if(cargo>0 && gain>0)(Offers??=new()).Add((cargo,gain,cell));
            }

            internal void Add(int cell,double units)
            {
                if(!(units>0))return;
                Uses.TryGetValue(cell,out double previous);
                Uses[cell]=previous+units;
            }
        }

        readonly Schedule[] books;
        readonly double[] fx,cash,principal,bill,scale,occupied;
        readonly int[] claims;
        internal readonly List<Trip> Trips=new();
        internal int JointAccepted,Probes,Visited,VectorCopies;
        internal string Rejection;
        readonly Dictionary<int,int> endpoints=new(),jointOwners=new();
        readonly Dictionary<int,List<Trip>> incumbents=new();
        internal int OrdinaryDifferences;
        internal int Unexamined;
        void Index()
        {
            static void Count(Dictionary<int,int> index,int key)
            {
                if(key<0)return;
                index.TryGetValue(key,out int count);
                index[key]=count+1;
            }
            foreach(var trip in Trips)
            {
                if(trip.Missing!=null)Count(jointOwners,trip.Owner);
                if(trip.Quantity<=0 && trip.Missing==null)continue;
                Count(endpoints,trip.Source);
                Count(endpoints,trip.Destination);
                if(!(trip.Quantity>0))continue;
                foreach(int cell in trip.Uses.Keys)
                {
                    if(!incumbents.TryGetValue(cell,out var users))incumbents[cell]=users=new();
                    users.Add(trip);
                }
            }
        }
        internal double ExtraCargo;

        internal FreightRepricing(Schedule[] books,double[] servicePar,double[] ownerGold)
        {
            this.books=books;
            fx=servicePar;
            cash=ownerGold;
            principal=new double[cash.Length];
            bill=new double[cash.Length];
            scale=new double[books.Length];
            occupied=new double[books.Length];
            claims=new int[books.Length];
        }

        double Increase(Trip trip,double[] next)
        {
            double total=0;
            foreach(var use in trip.Uses)
            {
                int cell=use.Key;
                total+=Math.Max(0,next[cell]-books[cell].Price)*fx[cell]*use.Value;
            }
            return total;
        }

        // Count each principal once. A higher charge applies to every
        // incumbent, but an unchanged charge claims no incremental funding.
        void Ordinary(double[] next)
        {
            Array.Fill(scale,1d);
            foreach(var t in Trips)
            {
                double q=t.Confirmed;
                t.Limit=q>0 ? Math.Max(0,t.Margin) : double.PositiveInfinity;
                if(t.Offers!=null)
                foreach(var part in t.Offers)
                {
                    int c=part.Cell;
                    if(!t.Uses.TryGetValue(c,out double units))continue;
                    if(Math.Max(0,next[c]-books[c].Price)*fx[c]*units>part.Gain)continue;
                    q+=part.Cargo;
                    t.Limit=Math.Min(t.Limit,part.Gain);
                }
                t.Quantity=q;
                foreach(var use in t.Uses)
                {
                    occupied[use.Key]+=q*use.Value;
                    if(t.Offers!=null || t.Missing!=null)claims[use.Key]++;
                }
                if(!(q>0))continue;
                principal[t.Owner]+=q*t.Principal;
                bill[t.Owner]+=q*Increase(t,next);
            }
            foreach(var t in Trips)
            {
                if(!(t.Quantity>0))continue;
                int n=t.Owner;
                double delta=Increase(t,next);
                if(!(delta>0 && bill[n]>0))continue;
                double ratio=Math.Min(t.Limit/delta,Math.Max(0,cash[n]-principal[n])/bill[n]);
                foreach(int c in t.Uses.Keys)scale[c]=Math.Min(scale[c],ratio);
            }
            for(int c=0;c<books.Length;c++)
            {
                var s=books[c];
                if(s==null || next[c]<=s.Price)continue;
                if(scale[c]<1)next[c]=s.Price+(next[c]-s.Price)*scale[c];
                if(next[c]>s.Price && !s.Supported(next[c]))next[c]=s.Price;
            }
            Array.Clear(bill,0,bill.Length);
            foreach(var t in Trips)
            {
                if(!(t.Quantity>0))continue;
                double delta=Increase(t,next);
                if(delta>t.Limit+1e-8*Math.Max(1,t.Limit))throw new InvalidOperationException("Freight quote exceeds margin");
                bill[t.Owner]+=delta*t.Quantity;
            }
            for(int n=0;n<cash.Length;n++)
                if(bill[n]>Math.Max(0,cash[n]-principal[n])+1e-8*Math.Max(1,cash[n]))
                    throw new InvalidOperationException("Freight quote reuses owner funds");
        }

        bool Unique(Trip proposal)
        {
            bool Skip(string why) { Unexamined++; Rejection=why; return false; }
            if(proposal.Contested)return Skip("competing tranche");
            if(proposal.Offers!=null)
            {
                // A subtraction residue on the same trip can appear as a
                // single-service tranche. Keep it in the ordinary bill and
                // occupied work, but do not reject a joint quote for roundoff.
                double volume=0;
                foreach(var part in proposal.Offers)volume+=part.Cargo;
                if(volume>1e-12+1e-14*proposal.Confirmed)return Skip("competing tranche");
            }
            if(!(proposal.Joint>0) || proposal.Missing.Count<2 || !(proposal.Curve.SourceShare>0))
                return Skip("incomplete joint quote");
            foreach(int cell in proposal.Uses.Keys)
                if(books[cell]==null || claims[cell]!=1)return Skip("service "+cell);
            if(jointOwners[proposal.Owner]!=1)return Skip("owner "+proposal.Owner);
            if(proposal.Source>=0 && endpoints[proposal.Source]!=1)return Skip("source "+proposal.Source);
            if(proposal.Destination>=0 && endpoints[proposal.Destination]!=1)return Skip("destination "+proposal.Destination);
            return true;
        }

        // Check the entire vector, including the incumbent volume at every
        // raised rate. The hypothetical shipment pays the new uniform ask.
        bool Trial(Trip t,double q,double[] next,double speed,double[] extra)
        {
            Probes++;
            if(q>t.Curve.Source.Available+t.Curve.Waiting)return false;
            foreach(var use in t.Uses)
            {
                int c=use.Key;
                var s=books[c];
                double needed=occupied[c]+q*use.Value;
                if(!t.Missing.ContainsKey(c))
                {
                    if(s.Available(next[c])+1e-10<needed || !s.RetainsLocal(next[c]))return false;
                    continue;
                }
                if(!s.Release(next[c],needed,speed,out double price))return false;
                if(!(price>s.Price && s.Available(price)>s.Available(s.Price)))return false;
                next[c]=price;
            }
            double delta=Increase(t,next);
            if(!(t.Curve.Gain(q)>delta))return false;
            // The ordinary bill already covers unchanged trips. Reprice
            // only incumbents touched by a proposed rise, once per trip.
            Array.Copy(bill,extra,bill.Length);
            foreach(var trip in affected)
            {
                Visited++;
                double rise=Increase(trip,next);
                if(rise>trip.Limit)return false;
                extra[trip.Owner]+=(rise-trip.BaselineRise)*trip.Quantity;
            }
            double ask=Math.Max(t.Curve.SettledPrice,t.Curve.Ask(q));
            double newCost=t.Curve.Cost.GrossN(ask)*t.Curve.ToGold;
            double paid=t.Curve.Cost.GrossN(0,true)*t.Curve.ToGold;
            double waiting=Math.Min(t.Curve.Waiting,q);
            extra[t.Owner]+=q*delta+waiting*paid+(q-waiting)*newCost+
                t.Confirmed*Math.Max(0,newCost-t.Principal);
            for(int n=0;n<cash.Length;n++)
                if(!(principal[n]+extra[n]<=cash[n]+1e-9))return false;
            return true;
        }

        readonly List<Trip> affected=new();
        internal void Apply(double[] next,bool coordinated,double speed=.1)
        {
            // Never let the experimental principal adjustment leak into the control.
            if(!coordinated)return;
            var candidate=(double[])next.Clone();
            VectorCopies++;
            Ordinary(candidate);
            for(int c=0;c<next.Length;c++)if(candidate[c]!=next[c])OrdinaryDifferences++;
            if(OrdinaryDifferences>0)
            {
                Rejection="ordinary vector requires displacement";
                return;
            }
            Index();
            var extra=new double[cash.Length];
            var seen=new HashSet<Trip>();
            foreach(var trip in Trips)trip.BaselineRise=Increase(trip,next);
            foreach(var t in Trips)
            {
                if(t.Missing==null || !Unique(t))continue;
                affected.Clear();
                seen.Clear();
                double hi=t.Joint,lo=0;
                foreach(int c in t.Missing.Keys)
                {
                    if(!t.Uses.TryGetValue(c,out double units) || Math.Abs(next[c]-books[c].Price)>1e-14*Math.Max(1,books[c].Price) ||
                       books[c].Available(next[c])>occupied[c]+1e-8){hi=0;break;}
                    if(incumbents.TryGetValue(c,out var users))
                        foreach(var user in users)if(seen.Add(user))affected.Add(user);
                    double cap=books[c].ProtectedCeiling(speed);
                    // Below this threshold at least one leg needs no rise.
                    lo=Math.Max(lo,(books[c].Available(next[c])-occupied[c])/units);
                    hi=Math.Min(hi,(books[c].Available(cap)-occupied[c])/units);
                }
                if(!(hi>Math.Max(lo,1e-8))){Rejection="no common rate interval";continue;}
                bool Fits(double q)
                {
                    foreach(int c in t.Missing.Keys)candidate[c]=next[c];
                    return Trial(t,q,candidate,speed,extra);
                }
                if(Fits(hi))lo=hi;
                else for(int i=0;i<44;i++)
                {
                    double mid=.5*(lo+hi);
                    if(Fits(mid))lo=mid;
                    else hi=mid;
                }
                if(!(lo>1e-8) || !Fits(lo))
                {
                    foreach(int c in t.Missing.Keys)candidate[c]=next[c];
                    Rejection="unsupported joint quote";
                    continue;
                }
                foreach(int c in t.Missing.Keys)next[c]=candidate[c];
                foreach(var current in affected)current.BaselineRise=Increase(current,next);
                // Carry every changed incumbent charge and new principal
                // into the next independent proposal, even for shared payers.
                Array.Copy(extra,bill,bill.Length);
                JointAccepted++;
                ExtraCargo+=lo;
            }
        }
    }
}
