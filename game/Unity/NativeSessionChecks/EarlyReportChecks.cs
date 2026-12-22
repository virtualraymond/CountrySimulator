#if !SLOTS_ONLY
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Ledger.Player;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

internal static class EarlyReportChecks
{
    sealed class Count
    {
        internal int equal,different,failed;
        internal long expectedAnnotations,actualAnnotations;
        internal double ms,restMs;
    }

    internal static CampaignSession Fresh(string root,string content,string map,string nation)
    {
        Directory.CreateDirectory(root);
        var catalog=JArray.Parse(File.ReadAllText(Path.Combine(content,"catalog.json")));
        var setup=new CampaignSetup(content,catalog.OfType<JObject>().Single(x=>(string)x["id"]==map));
        var start=SaveEnvelope.NewGame(content,setup,nation,"1","standard",false);
        var session=new CampaignSession(content,root,new SaveSlots(Path.Combine(root,"slots")),setup,start,true);
        session.AutosaveEnabled=false;
        return session;
    }

    static string Desk([System.Runtime.CompilerServices.CallerFilePath] string file="")
        =>Path.GetFullPath(Path.Combine(Path.GetDirectoryName(file),"../Assets/Player/CampaignDesk.cs"));

    static string[] Sources()
    {
        var text=File.ReadAllText(Desk());
        var set=Regex.Match(text,@"\bEarlyReports\s*=\s*new[^{]*\{(?<items>[^}]*)\}\s*;");
        if(!set.Success)throw new InvalidDataException("Missing EarlyReports initializer");
        var items=Regex.Replace(set.Groups["items"].Value,@"//[^\r\n]*|/\*[\s\S]*?\*/","");
        var names=Regex.Matches(items,"\"([^\"]+)\"").Cast<Match>()
            .Select(m=>m.Groups[1].Value).Distinct(StringComparer.Ordinal).ToArray();
        if(!names.Contains("construction-queue") || !names.Contains("buildings-directory") ||
            names.Any(name=>name is "construction" or "construction-planner" or "construction-returns" or "buildings"))
            throw new InvalidDataException("Early construction and buildings reads must use the queue and directory projections.");
        return names;
    }

    static string Hash(string save)=>Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(save)));

    static List<(string path,string types)> Annotations(JToken root,out long total)
    {
        var rows=new List<(string path,string types)>();
        long count=0;
        void Walk(JToken token,string path)
        {
            var types=token.Annotations<object>()
                .Select(a=>a.GetType().AssemblyQualifiedName)
                .OrderBy(t=>t,StringComparer.Ordinal).ToArray();
            count+=types.Length;
            rows.Add((path,string.Join("\n",types)));
            if(token is JObject obj)
            {
                foreach(var property in obj.Properties().OrderBy(p=>p.Name,StringComparer.Ordinal))
                    Walk(property,path+"["+Newtonsoft.Json.JsonConvert.ToString(property.Name)+"]");
            }
            else if(token is JProperty property)
                Walk(property.Value,path+".value");
            else if(token is JArray array)
                for(int i=0;i<array.Count;i++)Walk(array[i],path+"["+i+"]");
        }
        Walk(root,"$");
        total=count;
        return rows;
    }

    static string AnnotationDifference(List<(string path,string types)> expected,
        List<(string path,string types)> actual)
    {
        int n=Math.Min(expected.Count,actual.Count);
        for(int i=0;i<n;i++)
        {
            if(expected[i].path!=actual[i].path || expected[i].types!=actual[i].types)
                return expected[i].path;
        }
        if(expected.Count>n)return expected[n].path;
        if(actual.Count>n)return actual[n].path;
        return null;
    }

    static string Difference(JToken a,JToken b,string path="$")
    {
        if(a is JObject left && b is JObject right)
        {
            foreach(var key in left.Properties().Concat(right.Properties()).Select(p=>p.Name).Distinct())
                if(!JToken.DeepEquals(left[key],right[key]))
                    return Difference(left[key],right[key],path+"."+key);
        }
        if(a is JArray x && b is JArray y)
        {
            for(int i=0;i<Math.Min(x.Count,y.Count);i++)
                if(!JToken.DeepEquals(x[i],y[i]))return Difference(x[i],y[i],path+"["+i+"]");
            if(x.Count!=y.Count)return path+"["+Math.Min(x.Count,y.Count)+"]";
        }
        return path;
    }

    internal static JObject Build(string nation,string type,JToken row)
    {
        var args=new JObject{["type"]=type,["state"]=(string)row["state"],["size"]=1};
        if(row["leg"]?.Type==JTokenType.Integer)args["leg"]=(int)row["leg"];
        return JObject.FromObject(new{kind="state_build",nation,args});
    }

    internal static JToken EligibleRow(JToken report,IReadOnlyDictionary<string,int> issued=null)
    {
        var plan=report["plan"];
        var rows=plan?["states"] as JArray;
        if(rows==null)return null;
        var investors=plan.SelectToken("investors.states") as JArray;
        foreach(var row in rows)
        {
            if((string)row["reason"]!=null)continue;
            string state=(string)row["state"];
            double room=(double?)row["room"]
                ??(double?)investors?.FirstOrDefault(x=>(string)x["state"]==state)?["room"]
                ??double.PositiveInfinity;
            int used=0;
            if(issued!=null)issued.TryGetValue(state,out used);
            if(room-used>=1)return row;
        }
        return null;
    }

    internal static (string type,JObject command) Building(CampaignSession session,string nation)
    {
        foreach(string type in session.Inspect("buildings")["buildings"]
            .Select(x=>(string)x["type"]).Where(t=>t!=null && t!="construction").Distinct())
        {
            var row=EligibleRow(session.Inspect("plan/"+type));
            if(row!=null)return (type,Build(nation,type,row));
        }
        throw new InvalidDataException("No eligible building quote");
    }

    static void IssueBoth(CampaignSession rest,CampaignSession early,JObject command)
    {
        rest.Issue((JObject)command.DeepClone());
        early.Issue((JObject)command.DeepClone());
    }

    static void Goods(CampaignSession session,string nation)
    {
        const string grain="ui/good|grain";
        JObject Read(string route,bool hit,GoodsRequest? request=null)
        {
            session.ReuseGoods=false;
            var expected=session.Inspect(route,false,()=>false,request);
            int before=session.GoodsHits;
            session.ReuseGoods=true;
            var actual=session.Inspect(route,false,()=>false,request);
            if(!JToken.DeepEquals(expected,actual) ||
                !Annotations(expected,out _).SequenceEqual(Annotations(actual,out _)))
                throw new InvalidDataException("Goods mismatch "+route+" "+Difference(expected,actual,"$"));
            if(session.GoodsHits!=before+(hit?1:0))
            {
                var nodes=actual.DescendantsAndSelf().ToArray();
                string annotations=string.Join(",",nodes.SelectMany(t=>t.Annotations<object>()).Select(a=>a.GetType().FullName).Distinct());
                throw new InvalidDataException($"Unexpected Goods reuse {route} expected hit={hit} day={session.DisplayDay.Index} nodes={nodes.Length} objects={nodes.OfType<JObject>().Count()} annotations={annotations}");
            }
            return actual;
        }
        string beforeReads=Hash(session.Snapshot().Serialize());
        var opening=Read(grain,false);
        string other=(string)opening["commodities"].First(x=>(string)x["id"]!="grain")["id"];
        var held=opening.DeepClone();
        Read("ui/good|"+other,false);
        ((JArray)Read(grain,true)["commodities"]).Clear();
        Read(grain,true);
        Read("ui/good",false);
        Read("ui/good|missing-id",false);
        Read(grain,false);
        try
        {
            session.Inspect(grain,false,()=>true);
            throw new InvalidDataException("Cancelled Goods read succeeded");
        }
        catch(OperationCanceledException) { }
        Read(grain,true);
        for(int tab=0;tab<4;tab++)
        foreach(bool partners in new[]{false,true})
        {
            var selection=new GoodsRequest("grain","",tab,partners);
            if(tab==1 && !partners)
            {
                // World requires both partner lists. The UI requests them together.
                for(int i=0;i<2;i++)
                    if((string)Read(grain,false,selection)["goodsFallback"]!="incomplete")
                        throw new InvalidDataException("Expected incomplete Goods fallback without partners");
                continue;
            }
            var projected=Read(grain,false,selection);
            if(projected["goodsFallback"]!=null || (bool?)projected["goodsReport"]?["complete"]!=true)
                throw new InvalidDataException($"Missing Goods projection tab={tab}, partners={partners}");
            Read(grain,true,selection);
        }
        foreach(var bad in new[]{new GoodsRequest(other,"",1,false),new GoodsRequest("grain","",4,false)})
            for(int i=0;i<2;i++)
                if(Read(grain,false,bad)["goodsFallback"]==null)throw new InvalidDataException("Missing Goods fallback");
        string state=(string)opening["states"].First(x=>(string)x!=(string)opening["capital"]);
        var local=new GoodsRequest("grain",state,1,true);
        string stateRoute=grain+"|"+state;
        Read(stateRoute,false,local);
        Read(stateRoute,true,local);
        Read(stateRoute,false);
        try
        {
            session.Inspect(stateRoute,false,()=>true,local);
            throw new InvalidDataException("Cancelled typed Goods read succeeded");
        }
        catch(OperationCanceledException) { }
        // Refresh the typed entry so the alternate tab evicts the untyped report.
        var reference=Read(stateRoute,true,local);
        var alternate=new GoodsRequest("grain",state,3,true);
        var otherTab=Read(stateRoute,false,alternate);
        var frozen=reference.DeepClone();
        ((JArray)reference["commodities"]).Clear();
        if(beforeReads!=Hash(session.Snapshot().Serialize()))throw new InvalidDataException("Goods reads changed save");
        long day=session.DisplayDay.Index;
        int version=session.OrderVersion;
        void Miss(GoodsRequest selection,long index,int orders)
        {
            if(session.TryTakeGoods(stateRoute,selection,index,orders,out var miss) || miss!=null)
                throw new InvalidDataException($"Unexpected Goods transfer day={index} orders={orders}");
        }
        Miss(local,day,version);
        JObject taken;
        // Pause inside the worker to prove the handoff does not require its monitor.
        using(var entered=new ManualResetEventSlim())
        using(var release=new ManualResetEventSlim())
        {
            var step=session.StartStep(false,7,()=>
            {
                entered.Set();
                if(!release.Wait(TimeSpan.FromSeconds(10)))throw new TimeoutException("Blocked Goods transfer");
                return false;
            });
            try
            {
                if(!entered.Wait(TimeSpan.FromSeconds(10)))throw new TimeoutException("Missing Goods worker");
                Miss(local,day+1,version);
                Miss(local,day,version+1);
                Miss(new GoodsRequest("grain",state,2,true),day,version);
                if(!session.TryTakeGoods(stateRoute,local,day,version,out taken))
                    throw new InvalidDataException("Missing Goods transfer");
                Miss(local,day,version);
                release.Set();
                step.GetAwaiter().GetResult();
                if(session.DisplayDay.Index!=day || session.Clock.Next.Index!=day+7)
                    throw new InvalidDataException("Max step did not pin the accepted Goods day");
                if(!session.TryTakeGoods(stateRoute,alternate,day,version,out var after) ||
                    !JToken.DeepEquals(otherTab,after) || !Annotations(otherTab,out _).SequenceEqual(Annotations(after,out _)))
                    throw new InvalidDataException("Missing Goods transfer before acceptance");
                Miss(alternate,day,version);
                Miss(local,day,version);
            }
            finally
            {
                release.Set();
                try { step.GetAwaiter().GetResult(); }
                finally { session.AcceptStep(); }
            }
        }
        Miss(local,day,version);
        Miss(alternate,day,version);
        Read(stateRoute,false,local);
        session.StartStep(false,0,()=>false).GetAwaiter().GetResult();
        Miss(local,session.DisplayDay.Index,session.OrderVersion);
        session.AcceptStep();
        if(!JToken.DeepEquals(frozen,taken) || !Annotations(frozen,out _).SequenceEqual(Annotations(taken,out _)))
            throw new InvalidDataException("Transferred Goods changed across publications");
        ((JArray)taken["commodities"]).Clear();
        Read(stateRoute,false,local);
        Read(stateRoute,true,local);
        // A failed step must drop the pinned report even before the desk accepts it.
        var cancelled=session.StartStep(false,7,()=>throw new OperationCanceledException());
        try
        {
            cancelled.GetAwaiter().GetResult();
            throw new InvalidDataException("Expected cancelled Goods step");
        }
        catch(OperationCanceledException)
        {
            Miss(local,session.DisplayDay.Index,version);
        }
        finally { session.AcceptStep(); }
        Read(stateRoute,false,local);
        // The first cancellation probe is at ReadPublished entry. Issue at the
        // next one, inside Describe, before the report is eligible for admission.
        int probes=0;
        var market=new GoodsRequest("grain","",1,true);
        session.Inspect(grain,false,()=>
        {
            if(++probes==2)
                session.Issue(JObject.FromObject(new{kind="setTariffLevel",nation,args=new{good="grain",level=1}}));
            return false;
        },market);
        if(probes<2 || session.OrderVersion!=version+1 || session.PendingOrders.Count==0)
            throw new InvalidDataException("Goods read did not queue the concurrent order");
        Read(grain,false,market);
        Read(grain,true,market);
        Read(stateRoute,false,local);
        Read(stateRoute,true,local);
        Read(grain,false);
        Read(grain,true);
        session.StartStep(false,1,()=>false).GetAwaiter().GetResult();
        Miss(local,session.DisplayDay.Index,session.OrderVersion);
        session.AcceptStep();
        Read(grain,false);
        Read(grain,true);
        for(int i=0;i<2;i++)
        {
            session.StartStep(true,0,()=>false).GetAwaiter().GetResult();
            session.AcceptStep();
            Read(grain,false);
            Read(grain,true);
        }
        if(!JToken.DeepEquals(opening,held))throw new InvalidDataException("Opening Goods report mutated");
        Console.WriteLine($"Goods parity passed, {session.GoodsHits} hits");
    }
    static void GoodsHistory(string root,string content,string map,string nation)
    {
        const string route="ui/good|grain";
        var market=new GoodsRequest("grain","",1,true);
        static void Step(CampaignSession session,bool week=true)
        {
            session.StartStep(week,week?0:1,()=>false).GetAwaiter().GetResult();
            session.AcceptStep();
        }
        static void Match(JObject expected,JObject actual,string label)
        {
            if(actual==null || !JToken.DeepEquals(expected,actual) ||
                !Annotations(expected,out _).SequenceEqual(Annotations(actual,out _)))
                throw new InvalidDataException($"Goods {label} differs "+(actual==null?"missing":Difference(expected,actual)));
        }
        static string State(CampaignSession session)=>Hash(session.Snapshot().Serialize());
        JObject Check(CampaignSession reference,CampaignSession cached,string label)
        {
            string hash=State(reference);
            if(hash!=State(cached) || !reference.PendingOrders.SequenceEqual(cached.PendingOrders,JToken.EqualityComparer))
                throw new InvalidDataException($"Goods {label} continuation mismatch");
            var expected=reference.Inspect(route,false,()=>false,market);
            int hits=cached.GoodsHits;
            Match(expected,cached.Inspect(route,false,()=>false,market),label);
            if(cached.GoodsHits!=hits)throw new InvalidDataException($"Goods {label} stale hit");
            try
            {
                cached.Inspect(route,false,()=>true,market);
                throw new InvalidDataException($"Goods {label} ignored cancellation");
            }
            catch(OperationCanceledException) { }
            Match(expected,cached.Inspect(route,false,()=>false,market),label);
            if(cached.GoodsHits!=hits+1)
            {
                var nodes=expected.DescendantsAndSelf().ToArray();
                throw new InvalidDataException($"Goods {label} expected repeat hit, nodes={nodes.Length}, objects={nodes.OfType<JObject>().Count()}, chars={expected.ToString(Newtonsoft.Json.Formatting.None).Length}");
            }
            if(hash!=State(reference) || hash!=State(cached))
                throw new InvalidDataException($"Goods {label} reads changed save");
            Console.WriteLine($"Goods {label} {hash}, hits={cached.GoodsHits}, pending={cached.PendingOrders.Count}");
            return expected;
        }
        string save;
        using(var reference=Fresh(Path.Combine(root,"reference"),content,map,nation))
        using(var cached=Fresh(Path.Combine(root,"cached"),content,map,nation))
        {
            reference.ReuseGoods=false;
            cached.ReuseGoods=true;
            CampaignSession.EarlyRequest delayed=null;
            JObject held=null;
            for(int week=1;week<=53;week++)
            {
                Step(reference);
                Step(cached);
                if(week is 1 or 4 or 52 or 53)
                {
                    var expected=Check(reference,cached,$"week {week}");
                    if(week==1)
                    {
                        held=expected;
                        delayed=new CampaignSession.EarlyRequest(cached.DisplayDay.Index,route,false,market);
                        cached.earlyRequest=delayed;
                        try { Step(cached,false); }
                        finally { cached.earlyRequest=null; }
                        Step(reference,false);
                    }
                }
                if(week==4)Match(held,delayed.result,"delayed week 1");
            }
            Step(reference,false);
            Step(cached,false);
            IssueBoth(reference,cached,JObject.FromObject(new{kind="setTariffLevel",nation,args=new{good="grain",level=1}}));
            Check(reference,cached,"midweek");
            save=cached.Snapshot().Serialize();
        }
        CampaignSession Reload(string name,bool reuse)
        {
            string path=Path.Combine(root,name);
            var catalog=JArray.Parse(File.ReadAllText(Path.Combine(content,"catalog.json")));
            var setup=new CampaignSetup(content,catalog.OfType<JObject>().Single(x=>(string)x["id"]==map));
            return new CampaignSession(content,path,new SaveSlots(Path.Combine(path,"slots")),setup,new SaveEnvelope(save),false)
                {AutosaveEnabled=false,ReuseGoods=reuse};
        }
        using var baseline=Reload("reference",false);
        using var resumed=Reload("cached",true);
        Check(baseline,resumed,"reload");
        Step(baseline);
        Step(resumed);
        Check(baseline,resumed,"after reload close");
    }

    static void Costs(CampaignSession session,string[] names)
    {
        Console.WriteLine("source,week,first_ms,second_ms");
        for(int w=0;w<2;w++)
        {
            if(w==1)
            {
                for(int d=0;d<7;d++)
                {
                    session.StartStep(false,1,()=>false).GetAwaiter().GetResult();
                    session.AcceptStep();
                }
            }
            foreach(string source in names)
            {
                bool population=source=="population";
                long start=Stopwatch.GetTimestamp();
                session.Inspect(source,population);
                double first=Stopwatch.GetElapsedTime(start).TotalMilliseconds;
                start=Stopwatch.GetTimestamp();
                session.Inspect(source,population);
                double second=Stopwatch.GetElapsedTime(start).TotalMilliseconds;
                Console.WriteLine(FormattableString.Invariant($"{source},{w},{first:F3},{second:F3}"));
            }
        }
    }

    internal static void Run(string[] args)
    {
        string map=args.ElementAtOrDefault(3)??"earth1836";
        string nation=args.ElementAtOrDefault(4)??"usa";
        if(args.ElementAtOrDefault(6)=="goods-history")
        {
            GoodsHistory(Path.Combine(args[0],"goods-history"),args[1],map,nation);
            return;
        }
        if(args.ElementAtOrDefault(6)=="goods")
        {
            using var session=Fresh(Path.Combine(args[0],"goods"),args[1],map,nation);
            Goods(session,nation);
            return;
        }
        if(args.ElementAtOrDefault(6)=="goods-costs")
        {
            using var session=Fresh(Path.Combine(args[0],"goods-costs"),args[1],map,nation);
            Costs(session,Enumerable.Repeat("ui/good|grain",10).ToArray());
            Console.WriteLine($"Goods hits {session.GoodsHits}");
            return;
        }
        if(args.ElementAtOrDefault(6)=="costs")
        {
            using var session=Fresh(Path.Combine(args[0],"costs"),args[1],map,nation);
            Costs(session,Sources());
            return;
        }
        int weeks=args.Length>5?int.Parse(args[5]):4;
        if(weeks<1)throw new ArgumentOutOfRangeException(nameof(weeks));
        var names=Sources();
        var counts=names.ToDictionary(s=>s,s=>new Count());
        var timer=Stopwatch.StartNew();
        Console.WriteLine($"early {map} {nation} {weeks} weeks, {names.Length} sources");
        var restLoad=Task.Run(()=>Fresh(Path.Combine(args[0],"rest"),args[1],map,nation));
        var earlyLoad=Task.Run(()=>Fresh(Path.Combine(args[0],"early"),args[1],map,nation));
        try{Task.WhenAll(restLoad,earlyLoad).GetAwaiter().GetResult();}
        catch
        {
            if(restLoad.IsCompletedSuccessfully)restLoad.Result.Dispose();
            if(earlyLoad.IsCompletedSuccessfully)earlyLoad.Result.Dispose();
            throw;
        }
        using var rest=restLoad.Result;
        using var early=earlyLoad.Result;
        int errors=0,cursor=0;
        for(int w=0;w<weeks;w++)
        {
            if(w==1)IssueBoth(rest,early,Building(early,nation).command);
            if(w==3)
            {
                string good=(string)early.Inspect("trade")["trade"]["goods"].First["good"];
                IssueBoth(rest,early,JObject.FromObject(new{kind="setTariffLevel",nation,args=new{good,level=1}}));
            }
            for(int d=0;d<7;d++)
            {
            var results=new List<(string source,JObject report,double ms,bool failed)>();
            long day=early.DisplayDay.Index;
            if(rest.DisplayDay.Index!=day)
                throw new InvalidDataException($"Sessions out of sync at week {w+1} day {d+1}");
            bool finalDay=early.DisplayDay.WeekEnd;
            var step=early.StartStep(false,1,()=>false);
            try
            {
                while(!finalDay && !early.earlyWindow && !step.IsCompleted)Thread.Yield();
                // Hand off the next request before comparing any large reports.
                while(!finalDay && early.earlyWindow && !step.IsCompleted && results.Count<names.Length)
                {
                    string source=names[cursor%names.Length];
                    var request=new CampaignSession.EarlyRequest(day,source,source=="population");
                    long start=Stopwatch.GetTimestamp();
                    early.earlyRequest=request;
                    while(request.result==null && !request.failed && early.earlyWindow && !step.IsCompleted)
                        Thread.Yield();
                    double ms=Stopwatch.GetElapsedTime(start).TotalMilliseconds;
                    early.earlyRequest=null;
                    if(request.result==null && !request.failed)break;
                    results.Add((source,request.result,ms,request.failed));
                    cursor++;
                }
            }
            finally
            {
                early.earlyRequest=null;
                step.GetAwaiter().GetResult();
                early.AcceptStep();
            }
            var served=results.Where(r=>!r.failed && r.report!=null).Select(r=>r.source).ToArray();
            Console.WriteLine($"week {w+1}/{weeks} day {d+1}/7 served [{string.Join(", ",served)}] ({timer.Elapsed.TotalSeconds:F1}s)");
            string before=d==0?Hash(rest.Snapshot().Serialize()):null;
            var expected=new Dictionary<string,JObject>();
            var expectedAnnotations=new Dictionary<string,(List<(string path,string types)> rows,long total)>();
            foreach(string source in served)
            {
                bool population=source=="population";
                long start=Stopwatch.GetTimestamp();
                var report=rest.Inspect(source,population);
                double restMs=Stopwatch.GetElapsedTime(start).TotalMilliseconds;
                counts[source].restMs+=restMs;
                var rows=Annotations(report,out long total);
                expectedAnnotations.Add(source,(rows,total));
                var json=(JObject)report.DeepClone();
                foreach(var token in json.DescendantsAndSelf())token.RemoveAnnotations<object>();
                expected.Add(source,json);
            }
            if(d==0)
            {
                var after=Hash(rest.Snapshot().Serialize());
                if(before!=after)
                {
                    Console.Error.WriteLine($"week {w+1} day {d+1} rest inspections changed snapshot {before} => {after}");
                    errors++;
                }
            }
            rest.StartStep(false,1,()=>false).GetAwaiter().GetResult();
            rest.AcceptStep();
            foreach(var r in results)
            {
                var count=counts[r.source];
                count.ms+=r.ms;
                if(r.failed || r.report==null)
                {
                    count.failed++;
                    Console.Error.WriteLine($"week {w+1} day {d+1} {r.source} request failed");
                    errors++;
                }
                else
                {
                    var actual=Annotations(r.report,out long total);
                    var wanted=expectedAnnotations[r.source];
                    count.expectedAnnotations+=wanted.total;
                    count.actualAnnotations+=total;
                    string annotationPath=AnnotationDifference(wanted.rows,actual);
                    bool jsonEqual=JToken.DeepEquals(expected[r.source],r.report);
                    if(jsonEqual && annotationPath==null)count.equal++;
                    else
                    {
                        count.different++;
                        errors++;
                        if(!jsonEqual)
                            Console.Error.WriteLine($"week {w+1} day {d+1} {r.source} differs at {Difference(expected[r.source],r.report)}");
                        if(annotationPath!=null)
                            Console.Error.WriteLine($"week {w+1} day {d+1} {r.source} annotations differ at {annotationPath}");
                    }
                }
            }
            }
            var a=rest.Snapshot().Serialize();
            var b=early.Snapshot().Serialize();
            if(a!=b)
            {
                errors++;
                var left=JToken.Parse(a);
                var right=JToken.Parse(b);
                Console.Error.WriteLine($"week {w+1} save differs at {Difference(left,right)} {Hash(a)} != {Hash(b)}");
            }
        }
        Console.WriteLine("source served equal different failed rest-annotations early-annotations boundary-roundtrip-ms rest-ms");
        foreach(var pair in counts)
        {
            var c=pair.Value;
            int served=c.equal+c.different;
            Console.WriteLine($"{pair.Key} {served} {c.equal} {c.different} {c.failed} {c.expectedAnnotations} {c.actualAnnotations} {c.ms:F1} {c.restMs:F1}");
            if(served==0)errors++;
        }
        Console.WriteLine($"early elapsed {timer.Elapsed.TotalSeconds:F1}s");
        if(errors!=0)throw new InvalidDataException($"{errors} early report errors");
    }
}
#endif
