using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        static readonly string[] ExtraPages = {
            "state","registry","good","freight","overseas","radicals","interests",
            "why","drawer","log","gazette","watch","olgoods","olmarket","oligs"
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
            Link("Radicals","radicals"); Link("Outliner","watch"); Link("Why?","why");
            Link("Log","log"); Link("Gazette","gazette");
        }

        void Navigate(string route,string selection=null,int initialTab=0)
        {
            if(route=="site"){Open("buildings","site:"+selection);return;}
            if(route=="interests"){Open("laws","government");return;}
            ReadReport("ui/"+route+"|"+selection,view=>{
                if (selection != null) view["selection"] = selection;
                view["initialTab"]=initialTab;
                if(route=="state" && selection!=null) LessonEvent("select",new {type="state",id=selection});
                if(route=="why") LessonEvent("why");
                if(route=="drawer") LessonEvent("whyLink");
                LessonEvent("open",new {screen=route});
                ShowInterface(route, view);
            });
        }

        void ShowInterface(string route, JObject view)
        {
            switch (route)
            {
                case "state": case "good": case "registry": case "olmarket": case "olgoods":
                    Industry(route, view); break;
                case "freight": case "overseas": Transport(route, view); break;
                case "interests": case "radicals": case "oligs": Society(route, view); break;
                case "watch": Outliner(view); break;
                case "why": WhyProblems(view); break;
                case "drawer": ExplainEntry(view); break;
                case "log": case "gazette": Journal(route, view); break;
                default: throw new ArgumentException(route);
            }
            string selection=(string)view["selection"];
            int tab=(int?)view["initialTab"]??0;
            Frame(route,route=="radicals"?AllegianceReopen():()=>Navigate(route,selection,tab),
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
                ConstructionPicker(await Task.Run(()=>session.Inspect("construction")));
                Frame("planner");
                await Task.Yield();
                verifyBackdrop("planner");
            }
            var path = Environment.GetEnvironmentVariable("LEDGER_UI_CAPTURE");
            if (string.IsNullOrEmpty(path)) return;
            string capture=Environment.GetEnvironmentVariable("LEDGER_UI_ROUTE")??"state";
            var batch=Environment.GetEnvironmentVariable("LEDGER_UI_BATCH");
            if(string.IsNullOrEmpty(batch)){
                await CapturePage(capture,path,population);
                verifyBackdrop(capture);
                return;
            }
            try{
                foreach(var route in batch.Split(',')){
                    if(route.Length==0||route.Any(c=>!char.IsLetterOrDigit(c)&&c!='-'&&c!='_'&&c!='.'))throw new InvalidDataException("Unexpected capture route");
                    Environment.SetEnvironmentVariable("LEDGER_UI_ROUTE",route);
                    await CapturePage(route,Path.Combine(Path.GetDirectoryName(path),route+".png"),population);
                    verifyBackdrop(route);
                    Debug.Log("Captured native interface "+route);
                }
            }finally{Environment.SetEnvironmentVariable("LEDGER_UI_ROUTE",capture);}
        }

        async Task CapturePage(string capture,string path,JObject population)
        {
            if(capture=="front") FrontPage();
            else if(capture=="setup") Draw();
            else if(capture=="settings") { FrontPage(); ShowWelcomeSettings(); }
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
            }
            else if(capture.StartsWith("freight-") || capture.StartsWith("overseas-") || capture.StartsWith("radicals-"))
            {
                var parts=capture.Split('-');
                var details=await Task.Run(()=>session.Inspect("ui/"+parts[0]));
                details["initialTab"]=int.Parse(parts[1]);
                ShowInterface(parts[0],details);
            }
            else if(capture=="planner" || capture.StartsWith("planner-")){
                ConstructionPicker(await Task.Run(()=>session.Inspect("construction")));
                Frame("planner");
                await WaitForForecast();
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
                ShowInterface(route,await Task.Run(()=>session.Inspect("ui/"+route)));
            }
            else if(capture=="site" || capture.StartsWith("site-")){
                var detail=await Task.Run(()=>session.Inspect("buildings"));
                OpenSite(detail,(string)detail["buildings"].First()["id"]);
                while(busy)await Task.Yield();
            }
            else if(new[]{"construction-","research-","history-","paths-","verdict-","events-","alerts-","debt-"}.Any(prefix=>capture.StartsWith(prefix)))
            {
                string route=capture.Split('-')[0];
                Render(route,await Task.Run(()=>session.Inspect(PanelSource(route))));
            }
            else if(capture.StartsWith("diplomacy-"))Render("diplomacy",await Task.Run(()=>session.Inspect("diplomacy")));
            else if(capture.StartsWith("trade-"))Render("trade",await Task.Run(()=>session.Inspect("trade")));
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
            else if(capture=="drawer")
            {
                Render("markets",await Task.Run(()=>session.Inspect("markets")));
                var id="balance:"+nation;
                var view=await Task.Run(()=>session.Inspect("ui/drawer|"+id));
                view["selection"]=id;
                ShowInterface("drawer",view);
            }
            else if(ExtraPages.Contains(capture)) ShowInterface(capture,await Task.Run(()=>session.Inspect("ui/"+capture)));
            else Render(capture,await Task.Run(()=>session.Inspect(PanelSource(capture))));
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
