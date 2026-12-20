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
        // Run from -ledgerLayoutCheck on a fresh Aurelith opening. Only navigation
        // and view controls are exercised. No orders, time controls or save actions.
        async Task CheckInteractions()
        {
            var folder=Environment.GetEnvironmentVariable("LEDGER_UI_INTERACTION_DIR");
            if(!string.IsNullOrWhiteSpace(folder))Directory.CreateDirectory(folder);
            var failures=new List<string>();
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
                await Evidence(name);
                Debug.Log("Interaction checked "+name);
                passed++;
            }
            ScrollView Body()=>page.Query<ScrollView>().ToList().First(x=>x!=outline && !outline.Contains(x));
            string Copy()=>string.Join("\n",Body().Query<TextElement>().ToList()
                .Where(x=>!string.IsNullOrWhiteSpace(x.text)).Select(x=>x.text));
            Button Named(string label)=>page.Query<Button>().ToList().FirstOrDefault(x=>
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
                await Hit(target);
                using(var ev=NavigationSubmitEvent.GetPooled())
                {
                    ev.target=target;
                    target.SendEvent(ev);
                }
                await Layout();
            }
            async Task Destination(string route)
            {
                float deadline=Time.realtimeSinceStartup+15;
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
            }
            async Task Tab(string label)
            {
                current=openPanel+"-"+label.ToLowerInvariant().Replace(' ','-');
                string before=Copy();
                await Activate(Named(label));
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

            await Sequence("market",async ()=>{
                await Switch("Market","markets");
                await Tab("Food");
                await Tab("Unfilled");
                await Tab("Goods");
                current="market-grain";
                var row=Body().Query<VisualElement>().ToList().First(x=>
                    x.tooltip?.StartsWith("Grain · ")==true && x.tooltip.Contains("Select for details"));
                var picked=await Hit(row);
                using(var click=ClickEvent.GetPooled())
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
                current="market-to-trade";
                await Switch("Market","markets");
                current="market-to-trade";
                await Activate(Named("Trade"));
                await Destination("trade");
                foreach(var tab in new[]{"Charts","Routes","Orders","Railways","Trade desk","Tariffs"})await Tab(tab);
            });
            await Sequence("population",async ()=>{
                await Switch("Population","population");
                await Tab("Charts");
                await Tab("States");
                await Tab("Food Security");
                await Tab("Overview");
                current="population-census";
                await Activate(Named("Census Data"));
                Require(Copy().Contains("Your states"),"Missing state list");
                await Pass(current);
            });
            await Sequence("budget",async ()=>{
                await Switch("Budget","budget");
                current="budget-locked";
                Require(Body().Query<Button>().ToList().Any(x=>!x.enabledInHierarchy && x.tooltip=="Locked"),
                    "Missing disabled tax level");
                await Pass(current);
                foreach(var tab in new[]{"States","Assets","Capital","Overview"})await Tab(tab);
            });
            await Sequence("politics",async ()=>{
                await Switch("Politics","laws");
                foreach(var tab in new[]{"Government","Laws","Institutions","Interest Groups","Movements","Overview"})await Tab(tab);
            });
            await Sequence("technology",async ()=>{
                await Switch("Technology","research");
                foreach(var tab in new[]{"Transport and money","Society","Production"})await Tab(tab);
            });
            await Sequence("buildings",async ()=>{
                await Switch("Buildings","buildings");
                current="building-filters";
                var fold=Body().Query<Button>().ToList().First(x=>x.text?.Contains("Filters")==true);
                string expanded=fold.text;
                await Activate(fold);
                Require(fold.text!=expanded,"Filters did not collapse");
                await Pass(current);
                await Activate(fold);
                Require(fold.text==expanded,"Filters did not reopen");
                current="building-empty";
                var search=Body().Q<TextField>();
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
                await Activate(Named("Building Registry"));
                await Destination("registry");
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
            });
            Desk();
            Debug.Log($"Interaction checks {passed} passed, {failures.Count} failed");
            if(failures.Count>0)throw new InvalidDataException(string.Join("\n",failures));
        }
    }
}
