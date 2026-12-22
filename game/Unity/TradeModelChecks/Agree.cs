using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

static class ReportsAgree
{
    // Every report on missing transport must tell the same story for one saved week.
    internal static int Run(string[] args)
    {
        string content=args[1],map=args[2],nation=args[4];
        var catalog=JArray.Parse(File.ReadAllText(Path.Combine(content,"catalog.json")));
        var setup=new CampaignSetup(content,catalog.OfType<JObject>().Single(x=>(string)x["id"]==map));
        var w=new NativeWorld(new SaveEnvelope(File.ReadAllText(args[3])),NativeData.Load(content,setup));
        NativeRoutes.EnableTable(w);
        var t=NativeData.Tables(w.Data);
        int n=t["nations"].IndexOf(nation),width=t["goods"].Count,failed=0;
        var owner=w.Column<int>(w.State["states"]["nation"]);
        void Is(string what,double found,double expected)
        {
            bool good=Math.Abs(found-expected)<=1e-6*Math.Max(1,Math.Abs(expected));
            if(!good)failed++;
            Console.WriteLine($"{(good?"ok  ":"FAIL")} {what}: {found:0.###} expected {expected:0.###}");
        }
        double Num(JToken x)=>(double?)x??0;

        var rows=TradeRows.Get(w).ToArray();
        var lost=w.Column<double>(w.State["legs"]["heldWk"]);
        var held=w.Column<double>(w.State["legs"]["held"]);
        Is("every state's missing transport adds up to every route's",Enumerable.Range(0,lost.Length).Where(i=>i%4<3).Sum(i=>lost[i]),rows.Sum(r=>r.FreightWait));

        var view=new JObject();
        new TradeViews(new ProgressViews()).Read(w,n,"trade",view);
        new TradeViews(new ProgressViews()).Read(w,n,"trade-summary",view=new JObject{["desk"]=view["trade"]});
        var names=NativeServices.Names(t);
        var room=w.Column<double>(w.State["services"]["room"]);
        var offers=view["desk"].SelectTokens("$..status").Select(x=>(JObject)x.Parent.Parent).Where(x=>x["missing"]!=null && x["dst"]!=null).ToArray();
        int none=0,full=0,wrong=0;
        foreach(var x in offers)
        {
            string status=(string)x["status"];
            if(status!="No transport" && status!="Freight full")continue;
            if(status=="No transport")none++; else full++;
            if(!(x["missing"] is JObject leg)){wrong++; continue;}
            double there=room[t["states"].IndexOf((string)leg["state"])*names.Length+Array.IndexOf(names,(string)leg["service"])];
            bool mine=owner[t["states"].IndexOf((string)leg["state"])]==n;
            if((bool)leg["mine"]!=mine || status=="No transport" && there>1 || status=="Freight full" && !(there>0 && Num(x["turned"])>.01))
            { wrong++; Console.WriteLine($"  {status} {x["src"]} to {x["dst"]} blames {leg["state"]} {leg["service"]} with room {there:0.##}"); }
        }
        Console.WriteLine($"Trade desk: {none} without transport, {full} full, {offers.Length} offers");
        Is("trade desk rows that blame the wrong leg",wrong,0);

        double into=rows.Where(r=>r.Dst>=0 && owner[r.Dst]==n).Sum(r=>r.FreightWait);
        var domestic=(JArray)view["trade"]["domestic"];
        var waiting=rows.Where(r=>r.Dst>=0 && owner[r.Dst]==n).GroupBy(r=>(t["states"][r.Dst]["id"]+"/"+t["goods"][r.Good]["id"])).ToDictionary(g=>g.Key,g=>g.Sum(r=>r.FreightWait));
        var inside=rows.Where(r=>r.Src>=0 && r.Dst>=0 && owner[r.Src]==n && owner[r.Dst]==n).GroupBy(r=>t["states"][r.Dst]["id"]+"/"+t["goods"][r.Good]["id"]).ToDictionary(g=>g.Key,g=>g.Sum(r=>r.FreightWait));
        double Turned(string key)=>waiting.TryGetValue(key,out double v)?v:0;
        Is("Domestic rows that differ from routes inside the country",domestic.Count(x=>Math.Abs(Num(x["turned"])-(inside.TryGetValue(x["state"]+"/"+x["good"],out double v)?v:0))>1e-6),0);
        Is("Domestic rows with goods turned away and no place named",domestic.Count(x=>Num(x["turned"])>=.01 && !(x["missing"] is JObject)),0);

        view=new JObject();
        new MarketViews().Read(w,n,"markets",view);
        var mine2=Enumerable.Range(0,owner.Length).Where(s=>owner[s]==n).ToArray();
        var short1=view.SelectTokens("$..cause").Select(x=>(JObject)x.Parent.Parent).ToArray();
        Is("Market rows whose cause disagrees with the routes",short1.Count(x=>
            ((string)x["cause"]=="No transport")!=(Turned(t["states"][mine2[(int)x["state"]]]["id"]+"/"+t["goods"][(int)x["g"]]["id"])>=.25*Num(x["lost"]))),0);
        foreach(var g in short1.GroupBy(x=>(string)x["cause"]))Console.WriteLine($"  Market {g.Key}: {g.Count()}");

        view=new JObject();
        new TransportViews().Read(w,n,"ui/freight",view);
        var needs=view.SelectTokens("$..needs").OfType<JArray>().First();
        double own=mine2.Sum(s=>Enumerable.Range(0,4).Sum(j=>held[4*s+j]>=.5?held[4*s+j]:0));
        Is("Freight screen shortages",needs.Sum(x=>Num(x["goods"])),own);
        var layer=PopulationViews.MapMode(w,n,"map/bottlenecks");
        var shown=(JArray)layer["states"];
        Is("Map total for the same states",mine2.Sum(i=>Num(shown[i]["value"])),own);
        Is("Freight states the map leaves clear",needs.Select(x=>t["states"].IndexOf((string)x["state"])).Distinct().Count(i=>Num(shown[i]["value"])<.5),0);

        var food=PopulationTriage.Read(w,n,null);
        foreach(JObject x in food.OfType<JObject>().Where(x=>(string)x["code"]=="A3b").Take(5))Console.WriteLine("  Food: "+x["text"]);
        Console.WriteLine($"{nation}: {needs.Count} freight shortages, {food.Count(x=>(string)x["code"]=="A3b")} food rows blame carriers, {into:0} goods a week turned away");
        foreach(var x in needs.Take(5))Console.WriteLine($"  Freight: {x["name"]} {x["kind"]} {Num(x["goods"]):0}");
        return failed>0?1:0;
    }
}
