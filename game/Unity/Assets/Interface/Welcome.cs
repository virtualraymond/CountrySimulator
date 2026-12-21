using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using Ledger.Simulation;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        static void WelcomeBorder(VisualElement box, int width, Color colour)
        {
            var s = box.style;
            s.borderTopWidth = s.borderBottomWidth = s.borderLeftWidth = s.borderRightWidth = width;
            s.borderTopColor = s.borderBottomColor = s.borderLeftColor = s.borderRightColor = colour;
        }

        static VisualElement WelcomeLine(VisualElement owner, string icon, int size = 16)
        {
            var row = Row(owner);
            row.style.marginBottom = 0;
            row.style.flexWrap = Wrap.NoWrap;
            if (icon != null)
            {
                var image = Art(row,icon,size,size);
                if (image != null) image.style.marginRight = 6;
            }
            return row;
        }

        static Label WelcomeCopy(VisualElement owner, string icon, string copy, int size = 13, int imageSize = 16)
        {
            var label = Text(WelcomeLine(owner,icon,imageSize),copy,size);
            label.style.flexShrink = 1;
            label.style.marginTop = label.style.marginBottom = size > 14 ? 9 : 3;
            if (size > 14) label.style.unityFontStyleAndWeight = FontStyle.Bold;
            return label;
        }

        static Button WelcomeAction(VisualElement owner, string icon, string caption, Action action)
        {
            var button = Control(owner,caption,action);
            Enamel(button);
            button.style.minWidth = Mathf.Max(100,caption.Length*9+55);
            button.style.paddingLeft = 32;
            var image = Art(button,icon,18,18);
            if (image != null)
            {
                image.pickingMode = PickingMode.Ignore;
                image.style.position = Position.Absolute;
                image.style.left = 7;
            }
            return button;
        }

        internal static void WelcomeMast(VisualElement head)
        {
            head.style.minHeight = 70;
            head.style.paddingTop = 12;
            head.style.backgroundImage = Lacquer();
            Ornament(head);
        }

        ScrollView WelcomeFrame(bool title)
        {
            Pause();
            CloseAtlas();
            page.Clear();
            var landscape=Art(page,"title",1440,810);
            landscape.pickingMode=PickingMode.Ignore;
            landscape.style.position=Position.Absolute;
            landscape.style.width=landscape.style.height=Length.Percent(100);
            landscape.scaleMode=ScaleMode.ScaleAndCrop;
            landscape.tintColor=new Color(.54f,.54f,.56f,1);
            var frame = new VisualElement();
            page.Add(frame);
            frame.style.width = Length.Percent(94);
            frame.style.maxWidth = 1230;
            frame.style.flexGrow = 1;
            frame.style.minHeight = 0;
            frame.style.marginTop = frame.style.marginBottom = 14;
            WelcomeBorder(frame,1,new Color32(175,144,83,255));
            frame.style.backgroundImage=Lacquer(true);
            frame.style.backgroundColor = (Color)new Color32(43,44,38,255);
            var head = Row(frame);
            head.style.marginBottom = 0;
            head.style.paddingLeft = head.style.paddingRight = 12;
            WelcomeMast(head);
            head.style.backgroundColor = (Color)new Color32(46,70,92,255);
            head.style.borderBottomColor = (Color)new Color32(125,97,40,255);
            head.style.borderBottomWidth = 2;
            var leading = WelcomeLine(head,null);
            leading.style.width = 260;
            if (!title)
            {
                BindBack(frame,FrontPage);
                WelcomeAction(leading,"ui-ic-back","Back",FrontPage);
            }
            var caption = WelcomeLine(head,title ? "ui-ic-title" : "ui-rail-setup",30);
            caption.style.flexGrow = 1;
            caption.style.justifyContent = Justify.Center;
            var heading = Text(caption,title ? "Title" : "New game",26);
            heading.style.letterSpacing = 1.5f;
            heading.style.unityFontStyleAndWeight = FontStyle.Bold;
            heading.style.unityFontDefinition = FontDefinition.FromFont(displayFace);
            var trailing = WelcomeLine(head,null);
            trailing.style.width = 260;
            trailing.style.justifyContent = Justify.FlexEnd;
            WelcomeSettings(trailing);
            DisplayButton(trailing);
            var scroll = new ScrollView();
            scroll.style.flexGrow = 1;
            scroll.style.minHeight = 0;
            frame.Add(scroll);
            var content = scroll.contentContainer.style;
            content.paddingTop = 12;
            content.paddingLeft = content.paddingRight = 14;
            content.paddingBottom = 16;
            Decorate(frame);
            return scroll;
        }

        const string SizePreference = "lon.uiSize";
        const string DebugPreference = "lon.orderDebug";
        bool orderDebug;
        internal bool OrderDebugEnabled=>orderDebug;
        internal event Action OrderDebugChanged;
        int sizeStep;
        Action syncWelcomeSize;

        internal const string PressSurface="ledger-press-surface";
        PressFeedback pressFeedback;

        // Observe only. Clickable and campaign shortcuts retain activation and capture.
        sealed class PressFeedback
        {
            readonly IVisualElementScheduledItem monitor;
            internal VisualElement face;
            int pointer=-1;
            KeyCode key;
            internal bool inside;
            double until;

            public PressFeedback(VisualElement root)
            {
                monitor=root.schedule.Execute(Check).Every(16);
                monitor.Pause();
                const TrickleDown early=TrickleDown.TrickleDown;
                root.RegisterCallback<PointerDownEvent>(e=>{
                    if(e.button==0)Begin(Target(e.target),e.pointerId);
                },early);
                Observe(root);
                root.RegisterCallback<KeyDownEvent>(e=>{
                    if(e.keyCode==KeyCode.Escape){Clear();return;}
                    if(e.altKey || e.commandKey || e.ctrlKey)return;
                    if(e.keyCode is KeyCode.Space or KeyCode.Return or KeyCode.KeypadEnter)
                        Keyboard(Target(e.target),e.keyCode);
                },early);
                root.RegisterCallback<NavigationSubmitEvent>(e=>{
                    var button=Target(e.target);
                    if(button==face && key!=KeyCode.None)return;
                    Begin(button);
                    Release();
                },early);
                root.RegisterCallback<BlurEvent>(e=>{
                    if(key!=KeyCode.None && Target(e.target)==face)Clear();
                },early);
                root.RegisterCallback<DetachFromPanelEvent>(_=>Clear());
            }

            // Captured events can dispatch only to the captor. Also keep the
            // root observer for rows that never take capture.
            void Observe(VisualElement element)
            {
                const TrickleDown early=TrickleDown.TrickleDown;
                element.RegisterCallback<PointerMoveEvent>(Move,early);
                element.RegisterCallback<PointerUpEvent>(Up,early);
                element.RegisterCallback<PointerCancelEvent>(Cancel,early);
                element.RegisterCallback<PointerCaptureOutEvent>(Lost,early);
            }

            void Move(PointerMoveEvent e)
            {
                if(pointer!=e.pointerId || face==null)return;
                bool over=face.ContainsPoint(face.WorldToLocal(e.position));
                if(over==inside)return;
                inside=over;
                face.MarkDirtyRepaint();
            }

            void Up(PointerUpEvent e)
            {
                if(pointer!=e.pointerId || e.button!=0)return;
                if(face!=null && !face.ContainsPoint(face.WorldToLocal(e.position)))Clear();
                else Release();
            }

            void Cancel(PointerCancelEvent e){if(pointer==e.pointerId)Clear();}
            void Lost(PointerCaptureOutEvent e){if(pointer==e.pointerId)Clear();}

            static VisualElement Target(IEventHandler target)
            {
                for(var v=target as VisualElement;v!=null;v=v.parent)
                {
                    if(v is TextField)return null;
                    if(v is Button or Toggle or DropdownField || v.ClassListContains(PrimaryClickClass) ||
                        v.ClassListContains(PressSurface))return v;
                }
                return null;
            }

            public void Keyboard(VisualElement button,KeyCode code)
            {
                if(key!=code || face!=button)Begin(button,-1,code);
            }

            public void KeyUp(KeyCode code)
            {
                if(code==key && code!=KeyCode.None)Release();
            }

            void Begin(VisualElement button,int id=-1,KeyCode code=KeyCode.None)
            {
                Clear();
                if(button==null || !button.enabledInHierarchy)return;
                face=button;
                pointer=id;
                key=code;
                inside=true;
                until=Time.realtimeSinceStartupAsDouble+.085;
                if(id>=0)Observe(face);
                face.generateVisualContent+=Paint;
                face.RegisterCallback<DetachFromPanelEvent>(Detached);
                face.MarkDirtyRepaint();
                monitor.Resume();
                Application.focusChanged+=Focus;
            }

            void Detached(DetachFromPanelEvent e)=>Clear();
            void Focus(bool focused){if(!focused)Clear();}

            void Release()
            {
                pointer=-1;
                key=KeyCode.None;
                if(!inside || Time.realtimeSinceStartupAsDouble>=until)Clear();
            }

            void Check()
            {
                if(face==null || face.panel==null || !face.enabledInHierarchy ||
                    !face.visible || face.resolvedStyle.display==DisplayStyle.None ||
                    (pointer<0 && key==KeyCode.None && Time.realtimeSinceStartupAsDouble>=until))
                    Clear();
            }

            void Clear()
            {
                if(face==null)return;
                monitor.Pause();
                Application.focusChanged-=Focus;
                face.UnregisterCallback<PointerMoveEvent>(Move,TrickleDown.TrickleDown);
                face.UnregisterCallback<PointerUpEvent>(Up,TrickleDown.TrickleDown);
                face.UnregisterCallback<PointerCancelEvent>(Cancel,TrickleDown.TrickleDown);
                face.UnregisterCallback<PointerCaptureOutEvent>(Lost,TrickleDown.TrickleDown);
                face.generateVisualContent-=Paint;
                face.UnregisterCallback<DetachFromPanelEvent>(Detached);
                face.MarkDirtyRepaint();
                face=null;
                pointer=-1;
                key=KeyCode.None;
            }

            void Paint(MeshGenerationContext context)
            {
                if(!inside || face==null || !face.enabledInHierarchy)return;
                float w=face.layout.width,h=face.layout.height;
                float half=Mathf.Min(w,h)*.5f;
                if(!(half>3))return;
                var style=face.resolvedStyle;
                float r=Mathf.Max(0,Mathf.Min(half,Mathf.Max(style.borderTopLeftRadius,style.borderTopRightRadius))-2);
                var pen=context.painter2D;
                // Draw within the original box so text measurement and picking stay fixed.
                // Approximate quarter circles with cubic curves, including round seals.
                float tangent=r*.55228475f;
                void UpperEdge()
                {
                    pen.BeginPath();
                    pen.MoveTo(new Vector2(2,2+r));
                    if(r>0)pen.BezierCurveTo(new Vector2(2,2+r-tangent),
                        new Vector2(2+r-tangent,2),new Vector2(2+r,2));
                    if(w>4+2*r)pen.LineTo(new Vector2(w-2-r,2));
                    if(r>0)pen.BezierCurveTo(new Vector2(w-2-r+tangent,2),
                        new Vector2(w-2,2+r-tangent),new Vector2(w-2,2+r));
                }
                UpperEdge();
                if(h>4+2*r)pen.LineTo(new Vector2(w-2,h-2-r));
                if(r>0)pen.BezierCurveTo(new Vector2(w-2,h-2-r+tangent),
                    new Vector2(w-2-r+tangent,h-2),new Vector2(w-2-r,h-2));
                if(w>4+2*r)pen.LineTo(new Vector2(2+r,h-2));
                if(r>0)pen.BezierCurveTo(new Vector2(2+r-tangent,h-2),
                    new Vector2(2,h-2-r+tangent),new Vector2(2,h-2-r));
                pen.ClosePath();
                pen.fillColor=new Color32(4,10,18,88);
                pen.Fill();
                pen.strokeColor=new Color32(4,8,14,144);
                pen.lineWidth=1.5f;
                pen.Stroke();
                UpperEdge();
                pen.strokeColor=new Color32(4,8,14,224);
                pen.lineWidth=3;
                pen.Stroke();

                // Catch light only along the lower 120 degrees of rounded edges.
                pen.BeginPath();
                pen.MoveTo(new Vector2(w-2-r*.133975f,h-2-r*.5f));
                if(r>0)pen.Arc(new Vector2(w-2-r,h-2-r),r,Angle.Degrees(30),Angle.Degrees(90));
                if(w>4+2*r)pen.LineTo(new Vector2(2+r,h-2));
                if(r>0)pen.Arc(new Vector2(2+r,h-2-r),r,Angle.Degrees(90),Angle.Degrees(150));
                pen.strokeColor=new Color32(255,222,148,155);
                pen.lineWidth=1;
                pen.Stroke();
            }
        }

        void ApplyWelcomeScale()
        {
            sizeStep = Mathf.Clamp(PlayerPrefs.GetInt(SizePreference,10),8,16);
            orderDebug=PlayerPrefs.GetInt(DebugPreference,0)==1;
            ResizeWelcome();
            var keys=page.panel.visualTree;
            keys.RegisterCallback<KeyDownEvent>(CampaignKey,TrickleDown.TrickleDown);
            keys.RegisterCallback<KeyDownEvent>(ReportKey);
            pressFeedback=new PressFeedback(page);
            void Release(KeyUpEvent e){pressFeedback.KeyUp(e.keyCode);if(e.keyCode==KeyCode.Space)spaceHeld=false;}
            keys.RegisterCallback<KeyUpEvent>(Release,TrickleDown.TrickleDown);
            page.RegisterCallback<DetachFromPanelEvent>(_=>{
                keys.UnregisterCallback<KeyDownEvent>(CampaignKey,TrickleDown.TrickleDown);
                keys.UnregisterCallback<KeyDownEvent>(ReportKey);
                keys.UnregisterCallback<KeyUpEvent>(Release,TrickleDown.TrickleDown);
            });
            page.RegisterCallback<GeometryChangedEvent>(_ => ResizeWelcome());
            page.RegisterCallback<KeyDownEvent>(e =>
            {
                if (!e.ctrlKey) return;
                switch (e.keyCode)
                {
                    case KeyCode.Equals: case KeyCode.Plus: case KeyCode.KeypadPlus: SetWelcomeSize(sizeStep+1); break;
                    case KeyCode.Minus: case KeyCode.KeypadMinus: SetWelcomeSize(sizeStep-1); break;
                    case KeyCode.Alpha0: case KeyCode.Keypad0: SetWelcomeSize(10); break;
                    default: return;
                }
                e.StopPropagation();
            },TrickleDown.TrickleDown);
        }

        void ResizeWelcome()
        {
            float w = Screen.width, h = Screen.height;
            if (w <= 0 || h <= 0) return;
            float fit = Mathf.Clamp(w/1110f,.7f,.8f);
            float zoom = Mathf.Min(3.2f,Mathf.Max(fit,Mathf.Min(Mathf.Min(h/780f,w/CampaignWidth)*sizeStep/10f,w/1110f)));
            var settings = GetComponent<UIDocument>().panelSettings;
            var resolution = new Vector2Int(Mathf.RoundToInt(w/zoom),Mathf.RoundToInt(h/zoom));
            if (settings.referenceResolution != resolution) settings.referenceResolution = resolution;
            syncWelcomeSize?.Invoke();
        }

        void SetWelcomeSize(int step)
        {
            sizeStep = Mathf.Clamp(step,8,16);
            PlayerPrefs.SetInt(SizePreference,sizeStep);
            PlayerPrefs.Save();
            ResizeWelcome();
        }

        void WelcomeSettings(VisualElement parent) =>
            WelcomeAction(parent,"ui-nav-settings","Settings",ShowWelcomeSettings);

        void ShowWelcomeSettings()
        {
            if (page.Q("welcome-settings") != null) return;
            var shade = new VisualElement { name = "welcome-settings" };
            shade.style.position = Position.Absolute;
            shade.style.left = shade.style.right = shade.style.top = shade.style.bottom = 0;
            shade.style.backgroundColor = new Color(0,0,0,.59f);
            shade.style.alignItems = Align.Center;
            shade.style.justifyContent = Justify.Center;
            page.Add(shade);
            var box = new VisualElement();
            shade.Add(box);
            box.style.width = 580;
            box.style.backgroundColor = Dark;
            WelcomeBorder(box,2,Brass);
            box.style.paddingLeft = box.style.paddingRight = 16;
            box.style.paddingTop = box.style.paddingBottom = 12;
            var title = WelcomeLine(box,"ui-nav-settings",24);
            title.style.backgroundImage = Lacquer();
            var heading = Text(title,"Settings",21,true);
            heading.style.flexGrow = 1;
            heading.style.unityTextAlign = TextAnchor.MiddleCenter;
            heading.style.unityFontDefinition = FontDefinition.FromFont(displayFace);
            void Close() => shade.RemoveFromHierarchy();
            BindBack(shade,Close);
            Seal(title,"ui-ic-back","Back",32,Close).SendToBack();
            Seal(title,"ui-ic-close","Close",32,Close);
            var row = WelcomeLine(box,"ui-ic-info");
            row.style.marginTop = 12;
            Text(row,"Interface size",15);
            Button Step(int direction)
            {
                var button = Control(row,direction < 0 ? "−" : "+",()=>SetWelcomeSize(sizeStep+direction));
                Enamel(button);
                button.style.width = 32;
                button.style.paddingLeft = button.style.paddingRight = 0;
                button.style.alignItems = Align.Center;
                button.style.justifyContent = Justify.Center;
                var arrow = Art(button,"action-status-sort-up",16,16);
                if (arrow.image != null)
                {
                    button.text = "";
                    arrow.style.rotate = new Rotate(Angle.Degrees(direction*90));
                }
                else arrow.RemoveFromHierarchy();
                return button;
            }
            var minus = Step(-1);
            var slider = new SliderInt(8,16) { value = sizeStep };
            slider.style.flexGrow = 1;
            slider.style.minWidth = 120;
            row.Add(slider);
            var track = slider.Q("unity-tracker");
            if (track != null)
            {
                track.style.backgroundImage = StyleKeyword.None;
                track.style.backgroundColor = Dark;
                Edge(track,new Color32(98,83,59,255),1,2);
            }
            var thumb = slider.Q("unity-dragger");
            if (thumb != null)
            {
                thumb.style.backgroundImage = StyleKeyword.None;
                thumb.style.backgroundColor = (Color)new Color32(43,85,88,255);
                Edge(thumb,Brass,1,3);
            }
            var plus = Step(1);
            var value = Text(row,"",15,true);
            value.style.width = 57;
            var reset = Control(row,"Reset",()=>SetWelcomeSize(10));
            minus.tooltip = "Smaller";
            plus.tooltip = "Larger";
            reset.tooltip = "Back to 100%";
            var cap = Text(box,"",13,true);
            Text(box,"Scales the panels, bars, tooltips and dialogs. 100% fits the interface to your window. This setting is saved for next time. Keys: Ctrl + = / − / 0.",14);
            var debugRow=WelcomeLine(box,"ui-ic-info");
            Text(debugRow,"Debug mode",15).style.flexGrow=1;
            Button debug=null;
            debug=Control(debugRow,orderDebug?"On":"Off",()=>{
                orderDebug=!orderDebug;
                OrderDebugChanged?.Invoke();
                debug.text=orderDebug?"On":"Off";
                if(!Environment.GetCommandLineArgs().Contains("-ledgerLayoutCheck"))
                {
                    PlayerPrefs.SetInt(DebugPreference,orderDebug?1:0);
                    PlayerPrefs.Save();
                }
                if(session!=null && feedback?.panel!=null)Refresh();
            });
            debug.name="order-debug";
            debug.style.width=86;
            Text(box,"Show technical order details and debug controls.",14);
            var close = WelcomeAction(box,"ui-ic-check","Close",Close);
            close.style.alignSelf = Align.FlexEnd;
            close.style.marginTop = 10;
            Edge(close,Brass,1,4);
            syncWelcomeSize = () =>
            {
                slider.SetValueWithoutNotify(sizeStep);
                value.text = sizeStep*10 + "%";
                minus.SetEnabled(sizeStep > 8);
                plus.SetEnabled(sizeStep < 16);
                var width = GetComponent<UIDocument>().panelSettings.referenceResolution.x;
                cap.text = width > CampaignWidth*10/sizeStep+1 ? "The interface has reached the limit for this window." : "";
                cap.style.display = cap.text.Length == 0 ? DisplayStyle.None : DisplayStyle.Flex;
            };
            syncWelcomeSize();
            bool dragging = false;
            slider.RegisterCallback<PointerDownEvent>(_=>dragging=true,TrickleDown.TrickleDown);
            slider.RegisterCallback<PointerCaptureOutEvent>(_=>{
                if (!dragging) return;
                dragging = false;
                SetWelcomeSize(slider.value);
            });
            slider.RegisterValueChangedCallback(e=>{
                value.text = e.newValue*10 + "%";
                if (!dragging) SetWelcomeSize(e.newValue);
            });
            shade.RegisterCallback<DetachFromPanelEvent>(_=>syncWelcomeSize=null);
            shade.RegisterCallback<KeyDownEvent>(e=>{
                if(e.keyCode == KeyCode.Escape) { Close(); e.StopPropagation(); }
            });
            Decorate(box);
            close.Focus();
        }

        static VisualElement WelcomeGroup(VisualElement owner, string icon, string caption)
        {
            var box = new GroupBox();
            owner.Add(box);
            WelcomeBorder(box,1,new Color32(163,142,99,165));
            box.style.backgroundColor=(Color)new Color32(26,25,23,125);
            box.style.marginTop = 11;
            box.style.paddingBottom = 6;
            box.style.paddingLeft = box.style.paddingRight = 10;
            var legend = WelcomeLine(box,icon);
            legend.style.alignSelf = Align.FlexStart;
            legend.style.backgroundColor = (Color)new Color32(43,44,38,255);
            legend.style.paddingLeft = legend.style.paddingRight = 5;
            legend.style.marginTop = -13;
            Text(legend,caption,13);
            return box;
        }

        static void WelcomeOption(VisualElement owner,string icon,string caption,bool selected,Action choose)
        {
            var option = new Button();
            owner.Add(option);
            Enamel(option);
            option.style.height = StyleKeyword.Auto;
            option.style.minHeight = 30;
            option.style.flexDirection = FlexDirection.Row;
            option.style.justifyContent = Justify.FlexStart;
            option.style.alignItems = Align.Center;
            Art(option,icon,19,19);
            // The setup descriptions use four spaces as a field boundary.
            // UI Toolkit collapses whitespace, so keep the name and dials distinct.
            var parts = caption.Split(new[]{"    "},StringSplitOptions.None);
            if (parts.Length >= 2 && !parts[1].StartsWith("·",StringComparison.Ordinal))
                caption = parts[0] + "  ·  " + parts[1] + (parts.Length > 2 ? "\n" + parts[2] : "");
            var label = Text(option,caption,14);
            label.style.marginLeft = 8;
            label.style.marginTop = label.style.marginBottom = 1;
            label.style.unityTextAlign = TextAnchor.MiddleLeft;
            option.style.paddingTop = option.style.paddingBottom = 2;
            label.style.whiteSpace = WhiteSpace.Normal;
            label.style.flexBasis = 0;
            label.style.flexGrow = 1;
            label.pickingMode = PickingMode.Ignore;
            void Mark(Button b,bool active)
            {
                Edge(b,active ? Brass : new Color32(75,76,73,255),active?2:1);
                b.Q<Label>().style.color = active ? (Color)new Color32(255,218,141,255) : Paper;
            }
            Mark(option,selected);
            option.clicked += () => {
                foreach(var b in owner.Children().OfType<Button>()) Mark(b,b==option);
                choose();
            };
        }

        async void ResumeWelcome(ScrollView panel,Func<SaveEnvelope> read,string mapId,int chapter = 0)
        {
            var notice = Text(panel,chapter == 0 ? "Opening campaign…" : "Preparing the chapter…",15,true);
            panel.ScrollTo(notice);
            panel.SetEnabled(false);
            try
            {
                var save = await Task.Run(read);
                if (this != null && panel.parent != null) Restore(save,mapId,chapter);
            }
            catch (Exception error)
            {
                panel.SetEnabled(true);
                notice.text = (chapter == 0 ? "Could not open the campaign. " : "Could not start the chapter. ") + error.Message;
                panel.ScrollTo(notice);
            }
        }
    }
}
