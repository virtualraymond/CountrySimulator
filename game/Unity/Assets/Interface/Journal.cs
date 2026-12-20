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
        static string Figure(JToken value,string unit)
        {
            if (value==null || value.Type==JTokenType.Null) return "—";
            if (value.Type!=JTokenType.Integer && value.Type!=JTokenType.Float) return value.ToString();
            double v=(double)value;
            switch(unit)
            {
                case "money": case "price": return $"£{v:N2}";
                case "pct": return v.ToString("P1");
                case "weeks": return $"{v:N1} weeks";
                case "heads": return $"{v*1000:N0} people";
                default: return v.ToString("#,##0.###");
            }
        }

        static Button JournalButton(VisualElement host,string label,Action click,bool selected=false)
        {
            var b=Control(host,label,click);
            Enamel(b);
            b.style.fontSize=13;
            b.style.height=StyleKeyword.Auto;
            b.style.minHeight=25;
            b.style.paddingLeft=b.style.paddingRight=8;
            b.style.paddingTop=b.style.paddingBottom=4;
            b.style.marginBottom=3;
            b.style.whiteSpace=WhiteSpace.Normal;
            b.style.maxWidth=Length.Percent(100);
            if(selected)
            {
                ReportTab(b,true);
                b.style.borderTopWidth=1.5f;
                b.style.borderTopColor=BarGold;
            }
            return b;
        }

        static Label JLine(VisualElement host,string text,bool strong=false)
        {
            var l=Text(host,text,strong?15:13,strong);
            l.style.marginTop=l.style.marginBottom=4;
            l.style.flexShrink=1;
            if(strong)l.style.unityFontStyleAndWeight=FontStyle.Bold;
            return l;
        }

        static VisualElement JournalStrip(VisualElement host,string icon,string title,string tip)
        {
            var strip=Row(host);
            strip.style.backgroundImage=Lacquer();
            strip.style.paddingLeft=7;
            strip.style.minHeight=32;
            strip.style.marginBottom=5;
            strip.style.flexWrap=Wrap.NoWrap;
            strip.tooltip=tip;
            Edge(strip,(Color)new Color32(102,98,81,255));
            Art(strip,icon,27,27).style.marginRight=7;
            JLine(strip,title,true).style.flexGrow=1;
            return strip;
        }

        static VisualElement JournalMasthead(VisualElement host,string scene)
        {
            var banner=Row(host);
            banner.style.flexWrap=Wrap.NoWrap;
            banner.style.alignItems=Align.FlexEnd;
            banner.style.minHeight=89;
            banner.style.backgroundImage=Painting(scene,true);
            banner.style.backgroundSize=new BackgroundSize(BackgroundSizeType.Cover);
            banner.style.unityBackgroundImageTintColor=new Color(.83f,.8f,.74f);
            Edge(banner,Brass,1,3);
            banner.style.overflow=Overflow.Hidden;
            return banner;
        }

        static void JournalCount(VisualElement row,string icon,int value,string title,string tip)
        {
            var box=new VisualElement {tooltip=tip};
            row.Add(box);
            box.style.alignItems=Align.Center;
            box.style.flexGrow=1;
            box.style.flexBasis=0;
            box.style.paddingTop=4;
            box.style.backgroundColor=new Color(.035f,.07f,.10f,.85f);
            box.style.borderTopWidth=1;
            box.style.borderTopColor=Brass;
            if(row.childCount>1){box.style.borderLeftWidth=1;box.style.borderLeftColor=Brass;}
            var number=Row(box);
            number.style.marginBottom=0;
            Art(number,"ui-ic-"+icon,19,19).style.marginRight=5;
            JLine(number,value.ToString("N0"),true).style.color=BarGold;
            JLine(box,title).style.marginTop=0;
        }

        void TrailActions(VisualElement host,JToken acts)
        {
            if(!(acts is JArray list))return;
            foreach(var a in list)
            {
                string label=(string)a["label"];
                if(string.IsNullOrEmpty(label)) continue;
                if((string)a["kind"]=="laws") { JournalButton(host,label,()=>Open("laws"));continue; }
                if(!(a["cmd"] is JObject cmd))continue;
                var result=new Label();
                var b=JournalButton(host,label,()=>{
                    if(session.Ended)return;
                    try
                    {
                        if((string)cmd["kind"]=="state_build")
                        {
                            var args=cmd["args"];
                            DirectBuild((string)args["type"],(string)args["state"],(int?)args["size"]??1);
                            return;
                        }
                        var order=(JObject)cmd.DeepClone();
                        order["nation"]=nation;
                        session.Issue(order);
                        pending=result.text=label+" · Submitted for weekly settlement";
                    }
                    catch(Exception error){result.text=error.Message;}
                });
                b.tooltip=string.Join("\n",new[]{"cost","time","side","note"}.Select(k=>(string)a[k]).Where(x=>!string.IsNullOrEmpty(x)));
                b.SetEnabled(!session.Ended);
                result.style.color=Paper;
                result.style.whiteSpace=WhiteSpace.Normal;
                result.style.fontSize=13;
                host.Add(result);
            }
        }

        void Trail(VisualElement host,JToken trail,bool compact=false)
        {
            if(!(trail?["links"] is JArray links))return;
            foreach(var link in links.Skip(compact?1:0).Concat(trail["also"] as JArray ?? new JArray()))
            {
                string label=(string)link["label"], target=(string)link["ref"];
                if(link["value"]?.Type is JTokenType.Float or JTokenType.Integer)
                    label+="   "+((string)link["formatted"]??Figure(link["value"],(string)link["unit"]));
                if(!compact && link["week"]?.Type==JTokenType.Integer)
                    label="wk "+((int)link["week"]%52+1)+"   "+label;
                if(string.IsNullOrEmpty(target))JLine(host,label);
                else JournalButton(host,label,()=>Navigate("drawer",target.StartsWith("explain:")?target.Substring(8):target));
                if(!string.IsNullOrEmpty((string)link["why"])) JLine(host,(string)link["why"]);
            }
            if(!compact && trail["because"] is JArray factors && factors.Count>0)
            {
                JLine(host,"Taken on",true);
                foreach(var factor in factors)
                {
                    var row=Row(host);
                    JLine(row,(string)factor["label"]).style.flexGrow=1;
                    JLine(row,(string)factor["text"],true);
                }
            }
            if(!compact && (bool?)trail["leaf"]==true && links.Count<=1)JLine(host,"Nothing lies behind this record");
            else JLine(host,(string)trail["stop"] switch{
                "decision"=>"Stopped at a decision","law"=>"Stopped at a law","event"=>"Stopped at an event",
                "depth"=>"Stopped after five links",_=>links.Count<=1?"No cause found in the record held":"Stopped at the start of the record held"});
            if(!compact)TrailActions(host,trail["acts"]);
        }

        void WhyProblems(JObject view)
        {
            var panel=Panel();
            JournalStrip(panel,"ui-ic-info","What is going wrong in your nation, largest first, with its cause and what you can order.","Updated each week");
            bool hunger=view["groups"].Any(x=>(string)x["id"]=="hunger" && x["rows"].Any());
            var active=ActiveAlerts().Where(x=>!hunger||x.Key!="famine").Take(6).ToList();
            if(active.Count>0) JournalStrip(panel,"ui-ic-alert","Needs your attention","Active alerts");
            foreach(var group in active)
            {
                var a=group.Last();
                var severity=(string)a["info"]?["sev"];
                var heading=Row(panel);
                heading.style.flexWrap=Wrap.NoWrap;
                heading.style.backgroundColor=Slate;
                heading.style.paddingLeft=heading.style.paddingRight=6;
                string icon="ui-ic-"+a["info"]?["icon"];
                Art(heading,Painting(icon)!=null?icon:"ui-ic-alert",19,19);
                var subject=JLine(heading,Subject(a),true);
                subject.style.flexGrow=1;
                subject.style.marginLeft=6;
                var priority=severity switch{"red"=>"Act soon","amber"=>"Worth fixing",_=>"News"};
                JLine(heading,priority+(group.Count()>1?" ×"+group.Count():"")).style.flexShrink=0;
                var trail=view["attention"]?[(string)a["journalIndex"]??""];
                Trail(panel,trail,true);
                TrailActions(panel,trail?["acts"]);
                var row=Row(panel);
                if(a["journalIndex"]?.Type==JTokenType.Integer)JournalButton(row,"Full chain",()=>Navigate("drawer","alert:"+a["journalIndex"]));
                JournalButton(row,"Open alerts",()=>Go("alerts"));
                foreach(var lever in a["info"]?["levers"] as JArray ?? new JArray())
                {
                    if((bool?)lever["acts"]==true)continue;
                    JournalButton(row,"Open "+((string)lever["label"]??(string)lever["screen"]),()=>OpenAlert(lever));
                }
            }
            if(active.Count==0 && !view["groups"].Any())
            {
                JournalStrip(panel,"ui-ic-check","Nothing is going wrong in your nation this week.","");
                JournalButton(panel,"Open the Log",()=>Navigate("log"));
            }
            foreach(var group in view["groups"])
            {
                string title=(string)group["id"] switch{"hunger"=>"People going hungry","shelves"=>"Empty shelves",_=>"Buildings losing money"};
                JournalStrip(panel,"ui-ic-warning",title,"Largest first");
                foreach(var item in group["rows"])
                {
                    var card=new VisualElement();
                    panel.Add(card);
                    card.style.backgroundColor=(Color)new Color32(47,43,38,255);
                    card.style.marginBottom=7;
                    card.style.paddingLeft=card.style.paddingRight=7;
                    Edge(card,(Color)new Color32(106,85,57,255));
                    JLine(card,(string)item["title"],true);
                    JLine(card,((string)item["formattedSize"]??Figure(item["size"],(string)item["unit"]))+" "+item["sizeLabel"]);
                    if(item["text"]?.Type==JTokenType.String)JLine(card,(string)item["text"]);
                    Trail(card,item["trail"],true);
                    TrailActions(card,item["acts"]);
                    var row=Row(card);
                    JournalButton(row,"Full chain",()=>Navigate("drawer",(string)item["ref"]));
                    var args=item["open"]["args"];
                    switch((string)item["open"]["screen"])
                    {
                        case "market":JournalButton(row,"Open market",()=>Navigate("good",(string)args["good"]));break;
                        case "building":JournalButton(row,"Open building",()=>Navigate("site",(string)args["building"]));break;
                        case "population":JournalButton(row,"Open Population",()=>Open("population","famine"));break;
                    }
                }
                if((int)group["more"]>0)JLine(panel,"And "+group["more"]+" more");
            }
        }

        readonly System.Collections.Generic.List<(string id,string title)> drawerHistory=new();
        void DrawerPath(VisualElement panel,JObject view)
        {
            if(openPanel!="drawer")drawerHistory.Clear();
            string id=(string)view["selection"]??"",title=(string)view["entry"]?["title"]??(string)view["trail"]?["links"]?.First?["label"]??"Why?";
            if(drawerHistory.Count==0||drawerHistory.Last().id!=id)drawerHistory.Add((id,title));
            if(drawerHistory.Count>8)drawerHistory.RemoveAt(0);
            if(view["entry"]?["id"]?.Type==JTokenType.String) LessonEvent("pin",new {explainId=(string)view["entry"]["id"]});
            LessonEvent("crumb",new {length=drawerHistory.Count,last=id});
            if(drawerHistory.Count<=1)return;
            var row=Row(panel);
            for(int i=0;i<drawerHistory.Count;i++)
            {
                int index=i;
                var item=drawerHistory[index];
                var b=JournalButton(row,item.title,()=>{
                    drawerHistory.RemoveRange(index+1,drawerHistory.Count-index-1);
                    Navigate("drawer",item.id);
                },index==drawerHistory.Count-1);
                b.SetEnabled(index!=drawerHistory.Count-1);
            }
        }

        static void PriceBand(VisualElement parent,JObject band,string unit)
        {
            if(band==null||!double.TryParse((string)band["at"],System.Globalization.NumberStyles.Float,System.Globalization.CultureInfo.InvariantCulture,out var at))return;
            double low=(double?)band["lo"]??0,high=(double?)band["hi"]??0;
            if(high<=low)return;
            double left=Math.Min(low-(high-low)/2,(double?)band["floor"]??double.PositiveInfinity);
            double right=Math.Max(high+(high-low)/2,(double?)band["ceil"]??double.NegativeInfinity);
            float Percent(double n)=>Mathf.Clamp01((float)((n-left)/(right-left)))*100;
            var rail=new VisualElement();
            parent.Add(rail);
            rail.style.height=12;
            rail.style.backgroundColor=Slate;
            void Add(double value,Color color,string caption,double? end=null)
            {
                var mark=new VisualElement{tooltip=caption};
                rail.Add(mark);
                mark.style.position=Position.Absolute;
                mark.style.top=mark.style.bottom=0;
                mark.style.left=Length.Percent(Percent(value));
                mark.style.width=end.HasValue?Length.Percent(Percent(end.Value)-Percent(value)):new Length(2);
                mark.style.backgroundColor=color;
            }
            Add(low,(Color)new Color32(66,119,107,255),"Price band",high);
            if((double?)band["floor"] is double floor)Add(floor,Brass,"Floor");
            if((double?)band["ceil"] is double ceil)Add(ceil,Brass,"Ceiling");
            Add(at,Paper,"Current price");
            var side=at<low?"▼ below the band":at>high?"▲ above the band":"· inside the band";
            JLine(parent,Figure(band["lo"],unit)+" … "+Figure(band["hi"],unit)+"    now "+Figure(band["at"],unit)+" "+side);
        }

        static void JournalTrend(VisualElement host,JToken series)
        {
            if(series==null)return;
            if(!(series["values"]?.First is JArray values)||!values.Any(v=>v.Type!=JTokenType.Null))
            {JLine(host,"No history kept for this line");return;}
            var samples=values.Select(x=>(float?)x).ToArray();
            var chart=new VisualElement{tooltip="Weekly trend"};
            chart.style.height=36;
            chart.style.backgroundColor=Slate;
            host.Add(chart);
            chart.generateVisualContent+=ctx=>{
                var pen=ctx.painter2D;
                pen.strokeColor=Brass;
                pen.lineWidth=1.6f;
                pen.BeginPath();
                float min=samples.Min()??0,max=samples.Max()??0;
                bool start=true;
                for(int i=0;i<samples.Length;i++)
                {
                    if(!samples[i].HasValue){start=true;continue;}
                    float y=max==min?18:32-28*(samples[i].Value-min)/(max-min);
                    var p=new Vector2(3+(chart.contentRect.width-6)*i/Mathf.Max(1,samples.Length-1),y);
                    if(start){pen.MoveTo(p);pen.LineTo(p+Vector2.right);}
                    else pen.LineTo(p);
                    start=false;
                }
                pen.Stroke();
            };
            JLine(host,samples.Length<26?"Since week "+series["fromWeek"]:"Last 26 weeks");
        }
        void EntryTarget(VisualElement host,string title,string id)
        {
            var button=JournalButton(host,title,()=>Navigate("drawer",id));
            ContextLink(button,"drawer",null,null,id);
            ExplainHint(button,id);
        }
        void ExplainEntry(JObject view)
        {
            var panel=Panel();
            DrawerPath(panel,view);
            if((bool?)view["expired"]==true){JLine(panel,"This record is no longer held.");return;}
            if(view["trail"]!=null)
            {
                JournalStrip(panel,"ui-ic-why","Why?","Follow the cause back");
                Trail(panel,view["trail"]);
                TrailActions(panel,view["entryActs"]);
                return;
            }
            var e=view["entry"];
            string unit=(string)e["unit"];
            JournalStrip(panel,"ui-ic-info",(string)e["title"],(string)e["hint"]);
            if((bool?)e["pending"]==true)JLine(panel,"Not yet available");
            else if(e["value"]?.Type!=JTokenType.Null)Text(panel,(string)view["display"]["total"],22,true);
            foreach(var key in new[]{"rows","extra"})
            {
                if(!((key=="rows"?view["display"][key]:e[key]) is JArray lines))continue;
                foreach(var line in lines)
                {
                    var row=Row(panel);
                    row.style.flexWrap=Wrap.NoWrap;
                    row.style.marginBottom=2;
                    JLine(row,(string)line["label"]).style.flexGrow=1;
                    int sign=(int?)line["sign"]??0;
                    JLine(row,(string)line["text"]??(sign<0?"− ":sign>0?"+ ":"")+Figure(line["value"],(string)line["unit"]??unit),true).style.flexShrink=0;
                    if(line["link"]?.Type==JTokenType.String)EntryTarget(row,"Why?",(string)line["link"]);
                }
            }
            if((bool?)e["sum"]==true)JLine(panel,"Total    = "+view["display"]["total"],true);
            PriceBand(panel,e["bandBar"] as JObject,unit);
            JournalTrend(panel,view["series"]);
            TrailActions(panel,view["entryActs"]);
            if(!string.IsNullOrEmpty((string)e["hint"]))JLine(panel,(string)e["hint"]);
            var links=Row(panel);
            foreach(string id in e["links"]?.Values<string>()??Enumerable.Empty<string>())
                EntryTarget(links,(string)view["linkTitles"]?[id]??id,id);
            if(e["id"]!=null)JournalButton(links,"Why?",()=>Navigate("drawer","explain:"+e["id"]));
            foreach(string route in new[]{"budget","debt","markets","trade"})JournalButton(links,"Open "+route,()=>Open(route));
            JournalButton(links,"Action log",()=>Navigate("log"));
        }
        void CrisisTrail(VisualElement host,JToken item)
        {
            var trail=item["trail"];
            var links=trail?["links"] as JArray;
            if(links==null||links.Count==0){JLine(host,"No earlier cause recorded");return;}
            bool same=links.Count==1&&links[0]["rec"] is JObject&&(string)links[0]["label"]==(string)item["text"];
            if(same){
                string why=(string)links[0]["why"];
                JLine(host,string.IsNullOrEmpty(why)?"No earlier cause recorded":"Taken on "+why);
            }else{
                foreach(var link in links.Reverse()){
                    var line=Row(host);
                    line.style.marginBottom=1;
                    line.style.flexWrap=Wrap.NoWrap;
                    string icon="ui-ic-"+link["icon"];
                    Art(line,Painting(icon)!=null?icon:"ui-ic-info",16,16).style.marginRight=5;
                    JLine(line,(string)link["label"]);
                }
            }
            if(trail["also"] is JArray also&&also.Count>0)
                JLine(host,"Also · "+string.Join(", ",also.Select(x=>(string)x["label"])));
        }

        void JournalRows(VisualElement parent,JToken[] entries,int startYear,string empty,bool news=false,bool causes=false)
        {
            if(entries.Length==0){JLine(parent,empty);return;}
            var sort=Row(parent);
            sort.style.marginBottom=2;
            var body=new VisualElement();
            parent.Add(body);
            string key="";
            bool descending=false;
            void Sort(string field)
            {
                descending=key==field?!descending:field=="date";
                key=field;
                Render();
            }
            Button byText=null,byDate=null;
            byText=JournalButton(sort,causes?"Crisis":"What happened",()=>Sort("what"));
            byText.style.flexGrow=1;
            byDate=JournalButton(sort,"Date",()=>Sort("date"));
            void Render()
            {
                byDate.text="Date"+(key=="date"?(descending?" ▼":" ▲"):"");
                byText.text=(causes?"Crisis":"What happened")+(key=="what"?(descending?" ▼":" ▲"):"");
                body.Clear();
                var ordered=entries.AsEnumerable();
                if(key=="what")ordered=descending?entries.OrderByDescending(x=>(string)x["text"]):entries.OrderBy(x=>(string)x["text"]);
                if(key=="date")ordered=descending?entries.OrderByDescending(x=>(int?)x["week"]):entries.OrderBy(x=>(int?)x["week"]);
                foreach(var item in ordered)
                {
                    string title=(string)item["text"],kind=(string)item["word"];
                    int? week=(int?)item["week"];
                    string date=week.HasValue?"wk "+(week.Value%52+1)+" "+(startYear+week.Value/52):"—";
                    var details=new VisualElement();
                    details.style.display=DisplayStyle.None;
                    details.style.paddingLeft=10;
                    details.style.paddingRight=6;
                    details.style.backgroundColor=Dark;
                    var button=JournalButton(body,"",()=>details.style.display=details.style.display.value==DisplayStyle.None?DisplayStyle.Flex:DisplayStyle.None);
                    button.style.flexDirection=FlexDirection.Row;
                    button.style.alignItems=Align.Center;
                    button.style.unityTextAlign=TextAnchor.MiddleLeft;
                    button.tooltip=(kind!=null?kind+" · ":"")+date+"  "+title;
                    var keyArt=causes?"ui-ic-broken-bank":"ui-ic-"+item["icon"];
                    Art(button,Painting(keyArt)!=null?keyArt:"ui-ic-scroll",16,16);
                    string tone=(string)item["tone"] switch {
                        "pos"=>"check","neg"=>"warning","warn"=>"timer","info"=>"info","fame"=>"laurel",_=>null};
                    var headline=Row(details);
                    headline.style.marginBottom=1;
                    headline.style.flexWrap=Wrap.NoWrap;
                    if(tone!=null&&Painting("ui-ic-"+tone)!=null)
                        Art(news?button:headline,"ui-ic-"+tone,15,15).style.marginLeft=3;
                    var label=JLine(button,title);
                    label.style.flexGrow=1;
                    label.style.flexBasis=0;
                    label.style.marginLeft=5;
                    string stamp=week.HasValue?"wk "+(week.Value%52+1)+(news?"":" ’"+((startYear+week.Value/52)%100).ToString("D2")):date;
                    JLine(button,stamp).style.flexShrink=0;
                    body.Add(details);
                    var text=JLine(headline,title);
                    text.style.color=(string)item["tone"] switch{
                        "neg"=>(Color)new Color32(255,127,108,255),"pos"=>(Color)new Color32(144,214,114,255),
                        "warn"=>(Color)new Color32(215,182,100,255),_=>Paper};
                    if(causes)CrisisTrail(details,item);
                    else if(item["trail"]!=null)Trail(details,item["trail"]);
                    var line=Row(details);
                    JLine(line,(kind!=null?kind+"    ·    ":"")+date,true);
                    if(item["ref"]?.Type==JTokenType.String)JournalButton(line,"Why?",()=>Navigate("drawer",(string)item["ref"]));
                }
            }
            Render();
        }

        void Journal(string route,JObject view)
        {
            var panel=Panel();
            int startYear=(int)view["startYear"];
            if(route=="gazette")
            {
                var paper=view["paper"];
                int year=(int)paper["year"],current=(int)view["currentYear"];
                bool causes=(int?)view["initialTab"]==1;
                var years=Row(panel);
                for(int y=current;y>=startYear;y--)
                {
                    var choice=y;
                    JournalButton(years,y+(y==current?" ▸":""),()=>Navigate(route,choice.ToString(),causes?1:0),y==year).tooltip=y==current?"The year so far":y.ToString();
                }
                JournalStrip(panel,"ui-nav-gazette",year+"    "+((string)paper["crisisName"]??"the year in review"),
                    paper["crisisName"]?.Type==JTokenType.String?"The continent-wide crisis of the year, named after the first nation to panic.":"News of your nation and its rivals, from the year’s records.");
                var stats=JournalMasthead(panel,"bn-port");
                JournalCount(stats,"scroll",paper["sections"].Sum(s=>s["items"].Count()),"items","Items printed this year");
                int crises=paper["crises"].Count();
                JournalCount(stats,crises>0?"warning":"check",crises,"crises","Panics, bank failures and defaults this year");
                JournalCount(stats,"flag",paper["sections"].First(s=>(string)s["id"]=="rivals")["items"].Count(),"rival moves","Big moves by the other nations");
                var tabs=Row(panel);
                var body=new VisualElement();
                panel.Add(body);
                void Section(string title,string icon,JToken[] items)
                {
                    var content=new VisualElement();
                    var toggle=JournalButton(body,"",()=>content.style.display=content.style.display.value==DisplayStyle.None?DisplayStyle.Flex:DisplayStyle.None);
                    toggle.style.flexDirection=FlexDirection.Row;
                    toggle.style.alignItems=Align.Center;
                    var marker=JLine(toggle,"▼");
                    toggle.clicked+=()=>marker.text=content.style.display.value==DisplayStyle.None?"▶":"▼";
                    Art(toggle,icon=="grain"?"ui-ic-wheat":Painting("ui-ic-"+icon)!=null?"ui-ic-"+icon:"ui-ic-scroll",18,18);
                    var heading=JLine(toggle,title,true);
                    heading.style.flexGrow=1;
                    heading.style.unityTextAlign=TextAnchor.MiddleLeft;
                    JLine(toggle,items.Length.ToString());
                    body.Add(content);
                    JournalRows(content,items,startYear,"Nothing of note.",true);
                }
                void Draw(bool showCauses)
                {
                    causes=showCauses;
                    tabs.Clear();
                    body.Clear();
                    JournalButton(tabs,"News",()=>Draw(false),!causes).style.flexGrow=1;
                    JournalButton(tabs,"Causes",()=>Draw(true),causes).style.flexGrow=1;
                    if(causes) JournalRows(body,paper["crises"].ToArray(),startYear,"A quiet year: no panics or defaults.",true,true);
                    else
                    {
                        foreach(var section in paper["sections"])Section((string)section["title"],(string)section["icon"],section["items"].ToArray());
                        var capped=JournalFeed().Where(a=>(string)a["kind"]=="gazette" && (bool?)a["mine"]!=false && (int?)a["week"]/52==year-startYear)
                            .Select(a=>(JToken)new JObject{["text"]=Subject(a),["week"]=a["week"],["icon"]="scroll"}).ToArray();
                        if(capped.Length>0)Section("Decided for you","scroll",capped);
                    }
                }
                Draw(causes);
                return;
            }
            string filter=(string)view["selection"]??"";
            bool mine=(int?)view["initialTab"]==1;
            var records=view["records"].Where(x=>!mine || (bool?)x["mine"]==true);
            var notes=JournalFeed().Where(a=>(filter==""||filter=="alerts") && (!mine || (bool?)a["mine"]!=false))
                .Select(a=>(JToken)new JObject{
                    ["week"]=a["week"],["order"]=((int?)a["week"]??0)*100000+99999,["text"]=Subject(a),
                    ["icon"]=a["info"]?["icon"]??"info",["word"]="Note",["src"]="alert",
                    ["tone"]=(string)a["info"]?["sev"] switch{"red"=>"neg","amber"=>"warn",_=>"info"},
                    ["ref"]=a["journalIndex"]==null?null:"alert:"+a["journalIndex"]}).ToArray();
            var entries=records.Concat(notes).OrderByDescending(x=>(long)x["order"]).Take(200).ToArray();
            int noteCount=entries.Count(x=>(string)x["src"]=="alert");
            JournalStrip(panel,"ui-nav-log","Ledger log · "+entries.Length+" entries shown","Decisions are the last 200 of their kind. Notes are the alerts seen this session.");
            var counts=JournalMasthead(panel,"bn-parliament");
            JournalCount(counts,"scroll",entries.Length-noteCount,"decisions","Decisions recorded, newest first");
            JournalCount(counts,"alert",noteCount,"notes","Alerts seen this session");
            var chips=Row(panel);
            void Chip(string kind,string title)=>JournalButton(chips,title,()=>Navigate(route,kind,mine?1:0),filter==kind);
            Chip("","Everything");
            Chip("alerts","Notes");
            for(int i=0;i<view["kinds"].Count();i++)
            {
                string label=(string)view["words"][i];
                if(!string.IsNullOrEmpty(label))Chip((string)view["kinds"][i],char.ToUpperInvariant(label[0])+label.Substring(1));
            }
            JournalButton(chips,"Yours only",()=>Navigate(route,filter,mine?0:1),mine).tooltip="Only what your nation did or met";
            JournalRows(panel,entries,startYear,"Nothing recorded yet.");
        }
    }
}
