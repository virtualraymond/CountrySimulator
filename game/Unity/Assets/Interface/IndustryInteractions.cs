using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        async Task CheckIndustryInteractions(Func<Button,Task> activate,Func<string,Task> pass,Func<string,Task> destination)
        {
            // Site and Construction retain their hidden tabs. Check only the
            // displayed page, excluding the identically named outliner links.
            ScrollView Body()=>page.Query<ScrollView>().ToList().First(x=>x!=outline && !outline.Contains(x));
            bool Shown(VisualElement node)
            {
                for(var el=node;el!=null;el=el.parent)
                    if(el.resolvedStyle.display==DisplayStyle.None)return false;
                return node.visible;
            }
            string TextOf(VisualElement root)=>string.Join("\n",root.Query<TextElement>().ToList()
                .Where(x=>Shown(x)&&!string.IsNullOrWhiteSpace(x.text)).Select(x=>x.text));
            Button Named(string label)=>Body().Query<Button>().ToList().FirstOrDefault(x=>Shown(x) &&
                (x.text?.Trim()==label || (string.IsNullOrWhiteSpace(x.text)&&x.Query<Label>().ToList().Any(l=>l.text?.Trim()==label))))
                ??throw new InvalidDataException(openPanel+" missing "+label);
            async Task Change(string label)
            {
                string before=TextOf(Body());
                await activate(Named(label));
                if(before==TextOf(Body()))throw new InvalidDataException(openPanel+" unchanged after "+label);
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
            await Change("Table");
            await Change("By type");

            var sites=await Task.Run(()=>session.Inspect("buildings"));
            OpenSite(sites,(string)sites["buildings"].First()["id"]);
            await destination("site");
            foreach(var tab in new[]{"Workforce","Modifiers","History","Information"})await Change(tab);

            Navigate("state");
            await destination("state");
            foreach(var tab in new[]{"Buildings","Population","Local Prices","Information","Overview"})await Change(tab);

            Navigate("good","grain");
            await destination("good");
            foreach(var tab in new[]{"Applications","World Market","Local Prices","Market"})await Change(tab);
        }
    }
}
