using System;
using System.Linq;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        // Separate layout run. These orders must never enter the settlement fixture.
        async Task CheckGovernmentInteractions()
        {
            void Check(bool ok,string detail)
            {
                if(!ok)throw new InvalidOperationException("Government check: "+detail);
            }
            Check(Environment.GetEnvironmentVariable("LEDGER_UI_STATIC")=="1" && speed==0 &&
                session.Clock.Next.Index==0 && setup.Map=="earth1836" && nation=="usa" &&
                session.PendingOrders.Count==0,"requires fresh paused Earth USA");
            bool pointer=Environment.GetEnvironmentVariable("LEDGER_UI_CLICKS")=="1";
            var version=session.OrderVersion;
            async Task Layout(string action="render")
            {
                for(int i=0;i<6;i++)await Task.Yield();
                Check(speed==0 && session.Clock.Next.Index==0,"campaign advanced at "+action);
                Check(!busy,"unexpected report reload at "+action);
            }
            Button Named(string label)=>page.Query<Button>().ToList().FirstOrDefault(b=>b.text==label)
                ??throw new InvalidOperationException("Missing government control "+label);
            bool Shows(string copy)=>page.Query<Label>().ToList().Any(l=>l.text?.Contains(copy)==true && l.visible && l.worldBound.height>0);
            async Task Press(Button button,string kind=null)
            {
                Check(button.enabledInHierarchy,"disabled "+button.text);
                if(pointer){
                    for(var p=button.parent;p!=null;p=p.parent)
                        if(p is ScrollView scroll)scroll.ScrollTo(button);
                    await Layout();
                    ClickControl(button,page.panel.Pick(button.worldBound.center));
                }else{
                    using var submit=NavigationSubmitEvent.GetPooled();
                    submit.target=button;
                    button.SendEvent(submit);
                }
                await Layout(button.text);
                if(kind!=null){
                    version++;
                    var order=session.PendingOrders.Last();
                    Check((string)order["kind"]==kind && (string)order["nation"]==nation,"wrong order "+kind);
                    if(kind!="override")Check(Shows("Order queued for weekly settlement."),"missing receipt "+kind);
                }
                Check(session.OrderVersion==version,"unexpected order count for "+button.text);
            }

            var verdict=await Task.Run(()=>session.Inspect("verdict"));
            Render("paths",verdict);
            await Layout();
            Check(!Named("Choose set A").enabledInHierarchy && !Named("Choose set B").enabledInHierarchy &&
                Shows("The fork opens in the first week of "+verdict["verdict"]["from"]),"opening path lock");
            Render("verdict",verdict);
            await Layout();
            await Press(Named("National path"));
            Check(Shows("Set A counts until you choose"),"path defaults");
            await Press(Named("Standings"));
            Check(Shows("Ranks appear after the first assessment."),"unranked standings");
            await Press(Named("Risks"));
            Check(Shows("Receivership"),"risk report");
            await Press(Named("Scores"));
            Check(Shows("The first scores come at the end of the first year."),"score date");

            var report=await Task.Run(()=>session.Inspect("laws"));
            var laws=report["laws"];
            bool Ready(JToken s)=>!(bool)s["active"] && !(bool)s["running"] && !s["blocked"].HasValues;
            var group=laws["groups"].First(g=>g["steps"].Any(Ready));
            var step=group["steps"].First(Ready);
            report["politicsTab"]="group:"+group["id"];
            Render("laws",report);
            await Layout();
            var lawOption=page.Q<Button>("law-option-"+step["id"]);
            Check(lawOption!=null,"missing law option "+step["id"]);
            await Press(lawOption);
            Check(session.PendingOrders.Count==0&&session.OrderVersion==version,"selection issued an order");
            await Press(Named("Enact"),"startCampaign");
            var proposal=session.PendingOrders.Last()["args"];
            Check((string)proposal["lawGroup"]==(string)group["id"] && (string)proposal["step"]==(string)step["id"],"wrong law");

            await Press(Named("Government"));
            await Press(Named("Reform Government"));
            Check(!Named("Reform government").enabledInHierarchy,"unchanged coalition allowed");
            int incumbent=(int)laws["government"]["current"]["mask"];
            var option=laws["government"]["options"].Take(3).First(x=>(int)x["mask"]!=incumbent);
            string choice=$"{option["score"]} / 100 · {(double)option["cost"]:P1} at risk";
            Button Coalition()=>page.Query<Button>().ToList().First(b=>b.text==choice &&
                b.tooltip==option["names"]+" · Share of population exposed to radicalisation");
            await Press(Coalition());
            Check(Named("Reform government").enabledInHierarchy,"changed coalition disabled");
            await Press(Named("Reset"));
            Check(!Named("Reform government").enabledInHierarchy,"reset retained draft");
            await Press(Coalition());
            await Press(Named("Reform government"),"reform_government");
            Check((int)session.PendingOrders.Last()["args"]["mask"]==(int)option["mask"],"wrong coalition");

            await Press(Named("Institutions"));
            var controls=page.Query<Button>().ToList().Where(b=>b.text=="+" || b.text=="−")
                .Where(b=>b.tooltip?.Contains("investment")==true).ToList();
            int index=0;
            Button change=null;
            string command=null;
            int target=0;
            foreach(var (id,kind) in new[]{("police","set_police"),("home_affairs","set_home_affairs"),
                ("schools","set_schools"),("health","set_health"),("workplace","set_workplace_safety"),("socialSecurity","set_social_security")}){
                var service=laws["services"][id];
                if(((int?)service?["max"]??0)==0)continue;
                int level=(int?)service["level"]??0;
                foreach(int delta in new[]{-1,1}){
                    var control=controls[index++];
                    bool allowed=delta<0?level>((int?)service["min"]??0):level<(int)service["max"];
                    Check(control.text==(delta<0?"−":"+") && control.enabledInHierarchy==allowed,"investment limits "+id);
                    if(allowed && change==null){change=control;command=kind;target=level+delta;}
                }
            }
            Check(index==controls.Count && change!=null,"missing investment choices");
            await Press(change,command);
            Check((int)session.PendingOrders.Last()["args"]["level"]==target,"wrong investment level");

            async Task Mexico(bool sent)
            {
                var countries=await Task.Run(()=>session.Inspect("diplomacy"));
                countries["selectedState"]="mex";
                Render("diplomacy",countries);
                await Layout();
                var mexico=countries["diplomacy"]["countries"].First(c=>(string)c["id"]=="mex");
                foreach(var action in mexico["actions"]){
                    var button=Named((string)action["label"]);
                    bool available=!(bool)action["off"] && !(sent && (string)action["id"]=="embargo");
                    Check(button.enabledInHierarchy==available,"availability of "+button.text);
                    if(!available)Check(!string.IsNullOrEmpty(button.tooltip),"missing explanation for "+button.text);
                }
            }
            await Mexico(false);
            await Press(Named("Embargo"),"override");
            var embargo=session.PendingOrders.Last()["args"];
            Check((string)embargo["kind"]=="embargo" && (string)embargo["target"]=="mex" &&
                Shows("Embargo queued for the next weekly settlement.") && !Named("Embargo").enabledInHierarchy,"embargo receipt");
            await Mexico(true);
            Check(!Named("Embargo").enabledInHierarchy && Shows("Queued") && session.OrderVersion==version,"embargo lost on reopen");
            UnityEngine.Debug.Log("Paused government, outcomes and Mexico embargo checked");
        }
    }
}
