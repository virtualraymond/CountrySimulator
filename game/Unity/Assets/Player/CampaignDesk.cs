using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        SaveSlots slots;
        CampaignSession session;
        Label date, balance, feedback, population, rate;
        VisualElement actions;
        double speed, credit;
        bool busy, stepping;
        Action nextAction;
        // Only navigation can be superseded. A second click must not erase a
        // requested day, construction order or tutorial action.
        readonly System.Collections.Generic.Queue<Action> queuedActions = new System.Collections.Generic.Queue<Action>();
        volatile bool stopPlayback;
        volatile bool actionsWaiting;
        Task activeStep = Task.CompletedTask;
        string pending;

        static VisualElement Row(VisualElement root)
        {
            var row = new VisualElement();
            row.style.flexDirection = FlexDirection.Row;
            row.style.flexWrap = Wrap.Wrap;
            row.style.alignItems = Align.Center;
            row.style.marginBottom = 10;
            root.Add(row);
            return row;
        }

        static Button Control(VisualElement root, string name, Action action)
        {
            var button = new Button(action) { text = name };
            button.style.height = 34;
            button.style.fontSize = 16;
            button.style.paddingLeft = button.style.paddingRight = 14;
            button.style.marginRight = 6;
            button.style.backgroundColor = (Color)new Color32(222, 196, 149, 255);
            button.style.color = (Color)new Color32(24, 34, 42, 255);
            root.Add(button);
            return button;
        }

        ScrollView Panel(ReportChoices choices=null)
        {
            page.Clear();
            var panel = new ReportPanel { memory=(refreshVisit?.content as ReportPanel)?.memory??choices };
            panel.style.width = Length.Percent(94);
            panel.style.maxWidth = 1100;
            panel.style.flexGrow = 1;
            panel.style.paddingTop = panel.style.paddingBottom = 18;
            if (session != null && setup.UsesEarthAtlas)
            {
                panel.style.backgroundColor = (Color)new Color32(17, 30, 39, 245);
            }
            page.Add(panel);
            return panel;
        }

        ScrollView MenuPanel()
        {
            var panel=Panel();
            // The menu replaces the report frame. Keep hints outside its scrolling content.
            var host=new VisualElement();
            host.style.width=Length.Percent(100);
            host.style.flexGrow=1;
            host.style.alignItems=Align.Center;
            page.Add(host);
            host.Add(panel);
            BindNativeHints(host);
            return panel;
        }

        void Pause()
        {
            stopPlayback = true;
            speed = credit = 0;
        }

        void RequestPause()
        {
            Pause();
            if (session != null) Refresh();
        }

        // Only operations requiring an idle world wait. Keep the latest destination
        // while camera gestures, scrolling and playback controls remain live.
        bool readingReport,storedHitPending;
        string opening;

        bool Exclusive => busy && !stepping && !readingReport;

        void CancelNavigation()
        {
            storedHitPending=false;
            ClearEarlyRequest(false);
            navigationVersion++;
            nextAction=null;
            goingBack=false;
            opening=null;
        }

        void Opening(string source)
        {
            var route=source.StartsWith("ui/",StringComparison.Ordinal)?source.Substring(3):source;
            int end=route.IndexOf('|');
            if(end<0)end=route.IndexOf('/');
            if(end>=0)route=route.Substring(0,end);
            string title=route switch {
                "budget-overview"=>"Budget", "market-panel"=>"Market", "markets"=>"Market orders", "trade-policy"=>"Trade policy", "trade-summary"=>"Trade",
                "construction-queue" or "construction-returns" or "construction-planner"=>"Construction", "project" or "building-site" or "buildings-directory"=>"Buildings",
                "registry"=>"Building registry", "good"=>"Goods", "setup"=>"New game",
                _=>RailItems.FirstOrDefault(item=>item.route==route).title ??
                    (route.Length==0?"report":char.ToUpperInvariant(route[0])+route.Substring(1))
            };
            opening="Opening "+title+"…";
            if(feedback?.panel==null)return;
            feedback.text=opening;
            feedback.style.backgroundColor=(Color)new Color32(25,34,43,235);
            feedback.BringToFront();
        }

        bool Defer(Action action,string destination="report")
        {
            if(storedHitPending)CancelNavigation();
            if (!busy) return false;
            // Yield at the next atomic day boundary without changing the gear.
            if (stepping) stopPlayback = true;
            ClearEarlyRequest(false);
            nextAction = action;
            Opening(destination);
            return true;
        }

        bool QueueAction(Action action)
        {
            if(storedHitPending)CancelNavigation();
            if (!busy) return false;
            if (stepping) stopPlayback = true;
            ClearEarlyRequest(true);
            queuedActions.Enqueue(action);
            actionsWaiting=true;
            if (orderDebug && feedback?.panel != null) feedback.text = "Action queued…";
            return true;
        }

        void Ready()
        {
            ClearEarlyRequest(true);
            busy = stepping = readingReport = false;
            if (this == null || session == null) return;
            while (!busy && queuedActions.Count > 0)
            {
                var queued=queuedActions.Dequeue();
                actionsWaiting=queuedActions.Count!=0;
                queued();
            }
            if (busy) return;
            var action = nextAction;
            nextAction = null;
            if(!storedHitPending)opening=null;
            action?.Invoke();
        }

        void OnDestroy()
        {
            CancelEarth();
            ClearEarlyRequest(false);
            navigationVersion++;
            Pause();
            // Join only the worker, never the continuation on Unity's main thread.
            // The last day may enqueue an autosave, which Dispose then drains.
            try { activeStep.GetAwaiter().GetResult(); }
            catch (Exception error) { Debug.LogException(error); }
            try { FlushArt(); CloseAtlas(); }
            finally
            {
                session?.Dispose();
                session = null;
            }
        }

        async Task Connect(SaveEnvelope save, CampaignSetup selected, bool fresh)
        {
            artWarmup?.Hurry();
            if(earthLoad==null || earthLoad.Setup!=selected)StartEarth(selected);
            int generation=earthGeneration;
            var load=earthLoad;
            CampaignSession incoming=null;
            try
            {
            if(isolatedHudYear && (!fresh || selected.Map!="earth1836" || save.Nation!="usa"))
                throw new InvalidOperationException("Annual HUD review requires a new USA Earth campaign");
            string temp = Application.temporaryCachePath;
            await ReadOutlines(load);
            if(this==null || generation!=earthGeneration)return;
            var next = await Task.Run(() => new CampaignSession(directory, temp, slots, selected, save, fresh, consumeOpeningRows:fresh));
            incoming=next;
            if (this == null || generation!=earthGeneration) return;
            if(load!=null)
            {
                await FinishEarth(load,next);
                if(this==null || generation!=earthGeneration)return;
            }
            // Every packed picture is on the GPU before the campaign opens.
            if(artWarmup!=null)
            {
                await artWarmup.All;
                if(this==null || generation!=earthGeneration)return;
            }
            session?.Dispose();
            CloseAtlas();
            Pause();
            session = next;
            session.HeldOrders=HeldOrders;
            incoming=null;
            reports=new ReportStore();
            shownOrders = 0;
            CancelNavigation();
            queuedActions.Clear();
            actionsWaiting=false;
            setup = selected;
            map = maps.Children<JObject>().ToList().FindIndex(m => (string)m["id"] == setup.Map);
            nation = save.Nation;
            keyboardState=null;spaceHeld=false;
            seed = save.Random.Seed;
            var diff = save.Inbox.OfType<JObject>().FirstOrDefault(cmd => (string)cmd["kind"] == "progress_setup");
            int selectedLevel = diff == null ? (int?)save.State["setup"]?["difficulty"] ?? 1 :
                labels["difficulties"].Children<JObject>().ToList().FindIndex(d => (string)d["id"] == (string)diff["args"]["difficulty"]);
            level = selectedLevel >= 0 && selectedLevel <= 3 ? selectedLevel : 1;
            // Connect owns fresh opening data. Release the encoded columns
            // before asynchronous map setup and leave imported saves intact.
            if (fresh) save.State.RemoveAll();
            pending = "";
            ReceiveAlerts(true);
            Desk();
            // A load from the isolated menu test returns to the waiting runner.
            if(isolatedEarthSlots && (!fresh || Environment.GetEnvironmentVariable("LEDGER_EARTH_RESUME")=="1")) return;
            if(isolatedEarthSlots && (Environment.GetEnvironmentVariable("LEDGER_UI_ROUTE") is "press-earth" or "press-controls"))
            {
                try
                {
                    await CheckEarthPress();
                    Application.Quit(0);
                }
                catch(Exception error)
                {
                    Debug.LogException(error);
                    Application.Quit(1);
                }
                return;
            }
            if(isolatedEarthSlots && Environment.GetEnvironmentVariable("LEDGER_HUD_CHECK")=="1")
            {
                await Task.Yield();
                var surface=page.Q("earth-surface");
                var camera=terrain.Camera;
                camera.Focus(new Ledger.RealEarth.EarthCamera.Point(-77.7,-40.9),14,0);
                DrawAtlas();
                await Task.Yield();
                var deadline=Time.realtimeSinceStartupAsDouble+120;
                int opening=session.DisplayDay.Week, frames=0;
                var gaps=new System.Collections.Generic.List<double>();
                double last=Time.realtimeSinceStartupAsDouble;
                SetGear(2);
                while(Time.realtimeSinceStartupAsDouble<deadline &&
                      (frames<8 || session.DisplayDay.Week==opening || !stepping))
                {
                    await Task.Yield();
                    double now=Time.realtimeSinceStartupAsDouble;
                    gaps.Add((now-last)*1000);
                    last=now;
                    if(!stepping || activeStep.IsCompleted) continue;
                    var position=surface.worldBound.center;
                    if(!surface.enabledInHierarchy || page.panel.Pick(position)!=surface ||
                       actions.resolvedStyle.opacity<.999f)
                        throw new InvalidOperationException("HUD blocked the map during playback");
                    var before=camera.X;
                    var mouse=new Event {type=EventType.MouseDown,button=0,mousePosition=position,clickCount=1};
                    using var down=PointerDownEvent.GetPooled(mouse);
                    down.target=surface;
                    surface.SendEvent(down);
                    mouse.type=EventType.MouseDrag;
                    mouse.mousePosition=position+new Vector2(frames%2==0?32:-32,0);
                    using var move=PointerMoveEvent.GetPooled(mouse);
                    move.target=surface;
                    surface.SendEvent(move);
                    mouse.type=EventType.MouseUp;
                    using var up=PointerUpEvent.GetPooled(mouse);
                    up.target=surface;
                    surface.SendEvent(up);
                    if(camera.X==before || openPanel!="desk" || speed==0)
                        throw new InvalidOperationException("Drag did not pan independently");
                    if(++frames==3) SetGear(4);
                }
                if(frames<8 || !stepping || !double.IsInfinity(speed) || session.DisplayDay.Week==opening)
                    throw new InvalidOperationException("Playback or gear change stalled");
                gaps.Sort();
                Debug.Log($"Earth live drag frames={frames} week={session.DisplayDay.Week} "+
                    $"samples={gaps.Count} p99={gaps[gaps.Count*99/100]:F1}ms max={gaps.Last():F1}ms");
                void ClickClock(string label)
                {
                    var button=actions.Query<VisualElement>().ToList().First(x=>x.tooltip==label);
                    using var click=ClickEvent.GetPooled(new Event {type=EventType.MouseUp,button=0,clickCount=1,
                        mousePosition=button.worldBound.center});
                    click.target=button;
                    button.SendEvent(click);
                }
                void Press(Button button)
                {
                    if(!button.enabledInHierarchy)throw new InvalidOperationException("Button disabled");
                    using var submit=NavigationSubmitEvent.GetPooled();
                    submit.target=button;
                    button.SendEvent(submit);
                }
                ClickClock("Pause");
                if(speed!=0 || barRun.text!="(Paused)")throw new InvalidOperationException("Late pause feedback");
                ClickClock("Run");
                if(speed==0 || barRun.text=="(Paused)")throw new InvalidOperationException("Late run feedback");
                Press(actions.Query<Button>().ToList().First(b=>b.tooltip=="Budget"));
                while((openPanel!="budget" || !stepping) && Time.realtimeSinceStartupAsDouble<deadline)await Task.Yield();
                if(!stepping || openPanel!="budget")throw new InvalidOperationException("Budget did not open during playback");
                Button TreasuryButton()=>activeVisit.content.Query<Button>().ToList().First(b=>b.text=="Take control" || b.text=="Hand it over");
                var original=TreasuryButton().text;
                int version=session.OrderVersion;
                Press(TreasuryButton());
                if(TreasuryButton().text==original || !stepping || speed==0 || session.OrderVersion!=version+1)
                    throw new InvalidOperationException("Treasury did not respond during settlement");
                Press(TreasuryButton());
                if(TreasuryButton().text!=original || !stepping || speed==0 || session.OrderVersion!=version+2)
                    throw new InvalidOperationException("Treasury did not reverse the pending order");
                Debug.Log("Treasury toggled twice during one live step");
                var capture=Environment.GetEnvironmentVariable("LEDGER_ATLAS_CAPTURE");
                if(!string.IsNullOrEmpty(capture)){
                    await Task.Yield();
                    TreasuryButton().GetFirstAncestorOfType<ScrollView>().ScrollTo(TreasuryButton());
                    await Task.Yield();
                    await CaptureInterface(Path.Combine(capture,"treasury.png"),atlasCamera.GetComponent<Camera>());
                    await Task.Yield();
                }
                Press(actions.Query<Button>().ToList().First(b=>b.tooltip=="Market"));
                while((openPanel!="markets" || !stepping) && Time.realtimeSinceStartupAsDouble<deadline) await Task.Yield();
                if(!stepping || speed==0 || openPanel!="markets" || page.Q("earth-surface")!=surface)
                    throw new InvalidOperationException("Navigation paused the running campaign");
                int week=activeVisit.week;
                Press(activeVisit.content.Query<Button>().ToList().First(b=>b.text=="Food"));
                if(!(activeVisit.content.userData is MarketSelection food) || food.mode!=1)
                    throw new InvalidOperationException("Market tab did not respond during playback");
                while(activeVisit.week==week && Time.realtimeSinceStartupAsDouble<deadline)await Task.Yield();
                if(activeVisit.week==week || speed==0 || ((MarketSelection)activeVisit.content.userData).mode!=1)
                    throw new InvalidOperationException("Live report did not refresh in place");
                ClickClock("Pause");
                while(busy && Time.realtimeSinceStartupAsDouble<deadline)await Task.Yield();
                Press(activeVisit.content.Q<Button>("market-goods-tab"));
                if(((MarketSelection)activeVisit.content.userData).mode!=0 || speed!=0 || busy)
                    throw new InvalidOperationException("Paused report tab did not respond");
                Debug.Log("Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed");
                Application.Quit(0);
                return;
            }
            if(isolatedEarthSlots && Environment.GetEnvironmentVariable("LEDGER_EARTH_MONTHS")=="2")
            {
                await CheckEarthMonths();
                Application.Quit(0);
                return;
            }
            if (Environment.GetCommandLineArgs().Contains("-ledgerLayoutCheck"))
            {
                Debug.Log($"Layout opening map={setup.Map} nation={nation} seed={seed} difficulty={level} week={session.DisplayDay.Week} day={session.DisplayDay.DayOfWeek}");
                if (Environment.GetEnvironmentVariable("LEDGER_CHECK_OVERVIEWS") == "1" || Environment.GetEnvironmentVariable("LEDGER_CHECK_QUEUE") == "1")
                {
                    await CheckInteractions();
                    Application.Quit(0);
                    return;
                }
                bool earthReports=setup.UsesEarthAtlas && Environment.GetEnvironmentVariable("LEDGER_UI_EARTH_REPORTS")=="1";
                if (setup.UsesEarthAtlas && (!earthReports || Environment.GetEnvironmentVariable("LEDGER_CARD_CHECK")=="1"))
                {
                    async Task Submit(string name)
                    {
                        await Task.Yield();
                        var button = page.Q<Button>(name) ?? throw new InvalidOperationException("Missing " + name);
                        using var ev = NavigationSubmitEvent.GetPooled();
                        ev.target = button;
                        button.SendEvent(ev);
                        await Task.Delay(200);
                    }
                    async Task Capture(string frame)
                    {
                        var folder = Environment.GetEnvironmentVariable("LEDGER_ATLAS_CAPTURE");
                        if (string.IsNullOrEmpty(folder)) return;
                        await CaptureInterface(Path.Combine(folder, frame + ".png"), atlasCamera.GetComponent<Camera>());
                    }
                    var original = terrain ?? throw new InvalidOperationException("Missing desk terrain");
                    if (page.Q("earth-surface") == null) throw new InvalidOperationException("Missing desk surface");
                    await Task.Yield();
                    var surface = page.Q("earth-surface");
                    if (page.panel.Pick(surface.worldBound.center) != surface)
                        throw new InvalidOperationException("Desk blocks map input");
                    await Capture("desk");
                    if (Environment.GetEnvironmentVariable("LEDGER_CARD_CHECK") == "1")
                    {
                        var camera = terrain.Camera;
                        var origin = new Ledger.RealEarth.EarthCamera.Point(camera.X, camera.South);
                        double initialZoom = camera.Zoom;
                        var initialChoice = stateCard.childCount;
                        var point = new Ledger.RealEarth.EarthCamera.Point(-77.7, -40.9);
                        foreach (int zoom in new[] { 14, 38 })
                        {
                            camera.Focus(point, zoom, 0);
                            DrawAtlas();
                            terrain.Hover(camera.Project(point));
                            DrawAtlas();
                            await Capture("hover-" + zoom);
                            if (cardState != terrain.Geography.Pick(point) || cardState < 0 ||
                                page.panel.Pick(hoverCard.worldBound.center) != surface ||
                                !surface.worldBound.Contains(hoverCard.worldBound.center))
                                throw new InvalidOperationException("State hover or map hit failed");
                            Debug.Log($"Desktop hover {zoom} {hoverTitle.text} {hoverCountry.text} {hoverPeople.text}");
                        }
                        camera.Focus(new Ledger.RealEarth.EarthCamera.Point(-86, -40), 38, 0);
                        DrawAtlas();
                        terrain.Hover(new Ledger.RealEarth.EarthCamera.Point(outline.layout.x - 30, camera.Height * .5));
                        DrawAtlas();
                        await Capture("hover-edge");
                        if (cardState < 0 || hoverCard.worldBound.Overlaps(outline.worldBound) ||
                            page.panel.Pick(hoverCard.worldBound.center) != surface || stateCard.childCount != initialChoice)
                            throw new InvalidOperationException("Hover obscured the outliner or changed the selection panel");
                        camera.Focus(new Ledger.RealEarth.EarthCamera.Point(-40, -35), 14, 0);
                        terrain.Hover(new Ledger.RealEarth.EarthCamera.Point(camera.Width / 2, camera.Height / 2));
                        DrawAtlas();
                        if (cardState != -1) throw new InvalidOperationException("Ocean retained a state card");
                        terrain.Hover(null);
                        DrawAtlas();
                        if (cardState != -1 || hoverCard.style.display.value != DisplayStyle.None)
                            throw new InvalidOperationException("Hover remained after exit");
                        async Task ClickState(Ledger.RealEarth.EarthCamera.Point location, int zoom, string frame, int clicks = 1)
                        {
                            camera.Focus(location, zoom, 0);
                            DrawAtlas();
                            await Task.Yield();
                            var position = surface.worldBound.center;
                            var hit = page.panel.Pick(position);
                            if (hit != surface) throw new InvalidOperationException("Map center blocked on " + frame);
                            var row = setup.Tables["states"][terrain.Geography.Pick(location)];
                            {
                                var mouse = new Event { type = EventType.MouseDown, button = 0, mousePosition = position, clickCount = clicks };
                                using var down = PointerDownEvent.GetPooled(mouse);
                                down.target = hit;
                                hit.SendEvent(down);
                                mouse.type = EventType.MouseUp;
                                using var up = PointerUpEvent.GetPooled(mouse);
                                up.target = hit;
                                hit.SendEvent(up);
                            }
                            while (busy) await Task.Yield();
                            await Task.Yield();
                            camera.Advance(1);
                            if (Math.Abs(camera.Zoom - zoom) > .01)
                                throw new InvalidOperationException("State click changed zoom on " + frame);
                            string expected = (string)row["name"];
                            if (openPanel != "state" || page.Q("atlas-state") != null ||
                                !page.Query<DropdownField>().ToList().Any(f => f.value == expected || f.value == expected + " · " + (string)row["id"]))
                                throw new InvalidOperationException("Wrong state report for " + expected);
                            Debug.Log("Map click opened " + expected + " at " + zoom);
                            await Capture(frame);
                        }
                        await ClickState(point, 14, "state-paper");
                        await ClickState(new Ledger.RealEarth.EarthCamera.Point(-86, -40), 38, "state-terrain", 2);
                        int capital = setup.Tables["states"].IndexOf((string)setup.Tables["nations"][nation]["capital"]);
                        await ClickState(terrain.Geography.Centers[capital], 38, "state-home");
                        var stateSelector=page.Query<DropdownField>().ToList().First(f=>f.choices.Count>1);
                        int nextChoice=(stateSelector.index+1)%stateSelector.choices.Count;
                        string nextName=stateSelector.choices[nextChoice];
                        stateSelector.index=nextChoice;
                        while(busy) await Task.Yield();
                        await Task.Yield();
                        if(openPanel!="state" || atlasSelection==capital || atlasSelection<0 ||
                            !nextName.StartsWith((string)setup.Tables["states"][atlasSelection]["name"],StringComparison.Ordinal))
                            throw new InvalidOperationException("State selector and terrain disagree on "+nextName);
                        Debug.Log("Earth report selection matched map "+nextName);
                        Desk();
                        await Task.Yield();
                        camera.Focus(origin, initialZoom, 0);
                        DrawAtlas();
                    }
                    await Submit("world-map");
                    if (terrain == null) throw new InvalidOperationException("Atlas initialization failed");
                    await Task.Yield();
                    DrawAtlas();
                    await Capture("atlas");
                    Debug.Log("Desktop atlas rendered");
                    int town = terrain.Geography.Towns.IndexOf("Indianapolis");
                    var chooser = page.Q<DropdownField>("atlas-state");
                    double beforeSelection = terrain.Camera.Zoom;
                    int choice = (chooser.index + 1) % chooser.choices.Count;
                    chooser.index = choice;
                    terrain.Camera.Advance(1);
                    if (atlasSelection != choice || Math.Abs(terrain.Camera.Zoom - beforeSelection) > .01)
                        throw new InvalidOperationException("Atlas selection failed or changed zoom");
                    async Task Travel(string control, double zoom)
                    {
                        await Submit(control);
                        double deadline = Time.realtimeSinceStartupAsDouble + 10;
                        while (terrain.Camera.Moving && Time.realtimeSinceStartupAsDouble < deadline)
                            await Task.Yield();
                        if (town < 0 || page.Q<DropdownField>("atlas-state").index != town ||
                            Math.Abs(terrain.Camera.Zoom - zoom) > .01)
                            throw new InvalidOperationException("Incorrect campaign destination " + control);
                    }
                    await Travel("atlas-town", 1470);
                    await Capture("town");
                    Debug.Log("Desktop Indianapolis town rendered");
                    await Travel("atlas-street", 8500);
                    if (!terrain.StreetLoaded) throw new InvalidOperationException("Indianapolis street did not load");
                    Debug.Log("Desktop Indianapolis street rendered");
                    await Capture("street");
                    await Submit("atlas-back");
                    Render("markets", await Task.Run(() => next.Inspect("markets")));
                    await Task.Yield();
                    if (page.Q("earth-surface") == null || page.Q("atlas-state") != null || terrain != original)
                        throw new InvalidOperationException("Market overlay lost the map or retained desk controls");
                    var marketPoint = surface.worldBound.min + new Vector2(220, 280);
                    if (page.panel.Pick(marketPoint) == surface || page.panel.Pick(surface.worldBound.center) != surface)
                        throw new InvalidOperationException("Market and map input regions overlap");
                    await Capture("market");
                    Desk();
                    if (terrain != original || Math.Abs(terrain.Camera.Zoom - 8500) > .01 ||
                        page.Q<DropdownField>("atlas-state").index != town || page.Q<Button>("world-map") == null)
                        throw new InvalidOperationException("Atlas did not return to desk");
                    Debug.Log("Desktop atlas returned to desk");
                    if(isolatedEarthSlots)
                    {
                        foreach(var route in new[]{"buildings","log","planner","budget"})
                        {
                            var previous=actions;
                            Go(route);
                            while(busy)
                            {
                                if(previous.parent!=page || surface.panel==null)
                                    throw new InvalidOperationException("Blank frame while opening "+route);
                                await Task.Yield();
                            }
                            if(openPanel!=route || actions==previous || page.Q("earth-surface")!=surface)
                                throw new InvalidOperationException("Report did not replace the previous overlay "+route);
                            Debug.Log("Continuous navigation checked "+route);
                        }
                        Desk();
                    }
                }
                var backdrop=page.Q("earth-surface");
                var cameraObject=atlasCamera;
                bool returningFromMenu=false;
                void VerifyBackdrop(string route)
                {
                    if(!setup.UsesEarthAtlas) return;
                    if(route is "front" or "settings" or "setup" or "saves" or "saves-bottom" or "saves-actions")
                    {
                        // These screens leave the campaign frame by design.
                        returningFromMenu=true;
                        return;
                    }
                    if(returningFromMenu)
                    {
                        backdrop=page.Q("earth-surface");
                        cameraObject=atlasCamera;
                        returningFromMenu=false;
                    }
                    if(cameraObject==null || atlasCamera!=cameraObject || !cameraObject.GetComponent<Camera>().isActiveAndEnabled ||
                        backdrop==null || page.Q("earth-surface")!=backdrop || (page.Q("atlas-state")!=null)!=(route=="desk"))
                        throw new InvalidOperationException("Lost the persistent Earth backdrop on "+route);
                    Debug.Log("Earth overlay checked "+route);
                }
                bool direct=Environment.GetEnvironmentVariable("LEDGER_UI_DIRECT")=="1" &&
                    !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("LEDGER_UI_CAPTURE"));
                bool weekOne=direct && Environment.GetEnvironmentVariable("LEDGER_UI_WEEK_ONE")=="1";
                if(weekOne)
                {
                    if(next.Clock.Next.Index!=0)throw new InvalidOperationException("Week-one review requires a fresh campaign.");
                    bool checkBuildings=Environment.GetEnvironmentVariable("LEDGER_UI_STATE_BUILDINGS")=="1";
                    if(checkBuildings){
                        var before=await Task.Run(()=>next.Inspect("ui/state"));
                        before["initialTab"]=1;
                        ShowInterface("state",before);
                        await Task.Yield();
                        var sort=page.Q<DropdownField>("state-building-sort")??throw new InvalidOperationException("State Buildings did not open");
                        sort.index=2;
                    }
                    // Use normal playback so the reader sees only accepted publications.
                    // Update owns the one report refresh after the worker finishes.
                    Step(true);
                    while(busy)await Task.Yield();
                    if(this==null || next!=session)return;
                    if(next.Clock.Next.Index!=7||session.DisplayDay.Week!=1)
                        throw new InvalidOperationException($"First settlement failed at day {next.Clock.Next.Index}");
                    if(checkBuildings){
                        float deadline=Time.realtimeSinceStartup+20;
                        while((busy||activeVisit?.week!=1)&&Time.realtimeSinceStartup<deadline)await Task.Yield();
                        int? sort=page.Q<DropdownField>("state-building-sort")?.index;
                        if(activeVisit?.week!=1||sort!=2||page.Q<Button>("state-build-school")==null)
                            throw new InvalidOperationException($"Settlement lost State Buildings or its sort. Panel {openPanel}, week {activeVisit?.week}, sort {sort}, busy {busy}");
                        Debug.Log("State Buildings and Levels sort retained through settlement");
                    }
                    Desk();
                    await Task.Yield();
                    Debug.Log($"Settled UI review · {setup.Map} · {nation} · week {next.Clock.Next.Week} · day {next.Clock.Next.Index}");
                }
                if(!direct)
                {
                    foreach (string panel in new[] { "markets", "budget", "buildings", "laws", "research", "construction", "events", "trade", "population", "verdict", "alerts", "history", "diplomacy", "debt", "workforce" })
                    {
                        Debug.Log("Checking panel " + panel);
                        Render(panel, await Task.Run(() => next.Inspect(panel)));
                        VerifyBackdrop(panel);
                        await Task.Yield();
                    }
                }
                await CheckInterface(direct,VerifyBackdrop);
                if(isolatedHudYear)
                {
                    Debug.Log("Isolated annual HUD review finished");
                    Application.Quit(0);
                    return;
                }
                if(isolatedEarthSlots)
                {
                    Desk();
                    await Task.Yield();
                    await CheckEarthButtons();
                    Desk();
                    await Task.Yield();
                    await CheckEarthSaveButtons();
                }
                if(Environment.GetEnvironmentVariable("LEDGER_UI_INTERACTIONS")=="1")
                    await CheckInteractions();
                if(weekOne)
                {
                    if(next.Clock.Next.Week!=1 || next.Clock.Next.Index!=7)
                        throw new InvalidOperationException("Expected exactly one settled week.");
                    Debug.Log("All report captures completed at day seven");
                    Application.Quit(0);
                    return;
                }
                if (Environment.GetEnvironmentVariable("LEDGER_UI_STATIC")=="1")
                {
                    Debug.Log("Desktop static interface checked");
                    Application.Quit(0);
                    return;
                }
                string output=Environment.GetEnvironmentVariable("LEDGER_SAVE_CAPTURE")??
                    (direct?Path.GetDirectoryName(Environment.GetEnvironmentVariable("LEDGER_UI_CAPTURE")):temp);
                Directory.CreateDirectory(output);
                var snapshot = await Task.Run(next.Snapshot);
                File.WriteAllText(Path.Combine(output, "LedgerOpening.json"), snapshot.Serialize());
                if (setup.Map == "aurelith" || earthReports)
                {
                    for (int i = 0; i < 6; i++) next.Advance(false);
                    var daily = await Task.Run(next.Snapshot);
                    File.WriteAllText(Path.Combine(output, "LedgerDaily.json"), daily.Serialize());
                    Debug.Log("Desktop interim days checked");
                    if (Environment.GetCommandLineArgs().Contains("-ledgerSettlementCheck"))
                    {
                        activeStep = Task.Run(() => next.Advance(false));
                        await activeStep;
                        if (this == null || next != session) return;
                        ReceiveAlerts(false);
                        var weekly = await Task.Run(next.Snapshot);
                        File.WriteAllText(Path.Combine(output, "LedgerWeekly.json"), weekly.Serialize());
                        Debug.Log("Desktop weekly settlement checked");
                        if(Environment.GetCommandLineArgs().Contains("-ledgerRestoreCheck"))
                        {
                            await Task.Run(() =>
                            {
                                var restored=slots.Import(SaveSlots.Pack(daily),null);
                                using var replay=new CampaignSession(directory,temp,slots,selected,restored,false);
                                replay.Advance(false);
                                var afterReload=replay.Snapshot().Serialize();
                                File.WriteAllText(Path.Combine(output,"LedgerResumed.json"),afterReload);
                                if(!JToken.DeepEquals(JObject.Parse(weekly.Serialize()),JObject.Parse(afterReload)))
                                    throw new InvalidDataException("Desktop day-six replay mismatch");
                            });
                            Debug.Log("Desktop day-six restore checked");
                        }
                        string after=Environment.GetEnvironmentVariable("LEDGER_UI_AFTER_WEEK");
                        if(!string.IsNullOrEmpty(after))
                        {
                            var census=await Task.Run(()=>next.Inspect("population"));
                            for(int tab=0;tab<4;tab++)
                            {
                                Population(census,tab);
                                Frame("population");
                                await CaptureInterface(Path.Combine(after,"week-"+tab+".png"));
                            }
                            var jobs=await Task.Run(()=>next.Inspect("workforce"));
                            for(int tab=0;tab<2;tab++)
                            {
                                if(tab==0)jobs["selectedProfession"]="cottagers";
                                else jobs.Remove("selectedProfession");
                                Workforce(jobs,tab);
                                Frame("workforce");
                                await CaptureInterface(Path.Combine(after,"jobs-"+tab+".png"));
                            }
                            foreach(var route in new[]{"site","log","gazette","alerts","state","good","events","markets","trade","trade-quotes","trade-routes","budget"})
                            {
                                Debug.Log("Checking settled report "+route);
                                var captureRoute=route switch{"budget"=>"budget-0","trade-quotes"=>"trade-expanded",_=>route};
                                var previous=Environment.GetEnvironmentVariable("LEDGER_UI_ROUTE");
                                try
                                {
                                    Environment.SetEnvironmentVariable("LEDGER_UI_ROUTE",captureRoute);
                                    await CapturePage(captureRoute,Path.Combine(after,"week-"+route+".png"),null);
                                }
                                finally { Environment.SetEnvironmentVariable("LEDGER_UI_ROUTE",previous); }
                            }
                        }
                    }
                }
                Debug.Log("Desktop campaign and detail panels checked");
                Application.Quit();
            }
            }
            finally
            {
                incoming?.Dispose();
                if(generation==earthGeneration)CancelEarth();
            }
        }

        async void Restore(SaveEnvelope save, string mapId, int chapter = 0)
        {
            CancelEarth();
            int generation=earthGeneration;
            Pause();
            var panel = Panel();
            Text(panel, "Opening campaign…", 24);
            try
            {
                var entry = await Task.Run(() => save.ResolveMap(directory, maps, mapId));
                if(this==null || generation!=earthGeneration)return;
                if (entry == null) throw new InvalidDataException("This save needs a map that is not installed.");
                var selected = await Task.Run(() => new CampaignSetup(directory, entry));
                if(this==null || generation!=earthGeneration)return;
                StartEarth(selected);
                generation=earthGeneration;
                lesson = chapter;
                await Connect(save, selected, false);
                if(this==null)return;
            }
            catch (Exception e)
            {
                if(this==null)return;
                if(generation==earthGeneration)CancelEarth();
                Failed(panel,e);
            }
        }

        void Failed(VisualElement panel, Exception e)
        {
            Debug.LogException(e);
            Text(panel, e.Message);
            void Return() { if(session==null)Draw(); else Previous(); }
            BindBack(panel,Return);
            Control(panel,"Back",Return);
        }

        void Saves(SaveEnvelope save,bool fromTitle=true)
        {
            var panel=MenuPanel();
            Action back=fromTitle ? FrontPage : Previous;
            SaveScreen.Show(panel, slots, save, setup.Map, (save, id) => Restore(save, id), back,
                id => (string)setup.Tables.Find("nations",id)?["name"] ?? id, session);
        }

        // Menus have no report frame. Rebuild them on return so their clock
        // controls always point at the current session.
        void EnterMenu(string route)
        {
            Pause();
            Remember(route);
            activeVisit=new Visit{route=route,reopen=()=>Go(route)};
        }

        void SaveMenu(bool fromTitle=false)
        {
            if(Defer(()=>SaveMenu(fromTitle)))return;
            if(!fromTitle)EnterMenu("saves");
            Saves(null,fromTitle);
        }

        void Tutorials()
        {
            Pause();
            var panel = Panel();
            Text(panel, "Tutorial starting positions", 28, true);
            BindBack(panel,Draw);
            Control(panel, "Back", Draw);
            for (int i = 1; i <= 9; i++)
            {
                int chapter = i;
                Control(panel, "Chapter " + i + "   ·   " + Lessons[i-1].title, async () =>
                {
                    panel.SetEnabled(false);
                    try
                    {
                        var save = await Task.Run(() => new SaveEnvelope(File.ReadAllText(Path.Combine(directory, "ch" + chapter + ".json"))));
                        if (this != null) Restore(save, "aurelith", chapter);
                    }
                    catch (Exception e) { panel.SetEnabled(true); Text(panel, e.Message); }
                });
            }
        }

        void NewGame()
        {
            if(Defer(NewGame))return;
            Pause();
            session.Dispose();
            session=null;
            reports=null;
            lesson=0;
            Draw();
        }

        // A local edit covers only its own order. Never swallow an earlier
        // invalidation or a newer weekly publication while a panel is open.
        // current marks an order that does not come from the visible report.
        void IssueLocal(JObject cmd,string route,bool current=false)
        {
            int before=session.OrderVersion;
            if(current)session.IssueChecked(cmd);
            else session.Issue(cmd);
            if(activeVisit!=null && activeVisit.route==route && activeVisit.orders==before)
                activeVisit.orders=session.OrderVersion;
        }

        internal bool HasPendingPolicy(string kind,string country)
        {
            foreach(var order in session.PendingOrders)
                if((string)order["nation"]==country && (string)order["kind"]==kind)return true;
            return false;
        }

        void IssueConstructionEdit(JObject cmd)
        {
            int before=session.OrderVersion;
            session.Issue(cmd);
            if(activeVisit==null || activeVisit.orders!=before ||
                (string)cmd["kind"] is not ("state_build_cancel" or "state_site_cancel" or "state_build_move"))return;
            activeVisit.orders=session.OrderVersion;
            // The HUD shows settled figures. These edits change only the
            // pending queue, so avoid rebuilding the entire outliner as well.
            if(shownOrders==before)shownOrders=session.OrderVersion;
        }

        void CampaignMenu()
        {
            EnterMenu("menu");
            var panel = MenuPanel();
            BindBack(panel,Previous);
            var top = Row(panel);
            Seal(top,"ui-ic-back","Back",37,Previous);
            Text(top, (string)setup.Tables["nations"][nation]["name"], 30, true).style.flexGrow = 1;
            date = Text(top, "", 21);
            DisplayButton(top);
            WelcomeSettings(top);
            Text(panel, (string)maps[map]["name"] + "   ·   " + labels["difficulties"][level]["name"] +
                "   ·   Seed " + seed, 15);
            balance = Text(panel, "", 22);
            population = Text(panel, "");
            var clock = Row(panel);
            Control(clock, "Pause", () => { Pause(); Refresh(); });
            actions = new VisualElement();
            panel.Add(actions);
            LessonCard(actions);
            var pace = Row(actions);
            Control(pace, "Day +1", () => { Pause(); Step(false); });
            Control(pace, "Week +1", () => { Pause(); Step(true); });
            foreach (int value in new[] { 1, 2, 5, 20, 0 })
                Control(pace, value == 0 ? "Max" : value + "×", () => { speed = value == 0 ? double.PositiveInfinity : value; Refresh(); });
            rate = Text(clock, "", 16, true);
            var links = Row(actions);
            Control(links, "Markets", () => Open("markets"));
            Control(links, "Buildings", () => Open("buildings"));
            Control(links, "Budget", () => Open("budget"));
            Control(links, "Research", () => Open("research"));
            Control(links, "Laws", () => Open("laws"));
            Control(links, "Construction", () => Open("construction"));
            Control(links, "National accounts", () => Open("history"));
            notices = Control(links, "Alerts", () => Go("alerts"));
            Control(links, "Diplomacy", () => Open("diplomacy"));
            Control(links, "Debt and credit", () => Open("debt"));
            Control(links, "Workforce", () => Open("workforce"));
            Control(links, "Trade", () => Open("trade"));
            Control(links, "Population", () => Open("population"));
            Control(links, "Events", () => Open("events"));
            Control(links, "National paths and verdict", () => Open("verdict"));
            if (setup.UsesEarthAtlas) Control(links, "World map", Desk);
            Control(links, "Save and load", ()=>SaveMenu());
            var leave=Control(links, "New game", NewGame);
            leave.AddToClassList("campaign-exit-warning");
            leave.tooltip="Leave this campaign and discard unsaved progress.";
            DirectoryBar(actions);
            feedback = Text(panel, "", 17, true);
            if (setup.Map == "aurelith")
            {
                var strip = new VisualElement();
                strip.style.flexDirection = FlexDirection.Row;
                panel.Add(strip);
                var detail = new VisualElement();
                detail.style.width = 290;
                detail.style.paddingLeft = 20;
                var atlas = new PoliticalMap(directory, setup.Tables, index =>
                {
                    detail.Clear();
                    var state = setup.Tables["states"][index];
                    string owner = (string)state["nation"];
                    Text(detail, (string)state["name"], 24, true);
                    Text(detail, (string)setup.Tables["nations"][owner]["name"], 18);
                    Text(detail, (string)state["terrain"] + (state["coast"]?.Type == JTokenType.String ? " · " + state["coast"] + " coast" : ""));
                    int at = session.View["states"].Values<string>().ToList().IndexOf((string)state["id"]);
                    if (at >= 0)
                    {
                        Text(detail, $"Population {(double)session.View["population"][at]*1000:N0}");
                        Control(detail, "Local markets", () => Open("markets", (string)state["id"]));
                        Control(detail, "Local buildings", () => Open("buildings", (string)state["id"]));
                    }
                    Text(detail, "Select a state · Scroll to zoom · Drag to pan", 14);
                });
                strip.Add(atlas);
                strip.Add(detail);
                int capital = setup.Tables["states"].IndexOf((string)setup.Tables["nations"][nation]["capital"] ?? "");
                if (capital >= 0) atlas.Highlight(capital);
            }
            else
            {
                Text(panel, "States", 22, true);
                foreach (string id in session.View["states"].Values<string>())
                {
                    var s = setup.Tables.Find("states", id);
                    Control(panel, (string)s["name"] + "   ·   " + s["terrain"], () => Navigate("state", id));
                }
            }
            Refresh();
        }

        void Refresh()
        {
            StatusRefresh();
            UpdateOutline();
            date ??= new Label();
            balance ??= new Label();
            population ??= new Label();
            rate ??= new Label();
            notices ??= new Button();
            var cursor = session.DisplayDay;
            var calendar = new GameDate(cursor.Week);
            var view = session.View;
            date.text = $"{calendar.Year}   ·   Month {calendar.Month+1}   ·   Week {calendar.WeekOfMonth+1}   ·   Day {cursor.DayOfWeek+1}";
            balance.text = $"Treasury £{(double)view["treasury"]:N2}     Debt £{(double)view["debt"]:N2}";
            population.text = $"Population {view["population"].Values<double>().Sum()*1000:N0}   ·   {view["states"].Count()} states";
            if (session.Ended) Pause();
            notices.text = "Alerts (" + ActiveAlerts().Count() + ")";
            rate.text = speed == 0 ? "Paused" : double.IsInfinity(speed) ? "Maximum speed" : speed + " weeks per second";
            var status = view["eventStatus"];
            string events = (int?)status?["pending"] > 0 ? "Decisions waiting · " + status["pending"] : "";
            if (status?["due"]?.Type == JTokenType.Integer) events += " · Due in " + status["due"] + " weeks";
            if ((bool?)status?["crisis"] == true) events += "   Banking crisis · Open Events";
            string outdated="";
            if(activeVisit?.figures is long shown)
            {
                var then=new GameDate((int)(shown/SimulationDay.DaysPerWeek));
                outdated=$"Figures from Day {shown%SimulationDay.DaysPerWeek+1}, Week {then.WeekOfMonth+1}, Month {then.Month+1}, {then.Year}. Updating…";
                if(activeVisit.refused)outdated+=" Choose again in a moment.";
            }
            feedback.text = opening ?? string.Join("\n", new[] { outdated, events, WatchWarnings(view), session.Warning,
                orderDebug ? pending : null, orderDebug ? (string)view["orderDiagnostics"] : null, (string)view["result"],
                session.Ended ? "Campaign ended · " + view["ended"] : "" }.Where(s => !string.IsNullOrEmpty(s)));
            feedback.style.backgroundColor = string.IsNullOrEmpty(feedback.text) ? Color.clear : (Color)new Color32(25,34,43,235);
        }

        // Only the queue avoids investment inspection.
        // An early report extends the running step, so expensive reports such as diplomacy stay out.
        static readonly System.Collections.Generic.HashSet<string> EarlyReports = new System.Collections.Generic.HashSet<string>(StringComparer.Ordinal) {
            "construction-queue","budget-overview","market-panel","buildings-directory","trade-summary","trade-policy",
            "workforce","population","laws","research","ui/good","ui/freight","ui/overseas",
            "ui/radicals","ui/log","ui/gazette","verdict","history","debt"
        };

        static bool EarlyReport(string source)
        {
            int end=source.StartsWith("ui/",StringComparison.Ordinal)?source.IndexOf('|'):-1;
            return EarlyReports.Contains(end<0?source:source.Substring(0,end));
        }

        sealed class PendingEarlyReport
        {
            internal CampaignSession owner;
            internal CampaignSession.EarlyRequest request;
            internal Task step;
            internal int orders,version;
            internal Action fallback;
            internal Action<JObject> show;
        }
        PendingEarlyReport pendingEarlyReport;
        bool automaticStep;
        int stepOrders,stepPending;

        bool EarlyOrdersMatch(string source)
        {
            int added=session.OrderVersion-stepOrders;
            var orders=session.PendingOrders;
            if(added<0 || orders.Count-stepPending!=added)return false;
            if(added==0)return true;
            // Orders accepted during the step are still outside the published inbox.
            // Market reads pending tariffs, but Treasury automation cannot change its report.
            if(source!="market-panel")return false;
            for(int i=stepPending;i<orders.Count;i++)
                if((string)orders[i]["kind"]!="set_auto_budget")return false;
            return true;
        }

        void ClearEarlyRequest(bool retry)
        {
            var pending=pendingEarlyReport;
            if(pending==null)return;
            pendingEarlyReport=null;
            pending.owner.earlyRequest=null;
            if(retry && session==pending.owner && navigationVersion==pending.version)
                nextAction??=pending.fallback;
        }

        void TryShowEarlyReport()
        {
            var pending=pendingEarlyReport;
            if(pending==null)return;
            if(!stepping || !automaticStep || pending.step!=activeStep || session!=pending.owner ||
                navigationVersion!=pending.version || session.OrderVersion!=pending.orders ||
                session.DisplayDay.Index!=pending.request.day || session.DisplayDay.WeekEnd ||
                queuedActions.Count!=0 || nextAction!=null || refreshVisit!=null || goingBack ||
                session.earlyRequest!=pending.request || pending.request.failed || activeStep.IsCompleted)
            {
                ClearEarlyRequest(true);
                return;
            }
            var report=pending.request.result;
            if(report==null || !session.earlyWindow || activeStep.IsCompleted)return;
            try
            {
                Mount(pending.show,report,null);
                if(pendingEarlyReport==pending)opening=null;
            }
            catch(Exception error)
            {
                Debug.LogException(error);
                if(pendingEarlyReport==pending)ClearEarlyRequest(true);
            }
            finally
            {
                if(pendingEarlyReport==pending)ClearEarlyRequest(false);
            }
        }

        void Update()
        {
            DrawAtlas();
            if (session == null) return;
            if(speed!=0)playing=true;
            if(busy || speed!=0)activeAt=Time.unscaledTime;
            TryShowEarlyReport();
            if (!repaying && shownOrders != session.OrderVersion)
            {
                shownOrders = session.OrderVersion;
                if (string.IsNullOrEmpty(pending)) pending = "Order queued for settlement.";
                // Only a new publication or an explicit outliner edit changes its rows.
                Refresh();
            }
            if (!busy && !storedHitPending && NeedsReport()) ReloadReport();
            PrepareReport();
            if (speed == 0) return;
            credit = double.IsInfinity(speed) ? 7 : Math.Min(7, credit + Time.unscaledDeltaTime * speed * 7);
            if (busy || credit < 1) return;
            int remaining = 7 - session.DisplayDay.DayOfWeek;
            int days = Math.Min(remaining, (int)credit);
            credit -= days;
            Step(false, days);
        }

        async void Step(bool week, int automaticDays = 0)
        {
            if (session == null || session.Ended) return;
            if (busy) { if (automaticDays == 0) QueueAction(() => Step(week)); return; }
            busy = true;
            stepping = true;
            stopPlayback = false;
            bool settled=false;
            try
            {
                var active = session;
                int openingWeek = active.Clock.Next.Week;
                int openingOrders = active.OrderVersion;
                automaticStep=!week && automaticDays>0;
                stepOrders=openingOrders;
                stepPending=active.PendingOrders.Count;
                activeStep = active.StartStep(week, automaticDays, () => stopPlayback);
                try { await activeStep; }
                finally { if (this != null && active == session) active.AcceptStep(); }
                if (this == null || active != session) return;
                if (active.Clock.Next.Week != openingWeek)
                {
                    int previousAlert = alertIndex;
                    settled=true;
                    ReceiveAlerts(false);
                    NotifyDesk(previousAlert);
                    if(openingOrders==active.OrderVersion) pending = "";
                    if ((bool?)active.View["eventStatus"]?["pause"] == true)
                    {
                        Pause();
                        pending = "New discovery · " + active.View["eventStatus"]["tech"];
                    }
                }
                Refresh();
            }
            catch (Exception e)
            {
                Pause();
                if (this != null) { Debug.LogException(e); feedback.text = "Simulation stopped. " + e.Message; }
            }
            finally
            {
                activeStep = Task.CompletedTask;
                Ready();
                if (this != null && settled) RefreshLesson();
            }
        }

        // Planner, project and events are left out on purpose: they are quotes or decisions.
        static readonly System.Collections.Generic.HashSet<string> StoredReports = new System.Collections.Generic.HashSet<string>(StringComparer.Ordinal) {
            "ui/good",
            "buildings-directory","building-site",
            "population",
            "budget-overview","budget",
            "trade-summary","trade","trade-policy",
            "market-panel","markets","workforce","laws","research","construction-queue","diplomacy","debt","history","verdict",
            "ui/state","ui/registry","ui/freight","ui/overseas","ui/radicals","ui/log","ui/gazette","ui/watch","ui/olgoods","ui/olmarket","ui/oligs"
        };
        ReportStore reports;

        bool mounting;
        long? mountDay;

        // Frame reads these to mark a report drawn from an older day or order version.
        void Mount(Action<JObject> show,JObject view,long? day)
        {
            mounting=true;
            mountDay=day;
            try { show(view); }
            finally { mounting=false; mountDay=null; }
        }

        string HeldOrders()
        {
            if(activeVisit?.figures==null)return null;
            // A focused field would block the refresh.
            page.focusController?.focusedElement?.Blur();
            activeVisit.refused=true;
            Refresh();
            return "These figures are being updated. Choose again in a moment.";
        }

        static readonly string[] PreparedMenus={"markets","buildings","population","budget","trade"};
        readonly System.Collections.Generic.Dictionary<string,string> preparedKeys=new System.Collections.Generic.Dictionary<string,string>(StringComparer.Ordinal);
        readonly System.Collections.Generic.Dictionary<string,long> unreadable=new System.Collections.Generic.Dictionary<string,long>(StringComparer.Ordinal);
        volatile bool playing;
        float activeAt;

        // Read the main menus while the game is paused, so first visits have figures.
        // A lesson refresh is dropped while busy, so tutorials are left alone.
        async void PrepareReport()
        {
            if(speed!=0 || session==null || session.Ended || busy || storedHitPending || nextAction!=null || NeedsReport() ||
                GoodsLayoutCheck || isolatedEarthSlots || isolatedHudYear || lesson!=0 ||
                openPanel is "saves" or "menu" or "setup" or null || Time.unscaledTime-activeAt<.25f)return;
            var active=session;
            long day=active.DisplayDay.Index;
            string source=null,key=null;
            bool omit=false;
            foreach(var menu in PreparedMenus)
            {
                string candidate=ReportSource(menu);
                if(!preparedKeys.TryGetValue(candidate,out var candidateKey))
                    preparedKeys.Add(candidate,candidateKey=ReportStore.Key(candidate,menu=="population",null));
                if(reports.Peek(candidateKey)?.day==day || unreadable.TryGetValue(candidate,out long failed) && failed==day)continue;
                source=candidate;
                key=candidateKey;
                omit=menu=="population";
                break;
            }
            if(source==null)return;
            int orders=active.OrderVersion,version=navigationVersion;
            playing=false;
            busy=readingReport=true;
            bool Stopped()=>System.Threading.Volatile.Read(ref navigationVersion)!=version ||
                System.Threading.Volatile.Read(ref nextAction)!=null || actionsWaiting || active.OrderVersion!=orders || playing;
            try
            {
                var data=await Task.Run(()=>{
                    try { return Stopped()?null:active.Inspect(source,omit,Stopped); }
                    catch(OperationCanceledException){return null;}
                });
                if(this!=null && data!=null && data["goodsFallback"]==null && session==active &&
                    active.DisplayDay.Index==day && active.OrderVersion==orders)
                    reports.Keep(key,new StoredReport(day,orders,data));
            }
            catch(Exception error)
            {
                Debug.LogException(error);
                unreadable[source]=day;
            }
            finally { Ready(); }
        }

        // Keep the current report mounted while the next one is being read.
        async void ReadReport(string source,Action<JObject> show,Func<JObject,string> detail=null,bool readOnlyReport=false,bool omitHouseholds=false,GoodsRequest? goodsRequest=null,bool budgetOverview=false,Func<Exception,bool> recoverBack=null)
        {
            if(session==null)return;
            if(storedHitPending)CancelNavigation();
            void ReadFailed(Exception error,CampaignSession owner,int intent)
            {
                if(this!=null && owner==session && intent==navigationVersion && nextAction==null)
                {
                    goingBack=false;
                    Pause();
                    if(recoverBack==null || !recoverBack(error))Failed(Panel(),error);
                }
            }
            // Explicit Budget links retain their original navigation and early-read eligibility.
            // Only the publication read and its cache key use the reduced payload.
            string reader=budgetOverview && source=="budget"?"budget-overview":source;
            // These readers never edit their report, so they can share the stored one.
            bool share=readOnlyReport && refreshVisit==null;
            string key=detail==null && StoredReports.Contains(ReportStore.Family(reader))?ReportStore.Key(reader,omitHouseholds,goodsRequest):null;
            if(key!=null && busy && !Exclusive && refreshVisit==null && queuedActions.Count==0 && reports.Find(key) is StoredReport kept)
            {
                var owner=session;
                // The newest click replaces an earlier one that is still waiting.
                ClearEarlyRequest(false);
                nextAction=null;
                int intent=++navigationVersion;
                storedHitPending=true;
                Opening(source);
                bool Current()=>kept.day==owner.DisplayDay.Index && kept.orders==owner.OrderVersion;
                // Reach the refresh at the next day boundary, as a waiting click would.
                if(stepping && !Current())stopPlayback=true;
                try
                {
                    var copy=share?null:Task.Run(()=>(JObject)kept.data.DeepClone());
                    // Finish dispatching the click before replacing its controls.
                    await Task.Yield();
                    var stored=share?kept.data:await copy;
                    if(this==null || session!=owner || navigationVersion!=intent || !storedHitPending)return;
                    storedHitPending=false;
                    opening=null;
                    if(!Exclusive && queuedActions.Count==0)
                    {
                        Mount(show,stored,Current()?(long?)null:kept.day);
                        Refresh();
                        return;
                    }
                    // An order or exclusive action arrived first. Read behind it as usual.
                }
                catch(Exception error)
                {
                    if(this!=null && session==owner && navigationVersion==intent)
                    {
                        storedHitPending=false;
                        opening=null;
                        reports.Remove(key);
                        ReadFailed(error,owner,intent);
                    }
                    return;
                }
            }
            if(Defer(()=>ReadReport(source,show,detail,readOnlyReport,omitHouseholds,goodsRequest,budgetOverview,recoverBack),source))
            {
                if(EarlyReport(source) && (source!="buildings-directory" || readOnlyReport) && stepping && automaticStep && !activeStep.IsCompleted &&
                   detail==null && refreshVisit==null && recoverBack==null && !goingBack && queuedActions.Count==0 &&
                   EarlyOrdersMatch(source) && !session.DisplayDay.WeekEnd)
                {
                    // Own the deferred navigation while the worker reads early.
                    // Ready restores the original action if the worker misses this frame.
                    var request=new CampaignSession.EarlyRequest(session.DisplayDay.Index,source,omitHouseholds,goodsRequest);
                    pendingEarlyReport=new PendingEarlyReport{owner=session,request=request,step=activeStep,
                        orders=session.OrderVersion,version=++navigationVersion,fallback=nextAction,show=show};
                    nextAction=null;
                    session.earlyRequest=request;
                }
                return;
            }
            var active=session;
            int version=++navigationVersion;
            var reload=refreshVisit;
            int orders=active.OrderVersion;
            long day=active.DisplayDay.Index;
            bool Stopped()=>System.Threading.Volatile.Read(ref navigationVersion)!=version ||
                System.Threading.Volatile.Read(ref nextAction)!=null || actionsWaiting || active.OrderVersion!=orders;
            var exact=key==null?null:reports.Find(key);
            if(exact!=null && (exact.day!=day || exact.orders!=orders))exact=null;
            if(reload==null)Opening(source);
            busy=readingReport=true;
            try
            {
                int requestedFrame=Time.frameCount;
                JObject view;
                try
                {
                    JObject fresh=null;
                    var reportTask=Task.Run(()=>{
                        try
                        {
                            if(Stopped())return null;
                            var report=exact?.data ?? active.Inspect(reader,omitHouseholds,Stopped,goodsRequest);
                            if(Stopped())return null;
                            if(detail!=null)
                            {
                                var selected=detail(report);
                                return selected==null?report:active.Inspect(selected,false,Stopped);
                            }
                            if(key==null)return report;
                            if(exact==null)fresh=report;
                            return share?report:(JObject)report.DeepClone();
                        }
                        catch(OperationCanceledException){return null;}
                    });
                    view=await reportTask;
                    // Even a fast cache hit must let the initiating click and feedback paint first.
                    if(requestedFrame==Time.frameCount && this!=null && session==active &&
                        version==navigationVersion && nextAction==null)await Awaitable.NextFrameAsync();
                    if(this==null || session!=active || version!=navigationVersion || nextAction!=null)return;
                    if(view==null || queuedActions.Count>0 || active.OrderVersion!=orders || active.DisplayDay.Index!=day)
                    {
                        if(reload==null)nextAction=()=>ReadReport(source,show,detail,readOnlyReport,omitHouseholds,goodsRequest,budgetOverview,recoverBack);
                        return;
                    }
                    if(fresh!=null && key!=null && fresh["goodsFallback"]==null)
                        reports.Keep(key,new StoredReport(day,orders,fresh));
                }
                catch(Exception) when(nextAction!=null)
                {
                    // A later destination superseded this read before Ready dispatches it.
                    return;
                }
                finally { Ready(); }
                // Render synchronously after releasing the reader. Action buttons
                // and preselected forecasts evaluate availability as they mount.
                if(reload!=null && (!NeedsReport() || activeVisit!=reload))return;
                var prior=refreshVisit;
                refreshVisit=reload;
                try
                {
                    // An order refresh replaces the report before its timed receipt expires.
                    // Keep the original scheduled element only on this same visit.
                    var receipt=reload==null?null:page.Children().FirstOrDefault(child=>child.name=="build-notice");
                    Mount(show,view,null);
                    if(receipt!=null && receipt.parent==null && activeVisit?.route==reload.route)
                        page.Add(receipt);
                    if(activeVisit!=null && !busy)activeVisit.orders=orders;
                }
                finally { refreshVisit=prior; }
            }
            catch(Exception error) { ReadFailed(error,active,version); }
        }

        string ReportSource(string name,string state=null)
        {
            if(name=="construction")return "construction-queue";
            if(name=="buildings")return state?.StartsWith("site:")==true?"building-site/"+state.Substring(5):"buildings-directory";
            if(name=="interests")return "laws";
            if(ExtraPages.Contains(name))return "ui/"+name+"|"+state;
            bool overview=name=="trade" && (string.IsNullOrEmpty(state) || state is "foreign" or "domestic" ||
                state.StartsWith("foreign:",StringComparison.Ordinal) || state.StartsWith("domestic:",StringComparison.Ordinal));
            return overview ? "trade-summary" : name=="budget" && state==null && lastBudgetTab>=0 && lastBudgetTab<3 ? "budget-overview" : PanelSource(name,state);
        }

        void Open(string name,string state=null,VisualElement priorQueue=null,ReportChoices choices=null)
        {
            var source=ReportSource(name,state);
            bool overview=source=="trade-summary";
            bool readOnlyReport=(name is "buildings" or "workforce") && state==null && refreshVisit==null;
            ReadReport(source,BackMount(view=>{
                if(overview)view["tradeOverview"]=true;
                if(name=="laws"&&state!=null)view["politicsTab"]=state;
                if(name=="budget" && state!=null)view["budgetTab"]=state;
                if(name=="workforce" && state=="pool")view["workforceTab"]=1;
                if(name=="buildings"&&state?.StartsWith("site:")==true){
                    if(this!=null)ShowSite(view,state.Substring(5),view["record"] as JObject);
                    return;
                }
                if(name=="workforce" && state?.StartsWith("profession:")==true)view["selectedProfession"]=state.Substring(11);
                else if (state != null) view["selectedState"] = state;
                LessonEvent("open",new {screen=name=="budget"?"money":name});
                Render(name, view, state,priorQueue,choices);
            },out var recover),readOnlyReport:readOnlyReport,
                // Census shares the population source but needs the per-household cells.
                omitHouseholds:name=="population",
                budgetOverview:name=="budget" && refreshVisit==null &&
                    (state is "overview" or "budget" or "states" or "assets" or "debt"),recoverBack:recover);
        }

        static string PanelSource(string name,string state=null)=>name switch{
            "census"=>"population",
            "markets"=>"market-panel",
            "trade" when (state is "tariffs" or "agreements") || state?.StartsWith("tariffs:",StringComparison.Ordinal)==true=>"trade-policy",
            "marketorders"=>"markets","paths"=>"verdict",_=>name
        };

        // Keep the reopen closure independent of Render's report and controls.
        Action ReopenReport(string name,string state,ReportChoices choices)
            =>()=>Open(name,name=="trade"?TradeOverviewScreen.ReopenSelection(choices,state):state,choices:choices);

        void Render(string name, JObject view, string state=null,VisualElement priorQueue=null,ReportChoices choices=null)
        {
            void Issue(JObject cmd)
            {
                if(name=="construction" && (string)cmd["kind"]=="set_works_autopause")IssueLocal(cmd,name);
                else if(name=="construction")IssueConstructionEdit(cmd);
                // Politics shows a receipt in place. These reports change at settlement,
                // so reopening now would discard the receipt and rebuild the same rows.
                else if(name=="laws" && (string)cmd["kind"] is "startCampaign" or "reform_government" or "concede" or
                    "set_police" or "set_home_affairs" or "set_schools" or "set_health" or "set_workplace_safety" or "set_social_security")
                    IssueLocal(cmd,name);
                // Research redraws its controls and notice locally.
                // Reloading here discards the order acknowledgement.
                else if(name=="research" && (string)cmd["kind"] is
                    ("setResearchAuto" or "setAutoMethods" or "researchQueue"))IssueLocal(cmd,name);
                // These controls already repaint the queued choice and receipt in place.
                else if((name=="markets" || name=="marketorders") && (string)cmd["kind"]=="setTariffLevel" ||
                    name=="trade" && (string)cmd["kind"] is "setTariffLevel" or "tariffException" or "override")
                    IssueLocal(cmd,name);
                else session.Issue(cmd);
                LessonEvent("command",cmd);
                pending = "Orders queued for the next weekly settlement.";
            }
            // A stale Back gets a new report. Only its own value choices cross the read.
            bool returning=choices!=null && refreshVisit==null;
            if(name is "buildings" or "population" or "budget" or "trade")
                choices??=(refreshVisit?.content as ReportPanel)?.memory??new ReportChoices();
            if(refreshVisit?.content?.userData is string selection)
                view["selectedState"]=selection;
            if (name == "markets") MarketPanel(view,Issue);
            else if (name == "marketorders") MarketScreen.Show(Panel(), setup.Tables, view, Issue, Back);
            else if (name == "buildings") BuildingDirectory(view,choices);
            else if (name == "laws") Politics(view,Issue);
            else if (name == "research") ResearchScreen.Show(Panel(), setup.Tables, view, Issue, JObject.Parse(File.ReadAllText(Path.Combine(directory, setup.Map + ".trees.json"))),
                (route,id) => {
                    if(route=="planner") Plan(id);
                    else if(route=="laws") Open("laws","group:"+id);
                    else Navigate(route,id);
                });
            else if (name == "construction")
            {
                var panel=Panel();
                if(priorQueue is ReportPanel prior)((ReportPanel)panel).memory=prior.memory;
                ConstructionScreen.Show(panel, setup.Tables, view, Issue, Back);
            }
            else if (name == "population") Population(view,choices:choices);
            else if (name == "census") CensusDirectory(view);
            else if (name == "events") ShowEvents(view, Issue);
            else if (name=="trade" && (bool?)view["tradeOverview"]==true)
            {
                var overview=Panel(choices);
                TradeOverviewScreen.Show(overview, setup.Tables, view, Issue, Back, (r,id)=>Open(r,id), (r,id)=>Navigate(r,id), Plan, BuildSeal,returning);
                // The overview reads the selected good and tab from its retained choices.
                Frame(name,ReopenReport(name,state,choices),state);
                return;
            }
            else if (name == "trade") TradeScreen.Show(Panel(choices), setup.Tables, view, Issue, Back, (r,id)=>Open(r,id), (r,id)=>Navigate(r,id), Plan, BuildSeal);
            else if (name == "history") History(view);
            else if (name == "alerts") Alerts();
            else if (name == "debt") Debt(view);
            else if (name == "diplomacy") Diplomacy(view);
            else if (name == "workforce") Workforce(view,(int?)view["workforceTab"]??0);
            else if (name == "paths") NationalPaths(view,Issue);
            else if (name == "verdict")
            {
                view["forks"] = labels["forks"];
                VerdictScreen.Show(Panel(), setup.Tables, view, Issue, Back, Go, Navigate);
            }
            else Budget(view,Issue,choices:choices);
            // Budget switches tabs in place. Reopen the latest selection, not the original deep link.
            Frame(name,ReopenReport(name,name=="budget"?null:state,choices),name=="trade"?state:null);
        }
    }
}
