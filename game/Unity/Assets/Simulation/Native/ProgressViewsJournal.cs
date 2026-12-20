using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ProgressViews
    {
        static string Key(JObject r)=>(string)r["kind"]+"."+(string)r["act"];
        static string Reference(JObject r)=>Exists(r["i"])?$"reason:{r["week"]}:{r["i"]}":null;
        static JToken Actor(JObject r)
        {
            var actor=Obj(r["actor"]);
            return actor?[(string)actor["type"] switch {
                "nation" => "id", "bank" => "id", "owners" => "id", "central" => "id", "trader" => "id", _ => "nation"
            }];
        }
        JObject Gazette(string id)
        {
            if (!int.TryParse(id,out int target) || target==0) target=new GameDate(week,start).Month==0 && year>start ? year-1 : year;
            int from=(target-start)*52;
            var groups=new[]{"bank bond central fx lend","invest default","trade","law politics event diplo research ai","harvest"};
            var records=groups.SelectMany(g=>Rows(Reasons(g.Split(' '),from))).Where(r=>(int)r["week"]>=from && (int)r["week"]<from+52)
                .OrderBy(r=>(int)r["week"]).ThenBy(r=>(int?)r["i"]??0).ToArray();
            var sections=new JArray();
            void Append(string code,string title,string icon,IEnumerable<JObject> items)
            {
                sections.Add(new JObject { ["id"]=code,["title"]=title,["icon"]=icon,["items"]=new JArray(items.OrderBy(x=>(int)x["week"])) });
            }
            JObject Item(JObject r,string key,int count)
            {
                var text=ProgressText.Format(world,r);
                return new JObject { ["key"]=key,["icon"]=text["icon"],["tone"]=text["tone"],
                    ["text"]=(string)text["text"]+(count>2?$" (and {count-1} more like it)":""),
                    ["count"]=count,["week"]=r["week"],["ref"]=Reference(r) };
            }
            void Section(string code,string title,string icon,string kinds,Func<JObject,bool> keep)
            {
                var accepted=kinds.Split(' ');
                var own=records.Where(r=>accepted.Contains((string)r["kind"]) && keep(r) && (!Exists(Actor(r)) || Mine(Actor(r))));
                var items=new List<JObject>();
                foreach (var group in own.GroupBy(Key))
                {
                    items.Add(Item(group.Last(),group.Key,group.Count()));
                    if (group.Count()==2) items.Add(Item(group.First(),group.Key+".0",1));
                }
                Append(code,title,icon,items);
            }
            Section("money","Money and banks","bank","bank bond central fx lend",r=>Key(r)!="lend.loan");
            Section("industry","Building and industry","crane","invest default",r=>
                new[]{"build","finish","abandon","foreclose","bankrupt","sold","scrap","downsize"}.Contains((string)r["act"]));
            Section("trade","Trade","trade","trade",r=>new[]{"route","blocked","drop"}.Contains((string)r["act"]));
            Section("politics","Politics and events","laws","law politics event diplo research ai",r=>true);
            Section("weather","Weather and harvests","grain","harvest",r=>
                new[]{"regime","blight","flood","drought","frost"}.Contains((string)r["act"]));
            var rivals=new List<JObject>();
            foreach (var group in records.Where(r=>
            {
                var who=Actor(r);
                string kind=(string)r["kind"];
                return Exists(who) && !Mine(who) && (string)who!="unclaimed" &&
                    new[]{"invest","central","bond","law","ai","diplo","trade"}.Contains(kind) &&
                    (kind!="invest" || (string)r["act"]=="build") && (kind!="trade" || (string)r["act"]=="route");
            }).GroupBy(Actor))
            {
                // Browser keeps the last three distinct actions, newest record for each.
                foreach (var r in group.Reverse().GroupBy(Key).Take(3).Reverse().Select(g=>g.First()))
                {
                    string index=(string)r["i"]??"undefined";
                    var row=Item(r,$"{group.Key}.{r["week"]}.{index}",1);
                    row.Remove("count");
                    row["nation"]=group.Key;
                    string why=ProgressText.Why(r["because"]);
                    if (!string.IsNullOrEmpty(why)) row["text"]=(string)row["text"]+" (because: "+why+")";
                    rivals.Add(row);
                }
            }
            Append("rivals","Rivals' big moves","flag",rivals);
            string[] crisisKinds={"bank.panic","bank.fail","bank.crisis","bond.default","bond.partial_default"};
            var crises=new JArray(records.Where(r=>crisisKinds.Contains(Key(r))).Select(r=>new JObject {
                ["week"]=r["week"],["ref"]=Reference(r),["text"]=ProgressText.Format(world,r)["text"],["rec"]=r
            }));
            foreach (var crisis in crises) if (Exists(crisis["ref"])) crisis["trail"]=WhyTrail((string)crisis["ref"]);
            string name=null;
            if (records.Any(r=>Key(r)=="bank.crisis"))
            {
                var first=records.FirstOrDefault(r=>Key(r)=="bank.panic");
                string who=first==null?"continental":ProgressText.Name(world,"nation",Actor(first));
                name=$"The {who} panic of {target}";
            }
            return new JObject { ["year"]=target,["sections"]=sections,["crises"]=crises,["crisisName"]=name };
        }
    }
}
