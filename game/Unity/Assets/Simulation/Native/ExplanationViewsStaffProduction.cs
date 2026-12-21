#if !UNITY_5_3_OR_NEWER
using System;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        static bool StaffYes(JToken v) => (bool?)v==true;
        static JObject StaffUnit(string unit) => new JObject {["unit"]=unit};
        static JObject StaffLink(string link) => new JObject {["link"]=link};
        static JObject StaffWord() => new JObject {["word"]=true};
        static JObject StaffEntry(string id,string title,string icon,string unit,JToken value,JArray lines,JArray links,string hint=null,bool sum=false)
        {
            var result=new JObject {["id"]=id,["title"]=title,["icon"]=icon,["unit"]=unit,["value"]=value,
                ["sum"]=sum,["lines"]=lines,["links"]=links};
            if(hint!=null) result["hint"]=hint;
            return result;
        }
        GameTables StaffTables => NativeData.Tables(world.Data);
        string StaffType(string type) => (string)StaffTables.Find("buildings",type)?["name"]??type;
        string StaffName(JObject b) => StaffType((string)b["type"])+" in "+((string)Row("states",(int)b["state"])["name"]??b["state"].ToString());
        static string StaffNum(double v) => v.ToString("R",CultureInfo.InvariantCulture);
        static void StaffAppend(JArray list,JArray extra)
        {
            foreach(var item in extra) list.Add(item);
        }
        JObject StaffBloc(int n)
        {
            var d=w["diplo"] as JObject;
            if(!(d?["blocs"] is JArray blocs) || blocs.Count==0 || n<0) return null;
            int leader=(int)Get(d,"union",n,-1);
            return leader<0 ? null : blocs.FirstOrDefault(b=>(int)b["leader"]==leader)?["principles"] as JObject;
        }
        JArray BlocInfo(int n,params string[] keys)
        {
            var list=new JArray();
            var held=StaffBloc(n);
            if(held==null) return list;
            var defs=t["politicsConstants"]["PRINCIPLES"];
            foreach(var key in keys) foreach(var prop in held.Properties())
            {
                int level=(int)prop.Value;
                var def=defs["GROUPS"][prop.Name];
                if(level<=0 || def==null) continue;
                double value=(double?)def["levels"][Math.Min(level,(int)defs["TOP"])-1][key]??0;
                if(value==0) continue;
                string fmt=(string)defs["EFFECTS"][key]?["fmt"];
                double p=Math.Floor(value*(fmt=="add"?10:1000)+.5)/10;
                string label=fmt=="flag"?"yes":(p>0 || (fmt=="add" && value>=0)?"+":"")+StaffNum(p)+(fmt=="add"?"":"%");
                list.Add(Info($"bloc:{key}:{prop.Name}",$"Trade League principle: {def["name"]} {label}","crown",value,StaffUnit("pct")));
            }
            return list;
        }
        void StaffScale(JObject b,JArray lines)
        {
            string type=(string)b["type"];
            int n=(int)Get(w["states"],"nation",(int)b["state"]);
            var row=StaffTables.Find("buildings",type);
            string group=(string)row?["group"]??"";
            bool Group(string prefix)=>group.StartsWith(prefix,StringComparison.Ordinal);
            string key=type=="port"?"port":type is "wagonyard" or "railway"?"infra":
                Group("Land") && type!="timbercamp" && type!="fishery" && type!="rubberp"?"agri":Group("Works")?"company":null;
            if(key=="company")
            {
                bool owned=b["shares"] is JArray shares && shares.Count>1
                    ? shares.Any(x=>(int?)x["type"]!=4 && (int?)x["heldBy"]==null && (double?)x["lv"]>0)
                    : (int?)b["ownerType"]!=4;
                if(!owned || StaffYes(row?["public"]) || StaffYes(b["closed"])) key=null;
            }
            if(key!=null) StaffAppend(lines,BlocInfo(n,key));
            if(StaffYes(b["plot"]) || type=="construction" ||
                !(type is "tenements" or "university" or "government_offices" || Group("Land") || Group("Mines") || Group("Works"))) return;
            int cap=0;
            var parts=new JArray();
            void Cap(string label,int add)
            {
                cap+=add;
                parts.Add(Info("eos_cap_"+label,"· Level cap: "+label,"gear-run",add));
            }
            Cap("Base level cap",20);
            foreach(string tech in new[]{"P-45","P-51"})
            {
                if(n<0 || !StaffTables.Has("techs")) break;
                int i=StaffTables["techs"].IndexOf(tech);
                if(i>=0 && Get(w["nations"],"tech",n*StaffTables["techs"].Count+i)==1)
                    Cap("Technology: "+((string)Row("techs",i)["name"]??tech),tech=="P-45"?10:20);
            }
            if(StaffBloc(n) is JObject held)
                foreach(var part in BlocInfo(n,"eosCap"))
                {
                    string groupId=((string)part["key"]).Split(':')[2];
                    Cap($"Trade League principle: {t["politicsConstants"]["PRINCIPLES"]["GROUPS"][groupId]["name"]} {held[groupId]}",(int)part["value"]);
                }
            double levels=(double?)b["levels"]??0,counted=Math.Max(0,Math.Min(levels,cap)-1);
            lines.Add(Info("eos",$"Economy of scale · {StaffNum(counted)} of {StaffNum(levels)} levels count (cap level {cap})","gear-run",.01*counted,StaffUnit("pct")));
            StaffAppend(lines,parts);
        }

        partial void Production(string kind,string[] args,string id,ref JObject entry)
        {
            if(kind!="output" && kind!="sprofit" && kind!="bprofit" && kind!="buse") return;
            var lines=new JArray(); var links=new JArray();
            if(kind=="output" || kind=="sprofit")
            {
                int s=Idx("states",args[0]);
                string sid=(string)Row("states",s)["id"], name=(string)Row("states",s)["name"]??sid;
                var buildings=w["buildings"].OfType<JObject>().Where(b=>(int)b["state"]==s);
                if(kind=="sprofit")
                {
                    var profits=buildings.Select(b=>(b,value:WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Profit)??0))
                        .Where(x=>x.value!=0).OrderByDescending(x=>Math.Abs(x.value)).ToArray();
                    foreach(var (b,v) in profits.Take(10))
                        lines.Add(Line("b:"+b["id"],StaffType((string)b["type"]),"b-"+b["type"],v,StaffLink("bprofit:"+b["id"])));
                    if(profits.Length>10) lines.Add(Line("rest",$"{profits.Length-10} other buildings","building",profits.Skip(10).Sum(x=>x.value)));
                    entry=StaffEntry(id,"Building profit: "+name,"coin","money",profits.Sum(x=>x.value),lines,new JArray("output:"+sid),
                        "Sales less wages, inputs and the rest, this week. Each building opens its own ledger.",true);
                    return;
                }
                var types=buildings.GroupBy(b=>(string)b["type"]).Select(g=>(type:g.Key,count:g.Count(),
                    value:g.Sum(b=>(WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Revenue)??0)-(WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Inputs)??0))))
                    .Where(x=>x.value!=0).OrderByDescending(x=>x.value).ToArray();
                foreach(var (type,count,v) in types.Take(9))
                    lines.Add(Line("b:"+type,StaffType(type)+(count>1?$" ({count})":""),"b-"+type,v));
                if(types.Length>9) lines.Add(Line("rest",$"{types.Length-9} other building types","building",types.Skip(9).Sum(x=>x.value)));
                var extra=BlocInfo((int)Get(w["states"],"nation",s),"agri","company","port","infra");
                StaffAppend(lines,extra);
                entry=StaffEntry(id,"Output: "+name,"gdp","money",types.Sum(x=>x.value),lines,links,
                    "GDP this week: what the buildings here sold less the goods they used up (value added, as the nation’s Output a year). Farms in subsistence farming and pops' own work are not in it.",true);
                entry["extraInfo"]=extra.Count;
                entry["spark"]=new JObject {["field"]="sOutput",["axis"]="S",["index"]=s};
                return;
            }
            var bd=(JObject)w["buildings"][Building(args)]; var acct=WeeklyAccount.View(bd["acct"]);
            var r=Recipes.Shared(StaffTables).ForBuilding(bd);
            string state=(string)Row("states",(int)bd["state"])["id"];
            if(kind=="bprofit")
            {
                double profit=(double?)acct?["profit"]??0;
                lines=Ledger(profit,new JArray {
                    Line("revenue","Sales","coin",(double?)acct?["revenue"]??0),
                    Line("wages","Wages","worker",-((double?)acct?["wages"]??0)),
                    Line("inputs","Inputs","crate",-((double?)acct?["inputs"]??0))
                },new JObject {["key"]="other",["label"]="Subsidy and licence fee",["icon"]="coin"});
                foreach(var item in r.Inputs) if(!item.IsService) links.Add($"price:{state}:{Row("goods",item.Index)["id"]}");
                entry=StaffEntry(id,"Profit: "+StaffName(bd),"b-"+bd["type"],"money",profit,lines,links,"This week.",true);
                entry["spark"]=null;
                return;
            }
            double factor=BuildingMetrics.Read(bd,BuildingMetrics.Field.InputFactor)??1;
            lines.Add(Info("run","Staffed run","gear-run",BuildingMetrics.Read(bd,BuildingMetrics.Field.Run),StaffUnit("pct")));
            var services=(StaffTables.Has("services")?StaffTables.Rows("services"):StaffTables.Rows("goods").Where(g=>(string)g["kind"] is "service" or "freight")).ToArray();
            for(int i=0;i<r.Inputs.Length;i++)
            {
                var x=r.Inputs[i]; string item=(string)(x.IsService?services[x.Index]:Row("goods",x.Index))["id"];
                bool hit=acct?["shortInputs"] is JArray slots && slots.Values<int>().Contains(i);
                lines.Add(Info($"fill_{i}",item+" delivered"+(hit?" · short":""),x.IsService?"crate":"g-"+item,Get(bd,"inFill",i,1),StaffUnit("pct")));
                if(hit && !x.IsService) links.Add($"price:{state}:{item}");
            }
            lines.Add(Info("factor","Throughput · the lowest input delivered","gauge",factor,StaffUnit("pct")));
            StaffScale(bd,lines);
            entry=StaffEntry(id,"Use: "+StaffName(bd),"gauge","pct",(BuildingMetrics.Read(bd,BuildingMetrics.Field.Run)??0)*factor,lines,links);
        }
    }
}
#endif
