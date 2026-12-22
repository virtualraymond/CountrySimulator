using System;
using System.IO;
using Newtonsoft.Json.Linq;
using System.Linq;
using System.Threading.Tasks;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        // A disposable paused campaign. Inspect the inbox after each real UI submission.
        async Task CheckEconomicOrders()
        {
            void Require(bool ok,string message)
            {
                if(!ok)throw new InvalidDataException(openPanel+" economic orders: "+message);
            }
            Require(Environment.GetEnvironmentVariable("LEDGER_UI_STATIC")=="1" && setup.Map=="earth1836" &&
                nation=="usa" && speed==0 && session.Clock.Next.Index==0,"expected fresh paused USA");
            async Task Layout(){for(int i=0;i<6;i++)await Task.Yield();}
            async Task Show(string route,string selection=null)
            {
                var report=await Task.Run(()=>session.Inspect(PanelSource(route)));
                if(selection!=null)report["selectedState"]=selection;
                Render(route,report);
                await Layout();
                Require(openPanel==route,"expected "+route);
            }
            VisualElement Body()=>activeVisit.content;
            bool Visible(VisualElement item)
            {
                for(var p=item;p!=null;p=p.parent)
                    if(p.resolvedStyle.display==DisplayStyle.None)return false;
                return item.panel!=null && item.visible && item.worldBound.width>0 && item.worldBound.height>0;
            }
            Button Find(string text,VisualElement root=null)=>(root??Body()).Query<Button>().ToList()
                .FirstOrDefault(b=>b.text==text && Visible(b))??throw new InvalidDataException("Missing "+openPanel+" "+text);
            bool Feedback(string text)=>Body().Query<Label>().ToList().Any(x=>x.text?.Contains(text)==true && Visible(x));
            async Task Press(Button button)
            {
                await Layout();
                Require(Visible(button)&&button.enabledInHierarchy,"unavailable "+button.text+" "+button.tooltip);
                if(Environment.GetEnvironmentVariable("LEDGER_UI_CLICKS")=="1")
                {
                    for(var p=button.parent;p!=null;p=p.parent)
                        if(p is ScrollView scroll){scroll.ScrollTo(button);await Layout();}
                    ClickControl(button,page.panel.Pick(button.worldBound.center));
                }
                else
                {
                    using var submit=NavigationSubmitEvent.GetPooled();
                    submit.target=button;
                    button.SendEvent(submit);
                }
                await Layout();
            }
            async Task Order(Button button,string kind,object expected,string feedback)
            {
                var visit=activeVisit;
                int version=session.OrderVersion,count=session.PendingOrders.Count;
                await Press(button);
                Require(speed==0 && session.Clock.Next.Index==0,"clock advanced "+kind);
                Require(activeVisit==visit && !busy && visit.orders==session.OrderVersion,"report invalidated "+kind);
                Require(session.OrderVersion==version+1 && session.PendingOrders.Count==count+1,"order count "+kind);
                var command=session.PendingOrders[count];
                var args=JObject.FromObject(expected);
                args["receiptId"]="desktop-"+((long)command["seq"]).ToString(System.Globalization.CultureInfo.InvariantCulture);
                Require((string)command["nation"]==nation && (string)command["kind"]==kind &&
                    JToken.DeepEquals(command["args"],args),"unexpected "+kind+" "+command);
                Require(Feedback(feedback),"missing feedback "+feedback);
            }

            await Show("budget","overview");
            Require(!Find("Resume All").enabledInHierarchy,"already paused");
            await Order(Find("Pause All"),"set_works_pause",new{paused=true},"Paused · Pending");
            Require(!Find("Pause All").enabledInHierarchy && Find("Resume All").enabledInHierarchy,"pause controls");
            await Order(Find("Resume All"),"set_works_pause",new{paused=false},"Running · Pending");
            Button TaxCoin()=>Body().Query<Button>().ToList().FirstOrDefault(b=>Visible(b) &&
                (b.tooltip?.Contains(" a head a year")==true || b.tooltip?.Contains(" per worker a year")==true));
            if(TaxCoin()==null)
                await Order(Find("Switch on"),"set_tax_on",new{tax="head",on=true},"Orders queued for weekly settlement.");
            var first=TaxCoin()??throw new InvalidDataException("No head or land tax presets");
            bool head=first.tooltip.Contains(" a head ");
            Button[] Presets()=>TaxCoin().parent.Children().OfType<Button>().ToArray();
            int choice=first.enabledInHierarchy?0:1;
            double rate=head?(choice==0?.3:.6):(choice==0?.4:.55);
            await Order(Presets()[choice],"set_tax",new{tax=head?"head":"land",rate},"Orders queued for weekly settlement.");
            Require(!Presets()[choice].enabledInHierarchy && Presets()[choice].tooltip.Contains("Pending"),"tax selection");

            await Show("debt","debt");
            var tools=Body().Q("debt-issue");
            var inputs=tools.Query<DoubleField>().ToList();
            inputs[0].value=1234;
            var term=tools.Q<DropdownField>();
            Require(term.value=="20 years","bond term "+term.value);
            await Order(Find("Issue bonds",tools),"issue_bond",new{face=1234d,kind="20y"},"Submitted · Issue £");
            inputs[1].value=321;
            async Task Repay(double amount)
            {
                int count=session.PendingOrders.Count, version=session.OrderVersion;
                double cash=(double)session.View["treasury"],debt=(double)session.View["debt"];
                double paid=Math.Max(0,Math.Min(amount,Math.Min(cash,debt)));
                await Press(Find("Repay now",Body().Q("debt-issue")));
                var deadline=UnityEngine.Time.realtimeSinceStartupAsDouble+30;
                while((busy || activeVisit.orders!=session.OrderVersion) &&
                    UnityEngine.Time.realtimeSinceStartupAsDouble<deadline)await Task.Yield();
                await Layout();
                Require(!busy && session.PendingOrders.Count==count && session.OrderVersion==version+(paid>0?1:0)
                    && session.Clock.Next.Index==0,"repayment queued, delayed or duplicated");
                Require(Math.Abs((double)session.View["treasury"]-cash+paid)<1e-6 &&
                    Math.Abs((double)session.View["debt"]-debt+paid)<1e-6,"wrong repayment balances");
                var receipt=Body().Q<Label>("repayment-result");
                string result=paid>0?"Repaid £":debt<=0?"No outstanding debt":"no cash";
                Require(receipt!=null && Visible(receipt) && receipt.text.Contains(result),"missing repayment result "+receipt?.text);
            }
            await Repay(321);
            tools=Body().Q("debt-issue");
            inputs=tools.Query<DoubleField>().ToList();
            Require(inputs[0].value==1234 && tools.Q<DropdownField>().value=="20 years" && inputs[1].value==321,"bond inputs changed");

            await Show("marketorders");
            string grain=(string)setup.Tables.Find("goods","grain")["name"]??"grain";
            await Press(Find(grain));
            var send=Find("Submit order");
            var level=send.parent.Query<DropdownField>().ToList().Single(x=>x.choices.Contains("Tariff 1"));
            Require(!send.enabledInHierarchy,"unchanged tariff enabled");
            int step=level.index==4?2:1;
            level.index=step+3;
            await Order(send,"setTariffLevel",new{good="grain",dir="import",level=step},"Submitted "+grain+" · import");
            Require(!send.enabledInHierarchy && level.index==step+3,"market selection or duplicate submission");

            await Show("trade","tariffs:grain");
            Button Tariff(int value)=>Body().Query<Button>().ToList().Single(b=>b.text=="+"+value &&
                b.tooltip?.StartsWith(grain+"   ·   import   ·   ")==true && Visible(b));
            Require(!Tariff(step).enabledInHierarchy && Feedback("Queued +"+step),"market order missing from tariffs");
            int replacement=step==1?2:1;
            await Order(Tariff(replacement),"setTariffLevel",new{good="grain",dir="import",level=replacement},"Queued "+grain+" · import");
            Require(!Tariff(replacement).enabledInHierarchy && Tariff(step).enabledInHierarchy,"revised tariff selection");

            await Show("trade","orders:grain");
            await Order(Find("Embargo imports"),"tariffException",new{good="grain",kind="embargo"},"Embargo "+grain);
            Require(Find("Lift embargo").parent.Q<DropdownField>().value==grain,"embargo product changed");
            var mode=Body().Query<DropdownField>().ToList().Single(x=>x.choices.Contains("Close a leg"));
            mode.value="Close a leg";
            await Layout();
            var place=Find("Place order");
            var location=place.parent.Q<DropdownField>();
            string leg=location.value.Substring(location.value.LastIndexOf(" · ",StringComparison.Ordinal)+3);
            var duration=mode.parent.Q<IntegerField>();
            duration.value=0;
            int before=session.OrderVersion;
            await Press(place);
            Require(session.OrderVersion==before && Feedback("Choose 1–"),"invalid route duration accepted");
            duration.value=2;
            await Order(place,"override",new{weeks=2,kind="close_leg",leg},location.value+" · 2 weeks");
            Require(Find("Lift embargo").parent.Q<DropdownField>().value==grain,"lost embargo after route order");
        }

        async Task CheckTradeOverview(Func<Button,Task> activate,Func<string,Button> named,Func<string,Task> pass)
        {
            void Expect(string tab)
            {
                if(openPanel!="trade" || !(activeVisit?.content?.userData is string selection) ||
                    !selection.StartsWith(tab+":",StringComparison.Ordinal))
                    throw new InvalidDataException("Expected Trade overview "+tab);
            }
            Expect("foreign");
            await activate(named("Domestic Trade"));
            Expect("domestic");
            await pass("trade-domestic-overview");
            await activate(named("Foreign Trade"));
            Expect("foreign");
            await pass("trade-foreign-overview");
            var overview=activeVisit.content;
            await activate(named("Trade desk"));
            var deadline=UnityEngine.Time.realtimeSinceStartup+60;
            while(busy && UnityEngine.Time.realtimeSinceStartup<deadline)await Task.Yield();
            for(int frame=0;frame<4;frame++)await Task.Yield();
            if(busy || openPanel!="trade" || activeVisit?.content==overview)
                throw new InvalidDataException("Trade desk did not replace the overview");
        }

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
                if(route=="trade")await CheckTradeOverview(activate,label=>Named(Body(),label),pass);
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
            await Tabs("freight","Transport Network","Debug","Overview");
            await Tabs("overseas","Emigration","Regions");
            await Tabs("debt","Bond holders","Credit and banks","Currency","Assets and repayment");
            Desk();
        }
    }
}
