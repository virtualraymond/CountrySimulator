using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        // Exercise the real disclosure and legend on a settled report without
        // changing orders or starting a second campaign.
        async Task CheckOutputSelection()
        {
            async Task Click(VisualElement target)
            {
                for(int frame=0;frame<4;frame++)await Task.Yield();
                var centre=target.worldBound.center;
                var picked=target.panel.Pick(centre);
                if(picked==null || (picked!=target&&!target.Contains(picked)))
                    throw new InvalidDataException("Unreachable "+target.name);
                using var click=ClickEvent.GetPooled(new Event {
                    type=EventType.MouseUp,button=0,clickCount=1,mousePosition=centre
                });
                click.target=picked;
                picked.SendEvent(click);
                await Task.Yield();
            }
            var summary=page.Q("market-summary");
            var output=page.Q("market-output")??throw new InvalidDataException("No settled output");
            var panel=summary.GetFirstAncestorOfType<ScrollView>();
            void AssertOutput(bool expanded)
            {
                if(output.style.display.value!=(expanded?DisplayStyle.Flex:DisplayStyle.None) ||
                    (panel.userData as MarketSelection)?.output!=expanded)
                    throw new InvalidDataException("Output disclosure and saved visit disagree with expected state");
            }
            AssertOutput(false);
            if(output.childCount!=0)throw new InvalidDataException("Collapsed output was built before opening");
            await Click(summary);
            AssertOutput(true);
            await Click(summary);
            AssertOutput(false);
            await Click(summary);
            AssertOutput(true);
            var entry=output.Query<VisualElement>().ToList().First(e=>e.name?.StartsWith("market-output-")==true);
            string good=entry.name.Substring("market-output-".Length);
            var location=page.Q<DropdownField>("market-location");
            string place=location.value;
            var search=page.Q<TextField>("market-search");
            async Task SelectEntry(VisualElement row)
            {
                string expected=row.tooltip;
                await Click(row);
                AssertOutput(true);
                string displayed=search.value;
                if(string.IsNullOrWhiteSpace(displayed) || !expected.StartsWith(displayed+" · ",StringComparison.Ordinal) ||
                    location.value!=place || page.Q<Label>("market-expand-"+good)?.tooltip!="Collapse "+displayed)
                    throw new InvalidDataException("Output selection lost the market or good");
            }
            await SelectEntry(entry);
            var clear=panel.Query<Button>().ToList().Single(b=>b.text?.EndsWith("Clear filters")==true);
            for(int frame=0;frame<4;frame++)await Task.Yield();
            ClickControl(clear,page.panel.Pick(clear.worldBound.center));
            for(int frame=0;frame<4;frame++)await Task.Yield();
            AssertOutput(true);
            if(search.value!="" || location.index!=0 ||
                panel.Query<Label>().ToList().Count(l=>l.name?.StartsWith("market-expand-")==true)<2)
                throw new InvalidDataException("Clearing output selection did not restore the national goods list");
            // Leave the selected row open for the capture and the caller's Back check.
            await SelectEntry(output.Q("market-output-"+good)??throw new InvalidDataException("Cleared legend lost "+good));
            Debug.Log("Market output selected "+good+" in "+place);
        }

        // Run from -ledgerLayoutCheck on a fresh Aurelith opening. Only navigation
        // and view controls are exercised. No orders, time controls or save actions.
        async Task CheckDirectoryButtons()
        {
            if(Environment.GetEnvironmentVariable("LEDGER_UI_STATIC")!="1"||speed!=0||session.Clock.Next.Index!=0)
                throw new InvalidOperationException("Expected a disposable paused campaign");
            // Never read or change the player's saved pins in this exercise.
            testPins=new Newtonsoft.Json.Linq.JArray();
            try{
                Render("buildings",await Task.Run(()=>session.Inspect("buildings")));
                var directory=activeVisit.content as ScrollView;
                string type="farm";
                Button ActionFor(string name)=>page.Q("directory-row-"+type)?.Q<Button>("directory-"+name)
                    ??throw new InvalidOperationException("Missing "+type+" "+name);
                async Task Click(Button button){
                    var report=activeVisit.content as ScrollView;
                    report.ScrollTo(button);
                    for(int i=0;i<5;i++)await Task.Yield();
                    ClickControl(button,page.panel.Pick(button.worldBound.center));
                    float end=Time.realtimeSinceStartup+45;
                    do{
                        for(int i=0;i<5;i++)await Task.Yield();
                        if(Time.realtimeSinceStartup>end)throw new TimeoutException("Refresh "+button.name);
                    }while(busy||activeVisit.orders!=session.OrderVersion);
                    Debug.Log("Directory click "+button.name+" "+button.tooltip);
                }
                for(int i=0;i<6;i++)await Task.Yield();
                var sort=directory.Q<Button>("directory-sort-building-type")
                    ??throw new InvalidOperationException("Missing Building Type sort control");
                await Click(sort);
                string first=directory.Query<VisualElement>().ToList().First(x=>x.name?.StartsWith("directory-row-")==true).name;
                await Click(sort);
                if(first==directory.Query<VisualElement>().ToList().First(x=>x.name?.StartsWith("directory-row-")==true).name)
                    throw new InvalidOperationException("Category order did not reverse");
                await Click(ActionFor("pin"));
                if(testPins.Count!=1||!ActionFor("pin").ClassListContains("current-seal"))throw new InvalidOperationException("Pin missing");
                await Click(ActionFor("pin"));
                if(testPins.Count!=0)throw new InvalidOperationException("Pin not removed");
                await Click(ActionFor("location"));
                await WaitForForecast();
                if(openPanel!="planner")throw new InvalidOperationException("Missing construction forecast");
                Previous();
                for(int i=0;i<6;i++)await Task.Yield();
                var saleButtons=page.Query<Button>("directory-sale").ToList();
                foreach(bool locked in new[]{true,false}){
                    var sale=saleButtons.FirstOrDefault(b=>(b.resolvedStyle.opacity<.8f)==locked);
                    if(sale==null)continue;
                    var row=sale.parent;
                    while(row!=null&&row.name?.StartsWith("directory-row-")!=true)row=row.parent;
                    type=row.name.Substring("directory-row-".Length);
                    int prior=session.OrderVersion;
                    await Click(sale);
                    if(locked){
                        if(session.OrderVersion!=prior||page.Q("notice-"+type)==null)throw new InvalidOperationException("No sale explanation");
                    }else if(session.OrderVersion==prior||page.Q("pending-"+type)==null)throw new InvalidOperationException("Sale not acknowledged");
                    saleButtons=page.Query<Button>("directory-sale").ToList();
                }
                type="farm";
                bool active=ActionFor("subsidy").ClassListContains("current-seal");
                for(int i=0;i<2;i++){
                    int prior=session.OrderVersion;
                    await Click(ActionFor("subsidy"));
                    if(session.OrderVersion!=prior+1||ActionFor("subsidy").ClassListContains("current-seal")==active||
                        page.Q("pending-"+type)==null)throw new InvalidOperationException("Subsidy toggle lost after refresh");
                    active=!active;
                }
                // A preceding planner review can already have queued the same type.
                // The directory shows all pending levels, while this click must add exactly one.
                bool IsBuild(Newtonsoft.Json.Linq.JObject order)=>(string)order?["kind"]=="state_build" &&
                    (string)order["nation"]==nation && (string)order["args"]?["type"]==type;
                double priorLevels=session.PendingOrders.Where(IsBuild).Sum(o=>(double?)o["args"]["size"]??1);
                int start=session.OrderVersion;
                await Click(ActionFor("add"));
                var added=session.PendingOrders.LastOrDefault();
                if(session.OrderVersion!=start+1 || session.Clock.Next.Index!=0 || !IsBuild(added) ||
                    (double?)added["args"]["size"]!=1 || string.IsNullOrEmpty((string)added["args"]["state"]))
                    throw new InvalidOperationException($"Expected one paused {type} order after {priorLevels} pending levels");
                double expected=priorLevels+1;
                string acknowledgement=$"+{expected:0.##} {(expected==1?"level":"levels")} nationwide";
                string receipt=page.Q<Label>("pending-"+type)?.text;
                if(receipt?.Contains(acknowledgement)!=true)
                    throw new InvalidOperationException($"Expected {type} receipt '{acknowledgement}', saw '{receipt}'");
                Debug.Log("Directory actions passed while paused");
            }finally{testPins=null;}
        }

        static void ClickControl(Button target,VisualElement hit)
        {
            if(hit==null||hit!=target&&!target.Contains(hit))
                throw new InvalidDataException("Blocked control "+target.name+" "+target.text);
            var mouse=new Event{type=EventType.MouseDown,button=0,mousePosition=target.worldBound.center,clickCount=1};
            using(var down=PointerDownEvent.GetPooled(mouse)){down.target=hit;hit.SendEvent(down);}
            mouse.type=EventType.MouseUp;
            using(var up=PointerUpEvent.GetPooled(mouse)){up.target=hit;hit.SendEvent(up);}
        }

        async void CheckButtonFeedback()
        {
            void Require(bool ok,string message)
            {
                if(!ok)throw new InvalidDataException("Button feedback: "+message);
            }
            try
            {
                int clicks=0;
                var probe=Control(page,"Press probe",()=>clicks++);
                probe.style.position=Position.Absolute;
                probe.style.left=probe.style.top=100;
                void TraceMove(PointerMoveEvent e)
                {
                    Debug.Log($"Press probe move via {e.currentTarget.GetType().Name} id={e.pointerId} buttons={e.pressedButtons} position={e.position} local={probe.WorldToLocal(e.position)}");
                }
                try
                {
                    for(int frame=0;frame<4;frame++)await Task.Yield();
                    var bounds=probe.worldBound;
                    Require(bounds.width>0 && bounds.height>0 && page.panel.Pick(bounds.center)==probe,"Probe unreachable");
                    bool Lit()=>pressFeedback.face==probe && pressFeedback.inside;
                    async Task Released()
                    {
                        double deadline=Time.realtimeSinceStartupAsDouble+2;
                        while(pressFeedback.face!=null && Time.realtimeSinceStartupAsDouble<deadline)
                            await Task.Yield();
                        Require(pressFeedback.face==null && bounds==probe.worldBound,"Stuck or moved on release");
                    }
                    int pointer=-1;
                    page.RegisterCallback<PointerMoveEvent>(TraceMove,TrickleDown.TrickleDown);
                    probe.RegisterCallback<PointerMoveEvent>(TraceMove,TrickleDown.TrickleDown);
                    Vector2 point=bounds.center;
                    Event Mouse(EventType type)=>new Event{type=type,button=0,clickCount=1,mousePosition=point};
                    void Down(bool enabled=true)
                    {
                        point=bounds.center;
                        using var down=PointerDownEvent.GetPooled(Mouse(EventType.MouseDown));
                        pointer=down.pointerId;
                        down.target=probe;
                        probe.SendEvent(down);
                        Require(Lit()==enabled,enabled?"Missing immediate press":"Disabled button lit");
                    }
                    void Move(Vector2 destination)
                    {
                        point=destination;
                        using var move=PointerMoveEvent.GetPooled(Mouse(EventType.MouseDrag));
                        Debug.Log($"Press probe drag id={pointer}/{move.pointerId} captured={probe.HasPointerCapture(pointer)} bounds={bounds} requested={point} pooled={move.position}");
                        Require(move.pointerId==pointer && (Vector2)move.position==point,"Incorrect drag event");
                        move.target=probe;
                        probe.SendEvent(move);
                    }
                    void Up()
                    {
                        using var up=PointerUpEvent.GetPooled(Mouse(EventType.MouseUp));
                        up.target=probe;
                        probe.SendEvent(up);
                    }
                    Down();
                    await Task.Delay(150);
                    Require(Lit() && clicks==0 && bounds==probe.worldBound,"Hold moved or activated");
                    Move(bounds.max+Vector2.one*12);
                    Require(!Lit(),"Drag out");
                    Move(bounds.center);
                    Require(Lit(),"Drag back");
                    Up();
                    Require(clicks==1,"Held click count");
                    await Released();
                    double tapStart=Time.realtimeSinceStartupAsDouble;
                    Down();
                    Up();
                    // A stalled frame can consume the full 85 ms pulse during dispatch.
                    if(Time.realtimeSinceStartupAsDouble-tapStart<.085)
                        Require(Lit(),"Quick tap vanished on release");
                    else Debug.Log("Press probe tap exceeded the pulse window");
                    Require(clicks==2,"Quick click count");
                    await Released();
                    Down();
                    Move(bounds.max+Vector2.one*12);
                    Up();
                    Require(!Lit() && clicks==2,"Outside release activated");
                    probe.SetEnabled(false);
                    Down(false);
                    Up();
                    Require(pressFeedback.face==null && clicks==2,"Disabled button activated");
                    probe.SetEnabled(true);
                    Down();
                    using(var cancel=PointerCancelEvent.GetPooled(Mouse(EventType.MouseUp)))
                    {
                        Require(cancel.pointerId==pointer,"Wrong cancel pointer");
                        cancel.target=probe;
                        probe.SendEvent(cancel);
                    }
                    Require(pressFeedback.face==null && clicks==2,"Pointer cancellation failed");
                    Up();
                    Require(clicks==2,"Release after cancel activated");
                    probe.Focus();
                    using(var held=KeyDownEvent.GetPooled((char)0,KeyCode.Return,EventModifiers.None))
                    {
                        held.target=probe;
                        probe.SendEvent(held);
                    }
                    Require(Lit(),"Missing press before blur");
                    probe.Blur();
                    Require(pressFeedback.face==null && clicks==2,"Blur failed to cancel");
                    probe.Focus();
                    foreach(var key in new[]{KeyCode.Return,KeyCode.Space})
                    {
                        using(var down=KeyDownEvent.GetPooled((char)0,key,EventModifiers.None))
                        {
                            down.target=probe;
                            probe.SendEvent(down);
                        }
                        Require(Lit(),"Missing "+key);
                        using(var up=KeyUpEvent.GetPooled((char)0,key,EventModifiers.None))
                        {
                            up.target=probe;
                            probe.SendEvent(up);
                        }
                        await Released();
                    }
                    Require(clicks==2,"Raw keys duplicated submit");
                    using(var submit=NavigationSubmitEvent.GetPooled())
                    {
                        submit.target=probe;
                        probe.SendEvent(submit);
                    }
                    Require(clicks==3,"Submit count");
                    await Released();
                    Down();
                    probe.RemoveFromHierarchy();
                    Require(pressFeedback.face==null && clicks==3,"Detach failed to cancel");
                    Debug.Log("Button feedback passed");
                }
                finally
                {
                    page.UnregisterCallback<PointerMoveEvent>(TraceMove,TrickleDown.TrickleDown);
                    if(probe.parent!=null)probe.RemoveFromHierarchy();
                }
                Application.Quit(0);
            }
            catch(Exception error)
            {
                Debug.LogException(error);
                Application.Quit(1);
            }
        }

        // Isolated Earth layout runner. Only Budget navigation can activate.
        async Task CheckEarthPress()
        {
            void Require(bool ok,string stage)
            {
                if(!ok)throw new InvalidDataException("Earth button feedback: "+stage);
            }
            Require(setup.Map=="earth1836" && speed==0 && openPanel=="desk","Expected paused Earth desk");
            int orders=session.OrderVersion;
            var day=session.DisplayDay;
            bool dry=Environment.GetEnvironmentVariable("LEDGER_PRESS_DRY")=="1";
            string folder=Environment.GetEnvironmentVariable("LEDGER_ATLAS_CAPTURE");
            if(!dry)Directory.CreateDirectory(folder);
            async Task Layout()
            {
                for(int i=0;i<6;i++)await Task.Yield();
            }
            async Task Frame(string name)
            {
                if(dry)await Layout();
                else await CaptureInterface(Path.Combine(folder,name+".png"));
                Require(speed==0 && session.OrderVersion==orders && session.DisplayDay.Equals(day),name+" changed campaign");
                Debug.Log("Earth button feedback "+name+" active="+pressFeedback.face?.tooltip+" inside="+pressFeedback.inside);
            }
            await Layout();
            VisualElement target=page.Query<Button>().ToList().FirstOrDefault(b=>b.tooltip=="Budget");
            Require(target!=null && target.enabledInHierarchy,"Budget sidebar missing");
            var bounds=target.worldBound;
            var hit=page.panel.Pick(bounds.center);
            Require(hit!=null && (target==hit || target.Contains(hit)),"Budget sidebar blocked");
            bool Lit()=>pressFeedback.face==target && pressFeedback.inside;
            Event Mouse(EventType type,Vector2 point)=>new Event{type=type,button=0,clickCount=1,mousePosition=point};
            void Send(EventBase e)
            {
                e.target=target;
                target.SendEvent(e);
            }
            void Move(Vector2 point,bool drag)
            {
                using var move=PointerMoveEvent.GetPooled(Mouse(drag?EventType.MouseDrag:EventType.MouseMove,point));
                Send(move);
            }
            void Down()
            {
                using var down=PointerDownEvent.GetPooled(Mouse(EventType.MouseDown,target.worldBound.center));
                Send(down);
            }
            void Up()
            {
                using var up=PointerUpEvent.GetPooled(Mouse(EventType.MouseUp,target.worldBound.center));
                Send(up);
            }
            void Cancel()
            {
                using var cancel=PointerCancelEvent.GetPooled(Mouse(EventType.MouseUp,target.worldBound.center));
                Send(cancel);
                Require(pressFeedback.face==null,"Cancel left a pressed face");
            }
            async Task Reveal(VisualElement control,string name)
            {
                Require(control!=null && control.enabledInHierarchy,"Missing "+name);
                target=control;
                for(var parent=target.parent;parent!=null;parent=parent.parent)
                    if(parent is ScrollView view && view.contentContainer.Contains(target))view.ScrollTo(target);
                await Layout();
                var picked=page.panel.Pick(target.worldBound.center);
                Require(picked!=null && (target==picked || target.Contains(picked)),$"Blocked {name} at {target.worldBound} by {picked?.GetType().Name} {picked?.name} {picked?.worldBound}");
            }
            async Task Hold(VisualElement control,string name)
            {
                await Reveal(control,name);
                var original=target.worldBound;
                await Frame(name+"-rest");
                Down();
                Require(Lit(),name+" down");
                await Frame(name+"-held");
                Require(Lit() && original==target.worldBound,name+" moved or lost press");
                Cancel();
                await Frame(name+"-cancel");
            }
            void LeaveRail()
            {
                // Navigation can replace the rail under the stationary synthetic pointer.
                // Move into the report and let the rail dismiss its own hover captions.
                var point=page.worldBound.center;
                using var move=PointerMoveEvent.GetPooled(Mouse(EventType.MouseMove,point));
                var picked=page.panel.Pick(point)??page;
                move.target=picked;
                picked.SendEvent(move);
                if(page.Q("rail-captions")!=null && page.Q("campaign-rail") is VisualElement rail)
                {
                    using var leave=PointerLeaveEvent.GetPooled();
                    leave.target=rail;
                    rail.SendEvent(leave);
                }
                Require(page.Q("rail-captions")==null,"Rail captions obscure Budget");
            }
            async Task OpenBudget()
            {
                double deadline=Time.realtimeSinceStartupAsDouble+120;
                while(openPanel!="budget" || busy || activeVisit?.content==null)
                {
                    Require(Time.realtimeSinceStartupAsDouble<deadline,"Opening Budget");
                    await Task.Yield();
                }
                await Layout();
                LeaveRail();
            }
            if(Environment.GetEnvironmentVariable("LEDGER_UI_ROUTE")=="press-controls")
            {
                var help=actions.Query<VisualElement>().ToList().FirstOrDefault(e=>e.tooltip=="Keys and help (H)");
                await Hold(help,"01-help-icon");
                Require(page.Q("campaign-help")==null,"Help opened on cancel");
                CampaignHelp();
                var shade=page.Q("campaign-help");
                await Hold(shade.Query<Button>().ToList().FirstOrDefault(b=>b.tooltip=="Close"),"02-dialog-close");
                Require(shade.panel!=null,"Close activated on cancel");
                shade.RemoveFromHierarchy();
                var mapButton=page.Q<Button>("world-map");
                await Hold(mapButton,"03-map-tools");
                bool previous=toolsVisible;
                Down();
                var outside=target.worldBound.min-Vector2.one*8;
                Move(outside,true);
                using(var up=PointerUpEvent.GetPooled(Mouse(EventType.MouseUp,outside)))Send(up);
                Require(pressFeedback.face==null && toolsVisible==previous,"Outside release activated");
                await Frame("04-map-release-outside");
                target.Focus();
                using(var key=KeyDownEvent.GetPooled((char)0,KeyCode.Return,EventModifiers.None))Send(key);
                Require(Lit(),"Focus press");
                await Frame("05-map-key");
                target.Blur();
                Require(pressFeedback.face==null && toolsVisible==previous,"Blur left press");
                await Frame("06-map-blur");
                ShowMapTools(true);
                var selector=page.Q<DropdownField>("atlas-state");
                int selection=selector.index;
                await Hold(selector,"07-state-selector");
                // DropdownField opens a panel-level menu on pointer down. Cancelling
                // the press on the field alone does not dismiss that separate menu.
                VisualElement Popup()=>page.panel.visualTree.Q(className:"unity-base-dropdown");
                if(Popup() is VisualElement menu)
                {
                    var focus=page.panel.focusController.focusedElement as VisualElement;
                    target=focus!=null && menu.Contains(focus)?focus:menu.Q<ScrollView>()?.contentContainer??menu;
                    using(var cancel=NavigationCancelEvent.GetPooled())Send(cancel);
                    await Layout();
                    if(Popup()!=null)
                    {
                        // Use an outside click on the menu backdrop only.
                        target=Popup();
                        var corner=target.worldBound.min+Vector2.one*2;
                        Require(page.panel.Pick(corner)==target,"No safe menu backdrop");
                        using(var down=PointerDownEvent.GetPooled(Mouse(EventType.MouseDown,corner)))Send(down);
                        await Layout();
                    }
                }
                Require(Popup()==null && selector.index==selection,"State selector did not dismiss unchanged");
                ShowMapTools(false);
                await Layout();
                await Reveal(actions.Query<Button>().ToList().FirstOrDefault(b=>b.tooltip=="Budget"),"Budget");
                Down();
                Up();
                await OpenBudget();
                var report=activeVisit.content;
                await Hold(report.Query<Button>().ToList().FirstOrDefault(b=>b.text=="Take control" || b.text=="Hand it over"),"08-treasury-action");
                // Expand details only. Never submit an exact rate or spending change.
                Button Stepper()=>report.Query<Button>().ToList().FirstOrDefault(b=>b.enabledInHierarchy &&
                    (b.text=="−" || b.text=="+") && b.parent.Q<DoubleField>()!=null);
                foreach(var label in report.Query<Label>().ToList().Where(l=>l.text?.StartsWith("›  ")==true))
                {
                    if(Stepper()!=null)break;
                    var title=label.parent;
                    if(title?.panel==null || !title.ClassListContains(PrimaryClickClass))continue;
                    await Reveal(title,"Budget details");
                    using(var click=ClickEvent.GetPooled(Mouse(EventType.MouseUp,title.worldBound.center)))Send(click);
                    await Layout();
                }
                await Hold(Stepper(),"09-budget-stepper");
                Debug.Log("Earth controls feedback passed dry="+dry);
                return;
            }
            await Frame("01-sidebar-rest");
            Move(bounds.center,false);
            await Frame("02-sidebar-hover");
            Down();
            Require(Lit(),"Sidebar down");
            await Frame("03-sidebar-down");
            await Frame("04-sidebar-held");
            Require(Lit() && target.worldBound==bounds && openPanel=="desk","Hold moved or opened report");
            Move(bounds.max+Vector2.one*12,true);
            Require(!Lit(),"Drag out");
            await Frame("05-sidebar-out");
            Move(bounds.center,true);
            Require(Lit(),"Drag back");
            await Frame("06-sidebar-back");
            Cancel();
            await Frame("07-sidebar-cancel");
            Require(openPanel=="desk","Cancel opened report");
            target.Focus();
            await Frame("08-sidebar-focus");
            using(var key=KeyDownEvent.GetPooled((char)0,KeyCode.Return,EventModifiers.None))Send(key);
            Require(Lit(),"Enter down");
            await Frame("09-sidebar-enter");
            using(var key=KeyUpEvent.GetPooled((char)0,KeyCode.Return,EventModifiers.None))Send(key);
            await Task.Delay(100);
            await Layout();
            Require(pressFeedback.face==null && openPanel=="desk","Enter release");
            await Frame("10-sidebar-released");
            Down();
            Require(Lit(),"Quick tap down");
            Up();
            // Record the real post-tap frame. A fast report replacement can detach the rail.
            LeaveRail();
            await Frame("11-budget-tap");
            await OpenBudget();
            var buttons=page.Query<Button>().ToList();
            target=buttons.FirstOrDefault(b=>b.text=="Overview" && b.worldBound.width>0);
            Require(target!=null && lastBudgetTab==0,"Budget Overview missing");
            await Frame("12-overview-selected");
            Down();
            Require(Lit(),"Selected tab down");
            await Frame("13-overview-down");
            Cancel();
            Require(lastBudgetTab==0,"Cancel changed tab");
            await Frame("14-overview-cancel");
            target=activeVisit.content.Query<Button>().ToList().FirstOrDefault(b=>!b.enabledInHierarchy && b.worldBound.width>0);
            Require(target!=null,"Disabled budget control missing");
            for(var parent=target.parent;parent!=null;parent=parent.parent)
                if(parent is ScrollView view && view.contentContainer.Contains(target))view.ScrollTo(target);
            await Layout();
            Require(page.worldBound.Contains(target.worldBound.center),"Disabled control outside page");
            Down();
            Require(pressFeedback.face==null,"Disabled button lit");
            await Frame("15-budget-disabled");
            Up();
            await Frame("16-budget-rest");
            Debug.Log("Earth button feedback passed dry="+dry);
        }

        async Task CheckInteractions()
        {
            bool mouseInput=Environment.GetEnvironmentVariable("LEDGER_UI_CLICKS")=="1";
            var folder=Environment.GetEnvironmentVariable("LEDGER_UI_INTERACTION_DIR");
            if(!string.IsNullOrWhiteSpace(folder))Directory.CreateDirectory(folder);
            var failures=new List<string>();
            var visitsByName=new Dictionary<string,int>();
            int passed=0;
            string current="";
            var week=session.Clock.Next.Week;
            var initialPending=pending;
            async Task Layout()
            {
                for(int frame=0;frame<4;frame++)await Task.Yield();
            }
            void Require(bool ok,string message)
            {
                if(!ok)throw new InvalidDataException(current+" · "+message);
            }
            async Task Evidence(string name)
            {
                if(!string.IsNullOrWhiteSpace(folder))
                    await CaptureInterface(Path.Combine(folder,name+".png"));
            }
            async Task Pass(string name)
            {
                Require(week==session.Clock.Next.Week && pending==initialPending,"Unexpected campaign change");
                visitsByName.TryGetValue(name,out var prior);
                visitsByName[name]=prior+1;
                if(prior>0)name+="-"+(prior+1);
                await Evidence(name);
                Debug.Log("Interaction checked "+name);
                passed++;
            }
            ScrollView Body()=>page.Query<ScrollView>().ToList().First(x=>x!=outline && !outline.Contains(x));
            string Copy()=>string.Join("\n",Body().Query<TextElement>().ToList()
                .Where(x=>!string.IsNullOrWhiteSpace(x.text)).Select(x=>x.text));
            Button Named(string label)=>Body().Query<Button>().ToList().FirstOrDefault(x=>
                x.text?.Trim()==label || (string.IsNullOrWhiteSpace(x.text) &&
                x.Query<Label>().ToList().Any(child=>child.text?.Trim()==label)));
            Button Tip(string label)=>page.Query<Button>().ToList().FirstOrDefault(x=>x.tooltip==label);
            async Task<VisualElement> Hit(VisualElement target)
            {
                Require(target!=null,"Control absent");
                Require(target.enabledInHierarchy,"Disabled control");
                for(var parent=target.parent;parent!=null;parent=parent.parent)
                    if(parent is ScrollView view && view.contentContainer.Contains(target))
                    {
                        view.ScrollTo(target);
                        await Layout();
                    }
                var bounds=target.worldBound;
                Require(bounds.width>0 && bounds.height>0 && target.visible,"Invisible control");
                var picked=target.panel.Pick(bounds.center);
                Require(picked!=null && (picked==target || target.Contains(picked)),
                    $"Blocked control at {bounds.center}, hit {picked?.GetType().Name} {picked?.name}");
                return picked;
            }
            async Task Activate(Button target)
            {
                var hit=await Hit(target);
                if(mouseInput)ClickControl(target,hit);
                else using(var ev=NavigationSubmitEvent.GetPooled())
                {
                    ev.target=target;
                    target.SendEvent(ev);
                }
                await Layout();
            }
            async Task Destination(string route)
            {
                float deadline=Time.realtimeSinceStartup+(setup.Map=="earth1836"?240:15);
                while(openPanel!=route && Time.realtimeSinceStartup<deadline)await Task.Yield();
                Require(openPanel==route,"Expected "+route+", found "+openPanel);
                await Layout();
                Require(Copy().Length>0,"Empty panel");
                await Pass(current);
            }
            async Task Switch(string label,string route)
            {
                current="open-"+route;
                await Activate(Tip(label));
                await Destination(route);
                Require(page.Q("national-overview")==null,"Sidebar opened a summary instead of the report");
            }
            async Task CheckSummary(string route)
            {
                await Activate(page.Q<Button>("national-summary"));
                float until = Time.realtimeSinceStartup + 60;
                while (page.Q("national-overview") == null && Time.realtimeSinceStartup < until) await Task.Yield();
                await Layout();
                var overview = page.Q("national-overview");
                Require(overview != null && openPanel == route, "Missing overview");
                string target = route == "budget" ? "expense-1" : route == "population" ? "census-middle" : "branch-S";
                await Activate(overview.Q<Button>(target));
                Require(overview.Q<Button>(target).ClassListContains("chosen"), "Selection did not update");
                if (Environment.GetEnvironmentVariable("LEDGER_CHECK_OVERVIEWS") == "1")
                {
                    // Force a fresh read of the same week without advancing campaign time.
                    activeVisit.week--;
                    ReloadReport();
                    until = Time.realtimeSinceStartup + 60;
                    while (overview.panel != null && Time.realtimeSinceStartup < until) await Task.Yield();
                    await Layout();
                    Require(overview.panel == null, "Overview did not refresh");
                    overview = page.Q("national-overview");
                    Require(overview.Q<Button>(target).ClassListContains("chosen"), "Refresh lost selection");
                }
                await Pass("overview-" + route);
                await Activate(overview.Q<Button>("overview-details"));
                until = Time.realtimeSinceStartup + 60;
                while (overview.panel != null && Time.realtimeSinceStartup < until) await Task.Yield();
                Require(overview.panel == null, "Detailed report did not open");
                await Destination(route);
            }
            async Task Tab(string label)
            {
                current=openPanel+"-"+label.ToLowerInvariant().Replace(' ','-');
                string before=Copy();
                await Activate(openPanel=="markets" && label=="Goods"?Body().Q<Button>("market-goods-tab"):Named(label));
                Require(Copy()!=before,"Panel text unchanged after "+label);
                await Pass(current);
            }
            async Task Sequence(string name,Func<Task> run)
            {
                current=name;
                try
                {
                    Desk();
                    await Layout();
                    await run();
                }
                catch(Exception error)
                {
                    failures.Add(current+" "+error.Message);
                    Debug.LogWarning("Interaction failure "+current+" "+error);
                    await Evidence("failed-"+current);
                }
            }

            async Task Press(KeyCode key,VisualElement target=null)
            {
                using(var down=KeyDownEvent.GetPooled((char)0,key,EventModifiers.None))
                {
                    down.target=target??page;
                    (target??page).SendEvent(down);
                }
                using(var up=KeyUpEvent.GetPooled((char)0,key,EventModifiers.None))
                {
                    up.target=page;
                    page.SendEvent(up);
                }
                await Layout();
            }
            async Task OpenQueue(string side,bool refresh)
            {
                current="queue-"+side+(refresh?"-refresh":"");
                Desk();
                await Layout();
                var row=outline.Children().Single(x=>x.tooltip?.StartsWith(side+" construction ·")==true);
                var picked=await Hit(row);
                var mouse=new Event {type=EventType.MouseDown,button=0,clickCount=1,mousePosition=row.worldBound.center};
                using(var down=PointerDownEvent.GetPooled(mouse))
                {
                    down.target=picked;
                    picked.SendEvent(down);
                }
                if(refresh)RedrawOutline();
                await Layout();
                var release=page.panel.Pick(mouse.mousePosition);
                mouse.type=EventType.MouseUp;
                using(var up=PointerUpEvent.GetPooled(mouse))
                {
                    up.target=release;
                    release.SendEvent(up);
                }
                await Destination("construction");
                Require(Copy().Contains("National Queue") && Copy().Contains("Construction Sector"),"Missing queue");
            }
            if(Environment.GetEnvironmentVariable("LEDGER_CHECK_QUEUE")=="1")
            {
                foreach(var side in new[]{"Government","Private"})
                    foreach(bool refresh in new[]{false,true})await OpenQueue(side,refresh);
                current="queue-controls";
                await Activate(Tip("Spending · Weekly purchases, treasury and reserve"));
                var spending=Body().Query<Label>().ToList().First(x=>x.text?.StartsWith("Weekly spending ·")==true);
                Require(spending.worldBound.height>0,"Spending did not expand");
                await Activate(Tip("Spending · Weekly purchases, treasury and reserve"));
                await Activate(Body().Q<Button>("queue-filters"));
                await Activate(Named("Private"));
                await Activate(Named("Government"));
                await Activate(Named("All projects"));
                await Pass("queue-filters");
                await Activate(Body().Q<Button>("queue-filters"));
                Body().scrollOffset=Vector2.zero;
                await Layout();
                await Pass("queue-all");
                await Activate(Named("Returns"));
                await Activate(Named("National Queue"));
                await Activate(Named("Order construction"));
                await Destination("planner");
                Require(page.Q("plans")!=null,"Missing construction picker");
                return;
            }
            if (Environment.GetEnvironmentVariable("LEDGER_CHECK_OVERVIEWS") == "1")
            {
                foreach (var item in new[] { ("Budget","budget"), ("Population","population"), ("Technology","research") })
                {
                    Desk();
                    await Layout();
                    await Switch(item.Item1, item.Item2);
                    var original = Body();
                    if (item.Item2 == "budget")
                    {
                        Require(original.Query<Button>().ToList().Any(x => x.tooltip?.StartsWith("Requires ") == true && !x.enabledInHierarchy), "Locked tax settings missing");
                        await Tab("States");
                        await Tab("Overview");
                    }
                    else if (item.Item2 == "population")
                    {
                        await Tab("Charts");
                        await Tab("Overview");
                        Require(Named("Census Data") != null, "Census controls missing");
                    }
                    else
                    {
                        await Tab("Society");
                        await Tab("Production");
                    }
                    await CheckSummary(item.Item2);
                    Previous();
                    await Layout();
                    Require(page.Q("national-overview") != null, "Back lost the overview");
                }
                Debug.Log("Direct reports and optional summaries passed");
                return;
            }
            await Sequence("keyboard",async ()=>{
                await Switch("Market","markets");
                var market=Body();
                current="help";
                await Press(KeyCode.H);
                Require(page.Q("campaign-help")!=null,"No keyboard help");
                await Pass(current);
                await Press(KeyCode.Escape);
                Require(page.Q("campaign-help")==null && Body()==market,"Help lost report");
                current="keyboard-state";
                await Press(KeyCode.RightBracket);
                await Destination("state");
                var selected=keyboardState;
                current="state-build";
                await Tab("Buildings");
                var stateSort=Body().Q<DropdownField>("state-building-sort");
                stateSort.index=2;
                activeVisit.week--;
                ReloadReport();
                while(busy)await Task.Yield();
                await Layout();
                Require(Body().Q<DropdownField>("state-building-sort")?.index==2,"Settlement reset the Buildings tab or sort");
                var choices=Body().Query<Button>().ToList().Where(b=>b.name?.StartsWith("state-build-")==true).ToList();
                Require(setup.Tables.Rows("buildings").Where(row=>(bool?)row["retired"]!=true).All(row=>choices.Any(b=>b.name=="state-build-"+row["id"])),"Missing state building cards");
                Require(choices.Any(b=>!b.enabledSelf) && choices.All(b=>b.text=="Build" && (b.enabledSelf || !string.IsNullOrEmpty(b.parent.tooltip))),"Missing construction reason");
                var choice=choices.First(b=>b.enabledSelf);
                await Activate(choice);
                await Destination("planner");
                await WaitForForecast();
                Require(activeVisit.content.userData is ConstructionVisit visit && "state-build-"+visit.type==choice.name,"Wrong building selected");
                visits[visits.Count-1].week--;
                await Press(KeyCode.Escape);
                await Destination("state");
                Require(Body().Q<DropdownField>("state-building-sort")?.index==2,"Back after refresh lost the selected building sort");
                current="keyboard-previous";
                await Press(KeyCode.LeftBracket);
                float until=Time.realtimeSinceStartup+60;
                while(busy && Time.realtimeSinceStartup<until)await Task.Yield();
                Require(openPanel=="state" && keyboardState!=selected,"State did not change");
                await Pass(current);
                await Press(KeyCode.Escape);
                Require(openPanel=="state" && keyboardState==selected,"Escape skipped previous state");
                await Press(KeyCode.Escape);
                Require(openPanel=="markets" && Body()==market,"Escape skipped Market");
                await Activate(Tip("Back"));
                Require(openPanel=="desk","Back did not reach map");
                await Press(KeyCode.Escape);
                Require(openPanel=="desk","Escape left map");
                await Switch("Budget","budget");
                var budget=Body();
                Go("menu");
                await Layout();
                Require(page.Query<Button>().ToList().Any(b=>b.text=="New game" && b.tooltip.Contains("unsaved")),"New game must explain progress loss");
                await Activate(Tip("Back"));
                Require(Body()==budget,"Menu lost Budget");
                await Press(KeyCode.Escape);
                Require(openPanel=="desk","Menu left stale history");
            });
            await Sequence("market",async ()=>{
                await Switch("Market","markets");
                await Tab("Food");
                await Tab("Unfilled");
                await Tab("Goods");
                current="market-grain";
                var picked=await Hit(Body().Q<Label>("market-expand-grain"));
                using(var click=ClickEvent.GetPooled(new Event {
                    type=EventType.MouseUp,button=0,clickCount=1,mousePosition=picked.worldBound.center
                }))
                {
                    click.target=picked;
                    picked.SendEvent(click);
                }
                await Layout();
                Require(Copy().Contains("Trade orders"),"Missing grain details");
                await Pass(current);
                current="grain-detail";
                await Activate(Named("Open"));
                await Destination("good");
                Require(Copy().Contains("Grain"),"Wrong good");
                current="grain-back";
                await Activate(Tip("Back"));
                await Destination("markets");
            });
            await Sequence("trade",async ()=>{
                await Switch("Market","markets");
                current="market-to-trade";
                await Activate(Named("Trade"));
                await Destination("trade");
                await CheckTradeOverview(Activate,label=>Named(label),Pass);
                await Tab("Charts");
                current="trade-chart-pairs";
                var charts=Body().Query<VisualElement>().ToList().Where(x=>x.name?.StartsWith("trade-chart-")==true).ToList();
                Require(charts.Count==6,"Expected three pairs of trade charts");
                for(int i=0;i<charts.Count;i+=2){
                    var left=charts[i].worldBound;
                    var right=charts[i+1].worldBound;
                    Require(left.width>0&&left.xMax<=right.xMin&&Mathf.Abs(left.yMin-right.yMin)<1,"Trade charts overlap or stack");
                }
                await Pass(current);
                foreach(var tab in new[]{"Routes","Orders","Railways","Trade desk","Tariffs"})await Tab(tab);
            });
            await Sequence("population",async ()=>{
                await Switch("Population","population");
                await Tab("Charts");
                var jobs=Body().Q("population-byProfession");
                var places=Body().Q("population-byState");
                Require(jobs!=null&&places!=null&&jobs.worldBound.xMax<=places.worldBound.xMin+1 &&
                    Mathf.Abs(jobs.worldBound.yMin-places.worldBound.yMin)<1,"Population charts overlap or stack");
                await Tab("States");
                await Tab("Overview");
                var overview=Body();
                string overviewText=Copy();
                current="population-census";
                await Activate(Named("Census Data"));
                await Destination("census");
                var directory=Body().Q("census-directory");
                Require(directory!=null&&directory.visible&&directory.worldBound.width>0&&directory.worldBound.height>0,
                    "Census directory is not visible");
                Require(directory.Q<TextField>("census-search")!=null&&directory.Q<ListView>("census-table")!=null,
                    "Census search or table missing");
                current="population-census-back";
                Back();
                await Layout();
                Require(openPanel=="population"&&Body()==overview&&Copy()==overviewText,"Back lost the Population overview");
                await Pass(current);
                await Tab("States");
                Require(Copy().Contains("Your states"),"Missing state list");
            });
            await Sequence("budget",async ()=>{
                await Switch("Budget","budget");
                // A capture batch can leave the same campaign on its Capital tab.
                if(lastBudgetTab!=0)await Tab("Overview");
                current="budget-locked";
                var locked=Body().Query<Button>().ToList().Where(x=>x.tooltip?.StartsWith("Requires ")==true && x.Q<Image>()!=null).ToList();
                Require(locked.Count>=5 && locked.All(x=>!x.enabledInHierarchy),"Locked tax presets absent or actionable");
                Body().ScrollTo(locked.First());
                await Layout();
                await Pass(current);
                foreach(var tab in new[]{"States","Assets","Capital","Overview"})await Tab(tab);
            });
            await Sequence("politics",async ()=>{
                await Switch("Politics","laws");
                await Tab("Government");
                await Tab("Laws");
                var cards=Body().Query<VisualElement>().ToList().Where(x=>ContextKey(x)?.StartsWith("lawstep:")==true)
                    .Select(ContextKey).ToArray();
                Require(cards.Length>0,"Missing law cards");
                foreach(var key in cards)
                {
                    current="law-"+key.Split(':').Last();
                    var card=Body().Query<VisualElement>().ToList().Single(x=>ContextKey(x)==key);
                    var picked=await Hit(card);
                    using(var click=ClickEvent.GetPooled(new Event {
                        type=EventType.MouseUp,button=0,clickCount=1,mousePosition=card.worldBound.center
                    }))
                    {
                        click.target=picked;
                        picked.SendEvent(click);
                    }
                    await Layout();
                    Require(Tip("Back")!=null && Body().Q("law-options")!=null &&
                        Body().Query<VisualElement>().ToList().Any(x=>ContextKey(x)==key),"Wrong law detail");
                    await Pass(current);
                    await Activate(Tip("Back"));
                    Require(Body().Q("law-options")==null && Body().Q("laws-search")!=null,"Law grid did not return");
                }
                foreach(var tab in new[]{"Institutions","Overview","Interest Groups","Overview","All movements","Overview"})await Tab(tab);
                if(Body().Q<Button>("overview-law-franchise") is Button franchise){
                    current="politics-overview-law";
                    await Activate(franchise);
                    Require(Tip("Back")!=null&&Body().Q("law-options")!=null,"Missing franchise alternatives");
                    await Pass(current);
                }
            });
            await Sequence("technology",async ()=>{
                await Switch("Technology","research");
                foreach(var tab in new[]{"Transport and money","Society","Production"})
                {
                    await Tab(tab);
                    current="technology-spacing-"+tab;
                    var tree=Body().Q<ScrollView>("technology-tree");
                    var canvas=tree.Q("technology-canvas");
                    var nodes=canvas.Query<Button>().ToList().Where(b=>b.name.StartsWith("technology-")).ToList();
                    Require(nodes.Count>0,"No technologies");
                    foreach(var card in nodes){
                        var rect=card.layout;
                        Require(rect.xMin>=0&&rect.xMax<=canvas.layout.width&&rect.yMin>=0&&rect.yMax<=canvas.layout.height,
                            "Card outside canvas "+card.name);
                        foreach(var other in nodes){
                            if(card==other)continue;
                            var next=other.layout;
                            Require(Mathf.Abs(rect.center.x-next.center.x)>=rect.width+38 ||
                                Mathf.Abs(rect.center.y-next.center.y)>=rect.height+78,"Crowded cards "+card.name+" and "+other.name);
                        }
                    }
                    Require(tree.horizontalScroller.highValue<=1,"Branch does not fit horizontally");
                    var last=nodes.OrderByDescending(b=>b.layout.y).First();
                    tree.ScrollTo(last);
                    await Layout();
                    Require(tree.contentViewport.worldBound.Contains(last.worldBound.center),"Last era unreachable");
                    tree.scrollOffset=Vector2.zero;
                    await Layout();
                    await Pass(current);
                }
                current="technology-queue";
                var toggle=Body().Q<Button>("technology-inspector-toggle");
                var inspector=Body().Q<ScrollView>("technology-inspector");
                if(inspector.resolvedStyle.display==DisplayStyle.None)await Activate(toggle);
                Require(inspector.resolvedStyle.display==DisplayStyle.Flex&&Copy().Contains("Research Queue"),"Queue missing");
                await Activate(toggle);
                Require(inspector.resolvedStyle.display==DisplayStyle.None,"Graph did not expand");
                await Pass(current);
                current="technology-density";
                var density=Body().Q<Button>("technology-density");
                Require(density.text=="Large cards","Campaign should start with compact technology cards");
                var compactCanvas=Body().Q("technology-canvas");
                float originalHeight=compactCanvas.layout.height;
                var compactNodes=compactCanvas.Query<Button>().ToList();
                Require(compactNodes.Count>0 && compactNodes.All(b=>b.layout.height>=40),"Technology target too small");
                await Activate(density);
                Require(density.text=="Compact tree","Large technology view did not offer compact mode");
                float largeHeight=Body().Q("technology-canvas").layout.height;
                // The graph scales its row pitch only. The top inset and last card are fixed.
                float expectedLarge=32+74+(originalHeight-32-42)*1.21f/.72f;
                Require(largeHeight>originalHeight && Mathf.Abs(largeHeight-expectedLarge)<2,"Large technology row pitch incorrect");
                await Activate(density);
                float restoredHeight=Body().Q("technology-canvas").layout.height;
                float expectedCompact=32+42+(largeHeight-32-74)*.72f/1.21f;
                Require(density.text=="Large cards" && Mathf.Abs(restoredHeight-expectedCompact)<2 &&
                    Mathf.Abs(restoredHeight-originalHeight)<1,"Compact tree did not restore");
                await Pass(current);
                current="technology-search";
                var search=Body().Q<TextField>("technology-search");
                var graph=Body().Q("technology-canvas");
                search.value="zz-no-tech";
                await Layout();
                Require(Copy().Contains("No matches in this branch."),"Missing empty search result");
                search.value="P-49";
                await Layout();
                Require(Body().Q("technology-canvas")==graph,"Search replaced the tree");
                var target=Body().Q<Button>("technology-P-49");
                Require(Body().Q<ScrollView>("technology-tree").contentViewport.worldBound.Contains(target.worldBound.center),
                    "Search did not reveal the final era");
                await Activate(target);
                Require(inspector.resolvedStyle.display==DisplayStyle.Flex&&Copy().Contains("P-49  ·  Production"),
                    "Technology selection lost");
                await Pass(current);
            });
            await Sequence("dock-construction",async ()=>{
                await Activate(page.Q<Button>("dock-construction"));
                await Destination("planner");
                Require(page.Q("plans")!=null,"Dock did not open the construction picker");
                await Press(KeyCode.Escape);
                Require(openPanel=="desk","Escape did not close the dock construction picker");
            });
            await Sequence("buildings",async ()=>{
                await Switch("Buildings","buildings");
                current="directory-build";
                await Activate(page.Q<Button>("directory-build"));
                await Destination("planner");
                var option=Body().Query<Button>().ToList().First(b=>b.name?.StartsWith("choose-building-")==true);
                await Activate(option);
                Require(Body().userData is ConstructionVisit pick&&pick.type!=null,"Building choice did not select a type");
                await Pass(current);
                await Press(KeyCode.Escape);
                await Destination("buildings");
                current="building-filters";
                var fold=Body().Q<Button>("directory-filter-toggle");
                var filters=Body().Q("directory-filters");
                Require(fold!=null && filters!=null,"Missing Buildings filter controls");
                if(filters.resolvedStyle.display==DisplayStyle.None)await Activate(fold);
                await Activate(fold);
                Require(filters.resolvedStyle.display==DisplayStyle.None,"Filters did not collapse");
                await Pass(current);
                await Activate(fold);
                Require(filters.resolvedStyle.display!=DisplayStyle.None,"Filters did not reopen");
                current="building-empty";
                var search=Body().Q<TextField>("directory-search");
                Require(search!=null,"Missing Buildings search");
                var editor=(TextElement)search.textEdition;
                float clipTop=editor.worldBound.yMin,clipBottom=editor.worldBound.yMax;
                for(var host=editor.parent;host!=null && host!=search;host=host.parent)
                {
                    clipTop=Mathf.Max(clipTop,host.worldBound.yMin);
                    clipBottom=Mathf.Min(clipBottom,host.worldBound.yMax);
                }
                Require(clipBottom-clipTop>=16,"Buildings search editor clipped");
                await Hit(search);
                search.value="zz-no-such-site";
                await Layout();
                Require(Copy().Contains("No sites match"),"Empty result missing");
                await Pass(current);
                search.value="";
                await Layout();
                Require(!Copy().Contains("No sites match"),"Search did not clear");
                current="building-scroll";
                var body=Body();
                Require(body.verticalScroller.highValue>0,"No scroll range");
                body.scrollOffset=new Vector2(0,body.verticalScroller.highValue);
                await Layout();
                Require(body.scrollOffset.y>0 && Mathf.Abs(body.scrollOffset.y-body.verticalScroller.highValue)<2,
                    "Cannot reach end of directory");
                await Pass(current);
                current="building-registry";
                await Activate(page.Query<Button>().ToList().First(x=>x.text=="Building Registry"));
                await Destination("registry");
                await Press(KeyCode.Escape);
                Require(Body()==body,"Registry lost directory");
                search.Focus();
                await Press(KeyCode.Escape,search);
                Require(openPanel=="desk","Search swallowed Escape");
            });
            await Sequence("gazette",async ()=>{
                await Switch("Gazette","gazette");
                await Tab("Causes");
                Require(Copy().Contains("A quiet year"),"Missing empty crisis section");
                await Tab("News");
                Require(!Copy().Contains("A quiet year"),"Causes remained visible");
            });
            await Sequence("log",async ()=>{
                await Switch("Log","log");
                Require(Copy().Contains("Ledger log"),"Missing Log header");
                foreach(var title in new[]{"Notes","Yours only","Everything"})
                {
                    current="log-"+title.ToLowerInvariant().Replace(' ','-');
                    var chip=Named(title);
                    await Activate(chip);
                    float deadline=Time.realtimeSinceStartup+(setup.Map=="earth1836"?240:15);
                    while((chip.panel!=null || page.Q<Button>()==null) && Time.realtimeSinceStartup<deadline)await Task.Yield();
                    await Layout();
                    Require(chip.panel==null && Named(title)?.style.borderTopWidth.value>=1.5f,"Filter did not select");
                    await Pass(current);
                }
            });
            await Sequence("workforce",async ()=>{
                await Switch("Workforce","workforce");
                await Tab("Peasant pool");
                await Tab("Professions");
                current="workforce-state";
                var picker=Body().Query<VisualElement>().ToList().First(x=>x.tooltip?.StartsWith("Wage, living standard")==true);
                string before=Copy();
                await Activate(picker.Query<Button>().ToList()[1]);
                Require(Copy()!=before,"State did not change the local wage report");
                await Pass(current);
                current="workforce-laws";
                await Activate(Named("Laws that move these numbers"));
                await Destination("laws");
            });
            Func<string,Task> Route(string group)=>route=>{
                current=group+"-"+route;
                return Destination(route);
            };
            await Sequence("hud",()=>CheckHudInteractions(Activate,Pass,Route("hud")));
            await Sequence("economics",()=>CheckEconomicInteractions(Activate,Pass,Route("economics")));
            await Sequence("industry",()=>CheckIndustryInteractions(Activate,Pass,Route("industry")));
            await Sequence("reports",()=>CheckReportInteractions(Activate,Pass,Route("reports")));
            await Sequence("alerts",async ()=>{
                current="alerts-active";
                Go("alerts");
                await Destination("alerts");
                await Tab("Recent news");
                await Tab("Active alerts");
                current="alerts-log";
                await Activate(Named("Log"));
                await Destination("log");
            });
            await Sequence("events",async ()=>{
                current="events-opening";
                Go("events");
                await Destination("events");
                Require(Copy().Contains("No decisions need your attention."),"Unexpected pending choice");
                current="events-close";
                await Activate(Named("Back"));
                Require(openPanel=="desk","Events did not return to the campaign");
                await Pass(current);
            });
            await Sequence("radicals",async ()=>{
                await Switch("Radicals and Loyalists","radicals");
                foreach(var tab in new[]{"Professions","Interest Groups","States","History","Overview"})
                    await Tab(tab);
            });
            await Sequence("front",async ()=>{
                Button ActionButton(string label)=>page.Query<Button>().ToList().FirstOrDefault(b=>b.text==label);
                FrontPage();
                await Layout();
                current="settings-open";
                await Activate(ActionButton("Settings"));
                Require(page.Q("welcome-settings")!=null,"Settings did not open");
                await Pass(current);
                current="settings-close";
                await Activate(ActionButton("Close"));
                Require(page.Q("welcome-settings")==null,"Settings did not close");
                await Pass(current);
                current="setup-open";
                await Activate(ActionButton("New game"));
                Require(ActionButton("Start in 1836")!=null,"Missing setup controls");
                await Pass(current);
                current="setup-back";
                await Activate(ActionButton("Back"));
                Require(ActionButton("New game")!=null,"Missing title screen");
                await Pass(current);
                current="saves-open";
                await Activate(ActionButton("Saves"));
                float until=Time.realtimeSinceStartup+20;
                while(page.Q("save-list-ready")==null && Time.realtimeSinceStartup<until)await Task.Yield();
                await Layout();
                Require(ActionButton("Export current")!=null,"Active campaign not shown");
                await Pass(current);
                current="saves-sort";
                await Activate(ActionButton("Slot"));
                await Activate(ActionButton("Slot ▲"));
                var first=page.Query<Label>().ToList().First(x=>x.text.StartsWith("Slot ")||x.text.StartsWith("Autosave "));
                Require(first.text.StartsWith("Autosave "),"Save list did not reverse");
                await Pass(current);
                await Press(KeyCode.Escape);
                Require(ActionButton("New game")!=null,"Escape skipped title from Saves");
            });
            await Sequence("rail-zoom",async ()=>{
                int original=sizeStep;
                try
                {
                    foreach(int step in new[]{8,10,16})
                    {
                        // Exercise the real layout without changing the saved preference.
                        sizeStep=step;
                        ResizeWelcome();
                        await Layout();
                        current="rail-"+step*10;
                        var rail=Tip("Budget").parent;
                        foreach(var item in RailItems)
                        {
                            var button=rail.Children().OfType<Button>().Single(x=>x.tooltip==item.title);
                            await Hit(button);
                            Require(button.worldBound.yMin>=rail.worldBound.yMin-1 &&
                                button.worldBound.yMax<=rail.worldBound.yMax+1,"Rail clipped "+item.title);
                        }
                        await Pass(current);
                    }
                }
                finally
                {
                    sizeStep=original;
                    ResizeWelcome();
                    await Layout();
                }
            });
            await Sequence("tooltip",async ()=>{
                current="budget-tooltip";
                var target=Tip("Budget");
                var picked=await Hit(target);
                using(var move=PointerMoveEvent.GetPooled())
                {
                    move.target=picked;
                    picked.SendEvent(move);
                }
                await Layout();
                Require(page.Query<Label>().ToList().Any(x=>x.text=="Budget" && x.visible &&
                    x.pickingMode==PickingMode.Ignore && x.worldBound.width>0),"Missing budget hint");
                await Pass(current);
                current="tooltip-anchor-removed";
                var transient=new VisualElement{tooltip="Temporary state entry"};
                actions.Add(transient);
                using(var move=PointerMoveEvent.GetPooled())
                {
                    move.target=transient;
                    transient.SendEvent(move);
                }
                await Layout();
                var hint=page.Q("native-hint");
                Require(hint?.Q<Label>()?.text==transient.tooltip,"Transient hint did not open");
                transient.RemoveFromHierarchy();
                await Layout();
                Require(hint.panel==null,"Hint outlived its state entry");
                await Pass(current);
            });
            Desk();
            Debug.Log($"Interaction checks {passed} passed, {failures.Count} failed");
            if(failures.Count>0)throw new InvalidDataException(string.Join("\n",failures));
        }
    }
}
