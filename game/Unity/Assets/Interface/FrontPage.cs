using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using Ledger.Simulation;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        void NativeTitleMenu()
        {
            Pause();
            CloseAtlas();
            page.Clear();
            var landscape=Art(page,"title",1440,810);
            landscape.scaleMode=ScaleMode.ScaleAndCrop;
            landscape.style.position=Position.Absolute;
            landscape.style.width=landscape.style.height=Length.Percent(100);
            landscape.tintColor=new Color(.81f,.82f,.85f,1);
            var shade=new VisualElement();
            page.Add(shade);
            shade.style.position=Position.Absolute;
            shade.style.left=shade.style.top=shade.style.right=shade.style.bottom=0;
            shade.pickingMode=PickingMode.Ignore;
            shade.generateVisualContent+=context=>{
                var box=shade.contentRect;
                if(box.width<=0 || box.height<=0)return;
                var mesh=context.Allocate(6,12);
                for(int i=0;i<3;i++)
                {
                    float x=i==0?0:i==1?box.width*.33f:box.width;
                    var tint=new Color32(16,17,24,(byte)(i==0?248:i==1?212:24));
                    mesh.SetNextVertex(new Vertex{position=new Vector3(x,0,Vertex.nearZ),tint=tint});
                    mesh.SetNextVertex(new Vertex{position=new Vector3(x,box.height,Vertex.nearZ),tint=tint});
                }
                mesh.SetAllIndices(new ushort[]{0,2,1,1,2,3,2,4,3,3,4,5});
            };
            var inset=new VisualElement();
            page.Add(inset);
            inset.pickingMode=PickingMode.Ignore;
            inset.style.position=Position.Absolute;
            inset.style.left=inset.style.right=inset.style.top=inset.style.bottom=10;
            WelcomeBorder(inset,1,new Color32(180,147,90,185));
            // Keep the binding fixed as actions and recovery notices scroll.
            var column=new VisualElement();
            page.Add(column);
            column.style.position=Position.Absolute;
            column.style.left=Length.Percent(8);
            column.style.top=column.style.bottom=28;
            column.style.width=434;
            column.style.maxWidth=Length.Percent(88);
            column.style.justifyContent=Justify.Center;
            var binding=new VisualElement();
            column.Add(binding);
            binding.style.height=session==null?590:656;
            binding.style.maxHeight=Length.Percent(100);
            binding.style.backgroundImage=Lacquer(true);
            Edge(binding,Brass,2,18);
            binding.generateVisualContent+=ctx=>{
                float w=binding.layout.width,h=binding.layout.height;
                var pen=ctx.painter2D;
                pen.strokeColor=BarGold;
                pen.lineWidth=1;
                for(int corner=0;corner<4;corner++)
                {
                    Vector2 At(float x,float y)=>new Vector2((corner&1)==0?x:w-x,corner<2?y:h-y);
                    pen.BeginPath();pen.MoveTo(At(w/2,7));pen.LineTo(At(46,7));
                    pen.BezierCurveTo(At(10,7),At(9,32),At(17,23));
                    pen.BezierCurveTo(At(32,9),At(7,10),At(7,46));
                    pen.LineTo(At(7,h/2));pen.Stroke();
                }
            };
            var panel=new ScrollView();
            binding.Add(panel);
            panel.style.flexGrow=panel.style.flexShrink=1;
            panel.style.marginTop=panel.style.marginBottom=18;
            panel.style.marginLeft=panel.style.marginRight=14;
            panel.contentContainer.style.minHeight=Length.Percent(100);
            panel.contentContainer.style.justifyContent=Justify.Center;
            panel.contentContainer.style.alignItems=Align.Center;
            Art(panel,"ui-ic-title",70,70);
            var title=Text(panel,"Ledger of Nations",46,true);
            title.style.unityFontDefinition=FontDefinition.FromFont(displayFace);
            title.style.color=(Color)new Color32(247,222,170,255);
            title.style.letterSpacing=1.4f;
            title.style.textShadow=new TextShadow{offset=new Vector2(1,2),blurRadius=3,color=Color.black};
            var rule=Band(panel,18);
            rule.style.width=364;
            // A short divider does not have room for the panel corners.
            rule.pickingMode=PickingMode.Ignore;
            rule.generateVisualContent+=ctx=>{
                var pen=ctx.painter2D;
                float center=rule.contentRect.width*.5f;
                for(int side=-1;side<=1;side+=2)
                {
                    Vector2 Pt(float x,float y)=>new Vector2(center+side*x,y);
                    pen.strokeColor=Brass;
                    pen.lineWidth=1;
                    pen.BeginPath();pen.MoveTo(Pt(6,9));pen.LineTo(Pt(center-4,9));pen.Stroke();
                    pen.BeginPath();pen.MoveTo(Pt(8,9));
                    pen.BezierCurveTo(Pt(20,-3),Pt(28,17),Pt(54,9));pen.Stroke();
                    pen.BeginPath();pen.MoveTo(Pt(0,2));pen.LineTo(Pt(6,9));pen.LineTo(Pt(0,16));
                    pen.fillColor=BarGold;pen.Fill();
                }
            };
            rule.style.marginBottom=28;
            var latest=slots.List().OrderByDescending(s=>s.SavedAt).FirstOrDefault();
            Button Option(string icon,string caption,Action open)
            {
                var b=WelcomeAction(panel,icon,caption,open);
                b.style.width=348;
                b.style.height=46;
                b.style.marginBottom=6;
                b.style.fontSize=19;
                b.style.paddingRight=32;
                Edge(b,Brass,1,5);
                b.style.unityFontDefinition=FontDefinition.FromFont(displayFace);
                return b;
            }
            if(session!=null)
                Option("ui-rail-map","Back to the game",Desk).style.marginBottom=20;
            var play=Option(latest==null?"ui-ic-lock":"ui-ic-play","Continue",()=>{
                if(latest!=null)ResumeWelcome(panel,()=>slots.Load(latest.Slot,null),latest.Map);
            });
            play.SetEnabled(latest!=null);
            string nationName=latest==null?null:(string)setup.Tables.Find("nations",latest.Nation)?["name"];
            if(!string.IsNullOrEmpty(nationName))
            {
                var flag=NationBanner(play,latest.Nation,40,26);
                flag.pickingMode=PickingMode.Ignore;
                flag.style.position=Position.Absolute;
                flag.style.right=10;
            }
            var last=Text(panel,latest==null?"No save yet":(nationName??latest.Nation)+"   /   "+SaveScreen.DateCaption(latest.Date),14);
            last.style.marginBottom=17;
            last.style.color=(Color)new Color32(222,205,171,255);
            Option("ui-rail-setup","New game",Draw);
            Option("ui-rail-saves","Saves",()=>{if(session==null)Saves(null);else SaveMenu(true);});
            var tools=WelcomeLine(panel,null);
            tools.style.marginTop=14;
            tools.style.paddingTop=15;
            tools.style.borderTopWidth=1;
            tools.style.borderTopColor=Brass;
            WelcomeSettings(tools);
            DisplayButton(tools);
            Decorate(page);
            panel.contentContainer.Query<Button>().ForEach(TitleFeedback);
        }

        static void TitleFeedback(Button button)
        {
            if(!button.enabledSelf)return;
            // Inline enamel styling overrides the default focus border. Keep focus
            // independent of the pointer so leaving a button cannot erase it.
            // A child, even an absolute one, prevents the text-only display
            // toggle from measuring its caption. Paint inside its existing box.
            bool focused=false;
            button.generateVisualContent+=ctx=>{
                if(!focused)return;
                float right=button.layout.width-4,bottom=button.layout.height-4;
                if(right<=4||bottom<=4)return;
                var pen=ctx.painter2D;
                pen.strokeColor=new Color32(255,226,145,255);
                pen.lineWidth=2;
                pen.lineJoin=LineJoin.Round;
                pen.BeginPath();pen.MoveTo(new Vector2(4,4));
                pen.LineTo(new Vector2(right,4));pen.LineTo(new Vector2(right,bottom));
                pen.LineTo(new Vector2(4,bottom));pen.ClosePath();pen.Stroke();
            };
            button.RegisterCallback<FocusEvent>(_=>{focused=true;button.MarkDirtyRepaint();});
            button.RegisterCallback<BlurEvent>(_=>{focused=false;button.MarkDirtyRepaint();});

            bool over=false,pressed=false;
            void Paint()
            {
                // UI vertex tints saturate at white. Use a warm highlight and
                // a darker pressed surface within the representable range.
                button.style.unityBackgroundImageTintColor=pressed?new Color(.56f,.62f,.73f):
                    over?new Color(1,.82f,.58f):Color.white;
                button.style.color=over&&!pressed?(Color)new Color32(255,229,158,255):Paper;
            }
            button.RegisterCallback<PointerEnterEvent>(_=>{over=true;Paint();});
            button.RegisterCallback<PointerLeaveEvent>(_=>{over=false;Paint();});
            button.RegisterCallback<PointerDownEvent>(e=>{
                if(e.button==0){pressed=true;Paint();}
            },TrickleDown.TrickleDown);
            button.RegisterCallback<PointerUpEvent>(e=>{
                if(e.button==0){pressed=false;Paint();}
            },TrickleDown.TrickleDown);
            button.RegisterCallback<PointerCaptureOutEvent>(_=>{pressed=false;Paint();});
        }

        void FrontPage()
        {
            NativeTitleMenu();
            if(session!=null)BindBack(page[0],Desk);
        }

        static readonly (string title,string goal,string route)[] Lessons = {
            ("Feed your people","Compare grain prices across states. Check local stocks after settlement.","good"),
            ("Resources and mines","Find an understaffed mine. Review its inputs and workers before expanding capacity.","buildings"),
            ("Supply chains","Trace a shortage from the good to its producing states. Compare incoming supplies with orders.","good"),
            ("Production Methods and professions","Compare the workforce and input costs of two methods before switching production.","buildings"),
            ("Roads and rails","Find goods turned away by transport. Check rail requirements and order capacity where it can help.","freight"),
            ("Laws and Interest Groups","Compare coalition legitimacy and reform risks. Check which laws the largest groups favour.","interests"),
            ("Trade and tariffs","Find an import and check the effect of a tariff on border costs and treasury income.","trade"),
            ("Money and credit","Compare the treasury balance with debt and borrowing costs. Check again after settlement.","debt"),
            ("Weathering a panic","Check credit conditions and bank warnings. Review urgent decisions in Events before advancing.","debt")
        };
        int lesson;
        CampaignSession lessonSession;
        readonly JArray lessonEvents = new JArray();
        VisualElement lessonHost;
        bool foldedLesson;
        bool skippingLesson;

        void LessonEvent(string kind, object payload = null)
        {
            if (lesson == 0 || session == null) return;
            if (lessonSession != session)
            {
                lessonSession = session;
                lessonEvents.Clear();
                foldedLesson = false;
            }
            lessonEvents.Add(JObject.FromObject(new {type=kind,payload}));
        }

        void RefreshLesson()
        {
            LessonEvent("snapshot");
            ReadLesson();
        }

        void LessonCard(VisualElement parent)
        {
            if (lesson == 0) return;
            lessonHost = new VisualElement();
            lessonHost.style.minHeight = 0;
            lessonHost.style.flexShrink = 1;
            parent.Add(lessonHost);
            if (lessonSession != session) LessonEvent("start");
            ReadLesson();
        }

        async void ReadLesson()
        {
            if (lesson == 0 || busy || lessonHost?.panel == null || session != lessonSession) return;
            try
            {
                var request = new JObject { ["chapter"]=lesson, ["events"]=lessonEvents };
                var source="ui/tutorial/"+request.ToString(Newtonsoft.Json.Formatting.None);
                var active=session;
                var host=lessonHost;
                int count=lessonEvents.Count;
                busy=true;
                JObject report;
                try { report=await System.Threading.Tasks.Task.Run(()=>active.Inspect(source)); }
                finally { Ready(); }
                if(this==null || active!=session || lesson==0 || host!=lessonHost || host.panel==null)return;
                var card=(JObject)report["tutorial"];
                for(int i=0;i<count;i++)lessonEvents.RemoveAt(0);
                DrawLesson(card);
                if ((int)card["skip"] > 0) StartCoroutine(SkipLesson((int)card["skip"]));
            }
            catch (Exception error)
            {
                lessonHost.Clear();
                Text(lessonHost,error.Message,14);
                Control(lessonHost,"Retry",ReadLesson);
                Control(lessonHost,"Leave",LeaveLesson);
                Decorate(lessonHost);
            }
        }

        System.Collections.IEnumerator SkipLesson(int weeks)
        {
            var active = session;
            Pause();
            skippingLesson = true;
            for (int i=0; i<weeks && active==session && lesson!=0 && !active.Ended; i++)
            {
                int before = active.Clock.Next.Week;
                Step(true);
                while (busy) yield return null;
                if (active!=session || active.Clock.Next.Week==before) break;
            }
            skippingLesson = false;
            ReadLesson();
        }

        void LeaveLesson()
        {
            lesson = 0;
            lessonEvents.Clear();
            lessonSession = null;
            lessonHost.RemoveFromHierarchy();
            lessonHost = null;
        }

        void DrawLesson(JObject card)
        {
            var host = lessonHost;
            host.Clear();
            var head = WelcomeLine(host,"ui-literacy");
            Text(head,$"Chapter {lesson} · {card["title"]}",15,true).style.flexGrow = 1;
            Control(head,foldedLesson ? "+" : "−",()=>{foldedLesson=!foldedLesson;DrawLesson(card);});
            if (foldedLesson) { Decorate(host); return; }
            var body = new ScrollView();
            body.style.maxHeight = 320;
            body.style.minHeight = 0;
            body.style.paddingLeft = body.style.paddingRight = 9;
            body.style.paddingBottom = 6;
            host.Add(body);
            void Send(string kind, object payload = null)
            {
                if (skippingLesson) return;
                LessonEvent(kind,payload);
                if(!QueueAction(ReadLesson))ReadLesson();
            }
            if ((bool)card["done"])
            {
                Text(body,(bool)card["success"] ? "Chapter complete" : "Chapter finished, goal not reached",15,true);
                var metrics = new SortRows<JToken>((item,k)=>(string)item[k],null);
                if (card["table"].HasValues)
                {
                    var metricHead = WelcomeLine(body,null);
                    var name = Text(metricHead,"Measure",13);
                    name.style.width = Length.Percent(48);
                    metrics.Bind(name,"label",false);
                    Text(metricHead,"At step 1",13).style.width = Length.Percent(25);
                    Text(metricHead,"Now",13).style.width = Length.Percent(25);
                }
                foreach (var item in card["table"])
                {
                    var row = WelcomeLine(body,null);
                    metrics.Add(item,row);
                    Text(row,(string)item["label"],13).style.width = Length.Percent(48);
                    Text(row,(string)item["before"],13).style.width = Length.Percent(25);
                    Text(row,(string)item["now"],13).style.width = Length.Percent(25);
                }
                Text(body,"What you learned",15,true);
                foreach (var point in card["learned"] ?? new JArray()) Text(body,"• "+point,13);
                Control(body,"Close the tutorial",LeaveLesson);
            }
            else
            {
                Text(body,$"Step {card["step"]} of {card["count"]}",14,true);
                Text(body,(string)card["text"],14);
                if ((bool)card["world"]) Text(body,"This step requires a map mode unavailable on Aurelith.",13,true);
                if (card["owed"] != null) Text(body,"Not yet available · "+card["owed"]+". Press Next.",13,true);
                foreach (var action in card["actions"])
                {
                    var button = Control(body,(string)action["label"],()=>{
                        if (skippingLesson) return;
                        var order = (JObject)action["cmd"].DeepClone();
                        order["nation"] = nation;
                        session.Issue(order);
                        Send("command",order);
                    });
                    button.style.height = StyleKeyword.Auto;
                    button.style.minHeight = 34;
                    button.style.whiteSpace = WhiteSpace.Normal;
                }
                var bar = Row(body);
                if (card["show"] != null)
                {
                    var show = Control(bar,"Show me",()=>{
                        if (barWarnings?.panel == null) return;
                        Edge(barWarnings,Brass,2);
                        barWarnings.schedule.Execute(()=>Edge(barWarnings,Color.clear,0)).StartingIn(2000);
                    });
                    show.SetEnabled(!(bool)card["world"] && barWarnings?.panel != null);
                }
                if ((bool)card["next"]) Control(bar,"Next",()=>Send("next"));
                var skip = Control(bar,$"Skip {card["weeks"]} weeks ({card["skips"]} left)",()=>Send("skip"));
                skip.SetEnabled(false);
                skip.tooltip = "Week skipping is unavailable in the tutorial.";
                Text(body,"Use Saves to save your progress.",12,true);
                Control(bar,"Leave",LeaveLesson);
            }
            Decorate(host);
        }

        void DiscoveryDialog(string name)
        {
            var tech=setup.Tables.Rows("techs").FirstOrDefault(x=>(string)x["name"]==name || (string)x["id"]==name);
            if(tech==null)return;
            string id=(string)tech["id"];
            page.Q("discovery-dialog")?.RemoveFromHierarchy();
            var shade=new VisualElement{name="discovery-dialog"};
            page.Add(shade);
            shade.style.position=Position.Absolute;
            shade.style.top=shade.style.bottom=shade.style.left=shade.style.right=0;
            shade.style.backgroundColor=new Color(0,0,0,.56f);
            shade.style.alignItems=Align.Center;
            shade.style.justifyContent=Justify.Center;
            var sheet=new VisualElement();
            shade.Add(sheet);
            sheet.style.width=510;
            sheet.style.maxHeight=Length.Percent(80);
            sheet.style.backgroundImage=Lacquer(true);
            WelcomeBorder(sheet,2,Brass);
            var title=Band(sheet,68);
            title.style.backgroundImage=Lacquer();
            Ornament(title);
            title.style.paddingLeft=title.style.paddingRight=14;
            Art(title,"ui-ic-bulb",34,34);
            var heading=Text(title,name.Split('[')[0].Trim()+" Unlocked",20,true);
            heading.style.flexGrow=heading.style.flexShrink=1;
            heading.style.unityTextAlign=TextAnchor.MiddleCenter;
            heading.style.unityFontDefinition=FontDefinition.FromFont(displayFace);
            void Close()=>shade.RemoveFromHierarchy();
            BindBack(shade,Close);
            Seal(title,"ui-ic-back","Back",30,Close).SendToBack();
            Seal(title,"ui-ic-close","Close",30,Close);
            var list=new ScrollView();
            sheet.Add(list);
            list.style.minHeight=90;
            list.style.flexShrink=1;
            list.contentContainer.style.paddingLeft=list.contentContainer.style.paddingRight=16;
            list.contentContainer.style.paddingTop=list.contentContainer.style.paddingBottom=12;
            foreach(var entry in session.UnlockDetails(id)??new JArray())
            {
                string icon=(string)entry["icon"]??"info";
                var line=WelcomeLine(list,icon.StartsWith("b-")?"bi-"+icon.Substring(2):"ui-ic-"+icon,22);
                var label=Text(line,(string)entry["title"],15,true);
                label.style.flexShrink=1;
                line.tooltip=string.Join("\n",entry["lines"]?.Values<string>()??Enumerable.Empty<string>());
                if(!string.IsNullOrEmpty((string)entry["impact"]))Text(list,(string)entry["impact"],14);
                if((string)entry["kind"]=="law")
                    Control(list,"View law",()=>{Close();Open("laws","group:"+entry["group"]);});
            }
            foreach(var next in setup.Tables.Rows("techs").Where(row=>row["needs"] is JArray needs && needs.Values<string>().Contains(id)))
            {
                string target=(string)next["id"];
                Control(list,"Leads to "+((string)next["name"]??target).Split('[')[0].Trim(),()=>{Close();Open("research",target);});
            }
            if(list.contentContainer.childCount==0)Text(list,"No direct unlocks",14);
            var bottom=Band(sheet,50);
            bottom.style.justifyContent=Justify.Center;
            Control(bottom,"Technology",()=>{Close();Open("research",id);});
            var ok=Control(bottom,"OK",Close);
            shade.RegisterCallback<KeyDownEvent>(e=>{
                if(e.keyCode==KeyCode.Escape){Close();e.StopPropagation();}
            });
            Decorate(sheet);
            ok.Focus();
        }

        void NotifyDesk(int previousAlert)
        {
            if((bool?)session.View["eventStatus"]?["pause"]==true &&
                (string)session.View["eventStatus"]["tech"] is string learned)
            {
                DiscoveryDialog(learned);
                return;
            }
            // Consider only this publication, even when routine news arrived last.
            for(int i=receivedNotes.Count-1;i>=0;i--)
            {
                var item=receivedNotes[i];
                if((int)item["serial"]<=previousAlert)break;
                if((bool?)item["mine"]==false || (int?)item["week"]<(int)session.View["week"]-1)continue;
                if(!VisibleNote(item))continue;
                var meta=labels["alerts"][(string)item["kind"]];
                if(((string)item["info"]?["sev"]??(string)meta?["sev"])!="red")continue;
                ShowWarning(item);
                break;
            }
        }

        void ShowWarning(JObject item)
        {
            page.Q("ledger-notification")?.RemoveFromHierarchy();
            var toast = new VisualElement { name = "ledger-notification" };
            toast.style.position = Position.Absolute;
            toast.style.right = 24;
            toast.style.bottom = 24;
            toast.style.width = 385;
            toast.style.backgroundColor = (Color)new Color32(36,58,69,255);
            toast.style.paddingLeft = toast.style.paddingRight = 14;
            toast.style.backgroundImage=Lacquer();
            toast.style.paddingBottom=10;
            Edge(toast,BarRed,1,4);
            var info=item["info"];
            var title=(string)info?["title"]??(string)labels["alerts"][(string)item["kind"]]?["title"]??((string)item["kind"]).Replace('-',' ');
            Text(toast,"Urgent - "+title,18,true).style.color=BarRed;
            Text(toast,Subject(item),15);
            var link=(info?["levers"] as JArray)?.FirstOrDefault(x=>(bool?)x["acts"]!=true && x["screen"]!=null);
            void Review()
            {
                if(toast.parent==null)return;
                toast.RemoveFromHierarchy();
                if(link==null)Go("alerts");
                else OpenAlert(link);
            }
            var bar=Row(toast);
            AlertButton(bar,(string)link?["label"]??"Review",Review);
            AlertButton(bar,"Close",toast.RemoveFromHierarchy);
            toast.RegisterCallback<ClickEvent>(e=>{
                if(e.button==1)toast.RemoveFromHierarchy();
                else if(e.button==0 && !bar.Contains(e.target as VisualElement))Review();
                e.StopPropagation();
            });
            page.Add(toast);
            double remaining=8,started=Time.realtimeSinceStartupAsDouble;
            var expiry=toast.schedule.Execute(toast.RemoveFromHierarchy).StartingIn(8000);
            toast.RegisterCallback<PointerEnterEvent>(e=>{
                remaining=Math.Max(0,remaining-(Time.realtimeSinceStartupAsDouble-started));
                expiry.Pause();
            });
            toast.RegisterCallback<PointerLeaveEvent>(e=>{
                if(toast.parent==null)return;
                started=Time.realtimeSinceStartupAsDouble;
                expiry.ExecuteLater((long)Math.Ceiling(remaining*1000));
            });
        }
    }
}
