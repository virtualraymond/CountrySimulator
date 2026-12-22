using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

// One private campaign with no player orders. Native ledger checks run every
// week and throw if goods or money do not balance.
static class TradeCampaign
{
    internal static int Run(string[] args)
    {
        string content=args[1],map=args[2],seed=args[3]; int weeks=int.Parse(args[4]),mode=int.Parse(args[5]); string output=args[6];
        var catalog=JArray.Parse(File.ReadAllText(Path.Combine(content,"catalog.json")));
        var setup=new CampaignSetup(content,catalog.OfType<JObject>().Single(x=>(string)x["id"]==map));
        var save=SaveEnvelope.NewGame(content,setup,(string)setup.Nations.First()["id"],seed,"standard",false);
        var world=new NativeWorld(save,NativeData.Load(content,setup));
        NativeRoutes.EnableTable(world); NativeMigration.EnableOrigins(world); world.EnableAccountRows();
        using var tx=new Transactions(world,w=>NativeWeek.Run(w,new JArray()),reuseColumns:true);
        var tables=NativeData.Tables(world.Data); var goods=tables["goods"];
        int G=goods.Count,S=(int)world.State["dims"]["nStates"],A=S*G;
        var stocked=Enumerable.Range(0,G).Select(g=>(string)goods[g]["spoil"]!="Never stored").ToArray();
        var staple=Staples(tables,goods,G);
        var cover=ImportNeeds.Cover(tables);
        var service=NativeServices.Names(tables);
        using var writer=new StreamWriter(output);
        using var sha=IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        double before=0; long plan=0;
        for(int week=1;week<=weeks;week++)
        {
            long gc=GC.GetTotalAllocatedBytes(); var clock=Stopwatch.StartNew();
            for(int d=0;d<7;d++)tx.StepDay();
            double ms=clock.Elapsed.TotalMilliseconds;
            var w=tx.Published;
            double[] C(string a,string b)=>w.State[a]?[b] is JObject c ? w.Column(c).Cast<object>().Select(Convert.ToDouble).ToArray() : null;
            double[] R(double[] x)=>x.Select(v=>Math.Round(v,3)).ToArray();
            var bases=C("markets","base"); var price=C("markets","price"); var want=C("markets","localWanted"); var wait=C("markets","localWait");
            var hh=C("markets","hhFill"); var flow=C("markets","flowAvg"); var use=C("markets","recurring"); var late=C("markets","useWait");
            var held=w.TradeValues(w.State["trade"]["held"]);
            double[] merchant=new double[G],ask=new double[G],got=new double[G],worth=new double[G],level=new double[G],bought=new double[G],shipped=new double[G],moving=new double[G];
            foreach(int k in held.Positions())merchant[k%G]+=held[k];
            int cells=0,low=0,stapleCells=0,stapleLow=0,severe=0; double stapleWant=0,stapleGot=0,all=0,filled=0,input=0,missing=0,freight=0;
            for(int i=0;i<A;i++)
            {
                int g=i%G; if(!(want[i]>1e-9))continue;
                double need=want[i],served=Math.Max(0,need-wait[i]),value=need*bases[i];
                ask[g]+=need; got[g]+=served; level[g]+=need*price[i]/bases[i];
                all+=value; filled+=served*bases[i]; cells++;
                input+=use[i]*bases[i]; missing+=late[i]*bases[i];
                double fill=served/need; if(fill<.95)low++;
                if(staple[g]){stapleCells++; stapleWant+=value; stapleGot+=served*bases[i]; if(fill<.95)stapleLow++; if(fill<.8)severe++;}
            }
            // Results by country: want, filled, staple want, staple filled,
            // jobs, people and output at base prices.
            var nation=w.Column<int>(w.State["states"]["nation"]); int N=(int)w.State["dims"]["nNations"];
            var made=C("flows","made"); var employed=C("households","employed"); var people=C("households","pop");
            var by=new double[N][]; for(int n=0;n<N;n++)by[n]=new double[7];
            for(int i=0;i<A;i++)
            {
                int n=nation[i/G]; if(n<0)continue;
                if(made!=null)by[n][6]+=made[i]*bases[i];
                if(!(want[i]>1e-9))continue;
                double served=Math.Max(0,want[i]-wait[i])*bases[i];
                by[n][0]+=want[i]*bases[i]; by[n][1]+=served;
                if(staple[i%G]){by[n][2]+=want[i]*bases[i]; by[n][3]+=served;}
            }
            for(int i=0;i<employed.Length;i++){int n=nation[i/(employed.Length/S)]; if(n>=0)by[n][4]+=employed[i];}
            if(people!=null)for(int i=0;i<people.Length;i++){int n=nation[i/(people.Length/S)]; if(n>=0)by[n][5]+=people[i];}
            int routes=0;
            foreach(var r in TradeRows.Get(w))
            {
                routes++;
                bought[r.Good]+=r.Bought; double q=r.Shipped??0; shipped[r.Good]+=q; freight+=q*r.FreightUnit; moving[r.Good]+=r.Waiting;
            }
            var services=new JObject();
            var supply=C("services","supply"); var sold=C("services","sold"); var asked=C("services","demand");
            foreach(string id in new[]{"haulage","railfreight","shipping"})
            {
                int j=Array.IndexOf(service,id); if(j<0)continue;
                double a=0,b=0,c=0; for(int s=0;s<S;s++){a+=supply[s*service.Length+j];b+=sold[s*service.Length+j];c+=asked[s*service.Length+j];}
                services[id]=new JArray(a,b,c);
            }
            foreach(string part in new[]{"markets","stocks","flows","nations","households","services","trade"})
                if(w.State[part] is JObject o)foreach(var p in o.Properties().OrderBy(p=>p.Name,StringComparer.Ordinal))
                    if(p.Value is JObject c && c["$col"]!=null || p.Value is JObject)
                    {
                        Array column=null; try{column=w.Column((JObject)p.Value);}catch{}
                        if(column is double[] x)sha.AppendData(MemoryMarshal.AsBytes(x.AsSpan()));
                    }
            foreach(var r in TradeRows.Get(w))sha.AppendData(MemoryMarshal.AsBytes(new[]{r.Order,r.Bought,r.Waiting,r.Landed,r.Shipped??-1}.AsSpan()));
            var hash=Convert.ToHexString(sha.GetCurrentHash()).Substring(0,16);
            double planMs=0;
#if PROBE
            planMs=(Probe.Ticks[2]-plan)*1000.0/Stopwatch.Frequency; plan=Probe.Ticks[2];
#endif
            writer.WriteLine(Newtonsoft.Json.JsonConvert.SerializeObject(new {
                week,ms,planMs,stages=Stages(),alloc=GC.GetTotalAllocatedBytes()-gc,hash,routes,cells,low,stapleCells,stapleLow,severe,
                want=all,filled,stapleWant,stapleGot,input,missing,freight,jobs=C("households","employed").Sum(),people=C("households","pop")?.Sum()??0,
                owners=C("nations","ownersCash").Sum(),broke=C("nations","ownersCash").Count(x=>x<=0),services,nations=week<=4 || week%13==0 ? by.Select(R).ToArray() : null,
                merchant=R(merchant),ask=R(ask),got=R(got),level=R(level),bought=R(bought),shipped=R(shipped),waiting=R(moving) }));
            if(week%13==0)writer.Flush();
        }
        return 0;
    }

    // Save after some weeks, load it, and play on. Both games must agree.
    internal static int Reload(string[] args)
    {
        string content=args[1],map=args[2]; int before=int.Parse(args[3]),after=int.Parse(args[4]);
        var catalog=JArray.Parse(File.ReadAllText(Path.Combine(content,"catalog.json")));
        var setup=new CampaignSetup(content,catalog.OfType<JObject>().Single(x=>(string)x["id"]==map));
        Transactions Open(SaveEnvelope save)
        {
            var world=new NativeWorld(save,NativeData.Load(content,setup));
            NativeRoutes.EnableTable(world); NativeMigration.EnableOrigins(world); world.EnableAccountRows();
            return new Transactions(world,w=>NativeWeek.Run(w,new JArray()),reuseColumns:true);
        }
        void Play(Transactions tx,int weeks){for(int d=0;d<7*weeks;d++)tx.StepDay();}
        string Hash(Transactions tx)=>GameTables.HashText(tx.Snapshot().Serialize());
        using var first=Open(SaveEnvelope.NewGame(content,setup,(string)setup.Nations.First()["id"],"1","standard",false));
        Play(first,before);
        string text=first.Snapshot().Serialize();
        using var second=Open(new SaveEnvelope(text));
        Play(first,after); Play(second,after);
        string a=Hash(first),b=Hash(second);
        Console.WriteLine($"saved at week {before}, played {after} more: {(a==b?"identical":"DIFFERENT")} {a.Substring(0,12)} {b.Substring(0,12)}");
        return a==b ? 0 : 1;
    }

    static double[] Stages()
    {
#if PROBE
        var x=Probe.Ticks.Select((v,i)=>Math.Round((v-Probe.Seen[i])*1000.0/Stopwatch.Frequency,2)).ToArray(); Array.Copy(Probe.Ticks,Probe.Seen,Probe.Ticks.Length); return x;
#else
        return Array.Empty<double>();
#endif
    }

    static bool[] Staples(GameTables tables,GameTables.Table goods,int G)
    {
        var x=new bool[G];
        foreach(var need in tables.Rows("needs"))
            if((string)need["id"]=="staple_food" || (string)need["id"]=="heat_and_light")
                foreach(var e in (JArray)need["goods"]){int g=goods.IndexOf((string)e["good"]??""); if(g>=0)x[g]=true;}
        return x;
    }
}
