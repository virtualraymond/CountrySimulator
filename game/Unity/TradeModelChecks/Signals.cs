using System;
using System.Linq;
using Ledger.Simulation;

// What reports say about cargo that found no carrier.
static class FreightSignals
{
    static int failed;
    static void Is(string name,double actual,double wanted)
    {
        bool ok=Math.Abs(actual-wanted)<=1e-9*Math.Max(1,Math.Abs(wanted));
        if(!ok)failed++;
        Console.WriteLine($"{(ok?"pass":"FAIL")} {name}: {actual} {(ok?"":"wanted "+wanted)}");
    }

    // Two services markets a state would have: 0 road, 1 rail, 2 ship.
    static readonly int[] slots={0,1,2};
    sealed class Trip { internal double Wish,Order,Waiting,Rank; internal bool Cash=true; internal (int cell,double use)[] Legs; }

    static (double[] turned,double[] held,double[] demand) Book(double[] room,params Trip[] trips)
    {
        int n=trips.Length; var b=new FreightBookings();
        b.Begin(n,1);
        for(int k=0;k<n;k++)
        {
            b.Open(0,k);
            foreach(var leg in trips[k].Legs)b.Add(0,leg.cell,leg.use);
            b.Close(0,k,trips[k].Order+trips[k].Waiting,room,trips[k].Cash);
        }
        double[] X(Func<Trip,double> f)=>trips.Select(f).ToArray();
        double[] order=X(t=>t.Order),wait=X(t=>t.Waiting),held=new double[room.Length/3*4];
        b.Book(X(t=>t.Rank),order,wait,room,n,1);
        var demand=(double[])b.Leftover(order,X(t=>t.Wish),wait,X(_=>1),room.Length,slots,held).Clone();
        return (b.Turned.Take(n).ToArray(),held,demand);
    }

    internal static int Run()
    {
        var a=Book(new double[]{0,0,0},new Trip{Wish=10,Legs=new[]{(0,2d)}});
        Is("no carrier turns all away",a.turned[0],10); Is("on the road of its state",a.held[0],10); Is("demand still counts it",a.demand[0],20);

        a=Book(new double[]{8,0,0},new Trip{Wish=10,Order=4,Legs=new[]{(0,2d)}});
        Is("a small market carries part",a.turned[0],6);

        a=Book(new double[]{20,0,0},new Trip{Wish=10,Order=10,Rank=2,Legs=new[]{(0,2d)}},new Trip{Wish=5,Order=5,Rank=1,Legs=new[]{(0,2d)}});
        Is("best cargo goes",a.turned[0],0); Is("the rest is turned away",a.turned[1],5);

        a=Book(new double[]{0,0,0, 0,0,0, 99,0,0},new Trip{Wish=10,Legs=new[]{(0,1d),(3,1d),(6,1d)}});
        Is("two missing legs share",a.held[0],5); Is("two missing legs share again",a.held[4],5); Is("a served leg is not blamed",a.held[8],0);

        a=Book(new double[]{0,0,0, 0,0,0},new Trip{Wish=8,Legs=new[]{(1,.75),(4,.25)}});
        Is("both rail sellers",a.held[1]+a.held[5],8); Is("rail is not road",a.held[0],0);

        a=Book(new double[]{50,0,0, 0,0,0},new Trip{Wish=8,Legs=new[]{(0,1d),(5,1d)}});
        Is("the sea leg",a.held[6],8);

        a=Book(new double[]{50,0,0},new Trip{Wish=8,Order=8,Cash=false,Legs=new[]{(0,1d)}});
        Is("no cash is not freight",a.turned[0],0);

        a=Book(new double[]{50,0,0},new Trip{Wish=60,Order=60,Rank=2,Legs=new[]{(0,1d)}},new Trip{Wish=9,Order=9,Cash=false,Rank=1,Legs=new[]{(0,1d)}});
        Is("no cash beside a full market",a.turned[1],0); Is("the funded one is still short",a.turned[0],10);

        a=Book(new double[]{3,0,0},new Trip{Waiting=8,Legs=new[]{(0,1d)}});
        Is("goods that already wait",a.turned[0],5);

        // Many trips: state totals equal trip totals.
        var random=new Random(7); int S=40; var room=Enumerable.Range(0,S*3).Select(_=>random.NextDouble()<.6?0:random.NextDouble()*200).ToArray();
        var many=Enumerable.Range(0,20000).Select(_=>new Trip{Wish=random.NextDouble()*20,Order=random.NextDouble()*15,Rank=random.NextDouble(),Cash=random.NextDouble()<.9,
            Legs=Enumerable.Range(0,1+random.Next(5)).Select(_=>(random.Next(S*3),.1+random.NextDouble())).ToArray()}).ToArray();
        a=Book(room,many); var again=Book(room,many);
        Is("state totals equal trip totals",Math.Round(a.held.Sum(),6),Math.Round(a.turned.Sum(),6));
        Is("the same every time",a.held.Zip(again.held,(x,y)=>x==y?0:1).Sum(),0);
        Is("ports are left alone",Enumerable.Range(0,S).Sum(s=>a.held[s*4+3]),0);
        Console.WriteLine(failed==0?"all signals pass":failed+" failed");
        return failed==0?0:1;
    }
}
