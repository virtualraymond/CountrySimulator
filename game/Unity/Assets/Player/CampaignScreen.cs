using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen : MonoBehaviour
    {
        internal sealed class ListSort
        {
            // Only the choice survives report refreshes. Headers and actions belong to this draw.
            internal sealed class State
            {
                internal string Key;
                internal bool Descending, Numeric;
            }

            readonly State state;
            internal ListSort(State state=null) => this.state = state ?? new State();
            internal string Key => state.Key;
            internal bool Descending => state.Descending;
            readonly Dictionary<string,(Label label,string title,EventCallback<ClickEvent> click,EventCallback<NavigationSubmitEvent> submit)> headers = new();

            internal void Bind(Label header, string key, bool numeric, Action refresh)
            {
                if (headers.TryGetValue(key, out var old))
                {
                    old.label.UnregisterCallback(old.click);
                    old.label.UnregisterCallback(old.submit);
                }
                string title = old.label == header ? old.title : header.text;
                if (old.label != header)
                {
                    string hint = "Sort by " + title + ". Click again to reverse, then restore the original order.";
                    header.tooltip = string.IsNullOrEmpty(header.tooltip) ? hint : header.tooltip + "\n" + hint;
                }
                header.pickingMode = PickingMode.Position;
                header.focusable = true;
                void ClickHeader(ClickEvent evt)
                {
                    if (evt.button != 0) return;
                    evt.StopPropagation();
                    Cycle();
                }
                void SubmitHeader(NavigationSubmitEvent evt)
                {
                    if (evt.target != header) return;
                    evt.StopPropagation();
                    Cycle();
                }
                void Cycle()
                {
                    if (Key != key) { state.Key = key; state.Numeric = numeric; state.Descending = numeric; }
                    else if (Descending == numeric) state.Descending = !Descending;
                    else { state.Key = null; state.Descending = false; }
                    foreach (string field in headers.Keys) Mark(field);
                    refresh();
                }
                headers[key] = (header,title,ClickHeader,SubmitHeader);
                header.AddToClassList(CampaignScreen.PressSurface);
                header.RegisterCallback<ClickEvent>(ClickHeader);
                header.RegisterCallback<NavigationSubmitEvent>(SubmitHeader);
                Mark(key);
            }

            void Mark(string key)
            {
                var item = headers[key];
                item.label.text = item.title + (Key == key ? (Descending ? " ↓" : " ↑") : " ↕");
            }

            internal void Strip(VisualElement parent, Action refresh, params (string key,string title,bool numeric)[] fields)
            {
                var bar = Row(parent);
                bar.style.marginBottom = 3;
                bar.style.flexShrink = 0;
                foreach (var field in fields)
                {
                    var label = new Label(field.title);
                    label.style.color = BarGold;
                    label.style.fontSize = 14;
                    label.style.marginRight = 14;
                    label.style.minHeight = 24;
                    label.style.unityTextAlign = TextAnchor.MiddleLeft;
                    bar.Add(label);
                    Bind(label,field.key,field.numeric,refresh);
                }
            }

            internal IEnumerable<T> Apply<T>(IEnumerable<T> rows, Func<T,string,string> text, Func<T,string,double> number)
            {
                string key = Key;
                if (key == null) return rows;
                if (state.Numeric)
                    return Descending ? rows.OrderByDescending(x => number(x,key)) : rows.OrderBy(x => number(x,key));
                return Descending ? rows.OrderByDescending(x => text(x,key), StringComparer.OrdinalIgnoreCase)
                                  : rows.OrderBy(x => text(x,key), StringComparer.OrdinalIgnoreCase);
            }
        }

        internal static ListSort.State ReportOrder(VisualElement root,string id)
        {
            var orders = ReportMemory<Dictionary<string,ListSort.State>>(root);
            if (!orders.TryGetValue(id,out var state)) orders.Add(id,state = new ListSort.State());
            return state;
        }

        // Move existing siblings together so expanded details and input state survive sorting.
        internal sealed class SortRows<T>
        {
            readonly List<(T data,VisualElement row,VisualElement detail)> items =
                new List<(T,VisualElement,VisualElement)>();
            readonly Func<T,string,string> text;
            readonly Func<T,string,double> number;
            readonly ListSort sort;

            internal SortRows(Func<T,string,string> text, Func<T,string,double> number, ListSort.State state=null)
            {
                sort = new ListSort(state);
                this.text = text;
                this.number = number;
            }

            internal void Add(T data, VisualElement row, VisualElement detail = null) => items.Add((data,row,detail));
            internal void Bind(Label label,string key,bool numeric) => sort.Bind(label,key,numeric,Reorder);
            internal void Strip(VisualElement parent, params (string key,string title,bool numeric)[] fields) =>
                sort.Strip(parent,Reorder,fields);

            // Restore once after all rows and their optional details have been added.
            internal void Restore()
            {
                if (sort.Key != null && items.Count > 1) Reorder();
            }

            void Reorder()
            {
                VisualElement previous = null;
                foreach (var item in sort.Apply(items,(x,k)=>text(x.data,k),(x,k)=>number(x.data,k)))
                {
                    if (item.row.parent == null) continue;
                    if (previous != null) item.row.PlaceInFront(previous);
                    if (item.detail != null) item.detail.PlaceInFront(item.row);
                    previous = item.detail ?? item.row;
                }
            }
        }

        // The controller is compiled across partial files. Bind its CLR type
        // directly because a serialized MonoScript may resolve to no class.
        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        static void AttachCampaign()
        {
            var scene = UnityEngine.SceneManagement.SceneManager.GetActiveScene();
            if (scene.path != "Assets/Ledger.unity") return;
            var root = Array.Find(scene.GetRootGameObjects(), obj => obj.name == "Campaign");
            if (!root || !root.GetComponent<UIDocument>())
                throw new InvalidOperationException("Missing campaign document");
            if (!root.GetComponent<CampaignScreen>()) root.AddComponent<CampaignScreen>();
        }

        VisualElement page;
        bool isolatedEarthSlots;
        bool isolatedHudYear;
        JObject labels;
        JArray maps;
        CampaignSetup setup;
        int request;
        string directory;
        string nation;
        string seed = "1";
        bool network;
        int level = 1;
        int map;

        bool windowed;
        const string DisplayPreference = "ledger.windowed";

        void ApplyDisplay()
        {
            if (Application.isEditor) return;
            var monitor = Screen.mainWindowDisplayInfo;
            if (windowed)
                Screen.SetResolution(Math.Min(1440, monitor.width * 9 / 10),
                    Math.Min(900, monitor.height * 9 / 10), FullScreenMode.Windowed);
            else Screen.SetResolution(monitor.width, monitor.height, FullScreenMode.FullScreenWindow);
        }

        void DisplayButton(VisualElement row)
        {
            string Caption() => windowed ? "Fullscreen" : "Windowed";
            var button = Control(row, Caption(), () => { });
            button.clicked += () =>
            {
                windowed = !windowed;
                PlayerPrefs.SetInt(DisplayPreference, windowed ? 1 : 0);
                PlayerPrefs.Save();
                ApplyDisplay();
                button.text = Caption();
            };
        }

        void Start()
        {
            windowed = PlayerPrefs.GetInt(DisplayPreference, 0) != 0;
            if (!Environment.GetCommandLineArgs().Contains("-screen-fullscreen")) ApplyDisplay();
            directory = Path.Combine(Application.streamingAssetsPath, "Ledger");
            page = GetComponent<UIDocument>().rootVisualElement;
            page.style.flexGrow = 1;
            page.style.backgroundColor = (Color)new Color32(17, 30, 39, 255);
            page.style.color = (Color)new Color32(22, 35, 46, 255);
            page.style.alignItems = Align.Center;
            try
            {
                var flags=Environment.GetCommandLineArgs();
                string Env(string name)=>Environment.GetEnvironmentVariable(name);
                const string annual="hud-year-review";
                string batch=Env("LEDGER_UI_BATCH");
                if(Env("LEDGER_UI_ROUTE")==annual || batch?.Split(',').Contains(annual)==true)
                {
                    if(!flags.Contains("-ledgerLayoutCheck") || !flags.Contains("-ledgerEarthCheck") ||
                        flags.Contains("-ledgerAurelith") || flags.Contains("-ledgerEarthBenchmark") ||
                        !string.IsNullOrEmpty(batch) || Env("LEDGER_UI_STATIC")!="1" || Env("LEDGER_UI_DIRECT")!="1" ||
                        Env("LEDGER_UI_EARTH_REPORTS")!="1" || (Env("LEDGER_UI_NATION")??"usa")!="usa" ||
                        string.IsNullOrWhiteSpace(Env("LEDGER_UI_CAPTURE")) || Env("LEDGER_CHECK_PRESS")=="1" ||
                        Env("LEDGER_EARTH_BUTTONS")=="1" || Env("LEDGER_EARTH_MONTHS")=="2" ||
                        Env("LEDGER_EARTH_RESUME")=="1" || Env("LEDGER_HUD_CHECK")=="1" ||
                        Env("LEDGER_CHECK_OVERVIEWS")=="1" || Env("LEDGER_CHECK_QUEUE")=="1" ||
                        Env("LEDGER_CARD_CHECK")=="1" || Env("LEDGER_UI_WEEK_ONE")=="1" ||
                        Env("LEDGER_UI_INTERACTIONS")=="1")
                    {
                        Debug.LogError("hud-year-review requires a standalone static direct USA Earth layout check with capture path and no other checks");
                        Application.Quit(1);
                        return;
                    }
                    isolatedHudYear=true;
                }
                int benchmark = Array.IndexOf(flags, "-ledgerEarthBenchmark");
                if (benchmark >= 0) { BenchmarkEarth(benchmark); return; }
                InitPresentation();
                ApplyWelcomeScale();
                if(flags.Contains("-ledgerLayoutCheck") && Environment.GetEnvironmentVariable("LEDGER_CHECK_PRESS")=="1")
                {
                    CheckButtonFeedback();
                    return;
                }
                captureTitlePress=flags.Contains("-ledgerLayoutCheck") && flags.Contains("-ledgerEarthCheck") &&
                    !flags.Contains("-ledgerAurelith") && (Environment.GetEnvironmentVariable("LEDGER_UI_ROUTE") is "press-title" or "press-dialog");
                isolatedEarthSlots=captureTitlePress || flags.Contains("-ledgerLayoutCheck") && flags.Contains("-ledgerEarthCheck") &&
                    (Environment.GetEnvironmentVariable("LEDGER_EARTH_BUTTONS")=="1" ||
                     Environment.GetEnvironmentVariable("LEDGER_EARTH_MONTHS")=="2" ||
                     Environment.GetEnvironmentVariable("LEDGER_EARTH_RESUME")=="1");
                var savePath=isolatedHudYear
                    ? Path.Combine(Application.temporaryCachePath,"HudYearSlots-"+Guid.NewGuid().ToString("N"))
                    : isolatedEarthSlots
                    ? Path.Combine(Environment.GetEnvironmentVariable("LEDGER_SAVE_CAPTURE")??Application.temporaryCachePath,
                        "EarthButtonSlots-"+Guid.NewGuid().ToString("N"))
                    : Path.Combine(Application.persistentDataPath, "Campaigns");
                slots = new SaveSlots(savePath);
                maps = JArray.Parse(File.ReadAllText(Path.Combine(directory, "catalog.json")));
                labels = JObject.Parse(File.ReadAllText(Path.Combine(directory, "setup.json")));
                string initial = flags.Contains("-ledgerAurelith") ? "aurelith" : "earth1836";
                map = maps.OfType<JObject>().ToList().FindIndex(m => (string)m["id"] == initial);
                if (map < 0) throw new InvalidOperationException("Missing campaign map " + initial);
                artWarmup = new ArtWarmup();
                LoadMap();
            }
            catch (Exception error) { ShowError(error); }
        }

        // Explicit command-line benchmark only. Keep both campaign slots and
        // autosave I/O out of the measured settlement time.
        async void BenchmarkEarth(int flag)
        {
            try
            {
                var args = Environment.GetCommandLineArgs();
                if (args.Length <= flag + 1 || !int.TryParse(args[flag+1], out int weeks) || weeks < 1)
                    throw new ArgumentException("-ledgerEarthBenchmark requires a positive week count");
                string temp = Application.temporaryCachePath;
                var entry = JArray.Parse(File.ReadAllText(Path.Combine(directory,"catalog.json")))
                    .OfType<JObject>().Single(m => (string)m["id"] == "earth1836");
                Application.runInBackground = true;
                await Task.Run(() =>
                {
                    var selected = new CampaignSetup(directory,entry);
                    var save = SaveEnvelope.NewGame(directory,selected,"usa","1","standard",true);
                    var storage = new SaveSlots(Path.Combine(temp,"LedgerBenchmark"));
                    using var run = new CampaignSession(directory,temp,storage,selected,save,true,true);
                    Debug.Log("Ledger benchmark Earth 1836 usa network=true seed=1, settlement only");
                    var watch = new System.Diagnostics.Stopwatch();
                    for (int w=0;w<weeks;w++)
                    {
                        if (run.Ended) throw new InvalidOperationException("Campaign ended before requested week");
                        long ticks=run.ExchangeTicks, bytes=run.ExchangeBytes;
                        double worker=run.WorkerMs;
                        watch.Restart();
                        run.Clock.FinishCurrentWeek();
                        watch.Stop();
                        if (run.Clock.Next.Week != w+1) throw new InvalidDataException("Benchmark clock mismatch");
                        double exchange=(run.ExchangeTicks-ticks)*1000.0/System.Diagnostics.Stopwatch.Frequency;
                        double js=run.WorkerMs-worker;
                        Debug.Log(FormattableString.Invariant($"Ledger timing week={w+1} nativeMs={watch.Elapsed.TotalMilliseconds-exchange:F3} workerMs={js:F3} exchangeMs={exchange-js:F3} payloadBytes={run.ExchangeBytes-bytes}"));
                        Debug.Log(FormattableString.Invariant($"Ledger benchmark week={w+1} monthEnd={new GameDate(w).MonthEnd} elapsedMs={watch.Elapsed.TotalMilliseconds:F3}"));
                    }
                });
                Debug.Log("Ledger benchmark complete");
                Application.Quit(0);
            }
            catch (Exception error) { Debug.LogException(error); Application.Quit(1); }
        }

        void ShowError(Exception error)
        {
            Debug.LogException(error);
            if (Environment.GetCommandLineArgs().Contains("-ledgerLayoutCheck")) Application.Quit(1);
            Text(page, error.Message, 18);
        }

        static Label Text(VisualElement parent, string text, int size = 17, bool gold = false)
        {
            var label = new Label(text);
            label.style.whiteSpace = WhiteSpace.Normal;
            label.style.fontSize = size;
            label.style.marginTop = 7;
            label.style.marginBottom = 5;
            label.style.color = (Color)(gold ? new Color32(229, 190, 121, 255) : new Color32(236, 227, 202, 255));
            parent.Add(label);
            return label;
        }

        static DropdownField Choice(VisualElement parent, string title, string[] options, int index, Action<int> select)
        {
            Text(parent, title, 16, true);
            var field = new DropdownField(options.ToList(), index);
            field.style.height = 34;
            field.style.fontSize = 17;
            field.RegisterValueChangedCallback(_ => select(field.index));
            parent.Add(field);
            return field;
        }

        async void LoadMap()
        {
            int id = ++request;
            page.Clear();
            Text(page, "Loading " + maps[map]["name"] + "…", 24);
            var entry = (JObject)maps[map];
            try
            {
                var loaded = await Task.Run(() => new CampaignSetup(directory, entry));
                if (this == null || request != id) return;
                if (id == 1 && artWarmup != null)
                {
                    await artWarmup.Front;
                    if (this == null || request != id) return;
                }
                setup = loaded;
                if (id == 1)
                {
                    if (Environment.GetCommandLineArgs().Contains("-ledgerLayoutCheck") && loaded.Map=="earth1836")
                    {
                        nation=isolatedHudYear?"usa":Environment.GetEnvironmentVariable("LEDGER_UI_NATION")??nation;
                        if(nation!=null && !loaded.Nations.Any(n=>(string)n["id"]==nation))
                            throw new InvalidDataException("Unknown layout-check nation "+nation);
                    }
                    FrontPage();
                    if(captureTitlePress)CaptureTitlePress();
                    else if (Environment.GetCommandLineArgs().Contains("-ledgerLayoutCheck")) Draw();
                }
                else Draw();
            }
            catch (Exception error) { if (this != null && request == id) ShowError(error); }
        }

        void Draw()
        {
            var scroll = WelcomeFrame(false);
            var columns = WelcomeLine(scroll,null);
            columns.style.alignItems = Align.FlexStart;
            var left = new VisualElement();
            var right = new VisualElement();
            columns.Add(left);
            columns.Add(right);
            left.style.width = Length.Percent(43);
            right.style.flexGrow = 1;
            right.style.flexBasis = 0;
            right.style.marginLeft = 16;
            var choices = WelcomeGroup(left,"ui-rail-map","Map");
            var mapOrder = new SortRows<string>((name,k)=>name,null);
            if (maps.Count > 1) mapOrder.Strip(choices,("name","Map name",false));
            for (int i=0; i<maps.Count; i++)
            {
                int index = i;
                string name = (string)maps[i]["name"];
                WelcomeOption(choices,"ui-rail-map",name,i==map,() => { map=index; LoadMap(); });
                mapOrder.Add(name,choices[choices.childCount-1]);
            }
            var countries = WelcomeGroup(left,"ui-ic-flag","Nation");
            if (setup.Nations.Count == 0)
            {
                WelcomeCopy(countries,"ui-ic-lock","No nations on this map.");
                Decorate(page);
                return;
            }
            int selected = Math.Max(0,setup.Nations.FindIndex(n => (string)n["id"] == nation));
            nation = (string)setup.Nations[selected]["id"];
            var info = new VisualElement();
            void Pick(string id) { nation=id; Describe(info); Decorate(info); }
            var nationOrder = new ListSort();
            var options = new VisualElement();
            if (setup.Nations.Count > 1) nationOrder.Strip(countries,DrawOptions,("name","Nation name",false),("archetype","Archetype",false));
            countries.Add(options);
            void DrawOptions()
            {
                options.Clear();
                var ordered = nationOrder.Apply(setup.Nations,(n,k)=>k=="name"?(string)(n["name"]??n["id"]):
                    (string)setup.Tables.Find("archetypes",(string)n["archetype"])?["name"],null).ToList();
                if (ordered.Count > 20)
                {
                    var line = WelcomeLine(options,null);
                    Text(line,"Play as   ",13);
                    var field = new DropdownField(ordered.Select(n => (string)n["name"] ?? (string)n["id"]).ToList(),
                        ordered.FindIndex(n => (string)n["id"] == nation));
                    field.style.minWidth = 0;
                    field.style.flexGrow = 1;
                    field.style.flexBasis = 0;
                    field.style.height = 32;
                    var face = field.Q<VisualElement>(className:"unity-base-field__input");
                    if (face != null)
                    {
                        face.style.backgroundImage = Lacquer();
                        face.style.paddingLeft = 8;
                        face.style.paddingTop = face.style.paddingBottom = 0;
                        var arrow = face.Q<VisualElement>(className:"unity-base-popup-field__arrow");
                        if (arrow != null) arrow.style.unityBackgroundImageTintColor = Brass;
                    }
                    field.tooltip = field.value;
                    field.RegisterValueChangedCallback(e => field.tooltip = e.newValue);
                    field.RegisterValueChangedCallback(_ => Pick((string)ordered[field.index]["id"]));
                    line.Add(field);
                }
                else foreach (var country in ordered)
                {
                    string id = (string)country["id"];
                    var arch = setup.Tables.Find("archetypes",(string)country["archetype"]);
                    string name = (string)country["name"] ?? id;
                    WelcomeOption(options,"ui-ic-flag",name+(arch == null ? "" : "    ·    "+arch["name"]),nation==id,()=>Pick(id));
                }
                Decorate(options);
            }
            DrawOptions();
            right.Add(info);
            Describe(info);
            if (setup.Map == "earth1836")
            {
                var trade = WelcomeGroup(right,"ui-rail-trade","Trade");
                var toggle = new Toggle("Living trade network (experimental)") { value=network };
                toggle.labelElement.style.minWidth = 260;
                toggle.style.color = (Color)new Color32(236,228,207,255);
                var check = toggle.Q("unity-checkmark");
                if (check != null)
                {
                    check.style.backgroundColor = (Color)new Color32(31,40,43,255);
                    check.style.unityBackgroundImageTintColor = Brass;
                    Edge(check,new Color32(149,123,76,255),1,2);
                }
                toggle.RegisterValueChangedCallback(e => network=e.newValue);
                trade.Add(toggle);
                Text(trade,"Merchants pass on nearby offers and share freight orders. Some suppliers may be missed, so local shortages can last longer.",12);
            }
            var difficulties = (JArray)labels["difficulties"];
            var difficulty = WelcomeGroup(right,"ui-rail-setup","Difficulty");
            for (int i=0; i<difficulties.Count; i++)
            {
                int index = i;
                var item = difficulties[i];
                string caption = item["name"]+"    "+item["about"];
                var dials = setup.Tables.Find("difficulty",(string)item["table"])?["dials"] as JObject;
                if (dials != null) caption += "    "+string.Join(" · ",dials.Properties().Take(3)
                    .Select(p => p.Name.Replace('_',' ')+": "+p.Value));
                WelcomeOption(difficulty,"ui-ic-"+item["icon"],caption,i==level,()=>level=index);
            }
            var seedLine = WelcomeLine(WelcomeGroup(right,"ui-ic-calendar","Seed"),"ui-ic-info");
            Text(seedLine,"Same seed, same world    ",13);
            var input = new TextField { value=seed,maxLength=20 };
            input.style.width = 165;
            input.RegisterValueChangedCallback(e => seed=CampaignSetup.CleanSeed(e.newValue));
            input.RegisterCallback<FocusOutEvent>(_ => input.SetValueWithoutNotify(seed));
            seedLine.Add(input);
            var start = WelcomeAction(Row(right),"ui-ic-play","Start in 1836",()=>Begin(scroll));
            start.style.marginTop = 12;
            Decorate(page);
            if (!captureTitlePress && session==null && Environment.GetCommandLineArgs().Contains("-ledgerLayoutCheck"))
                StartCoroutine(CaptureSetup());
        }

        bool captureTitlePress;

        async void CaptureTitlePress()
        {
            try
            {
                bool dry=Environment.GetEnvironmentVariable("LEDGER_PRESS_DRY")=="1";
                var folder=Environment.GetEnvironmentVariable("LEDGER_ATLAS_CAPTURE");
                if(!dry)
                {
                    if(string.IsNullOrWhiteSpace(folder))throw new InvalidDataException("Missing LEDGER_ATLAS_CAPTURE");
                    Directory.CreateDirectory(folder);
                }
                async Task Frame(string name)
                {
                    if(dry){for(int i=0;i<6;i++)await Task.Yield();}
                    else await CaptureInterface(Path.Combine(folder,name+".png"));
                }
                async Task Press(string caption,string prefix,Button target=null,bool outside=false)
                {
                    await Frame(prefix+"-idle");
                    var button=target??page.Query<Button>().ToList().Single(b=>b.text==caption);
                    var bounds=button.worldBound;
                    var hit=page.panel.Pick(bounds.center);
                    if(hit==null || (hit!=button && !button.Contains(hit)))
                        throw new InvalidOperationException("Unreachable "+caption);
                    using(var enter=PointerEnterEvent.GetPooled()){
                        enter.target=button;
                        button.SendEvent(enter);
                    }
                    await Frame(prefix+"-hover");
                    var point=bounds.center;
                    Event Mouse(EventType type)=>new Event{type=type,button=0,clickCount=1,mousePosition=point};
                    using(var down=PointerDownEvent.GetPooled(Mouse(EventType.MouseDown))){
                        down.target=button;
                        button.SendEvent(down);
                    }
                    await Frame(prefix+"-held");
                    if(pressFeedback.face!=button || !pressFeedback.inside || bounds!=button.worldBound)
                        throw new InvalidOperationException("Missing or shifted press on "+caption);
                    if(outside)
                    {
                        point=bounds.max+Vector2.one*12;
                        using var move=PointerMoveEvent.GetPooled(Mouse(EventType.MouseDrag));
                        move.target=button;
                        button.SendEvent(move);
                        if(pressFeedback.inside)throw new InvalidOperationException("Drag stayed lit on "+caption);
                    }
                    using(var up=PointerUpEvent.GetPooled(Mouse(EventType.MouseUp))){
                        up.target=button;
                        button.SendEvent(up);
                    }
                    for(int i=0;i<6;i++)await Task.Yield();
                    if((button.panel!=null)!=outside || pressFeedback.face!=null)
                        throw new InvalidOperationException("Release failed to navigate from "+caption);
                }
                if(Environment.GetEnvironmentVariable("LEDGER_UI_ROUTE")=="press-dialog")
                {
                    ShowWelcomeSettings();
                    var dialog=page.Q("welcome-settings");
                    var buttons=dialog.Query<Button>().ToList();
                    var close=buttons.Single(b=>b.text=="Close");
                    var back=buttons.Single(b=>b.tooltip=="Back");
                    await Press("Close","press-dialog-close",close,true);
                    close.Focus();
                    using(var down=KeyDownEvent.GetPooled((char)0,KeyCode.Space,EventModifiers.None)){
                        down.target=close;
                        close.SendEvent(down);
                    }
                    await Frame("press-dialog-space");
                    if(pressFeedback.face!=close)throw new InvalidOperationException("Space did not hold Close");
                    back.Focus();
                    using(var up=KeyUpEvent.GetPooled((char)0,KeyCode.Space,EventModifiers.None)){
                        up.target=back;
                        back.SendEvent(up);
                    }
                    await Frame("press-dialog-blur");
                    if(pressFeedback.face!=null || dialog.panel==null)
                        throw new InvalidOperationException("Focus transfer did not cancel Space");
                    await Press("Back","press-dialog-back",back);
                    Draw();
                    string mapName=(string)maps[map]["name"];
                    var selector=page.Query<Button>().ToList().Single(b=>b.Q<Label>()?.text==mapName);
                    await Press(mapName,"press-selector",selector,true);
                    await Frame("press-selector-released");
                    Debug.Log("Settings dialog and map selector press capture complete");
                    Application.Quit(0);
                    return;
                }
                await Press("New game","press-title");
                await Press("Back","press-setup");
                await Frame("press-title-return");
                Debug.Log("Title and setup press capture complete");
                Application.Quit(0);
            }
            catch(Exception error)
            {
                Debug.LogException(error);
                Application.Quit(1);
            }
        }

        System.Collections.IEnumerator CaptureSetup()
        {
            if((Environment.GetEnvironmentVariable("LEDGER_UI_ROUTE") is "press-earth" or "press-controls") &&
                Environment.GetEnvironmentVariable("LEDGER_PRESS_DRY")=="1")
            {
                for(int i=0;i<6;i++)yield return null;
                Begin(page.Q<ScrollView>());
                yield break;
            }
            Debug.Log($"Display check {Screen.fullScreenMode} {Screen.width}x{Screen.height} monitor {Screen.mainWindowDisplayInfo.width}x{Screen.mainWindowDisplayInfo.height}");
            // Render directly to a texture so minimized CI players also paint.
            var panel = GetComponent<UIDocument>().panelSettings;
            var target = new RenderTexture(Screen.width, Screen.height, 24, RenderTextureFormat.ARGB32);
            target.Create();
            panel.targetTexture = target;
            yield return new WaitForSecondsRealtime(3);
            yield return new WaitForEndOfFrame();
            var texture = new Texture2D(target.width, target.height, TextureFormat.RGB24, false);
            var previous = RenderTexture.active;
            RenderTexture.active = target;
            texture.ReadPixels(new Rect(0, 0, target.width, target.height), 0, 0);
            texture.Apply();
            RenderTexture.active = previous;
            panel.targetTexture = null;
            target.Release();
            Destroy(target);
            File.WriteAllBytes(Path.Combine(Application.temporaryCachePath, "LedgerSetup.png"), texture.EncodeToPNG());
            Destroy(texture);
            Debug.Log("Layout check saved to " + Application.temporaryCachePath);
            Begin(page.Q<ScrollView>());
        }

        void Describe(VisualElement info)
        {
            info.Clear();
            var t = setup.Tables;
            var n = t["nations"][nation];
            var opening = t.Find("startNations",nation);
            string arch = (string)n["archetype"] ?? "";
            var type = t.Find("archetypes",arch);
            if (setup.Nations.Count > 20)
                Text(info,$"{setup.Nations.Count} playable nations · {type?["name"]} · {(double?)n["pop"]*1000:N0} people · {(double?)n["literacy"]:P0} literacy",13);
            if (setup.Map == "earth1836")
                Text(info,"1836 historical scenario with approximate borders, regional groupings and estimated starting industries and laws.",12);
            WelcomeCopy(info,"ui-ic-flag",(string)n["name"]+(type==null ? "" : " · "+type["name"]),16);
            if (labels["forks"][arch] is JArray paths)
                WelcomeCopy(info,"ui-rail-paths",$"Mid-game paths (choose once, 1851–1865)    {paths[0]} or {paths[1]}");
            double? cash = (double?)opening?["treasury"] ?? (double?)n["treasury"];
            double debt = (double?)opening?["debt"] ?? 0;
            WelcomeCopy(info,"ui-ic-coin","Starts with "+(cash.HasValue ? $"£{cash:N0} in the treasury" : "no treasury figure")+
                (debt > 1 ? $", £{debt:N0} of debt" : ", no debt")+$" · {setup.States(nation).Count()} states");
            if (t["states"][0]["rings"] != null)
                WelcomeCopy(info,"ui-ic-factory","Largest industries · "+string.Join(" · ",setup.Industries(nation)));
            else if (labels["starts"][arch] is JArray start)
            {
                WelcomeCopy(info,"ui-ic-check","Strong in    "+start[0],12,12);
                WelcomeCopy(info,"ui-ic-warning","Bottleneck    "+start[1],12,12);
                WelcomeCopy(info,"ui-ic-crane","First builds    "+start[2],12,12);
            }
            if (type?["lawLean"] != null) WelcomeCopy(info,"ui-rail-laws","Leans to    "+type["lawLean"],12);
        }

        async void Begin(ScrollView scroll)
        {
            CancelEarth();
            int generation=earthGeneration;
            scroll.Clear();
            Text(scroll, "Preparing the 1836 campaign…", 23, true);
            var difficulty = (string)labels["difficulties"][level]["id"];
            try
            {
                if(isolatedEarthSlots && Environment.GetEnvironmentVariable("LEDGER_EARTH_RESUME")=="1")
                {
                    await CheckEarthReplay();
                    Application.Quit(0);
                    return;
                }
                var selected=setup;
                StartEarth(selected);
                generation=earthGeneration;
                var save = await Task.Run(() => SaveEnvelope.NewGame(directory, selected, nation, seed, difficulty, network));
                if (this == null || generation!=earthGeneration) return;
                await Connect(save, selected, true);
                if(this==null)return;
            }
            catch (Exception error)
            {
                if (this == null) return;
                if(generation==earthGeneration)CancelEarth();
                if(isolatedEarthSlots) { Debug.LogException(error); Application.Quit(1); return; }
                scroll.Add(new Button(Draw) { text = "Back to setup" });
                ShowError(error);
            }
        }

    }
}
