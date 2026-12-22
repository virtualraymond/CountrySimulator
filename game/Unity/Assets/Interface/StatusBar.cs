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
        static readonly Color BarGold = new Color32(215,182,100,255), BarIvory = new Color32(241,230,200,255);
        static readonly Color BarGreen = new Color32(144,214,114,255), BarBlue = new Color32(141,206,246,255);
        static readonly Color BarRed = new Color32(255,127,108,255);
        const string InfluenceHint="Influence is unavailable. The game does not track national diplomatic influence.";
        const string SupplyShipsHint="Supply Ships are unavailable. Ledger does not track ships assigned to armies or fleets.";
        static readonly double[] WheelRates = {1,2,5,20,double.PositiveInfinity};
        VisualElement barMetrics, barDayFill, barWheel, barWarnings, barSituationAnchor;
        VisualElement barPause, barPlay, barPressed;
        Label barMonth, barDay, barRun;
        Image dayIcon;
        int barGear = 2;
        JObject barView;
        const int MetricWidth=852;

        static VisualElement BarBox(VisualElement parent, int width, int height, bool row=true)
        {
            var e = new VisualElement();
            if (width > 0) e.style.width = width;
            if (height > 0) e.style.height = height;
            e.style.flexDirection = row ? FlexDirection.Row : FlexDirection.Column;
            e.style.alignItems = row ? Align.Center : Align.FlexStart;
            e.style.flexShrink = 0;
            parent.Add(e);
            return e;
        }

        static Label BarText(VisualElement root, string text, int size, Color color)
        {
            var l = new Label(text) {pickingMode=PickingMode.Ignore};
            l.style.color = color;
            l.style.textShadow=new TextShadow{offset=new Vector2(0,1),blurRadius=1.5f,color=Color.black};
            l.style.fontSize = size;
            l.style.unityFontStyleAndWeight = FontStyle.Bold;
            l.style.unityTextAlign = TextAnchor.MiddleLeft;
            l.style.marginTop = l.style.marginBottom = l.style.marginLeft = l.style.marginRight = 0;
            l.style.paddingLeft = l.style.paddingRight = 0;
            l.style.whiteSpace = WhiteSpace.NoWrap;
            l.style.flexShrink = 0;
            root.Add(l);
            return l;
        }

        static void BarPlace(VisualElement e, float x, float y)
        {
            e.style.position = Position.Absolute;
            e.style.left=x;
            e.style.top=y;
        }

        static void BarRim(VisualElement e, Color color, int radius)
        {
            e.style.borderLeftWidth=e.style.borderRightWidth=e.style.borderTopWidth=e.style.borderBottomWidth=1;
            e.style.borderLeftColor=e.style.borderRightColor=e.style.borderTopColor=e.style.borderBottomColor=color;
            e.style.borderTopLeftRadius=e.style.borderTopRightRadius=e.style.borderBottomLeftRadius=e.style.borderBottomRightRadius=radius;
        }

        void BarAction(VisualElement e, string tip, Action click)
        {
            e.tooltip = tip;
            e.AddToClassList(PrimaryClickClass);
            e.RegisterCallback<ClickEvent>(ev=>{ if (ev.button==0) click(); ev.StopPropagation(); });
            e.RegisterCallback<MouseEnterEvent>(_=>e.style.opacity=.80f);
            e.RegisterCallback<MouseLeaveEvent>(_=>e.style.opacity=1);
        }

        static void BarEnamel(VisualElement box)
        {
            box.style.overflow=Overflow.Hidden;
            box.style.backgroundImage=Lacquer();
            box.style.borderBottomWidth=1.5f;
            box.style.borderBottomColor=Brass;
            box.generateVisualContent+=ctx=>{
                var pen=ctx.painter2D;
                float w=box.contentRect.width,h=box.contentRect.height;
                if(w<1||h<1)return;
                foreach(int offset in new[]{2,4}){
                    pen.lineWidth=offset==2?1.5f:.7f;
                    pen.strokeColor=offset==2?new Color32(56,39,21,255):new Color32(243,210,135,210);
                    pen.BeginPath();pen.MoveTo(new Vector2(0,h-offset));pen.LineTo(new Vector2(w,h-offset));pen.Stroke();
                }
            };
        }

        static Vector2 DialPoint(float cx,float cy,float r,float f)
        {
            return new Vector2(cx-r*Mathf.Cos(Mathf.PI*f),cy-r*Mathf.Sin(Mathf.PI*f));
        }

        static void DialArc(Painter2D p,float cx,float cy,float outer,float inner,float start,float end,Color color,bool rim=false)
        {
            p.BeginPath();
            p.MoveTo(DialPoint(cx,cy,outer,start));
            for(int i=1;i<=24;i++) p.LineTo(DialPoint(cx,cy,outer,Mathf.Lerp(start,end,i/24f)));
            for(int i=24;i>=0;i--) p.LineTo(DialPoint(cx,cy,inner,Mathf.Lerp(start,end,i/24f)));
            p.ClosePath(); p.fillColor=color; p.Fill();
            if(rim) { p.strokeColor=BarGold; p.lineWidth=1.4f; p.Stroke(); }
        }

        void StatusBar(VisualElement root)
        {
            barView=null;
            // Keep the clock and national gauges anchored to opposite corners.
            // Scale the artwork together so dial hit targets follow the rendered arcs.
            var strip=BarBox(root,0,64);
            BarPlace(strip,0,0);
            strip.style.right=0;
            strip.pickingMode=PickingMode.Ignore;
            var national=BarBox(strip,0,92);
            const int nationWidth=970, clockWidth=417;
            national.style.width=nationWidth;
            national.style.transformOrigin=new TransformOrigin(0,0);
            national.style.scale=new Scale(new Vector3(.69f,.69f,1));
            BarPlace(national,0,0);
            national.pickingMode=PickingMode.Ignore;
            var nationBox=BarBox(national,0,92);
            nationBox.style.flexGrow=1;
            nationBox.style.flexShrink=1;
            nationBox.style.minWidth=0;
            nationBox.style.borderRightWidth=3;
            nationBox.style.borderRightColor=BarGold;
            nationBox.style.borderBottomRightRadius=26;
            BarEnamel(nationBox);
            var flag=BarBox(nationBox,122,89);
            flag.style.overflow=Overflow.Hidden;
            var image=NationBanner(flag,nation,122,89);
            if(image.image!=null)
            {
                image.scaleMode=ScaleMode.StretchToFill;
                image.style.width=Mathf.Max(122f,89f*image.image.width/image.image.height);
            }
            BarAction(flag,(string)setup.Tables["nations"][nation]["name"],()=>Navigate("state"));
            // Widths include every optional figure. Only the enclosing strip responds to viewport changes.
            barMetrics=BarBox(nationBox,MetricWidth,84,false);
            barMetrics.style.marginLeft=5;
            barMetrics.style.justifyContent=Justify.Center;
            const float metricScale=(nationWidth-150-3-122-5f)/MetricWidth;
            barMetrics.style.transformOrigin=new TransformOrigin(Length.Percent(0),Length.Percent(50));
            barMetrics.style.scale=new Scale(new Vector3(metricScale,metricScale,1));
            // Anchor the popup below both national rows.
            var center=barSituationAnchor=BarBox(national,150,92,false);
            center.pickingMode=PickingMode.Ignore;
            var ribbon=BarBox(center,150,15);
            ribbon.style.backgroundImage=Binding("summary");
            Edge(ribbon,Brass,1,0);
            ribbon.generateVisualContent+=ctx=>{
                var pen=ctx.painter2D;
                foreach(int sign in new[]{-1,1}){
                    Vector2 At(float x,float y)=>new Vector2(74+sign*x,y);
                    pen.lineWidth=.9f;pen.strokeColor=Brass;
                    pen.BeginPath();pen.MoveTo(At(0,7));
                    for(int i=0;i<3;i++){
                        float x=24*i;
                        pen.BezierCurveTo(At(x+8,-4),At(x+16,18),At(x+24,7));
                        pen.BezierCurveTo(At(x+20,3),At(x+16,2),At(x+16,6));
                        pen.BezierCurveTo(At(x+16,9),At(x+20,9),At(x+24,7));
                    }
                    pen.Stroke();
                }
                pen.fillColor=BarGold;pen.BeginPath();pen.Arc(new Vector2(74,7),4,Angle.Degrees(0),Angle.Degrees(360));pen.Fill();
            };
            var tray=BarBox(center,150,44);
            tray.style.borderBottomRightRadius=18;
            BarEnamel(tray);
            barWarnings=BarBox(tray,150,40);
            barWarnings.style.justifyContent=Justify.Center;
            var clock=BarBox(strip,clockWidth,92);
            strip.RegisterCallback<GeometryChangedEvent>(ev=>{
                float available=ev.newRect.width;
                if(available<=0)return;
                float scale=Mathf.Min(.69f,available/(nationWidth+clockWidth+12));
                national.style.scale=clock.style.scale=new Scale(new Vector3(scale,scale,1));
            });
            clock.style.position=Position.Absolute;
            clock.style.right=clock.style.top=0;
            clock.style.transformOrigin=new TransformOrigin(Length.Percent(100),0);
            clock.style.scale=new Scale(new Vector3(.69f,.69f,1));
            clock.style.borderLeftWidth=3;clock.style.borderLeftColor=BarGold;
            clock.style.borderBottomLeftRadius=26;clock.style.paddingLeft=12;
            BarEnamel(clock);
            var calendar=BarBox(clock,148,69,false);
            barMonth=BarText(calendar,"",16,BarIvory);
            var rail=BarBox(calendar,143,21);
            rail.style.backgroundColor=(Color)new Color32(27,35,43,255);
            rail.style.overflow=Overflow.Hidden;
            BarRim(rail,new Color32(106,118,132,255),4);
            barDayFill=BarBox(rail,1,19);
            BarPlace(barDayFill,0,0);
            barDayFill.style.backgroundColor=(Color)new Color32(103,114,124,155);
            barDay=BarText(rail,"",12,BarIvory);
            barDay.style.marginLeft=7;
            barDay.style.flexGrow=1;
            dayIcon=Art(rail,"ui-ic-sun",14,14);dayIcon.style.marginRight=7;
            barRun=BarText(calendar,"",12,new Color32(185,174,146,255));
            var pause=barPause=BarBox(clock,33,30);
            var play=barPlay=BarBox(clock,33,30);
            foreach(var b in new[]{pause,play})
            {
                b.style.marginTop=39;b.style.marginRight=2;b.style.justifyContent=Justify.Center;
                BarRim(b,new Color32(117,96,61,255),3);
                b.style.backgroundImage=Lacquer();
                b.generateVisualContent+=ctx=>{
                    var p=ctx.painter2D;
                    if(b==barPressed){
                        p.strokeColor=new Color32(255,216,125,255);
                        p.lineWidth=2;
                        p.BeginPath();p.MoveTo(new Vector2(1,1));p.LineTo(new Vector2(30,1));
                        p.LineTo(new Vector2(30,27));p.LineTo(new Vector2(1,27));p.ClosePath();p.Stroke();
                        p.strokeColor=new Color32(22,12,6,190);
                        p.lineWidth=3;
                        p.BeginPath();p.MoveTo(new Vector2(3.5f,26));p.LineTo(new Vector2(3.5f,3.5f));
                        p.LineTo(new Vector2(29,3.5f));p.Stroke();
                    }
                    p.fillColor=BarIvory;
                    if(b==play){
                        p.BeginPath();p.MoveTo(new Vector2(10,6));p.LineTo(new Vector2(24,14));
                        p.LineTo(new Vector2(10,22));p.ClosePath();p.Fill();
                    }else for(int x=10;x<=18;x+=8){
                        p.BeginPath();p.MoveTo(new Vector2(x,7));p.LineTo(new Vector2(x+4,7));
                        p.LineTo(new Vector2(x+4,21));p.LineTo(new Vector2(x,21));p.ClosePath();p.Fill();
                    }
                };
            }
            BarAction(pause,"Pause",RequestPause);
            BarAction(play,"Run",()=>SetGear(barGear));
            GearWheel(clock);
            var buttons=BarBox(clock,31,65,false);
            var help=BarBox(buttons,30,30);
            var step=BarBox(buttons,30,30);
            foreach(var b in new[]{help,step})
            {
                b.style.justifyContent=Justify.Center;b.style.marginBottom=4;
                b.style.backgroundColor=(Color)new Color32(42,65,91,255);
                b.style.backgroundImage=Medallion(false);
                BarRim(b,new Color32(117,96,61,255),15);
            }
            Art(help,"ui-ic-help",16,16);Art(step,"ui-ic-step",16,16);
            BarAction(help,"Keys and help (H)",CampaignHelp);
            step.tooltip="Advance one day. Shift-click to finish the week.";
            step.AddToClassList(PressSurface);
            step.RegisterCallback<ClickEvent>(ev=>{Pause();Step(ev.shiftKey);});
            foreach(int x in new[]{-11,139})
            {
                var jewel=BarBox(center,22,22);
                BarPlace(jewel,x,46);BarRim(jewel,new Color32(139,108,49,255),11);
                jewel.style.backgroundImage=Medallion(false);
                jewel.style.backgroundColor=Brass;
                jewel.style.justifyContent=Justify.Center;
                var core=BarBox(jewel,10,10);BarRim(core,Brass,5);core.style.backgroundColor=(Color)new Color32(54,111,116,255);
                jewel.pickingMode=core.pickingMode=PickingMode.Ignore;
            }
            StatusRefresh();
        }

        void CampaignHelp()
        {
            if(page.Q("campaign-help")!=null)return;
            var shade=new VisualElement{name="campaign-help"};
            shade.style.position=Position.Absolute;
            shade.style.left=shade.style.right=shade.style.top=shade.style.bottom=0;
            shade.style.backgroundColor=new Color(0,0,0,.58f);
            shade.style.alignItems=Align.Center;
            shade.style.justifyContent=Justify.Center;
            page.Add(shade);
            var box=new VisualElement();
            shade.Add(box);
            box.style.width=540;
            box.style.backgroundImage=Lacquer(true);
            WelcomeBorder(box,2,Brass);
            var title=Band(box,54);
            title.style.backgroundImage=Lacquer();
            Ornament(title);
            title.style.paddingLeft=title.style.paddingRight=12;
            Art(title,"ui-ic-help",28,28);
            var caption=Text(title,"Keys and help",22,true);
            caption.style.flexGrow=1;
            caption.style.unityTextAlign=TextAnchor.MiddleCenter;
            caption.style.unityFontDefinition=FontDefinition.FromFont(displayFace);
            BindBack(shade,shade.RemoveFromHierarchy);
            Seal(title,"ui-ic-back","Back",32,shade.RemoveFromHierarchy).SendToBack();
            Seal(title,"ui-ic-close","Close",32,()=>shade.RemoveFromHierarchy());
            void Key(string key,string description)
            {
                var row=Band(box,38);
                row.style.paddingLeft=row.style.paddingRight=14;
                Text(row,key,15,true).style.width=142;
                var copy=Text(row,description,14);
                copy.style.flexGrow=1;
                copy.style.whiteSpace=WhiteSpace.Normal;
            }
            Key("Space","Pause or resume at the selected speed");
            Key("I to V","1, 2, 5 or 20 weeks per second, or maximum");
            Key("Step","Advance one day. Shift-click to finish the week.");
            Key("[   ]","Previous or next state under your control");
            Key("Enter","Activate the focused control");
            Key("Ctrl + = / - / 0","Enlarge, reduce or reset the interface");
            Key("H or ?","Show this help");
            Key("Escape","Go back one screen, ending at the map");
            var close=Control(box,"Close",()=>shade.RemoveFromHierarchy());
            close.style.alignSelf=Align.FlexEnd;
            close.style.marginRight=close.style.marginBottom=12;
            Decorate(box);
            close.Focus();
        }

        string keyboardState;
        bool spaceHeld;
        void CampaignKey(KeyDownEvent e)
        {
            if(e.keyCode==KeyCode.Escape && !e.ctrlKey && !e.commandKey && !e.altKey)
            {
                var back=CurrentBack();
                if(back==null && opening==null)return;
                // Let Unity-owned popups such as dropdowns consume their own keys.
                if(e.target is VisualElement focus && focus!=page.panel.visualTree &&
                    focus!=page && !page.Contains(focus))return;
                e.StopImmediatePropagation();
                HandleBack(back);
                return;
            }
            if(session==null || actions?.parent!=page || e.ctrlKey || e.commandKey || e.altKey)return;
            var target=e.target as VisualElement;
            if(target is TextField || target?.GetFirstAncestorOfType<TextField>()!=null)return;
            if(e.keyCode==KeyCode.Space)
            {
                e.StopImmediatePropagation();
                if(spaceHeld)return;
                spaceHeld=true;
                pressFeedback?.Keyboard(speed==0?barPlay:barPause,KeyCode.Space);
                if(speed==0)SetGear(barGear);
                else RequestPause();
            }
        }

        void ReportKey(KeyDownEvent e)
        {
            if(session==null || actions?.parent!=page || e.ctrlKey || e.commandKey || e.altKey)return;
            var target=e.target as VisualElement;
            if(target is TextField || target?.GetFirstAncestorOfType<TextField>()!=null)return;
            var help=page.Q("campaign-help");
            if(help!=null)
            {
                if(e.keyCode==KeyCode.Escape){help.RemoveFromHierarchy();e.StopPropagation();}
                return;
            }
            if(page.Q("welcome-settings")!=null)return;
            switch(e.keyCode)
            {
                case KeyCode.H: case KeyCode.Question: CampaignHelp();break;
                case KeyCode.Slash: if(!e.shiftKey)return;CampaignHelp();break;
                case KeyCode.LeftBracket: case KeyCode.RightBracket:
                    int step=e.keyCode==KeyCode.RightBracket?1:-1;
                    string prior=keyboardState,selected=null;
                    ReadReport("ui/state",view=>{
                        if(selected!=null)NavigateStateFromKeyboard(view,selected);
                    },list=>{
                        var states=list["states"].Values<string>().ToList();
                        if(states.Count==0)return null;
                        int index=states.IndexOf(prior);
                        selected=states[((index<0?0:index)+step+states.Count)%states.Count];
                        return "ui/state|"+selected;
                    });
                    break;
                default:return;
            }
            e.StopPropagation();
        }

        void NavigateStateFromKeyboard(JObject view,string id)
        {
            view["selection"]=id;
            LessonEvent("select",new {type="state",id});
            LessonEvent("open",new {screen="state"});
            ShowInterface("state",view);
        }

        void SetGear(int i)
        {
            if (session.Ended) return;
            barGear=i;speed=WheelRates[i];Refresh();
        }

        void GearWheel(VisualElement clock)
        {
            var wheel=barWheel=BarBox(clock,140,70);
            wheel.generateVisualContent+=ctx=>{
                var p=ctx.painter2D;
                Color bronze=new Color32(114,80,47,255),shine=new Color32(241,211,147,255);
                DialArc(p,70,66,65,0,0,1,Color.black);
                DialArc(p,70,66,64,60,0,1,bronze);
                DialArc(p,70,66,63,62,0,1,shine);
                for(int i=0;i<5;i++){
                    float a=i*.2f+.004f,b=(i+1)*.2f-.004f;
                    Color red=i==barGear?new Color32(158,66,48,255):i<barGear?new Color32(116,51,41,255):new Color32(76,37,34,255);
                    DialArc(p,70,66,61,29,a,b,bronze);
                    DialArc(p,70,66,59,31,a+.003f,b-.003f,red);
                    DialArc(p,70,66,58,56,a+.003f,b-.003f,Color.Lerp(red,shine,.18f));
                    DialArc(p,70,66,32,31,a,b,shine);
                }
                DialArc(p,70,66,29,0,0,1,new Color32(26,39,50,255));
                for(int i=0;i<25;i++)DialArc(p,70,66,28,i%5==0?21:25,i/25f,(i+.3f)/25,shine);
                for(int i=0;i<11;i++)DialArc(p,70,66,19,13,i/11f,(i+.52f)/11,Brass);
                DialArc(p,70,66,15,11,0,1,Brass);
                var end=DialPoint(70,66,37,(barGear+.5f)/5);
                p.fillColor=shine;p.BeginPath();p.MoveTo(end);
                p.LineTo(DialPoint(70,66,7,(barGear+.5f)/5-.17f));
                p.LineTo(DialPoint(70,66,7,(barGear+.5f)/5+.17f));p.ClosePath();p.Fill();
                DialArc(p,70,66,7,0,0,1,bronze);DialArc(p,70,66,5,0,0,1,shine);
            };
            for(int i=0;i<5;i++)
            {
                var at=DialPoint(70,66,46,(i+.5f)/5);
                var l=BarText(wheel,new[]{"I","II","III","IV","V"}[i],12,BarIvory);
                BarPlace(l,at.x-12,at.y-8);l.style.width=24;l.style.unityTextAlign=TextAnchor.MiddleCenter;
            }
            wheel.tooltip="I · 1   II · 2   III · 5   IV · 20 weeks per second   V · Maximum";
            wheel.AddToClassList(PressSurface);
            wheel.RegisterCallback<ClickEvent>(ev=>{
                var pt=wheel.WorldToLocal(ev.position)-new Vector2(70,66);
                if(pt.y<=0 && pt.magnitude>=28 && pt.magnitude<=65)
                    SetGear(Mathf.Clamp((int)(Mathf.Atan2(-pt.y,-pt.x)*5/Mathf.PI),0,4));
            });
        }

        async System.Threading.Tasks.Task CheckHudReview(string path)
        {
            RequirePausedUsa();
            if(Screen.width!=3840 || Screen.height!=2160 || busy)
                throw new InvalidOperationException("HUD review requires an idle 3840 × 2160 player");
            var campaign=session;
            var orders=session.OrderVersion;
            var week=session.Clock.Next.Week;
            void Verify(string route)
            {
                RequirePausedUsa();
                if(session!=campaign || session.OrderVersion!=orders || session.Clock.Next.Week!=week ||
                    busy || openPanel!=route || (route=="desk" && page.Q("atlas-state")==null))
                    throw new InvalidOperationException($"HUD expected paused {route}, got {openPanel}");
            }
            async System.Threading.Tasks.Task Shot(string route,string name)
            {
                double until=Time.realtimeSinceStartupAsDouble+30;
                do {
                    await Awaitable.NextFrameAsync();
                } while((busy || openPanel!=route) && Time.realtimeSinceStartupAsDouble<until);
                await Awaitable.EndOfFrameAsync();
                Verify(route);
                await CaptureInterface(name==null?path:System.IO.Path.Combine(System.IO.Path.GetDirectoryName(path),"hud-"+name+".png"));
                Verify(route);
            }
            void Press(Button button)
            {
                if(button==null || !button.enabledInHierarchy)throw new InvalidOperationException("Missing HUD button");
                ClickControl(button,page.panel.Pick(button.worldBound.center));
            }
            async System.Threading.Tasks.Task Return(string route)
            {
                Press(actions.Query<Button>().ToList().FirstOrDefault(b=>b.tooltip=="Back" && b.enabledInHierarchy));
                await Shot("desk",route+"-return");
            }
            if(openPanel!="desk")Desk();
            await Shot("desk",null);
            var rail=page.Q("campaign-rail")??throw new InvalidOperationException("Missing HUD rail");
            if(page.Q("rail-captions")!=null)throw new InvalidOperationException("Move pointer off the rail before review");
            using(var enter=PointerEnterEvent.GetPooled()){enter.target=rail;rail.SendEvent(enter);}
            await Shot("desk","rail-expanded");
            if(page.Q("rail-captions")==null)throw new InvalidOperationException("Rail failed to expand");
            using(var leave=PointerLeaveEvent.GetPooled()){leave.target=rail;rail.SendEvent(leave);}
            await Shot("desk","rail-folded");
            if(page.Q("rail-captions")!=null)throw new InvalidOperationException("Rail failed to fold");
            foreach(var (prefix,route,frame) in new[]{("Prestige","verdict","verdict"),("Literacy","population","population"),
                ("Authority","laws","authority"),("Bureaucracy","laws","bureaucracy"),("Standard of living","population","living")})
            {
                var cell=barMetrics.Query<VisualElement>().ToList().FirstOrDefault(e=>e.tooltip?.StartsWith(prefix,StringComparison.Ordinal)==true)
                    ??throw new InvalidOperationException("Missing HUD "+prefix);
                var point=cell.worldBound.center;
                var hit=page.panel.Pick(point);
                if(hit==null || (hit!=cell && !cell.Contains(hit)))throw new InvalidOperationException("Blocked HUD "+prefix);
                using(var click=ClickEvent.GetPooled(new Event{type=EventType.MouseUp,button=0,clickCount=1,mousePosition=point}))
                {
                    click.target=hit;
                    hit.SendEvent(click);
                }
                await Shot(route,frame);
                if(frame=="authority" && !actions.Query<Label>().ToList().Any(l=>l.visible && l.text?.StartsWith("Authority ",StringComparison.Ordinal)==true && l.text.Contains(" free of ")))
                    throw new InvalidOperationException("Authority did not open Laws movements");
                if(frame=="bureaucracy" && !actions.Query<Label>().ToList().Any(l=>l.visible && l.text=="Bureaucracy" && l.tooltip?.StartsWith("Produced",StringComparison.Ordinal)==true))
                    throw new InvalidOperationException("Bureaucracy did not open Laws institutions");
                await Return(frame);
            }
            Press(page.Q<Button>("map-menu"));
            await Shot("map","map-menu");
            await Return("map");
            Debug.Log("Paused HUD review passed");
        }

        async System.Threading.Tasks.Task CheckHudControlsReview(string path,bool clockOnly=false,bool alertOnly=false,bool yearReview=false)
        {
            var country=nation;
            var reviewDay=session.Clock.Next.Index;
            void RequireOpening()
            {
                if(yearReview)
                {
                    if(!isolatedHudYear || session.AutosaveEnabled || speed!=0 || session.PendingOrders.Count!=0 ||
                        nation!=country || session.Clock.Next.Index!=reviewDay || busy)
                        throw new InvalidOperationException("Annual HUD review requires an idle, paused campaign with autosave off and no orders");
                }
                else if(!alertOnly)RequirePausedUsa();
                else if(Environment.GetEnvironmentVariable("LEDGER_UI_STATIC")!="1" || speed!=0 ||
                    session.Clock.Next.Index!=0 || setup.Map!="earth1836" || string.IsNullOrEmpty(country) ||
                    nation!=country || session.PendingOrders.Count!=0)
                    throw new InvalidOperationException("Alert review requires a fresh paused Earth nation without orders");
            }
            RequireOpening();
            bool hoverReview=!clockOnly && !alertOnly && !yearReview && Environment.GetEnvironmentVariable("LEDGER_UI_HUD_HOVERS")=="1";
            bool geometryReview=!clockOnly && !alertOnly && !yearReview && Environment.GetEnvironmentVariable("LEDGER_UI_HUD_GEOMETRY")=="1";
            if(busy || !(Screen.width==3840 && Screen.height==2160 || (hoverReview || geometryReview) && Screen.width==1024 && Screen.height==768))
                throw new InvalidOperationException("HUD controls require an idle 3840 × 2160 player. Hover review also supports 1024 × 768.");
            var campaign=session;
            int orders=session.OrderVersion;
            var week=session.Clock.Next.Week;
            void Require(bool ok,string what)
            {
                if(!ok || session!=campaign || session.OrderVersion!=orders)
                    throw new InvalidOperationException($"HUD controls failed at {what}, panel={openPanel}, speed={speed}");
            }
            async System.Threading.Tasks.Task Shot(string name)
            {
                await CaptureInterface(name==null?path:System.IO.Path.Combine(System.IO.Path.GetDirectoryName(path),"hud-"+name+".png"));
                if(alertOnly || yearReview)RequireOpening();
                Require(true,name);
            }
            async System.Threading.Tasks.Task WaitPanel(string route)
            {
                double until=Time.realtimeSinceStartupAsDouble+30;
                do { await Awaitable.NextFrameAsync(); }
                while((busy || openPanel!=route) && Time.realtimeSinceStartupAsDouble<until);
                await Awaitable.EndOfFrameAsync();
                RequireOpening();
                Require(!busy && openPanel==route && session.Clock.Next.Week==week &&
                    (route!="desk" || page.Q("atlas-state")!=null),route);
            }
            VisualElement Hit(VisualElement control,Vector2 point)
            {
                var hit=page.panel.Pick(point);
                Require(hit!=null && (hit==control || control.Contains(hit)),"hit "+control.tooltip);
                return hit;
            }
            void Press(VisualElement control,Vector2? at=null)
            {
                var point=at??control.worldBound.center;
                var hit=Hit(control,point);
                using var click=ClickEvent.GetPooled(new Event{type=EventType.MouseUp,button=0,clickCount=1,mousePosition=point});
                Require(Vector2.Distance((Vector2)click.position,point)<.1f,"click position "+control.tooltip);
                click.target=hit;
                hit.SendEvent(click);
            }
            void Move(VisualElement target)
            {
                using var move=PointerMoveEvent.GetPooled();
                move.target=target;
                target.SendEvent(move);
            }
            async System.Threading.Tasks.Task Hover(VisualElement control,string name)
            {
                Require(page.Q("native-hint")==null,"previous hint before "+name);
                Move(Hit(control,control.worldBound.center));
                await Shot(name+"-hint");
                var hint=page.Q("native-hint");
                Require(hint!=null && hint.visible && hint.resolvedStyle.opacity>0 &&
                    hint.worldBound.width>0 && hint.worldBound.height>0 &&
                    page.worldBound.Contains(hint.worldBound.min) && page.worldBound.Contains(hint.worldBound.max) &&
                    hint.Query<Label>().ToList().Any(l=>l.visible && l.worldBound.width>0 && !string.IsNullOrEmpty(l.text)),name+" hint");
                Move(barMetrics);
                double until=Time.realtimeSinceStartupAsDouble+2;
                while(hint.panel!=null && Time.realtimeSinceStartupAsDouble<until)await Awaitable.NextFrameAsync();
                Require(hint.panel==null && page.Q("native-hint")==null,name+" dismissal");
                await Shot(name+"-dismissed");
            }
            async System.Threading.Tasks.Task ReviewAlert()
            {
                bool Starts(VisualElement e,string prefix)=>e.tooltip?.StartsWith(prefix,StringComparison.Ordinal)==true;
                if(barWarnings.childCount==0)
                {
                    await Shot("no-alerts");
                    Debug.Log("HUD no alerts; alert navigation untested");
                }
                else
                {
                    var alert=barWarnings[0];
                    string destination=alert.tooltip.EndsWith(" · Open Current Situation",StringComparison.Ordinal)?null:
                        Starts(alert,"Innovation unused")?"research":
                        Starts(alert,"Unemployment above") || Starts(alert,"Public works running")?"budget":null;
                    await Hover(alert,"alert");
                    Press(alert);
                    await WaitPanel(destination??"desk");
                    await Shot("alert-"+(destination??"situation"));
                    if(destination==null)
                        Require(situationPopup?.panel!=null && situationPopup.visible && situationPopup.worldBound.width>0 &&
                            situationPopup.worldBound.yMin>=barMetrics.parent.worldBound.yMax &&
                            situationPopup.Query<Label>().ToList().Any(l=>l.text=="Current Situation" && l.visible),"situation popup below national figures");
                    var back=(destination==null?situationPopup:actions).Query<Button>().ToList()
                        .FirstOrDefault(b=>b.tooltip=="Back" && b.enabledInHierarchy)
                        ??throw new InvalidOperationException("Missing alert Back");
                    ClickControl(back,page.panel.Pick(back.worldBound.center));
                    await WaitPanel("desk");
                    Require(situationPopup==null,"situation dismissal");
                    await Shot("alert-return");
                }
            }
            if(openPanel!="desk")Desk();
            await WaitPanel("desk");
            var baseline=default(System.Collections.Generic.Dictionary<string,Rect>);
            float maximumDelta=0;
            async System.Threading.Tasks.Task VerifyFigures(string stage)
            {
                await Awaitable.NextFrameAsync();
                await Awaitable.EndOfFrameAsync();
                RequireOpening();
                Require(session.Clock.Next.Index==reviewDay && !busy && openPanel=="desk",stage);
                var boxes=new System.Collections.Generic.Dictionary<string,Rect>();
                int figures=0,icons=0;
                void Check(VisualElement node,string key)
                {
                    var rect=node.worldBound;
                    // Gauge fills vary with their readings. Their frames stay fixed.
                    if(node.style.width.value.unit==LengthUnit.Percent)return;
                    boxes.Add(key,rect);
                    if(baseline!=null)
                    {
                        Require(baseline.TryGetValue(key,out var previous),"new HUD slot "+key);
                        maximumDelta=Mathf.Max(maximumDelta,Vector2.Distance(previous.min,rect.min),Vector2.Distance(previous.max,rect.max));
                    }
                    if(node is Label label)
                    {
                        figures++;
                        float width=label.MeasureTextSize(label.text,0,VisualElement.MeasureMode.Undefined,
                            0,VisualElement.MeasureMode.Undefined).x;
                        Require(width<=label.layout.width+1,$"{stage} overflow {key} {label.text} needs {width}, slot {label.layout.width}");
                    }
                    if(node is Image)icons++;
                    Require(rect.xMin>=barMetrics.parent.worldBound.xMin-.5f && rect.xMax<=barMetrics.parent.worldBound.xMax+.5f,
                        stage+" out of frame "+key);
                    for(int i=0;i<node.childCount;i++)Check(node[i],key+"."+i);
                }
                Check(barMetrics,"national");
                baseline??=boxes;
                Debug.Log($"HUD geometry {stage} week {week}, {boxes.Count} fixed boxes, {figures} labels, {icons} icons, maximum delta {maximumDelta:F3}");
                Require(boxes.Count==baseline.Count && maximumDelta<.5f,stage+" shifted national figures");
            }
            if(geometryReview)
            {
                await VerifyFigures("opening");
                await Shot("geometry-opening");
                var opening=barView["statusUI"];
                var sample=(JObject)opening.DeepClone();
                var display=sample["display"];
                sample["treasury"]["cash"]=-8900000;display["cash"]="−£8.9M";
                sample["treasury"]["week"]=-800000;display["week"]="−£800k";
                sample["econ"]["gdp"]=12500000000d;display["gdp"]="£12,500M";
                sample["econ"]["gReal"]=1.6;display["growth"]="+160%";
                sample["econ"]["debt"]=5400000;display["debt"]="£5.4M";
                sample["standing"]=100;sample["standingRank"]=100;sample["standingBest"]=150;display["standing"]="100";
                sample["credit"]["strain"]=3;sample["credit"]["bankRate"]=.12;display["bank"]="12%";
                sample["food"]["famines"]=2;sample["food"]["starving"]=.125;display["starving"]="13%";
                sample["works"]["underway"]=12;sample["works"]["waiting"]=38;
                sample["bureaucracy"]=new JObject {["produced"]=400,["used"]=520,["balance"]=-120};
                try
                {
                    PaintFigures(sample);
                    await VerifyFigures("display fixture");
                    await Shot("geometry-fixture");
                    sample["treasury"]["week"]=800000;display["week"]="+£800k";
                    PaintFigures(sample);
                    await VerifyFigures("positive weekly balance");
                }
                finally { PaintFigures(opening); }
                await VerifyFigures("restored");
                await Shot(null);
                return;
            }
            if(yearReview)
            {
                bool firstAlertOnly=Environment.GetEnvironmentVariable("LEDGER_HUD_FIRST_ALERT_ONLY")=="1";
                int limit=firstAlertOnly?5:53;
                bool checkedAlert=false,checkedScore=false;
                for(int settled=0;settled<=limit;settled++)
                {
                    RequireOpening();
                    Require(session.DisplayDay.Week==week && barView==session.View,"accepted weekly publication");
                    if(firstAlertOnly)await VerifyFigures("published");
                    if(page.Q("discovery-dialog")!=null || page.Q("campaign-help")!=null ||
                        page.Q("context-menu")!=null || situationPopup!=null || openPanel!="desk")
                    {
                        await Shot("year-modal");
                        Debug.Log($"HUD year stopped at week {week}, panel {openPanel}, discovery {session.View["eventStatus"]?["tech"]}. Modal left open.");
                        break;
                    }
                    if(!checkedAlert && barWarnings.childCount>0)
                    {
                        await Shot("year-first-alert");
                        bool opensSituation=barWarnings[0].tooltip.EndsWith(" · Open Current Situation",StringComparison.Ordinal);
                        await ReviewAlert();
                        if(firstAlertOnly)
                        {
                            await Shot(null);
                            Debug.Log($"HUD short review week {week}, situation popup reached={opensSituation}");
                            Require(opensSituation,$"first alert did not open Current Situation in week {week}");
                            return;
                        }
                        checkedAlert=true;
                        Debug.Log($"HUD first alert checked in week {week}");
                    }
                    var status=firstAlertOnly?null:session.View["statusUI"];
                    if((double?)status?["standing"]>0)
                    {
                        var cell=barMetrics.Query<VisualElement>().ToList().FirstOrDefault(e=>e.tooltip?.StartsWith("Prestige",StringComparison.Ordinal)==true)
                            ??throw new InvalidOperationException("Missing scored prestige control");
                        string score=(string)status["display"]["standing"];
                        int rank=(int?)status["standingRank"]??0;
                        Require(rank>0 && (double?)status["standingBest"]>0 && !string.IsNullOrEmpty(score) &&
                            cell.Query<Label>().ToList().Any(l=>l.visible && l.text==score) &&
                            cell.Query<Label>().ToList().Any(l=>l.visible && l.text=="#"+rank),"scored prestige and rank");
                        await Shot("year-scored");
                        await Hover(cell,"year-prestige");
                        Press(cell);
                        await WaitPanel("verdict");
                        await Shot("year-verdict");
                        var back=actions.Query<Button>().ToList().FirstOrDefault(b=>b.tooltip=="Back" && b.enabledInHierarchy)
                            ??throw new InvalidOperationException("Missing scored Verdict Back");
                        ClickControl(back,page.panel.Pick(back.worldBound.center));
                        await WaitPanel("desk");
                        await Shot("year-return");
                        checkedScore=true;
                        Debug.Log($"HUD prestige {score} rank {rank} checked in week {week}");
                        break;
                    }
                    if(settled==limit || session.Ended || (double?)status?["standingBest"]>0)break;
                    RequireOpening();
                    Step(true);
                    double deadline=Time.realtimeSinceStartupAsDouble+180;
                    while(busy && Time.realtimeSinceStartupAsDouble<deadline)await Awaitable.NextFrameAsync();
                    Require(!busy && !stepping && session.Clock.Next.Week==week+1 &&
                        session.Clock.Next.Index==reviewDay+7,"weekly settlement "+settled);
                    week=session.Clock.Next.Week;
                    reviewDay=session.Clock.Next.Index;
                    await Awaitable.EndOfFrameAsync();
                }
                if(firstAlertOnly)
                {
                    await Shot(null);
                    throw new InvalidOperationException($"HUD short review week {week}, situation popup reached=false. No actionable alert available.");
                }
                if(!checkedAlert)Debug.Log("HUD annual review did not reach an actionable alert; alert navigation untested");
                if(!checkedScore)Debug.Log("HUD annual review did not reach positive prestige; scored Verdict untested");
                await Shot(null);
                return;
            }
            if(hoverReview)
            {
                var probes=new System.Collections.Generic.List<(string name,VisualElement owner,string part,Vector2 point,string expected)>();
                void Add(string name,VisualElement owner,string part,Vector2 point,string expected)
                {
                    Require(owner.worldBound.Contains(point),name+" bounds "+part);
                    probes.Add((name,owner,part,point,expected));
                    Debug.Log($"HUD inventory {name}/{part} bounds={owner.worldBound} point={point} expected={expected}");
                }
                void Inventory(string name,VisualElement owner,string richHeading=null,int first=0,int end=int.MaxValue)
                {
                    Require(owner!=null && !string.IsNullOrEmpty(owner.tooltip),name+" target");
                    string expected=richHeading??owner.tooltip;
                    void Visit(VisualElement node,string part)
                    {
                        var r=node.worldBound;
                        if(!node.visible || node.resolvedStyle.opacity<=0 || r.width<=0 || r.height<=0)return;
                        string kind=node is Label l?"text "+l.text:node is Image?"icon":"surface";
                        if(node is Image art)Require(art.image!=null,name+" missing icon");
                        var point=(Vector2.Max(r.min,owner.worldBound.min)+Vector2.Min(r.max,owner.worldBound.max))*.5f;
                        Add(name,owner,part+" "+kind,point,expected);
                        for(int i=0;i<node.childCount;i++)Visit(node[i],part+"."+i);
                    }
                    var rect=owner.worldBound;
                    for(int i=first;i<Math.Min(end,owner.childCount);i++)Visit(owner[i],i.ToString());
                    float x=first<owner.childCount?owner[first].worldBound.center.x:rect.center.x;
                    Add(name,owner,"background",new Vector2(Mathf.Clamp(x,rect.xMin+1,rect.xMax-1),rect.yMin+rect.height*.1f),expected);
                    if(owner.childCount==0)Add(name,owner,"painted glyph",rect.center,expected);
                }
                VisualElement Metric(string prefix)=>barMetrics.Query<VisualElement>().ToList()
                    .FirstOrDefault(e=>e.tooltip?.StartsWith(prefix,StringComparison.Ordinal)==true);
                Inventory("flag",barMetrics.parent[0]);
                Inventory("bureaucracy",Metric("Bureaucracy"));
                Inventory("authority",Metric("Authority"));
                // Keep the existing capture ID for comparisons with earlier HUD reviews.
                foreach(var unavailable in new[]{("influence",InfluenceHint),("convoys",SupplyShipsHint)})
                {
                    var wrapper=Metric(unavailable.Item2);
                    var icon=wrapper?.Q<Image>();
                    Require(wrapper!=null && wrapper.enabledInHierarchy && !wrapper.focusable &&
                        !wrapper.ClassListContains(PrimaryClickClass) && wrapper.tooltip==unavailable.Item2 &&
                        icon?.image!=null && !icon.enabledInHierarchy && icon.visible && icon.resolvedStyle.opacity>0 &&
                        icon.worldBound.width>0 && icon.worldBound.height>0 &&
                        barMetrics.parent.worldBound.Contains(wrapper.worldBound.min) &&
                        barMetrics.parent.worldBound.Contains(wrapper.worldBound.max) &&
                        wrapper.parent.Children().All(cell=>cell==wrapper ||
                            cell.worldBound.xMax<=wrapper.worldBound.xMin+.5f || cell.worldBound.xMin>=wrapper.worldBound.xMax-.5f),
                        unavailable.Item1+" disabled indicator bounds and state");
                    Inventory(unavailable.Item1,wrapper,unavailable.Item2);
                }
                Inventory("treasury",Metric("Treasury"),"Treasury");
                Inventory("gdp",Metric("Annual GDP"),"Annual GDP");
                Inventory("literacy",Metric("Literacy"),"Literacy");
                Inventory("living",Metric("Standard of living"));
                Inventory("population",Metric("Population"));
                var politics=Metric("Radicals");
                Inventory("radicals",politics,null,0,2);
                Inventory("loyalists",politics,null,2);
                Inventory("date",barDay.parent);
                Inventory("pause",barPause);
                Inventory("run",barPlay);
                Inventory("speed",barWheel);
                for(int sector=0;sector<5;sector++)
                    Add("speed",barWheel,"sector "+(sector+1),barWheel.LocalToWorld(DialPoint(70,66,39,(sector+.5f)/5)),barWheel.tooltip);
                var queue=Metric("Construction queue");
                Inventory("construction",queue);
                var counts=queue.Query<Label>().ToList();
                Add("construction",queue,"active",counts[0].worldBound.center,queue.tooltip);
                Add("construction",queue,"queued",counts[2].worldBound.center,queue.tooltip);
                if(barWarnings.childCount==0)Debug.Log("HUD unavailable: empty alert tray, alert hover untested");
                else for(int i=0;i<barWarnings.childCount;i++)Inventory("alert-"+i,barWarnings[i]);
                // Month and playback status are plain labels outside the day track.
                foreach(var label in new[]{barMonth,barRun})
                {
                    var hit=Hit(label.parent,label.worldBound.center);
                    Move(hit);
                    await Awaitable.NextFrameAsync();
                    Require(page.Q("native-hint")==null,"unexpected hint "+label.text);
                    Debug.Log($"HUD plain date label {label.text} bounds={label.worldBound} hit={hit.GetType().Name} no hint");
                }
                string captured=null;
                foreach(var probe in probes)
                {
                    RequireOpening();
                    var hit=Hit(probe.owner,probe.point);
                    var anchor=hit;
                    while(anchor!=null && string.IsNullOrEmpty(anchor.tooltip))anchor=anchor.parent;
                    string id=probe.name+"/"+probe.part;
                    Require(anchor==probe.owner && page.Q("native-hint")==null,id+" tooltip owner");
                    Move(hit);
                    await Awaitable.NextFrameAsync();
                    await Awaitable.EndOfFrameAsync();
                    if(captured!=probe.name)
                    {
                        await Shot("hover-"+probe.name);
                        captured=probe.name;
                    }
                    var hint=page.Q("native-hint");
                    Require(hint!=null && hint.visible && hint.resolvedStyle.opacity>0 &&
                        page.worldBound.Contains(hint.worldBound.min) && page.worldBound.Contains(hint.worldBound.max) &&
                        hint.Query<Label>().ToList().Any(l=>l.visible && l.worldBound.width>0 && l.worldBound.height>0 && l.text==probe.expected),id+" hint");
                    if(barMetrics.Contains(probe.owner) || probe.owner==barDay.parent)
                    {
                        float bottom=probe.owner==barDay.parent
                            ? Mathf.Max(barWheel.worldBound.yMax,Mathf.Max(barPause.worldBound.yMax,barPlay.worldBound.yMax))
                            : Mathf.Max(barMetrics[0].worldBound.yMax,barMetrics[1].worldBound.yMax);
                        Require(hint.worldBound.yMin+.5f>=bottom,$"{id} hint top {hint.worldBound.yMin} overlaps HUD bottom {bottom}");
                    }
                    string key=probe.name switch{"treasury"=>"cash","gdp"=>"gdp","literacy"=>"literacy",_=>null};
                    if(key!=null)
                    {
                        var display=barView["statusUI"]["display"];
                        var text=hint.Query<Label>().ToList().Where(l=>l.visible).Select(l=>l.text).ToList();
                        Require(text.Contains((string)display[key]) && (key!="cash" || text.Contains((string)display["week"])),id+" reported values");
                    }
                    if(probe.name is "influence" or "convoys")
                    {
                        Require(hit==probe.owner,id+" hover wrapper");
                        var before=actions;
                        var focus=page.focusController.focusedElement;
                        Press(probe.owner,probe.point);
                        await Awaitable.NextFrameAsync();
                        RequireOpening();
                        Require(!busy && openPanel=="desk" && actions==before && page.focusController.focusedElement==focus &&
                            session.Clock.Next.Index==reviewDay,id+" disabled press changed campaign or focus");
                    }
                    Debug.Log($"HUD hover {id} point={probe.point} picked={hit.GetType().Name} hit={hit.worldBound} hint={hint.worldBound}");
                    Move(barMetrics);
                    double until=Time.realtimeSinceStartupAsDouble+2;
                    while(hint.panel!=null && Time.realtimeSinceStartupAsDouble<until)await Awaitable.NextFrameAsync();
                    Require(hint.panel==null && page.Q("native-hint")==null,id+" dismissal");
                }
                await Shot(null);
                await WaitPanel("desk");
                Debug.Log($"Paused HUD hover checks passed for {probes.Count} points");
                return;
            }
            if(!clockOnly && !alertOnly)
            {
                foreach(var item in new[]{("Treasury","treasury"),("Annual GDP","gdp"),("Prestige","prestige"),("Literacy","literacy")})
                {
                    var control=barMetrics.Query<VisualElement>().ToList().FirstOrDefault(e=>e.tooltip?.StartsWith(item.Item1,StringComparison.Ordinal)==true)
                        ??throw new InvalidOperationException("Missing control "+item.Item1);
                    await Hover(control,item.Item2);
                }
            }
            if(!clockOnly)await ReviewAlert();
            RequireOpening();
            if(alertOnly)
            {
                await Shot(null);
                Require(openPanel=="desk" && situationPopup==null && page.Q("atlas-state")!=null,"alert desk");
                Debug.Log("HUD alert review finished for "+country+" with unchanged orders and day");
                return;
            }
            try
            {
                // End on I. No frame may run at a higher speed, even during capture.
                string[] rates={"1 week per second","2 weeks per second","5 weeks per second","20 weeks per second","Maximum"};
                foreach(int gear in clockOnly ? new[]{1,2,3,4,0} : new[]{1,0})
                {
                    var point=barWheel.LocalToWorld(DialPoint(70,66,46,(gear+.5f)/5));
                    var offset=barWheel.WorldToLocal(point)-new Vector2(70,66);
                    Require(offset.y<0 && offset.magnitude>28 && offset.magnitude<65 &&
                        (int)(Mathf.Atan2(-offset.y,-offset.x)*5/Mathf.PI)==gear,"wheel sector "+gear);
                    Press(barWheel,point);
                    string shown=barRun.text;
                    bool selected=barGear==gear && speed==WheelRates[gear] && barPressed==barPlay;
                    Press(barPause);
                    Require(selected && shown==rates[gear],$"gear {gear+1} displayed {shown}");
                    Require(speed==0 && barPressed==barPause && barGear==gear && barRun.text=="(Paused)","pause "+gear);
                    RequireOpening();
                    await Shot("gear-"+(gear+1)+"-paused");
                    RequireOpening();
                    Require(!busy && session.Clock.Next.Index==reviewDay && openPanel=="desk","paused gear "+gear);
                    if(clockOnly)Debug.Log($"HUD gear {gear+1} verified {shown} and paused on day {reviewDay}");
                }
                if(clockOnly)
                    Debug.Log("HUD clock paused-only review skipped resume and running capture");
                else
                {
                    Press(barPlay);
                    Require(speed==WheelRates[0] && barPressed==barPlay && barRun.text=="1 week per second","resume");
                    await Shot("running");
                    Press(barPause);
                    Require(speed==0 && barPressed==barPause && barRun.text=="(Paused)","final pause");
                }
            }
            finally { if(speed!=0)RequestPause(); }
            await Shot(null);
            if(clockOnly)
            {
                RequireOpening();
                Require(!busy && session.Clock.Next.Index==reviewDay,"clock day unchanged after final capture");
            }
            Require(speed==0 && openPanel=="desk" && page.Q("atlas-state")!=null,"final desk");
            Debug.Log(clockOnly?"HUD clock reviewed with unchanged orders":"HUD controls reviewed with unchanged orders");
        }

        static void DrawUnavailable(MeshGenerationContext context)
        {
            var p=context.painter2D;
            p.fillColor=new Color32(28,31,36,255);
            p.strokeColor=new Color32(213,181,135,255);
            p.lineWidth=1.3f;
            p.BeginPath();p.Arc(new Vector2(6,6),5,Angle.Degrees(0),Angle.Degrees(360));p.Fill();p.Stroke();
            p.lineWidth=1.8f;
            p.BeginPath();p.MoveTo(new Vector2(2.5f,9.5f));p.LineTo(new Vector2(9.5f,2.5f));p.Stroke();
        }

        void StatusRefresh()
        {
            if (barMonth==null || session==null) return;
            var day=session.DisplayDay;
            var d=new GameDate(day.Week);
            barMonth.text=System.Globalization.CultureInfo.InvariantCulture.DateTimeFormat.GetMonthName(d.Month+1)+" "+d.Year;
            barDay.text=$"Wk {d.WeekOfMonth+1} · Day {day.DayOfWeek+1}/7";
            barDay.parent.tooltip=day.DayOfWeek==0
                ?"Orders enter when the week starts. Results post at the end of day 7."
                :"This week is in progress. New orders enter next week. Construction results post at the end of day 7.";
            dayIcon.image=Painting(day.DayOfWeek==6?"ui-ic-moon":"ui-ic-sun");
            barDayFill.style.width=Length.Percent((day.DayOfWeek+1)*100f/7);
            var pressed=speed==0?barPause:barPlay;
            if(barPressed!=pressed){
                barPressed=pressed;
                barPause.style.unityBackgroundImageTintColor=pressed==barPause?new Color(1.3f,.58f,.45f):new Color(.76f,.42f,.36f);
                barPlay.style.unityBackgroundImageTintColor=pressed==barPlay?new Color(.59f,1.04f,.5f):new Color(.40f,.65f,.36f);
                barPause.MarkDirtyRepaint();
                barPlay.MarkDirtyRepaint();
            }
            barRun.text=speed==0?"(Paused)":speed==1?"1 week per second":double.IsInfinity(speed)?"Maximum":$"{speed} weeks per second";
            barWheel.MarkDirtyRepaint();
            if (barView==session.View) return;
            barView=session.View;
            PaintFigures(barView["statusUI"]);
            RefreshWarnings(barView["statusUI"]);
        }

        void PaintFigures(JToken m)
        {
            barMetrics.Clear();
            if(m==null) return;
            var fmt=m["display"];
            var upper=BarBox(barMetrics,MetricWidth,44);
            var lower=BarBox(barMetrics,MetricWidth,35);
            lower.style.backgroundColor=new Color(.02f,.03f,.04f,.29f);
            lower.style.borderTopRightRadius=lower.style.borderBottomRightRadius=16;
            lower.style.paddingRight=12;
            lower.style.borderTopColor=(Color)new Color32(246,227,166,46);
            lower.style.borderTopWidth=1;
            string F(string key)=>(string)fmt[key]??"—";
            bool Has(JToken x)=>x!=null && x.Type!=JTokenType.Null;
            Color Sign(JToken x)=>(double?)x>0?BarGreen:(double?)x<0?BarRed:BarIvory;
            // Only shorten the painted amount. Hints retain the published display text.
            string Amount(string key,JToken token)
            {
                if(!((double?)token is double value) || Math.Abs(value)<999500000)return F(key);
                double a=Math.Abs(value);
                string sign=value<0?"−":key=="week"?"+":"";
                return sign+"£"+(a>=999500000000?(a/1e12).ToString("0.#")+"T":(a/1e9).ToString(a<1e10?"0.#":"0")+"B");
            }
            Label Figure(VisualElement parent,string text,int width,int size,Color ink)
            {
                var label=BarText(parent,text,size,ink);
                label.style.width=width;
                label.style.height=22;
                label.style.unityTextAlign=TextAnchor.MiddleCenter;
                return label;
            }
            VisualElement Meter(int width,int primary,string key,string title,string pageName,string value,JToken actual,JToken best,Color color,string tab=null)
            {
                var cell=BarBox(upper,width,43);
                BarAction(cell,title,()=>Open(pageName,tab));
                if(key=="ui-treasury" || key=="ui-gdp" || key=="ui-ic-laurel")
                    cell.AddToClassList("status-hint-"+key);
                Art(cell,key,28,28).style.marginRight=4;
                var stack=BarBox(cell,width-36,35,false);
                var line=BarBox(stack,width-36,25);
                if(key=="ui-treasury") SetContextKey(line,"balance:"+nation);
                Figure(line,value,primary,key=="ui-research"?14:16,key=="ui-research"?BarBlue:tab=="movements"?color:BarIvory);
                line.style.alignSelf=Align.Center;
                var track=BarBox(stack,tab=="movements"?52:70,9);
                track.style.alignSelf=Align.Center;
                BarRim(track,new Color32(145,120,77,255),4);
                track.style.backgroundColor=(Color)new Color32(17,24,30,255);
                var fill=BarBox(track,0,7);
                fill.style.width=Length.Percent((double?)best>0 ? Mathf.Clamp01((float)((double?)actual??0)/(float)best)*100:0);
                fill.style.backgroundColor=Color.Lerp(color,Color.black,.18f);
                fill.style.borderBottomWidth=1;fill.style.borderBottomColor=Color.Lerp(color,Color.black,.52f);
                fill.style.borderTopWidth=.8f;fill.style.borderTopColor=Color.Lerp(color,Color.white,.24f);
                fill.style.borderTopRightRadius=fill.style.borderBottomRightRadius=4;
                return line;
            }
            var t=m["treasury"];var e=m["econ"];var r=m["research"];var cr=m["credit"];
            var money=Meter(188,72,"ui-treasury","Treasury and weekly balance · Cash against annual revenue","budget",Amount("cash",t["cash"]),t["cash"],e["rev"],(double)t["cash"]<0?BarRed:BarGold);
            Figure(money,Amount("week",t["week"]),58,13,Sign(t["week"]));
            Figure(money,"/wk",22,11,BarIvory);
            var gdp=Meter(155,65,"ui-gdp","Annual GDP against the largest economy · "+(Has(e["gReal"])?"Real annual growth "+F("growth"):"Growth appears after a quarter"),"budget",Amount("gdp",e["gdp"]),e["gdp"],e["gdpBest"],BarGreen);
            Figure(gdp,Has(e["gReal"])?F("growth"):"/yr",54,13,Sign(e["gReal"]));
            string innovation=Has(r["rp"])?(double)r["rp"]>=1000?"+"+((double)r["rp"]/1000).ToString("0.#k"):"+"+F("research"):"—";
            var research=Meter(111,53,"ui-research","Weekly innovation · "+F("research")+" /wk · "+((string)r["studying"]??"Nothing being researched"),
                "research",innovation,r["rp"],r["best"],BarBlue);
            Figure(research,"/wk",22,11,BarIvory);
            bool hasPrestige=Has(m["standing"]);
            string prestigeTip=hasPrestige?"Prestige against the leading nation":"Prestige unavailable · First assessment at the end of the first year";
            var prestige=Meter(120,42,"ui-ic-laurel",prestigeTip+" · Open the Verdict","verdict",hasPrestige?F("standing"):"—",m["standing"],m["standingBest"],BarGold);
            Figure(prestige,hasPrestige && Has(m["standingRank"])?"#"+m["standingRank"]:"",42,13,BarIvory);
            if(m["authority"] is JObject authority)
            {
                var free=authority["free"];
                Meter(95,59,"ui-ic-crown",$"Authority · {(double)free:N0} free of {(double)authority["capacity"]:N0} · {(double)authority["usage"]:N0} held · Open Movements",
                    "laws",((double)free).ToString("+0;-0;0"),free,authority["capacity"],Sign(free),"movements");
            }
            else BarBox(upper,95,43);
            // Keep the explanations pickable without giving these unavailable resources an action.
            void Unavailable(string key,string explanation)
            {
                var wrapper=BarBox(upper,30,43);
                wrapper.tooltip=explanation;
                wrapper.focusable=false;
                wrapper.style.justifyContent=Justify.Center;
                var icon=Art(wrapper,key,26,26);
                icon.SetEnabled(false);
                icon.style.opacity=.76f;
                var badge=BarBox(wrapper,12,12);
                BarPlace(badge,17,24);
                badge.pickingMode=PickingMode.Ignore;
                badge.generateVisualContent+=DrawUnavailable;
            }
            Unavailable("ui-rail-diplomacy",InfluenceHint);
            Unavailable("ui-ic-ship",SupplyShipsHint);
            var creditCell=BarBox(upper,111,43);
            creditCell.style.marginRight=10;
            var gauge=BarBox(creditCell,43,30);
            gauge.generateVisualContent+=ctx=>{
                var p=ctx.painter2D;
                DialArc(p,20,21,18,13,0,1,new Color32(90,107,104,255));
                var phase=(string)cr["phase"];
                Color tint=phase=="panic"||phase=="depression"?BarRed:phase=="overheating"?BarGold:phase=="recovery"?BarBlue:BarGreen;
                float f=Mathf.Clamp01(((float?)cr["conf"]??0)/100f);
                if(Has(cr["conf"]))
                {
                    DialArc(p,20,21,18,13,0,f,tint);
                    p.strokeColor=BarIvory;p.lineWidth=1.5f;
                    p.BeginPath();p.MoveTo(new Vector2(20,21));p.LineTo(DialPoint(20,21,16,f));p.Stroke();
                }
                p.strokeColor=(int?)cr["panic"]>0?Color.gray:BarIvory;p.lineWidth=2;
                p.BeginPath();p.MoveTo(DialPoint(20,21,11,.2f));p.LineTo(DialPoint(20,21,19,.2f));p.Stroke();
            };
            var bankRate=Figure(creditCell,F("bank"),54,16,BarIvory);
            Art(creditCell,"ui-ic-warning",14,14).visible=(int?)cr["strain"]>0;
            SetContextKey(bankRate,"conf:"+nation);
            string credit=Has(cr["conf"])?$"Confidence {(double)cr["conf"]:0} of 100 · {cr["phase"]} · Bank rate {F("bank")}":"Credit";
            if((int?)cr["panic"]>0)credit+=" · Bank panic";
            if((int?)cr["strain"]>0)credit+=$" · Strain for {cr["strain"]} weeks";
            BarAction(creditCell,credit+" · Open credit and central bank",()=>Open("debt"));
            VisualElement Minor(int width,string icon,string value,string tip,Action click,Color tint,int valueWidth=0)
            {
                var cell=BarBox(lower,width,33);
                BarAction(cell,tip,click);
                Art(cell,icon,20,20).style.marginRight=3;
                Figure(cell,value,valueWidth>0?valueWidth:width-27,13,tint);
                return cell;
            }
            Minor(80,"ui-ic-scroll",Amount("debt",e["debt"]),"National debt · "+F("debt"),()=>Open("debt"),BarGold);
            Minor(80,"ui-population",F("people"),"Population · "+F("people")+" · Literacy "+F("literacy"),()=>Open("population"),BarIvory);
            Minor(65,"ui-literacy",F("literacy"),"Literacy · Open Population",()=>Open("population"),BarIvory)
                .AddToClassList("status-hint-ui-literacy");
            string living=((double?)m["people"]?["living"])?.ToString("N1")??"—";
            Minor(60,"ui-ic-level",living,"Standard of living · "+living+" · Population-weighted average · Open Population",()=>Open("population"),BarIvory);
            string bureauValue="—",bureauTip="Bureaucracy · No service assessment yet";
            Color bureauColor=BarIvory;
            if(m["bureaucracy"] is JObject bureau)
            {
                double net=(double)bureau["balance"];
                bureauValue=Math.Abs(net)>=1000 ? (net/1000).ToString("+0.#k;-0.#k;0") : net.ToString("+0.#;-0.#;0");
                bureauColor=Sign(bureau["balance"]);
                bureauTip=$"Bureaucracy · Last service assessment · {(double)bureau["produced"]:N1} produced · {(double)bureau["used"]:N1} used · {net:+0.0;-0.0;0} balance";
            }
            Minor(78,"ui-ic-capitol",bureauValue,bureauTip+" · Open Institutions",()=>Open("laws","institutions"),bureauColor);
            var job=m["jobless"];
            double unemployment=(double?)job["rate"]??0;
            string jobsTip="Unemployed · "+F("jobless")+" · "+F("rate")+" of the labour force";
            if(Has(job["onPlot"]))jobsTip+=$" · {(double)job["onPlot"]*1000:N0} in Subsistence Farming";
            Color jobInk=unemployment>.15?BarRed:unemployment>.05?BarGold:BarIvory;
            var workforce=Minor(106,"ui-rail-workforce",F("jobless"),jobsTip,()=>Open("workforce"),jobInk,45);
            Figure(workforce,F("rate"),36,12,jobInk);
            var food=m["food"];
            var hunger=Minor(79,"ui-food",F("starving"),$"{F("starving")} below 40% food security · {food["famines"]} states in famine · Open Food Security",()=>FoodScope("own"),
                (int?)food["famines"]>0?BarRed:(double?)food["starving"]>0?BarGold:BarIvory,39);
            var famine=Art(hunger,"ui-ic-warning",14,14);
            BarPlace(famine,63,9);
            famine.visible=(int?)food["famines"]>0;
            var people=m["people"];
            if(Has(people["rad"]))
            {
                var radicals=Minor(151,"ui-unrest",F("rad"),"Radicals "+F("rad")+" · Loyalists "+F("loy"),()=>Navigate("radicals"),
                    (double)people["rad"]>=.25?BarRed:(double)people["rad"]>=.1?BarGold:BarIvory,39);
                var crown=Art(radicals,"ui-ic-crown",16,16);
                crown.style.marginLeft=3;
                crown.style.marginRight=3;
                Figure(radicals,F("loy"),39,13,BarGreen);
                var ratio=BarBox(radicals,21,6);
                ratio.style.marginLeft=5;
                ratio.style.backgroundColor=(Color)new Color32(78,88,91,255);
                ratio.style.justifyContent=Justify.SpaceBetween;
                BarBox(ratio,0,6).style.width=Length.Percent((float)people["rad"]*100);
                BarBox(ratio,0,6).style.width=Length.Percent((float)people["loy"]*100);
                ratio[0].style.backgroundColor=BarRed;ratio[1].style.backgroundColor=BarGreen;
            }
            else BarBox(lower,151,33);
            string Projects(string key)
            {
                int? count=(int?)m["works"][key];
                return count>=1000?(count.Value/1000d).ToString("0.#k"):count?.ToString()??"—";
            }
            var queue=Minor(85,"ui-ic-crane",Projects("underway"),$"Construction queue · {m["works"]["underway"]} active · {m["works"]["waiting"]} queued",()=>Open("construction"),BarIvory,27);
            Figure(queue,"/",6,11,BarIvory);
            Figure(queue,Projects("waiting"),27,13,BarIvory);
            var hud=barView["outliner"];
            if(hud?["binding"] is JObject binding)
            {
                var cap=binding["capital"];var labour=binding["labour"];var resource=binding["resources"];
                string kind=(string)binding["kind"];
                string label=kind=="capital"?"Capital":kind=="labour"?"Labour":"Resources and markets";
                var factor=BarBox(lower,36,25);
                Art(factor,kind=="capital"?"ui-ic-coin":kind=="labour"?"ui-rail-workforce":"ui-ic-crate",18,18);
                Figure(factor,"▲",18,11,kind=="resources"?BarIvory:BarGold);
                factor.tooltip=$"Binding factor now · {label}\nCapital · {cap["count"]} unfunded projects costing £{(double)cap["cost"]:N2}"+
                    $"\nLabour · {labour["count"]} buildings with vacancies for at least four weeks and no candidate at the going wage. {labour["quotaStates"]} quota states excluded."+
                    $"\nResources and markets · {resource["short"]} short of inputs, {resource["loss"]} selling below cost.";
            }
            else BarBox(lower,36,25);
            var ring=BarBox(lower,20,20);
            BarAction(ring,"Interest groups and clout",()=>Navigate("interests"));
            if(m["voice"] is JArray groups)
            {
                if(hud?["groups"] is JArray entries)
                    ring.tooltip="Clout and approval\n"+string.Join("\n",entries.Select(x=>$"{x["name"]} · {(double)x["clout"]:P1} · {x["mood"]}"));
                ring.generateVisualContent+=ctx=>{
                    var p=ctx.painter2D;
                    float angle=-90;
                    float total=groups.Sum(group=>Mathf.Max(0,(float?)group["voice"]??0));
                    if(total<=0)return;
                    foreach(var group in groups)
                    {
                        float end=angle+Mathf.Max(0,(float?)group["voice"]??0)*360/total;
                        if(end>angle)
                        {
                            p.strokeColor=GroupInk(group);p.lineWidth=4;
                            p.BeginPath();p.Arc(new Vector2(10,10),7,Angle.Degrees(angle),Angle.Degrees(end));p.Stroke();
                        }
                        angle=end;
                    }
                };
            }
        }

        void RefreshWarnings(JToken m)
        {
            barWarnings.Clear();
            if(m==null)return;
            var r=m["research"];var job=m["jobless"];
            void Warning(string tip,Action go,string art="ui-ic-warning")
            {
                var button=BarBox(barWarnings,28,28);
                button.style.marginLeft=button.style.marginRight=2;
                button.style.backgroundColor=(Color)new Color32(32,21,15,255);
                BarRim(button,BarGold,14);
                button.style.justifyContent=Justify.Center;
                Art(button,art,17,17);
                BarAction(button,tip,go);
            }
            if(r["studying"]?.Type==JTokenType.Null)Warning("Innovation unused · Choose a technology",()=>Open("research"),"ui-research");
            if((double?)job["rate"]>.07 && (int?)job["works"]==0)Warning("Unemployment above 7% · Review public works",()=>Open("budget"));
            if((int?)job["works"]>0)Warning("Public works running · Open Budget",()=>Open("budget"),"ui-ic-crane");
            foreach(var alert in ActiveAlerts().Take(4-barWarnings.childCount))
            {
                var info=alert.Last()["info"];
                var meta=labels["alerts"][alert.Key];
                string severity=(string)info?["sev"]??(string)meta?["sev"];
                string title=(string)info?["title"];
                if(string.IsNullOrWhiteSpace(title))title=(string)meta?["title"];
                if(string.IsNullOrWhiteSpace(title))title="National alert";
                int count=alert.Select(AlertKey).Distinct().Count();
                Warning($"{title} ({count}) · Open Current Situation",()=>ToggleSituation(barSituationAnchor,severity));
            }
        }
    }
}
