using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ProgressViews
    {
        public Func<string,JObject> WhyTrail {get;set;}
        readonly Dictionary<string,List<JObject>> kept=new Dictionary<string,List<JObject>>();
        readonly LinkedList<string> routes=new LinkedList<string>();
        readonly Dictionary<string,(LinkedListNode<string> Node,JObject Record)> lastTrade=
            new Dictionary<string,(LinkedListNode<string>,JObject)>();
        static string Route(JToken target,JToken where)=>$"{target["id"]}|{where["from"]}|{where["to"]}";
        readonly Queue<JObject> notes=new Queue<JObject>();
        int nextNote;
        public JArray Notes=>new JArray(notes);
        public JObject Note(int index)=>notes.FirstOrDefault(a=>(int)a["index"]==index);
        public void RecordNotes(JArray alerts)
        {
            foreach (var alert in Rows(alerts))
            {
                var copy=(JObject)alert.DeepClone();
                copy["index"]=nextNote;
                notes.Enqueue(copy);
                if (notes.Count>500) notes.Dequeue();
                alert["journalIndex"]=nextNote++;
            }
        }
        void Remember(JObject reason,int index)
        {
            reason["i"]=index;
            journal.Add(reason);
            string kind=(string)reason["kind"];
            string key=ReportEvent.TradeKey(reason);
            if (key!=null)
            {
                if (lastTrade.TryGetValue(key,out var old)) routes.Remove(old.Node);
                lastTrade[key]=(routes.AddLast(key),reason);
                if (routes.Count>20000)
                {
                    lastTrade.Remove(routes.First.Value);
                    routes.RemoveFirst();
                }
            }
            if (string.IsNullOrEmpty(kind) || kind=="trade") return;
            if (!kept.TryGetValue(kind,out var list)) kept[kind]=list=new List<JObject>();
            list.Add(reason);
        }
        public JObject ReasonAt(int week,int index)
        {
            bool Match(JObject r)=>(int)r["week"]==week && (int)r["i"]==index;
            return ReportEvent.Resolve(journal.LastOrDefault(Match) ?? kept.Values.SelectMany(x=>x).LastOrDefault(Match));
        }
        public JArray Reasons(string[] kinds=null,int from=0,int limit=200,JObject actor=null,JObject target=null,string[] acts=null,JObject where=null)
        {
            int count=limit==0?200:Math.Max(1,Math.Min(200,limit));
            bool Include(string k)=>kinds==null || kinds.Contains(k);
            bool Fields(JToken value,JObject query)=>query==null || value is JObject &&
                query.Properties().All(field=>!Exists(field.Value) || JToken.DeepEquals(value[field.Name],field.Value));
            bool Match(JObject r)=>Fields(r["actor"],actor) && Fields(r["target"],target) && Fields(r["where"],where)
                && (acts==null || acts.Contains((string)r["act"]));
            // Route inspectors retain the latest movement even after high-volume trade has filled the global journal.
            if (kinds?.Length==1 && kinds[0]=="trade" && Exists(target?["id"]) && Exists(where?["from"]) && Exists(where?["to"]))
            {
                var result=new JArray();
                if (lastTrade.TryGetValue(Route(target,where),out var latest))
                {
                    var r=ReportEvent.Resolve(latest.Record);
                    if ((int)r["week"]>=from && (acts==null || acts.Contains((string)r["act"])) &&
                        (!Exists(actor?["id"]) || JToken.DeepEquals(actor["id"],r["actor"]?["id"]))) result.Add(r);
                }
                return result;
            }
            var loud=journal.AsEnumerable().Reverse().Where(r=>(int)r["week"]>=from && Include((string)r["kind"])).Select(ReportEvent.Resolve).Where(Match).Take(count)
                .Where(r=>(string)r["kind"]=="trade" || !kept.ContainsKey((string)r["kind"]));
            var quiet=kept.Where(pair=>Include(pair.Key)).SelectMany(pair=>pair.Value.AsEnumerable().Reverse().Select(ReportEvent.Resolve).Where(Match).Take(count));
            return new JArray(loud.Concat(quiet).Where(r=>(int)r["week"]>=from).OrderByDescending(r=>(int)r["week"])
                .ThenByDescending(r=>(int)r["i"]).Take(count));
        }
        static string Word(string kind)=>kind switch {
            "default"=>"closures","ai"=>"AI decisions","produce"=>"production","ration"=>"rationing",_=>kind
        };
        static bool WalksBack(JObject r)
        {
            string kind=(string)r["kind"];
            if (new[]{"central","bond","ai","law","politics"}.Contains(kind) ||
                new[]{"invest.build","invest.hold","trade.route","trade.blocked","crisis.card"}.Contains(Key(r)))
                return Rows(r["because"]).Any(b=>Exists(b["factor"]));
            var a=Obj(r["actor"]); var t=Obj(r["target"]);
            string actor=(string)a?["type"], target=(string)t?["type"];
            if (kind=="finance" || kind=="produce" || kind=="default")
                return actor=="building" && Exists(a["id"]) || target=="building" && Exists(t["id"]);
            return (kind=="ration" || kind=="price") && actor=="state" && (target=="good" || target=="service")
                || kind=="pop" && actor=="state" || kind=="bank" && (actor=="nation" || actor=="bank");
        }
        void Log(JObject view,string filter)
        {
            var all=Reasons();
            var rows=filter!="" && filter!="alerts"?Reasons(new[]{filter}):all;
            var kinds=all.Concat(rows).Select(r=>(string)r["kind"]).Distinct().OrderBy(k=>k,StringComparer.Ordinal).ToArray();
            view["kinds"]=new JArray(kinds);
            view["words"]=new JArray(kinds.Select(Word));
            view["startYear"]=start;
            var records=new JArray();
            foreach (var r in Rows(rows))
            {
                string kind=(string)r["kind"];
                if (filter=="alerts" || kind=="ai" && (string)Actor(r)=="unclaimed") continue;
                var text=ProgressText.Format(world,r);
                records.Add(new JObject { ["week"]=r["week"],["kind"]=kind,["act"]=r["act"],["icon"]=text["icon"],["text"]=text["text"],
                    ["tone"]=text["tone"],["ref"]=WalksBack(r)?Reference(r):null,["src"]="reason",["order"]=(int)r["week"]*100000+(int)r["i"],
                    ["mine"]=Mine(Actor(r)),["word"]=Word(kind) });
            }
            view["records"]=records;
        }
    }
}
