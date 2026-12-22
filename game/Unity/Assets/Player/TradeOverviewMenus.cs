using System;
using System.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public static partial class TradeOverviewScreen
    {
        static readonly Color MenuGold=new Color32(214,173,99,255);

        static Label MenuText(VisualElement host,string text,int size,bool heading=false)
        {
            var label=new Label(text){pickingMode=PickingMode.Ignore};
            host.Add(label);
            var s=label.style;
            s.fontSize=size;
            s.color=heading?MenuGold:(Color)new Color32(248,231,192,255);
            s.unityFontStyleAndWeight=heading?FontStyle.Bold:FontStyle.Normal;
            s.whiteSpace=WhiteSpace.Normal;
            s.flexShrink=1;
            s.unityTextAlign=TextAnchor.MiddleLeft;
            return label;
        }

        static VisualElement MenuPlate(VisualElement host,string title,Texture2D icon,bool hover)
        {
            var plate=new VisualElement();
            host.Add(plate);
            var s=plate.style;
            s.position=Position.Absolute;
            s.backgroundImage=CampaignScreen.Lacquer(!hover);
            if(hover)s.unityBackgroundImageTintColor=new Color(.32f,.73f,.63f);
            s.paddingLeft=s.paddingRight=s.paddingTop=s.paddingBottom=5;
            CampaignScreen.Edge(plate,MenuGold,hover?2:1,5);
            var header=new VisualElement();
            plate.Add(header);
            header.style.flexShrink=0;
            header.style.flexDirection=FlexDirection.Row;
            header.style.alignItems=Align.Center;
            header.style.borderBottomColor=MenuGold;
            header.style.borderBottomWidth=1;
            header.style.paddingBottom=5;
            if(icon)
            {
                var art=new Image{image=icon,scaleMode=ScaleMode.ScaleToFit};
                header.Add(art);
                art.style.width=art.style.height=hover?54:38;
                art.style.marginRight=6;
            }
            else CampaignScreen.Art(header,"ui-rail-trade",34,34).style.marginRight=6;
            MenuText(header,title,hover?21:18,true);
            return plate;
        }

        readonly struct HoverData
        {
            public readonly (string name,string value,double share)[] bars;
            public readonly string footer;
            public readonly bool domestic;

            public HoverData((string name,string value,double share)[] bars,string footer,bool domestic=false)
            {
                this.bars=bars;
                this.footer=footer;
                this.domestic=domestic;
            }
        }

        static void HoverBreakdown(VisualElement card,HoverData data)
        {
            for(int i=0;i<Math.Min(5,data.bars?.Length??0);i++)
            {
                var (name,value,share)=data.bars[i];
                var line=new VisualElement();
                card.Add(line);
                line.style.flexDirection=FlexDirection.Row;
                line.style.alignItems=Align.Center;
                line.style.marginTop=6;
                MenuText(line,name,14).style.flexGrow=1;
                var amount=MenuText(line,value,14);
                amount.style.flexShrink=0;
                amount.style.marginLeft=5;
                var percent=MenuText(line,share.ToString("0.#%"),14,true);
                percent.style.width=62;
                percent.style.flexShrink=0;
                percent.style.unityTextAlign=TextAnchor.MiddleRight;
                var track=new VisualElement();
                card.Add(track);
                track.style.marginTop=2;
                track.style.height=data.domestic?11:7;
                track.style.backgroundColor=(Color)new Color32(19,29,30,255);
                CampaignScreen.Edge(track,new Color32(117,97,63,255),1,1);
                var fill=new VisualElement();
                track.Add(fill);
                fill.style.width=Length.Percent(100*Mathf.Clamp01((float)share));
                fill.style.flexGrow=1;
                fill.style.backgroundColor=data.domestic?(Color)new Color32(216,135,71,255):MenuGold;
            }
            if(!string.IsNullOrEmpty(data.footer))
            {
                var foot=MenuText(card,data.footer,14);
                foot.style.borderTopColor=MenuGold;
                foot.style.borderTopWidth=1;
                foot.style.marginTop=8;
                foot.style.paddingTop=5;
                foot.style.unityTextAlign=TextAnchor.MiddleCenter;
            }
        }

        static void Interactions(VisualElement row,Texture2D icon,string title,string summary,string detail,
            params (string group,string label,Action action,string artId)[] links)
            =>Interactions(row,icon,title,summary,detail,default(HoverData),links);

        static void Interactions(VisualElement row,Texture2D icon,string title,string summary,string detail,
            HoverData data,params (string group,string label,Action action,string artId)[] links)
        {
            VisualElement tip=null,menu=null;
            VisualElement Frame()
            {
                var frame=row.parent;
                while(frame!=null && !frame.ClassListContains("campaign-frame"))frame=frame.parent;
                return frame;
            }
            void Hide(){tip?.RemoveFromHierarchy();tip=null;}
            void Close(){menu?.RemoveFromHierarchy();menu=null;}
            row.RegisterCallback<DetachFromPanelEvent>(_=>{Hide();Close();});
            row.RegisterCallback<PointerLeaveEvent>(_=>Hide());
            row.RegisterCallback<PointerEnterEvent>(e=>{
                var frame=Frame();
                if(frame==null || tip!=null || menu!=null || e.pressedButtons!=0)return;
                var point=frame.WorldToLocal(e.position);
                var card=tip=MenuPlate(frame,title,icon,true);
                card.name="trade-overview-hover";
                card.style.width=Mathf.Min(310,frame.layout.width-12);
                MenuText(card,summary,17,true).style.marginTop=6;
                if(!string.IsNullOrEmpty(detail))MenuText(card,detail,14).style.marginTop=5;
                HoverBreakdown(card,data);
                card.pickingMode=PickingMode.Ignore;
                card.Query<VisualElement>().ForEach(x=>x.pickingMode=PickingMode.Ignore);
                card.RegisterCallback<GeometryChangedEvent>(g=>{
                    float w=g.newRect.width,h=g.newRect.height;
                    card.style.left=Mathf.Max(5,point.x+w+20<frame.layout.width?point.x+14:point.x-w-14);
                    card.style.top=Mathf.Clamp(point.y-30,5,Mathf.Max(5,frame.layout.height-h-5));
                });
            });
            row.RegisterCallback<PointerDownEvent>(e=>{
                Hide();
                if(e.button!=1 || links.Length==0)return;
                var frame=Frame();
                if(frame==null)return;
                e.StopImmediatePropagation();
                Close();
                var point=frame.WorldToLocal(e.position);
                var layer=menu=new VisualElement{name="trade-overview-menu",focusable=true};
                frame.Add(layer);
                var style=layer.style;
                style.position=Position.Absolute;
                style.left=style.right=style.top=style.bottom=0;
                CampaignScreen.BindBack(layer,Close);
                layer.Focus();
                layer.RegisterCallback<PointerDownEvent>(click=>{
                    if(click.target==layer)Close();
                    click.StopPropagation();
                });
                float width=Mathf.Min(246,(frame.layout.width-12)/2);
                var main=MenuPlate(layer,title,icon,false);
                VisualElement sub=null;
                void Place(VisualElement plate,float x,float y)
                {
                    plate.style.width=width;
                    plate.style.maxHeight=frame.layout.height-12;
                    plate.style.left=Mathf.Clamp(x,5,frame.layout.width-width-5);
                    plate.RegisterCallback<GeometryChangedEvent>(g=>
                        plate.style.top=Mathf.Clamp(y,5,Mathf.Max(5,frame.layout.height-g.newRect.height-5)));
                }
                // Keep a full submenu width on one side, even near the centre of narrow windows.
                float left=point.x+2*width+5<=frame.layout.width?point.x:Mathf.Max(width+5,point.x);
                Place(main,left,point.y);
                string activeGroup=null;
                void Collapse(){sub?.RemoveFromHierarchy();sub=null;activeGroup=null;}
                ScrollView List(VisualElement host)
                {
                    // Only the viewport should shrink when a long list reaches the frame edge.
                    var list=new ScrollView(ScrollViewMode.Vertical);
                    host.Add(list);
                    list.style.minHeight=0;
                    list.style.flexShrink=1;
                    CampaignScreen.Decorate(host);
                    return list;
                }
                Button Item(VisualElement host,string label,Action run,bool expand=false,string groupName=null,string artId=null)
                {
                    var b=new Button(()=>{
                        if(!expand)Close();
                        run();
                    });
                    host.Add(b);
                    var s=b.style;
                    s.flexDirection=FlexDirection.Row;
                    s.justifyContent=Justify.FlexStart;
                    s.alignItems=Align.Center;
                    s.minHeight=34;
                    s.minWidth=0;
                    s.flexShrink=0;
                    s.height=StyleKeyword.Auto;
                    s.marginLeft=s.marginRight=s.marginTop=s.marginBottom=0;
                    s.backgroundColor=Color.clear;
                    CampaignScreen.Edge(b,MenuGold,0,0);
                    s.borderBottomWidth=1;
                    string art=groupName=="Trading partners"?"ship":label switch{
                        "Goods"=>"basket","Agreements"=>"scroll","View overseas region"=>"ship",
                        _ when label.StartsWith("Supplying state · ",StringComparison.Ordinal)=>"crate",
                        "Trade" or "Trade desk"=>"ship","Orders"=>"scroll","Tariffs" or "Market prices"=>"coin",
                        "Good information"=>"book","Trading partners"=>"people","Trade orders"=>"scroll",
                        "Import tariff" or "Local prices"=>"coin","Export tariff"=>"scales",
                        "Transport" or "Inspect railways"=>"rail","View freight capacity" or "Freight capacity"=>"wagon",
                        "Open construction"=>"crane",_ when label.StartsWith("Plan ",StringComparison.Ordinal)=>"crane",
                        "Supplying states"=>"crate",_=>"flag"
                    };
                    if(groupName=="Goods" && artId!=null)CampaignScreen.GoodsPicture(b,artId,24);
                    else if(groupName=="Trading partners" && artId!=null)CampaignScreen.NationBanner(b,artId,28,18);
                    else CampaignScreen.Art(b,"ui-ic-"+art,24,24).pickingMode=PickingMode.Ignore;
                    b[0].style.marginRight=4;
                    MenuText(b,label,14).style.flexGrow=1;
                    if(expand)MenuText(b,"›",20,true);
                    b.RegisterCallback<PointerEnterEvent>(_=>{
                        s.backgroundColor=(Color)new Color32(122,85,36,255);
                        if(expand)run();
                        else if(main.Contains(b))Collapse();
                    });
                    b.RegisterCallback<PointerLeaveEvent>(_=>s.backgroundColor=Color.clear);
                    return b;
                }
                var actions=List(main);
                foreach(var link in links)
                {
                    if(string.IsNullOrEmpty(link.group)){Item(actions,link.label,link.action);continue;}
                    if(actions.Q<Button>("group-"+link.group)!=null)continue;
                    Button group=null;
                    group=Item(actions,link.group,()=>{
                        // Pointer entry and the following click can both expand the same group.
                        if(activeGroup==link.group)return;
                        Collapse();
                        activeGroup=link.group;
                        sub=MenuPlate(layer,link.group,null,false);
                        var p=layer.WorldToLocal(group.worldBound.min);
                        float x=main.layout.x;
                        Place(sub,x+2*width+5<=frame.layout.width?x+width:x-width,p.y);
                        var choices=List(sub);
                        foreach(var choice in links.Where(l=>l.group==link.group))Item(choices,choice.label,choice.action,groupName:link.group,artId:choice.artId);
                    },true);
                    group.name="group-"+link.group;
                }
            },TrickleDown.TrickleDown);
        }
    }
}
