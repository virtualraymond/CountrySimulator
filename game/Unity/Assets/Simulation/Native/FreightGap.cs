using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // What one unit of cargo needs from each freight market on its way. The
    // planner limits routes with it and reports name the weakest leg with it.
    internal sealed class FreightGap
    {
        internal const int Most=48;
        internal static readonly string[] Services={"haulage","railfreight","shipping"};
        internal static readonly string[] Buildings={"wagonyard","railway","port"};

        // Markets are numbered state times three, plus road, rail or ship.
        // Several legs may use one market, so their needs are added.
        internal static int Needs(RouteUnits graph,RouteCosts.Book book,RouteUnits.Route path,RouteUnits.Steps units,
            double seaUnits,Span<int> markets,Span<double> needs)
        {
            int n=0;
            for(int i=0;i<path.Legs.Length;i++)
            {
                int mode=(path.LegMode??path.Modes)[i],start=units.Start[i],l=path.Legs[i];
                double here=RouteUnits.StepUnits(units,path,i,mode),share=path.LegMode==null ? 1 : path.LegShare?[i]??1;
                if(mode==RouteUnits.Rail && book.LegacyRail[l]==0 && book.RailCapacity[l]>0)
                {
                    var edge=graph.GetLeg(l);
                    double a=book.RailWeight[l*2],b=book.RailWeight[l*2+1];
                    bool both=a>0 && b>0;
                    Add(markets,needs,ref n,b>a ? edge.To : edge.From,1,here*share*(both ? Math.Max(a,b) : 1));
                    if(both)Add(markets,needs,ref n,b>a ? edge.From : edge.To,1,here*share*Math.Min(a,b));
                }
                else Add(markets,needs,ref n,start,mode==RouteUnits.Rail ? 1 : mode>=RouteUnits.Coast ? 2 : 0,here*share);
                if(share<1)Add(markets,needs,ref n,start,0,units.Road[i]*(1-share));
            }
            if(path.Sea!=null)Add(markets,needs,ref n,path.Sea.Port,2,seaUnits*(path.Sea.Steam ? 1 : .5));
            return n;
        }

        static void Add(Span<int> markets,Span<double> needs,ref int n,int state,int kind,double amount)
        {
            if(!(amount>0))return;
            int market=state*3+kind;
            for(int i=0;i<n;i++)if(markets[i]==market){needs[i]+=amount;return;}
            if(n==markets.Length)throw new InvalidOperationException("Freight path is too long");
            markets[n]=market; needs[n++]=amount;
        }

        readonly RouteUnits graph;
        readonly RouteCosts.Book book;
        readonly double[] room,refused;
        readonly int[] service=new int[3];
        readonly int width,nation;

        // Reports only. Null when the campaign has no freight record yet.
        internal static FreightGap Read(NativeWorld w,RouteUnits graph,RouteCosts.Book book,int nation)
        {
            if(!(w.State["services"]?["room"] is JObject marker))return null;
            var names=NativeServices.Names(NativeData.Tables(w.Data));
            var room=w.Column<double>(marker);
            return names.Length==0 || room.Length!=names.Length*book.Nation.Length ? null : new FreightGap(graph,book,room,
                w.State["legs"]?["heldWk"] is JObject lost ? w.Column<double>(lost) : null,names,nation);
        }

        FreightGap(RouteUnits graph,RouteCosts.Book book,double[] room,double[] refused,string[] names,int nation)
        {
            this.graph=graph; this.book=book; this.room=room; this.refused=refused; this.nation=nation; width=names.Length;
            for(int i=0;i<3;i++)service[i]=Array.IndexOf(names,Services[i]);
        }

        internal struct Leg
        {
            internal int State,Kind,Missing;
            // Goods a week that this leg could carry with nothing else on it.
            internal double Room;
            internal bool Closed => Room<FlowPlanning.Minimum;
        }

        // The weakest leg. Among legs with no carriers at all, the reader's own
        // state comes first because the reader can build there. When carriers
        // refused goods, room alone does not say where, since other cargo uses
        // it. Then the leg with the most refused for its room is the weakest.
        internal Leg? Weakest(RouteUnits.Route path,RouteUnits.Steps units,double seaUnits,bool turned)
        {
            Span<int> markets=stackalloc int[Most]; Span<double> needs=stackalloc double[Most];
            int n=Needs(graph,book,path,units,seaUnits,markets,needs),missing=0;
            Leg? worst=null;
            bool own=false;
            double load=0;
            for(int i=0;i<n;i++)
            {
                int state=markets[i]/3,kind=markets[i]%3;
                if(service[kind]<0)continue;
                var leg=new Leg { State=state,Kind=kind,Room=room[state*width+service[kind]]/needs[i] };
                bool mine=book.Nation[state]==nation;
                if(leg.Closed)missing++;
                double heavy=turned && !leg.Closed && refused!=null ? refused[state*4+kind]/leg.Room : 0;
                if(worst is Leg old && !(old.Closed ? leg.Closed && mine && !own :
                    leg.Closed || (heavy!=load ? heavy>load : leg.Room<old.Room)))continue;
                worst=leg; own=mine; load=heavy;
            }
            if(worst is Leg found){found.Missing=missing; return found;}
            return null;
        }

        internal JObject Report(GameTables t,Leg? leg) => leg is Leg x ? new JObject {
            ["state"]=(string)t["states"][x.State]["id"],["service"]=Services[x.Kind],["build"]=Buildings[x.Kind],
            ["mine"]=book.Nation[x.State]==nation,["room"]=x.Room,["missing"]=x.Missing } : null;
    }
    // Why a state is short of a good. Reports only.
    internal sealed class Shortage
    {
        internal const string Full="Infrastructure full",NoPort="No port",Blocked="Blocked",
            SoldOut="Supply short",Unpaid="No profit";

        internal struct Why
        {
            internal string Cause,Block,Build;    // Build: what would help, or null
            internal int At;                      // state to build in, -1 if none
            internal bool Abroad;                 // no port: it is the sources that lack one
        }

        readonly NativeWorld w;
        readonly GameTables t;
        readonly int goods;
        readonly Tariffs.Policy policy;
        readonly double[] made,shelf;
        readonly Dictionary<long,(double Order,double Bought,int Full)> incoming=new Dictionary<long,(double,double,int)>();
        readonly Dictionary<int,List<int>> holders=new Dictionary<int,List<int>>();
        internal readonly Infrastructure.Reading Infra;
        internal readonly TradeBlocks Blocks;

        internal Shortage(NativeWorld world)
        {
            w=world; t=NativeData.Tables(w.Data);
            goods=Scalar.Integer(w.State["dims"]["nGoods"]);
            Infra=Infrastructure.Report(w);
            Blocks=TradeBlocks.For(w);
            var trade=w.State["trade"];
            if((trade?["overrides"] as JArray)?.Count>0 || (trade?["exceptions"] as JArray)?.Count>0)
                policy=new Tariffs.Policy(t,trade["overrides"],trade["exceptions"]);
            made=w.State["flows"]?["made"] is JObject m ? w.Column<double>(m) : null;
            shelf=w.State["stocks"]?["qty"] is JObject q ? w.Column<double>(q) : null;
            if(trade==null)return;
            var list=ShipmentList.Get(w);
            for(int k=0;k<list.Count;k++)
            {
                ref var r=ref list.Rows[k];
                if(r.Dst<0)continue;
                long key=(long)r.Dst*goods+r.Good;
                if(!incoming.TryGetValue(key,out var sum))sum=(0,0,-1);
                sum.Order+=r.Order; sum.Bought+=r.Bought;
                if(r.Src>=0 && Infra.Full(r.Src))sum.Full=r.Src;
                incoming[key]=sum;
            }
        }

        internal bool Coastal(int s) => t["states"][s]["seaZone"] is JToken zone && zone.Type!=JTokenType.Null;

        // What a full state can build: a port where its block has none, else a
        // railway its owner knows, else a port. Null inland without railways.
        internal string Relief(int s)
        {
            if(Coastal(s) && Blocks.PortState[Blocks.Of[s]]<0)return "port";
            int n=Blocks.Nation[Blocks.Of[s]];
            if(n>=0 && NativeConstruction.BuildingOpen(w,n,"railway"))return "railway";
            return Coastal(s) ? "port" : null;
        }

        List<int> Holders(int g)
        {
            if(holders.TryGetValue(g,out var found))return found;
            holders[g]=found=new List<int>();
            for(int s=0;s<Blocks.Of.Length;s++)
            {
                int i=s*goods+g;
                if((made?[i]??0)>0 || (shelf?[i]??0)>0)found.Add(s);
            }
            return found;
        }

        internal Why Find(int s,int g)
        {
            incoming.TryGetValue((long)s*goods+g,out var sum);
            if(!incoming.ContainsKey((long)s*goods+g))sum.Full=-1;
            int full=Infra.Full(s) ? s : sum.Full;
            if(full>=0)return new Why { Cause=Full,At=full,Build=Relief(full) };
            int home=Blocks.Of[s],to=Blocks.Nation[home];
            bool reached=false,cut=false;
            string block=null;
            foreach(int src in Holders(g))
            {
                if(src==s)continue;
                int from=Blocks.Of[src];
                if(!Blocks.Reach(from,home)){cut=true;continue;}
                string barred=Blocks.Nation[from]==to ? null : policy?.Block(Blocks.Nation[from],to,-1,g);
                barred??=policy?.Block(Blocks.Nation[from],to,src,g);
                if(barred!=null){block=barred;continue;}
                reached=true;
                break;
            }
            if(!reached && cut && Blocks.PortState[home]<0)
            {
                int at=-1;
                for(int i=Blocks.Start[home];i<Blocks.Start[home+1] && at<0;i++)
                    if(Coastal(Blocks.States[i]))at=Blocks.States[i];
                return new Why { Cause=NoPort,At=at,Build=at<0 ? null : "port" };
            }
            if(!reached && cut && block==null)return new Why { Cause=NoPort,At=-1,Abroad=true };
            if(!reached && block!=null)return new Why { Cause=Blocked,Block=block,At=-1 };
            return new Why { Cause=!reached || sum.Order>.01 && sum.Bought<sum.Order*.95 ? SoldOut : Unpaid,At=-1 };
        }
    }
}
