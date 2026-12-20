using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        // Opening campaign only. The harness hit-tests each button and checks that
        // the week and pending order feedback remain unchanged at every step.
        async Task CheckEconomicInteractions(Func<Button,Task> activate,
            Func<string,Task> pass,Func<string,Task> destination)
        {
            bool Displayed(VisualElement element)
            {
                for(var p=element;p!=null;p=p.parent)
                    if(p.resolvedStyle.display==DisplayStyle.None)return false;
                return element.visible && element.worldBound.width>0 && element.worldBound.height>0;
            }
            ScrollView Body()=>page.Query<ScrollView>().ToList()
                .First(x=>x!=outline && !outline.Contains(x) && Displayed(x));
            Button Named(VisualElement root,string name)=>root.Query<Button>().ToList().FirstOrDefault(b=>
                Displayed(b) && ((openPanel=="debt" && b.tooltip==name) || b.text?.Trim()==name || b.Query<Label>().ToList().Any(l=>l.text?.Trim()==name)))
                ?? throw new InvalidDataException("Missing "+name+" on "+openPanel);
            // Shipping tabs retain previously visited bodies under display:none.
            // Ignore them, along with the shared HUD and transient tooltip layer.
            string VisibleCopy()=>string.Join("\n",Body().Query<TextElement>().ToList()
                .Where(x=>!string.IsNullOrWhiteSpace(x.text) && Displayed(x)).Select(x=>x.text));
            async Task Tabs(string route,params string[] labels)
            {
                Desk();
                for(int frame=0;frame<4;frame++)await Task.Yield();
                var entry=route=="debt"?Named(outline,"Debt and credit"):
                    page.Query<Button>().ToList().First(b=>b.tooltip==char.ToUpperInvariant(route[0])+route.Substring(1) && Displayed(b));
                await activate(entry);
                await destination(route);
                foreach(string label in labels)
                {
                    string before=VisibleCopy();
                    await activate(Named(Body(),label));
                    string after=VisibleCopy();
                    if(openPanel!=route || string.IsNullOrWhiteSpace(after) || before==after)
                        throw new InvalidDataException(route+" did not switch to "+label);
                    await pass(route+"-"+label.ToLowerInvariant().Replace(' ','-'));
                }
            }
            await Tabs("trade","Charts","Routes","Tariffs","Agreements","Trade");
            await Tabs("diplomacy","Moves","Trade League","Nations");
            await Tabs("freight","Routes","Debug","Bottlenecks");
            await Tabs("overseas","Emigration","Regions");
            await Tabs("debt","Bond holders","Credit and banks","Currency","Assets and repayment");
            Desk();
        }
    }
}
