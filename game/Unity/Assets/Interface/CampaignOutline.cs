using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        void UpdateOutline()
        {
            if(outline==null || outline.panel==null || lastOutline==session.View)return;
            var v=lastOutline=session.View;
            var data=v["outliner"];
            if(data==null)return;
            outline.Clear();
            outline.style.backgroundImage=Binding("inset");
            Button Header(string title,string art,Action act,string value="")
            {
                var b=new Button(act);
                outline.Add(b);
                Enamel(b);
                b.style.flexDirection=FlexDirection.Row;
                b.style.alignItems=Align.Center;
                b.style.justifyContent=Justify.FlexStart;
                b.style.marginLeft=b.style.marginRight=b.style.marginTop=b.style.marginBottom=0;
                b.style.flexShrink=0;
                b.style.height=28;
                b.style.backgroundImage=Binding("row");
                Edge(b,Color.clear,0,1);
                b.style.borderTopWidth=.8f;b.style.borderTopColor=FineRule;
                b.style.borderBottomWidth=1;b.style.borderBottomColor=Color.black;
                b.style.marginTop=2;
                b.style.paddingLeft=7;
                Art(b,art,18,18);
                Inscription(b,title,14,true).style.flexGrow=1;
                Inscription(b,value,13).style.color=Brass;
                return b;
            }
            Header("Construction","ui-ic-crane",()=>Open("construction"),data["projects"].Count().ToString());
            bool paused=(bool)data["paused"];
            var toggle=Header(paused?"Resume public works":"Pause public works","ui-ic-"+(paused?"play":"pause"),()=>{
                if(busy || session.Ended)return;
                try
                {
                    session.Issue(JObject.FromObject(new {kind="set_works_pause",nation,args=new{paused=!paused}}));
                    pending="Construction order queued.";
                    Refresh();
                }
                catch(Exception e){feedback.text=e.Message;}
            });
            toggle.SetEnabled(!session.Ended);
            foreach(bool government in new[]{true,false})
            {
                var sites=data["projects"].Where(x=>(bool)x["public"]==government).ToList();
                var row=Band(outline,36);
                row.style.backgroundColor=(Color)new Color32(32,40,47,235);
                row.style.paddingLeft=6;
                Art(row,government?"ui-ic-crown":"ui-ic-coin",18,18);
                Inscription(row,sites.Count.ToString(),14,true).style.width=21;
                foreach(var site in sites.Take(6))
                {
                    var tile=Art(row,"bi-"+site["type"],29,29);
                    if(tile.image==null) tile.image=Painting("ui-ic-crane");
                    tile.tooltip=$"{site["state"]}   {(double?)site["work"]:P0}";
                    tile.pickingMode=PickingMode.Position;
                    Edge(tile,Brass,.6f);
                }
                row.RegisterCallback<ClickEvent>(_=>Open("construction"));
            }
            int alerts=ActiveAlerts().Count();
            if(alerts>0)Header("Current situation","ui-ic-alert",()=>Go("alerts"),alerts.ToString());
            Header("Markets","ui-nav-market",()=>Go("markets"),"1");
            var name=Band(outline,25);
            Art(name,"fl-"+nation,27,18);
            Inscription(name,(string)setup.Tables["nations"][nation]["name"]+" Market",12,true);
            var goods=data["goods"].Where(g=>(double)g["base"]>0);
            double Delta(JToken g)=>(double)g["price"]/(double)g["base"]-1;
            foreach(int direction in new[]{1,-1})
            {
                var row=Band(outline,23);
                foreach(var item in goods.Where(g=>Delta(g)*direction>.005).OrderByDescending(g=>direction*Delta(g)).Take(4))
                {
                    string id=(string)item["id"];
                    var cell=Band(row,23);cell.style.width=58;
                    Art(cell,"g-"+id,19,19);
                    var price=Inscription(cell,Delta(item).ToString("+0%;-0%;0%"),11,true);
                    price.style.color=direction>0?(Color)new Color32(255,171,98,255):(Color)new Color32(120,204,229,255);
                    cell.tooltip=(string)item["name"];
                    cell.RegisterCallback<ClickEvent>(_=>Navigate("good",id));
                }
            }
            Header("Goods","ui-ic-crate",()=>Navigate("olgoods"));
            var pins=Pins;
            if(pins.Count==0)
            {
                var help=Inscription(outline,"Pin a good or state to follow it here.",12);
                help.style.marginTop=help.style.marginBottom=7;help.style.color=Brass;
            }
            foreach(var pin in pins)
            {
                var row=Band(outline,23);
                string id=(string)pin["id"],route=(string)pin["route"];
                Art(row,route=="good"?"g-"+id:"ui-nav-state",20,20);
                Inscription(row,(string)pin["label"],12).style.flexGrow=1;
                if(route=="good" && v["watch"]["prices"][id]!=null)Inscription(row,$"£{(double)v["watch"]["prices"][id]:N2}",12,true);
                row.RegisterCallback<ClickEvent>(_=>Navigate(route,id));
            }
            Header("Outliner","ui-ic-pin",()=>Navigate("watch"),"+");
            Header("Interest Groups","ui-nav-laws",()=>Navigate("interests"),data["groups"].Count().ToString());
            foreach(var g in data["groups"].OrderByDescending(x=>(double)x["clout"]))
            {
                var row=Band(outline,25);
                row.style.borderBottomWidth=1;row.style.borderBottomColor=(Color)new Color32(111,102,88,100);
                row.style.paddingLeft=5;
                Art(row,"ig-"+g["id"],19,19);
                Inscription(row,(string)g["name"],12).style.flexGrow=1;
                var mood=Inscription(row,(string)g["mood"],11);
                mood.style.backgroundColor=(Color)new Color32(27,26,24,178);
                var share=Inscription(row,((double)g["clout"]).ToString("P0"),12,true);
                share.style.width=41;share.style.unityTextAlign=TextAnchor.MiddleRight;
                row.RegisterCallback<ClickEvent>(_=>Navigate("interests"));
            }
            Header("Events","ui-ic-cards",()=>Open("events"));
            Header("National accounts","ui-gdp",()=>Open("history"));
            Header("Debt and credit","ui-ic-bank",()=>Open("debt"));
            Decorate(outline);
        }
    }
}
