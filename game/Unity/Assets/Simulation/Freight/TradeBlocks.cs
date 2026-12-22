using System;
using System.Collections.Generic;

namespace Ledger.Simulation
{
    // A block is a group of land-connected states with one owner. Its states
    // share one price when merchants plan.
    internal sealed class TradeBlocks
    {
        internal int Count;
        internal int[] Of;             // state -> block
        internal int[] Start,States;   // states of block b: States[Start[b]..Start[b+1])
        internal int[] Nation,Land;    // per block: owner, landmass
        internal int[] PortState;      // most port levels, lowest index on ties, -1 if none
        internal bool[] Steam;
        int[] owners;
        RouteUnits graph;

        // Readers take the blocks as they are, on any thread. A missing or stale
        // set is built completely before one assignment publishes it.
        internal static TradeBlocks For(NativeWorld w)
        {
            var owner=w.Column<int>(w.State["states"]["nation"]);
            var blocks=w.Blocks;
            if(blocks!=null && blocks.Matches(owner))return blocks;
            blocks=new TradeBlocks(RouteUnits.For(NativeData.Tables(w.Data)),owner);
            blocks.Ports(w);
            return w.Blocks=blocks;
        }

        // The weekly planner alone brings ports and sailing times up to date.
        internal static TradeBlocks Plan(NativeWorld w)
        {
            var blocks=For(w);
            blocks.Ports(w);
            blocks.Overseas(NativeData.Tables(w.Data));
            return blocks;
        }

        bool Matches(int[] owner)
        {
            if(owners.Length!=owner.Length)return false;
            for(int i=0;i<owner.Length;i++)if(owners[i]!=owner[i])return false;
            return true;
        }

        TradeBlocks(RouteUnits units,int[] owner)
        {
            graph=units; owners=(int[])owner.Clone();
            int S=owner.Length;
            var land=new int[S];
            Array.Fill(land,-1);
            Of=new int[S]; Array.Fill(Of,-1);
            States=new int[S];
            var stack=new Stack<int>();
            int lands=0;
            for(int root=0;root<S;root++)
            {
                if(land[root]>=0)continue;
                stack.Push(root); land[root]=lands;
                while(stack.Count>0)
                {
                    int s=stack.Pop();
                    foreach(int l in units.Connected(s))
                    {
                        var leg=units.GetLeg(l);
                        int next=leg.From==s ? leg.To : leg.From;
                        if((uint)next>=(uint)S || land[next]>=0)continue;
                        land[next]=lands; stack.Push(next);
                    }
                }
                lands++;
            }
            var start=new List<int>(); var nation=new List<int>(); var mass=new List<int>();
            int count=0;
            for(int root=0;root<S;root++)
            {
                if(Of[root]>=0)continue;
                start.Add(count); nation.Add(owner[root]); mass.Add(land[root]);
                int block=nation.Count-1;
                // Depth first, neighbours in table order, so near states trade first.
                stack.Push(root);
                while(stack.Count>0)
                {
                    int s=stack.Pop();
                    if(Of[s]>=0)continue;
                    Of[s]=block; States[count++]=s;
                    var legs=units.Connected(s);
                    for(int i=legs.Length-1;i>=0;i--)
                    {
                        var leg=units.GetLeg(legs[i]);
                        int next=leg.From==s ? leg.To : leg.From;
                        if((uint)next<(uint)S && Of[next]<0 && owner[next]==owner[s])stack.Push(next);
                    }
                }
            }
            start.Add(count);
            Count=nation.Count; Start=start.ToArray(); Nation=nation.ToArray(); Land=mass.ToArray();
            PortState=new int[Count]; Steam=new bool[Count];
        }

        double[] levels;
        readonly HashSet<int> steamPorts=new HashSet<int>();
        void Ports(NativeWorld w)
        {
            if(levels==null)levels=new double[Of.Length];
            Array.Clear(levels,0,levels.Length);
            steamPorts.Clear();
            foreach(var (s,b) in NativeRoutes.Transport(w).Ports)
            {
                double open=NativeRoutes.Open(b);
                levels[s]+=open;
                var method=b["method"];
                if(open>0 && method!=null && method.Type==Newtonsoft.Json.Linq.JTokenType.String &&
                    Scalar.Text(method).IndexOf("sail",StringComparison.OrdinalIgnoreCase)<0)steamPorts.Add(s);
            }
            for(int b=0;b<Count;b++)
            {
                int best=-1;
                for(int i=Start[b];i<Start[b+1];i++)
                {
                    int s=States[i];
                    if(levels[s]>0 && (best<0 || levels[s]>levels[best] || levels[s]==levels[best] && s<best))best=s;
                }
                PortState[b]=best; Steam[b]=best>=0 && steamPorts.Contains(best);
            }
        }

        internal bool Reach(int a,int b) => Land[a]==Land[b] || PortState[a]>=0 && PortState[b]>=0;

        internal int Weeks(int a,int b)
        {
            if(a==b)return 1;
            if(Land[a]==Land[b])return 2;
            double sail=graph.SeaHopWeeks(PortState[a],PortState[b]);
            return (int)Math.Ceiling(Steam[a] ? sail/2 : sail)+1;
        }

        // Sailing weeks between a block's port and a region, or -1 if none.
        internal double[] Sail;        // block*regions
        internal int Regions;
        internal void Overseas(GameTables t)
        {
            Regions=t.Has("overseas_regions") ? t["overseas_regions"].Count : 0;
            if(Sail==null || Sail.Length!=Count*Regions)Sail=new double[Count*Regions];
            for(int b=0;b<Count;b++)
                for(int r=0;r<Regions;r++)
                {
                    double weeks=-1;
                    int port=PortState[b];
                    if(port>=0 && t["states"][port]["seaZone"] is Newtonsoft.Json.Linq.JToken zone &&
                        zone.Type==Newtonsoft.Json.Linq.JTokenType.String)
                        weeks=Scalar.OptionalReal(t["overseas_regions"][r]["sailWeeks"]?[(string)zone])??-1;
                    Sail[b*Regions+r]=weeks;
                }
        }
        internal int WeeksOverseas(int block,int region)
        {
            double sail=Sail[block*Regions+region];
            return sail<0 ? -1 : (int)Math.Ceiling(Steam[block] ? sail/2 : sail)+1;
        }
    }
}
