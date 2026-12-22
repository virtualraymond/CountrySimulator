using System;
using System.Linq;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        Button OutlineHeader(VisualElement parent,string title,string art,Action act,string value="")
        {
            var b=new Button(act);
            parent.Add(b);
            Enamel(b);
            b.style.flexDirection=FlexDirection.Row;
            b.style.alignItems=Align.Center;
            b.style.justifyContent=Justify.FlexStart;
            b.style.marginLeft=b.style.marginRight=b.style.marginTop=b.style.marginBottom=0;
            b.style.flexShrink=0;
            b.style.height=23;
            b.style.backgroundImage=Binding("row");
            Edge(b,Color.clear,0,1);
            b.style.borderTopWidth=.8f;b.style.borderTopColor=FineRule;
            b.style.borderBottomWidth=1;b.style.borderBottomColor=Color.black;
            b.style.marginTop=1;
            b.style.paddingLeft=7;
            b.style.paddingTop=b.style.paddingBottom=0;
            Art(b,art,18,18);
            var label=Inscription(b,title,13,true);
            // Ellipsis clips both axes. Give bold capitals and descenders the full row height.
            label.style.alignSelf=Align.Stretch;
            label.style.paddingTop=label.style.paddingBottom=0;
            label.style.flexGrow=1;
            label.style.minWidth=0;
            label.style.whiteSpace=WhiteSpace.NoWrap;
            label.style.overflow=Overflow.Hidden;
            label.style.textOverflow=TextOverflow.Ellipsis;
            if(value.Length>0)Inscription(b,value,13).style.color=Brass;
            return b;
        }
        // Plate only direct actions. Fold headings keep their dark strip and chevron.
        static void OutlineActionPlate(Button button)
        {
            var plate=Painting("hud-outliner-row",true);
            if(plate==null)return;
            var style=button.style;
            style.backgroundImage=plate;
            // Preserve the rounded steel and brass rails on both 23 and 28 unit rows.
            int corner=Mathf.RoundToInt(plate.height*.24f);
            style.unitySliceLeft=style.unitySliceRight=corner;
            style.unitySliceTop=style.unitySliceBottom=corner;
            style.unitySliceScale=18f/plate.height;
            style.borderTopColor=style.borderBottomColor=Color.clear;
        }
        Color GroupInk(JToken row)
        {
            var hex=(string)setup.Tables.Find("interest_groups",(string)row["id"])?["colour"];
            return !string.IsNullOrEmpty(hex)&&ColorUtility.TryParseHtmlString(hex,out var ink)?ink:BarGold;
        }

        static string OutlinePercent(double ratio,bool signed=false)
        {
            double percent=Math.Abs(ratio)*100;
            if(percent<.05)return "0%";
            return (ratio<0?"−":signed?"+":"")+percent.ToString(percent<10?"0.0":"0")+"%";
        }

        // Exercise the live UI Toolkit controls without changing time, orders or watches.
        async Task CheckHudInteractions(Func<Button,Task> activate,Func<string,Task> pass,Func<string,Task> destination)
        {
            void Check(bool ok,string reason)
            {
                if(!ok)throw new InvalidOperationException("HUD · "+reason);
            }
            Button Find(string text)=>outline.Query<Button>().ToList().FirstOrDefault(b=>
                b.text==text || b.Query<Label>().ToList().Any(l=>l.text==text));
            var watches=PlayerPrefs.GetString(WatchKey,"[]");
            var day=session.DisplayDay;
            Check(barDay.text.EndsWith($"Day {day.DayOfWeek+1}/7")&&barRun.text=="(Paused)","Wrong calendar or pause state");
            Check(barWheel.worldBound.width>0 && dayIcon.image!=null,"Clock dial or day icon absent");
            await pass("hud-clock");
            foreach(var pair in new[]{("market","Markets"),("goods","Goods"),("interests","Interest Groups")})
            {
                string pref="ledger.outliner.fold."+pair.Item1;
                bool saved=PlayerPrefs.HasKey(pref);
                int initial=PlayerPrefs.GetInt(pref);
                int rows=outline.childCount;
                try
                {
                    await activate(Find(pair.Item2));
                    Check((initial==0?outline.childCount<rows:outline.childCount>rows),"Fold failed · "+pair.Item2);
                    Check(Find(pair.Item2).tooltip==(initial==0?"Expand ":"Collapse ")+pair.Item2,"Fold cue · "+pair.Item2);
                    await pass("hud-toggle-"+pair.Item1);
                    await activate(Find(pair.Item2));
                    Check(outline.childCount==rows&&PlayerPrefs.GetInt(pref)==initial,"Restore failed · "+pair.Item2);
                }
                finally
                {
                    bool changed=PlayerPrefs.GetInt(pref)!=initial;
                    if(saved)PlayerPrefs.SetInt(pref,initial);else PlayerPrefs.DeleteKey(pref);
                    if(changed)RedrawOutline();
                }
            }
            bool initialMenu=addingWatch;
            try
            {
                if(initialMenu)await activate(Find("+ Pin to Outliner"));
                await activate(Find("+ Pin to Outliner"));
                Check(addingWatch&&Find("Treasury")!=null&&Find("Credit confidence")!=null,"Pin options missing");
                await pass("hud-watch-options");
                await activate(Find("+ Pin to Outliner"));
                Check(!addingWatch,"Pin options did not close");
            }
            finally
            {
                if(addingWatch!=initialMenu){addingWatch=initialMenu;RedrawOutline();await Task.Yield();}
            }
            await activate(Find("Outliner"));
            await destination("watch");
            Check(!page.Query<Button>().ToList().Any(b=>b.text=="Explain the weekly balance"),"Removed balance link still visible");
            Check(PlayerPrefs.GetString(WatchKey,"[]")==watches&&session.DisplayDay.Index==day.Index,"Watch or day changed");
        }

        string editingPrice;
        readonly ListSort.State outlinePrices=new ListSort.State(), outlineGroups=new ListSort.State(), outlineMetrics=new ListSort.State();
        double draftLimit;
        bool draftAbove;
        CampaignSession pauseSession;
        int pauseWeek;
        bool? pendingPause;

        async Task CheckHudOutlinerReview(string path)
        {
            RequirePausedUsa();
            if(Screen.width!=3840 || Screen.height!=2160 || busy)
                throw new InvalidOperationException("Outliner review requires an idle 3840 x 2160 player");
            var campaign=session;
            var orders=session.OrderVersion;
            var week=session.Clock.Next.Week;
            var watches=Pins.DeepClone();
            void Verify(string route)
            {
                RequirePausedUsa();
                if(session!=campaign || session.OrderVersion!=orders || session.Clock.Next.Week!=week ||
                    busy || openPanel!=route || !JToken.DeepEquals(watches,Pins))
                    throw new InvalidOperationException($"Outliner review expected {route}, found {openPanel}, or campaign changed");
            }
            async Task Shot(string route,string name)
            {
                double until=Time.realtimeSinceStartupAsDouble+30;
                do { await Awaitable.NextFrameAsync(); }
                while((busy || openPanel!=route) && Time.realtimeSinceStartupAsDouble<until);
                await Awaitable.EndOfFrameAsync();
                Verify(route);
                await CaptureInterface(System.IO.Path.Combine(System.IO.Path.GetDirectoryName(path),"hud-outliner-"+name+".png"));
                Verify(route);
            }
            async Task<VisualElement> Hit(VisualElement target)
            {
                if(target==null || !target.enabledInHierarchy)throw new InvalidOperationException("Missing outliner review target");
                if(outline.Contains(target))((ScrollView)outline).ScrollTo(target);
                await Awaitable.NextFrameAsync();
                await Awaitable.EndOfFrameAsync();
                var hit=page.panel.Pick(target.worldBound.center);
                if(hit==null || hit!=target && !target.Contains(hit))
                    throw new InvalidOperationException("Blocked outliner target "+target.tooltip);
                return hit;
            }
            async Task Press(VisualElement target)
            {
                var hit=await Hit(target);
                if(target is Button button){ClickControl(button,hit);return;}
                using var click=ClickEvent.GetPooled(new Event{type=EventType.MouseUp,button=0,clickCount=1,
                    mousePosition=target.worldBound.center});
                click.target=hit;
                hit.SendEvent(click);
            }
            async Task VisitReport(VisualElement target,string route)
            {
                await Press(target);
                await Shot(route,route);
                await Press(actions.Query<Button>().ToList().FirstOrDefault(b=>b.tooltip=="Back" && b.enabledInHierarchy));
                await Shot("desk",route+"-return");
            }
            Button Toggle(string action,string title="Markets")=>outline.Query<Button>().ToList().FirstOrDefault(b=>b.tooltip==action+" "+title);
            string marketTitle=(string)setup.Tables["nations"][nation]["name"]+" Market";
            VisualElement Market()=>outline.Query<VisualElement>().ToList().FirstOrDefault(e=>e.tooltip==marketTitle);
            const string pref="ledger.outliner.fold.market";
            bool existed=PlayerPrefs.HasKey(pref);
            int original=PlayerPrefs.GetInt(pref);
            const string journalPref="ledger.outliner.fold.journal";
            bool journalSaved=PlayerPrefs.HasKey(journalPref);
            int journalInitial=PlayerPrefs.GetInt(journalPref);
            Button EventsRow()=>outline.Q<Button>("journal-events");
            if(openPanel!="desk")Desk();
            await Shot("desk","start");
            try
            {
                if(journalInitial!=0)
                {
                    await Press(Toggle("Expand","Journal"));
                    await Awaitable.NextFrameAsync();
                }
                await Press(Toggle("Collapse","Journal"));
                await Shot("desk","journal-folded");
                if(EventsRow()!=null || Toggle("Expand","Journal")==null)
                    throw new InvalidOperationException("Journal did not fold");
                await Press(Toggle("Expand","Journal"));
                await Shot("desk","journal-expanded");
                var journal=Toggle("Collapse","Journal");
                var events=EventsRow();
                var count=(session.View["eventStatus"] as JObject)?["pending"];
                string expected=count?.Type==JTokenType.Integer?$"{count} pending":"—";
                if(journal==null || events==null ||
                    !journal.Query<Label>().ToList().Any(l=>l.text==expected && l.worldBound.width>0) ||
                    !events.Query<Label>().ToList().Any(l=>l.text=="Events") ||
                    events.worldBound.Overlaps(journal.worldBound) || Mathf.Abs(events.layout.height-28)>1)
                    throw new InvalidOperationException("Journal count, Events row or spacing incorrect");
                if(original!=0)
                {
                    await Press(Toggle("Expand"));
                    await Awaitable.NextFrameAsync();
                }
                await Press(Toggle("Collapse"));
                await Shot("desk","collapsed");
                if(Market()!=null || Toggle("Expand")==null)throw new InvalidOperationException("Market did not fold");
                await Press(Toggle("Expand"));
                await Shot("desk","expanded");
                if(Market()==null || Toggle("Collapse")==null)throw new InvalidOperationException("Market did not expand");
                var hit=await Hit(Market());
                using(var move=PointerMoveEvent.GetPooled()){move.target=hit;hit.SendEvent(move);}
                await Shot("desk","market-hint");
                var hint=page.Q("native-hint");
                if(hint==null || !hint.visible || !(hint.worldBound.width>0) ||
                    !hint.Query<Label>().ToList().Any(l=>l.text==marketTitle))
                    throw new InvalidOperationException("Missing market outliner tooltip");
                // Allow the same eight-unit gap and four-unit frame inset as native hints.
                if(actions.WorldToLocal(outline.worldBound.min).x>=hint.layout.width+12 &&
                    hint.worldBound.Overlaps(outline.worldBound))
                    throw new InvalidOperationException("Market tooltip covers the outliner despite room on the left");
                await VisitReport(Market(),"markets");
                await VisitReport(EventsRow(),"events");
                await VisitReport(outline.Q("construction-queue-row"),"construction");
            }
            finally
            {
                if(existed)PlayerPrefs.SetInt(pref,original);
                else PlayerPrefs.DeleteKey(pref);
                if(journalSaved)PlayerPrefs.SetInt(journalPref,journalInitial);
                else PlayerPrefs.DeleteKey(journalPref);
                if(outline?.panel!=null)RedrawOutline();
            }
            Verify("desk");
            Debug.Log("Paused HUD outliner review passed");
        }

        void RedrawOutline()
        {
            lastOutline=null;
            UpdateOutline();
        }

        void UpdateOutline()
        {
            if(outline==null || outline.panel==null || lastOutline==session.View)return;
            // A weekly refresh must not detach the click target between press and release.
            if(outline.panel.GetCapturingElement(PointerId.mousePointerId) is VisualElement held &&
                held.name=="construction-queue-row" && outline.Contains(held))return;
            if(lastOutline!=null && editingPrice!=null &&
                outline.panel.visualTree.Q(className:"unity-base-dropdown")!=null)return;
            if(lastOutline!=null && outline.panel.focusController.focusedElement is VisualElement focus && outline.Contains(focus)
                && (focus is TextField || focus is DoubleField || focus.GetFirstAncestorOfType<TextField>()!=null || focus.GetFirstAncestorOfType<DoubleField>()!=null))
            {
                focus.RegisterCallbackOnce<FocusOutEvent>(_=>outline.schedule.Execute(UpdateOutline));
                return;
            }
            var v=lastOutline=session.View;
            var data=v["outliner"];
            if(data==null)return;
            outline.Clear();
            outline.style.backgroundImage=Binding("inset");
            Button Header(string title,string art,Action act,string value="")=>OutlineHeader(outline,title,art,act,value);
            bool Expanded(string key,string title,string art,int? count,string suffix="")
            {
                string pref="ledger.outliner.fold."+key;
                bool open=PlayerPrefs.GetInt(pref)==0;
                var b=Header(title,art,()=>{
                    PlayerPrefs.SetInt(pref,open?1:0);
                    RedrawOutline();
                },count.HasValue?count.Value.ToString()+suffix:"—");
                var arrow=Art(b,"action-status-expand",13,13);
                arrow.style.marginRight=2;
                if(open)arrow.style.rotate=new Rotate(Angle.Degrees(90));
                b.Insert(0,arrow);
                b.tooltip=(open?"Collapse ":"Expand ")+title;
                return open;
            }
            OutlineConstruction(data);
            // ProgressViews publishes the waiting count and the nearest remaining
            // week. Keep the shortcut present and the same height even at zero.
            var status=v["eventStatus"] as JObject;
            int? waiting=(int?)status?["pending"];
            if(Expanded("journal","Journal","hud-journal",waiting," pending"))
            {
                int? due=(int?)status?["due"];
                string detail=waiting switch
                {
                    null=>"Decisions and outcomes",
                    0=>"Decisions and notices",
                    _=>due switch
                    {
                        null=>"Decisions pending",
                        0=>"Due this week",
                        1=>"Due next week",
                        _=>$"Due in {due} weeks"
                    }
                };
                var events=Header("Events","ui-ic-cards",()=>Open("events"));
                events.name="journal-events";
                events.style.height=28;
                events.style.paddingLeft=16;
                OutlineActionPlate(events);
                var deadline=Inscription(events,detail,12);
                deadline.style.width=148;
                deadline.style.flexShrink=0;
                deadline.style.unityTextAlign=TextAnchor.MiddleRight;
                deadline.style.whiteSpace=WhiteSpace.NoWrap;
                deadline.style.overflow=Overflow.Hidden;
                deadline.style.textOverflow=TextOverflow.Ellipsis;
                deadline.style.color=waiting>0 && due==0?BarGold:BarIvory;
            }
            WatchDetails(outline,v,true);
            var goods=data["goods"].Where(g=>(double?)g["base"]>0 && (double?)g["price"]!=null).ToList();
            double Delta(JToken g)=>(double)g["price"]/(double)g["base"]-1;
            if(Expanded("market","Markets","hud-market",1))
            {
                var market=new VisualElement();
                market.style.backgroundImage=Lacquer();market.style.flexShrink=0;
                outline.Add(market);
                var name=Band(market,25);
                NationBanner(name,nation,27,18);
                var title=(string)setup.Tables["nations"][nation]["name"]+" Market";
                OutlineName(name,title,true);
                BarAction(name,title,()=>Go("markets"));
                foreach(int direction in new[]{1,-1})
                {
                    var movers=goods.Where(g=>Delta(g)*direction>.005).OrderByDescending(g=>direction*Delta(g)).Take(4).ToList();
                    if(movers.Count==0)continue;
                    var row=Band(market,23);
                    foreach(var item in movers)
                    {
                        string id=(string)item["id"];
                        var cell=Band(row,23);cell.style.width=Length.Percent(25);
                        Art(cell,"g-"+id,19,19);
                        BarText(cell,OutlinePercent(Delta(item),true),11,direction>0?(Color)new Color32(255,171,98,255):BarBlue);
                        ContextLink(cell,"good",id,(string)v["watch"]?["stateId"]);
                        BarAction(cell,$"{item["name"]} · {Delta(item):+0.0%;-0.0%;0%} against base price",()=>Navigate("good",id));
                    }
                }
                if(market.childCount==1)Inscription(market,goods.Count==0?"No market yet.":"Every price sits near its base.",12);
            }
            var pins=Pins;
            var watched=pins.OfType<JObject>().Where(x=>(string)x["route"]=="good").ToList();
            if(Expanded("goods","Goods","ui-ic-crate",watched.Count))
            {
                if(watched.Count==0)
                {
                    var help=Inscription(outline,"Pin a good to follow its price here.",12);
                    help.style.marginTop=help.style.marginBottom=7;help.style.color=Brass;
                }
                var prices=new SortRows<JObject>((p,k)=>(string)p[k],(p,k)=>k=="limit"?(double?)p[k]??double.NaN:WatchValue(v,p)??double.NaN,outlinePrices);
                if(watched.Count>1)prices.Strip(outline,("label","Good",false),("price","Price",true),("limit","Alert",true));
                foreach(var pin in watched){
                    var host=outline.contentContainer;
                    int index=host.childCount;
                    OutlineGood(pins,pin,goods.FirstOrDefault(g=>(string)g["id"]==(string)pin["id"]));
                    prices.Add(pin,host[index],host.childCount>index+1?host[index+1]:null);
                }
                prices.Restore();
            }
            WatchDetails(outline,v,false);
            var groups=data["groups"].Where(x=>(double?)x["clout"]>0).OrderByDescending(x=>(double)x["clout"]).ToList();
            if(Expanded("interests","Interest Groups","ui-nav-laws",groups.Count))
            {
                if(groups.Count==0)Inscription(outline,"No interest groups yet.",12);
                var interests=new SortRows<JToken>((g,k)=>(string)g[k],(g,k)=>(double)g[k],outlineGroups);
                if(groups.Count>1)interests.Strip(outline,("name","Group",false),("mood","Mood",false),("clout","Clout",true));
                foreach(var g in groups)
                {
                    var row=Band(outline,25);
                    interests.Add(g,row);
                    row.style.borderBottomWidth=1;row.style.borderBottomColor=(Color)new Color32(111,102,88,100);
                    row.style.borderLeftWidth=2.5f;row.style.borderLeftColor=GroupInk(g);
                    row.style.paddingLeft=2;row.style.paddingRight=4;
                    Art(row,"ig-"+g["id"],19,19);
                    OutlineName(row,(string)g["name"]);
                    bool ruling=(string)g["role"]=="Ruling";
                    if(ruling)Art(row,"ui-ic-crown",13,13);
                    string state=(string)g["mood"];
                    var mood=Inscription(row,state,11);
                    mood.style.color=state=="Angry"||state=="Unhappy"?BarRed:state=="Happy"||state=="Loyal"?BarGreen:BarIvory;
                    mood.style.backgroundColor=(Color)new Color32(27,26,24,178);
                    var share=BarText(row,OutlinePercent((double)g["clout"]),12,BarIvory);
                    share.style.width=39;share.style.unityTextAlign=TextAnchor.MiddleRight;
                    BarAction(row,$"{g["name"]} · {g["clout"]:P1} clout · {state}"+(ruling?" · In government":""),()=>Navigate("interests"));
                }
                interests.Restore();
            }
            OutlineActionPlate(Header("National accounts","hud-gdp",()=>Open("history")));
            OutlineActionPlate(Header("Debt and credit","hud-treasury",()=>Open("debt")));
            Decorate(outline);
        }

        static void OutlineName(VisualElement row,string name,bool bold=false)
        {
            var label=Inscription(row,name,12,bold);
            label.style.flexGrow=1;label.style.minWidth=0;
            label.style.whiteSpace=WhiteSpace.NoWrap;label.style.overflow=Overflow.Hidden;
            label.style.textOverflow=TextOverflow.Ellipsis;
        }

        void OutlineGood(JArray pins,JObject pin,JToken item)
        {
            string id=(string)pin["id"],name=(string)pin["label"];
            string state=(string)pin["state"],key=state+"|"+id;
            if(state!=null)name+=" · "+((string)setup.Tables.Find("states",state)?["name"]??state);
            var row=Band(outline,40);
            var line=BarBox(row,0,40,false);line.style.flexGrow=1;line.style.minWidth=0;
            var head=Band(line,20);head.style.width=Length.Percent(100);
            Art(head,"g-"+id,20,20); OutlineName(head,name,true);
            double? limit=(double?)pin["limit"],price=WatchValue(session.View,pin);
            bool above=(bool?)pin["above"]==true;
            string tip=name;
            if(price.HasValue && item!=null)
            {
                double vs=price.Value/(double)item["base"]-1;
                double supply=(double)item["supply"],demand=(double)item["demand"];
                var bottom=Band(line,19);bottom.style.width=Length.Percent(100);
                var quote=Inscription(bottom,MarketMoney(price.Value),12,true);
                string place=state??(string)session.View["watch"]?["stateId"];
                if(place!=null)SetContextKey(quote,"price:"+place+":"+id);
                BarText(bottom,OutlinePercent(vs,true),11,vs>.005?(Color)new Color32(255,171,98,255):vs<-.005?BarBlue:BarIvory);
                Indicator(bottom,44,(supply-demand)/Math.Max(1e-9,Math.Max(supply,demand)),supply>=demand?BarGreen:BarRed,8);
                tip+=$" · £{price:N2} · {vs:+0.0%;-0.0%;0%} against base\nSupply {supply:N2} · Demand {demand:N2}";
            }
            else Inscription(line,"No price yet",11);
            ContextLink(line,"good",id,state??(string)session.View["watch"]?["stateId"]);
            BarAction(line,tip,()=>Navigate("good",id));
            bool hit=limit.HasValue && (above?price>limit:price<limit);
            if(hit)row.style.backgroundColor=(Color)new Color32(93,46,41,220);
            var bell=BarBox(row,24,24);
            Art(bell,"ui-ic-alert",18,18);
            if(limit.HasValue)Edge(bell,hit?BarRed:BarGold,1,4);
            BarAction(bell,limit.HasValue?$"{(hit?"Alert":"Watching")} {(above?"above":"below")} £{limit:N2} · Edit":"Set price alert",()=>{
                editingPrice=editingPrice==key?null:key;
                draftLimit=limit??price??0;
                draftAbove=above;
                RedrawOutline();
            });
            var unpin=BarBox(row,22,24);Art(unpin,"ui-ic-pin",18,18);
            BarAction(unpin,"Unpin "+name,()=>{if(editingPrice==key)editingPrice=null;pin.Remove();StorePins(pins);RedrawOutline();});
            if(editingPrice!=key)return;
            var form=Band(outline,29);
            var op=new DropdownField(new System.Collections.Generic.List<string>{"Above £","Below £"},draftAbove?0:1);
            var field=new DoubleField{value=draftLimit};
            op.RegisterValueChangedCallback(_=>draftAbove=op.index==0);
            field.RegisterValueChangedCallback(e=>draftLimit=e.newValue);
            op.style.width=field.style.width=107;
            op.style.fontSize=field.style.fontSize=12;
            form.Add(op);form.Add(field);
            var actions=Band(outline,28);
            void Save(){StorePins(pins);editingPrice=null;RedrawOutline();}
            var set=new Button(()=>{
                if(!(field.value>=0)||double.IsInfinity(field.value)){Edge(field,BarRed);return;}
                pin["limit"]=field.value;pin["above"]=op.index==0;Save();
            }){text="Set alert"};
            var clear=new Button(()=>{pin.Remove("limit");Save();}){text="Clear"};
            foreach(var button in new[]{set,clear}){actions.Add(button);Enamel(button);button.style.width=102;button.style.height=25;}
            clear.SetEnabled(limit.HasValue);
        }

        void OutlineConstruction(JToken data)
        {
            if(pauseSession!=session||pauseWeek!=session.DisplayDay.Week)
            {
                pendingPause=null;pauseSession=session;pauseWeek=session.DisplayDay.Week;
            }
            bool manual=(bool)data["paused"],paused=pendingPause??manual,held=(bool?)data["cashHold"]==true;
            var toggle=OutlineHeader(outline,(paused?"Resume":"Pause")+" government construction",paused?"hud-play":"hud-pause",()=>{
                if(session.Ended)return;
                try
                {
                    var command=JObject.FromObject(new {kind="set_works_pause",nation,args=new{paused=!paused}});
                    // Research does not consume construction policy. Other reports may.
                    IssueLocal(command,"research",current:true);
                    pendingPause=!paused;
                    pending="Construction order queued.";
                    lastOutline=null;
                    Refresh();
                }
                catch(Exception e){feedback.text=e.Message;}
            });
            OutlineActionPlate(toggle);
            toggle.Q<Label>().style.fontSize=12;
            toggle.tooltip=paused?"Resume government starts and payments next week. Payments need positive treasury cash.":
                "Stop government starts and payments next week. Progress is kept and private construction continues.";
            toggle.SetEnabled(!session.Ended);
            if(paused!=manual||held)
                Inscription(outline,paused!=manual?(paused?"Pauses next week":held?"Manual pause ends · Awaiting funds":"Resumes next week"):
                    "Awaiting funds · Resumes when cash returns",11).style.color=BarGold;
            foreach(bool government in new[]{true,false})
            {
                var sites=data["projects"].Where(x=>(bool)x["public"]==government).ToList();
                if(!government)sites=sites.OrderByDescending(x=>(double?)x["work"]??0).ToList();
                int active=sites.Count;
                if(government)
                {
                    sites.AddRange(data["waiting"].Children());
                    if(pickerSession==session && pickerWeek==pauseWeek)
                        foreach(var order in submittedLevels)
                            sites.Add(new JObject{["state"]=order.Key.state,["type"]=order.Key.type,["size"]=order.Value,["queued"]=true,["sent"]=true});
                }
                var row=Band(outline,33);
                row.style.backgroundImage=Lacquer();
                var badge=BarBox(row,42,31);
                badge.style.backgroundColor=new Color(0,0,0,.22f);
                bool stopped=government&&(paused||held);
                Art(badge,government?(stopped?"hud-pause":"hud-government"):"hud-budget",17,17);
                BarText(badge,active.ToString(),12,BarIvory);
                if(sites.Count==0)Inscription(row,government?"No government projects":"No private projects",11);
                foreach(var site in sites.Take(7))
                {
                    var cell=BarBox(row,23,27);
                    var tile=Art(cell,BuildingPaintingKey((string)site["type"]),22,22);
                    if(tile.image==null) tile.image=Painting("hud-construction-crane");
                    bool queued=(bool?)site["queued"]==true;
                    string Name(string table,string id)=>(string)setup.Tables.Find(table,id)?["name"]??id;
                    string title=$"{Name("buildings",(string)site["type"])} · {Name("states",(string)site["state"])} × {site["size"]}";
                    if(queued)
                    {
                        tile.style.opacity=.52f;
                        cell.tooltip=title+((bool?)site["sent"]==true?" · Just ordered":" · Waiting for the construction budget");
                        Edge(tile,BarGold,1);
                        continue;
                    }
                    var shorts=site["shortages"].Select(x=>Name("goods",(string)x)).ToList();
                    bool stalled=(bool?)site["stalled"]==true||shorts.Count>0;
                    float work=Mathf.Clamp01((float?)site["work"]??0);
                    cell.tooltip=$"{title} · {work:P0} built"+(stalled?" · Stalled"+(shorts.Count>0?" · Waiting for "+string.Join(", ",shorts):""):
                        (double?)site["weeksLeft"]!=null?$" · About {site["weeksLeft"]} weeks left":"");
                    var track=BarBox(cell,22,4);BarPlace(track,0,23);
                    track.style.backgroundColor=Color.black;
                    BarBox(track,0,4).style.width=Length.Percent(work*100);
                    track[0].style.backgroundColor=stalled?BarGold:BarGreen;
                    Edge(tile,stalled?BarGold:Brass,stalled?1.5f:.6f);
                    if(stalled)BarPlace(BarText(cell,"!",12,BarGold),13,0);
                }
                int more=Math.Max(0,sites.Count-7);
                if(more>0)BarText(row,"+"+more,11,BarGold);
                row.name="construction-queue-row";
                row.RegisterCallback<PointerDownEvent>(e=>{
                    if(e.button==0 && e.pointerId==PointerId.mousePointerId)row.CapturePointer(e.pointerId);
                });
                row.RegisterCallback<PointerUpEvent>(e=>{
                    if(e.button==0 && row.HasPointerCapture(e.pointerId))row.ReleasePointer(e.pointerId);
                });
                row.RegisterCallback<PointerCancelEvent>(e=>row.ReleasePointer(e.pointerId));
                row.RegisterCallback<PointerCaptureOutEvent>(_=>row.schedule.Execute(UpdateOutline));
                BarAction(row,(government?$"Government construction · {active} under way · {sites.Count-active} queued"+(stopped?" · Paused":""):
                    $"Private construction · {active} under way")+" · Open queue",()=>Open("construction"));
            }
        }
    }
}
