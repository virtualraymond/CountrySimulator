using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        async Task CheckDirectoryMethods(string path)
        {
            void Require(bool ok,string reason)
            {
                if(!ok)throw new InvalidDataException("Paused Buildings: "+reason);
            }
            Button Find(string key)=>page.Q<Button>(key);
            void Press(string key)
            {
                var button=Find(key);
                Require(button!=null && button.enabledInHierarchy,"unavailable "+key);
                using var ev=NavigationSubmitEvent.GetPooled();
                ev.target=button;
                button.SendEvent(ev);
            }
            async Task Refresh()
            {
                for(int i=0;i<600 && (busy || NeedsReport());i++)await Task.Yield();
                Require(!busy && !NeedsReport(),"report did not refresh");
                RequirePausedUsa();
            }
            var view=await Task.Run(()=>session.Inspect("buildings"));
            var facts=(JObject)view["directory"]["byId"];
            var types=view["buildings"].OfType<JObject>().Where(b=>facts[(string)b["id"]]!=null)
                .GroupBy(b=>(string)b["type"]).OrderBy(g=>g.Count());
            var grain=types.First(g=>(string)setup.Tables.Find("buildings",g.Key)?["name"]=="Grain farm");
            DirectoryState().type=grain.Key;
            Render("buildings",view);
            for(int i=0;i<6;i++)await Task.Yield();
            string grainPlate="method-"+grain.Key+"-technique";
            Press(grainPlate);
            await CaptureInterface(Path.Combine(Path.GetDirectoryName(path),"methods-locked.png"));
            var locked=page.Q("directory-methods").Query<Button>().ToList()
                .FirstOrDefault(b=>b.tooltip=="needs Fodder-crop rotation");
            Require(locked!=null && !locked.enabledInHierarchy,"missing Grain farm technology lock");
            int before=session.PendingOrders.Count;
            using(var ev=NavigationSubmitEvent.GetPooled())
            {
                ev.target=locked;
                locked.SendEvent(ev);
            }
            Require(session.PendingOrders.Count==before && locked.panel!=null,"technology lock accepted a switch");
            var outside=activeVisit.content;
            var mouse=new UnityEngine.Event{type=UnityEngine.EventType.MouseDown,button=0,mousePosition=outside.worldBound.center};
            using(var down=PointerDownEvent.GetPooled(mouse)){down.target=outside;outside.SendEvent(down);}
            mouse.type=UnityEngine.EventType.MouseUp;
            using(var up=PointerUpEvent.GetPooled(mouse)){up.target=outside;outside.SendEvent(up);}
            Require(page.Q("directory-methods")==null && outside.panel!=null,"outside dismissal failed");
            Press(grainPlate);
            Require(page.Q("directory-methods")!=null && session.PendingOrders.Count==before,"same plate failed to reopen");
            Press(grainPlate);
            RequirePausedUsa();
            UnityEngine.Debug.Log("Grain farm technology lock, outside dismissal and reopen passed");
            foreach(var group in types)
            foreach(var slot in facts[(string)group.First()["id"]]["plates"])
            {
                string key=(string)slot["group"], original=(string)slot["id"];
                var slots=group.Select(b=>facts[(string)b["id"]]["plates"].First(x=>(string)x["group"]==key)).ToList();
                if(slots.Any(x=>(string)x["id"]!=original))continue;
                var change=slot["options"].FirstOrDefault(o=>(string)o["id"]!=original &&
                    slots.All(x=>x["options"].Any(y=>(string)y["id"]==(string)o["id"] &&
                        y["lock"]==null && !y["requires"].Any())));
                if(change==null)continue;
                DirectoryState().type=group.Key;
                Render("buildings",view);
                for(int i=0;i<6;i++)await Task.Yield();
                string plate="method-"+group.Key+"-"+key, choice="choose-method-"+change["id"];
                string folder=Path.GetDirectoryName(path);
                Press(plate);
                await CaptureInterface(Path.Combine(folder,"methods-before.png"));
                int count=session.PendingOrders.Count;
                var menu=page.Q("directory-methods");
                var tile=Find(plate).worldBound;
                Require(menu!=null && menu.worldBound.height>40 && menu.worldBound.xMin>=tile.xMax-1 &&
                    System.Math.Abs(menu.worldBound.yMin-tile.yMin)<2 &&
                    menu.worldBound.xMax<=page.worldBound.xMax && menu.worldBound.yMax<=page.worldBound.yMax,
                    "picker outside the visible frame or detached from its plate");
                var disabled=Find("choose-method-"+original);
                Require(disabled!=null && !disabled.enabledInHierarchy,"current method is selectable");
                using(var ev=NavigationSubmitEvent.GetPooled())
                {
                    ev.target=disabled;
                    disabled.SendEvent(ev);
                }
                Require(session.PendingOrders.Count==count && menu.panel!=null,"disabled choice submitted a switch");
                Press(choice);
                Require(session.PendingOrders.Count==count+slots.Count && Find(plate).tooltip.Contains((string)change["name"]),
                    "selection did not update on submit");
                await CaptureInterface(Path.Combine(folder,"methods-immediate.png"));
                await Refresh();
                var rebuilt=await Task.Run(()=>session.Inspect("buildings"));
                Render("buildings",rebuilt);
                for(int i=0;i<6;i++)await Task.Yield();
                Press(plate);
                Require(Find(choice)?.tooltip=="In use" && !Find(choice).enabledInHierarchy,"lost selection on reopen");
                await CaptureInterface(path);
                Press("choose-method-"+original);
                await Refresh();
                Require(session.PendingOrders.Count==count+2*slots.Count && Find(plate).tooltip.Contains((string)slot["name"]),
                    "reversal failed");
                UnityEngine.Debug.Log("Paused Buildings method selection, reopen and reversal passed");
                return;
            }
            throw new InvalidDataException("No reversible opening method");
        }

        // Disposable layout player only. Submit through keyboard events and inspect
        // pending commands, without advancing to settlement.
        async Task CheckIndustryOrders()
        {
            void Require(bool valid,string reason)
            {
                if(!valid)throw new InvalidDataException("Industry orders: "+reason);
            }
            Require(Environment.GetEnvironmentVariable("LEDGER_UI_STATIC")=="1" && speed==0 &&
                session.Clock.Next.Index==0 && setup.Map=="earth1836" && nation=="usa" &&
                session.PendingOrders.Count==0,"expected a fresh paused USA opening");
            async Task Layout()
            {
                for(int frame=0;frame<6;frame++)await Task.Yield();
            }
            bool Shown(VisualElement element)
            {
                for(var p=element;p!=null;p=p.parent)
                    if(p.resolvedStyle.display==DisplayStyle.None)return false;
                return element.visible && element.worldBound.height>0 && element.worldBound.width>0;
            }
            Button Find(string text)=>activeVisit.content.Query<Button>().ToList().FirstOrDefault(b=>b.text==text && Shown(b));
            bool Copy(string text)=>activeVisit.content.Query<Label>().ToList().Any(l=>l.text==text && Shown(l));
            async Task<JObject> Submit(Button button,string label,string kind=null)
            {
                Require(button!=null && Shown(button) && button.enabledInHierarchy,"unavailable "+label);
                var visit=activeVisit;
                int version=session.OrderVersion,count=session.PendingOrders.Count;
                using(var ev=NavigationSubmitEvent.GetPooled())
                {
                    ev.target=button;
                    button.SendEvent(ev);
                }
                await Layout();
                int expected=kind==null?0:1;
                Require(session.OrderVersion==version+expected && session.PendingOrders.Count==count+expected &&
                    session.Clock.Next.Index==0 && speed==0,"unexpected command count or time change after "+label);
                if(kind==null)return null;
                Require(activeVisit==visit && visit.orders==session.OrderVersion && !busy,"unexpected report reload after "+label);
                var cmd=session.PendingOrders.Last();
                Require((string)cmd["kind"]==kind && (string)cmd["nation"]==nation,"wrong order for "+label);
                return (JObject)cmd["args"];
            }

            var construction=await Task.Run(()=>session.Inspect("construction-queue"));
            Require(construction["construction"]?["states"]==null && construction["construction"]?["returns"]==null,
                "queue unexpectedly built planner details");
            Render("construction",construction);
            await Layout();
            await Submit(Find("Returns"),"Returns");
            Require(!busy && !NeedsReport() && Find("Fetch estimates")!=null && Find("All projects")==null &&
                !Copy("Loading investment estimates…"),"Returns ran before explicit request");
            await Submit(Find("Fetch estimates"),"Fetch estimates");
            Require(!busy,"Fetching estimates blocked navigation");
            for(int i=0;i<3000 && Copy("Loading investment estimates…");i++)await Task.Yield();
            await Layout();
            Require(!busy && !NeedsReport() && !Copy("Loading investment estimates…") && Find("All projects")!=null && Find("Fetch estimates")==null,"Returns did not load");
            var chosen=activeVisit.content.Query<Button>().ToList().FirstOrDefault(b=>Shown(b) &&
                b.text?.StartsWith("Chosen · ",StringComparison.Ordinal)==true);
            Require(chosen!=null,"missing chosen projects filter");
            await Submit(chosen,"chosen projects");
            Require(chosen.text!="Chosen · 0" || Copy("No matching projects"),"missing empty chosen list");
            await Submit(Find("+75% goods"),"ceiling goods");
            await Submit(Find("Owner return"),"owner return");
            Require(Find("Owner return ↓")!=null,"missing return sort indicator");
            await Submit(Find("National Queue"),"National Queue");
            await Submit(Find("Returns"),"Returns again");
            Require(!busy && Find("Owner return ↓")!=null && Find("Fetch estimates")==null,"lost fetched estimates or sorting");
            await Submit(Find("All projects"),"all projects");
            UnityEngine.Debug.Log("Industry orders: checked Returns filters and sorting");

            var research=await Task.Run(()=>session.Inspect("research"));
            Render("research",research);
            await Layout();
            var r=research["research"];
            bool methods=(bool)r["methods"];
            string Auto(bool on)=> "Auto-upgrade methods: "+(on?"On":"Off");
            var automatic=await Submit(Find(Auto(methods)),"automatic methods","setAutoMethods");
            Require((bool)automatic["on"]!=methods,"automatic method direction");
            Require(Find(Auto(!methods))!=null,"automatic method switch label");
            Require(Copy("Automatic method change submitted."),"automatic method submission notice");
            var queue=r["queue"].Values<string>().ToList();
            async Task Select(string id)
            {
                string branch=(string)setup.Tables.Find("techs",id)["branch"];
                await Submit(page.Q<Button>("branch-"+branch),branch);
                await Submit(page.Q<Button>("technology-"+id),id);
            }
            async Task Change(string label)
            {
                var args=await Submit(Find(label),label,"researchQueue");
                Require(args["ids"].Values<string>().SequenceEqual(queue) &&
                    Copy("New research queue submitted for weekly settlement."),"queue after "+label);
            }
            int limit=(int)r["limit"];
            if(queue.Count==limit)
            {
                await Select(queue.Last());
                queue.RemoveAt(queue.Count-1);
                await Change("Remove from queue");
            }
            var tech=r["techs"].First(t=>(bool)t["open"] && !(bool)t["known"] && !queue.Contains((string)t["id"]));
            string selected=(string)tech["id"];
            await Select(selected);
            string add=$"Add to research queue ({queue.Count}/{limit})";
            queue.Add(selected);
            await Change(add);
            queue.Remove(selected);
            queue.Insert(0,selected);
            await Change("Study next");
            queue.RemoveAt(0);
            await Change("Remove from queue");
            Require(Find(add)?.enabledInHierarchy==true,"queue slot did not reopen");
            Require(!Copy("Licence"),"unexpected licence controls");
            var check=(await Task.Run(()=>session.Inspect("research")))["research"];
            Require((bool)check["methods"]!=methods && check["queue"].Values<string>().SequenceEqual(queue),"pending research report");
            UnityEngine.Debug.Log("Industry orders: checked queue and automatic methods");

            var buildings=await Task.Run(()=>session.Inspect("buildings"));
            bool Flag(JObject b,string key)=>b[key]?.Type switch
            {
                JTokenType.Boolean=>(bool)b[key],JTokenType.Integer=>(int)b[key]!=0,
                JTokenType.String=>!string.IsNullOrEmpty((string)b[key]),_=>false
            };
            var sites=buildings["buildings"].OfType<JObject>().Where(b=>!Flag(b,"plot") &&
                (string)b["type"]!="plots" && (b["into"]?.Type is null or JTokenType.Null)).ToList();
            async Task<JObject> Site(JObject b)
            {
                string id=(string)b["id"];
                var report=await Task.Run(()=>session.Inspect("ui/site|"+id));
                var record=(JObject)report["record"];
                ShowSite(buildings,id,record);
                await Layout();
                return record;
            }
            async Task<JObject> Order(JObject b,string label,string kind)
            {
                var args=await Submit(Find(label),label,kind);
                Require((string)args["building"]==(string)b["id"] &&
                    Copy("Order submitted. Check the next settlement for results."),"site feedback for "+label);
                UnityEngine.Debug.Log("Industry orders: "+label+" "+b["id"]);
                return args;
            }
            var sale=sites.Where(b=>b["sale"] is JObject).OrderBy(b=>(bool)b["sale"]["blocked"] || (bool)b["sale"]["forced"]).FirstOrDefault();
            if(sale!=null)
            {
                await Site(sale);
                var offer=sale["sale"];
                bool listed=(bool)offer["on"];
                string label=listed?"Withdraw from sale":"Privatise";
                bool allowed=!(bool)offer["blocked"] && !(bool)offer["forced"];
                Require(Find(label)?.enabledInHierarchy==allowed,"sale eligibility");
                if(allowed)
                {
                    var args=await Order(sale,label,"nudge");
                    Require((string)args["kind"]=="privatize" && (bool)args["on"]!=listed,"sale direction");
                }
            }
            var privateSite=sites.First(b=>(int?)b["nat"]?["levels"]>0);
            await Site(privateSite);
            if((string)privateSite["nat"]["code"]=="law")
                Require(Find("Nationalise")==null && Copy("Market Economy forbids nationalisation"),"nationalisation restriction");
            else
            {
                var args=await Order(privateSite,"Nationalise","nationalize");
                Require((bool)args["paid"] && (int)args["levels"]==(int)privateSite["nat"]["levels"],"nationalisation terms");
            }
            bool reduced=false,disabled=false;
            foreach(var b in sites.Where(b=>((int?)b["ownerType"]==4 || (bool?)setup.Tables.Find("buildings",(string)b["type"])?["public"]==true)
                && (string)b["type"] is not ("school" or "trade_centre")).GroupBy(b=>(double?)b["levels"]>=2).Select(g=>g.First()))
            {
                var record=await Site(b);
                if((bool?)record["levels"]?["canChange"]!=true)continue;
                bool allowed=(double?)b["levels"]>=2 && !Flag(b,"bankHeld");
                Require(Find("Downsize")?.enabledInHierarchy==allowed,"downsize eligibility "+b["id"]);
                if(allowed){await Order(b,"Downsize","downsize");reduced=true;}
                else disabled=true;
            }
            Require(reduced || disabled,"no government levels checked");
            UnityEngine.Debug.Log($"Industry orders: downsize ordered={reduced} disabled={disabled}");
            foreach(var b in sites.Where(b=>!Flag(b,"bankHeld")).GroupBy(b=>(string)b["type"]).Select(g=>g.First()))
            {
                var record=await Site(b);
                var data=record["methods"];
                if(data is not JObject || (bool?)data["canSwitch"]!=true || data["switching"] is JObject)continue;
                var card=data["groups"].SelectMany(g=>g["cards"]).FirstOrDefault(c=>(bool?)c["open"]==true &&
                    (bool?)c["current"]!=true && (bool?)c["switchTo"]!=true);
                if(card==null)continue;
                await Submit(Find("Compare methods"),"compare methods");
                var args=await Order(b,"Switch","set_method");
                Require((string)args["method"]==((string)card["send"]??(string)card["id"]),"wrong method");
                return;
            }
            throw new InvalidDataException("No switchable opening method");
        }
    }
}
