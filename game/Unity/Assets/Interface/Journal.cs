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

        sealed class JournalMemory
        {
            public bool? causes;
            public bool showFilters;
            public string search="";
            public readonly System.Collections.Generic.HashSet<string> open=new System.Collections.Generic.HashSet<string>();
            public readonly System.Collections.Generic.HashSet<string> closed=new System.Collections.Generic.HashSet<string>();
            public readonly System.Collections.Generic.Dictionary<string,(string field,bool descending)> sorts=new System.Collections.Generic.Dictionary<string,(string,bool)>();
        }

        void JournalRows(JournalMemory memory,string sectionId,VisualElement parent,JToken[] entries,int startYear,string empty,bool news=false,bool causes=false)
        {
            if(entries.Length==0){JLine(parent,empty);return;}
            var sort=Row(parent);
            sort.style.marginBottom=2;
            var body=new VisualElement();
            parent.Add(body);
            memory.sorts.TryGetValue(sectionId,out var prior);
            string key=prior.field??"";
            bool descending=prior.descending;
            void Sort(string field)
            {
                descending=key==field?!descending:field=="date";
                key=field;
                memory.sorts[sectionId]=(key,descending);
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
                    string itemKey=sectionId+"|"+((string)item["key"]??(string)item["ref"]??(week+"|"+kind+"|"+title));
                    details.style.display=memory.open.Contains(itemKey)?DisplayStyle.Flex:DisplayStyle.None;
                    details.style.paddingLeft=10;
                    details.style.paddingRight=6;
                    details.style.backgroundColor=Dark;
                    var button=JournalButton(body,"",()=>{
                        bool show=memory.open.Add(itemKey);
                        if(!show)memory.open.Remove(itemKey);
                        details.style.display=show?DisplayStyle.Flex:DisplayStyle.None;
                    });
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
                    var line=Row(details);
                    JLine(line,(kind!=null?kind+"    ·    ":"")+date,true);
                }
            }
            Render();
        }

        void Journal(string route,JObject view)
        {
            var panel=Panel();
            var memory=ReportMemory<JournalMemory>(panel);
            int startYear=(int)view["startYear"];
            if(route=="gazette")
            {
                var paper=view["paper"];
                int year=(int)paper["year"],current=(int)view["currentYear"];
                bool causes=memory.causes??((int?)view["initialTab"]==1);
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
                void Section(string sectionId,string title,string icon,JToken[] items)
                {
                    var content=new VisualElement();
                    if(memory.closed.Contains(sectionId))content.style.display=DisplayStyle.None;
                    var toggle=JournalButton(body,"",()=>content.style.display=content.style.display.value==DisplayStyle.None?DisplayStyle.Flex:DisplayStyle.None);
                    toggle.style.flexDirection=FlexDirection.Row;
                    toggle.style.alignItems=Align.Center;
                    var marker=JLine(toggle,"▼");
                    if(memory.closed.Contains(sectionId))marker.text="\u25b6";
                    toggle.clicked+=()=>{
                        if(!memory.closed.Add(sectionId))memory.closed.Remove(sectionId);
                    };
                    toggle.clicked+=()=>marker.text=content.style.display.value==DisplayStyle.None?"▶":"▼";
                    Art(toggle,icon=="grain"?"ui-ic-wheat":Painting("ui-ic-"+icon)!=null?"ui-ic-"+icon:"ui-ic-scroll",18,18);
                    var heading=JLine(toggle,title,true);
                    heading.style.flexGrow=1;
                    heading.style.unityTextAlign=TextAnchor.MiddleLeft;
                    JLine(toggle,items.Length.ToString());
                    body.Add(content);
                    JournalRows(memory,sectionId,content,items,startYear,"Nothing of note.",true);
                }
                void Draw(bool showCauses)
                {
                    memory.causes=causes=showCauses;
                    tabs.Clear();
                    body.Clear();
                    JournalButton(tabs,"News",()=>Draw(false),!causes).style.flexGrow=1;
                    JournalButton(tabs,"Causes",()=>Draw(true),causes).style.flexGrow=1;
                    if(causes) JournalRows(memory,"crises",body,paper["crises"].ToArray(),startYear,"A quiet year: no panics or defaults.",true,true);
                    else
                    {
                        foreach(var section in paper["sections"])Section((string)section["id"],(string)section["title"],(string)section["icon"],section["items"].ToArray());
                        var capped=JournalFeed().Where(a=>(string)a["kind"]=="gazette" && (bool?)a["mine"]!=false && (int?)a["week"]/52==year-startYear)
                            .Select(a=>(JToken)new JObject{["text"]=Subject(a),["week"]=a["week"],["icon"]="scroll"}).ToArray();
                        if(capped.Length>0)Section("capped","Decided for you","scroll",capped);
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
            var disclosure=JournalButton(panel,"",null);
            disclosure.style.backgroundImage=Lacquer(true);
            disclosure.style.unityTextAlign=TextAnchor.MiddleLeft;
            var searchBand=Row(panel);
            Art(searchBand,"action-filter-magnifier",17,17).style.marginRight=5;
            var input=new TextField{name="journal-search",value=memory.search};
            input.textEdition.placeholder="Search journal entries";
            input.style.width=310;
            input.style.height=26;
            input.style.paddingTop=input.style.paddingBottom=0;
            var editor=(TextElement)input.textEdition;
            for(VisualElement line=editor;line!=null&&line!=input;line=line.parent)
            {
                line.style.paddingTop=line.style.paddingBottom=0;
                line.style.marginTop=line.style.marginBottom=0;
                line.style.height=line.style.minHeight=22;
                line.style.flexShrink=0;
                line.style.alignSelf=Align.Stretch;
            }
            editor.style.fontSize=13;
            editor.style.unityTextAlign=TextAnchor.MiddleLeft;
            searchBand.Add(input);
            var reset=Seal(searchBand,"action-close","Clear journal search",22,()=>{input.value="";input.Focus();});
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
            var results=new VisualElement();
            panel.Add(results);
            int matchCount=0;
            void ShowFilters()
            {
                searchBand.style.display=memory.showFilters?DisplayStyle.Flex:DisplayStyle.None;
                disclosure.text=(memory.showFilters?"▼":"▶")+"  Filters"+(memory.search.Trim().Length==0?"":"   ·   "+matchCount+" / "+entries.Length);
            }
            void FilterRecords()
            {
                string query=memory.search.Trim();
                var matches=query.Length==0?entries:entries.Where(x=>
                    ((string)x["text"]??"").IndexOf(query,StringComparison.OrdinalIgnoreCase)>=0 ||
                    ((string)x["word"]??"").IndexOf(query,StringComparison.OrdinalIgnoreCase)>=0).ToArray();
                results.Clear();
                reset.style.visibility=memory.search.Length>0?Visibility.Visible:Visibility.Hidden;
                JournalRows(memory,"records",results,matches,startYear,query.Length==0?"Nothing recorded yet.":"No matching journal entries.");
                matchCount=matches.Length;
                ShowFilters();
            }
            disclosure.clicked+=()=>{memory.showFilters=!memory.showFilters;ShowFilters();};
            input.RegisterValueChangedCallback(e=>{memory.search=e.newValue??"";FilterRecords();});
            FilterRecords();
        }
    }
}
