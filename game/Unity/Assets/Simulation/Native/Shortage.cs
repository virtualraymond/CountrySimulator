using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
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
