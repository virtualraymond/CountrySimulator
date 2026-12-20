using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ProgressViews
    {
        JObject Risk()
        {
            var defaults=Rows(Obj(state["credit"])?["defaults"]).Where(d=>(int)d["nation"]==n &&
                ((string)d["kind"]=="partial" || (string)d["kind"]=="full") && (int)d["week"]>week-520 && (int)d["week"]<=week).ToArray();
            int last=defaults.Select(d=>(int)d["week"]).DefaultIfEmpty(-1).Max();
            var p=Obj(state["progress"]);
            double spend=At(p?["spend13"],n), until=At(p?["commissionUntil"],n);
            var owners=world.Column<int>(state["states"]["nation"]);
            var h=state["households"];
            var ids=(JArray)data["labourParams"]["ids"];
            var gaps=new JArray();
            var sol=Obj(state["health"])?["solAdd"];
            if (Exists(h["wl"]) && Exists(h["wlE"]))
                for (int j=0;j<ids.Count;j++)
                {
                    double heads=0,actual=0,expected=0;
                    for (int s=0;s<owners.Length;s++) if (owners[s]==n)
                    {
                        int i=s*ids.Count+j;
                        double pop=At(h["heads"],i);
                        heads+=pop;
                        actual+=pop*Math.Max(0,Math.Min(99,At(h["wl"],i)+At(sol,i)));
                        expected+=pop*At(h["wlE"],i);
                    }
                    if (heads>.001 && expected>0) gaps.Add(new JObject { ["prof"]=ids[j],["heads"]=heads,
                        ["wl"]=actual/heads,["expect"]=expected/heads,["gap"]=actual/heads-expected/heads });
                }
            var unrest=Obj(state["politics"])?["unrest"];
            double people=0,total=0;
            if (Exists(unrest))
                for (int s=0;s<owners.Length;s++) if (owners[s]==n)
                {
                    double pop=0;
                    for (int j=0;j<ids.Count;j++) pop+=At(h["heads"],s*ids.Count+j);
                    people+=pop; total+=pop*At(unrest,s);
                }
            return new JObject { ["defaults"]=defaults.Length,["lastDefault"]=last<0?null:new JValue(last),
                ["windowWeeks"]=520,["until"]=last<0?null:new JValue(last+520),["untilYear"]=last<0?null:new JValue(start+(last+520)/52),
                ["lastYear"]=last<0?null:new JValue(start+last/52),["treasuryWeeks"]=spend>0?new JValue(At(state["nations"]["treasury"],n)/spend):null,
                ["collapseWeeks"]=2,["unrest"]=people>0?new JValue(total/people):null,["dangerUnrest"]=45,
                ["commissionUntil"]=until>week?new JValue(until):null,["gap"]=new JArray(gaps.OrderBy(g=>(double)g["gap"])) };
        }

        JObject Counterweight()
        {
            var nations=state["nations"];
            var rows=(JArray)data["nations"]["rows"];
            double Output(int i)=>At(nations["outputYear"],i)*At(nations["par"],i,1);
            double mine=Output(n),total=0,second=0;
            if (!(mine>0)) return null;
            JToken next=null;
            for (int i=0;i<rows.Count;i++)
            {
                double x=Output(i);
                if (x>0) total+=x;
                if (i!=n && x>second) { second=x; next=rows[i]["id"]; }
            }
            double lead=mine/second, share=mine/total;
            return new JObject { ["lead"]=second>0?new JValue(lead):null,["share"]=share,["next"]=next,
                ["tone"]=lead>1.5 || share>.20?"neg":lead>.8*1.5 || share>.8*.20?"warn":"pos",
                ["line"]=1.5,["limit"]=.20,["bonus"]=10 };
        }

        JArray Causes()
        {
            string[] causes={"bank.crisis","bank.panic","bond.default","bond.partial_default","bond.reschedule","bond.default_spell","event.revolution","event.regime_fall"};
            int Priority(JObject r)=>Key(r)=="bank.crisis"?0:(string)Obj(r["actor"])?["id"]==nation?1:2;
            var result=new JArray();
            foreach (var r in Rows(Reasons(new[]{"bank","bond","event"},0,400)).Where(r=>causes.Contains(Key(r)) && Priority(r)<2)
                .OrderBy(Priority).ThenByDescending(r=>(int)r["week"]).Take(5))
            {
                var label=ProgressText.Format(world,r);
                result.Add(new JObject { ["week"]=r["week"],["year"]=start+(int)r["week"]/52,
                    ["icon"]=label["icon"],["text"]=label["text"],["ref"]=Reference(r),["why"]=ProgressText.Why(r["because"]) });
            }
            return result;
        }

        JObject Verdict()
        {
            var p=Obj(state["progress"]);
            var v=Obj(state["verdict"]);
            var over=Obj(p?["over"]);
            bool present=Exists(v?["weight"]), scored=present && (week>=52 || over!=null);
            int a=(int)At(p?["archetype"],n,-1), fork=(int)At(p?["fork"],n,-1), active=fork==1?1:0;
            string arch=a<0?null:(string)data["archetypes"]?["rows"]?[a]?["id"];
            var pending=Rows(world.Inbox).FirstOrDefault(c=>(string)c["kind"]=="choose_path" && (string)c["nation"]==nation);
            var paths=arch==null?null:data["pathGoals"][arch]?.DeepClone() as JArray;
            bool open=paths!=null && fork<0 && pending==null && over==null && year>=1851 && year<=1865;
            bool current=scored && week>=52 && (active==0 || At(p["forkWeek"],n)<week-week%52 || over!=null);
            paths??=new JArray();
            for (int j=0;j<paths.Count;j++)
            {
                int i=0;
                foreach (var goal in paths[j])
                {
                    double? progress=j==active && current ? At(v["goal"],n*3+i) : (double?)null;
                    goal["progress"]=progress;
                    goal["points"]=progress.HasValue?new JValue(PathGoals.Points(progress.Value)):null;
                    i++;
                }
            }
            var rows=new JArray();
            JObject mine=null;
            if (scored)
            {
                var countries=(JArray)data["nations"]["rows"];
                for (int i=0;i<countries.Count;i++)
                {
                    int rank=(int)At(v["rank"],i);
                    if (rank<0 && world.Column(v["rank"]) is sbyte[]) rank+=256;
                    if (rank<=0 && i!=n) continue;
                    var row=new JObject { ["id"]=countries[i]["id"],["rank"]=rank,["grade"]=At(v["grade"],i),["total"]=At(v["total"],i),
                        ["standing"]=At(v["standing"],i),["scores"]=new JArray(Scores.Select(k=>At(v[k],i))) };
                    rows.Add(row);
                    if (i==n) mine=row;
                }
            }
            var ranked=rows.Where(r=>(int)r["rank"]>0).ToArray();
            var measures=new JArray();
            for (int j=0;j<Scores.Length;j++)
            {
                var m=new JObject { ["key"]=Scores[j],["weight"]=Weights[j] };
                if (mine!=null)
                {
                    double score=(double)mine["scores"][j], rounded=Math.Floor(score+.5);
                    var list=ranked.Select(r=>(double)r["scores"][j]).OrderBy(x=>x).ToArray();
                    m["score"]=score;
                    m["median"]=list.Length==0?null:new JValue(list[list.Length/2]);
                    m["rank"]=(int)mine["rank"]==0?null:new JValue(1+list.Count(x=>Math.Floor(x+.5)>rounded));
                    m["tied"]=(int)mine["rank"]==0?0:list.Count(x=>Math.Floor(x+.5)==rounded)-1;
                }
                measures.Add(m);
            }
            var trends=new JArray();
            for (int j=0;j<7;j++)
            {
                var last=years.LastOrDefault();
                var first=years.FirstOrDefault(k=>k.Key>=last.Key-5);
                trends.Add(first.Key==last.Key?null:new JObject { ["from"]=first.Key,["d"]=last.Value[j]-first.Value[j] });
            }
            return new JObject { ["events"]=Causes(),["counterweight"]=Counterweight(),["trends"]=trends,
                ["pathsRunning"]=Exists(p?["archetype"]),["present"]=present,["year"]=year,["scored"]=scored,["arch"]=arch,["fork"]=fork,["active"]=active,
                ["open"]=open,["pending"]=pending?["args"]?["set"],["from"]=1851,["to"]=1865,["paths"]=paths,
                ["rows"]=new JArray(rows.OrderBy(r=>(int)r["rank"])),["measures"]=measures,["ranked"]=ranked.Length,
                ["over"]=over?["kind"],["earlyCap"]=49,["endLine"]=(string)v?["endLine"]??"",
                ["marks"]=At(p?["marks"],n),["goalPts"]=scored?new JValue(At(v["goalPts"],n)):null,
                ["workPts"]=scored?new JValue(At(v["workPts"],n)):null,["risk"]=Risk() };
        }
    }
}
