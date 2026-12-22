using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class TransportViews
    {
        readonly List<(int week,double[] purse,double[] price,double[] par)> history =
            new List<(int,double[],double[],double[])>();

        static int At(NativeWorld w,JToken marker,int i) => NativeWorld.IntegerAt(w.Column(marker), i);
        static double[] D(NativeWorld w,JToken marker) => w.Column<double>(marker);
        static string Name(JToken row) => (string)row["name"]??(string)row["id"];
        static bool On(JToken x) => x!=null && x.Type!=JTokenType.Null && (x.Type==JTokenType.String ?
            !string.IsNullOrEmpty((string)x) : (bool)x);

        public void Record(NativeWorld w,int n,JObject scratch,JArray reasons)
        {
            if(!(w.State["continent"]?["overseas"] is JObject o)) return;
            int week=(int)w.State["week"];
            if(history.Count>0 && history[history.Count-1].week==week) history.RemoveAt(history.Count-1);
            double[] Copy(JToken x) => x is JObject?(double[])D(w,x).Clone():Array.Empty<double>();
            history.Add((week,Copy(o["purse"]),Copy(o["price"]),Copy(w.State["nations"]["par"])));
            if(history.Count>52) history.RemoveAt(0);
        }

        public void Read(NativeWorld w,int n,string panel,JObject view)
        {
            string route=panel?.Split('|')[0];
            if(route!="ui/freight" && route!="ui/overseas") return;
            var t=NativeData.Tables(w.Data);
            var recipes=Recipes.Shared(t);
            if(route=="ui/freight") Freight(w,n,t,recipes,view);
            else Overseas(w,n,t,recipes,view);
        }

        // A compact report snapshot of this week's shipments.
        public readonly struct FreightLink
        {
            public readonly string Key,From,To,Cargo,Good,Trader;
            public readonly int ModeMask;          // 1 land, 2 sea
            public readonly double? Shipped,Cost;
            internal FreightLink(string key,string from,string to,string cargo,string good,string trader,int mask,double shipped,double cost)
            { Key=key;From=from;To=to;Cargo=cargo;Good=good;Trader=trader;ModeMask=mask;Shipped=shipped;Cost=cost; }
        }

        static void ReadNetwork(NativeWorld w,int n,GameTables t,Shortage shortage,JObject view)
        {
            var links=new List<FreightLink>();
            var owners=w.Column<int>(w.State["states"]["nation"]);
            var par=w.State["nations"]["par"] is JObject marker?D(w,marker):null;
            var blocks=shortage.Blocks;
            var units=RouteUnits.For(t);
            int Owner(int state)=>state<0?Tariffs.Gold:owners[state];
            string Place(int end)=>end>=0?Name(t["states"][end]):
                t.Has("overseas_regions") && ~end<t["overseas_regions"].Count?Name(t["overseas_regions"][~end]):"Overseas";
            var list=ShipmentList.Get(w);
            for(int k=0;k<list.Count;k++)
            {
                ref var r=ref list.Rows[k];
                if(!(r.Bought>0))continue;
                int from=Owner(r.Src),to=Owner(r.Dst);
                if(r.Nation!=n && from!=n && to!=n)continue;
                bool sea=r.Src<0 || r.Dst<0 || blocks.Land[blocks.Of[r.Src]]!=blocks.Land[blocks.Of[r.Dst]];
                // Each half is quoted in the money of its own state.
                double fee=units.BulkAt(r.Good)*(r.HalfOut*Tariffs.FxRate(par,from,n)+r.HalfIn*Tariffs.FxRate(par,to,n));
                links.Add(new FreightLink(r.Nation+":"+r.Src+":"+r.Dst+":"+r.Good,Place(r.Src),Place(r.Dst),
                    Name(t["goods"][r.Good]),(string)t["goods"][r.Good]["id"],Name(t["nations"][r.Nation]),
                    sea?2:1,r.Bought,fee));
            }
            view.AddAnnotation(links);
        }

        static void Freight(NativeWorld w,int n,GameTables t,Recipes recipes,JObject view)
        {
            var state=w.State;
            var shortage=new Shortage(w);
            ReadNetwork(w,n,t,shortage,view);
            var infra=shortage.Infra;
            var coming=new Dictionary<(int,string),double>();
            void Add(JToken item)
            {
                var key=((int)item["state"],(string)item["type"]);
                coming.TryGetValue(key,out double prev);
                coming[key]=prev+((double?)item["size"]??0);
            }
            foreach(var x in state["sites"] as JArray??new JArray())
                if(x is JObject && !On(x["done"]) && !On(x["abandoned"]) && !On(x["retool"])) Add(x);
            foreach(var x in state["fiscal"]?["queue"] as JArray??new JArray()) Add(x);
            var rows=new List<JObject>();
            var owners=w.Column<int>(state["states"]["nation"]);
            for(int s=0;s<owners.Length;s++)
            {
                if(owners[s]!=n)continue;
                var row=t["states"][s];
                double supply=infra.Supply(s),used=infra.Used[s];
                JObject Option(string type)
                {
                    coming.TryGetValue((s,type),out double queued);
                    return new JObject { ["can"]=NativeConstruction.BuildingOpen(w,n,type) && NativeConstruction.OrderRoom(w,s,type)>=1,
                        ["coming"]=queued };
                }
                bool full=infra.Full(s);
                rows.Add(new JObject { ["state"]=(string)row["id"],["name"]=Name(row),["s"]=s,
                    ["used"]=used,["supply"]=supply,["basic"]=infra.Basic[s],["rail"]=infra.Rail[s],["port"]=infra.Port[s],
                    ["fee"]=infra.Half[s],["full"]=full,["build"]=full?shortage.Relief(s):null,
                    ["railway"]=Option("railway"),["harbour"]=Option("port") });
            }
            view["states"]=new JArray(rows.OrderByDescending(x=>(bool)x["full"])
                .ThenByDescending(x=>(double)x["supply"]>0?(double)x["used"]/(double)x["supply"]:0)
                .ThenBy(x=>(string)x["state"],StringComparer.InvariantCulture));
            view["eventsOff"]=state["politics"] is JObject p?(bool?)(((int?)p["eventsOff"]??1)==1):null;
        }
    }
}
