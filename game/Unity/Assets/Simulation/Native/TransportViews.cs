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
        static bool Own(NativeWorld w,int n,int s) => At(w,w.State["states"]["nation"],s)==n;
        static string Name(JToken row) => (string)row["name"]??(string)row["id"];
        static bool On(JToken x) => x!=null && x.Type!=JTokenType.Null && (x.Type==JTokenType.String ?
            !string.IsNullOrEmpty((string)x) : (bool)x);
        static double Open(JToken b) => On(b["mothballed"])?0:Math.Max(0,(double)b["capacity"]-Math.Max(0,(double?)b["moth"]??0));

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

        static readonly string[] Kinds={"haulage","railfreight","shipping","port"};
        static readonly string[] Words={"Haulage short","Rail freight short","Shipping short","Port full"};
        static readonly string[] Builds={"wagonyard","railway","port","port"};
        static readonly string[] Modes={"road","river","canal","rail","coast","sea"};

        // A compact report snapshot. Never carry mutable settlement rows or their paths to the UI.
        public readonly struct FreightLink
        {
            public readonly string Key,From,To,Cargo,Good,Trader;
            public readonly int ModeMask;
            public readonly double? Shipped,Cost;
            internal FreightLink(TradeRow r,GameTables t,int destination,double[] par,int player)
            {
                string Place(int end)=>end>=0?Name(t["states"][end]):
                    t.Has("overseas_regions") && ~end<t["overseas_regions"].Count?Name(t["overseas_regions"][~end]):"Overseas";
                From=Place(r.Src);To=Place(r.Dst);
                Cargo=Name(t["goods"][r.Good]);Good=(string)t["goods"][r.Good]["id"];
                Trader=Name(t["nations"][r.Nation]);
                Key=r.Key??NativeRoutes.Key(t,r.Nation,r.Src,r.Dst,r.Good);
                Shipped=r.Avg;
                Cost=r.FreightQuote*Tariffs.FxRate(par,destination,player);
                int mask=r.Path?.Sea==null?0:1<<RouteUnits.Sea;
                if(r.Path?.Modes!=null)
                    foreach(int mode in r.Path.Modes)
                        if((uint)mode<Modes.Length)mask|=1<<mode;
                ModeMask=mask;
            }
        }

        static void ReadNetwork(NativeWorld w,int n,GameTables t,JObject view)
        {
            var links=new List<FreightLink>();
            var ownership=w.Column(w.State["states"]["nation"]);
            int Owner(int state)=>state<0?Tariffs.Gold:NativeWorld.IntegerAt(ownership,state);
            var par=w.State["nations"]["par"] is JObject marker?D(w,marker):null;
            // Same live and national filters as TradeViews. Freight includes domestic shipments.
            foreach(var r in TradeRows.Get(w))
            {
                if(!(r.Flow>0) || !string.IsNullOrEmpty(r.Blocked))continue;
                int to=Owner(r.Dst);
                if(r.Nation==n || to==n || Owner(r.Src)==n)
                    links.Add(new FreightLink(r,t,to,par,n));
            }
            view.AddAnnotation(links);
        }

        static void Freight(NativeWorld w,int n,GameTables t,Recipes recipes,JObject view)
        {
            var state=w.State;
            ReadNetwork(w,n,t,view);
            var legs=state["legs"];
            var needs=new List<JObject>();
            var detours=new List<JObject>();
            double other=0;
            if(legs?["held"] is JObject held)
            {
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
                var amounts=D(w,held);
                // Many states can lack carriers at once, so list the buildings a single time.
                var here=state["buildings"].Cast<JObject>().Where(b=>Array.IndexOf(Builds,(string)b["type"])>=0)
                    .ToLookup(b=>((int)b["state"],(string)b["type"]));
                var points=legs["shortPts"] is JObject sp?D(w,sp):null;
                for(int s=0;s<t["states"].Count;s++)
                {
                    var row=t["states"][s];
                    var foreign=new List<double>();
                    for(int j=0;j<4;j++)
                    {
                        double goods=amounts[s*4+j];
                        if(!(goods>=.5)) continue;
                        if(!Own(w,n,s)) { foreign.Add(goods);continue; }
                        string build=Builds[j],kind=Kinds[j];
                        int k=recipes.ServiceIndex(kind);
                        double Per(JObject b) => recipes.ForBuilding(b).Outputs.FirstOrDefault(x=>x.IsService && x.Index==k)?.PerCapacity??0;
                        double idle=0,per=0;
                        foreach(JObject b in here[(s,build)])
                        {
                            if(j!=3) per=Math.Max(per,Per(b));
                            if(!On(b["closed"])) idle+=Math.Max(0,((double?)b["levels"]??0)-Open(b));
                        }
                        if(j!=3 && !(per>0)) per=Per(new JObject {["type"]=build});
                        double shortage=j==3?goods:points?[s*3+j]??0;
                        double want=per>0?Math.Max(1,Math.Ceiling(shortage/per)):1;
                        coming.TryGetValue((s,build),out double already);
                        double levels=Math.Max(0,want-already);
                        var def=t.Find("buildings",build);
                        // The only finite freight limit is zero for a port without a harbour.
                        bool inland=build=="port" && def?["output"]?.Type!=JTokenType.String && !((double?)row["harbour"]>0);
                        needs.Add(JObject.FromObject(new {state=(string)row["id"],name=Name(row),s,kind,word=Words[j],build,
                            buildName=(string)def?["name"]??build,goods,@short=shortage,levels=inland?0:levels,want,coming=already,
                            blocked=inland?levels:0,room=inland?(int?)0:null,idle=Math.Floor(idle+1e-6),mine=true}));
                    }
                    foreach(double q in foreign.OrderByDescending(x=>x)) other+=q;
                }
            }
            if(legs?["over"] is JObject over)
            {
                var use=D(w,over);
                int i=0;
                foreach(var row in t.Rows("legs"))
                {
                    int a=t["states"].IndexOf((string)row["from"]),b=t["states"].IndexOf((string)row["to"]);
                    int offset=i++*Modes.Length;
                    if(!Own(w,n,a) && !Own(w,n,b)) continue;
                    var modes=new List<string>();
                    double used=0;
                    for(int m=1;m<=3;m++) if(use[offset+m]>0) { used+=use[offset+m];modes.Add(Modes[m]); }
                    if(used>0) detours.Add(JObject.FromObject(new {from=Name(t["states"][a]),to=Name(t["states"][b]),
                        modes=string.Join(", ",modes),used,fromId=(string)row["from"],toId=(string)row["to"]}));
                }
            }
            view["needs"]=new JArray(needs.OrderByDescending(x=>(double)x["goods"]).ThenBy(x=>(string)x["state"],StringComparer.InvariantCulture));
            view["detours"]=new JArray(detours.OrderByDescending(x=>(double)x["used"]).Take(10));
            view["other"]=other;
            view["freeFreight"]=(bool?)state["trade"]?["freeFreight"]==true;
            view["eventsOff"]=state["politics"] is JObject p?(bool?)(((int?)p["eventsOff"]??1)==1):null;
        }
    }
}
