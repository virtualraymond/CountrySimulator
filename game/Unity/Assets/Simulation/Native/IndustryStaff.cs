using System;
using System.Linq;
using System.Globalization;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeLabour
    {
        internal static JObject StaffSignals(NativeWorld w,int index,JArray need,JArray emp)
        {
            var row=new JObject { ["b"]=index,["need"]=need,["emp"]=emp };
            Signals(w,new JArray(row));
            row["tau"]=Pin(w,(JObject)w.State["buildings"][index])?["tau"];
            return row;
        }
        internal static Recipe StaffRecipe(NativeWorld w,JObject b) => Method(w,b);
    }

    // Read the same expected prices, floors and margins as the labour stage
    // without applying its wage decisions or consuming a week of cooldown.
    public static class IndustryStaff
    {
        static double Num(JToken x,double fallback=0) => (double?)x??fallback;
        static bool Flag(JToken x) => (bool?)x??false;
        static string Name(GameTables t,JObject b) =>
            ((string)t.Find("buildings",(string)b["type"])?["name"]??(string)b["type"])+" in "+
            ((string)t["states"][(int)b["state"]]["name"]??(string)b["state"]);
        static JObject Info(string key,string label,string icon,JToken value,string unit=null,string link=null)
        {
            var row=new JObject {["key"]=key,["label"]=label,["icon"]=icon,["value"]=value,["sign"]=0};
            if(unit!=null)row["unit"]=unit;
            if(link!=null)row["link"]=link;
            return row;
        }

        static (string word,string icon,string brief) Outlook(string id) => id switch
        {
            "idle"=>("idle: no staff","gear-idle","idle"),
            "plot"=>("subsistence farming","plot",""),
            "public"=>("public: pays the state's going wage, hires to need","treasury","hiring"),
            "unpaid"=>("laying off: its owners could not pay last week","layoff","laying off"),
            "layoff"=>("laying off: the expected margin keeps fewer staff","layoff","laying off"),
            "raise"=>("hiring, and raising wages to fill its vacancies","hire","hiring"),
            "hiring"=>("hiring","hire","hiring"),
            "paused"=>("hiring paused","timer","hiring paused"),
            "staffed"=>("fully staffed","check",""),
            "holding"=>("holding: the expected margin keeps no more staff","gauge","not hiring"),
            _=>throw new ArgumentException(id)
        };

        public static JObject Read(NativeWorld w,int index)
        {
            var b=(JObject)w.State["buildings"][index];var t=NativeData.Tables(w.Data);
            string id=(string)b["id"];
            bool plot=Flag(b["plot"]),active=NativeLabour.IsActive(b);
            var lines=plot?new JArray():NativeLabour.Lines(w,b);
            var staff=Employment.View(b["emp"]) as JArray;
            var needs=new JArray();var levels=new JArray();var employees=new JArray();
            double capacity=Math.Max(0,Num(b["capacity"])),run=(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0);
            if(active&&Num(b["moth"])>0)
            {
                double before=capacity;capacity-=Math.Min(capacity,Num(b["moth"]));
                run=capacity>0?Math.Min(1,run*before/capacity):0;
            }
            double total=0,need=0,full=0,requests=0;
            for(int i=0;i<lines.Count;i++)
            {
                double f=Num(lines[i]["perCap"])*capacity,e=staff?.Count==lines.Count?Num(staff[i]):0;
                double planned=active?f*Math.Max(run,.35):0;
                levels.Add(f);employees.Add(e);needs.Add(planned);
                full+=f;total+=e;need+=planned;
                requests+=Math.Max(0,Math.Min(planned-e,.1*f));
            }
            var rows=new JArray(
                Info("employed","Employed (thousands of workers)","worker",total,"qty"),
                Info("need","Needed at the planned run","hard-hat",need,"qty"),
                Info("full","Full staff at capacity","gear-run",full,"qty"));
            string outlook; int delay=0;bool fall=false;
            if(plot)outlook="plot";
            else if(!active)outlook="idle";
            else if((int?)b["ownerType"]==4||Flag(t.Find("buildings",(string)b["type"])?["public"]))outlook=requests>1e-9?"public":"staffed";
            else
            {
                var row=NativeLabour.StaffSignals(w,index,needs,employees);
                var dm=row["dm"];bool pin=Flag(row["pm"]),subsidy=Flag(b["subsidised"]);
                double margin=Num(dm["m"]),reserve=Num(row["res"]),rho=Num(row["rho"]),floor=Num(row["floor"]);
                if(subsidy)margin=Math.Max(.15,margin);
                double rev=Num(row["rev"]),expected=pin?margin:subsidy?1:rev>0?(rev-Num(row["cost"]))/rev:-1;
                int week=(int)w.State["week"],age=week-((int?)b["opened"]??-52);
                int cool=Math.Max(0,((int?)b["cool"]??0)-1),wait=Math.Max(0,((int?)b["hireWait"]??0)-1);
                bool unpaid=(int?)b["coverShortWk"]==week-1&&!subsidy;
                double sold=Flag(dm["under"])||pin?1:Num(row["sold"]);
                double grew=Num(b["grewLv"]);
                double share=week-(int?)b["grewWeek"]<13&&grew>0?Math.Min(1,grew/Math.Max(Num(b["capacity"]),grew)):0;
                double req=0,cut=0,target=0;
                var tau=row["tau"];
                for(int i=0;i<lines.Count;i++)
                {
                    double e=Num(employees[i]),f=Num(levels[i]);
                    double goal=(string)tau=="hold"?e:tau.Type==JTokenType.Float||tau.Type==JTokenType.Integer?
                        Num(tau)*f:Math.Min(LabourDecisions.StaffTarget(expected,f),sold*f);
                    goal=Math.Max(goal,share*f);target+=goal;
                    double change=unpaid?-.03*e:LabourDecisions.StaffStep(e,goal,f);
                    if(change<0)cut-=change;else if(wait==0)req+=Math.Max(0,Math.Min(change,f-e));
                }
                bool failed=(int?)b["hireFail"]==1,test=Flag(NativeLabour.Parameters(w)["test"]);
                if(unpaid){outlook="unpaid";delay=4;}
                else
                {
                    double wage=Num(b["wage"]);if(wage<floor-1e-12)wage=floor;
                    double fill=need>0?total/need:1,employed=full>0?total/full:1;
                    fall=age>=13&&margin<=.10&&reserve<.5&&cool==0&&rho>=1.2&&wage*.9>=floor-1e-12&&(test||fill>=.95);
                    bool vacancy=test?(rho<=.9||failed&&employed<.5):(BuildingMetrics.Read(b,BuildingMetrics.Field.Vacancies)??0)>=4&&employed<.5;
                    bool rise=age>=2&&margin>=.2&&margin-.1*Num(dm["wageShare"])>=.15&&cool==0&&vacancy;
                    if(cut>1e-9&&cut>=req)outlook="layoff";
                    else if(req>1e-9)outlook=rise?"raise":"hiring";
                    else if(wait>0&&target>total+1e-9){outlook="paused";delay=wait;}
                    else outlook=total<need-1e-9?"holding":"staffed";
                }
                rows.Add(Info("target","Staff target: none at an expected margin of 0% or less, full staff from 25% (a full week at expected prices and this wage)","hard-hat",target,"qty"));
                rows.Add(Info("expected","Expected margin of a full week","margin",expected,"pct"));
                rows.Add(Info("margin","Margin of its sales (wages cut at 10% or less once 95% staffed; raised at 20% if 15% is left after it, for vacancies open 4 weeks while under half staffed)","margin",margin,"pct","bmargin:"+id));
                rows.Add(Info("reserve","Reserve (rides out a loss above 50%)","reserve",reserve,"pct","breserve:"+id));
                rows.Add(Info("rho","Wealth a worker family affords on this pay ÷ target (cut wages at 1.2 or more, lay off at 0.66 or less, raise at 0.9 or less)","basket",rho,"ratio"));
                rows.Add(Info("hire_rate","Hiring rate a week (share of full staff)","hire",BuildingMetrics.Read(b,BuildingMetrics.Field.HireRate),"pct"));
                rows.Add(Info("cool","Weeks before the next wage change or lay-off","timer",cool,"weeks"));
                rows.Add(Info("wait","Weeks before hiring may resume","timer",wait,"weeks"));
                var note=Info("failed",failed?"Last hiring request filled under half":"Last hiring request filled",failed?"warning":"check",null);
                note["word"]=true;rows.Add(note);
            }
            var (word,icon,brief)=Outlook(outlook);
            if(fall)word+="; cutting wages";
            string hint=plot?"Subsistence farming has no wage, margin or reserve: families eat what they grow.":
                delay>0?word+"; next step in "+delay+" week"+(delay==1?"":"s")+".":char.ToUpperInvariant(word[0])+word.Substring(1)+".";
            return new JObject {["id"]="bstaff:"+id,["title"]="Staff: "+Name(t,b),["icon"]=icon,["unit"]="word",
                ["value"]=word,["outlook"]=outlook,["short"]=brief,["wait"]=delay,["sum"]=false,["lines"]=rows,["hint"]=hint,
                ["links"]=plot?new JArray():new JArray("bwage:"+id,"bmargin:"+id,"breserve:"+id)};
        }
        public static JObject Use(NativeWorld w,int index)
        {
            var t=NativeData.Tables(w.Data);var b=(JObject)w.State["buildings"][index];
            int s=(int)b["state"],nation=w.Column<int>(w.State["states"]["nation"])[s];
            string type=(string)b["type"];
            var recipe=NativeLabour.StaffRecipe(w,b);var account=b["acct"];
            double run=(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0),factor=(BuildingMetrics.Read(b,BuildingMetrics.Field.InputFactor)??1);
            var lines=new JArray(Info("run","Staffed run","gear-run",run,"pct"));
            var links=new JArray();
            var fill=b["inFill"] as JArray;
            for(int i=0;i<recipe.Inputs.Length;i++)
            {
                var x=recipe.Inputs[i];
                string name=x.IsService?(string)(t.Has("services")?t["services"][x.Index]:
                    t.Rows("goods").Where((_,j)=>MarketOrder.ServiceSlot(t,j)).ElementAt(x.Index))["id"]:(string)t["goods"][x.Index]["id"];
                bool hit=WeeklyAccount.MissingInput(account,i);
                double value=InputFills.Read(fill,i);
                lines.Add(Info("fill_"+i,name+" delivered"+(hit?" · short":""),x.IsService?"crate":"g-"+name,value,"pct"));
                if(hit&&!x.IsService&&links.Count<3)links.Add("price:"+t["states"][s]["id"]+":"+name);
            }
            lines.Add(Info("factor","Throughput · the lowest input delivered","gauge",factor,"pct"));
            var building=t.Find("buildings",type);
            string group=(string)building?["group"]??"";
            bool land=group.StartsWith("Land",StringComparison.Ordinal),works=group.StartsWith("Works",StringComparison.Ordinal);
            string effect=type=="port"?"port":type=="wagonyard"||type=="railway"?"infra":
                land&&type!="timbercamp"&&type!="fishery"&&type!="rubberp"?"agri":works?"company":null;
            if(effect=="company")
            {
                bool priv=b["shares"] is JArray shares&&shares.Count>1?
                    shares.Any(x=>(int?)x["type"]!=4&&(x["heldBy"]==null||x["heldBy"].Type==JTokenType.Null)&&Num(x["lv"])>0):
                    (int?)b["ownerType"]!=4;
                if(!priv||Flag(b["closed"])||Flag(building?["public"]))effect=null;
            }
            int cap=20;
            var caps=new JArray(Info("eos_cap_Base level cap","· Level cap: Base level cap","gear-run",20));
            void Cap(string label,int add)
            {
                cap+=add;caps.Add(Info("eos_cap_"+label,"· Level cap: "+label,"gear-run",add));
            }
            if(nation>=0)
            {
                foreach(var (tech,add) in new[]{("P-45",10),("P-51",20)})
                {
                    int k=t.Has("techs")?t["techs"].IndexOf(tech):-1;
                    if(k>=0&&w.State["nations"]["tech"] is JObject techs&&NativeWorld.IntegerAt(w.Column(techs), nation*t["techs"].Count+k)==1)
                        Cap("Technology: "+((string)t["techs"][k]["name"]??tech),add);
                }
                if(w.State["diplo"] is JObject diplomacy&&diplomacy["blocs"] is JArray blocs&&blocs.Count>0&&diplomacy["union"] is JObject union)
                {
                    int leader=NativeWorld.IntegerAt(w.Column(union), nation);
                    var principles=leader>=0?blocs.FirstOrDefault(x=>(int)x["leader"]==leader)?["principles"] as JObject:null;
                    var rules=w.Data["politicsConstants"]["PRINCIPLES"];
                    if(principles!=null)foreach(var entry in principles.Properties())
                    {
                        int level=(int)entry.Value;if(level<1)continue;
                        var def=rules["GROUPS"][entry.Name];if(def==null)continue;
                        var effects=def["levels"][Math.Min(level,(int)rules["TOP"])-1];
                        string label="Trade League principle: "+def["name"]+" ";
                        if(effect!=null&&Num(effects[effect])!=0)
                        {
                            double value=Num(effects[effect]);
                            string pct=(Math.Floor(value*1000+.5)/10).ToString("+0.#;-0.#;0",CultureInfo.InvariantCulture)+"%";
                            lines.Add(Info("bloc:"+effect+":"+entry.Name,label+pct,"crown",value,"pct"));
                        }
                        if(Num(effects["eosCap"])!=0)Cap(label+level,(int)effects["eosCap"]);
                    }
                }
            }
            if(!Flag(b["plot"])&&type!="construction"&&(land||works||group.StartsWith("Mines",StringComparison.Ordinal)||
                type=="tenements"||type=="university"||type=="government_offices"))
            {
                double levels=Num(b["levels"]),counted=Math.Max(0,Math.Min(levels,cap)-1);
                lines.Add(Info("eos",FormattableString.Invariant($"Economy of scale · {counted} of {levels} levels count (cap level {cap})"),"gear-run",.01*counted,"pct"));
                foreach(var line in caps)lines.Add(line);
            }
            return new JObject {["id"]="buse:"+b["id"],["title"]="Use: "+Name(t,b),["icon"]="gauge",["unit"]="pct",
                ["value"]=run*factor,["sum"]=false,["lines"]=lines,["links"]=links};
        }
    }
}
