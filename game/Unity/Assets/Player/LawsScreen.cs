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
        // Keep suggestions in the report's clipped content, above the grid but outside its layout.
        internal static Action SearchSuggestions(ScrollView panel,VisualElement host,VisualElement anchor,TextField search,
            Label noResults,string emptyText,Func<string,Func<string,string,string,Action,Button>,bool> collect)
        {
            var popup=new ScrollView(ScrollViewMode.Vertical){name=search.name+"-suggestions"};
            host.Add(popup);
            popup.style.position=Position.Absolute;
            popup.style.display=DisplayStyle.None;
            popup.style.backgroundColor=(Color)new Color32(27,32,39,255);
            popup.style.overflow=Overflow.Hidden;
            Edge(popup,Brass,1,2);
            popup.horizontalScrollerVisibility=ScrollerVisibility.Hidden;
            popup.verticalScrollerVisibility=ScrollerVisibility.Auto;
            void PositionList(){
                var rect=anchor.ChangeCoordinatesTo(host,new Rect(Vector2.zero,anchor.layout.size));
                float width=Mathf.Min(278,host.layout.width);
                popup.style.width=width;
                popup.style.left=Mathf.Clamp(rect.xMax-width,0,Mathf.Max(0,host.layout.width-width));
                popup.style.top=rect.yMax+2;
            }
            void Dismiss(){
                noResults.text="";
                if(popup.style.display.value==DisplayStyle.None)return;
                popup.style.display=DisplayStyle.None;
                popup.Clear();
            }
            Button Add(string id,string label,string icon,Action choose){
                var button=new Button(()=>{Dismiss();choose();}){name=search.name+"-result-"+id,tooltip=label};
                popup.Add(button);Enamel(button);
                button.style.flexShrink=0;button.style.flexDirection=FlexDirection.Row;
                button.style.alignItems=Align.Center;button.style.justifyContent=Justify.FlexStart;
                button.style.height=32;button.style.marginTop=button.style.marginBottom=0;
                button.style.marginLeft=button.style.marginRight=0;
                button.style.backgroundColor=(Color)new Color32(32,43,60,255);
                button.style.unityBackgroundImageTintColor=new Color(.72f,.77f,.92f);
                button.RegisterCallback<PointerLeaveEvent>(_=>button.style.unityBackgroundImageTintColor=new Color(.72f,.77f,.92f));
                Art(button,icon,24,24,true).style.marginRight=7;
                var title=ReportCopy(button,label,14);
                title.style.flexShrink=1;title.style.whiteSpace=WhiteSpace.NoWrap;
                title.style.overflow=Overflow.Hidden;title.style.textOverflow=TextOverflow.Ellipsis;
                title.style.unityTextAlign=TextAnchor.MiddleLeft;title.style.color=Paper;
                return button;
            }
            void Show(){
                Dismiss();
                string query=(search.value??"").Trim();
                if(query.Length==0||!collect(query,Add))return;
                int count=popup.contentContainer.childCount;
                if(count==0){
                    noResults.text=emptyText;
                    return;
                }
                popup.style.height=Mathf.Clamp(count,1,7)*32+2;
                PositionList();
                popup.style.display=DisplayStyle.Flex;
                popup.scrollOffset=Vector2.zero;
            }
            void Outside(PointerDownEvent evt){
                if(evt.target is VisualElement target&&!anchor.Contains(target)&&!popup.Contains(target)&&target!=anchor&&target!=popup)
                    Dismiss();
            }
            void Leave(FocusOutEvent evt){
                if(evt.relatedTarget is VisualElement next&&next!=anchor&&!anchor.Contains(next)&&
                    next!=popup&&!popup.Contains(next))Dismiss();
            }
            void Keys(KeyDownEvent evt){
                if(popup.style.display.value==DisplayStyle.None)return;
                if(evt.keyCode==KeyCode.Escape){
                    Dismiss();search.Focus();
                }else if(evt.target is VisualElement target&&(target==search||search.Contains(target))&&
                    (evt.keyCode==KeyCode.DownArrow||evt.keyCode==KeyCode.Return||evt.keyCode==KeyCode.KeypadEnter)&&popup.contentContainer.Q<Button>() is Button first){
                    if(evt.keyCode==KeyCode.DownArrow)first.Focus();
                    else{
                        using var submit=NavigationSubmitEvent.GetPooled();
                        submit.target=first;first.SendEvent(submit);
                    }
                }else return;
                evt.StopPropagation();
            }
            search.RegisterValueChangedCallback(_=>Show());
            search.RegisterCallback<PointerDownEvent>(_=>Show(),TrickleDown.TrickleDown);
            anchor.RegisterCallback<GeometryChangedEvent>(_=>PositionList());
            void Bind(){
                panel.RegisterCallback<PointerDownEvent>(Outside,TrickleDown.TrickleDown);
                panel.RegisterCallback<KeyDownEvent>(Keys,TrickleDown.TrickleDown);
                panel.RegisterCallback<FocusOutEvent>(Leave,TrickleDown.TrickleDown);
            }
            if(popup.panel!=null)Bind();
            popup.RegisterCallback<AttachToPanelEvent>(_=>Bind());
            popup.RegisterCallback<DetachFromPanelEvent>(_=>{
                panel.UnregisterCallback<PointerDownEvent>(Outside,TrickleDown.TrickleDown);
                panel.UnregisterCallback<KeyDownEvent>(Keys,TrickleDown.TrickleDown);
                panel.UnregisterCallback<FocusOutEvent>(Leave,TrickleDown.TrickleDown);
            });
            return Dismiss;
        }

        internal static Texture2D LawTexture(string name)=>Resources.Load<Texture2D>("LawIcons/"+name);

        internal static Image LawArt(VisualElement parent,string name,int size,string fallback=null){
            var texture=LawTexture(name);
            if(texture==null&&fallback!=null)return Art(parent,fallback,size,size);
            var image=new Image{image=texture,scaleMode=ScaleMode.ScaleToFit,pickingMode=PickingMode.Ignore};
            image.style.width=image.style.height=size;
            image.style.flexShrink=0;
            parent.Add(image);
            return image;
        }

        internal static void LawMark(Label label,string name,int size){
            label.style.backgroundImage=LawTexture(name);
            label.style.backgroundSize=new BackgroundSize(new Length(size),new Length(size));
            label.style.backgroundPositionX=new BackgroundPosition(BackgroundPositionKeyword.Left);
            label.style.backgroundPositionY=new BackgroundPosition(BackgroundPositionKeyword.Center);
            label.style.backgroundRepeat=new BackgroundRepeat(Repeat.NoRepeat,Repeat.NoRepeat);
            label.style.paddingLeft=size+3;
        }

        static Image PoliticalArt(VisualElement parent,string key,int size)=>Art(parent,key,size,size);

        static Texture2D InterestGroupTexture(string key){
            string name=key switch{
                "ig-millmasters"=>"groups-industrialists",
                "ig-squires"=>"groups-planters",
                "ig-devout"=>"groups-devout",
                "ig-leagues"=>"groups-trade-unions",
                "ig-grange"=>"groups-rural-folk",
                "ig-reform_clubs"=>"groups-intelligentsia",
                "ig-petty_bourgeoisie"=>"groups-petite-bourgeoisie",
                "ig-armed_forces"=>"groups-armed-forces",
                _=>null
            };
            return name==null?null:LawTexture(name);
        }

        sealed class PoliticsMemory
        {
            public readonly ListSort.State movementOrder=new ListSort.State();
            public readonly ListSort.State memberOrder=new ListSort.State();
            public readonly ListSort.State traitsOrder=new ListSort.State();
            public readonly ListSort.State peopleOrder=new ListSort.State();
            public readonly ListSort.State leadersOrder=new ListSort.State();
            public readonly ListSort.State interestOrder=new ListSort.State();
            public int? draft;
            public int sorting=-1;
            public string lawSearch="";
            public string govtSort;
            public bool descending,govtDescending;
            public readonly System.Collections.Generic.HashSet<string> open=new System.Collections.Generic.HashSet<string>();
        }

        void Politics(JObject view,Action<JObject> issue)
        {
            var panel=Panel();
            var memory=ReportMemory<PoliticsMemory>(panel);
            void Restore(VisualElement element,string key,bool toggle=false){
                if(toggle&&!memory.open.Add(key))memory.open.Remove(key);
                element.style.display=memory.open.Contains(key)?DisplayStyle.Flex:DisplayStyle.None;
            }
            if(!(view["laws"] is JObject model)||!(model["government"] is JObject data)){
                LawsScreen.Show(panel,setup.Tables,view,issue,Previous,orders:session.PendingOrders);return;
            }
            string nation=(string)view["nation"];
            var country=setup.Tables.Find("nations",nation);
            var groups=data["groups"].OrderByDescending(x=>(double)x["clout"]).ToList();
            var allegiance=model["allegiance"];
            var current=data["current"];
            var head=data["groups"].ElementAtOrDefault((int?)model["head"]??0);
            int gov=(int?)model["governance"]??0;
            const string officePainting="bn-usa-1836-office";
            bool jackson=setup.UsesEarthAtlas&&nation=="usa"&&gov==2&&
                (int?)model["ruler"]?["serial"]==1&&paintings?["ru-usa-1836"] is JArray&&paintings?[officePainting] is JArray;
            string openingPortrait=jackson?"ru-usa-1836":"ru-"+nation;
            bool namedPortrait=!((int?)model["ruler"]?["serial"]>1)&&paintings?[openingPortrait]!=null;
            string portraitKey=namedPortrait?openingPortrait:"pt-"+head?["id"];
            bool hasPortrait=paintings?[portraitKey]!=null;
            if(!hasPortrait)portraitKey="ig-"+head?["id"];
            string role=gov switch{1=>"Monarch",2=>"President",3=>"Prime Minister",_=>"Head of state"};
            string form=gov switch{1=>"Monarchy",2=>"Presidential Republic",3=>"Parliamentary Republic",_=>"Government"};
            string tab=(string)view["politicsTab"]??"laws";
            var tabs=ReportLine(panel,42);
            var status=ReportCopy(panel,"",14,true);
            status.style.display=DisplayStyle.None;
            var body=new VisualElement();panel.Add(body);
            void Submit(string kind,object args)
            {
                status.style.display=DisplayStyle.Flex;
                try{
                    issue(new JObject{["kind"]=kind,["nation"]=nation,["args"]=JObject.FromObject(args)});
                    status.text="Order queued for weekly settlement.";
                }catch(Exception error){status.text=error.Message;}
                panel.scrollOffset=Vector2.zero;
            }
            VisualElement Box(VisualElement parent,string title,string art=null)
            {
                var box=new VisualElement();parent.Add(box);
                box.style.flexGrow=1;box.style.flexBasis=0;box.style.minWidth=0;
                box.style.marginLeft=box.style.marginRight=4;
                box.style.marginBottom=7;
                box.style.paddingBottom=9;box.style.backgroundImage=Binding("inset");
                Edge(box,Brass,1,2);
                box.style.backgroundColor=(Color)new Color32(43,40,35,255);
                var banner=ReportLine(box,art==null?30:68);
                banner.style.backgroundImage=art==null?Lacquer():Painting(art,true);
                banner.style.backgroundSize=new BackgroundSize(BackgroundSizeType.Cover);
                banner.style.justifyContent=Justify.Center;
                banner.style.borderBottomWidth=1;banner.style.borderBottomColor=Brass;
                banner.style.marginBottom=4;banner.style.borderTopWidth=1;banner.style.borderTopColor=BarGold;
                if(art!=null)banner.style.unityBackgroundImageTintColor=new Color(.57f,.57f,.57f);
                ReportCopy(banner,title,17,true);
                return box;
            }
            Button Link(VisualElement parent,string name,Action action)
            {
                var b=ReportLink(parent,name,action);
                b.style.height=31;b.style.marginTop=5;
                b.style.marginLeft=b.style.marginRight=6;
                return b;
            }
            void Membership(VisualElement parent,JToken g,bool profile)
            {
                string id=(string)g["id"];
                var row=ReportLine(parent,profile?60:46);
                row.style.backgroundImage=Binding("row");
                row.style.marginLeft=row.style.marginRight=6;row.style.marginBottom=3;
                string icon=profile&&paintings?["pt-"+id]!=null?"pt-"+id:"ig-"+id;
                var medal=PoliticalArt(row,icon,profile?48:34);
                medal.style.marginLeft=medal.style.marginRight=6;
                Edge(medal,Brass,1,27);medal.style.overflow=Overflow.Hidden;
                medal.scaleMode=ScaleMode.ScaleAndCrop;
                var text=new VisualElement();row.Add(text);
                text.style.flexGrow=1;text.style.minWidth=0;
                ReportCopy(text,(string)g["name"],14,true).style.unityTextAlign=TextAnchor.MiddleLeft;
                if(profile){
                    string scope=(string)g["role"]=="Ruling"?"Government":(string)g["role"];
                    ReportCopy(text,ReportRate(g["clout"])+" clout · "+scope,12).style.unityTextAlign=TextAnchor.MiddleLeft;
                    BarAction(row,(string)g["name"],()=>Draw("board",id));
                }else{
                    ReportCopy(text,ReportHeads(g["people"]),12).style.unityTextAlign=TextAnchor.MiddleLeft;
                    var shares=new VisualElement();row.Add(shares);
                    shares.style.width=Length.Percent(41);shares.style.marginRight=6;
                    double count=Math.Max(1e-8,(double)g["people"]);
                    SocietyBand(shares,(double)g["loy"]/count,BarGreen);
                    SocietyBand(shares,(double)g["rad"]/count,BarRed);
                    BarAction(row,ReportHeads(g["loy"])+" loyalists · "+ReportHeads(g["rad"])+" radicals",()=>Navigate("radicals",null,2));
                }
            }
            string ScorePart(JToken detail,string key)=>key switch{
                "head"=>$"Head of state · {data["groups"].ElementAtOrDefault((int?)detail["head"]??0)?["name"]} (up to +{detail["bonus"]})",
                "size"=>"Cabinet size","confidence"=>"Electoral confidence","incoherence"=>"Ideological incompatibility",
                "imposition"=>"Imposed law fulfilled","clout"=>"Government clout","votes"=>"Votes","taxes"=>"Taxes",_=>key};
            void Legitimacy(VisualElement parent)
            {
                int score=(int)current["score"];
                var title=ReportCopy(parent,current["level"]+" Government  "+score,16,true);
                title.style.marginTop=6;title.pickingMode=PickingMode.Position;
                title.name="legitimacy-score";
                var detail=current["detail"];
                var factors=((JObject)current["parts"]).Properties().Select(part=>
                    $"{ScorePart(detail,part.Name)}   {(double)part.Value:+0.##;-0.##;0}");
                string breakdown=$"Government clout {ReportRate(detail["power"])} · Votes {ReportRate(detail["votes"])} · Cabinet size {detail["entities"].Count()} of {detail["allowed"]}"+
                    "\n"+string.Join("\n",factors)+$"\nTotal {(double)detail["total"]:0.##} → {score}/100";
                var track=ReportLine(parent,23);
                track.style.justifyContent=Justify.Center;
                var hint=ReportCopy(parent,"Legitimacy · Select a band to inspect its effects",12);
                hint.style.color=MutedInk;hint.style.marginBottom=4;
                var levels=model["levels"].ToList();
                for(int i=0;i<levels.Count;i++){
                    var lv=levels[i];int start=(int)lv["threshold"],end=i+1<levels.Count?(int)levels[i+1]["threshold"]:100;
                    var segment=ReportLine(track,15);
                    segment.style.width=Length.Percent((end-start)*.94f);
                    segment.style.backgroundColor=Color.black;Edge(segment,Brass,.5f,2);
                    var fill=new VisualElement();segment.Add(fill);
                    fill.style.height=13;fill.style.width=Length.Percent(Mathf.Clamp01((score-start)/(float)(end-start))*100);
                    fill.style.backgroundColor=(Color)new Color32(52,127,143,255);
                    int last=i+1<levels.Count?end-1:100;
                    string effects=$"Opposition approval {lv["opposition"]} · Enactment speed {ReportRate(lv["speed"])} · Movement radicals {ReportRate(lv["radicals"])} · Loyalists {ReportRate(lv["loyalists"])}";
                    string tip=$"{start}–{last} · {lv["name"]}\n"+effects.Replace(" · ","\n");
                    if(start==0)tip+="\nMovement required for laws";
                    if(score>=start&&score<=last)title.tooltip=tip+"\n"+breakdown;
                    BarAction(segment,tip,()=>hint.text=lv["name"]+" · "+effects);
                }
            }
            var colors=new[]{"#9f5e3e","#696b9d","#4f9585","#a44e4b","#799842","#b49d4b","#608aba","#927860"};
            Color GroupColor(JToken g){
                int index=((JArray)data["groups"]).IndexOf(g);
                return index>=0&&index<colors.Length&&ColorUtility.TryParseHtmlString(colors[index],out Color pigment)?pigment:Brass;
            }
            var movementOrder=new ListSort(memory.movementOrder);
            var memberOrder=new ListSort(memory.memberOrder);
            var interestOrder=new ListSort(memory.interestOrder);
            var traitsOrder=new ListSort(memory.traitsOrder);
            var peopleOrder=new ListSort(memory.peopleOrder);
            var leadersOrder=new ListSort(memory.leadersOrder);
            void RefreshOverview()=>Draw("overview");
            void Overview()
            {
                var strip=ReportLine(body,65);
                foreach(bool inside in new[]{true,false}){
                    var members=groups.Where(g=>(string)g["role"]!="Marginal"&&((string)g["role"]=="Ruling"||(string)g["role"]=="Government")==inside).ToList();
                    if(members.Count==0)continue;
                    if(inside)LawArt(strip,"groups-government",33,"ui-ic-crown");
                    else Art(strip,"ui-ic-ig",33,33);
                    var band=ReportLine(strip,51);
                    band.style.flexBasis=0;band.style.flexGrow=members.Sum(g=>(float)g["clout"])*100;
                    band.style.minWidth=36*members.Count+6;
                    band.style.backgroundColor=(Color)new Color32(33,32,27,255);
                    Edge(band,inside?Brass:FineRule,inside?2:1,3);
                    if(inside)band.style.borderTopColor=BarGold;
                    foreach(var g in members){
                        var badge=ReportLine(band,43);
                        badge.style.flexBasis=0;badge.style.flexGrow=(float)g["clout"]*100;
                        badge.style.minWidth=34;badge.style.marginLeft=badge.style.marginRight=1;
                        badge.style.justifyContent=Justify.Center;
                        badge.style.backgroundImage=Binding("middle");
                        badge.style.backgroundColor=Color.Lerp(Color.black,GroupColor(g),.65f);
                        badge.style.unityBackgroundImageTintColor=new Color(1,1,1,.32f);
                        Edge(badge,FineRule,1,1);
                        PoliticalArt(badge,"ig-"+g["id"],34);
                        BarAction(badge,g["name"]+" · "+ReportRate(g["clout"])+" clout",()=>Draw("board",(string)g["id"]));
                    }
                }
                var line=ReportLine(body);line.style.alignItems=Align.Stretch;
                var government=Box(line,form);
                Legitimacy(government);
                var portrait=ReportLine(government,jackson?410:330);
                portrait.style.backgroundImage=Painting(jackson?officePainting:paintings?["bn-parliament"]!=null?"bn-parliament":"bg-politics",true);
                portrait.style.overflow=Overflow.Hidden;Edge(portrait,Brass,1,2);portrait.style.borderTopColor=BarGold;
                portrait.style.alignItems=Align.FlexEnd;
                var face=new Image{image=Painting(portraitKey,true),
                    scaleMode=ScaleMode.ScaleToFit,pickingMode=PickingMode.Ignore};
                portrait.Add(face);
                face.style.position=Position.Absolute;
                if(hasPortrait&&!namedPortrait)portrait.tooltip="Representative portrait · "+head?["name"];
                if(jackson){
                    // Keep the head in frame and let the lower coat extend below the office.
                    face.style.left=Length.Percent(-12);face.style.top=0;
                    face.style.width=Length.Percent(80);face.style.height=Length.Percent(145);
                }else{
                    face.style.left=Length.Percent(hasPortrait?0:33);
                    face.style.bottom=Length.Percent(hasPortrait?0:34);
                    face.style.width=Length.Percent(hasPortrait?100:34);
                    face.style.height=Length.Percent(hasPortrait?100:58);
                }
                portrait.style.backgroundSize=new BackgroundSize(BackgroundSizeType.Cover);
                portrait.style.justifyContent=Justify.FlexEnd;
                var plaque=new VisualElement();portrait.Add(plaque);
                plaque.style.flexDirection=jackson?FlexDirection.Column:FlexDirection.Row;plaque.style.width=Length.Percent(jackson?44:100);plaque.style.paddingTop=plaque.style.paddingBottom=6;
                plaque.style.paddingLeft=plaque.style.paddingRight=4;plaque.style.backgroundColor=new Color(.09f,.08f,.065f,.68f);
                void Fact(string key,string value){
                    var column=new VisualElement();plaque.Add(column);
                    if(jackson)column.style.marginTop=4;
                    else{column.style.flexGrow=1;column.style.flexBasis=0;}
                    column.style.minWidth=0;
                    column.style.paddingLeft=column.style.paddingRight=3;
                    ReportCopy(column,key,11).style.color=BarGold;
                    ReportCopy(column,value,13,true);
                }
                if(jackson)ReportCopy(plaque,"Andrew Jackson",16,true);
                Fact("Office",role+(model["ruler"]?["serial"] is JValue serial?" #"+serial:""));
                Fact("Interest Group",(string)head?["name"]??"—");
                Fact("Ideology",System.Globalization.CultureInfo.InvariantCulture.TextInfo.ToTitleCase(((string)model["ruler"]?["ideology"]??"—").Replace('_',' ')));
                var note=ReportCopy(government,"Legitimacy measures how well your government represents political power. Only governing groups vote on laws.",13);
                note.style.marginTop=note.style.marginBottom=10;note.style.paddingLeft=note.style.paddingRight=10;
                Link(government,"Reform Government",()=>Draw("government"));
                ReportStrip(government,"Active Interest Group Traits","ui-ic-ig");
                var traits=groups.Where(g=>new[]{"Happy","Loyal","Angry"}.Contains((string)g["mood"])).ToList();
                if(traits.Count==0)ReportCopy(government,"No active traits").style.marginTop=6;
                if(traits.Count>1)traitsOrder.Strip(government,RefreshOverview,("name","Group",false),("moodCode","Mood",true));
                foreach(var g in traitsOrder.Apply(traits,(x,k)=>(string)x[k],(x,k)=>(int)x[k]))Link(government,g["name"]+" · "+g["mood"],()=>Draw("board",(string)g["id"]));
                var people=Box(line,"Loyalists and Radicals");
                var counts=ReportLine(people,166);counts.style.justifyContent=Justify.SpaceAround;
                counts.style.backgroundColor=(Color)new Color32(33,32,27,255);
                counts.style.marginLeft=counts.style.marginRight=6;
                Edge(counts,FineRule,1,2);counts.style.borderTopColor=Color.black;
                var figures=new VisualElement();counts.Add(figures);
                figures.style.width=Length.Percent(52);
                double total=Math.Max(.000001,(double)allegiance["total"]["people"]);
                foreach(string key in new[]{"loy","rad"}){
                    ReportCopy(figures,key=="loy"?"Loyalists":"Radicals");
                    ReportCopy(figures,ReportHeads(allegiance["total"][key]),19,true);
                    SocietyBand(figures,(double)allegiance["total"][key]/total,key=="loy"?BarGreen:BarRed);
                    double delta=((JObject)allegiance["causes"]).Properties().Sum(x=>(double)x.Value[key]);
                    ReportCopy(figures,(delta>0?"+":"")+ReportHeads(delta)+" this month",12).style.color=key=="loy"?BarGreen:BarRed;
                }
                var pie=new VisualElement();counts.Add(pie);pie.style.width=pie.style.height=108;
                pie.generateVisualContent+=ctx=>{
                    var p=ctx.painter2D;
                    void Slice(double from,double to,Color color){
                        if(to<=from)return;p.fillColor=color;p.BeginPath();p.MoveTo(new Vector2(54,54));
                        p.Arc(new Vector2(54,54),49,Angle.Degrees((float)from*360-90),Angle.Degrees((float)to*360-90));p.ClosePath();p.Fill();
                    }
                    double loyal=(double)allegiance["total"]["loy"]/total;
                    p.fillColor=new Color32(123,115,100,255);
                    p.BeginPath();p.Arc(new Vector2(54,54),50,Angle.Degrees(0),Angle.Degrees(360));p.ClosePath();p.Fill();
                    Slice(0,loyal,BarGreen);
                    Slice(loyal,loyal+(double)allegiance["total"]["rad"]/total,BarRed);
                    p.lineWidth=4;p.strokeColor=Brass;p.BeginPath();p.Arc(new Vector2(54,54),50,Angle.Degrees(0),Angle.Degrees(360));p.Stroke();
                };
                if(paintings?["ui-politics-brass-bezel"] is JArray){
                    var bezel=Art(pie,"ui-politics-brass-bezel",120,120);
                    bezel.style.position=Position.Absolute;
                    bezel.style.left=bezel.style.top=-6;
                    bezel.pickingMode=PickingMode.Ignore;
                }
                var memberships=allegiance["groups"].Where(g=>(double)g["people"]>0).OrderByDescending(g=>(double)g["people"]);
                peopleOrder.Strip(people,RefreshOverview,("name","Group",false),("people","People",true),("loy","Loyal %",true),("rad","Radical %",true));
                foreach(var group in peopleOrder.Apply(memberships,(x,k)=>(string)x[k],
                    (x,k)=>k=="people"?(double)x[k]:(double)x[k]/(double)x["people"]))Membership(people,group,false);
                Link(people,"Inspect changes",()=>Navigate("radicals"));
                bool campaigning=(int)data["election"]>=0&&model["movements"]?["movements"]?.HasValues==true;
                var flank=line;
                var columns=line;
                if(campaigning){
                    flank=new VisualElement();line.Add(flank);
                    flank.style.flexGrow=2;flank.style.flexBasis=0;flank.style.minWidth=0;
                    columns=ReportLine(flank);columns.style.alignItems=Align.Stretch;
                }
                var centre=new VisualElement();columns.Add(centre);
                centre.style.flexGrow=1;centre.style.flexBasis=0;centre.style.minWidth=0;
                var moves=Box(centre,"Political Movements");moves.style.flexBasis=StyleKeyword.Auto;
                moves.style.flexGrow=0;moves.style.minHeight=model["movements"]?["movements"]?.HasValues==true?175:112;
                moves.style.backgroundImage=Painting("bn-parliament",true);
                moves.style.backgroundSize=new BackgroundSize(BackgroundSizeType.Cover);
                moves.style.unityBackgroundImageTintColor=new Color(.54f,.35f,.29f);
                Movements(moves,true);
                Link(moves,"All movements",()=>Draw("movements"));
                // In a quiet opening, show what governs political participation.
                // Active movements take precedence when they begin to organise.
                if(model["movements"]?["movements"]?.HasValues!=true&&
                    model["columns"]?.FirstOrDefault(c=>(string)c["id"]=="state") is JToken structure)
                {
                    var laws=Box(centre,(string)structure["name"],"bn-parliament");
                    laws.style.flexBasis=StyleKeyword.Auto;
                    foreach(string id in structure["groups"].Values<string>())
                    {
                        var group=model["groups"].FirstOrDefault(g=>(string)g["id"]==id);
                        var law=group?["steps"]?.FirstOrDefault(s=>(bool)s["active"]);
                        if(law==null)continue;
                        var entry=Link(laws,"",()=>Draw("laws",id));
                        entry.name="overview-law-"+id;
                        entry.tooltip="Review "+group["name"]+" and alternatives";
                        entry.style.height=47;
                        entry.style.flexDirection=FlexDirection.Row;
                        entry.style.alignItems=Align.Center;
                        var seal=Art(entry,LawIcon(law),42,42);
                        seal.style.marginLeft=seal.style.marginRight=7;
                        seal.pickingMode=PickingMode.Ignore;
                        var caption=new VisualElement{pickingMode=PickingMode.Ignore};
                        entry.Add(caption);caption.style.flexGrow=1;caption.style.minWidth=0;
                        var category=ReportCopy(caption,(string)group["name"],12);
                        category.style.color=BarGold;
                        category.style.unityTextAlign=TextAnchor.MiddleLeft;
                        ReportCopy(caption,(string)law["name"],14,true).style.unityTextAlign=TextAnchor.MiddleLeft;
                        ReportCopy(entry,"›",18,true).style.marginRight=8;
                    }
                }
                var right=new VisualElement();columns.Add(right);right.style.flexGrow=1;right.style.flexBasis=0;right.style.minWidth=0;
                var leaders=Box(right,"Interest Group Leaders");leaders.style.flexBasis=StyleKeyword.Auto;
                leadersOrder.Strip(leaders,RefreshOverview,("name","Group",false),("clout","Clout",true),("role","Role",false));
                foreach(var g in leadersOrder.Apply(groups.Where(g=>(string)g["role"]!="Marginal"),
                    (x,k)=>k=="role"&&(string)x[k]=="Ruling"?"Government":(string)x[k],(x,k)=>(double)x[k]))Membership(leaders,g,true);
                Link(leaders,"Interest Groups",()=>Draw("board"));
                var election=Box(campaigning?flank:right,"Election");election.style.flexBasis=StyleKeyword.Auto;
                if(campaigning){
                    election.style.flexGrow=0;
                    foreach(var section in new[]{moves,leaders,election})
                        section[0].style.unityBackgroundImageTintColor=new Color(.79f,.82f,.84f);
                }
                int delay=(int)data["election"]-(int)view["week"];
                if((int)data["election"]<0){
                    ReportCopy(election,(int?)model["franchise"]>0?"The campaign begins at month end.":"Autocracy does not hold elections.");
                }else{
                    void ElectionFact(string name,string value){
                        var row=ReportLine(election,26);
                        row.style.paddingLeft=row.style.paddingRight=9;
                        row.style.justifyContent=Justify.SpaceBetween;
                        ReportCopy(row,name,13).style.color=MutedInk;
                        ReportCopy(row,value,14,true);
                    }
                    ElectionFact("Campaign",(int?)model["campaigning"]>0?"Underway":"Upcoming");
                    string remaining=Math.Max(0,delay)+(delay==1?" week remaining":" weeks remaining");
                    if(campaigning){
                        var poll=new GameDate((int)data["election"],(int?)view["startYear"]??1836);
                        string month=System.Globalization.CultureInfo.InvariantCulture.DateTimeFormat.GetAbbreviatedMonthName(poll.Month+1);
                        remaining=$"Week {poll.WeekOfMonth+1}, {month} {poll.Year} · "+remaining;
                    }
                    ElectionFact("Voting",remaining);
                    if((double?)model["confidence"] is double confidence){
                        ElectionFact("Confidence",ReportRate(model["confidence"]));
                        var well=new VisualElement();election.Add(well);
                        well.style.marginLeft=well.style.marginRight=9;
                        well.style.backgroundColor=(Color)new Color32(33,32,27,255);
                        Edge(well,FineRule,1,2);well.style.borderTopColor=Color.black;
                        SocietyBand(well,confidence,BarGold);
                    }
                }
                Link(election,"Government and elections",()=>Draw("government"));
            }
            void Movements(VisualElement parent,bool summary)
            {
                var m=model["movements"];
                if(!(m is JObject)){
                    ReportCopy(parent,"No political movements in this game.");return;
                }
                if(m["authority"] is JObject a&&!summary){
                    var reader=ReportStrip(parent,$"Authority   {(double)a["free"]:N0} free of {(double)a["capacity"]:N0} · {(double)a["usage"]:N0} held by {(double)a["usage"]/(double)a["cost"]:N0} actions","ui-ic-crown");
                    if((double)a["free"]<(double)a["cost"])ReportCopy(parent,"Under "+a["cost"]+" Authority · No new action.",14,true);
                    if((bool?)m["press"]?["available"]==false)ReportCopy(parent,"Protected Speech · No bolstering or suppressing.",14,true);
                }
                if(m["movements"]?.HasValues!=true){
                    ReportCopy(parent,summary?"No political movements have formed.":"No movement has formed yet. Society technologies such as Democracy, Egalitarianism, Labor Movement and Socialism let them organise.").style.marginTop=21;return;
                }
                movementOrder.Strip(parent,()=>Draw(tab),("name","Movement",false),("support","Support",true),("activism","Activism",true));
                var grid=ReportLine(parent);grid.style.flexWrap=Wrap.Wrap;grid.style.alignItems=Align.Stretch;
                foreach(var movement in movementOrder.Apply(m["movements"], (x,k)=>(string)x[k], (x,k)=>(double?)x[k]??double.NaN)){
                    var card=new VisualElement();grid.Add(card);
                    card.style.width=Length.Percent(summary?97:49);
                    card.style.marginLeft=4;card.style.marginBottom=summary?4:7;card.style.paddingBottom=summary?2:9;
                    card.style.backgroundImage=Lacquer();Edge(card,FineRule,1,3);
                    string action=(string)movement["action"];
                    var heading=ReportStrip(card,movement["name"]+" · "+movement["status"]+(action=="bolster"?" · Bolstered":action=="suppress"?" · Suppressed":""),"ui-ic-flag");
                    VisualElement pair=null;
                    if(summary){
                        heading.style.height=StyleKeyword.Auto;heading.style.minHeight=26;heading.style.marginTop=0;
                        heading.style.unityBackgroundImageTintColor=new Color(.79f,.82f,.84f);
                        var title=heading.Q<Label>();title.style.flexShrink=1;title.style.minWidth=0;
                        title.style.unityTextAlign=TextAnchor.MiddleLeft;
                        pair=ReportLine(card);pair.style.alignItems=Align.Stretch;
                    }
                    foreach(string key in new[]{"support","activism"}){
                        var metric=card;
                        if(summary){
                            metric=new VisualElement();pair.Add(metric);
                            metric.style.flexGrow=1;metric.style.flexBasis=0;metric.style.minWidth=0;
                            metric.style.marginLeft=metric.style.marginRight=4;
                        }
                        var row=ReportLine(metric,summary?0:28);
                        if(summary){row.style.flexWrap=Wrap.Wrap;row.style.minHeight=23;}
                        bool support=key=="support";
                        string caption=summary?(support?"Support ":"Activism "):(support?"   Support   ":"   Activism   ");
                        ReportCopy(row,caption+ReportRate(movement[key]),summary?12:14,true);
                        double delta=(double)movement[key]-(double)movement[key+"Prev"];
                        if(Math.Abs(delta)>=.0005)ReportCopy(row,$"  {(delta>0?"▲":"▼")} {Math.Abs(delta)*100:F1} pts",summary?11:13).style.color=(delta>0)==support?BarGreen:BarRed;
                        if(!summary)ReportCopy(row,support?$"   {ReportRate(movement["popular"])} of the people · {ReportRate(movement["strength"])} of political weight":"   Heading for "+ReportRate(movement["target"]));
                        var track=SocietyBand(metric,(double)movement[key],support?BarGreen:BarRed);
                        if(!support){
                            foreach(double pos in m["marks"].Values<double>().Append((double)movement["target"])){
                                var tick=new VisualElement();track.Add(tick);
                                tick.style.position=Position.Absolute;tick.style.left=Length.Percent(Mathf.Clamp01((float)pos)*100);
                                tick.style.top=-2;tick.style.width=2;tick.style.height=10;
                                tick.style.backgroundColor=pos==(double)movement["target"]?BarGold:MutedInk;
                            }
                            track.tooltip="25% agitating · 50% obstinate · 75% revolutionary · Target "+ReportRate(movement["target"]);
                        }
                    }
                    if(summary)continue;
                    string allies=string.Join(", ",movement["supports"].Values<string>());
                    ReportCopy(card,"Backed by "+(allies.Length==0?"no interest group":allies)+(movement["influences"].HasValues?" · Presses on "+string.Join(", ",movement["influences"].Values<string>()):""));
                    if(movement["revolution"] is JObject revolt){
                        ReportCopy(card,"Organising a revolution · "+ReportRate(revolt["progress"]));
                        SocietyBand(card,(double)revolt["progress"],BarRed);
                    }
                    foreach(string side in new[]{"approve","disapprove"}){
                        var laws=movement["wants"][side];
                        if(laws.HasValues)ReportCopy(card,(side=="approve"?"Approves   ":"Opposes   ")+string.Join(", ",laws.Select(x=>(string)x["name"])),14,true).style.color=side=="approve"?BarGreen:BarRed;
                    }
                    var actions=ReportLine(card,40);
                    foreach(string op in new[]{"bolster","suppress","cancel"}){
                        if(op=="cancel"&&action==null)continue;
                        if(!(movement["actions"][op] is JObject gate))continue;
                        string command=op=="cancel"?"movement_cancel_action":"movement_"+op;
                        var button=Link(actions,char.ToUpperInvariant(op[0])+op.Substring(1)+"   "+m["authority"]["cost"],()=>Submit(command,new{movement=(int)movement["id"]}));
                        button.SetEnabled((bool)gate["ok"]);button.tooltip=(string)gate["why"]??button.text+" Authority";
                        if(op=="bolster"&&action==null&&!(bool)gate["ok"])ReportCopy(card,(string)gate["why"],13,true);
                    }
                }
            }

            void Institutions()
            {
                var services=model["services"];
                var b=services["bureaucracy"];
                if(b is JObject){
                    var top=ReportLine(body,48);top.style.backgroundImage=Lacquer();
                    Art(top,"ui-ic-scroll",32,32);
                    var bureau=ReportCopy(top,"Bureaucracy",15,true);
                    string effect=(double)b["d"]>0?ReportRate(b["d"])+" extra waste on taxes and government dividends":
                        (double)b["s"]>0?"Surplus · state construction +"+ReportRate(b["effects"]["constructionMult"]):"Balanced · No waste or construction bonus";
                    if((bool?)b["elected"]==true)effect="Elected Bureaucrats reduce institution costs by 15%.   "+effect;
                    string Items(string key)=>string.Join("\n",b[key].Select(x=>$"{((string)x["factor"]).Replace('_',' ')}   {(double)x["value"]:N1}"));
                    bureau.pickingMode=PickingMode.Position;bureau.tooltip=$"Produced\n{Items("producedLines")}\nTotal   {(double)b["produced"]:N1}\nUsed\n{Items("usedLines")}\nTotal   {(double)b["used"]:N1}\nBalance   {(double)b["balance"]:+0.0;-0.0;0}";
                    top.tooltip=bureau.tooltip;
                    ReportCopy(top,$"{(double)b["produced"]:N1} produced, {(double)b["used"]:N1} used.   {effect}",15,true).style.flexGrow=1;
                    if((string)country["capital"] is string cap)Link(top,"+ Offices",()=>Submit("state_build",new{state=cap,type="government_offices",size=1})).tooltip="Build in the capital. A fully staffed and supplied level provides 10, 50, 65 or 100 Bureaucracy depending on its method.";
                    ReportCopy(top,$"{(double)b["balance"]:+0.0;-0.0;0}",18,true);
                }
                ReportCopy(body,"Size changes daily. New orders and reports take effect at the weekly close.").style.marginTop=3;
                foreach(var (id,name,law,cmd) in new[]{
                    ("police","Police","policing","set_police"),("home_affairs","Home Affairs","internal_security","set_home_affairs"),
                    ("schools","Schools institution","education","set_schools"),("health","Health System institution","health_system","set_health"),
                    ("workplace","Workplace Safety institution","working_hours","set_workplace_safety"),
                    ("socialSecurity","Social Security institution","poor_relief","set_social_security")}){
                    if(!(services[id] is JObject s))continue;
                    int max=(int?)s["max"]??0,level=(int?)s["level"]??0;
                    var (icon,banner)=id switch{
                        "police"=>("ui-ic-shield","bn-parliament"),"home_affairs"=>("ui-ic-capitol","bg-politics"),
                        "schools"=>("ui-ic-book","bn-laboratory"),"health"=>("ui-ic-bandage","b-hospital"),
                        "workplace"=>("ui-ic-hard-hat","bn-factory"),_=>("ui-ic-life-ring","bn-workers")};
                    var panelRow=new VisualElement();body.Add(panelRow);Edge(panelRow,Brass,1,3);
                    panelRow.style.marginTop=3;
                    var heading=ReportLine(panelRow,24);heading.style.backgroundImage=Lacquer();
                    heading.style.paddingLeft=heading.style.paddingRight=10;heading.style.justifyContent=Justify.SpaceBetween;
                    ReportCopy(heading,name,15,true);
                    if(max>0){
                        ReportCopy(heading,"Level "+level,14,true);
                        ReportCopy(heading,$"Maximum level {max}",13);
                    }
                    var row=ReportLine(panelRow,68);
                    row.style.backgroundColor=Dark;
                    var scene=new VisualElement{pickingMode=PickingMode.Ignore};row.Add(scene);
                    scene.style.position=Position.Absolute;scene.style.top=scene.style.bottom=0;
                    scene.style.left=Length.Percent(id=="health"?44:22);
                    scene.style.width=Length.Percent(id=="health"?24:52);
                    scene.style.backgroundImage=Painting(banner,true);
                    scene.style.backgroundSize=new BackgroundSize(BackgroundSizeType.Cover);
                    // Fade each end into the working surface, leaving the centre illuminated.
                    scene.generateVisualContent+=ctx=>{
                        var rect=scene.contentRect;
                        var mesh=ctx.Allocate(6,12);
                        for(int i=0;i<3;i++){
                            var shade=Dark;shade.a=i==1?.34f:1f;
                            float x=rect.width*i*.5f;
                            mesh.SetNextVertex(new Vertex{position=new Vector3(x,0,Vertex.nearZ),tint=shade});
                            mesh.SetNextVertex(new Vertex{position=new Vector3(x,rect.height,Vertex.nearZ),tint=shade});
                        }
                        for(ushort i=0;i<4;i+=2){
                            mesh.SetNextIndex(i);mesh.SetNextIndex((ushort)(i+2));mesh.SetNextIndex((ushort)(i+1));
                            mesh.SetNextIndex((ushort)(i+1));mesh.SetNextIndex((ushort)(i+2));mesh.SetNextIndex((ushort)(i+3));
                        }
                    };
                    row.style.paddingLeft=row.style.paddingRight=10;
                    var badge=Art(row,icon,62,62);Edge(badge,Brass,1,31);badge.style.marginRight=12;
                    badge.style.backgroundColor=new Color(.14f,.08f,.06f,.92f);
                    if(max==0){
                        Art(row,"ui-ic-lock",24,24).style.marginLeft=12;
                        string reason=id switch{
                            "schools"=>"No Schools law · No schooling",
                            "health"=>"No Health System law · No public health care",
                            "workplace"=>"No Workers’ Rights · Mines, mills and docks kill at full Dangerous Working Conditions",
                            "socialSecurity"=>"No Social Security law · The jobless and low paid get nothing from the state",
                            _=>"No "+name+" in force. Change the law to invest."};
                        var locked=ReportCopy(row,reason);locked.style.flexGrow=1;locked.style.unityTextAlign=TextAnchor.MiddleLeft;
                        Link(row,"Review law",()=>Draw("laws",law));continue;
                    }
                    string note=$"Size {(double?)s["size"]:0.0000}";
                    if(id=="schools"){
                        string rate=(double?)s["wealthRate"]>0?ReportRate(s["wealthRate"])+" × pop wealth":ReportRate(s["rate"]);
                        note+=$" · {rate} of children schooled per level · {ReportRate(s["access"])} reached";
                    }
                    if(id=="workplace")note+=$" · Dangerous working conditions −{1-(double?)s["conditions"]:P0}"+((double?)s["minWage"]>0?" · Wage floor +"+ReportRate(s["minWage"]):"");
                    if(id=="socialSecurity")note+=" · Welfare tops pay up to "+ReportRate(s["relief"])+" of the wage"+((double?)s["wageTarget"]>0?" · Wage floor +"+ReportRate(s["wageTarget"]):"");
                    if(id=="police")note+=" · Turmoil penalties −"+ReportRate(s["effects"]["turmoil"]);
                    if(id=="home_affairs")note+=" · Revolution progress −"+ReportRate(s["effects"]["revolution"]);
                    if(id=="health"&&s["effects"] is JObject effects){
                        foreach(var (key,label) in new[]{("mort","Deaths"),("mortWealth","Deaths per living standard point"),("solAll","Standard of living"),("solUpper","Upper strata standard of living")})
                            if((double?)effects[key] is double v&&v!=0)note+=" · "+label+" "+(key.StartsWith("sol")?v.ToString("+0.00;-0.00"):v.ToString("+0.#%;-0.#%"));
                    }
                    row.tooltip=$"Level {s["min"]} to {max} · Investment commits Bureaucracy immediately. Size follows over time.";
                    if((double?)(s["costLevel"]??s["cost"]) is double costLevel)row.tooltip+=$"\n{costLevel:N1} Bureaucracy per level.";
                    if((double?)s["costNext"] is double next)row.tooltip+=$" Raising to {level+1} costs {next:N1} in all.";
                    if((double?)s["speed"] is double speed)row.tooltip+=$"\nSize grows by {speed*52:P0} of a level per year.";
                    if(s["costLines"] is JArray factors)foreach(var factor in factors)
                        row.tooltip+="\n"+factor["factor"].ToString().Replace('_',' ')+$"   {(double)factor["value"]:+0.#%;-0.#%;0%}";
                    if((double?)s["people"] is double people)row.tooltip+=$"\nCost covers {people/1000:N0} thousand people at the full investment level.";
                    if((int?)s["weeks"] is int weeks)row.tooltip+=weeks==0?"\nAt target":$"\n{weeks} weeks to target";
                    if(s["research"] is JArray techs)foreach(var tech in techs)row.tooltip+="\n"+tech;
                    if(s["capLines"] is JArray caps)foreach(var capLine in caps)row.tooltip+="\n"+capLine["factor"].ToString().Replace('_',' ')+" +"+capLine["value"];
                    var description=ReportCopy(row,note,14);description.style.flexGrow=1;description.style.flexBasis=0;description.style.unityTextAlign=TextAnchor.MiddleLeft;
                    var pendingLevel=ReportCopy(heading,"",14,true);
                    pendingLevel.name="pending-"+cmd;
                    pendingLevel.style.color=BarGold;
                    int minimum=(int?)s["min"]??0;
                    var choices=new Button[5];
                    var rims=new VisualElement[5];
                    Button lower=null,raise=null;
                    int? target=null;
                    double perLevel=(double?)(s["costLevel"]??s["cost"])??0;
                    bool RevisionPending()=>target.HasValue&&target.Value!=level;
                    bool CanChoose(int value)=>value>=minimum&&value<=max&&value!=(target??level);
                    void SelectLevel(int value){
                        if(!CanChoose(value))return;
                        Submit(cmd,new{level=value});
                        RefreshTarget();
                    }
                    void Describe(Button button,int value){
                        bool allowed=CanChoose(value);
                        button.SetEnabled(allowed);
                        string reason=value<minimum?"Minimum investment reached":value>max?$"Maximum investment is level {max}":
                            target==value?"Already queued":value==level?(target.HasValue?"Restore current investment":"Current investment"):"Set investment";
                        button.tooltip=$"{name} · investment level {value} · {reason}";
                        if(value>=minimum&&value<=max)
                            button.tooltip+=$"\n{value*perLevel:N1} Bureaucracy total · {(value-level)*perLevel:+#,0.0;-#,0.0;0} from current level\n{perLevel:N1} Bureaucracy per level";
                    }
                    void RefreshTarget(){
                        target=null;
                        // Later orders for this service supersede earlier targets at settlement.
                        var orders=session.PendingOrders;
                        for(int i=orders.Count-1;i>=0;i--){
                            var order=orders[i];
                            if((string)order["nation"]!=nation||(string)order["kind"]!=cmd)continue;
                            target=(int?)order["args"]?["level"];
                            break;
                        }
                        pendingLevel.text=target.HasValue?"Queued level "+target:"";
                        pendingLevel.style.display=target.HasValue?DisplayStyle.Flex:DisplayStyle.None;
                        if(RevisionPending()){
                            lower.SetEnabled(false);
                            raise.SetEnabled(false);
                            lower.tooltip=raise.tooltip=$"Level {target} queued. Choose a level directly to revise it.";
                        }else{
                            Describe(lower,level-1);
                            Describe(raise,level+1);
                        }
                        for(int i=0;i<choices.Length;i++){
                            int value=i+1;
                            Describe(choices[i],value);
                            bool settledLevel=value==level,queued=value==target;
                            Edge(rims[i],queued?new Color(.44f,.85f,.98f):settledLevel?BarGold:value>max?FineRule:Brass,queued||settledLevel?2:1,26);
                            choices[i].style.opacity=queued||settledLevel?1:value>max?.48f:.82f;
                        }
                    }
                    Button StepLevel(int delta){
                        var button=Link(row,delta<0?"−":"+",()=>{
                            if(!RevisionPending())SelectLevel(level+delta);
                        });
                        button.name=cmd+(delta<0?"-lower":"-raise");
                        button.style.width=button.style.height=32;button.style.fontSize=20;
                        button.style.marginTop=0;Edge(button,Brass,1,16);
                        return button;
                    }
                    lower=StepLevel(-1);
                    var steps=ReportLine(row,54);
                    steps.style.alignItems=Align.Center;
                    for(int index=1;index<=5;index++){
                        int value=index;
                        bool settledLevel=value==level,locked=value>max;
                        if(value>1){
                            var rule=new VisualElement();steps.Add(rule);
                            rule.style.width=18;rule.style.height=2;rule.style.backgroundColor=FineRule;
                        }
                        var rim=rims[value-1]=new VisualElement();steps.Add(rim);
                        rim.style.backgroundColor=settledLevel?Brass:Dark;
                        rim.style.alignItems=Align.Center;rim.style.justifyContent=Justify.Center;
                        rim.style.width=rim.style.height=settledLevel?50:42;
                        var choice=choices[value-1]=new Button(()=>SelectLevel(value)){name=cmd+"-level-"+value};
                        rim.Add(choice);Enamel(choice);
                        choice.style.marginTop=choice.style.marginBottom=choice.style.marginLeft=choice.style.marginRight=0;
                        choice.style.paddingTop=choice.style.paddingBottom=choice.style.paddingLeft=choice.style.paddingRight=0;
                        choice.style.alignItems=Align.Center;choice.style.justifyContent=Justify.Center;
                        choice.style.width=choice.style.height=settledLevel?42:36;
                        choice.style.backgroundColor=locked?Dark:settledLevel?new Color(.46f,.31f,.15f):new Color(.23f,.17f,.12f);
                        Edge(choice,locked?FineRule:settledLevel?BarGold:Brass,1,22);
                        int size=settledLevel?34:26;
                        Art(choice,locked?"ui-ic-lock":icon,size,size).pickingMode=PickingMode.Ignore;
                    }
                    raise=StepLevel(1);
                    RefreshTarget();
                    double cost=(double?)s["costNow"]??((double?)s["cost"]??0)*level;
                    ReportCopy(row,$"{cost:#,0.#} Bureaucracy",14).style.width=170;
                }
                ReportStrip(body,"Colonial Affairs","ui-ic-flag");
                ReportCopy(body,"Colonial Affairs is unavailable. No Bureaucracy is charged.");
            }
            string LawIcon(JToken step)
            {
                string id="law-"+((string)step["id"]).Replace('.','-');
                return paintings?[id]!=null?id:"ui-ic-scales";
            }
            void Ballot(VisualElement parent,JToken step,bool compact)
            {
                foreach(int sign in new[]{1,0,-1}){
                    var votes=step["sides"].Where(x=>Math.Sign((double)x["stance"])==sign).ToList();
                    var line=ReportLine(parent,compact?19:29);
                    line.style.paddingLeft=5;
                    string label=sign>0?"For":sign<0?"Against":"Indifferent";
                    double share=votes.Sum(x=>(double)x["voice"]);
                    var readout=compact?line:new VisualElement();
                    if(!compact){
                        line.Add(readout);
                        readout.style.width=99;
                        var stance=ReportCopy(readout,label,13,true);
                        stance.style.unityTextAlign=TextAnchor.MiddleLeft;
                        LawMark(stance,sign>0?"tax-endorsement":sign<0?"tax-opposition":"tax-indifferent",14);
                    }
                    var number=ReportCopy(readout,(compact?label+"  ":"")+(share*100).ToString("F1")+"%",compact?12:15,true);
                    number.style.width=compact?138:90;
                    number.style.whiteSpace=WhiteSpace.NoWrap;
                    number.style.flexShrink=0;
                    number.style.unityTextAlign=TextAnchor.MiddleLeft;
                    number.style.color=sign>0?BarGreen:sign<0?BarRed:MutedInk;
                    var meter=new VisualElement{pickingMode=PickingMode.Ignore};
                    readout.Add(meter);
                    meter.style.flexDirection=FlexDirection.Row;
                    meter.style.width=compact?52:74;
                    meter.style.height=6;
                    meter.style.flexShrink=0;
                    meter.style.marginRight=6;
                    meter.style.backgroundColor=new Color(0,0,0,.5f);
                    if(share>0){
                        var segment=new VisualElement{pickingMode=PickingMode.Ignore};
                        meter.Add(segment);
                        segment.style.width=Length.Percent((float)(share*100));
                        segment.style.backgroundColor=number.style.color;
                    }
                    if(votes.Count==0)ReportCopy(line,"None",12).style.color=MutedInk;
                    foreach(var vote in votes){
                        var g=groups.FirstOrDefault(x=>(string)x["id"]==(string)vote["id"]);
                        int size=compact?16:36;
                        var icon=PoliticalArt(line,"ig-"+vote["id"],size);
                        icon.pickingMode=PickingMode.Position;
                        icon.tooltip=$"{g?["name"]} · {label} · {ReportRate(vote["voice"])} clout · Position {(double)vote["stance"]:+0.#;-0.#;0}";
                    }
                }
            }
            void CurrentRequirements(VisualElement host,JToken step)
            {
                // Current and running laws have no blocker list, even when research is missing.
                if((bool?)step["needsTech"]!=true)return;
                string id=(string)step["id"];
                if(id=="internal_security.guaranteed_liberties"){
                    ReportCopy(host,"Right of Assembly or Protected Speech",12).style.color=BarGold;
                    return;
                }
                if(!(setup.Tables.Find("laws",id)?["needs"] is JArray needs))return;
                foreach(string tech in needs.Values<string>()){
                    string name=(string)setup.Tables.Find("techs",tech)?["name"]??tech;
                    var requirement=ReportCopy(host,"Research · "+name,12);
                    requirement.style.color=BarGold;
                    BarAction(requirement,"Open "+name,()=>Open("research",tech));
                }
            }
            void VotingBoard()
            {
                ReportStrip(body,"Interest Groups   ·   ▲ For     ▼ Against     · Indifferent","ui-ic-scales");
                var legend=ReportLine(body);legend.style.flexWrap=Wrap.Wrap;
                foreach(var g in data["groups"]){
                    PoliticalArt(legend,"ig-"+g["id"],26).style.marginLeft=8;
                    Link(legend,(string)g["name"],()=>Draw("board",(string)g["id"]));
                }
                ReportCopy(body,"Table stances can change with leaders and demands. Select an interest group for its profile or a law to review the proposal.");
                foreach(var group in model["groups"]){
                    string id=(string)group["id"];
                    var row=ReportLine(body);row.style.alignItems=Align.Stretch;
                    row.style.marginTop=6;
                    var title=Link(row,(string)group["name"],()=>Draw("laws",id));
                    title.style.width=145;title.style.height=StyleKeyword.Auto;
                    var grid=ReportLine(row);grid.style.flexGrow=1;grid.style.flexBasis=0;grid.style.flexWrap=Wrap.Wrap;
                    grid.style.alignItems=Align.Stretch;
                    foreach(var step in group["steps"]){
                        bool active=(bool)step["active"], running=(bool)step["running"];
                        var card=new VisualElement();grid.Add(card);
                        card.style.width=Length.Percent(24.8f);
                        card.style.backgroundImage=active?Lacquer():Binding("row");
                        card.style.paddingBottom=5;
                        Edge(card,active?Brass:FineRule,1,3);
                        var heading=ReportLine(card,39);
                        Art(heading,LawIcon(step),30,30);
                        ReportCopy(heading,(string)step["name"],13,true).style.flexShrink=1;
                        var positions=ReportLine(card);positions.style.flexWrap=Wrap.Wrap;
                        positions.style.justifyContent=Justify.Center;
                        foreach(var g in data["groups"]){
                            int stance=Mathf.Clamp(Mathf.FloorToInt(((float?)step["stances"]?[g["id"].ToString()]??0)+.5f),-2,2);
                            var dot=new VisualElement();positions.Add(dot);dot.style.alignItems=Align.Center;
                            dot.style.width=Length.Percent(12.5f);
                            PoliticalArt(dot,"ig-"+g["id"],24);
                            var mark=ReportCopy(dot,stance==0?"·":new string(stance>0?'▲':'▼',Math.Abs(stance)),11,true);
                            mark.style.color=stance>0?BarGreen:stance<0?BarRed:MutedInk;
                            dot.tooltip=g["name"]+" · "+(stance switch{2=>"Strongly for",1=>"For",-1=>"Against",-2=>"Strongly against",_=>"Indifferent"});
                        }
                        if(active||running)CurrentRequirements(card,step);
                        if(active||running)ReportCopy(card,active?"In force":"Enactment running",13,true).style.color=BarGold;
                        else if(step["blocked"].HasValues)ReportCopy(card,string.Join(" ",step["blocked"].Values<string>()),12);
                        else Enact(card,group,step);
                        ContextLink(heading,"laws",id);
                        BarAction(heading,"Review "+group["name"],()=>Draw("laws",id));
                    }
                }
            }
            void LawEffects(VisualElement parent,JToken step,bool compact=false)
            {
                ReportCopy(parent,(string)step["effectCount"],13,true).style.unityTextAlign=TextAnchor.MiddleLeft;
                foreach(var effect in step["effects"]){
                    bool planned=(string)effect.ElementAtOrDefault(2)=="soon";
                    var row=ReportLine(parent);row.style.paddingTop=row.style.paddingBottom=compact?1:3;
                    row.style.backgroundColor=new Color(.055f,.05f,.045f,.36f);
                    row.style.borderBottomWidth=.5f;row.style.borderBottomColor=FineRule;
                    var name=ReportCopy(row,(string)effect[0],13,true);
                    name.style.width=Length.Percent(34);name.style.color=planned?MutedInk:BarGold;
                    var label=ReportCopy(row,effect[1]+(planned?" · Not yet in the game":""),13);
                    label.style.flexGrow=1;label.style.flexBasis=0;
                    label.style.color=planned?MutedInk:BarIvory;
                    name.style.unityTextAlign=label.style.unityTextAlign=TextAnchor.MiddleLeft;
                }
            }
            void Forecast(VisualElement parent,JToken step)
            {
                var p=step["preview"];
                if(p is JObject){
                    foreach(var entry in p["lines"]){
                        string value=(string)entry["text"];
                        if(entry["unit"]?.Type==JTokenType.String){
                            string unit=(string)entry["unit"]=="money_week"?" a week":"";
                            value+=$"  £{(double?)entry["value"]:N2}"+unit;
                            if((double?)entry["was"] is double was)value+=$" (now £{was:N2}"+unit+")";
                            if((double?)entry["perWeek"] is double weekly)value+=$" (£{weekly:N2} a week)";
                        }
                        var label=ReportCopy(parent,value+"  "+entry["note"],14);
                        label.style.unityTextAlign=TextAnchor.MiddleLeft;
                        label.style.color=(string)entry["tone"] switch{"pos"=>BarGreen,"neg"=>BarRed,"warn"=>BarGold,_=>MutedInk};
                    }
                    if((double?)p["net"] is double net&&Math.Abs(net)>=.005)
                        ReportCopy(parent,$"Treasury   {net:+£#,0.00;-£#,0.00} a week, net of the figures above",14,true).style.color=net>=0?BarGreen:BarRed;
                    if(p["approval"] is JObject change){
                        var moved=data["groups"].Where(g=>Math.Abs((double?)change[(string)g["id"]]??0)>=.05);
                        if(moved.Any())ReportCopy(parent,"Approval if it passes   "+string.Join("   ",moved.Select(g=>$"{g["name"]} {(double)change[(string)g["id"]]:+0.0;-0.0}")),14,true);
                    }
                }
                if(step["blocked"].HasValues||!(step["forecast"] is JObject o))return;
                double weeks=(double)o["weeks"], cost=(double)model["cost"], support=(double?)o["S"]??0;
                string leaning=support>.05?$"Support {support:P1}":support<-.05?$"Opposed {-support:P1}":"Support split";
                ReportCopy(parent,$"{ReportRate(o["win"])} chance to pass   ·   About {Math.Max(1,Math.Floor(weeks+.5))} weeks   ·   {leaning}",15,true);
                ReportCopy(parent,cost>0?$"£{cost:N2} a week   ·   About £{cost*weeks:N2} in all":"Cost not known until the first week has run.");
                if((double?)view["treasury"]<cost)ReportCopy(parent,$"Treasury £{(double?)view["treasury"]:N2} cannot pay this week. The checkpoint clock will wait.",14,true).style.color=BarRed;
                ReportCopy(parent,$"Every {o["interval"]} paid weeks   ·   Pass {ReportRate(o["pass"])}   ·   Advance {ReportRate(o["adv"])}   ·   Debate {ReportRate(o["debate"])}   ·   Stall {ReportRate(o["stall"])}");
                var track=ReportLine(parent,9);
                foreach(string outcome in new[]{"pass","adv","debate","stall"}){
                    var segment=new VisualElement();track.Add(segment);
                    segment.style.height=7;segment.style.width=Length.Percent((float)o[outcome]*100);
                    segment.style.backgroundColor=outcome switch{"pass"=>BarGreen,"adv"=>(Color)new Color32(89,154,184,255),"debate"=>BarGold,_=>BarRed};
                    segment.tooltip=outcome+"  "+ReportRate(o[outcome]);
                }
            }
            Button Enact(VisualElement parent,JToken group,JToken step)
            {
                string groupId=(string)group["id"],stepId=(string)step["id"];
                bool Queued()=>LawsScreen.CampaignQueued(session.PendingOrders,nation,groupId,stepId);
                Button button=null;
                void RefreshAction(){
                    if(!Queued())return;
                    button.text="Queued";
                    button.tooltip="Enactment queued for weekly settlement.";
                    button.SetEnabled(false);
                }
                button=Link(parent,"Enact",()=>{
                    if(!Queued())Submit("startCampaign",new{lawGroup=groupId,step=stepId});
                    RefreshAction();
                });
                button.tooltip="Start enactment. Three advances pass the law. Three setbacks defeat it. Failure or abandonment after a checkpoint locks the proposal for two years.";
                RefreshAction();
                return button;
            }
            string requestedLaw=tab.StartsWith("enact-")?tab.Substring(6):null;
            Action restoreLawHeader=null;
            void LawDetail(JToken group,JToken runningStep)
            {
                tabs.style.display=DisplayStyle.None;
                var top=ReportLine(body,38);
                var heading=ReportCopy(top,(string)group["name"],22,true);
                heading.style.flexGrow=1;
                // Frame adds the scroll view after the initial report is built.
                top.schedule.Execute(()=>{
                    var frame=panel.parent;
                    if(top.panel==null||frame==null||frame.childCount<2)return;
                    var band=frame[0];
                    if(band==panel)return;
                    var caption=band.Query<Label>().ToList().FirstOrDefault(x=>x.text=="Politics");
                    if(caption==null)return;
                    string prior=caption.text;
                    var priorColor=caption.style.color;
                    var priorSize=caption.style.fontSize;
                    caption.text=heading.text.ToUpperInvariant();
                    caption.style.fontSize=27;
                    caption.style.color=(Color)new Color32(244,214,148,255);
                    top.style.display=DisplayStyle.None;
                    restoreLawHeader=()=>{
                        caption.text=prior;
                        caption.style.fontSize=priorSize;
                        caption.style.color=priorColor;
                    };
                });
                void Display(Label text){
                    text.style.unityFontDefinition=FontDefinition.FromFont(displayFace);
                    text.style.unityFontStyleAndWeight=FontStyle.Bold;
                    text.style.color=Paper;
                }
                Display(heading);
                var line=ReportLine(body);line.style.alignItems=Align.Stretch;
                BindBack(line,()=>Draw("laws"));
                line.style.marginLeft=line.style.marginRight=7;
                line.style.backgroundImage=Lacquer(true);
                line.style.unityBackgroundImageTintColor=new Color(.68f,.83f,.8f);
                VisualElement Column(string id,float weight){
                    var column=new VisualElement{name=id};
                    line.Add(column);
                    column.style.flexBasis=0;column.style.flexGrow=weight;column.style.minWidth=0;
                    return column;
                }
                var left=Column("law-current",768);
                var options=Column("law-options",1880);
                var right=Column("law-selected",779);
                options.style.marginLeft=options.style.marginRight=19;
                foreach(var lawPanel in new[]{left,right}){
                    lawPanel.style.backgroundImage=Lacquer(true);
                    lawPanel.style.unityBackgroundImageTintColor=new Color(.78f,.9f,.85f);
                    lawPanel.style.paddingLeft=lawPanel.style.paddingRight=7;
                    Edge(lawPanel,lawPanel==left?Brass:(Color)new Color32(178,201,212,255),1,3);
                }
                var currentStep=group["steps"].First(x=>(bool)x["active"]);
                VisualElement Title(VisualElement host,JToken step){
                    var title=ReportLine(host);title.style.minHeight=110;
                    Art(title,LawIcon(step),78,78).style.marginRight=8;
                    var titles=new VisualElement();title.Add(titles);
                    titles.style.flexGrow=1;titles.style.flexBasis=0;titles.style.minWidth=0;
                    ReportCopy(titles,host==left?"Law in force":"Selected law",15,true).style.unityTextAlign=TextAnchor.MiddleLeft;
                    var name=ReportCopy(titles,(string)step["name"],21,true);
                    Display(name);
                    name.style.minWidth=0;
                    name.style.unityTextAlign=TextAnchor.MiddleLeft;
                    return title;
                }
                void Positions(VisualElement host,JToken step,bool compact=false){
                    var votes=new VisualElement();host.Add(votes);
                    Ballot(votes,step,compact);
                    foreach(var row in votes.Children()){
                        row.style.height=StyleKeyword.Auto;row.style.minHeight=compact?17:46;
                        if(!compact){
                            Edge(row,new Color(.82f,.8f,.7f,.28f),1,6);
                            row.style.marginBottom=7;
                            row.style.backgroundColor=new Color(0,0,0,.14f);
                        }
                        row.style.flexWrap=Wrap.Wrap;
                    }
                }
                var currentTitle=Title(left,currentStep);
                ContextLink(currentTitle,"laws",(string)group["id"],null,"lawstep:"+nation+":"+group["id"]);
                Positions(left,currentStep);
                CurrentRequirements(left,currentStep);
                ReportCopy(left,"Only groups in government vote. Shares are national clout.",13);
                ReportCopy(left,"Effects",17,true);
                LawEffects(left,currentStep,true);
                var inspector=new VisualElement{name="law-inspector"};right.Add(inspector);
                var prompt=ReportCopy(inspector,"Select a law to inspect its effects and requirements.",15);
                prompt.style.marginTop=96;prompt.style.color=MutedInk;
                Button selectedCard=null,runningCard=null,initialCard=null;
                JToken initialStep=null;
                VisualElement campaignPanel=null;
                if(runningStep!=null){
                    // Keep the same order controls and their queued receipts across selections.
                    campaignPanel=new VisualElement();
                    LawsScreen.Show(campaignPanel,setup.Tables,view,issue,()=>Draw("laws"),
                        (string)group["id"],campaignOnly:true,orders:session.PendingOrders,stackedCampaign:true);
                    Positions(campaignPanel.Q("law-campaign-positions"),runningStep);
                }
                void SelectLaw(JToken step,Button card){
                    if(selectedCard==card)return;
                    if(selectedCard!=null){
                        selectedCard.style.borderLeftWidth=selectedCard.style.borderRightWidth;
                        selectedCard.style.borderLeftColor=selectedCard.style.borderRightColor;
                    }
                    selectedCard=card;
                    card.style.borderLeftWidth=5;
                    card.style.borderLeftColor=card==runningCard?card.style.borderRightColor.value:BarGold;
                    inspector.Clear();
                    bool active=(bool)step["active"],running=(bool)step["running"];
                    if(campaignPanel!=null&&step==runningStep)inspector.Add(campaignPanel);
                    else{
                        if(campaignPanel!=null){
                            string caption=model["demand"] is JObject?"View enactment and demand":"View enactment";
                            Link(inspector,caption+" · "+runningStep["name"],()=>SelectLaw(runningStep,runningCard));
                        }
                        Title(inspector,step);
                    }
                    if(active||running){
                        if(active)ReportCopy(inspector,"In force",14,true);
                        CurrentRequirements(inspector,step);
                    }else if(step["blocked"].HasValues){
                        foreach(string reason in step["blocked"].Values<string>())
                        {
                            var blocker=ReportCopy(inspector,reason,13);
                            blocker.style.color=BarRed;
                            if(reason!=null&&reason.StartsWith("Retry in ",StringComparison.Ordinal))LawMark(blocker,"campaign-lock",14);
                        }
                    }else Enact(inspector,group,step);
                    if(!active&&step["blocked"].Any(x=>((string)x).Contains("movement"))){
                        Link(inspector,"Reform Government",()=>Draw("government","reform"));
                        Link(inspector,"Movements",()=>Draw("movements"));
                    }

                    if(step!=runningStep)Positions(inspector,step);
                    ReportCopy(inspector,"Effects",17,true);
                    LawEffects(inspector,step,true);
                    if(active)return;
                    var cost=ReportCopy(inspector,"Cost and benefit in your economy now",14,true);
                    cost.style.marginTop=8;cost.style.marginBottom=4;
                    Forecast(inspector,step);
                }
                foreach(var step in group["steps"]){
                    bool active=(bool)step["active"],running=(bool)step["running"];
                    bool blocked=!active&&!running&&step["blocked"].HasValues;
                    var card=new Button{name="law-option-"+step["id"]};options.Add(card);
                    Enamel(card);card.clicked+=()=>SelectLaw(step,card);
                    card.style.flexDirection=FlexDirection.Row;card.style.alignItems=Align.Center;
                    card.style.height=StyleKeyword.Auto;card.style.minHeight=66;
                    card.style.backgroundImage=running?Binding("tab"):active?Binding("lower"):Lacquer();
                    if(active||running){
                        var shade=active?new Color(.96f,1f,.85f):new Color(1.48f,1.12f,.88f);
                        card.style.unityBackgroundImageTintColor=shade;
                        card.RegisterCallback<PointerLeaveEvent>(_=>card.style.unityBackgroundImageTintColor=shade);
                        card.style.overflow=Overflow.Visible;
                        var marker=new VisualElement{pickingMode=PickingMode.Ignore};
                        marker.style.position=Position.Absolute;
                        marker.style.width=12;
                        marker.style.top=0;marker.style.bottom=0;
                        if(active)marker.style.left=-15;else marker.style.right=-15;
                        marker.style.backgroundImage=LawTexture(active?"campaign-active-pointer":"campaign-proposed-pointer");
                        card.Add(marker);
                    }
                    card.style.marginLeft=card.style.marginRight=0;
                    card.style.marginTop=0;card.style.marginBottom=10;
                    card.style.paddingLeft=card.style.paddingRight=5;
                    card.style.paddingTop=card.style.paddingBottom=0;
                    Edge(card,running?(Color)new Color32(183,214,237,255):active?Brass:FineRule,running||active?2:1,3);
                    int diameter=running?54:48;
                    var seal=Art(card,LawIcon(step),diameter,diameter);
                    seal.style.marginRight=6;
                    if(running){
                        Edge(seal,Brass,2,diameter/2);
                        seal.style.backgroundColor=Slate;
                    }
                    var label=new VisualElement{pickingMode=PickingMode.Ignore};card.Add(label);
                    label.style.flexGrow=1;label.style.flexBasis=0;label.style.minWidth=0;
                    var lawName=ReportCopy(label,(string)step["name"],21,true);
                    Display(lawName);
                    lawName.style.unityTextAlign=TextAnchor.MiddleLeft;
                    var statusLine=ReportCopy(label,active?"In force":running?"Enactment running":blocked?"Blocked":"Can be enacted",14);
                    statusLine.style.unityTextAlign=TextAnchor.MiddleLeft;
                    statusLine.style.color=active?BarGold:running?Paper:blocked?BarRed:MutedInk;
                    if(blocked)card.style.opacity=.72f;
                    var ballot=new VisualElement();card.Add(ballot);ballot.style.width=Length.Percent(46);
                    Positions(ballot,step,true);
                    if(step==runningStep)runningCard=card;
                    if(requestedLaw==(string)step["id"]){
                        initialStep=step;
                        initialCard=card;
                    }
                }
                if(initialCard!=null)SelectLaw(initialStep,initialCard);
                else if(runningCard!=null)SelectLaw(runningStep,runningCard);
                requestedLaw=null;
            }

            int sorting=memory.sorting;
            bool descending=memory.descending;
            void Laws(string group)
            {
                var detail=group==null?null:model["groups"].FirstOrDefault(x=>(string)x["id"]==group);
                var runningStep=detail!=null&&model["campaign"] is JObject
                    ?detail["steps"].FirstOrDefault(step=>(bool?)step["running"]==true):null;
                if(runningStep==null&&(model["campaign"] is JObject||model["demand"] is JObject)){
                    LawsScreen.Show(body,setup.Tables,view,issue,()=>Draw(group==null?"overview":"laws"),group,true,orders:session.PendingOrders);
                }
                if(detail!=null){LawDetail(detail,runningStep);return;}
                var toolbar=ReportLine(body,47);
                var left=ReportLine(toolbar);left.style.flexGrow=1;left.style.flexBasis=0;
                var sort=ReportLine(left);sort.style.flexShrink=0;
                sort.RegisterCallback<GeometryChangedEvent>(evt=>left.style.minWidth=evt.newRect.width);
                ReportCopy(sort,"Sort  ");
                foreach(int i in new[]{0,1,2,3}){
                    var button=Link(sort,new[]{"Group","Law in force","Level","Can be enacted"}[i],()=>{
                        if(sorting==i&&descending!=(i>=2))sorting=-1;
                        else{descending=sorting==i?!descending:i>=2;sorting=i;}
                        memory.sorting=sorting;memory.descending=descending;
                        Draw("laws");
                    });
                    if(sorting==i)button.text+=descending?"  ↓":"  ↑";
                    ReportTab(button,sorting==i);
                }
                var tools=ReportLine(toolbar,31);tools.style.width=263;tools.style.flexShrink=1;
                var right=new VisualElement{pickingMode=PickingMode.Ignore};toolbar.Add(right);
                right.style.flexBasis=0;right.style.flexGrow=1;right.style.minWidth=0;
                tools.style.justifyContent=Justify.Center;
                Art(tools,paintings?["action-filter-magnifier"] is JArray?"action-filter-magnifier":"ui-ic-search",18,18).style.marginRight=5;
                var well=ReportLine(tools,28);well.style.width=240;well.style.flexShrink=1;
                well.style.backgroundColor=(Color)new Color32(33,32,27,255);
                Edge(well,FineRule,1,2);well.style.borderTopColor=Color.black;well.style.borderBottomColor=Brass;
                var search=new TextField{name="laws-search",value=memory.lawSearch,tooltip="Search law groups, current laws and alternatives"};
                well.Add(search);search.style.flexGrow=1;search.style.flexBasis=0;search.style.minWidth=0;
                search.style.fontSize=14;search.style.marginTop=search.style.marginBottom=0;
                search.textEdition.placeholder="Search…";
                search.style.height=26;search.style.paddingTop=search.style.paddingBottom=0;
                // Reserve an editable line even when only the placeholder is present.
                var editor=(TextElement)search.textEdition;
                editor.style.minHeight=20;editor.style.unityTextAlign=TextAnchor.MiddleLeft;
                editor.style.color=Paper;
                search.RegisterCallback<PointerDownEvent>(evt=>{
                    if(evt.button==0&&evt.target!=editor)editor.Focus();
                },TrickleDown.TrickleDown);
                var input=search.Q<VisualElement>("unity-text-input");
                if(input!=null){
                    input.style.backgroundImage=StyleKeyword.None;input.style.backgroundColor=Color.clear;
                    input.style.paddingTop=input.style.paddingBottom=0;
                    input.style.paddingLeft=5;Edge(input,Color.clear,0,0);
                }
                var clear=new Button(()=>{search.value="";search.Focus();}){
                    name="laws-search-clear",text="×",tooltip="Clear law search"};
                well.Add(clear);clear.style.width=clear.style.height=22;clear.style.flexShrink=0;
                clear.style.marginTop=clear.style.marginBottom=0;
                clear.style.backgroundImage=StyleKeyword.None;clear.style.backgroundColor=Color.clear;
                clear.style.color=BarGold;clear.style.fontSize=16;Edge(clear,Color.clear,0,0);
                void Remember(string value){
                    memory.lawSearch=value;
                    clear.style.display=value.Length>0?DisplayStyle.Flex:DisplayStyle.None;
                }
                Remember(search.value);
                search.RegisterValueChangedCallback(evt=>Remember(evt.newValue));
                var line=ReportLine(body);line.style.alignItems=Align.Stretch;
                int Ready(JToken g)=>g["steps"].Count(x=>!(bool)x["active"]&&!(bool)x["running"]&&!x["blocked"].HasValues);
                JToken Active(JToken g)=>g["steps"].First(x=>(bool)x["active"]);
                if(sorting>=0){
                    line.style.flexWrap=Wrap.Wrap;
                    System.Collections.Generic.IEnumerable<JToken> Sorted<T>(Func<JToken,T> read)=>
                        descending?model["groups"].OrderByDescending(read):model["groups"].OrderBy(read);
                    var sorted=sorting switch{
                        0=>Sorted(g=>(string)g["name"]),1=>Sorted(g=>(string)g["current"]),
                        2=>Sorted(g=>g["steps"].ToList().IndexOf(Active(g))),_=>Sorted<int>(Ready)};
                    foreach(var g in sorted){
                        var cell=new VisualElement();line.Add(cell);cell.style.width=Length.Percent(33.3f);
                        LawCard(cell,g);
                    }
                }else foreach(var column in model["columns"]){
                    var card=Box(line,(string)column["name"]);
                    foreach(var id in column["groups"].Values<string>()){
                        var groupRow=model["groups"].FirstOrDefault(x=>(string)x["id"]==id);
                        if(groupRow!=null)LawCard(card,groupRow);
                    }
                }
                var noResults=ReportCopy(right,"",13);
                noResults.style.marginLeft=9;
                noResults.style.unityTextAlign=TextAnchor.MiddleLeft;
                SearchSuggestions(panel,body,well,search,noResults,"No matching laws.",(query,add)=>{
                    bool Matches(string value)=>value?.IndexOf(query,StringComparison.OrdinalIgnoreCase)>=0;
                    foreach(var g in model["groups"]){
                        string groupId=(string)g["id"];
                        if(Matches((string)g["name"]))
                            add("group-"+groupId,(string)g["name"],LawIcon(Active(g)),()=>Draw("laws",groupId));
                        foreach(var step in g["steps"]){
                            if(!Matches((string)step["name"]))continue;
                            string id=(string)step["id"];
                            add("law-"+id,(string)step["name"],LawIcon(step),()=>{
                                requestedLaw=id;
                                Draw("laws",groupId);
                            });
                        }
                    }
                    return true;
                });
                void LawCard(VisualElement card,JToken g){
                        var row=ReportLine(card);
                        row.style.minHeight=70;row.style.backgroundImage=Lacquer();row.style.marginBottom=2;
                        row.style.unityBackgroundImageTintColor=new Color(.76f,.81f,.9f);
                        row.style.marginLeft=row.style.marginRight=6;
                        row.style.paddingLeft=7;Edge(row,FineRule,1,4);
                        string key="law-"+((string)Active(g)["id"]).Replace('.','-');
                        string fallback=(string)g["id"] switch{
                            "policing"=>"ui-ic-shield","health_system"=>"ui-ic-bandage","bureaucracy"=>"ui-ic-capitol",
                            "land_reform"=>"ui-ic-wheat","internal_security"=>"ui-ic-lock",_=>"ui-ic-scales"};
                        Art(row,paintings?[key]!=null?key:fallback,57,57).style.marginRight=8;
                        var caption=new VisualElement();row.Add(caption);caption.style.flexGrow=1;
                        var active=Active(g);
                        caption.style.minWidth=0;
                        void Caption(string value,int size,bool bold=false){
                            var label=ReportCopy(caption,value,size,bold);
                            label.style.unityTextAlign=TextAnchor.MiddleLeft;
                            if(!bold)label.style.color=MutedInk;
                        }
                        Caption(g["name"]+" · "+active["effectCount"],12);
                        Caption((string)g["current"],17,true);
                        int count=g["steps"].Count()-1;
                        var alternatives=ReportCopy(row,$"{count}\nalternative{(count==1?"":"s")}",12,true);
                        alternatives.style.width=80;alternatives.style.color=BarGold;
                        var votes=ReportLine(caption);votes.style.flexWrap=Wrap.Wrap;
                        var ready=ReportCopy(votes,$"{Ready(g)} can be enacted",12);
                        ready.style.color=MutedInk;ready.style.marginRight=6;
                        foreach(int direction in new[]{1,-1}){
                            var side=active["sides"].Where(x=>Math.Sign((double)x["stance"])==direction).Take(4);
                            if(!side.Any())continue;
                            Art(votes,direction>0?"ui-ic-check":"ui-ic-warning",14,14);
                            foreach(var vote in side)PoliticalArt(votes,"ig-"+vote["id"],16);
                        }
                        ContextLink(row,"laws",(string)g["id"],null,"lawstep:"+nation+":"+g["id"]);
                        BarAction(row,"Review "+g["name"],()=>Draw("laws",(string)g["id"]));
                }
            }
            int? draft=memory.draft;
            string govtSort=memory.govtSort;
            bool govtDescending=memory.govtDescending;
            void Coalition(VisualElement parent)
            {
                var incumbent=(int)current["mask"];
                var options=data["options"];
                var proposal=draft==null||draft==incumbent?current:options.FirstOrDefault(x=>(int)x["mask"]==draft);
                void Choose(int? mask){draft=mask;Draw("government");}
                int week=(int)view["week"], free=(int)data["freeUntil"]-week;
                // In reform mode keep the two rosters beside one another. The footer follows
                // their containing row in normal flow, even when a party or foldout expands.
                var footer=parent;
                var notes=parent;
                var help=parent;
                if(draft!=null){
                    footer=new VisualElement();body.Add(footer);
                    footer.style.backgroundImage=Binding("inset");Edge(footer,Brass,1,2);
                    footer.style.marginLeft=footer.style.marginRight=4;
                    footer.style.paddingTop=footer.style.paddingBottom=6;
                    var comparison=ReportLine(footer);comparison.style.alignItems=Align.FlexStart;
                    notes=new VisualElement();comparison.Add(notes);
                    help=new VisualElement();comparison.Add(help);
                    notes.style.flexGrow=1.45f;help.style.flexGrow=1;
                    notes.style.flexBasis=help.style.flexBasis=0;
                    notes.style.minWidth=help.style.minWidth=0;
                    notes.style.paddingLeft=notes.style.paddingRight=8;
                }
                var election=ReportLine(parent,draft==null?42:26);election.style.justifyContent=Justify.Center;
                int due=(int)data["election"];
                ReportCopy(election,due<0?((int?)model["franchise"]>0?"Campaign begins at month end":"Autocracy · No elections"):
                    ((int?)model["campaigning"]>0?"Campaign underway":"Next election")+$" · {Math.Max(0,due-week)} weeks to vote",14,true);
                if(draft==null)Link(election,"Reform Government",()=>Choose(incumbent));
                string Members(int mask)=>string.Join(", ",data["groups"].Where((x,i)=>(mask&(1<<i))!=0).Select(x=>(string)x["name"]));
                if(proposal!=null&&proposal["detail"] is JObject detail){
                    var ruler=model["ruler"];
                    bool changed=(int?)model["head"]!=(int?)detail["head"];
                    string office=changed?"Proposed "+role:role+" #"+ruler?["serial"];
                    string identity=!changed&&ruler is JObject?$" · {((string)ruler["ideology"])?.Replace('_',' ')} · {Math.Max(0,week-((int?)ruler["since"]??week))} weeks in office":"";
                    ReportCopy(parent,office+" · "+data["groups"].ElementAtOrDefault((int?)detail["head"]??0)?["name"]+identity,14,true);
                    var parts=(JObject)proposal["parts"];
                    if((int?)model["franchise"]>0){
                        string shift=ReportRate(Math.Abs((double?)parts["confidence"]??0)/100);
                        ReportCopy(parent,$"Electoral confidence {ReportRate(model["confidence"]??new JValue(1))} · Voting power −{shift} · Wealth strength +{shift}");
                    }
                    bool comparing=draft!=null&&draft!=incumbent;
                    string score=comparing?$"{current["score"]} → {proposal["score"]}":proposal["score"].ToString();
                    ReportStrip(parent,"Legitimacy   "+score+"/100   ·   "+proposal["names"],"ui-ic-scales");
                    void Effects(JToken entry,string label){
                        var lv=entry["level"];
                        string law=(int)lv["threshold"]==0?"Movement required for laws":"Enactment speed "+ReportRate(lv["speed"]);
                        string movement=(double?)lv["radicals"]>0?" · Movement radicals +"+ReportRate(lv["radicals"]):(double?)lv["loyalists"]>0?" · Movement loyalists +"+ReportRate(lv["loyalists"]):"";
                        ReportCopy(notes,label+lv["name"]+" · "+law+" · Opposition approval "+lv["opposition"]+movement);
                        double gain=(double?)entry["gain"]??0;
                        ReportCopy(notes,gain==0?"No monthly loyalty change":$"{Math.Abs(gain):P2} of members toward {(gain>0?"loyalty":"radicalism")} monthly");
                    }
                    if(comparing)Effects(current["detail"],"Current · ");
                    Effects(detail,comparing?"Proposed · ":"");
                    string Part(string key)=>ScorePart(detail,key);
                    var losses=parts.Properties().Where(x=>(double)x.Value<0).OrderBy(x=>(double)x.Value);
                    if(losses.Any())ReportCopy(notes,string.Join(" · ",losses.Select(x=>$"{Part(x.Name)} {(double)x.Value:0.##}"))).style.color=BarRed;
                    double total=(double)detail["total"];
                    if(total<0||total>100)ReportCopy(notes,$"Total {total:0.##}. "+(total<0?"Legitimacy cannot fall below 0.":"Legitimacy is capped at 100."));
                    if(detail["next"] is JObject next)ReportCopy(notes,$"{(int)next["threshold"]-Math.Min(0,Math.Floor((double)detail["total"]+.5))-(int)proposal["score"]} more points to {next["name"]}");
                    var fold=new VisualElement();
                    Link(help,$"Legitimacy breakdown   ·   {(double)detail["total"]:+0.##;-0.##;0} → {proposal["score"]}",()=>{
                        Restore(fold,"breakdown",true);
                    });
                    help.Add(fold);Restore(fold,"breakdown");
                    ReportCopy(fold,$"Government clout {ReportRate(detail["power"])}   ·   Votes {ReportRate(detail["votes"])}   ·   Cabinet size {detail["entities"].Count()} of {detail["allowed"]}");
                    foreach(var part in parts.Properties())ReportCopy(fold,$"{Part(part.Name)}   {(double)part.Value:+0.##;-0.##;0}");
                    foreach(var extra in detail["entities"].Skip((int)detail["allowed"]))ReportCopy(fold,"−20 · "+Members((int)extra));
                    foreach(var conflict in detail["conflicts"]){
                        ReportCopy(fold,$"{conflict["law"]}  −{(double)conflict["points"]:0.##} · Stance gap × {conflict["weight"]} law weight × 2.5 × {(double)conflict["mult"]:0.##}");
                        ReportCopy(fold,string.Join(" · ",conflict["positions"].Select(x=>$"{data["groups"][(int)x[0]]["name"]} {(double)x[1]:+0.##;-0.##;0}")));
                    }
                    var guide=new VisualElement();
                    Link(help,"What changes with legitimacy?",()=>Restore(guide,"guide",true));
                    help.Add(guide);Restore(guide,"guide");
                    ReportCopy(guide,"Your laws set the weight of clout, election results and the ruler’s support. High taxes, extra parties and disagreement can lower legitimacy.");
                    ReportCopy(guide,"Each point below 50 moves 0.06% of interest group members toward radicalism each month. Each point above 74 moves 0.05% toward loyalty.");
                    var rules=new[]{"Laws need a supporting movement","Laws progress 25% slower","No monthly loyalty change","Movements generate 25% more loyalists","Laws progress 25% faster"};
                    var levels=model["levels"].ToList();
                    for(int i=0;i<levels.Count&&i<rules.Length;i++){
                        int lo=(int)levels[i]["threshold"],hi=i+1<levels.Count?(int)levels[i+1]["threshold"]-1:100;
                        var label=ReportCopy(guide,$"{lo}–{hi}   {levels[i]["name"]} · {rules[i]}");
                        if((int)proposal["score"]>=lo&&(int)proposal["score"]<=hi)label.style.color=BarGold;
                    }
                }else ReportCopy(parent,"Add a party or independent from the opposition.",15,true);
                var links=ReportLine(help,41);links.style.justifyContent=Justify.Center;
                Link(links,"Review taxes",()=>Open("budget"));
                Link(links,"Movements",()=>Draw("movements"));
                Link(links,"Enact a law",()=>Draw("laws"));
                if(draft==null)return;
                var suggestions=ReportLine(parent);suggestions.style.justifyContent=Justify.Center;
                suggestions.style.flexWrap=Wrap.Wrap;suggestions.style.marginBottom=5;
                foreach(var option in options.Take(3)){
                    int mask=(int)option["mask"];
                    var button=Link(suggestions,$"{option["score"]} / 100 · {(double)option["cost"]:P1} at risk",()=>Choose(mask));
                    button.style.flexGrow=1;button.style.minWidth=156;
                    button.tooltip=option["names"]+" · Share of population exposed to radicalisation";
                    ReportTab(button,draft==mask);
                }
                int removed=incumbent&~draft.Value;
                ReportCopy(footer,free>0?$"One free reform · {free} weeks left":
                    removed!=0&&proposal?["cost"]!=null?$"Removing {Members(removed)} pushes 25% of their supporters toward radicalism (about {(double)proposal["cost"]:P2} of the population).":
                    "Removing a group pushes 25% of its supporters toward radicalism.");
                bool warn=(int?)proposal?["score"]<25;
                if(warn)ReportCopy(footer,"Illegitimate government · Passing laws may require a political movement.",14,true).style.color=BarRed;
                var actions=ReportLine(footer,47);actions.style.justifyContent=Justify.SpaceBetween;
                actions.style.paddingLeft=actions.style.paddingRight=10;
                var back=Link(actions,"Back",()=>Choose(null));
                BindBack(back,()=>Choose(null));
                var reset=Link(actions,"Reset",()=>Choose(incumbent));
                var reform=Link(actions,"Reform government",()=>{
                    Submit("reform_government",new{mask=draft.Value,confirmed=warn});
                    Choose(null);
                });
                if(warn)reform.tooltip="This government will be illegitimate. Passing laws may require a political movement.";
                reform.SetEnabled(!session.Ended&&proposal!=null&&draft!=incumbent);
                back.style.width=reset.style.width=reform.style.width=Length.Percent(29);
                back.style.height=reset.style.height=reform.style.height=36;
            }

            void Draw(string key,string selected=null)
            {
                if(key!="government")draft=null;
                else if(selected=="reform"&&draft==null)draft=(int)current["mask"];
                memory.draft=draft;
                panel.userData=(key,selected);
                restoreLawHeader?.Invoke();
                restoreLawHeader=null;
                tabs.style.display=DisplayStyle.Flex;
                tab=key;tabs.Clear();body.Clear();panel.scrollOffset=Vector2.zero;
                foreach(string name in new[]{"Overview","Government","Laws","Institutions"}){
                    string code=name.ToLowerInvariant();

                    var button=ReportLink(tabs,name,()=>Draw(code));
                    button.style.height=35;button.style.flexGrow=1;button.style.flexBasis=0;button.style.fontSize=15;
                    ReportTab(button,code==key||code=="overview"&&(key=="board"||key=="movements"));
                }
                if(key=="overview")Overview();
                else if(key=="laws")Laws(selected);
                else if(key=="institutions")Institutions();
                else if(key=="movements")Movements(body,false);
                else if(key=="board"&&selected==null)VotingBoard();
                else if(key=="government"){
                    var line=ReportLine(body);line.style.alignItems=Align.FlexStart;
                    var cabinet=Box(line,country["name"]+"   ·   Government");
                    cabinet.style.flexGrow=1.45f;
                    var summary=ReportLine(cabinet);summary.style.minHeight=184;
                    summary.style.paddingTop=summary.style.paddingBottom=6;
                    summary.style.backgroundImage=Painting(jackson?officePainting:"bn-parliament",true);
                    summary.style.backgroundSize=new BackgroundSize(BackgroundSizeType.Cover);
                    summary.style.unityBackgroundImageTintColor=jackson?new Color(.76f,.72f,.66f):new Color(.44f,.44f,.44f);
                    if(jackson){
                        var frame=new VisualElement();summary.Add(frame);
                        frame.style.width=frame.style.height=138;frame.style.flexShrink=0;
                        frame.style.marginLeft=10;frame.style.overflow=Overflow.Hidden;
                        frame.style.backgroundColor=new Color(.13f,.1f,.07f,.52f);
                        Edge(frame,Brass,2,69);frame.style.borderTopColor=BarGold;
                        var bust=Art(frame,portraitKey,208,416);
                        bust.style.position=Position.Absolute;bust.style.left=-37;bust.style.top=0;
                    }else{
                        var portrait=Art(summary,portraitKey,110,110);
                        if(hasPortrait&&!namedPortrait){
                            portrait.tooltip="Representative portrait · "+head?["name"];
                            portrait.pickingMode=PickingMode.Position;
                            portrait.scaleMode=ScaleMode.ScaleAndCrop;
                        }
                        portrait.style.marginLeft=10;portrait.style.overflow=Overflow.Hidden;Edge(portrait,Brass,2,60);
                    }
                    var identity=new VisualElement();summary.Add(identity);identity.style.flexGrow=1;
                    string countryName=(string)country["name"];
                    string kind=new[]{"Free City","Commonwealth","Grand Duchy","Electorate","Empire","Union","Republic","Principality","Kingdom"}.FirstOrDefault(x=>countryName.StartsWith(x,StringComparison.Ordinal));
                    identity.style.flexBasis=0;identity.style.minWidth=0;
                    ReportCopy(identity,kind switch{"Free City"=>"Free city: ruled by its council","Grand Duchy"=>"Grand duchy","Union"=>"Federal union",_=>kind??"Head of State"},13).style.color=BarGold;
                    ReportCopy(identity,(string)country["name"],16,true);
                    if(jackson)ReportCopy(identity,"President Andrew Jackson",15,true);
                    ReportCopy(identity,"Ruler’s group   "+head?["name"],14);
                    var rating=new VisualElement();summary.Add(rating);rating.style.width=Length.Percent(42);
                    rating.style.backgroundColor=new Color(.09f,.08f,.065f,.87f);
                    rating.style.paddingLeft=rating.style.paddingRight=6;rating.style.paddingBottom=5;
                    rating.style.marginRight=6;Edge(rating,FineRule,1,2);rating.style.borderTopColor=Color.black;
                    Legitimacy(rating);
                    int previewMask=draft??(int)current["mask"];
                    double power=data["groups"].Where((x,i)=>(previewMask&(1<<i))!=0).Sum(x=>(double)x["clout"]);
                    ReportCopy(rating,$"Government clout   {power:P0}",14,true);
                    SocietyBand(rating,power,BarGold);
                    double inhabitants=Math.Max(1e-8,(double)allegiance["total"]["people"]);
                    foreach(string side in new[]{"rad","loy"}){
                        var total=allegiance["total"][side];
                        var caption=(side=="rad"?"Radicals   ":"Loyalists   ")+ReportHeads(total)+$" · {(double)total/inhabitants:P1}";
                        var link=ReportLink(rating,caption,()=>Navigate("radicals"));
                        link.style.minHeight=22;link.style.fontSize=12;
                        link.style.color=side=="rad"?BarRed:BarGreen;
                        link.tooltip="Open Radicals and Loyalists";
                    }
                    Coalition(cabinet);
                    var opposition=Box(line,"Opposition");
                    var sort=ReportLine(opposition,40);
                    foreach(string option in new[]{"Clout","Mood","Name"}){
                        var button=Link(sort,option,()=>{
                            if(govtSort==option&&govtDescending!=(option!="Name"))govtSort=null;
                            else{govtDescending=govtSort==option?!govtDescending:option!="Name";govtSort=option;}
                            memory.govtSort=govtSort;memory.govtDescending=govtDescending;
                            Draw("government");
                        });
                        if(govtSort==option)button.text+=govtDescending?" ↓":" ↑";button.style.flexGrow=1;
                        ReportTab(button,option==govtSort);
                    }
                    var seats=model["seats"];
                    if(seats?.HasValues==true){
                        ReportStrip(opposition,"Parliament   ·   100 seats shared by clout (illustrative)","ui-ic-capitol");
                        var chamber=new VisualElement();opposition.Add(chamber);
                        chamber.style.height=184;chamber.style.width=360;chamber.style.alignSelf=Align.Center;
                        var dots=new System.Collections.Generic.List<Color>();
                        var legend=ReportLine(opposition);legend.style.flexWrap=Wrap.Wrap;
                        legend.style.justifyContent=Justify.Center;
                        foreach(var faction in seats){
                            var g=groups.First(x=>(string)x["id"]==(string)faction["id"]);
                            var color=GroupColor(g);
                            dots.AddRange(Enumerable.Repeat(color,(int)faction["seats"]));
                            var entry=ReportLine(legend,24);entry.style.marginRight=9;
                            var mark=new VisualElement();entry.Add(mark);mark.style.width=mark.style.height=11;
                            mark.style.backgroundColor=color;Edge(mark,FineRule,1,6);
                            ReportCopy(entry," "+g["name"]+"  "+faction["seats"],12);
                        }
                        chamber.generateVisualContent+=ctx=>{
                            var p=ctx.painter2D;int k=0;
                            var spots=Enumerable.Range(0,5).SelectMany(i=>{
                                int n=new[]{12,16,20,24,28}[i];
                                return Enumerable.Range(0,n).Select(j=>(angle:Mathf.PI*(1f-j/(float)(n-1)),radius:72+25*i));
                            });
                            foreach(var spot in spots.OrderByDescending(s=>s.angle)){
                                var point=new Vector2(180+spot.radius*Mathf.Cos(spot.angle),176-spot.radius*Mathf.Sin(spot.angle));
                                p.fillColor=dots[k++];p.BeginPath();p.Arc(point,7.6f,Angle.Degrees(0),Angle.Degrees(360));p.ClosePath();p.Fill();
                            }
                        };
                    }
                    ReportCopy(opposition,"Opposition groups have no law vote. They can still win elections, join movements and react to laws.").style.marginTop=10;
                    var ordered=groups.AsEnumerable();
                    if(govtSort=="Mood")ordered=groups.OrderBy(g=>(int)g["moodCode"]*(govtDescending?-1:1));
                    if(govtSort=="Name")ordered=govtDescending?groups.OrderByDescending(g=>(string)g["name"]):groups.OrderBy(g=>(string)g["name"]);
                    if(govtSort=="Clout"&&!govtDescending)ordered=groups.OrderBy(g=>(double)g["clout"]);
                    int mask=draft??(int)current["mask"];
                    var marginal=new VisualElement();Restore(marginal,"marginal");
                    foreach(var bloc in ordered.GroupBy(g=>(int)g["bloc"])){
                        bool inside=(mask&bloc.Key)!=0;
                        var target=inside?cabinet:bloc.All(x=>(string)x["role"]=="Marginal")?marginal:opposition;
                        var faction=bloc.First();
                        string party=(string)faction["party"];
                        var strip=ReportLine(target,40);strip.style.backgroundImage=Binding("row");
                        strip.style.justifyContent=Justify.SpaceBetween;strip.style.paddingLeft=9;
                        string report=(int?)model["campaigning"]>0?$"Momentum ×{(double?)faction["momentum"]:F2}":$"{bloc.Sum(x=>(double)x["votes"]):P1} votes";
                        ReportCopy(strip,party==null?"Independent":party+" Party · "+report,14,true);
                        if(draft!=null&&bloc.Any(g=>(string)g["role"]!="Marginal")){
                            bool blocked=(bool)faction["blocked"];
                            Link(strip,blocked?"Insurrection":inside?"Remove →":"← Add",()=>{
                                draft=mask^bloc.Key;Draw("government");
                            }).SetEnabled(!blocked);
                        }
                        foreach(var g in bloc){
                            var entry=ReportLine(target,66);entry.style.backgroundImage=Binding("row");
                            entry.style.backgroundColor=Color.Lerp(new Color32(45,42,37,255),GroupColor(g),.24f);
                            entry.style.unityBackgroundImageTintColor=new Color(1,1,1,.48f);
                            PoliticalArt(entry,"ig-"+g["id"],42).style.marginLeft=7;
                            var labels=new VisualElement();entry.Add(labels);labels.style.flexGrow=1;
                            labels.style.paddingLeft=9;labels.style.minWidth=0;
                            ReportCopy(labels,(string)g["name"],15,true).style.unityTextAlign=TextAnchor.MiddleLeft;
                            ReportCopy(labels,$"{g["mood"]} · Approval {(double)g["approval"]:+0.0;-0.0;0}"+((string)g["role"]=="Marginal"?" · Marginal":"")).style.unityTextAlign=TextAnchor.MiddleLeft;
                            var clout=new VisualElement();entry.Add(clout);clout.style.width=104;
                            ReportCopy(clout,"Clout "+ReportRate(g["clout"]),14,true);
                            SocietyBand(clout,(double)g["clout"]*2,GroupColor(g));
                            string imageKey="pt-"+g["id"];
                            var faceArt=PoliticalArt(entry,paintings?[imageKey]!=null?imageKey:"ig-"+g["id"],54);
                            faceArt.style.marginLeft=faceArt.style.marginRight=7;Edge(faceArt,Brass,1,27);faceArt.style.overflow=Overflow.Hidden;
                            faceArt.scaleMode=ScaleMode.ScaleAndCrop;
                            BarAction(entry,"Inspect "+g["name"],()=>Draw("board",(string)g["id"]));
                        }
                    }
                    if(marginal.childCount>0){
                        Link(opposition,"Marginalized Interest Groups · Cannot back an enactment",()=>{
                            Restore(marginal,"marginal",true);
                        });
                        opposition.Add(marginal);
                    }
                    foreach(bool supported in new[]{true,false}){
                        var list=new VisualElement();Restore(list,supported?"supported":"unsupported");
                        foreach(var law in model["groups"])foreach(var step in law["steps"]){
                            if((bool)step["active"]||(bool?)step["needsTech"]==true)continue;
                            var backing=data["groups"].Where((g,i)=>(mask&(1<<i))!=0&&(double?)step["votes"]?[i]>0);
                            if(backing.Any()!=supported)continue;
                            bool original=step["sides"].Any(s=>(double)s["stance"]>0);
                            string change=original==supported?"":supported?" · Gains support":" · Loses support";
                            Link(list,step["name"]+"   "+string.Join(", ",backing.Select(x=>(string)x["name"]))+change,()=>Draw("laws",(string)law["id"]));
                        }
                        Link(cabinet,(supported?"Laws with government support":"Laws without government support")+" ("+list.childCount+")",()=>{
                            Restore(list,supported?"supported":"unsupported",true);
                        });
                        cabinet.Add(list);
                    }
                }else{
                    var line=ReportLine(body);line.style.alignItems=Align.FlexStart;
                    var list=Box(line,"Interest Groups");list.style.flexGrow=.75f;
                    interestOrder.Strip(list,()=>Draw(key,selected),("name","Group",false),("clout","Clout",true),("moodCode","Mood",true));
                    foreach(var g in interestOrder.Apply(groups, (x,k)=>(string)x[k], (x,k)=>(double?)x[k]??double.NaN))Membership(list,g,true);
                    var group=groups.FirstOrDefault(x=>(string)x["id"]==selected)??groups.First();
                    var info=Box(line,(string)group["name"],"bn-parliament");
                    var portraitRow=ReportLine(info,89);portraitRow.style.justifyContent=Justify.SpaceAround;
                    PoliticalArt(portraitRow,"ig-"+group["id"],66);
                    var standing=new VisualElement();portraitRow.Add(standing);
                    standing.style.flexGrow=1;standing.style.flexBasis=0;standing.style.minWidth=0;
                    ReportCopy(standing,$"{ReportRate(group["clout"])} clout",18,true);
                    if((int?)group["rank"]==2)ReportCopy(standing,"Powerful",15,true).style.color=BarGold;
                    var figure=PoliticalArt(portraitRow,paintings?["pt-"+group["id"]]!=null?"pt-"+group["id"]:"ig-"+group["id"],73);
                    Edge(figure,Brass,1,37);figure.style.overflow=Overflow.Hidden;figure.scaleMode=ScaleMode.ScaleAndCrop;
                    ReportCopy(info,(string)group["story"]??"").style.marginBottom=6;
                    var stances=Box(line,"Stance on the laws");
                    stances.style.flexGrow=1.3f;
                    var jobs=Box(line,"Members by profession");
                    memberOrder.Strip(jobs,()=>Draw(key,selected),("name","Job",false),("lean","Lean",true),("people","People",true));
                    foreach(var job in memberOrder.Apply(group["members"]??new JArray(), (x,k)=>(string)x[k], (x,k)=>(double?)x[k]??double.NaN)){
                        var row=ReportLine(jobs,39);row.style.backgroundImage=Binding("row");
                        Art(row,"pf-"+job["id"],29,29);
                        var jobName=ReportCopy(row,(string)job["name"],13,true);
                        jobName.style.flexGrow=1;jobName.style.flexBasis=0;
                        ReportCopy(row,$"{(double)job["lean"]:0.#}% lean",12);
                        ReportCopy(row,ReportHeads(job["people"]),13,true).style.width=66;
                        row.tooltip="Of "+ReportHeads(allegiance["professions"].First(j=>(string)j["id"]==(string)job["id"])["people"])+" people in this profession";
                    }
                    ReportCopy(jobs,"Estimated members from profession leanings, before political weighting.").style.marginTop=8;
                    int Stance(JToken x)=>(int?)x["stances"]?[(string)group["id"]]??0;
                    var positions=model["groups"].Select(g=>new{
                        law=g,now=g["steps"].First(x=>(bool)x["active"]),best=g["steps"].OrderByDescending(Stance).First()}).ToList();
                    var positionOrder=new ListSort(ReportOrder(panel,"law-positions"));
                    positionOrder.Strip(stances,()=>Draw(key,selected),("law","Law",false),("best","Preferred",false),("stance","Stance",true));
                    stances[stances.childCount-1].style.flexWrap=Wrap.Wrap;
                    foreach(var x in positionOrder.Apply(positions,(p,k)=>(string)(k=="law"?p.law:p.best)["name"],(p,k)=>Stance(p.now))){
                        var row=ReportLine(stances,51);row.style.backgroundImage=Binding("row");
                        Art(row,LawIcon(x.now),35,35);
                        var text=new VisualElement();row.Add(text);text.style.flexGrow=1;text.style.flexBasis=0;
                        ReportCopy(text,x.law["name"]+" · "+x.now["name"],13,true);
                        ReportCopy(text,x.now==x.best?"Favourite in force":"Want "+x.best["name"],12);
                        int stance=Stance(x.now);
                        var mark=ReportCopy(row,stance==0?"·":new string(stance>0?'▲':'▼',Math.Min(2,Math.Abs(stance))),12,true);
                        mark.style.width=38;mark.style.color=stance>0?BarGreen:stance<0?BarRed:MutedInk;
                        BarAction(row,"Review "+x.law["name"],()=>Draw("laws",(string)x.law["id"]));
                    }
                    ReportStrip(info,"Top demands","ui-ic-scales");
                    foreach(var x in positions.Where(x=>Stance(x.now)!=0).OrderByDescending(x=>Math.Abs(Stance(x.now))).Take(3))
                        ReportCopy(info,(x.now==x.best?"▲ In force   ":"▼ Want   ")+x.best["name"]).style.color=x.now==x.best?BarGreen:BarRed;
                    ReportCopy(info,$"{group["role"]} · {group["mood"]} · Approval {(double)group["approval"]:+0.0;-0.0;0}",17,true);
                    ReportCopy(info,(string)group["backers"]??"").style.marginTop=12;
                    ReportStrip(info,"Preferred laws","ui-nav-laws");
                    foreach(var wanted in group["wants"]){
                        var law=model["groups"].FirstOrDefault(x=>x["steps"].Any(st=>(string)st["name"]==(string)wanted));
                        if(law!=null)Link(info,(string)wanted,()=>Draw("laws",(string)law["id"]));
                    }
                    Link(info,"Enact a Law",()=>Draw("laws"));
                }
                Decorate(body);
            }
            if(refreshVisit?.content?.userData is ValueTuple<string,string> priorTab)Draw(priorTab.Item1,priorTab.Item2);
            else if(tab.StartsWith("group:")||tab.StartsWith("group-"))Draw("laws",tab.Substring(6));
            else if(tab.StartsWith("ig:")||tab.StartsWith("ig-"))Draw("board",tab.Substring(3));
            else if(tab.StartsWith("enact-")){
                string lawId=tab.Substring(6);
                var lawGroup=model["groups"].FirstOrDefault(g=>g["steps"].Any(x=>(string)x["id"]==lawId));
                Draw("laws",(string)lawGroup?["id"]);
            }
            else if(tab=="reform")Draw("government","reform");
            else Draw(tab);
        }
        internal static void LawHeading(Label title)
        {
            title.style.unityFontDefinition=FontDefinition.FromFont(displayFace);
            title.style.unityFontStyleAndWeight=FontStyle.Bold;
        }
        internal static void LawCorners(Button button)
        {
            if(!marketChartCorner)marketChartCorner=Resources.Load<Texture2D>("chart-corner");
            if(!marketChartCorner)return;
            for(int i=0;i<4;i++){
                var corner=new VisualElement{pickingMode=PickingMode.Ignore};
                corner.style.position=Position.Absolute;
                corner.style.width=26;corner.style.height=22.5f;
                if((i&1)==0)corner.style.left=0;else corner.style.right=0;
                if(i<2)corner.style.top=0;else corner.style.bottom=0;
                corner.style.scale=new Scale(new Vector3((i&1)==0?1:-1,i<2?1:-1,1));
                corner.style.backgroundImage=marketChartCorner;
                button.Add(corner);
            }
        }
    }

    public static class LawsScreen
    {
        static readonly Color Cream = new Color32(242, 233, 210, 255);
        static readonly Color Gold = new Color32(233, 193, 126, 255);
        static readonly Color Ink = new Color32(21, 34, 44, 255);

        static Label Text(VisualElement parent, string text, int size = 16, bool gold = false)
        {
            var label = new Label(text);
            label.style.color = gold ? Gold : Cream;
            label.style.fontSize = size;
            label.style.marginTop = gold ? 12 : 4;
            label.style.marginBottom = 4;
            label.style.whiteSpace = WhiteSpace.Normal;
            parent.Add(label);
            return label;
        }

        static Button ActionButton(VisualElement parent, string caption, Action click)
        {
            var button = new Button(click) { text = caption };
            button.style.whiteSpace = WhiteSpace.Normal;
            button.style.color = Ink;
            button.style.backgroundColor = (Color)new Color32(235, 230, 215, 255);
            button.style.minHeight = 32;
            button.style.fontSize = 16;
            button.style.marginTop = 6;
            parent.Add(button);
            return button;
        }

        static string Percent(JToken token) => (double?)token is double x ? x.ToString("0.#%") : "—";
        static string Money(JToken token) => (double?)token is double x ? $"£{x:N2}" : "—";

        static void Outlook(VisualElement parent, JToken odds)
        {
            Text(parent, $"Chance of enactment {Percent(odds["win"])}   ·   Expected duration {(double?)odds["weeks"]:N0} weeks");
            Text(parent, $"Checkpoint every {odds["interval"]} paid weeks   ·   Pass {Percent(odds["pass"])}    " +
                $"Advance {Percent(odds["adv"])}    Debate {Percent(odds["debate"])}    Stall {Percent(odds["stall"])}");
            CabinetPositions(parent,odds);
        }

        static void CabinetPositions(VisualElement parent,JToken odds)
        {
            foreach (string key in new[] { "support", "opposition" })
                if (odds[key] is JArray names && names.Count > 0)
                    Text(parent, (key == "support" ? "Cabinet support · " : "Cabinet opposition · ") +
                        string.Join(", ", names.Values<string>()), 15);
        }

        static VisualElement CampaignRow(VisualElement parent)
        {
            var line=new VisualElement();
            parent.Add(line);
            line.style.flexDirection=FlexDirection.Row;
            line.style.alignItems=Align.Center;
            line.style.paddingLeft=line.style.paddingRight=8;
            return line;
        }

        static void CampaignSummary(VisualElement page,JObject view,JObject model,JToken running,JObject campaign,Action back,bool stacked,
            out VisualElement warnings,out VisualElement cancellation,out VisualElement negotiation)
        {
            warnings=cancellation=negotiation=page;
            if(!stacked)CampaignScreen.Edge(page,Gold,1,3);
            page.style.backgroundImage=CampaignScreen.Lacquer(true);
            page.style.unityBackgroundImageTintColor=new Color(.73f,.79f,.83f);
            page.style.paddingLeft=page.style.paddingRight=page.style.paddingBottom=3;
            page.style.flexShrink=0;
            var head=CampaignRow(page);
            head.style.backgroundImage=CampaignScreen.Lacquer(stacked);
            head.style.minHeight=stacked?116:38;
            string seal=running==null?"ui-ic-scales":"law-"+((string)running["id"]).Replace('.','-');
            int diameter=stacked?64:34;
            var mount=head;
            if(stacked){
                mount=new VisualElement{name="law-medallion"};
                head.Add(mount);
                mount.style.width=mount.style.height=91;
                mount.style.flexShrink=0;
                mount.style.alignItems=Align.Center;
                mount.style.justifyContent=Justify.Center;
                var bezel=CampaignScreen.LawArt(mount,"law-enactment-rim-01",91,"ui-politics-brass-bezel");
                bezel.style.position=Position.Absolute;
                bezel.style.left=bezel.style.top=0;
            }
            // Budget campaigns expose the tax key followed by " tax" in LawViews.
            string taxIcon=running==null?(((string)campaign["name"]) switch{
                "head tax"=>"tax-per-capita",
                "land tax"=>"tax-land",
                "duty tax"=>"tax-consumption",
                _=>null
            }):null;
            var emblem=taxIcon==null?CampaignScreen.Art(mount,seal,diameter,diameter):
                CampaignScreen.LawArt(mount,taxIcon,diameter,seal);
            if(emblem.image==null){
                emblem.RemoveFromHierarchy();
                emblem=CampaignScreen.Art(mount,"ui-ic-scales",diameter,diameter);
            }
            Label Caption(VisualElement parent,string value,bool gold=false,int size=14){
                var copy=Text(parent,value,size,gold);
                copy.style.marginTop=copy.style.marginBottom=2;
                return copy;
            }
            var heading=head;
            if(stacked){
                heading=new VisualElement{name="law-campaign-heading"};
                head.Add(heading);
                heading.style.marginLeft=8;
                heading.style.flexGrow=1;
                heading.style.flexBasis=0;
                heading.style.minWidth=0;
            }
            var title=Caption(heading,"Enacting · "+campaign["name"],true,19);
            title.style.unityFontStyleAndWeight=FontStyle.Bold;
            if(!stacked){
                title.style.marginLeft=8;
                title.style.flexGrow=1;
                title.style.flexBasis=0;
            }else title.style.marginTop=title.style.marginBottom=0;
            string balance=$"Legitimacy {(double?)model["legitimacy"]:N0}   ·   Treasury {Money(view["treasury"])}";
            if(stacked){
                title.style.fontSize=21;
                title.style.color=Cream;
                CampaignScreen.LawHeading(title);
                head.style.paddingTop=9;head.style.paddingBottom=3;
            }else{
                Caption(head,balance).style.marginRight=16;
                var previous=ActionButton(head,"Back",back);
                CampaignScreen.Enamel(previous);
                previous.style.width=84;
                previous.style.marginTop=0;
                previous.style.fontSize=14;
            }

            var columns=CampaignRow(page);
            if(stacked){
                columns.style.flexDirection=FlexDirection.Column;
                columns.style.paddingLeft=columns.style.paddingRight=0;
            }
            columns.style.alignItems=Align.Stretch;
            columns.style.paddingTop=columns.style.paddingBottom=4;
            VisualElement Cell(int weight){
                var cell=new VisualElement();
                columns.Add(cell);
                if(!stacked){
                    cell.style.flexBasis=0;
                    cell.style.flexGrow=weight;
                }
                cell.style.minWidth=0;
                cell.style.paddingLeft=cell.style.paddingRight=9;
                cell.style.justifyContent=Justify.Center;
                if(columns.childCount>1){
                    Color rule=new Color32(131,110,72,255);
                    if(stacked){
                        cell.style.borderTopWidth=1;
                        cell.style.borderTopColor=rule;
                    }else{
                        cell.style.borderLeftWidth=1;
                        cell.style.borderLeftColor=rule;
                    }
                }
                return cell;
            }
            var odds=campaign["forecast"];
            string checkpoint=$"Next checkpoint in {campaign["next"]} paid weeks";
            string weekly=$"Enactment {Money(model["cost"])} per week";
            // In the inspector reserve the live controls in reading order before the forecast.
            VisualElement summary=null;
            if(stacked){
                summary=new VisualElement();
                warnings=new VisualElement();
                cancellation=new VisualElement();

                columns.Add(cancellation);
            }
            var progress=Cell(19);
            void Pips(VisualElement host,string caption,int filled,int total,Color tint){
                var line=CampaignRow(host);
                line.style.paddingLeft=line.style.paddingRight=0;
                Caption(line,$"{caption} {filled} of {total}").style.flexGrow=1;
                for(int i=0;i<total;i++){
                    if(caption=="Setbacks"){
                        CampaignScreen.LawArt(line,i<filled?"campaign-setback-filled":"campaign-setback-empty",11).style.marginLeft=4;
                        continue;
                    }
                    var pip=new VisualElement();
                    line.Add(pip);
                    pip.style.width=pip.style.height=11;
                    pip.style.marginLeft=4;
                    pip.style.backgroundColor=i<filled?tint:Ink;
                    CampaignScreen.Edge(pip,Gold,1,6);
                }
            }
            if(stacked&&(int)campaign["phases"]==3){
                int completed=(int)campaign["phase"];
                var stages=CampaignRow(progress);
                stages.style.paddingLeft=stages.style.paddingRight=0;
                stages.style.flexWrap=Wrap.Wrap;
                var count=Caption(stages,$"{completed} of 3 complete",false,13);
                count.name="law-stages-completed";
                count.style.flexGrow=1;
                var names=new[]{"Sponsorship","Study","Voting"};
                for(int i=0;i<names.Length;i++){
                    bool current=i==completed;
                    var stage=Caption(stages,names[i],current,13);
                    stage.name="law-stage-"+i;
                    stage.pickingMode=PickingMode.Ignore;
                    stage.style.paddingLeft=stage.style.paddingRight=6;
                    stage.style.marginLeft=3;
                    stage.style.unityTextAlign=TextAnchor.MiddleCenter;
                    if(current){
                        stage.AddToClassList("law-stage-current");
                        stage.style.backgroundImage=CampaignScreen.Lacquer();
                        stage.style.color=Cream;
                        stage.style.unityFontStyleAndWeight=FontStyle.Bold;
                        stage.style.unityBackgroundImageTintColor=new Color(1.2f,1.35f,1.4f);
                        stage.style.borderBottomWidth=2;
                        stage.style.borderBottomColor=Gold;
                    }
                }
            }else Pips(progress,"Phase",(int)campaign["phase"],(int)campaign["phases"],Gold);
            if(stacked){
                var nextCheck=Caption(heading,checkpoint,true,12);
                nextCheck.style.marginTop=nextCheck.style.marginBottom=0;
                CampaignScreen.LawMark(nextCheck,"campaign-hourglass",13);
            }
            Pips(stacked?heading:progress,"Setbacks",(int)campaign["setbacks"],(int)campaign["limit"],new Color32(205,94,73,255));
            if(stacked){
                negotiation=new VisualElement();
                columns.Add(negotiation);
                var positions=new VisualElement{name="law-campaign-positions"};
                positions.style.marginTop=8;
                columns.Add(positions);
                columns.Add(summary);
                Caption(summary,weekly,true);
                columns.Add(warnings);
            }
            var funding=Cell(17);
            if(!stacked)Caption(funding,weekly,true);
            Caption(funding,"Spent "+Money(campaign["spent"]));
            if(stacked)Caption(funding,balance);
            var schedule=Cell(23);
            if(!stacked)Caption(schedule,checkpoint,true);
            Caption(schedule,$"Every {odds["interval"]} paid weeks · {campaign["checks"]} completed");
            var outlook=Cell(20);
            Caption(outlook,"Chance of enactment "+Percent(odds["win"]),true);
            Caption(outlook,$"Expected duration {(double?)odds["weeks"]:N0} weeks");
            var chances=Cell(21);
            if(stacked){
                outlook.style.backgroundColor=chances.style.backgroundColor=new Color(.025f,.05f,.06f,.58f);
                void Pair(string first,string second,bool gold){
                    var pair=CampaignRow(chances);
                    pair.style.paddingLeft=pair.style.paddingRight=0;
                    foreach(string text in new[]{first,second}){
                        var label=Caption(pair,text,gold);
                        if(text==first&&gold)CampaignScreen.LawMark(label,"campaign-success",14);
                        if(text==second&&!gold)CampaignScreen.LawMark(label,"campaign-stall",14);
                        label.style.flexGrow=1;
                        label.style.flexBasis=0;
                    }
                }
                Pair("Pass "+Percent(odds["pass"]),"Advance "+Percent(odds["adv"]),true);
                Pair("Debate "+Percent(odds["debate"]),"Stall "+Percent(odds["stall"]),false);
            }else{
                Caption(chances,$"Pass {Percent(odds["pass"])}   ·   Advance {Percent(odds["adv"])}",true);
                Caption(chances,$"Debate {Percent(odds["debate"])}   ·   Stall {Percent(odds["stall"])}");
            }
            if(!string.IsNullOrEmpty((string)campaign["last"]))Caption(page,"Last outcome "+campaign["last"]);
            CabinetPositions(page,odds);
        }

        internal static bool CampaignQueued(System.Collections.Generic.IReadOnlyList<JObject> orders,string nation,string group,string step)
        {
            if(orders==null)return false;
            for(int i=orders.Count-1;i>=0;i--){
                var order=orders[i];
                if((string)order["kind"]=="startCampaign"&&(string)order["nation"]==nation&&
                    (string)order["args"]?["lawGroup"]==group&&(string)order["args"]?["step"]==step)return true;
            }
            return false;
        }

        public static void Show(VisualElement root, GameTables tables, JObject view, Action<JObject> issue, Action back,string selected=null,bool campaignOnly=false,
            System.Collections.Generic.IReadOnlyList<JObject> orders=null,bool stackedCampaign=false)
        {
            var page = new VisualElement();
            page.style.backgroundColor = Ink;
            page.style.paddingLeft = 12;
            page.style.paddingRight = 12;
            page.style.paddingBottom = 18;
            root.Add(page);
            VisualElement warningHost=page,cancellationHost=page,negotiationHost=page;
            var activeCampaign=view["laws"]?["campaign"] as JObject;
            JToken runningLaw=null;
            if(activeCampaign!=null && view["laws"]["groups"] is JArray available && available.Count>0)
            {
                runningLaw=available.SelectMany(g=>g["steps"]).FirstOrDefault(s=>(bool?)s["running"]==true);
                CampaignSummary(page,view,(JObject)view["laws"],runningLaw,activeCampaign,back,stackedCampaign,
                    out warningHost,out cancellationHost,out negotiationHost);
            }
            else{
                ActionButton(page, "Back", back);
                Text(page, "Laws and enactment", 28, true);
            }
            if (view["result"]?.Type == JTokenType.String && !string.IsNullOrWhiteSpace((string)view["result"]))
                Text(page, (string)view["result"], 17, true);
            if (!(view["laws"] is JObject model) || !(model["groups"] is JArray groups) || groups.Count == 0)
            {
                Text(page, "No laws are available for this nation.");
                return;
            }
            string nation = (string)view["nation"];
            if(activeCampaign==null)Text(page, $"Legitimacy {(double?)model["legitimacy"]:N0}   ·   Treasury {Money(view["treasury"])}   ·   Enactment {Money(model["cost"])} per week");
            if ((double?)view["treasury"] < (double?)model["cost"])
                Text(warningHost, "The treasury cannot cover the next paid week. Restore funding to keep enactment moving.", 16, true);
            // A campaign accepts one concession across all opponents. Match the
            // command identifiers, since different groups can request the same law.
            System.Collections.Generic.List<(Button button,JObject args)> promises=null;
            VisualElement offerList=null,insetBox=null;
            void UpdateOfferInset(){
                if(offerList==null)return;
                if(insetBox!=null)insetBox.style.paddingBottom=0;
                insetBox=offerList.Query<Button>().Where(b=>b.enabledSelf).First()?.parent;
                if(insetBox!=null)insetBox.style.paddingBottom=10;
            }
            JObject PendingPromise(){
                if(orders!=null)foreach(var order in orders)
                    if((string)order["nation"]==nation && (string)order["kind"]=="concede")return order;
                return null;
            }
            void ShowPromise(JObject order){
                var pending=order["args"];
                foreach(var (button,args) in promises){
                    if(button.parent==null)continue;
                    if((string)args["group"]==(string)pending?["group"] &&
                        (string)args["lawGroup"]==(string)pending?["lawGroup"] &&
                        (string)args["step"]==(string)pending?["step"]){
                        var host=button.parent;
                        host.Clear();
                        Text(host,"Queued for next week · "+button.text,16,true);
                        if(promises.Count>1)
                            Text(host,"Only one concession is allowed per enactment. Other promises are unavailable.",13);
                    }else{
                        button.tooltip="A promise is already queued. Only one concession is allowed per enactment.";
                        button.SetEnabled(false);
                    }
                }
            }
            Button Order(VisualElement target, string caption, string kind, object args)
            {
                var box = new VisualElement();
                target.Add(box);
                var promiseArgs=kind=="concede"?JObject.FromObject(args):null;
                var action=ActionButton(box, caption, () => {
                    if(promiseArgs!=null){
                        var queued=PendingPromise();
                        if(queued==null){
                            var command=new JObject { ["kind"]=kind, ["nation"]=nation, ["args"]=promiseArgs };
                            issue(command);
                            queued=PendingPromise()??command;
                        }
                        ShowPromise(queued);
                        UpdateOfferInset();
                        return;
                    }
                    box.Clear();
                    Text(box, "Queued for next week · " + caption, 16, true);
                    issue(new JObject { ["kind"] = kind, ["nation"] = nation, ["args"] = JObject.FromObject(args) });
                });
                if(promiseArgs!=null){
                    promises??=new System.Collections.Generic.List<(Button,JObject)>();
                    promises.Add((action,promiseArgs));
                }
                if(activeCampaign!=null){
                    CampaignScreen.Enamel(action);
                    action.style.marginTop=0;
                    action.style.fontSize=14;
                    box.style.alignSelf=stackedCampaign?Align.Stretch:Align.Center;
                    action.style.paddingLeft=action.style.paddingRight=16;
                }
                return action;
            }
            if (model["demand"] is JObject demand)
            {
                Text(page, $"Demand from {demand["from"]} · {demand["law"]}", 21, true);
                Text(page, $"Enactment receives +{Percent(demand["bonus"])} success and improves relations by {demand["done"]} on passage.");
                string block = (string)demand["block"];
                if (block == null)
                {
                    if (model["campaign"] is JObject) Text(page, "Accepting cancels the law currently under debate.");
                    Order(page, "Accept and enact", "imposeAnswer", new { choice = "enact" });
                }
                else Text(page, block == "enacting" ? "Already being enacted." :
                    block == "locked" ? "This proposal is still in its cooldown." : "The law’s requirements are unmet.");
                if ((bool)demand["enacted"]) Text(page, "Refusal cancels enactment of the imposed law.");
                Order(page, $"Refuse · Relations {demand["relations"]}, cohesion {demand["cohesion"]}",
                    "imposeAnswer", new { choice = "refuse" });
            }
            if (model["campaign"] is JObject campaign)
            {
                if ((bool)campaign["stalled"]) Text(warningHost, "Enactment halted. The treasury cannot pay.", 16, true);
                if ((bool)campaign["needsMovement"]) Text(warningHost, "Restore legitimacy to 25 or secure an active movement’s support.", 16, true);
                foreach (var mod in campaign["modifiers"])
                    Text(page, $"{mod["name"]} · Success {Percent(mod["success"])} · Speed {Percent(mod["speed"])}");
                var opponents = (JArray)campaign["opponents"];
                if (opponents.Count > 0)
                {
                    var offers=page;
                    if(stackedCampaign){
                        offers=new VisualElement{name="law-negotiation-offers"};
                        offers.style.display=DisplayStyle.None;
                        bool expanded=false,reveal=false;
                        Label arrow=null;
                        var toggle=ActionButton(negotiationHost,"",()=>{
                            expanded=!expanded;
                            reveal=expanded;
                            arrow.text=expanded?"▼":"▶";
                            offers.style.display=expanded?DisplayStyle.Flex:DisplayStyle.None;
                        });
                        toggle.name="law-negotiation-toggle";
                        CampaignScreen.Enamel(toggle);
                        toggle.style.height=toggle.style.minHeight=29;
                        toggle.style.marginTop=3;
                        toggle.style.flexDirection=FlexDirection.Row;
                        toggle.style.justifyContent=Justify.Center;
                        toggle.style.alignItems=Align.Center;
                        toggle.style.paddingTop=toggle.style.paddingBottom=0;
                        Label ToggleLabel(string id,string caption,int size){
                            var label=new Label(caption){name="law-negotiation-"+id,pickingMode=PickingMode.Ignore};
                            label.style.marginLeft=label.style.marginRight=label.style.marginTop=label.style.marginBottom=0;
                            label.style.paddingLeft=label.style.paddingRight=label.style.paddingTop=label.style.paddingBottom=0;
                            label.style.whiteSpace=WhiteSpace.NoWrap;
                            label.style.fontSize=size;
                            label.style.color=Cream;
                            label.style.unityTextAlign=TextAnchor.MiddleCenter;
                            toggle.Add(label);
                            return label;
                        }
                        arrow=ToggleLabel("arrow","▶",11);
                        arrow.style.position=Position.Absolute;
                        arrow.style.left=7;
                        arrow.style.top=arrow.style.bottom=0;
                        CampaignScreen.LawArt(toggle,"tax-negotiate",28,"ui-politics-negotiation").name="law-negotiation-icon";
                        var negotiate=ToggleLabel("title","Negotiate",16);
                        negotiate.style.unityFontStyleAndWeight=FontStyle.Bold;
                        negotiate.style.marginLeft=4;
                        var counter=ToggleLabel("count",opponents.Count.ToString(),11);
                        counter.style.position=Position.Absolute;
                        counter.style.right=counter.style.top=0;
                        counter.style.width=counter.style.height=19;
                        var plate=CampaignScreen.Art(toggle,"action-plates-badge",19,19);
                        plate.style.marginLeft=plate.style.marginRight=plate.style.marginTop=plate.style.marginBottom=0;
                        plate.style.position=Position.Absolute;
                        plate.style.right=plate.style.top=0;
                        counter.BringToFront();
                        negotiationHost.Add(offers);
                        offers.RegisterCallback<GeometryChangedEvent>(evt=>{
                            if(!reveal||evt.newRect.height<=0)return;
                            reveal=false;
                            if(insetBox!=null)insetBox.GetFirstAncestorOfType<ScrollView>()?.ScrollTo(insetBox);
                        });
                    }else Text(page, "Negotiate with opponents", 19, true);
                    Text(offers, $"A concession halves one group’s opposition. Fulfil the promised law within {campaign["promiseWeeks"]} weeks.");
                    Text(offers, $"Patronage removes that group’s opposition. Reform approval changes by {campaign["reform"]} for {campaign["reformWeeks"]} weeks." +
                        ((int)campaign["unrest"] > 0 ? $" Unrest rises by {campaign["unrest"]}." : ""));
                    foreach (var opponent in opponents)
                    {
                        string group = (string)opponent["id"];
                        bool patron = (bool)opponent["patron"];
                        Text(offers, (string)opponent["name"] + (patron ? " · Patronage granted" :
                            (bool)opponent["conceded"] ? " · Concession granted" : ""), 17, true);
                        if (patron) continue;
                        if (!(bool)campaign["conceded"] && tables.Find("laws", (string)opponent["promise"]) is JObject promise)
                            Order(offers, "Promise " + promise["name"], "concede",
                                new { group, lawGroup = (string)promise["group"], step = (string)promise["id"] });
                        Order(offers, "Grant patronage · " + Money(campaign["patronCost"]), "patronage", new { group });
                    }
                    if(promises!=null&&PendingPromise() is JObject queuedPromise)ShowPromise(queuedPromise);
                    // Reveal the whole action box, including clearance below the button.
                    if(stackedCampaign){
                        offerList=offers;
                        UpdateOfferInset();
                    }
                }
                if ((bool)campaign["canCancel"])
                {
                    var footer=CampaignRow(cancellationHost);
                    footer.style.backgroundColor=new Color(0,0,0,.22f);
                    string lockNotice=runningLaw!=null && (int)campaign["checks"]>0 ?
                        $"This proposal will be locked for {campaign["cooldown"]} weeks." : "";
                    var warning=Text(stackedCampaign?warningHost:footer, "Abandoning forfeits money spent." + (lockNotice.Length>0?" "+lockNotice:""));
                    warning.style.fontSize=14;
                    CampaignScreen.LawMark(warning,"campaign-warning",14);
                    if(stackedCampaign){
                        footer.style.paddingLeft=footer.style.paddingRight=0;
                        footer.style.flexDirection=FlexDirection.Column;
                        footer.style.alignItems=Align.Stretch;
                    }else{
                        warning.style.flexBasis=0;
                        warning.style.flexGrow=1;
                    }
                    var abandon=Order(footer, "Abandon enactment", "cancelCampaign", new { });
                    if(stackedCampaign){
                        abandon.style.marginLeft=abandon.style.marginRight=0;
                        abandon.style.minHeight=38;
                        abandon.style.fontSize=17;
                        abandon.style.unityFontStyleAndWeight=FontStyle.Bold;
                        CampaignScreen.Edge(abandon,Gold,1,5);
                        var rim=new VisualElement{pickingMode=PickingMode.Ignore};
                        rim.style.position=Position.Absolute;
                        rim.style.left=rim.style.right=rim.style.top=rim.style.bottom=2;
                        CampaignScreen.Edge(rim,new Color(.84f,.79f,.59f,.45f),1,3);
                        abandon.Add(rim);
                        CampaignScreen.LawCorners(abandon);
                    }
                    abandon.tooltip=$"Cease Enacting {campaign["name"]}\nAll progress and money spent will be lost." +
                        (lockNotice.Length>0?"\n"+lockNotice:"");
                }
                else Text(cancellationHost, "A foreign demand prevents cancellation.", 16, true);
            }

            if(campaignOnly)return;
            Text(page, "Law groups", 23, true);
            var details = new VisualElement();
            var choices = groups.Select(g => $"{g["name"]} · {g["current"]}").ToList();
            var picker = new DropdownField(choices,Math.Max(0,groups.ToList().FindIndex(x=>(string)x["id"]==selected)));
            picker.style.height = 36;
            picker.style.fontSize = 16;
            picker.style.color = Ink;
            page.Add(picker);
            page.Add(details);
            void Draw(int index)
            {
                if (index < 0 || index >= groups.Count) return;
                var group = groups[index];
                details.Clear();
                foreach (var step in group["steps"])
                {
                    bool active = (bool)step["active"], running = (bool)step["running"];
                    Text(details, step["name"] + (active ? " · In force" : running ? " · In debate" : ""), 20, true);
                    var row = tables.Find("laws", (string)step["id"]);
                    if(step["effects"] is JArray effects){
                        foreach(var effect in effects)
                            Text(details,effect[0]+" · "+effect[1]+((string)effect.ElementAtOrDefault(2)=="soon"?" · Not yet in the game":""),15);
                    }else if(row?["effects"]?.Type==JTokenType.String)Text(details,(string)row["effects"]);
                    string needs = (string)row?["needsText"];
                    if (!string.IsNullOrEmpty(needs) && needs != "start") Text(details, "Requirements · " + needs, 15);
                    if (active || running) continue;
                    var blocked = (JArray)step["blocked"];
                    if (blocked.Count > 0)
                    {
                        Text(details, string.Join(" ", blocked.Values<string>()), 16, true);
                        continue;
                    }
                    Outlook(details, step["forecast"]);
                    string groupId=(string)group["id"],stepId=(string)step["id"];
                    bool Queued()=>CampaignQueued(orders,nation,groupId,stepId);
                    Button enact=null;
                    void MarkQueued(){
                        enact.text="Queued";
                        enact.SetEnabled(false);
                    }
                    enact=ActionButton(details,"Start enacting "+step["name"],()=>{
                        if(!Queued())issue(new JObject { ["kind"]="startCampaign",["nation"]=nation,
                            ["args"]=new JObject { ["lawGroup"]=groupId,["step"]=stepId } });
                        MarkQueued();
                    });
                    if(Queued())MarkQueued();
                }
            }
            picker.RegisterValueChangedCallback(_ => Draw(picker.index));
            Draw(Math.Max(0,groups.ToList().FindIndex(x=>(string)x["id"]==selected)));
            ActionButton(page, "Back", back);
        }
    }
}
