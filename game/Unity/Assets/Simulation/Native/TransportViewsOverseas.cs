using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class TransportViews
    {
        static double Par(double[] values,int n) => n>=0 && n<values.Length && values[n]!=0?values[n]:1;
        static double Sail(JToken region,JToken state)
        {
            string zone=(string)state["seaZone"];
            return string.IsNullOrEmpty(zone)?-1:(double?)region["sailWeeks"]?[zone]??-1;
        }

        static JObject Migration(NativeWorld w,GameTables t,int[] own,double par)
        {
            var pop=w.State["pop"];
            if(!On(pop?["on"])) return new JObject {["on"]=false};
            var date=new GameDate((int)w.State["week"],(int?)w.State["startYear"]??1836);
            double y=date.Year+date.WeekOfYear/52.0;
            var states=new JArray();
            var meta=w.Data["populationMeta"];
            var labour=w.Data["labourParams"];
            int ha=(int)meta["ha"];
            string hands=ha<0?null:(string)meta["ids"][ha];
            int hp=Array.IndexOf(labour["ids"].Values<string>().ToArray(),hands);
            double total=0;
            int count=0;
            foreach(int s in own)
            {
                var year=D(w,pop["year"]);
                var last=D(w,pop["lastYear"]);
                int i=8*s+5;
                object Flow(double[] a) => new {@out=a[i],@in=a[i+1],back=a[i+2]};
                if(year[i]+year[i+1]+year[i+2]+last[i]+last[i+1]+last[i+2]>0)
                    states.Add(JObject.FromObject(new {state=(string)t["states"][s]["id"],year=Flow(year),last=Flow(last)}));
                if(hp<0) continue;
                double wage=D(w,w.State["labour"]["wage"])[s*(int)labour["nP"]+hp];
                if(wage>0) { total+=wage;count++; }
            }
            var regions=new JArray();
            double? handWageRef=(double?)pop["ref"]?["handWage"];
            foreach(var r in meta["regions"])
            {
                string region=(string)r["id"];
                double sail=-1,there=0,push=1;
                foreach(int s in own)
                {
                    double weeks=Sail(r["row"],t["states"][s]);
                    if(weeks>=0 && (sail<0 || weeks<sail)) sail=weeks;
                }
                if(r["prof"] is JObject prof)
                {
                    if(handWageRef>0)
                    {
                        double start=(double)prof["wRef"][0],end=(double)prof["wRef"][1];
                        double wage=start+(end-start)*Math.Max(0,Math.Min(1,(y-1836)/64));
                        double land=(double?)prof["land"]??0;
                        if(land>0 && y>(double)prof["landTo"])
                        {
                            double zero=(double)prof["landZero"];
                            land=y>=zero?0:land*(zero-y)/(zero-(double)prof["landTo"]);
                        }
                        there=(wage*handWageRef.Value+land*handWageRef.Value)/par;
                    }
                    if(prof["push"] is JObject p)
                    {
                        bool hungry=(string)p["kind"]=="hungry";
                        var period=hungry?pop["hungry"]?[region]:p;
                        if(period is JObject && y>=(double)period["from"] && y<(double)period["to"]+(hungry?0:1))
                            push=(double)p["mult"];
                    }
                }
                regions.Add(JObject.FromObject(new {region,name=Name(r["row"]),there,push,sail}));
            }
            return JObject.FromObject(new {on=true,states,hands,homeMonth=count>0?(double?)(total/count*52/12):null,regions,handWageRef});
        }

        static double Open(JToken b) => On(b["mothballed"])?0:Math.Max(0,(double)b["capacity"]-Math.Max(0,(double?)b["moth"]??0));
        static bool Own(NativeWorld w,int n,int s) => At(w,w.State["states"]["nation"],s)==n;

        void Overseas(NativeWorld w,int n,GameTables t,Recipes recipes,JObject view)
        {
            var state=w.State;
            var own=Enumerable.Range(0,t["states"].Count).Where(s=>Own(w,n,s)).ToArray();
            double par=state["nations"]["par"] is JObject p?Par(D(w,p),n):1;
            var migration=Migration(w,t,own,par);
            view["migration"]=migration;
            var regions=new JArray();
            view["regions"]=regions;
            if(!(state["continent"]?["overseas"] is JObject o)) return;
            var graph=RouteUnits.For(t);
            var infra=Infrastructure.Report(w);
            int grain=t["goods"].IndexOf("grain");
            var levels=new double[t["states"].Count];
            var steam=new bool[levels.Length];
            foreach(JObject b in state["buildings"])
            {
                int s=(int)b["state"];
                if(!Own(w,n,s)) continue;
                if((string)b["type"]=="port")
                    levels[s]+=(double)b["capacity"];
                if((string)b["type"]=="port" && !On(b["closed"]) && Open(b)>0 && b["method"]?.Type==JTokenType.String &&
                    ((string)b["method"]).IndexOf("sail",StringComparison.OrdinalIgnoreCase)<0) steam[s]=true;
            }
            string[] status={"normal","glut","thin","barter"};
            foreach(var row in t.Rows("overseas_regions"))
            {
                int r=regions.Count;
                var goods=new JArray();
                double shipped=0,normal=0;
                for(int g=0;g<t["goods"].Count;g++)
                {
                    int i=r*t["goods"].Count+g,side=At(w,o["side"],i);
                    if(side==0) continue;
                    double moved=0,norm=D(w,o["normal"])[i];
                    var ring=D(w,o[side>0?"shipped":"bought"]);
                    for(int k=0;k<52;k++) moved+=ring[i*52+k];
                    if(side>0) { shipped+=moved;normal+=norm; }
                    int code=o["status"] is JObject marker?At(w,marker,i):0;
                    goods.Add(JObject.FromObject(new {good=(string)t["goods"][g]["id"],side=side>0?"buys":"sells",
                        price=D(w,o["price"])[i]/par,normal=D(w,o["ref"])[i]/par,share=norm>0?(double?)(moved/norm):null,
                        status=code>=0 && code<status.Length?status[code]:"normal",history=history.Select(x=>x.price[i]/Par(x.par,n)).ToArray()}));
                }
                var ports=new List<JObject>();
                foreach(int s in own)
                {
                    double weeks=Sail(row,t["states"][s]);
                    if(weeks<0 || levels[s]<=0) continue;
                    double? freight=null;
                    if(grain>=0) freight=graph.BulkAt(grain)*infra.Half[s];
                    ports.Add(JObject.FromObject(new {state=(string)t["states"][s]["id"],sailWeeks=weeks,steam=steam[s],freight}));
                }
                var sorted=ports.OrderBy(x=>(double)x["sailWeeks"]).ThenBy(x=>(double?)x["freight"]??double.PositiveInfinity).ToArray();
                var prospects=migration["regions"]?[r];
                var result=JObject.FromObject(new {id=(string)row["id"],name=Name(row),purse=D(w,o["purse"])[r]/par,
                    normalPurse=D(w,o["normalPurse"])[r]/par,appetite=normal>0?(double?)(shipped/normal):null,goods,ports=sorted,
                    quarter=history.Skip(Math.Max(0,history.Count-13)).Select(x=>x.purse[r]/Par(x.par,n)).ToArray(),
                    routes=new JArray(),sail=(double?)prospects?["sail"]??(double?)sorted.FirstOrDefault()?["sailWeeks"]??-1});
                if(prospects!=null) result["wage"]=prospects["there"];
                regions.Add(result);
            }
            foreach(var route in ShipmentViews.Rows(w,overseas:true))
            {
                int dst=(int)route["dst"],src=(int)route["src"];
                bool outgoing=dst<0;
                int s=outgoing?src:dst,r=-1-(outgoing?dst:src);
                if(s<0 || r<0 || r>=regions.Count) continue;
                int trader=(int)route["nation"];
                var good=t["goods"][(int)route["good"]];
                bool full=infra.Full(s);
                var x=JObject.FromObject(new {state=Name(t["states"][s]),stateId=(string)t["states"][s]["id"],mine=Own(w,n,s),
                    goodId=(string)good["id"],nation=trader,outgoing,blocked=!((double?)route["order"]>0),flow=(double?)route["flow"]??0});
                if((bool)x["blocked"]) x["why"]=full?"No space":"No cash";
                if(good["name"]!=null) x["good"]=good["name"];
                if(route["key"]!=null) x["key"]=route["key"];
                if(trader>=0 && trader<t["nations"].Count && t["nations"][trader]["name"]!=null) x["trader"]=t["nations"][trader]["name"];
                ((JArray)regions[r]["routes"]).Add(x);
            }
            foreach(var region in regions)
                region["routes"]=new JArray(region["routes"].OrderByDescending(x=>(double)x["flow"])
                    .ThenBy(x=>(string)x["key"]??"undefined",StringComparer.InvariantCulture));
        }
    }
}
