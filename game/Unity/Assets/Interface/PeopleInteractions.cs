using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        async Task CheckPeopleInteractions()
        {
            if(Environment.GetEnvironmentVariable("LEDGER_UI_STATIC")!="1" || speed!=0 || session.Clock.Next.Index!=0)
                throw new InvalidOperationException("Expected a disposable paused campaign");
            var orders=session.OrderVersion;
            var originalPending=pending;
            VisualElement Body()=>activeVisit.content;
            Button Named(string text)=>Body().Query<Button>().ToList().FirstOrDefault(b=>b.text==text)
                ??throw new InvalidDataException(openPanel+" missing "+text);
            void Expect(string text){
                if(!Body().Query<Label>().ToList().Any(l=>l.text?.Contains(text)==true))
                    throw new InvalidDataException(openPanel+" missing "+text);
            }
            async Task Ready(string route){
                float deadline=Time.realtimeSinceStartup+240;
                do{
                    for(int i=0;i<5;i++)await Task.Yield();
                    if(Time.realtimeSinceStartup>deadline)throw new TimeoutException("Expected "+route+" from "+openPanel);
                }while(busy||openPanel!=route);
                if(session.OrderVersion!=orders||session.Clock.Next.Index!=0||pending!=originalPending)
                    throw new InvalidDataException("Campaign changed while reading "+route);
            }
            async Task Click(Button button,string route){
                for(var parent=button.parent;parent!=null;parent=parent.parent)
                    if(parent is ScrollView scroll && scroll.contentContainer.Contains(button)){
                        scroll.ScrollTo(button);
                        for(int i=0;i<5;i++)await Task.Yield();
                    }
                ClickControl(button,page.panel.Pick(button.worldBound.center));
                await Ready(route);
            }
            DropdownField Picker()=>Body().Q<DropdownField>("workforce-state")
                ??throw new InvalidDataException("Missing workforce state selector");
            Button PickerStep(string tip)=>Picker().parent.Query<Button>().ToList().FirstOrDefault(b=>b.tooltip==tip)
                ??throw new InvalidDataException("Missing wage selector control "+tip);
            bool Selected(string name)=>Named(name).style.borderTopWidth.value==1.5f;

            Go("population");
            await Ready("population");
            // Earth starts with household books. Expand the card to reveal its profession rows.
            const string lower="Lower strata · ";
            var card=Body().Query<VisualElement>().ToList().FirstOrDefault(e=>
                e.tooltip?.StartsWith(lower,StringComparison.Ordinal)==true && e.focusable)
                ??throw new InvalidDataException("Missing Lower Strata card");
            string profession=card.tooltip.Substring(lower.Length).Split(',', '\n')[0];
            var hit=page.panel.Pick(card.worldBound.center);
            if(hit==null || hit!=card&&!card.Contains(hit))
                throw new InvalidDataException("Lower Strata card obstructed");
            using(var submit=NavigationSubmitEvent.GetPooled()){
                submit.target=card;
                card.SendEvent(submit);
            }
            await Ready("population");
            await Click(Named(profession),"workforce");
            Expect("By state");
            var picker=Picker();
            int first=picker.index;
            int next=(first+1)%picker.choices.Count;
            await Click(PickerStep("Next state"),"workforce");
            if(Picker().index!=next)throw new InvalidDataException("Next state skipped a location");
            await Click(PickerStep("Previous state"),"workforce");
            if(Picker().index!=first)throw new InvalidDataException("Previous state lost the selection");
            await Click(Named("Peasant pool"),"workforce");
            Expect("who is left on the land");
            await Click(Named("Professions"),"workforce");
            if(Picker().index!=first)throw new InvalidDataException("Tab change lost the wage location");
            string place=Picker().value;
            string id=workforceVisits.GetValue(session,_=>new WorkforceVisit()).State;
            await Click(Named(place),"state");
            Expect("Food needs met");
            if(activeVisit.selection!=id)throw new InvalidDataException("Wrong state for "+place);
            await Click(Named("Workforce"),"workforce");
            if(Picker().value!=place)throw new InvalidDataException("Lost wage location returning from "+place);

            Go("desk");
            await Ready("desk");
            Go("events");
            await Ready("events");
            Expect("No decisions need your attention.");
            await Click(Named("Back"),"desk");
            Go("log");
            await Ready("log");
            await Click(Named("Notes"),"log");
            await Click(Named("Yours only"),"log");
            if(!Selected("Notes")||!Selected("Yours only")||Selected("Everything"))
                throw new InvalidDataException("Journal filters did not combine");
            await Click(Named("Everything"),"log");
            if(!Selected("Everything")||!Selected("Yours only")||Selected("Notes"))
                throw new InvalidDataException("Journal category lost national scope");
            await Click(Named("Yours only"),"log");
            if(Selected("Yours only"))throw new InvalidDataException("Journal national scope stayed active");

            Go("gazette");
            await Ready("gazette");
            await Click(Named("Causes"),"gazette");
            Expect("A quiet year");
            await Click(Named("News"),"gazette");
            if(!Selected("News")||Selected("Causes"))throw new InvalidDataException("Gazette did not restore news");
            Debug.Log("People interactions checked for "+place+" including events and journal");
        }
    }
}
