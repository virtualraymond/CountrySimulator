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
