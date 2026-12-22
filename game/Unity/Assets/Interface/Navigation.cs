using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using GoodsRequest = Ledger.Simulation.GoodsRequest;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        static readonly string[] ExtraPages = {
            "state","registry","good","freight","overseas","radicals","interests",
            "log","gazette","watch","olgoods","olmarket","oligs"
        };

        void DirectoryBar(VisualElement parent)
        {
            var bar = Row(parent);
            bar.style.backgroundColor = (Color)new Color32(27, 46, 58, 255);
            bar.style.paddingTop = bar.style.paddingLeft = 8;
            void Link(string title, string route)
            {
                var button = Control(bar, title, () => Navigate(route));
                button.style.marginBottom = 8;
                button.style.backgroundColor = (Color)new Color32(43, 68, 80, 255);
                button.style.color = (Color)new Color32(245, 222, 177, 255);
            }
            Link("States","state"); Link("Building registry","registry"); Link("Goods","good");
            Link("Freight","freight"); Link("Overseas","overseas"); Link("Interest groups","interests");
            Link("Radicals","radicals"); Link("Outliner","watch");
            Link("Log","log"); Link("Gazette","gazette");
        }

        void Navigate(string route,string selection=null,int initialTab=0)
            =>NavigateReport(route,selection,initialTab,null);

        static readonly bool GoodsLayoutCheck=Environment.GetCommandLineArgs().Contains("-ledgerLayoutCheck");

        static int GoodsDefaultTab(string layout)=>layout switch {
            "good-world"=>0,"good-local"=>2,"good-applications"=>3,_=>1};

        static GoodsRequest? GoodsSelection(string selection,int tab,string layout)
        {
            // The context capture resolves its capital inside the full selected report.
            if(layout=="good-context")return null;
            var parts=(selection??"").Split('|');
            if(tab<0 || tab>3)tab=GoodsDefaultTab(layout);
            return new GoodsRequest(parts[0],parts.Length>1?parts[1]:"",tab,tab==1);
        }

        void NavigateReport(string route,string selection,int initialTab,IndustryVisit industry,int destination=-1)
        {
            if(route=="site"){Open("buildings","site:"+selection);return;}
            if(route=="interests"){Open("laws","government");return;}
            var replacing=destination>=0?activeVisit:null;
            GoodsRequest? request=null;
            if(route=="good"){
                string layout=GoodsLayoutCheck?
                    Environment.GetEnvironmentVariable("LEDGER_UI_ROUTE"):null;
                request=GoodsSelection(selection,destination>=0?destination:industry?.tab??-1,layout);
            }
            ReadReport("ui/"+route+"|"+selection,BackMount(view=>{
                if(replacing!=null && activeVisit!=replacing)return;
                if (selection != null) view["selection"] = selection;
                view["initialTab"]=initialTab;
                if(route=="state" && selection!=null) LessonEvent("select",new {type="state",id=selection});
                if(replacing==null)LessonEvent("open",new {screen=route});
                var prior=refreshVisit;
                try {
                    if(replacing!=null){
                        refreshVisit=replacing;
                        industry.tab=destination;
                    }
                    ShowInterface(route,view,industry);
                }
                finally { refreshVisit=prior; }
            },out var recover),goodsRequest:request,recoverBack:recover);
        }

        void ShowInterface(string route,JObject view,IndustryVisit industry=null)
        {
            switch (route)
            {
                case "state": case "good": case "registry": case "olmarket": case "olgoods":
                    if(route=="state"||route=="good")industry??=new IndustryVisit();
                    Industry(route,view,industry);break;
                case "freight": case "overseas": Transport(route, view); break;
                case "interests": case "radicals": case "oligs": Society(route, view); break;
                case "watch": Outliner(view); break;
                case "log": case "gazette": Journal(route, view); break;
                default: throw new ArgumentException(route);
            }
            string selection=(string)view["selection"];
            int tab=(int?)view["initialTab"]??0;
            if(route=="state")selection=keyboardState;
            Frame(route,route=="radicals"?AllegianceReopen():()=>NavigateReport(route,selection,tab,industry),
                route=="state"?keyboardState:selection);
        }

        async Task CheckInterface(bool direct,Action<string> verifyBackdrop)
        {
            JObject population=null;
            if(!direct)
            {
                foreach (var route in ExtraPages)
                {
                    var view = await Task.Run(() => session.Inspect("ui/" + route));
                    ShowInterface(route, view);
                    await Task.Yield();
                    if (page.Q<Button>() == null || page.Q<Label>() == null)
                        throw new InvalidDataException("Empty screen " + route);
                    verifyBackdrop(route);
                    Debug.Log("Ledger interface checked " + route);
                }
                population=await Task.Run(()=>session.Inspect("population"));
                foreach(int tab in new[]{0,1,2,3})
                {
                    if(tab==2) population["selectedState"]=population["states"].FirstOrDefault();
                    else population.Remove("selectedState");
                    Population(population,tab);
                    Frame("population");
                    await Task.Yield();
                    verifyBackdrop("population-"+tab);
                    Debug.Log("Population checked "+tab);
                }
                ConstructionPicker(await Task.Run(()=>session.Inspect("construction-planner")));
                Frame("planner");
                await Task.Yield();
                verifyBackdrop("planner");
            }
            var path = Environment.GetEnvironmentVariable("LEDGER_UI_CAPTURE");
            if (string.IsNullOrEmpty(path)) return;
            string capture=Environment.GetEnvironmentVariable("LEDGER_UI_ROUTE")??"state";
            var batch=Environment.GetEnvironmentVariable("LEDGER_UI_BATCH");
            static string EndPanel(string route) => route switch { "good-picker-check" or "good-tariff-check"=>"good", "map-modes" or "hud-map-review" or "hud-review" or "hud-map-details" or "hud-year-review" or "hud-alert-review" or "hud-clock-review" or "hud-controls-review" or "hud-outliner-review"=>"desk", "title-actions"=>"setup", _=>route };
            if(string.IsNullOrEmpty(batch)){
                await CapturePage(capture,path,population);
                verifyBackdrop(EndPanel(capture));
                return;
            }
            try{
                foreach(var route in batch.Split(',')){
                    if(route.Length==0||route.Any(c=>!char.IsLetterOrDigit(c)&&c!='-'&&c!='_'&&c!='.'))throw new InvalidDataException("Unexpected capture route");
                    Environment.SetEnvironmentVariable("LEDGER_UI_ROUTE",route);
                    await CapturePage(route,Path.Combine(Path.GetDirectoryName(path),route+".png"),population);
                    verifyBackdrop(EndPanel(route));
                    Debug.Log("Captured native interface "+route);
                }
            }finally{Environment.SetEnvironmentVariable("LEDGER_UI_ROUTE",capture);}
        }

        void RequirePausedUsa()
        {
            if(Environment.GetEnvironmentVariable("LEDGER_UI_STATIC")!="1" || speed!=0 ||
                session.Clock.Next.Index!=0 || setup.Map!="earth1836" || nation!="usa")
                throw new InvalidOperationException("Order checks require a fresh paused USA layout player.");
        }

        async Task CheckOrderRefresh(string route)
        {
            RequirePausedUsa();
            string source=route switch{"planner"=>"construction-planner","outline"=>"research",_=>route};
            async Task Show()
            {
                var report=await Task.Run(()=>session.Inspect(source));
                if(route=="planner")
                {
                    report["pickedType"]="farm";
                    ConstructionPicker(report);
                    Frame("planner",()=>Plan("farm"));
                    await WaitForForecast();
                }
                else
                {
                    if(route=="diplomacy")report["selectedState"]="mex";
                    Render(source,report);
                }
                for(int i=0;i<6;i++)await Task.Yield();
            }
            Button Target()=>route switch
            {
                "construction"=>page.Query<Button>().ToList().FirstOrDefault(b=>b.tooltip?.IndexOf("auto-pause",StringComparison.OrdinalIgnoreCase)>=0),
                "diplomacy"=>page.Query<Button>().ToList().FirstOrDefault(b=>b.text=="Improve relations"),
                "buildings"=>page.Q("directory-row-farm")?.Q<Button>("directory-subsidy"),
                "research"=>page.Query<Button>().ToList().FirstOrDefault(b=>b.text?.StartsWith("Auto research")==true),
                "outline"=>outline.Query<Button>().ToList().FirstOrDefault(b=>b.Q<Label>()?.text?.EndsWith("government construction")==true),
                "planner"=>page.Query<Button>().ToList().FirstOrDefault(b=>b.name?.StartsWith("construct-in-")==true && b.enabledInHierarchy),
                _=>null
            };
            await Show();
            bool pointer=Environment.GetEnvironmentVariable("LEDGER_UI_CLICKS")=="1" && route!="outline";
            if(route=="research" && page.Q<Button>("technology-inspector-toggle") is Button toggle &&
                toggle.text.StartsWith("Research queue"))
            {
                if(pointer)ClickControl(toggle,page.panel.Pick(toggle.worldBound.center));
                else Submit(toggle);
                for(int i=0;i<6;i++)await Task.Yield();
            }
            var target=Target()??throw new InvalidOperationException("Missing order control "+route);
            if(!target.enabledInHierarchy)throw new InvalidOperationException("Disabled order control "+route);
            var original=activeVisit;
            var before=session.OrderVersion;
            var outlineRow=outline.contentContainer.ElementAt(0);
            string label=target.text;
            void Submit(Button button)
            {
                using var submit=NavigationSubmitEvent.GetPooled();
                submit.target=button;
                button.SendEvent(submit);
            }
            string tip=target.tooltip;
            if(pointer)
            {
                for(var parent=target.parent;parent!=null;parent=parent.parent)
                    if(parent is ScrollView scroll)scroll.ScrollTo(target);
                for(int i=0;i<6;i++)await Task.Yield();
                ClickControl(target,page.panel.Pick(target.worldBound.center));
            }
            else Submit(target);
            if(route=="planner")await WaitForForecast();
            for(int i=0;i<10;i++)await Task.Yield();
            if(session.OrderVersion!=before+1 || activeVisit!=original || activeVisit.orders!=session.OrderVersion || busy)
                throw new InvalidOperationException("Unexpected order count or panel reload "+route);
            if(route!="outline" && route!="planner" && outlineRow.panel==null)throw new InvalidOperationException("Unnecessary outliner redraw "+route);
            if((route=="research" && (Target()==null || Target().text==label)) ||
                (route=="buildings" && (Target()==null || Target().tooltip==tip)))
                throw new InvalidOperationException("Setting did not change "+route);
            if((route=="outline" || route=="planner") && outlineRow.panel!=null)
                throw new InvalidOperationException("Missing construction outliner update "+route);
            if(route=="construction" || route=="diplomacy")
            {
                if(target.enabledInHierarchy)throw new InvalidOperationException("Order enabled while pending "+route);
                Submit(target);
                await Show();
                var reopened=route=="construction"?page.Query<Button>().ToList().FirstOrDefault(b=>b.tooltip=="Queued"):Target();
                if(reopened==null || reopened.enabledInHierarchy || session.OrderVersion!=before+1)
                    throw new InvalidOperationException("Pending order lost on reopen "+route);
            }
            Debug.Log("Paused order checked "+route+" "+session.PendingOrders.Last()["kind"]+(pointer?" pointer":" submit"));
        }

        async Task CheckOrderSettlement()
        {
            if(Environment.GetEnvironmentVariable("LEDGER_UI_SETTLE_ORDERS")!="1" ||
                speed!=0 || busy || session.Clock.Next.Index!=0 || session.PendingOrders.Count!=6 ||
                setup.Map!="earth1836" || nation!="usa")
                throw new InvalidOperationException("Expected six paused USA checks and explicit settlement mode");
            // An unknown technology must leave the domestic queue intact.
            session.Issue(JObject.FromObject(new {kind="researchQueue",nation,args=new {ids=new[]{"unavailable"}}}));
            var kinds=session.PendingOrders.Select(order=>((string)order["kind"]).Replace('_',' ')).ToArray();
            Step(true);
            double deadline=Time.realtimeSinceStartupAsDouble+180;
            while(busy && Time.realtimeSinceStartupAsDouble<deadline)await Task.Yield();
            // Wait for the settled report to mount before opening Settings.
            while((busy || activeVisit?.week!=session.DisplayDay.Week) && Time.realtimeSinceStartupAsDouble<deadline)
                await Task.Yield();
            if(busy || activeVisit?.week!=session.DisplayDay.Week || session.Clock.Next.Index!=7 || session.PendingOrders.Count!=0)
                throw new InvalidOperationException("Expected one settled week and an empty pending order list.");
            string result=(string)session.View["orderDiagnostics"]??"";
            if(string.IsNullOrEmpty(result))throw new InvalidOperationException("Missing settlement diagnostics");
            if(!orderDebug && feedback.text.Contains(result))
                throw new InvalidOperationException("Technical receipts visible during normal play");
            var rejected=receivedNotes.LastOrDefault(a=>(string)a["kind"]=="command-rejected" &&
                (string)a["command"]=="researchQueue");
            if(rejected==null || !Subject(rejected).StartsWith("Research order declined."))
                throw new InvalidOperationException("Missing player-facing research rejection");
            ShowWelcomeSettings();
            var debug=page.Q<Button>("order-debug")??throw new InvalidOperationException("Debug mode missing");
            async Task SetDebug(bool enabled)
            {
                if(orderDebug!=enabled)
                {
                    for(int i=0;i<5;i++)await Task.Yield();
                    ClickControl(debug,page.panel.Pick(debug.worldBound.center));
                    await Task.Yield();
                }
                if(orderDebug!=enabled || feedback.text.Contains(result)!=enabled)
                    throw new InvalidOperationException("Debug preference did not control receipts");
            }
            await SetDebug(false);
            await SetDebug(true);
            Debug.Log("Order settlement checked "+result);
            foreach(var kind in kinds)
            {
                string outcome=kind=="researchQueue"?" declined":" accepted";
                if(!result.Contains(kind+outcome) || !feedback.text.Contains(kind+outcome))
                    throw new InvalidOperationException("Missing order feedback for "+kind+outcome);
            }
            await SetDebug(false);
            page.Q("welcome-settings").RemoveFromHierarchy();
            var report=await Task.Run(()=>session.Inspect("construction"));
            if(report["orderDiagnostics"]!=null || ((string)report["result"])?.Contains("researchQueue")==true)
                throw new InvalidOperationException("Raw settlement feedback leaked to report");
            Render("construction",report);
            for(int i=0;i<6;i++)await Task.Yield();
            if(!page.Query<Button>().ToList().Any(b=>b.enabledInHierarchy &&
                b.tooltip?.IndexOf("auto-pause",StringComparison.OrdinalIgnoreCase)>=0))
                throw new InvalidOperationException("Auto-pause did not unlock after settlement");
        }

        async Task CheckWarnings()
        {
            if(Environment.GetEnvironmentVariable("LEDGER_UI_STATIC")!="1" || speed!=0 || session.Clock.Next.Index!=0)
                throw new InvalidOperationException("Warnings require a fresh paused layout player.");
            Desk();
            var notes=AlertSamples().SelectMany(group=>group).ToArray();
            int count=receivedNotes.Count,before=session.OrderVersion;
            VisualElement Toast()=>page.Q("ledger-notification");
            void Append(JObject note,bool mine)
            {
                var copy=(JObject)note.DeepClone();
                copy["serial"]=alertIndex+1+receivedNotes.Count-count;
                copy["mine"]=mine;
                copy["week"]=0;
                receivedNotes.Add(copy);
            }
            void Click(VisualElement toast,int button)
            {
                using var click=ClickEvent.GetPooled(new Event {
                    type=EventType.MouseUp,button=button,clickCount=1,mousePosition=toast.worldBound.center
                });
                click.target=toast;
                toast.SendEvent(click);
            }
            try
            {
                Append(notes[1],true);
                Append(notes[0],false);
                NotifyDesk(alertIndex);
                if(Toast()!=null)throw new InvalidOperationException("Routine or foreign alert interrupted the player");
                Append(notes[0],true);
                Append(notes[2],true);
                NotifyDesk(alertIndex);
                var toast=Toast()??throw new InvalidOperationException("Urgent alert hidden by later news");
                if(!toast.Q<Label>().text.Contains("Bank Panic"))throw new InvalidOperationException("Wrong urgent alert");
                Click(toast,1);
                if(Toast()!=null)throw new InvalidOperationException("Right-click did not dismiss warning");
                NotifyDesk(alertIndex+4);
                if(Toast()!=null)throw new InvalidOperationException("Old alert repeated");
                ShowWarning(notes[0]);
                toast=Toast();
                using(var enter=PointerEnterEvent.GetPooled()){enter.target=toast;toast.SendEvent(enter);}
                await Task.Delay(8250);
                if(Toast()!=toast)throw new InvalidOperationException("Warning expired during hover");
                using(var leave=PointerLeaveEvent.GetPooled()){leave.target=toast;toast.SendEvent(leave);}
                await Task.Delay(8350);
                if(Toast()!=null)throw new InvalidOperationException("Warning did not expire after hover");
                ShowWarning(notes[0]);
                Click(Toast(),0);
                double deadline=Time.realtimeSinceStartupAsDouble+45;
                while(busy && Time.realtimeSinceStartupAsDouble<deadline)await Task.Yield();
                if(activeVisit?.route!="debt" || session.OrderVersion!=before || session.Clock.Next.Index!=0)
                    throw new InvalidOperationException("Warning did not open credit safely");
                ShowWarning(notes[0]);
                Debug.Log("Urgent warning filtering, hover, expiry, dismissal and routing checked");
            }
            finally {receivedNotes.RemoveRange(count,receivedNotes.Count-count);}
        }

        async Task CheckTitleActions(string path)
        {
            RequirePausedUsa();
            if(Screen.width!=3840 || Screen.height!=2160)
                throw new InvalidOperationException("Title capture requires 3840 x 2160.");
            var campaign=session;
            Button FindAction(string text) => page.Query<Button>().ToList().FirstOrDefault(b=>b.text==text)
                ?? throw new InvalidOperationException("Missing title action "+text);
            async Task Click(string text)
            {
                for(int i=0;i<5;i++)await Task.Yield();
                var button=FindAction(text);
                ClickControl(button,page.panel.Pick(button.worldBound.center));
                for(int i=0;i<5;i++)await Task.Yield();
            }
            FrontPage();
            if(page.Query<Label>().ToList().Any(label=>label.text=="Tutorial"))
                throw new InvalidOperationException("Tutorial section still present on title");
            await CaptureInterface(path);
            await Click("Back to the game");
            if(session!=campaign || page.Q("earth-surface")==null || page.Q("atlas-state")==null)
                throw new InvalidOperationException("Title did not restore the campaign desk");
            RequirePausedUsa();
            FrontPage();
            await Click("Settings");
            if(page.Q("welcome-settings")==null)throw new InvalidOperationException("Title settings did not open");
            await Click("Close");
            if(page.Q("welcome-settings")!=null)throw new InvalidOperationException("Title settings did not close");
            await Click("New game");
            FindAction("Start in 1836");
            Debug.Log("Title actions checked");
        }

        async Task CheckNavigationResponse()
        {
            RequirePausedUsa();
            bool baseline=Environment.GetEnvironmentVariable("LEDGER_UI_RESPONSE_BASELINE")=="1";
            if(busy)throw new InvalidDataException("Navigation check requires an idle campaign");
            if(openPanel!="desk")Desk();
            await Awaitable.EndOfFrameAsync();
            var surface=page.Q("earth-surface")??throw new InvalidDataException("Missing campaign map");
            var orders=session.OrderVersion;
            void Require(bool ok,string message)
            {
                if(!ok)throw new InvalidDataException($"Navigation {message}, panel={openPanel}, busy={busy}");
            }
            string folder=Environment.GetEnvironmentVariable("LEDGER_UI_RESPONSE_CAPTURES");
            bool visual=!string.IsNullOrWhiteSpace(folder);
            (double x,double south,double zoom) Position()=>(terrain.Camera.X,terrain.Camera.South,terrain.Camera.Zoom);
            var expectedPosition=visual?Position():default;
            async Task CaptureResponse(string name)
            {
                Require(Position()==expectedPosition && page.Q("earth-surface")==surface,"camera moved before "+name);
                Require((page.Q("atlas-state")!=null)==(openPanel=="desk"),"wrong map controls "+name);
                await CaptureInterface(Path.Combine(folder,name+".png"));
                Require(Position()==expectedPosition,"camera moved during "+name);
                Debug.Log($"Navigation capture {name} camera={expectedPosition}");
            }
            if(visual)
            {
                Directory.CreateDirectory(folder);
                await CaptureResponse("initial-desk");
            }
            double Press(string title)
            {
                var button=actions.Query<Button>().ToList().FirstOrDefault(b=>b.tooltip==title && b.enabledInHierarchy)
                    ??throw new InvalidDataException("Missing navigation button "+title);
                var hit=page.panel.Pick(button.worldBound.center);
                double start=Time.realtimeSinceStartupAsDouble;
                ClickControl(button,hit);
                return start;
            }
            double Request(string title)
            {
                var frame=actions;
                double start=Press(title);
                Require(busy && actions==frame && feedback.panel!=null &&
                    (baseline || feedback.text=="Opening "+title+"…"),"missing feedback for "+title);
                return start;
            }
            async Task Finish(double start,string input,string destination,bool returning=false)
            {
                var previous=actions;
                string source=openPanel;
                string expected=feedback.text;
                string firstText=null,firstPanel=null;
                double first=-1;
                if(returning && !baseline)Require(source==destination,"deferred return after "+input);
                do
                {
                    await Awaitable.EndOfFrameAsync();
                    double elapsed=(Time.realtimeSinceStartupAsDouble-start)*1000;
                    bool visible=feedback.panel!=null && feedback.visible && feedback.worldBound.height>0 &&
                        feedback.worldBound.Overlaps(page.worldBound) && feedback.resolvedStyle.opacity>0;
                    if(first<0)
                    {
                        first=elapsed;
                        firstPanel=openPanel;
                        firstText=busy && visible && !string.IsNullOrEmpty(feedback.text)?feedback.text:"(none)";
                    }
                    Require(elapsed<30000 && actions.parent==page && page.Q("earth-surface")==surface,
                        "timeout or missing frame after "+input);
                    if(returning && !baseline)Require(openPanel==destination && actions==previous,
                        "late or replaced return after "+input);
                    if(!busy)
                    {
                        Require(openPanel==destination && nextAction==null &&
                            (destination=="desk"?activeVisit==null:activeVisit?.route==destination),
                            "wrong destination after "+input);
                        Debug.Log($"Navigation {input} firstFrameMs={first:F3} settledFrameMs={elapsed:F3} panel={destination} firstPanel={firstPanel} firstFeedback={firstText}");
                        break;
                    }
                    Require(actions==previous && openPanel==source,"stale report after "+input);
                    if(!returning && !baseline)Require(visible && feedback.text==expected,
                        "hidden loading feedback after "+input);
                    await Awaitable.NextFrameAsync();
                }while(true);
                RequirePausedUsa();
                Require(session.OrderVersion==orders,"unexpected order");
                if(visual && input is ("first-Market" or "first-Budget" or "first-Buildings" or
                    "Budget-Market-Buildings" or "Back during Budget" or "Close during Buildings"))
                    await CaptureResponse(input.Replace(' ','-'));
                await Awaitable.NextFrameAsync();
            }

            await Awaitable.NextFrameAsync();
            foreach(string pass in new[]{"first","repeat"})
            {
                await Finish(Request("Market"),pass+"-Market","markets");
                await Finish(Request("Budget"),pass+"-Budget","budget");
                await Finish(Request("Buildings"),pass+"-Buildings","buildings");
                await Finish(Press("Back"),pass+"-Back","budget",true);
                await Finish(Press("Close"),pass+"-Close","desk",true);
            }
            if(visual)
            {
                terrain.Camera.Focus(new Ledger.RealEarth.EarthCamera.Point(-86,-40),38,0);
                DrawAtlas();
                await Awaitable.NextFrameAsync();
                DrawAtlas();
                await Awaitable.EndOfFrameAsync();
                Require(Position()!=expectedPosition,"map focus did not change");
                expectedPosition=Position();
                await Awaitable.NextFrameAsync();
            }
            await Finish(Request("Market"),"Market","markets");
            Request("Budget");
            Request("Market");
            await Finish(Request("Buildings"),"Budget-Market-Buildings","buildings");
            Request("Budget");
            await Finish(Press("Back"),"Back during Budget","markets",true);
            Request("Buildings");
            await Finish(Press("Close"),"Close during Buildings","desk",true);
            await Finish(Request("Budget"),"Budget","budget");
            async Task CheckBudgetTab(string title,int tab,string heading)
            {
                var button=activeVisit.content.Query<Button>().ToList().FirstOrDefault(b=>b.text==title && b.enabledInHierarchy)
                    ??throw new InvalidDataException("Missing Budget tab "+title);
                ClickControl(button,page.panel.Pick(button.worldBound.center));
                double deadline=Time.realtimeSinceStartupAsDouble+30;
                do
                {
                    await Awaitable.EndOfFrameAsync();
                    Require(Time.realtimeSinceStartupAsDouble<deadline,"timeout opening "+title);
                    if(!busy)break;
                    await Awaitable.NextFrameAsync();
                }while(true);
                Require(activeVisit?.route=="budget" && lastBudgetTab==tab &&
                    activeVisit.content.Q(heading)?.panel!=null,"missing Budget section "+heading);
                if(tab==3)Require(activeVisit.content.Query<Label>().ToList().Any(l=>l.text=="Investment pool"),
                    "missing Capital investment pool row");
                RequirePausedUsa();
                Require(session.OrderVersion==orders,"unexpected Budget order");
                if(visual && tab==3)await CaptureResponse("Capital");
                Debug.Log("Budget tab checked "+title+" section "+heading);
                await Awaitable.NextFrameAsync();
            }
            await CheckBudgetTab("Capital",3,"Investors");
            await CheckBudgetTab("Overview",0,"National Revenue");
        }

        async Task CheckBudgetFreshness()
        {
            RequirePausedUsa();
            var original=session;
            int version=session.OrderVersion,count=session.PendingOrders.Count;
            void Require(bool ok,string detail)
            {
                if(!ok)throw new InvalidDataException($"Budget freshness: {detail}, panel={openPanel}, tab={lastBudgetTab}");
            }
            void Submit(Button button)
            {
                Require(button?.panel!=null && button.enabledInHierarchy,"missing or disabled control "+button?.text);
                using var submit=NavigationSubmitEvent.GetPooled();
                submit.target=button;
                button.SendEvent(submit);
            }
            Button Find(string title)=>activeVisit.content.Query<Button>().ToList().FirstOrDefault(b=>b.text==title);
            void Rail(string title)=>Submit(actions.Query<Button>().ToList().FirstOrDefault(b=>b.tooltip==title));
            async Task Wait(string destination)
            {
                double deadline=Time.realtimeSinceStartupAsDouble+30;
                do
                {
                    await Awaitable.NextFrameAsync();
                    Require(Time.realtimeSinceStartupAsDouble<deadline,"timeout opening "+destination);
                }while(busy);
                RequirePausedUsa();
                Require(session==original && session.OrderVersion==version && session.PendingOrders.Count==count,
                    "unexpected session or order change");
                Require(openPanel==destination && activeVisit?.route==destination && activeVisit.orders==version &&
                    nextAction==null,"expected "+destination);
            }
            async Task Compare(bool capital)
            {
                await Wait("budget");
                var body=activeVisit.content;
                Require(lastBudgetTab==(capital?3:0) && body.Q(capital?"Investors":"National Revenue")?.panel!=null,
                    "wrong Budget tab");
                var entry=reports.Peek(ReportStore.Key(capital?"budget":"budget-overview",false,null));
                Require(entry!=null && entry.day==session.DisplayDay.Index && entry.orders==version && entry.data!=null,
                    "stale report key");
                var fresh=await Task.Run(()=>session.Inspect("budget"));
                var books=(JObject)fresh["books"];
                Require(books["types"] is JArray types && types.Count>0 && (bool)books["returnsKnown"],
                    "missing full returns");
                if(!capital)
                {
                    books["types"]=null;
                    books["returnsKnown"]=false;
                    var cached=(JObject)entry.data["books"];
                    void Omitted(JObject full,JObject overview,string key)
                    {
                        Require(full.Remove(key) && overview.Property(key)==null,"missing full or stale overview field "+key);
                    }
                    Omitted(books,cached,"coming");
                    Omitted(books,cached,"sites");
                    if(books["finance"] is JObject finance)
                        foreach(string key in new[]{"banks","exchange","neighbours","pins","cards"})
                            Omitted(finance,(JObject)cached["finance"],key);
                }
                Require(JToken.DeepEquals(entry.data,fresh),"cached report differs from fresh Budget");
                Debug.Log($"Budget freshness matched full read tab={lastBudgetTab} orders={version}");
            }
            void Pending(bool paused)
            {
                Require(Find("Pause All").enabledInHierarchy!=paused && Find("Resume All").enabledInHierarchy==paused &&
                    activeVisit.content.Query<Label>().ToList().Any(l=>l.text==(paused?"Paused":"Running")+" · Pending"),
                    "wrong pending construction state");
            }
            async Task Change(bool paused)
            {
                Submit(Find(paused?"Pause All":"Resume All"));
                version++;
                count++;
                await Wait("budget");
                var order=session.PendingOrders[count-1];
                Require((string)order["kind"]=="set_works_pause" && (string)order["nation"]==nation &&
                    (bool?)order["args"]?["paused"]==paused,"unexpected construction order");
                Pending(paused);
                Rail("Market");
                await Wait("markets");
                Rail("Budget");
                await Compare(false);
                Pending(paused);
            }

            Require(!busy && count==0 && version==0,"expected idle unmodified campaign");
            Rail("Budget");
            await Compare(false);
            Submit(Find("Capital"));
            Require(busy,"Capital did not request full Budget");
            Submit(Find("Overview"));
            await Compare(false);
            Submit(Find("Capital"));
            await Compare(true);
            Submit(Find("Overview"));
            await Wait("budget");
            Require(lastBudgetTab==0,"Capital did not return to Overview");
            Rail("Market");
            Require(busy,"Market read did not start");
            Rail("Budget");
            await Compare(false);
            await Change(true);
            Submit(Find("Capital"));
            await Compare(true);
            Submit(Find("Overview"));
            await Wait("budget");
            await Change(false);

            Rail("Buildings");
            await Wait("buildings");
            var directory=reports.Peek(ReportStore.Key("buildings-directory",false,null))?.data;
            Require(directory!=null && activeVisit.content.Q("directory-row-farm")!=null,"missing directory");
            var freshDirectory=await Task.Run(()=>session.Inspect("buildings-directory"));
            void CheckDirectory()
            {
                var entry=reports.Peek(ReportStore.Key("buildings-directory",false,null));
                Require(entry!=null && entry.day==session.DisplayDay.Index && entry.orders==version &&
                    ReferenceEquals(entry.data,directory) && directory["selectedBuilding"]==null &&
                    JToken.DeepEquals(directory,freshDirectory),"directory replaced, stale or mutated by site selection");
            }
            CheckDirectory();
            var farm=directory["buildings"].OfType<JObject>().First(b=>(string)b["type"]=="farm" &&
                b["into"]?.Type is null or JTokenType.Null);
            string id=(string)farm["id"];
            var content=activeVisit.content;
            Open("buildings","site:"+id);
            await Wait("site");
            Require(activeVisit.selection==id && !string.IsNullOrEmpty(id),"wrong site");
            CheckDirectory();
            Rail("Back");
            await Wait("buildings");
            Require(activeVisit.content==content,"lost directory on Back");
            CheckDirectory();
            Rail("Budget");
            await Compare(false);
            Rail("Buildings");
            await Wait("buildings");
            CheckDirectory();
            Require(activeVisit.content.Q("directory-row-farm")!=null,"missing farm after reopening directory");
            Rail("Budget");
            await Compare(false);
            Pending(false);
            Debug.Log("Building directory reused unchanged after site, Back and reopen");
            Debug.Log("Budget freshness checked interrupted navigation, Capital, Pause All and Resume All");
        }

        async Task CheckGoodTariffs()
        {
            RequirePausedUsa();
            var owner=session;
            int version=owner.OrderVersion,count=owner.PendingOrders.Count;
            void Require(bool ok,string detail)
            {
                if(!ok)throw new InvalidDataException("Goods tariff check: "+detail);
            }
            Require(count==0,"expected a separate disposable campaign");
            Require(Screen.width==3840 && Screen.height==2160,"expected 3840 × 2160");
            Label Status(string dir)=>activeVisit.content.Q<Label>("good-tariff-"+dir+"-status");
            Button Level(string dir,int level)=>activeVisit.content.Q<Button>($"good-tariff-{dir}-{level}");
            string Signed(int level)=>level.ToString("+0;-0;0");
            void Current()
            {
                RequirePausedUsa();
                Require(session==owner && !busy && nextAction==null && !NeedsReport() &&
                    activeVisit?.route=="good" && activeVisit.selection=="grain" && activeVisit.orders==version &&
                    owner.OrderVersion==version && owner.PendingOrders.Count==count,"unexpected read, visit or order");
            }
            async Task OpenGrain()
            {
                Navigate("good","grain");
                double deadline=Time.realtimeSinceStartupAsDouble+30;
                do
                {
                    await Awaitable.NextFrameAsync();
                    Require(Time.realtimeSinceStartupAsDouble<deadline,"opening Grain");
                }while(busy);
                Current();
                var status=Status("export");
                Require(status?.panel!=null,"missing export status");
                status.GetFirstAncestorOfType<ScrollView>()?.ScrollTo(status);
                await Awaitable.NextFrameAsync();
            }
            await OpenGrain();
            var visit=activeVisit;
            int navigation=navigationVersion;
            var levels=new[]{1,2,3,-1,-2,-3,0};
            var directions=new[]{"import","export"};
            var settled=directions.ToDictionary(dir=>dir,dir=>levels.Single(level=>Status(dir).text=="Settled "+Signed(level)));
            var allowed=directions.ToDictionary(dir=>dir,dir=>levels.Where(level=>Level(dir,level)?.enabledInHierarchy==true).ToArray());
            var controls=directions.SelectMany(dir=>levels.Select(level=>Level(dir,level))).ToArray();
            var labels=directions.Select(Status).ToArray();
            var bounds=controls.Select(button=>button.worldBound).ToArray();
            void Highlight(string dir,int selected)
            {
                foreach(int level in levels)
                {
                    var style=Level(dir,level).style;
                    var expected=level==selected?BarGold:Color.clear;
                    Require(style.borderTopColor.value==expected && style.borderBottomColor.value==expected &&
                        style.borderLeftColor.value==expected && style.borderRightColor.value==expected &&
                        style.borderTopWidth.value==2,"incorrect tariff highlight "+dir+" "+level);
                }
            }
            foreach(string dir in directions)Highlight(dir,settled[dir]);
            void Stable()
            {
                Current();
                Require(activeVisit==visit && navigationVersion==navigation &&
                    controls.SequenceEqual(directions.SelectMany(dir=>levels.Select(level=>Level(dir,level)))) &&
                    labels.SequenceEqual(directions.Select(Status)),"tariff controls replaced");
            }
            void Queued(string dir,int level)
            {
                Highlight(dir,level);
                var status=Status(dir);
                string expected="Settled "+Signed(settled[dir])+" · Queued "+Signed(level);
                Require(status?.panel!=null && status.visible && status.text==expected &&
                    status.worldBound.Overlaps(page.worldBound) && !Level(dir,level).enabledInHierarchy,
                    expected+" for "+dir+", got "+status?.text);
            }
            async Task Activate(string dir,int level)
            {
                var button=Level(dir,level);
                Require(button?.panel!=null && button.enabledInHierarchy && button.visible &&
                    button.worldBound.Overlaps(page.worldBound),"hidden or disabled "+dir+" "+level);
                ClickControl(button,button.panel.Pick(button.worldBound.center));
                version++;
                count++;
                // No frame or report read may intervene before the pending choice is visible.
                Stable();
                Queued(dir,level);
                var order=owner.PendingOrders[count-1];
                var args=order["args"];
                Require((string)order["kind"]=="setTariffLevel" && (string)order["nation"]=="usa" &&
                    (string)args?["good"]=="grain" && (string)args?["dir"]==dir && (int?)args?["level"]==level,
                    "incorrect command for "+dir+" "+level);
                await Awaitable.NextFrameAsync();
                Stable();
                Queued(dir,level);
                Require(bounds.SequenceEqual(controls.Select(control=>control.worldBound)),"tariff button bounds changed");
            }
            Require(allowed.Values.All(options=>options.Length>0),"expected unlocked import and export levels");
            int import=allowed["import"][0],export=allowed["export"][0];
            await Activate("import",import);
            await Activate("export",export);
            Queued("import",import);
            await Activate("import",settled["import"]);
            Require(Level("import",import).enabledInHierarchy,"reversal left previous import choice disabled");
            import=allowed["import"].Last();
            await Activate("import",import);
            Queued("export",export);
            await Awaitable.NextFrameAsync();
            Stable();
            Desk();
            await OpenGrain();
            Current();
            Queued("import",import);
            Queued("export",export);
            Debug.Log($"Verified immediate Grain import {Signed(import)} and export {Signed(export)}, reversal and reopen, {count} orders");
        }

        async Task CheckGoodPicker(string path)
        {
            RequirePausedUsa();
            var owner=session;
            int orders=owner.OrderVersion;
            var report=await Task.Run(()=>owner.Inspect("ui/good|grain"));
            var goods=(JArray)report["commodities"];
            string state=(string)report["capital"];
            int grain=goods.IndexOf(goods.First(g=>(string)g["id"]=="grain"));
            int other=grain==0?1:0;
            if(goods.Count<2 || string.IsNullOrEmpty(state))
                throw new InvalidDataException("Goods picker needs a capital and two commodities");
            string Selection(int index)=>(string)goods[index]["id"]+"|"+state;
            async Task<DropdownField> Mounted(int index)
            {
                double deadline=Time.realtimeSinceStartupAsDouble+30;
                do
                {
                    await Awaitable.NextFrameAsync();
                    if(Time.realtimeSinceStartupAsDouble>=deadline)
                        throw new TimeoutException("Opening "+Selection(index));
                }while(busy);
                RequirePausedUsa();
                if(session!=owner || session.OrderVersion!=orders || nextAction!=null ||
                    activeVisit?.route!="good" || activeVisit.selection!=Selection(index))
                    throw new InvalidDataException($"Expected {Selection(index)}, got {activeVisit?.selection}");
                var picker=activeVisit.content.Q<DropdownField>();
                if(picker?.panel==null || !picker.enabledInHierarchy || picker.choices.Count!=goods.Count || picker.index!=index)
                    throw new InvalidDataException("Incorrect Goods picker for "+Selection(index));
                return picker;
            }
            Navigate("good",Selection(grain));
            var original=await Mounted(grain);
            original.index=other;
            await Mounted(other);
            await CaptureInterface(Path.Combine(Path.GetDirectoryName(path),"good-picker-switched.png"));
            Back();
            await Mounted(grain);
            Debug.Log($"Verified Goods picker {Selection(grain)} to {Selection(other)} and Back");
            await CaptureInterface(path);

            void Submit(Button button)
            {
                if(button?.panel==null || !button.enabledInHierarchy)
                    throw new InvalidDataException("Missing Local Prices control "+button?.text);
                using var submit=NavigationSubmitEvent.GetPooled();
                submit.target=button;
                button.SendEvent(submit);
            }
            Button GoodControl(string text)=>activeVisit.content.Query<Button>().ToList().First(b=>b.text==text);
            var history=visits.ToArray();
            int events=lessonEvents.Count;
            Submit(GoodControl("World overview"));
            Submit(GoodControl("Market"));
            await Mounted(grain);
            var compare=GoodControl("Compare your states");
            if(compare.panel==null || !compare.enabledInHierarchy || !visits.SequenceEqual(history) ||
                lessonEvents.Count!=events || activeVisit.content.Query<Label>().ToList().Any(l=>l.text=="World production"))
                throw new InvalidDataException("World to Market reselect lost scoped controls or changed history or lessons");
            Debug.Log("Verified rapid Goods World to Market reselect");
            Submit(GoodControl("Local Prices"));
            await Mounted(grain);
            var states=report["states"].Values<string>().ToArray();
            string StateName(string id)=>(string)setup.Tables.Find("states",id)?["name"]??id;
            var ascending=states.OrderBy(StateName).ToArray();
            var descending=ascending.Reverse().ToArray();
            VisualElement Rows()=>activeVisit.content.Q("good-local-rows");
            Button ReverseButton()=>activeVisit.content.Q<Button>("good-local-reverse");
            DropdownField Sort()=>ReverseButton().parent.Q<DropdownField>();
            var rows=Rows().Children().ToArray();
            if(rows.Length!=states.Length || rows.Length<2)
                throw new InvalidDataException("Expected multiple Local Prices rows");
            var originalRows=states.Zip(rows,(id,row)=>(id,row)).ToDictionary(pair=>pair.id,pair=>pair.row);
            void CheckRows(string[] expected,bool trade,bool reused=true)
            {
                var list=Rows();
                if(list.childCount!=expected.Length)throw new InvalidDataException("Local Prices row count");
                for(int i=0;i<expected.Length;i++)
                {
                    var row=list[i];
                    var id=expected[i];
                    bool expanded=row.childCount>1 && row[1].style.display.value!=DisplayStyle.None;
                    if((reused && row!=originalRows[id]) || row.Q<Button>()?.text!=StateName(id) || expanded!=trade)
                        throw new InvalidDataException($"Local Prices row {i} expected {id}, trade={trade}, reused={reused}");
                }
            }
            CheckRows(states,false);
            Sort().index=1;
            CheckRows(ascending,false);
            Submit(ReverseButton());
            CheckRows(descending,false);
            var disclosure=activeVisit.content.Q<Button>("good-local-trade");
            Submit(disclosure);
            CheckRows(descending,true);
            Submit(disclosure);
            CheckRows(descending,false);
            Submit(disclosure);
            CheckRows(descending,true);
            await CaptureInterface(Path.Combine(Path.GetDirectoryName(path),"good-picker-local.png"));
            var prior=activeVisit;
            Submit(Rows()[0].Q<Button>());
            double deadline=Time.realtimeSinceStartupAsDouble+30;
            do
            {
                await Awaitable.NextFrameAsync();
                if(Time.realtimeSinceStartupAsDouble>=deadline)throw new TimeoutException("Opening Local Prices state");
            }while(busy);
            if(activeVisit?.route!="state" || activeVisit.selection!=descending[0] ||
                visits.Count==0 || visits[visits.Count-1]!=prior)
                throw new InvalidDataException("Wrong Local Prices state link or history");
            // Exercise the evicted-content branch of Previous without advancing time or issuing orders.
            prior.content=null;
            Back();
            await Mounted(grain);
            if(Sort().index!=1 || ReverseButton().text!="Descending" || Rows()==rows[0].parent)
                throw new InvalidDataException("Local Prices rebuild lost sort or retained the old panel");
            CheckRows(descending,true,false);
            await CaptureInterface(Path.Combine(Path.GetDirectoryName(path),"good-picker-rebuilt.png"));
            Debug.Log("Verified Local Prices row reuse, state link and evicted Back sort and disclosure");
        }

        async Task CheckVisitChoices()
        {
            RequirePausedUsa();
            var owner=session;
            int orders=owner.OrderVersion;
            void Require(bool ok,string reason)
            {
                if(!ok)throw new InvalidDataException("Paused Back "+activeVisit?.route+": "+reason);
            }
            async Task<ReportPanel> Mounted(string route)
            {
                double deadline=Time.realtimeSinceStartupAsDouble+30;
                do {
                    await Awaitable.NextFrameAsync();
                    Require(Time.realtimeSinceStartupAsDouble<deadline,"timeout opening "+route);
                }while(busy);
                await Awaitable.NextFrameAsync();
                RequirePausedUsa();
                Require(session==owner && owner.OrderVersion==orders && nextAction==null,"campaign changed");
                Require(activeVisit?.route==route && activeVisit.week==owner.DisplayDay.Week &&
                    activeVisit.content?.panel!=null && !NeedsReport(),"expected current "+route);
                return activeVisit.content as ReportPanel;
            }
            void Submit(VisualElement control)
            {
                Require(control?.panel!=null && control.enabledInHierarchy,"missing control");
                using var ev=NavigationSubmitEvent.GetPooled();
                ev.target=control;
                control.SendEvent(ev);
            }
            foreach(var (route,state) in new[]{("buildings",(string)null),("population","states"),
                ("budget","states"),("trade","foreign"),("trade","quotes:grain")})
            {
                Open(route,state);
                var original=await Mounted(route);
                Require(original?.memory!=null,"missing choices");
                Label Taxes(ReportPanel p)=>p.Query<Label>().ToList().First(l=>l.text=="Taxes ↕" || l.text=="Taxes ↓");
                if(route=="buildings")Submit(original.Query<Button>().ToList().First(b=>
                    b.name?.StartsWith("method-")==true && b.worldBound.Overlaps(original.contentViewport.worldBound)));
                else if(route=="population")original.Q<TextField>("population-state-search").value="York";
                else if(route=="budget")Submit(Taxes(original));
                else Submit(original.Query<Button>().ToList().First(b=>b.text==(state=="foreign"?"Domestic Trade":"Charts")));
                void Check(ReportPanel panel,bool retained)
                {
                    Require((panel.memory==original.memory)==retained,"wrong visit memory");
                    bool chosen=route switch{
                        "buildings"=>ReportMemory<MethodPickerState>(panel).type!=null,
                        "population"=>panel.Q<TextField>("population-state-search").value=="York",
                        "budget"=>Taxes(panel).text=="Taxes ↓",
                        _=>((string)panel.userData)?.StartsWith(state=="foreign"?"domestic:":"charts:")==true
                    };
                    Require(chosen==retained,"incorrect choice for "+state);
                }
                Check(original,true);
                var previous=activeVisit;
                Open("markets");
                await Mounted("markets");
                Require(visits.Last()==previous,"wrong history entry");
                previous.week=-1; // Invalidate only this disposable layout visit.
                if(route=="population")
                {
                    var visible=activeVisit;
                    var history=visits.ToArray();
                    Back();
                    Require(readingReport && activeVisit==visible && visits.SequenceEqual(history),
                        "stale Back consumed history before its read completed");
                    Open("budget");
                    await Mounted("budget");
                    var kept=history.Skip(Math.Max(0,history.Length-19)).ToArray();
                    Require(visits.SequenceEqual(kept.Append(visible)),"supersession lost or duplicated a visit");
                    Back();
                    await Mounted("markets");
                    Require(activeVisit.content==visible.content && visits.SequenceEqual(kept),
                        "Back failed to restore the original Markets visit");
                }
                Back();
                var rebuilt=await Mounted(route);
                Require(rebuilt!=original && original.panel==null,"stale panel reused");
                Require(!visits.Contains(previous),"accepted Back left a duplicate history entry");
                Check(rebuilt,true);
                Open(route,state);
                var fresh=await Mounted(route);
                Require(fresh!=rebuilt && rebuilt.panel==null,"panel reused on new visit");
                Check(fresh,false);
                Debug.Log("Verified paused stale Back and new visit "+route+" "+state);
            }
        }

        async Task CapturePage(string capture,string path,JObject population)
        {
            if(capture=="budget-freshness")await CheckBudgetFreshness();
            else if(capture=="visit-choices")await CheckVisitChoices();
            else if(capture=="good-tariff-check")await CheckGoodTariffs();
            else if(capture=="good-picker-check") { await CheckGoodPicker(path); return; }
            else if(capture=="navigation-response")await CheckNavigationResponse();
            else if(capture=="order-settlement")await CheckOrderSettlement();
            else if(capture=="economic-orders") { RequirePausedUsa(); await CheckEconomicOrders(); }
            else if(capture=="buildings-method-orders") { RequirePausedUsa(); await CheckDirectoryMethods(path); return; }
            else if(capture=="industry-orders") { RequirePausedUsa(); await CheckIndustryOrders(); }
            else if(capture=="check-government") { RequirePausedUsa(); await CheckGovernmentInteractions(); }
            else if(capture=="hud-map-details") { RequirePausedUsa(); await CheckHudMapDetails(path); }
            else if(capture=="hud-year-review") { RequirePausedUsa(); await CheckHudControlsReview(path,yearReview:true); return; }
            else if(capture=="hud-alert-review") { await CheckHudControlsReview(path,alertOnly:true); return; }
            else if(capture=="hud-clock-review") { RequirePausedUsa(); await CheckHudControlsReview(path,clockOnly:true); return; }
            else if(capture=="hud-controls-review") { RequirePausedUsa(); await CheckHudControlsReview(path); return; }
            else if(capture=="hud-outliner-review") { RequirePausedUsa(); await CheckHudOutlinerReview(path); }
            else if(capture=="hud-review") { RequirePausedUsa(); await CheckHudReview(path); }
            else if(capture=="hud-map-review") { RequirePausedUsa(); await CheckMapModes(path); }
            else if(capture=="map-modes") { RequirePausedUsa(); await CheckMapModes(); }
            else if(capture=="people-actions") { RequirePausedUsa(); await CheckPeopleInteractions(); }
            else if(capture=="urgent-warning")await CheckWarnings();
            else if(capture.StartsWith("refresh-"))await CheckOrderRefresh(capture.Substring(8));
            else if(capture=="buildings-actions")await CheckDirectoryButtons();
            else if(capture=="desk") Desk();
            else if(capture=="title-actions") { await CheckTitleActions(path); return; }
            else if(capture=="front") FrontPage();
            else if(capture=="setup") Draw();
            else if(capture=="settings") { FrontPage(); ShowWelcomeSettings(); }
            else if(capture=="saves-actions")
            {
                if(Environment.GetEnvironmentVariable("LEDGER_UI_STATIC")!="1" || speed!=0)
                    throw new InvalidOperationException("Expected a paused layout player");
                // Never use the player's slot directory for destructive action checks.
                var isolated=new Ledger.Simulation.SaveSlots(Path.Combine(Path.GetDirectoryName(path),"slots-"+Guid.NewGuid().ToString("N")));
                var snapshot=await Task.Run(()=>session.Snapshot());
                bool loaded=false;
                SaveScreen.Show(Panel(),isolated,snapshot,setup.Map,(save,id)=>loaded=save!=null && id==setup.Map,Previous);
                Button Find(string label)=>page.Query<Button>().ToList().FirstOrDefault(b=>b.text==label && b.enabledInHierarchy);
                async Task WaitFor(Func<bool> ready,string action)
                {
                    double end=Time.realtimeSinceStartupAsDouble+60;
                    while(!ready()){
                        if(Time.realtimeSinceStartupAsDouble>end)throw new TimeoutException(action);
                        await Task.Yield();
                    }
                }
                async Task SubmitSave(string label,Func<bool> done)
                {
                    await WaitFor(()=>Find(label)!=null,label);
                    var button=Find(label);
                    using(var e=NavigationSubmitEvent.GetPooled()){e.target=button;button.SendEvent(e);}
                    await WaitFor(done,label);
                }
                await SubmitSave("Save here",()=>Find("Replace save")!=null);
                var original=Find("Replace save");
                await SubmitSave("Replace save",()=>original.panel==null && Find("Load")!=null);
                await SubmitSave("Load",()=>loaded);
                await CaptureInterface(Path.Combine(Path.GetDirectoryName(path),"save-replaced.png"));
                await SubmitSave("Delete",()=>Find("Save here")!=null && Find("Load")==null);
                if(isolated.List().Count!=0)throw new InvalidOperationException("Delete left a slot");
                Debug.Log("Verified one-click replace, load and delete in isolated storage");
            }
            else if(capture=="saves" || capture=="saves-bottom")
            {
                SaveMenu();
                for(int i=0; i<600 && page.Q("save-list-ready")==null; i++) await Task.Yield();
                if(page.Q("save-list-ready")==null) throw new TimeoutException("Save list");
                if(capture=="saves-bottom")
                {
                    for(int i=0;i<6;i++)await Task.Yield();
                    foreach(var list in page.Query<ScrollView>().ToList())
                        list.scrollOffset=new Vector2(0,list.verticalScroller.highValue);
                }
            }
            else if(capture.StartsWith("buildings-")) Render("buildings",await Task.Run(()=>session.Inspect("buildings")));
            else if(capture.StartsWith("registry-")) ShowInterface("registry",await Task.Run(()=>session.Inspect("ui/registry")));
            else if(capture.StartsWith("workforce-"))
            {
                var jobs=await Task.Run(()=>session.Inspect("workforce"));
                if(capture=="workforce-profession") jobs["selectedProfession"]="cottagers";
                jobs["workforceTab"]=capture=="workforce-1"?1:0;
                Render("workforce",jobs);
                if(capture=="workforce-selector")
                {
                    var picker=page.Q<DropdownField>("workforce-state")??throw new InvalidDataException("No workforce selector");
                    var choices=picker.choices;
                    if(choices.Count!=choices.Distinct().Count())throw new InvalidDataException("Ambiguous workforce states");
                    var original=picker.index;
                    int selected=(original+1)%choices.Count;
                    picker.index=selected;
                    await Task.Yield();
                    picker=page.Q<DropdownField>("workforce-state");
                    if(picker.index!=selected)throw new InvalidDataException("Wrong wage location");
                    picker.index=original;
                    await Task.Yield();
                    if(page.Q<DropdownField>("workforce-state").index!=original)
                        throw new InvalidDataException("Wage location not restored");
                    Debug.Log($"Verified {choices.Count} distinct workforce locations and restored {choices[original]}");
                }
            }
            else if(capture.StartsWith("freight-") || capture.StartsWith("overseas-") || capture.StartsWith("radicals-"))
            {
                var parts=capture.Split('-');
                var details=await Task.Run(()=>session.Inspect("ui/"+parts[0]));
                details["initialTab"]=int.Parse(parts[1]);
                ShowInterface(parts[0],details);
            }
            else if(capture=="planner" || capture.StartsWith("planner-")){
                ConstructionPicker(await Task.Run(()=>session.Inspect("construction-planner")));
                Frame("planner");
                await WaitForForecast();
                if(capture.StartsWith("planner-ohio",StringComparison.Ordinal))
                {
                    if(terrain==null || plannerPreview==null)throw new InvalidOperationException("Missing planner overlay");
                    int version=session.OrderVersion;
                    if(capture.EndsWith("-five"))
                    {
                        var levels=page.Q<Button>("planner-levels-5")??throw new InvalidOperationException("Missing quantity selector");
                        using var submit=NavigationSubmitEvent.GetPooled();
                        submit.target=levels;
                        levels.SendEvent(submit);
                        await Task.Delay(200);
                    }
                    var point=new Ledger.RealEarth.EarthCamera.Point(-82.99,-39.96);
                    terrain.Camera.Focus(point,12,0);
                    terrain.Hover(terrain.Camera.Project(point));
                    for(int i=0;i<6;i++)await Task.Yield();
                    var card=page.Q("planner-map-forecast")??throw new InvalidOperationException("Missing state forecast");
                    var copy=string.Join(" ",card.Query<Label>().ToList().Select(l=>l.text));
                    bool unavailable=copy.Contains("Cannot build");
                    bool allowBlock=capture.Contains("-coal") || capture.Contains("-cotton");
                    bool correct=unavailable?allowBlock:copy.Contains(capture.EndsWith("-five")?"queue 5 levels":"queue 1 level");
                    if(!copy.Contains("Ohio") || !correct || version!=session.OrderVersion)throw new InvalidOperationException("Incorrect hover forecast: "+copy);
                }
            }
            else if(capture=="site-project")
            {
                var project=await Task.Run(()=>session.Inspect("construction"));
                var site=project["construction"]["sites"].First();
                ProjectSheet(Panel(),project,(string)site["type"],(string)site["state"],true);
                Frame("site");
            }
            else if(capture.StartsWith("state-") || capture.StartsWith("good-"))
            {
                string route=capture.Split('-')[0];
                string state=route=="state"?Environment.GetEnvironmentVariable("LEDGER_UI_STATE"):null;
                var request=route=="good"?GoodsSelection(state,-1,capture):null;
                var report=await Task.Run(()=>session.Inspect("ui/"+route+(string.IsNullOrEmpty(state)?"":"|"+state),false,null,request));
                if(!string.IsNullOrEmpty(state))report["selection"]=state;
                ShowInterface(route,report);
                if(!string.IsNullOrEmpty(state)&&terrain!=null){
                    var locate=page.Q<Button>("state-locate")??throw new InvalidOperationException("Missing state locator");
                    await Task.Yield();
                    await Task.Yield();
                    ClickControl(locate,page.panel.Pick(locate.worldBound.center));
                    // Camera flight caps each integration step at 33 ms.
                    for(int i=0;i<90&&terrain.Camera.Moving;i++)terrain.Camera.Advance(.033);
                    DrawAtlas();
                    if(atlasSelection!=setup.Tables["states"].IndexOf(state)||terrain.Camera.Moving||terrain.Camera.Zoom<2)
                        throw new InvalidOperationException("State locator failed");
                }
                if(capture=="state-blocked" || capture=="state-buildings"){
                    await Task.Yield();
                    await Task.Yield();
                    var cards=page.Query<Button>().ToList().Where(b=>b.name?.StartsWith("state-build-")==true).ToList();
                    var types=cards.Select(b=>b.name.Substring("state-build-".Length)).ToHashSet();
                    if(page.Q<DropdownField>("state-building-sort")?.index!=0 ||
                        !types.SetEquals(setup.Tables.Rows("buildings").Select(row=>(string)row["id"])))
                        throw new InvalidOperationException("State sector list does not cover every building type");
                    Debug.Log($"State Buildings verified {types.Count} types across {cards.Count} cards");
                    if(capture=="state-blocked"){
                        var blocked=cards.First(b=>!b.enabledSelf);
                        blocked.GetFirstAncestorOfType<ScrollView>().ScrollTo(blocked);
                        for(int frame=0;frame<6;frame++)await Task.Yield();
                        var picked=page.panel.Pick(blocked.worldBound.center);
                        if(picked!=blocked.parent || string.IsNullOrEmpty(picked.tooltip))
                            throw new InvalidOperationException("Disabled Build has no accessible reason");
                        using(var move=PointerMoveEvent.GetPooled()){
                            move.target=picked;
                            picked.SendEvent(move);
                        }
                        await Task.Yield();
                        await Task.Yield();
                        var hint=page.Q("native-hint");
                        if(hint==null || !hint.Query<Label>().ToList().Any(label=>label.text==picked.tooltip && label.worldBound.width>0))
                            throw new InvalidOperationException("Missing disabled Build hint for "+blocked.name);
                        Debug.Log(blocked.name+" hover verified: "+picked.tooltip);
                    }
                }
                if(capture=="state-construct"||capture=="state-forecast"||capture=="state-order"){
                    async Task ClickBuild(Button button){
                        await Task.Yield();
                        await Task.Yield();
                        var position=button.worldBound.center;
                        var hit=page.panel.Pick(position);
                        ClickControl(button,hit);
                        while(busy)await Task.Yield();
                        await Task.Yield();
                    }
                    var option=page.Query<Button>().ToList().First(x=>x.name?.StartsWith("state-build-")==true && x.enabledInHierarchy && (capture!="state-order" || (double)x.userData>=5));
                    option.GetFirstAncestorOfType<ScrollView>()?.ScrollTo(option);
                    await ClickBuild(option);
                    if(openPanel!="planner")throw new InvalidOperationException("State Build did not open construction");
                    if(capture!="state-construct"){
                        await WaitForForecast();
                        if(!(activeVisit.content.userData is ConstructionVisit selection)||option.name!="state-build-"+selection.type)
                            throw new InvalidOperationException("Construction choice did not register");
                        if(capture=="state-order"){
                            // Only the disposable, paused layout player may submit this test order.
                            if(Environment.GetEnvironmentVariable("LEDGER_UI_STATIC")!="1"||speed!=0||session.Clock.Next.Index!=0)
                                throw new InvalidOperationException("Expected a fresh paused layout player");
                            int version=session.OrderVersion;
                            await ClickBuild(page.Q<Button>("planner-levels-5"));
                            await ClickBuild(page.Q<Button>("construct-in-"+state));
                            var order=session.PendingOrders.LastOrDefault();
                            if(session.OrderVersion!=version+1||(string)order?["kind"]!="state_build"||
                                (string)order["args"]["state"]!=state||(string)order["args"]["type"]!=selection.type||
                                (double)order["args"]["size"]!=5||session.Clock.Next.Index!=0)
                                throw new InvalidOperationException("Unexpected paused construction order "+order);
                            await WaitForForecast();
                            Debug.Log("One five-level construction order verified while paused");
                        }
                    }
                    Debug.Log("State Build pointer navigation passed "+capture);
                }
            }
            else if(capture=="site" || capture.StartsWith("site-")){
                var detail=await Task.Run(()=>session.Inspect("buildings"));
                Open("buildings","site:"+(string)detail["buildings"].First()["id"]);
                while(busy)await Task.Yield();
            }
            else if(capture=="construction-cancel" || capture=="construction-move" || capture=="construction-active")
            {
                if(Environment.GetEnvironmentVariable("LEDGER_UI_STATIC")!="1" || speed!=0 || session.Clock.Next.Index!=0)
                    throw new InvalidOperationException("Expected a fresh paused layout player");
                var report=await Task.Run(()=>session.Inspect("construction"));
                var q=report["construction"];
                // Exercise duplicate orders without advancing time or touching the world.
                var stateId=(string)q["states"][0]["state"];
                q["sites"]=new JArray(new JObject{
                    ["type"]="construction",["state"]=stateId,["size"]=1,["public"]=true,
                    ["waiting"]=false,["stalled"]=false,["needs"]=new JArray(),["shortages"]=new JArray(),
                    ["cost"]=new JObject{["paid"]=0,["left"]=1,["week"]=1},
                    ["cancel"]=new JObject{["type"]="construction",["state"]=stateId,["site"]=7,["started"]=0}});
                q["queue"]=new JArray(Enumerable.Range(0,12).Select(i=>new JObject{
                    ["type"]="construction",["state"]=q["states"][0]["state"],["size"]=i+1}));
                if(capture=="construction-active")
                {
                    var template=q["sites"][0];
                    q["sites"]=new JArray(Enumerable.Range(0,12).Select(i=>{
                        var site=(JObject)template.DeepClone();
                        site["cancel"]["site"]=7+i;
                        site["work"]=(i+1)/100.0;
                        return site;
                    }));
                    q["queue"]=new JArray();
                }
                Render("construction",report);
                for(int i=0;i<5;i++)await Task.Yield();
                var visit=activeVisit;
                int version=session.OrderVersion;
                async Task ClickQueue(Button button,EventModifiers modifiers=EventModifiers.None)
                {
                    for(int i=0;i<3;i++)await Task.Yield();
                    button.GetFirstAncestorOfType<ScrollView>().ScrollTo(button);
                    for(int i=0;i<4;i++)await Task.Yield();
                    var hit=button.panel.Pick(button.worldBound.center);
                    if(modifiers==EventModifiers.None){ClickControl(button,hit);return;}
                    if(hit==null || hit!=button && !button.Contains(hit))throw new InvalidDataException($"Blocked {modifiers} click");
                    var mouse=new Event{type=EventType.MouseDown,button=0,mousePosition=button.worldBound.center,
                        clickCount=1,modifiers=modifiers};
                    using(var down=PointerDownEvent.GetPooled(mouse))
                    {
                        if(down.modifiers!=modifiers)throw new InvalidDataException($"Expected {modifiers} on pointer down, got {down.modifiers}");
                        down.target=hit;
                        hit.SendEvent(down);
                    }
                    mouse.type=EventType.MouseUp;
                    using(var up=PointerUpEvent.GetPooled(mouse)){up.target=hit;hit.SendEvent(up);}
                }
                Button[] Waiting()=>page.Query<Button>().ToList().Where(b=>b.tooltip=="Cancel order").ToArray();
                Button Active()=>page.Query<Button>().ToList().FirstOrDefault(b=>b.tooltip?.StartsWith("Cancel project ·")==true);
                Button PageButton(string caption)=>activeVisit.content.Query<Button>().ToList()
                    .First(b=>b.text==caption && b.parent.Query<Label>().ToList().Any(l=>l.text.StartsWith("Page ")));
                if(capture=="construction-active")
                {
                    Button Arrow(int row,string label)
                    {
                        var button=page.Query<Button>().ToList()
                            .Where(b=>b.tooltip?.StartsWith(label+" · Ctrl to move ")==true).ElementAt(row);
                        if(!button.parent.Query<Button>().ToList().Any(b=>b.tooltip?.Contains($"{0.10:P1} complete")==true))
                            throw new InvalidOperationException("Expected the tenth project at row "+row);
                        return button;
                    }
                    async Task MoveProject(int row,string label,string direction,bool ctrl=false)
                    {
                        await ClickQueue(Arrow(row,label),ctrl?EventModifiers.Control:EventModifiers.None);
                        var order=session.PendingOrders.Last();
                        var args=order["args"];
                        if(session.OrderVersion!=++version || (string)order["kind"]!="state_build_move" ||
                            (int)args["site"]!=16 || (int)args["started"]!=0 || (string)args["state"]!=stateId ||
                            (string)args["type"]!="construction" || (string)args["dir"]!=direction ||
                            activeVisit!=visit || NeedsReport() || session.Clock.Next.Index!=0)
                            throw new InvalidOperationException($"Active project move failed: {direction}, row {row}, Ctrl {ctrl}, "+
                                $"version {session.OrderVersion} expected {version}, same visit {activeVisit==visit}, "+
                                $"needs report {NeedsReport()}, tick {session.Clock.Next.Index}, last order {order}");
                    }
                    await MoveProject(9,"Down","down");
                    await ClickQueue(PageButton("›"));
                    await MoveProject(0,"Up","up");
                    await ClickQueue(PageButton("‹"));
                    await MoveProject(9,"Up","top",true);
                    if(Arrow(0,"Up").enabledInHierarchy)throw new InvalidOperationException("First project can move up");
                    await MoveProject(0,"Down","bottom",true);
                    await ClickQueue(PageButton("›"));
                    if(Arrow(1,"Down").enabledInHierarchy)throw new InvalidOperationException("Last project can move down");
                    await ClickQueue(PageButton("‹"));
                    Debug.Log("Verified active construction moves and Ctrl shortcuts across two pages");
                    await CaptureInterface(path);
                    return;
                }
                if(Waiting().Length!=9)throw new InvalidOperationException("Expected ten mounted construction rows");
                await ClickQueue(Active());
                version++;
                var siteOrder=session.PendingOrders.LastOrDefault();
                if(session.OrderVersion!=version || (string)siteOrder?["kind"]!="state_site_cancel" ||
                    (int?)siteOrder["args"]["site"]!=7 || Active()!=null || NeedsReport())
                    throw new InvalidOperationException("Active cancellation did not update immediately");
                if(capture=="construction-move")
                {
                    void CheckLevel(int row,int size)
                    {
                        var line=Waiting()[row].parent.parent;
                        if(!line.Query<Label>().ToList().Any(l=>l.text?.Contains($"× {size} · ")==true))
                            throw new InvalidOperationException($"Wrong construction order at row {row}, expected {size} levels");
                    }
                    async Task Move(int row,string label,int index,string direction,EventModifiers modifiers=EventModifiers.None)
                    {
                        var action=Waiting()[row].parent.Query<Button>().ToList()
                            .First(b=>b.tooltip==label || b.tooltip?.StartsWith(label+" · ")==true);
                        await ClickQueue(action,modifiers);
                        var order=session.PendingOrders.Last();
                        version++;
                        if(session.OrderVersion!=version || (string)order["kind"]!="state_build_move" ||
                            (int)order["args"]["index"]!=index || (string)order["args"]["dir"]!=direction ||
                            activeVisit!=visit || NeedsReport())throw new InvalidOperationException("Queue move failed: "+label);
                    }
                    CheckLevel(9,10);
                    await Move(9,"Down",9,"down");
                    CheckLevel(9,11);
                    await ClickQueue(PageButton("›"));
                    CheckLevel(0,10);
                    if(Waiting().Length!=2 || PageButton("›").enabledInHierarchy)
                        throw new InvalidOperationException("Unexpected last page");
                    await Move(0,"Up",10,"up");
                    CheckLevel(0,11);
                    await Move(1,"Up",11,"top",EventModifiers.Control);
                    await ClickQueue(PageButton("‹"));
                    CheckLevel(0,12);
                    await Move(0,"Down",0,"bottom",EventModifiers.Alt);
                    CheckLevel(0,1);
                    CheckLevel(9,10);
                    Debug.Log("Verified four queue moves across two pages without reloading the panel");
                }
                for(int i=0;i<2;i++)
                {
                    await ClickQueue(Waiting().First());
                    var order=session.PendingOrders.LastOrDefault();
                    if(session.OrderVersion!=version+i+1 || (string)order?["kind"]!="state_build_cancel" ||
                        (int?)order["args"]["index"]!=0 || NeedsReport())
                        throw new InvalidOperationException("Cancellation did not update the queue immediately");
                    for(int frame=0;frame<4;frame++)await Task.Yield();
                    if(activeVisit!=visit || busy || session.Clock.Next.Index!=0)
                        throw new InvalidOperationException("Cancellation reloaded the report or advanced time");
                }
                Render("construction",report);
                // Both routes restore sizes 1 through 12 before removing the first two.
                var sectorDefinition=setup.Tables.Find("buildings","construction");
                double sectorCrew=sectorDefinition["output"]?.Type==JTokenType.String
                    ?(double)sectorDefinition["buildLabourWeeks"]:(double)sectorDefinition["build"]["crewWeeks"];
                double remainingPoints=Enumerable.Range(3,10).Sum()*sectorCrew;
                double weeklyOutput=(double)q["eff"]["made"];
                string expectedDuration=weeklyOutput>.05
                    ?$"About {Math.Ceiling(remainingPoints/weeklyOutput):0} weeks left":"No construction points available";
                if(Active()!=null || Waiting().Length!=10 ||
                    !page.Query<Label>().ToList().Any(l=>l.text=="Waiting orders · 10") ||
                    page.Q<Label>("queue-points-needed")?.text!=$"{remainingPoints:N1}" ||
                    page.Q<Label>("queue-duration")?.text!=expectedDuration)
                    throw new InvalidOperationException($"Reopened queue expected ten orders, {remainingPoints:N1} points and {expectedDuration}");
                await CaptureInterface(Path.Combine(Path.GetDirectoryName(path),"cancel-reopened.png"));
                await ClickQueue(page.Query<Button>().ToList().First(b=>b.text=="Clear queue"));
                if(Waiting().Length!=0 || NeedsReport() || session.OrderVersion!=version+12 ||
                    !session.PendingOrders.Skip(session.PendingOrders.Count-10).Select(o=>(int)o["args"]["index"]).SequenceEqual(Enumerable.Range(0,10).Reverse()))
                    throw new InvalidOperationException("Clear queue did not cancel the remaining rows in reverse order");
                Debug.Log("Verified immediate active, waiting and bulk construction cancellation and reopen");
            }
            else if(new[]{"construction-","research-","history-","paths-","verdict-","events-","alerts-","debt-"}.Any(prefix=>capture.StartsWith(prefix)))
            {
                string route=capture.Split('-')[0];
                Render(route,await Task.Run(()=>session.Inspect(PanelSource(route))));
            }
            else if(capture.StartsWith("diplomacy-"))Render("diplomacy",await Task.Run(()=>session.Inspect("diplomacy")));
            else if(capture.StartsWith("trade-"))Render("trade",await Task.Run(()=>session.Inspect("trade")));
            else if(capture=="markets-output")
            {
                Render("markets",await Task.Run(()=>session.Inspect("markets")));
                await CheckOutputSelection();
            }
            else if(capture=="markets-context")
            {
                Render("markets",await Task.Run(()=>session.Inspect("markets")));
                await CaptureMarketContext();
            }
            else if(capture.StartsWith("markets-"))Render("markets",await Task.Run(()=>session.Inspect("markets")));
            else if(capture.StartsWith("laws-"))
            {
                var politics=await Task.Run(()=>session.Inspect("laws"));
                politics["politicsTab"]=capture.Substring(5);
                Render("laws",politics);
            }
            else if(capture.StartsWith("budget-"))
            {
                Budget(await Task.Run(()=>session.Inspect("budget")),cmd=>session.Issue(cmd),int.Parse(capture.Substring(7)));
                Frame("budget");
            }
            else if(capture.StartsWith("population-"))
            {
                population??=await Task.Run(()=>session.Inspect("population"));
                Population(population,int.Parse(capture.Substring(11)));
                Frame("population");
            }
            else if(ExtraPages.Contains(capture)) ShowInterface(capture,await Task.Run(()=>session.Inspect("ui/"+capture)));
            else Render(capture,await Task.Run(()=>session.Inspect(PanelSource(capture))));
            if(Environment.GetEnvironmentVariable("LEDGER_UI_FRAMES")=="1")
            {
                // Exclude PNG encoding and GPU readback from the steady-state sample.
                for(int i=0;i<20;i++)await Task.Yield();
                var elapsed=new double[120];
                var last=Time.realtimeSinceStartupAsDouble;
                for(int i=0;i<elapsed.Length;i++)
                {
                    await Task.Yield();
                    var now=Time.realtimeSinceStartupAsDouble;
                    elapsed[i]=(now-last)*1000;
                    last=now;
                }
                Array.Sort(elapsed);
                Debug.Log($"UI frames {capture} median={elapsed[60]:F3} p95={elapsed[113]:F3} ms");
                return;
            }
            await CaptureInterface(path);
        }

        async Task CaptureInterface(string path, Camera backdrop = null)
        {
            if(backdrop==null && page.Q("earth-surface")!=null)
                backdrop=atlasCamera?.GetComponent<Camera>() ?? throw new InvalidOperationException("Missing Earth backdrop for report");
            var settings = GetComponent<UIDocument>().panelSettings;
            var target = new RenderTexture(Screen.width,Screen.height,24);
            target.Create();
            // A minimized player has no usable back buffer. Paint the map
            // first, then let the transparent document render over it.
            if (backdrop != null)
            {
                backdrop.targetTexture = target;
                try { backdrop.Render(); }
                finally { backdrop.targetTexture = null; }
            }
            settings.targetTexture = target;
            for (int i=0; i<6; i++) await Task.Yield();
            var old = RenderTexture.active;
            var texture = new Texture2D(target.width,target.height,TextureFormat.RGB24,false);
            try
            {
                RenderTexture.active = target;
                texture.ReadPixels(new Rect(0,0,target.width,target.height),0,0);
                texture.Apply();
                File.WriteAllBytes(path, texture.EncodeToPNG());
            }
            finally
            {
                RenderTexture.active = old;
                settings.targetTexture = null;
                target.Release();
                Destroy(target);
                Destroy(texture);
            }
        }
    }
}
