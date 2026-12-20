using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        static readonly (string route,string title,string icon)[] RailItems={
            ("laws","Politics","laws"),("state","State","state"),("buildings","Buildings","building"),
            ("markets","Market","market"),("freight","Freight","freight"),("overseas","Overseas","overseas"),
            ("budget","Budget","money"),("workforce","Workforce","workforce"),("population","Population","population"),
            ("radicals","Radicals and Loyalists","radicals"),("research","Technology","techtree"),
            ("verdict","Verdict","verdict"),("why","Why?","why"),("log","Log","log"),("gazette","Gazette","gazette"),
            ("saves","Saves","saves"),("setup","New game","setup"),("menu","Settings","settings")
        };
        string openPanel;
        VisualElement outline;
        JObject lastOutline;
        readonly Stack<string> visits=new Stack<string>();
        bool goingBack;
        static VisualElement Band(VisualElement parent,int height)
        {
            var row=new VisualElement();
            row.style.flexDirection=FlexDirection.Row;
            row.style.alignItems=Align.Center;
            row.style.height=height;
            row.style.flexShrink=0;
            parent.Add(row);
            return row;
        }
        static Label Inscription(VisualElement row,string text,int size,bool bold=false)
        {
            var l=new Label(text);
            l.style.fontSize=size;
            l.style.color=Paper;
            l.style.marginLeft=l.style.marginRight=3;
            l.style.marginTop=l.style.marginBottom=0;
            l.style.unityTextAlign=TextAnchor.MiddleLeft;
            if(bold)l.style.unityFontStyleAndWeight=FontStyle.Bold;
            l.style.textShadow=new TextShadow{offset=new Vector2(0,1),blurRadius=2,color=Color.black};
            row.Add(l);
            return l;
        }
        static void PlaceBox(VisualElement box,float left,float top,float width,float height)
        {
            var s=box.style;
            s.position=Position.Absolute;
            s.left=left;s.top=top;s.width=width;s.height=height;
        }

        static Button Seal(VisualElement root,string key,string title,int diameter,Action action,bool selected=false)
        {
            var b=new Button(action){tooltip=title};
            root.Add(b);
            Enamel(b);
            var s=b.style;
            s.flexShrink=0;
            s.marginLeft=s.marginRight=s.marginTop=s.marginBottom=0;
            s.paddingLeft=s.paddingRight=s.paddingTop=s.paddingBottom=0;
            s.alignItems=Align.Center;
            s.justifyContent=Justify.Center;
            s.width=s.height=diameter;
            s.overflow=Overflow.Hidden;
            Edge(b,selected?new Color32(255,225,137,255):new Color32(165,133,81,255),selected?2:1,diameter/2f);
            s.backgroundImage=Medallion(selected);
            var img=Art(b,key,(int)(diameter*.76f),(int)(diameter*.76f));
            if(img.image==null)b.text=title.Substring(0,1);
            return b;
        }

        // Twin brass scrolls and a leaf at the centre of the frame.
        static void Ornament(VisualElement root)
        {
            var motif=new VisualElement{pickingMode=PickingMode.Ignore};
            motif.style.height=13;
            motif.style.flexShrink=0;
            motif.style.backgroundColor=(Color)new Color32(48,66,88,255);
            motif.generateVisualContent+=ctx=>{
                float w=motif.contentRect.width;
                if(w<10)return;
                var p=ctx.painter2D;
                p.strokeColor=new Color32(169,191,215,255);
                p.lineWidth=1.4f;
                int waves=Mathf.Max(1,Mathf.RoundToInt(w/34));
                float span=w/waves;
                for(int i=0;i<waves;i++){
                    p.BeginPath();p.MoveTo(new Vector2(i*span,7));
                    p.BezierCurveTo(new Vector2((i+.24f)*span,-9),new Vector2((i+.71f)*span,23),new Vector2((i+1)*span,7));p.Stroke();
                }
                foreach(int sign in new[]{-1,1}){
                    Vector2 Pt(float x,float y)=>new Vector2(w/2+sign*x,y);
                    p.lineWidth=2;p.strokeColor=Brass;
                    p.BeginPath();p.MoveTo(Pt(0,12));
                    p.BezierCurveTo(Pt(22,-8),Pt(33,12),Pt(52,4));p.Stroke();
                    p.fillColor=Brass;
                    for(int j=0;j<4;j++){
                        float x=5+j*5;
                        p.BeginPath();p.MoveTo(Pt(x,6));
                        p.BezierCurveTo(Pt(x+9,3),Pt(x+7,13),Pt(x-4,12));p.Fill();
                    }
                }
                p.fillColor=new Color32(246,221,145,255);
                p.BeginPath();p.Arc(new Vector2(w/2,6),4,Angle.Degrees(0),Angle.Degrees(360));p.Fill();
            };
            root.Add(motif);
        }

        void Go(string route)
        {
            if(busy)return;
            switch(route)
            {
                case "desk": Desk();break;
                case "menu": CampaignMenu();Decorate(page);break;
                case "saves": SaveMenu();break;
                case "setup": ConfirmNewGame();break;
                case "planner": Plan(null);break;
                case "alerts": Alerts();Frame("alerts");break;
                case "site": Open("buildings");break;
                default: if(ExtraPages.Contains(route))Navigate(route);else Open(route);break;
            }
        }

        void Previous()
        {
            if(visits.Count==0){Desk();return;}
            goingBack=true;
            Go(visits.Pop());
        }

        partial void MapShortcut(VisualElement root);

        void Desk()
        {
            Pause();
            CloseAtlas();
            page.Clear();
            visits.Clear();
            Frame("desk");
        }

        async void Plan(string type,string state=null)
        {
            var loading=Panel();
            Text(loading,"Reviewing construction sites…");
            try
            {
                var v=await Task.Run(()=>session.Inspect("construction"));
                if(this==null)return;
                if(type!=null)v["pickedType"]=type;
                if(state!=null)v["pickedState"]=state;
                ConstructionPicker(v);
                Frame("planner");
            }
            catch(Exception error){Failed(Panel(),error);}
        }

        void OpenSite(JObject view,string buildingId)
        {
            view["selectedBuilding"]=buildingId;
            var panel=Panel();
            BuildingScreen.Show(panel,setup.Tables,view,cmd=>{session.Issue(cmd);pending="Order queued for settlement.";},()=>Open("buildings"));
            Frame("site");
        }

        void Frame(string route)
        {
            if(session==null)return;
            if(!goingBack && route!="desk" && openPanel!=null && openPanel!=route && openPanel!="desk") visits.Push(openPanel);
            goingBack=false;
            openPanel=route;
            panelWeek=session.Clock.Next.Week;
            outdated=null;
            var content=page.Children().FirstOrDefault(x=>x.name!="plans");
            var plans=page.Q("plans");
            page.Clear();
            var root=actions=new VisualElement();
            root.style.width=Length.Percent(100);
            root.style.flexGrow=1;
            root.style.minHeight=0;
            page.Add(root);
            var scene=Art(root,route switch{
                "markets" or "good" or "trade" or "overseas"=>"bg-market",
                "laws" or "interests" or "radicals" or "diplomacy"=>"bg-politics",
                "research"=>"bg-techtree",_=>"bg-buildings"},1440,810);
            scene.scaleMode=ScaleMode.ScaleAndCrop;
            scene.style.position=Position.Absolute;
            scene.style.width=scene.style.height=Length.Percent(100);
            scene.tintColor=new Color(.67f,.7f,.72f,1);
            var rail=new VisualElement();
            root.Add(rail);
            PlaceBox(rail,0,92,64,0);
            rail.style.height=StyleKeyword.Auto;rail.style.bottom=plans==null?0:140;
            rail.style.alignItems=Align.Center;
            rail.style.justifyContent=Justify.SpaceAround;
            rail.style.backgroundImage=Lacquer(true);
            Edge(rail,new Color32(140,113,68,255),1,0);
            var rank=new Button(()=>Go("verdict")){tooltip="Your rank among the nations · Verdict"};
            rail.Add(rank);Enamel(rank);
            rank.style.width=rank.style.height=plans==null?38:31;
            rank.style.flexShrink=0;
            rank.style.marginTop=rank.style.marginBottom=0;
            rank.style.paddingLeft=rank.style.paddingRight=0;
            rank.style.backgroundImage=Medallion(false);
            Edge(rank,Brass,2,19);
            rank.style.fontSize=16;
            int place=(int?)session.View["statusUI"]?["rank"]??0;
            rank.text=place>0?place.ToString():"–";
            foreach(var entry in RailItems)
            {
                Seal(rail,"ui-nav-"+entry.icon,entry.title,plans==null?33:28,()=>Go(entry.route),route==entry.route);

            }

            outline=new ScrollView();
            root.Add(outline);
            outline.style.position=Position.Absolute;
            outline.style.right=6;outline.style.top=99;outline.style.bottom=plans==null?8:142;
            outline.style.width=245;
            outline.style.backgroundColor=(Color)new Color32(35,34,31,232);
            Edge(outline,new Color32(133,111,74,255));
            lastOutline=null;
            if(route!="desk" && content!=null)
            {
                var box=new VisualElement();
                root.Add(box);
                var s=box.style;
                s.position=Position.Absolute;s.top=92;s.left=64;s.bottom=plans==null?6:140;
                bool side=new[]{"budget","paths","population","workforce","state","good","buildings","markets","interests","radicals","oligs","planner","watch","olmarket","olgoods","alerts","why","drawer","log","gazette"}.Contains(route);
                if(side)s.width=route=="markets"?456:440;else s.right=258;
                s.backgroundImage=Lacquer(true);
                Edge(box,Brass,1,2);
                if(route!="population"&&route!="workforce"&&route!="paths"&&route!="budget")Ornament(box);
                var heading=Band(box,route=="buildings"?58:43);
                heading.style.backgroundImage=Lacquer();
                heading.style.borderBottomWidth=2;
                heading.style.borderBottomColor=Brass;
                heading.style.paddingLeft=heading.style.paddingRight=7;
                Seal(heading,"ui-ic-back","Back",32,Previous);
                var title=RailItems.FirstOrDefault(x=>x.route==route).title??route switch{
                    "planner"=>"Construction","olmarket"=>"Market prices","olgoods"=>"Pinned goods",
                    "oligs"=>"Interest Groups","interests"=>"Interest Groups","registry"=>"Building Registry",
                    "site"=>"Building","watch"=>"Outliner","marketorders"=>"Market orders",
                    "history"=>"National accounts","drawer"=>"Explain","debt"=>"Debt and credit",
                    _=>char.ToUpper(route[0])+route.Substring(1)};
                var center=new VisualElement();
                heading.Add(center);
                center.style.flexGrow=1;center.style.alignItems=Align.Center;
                if(route=="population"||route=="workforce"||route=="paths"||route=="budget")
                {
                    center.style.flexDirection=FlexDirection.Row;
                    center.style.justifyContent=Justify.Center;
                    Art(center,route=="budget"?"ui-ic-coin":route=="paths"?"ui-nav-paths":route=="workforce"?"ui-ic-worker":"ui-ic-people",28,28).style.marginRight=6;
                }
                var caption=Inscription(center,title,21,true);
                caption.style.letterSpacing=.65f;
                if(route=="buildings")
                {
                    var work=session.View["statusUI"]?["works"]?["underway"];
                    var link=Inscription(center,$"{work} buildings under construction   ›",13,true);
                    link.style.color=(Color)new Color32(245,175,107,255);
                    link.RegisterCallback<ClickEvent>(_=>Open("construction"));
                }
                Seal(heading,"ui-ic-close","Close",32,Desk);
                outdated=Control(box,"New weekly report available · Refresh",()=>Go(route));
                outdated.style.display=DisplayStyle.None;
                box.Add(content);
                content.style.width=Length.Percent(100);
                content.style.maxWidth=Length.Percent(100);
                content.style.backgroundColor=Color.clear;
                content.style.flexGrow=1;content.style.minHeight=0;
                content.style.paddingTop=5;content.style.paddingBottom=6;
                content.style.paddingLeft=content.style.paddingRight=7;
                if(route=="buildings")Control(box,"Building Registry",()=>Navigate("registry"));
                Decorate(box);
            }
            if(plans!=null){
                root.Add(plans);plans.style.position=Position.Absolute;plans.style.bottom=0;
                plans.style.width=Length.Percent(100);plans.style.height=140;Decorate(plans);
            }
            else if(route=="desk" || route=="markets" || root.Children().Last().style.width.value.value==440)
                Dock(root);
            if (route == "desk") MapShortcut(root);
            StatusBar(root);
            feedback=Inscription(root,"",13,true);
            feedback.style.position=Position.Absolute;
            feedback.style.top=105;feedback.style.left=Length.Percent(40);feedback.style.maxWidth=430;
            feedback.style.whiteSpace=WhiteSpace.Normal;
            feedback.style.backgroundColor=(Color)new Color32(25,34,43,235);
            feedback.pickingMode=PickingMode.Ignore;
            if(lesson!=0 && route=="desk")
            {
                var guide=new VisualElement();
                root.Add(guide);PlaceBox(guide,70,115,400,200);guide.style.backgroundImage=Lacquer(true);LessonCard(guide);Decorate(guide);
            }
            BindHints(root);
            Refresh();
        }

        int panelWeek;
        Button outdated;

        static void BindHints(VisualElement root)
        {
            var hint=Inscription(root,"",14,true);
            hint.pickingMode=PickingMode.Ignore;
            hint.style.position=Position.Absolute;
            hint.style.display=DisplayStyle.None;
            hint.style.maxWidth=350;
            hint.style.whiteSpace=WhiteSpace.Normal;
            root.RegisterCallback<PointerMoveEvent>(ev=>{
                var target=ev.target as VisualElement;
                while(target!=null && string.IsNullOrEmpty(target.tooltip))target=target.parent;
                if(target==null){hint.style.display=DisplayStyle.None;return;}
                hint.text=target.tooltip;
                hint.style.display=DisplayStyle.Flex;
                var point=root.WorldToLocal(ev.position);
                bool right=point.x>root.layout.width/2, bottom=point.y>root.layout.height/2;
                hint.style.left=right?StyleKeyword.Auto:new StyleLength(point.x+14);
                hint.style.right=right?new StyleLength(root.layout.width-point.x+14):StyleKeyword.Auto;
                hint.style.top=bottom?StyleKeyword.Auto:new StyleLength(point.y+16);
                hint.style.bottom=bottom?new StyleLength(root.layout.height-point.y+12):StyleKeyword.Auto;
            },TrickleDown.TrickleDown);
            root.RegisterCallback<PointerLeaveEvent>(_=>hint.style.display=DisplayStyle.None);
            hint.style.paddingLeft=hint.style.paddingRight=10;hint.style.backgroundImage=Lacquer();
            Edge(hint,Brass);
        }

        void Dock(VisualElement root)
        {
            var dock=Band(root,62);
            dock.style.position=Position.Absolute;dock.style.bottom=0;
            dock.style.left=Length.Percent(50);dock.style.marginLeft=-153;dock.style.width=306;
            dock.style.justifyContent=Justify.SpaceAround;
            dock.style.backgroundImage=Lacquer();
            Edge(dock,Brass,2,22);
            Seal(dock,"ui-nav-paths","National paths",34,()=>Open("paths"));
            Seal(dock,"ui-dock-construction","Buildings",51,()=>Open("buildings"));
            Seal(dock,"ui-dock-laws","Politics",51,()=>Open("laws"));
            Seal(dock,"ui-dock-diplomacy","Diplomacy",51,()=>Open("diplomacy"));
            Seal(dock,"ui-dock-trade","Trade",51,()=>Open("trade"));
            Seal(dock,"ui-nav-why","Explain",34,()=>Navigate("why"));
        }
    }
}
