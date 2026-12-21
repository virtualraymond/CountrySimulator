using System;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        // Layout captures exercise the real controls on isolated view copies.
        // Never advance the clock, score a year or send a command to create a fixture.
        internal static string ReportCapture(string prefix){
            string route=Environment.GetEnvironmentVariable("LEDGER_UI_ROUTE");
            return route!=null&&route.StartsWith(prefix+"-",StringComparison.Ordinal)
                &&Environment.GetCommandLineArgs().Contains("-ledgerLayoutCheck")?route:null;
        }

        internal static JObject AssessmentFixture(JObject source,GameTables tables,string route){
            var copy=(JObject)source.DeepClone();
            var v=(JObject)copy["verdict"];
            int year=(int)v["from"];
            v["year"]=year;v["scored"]=true;
            v["open"]=route=="paths-open";
            if(route=="paths-pending")v["pending"]="B";
            if(route=="paths-chosen"){v["fork"]=1;v["active"]=1;}
            if(route=="verdict-ended"){
                v["over"]="receivership";v["endLine"]="receivership:"+year;
            }
            int active=(int)v["active"];
            if(v["paths"] is JArray paths&&paths.Count>active&&paths[active] is JArray goals){
                for(int i=0;i<goals.Count;i++){
                    goals[i]["progress"]=i==0?1:.4;
                    goals[i]["points"]=i==0?25:6;
                }
            }
            if(route=="verdict-ended"&&v["risk"] is JObject risk){
                risk["defaults"]=2;risk["lastYear"]=year;
            }
            v["goalPts"]=37;v["workPts"]=12.5;
            var rows=new JArray();
            foreach(var nation in tables.Rows("nations").Where(x=>(string)x["id"]!="unclaimed")){
                int i=rows.Count;
                int grade=route=="verdict-ended"?Math.Min(i+3,4):Math.Min(i,4);
                double total=new[]{88,72,56,42,31}[grade];
                rows.Add(JObject.FromObject(new{id=(string)nation["id"],rank=i+1,grade,
                    total,standing=180-i,scores=new[]{72.0,45,83,61,90,49.5}}));
            }
            v["rows"]=rows;v["ranked"]=rows.Count;
            foreach(var (m,i) in v["measures"].Select((m,i)=>(m,i))){
                m["score"]=rows[0]["scores"][i];m["median"]=35+i*4;
                m["rank"]=1;m["tied"]=rows.Count-1;
            }
            v["trends"]=JArray.FromObject(Enumerable.Range(0,7).Select(i=>new{from=year-5,d=i-3}));
            return copy;
        }

        void NationalPaths(JObject view,Action<JObject> issue)
        {
            var panel=Panel();
            if(ReportCapture("paths") is string route){
                view=AssessmentFixture(view,setup.Tables,route);
                issue=_=>throw new InvalidOperationException("Preview only");
                ReportCopy(panel,"Layout fixture · No orders",12);
            }
            var v=view["verdict"];
            string nation=(string)view["nation"],arch=(string)v["arch"];
            string Name(string table,string id)=>(string)setup.Tables.Find(table,id)?["name"]??id.Replace('_',' ');
            Label Entry(VisualElement parent,string icon,string text,int size=13,bool bold=false)
            {
                var row=ReportLine(parent);
                row.style.marginTop=4;
                Art(row,icon,size+2,size+2).style.marginRight=4;
                var label=ReportCopy(row,text,size,bold);
                label.style.flexShrink=1;
                label.style.unityTextAlign=TextAnchor.MiddleLeft;
                return label;
            }
            var banner=ReportLine(panel,45);
            banner.style.backgroundImage=Lacquer();
            banner.style.paddingLeft=9;
            var art=Art(banner,arch switch{
                "merchant_admiralty"=>"bn-port","forge_kingdom"=>"bn-factory","lyceum_realm"=>"bn-laboratory",
                "granary_crown" or "planters_republic"=>"bn-harvest","counting_house_republic"=>"bn-bank",
                "teeming_empire"=>"bn-workers",_=>"bn-market"
            },420,45);
            art.style.position=Position.Absolute;art.style.left=0;art.style.top=0;art.style.width=Length.Percent(100);
            art.scaleMode=ScaleMode.ScaleAndCrop;art.style.opacity=.38f;
            Entry(banner,"ui-nav-paths","National path",19,true);
            if((bool?)v["pathsRunning"]==false){
                ReportCopy(panel,"Paths are not running in this game yet.");
                return;
            }
            if(arch==null||!v["paths"].HasValues){
                ReportCopy(panel,"This nation has no national path. Only great works count toward Destiny.");
                return;
            }
            Entry(panel,"ui-ic-flag",Name("archetypes",arch)+" · "+Name("nations",nation),14,true).style.marginBottom=10;
            if(labels["starts"]?[arch] is JArray start){
                Entry(panel,"ui-ic-check","Strong in: "+start[0],12);
                Entry(panel,"ui-ic-warning","Bottleneck: "+start[1],12);
                Entry(panel,"ui-ic-crane","First builds: "+start[2],12);
            }
            bool open=(bool)v["open"];
            int fork=(int)v["fork"],year=(int)v["year"];
            string status=(string)v["pending"] is string queued?$"Set {queued} awaits settlement.":
                fork>=0?$"Path chosen · Set {(fork==1?"B":"A")}.":
                year<(int)v["from"]?$"Fork closed · The fork opens in the first week of {v["from"]}.":
                open?$"The fork is open. Choose before the end of {v["to"]}. Until then set A counts.":
                $"Fork closed · The fork closed at the end of {v["to"]}.";
            Entry(panel,open?"ui-ic-timer":fork>=0?"ui-ic-check":"ui-ic-lock",status).style.marginTop=13;
            string Goal(JToken g)
            {
                double x=(double)g["x"];
                string count=x.ToString(x<10?"0.00":"0");
                return (string)g["kind"] switch{
                    "made_share"=>$"Make {ReportRate(x)} of the continent's {Name("goods",(string)g["good"])}",
                    "svc_share"=>$"Sell {ReportRate(x)} of the continent's {Name("services",(string)g["service"])}",
                    "foreign"=>$"Lend abroad {ReportRate(x)} of a year's output",
                    "deposits_share"=>$"Hold {ReportRate(x)} of the continent's bank deposits",
                    "techs"=>$"Own {x:0} techs",
                    "firsts"=>$"Be first to {x:0} techs",
                    "literacy"=>$"Reach {ReportRate(x)} literacy",
                    "pop_ratio"=>$"Grow your people {count} times over",
                    "wage_g"=>$"Raise workers' real income {count} times",
                    "works"=>$"Finish {x:0} great work"+(x==1?"":"s"),
                    "law_not"=>$"End {Name("laws",(string)g["step"])} ({((string)g["group"]).Replace('_',' ')})",
                    _=>(string)g["kind"]
                };
            }
            var sets=new VisualElement();panel.Add(sets);
            foreach(int j in new[]{0,1}){
                string set=j==0?"A":"B";
                bool active=(int)v["active"]==j;
                string title=(string)labels["forks"]?[arch]?[j]??set;
                string suffix=active?fork>=0?"   chosen":"   counts until you choose":"";
                var heading=Entry(sets,active?"ui-ic-check":"ui-nav-paths",$"Set {set}: {title}"+suffix,15,true);
                var band=heading.parent;
                band.style.backgroundImage=Lacquer(active);
                band.style.marginTop=11;band.style.paddingLeft=6;
                band.style.minHeight=30;
                band.style.borderBottomWidth=1;band.style.borderBottomColor=active?BarGold:FineRule;
                if(active)heading.style.color=BarGold;
                int index=0;
                foreach(var goal in v["paths"][j]){
                    double? progress=(double?)goal["progress"];
                    var block=new VisualElement();sets.Add(block);
                    block.style.marginLeft=25;
                    string text=$"{++index}.  "+Goal(goal);
                    if(active&&progress==null)text+=(bool)v["scored"]?"    ·    Not yet":$"    ·    First scored at the end of {year}";
                    Entry(block,progress>=1?"ui-ic-check":"ui-nav-paths",text);
                    if(!active||!progress.HasValue)continue;
                    double now=progress.Value*(double)goal["x"];
                    string info=(string)goal["kind"] switch{
                        "law_not"=>"","techs" or "firsts" or "works"=>$", now {now:0}",
                        "pop_ratio" or "wage_g"=>$", now {now:0.00}×",_=>", now "+ReportRate(now)
                    };
                    var track=new VisualElement();block.Add(track);
                    track.style.height=6;track.style.backgroundColor=new Color(0,0,0,.45f);
                    var fill=new VisualElement();track.Add(fill);fill.style.height=6;
                    fill.style.width=Length.Percent(Mathf.Clamp01((float)progress.Value)*100);
                    fill.style.backgroundColor=progress>=1?BarGreen:BarGold;
                    var detail=ReportCopy(block,progress>=1?"Met · 25 points":ReportRate(progress.Value)+" done"+info+" (15 points × share, 25 when met)",12);
                    detail.style.unityTextAlign=TextAnchor.MiddleLeft;
                }
                var choose=ReportLink(sets,"Choose set "+set,()=>{
                    try{
                        issue(JObject.FromObject(new{kind="choose_path",nation,args=new{set}}));
                        sets.SetEnabled(false);
                        ReportCopy(panel,"Set "+set+" submitted for the next weekly settlement.");
                    }catch(Exception e){ReportCopy(panel,e.Message);}
                });
                if(open)choose.tooltip="This choice is permanent. You cannot switch to the other set later.";
                choose.SetEnabled(open);
                choose.style.alignSelf=Align.FlexStart;
                choose.style.marginTop=5;
                // An icon child disables UI Toolkit's intrinsic text width on a Button.
                choose.style.width=139;
                choose.style.whiteSpace=WhiteSpace.NoWrap;
                choose.style.paddingLeft=24;
                var indicator=Art(choose,open?"ui-nav-paths":"ui-ic-lock",15,15);
                indicator.style.position=Position.Absolute;indicator.style.left=4;
                choose.tooltip=status;
            }
            var mine=v["rows"].FirstOrDefault(x=>(string)x["id"]==nation);
            var destiny=Entry(panel,"ui-ic-laurel",$"Destiny   {(double?)mine?["scores"]?[5]??0:0} of 100 (goals plus 12.5 per great work)");
            destiny.style.marginTop=16;
        }
    }

    public static class VerdictScreen
    {
        static readonly Color Ink = new Color32(22, 35, 46, 255);
        static readonly Color Cream = new Color32(236, 227, 202, 255);
        static readonly Color Gold = new Color32(229, 190, 121, 255);
        static readonly string[] Grades = { "Exemplar of Aurelith", "Commended", "Respectable", "Faltering", "Found Wanting" };

        sealed class VerdictMemory
        {
            public int tab;
            public string sort="rank",query="";
            public bool descending;
            public readonly System.Collections.Generic.HashSet<string> events=new System.Collections.Generic.HashSet<string>();
        }

        public static void Show(VisualElement root, GameTables tables, JObject view, Action<JObject> issue, Action back, Action<string> go=null, Action<string,string,int> navigate=null)
        {
            string capture=CampaignScreen.ReportCapture("verdict");
            if(capture!=null)view=CampaignScreen.AssessmentFixture(view,tables,capture);
            root.Clear();
            var page = root as ScrollView;
            if (page == null)
            {
                page = new ScrollView();
                page.style.flexGrow = 1;
                page.style.minHeight = 0;
                root.Add(page);
            }
            page.style.backgroundColor = Color.clear;
            page.style.width = Length.Percent(100);
            page.style.maxWidth = 1050;
            page.style.alignSelf = Align.Center;
            page.style.paddingLeft = page.style.paddingRight = 14;
            page.style.paddingTop = 12;
            var heading = Row(page);
            heading.style.backgroundImage=CampaignScreen.Lacquer();
            heading.style.paddingLeft=heading.style.paddingRight=10;
            CampaignScreen.Art(heading,"ui-ic-laurel",30,30);
            Text(heading, "  The Verdict of 1900"+(capture==null?"":"  ·  Layout fixture"), 22, true).style.flexGrow = 1;
            heading.tooltip="Scores are assessed each year from the last five years. The first scores arrive at the end of the first year. The final assessment closes 1900.";
            Click(heading, "Back", back);
            if (!(view["verdict"] is JObject v)) { Text(page, "Scoring is unavailable."); return; }
            string nation = (string)view["nation"];
            string Name(string table, JToken key)
            {
                string id = (string)key;
                return (string)tables.Find(table, id)?["name"] ?? id?.Replace('_', ' ');
            }
            string Grade(JToken row) => Grades[(int)row["grade"]];
            void GradeChip(VisualElement host,JToken row){
                int index=(int)row["grade"];
                string icon=index switch{0=>"laurel",1=>"check",2=>"scales",3=>"warning",_=>"cross"};
                CampaignScreen.Art(host,"ui-ic-"+icon,16,16).style.marginRight=4;
                Text(host,Grade(row),14).style.color=index switch{
                    0 or 1=>(Color)new Color32(143,216,153,255),3=>Gold,4=>(Color)new Color32(244,137,114,255),_=>Cream
                };
            }
            string over = (string)v["over"];
            var rows = v["rows"].OfType<JObject>().ToArray();
            var mine = rows.FirstOrDefault(x => (string)x["id"] == nation);
            Text(page, Name("nations", nation) + " · " + v["year"], 15);
            if (over != null)
            {
                var end=System.Text.RegularExpressions.Regex.Match((string)v["endLine"]??"",@":(\d{4})$");
                string whenEnded=end.Success?" in "+end.Groups[1].Value:"";
                Text(page, over switch
                {
                    "verdict" => "The year 1900 has closed. The Verdict is final.",
                    "receivership" => $"Receivership ended the campaign{whenEnded} after a second default in ten years. The score is capped at {v["earlyCap"]}.",
                    "collapse" => $"The government fell{whenEnded} with an empty treasury. The score is capped at {v["earlyCap"]}.",
                    _ => "This campaign has ended."
                }, 18, true);
            }
            Color blue=new Color32(155,203,226,255);
            Color red=new Color32(244,137,114,255);
            Color green=new Color32(143,216,153,255);
            string[] measures={"Weight","Prosperity","Welfare","Knowledge","Stability","Destiny"};
            string[] icons={"ui-ic-scales","ui-ic-trend","ui-ic-worker","ui-ic-book","ui-ic-flag","ui-nav-paths"};
            string[] targets={"planner","markets","workforce","research","assets","paths"};
            string[] links={"Build…","See Market","See Workforce","See Technology","See Debt","See Paths"};
            string[] notes={"Share and growth of continental real output.","Real income per person against the median nation.",
                "Level and growth of workers’ real income.","Technologies owned and literacy.",
                "Defaults, famines and falls reduce stability.","Three national goals and completed great works."};
            void Explain(VisualElement e,string key,string tip){
                e.tooltip=tip.Replace("Explain ","");
            }
            VisualElement Strip(VisualElement parent,string title,string icon){
                var r=Row(parent);r.style.backgroundImage=CampaignScreen.Lacquer();
                r.style.marginTop=5;r.style.paddingLeft=9;r.style.paddingRight=7;
                r.style.borderBottomWidth=.9f;r.style.borderBottomColor=Gold;
                r.style.minHeight=31;
                CampaignScreen.Art(r,icon,18,18).style.marginRight=5;
                Text(r,title,15,true).style.flexGrow=1;
                return r;
            }
            string Trend(int i){
                if(!(v["trends"]?[i] is JObject t))return "—";
                double d=(double)t["d"];
                return (d>.5?"▲ ":d<-.5?"▼ ":"■ ")+$"{Math.Abs(d):0.0} since {t["from"]}";
            }
            if(mine!=null){
                var total=Strip(page,"Total","ui-ic-laurel");
                var points=Text(total,$"{(double)mine["total"]:N1} / 100   ·   {Trend(0)}    ",17,true);
                GradeChip(total,mine);
                Explain(points,"verdict:"+nation+":total","Explain total score");
                Text(total,(int)mine["rank"]>0?$"      Rank {mine["rank"]} of {v["ranked"]}      ":"   Unranked   ",15);
                var prestige=Text(total,$"Prestige {(double)mine["standing"]:N0}",15,true);
                Explain(prestige,"standing:"+nation,"Explain prestige");
            }
            var tabs=Row(page);
            var panel=new VisualElement();page.Add(panel);
            var memory=CampaignScreen.ReportMemory<VerdictMemory>(root);
            Action[] pages=new Action[4];
            pages[0]=Scores;pages[1]=Paths;pages[2]=Standings;pages[3]=Risks;
            void Select(Action draw){
                memory.tab=Array.IndexOf(pages,draw);
                panel.Clear();
                int index=0;
                foreach(var b in tabs.Children().OfType<Button>()){
                    bool selected=pages[index++]==draw;
                    b.style.backgroundImage=CampaignScreen.Lacquer(selected);
                    b.style.color=selected?Gold:Cream;
                    b.style.flexGrow=1;
                    b.style.borderBottomColor=selected?Gold:Ink;
                }
                draw();page.scrollOffset=Vector2.zero;
            }
            Click(tabs,"Scores",()=>Select(Scores));
            Click(tabs,"National path",()=>Select(Paths));
            Click(tabs,"Standings",()=>Select(Standings));
            Click(tabs,"Risks",()=>Select(Risks));
            if(capture=="verdict-standings")Select(Standings);
            else Select(pages[memory.tab]);

            void Radar(VisualElement host){
                var chart=new VisualElement();host.Add(chart);
                chart.style.width=290;chart.style.height=223;
                chart.style.backgroundColor=new Color(0,0,0,.14f);
                CampaignScreen.Edge(chart,new Color(.76f,.6f,.3f,.3f),.6f,4);
                Vector2 Point(int j,double value){
                    float angle=j*Mathf.PI/3-Mathf.PI/2;
                    return new Vector2(145,110)+new Vector2(Mathf.Cos(angle),Mathf.Sin(angle))*(float)value*.78f;
                }
                for(int i=0;i<6;i++){
                    var label=Text(chart,measures[i],11,true);
                    var pt=Point(i,i%3==0?118:141);
                    label.style.position=Position.Absolute;label.style.width=94;
                    label.style.left=pt.x-47;label.style.top=pt.y-11;
                    label.style.unityTextAlign=TextAnchor.MiddleCenter;
                }
                chart.generateVisualContent+=ctx=>{
                    var p=ctx.painter2D;
                    void Shape(Func<int,double> value,Color color,bool fill=false,bool dashed=false){
                        Vector2 At(int i)=>Point(i%6,Math.Max(0,Math.Min(100,value(i%6))));
                        p.BeginPath();p.MoveTo(At(0));
                        for(int j=1;j<6;j++)p.LineTo(At(j));
                        p.ClosePath();
                        if(fill){p.fillColor=new Color(color.r,color.g,color.b,.2f);p.Fill();}
                        if(dashed){
                            p.BeginPath();
                            for(int j=0;j<6;j++){
                                var a=At(j);var b=At(j+1);
                                float length=(a-b).magnitude;
                                for(float x=0;x<length;x+=6){
                                    p.MoveTo(Vector2.Lerp(a,b,x/length));p.LineTo(Vector2.Lerp(a,b,(x+3)/length));
                                }
                            }
                        }
                        p.strokeColor=color;p.lineWidth=fill?1.7f:.8f;p.Stroke();
                    }
                    var rule=new Color(1,1,1,.16f);
                    foreach(int ring in new[]{25,50,75,100})Shape(_=>ring,rule);
                    p.BeginPath();
                    for(int i=0;i<6;i++){p.MoveTo(Point(i,0));p.LineTo(Point(i,100));}
                    p.Stroke();
                    Shape(j=>(double?)v["measures"][j]["median"]??0,blue,true,true);
                    Shape(j=>(double)mine["scores"][j],Gold,true);
                };
            }

            void Scores(){
                Risks();
                if(mine==null){
                    var waiting=Strip(panel,"Verdict scores","ui-ic-lock");
                    Text(waiting,(bool?)v["present"]==false?"Scores are not running in this game yet.":"The first scores come at the end of the first year.",14);
                    Text(panel,string.Join("     ·     ",measures),14).style.color=Cream;
                }else{
                    var scoreBand=Strip(panel,"Your scores in gold   ·   Continental median dashed","ui-ic-scales");
                    if(capture=="verdict-scored"){
                        Text(scoreBand,"Layout fixture",12);
                        scoreBand.RegisterCallback<GeometryChangedEvent>(_=>{
                            if(scoreBand.panel==null)return;
                            float y=scoreBand.worldBound.y-page.contentContainer.worldBound.y;
                            page.scrollOffset=new Vector2(0,y);
                        });
                    }
                    var comparison=Row(panel);comparison.style.flexWrap=Wrap.NoWrap;
                    Radar(comparison);
                    var list=new VisualElement();comparison.Add(list);list.style.flexGrow=1;
                    for(int j=0;j<6;j++){
                        int i=j;
                        var m=v["measures"][i];
                        double score=(double)m["score"];
                        var row=Row(list);row.style.minHeight=36;row.style.marginBottom=1;
                        row.style.backgroundColor=new Color(0,0,0,.2f);
                        row.style.paddingLeft=6;
                        row.style.flexWrap=Wrap.NoWrap;
                        CampaignScreen.Art(row,icons[i],17,17);
                        var label=Text(row,$" {measures[i]}  {(double)m["weight"]:P0}",13,true);
                        label.style.width=147;
                        var rivals=rows.Where(x=>x!=mine&&(int)x["rank"]>0).OrderByDescending(x=>(double)x["scores"][i])
                            .ThenBy(x=>tables["nations"].IndexOf((string)x["id"])).Take(3);
                        row.tooltip=notes[i]+"\nBest rivals · "+string.Join(", ",rivals.Select(x=>$"{Name("nations",x["id"])} {(double)x["scores"][i]:0}"))+
                            $"\nMedian {(double?)m["median"]:0.0} · Weighted points {score*(double)m["weight"]:0.00}";
                        var scoreLabel=Text(row,$"{score:N1}",14,true);scoreLabel.style.width=43;
                        Explain(scoreLabel,"verdict:"+nation+":"+m["key"],"Explain "+measures[i]);
                        var track=new VisualElement();row.Add(track);
                        track.style.height=7;track.style.flexGrow=1;track.style.backgroundColor=Ink;
                        var fill=new VisualElement();track.Add(fill);fill.style.height=7;fill.style.backgroundColor=Gold;
                        fill.style.width=Length.Percent(Mathf.Clamp((float)score,0,100));
                        var tick=new VisualElement();track.Add(tick);tick.style.position=Position.Absolute;
                        tick.style.left=Length.Percent(50);tick.style.height=7;tick.style.width=1;tick.style.backgroundColor=Cream;
                        var rank=Text(row,(int?)m["rank"] is int r?$"   {r} of {v["ranked"]}":"   —",12);
                        rank.style.width=73;
                        if((int?)m["tied"]>0)rank.tooltip="Tied with "+m["tied"];
                        Text(row,Trend(i+1),12).style.width=117;
                        if(go!=null){
                            var link=Click(row,links[i],()=>go(targets[i]));
                            link.style.width=126;
                            link.tooltip="Open the screen that affects "+measures[i]+".";
                        }
                    }
                    Text(panel,(double)v["marks"]>0?$"{(double)v["marks"]:0.0} Stability points lost":"No Stability marks",14);
                    Standings();
                    Strip(panel,"Your century’s causes","ui-ic-scroll").tooltip="Continent-wide panics, then your own panics and defaults.";
                    if(v["events"]?.HasValues!=true)Text(panel,"No panics or defaults so far.",14);
                    else foreach(var ev in v["events"]){
                        var row=Row(panel);
                        CampaignScreen.Art(row,"ui-ic-"+((string)ev["icon"]??"info"),16,16);
                        Text(row,$"{ev["year"]}   {ev["text"]}",14).style.flexShrink=1;
                        string why=(string)ev["why"];
                        if(string.IsNullOrEmpty(why))continue;
                        string eventKey=(string)ev["ref"]??(ev["week"]+"|"+ev["text"]);
                        var more=Text(panel,why,13);
                        more.style.display=memory.events.Contains(eventKey)?DisplayStyle.Flex:DisplayStyle.None;
                        Click(row,"Details",()=>{
                            bool show=memory.events.Add(eventKey);
                            if(!show)memory.events.Remove(eventKey);
                            more.style.display=show?DisplayStyle.Flex:DisplayStyle.None;
                        });
                    }
                }
                Click(panel,"View national goals",()=>Select(Paths));
            }

            string Goal(JToken g)
            {
                double x = (double)g["x"];
                return (string)g["kind"] switch
                {
                    "made_share" => $"Make {x:P0} of the continent’s {Name("goods", g["good"])}",
                    "svc_share" => $"Sell {x:P0} of the continent’s {Name("services", g["service"])}",
                    "foreign" => $"Lend {x:P0} of annual output abroad",
                    "deposits_share" => $"Hold {x:P0} of the continent’s deposits",
                    "techs" => $"Own {x:N0} technologies",
                    "firsts" => $"Discover {x:N0} technologies first",
                    "literacy" => $"Reach {x:P0} literacy",
                    "pop_ratio" => $"Grow population to {x:0.##} times its starting size",
                    "wage_g" => $"Raise workers’ real income to {x:0.##} times the baseline",
                    "works" => x == 1 ? "Finish one great work" : $"Finish {x:N0} great works",
                    "law_not" => $"End {Name("laws", g["step"])} in {((string)g["group"]).Replace('_', ' ')}",
                    _ => (string)g["kind"]
                };
            }

            void Paths()
            {
                string arch = (string)v["arch"];
                if (!v["paths"].HasValues)
                {
                    Text(panel, "This nation has no national path. Only great works count toward Destiny.");
                    return;
                }
                Text(panel, Name("archetypes", arch), 21, true);
                bool open = (bool)v["open"];
                string pending = (string)v["pending"];
                int fork = (int)v["fork"], year = (int)v["year"];
                string status = pending != null ? $"Set {pending} awaits settlement." :
                    fork >= 0 ? $"Set {(fork == 1 ? "B" : "A")} was chosen permanently." :
                    year < (int)v["from"] ? $"Set A counts until you choose. Choose once between {v["from"]} and {v["to"]}." :
                    open ? $"Choose once by the end of {v["to"]}. Set A counts by default." : "The choice window is closed.";
                Text(panel, status);
                Text(panel, "A completed goal is worth 25 points. A partial goal earns 15 times its completion share. Each of the first two great works adds 12.5 points.", 16);
                if (mine != null)
                    Text(panel, $"Last assessment · Goals {v["goalPts"]:N1} · Great works {v["workPts"]:N1} · Destiny {mine["scores"][5]:N1} / 100");
                var boxes = new VisualElement();
                panel.Add(boxes);
                var receipt = new VisualElement();
                panel.Add(receipt);
                for (int j = 0; j < 2; j++)
                {
                    string set = j == 0 ? "A" : "B";
                    string label = (string)view["forks"]?[arch]?[j] ?? "Set " + set;
                    bool active = (int)v["active"] == j;
                    Text(boxes, $"{set} · {label}" + (active ? " · Active" : ""), 20, true);
                    foreach (var goal in v["paths"][j])
                    {
                        Text(boxes, Goal(goal));
                        if (!active) continue;
                        if ((double?)goal["progress"] is double pct)
                            boxes.Add(new ProgressBar { value = (float)(pct * 100), highValue = 100,
                                title = $"{(pct >= 1 ? "Met" : pct.ToString("P1"))} · {goal["points"]:N1} points" });
                        else Text(boxes, "First assessed at year end.", 15);
                    }
                    if (!open) continue;
                    Click(boxes, "Choose " + label, () =>
                    {
                        issue(JObject.FromObject(new { kind = "choose_path", nation, args = new { set } }));
                        boxes.SetEnabled(false);
                        Text(receipt, $"Set {set} submitted for the next weekly settlement.");
                    }).tooltip="Choose this national path permanently. You cannot switch to the other set later.";
                }
            }

            void Standings()
            {
                if(mine==null){Text(panel,"Ranks appear after the first assessment.");return;}
                var band=Strip(panel,"All nations","ui-ic-flag");
                Text(band,"Find a nation  ",13);
                var filter=new TextField();
                filter.style.width=225;filter.style.fontSize=14;
                band.Add(filter);
                string sort=memory.sort;bool descending=memory.descending;
                filter.SetValueWithoutNotify(memory.query);
                var headingRow=Row(panel);
                var list=new VisualElement();panel.Add(list);
                void Draw(string term){
                    memory.query=term;memory.sort=sort;memory.descending=descending;
                    list.Clear();headingRow.Clear();
                    foreach(var (field,title,width) in new[]{("rank","Rank",10),("id","Nation",38),("total","Total",16),("grade","Grade",35)}){
                        var button=Click(headingRow,title+(field==sort?(descending?" ↓":" ↑"):""),()=>{
                            descending=field==sort?!descending:field=="total";sort=field;Draw(filter.value??"");
                        });
                        button.style.width=Length.Percent(width);button.style.marginLeft=button.style.marginRight=0;
                    }
                    var visible=rows.Where(x=>Name("nations",x["id"]).IndexOf(term,StringComparison.OrdinalIgnoreCase)>=0);
                    if(sort=="id")visible=descending?visible.OrderByDescending(x=>Name("nations",x["id"])):visible.OrderBy(x=>Name("nations",x["id"]));
                    else visible=descending?visible.OrderByDescending(x=>(double)x[sort]):visible.OrderBy(x=>(double)x[sort]);
                    foreach(var r in visible){
                        var row=Row(list);
                        row.style.flexWrap=Wrap.NoWrap;
                        row.style.backgroundImage=CampaignScreen.Lacquer(r==mine);
                        row.style.marginBottom=1;row.style.minHeight=32;
                        Text(row,(int)r["rank"]>0?"   #"+r["rank"]:"   —",14,r==mine).style.width=Length.Percent(10);
                        Text(row,Name("nations",r["id"])+(r==mine?" (you)":""),14,r==mine).style.width=Length.Percent(38);
                        var points=Text(row,$"{(double)r["total"]:N1}",14,true);points.style.width=Length.Percent(16);
                        Explain(points,"verdict:"+r["id"]+":total","Explain total");
                        var grade=Row(row);grade.style.width=Length.Percent(35);
                        grade.style.flexWrap=Wrap.NoWrap;
                        GradeChip(grade,r);
                        foreach(var cell in row.Children())cell.style.marginLeft=cell.style.marginRight=0;
                        row.tooltip=string.Join("   ·   ",measures.Select((title,i)=>title+" "+((double)r["scores"][i]).ToString("0")));
                    }
                    if(list.childCount==0)Text(list,"No matching nation.");
                }
                filter.RegisterValueChangedCallback(e=>Draw(e.newValue??""));
                Draw(memory.query);
            }

            void Risks()
            {
                var risk=v["risk"];
                if(!(risk is JObject))return;
                var defaults=Strip(panel,"Receivership","ui-ic-scroll");
                int count=(int)risk["defaults"];
                for(int i=0;i<2;i++){
                    var segment=new VisualElement();defaults.Add(segment);
                    segment.style.width=23;segment.style.height=10;segment.style.marginRight=3;
                    segment.style.backgroundColor=i<count?red:Ink;
                    CampaignScreen.Edge(segment,red,1,2);
                }
                var record=Text(defaults,$"  {count} of 2 defaults in ten years    ",14);
                record.style.color=count>0?red:blue;
                Explain(record,"debt:"+nation,"Explain debt and defaults");
                if(count>0&&(int?)risk["untilYear"] is int until)
                    Text(defaults,$"Last in {risk["lastYear"]} · leaves the count in {until}    ",13).tooltip=$"One more default before {until} ends the game on Standard.";
                if(go!=null)Click(defaults,"Open Assets",()=>go("assets"));
                var danger=Strip(panel,"Collapse","ui-ic-warning");
                double? weeks=(double?)risk["treasuryWeeks"],unrest=(double?)risk["unrest"];
                string reserveSpan=weeks>=520?"Over 10 years":weeks>=104?$"{Math.Floor(weeks.Value/52+.5):0} years":$"{weeks:0.0} weeks";
                var cash=Text(danger,(weeks==null?"Not yet":weeks<0?"Treasury overdrawn":reserveSpan+" of spending")+$"  (line {risk["collapseWeeks"]} weeks)   ",13);
                cash.style.color=weeks<(double)risk["collapseWeeks"]?red:weeks<8?Gold:blue;
                Explain(cash,"balance:"+nation,"A regime fall with less than "+risk["collapseWeeks"]+" weeks of spending causes collapse.");
                var unrestLabel=Text(danger,"Turmoil "+(unrest?.ToString("0")??"—")+"  (danger "+risk["dangerUnrest"]+")   ",13);
                unrestLabel.style.color=unrest>=(double)risk["dangerUnrest"]?red:unrest>=30?Gold:blue;
                Explain(unrestLabel,"unrest:"+nation,"Explain turmoil");
                if(go!=null){
                    Click(danger,"Open Budget",()=>go("budget"));
                    Click(danger,"Open Interest Groups",()=>go("interests"));
                }
                var gap=Strip(panel,"Gap to Expected Standard of Living","ui-ic-worker");
                gap.tooltip="Living standard compared with what workers expect. A negative gap means workers live below the level they remember.";
                var gaps=new CampaignScreen.SortRows<JToken>((x,k)=>Name("professions",x["prof"]),(x,k)=>(double)x[k],CampaignScreen.ReportOrder(root,"living-gaps"));
                gaps.Bind(Text(gap,"Profession",12),"prof",false);
                foreach(var title in new[]{"Actual","Expected","Difference"}){
                    var column=Text(gap,title,12);
                    gaps.Bind(column,title=="Difference"?"gap":title=="Actual"?"wl":"expect",true);
                    column.style.width=title=="Difference"?96:75;
                    column.style.unityTextAlign=TextAnchor.MiddleRight;
                }
                var entries=risk["gap"].ToArray();
                if(entries.Length==0)Text(panel,"No expectations recorded yet.",14);
                double left=Math.Max(0,entries.Select(x=>-(double)x["gap"]).DefaultIfEmpty().Max());
                double right=Math.Max(0,entries.Select(x=>(double)x["gap"]).DefaultIfEmpty().Max());
                double span=Math.Max(1,left+right);
                foreach(var x in entries){
                    double d=(double)x["gap"];
                    var row=Row(panel);row.style.minHeight=22;row.style.flexWrap=Wrap.NoWrap;
                    gaps.Add(x,row);
                    row.style.backgroundColor=new Color(0,0,0,.14f);
                    row.style.marginBottom=.7f;
                    CampaignScreen.Art(row,"pf-"+x["prof"],20,20).style.marginRight=5;
                    var profession=Text(row,Name("professions",x["prof"]),13);
                    profession.style.width=138;
                    profession.style.marginTop=profession.style.marginBottom=0;
                    var track=new VisualElement();row.Add(track);
                    track.style.flexGrow=1;track.style.height=8;
                    track.style.backgroundColor=new Color(1,1,1,.09f);
                    var fill=new VisualElement();track.Add(fill);
                    fill.style.height=8;fill.style.backgroundColor=d<0?red:green;
                    fill.style.marginLeft=Length.Percent((float)(100*(left+Math.Min(d,0))/span));
                    fill.style.width=Length.Percent((float)(100*Math.Abs(d)/span));
                    var zero=new VisualElement();track.Add(zero);
                    zero.style.position=Position.Absolute;zero.style.left=Length.Percent((float)(100*left/span));
                    zero.style.top=-2;zero.style.width=1;zero.style.height=12;zero.style.backgroundColor=Cream;
                    foreach(string field in new[]{"wl","expect"}){
                        var value=Text(row,((double)x[field]).ToString("0.0"),12);
                        value.style.marginTop=value.style.marginBottom=0;
                        value.style.width=75;value.style.unityTextAlign=TextAnchor.MiddleRight;
                    }
                    var delta=Text(row,(d<0?"▼ −":"▲ +")+Math.Abs(d).ToString("0.0"),13);
                    delta.style.marginTop=delta.style.marginBottom=0;
                    delta.style.width=96;delta.style.unityTextAlign=TextAnchor.MiddleRight;
                    delta.style.marginRight=7;delta.style.color=d<0?red:green;
                    Explain(row,"egap:"+nation+":"+x["prof"],"Explain "+Name("professions",x["prof"])+" living standards");
                }
                gaps.Restore();
                if(v["counterweight"] is JObject cw){
                    var outer=Strip(panel,"Counterweight","ui-ic-scales");
                    string tone=(string)cw["tone"];
                    var warning=Text(outer,tone=="neg"?"Over the line":tone=="warn"?"Close to the line":"Well below the line",13,true);
                    warning.style.color=tone=="neg"?red:tone=="warn"?Gold:green;
                    string other=Name("nations",cw["next"])??"the next nation";
                    string lead=(double?)cw["lead"] is double l?$"{l:0.00}×":"far ahead of";
                    Text(outer,$"    Output {lead} {other} (line {(double)cw["line"]:0.0}×)   ·   {(double)cw["share"]:P1} of the continent (line {(double)cw["limit"]:P0})",13);
                    outer.tooltip=$"Above either line, other nations gain +{cw["bonus"]} relations with each other.";
                }
            }
        }

        static Label Text(VisualElement parent, string value, int size = 17, bool gold = false)
        {
            var label = new Label(value) { enableRichText = false };
            label.style.whiteSpace = WhiteSpace.Normal;
            label.style.fontSize = size;
            label.style.marginTop = label.style.marginBottom = 3;
            if(gold)label.style.unityFontStyleAndWeight=FontStyle.Bold;
            label.style.textShadow=new TextShadow{offset=new Vector2(0,1),blurRadius=1,color=Color.black};
            label.style.color = gold ? Gold : Cream;
            parent.Add(label);
            return label;
        }

        static VisualElement Row(VisualElement parent)
        {
            var row = new VisualElement();
            row.style.flexDirection = FlexDirection.Row;
            row.style.flexWrap = Wrap.Wrap;
            row.style.alignItems = Align.Center;
            parent.Add(row);
            return row;
        }

        static Button Click(VisualElement parent, string text, Action click)
        {
            var button = new Button(click) { text = text, enableRichText = false };
            CampaignScreen.Enamel(button);
            button.style.minHeight = 29;
            button.style.fontSize = 14;
            parent.Add(button);
            return button;
        }
    }
}
