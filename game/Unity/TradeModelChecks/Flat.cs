using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

// The flat-fee campaign on one map. The weekly ledger checks throw if goods or
// money do not balance. Each week: no state over its space, fees and income.
static class FlatCampaign
{
    // flat CONTENT MAP WEEKS [off]
    internal static int Run(string[] args)
    {
        string content=args[1],map=args[2]; int weeks=int.Parse(args[3]); bool flat=!args.Contains("off");
        var catalog=JArray.Parse(File.ReadAllText(Path.Combine(content,"catalog.json")));
        var setup=new CampaignSetup(content,catalog.OfType<JObject>().Single(x=>(string)x["id"]==map));
        Transactions Open(SaveEnvelope save)
        {
            var world=new NativeWorld(save,NativeData.Load(content,setup));
            NativeRoutes.EnableTable(world); NativeMigration.EnableOrigins(world); world.EnableAccountRows();
            return new Transactions(world,w=>NativeWeek.Run(w,new JArray()),reuseColumns:true);
        }
        var start=SaveEnvelope.NewGame(content,setup,(string)setup.Nations.First()["id"],"1","standard",false);
        if(flat)
        {
            var text=JObject.Parse(start.Serialize());
            var trade=text.Descendants().OfType<JProperty>().First(p=>p.Name=="trade" && p.Value["lots"]!=null);
            trade.Value["flat"]=true;
            start=new SaveEnvelope(text.ToString(Newtonsoft.Json.Formatting.None));
        }
        using var tx=Open(start);
        var tables=NativeData.Tables(tx.Published.Data);
        {
            var w=tx.Published;
            var blocks=TradeBlocks.For(w);
            var infra=Infrastructure.Read(w);
            var people=w.Column<double>(w.State["households"]["pop"]);
            int states=infra.Basic.Length,ages=people.Length/states;
            double plain=0; int full=0;
            for(int s=0;s<states;s++)
            {
                double x=Infrastructure.BasicFor(people.Skip(s*ages).Take(ages).Sum()*1000,false,false,false);
                plain+=x; if(x>=43)full++;
            }
            Console.WriteLine($"week 0: states {states} blocks {blocks.Count} base+people {plain:F0} at43 {full} basic {infra.Basic.Sum():F0} rail {infra.Rail.Sum():F0} port {infra.Port.Sum():F0}");
        }
        for(int week=1;week<=weeks;week++)
        {
            var clock=System.Diagnostics.Stopwatch.StartNew();
            for(int d=0;d<7;d++)tx.StepDay();
            var w=tx.Published;
            if(!flat){Console.WriteLine($"week {week}: {clock.ElapsedMilliseconds} ms hash {Hash(tx)}");continue;}
            var list=ShipmentList.Get(w);
            var infra=w.State["infra"];
            double[] C(JToken t)=>w.Column<double>(t);
            var basic=C(infra["basic"]);var rail=C(infra["rail"]);var port=C(infra["port"]);var used=C(infra["used"]);var half=C(infra["half"]);
            var graph=RouteUnits.For(tables);
            var load=new double[basic.Length];
            double ordered=0,bought=0,bulk=0,inland=0;int over=0;
            for(int i=0;i<list.Count;i++)
            {
                var r=list.Rows[i];
                ordered+=r.Order; bought+=r.Bought;
                double b=r.Bought*graph.BulkAt(r.Good); bulk+=b;
                if(r.Src>=0)load[r.Src]+=b;
                if(r.Dst>=0)load[r.Dst]+=b;
                if(r.Src>=0 && r.Dst>=0 && tables["states"][r.Dst]["seaZone"] is var z && (z==null || z.Type==JTokenType.Null))inland+=r.Bought;
            }
            for(int s=0;s<load.Length;s++)if(load[s]>basic[s]+rail[s]+port[s]+1e-6)over++;
            var tolls=w.State["flows"]["roadTolls"] is JObject t ? C(t).Sum() : 0;
            int fullStates=0; for(int s=0;s<used.Length;s++)if(used[s]>0 && used[s]>=basic[s]+rail[s]+port[s]-1e-6)fullStates++;
            var blocks=TradeBlocks.For(w);
            var exporting=new HashSet<int>(); var importing=new HashSet<int>();
            for(int i=0;i<list.Count;i++)
            {
                var r=list.Rows[i];
                if(!(r.Bought>0))continue;
                int from=r.Src<0 ? r.Src : blocks.Of[r.Src], to=r.Dst<0 ? r.Dst : blocks.Of[r.Dst];
                if(from==to)continue;
                exporting.Add(from); importing.Add(to);
            }
            int busy=0; for(int s=0;s<used.Length;s++)if(used[s]>.9*(basic[s]+rail[s]+port[s]))busy++;
            int G=tables["goods"].Count,tr=tables["goods"].IndexOf("transportation");
            var asked=C(w.State["markets"]["localWanted"]); var waiting=C(w.State["markets"]["localWait"]); var price=C(w.State["markets"]["price"]);
            double ask=0,got=0,worth=0,offered=0;var sells=C(w.State["markets"]["sellOrd"]);
            for(int s=0;s<used.Length;s++){int i=s*G+tr;ask+=asked[i];offered+=sells[i];got+=Math.Max(0,asked[i]-waiting[i]);worth+=asked[i]*price[i];}
            double railSales=0,portSales=0;
            foreach(var b in (JArray)w.State["buildings"])
            {
                string type=(string)b["type"];
                if(type!="railway" && type!="port" || b["acct"]==null)continue;
                double revenue=WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Revenue)??0;
                if(type=="railway")railSales+=revenue; else portSales+=revenue;
            }
            Console.WriteLine($"week {week} transportation: asked {ask:F0} sold {got:F0} price {(ask>0?worth/ask:0):F3} offered {offered:F0} urban centres {((JArray)w.State["buildings"]).Count(b=>(string)b["type"]=="urban_centre")} railways {((JArray)w.State["buildings"]).Count(b=>(string)b["type"]=="railway")}; port revenue {portSales:F1} railway revenue {railSales:F1}");
            double fees=0,railFee=0,portFee=0,roadFee=0;
            for(int i=0;i<list.Count;i++)
            {
                var r=list.Rows[i];
                void End(int s,double h)
                {
                    if(s<0 || basic[s]+rail[s]+port[s]<=0)return;
                    double f=h*r.Bought*graph.BulkAt(r.Good),supply=basic[s]+rail[s]+port[s];
                    fees+=f; railFee+=f*rail[s]/supply; portFee+=f*port[s]/supply; roadFee+=f*basic[s]/supply;
                }
                End(r.Src,r.HalfOut); End(r.Dst,r.HalfIn);
            }
            Console.WriteLine($"week {week}: {clock.ElapsedMilliseconds} ms orders {list.Count} shipped {Enumerable.Range(0,list.Count).Count(i=>list.Rows[i].Bought>0)} importing {importing.Count} exporting {exporting.Count} over90 {busy} ordered {ordered:F0} bought {bought:F0} bulk {bulk:F0} inland {inland:F0} full {fullStates} over {over} maxHalf {half.Max():F3} raised {half.Count(x=>x>Infrastructure.Fee/2+1e-9)} fees {fees:F1} rail {railFee:F1} port {portFee:F1} road {roadFee:F1} tolls(money) {tolls:F1}");
        }
        Console.WriteLine($"final hash {Hash(tx)}");
        // Save, load and play on: both games must agree.
        if(args.Contains("reload"))
        {
            using var second=Open(new SaveEnvelope(tx.Snapshot().Serialize()));
            for(int d=0;d<14;d++){tx.StepDay();second.StepDay();}
            string a=Hash(tx),b=Hash(second);
            Console.WriteLine($"reload: {(a==b?"identical":"DIFFERENT")} {a} {b}");
            return a==b ? 0 : 1;
        }
        return 0;
    }
    static string Hash(Transactions tx)=>GameTables.HashText(tx.Snapshot().Serialize()).Substring(0,12);
}
