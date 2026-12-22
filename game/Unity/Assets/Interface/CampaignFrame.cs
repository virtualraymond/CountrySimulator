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
            ("laws","Politics","hud-government"),("state","State","ui-nav-state"),("buildings","Buildings","hud-industry"),
            ("markets","Market","hud-market"),("freight","Freight","ui-nav-freight"),("overseas","Overseas","hud-globe"),
            ("budget","Budget","hud-budget"),("workforce","Workforce","hud-briefcase"),("population","Population","hud-population"),
            ("radicals","Radicals and Loyalists","hud-radicals"),("research","Technology","hud-research"),
            ("verdict","Verdict","hud-prestige"),("log","Log","hud-journal"),("gazette","Gazette","ui-nav-gazette"),
            ("saves","Saves","ui-nav-saves"),("setup","New game · Discard unsaved progress.","ui-nav-setup"),("menu","Settings","ui-nav-settings")
        };
        string openPanel;
        VisualElement outline;
        JObject lastOutline;
        // Back preserves the actual UI Toolkit controls and scroll positions for
        // the current report. Never restore a stale control after settlement.
        sealed class Visit
        {
            public string route, state, selection;
            public VisualElement content, plans;
            public int week, orders;
            public long? figures; // Day of an outdated report, null when current.
            public bool refused; // An order was refused from this outdated report.
            public Action reopen;
        }
        readonly List<Visit> visits=new List<Visit>();
        Visit activeVisit, refreshVisit;
        int shownOrders;

        // Refresh and explicit same-visit reopens can inherit these choices. Store values
        // and stable IDs here, never old report data, controls or callbacks.
        sealed class ReportChoices : Dictionary<Type,object> { }
        sealed class ReportPanel : ScrollView
        {
            internal ReportChoices memory;
        }

        internal static T ReportMemory<T>(VisualElement root) where T:class,new()
        {
            var panel=root as ReportPanel ?? root.GetFirstAncestorOfType<ReportPanel>();
            if(panel==null)return new T();
            panel.memory??=new ReportChoices();
            if(!panel.memory.TryGetValue(typeof(T),out var value))
                panel.memory.Add(typeof(T),value=new T());
            return (T)value;
        }

        // The header, map and order feedback use the accepted publication directly.
        // Re-read only the visible report, preserving history and the user's position.
        bool NeedsReport()
        {
            if (activeVisit?.content?.panel == null || actions?.parent != page ||
                (activeVisit.figures == null && activeVisit.week == session.DisplayDay.Week && activeVisit.orders == session.OrderVersion))
                return false;
            // Do not detach a captured pointer, an editor or a modal mid-interaction.
            var focus=page.focusController?.focusedElement as VisualElement;
            return earthInput?.Dragging!=true && page.panel.GetCapturingElement(PointerId.mousePointerId)==null &&
                situationPopup?.panel==null && page.Q("campaign-help")==null &&
                page.panel.visualTree.Q(className:"unity-base-dropdown")==null &&
                page.Q("context-menu")==null && !(focus is TextField) &&
                focus?.GetFirstAncestorOfType<TextField>()==null && !(focus is DoubleField) &&
                focus?.GetFirstAncestorOfType<DoubleField>()==null;
        }

        void ReloadReport()
        {
            refreshVisit=activeVisit;
            try { activeVisit.reopen(); }
            finally { refreshVisit=null; }
        }
        int navigationVersion;
        bool goingBack;
        // Keep artwork behind the controls and out of pointer picking.
        internal static void ReportPainting(VisualElement host, string key, float opacity)
        {
            var image = new VisualElement { pickingMode = PickingMode.Ignore };
            image.style.position = Position.Absolute;
            image.style.left = image.style.top = image.style.right = image.style.bottom = 0;
            image.style.backgroundImage = Painting(key, true);
            image.style.backgroundSize = new BackgroundSize(BackgroundSizeType.Cover);
            image.style.opacity = opacity;
            host.Add(image);
            image.SendToBack();
        }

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

        // Keep the rim separate from the symbol. Changing state must never resize the
        // button or replace its first child, which is used by compact rail layout.
        const float RailGlyphScale=.62f;
        static void PaintNavigationSeal(Button button,bool hover)
        {
            bool selected=button.ClassListContains("current-seal");
            string frame=!button.enabledInHierarchy?"hud-disabled":selected?"hud-selected":hover?"hud-hover":
                button.ClassListContains("lens-seal")?"hud-lens":"hud-idle";
            button.style.backgroundImage=Painting(frame,true)??Medallion(selected);
        }

        static Button NavigationSeal(VisualElement parent,string key,string title,int diameter,Action action,bool selected,bool lens=false)
        {
            var button=SealButton(parent,title,diameter,action,selected);
            // The selected pointer and the lens crest extend past a circular mask.
            Edge(button,Color.clear,0,0);
            if(lens)button.AddToClassList("lens-seal");
            PaintNavigationSeal(button,false);
            button.RegisterCallback<PointerEnterEvent>(e=>PaintNavigationSeal((Button)e.currentTarget,true));
            button.RegisterCallback<PointerLeaveEvent>(e=>PaintNavigationSeal((Button)e.currentTarget,false));
            int size=Mathf.FloorToInt(diameter*RailGlyphScale);
            var icon=Art(button,key,size,size);
            if(icon.image==null)button.text=title.Substring(0,1);
            return button;
        }

        static Button SealButton(VisualElement root,string title,int diameter,Action action,bool selected)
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
            s.backgroundColor=Color.clear;
            if(selected)b.AddToClassList("current-seal");
            return b;
        }

        static Button Seal(VisualElement root,string key,string title,int diameter,Action action,bool selected=false,bool lawHeader=false)
        {
            var b=SealButton(root,title,diameter,action,selected);
            var s=b.style;
            Edge(b,Color.clear,0,diameter/2f);
            // Preserve the enamel disc's engraved detail above 48 physical pixels at 4K.
            if(key.StartsWith("action-",StringComparison.Ordinal) && Painting(key,diameter>=25) is Texture2D disc)
            {
                s.backgroundImage=disc;
                if(diameter>=25)
                {
                    Edge(b,selected?Brass:(Color)new Color32(118,111,95,255),1,diameter/2f);
                    s.borderTopColor=selected?Brass:(Color)new Color32(184,168,135,255);
                    s.borderBottomColor=(Color)new Color32(122,99,68,255);
                }
                return b;
            }
            if(lawHeader && Resources.Load<Texture2D>("LawIcons/round-button-base-01") is Texture2D plate &&
                Resources.Load<Texture2D>(key=="ui-ic-back"?"LawIcons/back-arrow-01":"LawIcons/close-x-01") is Texture2D glyph)
            {
                s.backgroundImage=plate;
                var mark=new Image{image=glyph,scaleMode=ScaleMode.ScaleToFit,pickingMode=PickingMode.Ignore};
                mark.style.width=mark.style.height=diameter*.52f;
                b.Add(mark);
                return b;
            }
            s.backgroundImage=Medallion(selected);
            if(key=="ui-ic-close"||key=="ui-ic-back")
            {
                b.generateVisualContent+=context=>{
                    var p=context.painter2D;
                    var middle=new Vector2(b.layout.width/2,b.layout.height/2);
                    p.lineCap=LineCap.Round;
                    for(int pass=0;pass<3;pass++){
                        float dy=pass==0?1:pass==1?0:-.6f;
                        Vector2 Pt(float x,float y)=>middle+new Vector2(.86f*x,.86f*y+dy);
                        p.lineWidth=pass==0?3.3f:pass==1?2.7f:1;
                        p.strokeColor=pass==0?new Color32(14,11,8,255):pass==1?Brass:new Color32(255,225,165,255);
                        if(key=="ui-ic-close"){
                            p.BeginPath();p.MoveTo(Pt(-6,-6));p.LineTo(Pt(6,6));p.Stroke();
                            p.BeginPath();p.MoveTo(Pt(6,-6));p.LineTo(Pt(-6,6));p.Stroke();
                        }else{
                            p.BeginPath();p.MoveTo(Pt(-7,-3));p.BezierCurveTo(Pt(4,-8),Pt(12,4),Pt(1,8));p.Stroke();
                            p.BeginPath();p.MoveTo(Pt(-4,-8));p.LineTo(Pt(-8,-3));p.LineTo(Pt(-2,0));p.Stroke();
                        }
                    }
                };
            }
            else
            {
                var img=Art(b,key,(int)(diameter*.73f),(int)(diameter*.73f));
                if(img.image==null)b.text=title.Substring(0,1);
            }
            return b;
        }

        // Three passes share the same curves, offset like the edges of a casting.
        static void Ornament(VisualElement heading)
        {
            heading.generateVisualContent+=ctx=>{
                float w=heading.layout.width,h=heading.layout.height;
                if(w<180||h<30)return;
                var p=ctx.painter2D;
                p.lineCap=LineCap.Round;
                // Porcelain shoulders. Each spray curves away from the inner field.
                foreach(int mirror in new[]{0,1}){
                    Vector2 Shoulder(float x,float y)=>new Vector2(mirror==0?x:w-x,y);
                    var at=Shoulder(0,0);
                    p.BeginPath();p.MoveTo(at);p.LineTo(Shoulder(w/2,0));p.LineTo(Shoulder(w/2,10));
                    p.LineTo(Shoulder(70,10));p.BezierCurveTo(Shoulder(45,10),Shoulder(48,24),Shoulder(27,30));
                    p.LineTo(Shoulder(0,h/2));p.ClosePath();p.fillColor=new Color32(209,204,190,255);p.Fill();
                    // Fanned leaves share a stem tucked behind each button.
                    for(int layer=0;layer<3;layer++){
                        float lift=layer==0?1.15f:layer==1?0:-.45f;
                        Color porcelain=layer==0?new Color32(63,77,97,255):layer==1?new Color32(116,134,159,255):new Color32(168,182,200,255);
                        p.fillColor=p.strokeColor=porcelain;
                        p.lineWidth=layer==2?.5f:1.6f;
                        Vector2 L(float x,float y)=>Shoulder(x,y+lift);
                        p.BeginPath();p.MoveTo(L(18,26));p.QuadraticCurveTo(L(26,9),L(56,6));p.Stroke();
                        for(int i=0;i<6;i++){
                            float u=5+i*6.7f,v=12-i*.99f;
                            Vector2 Leaf(float x,float y)=>L(u+x,v+y);
                            p.BeginPath();p.MoveTo(Leaf(13,11-i*1.22f));
                            p.BezierCurveTo(Leaf(11,6-i*.55f),Leaf(-2,6),Leaf(0,1));
                            p.BezierCurveTo(Leaf(1,-2),Leaf(6,2),Leaf(6,3));
                            p.QuadraticCurveTo(Leaf(8,-1),Leaf(13,11-i*1.22f));p.Fill();
                        }
                        p.BeginPath();p.MoveTo(L(40,10));p.BezierCurveTo(L(50,5),L(63,3),L(58,8));
                        p.QuadraticCurveTo(L(55,10),L(54,7));p.Stroke();
                    }
                    for(float x=69;x<w/2-47;x+=23){
                        p.lineWidth=1.1f;
                        p.strokeColor=new Color32(103,120,149,255);
                        p.BeginPath();p.MoveTo(Shoulder(x,8));p.BezierCurveTo(Shoulder(x+8,8),Shoulder(x+9,3),Shoulder(x+16,5));
                        p.QuadraticCurveTo(Shoulder(x+21,8),Shoulder(x+15,7));p.Stroke();
                        p.fillColor=new Color32(128,145,174,255);
                        p.BeginPath();p.MoveTo(Shoulder(x,8));p.QuadraticCurveTo(Shoulder(x+1,4),Shoulder(x+8,5));
                        p.QuadraticCurveTo(Shoulder(x+6,8),Shoulder(x,8));p.Fill();
                    }
                }
                // Recessed enamel with an inset panel edge and swept spandrels.
                for(int pass=0;pass<3;pass++){
                    float dy=pass==0?1.4f:pass==1?0:-.65f;
                    p.strokeColor=pass==0?new Color32(25,15,9,235):pass==1?new Color32(170,123,55,255):new Color32(251,222,152,255);
                    p.fillColor=p.strokeColor;
                    float thick=pass==0?3.3f:pass==1?2.25f:.65f;
                    p.lineWidth=thick;
                    foreach(float sign in new[]{-1f,1f}){
                        Vector2 At(float x,float y)=>new Vector2(sign<0?w-x:x,y+dy);
                        Vector2 Crest(float x,float y)=>new Vector2(w*.5f+x*sign,y+dy);
                        foreach(int edge in new[]{0,1}){
                            Vector2 Q(float x,float y)=>At(x,edge==0?y:h-y);
                            p.BeginPath();p.MoveTo(Q(1,1.4f));p.LineTo(Q(w/2,1.4f));p.Stroke();
                            if(edge==0){
                                p.BeginPath();p.MoveTo(At(1,h/2));p.LineTo(At(27,30));
                                p.BezierCurveTo(At(48,24),At(45,10),At(70,10));p.LineTo(At(w/2-17,10));p.Stroke();
                                continue;
                            }
                            p.BeginPath();p.MoveTo(Q(2,h/2));p.BezierCurveTo(Q(2,5),Q(13,6),Q(31,6));
                            p.LineTo(Q(w/2-23,6));p.Stroke();
                            p.BeginPath();p.MoveTo(Q(22,7));
                            p.BezierCurveTo(Q(43,5),Q(39,21),Q(59,13));
                            p.BezierCurveTo(Q(72,7),Q(68,20),Q(62,16));p.Stroke();
                            p.BeginPath();p.MoveTo(Q(43,12));p.BezierCurveTo(Q(46,7),Q(52,8),Q(57,9));
                            p.QuadraticCurveTo(Q(50,13),Q(43,12));p.Fill();
                            p.BeginPath();p.MoveTo(Q(39,12));p.QuadraticCurveTo(Q(45,17),Q(55,18));
                            p.QuadraticCurveTo(Q(42,21),Q(39,12));p.Fill();
                        }
                        p.BeginPath();p.MoveTo(Crest(0,16));p.BezierCurveTo(Crest(12,4),Crest(20,15),Crest(32,7));p.Stroke();
                        for(int i=0;i<4;i++){
                            float x=4+4*i;
                            p.BeginPath();p.MoveTo(Crest(x,11-i*.5f));
                            p.QuadraticCurveTo(Crest(x+2,5),Crest(x+7,3));p.QuadraticCurveTo(Crest(x+6,9),Crest(x,11-i*.5f));p.Fill();
                        }
                        p.BeginPath();p.MoveTo(Crest(0,h-9));p.LineTo(Crest(8,h-5));p.LineTo(Crest(27,h-6));p.Stroke();
                        p.BeginPath();p.MoveTo(Crest(0,16));p.LineTo(Crest(8,3));p.LineTo(Crest(0,3));p.Fill();
                    }
                }
                p.fillColor=new Color32(44,99,99,255);
                p.BeginPath();p.Arc(new Vector2(w/2,6),3,Angle.Degrees(0),Angle.Degrees(360));p.Fill();
                p.fillColor=Paper;
                p.BeginPath();p.Arc(new Vector2(w/2-1,5),1,Angle.Degrees(0),Angle.Degrees(360));p.Fill();
            };
        }

        const int RailCaptionWidth=176;
        static readonly ushort[] RailFadeIndices={0,2,1,1,2,3,2,4,3,3,4,5};

        // A passive overlay keeps the compact seals as the only focus and click targets.
        static void BindRailCaptions(VisualElement root,VisualElement rail)
        {
            rail.name="campaign-rail";
            VisualElement captions=null;
            void Align()
            {
                if(captions?.parent==null)return;
                PlaceBox(captions,rail.layout.xMax,rail.layout.y,RailCaptionWidth,rail.layout.height);
                for(int i=0;i<captions.childCount;i++)
                {
                    var seal=rail[i+1].layout;
                    PlaceBox(captions[i],0,seal.y,RailCaptionWidth,seal.height);
                }
                captions.MarkDirtyRepaint();
            }
            rail.RegisterCallback<GeometryChangedEvent>(_=>Align());
            rail.RegisterCallback<PointerEnterEvent>(ev=>{
                if(ev.pointerType==UnityEngine.UIElements.PointerType.touch || captions?.parent!=null)return;
                if(captions==null)
                {
                    captions=new VisualElement{name="rail-captions",pickingMode=PickingMode.Ignore};
                    for(int i=0;i<RailItems.Length;i++)
                    {
                        var item=RailItems[i];
                        var label=Inscription(captions,item.route=="setup"?"New game":item.title,13);
                        label.pickingMode=PickingMode.Ignore;
                        label.style.marginLeft=0;
                        label.style.paddingLeft=6;
                        if(rail[i+1].ClassListContains("current-seal"))label.style.color=BarGold;
                    }
                    captions.generateVisualContent+=ctx=>{
                        var pen=ctx.painter2D;
                        pen.strokeColor=new Color32(181,148,92,124);
                        pen.lineWidth=.7f;
                        for(int i=1;i<rail.childCount;i++)
                        {
                            var rect=rail[i].layout;
                            if(!(rect.height>0))continue;
                            var mesh=ctx.Allocate(6,12);
                            for(int j=0;j<3;j++)
                            {
                                float x=j==0?0:j==1?RailCaptionWidth-44:RailCaptionWidth;
                                var tint=new Color32(26,23,20,(byte)(j==0?250:j==1?226:0));
                                mesh.SetNextVertex(new Vertex{position=new Vector3(x,rect.y,Vertex.nearZ),tint=tint});
                                mesh.SetNextVertex(new Vertex{position=new Vector3(x,rect.yMax,Vertex.nearZ),tint=tint});
                            }
                            mesh.SetAllIndices(RailFadeIndices);
                            pen.BeginPath();pen.MoveTo(new Vector2(0,rect.yMax));
                            pen.LineTo(new Vector2(RailCaptionWidth-44,rect.yMax));pen.Stroke();
                        }
                    };
                }
                root.Add(captions);
                Align();
            });
            rail.RegisterCallback<PointerLeaveEvent>(_=>captions?.RemoveFromHierarchy());
        }

        static void RailTrim(VisualElement rail)
        {
            rail.generateVisualContent+=ctx=>{
                var p=ctx.painter2D;
                float h=rail.layout.height,w=rail.layout.width;
                foreach(float side in new[]{1f,-1f}){
                    Vector2 At(float x,float y)=>new Vector2(side>0?x:w-x,y);
                    p.strokeColor=new Color32(95,65,33,255);p.lineWidth=4;
                    p.BeginPath();p.MoveTo(At(3,0));p.LineTo(At(3,h));p.Stroke();
                    p.strokeColor=new Color32(210,181,124,255);p.lineWidth=.8f;
                    p.BeginPath();p.MoveTo(At(2,0));p.LineTo(At(2,h));p.Stroke();
                    foreach(var b in rail.Children()){
                        float y=b.layout.center.y,r=b.layout.width/2;
                        if(!float.IsFinite(y)||!float.IsFinite(r))continue;
                        bool on=b.ClassListContains("current-seal");
                        p.strokeColor=on?new Color32(255,223,142,255):new Color32(146,113,62,255);
                        p.lineWidth=on?2:1;
                        p.BeginPath();p.MoveTo(At(4,y+r));
                        p.BezierCurveTo(At(6,y+r*.5f),At(w/2-r-2,y+r*.7f),At(w/2-r-1,y));
                        p.BezierCurveTo(At(w/2-r-2,y-r*.7f),At(6,y-r*.5f),At(4,y-r));p.Stroke();
                        // Engraved leaves fill the recesses between the enamel discs.
                        if(r>=12){
                            float tip=y-r+1;
                            p.fillColor=on?new Color32(245,209,133,255):new Color32(165,127,72,255);
                            p.BeginPath();p.MoveTo(At(4,tip));
                            p.BezierCurveTo(At(7,tip+1),At(9,tip-1),At(12,tip));
                            p.BezierCurveTo(At(8,tip+1),At(6,tip+4),At(4,tip+5));
                            p.ClosePath();p.Fill();
                            p.strokeColor=new Color32(229,199,138,255);p.lineWidth=.65f;
                            p.BeginPath();p.MoveTo(At(4,tip+4));p.LineTo(At(8,tip+1));p.Stroke();
                        }
                        if(on){
                            p.fillColor=p.strokeColor;
                            p.BeginPath();p.MoveTo(At(3,y-5));p.LineTo(At(9,y));p.LineTo(At(3,y+5));p.Fill();
                        }
                    }
                }
            };
        }

        void Go(string route)
        {
            // Report routes reach ReadReport, which serves or defers them itself.
            if(route is "menu" or "saves" or "setup" or "planner" or "alerts" && Defer(()=>Go(route),route))return;
            switch(route)
            {
                case "desk": Desk();break;
                case "menu": CampaignMenu();Decorate(page);break;
                case "saves": SaveMenu();break;
                case "setup": NewGame();break;
                case "assets": Open("budget","assets");break;
                case "planner": Plan(null);break;
                case "alerts": Alerts();Frame("alerts");break;
                case "site": Open("buildings");break;
                default: if(ExtraPages.Contains(route))Navigate(route);else Open(route);break;
            }
        }

        // Visual order puts dialogs above reports. Bindings survive cached
        // visits and expire with their controls.
        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<VisualElement,Action> backActions=new();
        internal static void BindBack(VisualElement layer,Action back)
        {
            backActions.Add(layer,back);
            layer.AddToClassList("navigation-back");
        }

        Action CurrentBack()
        {
            var layers=page.Query<VisualElement>(className:"navigation-back").ToList();
            for(int i=layers.Count-1;i>=0;i--)
            {
                var node=layers[i];
                while(node!=null && node.resolvedStyle.display!=DisplayStyle.None)node=node.parent;
                if(node==null && backActions.TryGetValue(layers[i],out var action))return action;
            }
            return null;
        }

        void Back()=>HandleBack(CurrentBack());

        void HandleBack(Action back)
        {
            if(Exclusive)
            {
                if(back!=null)Defer(()=>{ if(CurrentBack()==back)back(); });
                return;
            }
            if(opening!=null && back!=Previous && back!=Desk)
            {
                CancelNavigation();
                Refresh();
            }
            back?.Invoke();
        }

        void Remember(string route,string selection=null)
        {
            if(!goingBack && route!="desk" && activeVisit!=null &&
                (activeVisit.route!=route || activeVisit.selection!=selection))
            {
                visits.Add(activeVisit);
                if(visits.Count>20)visits.RemoveAt(0);
            }
            goingBack=false;
        }

        // Set only while calling reopen. The callbacks belong to that one read,
        // including its retries, and disappear if another destination supersedes it.
        Visit reopeningBack;
        Action<JObject> BackMount(Action<JObject> show,out Func<Exception,bool> recover)
        {
            recover=null;
            return reopeningBack==null?show:PendingBackMount(reopeningBack,show,out recover);
        }

        Action<JObject> PendingBackMount(Visit target,Action<JObject> show,out Func<Exception,bool> recover)
        {
            var origin=activeVisit;
            bool Current()=>visits.Count!=0 && visits[visits.Count-1]==target;
            recover=error=>{
                if(!Current())return false;
                // A read failure leaves the old panel mounted. Never reattach a
                // detached panel that may predate an order or a settlement.
                activeVisit=origin;
                if(origin?.content?.panel==null)return false;
                Debug.LogException(error);
                Refresh();
                feedback.text="Could not return to the previous report. "+error.Message;
                return true;
            };
            return view=>{
                if(!Current() || activeVisit!=origin)return;
                goingBack=true;
                try { show(view); }
                finally { goingBack=false; }
                if(!Current() || activeVisit==origin || activeVisit?.route!=target.route)return;
                visits.RemoveAt(visits.Count-1);
                LessonEvent("back");
            };
        }

        void Previous()
        {
            if(Exclusive && Defer(Previous))return;
            CancelNavigation();
            if(visits.Count==0){Desk();return;}
            var previous=visits[visits.Count-1];
            bool stale=previous.week!=session.DisplayDay.Week || previous.orders!=session.OrderVersion || previous.figures!=null ||
                previous.content==null;
            if(stale && previous.route is ("good" or "buildings" or "population" or "budget" or "trade"))
            {
                reopeningBack=previous;
                try { previous.reopen(); }
                finally { reopeningBack=null; }
                return;
            }
            visits.RemoveAt(visits.Count-1);
            LessonEvent("back");
            goingBack=true;
            if(stale)
            {
                if(previous.route=="construction" && previous.content!=null)
                    Open("construction",null,previous.content);
                else previous.reopen();
                return;
            }
            page.Clear();
            page.Add(previous.content);
            if(previous.plans!=null)page.Add(previous.plans);
            if(previous.route=="state") keyboardState=previous.state;
            activeVisit=null;
            Frame(previous.route,previous.reopen,previous.selection);
        }

        partial void MountAtlas(VisualElement root, bool desk);

        void Desk()
        {
            if(Exclusive && Defer(Desk))return;
            CancelNavigation();
            page.Clear();
            visits.Clear();
            activeVisit=null;
            Frame("desk");
        }

        void Plan(string type,string state=null)
        {
            ReadReport("construction-planner",v=>{
                if(type!=null)v["pickedType"]=type;
                if(state!=null)v["pickedState"]=state;
                ConstructionPicker(v);
                Frame("planner",()=>Plan(type,state));
            });
        }

        void ShowSite(JObject view,string buildingId,JObject record)
        {
            LessonEvent("open",new {screen="building"});
            var panel=Panel();
            // The site shows settled levels and ownership. Keep the local
            // confirmation until publication or another report invalidation.
            BuildingScreen.Show(panel,setup.Tables,view,cmd=>{IssueLocal(cmd,"site");pending="Order queued for settlement.";},Previous,this,record,buildingId:buildingId);
            Frame("site",()=>Open("buildings","site:"+buildingId),buildingId);
        }

        void QueueHeading(VisualElement box,Texture2D frame)
        {
            var heading=Band(box,80);
            heading.name="construction-heading";
            QueueFrameArt(heading,frame);
            var title=Inscription(heading,"<size=26>C</size>ONSTRUCTION",19);
            title.name="construction-title";
            title.pickingMode=PickingMode.Ignore;
            title.enableRichText=true;
            title.style.position=Position.Absolute;
            title.style.left=title.style.right=48;
            title.style.top=23;
            title.style.height=34;
            title.style.unityTextAlign=TextAnchor.MiddleCenter;
            title.style.unityFontDefinition=FontDefinition.FromFont(Resources.Load<Font>("PlayfairDisplay-Regular")??displayFace);
            title.style.color=(Color)new Color32(255,246,222,255);
            title.style.unityTextOutlineColor=(Color)new Color32(19,14,10,240);
            title.style.unityTextOutlineWidth=.45f;
            title.style.textShadow=new TextShadow{offset=new Vector2(0,1),blurRadius=1,color=Color.black};
            void ActionSeal(string key,string tip,Action action,float left)
            {
                var face=QueueLayer("cq-header-button-base-01");
                var glyph=QueueLayer(key=="ui-ic-back"?"cq-header-back-glyph-01":"cq-header-close-glyph-01");
                bool painted=face!=null && glyph!=null;
                // The original Seal draws its own back/close glyph via generateVisualContent.
                var button=Seal(heading,painted?"ui-ic-coin":key,tip,42,action);
                if(painted)
                {
                    button.Clear();
                    button.text="";
                    button.style.backgroundImage=face;
                    int side=key=="ui-ic-back"?21:17;
                    button.Add(new Image{image=glyph,scaleMode=ScaleMode.ScaleToFit,pickingMode=PickingMode.Ignore,
                        style={width=side,height=side}});
                }
                PlaceBox(button,left,23,42,42);
                button.RegisterCallback<PointerEnterEvent>(_=>button.style.scale=new Scale(new Vector3(1.05f,1.05f,1)));
                button.RegisterCallback<PointerLeaveEvent>(_=>button.style.scale=StyleKeyword.Null);
            }
            ActionSeal("ui-ic-back","Back",Back,4);
            ActionSeal("ui-ic-close","Close",Desk,389);
        }

        void DirectoryHeading(VisualElement box,Texture2D frame)
        {
            var heading=Band(box,84);
            heading.name="directory-heading";
            heading.style.backgroundImage=frame;
            Button Hit(string name,string tip,Action action,float left,float top,float width,float height)
            {
                var button=new Button(action){name=name,tooltip=tip};
                heading.Add(button);
                button.AddToClassList("enamel");
                PlaceBox(button,left,top,width,height);
                var style=button.style;
                style.paddingTop=style.paddingBottom=style.paddingLeft=style.paddingRight=0;
                style.marginTop=style.marginBottom=style.marginLeft=style.marginRight=0;
                style.backgroundImage=StyleKeyword.None;
                style.backgroundColor=Color.clear;
                Edge(button,Color.clear,0,height/2);
                button.RegisterCallback<PointerEnterEvent>(_=>style.backgroundColor=(Color)new Color32(255,222,147,35));
                button.RegisterCallback<PointerLeaveEvent>(_=>style.backgroundColor=Color.clear);
                return button;
            }
            var back=Seal(heading,"ui-ic-back","Back",42,Back);
            back.name="directory-back";
            PlaceBox(back,4,25,42,42);
            var close=Seal(heading,"ui-ic-close","Close",42,Desk);
            close.name="directory-close";
            PlaceBox(close,389,25,42,42);

            var title=Inscription(heading,"<size=26>B</size>UILDINGS",21);
            title.name="directory-title";
            title.pickingMode=PickingMode.Ignore;
            title.enableRichText=true;
            title.style.position=Position.Absolute;
            title.style.left=title.style.right=48;
            title.style.top=21;
            title.style.height=34;
            title.style.unityTextAlign=TextAnchor.MiddleCenter;
            title.style.unityFontDefinition=FontDefinition.FromFont(Resources.Load<Font>("PlayfairDisplay-Regular")??displayFace);
            title.style.color=(Color)new Color32(255,246,222,255);
            title.style.unityTextOutlineColor=(Color)new Color32(19,14,10,240);
            title.style.unityTextOutlineWidth=.45f;
            title.style.textShadow=new TextShadow{offset=new Vector2(0,1),blurRadius=1,color=Color.black};

            string units=directoryQueuedLevels==1?"Level":"Levels";
            string waiting=directoryUnfunded>0?$"  ·  {directoryUnfunded} unfunded":"";
            var queue=Hit("directory-queue",$"Open construction queue · {directoryQueuedLevels:N2} levels{waiting}",
                ()=>Open("construction"),56,54,326,25);
            queue.style.flexDirection=FlexDirection.Row;
            queue.style.justifyContent=Justify.Center;
            queue.style.alignItems=Align.Center;
            int size=waiting.Length>0?12:15;
            var count=Inscription(queue,directoryQueuedLevels.ToString("#,0.##"),size,true);
            count.pickingMode=PickingMode.Ignore;
            var label=Inscription(queue,units+" Under Construction"+waiting,size,true);
            label.pickingMode=PickingMode.Ignore;
            label.style.color=(Color)new Color32(246,166,85,255);
            Art(queue,"action-queue-arrow",22,22);
        }

        void Frame(string route,Action reopen=null,string selection=null)
        {
            if(session==null)return;
            // A local redraw of an outdated report stays outdated. Map and alerts draw live data.
            var figures=mounting?mountDay:refreshVisit==null && route is not ("desk" or "map" or "lens" or "alerts")?activeVisit?.figures:null;
            if(refreshVisit==null)Remember(route,selection);
            openPanel=route;
            int panelWeek=session.DisplayDay.Week;
            var content=page.Children().FirstOrDefault(x=>x.name!="plans");
            var plans=page.Q("plans");
            reopen??=()=>Go(route);
            activeVisit=route=="desk"?null:new Visit{route=route,selection=selection,week=panelWeek,orders=session.OrderVersion,figures=figures,content=content,plans=plans,
                refused=!mounting && figures!=null && activeVisit?.refused==true,reopen=reopen,
                state=route=="state"?keyboardState:null};
            page.Clear();
            var root=actions=new VisualElement();
            root.AddToClassList("campaign-frame");
            root.style.opacity=1f;
            root.style.width=Length.Percent(100);
            root.style.flexGrow=1;
            root.style.minHeight=0;
            page.Add(root);
            if (setup.UsesEarthAtlas)
            {
                try { MountAtlas(root, route == "desk"); }
                catch (Exception error) { Failed(Panel(), error); return; }
            }
            else
            {
                var scene=Art(root,route switch{
                    "markets" or "good" or "trade" or "overseas"=>"bg-market",
                    "laws" or "interests" or "radicals" or "diplomacy"=>"bg-politics",
                    "research"=>"bg-techtree",_=>"bg-buildings"},1440,810);
                scene.scaleMode=ScaleMode.ScaleAndCrop;
                scene.style.position=Position.Absolute;
                scene.style.width=scene.style.height=Length.Percent(100);
                scene.tintColor=new Color(.67f,.7f,.72f,1);
            }
            var rail=new VisualElement();
            root.Add(rail);
            PlaceBox(rail,0,64,41,0);
            rail.style.height=StyleKeyword.Auto;rail.style.bottom=plans==null?0:140;
            rail.style.alignItems=Align.Center;
            // Cap the pitch on tall screens. Short windows still size the buttons from available height.
            rail.style.maxHeight=(RailItems.Length+1)*(plans==null?37:31)+4;
            rail.style.justifyContent=Justify.SpaceAround;
            rail.style.backgroundImage=Lacquer(true);
            Edge(rail,new Color32(140,113,68,255),1,0);
            RailTrim(rail);
            BindRailCaptions(root,rail);
            // Keep every command reachable at high UI zoom and in short windows.
            rail.RegisterCallback<GeometryChangedEvent>(ev=>{
                int diameter=Mathf.Clamp(Mathf.FloorToInt((ev.newRect.height-4)/(RailItems.Length+1)),16,plans==null?34:28);
                for(int i=0;i<rail.childCount;i++)
                {
                    var button=rail[i];
                    if(button.style.width.value.value==diameter)continue;
                    button.style.width=button.style.height=diameter;
                    if(i==0)button.style.fontSize=Mathf.Min(16,diameter*.48f);
                    if(button.childCount>0 && button[0] is Image icon)
                        icon.style.width=icon.style.height=Mathf.Floor(diameter*RailGlyphScale);
                }
            });
            var rank=new Button(()=>Go("verdict")){tooltip="Your rank among the nations · Verdict"};
            rail.Add(rank);Enamel(rank);
            rank.style.width=rank.style.height=plans==null?34:28;
            rank.style.flexShrink=0;
            rank.style.marginTop=rank.style.marginBottom=0;
            rank.style.paddingLeft=rank.style.paddingRight=0;
            rank.style.backgroundColor=Color.clear;
            rank.style.backgroundImage=Painting("hud-rank",true)??Medallion(false);
            rank.style.paddingTop=0;
            rank.style.paddingBottom=3;
            Edge(rank,Color.clear,0,0);
            rank.style.fontSize=16;
            int place=(int?)session.View["statusUI"]?["rank"]??0;
            rank.text=place>0?place.ToString():"–";
            foreach(var entry in RailItems)
            {
                var button=NavigationSeal(rail,entry.icon,entry.title,plans==null?34:28,()=>{
                    if(entry.route=="laws")Open("laws","overview");
                    else Go(entry.route);
                },route==entry.route);
                ContextLink(button,entry.route);

            }

            outline=new ScrollView();
            root.Add(outline);
            outline.style.position=Position.Absolute;
            outline.style.right=6;outline.style.top=70;outline.style.bottom=plans==null?8:142;
            outline.style.width=268;
            bool wide=route is "laws" or "research" or "registry" or "census";
            if(wide)outline.style.display=DisplayStyle.None;
            outline.style.backgroundColor=(Color)new Color32(35,34,31,232);
            Edge(outline,new Color32(133,111,74,255));
            lastOutline=null;
            VisualElement sidePanel=null;
            if(route!="desk" && content!=null) ReportBox(route,content,reopen);
            void ReportBox(string route,VisualElement content,Action reopen)
            {
                if(content.name=="national-overview")
                {
                    outline.style.display=DisplayStyle.None;
                    root.Add(content);
                    return;
                }
                var box=new VisualElement();
                root.Add(box);
                var s=box.style;
                s.position=Position.Absolute;s.top=64;s.left=41;s.bottom=plans==null?6:140;
                bool side=new[]{"map","lens","budget","paths","population","workforce","state","good","site","buildings","construction","markets","marketorders","trade","diplomacy","freight","overseas","interests","radicals","oligs","planner","watch","olmarket","olgoods","alerts","events","debt","log","gazette"}.Contains(route);
                if(side)sidePanel=box;
                if(side)s.width=route is "markets" or "marketorders" or "trade" or "diplomacy" or "freight" or "overseas"?456:440;else s.right=wide?30:280;
                s.backgroundImage=Lacquer(true);
                Edge(box,new Color32(121,95,59,255),1,1);
                bool compact=route=="planner";
                int bandHeight=route switch {
                    "planner"=>36, "buildings" or "population" or "workforce"=>80,
                    "laws" or "research" or "registry" or "census"=>68, "watch" or "alerts"=>52,
                    _=>62
                };
                BindBack(box,Previous);
                if(route=="buildings" && Painting("bg-directory-header",true) is Texture2D frameArt)
                    DirectoryHeading(box,frameArt);
                else if(route=="construction" && Painting("bg-directory-header",true) is Texture2D queueFrame)
                    QueueHeading(box,queueFrame);
                else
                {
                    var heading=Band(box,bandHeight);
                    heading.style.backgroundImage=Lacquer();
                    bool illustrated = route is "budget" or "population" or "research";
                    if (illustrated)
                    {
                        var painting = route == "budget" ? "bn-bank" : route == "population" ? "bn-workers" : "bn-laboratory";
                        ReportPainting(heading, painting, .46f);
                    }
                    if(!compact)Ornament(heading);
                    else Edge(heading,new Color32(157,132,84,255),1,0);
                    heading.style.borderBottomWidth=1;
                    heading.style.borderBottomColor=Brass;
                    heading.style.paddingLeft=heading.style.paddingRight=7;
                    Seal(heading,"ui-ic-back","Back",compact?27:39,Back,lawHeader:route=="laws");
                    var title=RailItems.FirstOrDefault(x=>x.route==route).title??route switch{
                        "lens"=>"Map", "planner"=>"Construction","olmarket"=>"Market prices","olgoods"=>"Pinned goods",
                        "oligs"=>"Interest Groups","interests"=>"Interest Groups","registry"=>"Building Registry","census"=>"Census Data",
                        "site"=>"Building","watch"=>"Outliner","marketorders"=>"Market orders",
                        "history"=>"National accounts","debt"=>"Debt and credit",
                        _=>char.ToUpper(route[0])+route.Substring(1)};
                    if(route=="state"&&keyboardState!=null)
                        title=(string)setup.Tables.Find("states",keyboardState)?["name"]??title;
                    var center=new VisualElement();
                    heading.Add(center);
                    center.style.flexGrow=1;center.style.alignItems=Align.Center;
                    if(route=="population"||route=="workforce"||route=="paths"||route=="budget"||route=="markets"||route=="marketorders"||route=="trade"||route=="research")
                    {
                        center.style.flexDirection=FlexDirection.Row;
                        center.style.justifyContent=Justify.Center;
                        if(route=="markets"||route=="marketorders"||route=="trade")NationBanner(center,nation,39,26).style.marginRight=7;
                        else if(route=="research")Art(center,"ui-ic-bulb",28,28).style.marginRight=6;
                        else Art(center,route=="budget"?"ui-ic-coin":route=="paths"?"ui-nav-paths":route=="workforce"?"ui-ic-worker":"ui-ic-people",28,28).style.marginRight=6;
                    }
                    center.style.paddingTop=compact?0:5;
                    int size=compact?17:title.Length>21?15:title.Length>15?18:23;
                    var caption=Inscription(center,compact?"Construction Interaction":route=="research"?"Technology Tree":title,size);
                    caption.style.unityFontDefinition=FontDefinition.FromFont(displayFace);
                    caption.style.unityTextOutlineColor=(Color)new Color32(25,19,17,210);
                    caption.style.unityTextOutlineWidth=.11f;
                    caption.style.unityFontStyleAndWeight=FontStyle.Bold;
                    caption.style.unityTextAlign=TextAnchor.MiddleCenter;
                    caption.style.color=(Color)new Color32(255,247,220,255);
                    caption.style.textShadow=new TextShadow{offset=new Vector2(0,1.5f),blurRadius=1.1f,color=Color.black};
                    caption.style.letterSpacing=.55f;
                    if (illustrated && lesson == 0)
                    {
                        var summary = new Button(() => OpenOverview(route)) {
                            name = "national-summary", text = "Summary",
                            tooltip = route == "budget" ? "Compare national receipts and spending" :
                                route == "population" ? "Compare strata and professions" : "Explore research paths"
                        };
                        heading.Add(summary);
                        Enamel(summary);
                        summary.style.fontSize = 14;
                        summary.style.height = 32;
                        summary.style.marginRight = 8;
                        summary.style.borderTopColor = Brass;
                        summary.style.color = BarIvory;
                    }
                    Seal(heading,"ui-ic-close","Close",compact?27:39,Desk,lawHeader:route=="laws");
                }
                box.Add(content);
                content.style.width=Length.Percent(100);
                content.style.maxWidth=Length.Percent(100);
                content.style.backgroundColor=Color.clear;
                content.style.flexGrow=1;content.style.minHeight=0;
                content.style.paddingTop=route is "construction" or "buildings"?0:5;content.style.paddingBottom=6;
                content.style.paddingLeft=content.style.paddingRight=7;
                if(route=="buildings")
                {
                    var registry=Control(box,"Building Registry",()=>Navigate("registry"));
                    Enamel(registry);
                    registry.style.flexShrink=0;
                    registry.style.marginLeft=registry.style.marginRight=6;
                    registry.style.marginBottom=4;
                    registry.style.height=37;
                    registry.style.fontSize=14;
                    registry.style.backgroundColor=(Color)new Color32(105,114,146,255);
                    var blueGrain=new Color(1,1,1,.78f);
                    registry.style.unityBackgroundImageTintColor=blueGrain;
                    registry.RegisterCallback<PointerEnterEvent>(_=>registry.style.unityBackgroundImageTintColor=new Color(1,1,1,.41f));
                    registry.RegisterCallback<PointerLeaveEvent>(_=>registry.style.unityBackgroundImageTintColor=blueGrain);
                    registry.style.backgroundImage=Painting("bn-directory-registry-footer",true);
                    Edge(registry,Color.clear,0,0);
                }
                Decorate(box);
            }
            VisualElement lensDock=null;
            if(plans!=null){
                root.Add(plans);plans.style.position=Position.Absolute;plans.style.bottom=0;
                plans.style.width=Length.Percent(100);plans.style.height=140;Decorate(plans);
            }
            else if(route is "desk" or "markets" or "marketorders" or "trade" or "diplomacy" or "freight" or "overseas" || root.Children().Last().style.width.value.value==440)
                lensDock=Dock(root,sidePanel,outline);
            StatusBar(root);
            if(route=="desk" && lensDock!=null)
                DeskTrim(root,rail,lensDock,barWarnings.parent,barWheel.parent);
            feedback=Inscription(root,"",13,true);
            feedback.style.position=Position.Absolute;
            feedback.style.top=75;feedback.style.left=Length.Percent(40);feedback.style.maxWidth=430;
            feedback.style.whiteSpace=WhiteSpace.Normal;
            feedback.style.backgroundColor=(Color)new Color32(25,34,43,235);
            feedback.pickingMode=PickingMode.Ignore;
            if(lesson!=0)
            {
                var guide=new VisualElement();
                root.Add(guide);
                guide.style.position=Position.Absolute;
                guide.style.right=12;guide.style.bottom=150;guide.style.width=360;
                guide.style.maxHeight=Length.Percent(60);
                guide.style.backgroundImage=Lacquer(true);
                LessonCard(guide);Decorate(guide);
            }
            if(refreshVisit?.content is ScrollView old && content is ScrollView current)
            {
                var offset=old.scrollOffset;
                current.schedule.Execute(()=>current.scrollOffset=offset);
            }
            BindNativeHints(root);
            BindContextMenus(root,route);
            Refresh();
        }


        static void DeskTrim(VisualElement root,VisualElement rail,VisualElement dock,VisualElement tray,VisualElement clock)
        {
            var trim=new VisualElement{pickingMode=PickingMode.Ignore};
            trim.style.position=Position.Absolute;
            trim.style.left=trim.style.top=trim.style.right=trim.style.bottom=0;
            root.Insert(root.IndexOf(rail),trim);
            // Layout changes invalidate the engraving even if only the dock moved.
            void Redraw(GeometryChangedEvent _) => trim.MarkDirtyRepaint();
            rail.RegisterCallback<GeometryChangedEvent>(Redraw);
            dock.RegisterCallback<GeometryChangedEvent>(Redraw);
            tray.RegisterCallback<GeometryChangedEvent>(Redraw);
            clock.RegisterCallback<GeometryChangedEvent>(Redraw);
            trim.generateVisualContent+=ctx=>{
                var p=ctx.painter2D;
                float w=trim.layout.width,h=trim.layout.height;
                if(!(w>0 && h>0))return;
                void EdgeStrip(float left,float right,bool top)
                {
                    float span=right-left;
                    if(!(span>=64 && left>=0 && right<=w))return;
                    Vector2 At(float x,float y)=>new Vector2(left+x,top?y:h-y);
                    void Rule(float y,float width,Color32 color)
                    {
                        p.strokeColor=color;p.lineWidth=width;
                        p.BeginPath();p.MoveTo(At(0,y));p.LineTo(At(span,y));p.Stroke();
                    }
                    Rule(3.5f,7,new Color32(62,44,29,255));
                    Rule(3.2f,5.4f,new Color32(182,141,82,255));
                    Rule(3.1f,3.6f,new Color32(52,72,94,255));
                    Rule(5.2f,.7f,new Color32(246,217,155,255));
                    int count=Mathf.FloorToInt(span/24);
                    float pitch=span/count;
                    p.lineWidth=.85f;p.strokeColor=new Color32(188,201,210,255);
                    p.BeginPath();
                    for(int i=0;i<count;i++){
                        float x=i*pitch;
                        p.MoveTo(At(x+2,3.1f));
                        p.QuadraticCurveTo(At(x+pitch*.5f,.6f),At(x+pitch-2,3.1f));
                        p.QuadraticCurveTo(At(x+pitch*.5f,5.6f),At(x+2,3.1f));
                    }
                    p.Stroke();
                    float mid=span*.5f;
                    p.fillColor=BarGold;p.strokeColor=new Color32(86,56,29,255);
                    p.BeginPath();p.MoveTo(At(mid-9,3.5f));p.LineTo(At(mid,.5f));
                    p.LineTo(At(mid+9,3.5f));p.LineTo(At(mid,6.5f));p.ClosePath();p.Fill();p.Stroke();
                }
                EdgeStrip(trim.WorldToLocal(tray.worldBound.max).x,trim.WorldToLocal(clock.worldBound.min).x,true);
                float dockLeft=trim.WorldToLocal(dock.worldBound.min).x;
                EdgeStrip(0,dockLeft,false);
                EdgeStrip(trim.WorldToLocal(dock.worldBound.max).x,w,false);
                NavigatorCorner(p,h,rail.layout.yMax,dockLeft);
            };
        }

        // The rail and trim are siblings. Work upwards from the bottom strip so
        // the engraving stays attached when the rail shrinks at larger UI scales.
        static void NavigatorCorner(Painter2D p,float bottom,float railEnd,float dockLeft)
        {
            float gap=bottom-railEnd;
            if(!(gap>5 && railEnd>0))return;
            Color32 bronze=new(103,62,30,255),gold=new(193,143,72,255),light=new(255,222,151,255);
            Color32 shadow=new(31,23,20,235),navy=new(22,38,54,255);
            void Line(float x,float width,Color32 color)
            {
                p.strokeColor=color;p.lineWidth=width;
                p.BeginPath();p.MoveTo(new Vector2(x,railEnd));p.LineTo(new Vector2(x,bottom-3));p.Stroke();
            }
            Line(4,8,shadow);
            Line(3.5f,6.5f,gold);
            Line(3.5f,4,navy);
            Line(6,.75f,light);
            if(gap>30)
            {
                p.strokeColor=new Color32(172,186,198,255);p.lineWidth=.85f;
                p.BeginPath();
                for(float y=railEnd+3;y<bottom-27;y+=24)
                {
                    p.MoveTo(new Vector2(3.5f,y));
                    p.BezierCurveTo(new Vector2(8,y+7),new Vector2(-1,y+13),new Vector2(3.5f,y+20));
                }
                p.Stroke();
            }

            // Stay inside 68 units, short of the map tools and state card at x=80.
            float scale=Mathf.Min(1,Mathf.Min(gap-3,dockLeft-6)/68);
            if(!(scale>=.68f))return;
            Vector2 At(float x,float y)=>new Vector2(x*scale,bottom-y*scale);
            void Brace(float inset,float width,Color32 color)
            {
                p.strokeColor=color;p.lineWidth=width*scale;
                p.BeginPath();p.MoveTo(At(4,64-inset));
                p.BezierCurveTo(At(34,61-inset),At(61-inset,34),At(64-inset,4));p.Stroke();
            }
            Brace(0,7,shadow);
            Brace(1,5,gold);
            Brace(2,3,bronze);
            Brace(.25f,.85f,light);
            for(int side=0;side<2;side++)
            {
                Vector2 Leaf(float x,float y)=>side==0?At(x,y):At(y,x);
                // Layer closed facets instead of stroking a tight, reversing curve.
                // The mirrored curl previously stretched its fill up the left edge.
                p.fillColor=gold;p.BeginPath();p.MoveTo(Leaf(5,5));
                p.LineTo(Leaf(31,4));p.LineTo(Leaf(42,3));p.LineTo(Leaf(51,4));
                p.LineTo(Leaf(57,7));p.LineTo(Leaf(59,11));p.LineTo(Leaf(58,15));
                p.LineTo(Leaf(54,18));p.LineTo(Leaf(49,17));p.LineTo(Leaf(47,14));
                p.LineTo(Leaf(49,11));p.LineTo(Leaf(44,12));p.LineTo(Leaf(35,17));
                p.ClosePath();p.Fill();
                p.fillColor=bronze;p.BeginPath();p.MoveTo(Leaf(14,6));
                p.LineTo(Leaf(42,4.5f));p.LineTo(Leaf(51,5.5f));p.LineTo(Leaf(56,8));
                p.LineTo(Leaf(57,12));p.LineTo(Leaf(54,16));p.LineTo(Leaf(50,15));
                p.LineTo(Leaf(50,13));p.LineTo(Leaf(54,12));p.LineTo(Leaf(51,9));
                p.LineTo(Leaf(43,10));p.LineTo(Leaf(35,15));p.ClosePath();p.Fill();
                p.fillColor=light;p.BeginPath();p.MoveTo(Leaf(36,9));
                p.LineTo(Leaf(44,6));p.LineTo(Leaf(52,8));p.LineTo(Leaf(44,7.5f));
                p.ClosePath();p.Fill();
            }
            var hub=At(25,25);
            void Disc(Vector2 center,float radius,Color32 color)
            {
                int steps=radius>3?48:16;
                float r=radius*scale;
                p.fillColor=color;p.BeginPath();p.MoveTo(center+new Vector2(r,0));
                for(int i=1;i<steps;i++)
                {
                    float angle=i*(2*Mathf.PI/steps);
                    p.LineTo(center+new Vector2(Mathf.Cos(angle)*r,Mathf.Sin(angle)*r));
                }
                p.ClosePath();p.Fill();
            }
            Disc(At(26,23),22,shadow);
            Disc(hub,22,bronze);
            Disc(At(24.5f,25.5f),21,gold);
            Disc(hub,19,navy);
            Disc(hub,15,bronze);
            Disc(hub,14,new Color32(39,60,76,255));
            p.lineWidth=.9f*scale;p.strokeColor=light;p.BeginPath();
            for(int i=0;i<32;i++)
            {
                float angle=i*Mathf.PI/16;
                var dir=new Vector2(Mathf.Cos(angle),Mathf.Sin(angle))*scale;
                p.MoveTo(hub+dir*18);p.LineTo(hub+dir*(i%4==0?15:16.8f));
            }
            p.Stroke();
            void Facet(Vector2 a,Vector2 b,Color32 color)
            {
                p.fillColor=color;p.BeginPath();p.MoveTo(hub);p.LineTo(a);p.LineTo(b);p.ClosePath();p.Fill();
            }
            for(int i=0;i<8;i++)
            {
                float angle=i*Mathf.PI/4;
                var dir=new Vector2(Mathf.Cos(angle),Mathf.Sin(angle))*scale;
                var tip=hub+dir*(i==6?17:i%2==0?14:10);
                var basePoint=hub+dir*3.6f;
                var wing=new Vector2(-dir.y,dir.x)*2.6f;
                Facet(tip,basePoint-wing,i%2==0?light:gold);
                Facet(tip,basePoint+wing,i%2==0?gold:bronze);
            }
            Disc(hub,3,shadow);Disc(hub,2.2f,gold);Disc(At(24.4f,25.7f),1,light);
            p.strokeColor=light;p.lineWidth=1.2f*scale;p.BeginPath();
            p.Arc(hub,20.5f*scale,Angle.Degrees(201),Angle.Degrees(252));p.Stroke();
        }

        VisualElement Dock(VisualElement root,VisualElement sidePanel,VisualElement outliner)
        {
            var dock=Band(root,62);
            dock.AddToClassList("campaign-lens-dock");
            dock.style.position=Position.Absolute;dock.style.bottom=0;
            const float width=356;
            dock.style.width=width;
            // Centre the lenses where possible. Reserve a strip below panels
            // only when the gap between them cannot accommodate the dock.
            root.RegisterCallback<GeometryChangedEvent>(ev=>{
                float left=sidePanel==null?45:45+sidePanel.style.width.value.value;
                float right=ev.newRect.width-outliner.style.width.value.value-10-width;
                if(sidePanel!=null)sidePanel.style.bottom=right<left?66:6;
                outliner.style.bottom=right<45?66:8;
                dock.style.left=Mathf.Clamp((ev.newRect.width-width)*.5f,right<left?45:left,
                    right<45?Mathf.Max(45,ev.newRect.width-width):right);
            });
            dock.style.justifyContent=Justify.SpaceAround;
            dock.style.backgroundImage=Lacquer();
            Edge(dock,new Color32(115,87,50,255),1,25);
            dock.generateVisualContent+=ctx=>{
                var p=ctx.painter2D;
                float mid=dock.layout.width/2;
                foreach(int side in new[]{1,-1}){
                    Vector2 Q(float x,float y)=>new Vector2(mid+side*x,y);
                    for(int pass=0;pass<3;pass++){
                        p.strokeColor=pass==0?new Color32(34,24,17,255):pass==1?new Color32(165,123,62,255):new Color32(248,213,150,255);
                        p.lineWidth=pass==0?3.4f:pass==1?2.2f:.75f;
                        float y=pass==0?3:pass==1?1.8f:1.1f;
                        p.BeginPath();p.MoveTo(Q(0,y));p.LineTo(Q(105,y));p.BezierCurveTo(Q(137,y),Q(139,22),Q(163,13));
                        p.BezierCurveTo(Q(177,5),Q(157,1),Q(161,9));p.Stroke();
                        for(int i=0;i<3;i++){
                            float x=52*i;
                            p.BeginPath();p.MoveTo(Q(x,15+y));p.BezierCurveTo(Q(x+3,4+y),Q(x+13,8+y),Q(x+12,2+y));p.Stroke();
                            if(i<2){
                                p.BeginPath();p.MoveTo(Q(x,15+y));p.BezierCurveTo(Q(x-3,4+y),Q(x-13,8+y),Q(x-12,2+y));p.Stroke();
                            }
                        }
                    }
                }
            };
            NavigationSeal(dock,"hud-map-globe","Map",45,MapMenu,openPanel is "map" or "lens").name="map-menu";
            NavigationSeal(dock,"hud-map-sign","National paths",34,()=>Open("paths"),openPanel=="paths");
            NavigationSeal(dock,"hud-production-lens","Construction",51,()=>Plan(null),openPanel is "planner" or "construction",true).name="dock-construction";
            NavigationSeal(dock,"hud-justice-lens","Politics",51,()=>Open("laws","overview"),openPanel=="laws",true);
            NavigationSeal(dock,"hud-diplomacy-lens","Diplomacy",51,()=>Open("diplomacy"),openPanel=="diplomacy",true);
            NavigationSeal(dock,"ui-dock-trade","Trade",51,()=>Open("trade"),openPanel=="trade",true);
            return dock;
        }
    }
}
