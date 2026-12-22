using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        // Leave userData available to individual screens and release identifiers with their rows.
        static readonly ConditionalWeakTable<VisualElement,string> ContextKeys=new ConditionalWeakTable<VisualElement,string>();
        internal static string ContextKey(VisualElement target) =>
            target!=null && ContextKeys.TryGetValue(target,out var id)?id:null;

        internal static void SetContextKey(VisualElement target,string id)
        {
            if(target==null)return;
            ContextKeys.Remove(target);
            if(string.IsNullOrEmpty(id))return;
            ContextKeys.Add(target,id);
        }

        sealed class HintLayer
        {
            public VisualElement anchor,box;
            public string id,plain;
            public bool locked;
        }

        const string PrimaryClickClass="ledger-primary-click";

        static Label Readout(VisualElement host,string text)
        {
            var label=new Label(text);
            label.style.color=Paper;
            label.style.fontSize=13;
            label.style.unityTextAlign=TextAnchor.MiddleLeft;
            label.style.whiteSpace=WhiteSpace.Normal;
            host.Add(label);
            return label;
        }

        void BindNativeHints(VisualElement root)
        {
            var layers=new List<HintLayer>();
            IVisualElementScheduledItem closing=null;
            void DropDetached()
            {
                for(int i=0;i<layers.Count;i++)
                {
                    if(root.Contains(layers[i].anchor))continue;
                    Trim(i);
                    return;
                }
            }
            // A layout rebuild can move the anchor in the same frame. Check
            // afterwards, outside the panel's detach traversal.
            void AnchorLeft(DetachFromPanelEvent evt)=>root.schedule.Execute(DropDetached);
            void Trim(int count)
            {
                while(layers.Count>count)
                {
                    var last=layers[layers.Count-1];
                    layers.RemoveAt(layers.Count-1);
                    last.anchor.UnregisterCallback<DetachFromPanelEvent>(AnchorLeft);
                    last.box.RemoveFromHierarchy();
                }
            }
            void DelayClose(int count)
            {
                closing?.Pause();
                closing=root.schedule.Execute(()=>{closing=null;Trim(count);}).StartingIn(220);
            }
            // Pointer movement should not allocate a predicate on every event.
            int Level(VisualElement node)
            {
                for(int i=0;i<layers.Count;i++)
                {
                    var box=layers[i].box;
                    if(box==node || box.Contains(node))return i;
                }
                return -1;
            }
            VisualElement mapDock=null;
            void Place(HintLayer layer,int depth)
            {
                var box=layer.box;
                var bounds=layer.anchor.worldBound;
                var a=root.WorldToLocal(bounds.min);
                var b=root.WorldToLocal(bounds.max);
                float w=box.layout.width,h=box.layout.height;
                float x=depth==0?a.x:b.x+8,y=depth==0?b.y+6:a.y-6;
                // The national frame and its two rows scale independently on narrow screens.
                if(depth==0 && barMetrics?.parent is VisualElement frame && barMetrics.Contains(layer.anchor))
                {
                    float bottom=Mathf.Max(barMetrics.worldBound.yMax,frame.worldBound.yMax);
                    y=Mathf.Max(y,root.WorldToLocal(new Vector2(bounds.xMin,bottom)).y+6);
                }
                else if(depth==0 && layer.anchor==barDay?.parent && barWheel?.parent is VisualElement clock)
                    y=Mathf.Max(y,root.WorldToLocal(clock.worldBound.max).y+6);
                // Keep directory controls and the first matching result visible during focus and hover.
                if(depth==0 && layer.anchor.GetFirstAncestorOfType<ReportPanel>() is ReportPanel directory &&
                    directory.ClassListContains("building-directory"))
                {
                    float right=root.WorldToLocal(directory.worldBound.max).x+12;
                    if(right+w<=root.layout.width-4){x=right;y=a.y;}
                }
                if(depth>0 && x+w>root.layout.width-4)x=a.x-w-8;
                if(depth==0 && layer.anchor is Button && layer.anchor.parent?.ClassListContains("campaign-lens-dock")==true)
                    y=root.WorldToLocal(layer.anchor.parent.worldBound.min).y-h-6;
                else if(depth==0 && y+h>root.layout.height-4 && a.y>h+6)y=a.y-h-6;
                if(depth==0 && outline!=null && outline.Contains(layer.anchor))
                {
                    float left=root.WorldToLocal(outline.worldBound.min).x-w-8;
                    if(left>=4){x=left;y=a.y;}
                }
                if(depth==0)
                {
                    // Keep warnings clear of the next slot and the directory beneath the campaign links.
                    if(layer.anchor.ClassListContains("census-filter-tile") &&
                       layer.anchor.GetFirstAncestorOfType<ScrollView>() is ScrollView sidebar && sidebar.name=="census-sidebar")
                    {
                        float right=root.WorldToLocal(sidebar.worldBound.max).x+8;
                        if(right+w<=root.layout.width-4){x=right;y=a.y;}
                    }
                    else if(layer.anchor.parent?.ClassListContains("save-slot-actions")==true)
                    {
                        float left=root.WorldToLocal(layer.anchor.parent.worldBound.min).x-8-w;
                        if(left>=4){x=left;y=a.y;}
                    }
                    else if(layer.anchor.ClassListContains("campaign-exit-warning") && b.x+8+w<=root.layout.width-4)
                    {
                        x=b.x+8;
                        y=a.y;
                    }
                    else if(layer.anchor.parent?.name=="campaign-rail" && root.Q("rail-captions")!=null)
                    {
                        x=b.x+RailCaptionWidth+4;
                        y=a.y;
                    }
                    var title=layer.anchor.ClassListContains("construction-project-title")
                        ? layer.anchor : layer.anchor.parent;
                    if(title?.ClassListContains("construction-project-title")==true &&
                       title.parent?.parent is VisualElement row && row.ClassListContains("construction-project-row"))
                    {
                        var edge=root.WorldToLocal(new Vector2(row.worldBound.xMax,row.worldBound.yMin));
                        if(edge.x+8+w<=root.layout.width-4)
                        {
                            x=edge.x+8;
                            y=edge.y;
                        }
                    }
                    else if(layer.anchor.ClassListContains("construction-side-hint"))
                    {
                        // ReportBox attaches the entire queue panel directly to the hint root.
                        var panel=layer.anchor;
                        while(panel.parent!=null && panel.parent!=root)panel=panel.parent;
                        if(panel.parent==root)
                        {
                            float right=root.WorldToLocal(panel.worldBound.max).x+8;
                            if(right+w<=root.layout.width-4)
                            {
                                x=right;
                                y=a.y;
                                // Test the final clamped position against the bottom dock on layout changes only.
                                if(mapDock?.panel==null)mapDock=root.Q<Button>("map-menu")?.parent;
                                if(mapDock!=null && mapDock.visible && mapDock.resolvedStyle.display!=DisplayStyle.None)
                                {
                                    var dockBounds=mapDock.worldBound;
                                    var start=root.WorldToLocal(dockBounds.min);
                                    var end=root.WorldToLocal(dockBounds.max);
                                    float top=Mathf.Clamp(y,4,Mathf.Max(4,root.layout.height-h-4));
                                    float above=start.y-h-8;
                                    if(above>=4 && x<end.x && x+w>start.x && top<end.y && top+h>start.y)
                                        y=above;
                                }
                            }
                        }
                    }
                }
                if(depth==0 && (layer.anchor.name=="registry-search" || layer.anchor.ClassListContains("registry-filter-hint")))
                {
                    // The full-width Registry has room above the filters, beyond the title's back button.
                    var heading=layer.anchor.GetFirstAncestorOfType<ReportPanel>()?.Q<Button>("registry-filter-toggle");
                    var origin=heading==null?a:root.WorldToLocal(heading.worldBound.min);
                    float left=layer.anchor.name=="registry-search"?a.x:origin.x;
                    x=Mathf.Min(left+48,root.layout.width*.5f-w-80);
                    y=origin.y-h-16;
                }
                if(depth==0 && layer.anchor.ClassListContains("registry-expanded-type"))
                {
                    // Prefer the space before the whole row, clear of its portrait and first site.
                    float left=root.WorldToLocal(layer.anchor.parent.worldBound.min).x-w-8;
                    if(left>=4){x=left;y=a.y;}
                    else if(a.x-w-8>=4){x=a.x-w-8;y=a.y;}
                    else if(b.x+8+w<=root.layout.width-4){x=b.x+8;y=a.y;}
                }
                box.style.left=Mathf.Clamp(x,4,Mathf.Max(4,root.layout.width-w-4));
                box.style.top=Mathf.Clamp(y,4,Mathf.Max(4,root.layout.height-h-4));
            }
            bool HudAnchor(VisualElement anchor)
            {
                var strip=barWheel?.parent?.parent;
                for(var node=anchor;node!=null && node!=root;node=node.parent)
                    if(node==strip || node==outline || node.name=="campaign-rail" ||
                        node.ClassListContains("campaign-lens-dock"))return true;
                return false;
            }
            void Show(VisualElement anchor,int depth,bool touch)
            {
                string id=null;
                if(depth<layers.Count && layers[depth].anchor==anchor &&
                    layers[depth].id==id && layers[depth].plain==anchor.tooltip)
                {
                    if(layers.Count>depth+1)DelayClose(depth+1);
                    return;
                }
                Trim(depth);
                if(depth>4)return;
                var box=new VisualElement{name="native-hint",pickingMode=PickingMode.Ignore};
                var layer=new HintLayer{anchor=anchor,box=box,id=id,plain=anchor.tooltip};
                layers.Add(layer);
                anchor.RegisterCallback<DetachFromPanelEvent>(AnchorLeft);
                root.Add(box);
                var s=box.style;
                s.position=Position.Absolute;
                float limit=root.layout.width-8;
                if(anchor.ClassListContains("campaign-exit-warning"))
                {
                    float available=root.layout.width-root.WorldToLocal(anchor.worldBound.max).x-13;
                    if(available>=160)limit=available;
                }
                else if(depth==0 && anchor.ClassListContains("registry-expanded-type"))
                {
                    var report=anchor.GetFirstAncestorOfType<ReportPanel>();
                    var toggle=report?.Q<Button>("registry-filter-toggle");
                    // The toggle stays visible when folded, but its search controls do not.
                    VisualElement search=report?.Q<TextField>("registry-search");
                    while(search!=null && search!=report && search.resolvedStyle.display!=DisplayStyle.None)
                        search=search.parent;
                    if(toggle!=null && toggle.visible && toggle.worldBound.width>0 && toggle.worldBound.height>0 &&
                        search==report)
                    {
                        float rowLeft=root.WorldToLocal(anchor.parent.worldBound.min).x;
                        float railLeft=root.WorldToLocal(toggle.worldBound.min).x;
                        float available=rowLeft-railLeft-8;
                        if(available>=210)limit=Mathf.Min(limit,available);
                    }
                }
                s.maxWidth=Mathf.Min(380,limit);
                s.maxHeight=root.layout.height-8;
                s.paddingLeft=s.paddingRight=9;
                s.paddingTop=s.paddingBottom=6;
                var plate=depth==0 && HudAnchor(anchor)?Painting("hud-tooltip",true):null;
                if(plate!=null)
                {
                    // Preserve the one-unit layout inset without painting a second gold rule.
                    Edge(box,Color.clear,1,0);
                    s.backgroundImage=plate;
                    int corner=Mathf.RoundToInt(plate.height*.19f);
                    s.unitySliceLeft=s.unitySliceRight=corner;
                    s.unitySliceTop=s.unitySliceBottom=corner;
                    s.unitySliceScale=40f/plate.height;
                }
                else
                {
                    s.backgroundImage=Lacquer(true);
                    Edge(box,new Color32(136,108,69,255),1,3);
                    s.borderTopColor=BarGold;
                    s.borderBottomColor=(Color)new Color32(79,57,40,255);
                }
                box.RegisterCallback<GeometryChangedEvent>(_=>Place(layer,depth));
                if(!string.IsNullOrEmpty(layer.plain))
                {
                    if(anchor.ClassListContains("technology-hint"))TechnologyHint(box,anchor,layer.plain);
                    else if(anchor.ClassListContains("construction-detail-hint"))ConstructionDetailHint(box,anchor,layer.plain);
                    else if(anchor.ClassListContains("registry-expanded-type"))RegistryTypeHint(box,anchor,layer.plain);
                    else if(anchor.ClassListContains("site-method-tile"))SiteMethodHint(box,anchor,layer.plain,limit);
                    else if(!StatusHint(box,anchor,plate!=null))HintLabel(box,layer.plain,14);
                }
            }
            void Over(VisualElement node)
            {
                if(node==null || !root.Contains(node) && node!=root)return;
                int level=Level(node);
                var target=node;
                while(target!=null && string.IsNullOrEmpty(target.tooltip))
                    target=target.parent;
                if(target==null && level<0)
                {
                    if(layers.Count>0 && closing==null)DelayClose(0);
                    return;
                }
                closing?.Pause();closing=null;
                if(target==null || level>=0 && !layers[level].locked)
                {
                    if(layers.Count>level+1)DelayClose(level+1);
                    return;
                }
                Show(target,level+1,false);
            }
            root.RegisterCallback<PointerMoveEvent>(e=>{if(e.pointerType!=UnityEngine.UIElements.PointerType.touch)Over(e.target as VisualElement);},TrickleDown.TrickleDown);
            root.RegisterCallback<FocusInEvent>(e=>Over(e.target as VisualElement));
            root.RegisterCallback<FocusOutEvent>(_=>DelayClose(0));
            root.RegisterCallback<PointerLeaveEvent>(_=>DelayClose(0));
            root.RegisterCallback<DetachFromPanelEvent>(_=>{closing?.Pause();root.schedule.Execute(()=>Trim(0));});
            root.RegisterCallback<KeyDownEvent>(e=>{
                if(e.keyCode==KeyCode.Escape && layers.Count>0){Trim(0);e.StopPropagation();}
            },TrickleDown.TrickleDown);
        }

        static Label HintLabel(VisualElement parent,string text,int size,bool bold=false)
        {
            var label=Inscription(parent,text,size,bold);
            label.enableRichText=false;
            label.pickingMode=PickingMode.Ignore;
            label.style.whiteSpace=WhiteSpace.Normal;
            label.style.flexShrink=1;
            return label;
        }

        bool StatusHint(VisualElement box,VisualElement anchor,bool framed)
        {
            bool cash=anchor.ClassListContains("status-hint-ui-treasury");
            bool gdp=anchor.ClassListContains("status-hint-ui-gdp");
            bool literacy=anchor.ClassListContains("status-hint-ui-literacy");
            if(!cash && !gdp && !literacy && !anchor.ClassListContains("status-hint-ui-ic-laurel"))return false;
            var status=barView?["statusUI"];
            var display=status?["display"];
            if(display==null)return false;
            string Figure(string key)=>(string)display[key]??"—";
            Color Signed(double? value)=>value>0?BarGreen:value<0?BarRed:BarIvory;
            box.style.width=310;
            if(!framed)box.style.unityBackgroundImageTintColor=new Color(1,.83f,.84f,1);
            var heading=BarBox(box,0,0);
            heading.pickingMode=PickingMode.Ignore;
            heading.style.paddingBottom=4;
            heading.style.marginBottom=4;
            heading.style.borderBottomWidth=1;
            heading.style.borderBottomColor=Brass;
            var icon=anchor.Q<Image>();
            if(icon?.image!=null)
            {
                var art=new Image{image=icon.image,pickingMode=PickingMode.Ignore};
                art.style.width=art.style.height=32;
                art.style.marginRight=6;
                heading.Add(art);
            }
            HintLabel(heading,cash?"Treasury":gdp?"Annual GDP":literacy?"Literacy":"Prestige",17,true).style.color=BarGold;
            void Row(string name,string value,Color tint)
            {
                var row=BarBox(box,0,0);
                row.pickingMode=PickingMode.Ignore;
                HintLabel(row,name,14).style.flexGrow=1;
                var number=HintLabel(row,value,14,true);
                number.style.color=tint;
                number.style.unityTextAlign=TextAnchor.MiddleRight;
            }
            if(cash)
            {
                Row("Cash",Figure("cash"),(double?)status["treasury"]["cash"]<0?BarRed:BarGold);
                Row("Weekly balance",Figure("week"),Signed((double?)status["treasury"]["week"]));
                HintLabel(box,"The bar compares cash with annual revenue.",13);
            }
            else if(gdp)
            {
                Row("Annual output",Figure("gdp"),BarIvory);
                var growth=(double?)status["econ"]["gReal"];
                if(growth.HasValue)Row("Real annual growth",Figure("growth"),Signed(growth));
                else HintLabel(box,"Growth appears after a quarter.",13);
                HintLabel(box,"The bar compares GDP with the largest economy.",13);
            }
            else if(literacy)
            {
                Row("Literacy rate",Figure("literacy"),BarIvory);
                Row("Population",Figure("people"),BarIvory);
            }
            else if((double?)status["standing"]!=null)
            {
                Row("Prestige",Figure("standing"),BarGold);
                if((int?)status["standingRank"] is int rank)Row("World rank","#"+rank,BarIvory);
                HintLabel(box,"The bar compares prestige with the leading nation.",13);
            }
            else HintLabel(box,"First assessment at the end of the first year.",14);
            var action=HintLabel(box,cash || gdp?"Open Budget":literacy?"Open Population":"Open the Verdict",13,true);
            action.style.marginTop=5;
            action.style.paddingTop=4;
            action.style.borderTopWidth=1;
            action.style.borderTopColor=Brass;
            action.style.color=BarGold;
            return true;
        }

        static void SiteMethodHint(VisualElement box,VisualElement tile,string text,float limit)
        {
            // ForecastTip supplies seven lines, followed by optional method news and the action.
            var lines=text.Split('\n');
            if(lines.Length<8 || lines.Length>9){HintLabel(box,text,14);return;}
            bool wideJobs=tile.userData is JObject method && method["staff"] is JObject staff && staff.Count>=3;
            if(wideJobs)box.style.maxWidth=Mathf.Min(410,limit);
            box.style.width=wideJobs?410:370;
            box.style.backgroundColor=(Color)new Color32(48,35,40,255);
            box.style.unityBackgroundImageTintColor=new Color(1.08f,.82f,.94f,1);
            var header=BarBox(box,0,0);
            header.pickingMode=PickingMode.Ignore;
            header.style.backgroundColor=(Color)new Color32(97,62,76,125);
            header.style.paddingLeft=header.style.paddingRight=4;
            header.style.paddingTop=header.style.paddingBottom=5;
            header.style.borderBottomWidth=1;
            header.style.borderBottomColor=Brass;
            header.style.marginBottom=5;
            var texture=tile.Q<Image>()?.image;
            if(texture!=null)
            {
                var icon=new Image{image=texture,pickingMode=PickingMode.Ignore};
                icon.style.width=icon.style.height=32;
                icon.style.flexShrink=0;
                icon.style.marginRight=7;
                header.Add(icon);
            }
            var title=new VisualElement{pickingMode=PickingMode.Ignore};
            title.style.flexGrow=1;
            title.style.flexBasis=title.style.minWidth=0;
            header.Add(title);
            HintLabel(title,lines[0],16,true).style.color=BarIvory;
            HintLabel(title,lines[1],13).style.color=BarGold;
            HintLabel(box,lines[2],15,true).style.color=(Color)new Color32(245,196,118,255);
            for(int i=3;i<lines.Length;i++)
            {
                bool action=i==lines.Length-1;
                VisualElement row=null;
                if(i<=5 && tile.userData is JObject card)
                {
                    var entries=card[i==3?"outputs":i==4?"inputs":"staff"];
                    if(entries!=null && entries.HasValues)
                    {
                        row=BarBox(box,0,0);
                        row.pickingMode=PickingMode.Ignore;
                        foreach(var entry in entries)
                        {
                            string key;
                            if(entry is JProperty job)key="pf-"+job.Name;
                            else if(entry["good"]?.Value<string>() is string good)
                                key="g-"+(good.StartsWith("service:",StringComparison.Ordinal)?good.Substring(8):good);
                            else continue;
                            var symbol=Art(row,key,18,18);
                            if(symbol.image==null && !VectorGood(key))
                            {
                                symbol.RemoveFromHierarchy();
                                continue;
                            }
                            symbol.style.marginRight=4;
                            if(row.childCount==3)break;
                        }
                    }
                }
                var label=HintLabel(row??box,lines[i],i==7 && !action?13:14,action);
                if(row!=null)
                {
                    label.style.minWidth=0;
                    label.style.flexGrow=1;
                    label.style.flexBasis=0;
                }
                var line=row??label;
                line.style.marginTop=action?6:3;
                if(i==3 || i==6 || action)
                {
                    line.style.paddingTop=4;
                    line.style.borderTopWidth=1;
                    line.style.borderTopColor=action?Brass:(Color)new Color32(112,88,73,255);
                }
                if(action)label.style.color=(Color)new Color32(135,220,200,255);
                else if(i==7)label.style.color=(Color)new Color32(201,183,159,255);
                else label.style.color=BarIvory;
            }
        }

        static void RegistryTypeHint(VisualElement box,VisualElement anchor,string text)
        {
            var lines=text.Split('\n');
            int separator=lines[0].IndexOf(" · ",StringComparison.Ordinal);
            int sections=lines.Length-3;
            bool hasBase=sections>0 && lines[sections-1]=="Weekly base per unit of capacity";
            int cash=sections-(hasBase?2:1);
            if((cash!=2 && cash!=3) || separator<0){HintLabel(box,text,14);return;}
            box.style.width=264;
            box.style.backgroundColor=(Color)new Color32(48,35,40,255);
            var cloth=Painting("action-reg-surfaces-tooltip-cloth",true);
            var rim=Painting("action-reg-surfaces-tooltip-rim",true);
            if(cloth!=null && rim!=null)
            {
                box.style.backgroundImage=cloth;
                // Keep the existing one-point border in layout and paint over it.
                Edge(box,Color.clear,1,3);
                var frame=new VisualElement{pickingMode=PickingMode.Ignore};
                var style=frame.style;
                style.position=Position.Absolute;
                style.left=style.right=style.top=style.bottom=-1;
                style.backgroundImage=rim;
                int corner=Mathf.RoundToInt(rim.width*13f/96f);
                style.unitySliceLeft=style.unitySliceRight=corner;
                style.unitySliceTop=style.unitySliceBottom=corner;
                style.unitySliceScale=48f/rim.width;
                box.Add(frame);
            }
            else box.style.unityBackgroundImageTintColor=new Color(1.08f,.82f,.94f,1);
            var heading=BarBox(box,0,0);
            heading.pickingMode=PickingMode.Ignore;
            heading.style.backgroundColor=(Color)new Color32(97,62,76,125);
            heading.style.paddingTop=heading.style.paddingBottom=5;
            heading.style.paddingLeft=4;
            heading.style.borderBottomWidth=1;
            heading.style.borderBottomColor=Brass;
            heading.style.marginBottom=6;
            var portrait=anchor.parent.Q<Image>("registry-type-portrait");
            if(portrait?.image!=null)
            {
                var image=new Image{image=portrait.image,pickingMode=PickingMode.Ignore};
                image.style.width=image.style.height=38;
                image.style.marginRight=5;
                image.style.flexShrink=0;
                Edge(image,Brass,1,2);
                heading.Add(image);
            }
            var title=new VisualElement{pickingMode=PickingMode.Ignore};
            title.style.flexGrow=1;
            title.style.flexBasis=0;
            heading.Add(title);
            HintLabel(title,lines[0].Substring(0,separator),17,true).style.color=BarIvory;
            HintLabel(title,lines[0].Substring(separator+3),12).style.color=BarGold;
            HintLabel(box,lines[1],13);
            if(cash==3)HintLabel(box,lines[2],13);
            HintLabel(box,lines[cash],14,true).style.color=BarGold;
            if(hasBase)HintLabel(box,lines[sections-1],13,true).style.color=BarIvory;
            for(int i=sections;i<lines.Length;i++)
            {
                var section=BarBox(box,0,0);
                section.pickingMode=PickingMode.Ignore;
                section.style.marginTop=5;
                section.style.paddingTop=4;
                section.style.borderTopWidth=1;
                section.style.borderTopColor=(Color)new Color32(112,88,73,255);
                int split=lines[i].IndexOf("   ",StringComparison.Ordinal);
                if(split<0){HintLabel(section,lines[i],13);continue;}
                var caption=BarBox(section,72,0,false);
                caption.pickingMode=PickingMode.Ignore;
                HintLabel(caption,lines[i].Substring(0,split),13).style.color=BarGold;
                int side=i-sections;
                if(side<2 && anchor.userData is string[][] ids && side<ids.Length && ids[side].Length>0)
                {
                    var icons=BarBox(caption,0,0);
                    icons.pickingMode=PickingMode.Ignore;
                    foreach(string id in ids[side])
                    {
                        string key="g-"+id;
                        var symbol=Art(icons,key,18,18);
                        if(symbol.image==null && !VectorGood(key))
                        {
                            symbol.RemoveFromHierarchy();
                            continue;
                        }
                        symbol.style.marginRight=3;
                        if(icons.childCount==3)break;
                    }
                }
                var value=HintLabel(section,lines[i].Substring(split+3),13,true);
                value.style.flexBasis=value.style.minWidth=0;
                value.style.flexGrow=1;
            }
        }

        static void TechnologyHint(VisualElement box,VisualElement anchor,string text)
        {
            var parts=text.Split(new[]{'\n'},3);
            if(parts.Length!=3){HintLabel(box,text,14);return;}
            box.style.width=354;
            box.style.backgroundColor=(Color)new Color32(41,32,34,255);
            box.style.unityBackgroundImageTintColor=new Color(1,.83f,.84f,1);
            var heading=BarBox(box,0,0);
            heading.style.paddingBottom=6;
            heading.style.marginBottom=5;
            heading.style.borderBottomWidth=1;
            heading.style.borderBottomColor=Brass;
            heading.pickingMode=PickingMode.Ignore;
            var icon=anchor.Q<Image>();
            if(icon?.image!=null)
            {
                var medal=new Image{image=icon.image,pickingMode=PickingMode.Ignore};
                medal.style.width=medal.style.height=39;
                medal.style.marginRight=7;
                medal.style.flexShrink=0;
                heading.Add(medal);
            }
            var names=new VisualElement{pickingMode=PickingMode.Ignore};
            names.style.flexGrow=1;names.style.flexBasis=0;
            heading.Add(names);
            HintLabel(names,parts[0],17,true).style.color=BarIvory;
            HintLabel(names,parts[1],13,true).style.color=BarGold;
            HintLabel(box,parts[2],14);
        }

    }
}
