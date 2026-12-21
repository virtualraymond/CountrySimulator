using System;
using System.Collections.Generic;
using System.Linq;
using static Ledger.Simulation.FreightBundles;

internal static class BundleChecks
{
    static void Check(bool ok)
    {
        if(!ok) throw new Exception("Freight bundle regression");
    }

    // Tiny integer worlds. Solve in legal priority order, preserving every
    // higher class score before comparing the next class.
    static double[] Oracle(List<Bid> bids,double[] available)
    {
        var best=new double[2];
        var score=new double[2];
        void Search(int i)
        {
            if(i==bids.Count)
            {
                if(score[0]>best[0] || score[0]==best[0] && score[1]>best[1])
                    score.CopyTo(best,0);
                return;
            }
            var b=bids[i];
            for(int q=0;q<=b.Quantity;q++)
            {
                if(b.Uses.Any(u=>u.Value*q>available[u.Key])) break;
                foreach(var u in b.Uses) available[u.Key]-=q*u.Value;
                score[b.Priority]+=q*b.Surplus;
                Search(i+1);
                score[b.Priority]-=q*b.Surplus;
                foreach(var u in b.Uses) available[u.Key]+=q*u.Value;
            }
        }
        Search(0);
        return best;
    }

    internal static void Run()
    {
        foreach(bool priority in new[]{false,true})
        foreach(bool reverse in new[]{false,true})
        foreach(bool improve in new[]{false,true})
        {
            var bids=new List<Bid> { new(0,priority?0:1,1,9,(0,1),(1,1)),
                new(1,1,1,6,(0,1)),new(2,1,1,6,(1,1)) };
            if(reverse) bids.Reverse();
            double[] left={1,1};
            var optimum=Oracle(bids,left);
            Allocate(left,bids,improve);
            double earned=bids.Sum(b=>b.Surplus*b.Filled);
            Check(optimum.Sum()-earned==(!priority && !improve?3:0));
            Check(earned==(priority || !improve?9:12));
            Check(left.All(x=>x==0));
            Check(bids.All(b=>b.Filled==b.Quantity || b.Uses.Any(u=>left[u.Key]<u.Value)));
        }
        var equal=new List<Bid>{new(1,0,8,1,(0,.25),(0,.75)),new(0,0,8,1,(0,1))};
        Allocate(new[]{10d},equal,true);
        Check(equal.All(b=>b.Filled==5));
        // Independent fixed-ticket cases. The one high bid cannot carry
        // the other 99 units above their own reservation value.
        foreach(bool reverse in new[]{false,true})
        {
            var rich=new Bid(0,1,1,100,(0,1));
            var ordinary=new Bid(1,1,99,1,(0,1));
            var recurring=new Bid(2,1,49,2,(0,1));
            var pool=new List<Bid>{rich,ordinary,recurring};
            if(reverse)pool.Reverse();
            Allocate(new[]{50d},pool,true);
            Check(rich.Filled==1 && recurring.Filled==49 && ordinary.Filled==0);
            var ties=new List<Bid>{new(0,1,8,1,(0,1)),new(1,1,8,1,(0,1))};
            if(reverse)ties.Reverse();
            Allocate(new[]{6d},ties,true);
            Check(ties.All(x=>x.Filled==3));
        }
        var partial=new Bid(1,1,100,1,(0,1),(1,1),(2,1));
        var routes=new List<Bid>{partial};
        double[] capacity={4,70,100};
        Allocate(capacity,routes,true);
        var gaps=Diagnose(capacity,routes,2,2);
        Check(partial.Filled==4 && gaps.Count==2 && gaps[0].Missing[0]==66 &&
            gaps[1].Cargo==30 && gaps[1].Missing.Count==2 && capacity[1]==66);
        var rival=new Bid(2,1,100,1,(0,1),(2,1));
        routes.Add(rival);
        Check(Diagnose(new[]{0d,100,10},routes,2,2).Sum(g=>g.Cargo)==10);
        var fractional=new Bid(3,1,1,1,(0,2));
        Allocate(new[]{.5},new(){fractional},true);
        Check(fractional.Filled==.25);
    }
}
