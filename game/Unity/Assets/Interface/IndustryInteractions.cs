using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        ScrollView IndustryBody()=>page.Query<ScrollView>().ToList().First(x=>x!=outline && !outline.Contains(x));
        bool IndustryShown(VisualElement node)
        {
            for(var el=node;el!=null;el=el.parent)
                if(el.resolvedStyle.display==DisplayStyle.None)return false;
            return node.visible;
        }

        async Task CheckLocalBuildingCards(Func<Button,Task> activate,Func<string,Task> pass,Func<string,Task> destination)
        {
            Navigate("state");
            await destination("state");
            Button Find(Func<Button,bool> match)=>IndustryBody().Query<Button>().ToList()
                .FirstOrDefault(x=>IndustryShown(x)&&match(x))??throw new InvalidDataException("Missing state building control");
            await activate(Find(x=>x.text?.Trim()=="Buildings" || x.Query<Label>().ToList().Any(l=>l.text?.Trim()=="Buildings")));
            Button Urban()=>Find(x=>x.text?.Contains("Urban Buildings   ")==true);
            var fold=Urban();
            var section=fold.parent[fold.parent.IndexOf(fold)+1];
            Button Card()=>section.Query<Button>().ToList().FirstOrDefault(x=>x.enabledInHierarchy &&
                x.pickingMode==PickingMode.Position && !string.IsNullOrEmpty(x.text) && x.tooltip==x.text && IndustryShown(x))
                ??throw new InvalidDataException("No occupied urban building");
            var title=Card();
            await pass("industry-state-buildings");
            await activate(fold);
            if(IndustryShown(section)||IndustryShown(title))throw new InvalidDataException("Urban cards remained visible");
            await pass("industry-state-urban-folded");
            await activate(fold);
            if(Card()!=title)throw new InvalidDataException("Urban card missing after reopening");
            await pass("industry-state-urban-reopened");

            var state=keyboardState;
            await activate(title);
            await destination("site");
            if(string.IsNullOrEmpty(activeVisit?.selection) || !IndustryBody().Query<TextElement>().ToList()
                .Any(x=>IndustryShown(x)&&x.text?.Contains(title.text)==true))
                throw new InvalidDataException("Expected local site for "+title.text);
            await pass("industry-state-card-site");
            Previous();
            await destination("state");
            if(keyboardState!=state || Urban()!=fold || Card()!=title)throw new InvalidDataException("Local buildings were not restored");
            await pass("industry-state-card-return");
        }

        async Task CheckIndustryInteractions(Func<Button,Task> activate,Func<string,Task> pass,Func<string,Task> destination)
        {
            // Site and Construction retain their hidden tabs. Check only the
            // displayed page, excluding the identically named outliner links.
            string TextOf(VisualElement root)=>string.Join("\n",root.Query<TextElement>().ToList()
                .Where(x=>IndustryShown(x)&&!string.IsNullOrWhiteSpace(x.text)).Select(x=>x.text));
            Button Named(string label)=>IndustryBody().Query<Button>().ToList().FirstOrDefault(x=>IndustryShown(x) &&
                (x.text?.Trim()==label || (string.IsNullOrWhiteSpace(x.text)&&x.Query<Label>().ToList().Any(l=>l.text?.Trim()==label))))
                ??throw new InvalidDataException(openPanel+" missing "+label);
            async Task Change(string label)
            {
                string before=TextOf(IndustryBody());
                bool goods=openPanel=="good";
                int depth=visits.Count;
                await activate(Named(label));
                if(goods){
                    string expected=label switch {
                        "Applications"=>"Can be produced by","World overview"=>"World production",
                        "Local Prices"=>"Market Price   £","Market"=>"Best partners for this good",
                        _=>throw new InvalidDataException(label)};
                    double deadline=UnityEngine.Time.realtimeSinceStartupAsDouble+(setup.Map=="earth1836"?240:15);
                    while((busy || nextAction!=null) && UnityEngine.Time.realtimeSinceStartupAsDouble<deadline)await Task.Yield();
                    if(busy || nextAction!=null || activeVisit?.selection!="grain" || visits.Count!=depth ||
                        !TextOf(IndustryBody()).Contains(expected))
                        throw new InvalidDataException("Wrong Grain report or history after "+label);
                }
                if(before==TextOf(IndustryBody()))throw new InvalidDataException(openPanel+" unchanged after "+label);
                await pass("industry-"+openPanel+"-"+label.ToLowerInvariant().Replace(' ','-'));
            }

            Go("construction");
            await destination("construction");
            await Change("Returns");
            await Change("National Queue");
            await activate(Named("Order construction"));
            await destination("planner");
            var dock=page.Q("plans")??throw new InvalidDataException("Construction picker missing");
            string original=TextOf(dock);
            // The second category is distinct from the default opening group.
            var categories=dock.Children().First().Query<Button>().ToList();
            await activate(categories[1]);
            if(TextOf(dock)==original)throw new InvalidDataException("Construction catalog unchanged");
            await pass("industry-planner-category");
            await CheckPlannerControls(activate,pass);

            Navigate("registry");
            await destination("registry");
            async Task RegistryMode(string tooltip,string suffix,string key)
            {
                var control=IndustryBody().Query<Button>().ToList().First(x=>IndustryShown(x)&&x.tooltip==tooltip);
                await activate(control);
                if(!IndustryBody().Query<TextElement>().ToList().Any(x=>IndustryShown(x) &&
                    x.text?.Contains(" of ")==true && x.text.EndsWith(suffix,StringComparison.Ordinal)))
                    throw new InvalidDataException("Wrong Registry pager after "+tooltip);
                await pass(key);
            }
            await RegistryMode("Show individual sites in a table"," sites","industry-registry-table");
            await RegistryMode("Group sites by building type"," building types","industry-registry-by-type");

            var sites=await Task.Run(()=>session.Inspect("buildings"));
            Open("buildings","site:"+(string)sites["buildings"].First()["id"]);
            await destination("site");
            foreach(var tab in new[]{"Workforce","Modifiers","History","Information"})await Change(tab);

            await CheckLocalBuildingCards(activate,pass,destination);
            foreach(var tab in new[]{"Population","Local Prices","Information","Overview"})await Change(tab);

            Navigate("good","grain");
            await destination("good");
            foreach(var tab in new[]{"Applications","World overview","Local Prices","Market"})await Change(tab);
        }
    }
}
