using System;
using System.Collections.Generic;

namespace Ledger.Simulation
{
    // One bid represents a flat marginal segment. Only residual, eligible
    // quantities belong here. Receipt tags remain in FreightOrders.
    internal static class FreightBundles
    {
        const double Eps=1e-12;
        internal sealed class Bid
        {
            internal readonly int Key,Priority;
            internal readonly double Quantity,Surplus;
            internal readonly Dictionary<int,double> Uses=new();
            internal double Filled;
            internal string Identity;
            // Only a used road segment imposes its lower marginal ceiling.
            internal int Journey=-1;
            internal bool Road;
            internal double Reserve;
            internal Bid Fallback;
            internal Bid(int key,int priority,double quantity,double surplus,params (int resource,double weight)[] uses)
            {
                if(!Valid(quantity) || double.IsNaN(surplus) || double.IsInfinity(surplus))
                    throw new ArgumentOutOfRangeException();
                Key=key; Priority=priority; Quantity=quantity; Surplus=surplus;
                foreach(var use in uses) Add(use.resource,use.weight);
            }
            internal void Add(int id,double weight)
            {
                Uses.TryGetValue(id,out double old);
                if(id<0 || !(weight>0) || !Valid(old+weight)) throw new ArgumentOutOfRangeException();
                Uses[id]=old+weight;
            }
        }
        static bool Valid(double n)=>n>=0 && !double.IsInfinity(n);
        static int Compare(Bid a,Bid b)
        {
            int p=a.Priority.CompareTo(b.Priority);
            if(p!=0) return p;
            int s=b.Surplus.CompareTo(a.Surplus);
            if(s!=0) return s;
            if(a.Road!=b.Road)return a.Road?1:-1;
            int identity=string.CompareOrdinal(a.Identity,b.Identity);
            return identity!=0?identity:a.Key.CompareTo(b.Key);
        }
        static double Bound(double[] left,Bid b)
        {
            double q=b.Quantity-b.Filled;
            if(b.Journey>=0 && (b.Road || b.Fallback?.Filled>0))
                q=Math.Min(q,Math.Max(0,left[b.Journey]-b.Reserve));
            foreach(var u in b.Uses) q=Math.Min(q,left[u.Key]/u.Value);
            return q;
        }
        static void Move(double[] left,Bid b,double q)
        {
            foreach(var u in b.Uses) left[u.Key]=Math.Max(0,left[u.Key]-q*u.Value);
            b.Filled+=q;
        }
        internal static int Allocate(double[] left,List<Bid> bids,bool redistribute)
        {
            foreach(double n in left) if(!Valid(n)) throw new ArgumentOutOfRangeException();
            foreach(var b in bids)
                foreach(var u in b.Uses)
                    if(u.Key>=left.Length || !Valid(u.Value*b.Quantity)) throw new ArgumentOutOfRangeException();
            bids.Sort(Compare);
            var demand=new double[left.Length];
            var active=new List<Bid>();
            for(int i=0,end;i<bids.Count;i=end)
            {
                var first=bids[i];
                end=i+1;
                while(end<bids.Count && bids[end].Priority==first.Priority && bids[end].Surplus==first.Surplus && bids[end].Road==first.Road) end++;
                if(end==i+1) { Move(left,first,Bound(left,first)); continue; }
                // Freeze the denominator for every tie. Recompute only for
                // routes still eligible after a complementary leg saturates.
                active.Clear();
                for(int j=i;j<end;j++) active.Add(bids[j]);
                while(active.Count>0)
                {
                    int count=0;
                    foreach(var b in active)
                    {
                        if(Bound(left,b)<=Eps) continue;
                        foreach(var u in b.Uses) demand[u.Key]+=(b.Quantity-b.Filled)*u.Value;
                        count++;
                    }
                    if(count==0) break;
                    var amounts=new double[active.Count];
                    for(int j=0;j<active.Count;j++)
                    {
                        var b=active[j];
                        if(Bound(left,b)<=Eps) continue;
                        double ratio=1;
                        foreach(var u in b.Uses) ratio=Math.Min(ratio,left[u.Key]/demand[u.Key]);
                        amounts[j]=(b.Quantity-b.Filled)*ratio;
                    }
                    bool progress=false;
                    for(int j=0;j<active.Count;j++)
                    {
                        var b=active[j];
                        foreach(var u in b.Uses) demand[u.Key]=0;
                        double q=Math.Min(amounts[j],Bound(left,b));
                        if(q>0) { Move(left,b,q); progress=true; }
                    }
                    if(!progress) break;
                    active.RemoveAll(b=>Bound(left,b)<=Eps);
                }
            }
            return redistribute?Improve(left,bids):0;
        }

        // Bound work per incumbent. Count truncated searches for review.
        static int Improve(double[] left,List<Bid> bids)
        {
            const int limit=12;
            var index=new Dictionary<int,List<Bid>>();
            foreach(var b in bids) if(b.Quantity-b.Filled>Eps)
                foreach(var u in b.Uses) if(left[u.Key]/u.Value<=Eps)
                {
                    if(!index.TryGetValue(u.Key,out var list)) index[u.Key]=list=new();
                    list.Add(b);
                }
            int truncated=0;
            var candidates=new List<Bid>();
            foreach(var a in bids)
            {
                if(a.Filled<=Eps || a.Uses.Count<2 || a.Surplus<=0) continue;
                candidates.Clear();
                foreach(var u in a.Uses)
                {
                    if(!index.TryGetValue(u.Key,out var list)) continue;
                    foreach(var b in list)
                    {
                        if(b.Priority!=a.Priority || b==a || b.Surplus<=0 || candidates.Contains(b)) continue;
                        candidates.Add(b);
                        if(candidates.Count>limit) break;
                    }
                    if(candidates.Count>limit) { truncated++; break; }
                }
                if(candidates.Count<2) continue;
                double old=a.Filled,best=old*a.Surplus,bq=0,cq=0;
                Bid winner=null,partner=null;
                Move(left,a,-old);
                int n=Math.Min(limit,candidates.Count);
                for(int i=0;i<n;i++)
                {
                    var b=candidates[i];
                    double q=Bound(left,b);
                    if(q<=Eps) continue;
                    Move(left,b,q);
                    for(int j=0;j<n;j++) if(j!=i)
                    {
                        var c=candidates[j];
                        double t=Bound(left,c),gain=q*b.Surplus+t*c.Surplus;
                        if(t>Eps && gain>best+Eps)
                        { best=gain; winner=b; partner=c; bq=q; cq=t; }
                    }
                    Move(left,b,-q);
                }
                if(winner==null) Move(left,a,old);
                else
                {
                    Move(left,winner,Math.Min(bq,Bound(left,winner)));
                    Move(left,partner,Math.Min(cq,Bound(left,partner)));
                }
            }
            return truncated;
        }

        internal sealed class Gap
        {
            internal int Key;
            internal double Cargo,AdditionalBudget;
            internal readonly Dictionary<int,double> Missing=new();
            internal bool AllocationMiss=>Missing.Count==0;
            internal bool SingleService(int serviceCount)
            {
                foreach(int id in Missing.Keys) return Missing.Count==1 && id<serviceCount;
                return false;
            }
        }
        // Service cells precede physical limits. Later resources are hard
        // eligibility constraints (source, target, funding and policy).
        internal static List<Gap> Diagnose(double[] remaining,List<Bid> bids,int serviceCount,int physicalEnd)
        {
            var left=(double[])remaining.Clone();
            var ordered=new List<Bid>(bids);
            ordered.Sort(Compare);
            var result=new List<Gap>();
            var consumed=new Dictionary<Bid,double>();
            // Feasible alternatives take precedence over hypothetical builds.
            for(int pass=0;pass<=1;pass++)
            foreach(var b in ordered)
            {
                if(b.Surplus<0) continue;
                double need=b.Quantity-b.Filled;
                if(pass==1 && consumed.TryGetValue(b,out double used)) need-=used;
                while(need>Eps)
                {
                    var gap=new Gap { Key=b.Key };
                    double q=need;
                    if(b.Journey>=0 && (b.Road || b.Fallback!=null && consumed.ContainsKey(b.Fallback)))
                        q=Math.Min(q,Math.Max(0,left[b.Journey]-b.Reserve));
                    foreach(var u in b.Uses)
                    {
                        double cap=left[u.Key]/u.Value;
                        if(cap>Eps || u.Key>=physicalEnd) q=Math.Min(q,cap);
                        else gap.Missing.Add(u.Key,u.Value);
                    }
                    if(q<=Eps || (pass==0 && !gap.AllocationMiss)) break;
                    gap.Cargo=q;
                    gap.AdditionalBudget=gap.AllocationMiss?0:q*b.Surplus;
                    foreach(var u in b.Uses)
                        if(gap.Missing.ContainsKey(u.Key)) gap.Missing[u.Key]*=q;
                        else left[u.Key]=Math.Max(0,left[u.Key]-q*u.Value);
                    result.Add(gap);
                    if(pass==0 || b.Road) consumed[b]=q;
                    need-=q;
                }
            }
            return result;
        }
    }
}
