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
        static readonly ConditionalWeakTable<VisualElement,string> ExplanationKeys=new ConditionalWeakTable<VisualElement,string>();
        internal static string HintId(VisualElement target) =>
            target!=null && ExplanationKeys.TryGetValue(target,out var id)?id:null;

        internal static void ExplainHint(VisualElement target,string id)
        {
            if(target==null)return;
            ExplanationKeys.Remove(target);
            if(string.IsNullOrEmpty(id))return;
            ExplanationKeys.Add(target,id);
            if(target is Label){target.focusable=true;target.pickingMode=PickingMode.Position;}
        }

        sealed class HintLayer
        {
            public VisualElement anchor,box;
            public string id,plain;
            public bool locked;
        }

        // Custom controls keep their own click. A separate child hint can still be pinned.
        const string PrimaryClickClass="ledger-primary-click";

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
            void Place(HintLayer layer,int depth)
            {
                var box=layer.box;
                var bounds=layer.anchor.worldBound;
                var a=root.WorldToLocal(bounds.min);
                var b=root.WorldToLocal(bounds.max);
                float w=box.layout.width,h=box.layout.height;
                float x=depth==0?a.x:b.x+8,y=depth==0?b.y+6:a.y-6;
                if(depth>0 && x+w>root.layout.width-4)x=a.x-w-8;
                if(depth==0 && y+h>root.layout.height-4 && a.y>h+6)y=a.y-h-6;
                box.style.left=Mathf.Clamp(x,4,Mathf.Max(4,root.layout.width-w-4));
                box.style.top=Mathf.Clamp(y,4,Mathf.Max(4,root.layout.height-h-4));
            }
            void Show(VisualElement anchor,int depth,bool touch)
            {
                var id=HintId(anchor);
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
                s.maxWidth=Mathf.Min(380,root.layout.width-8);
                s.maxHeight=root.layout.height-8;
                s.paddingLeft=s.paddingRight=9;
                s.paddingTop=s.paddingBottom=6;
                s.backgroundImage=Lacquer(true);
                Edge(box,new Color32(136,108,69,255),1,3);
                s.borderTopColor=BarGold;
                s.borderBottomColor=(Color)new Color32(79,57,40,255);
                box.RegisterCallback<GeometryChangedEvent>(_=>Place(layer,depth));
                if(!string.IsNullOrEmpty(layer.plain))
                {
                    if(anchor.ClassListContains("technology-hint"))TechnologyHint(box,anchor,layer.plain);
                    else HintLabel(box,layer.plain,14);
                }
                if(id==null)return;
                s.width=360;
                box.schedule.Execute(async ()=>{
                    if(!layers.Contains(layer)||!root.Contains(anchor)||session==null)return;
                    var active=session;
                    JObject view;
                    try
                    {
                        view=await System.Threading.Tasks.Task.Run(()=>active.Inspect("ui/hint|"+id));
                        if(this==null || session!=active || !layers.Contains(layer) || !root.Contains(anchor))return;
                    }
                    catch(Exception error)
                    {
                        Debug.LogWarning("Explanation unavailable: "+error.Message);
                        if(box.childCount==0)HintLabel(box,"Not yet available",14);
                        return;
                    }
                    box.Clear();
                    var scroll=new ScrollView(ScrollViewMode.Vertical);
                    scroll.style.flexShrink=1;
                    scroll.style.minHeight=0;
                    box.Add(scroll);
                    HintContents(scroll,view);
                    var footer=HintLabel(box,"Click to pin",12);
                    footer.style.unityTextAlign=TextAnchor.MiddleRight;
                    footer.style.color=Brass;
                    ExplainHint(footer,id);
                    box.schedule.Execute(()=>{
                        if(!layers.Contains(layer))return;
                        layer.locked=true;
                        box.pickingMode=PickingMode.Position;
                        footer.text="Locked   ·   Click to pin";
                        Edge(box,new Color32(222,192,120,255),1,3);
                    }).StartingIn(touch?0:650);
                }).StartingIn(touch?0:85);
            }
            void Over(VisualElement node)
            {
                if(node==null || !root.Contains(node) && node!=root)return;
                int level=Level(node);
                var target=node;
                while(target!=null && HintId(target)==null && string.IsNullOrEmpty(target.tooltip))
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
            void Pin(EventBase e,bool touch)
            {
                var target=e.target as VisualElement;
                while(target!=null && HintId(target)==null)target=target.parent;
                if(target==null || target is Button || target.ClassListContains(PrimaryClickClass))return;
                e.StopImmediatePropagation();
                if(touch && !layers.Any(x=>x.anchor==target)){Show(target,Level(target)+1,true);return;}
                string key=HintId(target);
                Trim(0);
                Navigate("drawer",key);
            }
            root.RegisterCallback<ClickEvent>(e=>{if(e.button==0)Pin(e,e.pointerType==UnityEngine.UIElements.PointerType.touch);},TrickleDown.TrickleDown);
            root.RegisterCallback<NavigationSubmitEvent>(e=>Pin(e,false),TrickleDown.TrickleDown);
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

        static void HintContents(VisualElement body,JObject view)
        {
            var entry=view["entry"] as JObject;
            var display=view["display"] as JObject;
            void Line(JToken row,bool title)
            {
                var strip=new VisualElement();
                strip.style.flexDirection=FlexDirection.Row;
                strip.style.alignItems=Align.Center;
                strip.style.paddingTop=strip.style.paddingBottom=2;
                body.Add(strip);
                string icon=(string)row["icon"]??"info";
                Art(strip,icon.StartsWith("g-")?icon:"ui-ic-"+icon,17,17);
                var label=HintLabel(strip,(string)row[title?"title":"label"],title?15:13,title);
                label.style.flexGrow=1;
                var value=HintLabel(strip,title?(string)display?["total"]:(string)row["text"],14,true);
                value.style.maxWidth=Length.Percent(49);
                value.style.unityTextAlign=TextAnchor.MiddleRight;
                if(title)
                {
                    label.style.color= (Color)new Color32(246,221,149,255);
                    strip.style.backgroundImage=Binding("row");
                    strip.style.paddingLeft=strip.style.paddingRight=3;
                    strip.style.paddingTop=4;
                    strip.style.borderBottomWidth=1;
                    strip.style.borderBottomColor=Brass;
                    strip.style.paddingBottom=5;
                    strip.style.marginBottom=4;
                }
                else if((bool?)row["info"]==true)label.style.color= (Color)new Color32(202,193,171,255);
                if(row["link"]?.Type==JTokenType.String && !string.IsNullOrEmpty((string)row["link"]))
                {
                    ExplainHint(label,(string)row["link"]);
                    label.style.color= (Color)new Color32(164,214,231,255);
                    label.style.borderBottomWidth=1;
                    label.style.borderBottomColor= (Color)new Color32(123,157,164,180);
                }
            }
            if(entry==null){HintLabel(body,"Not yet available",14);return;}
            Line(entry,true);
            if((bool?)entry["pending"]==true){HintLabel(body,"Not yet available",14);return;}
            int remaining=11;
            void Note(string text)
            {
                if(string.IsNullOrEmpty(text)||remaining<1)return;
                HintLabel(body,text,13);
                remaining--;
            }
            Note((string)view["headline"]);
            var rows=display?["rows"] as JArray??new JArray();
            IEnumerable<JToken> preview=rows;
            if((bool?)entry["cloutPreview"]==true)
            {
                IEnumerable<JToken> Group(params string[] keys)=>rows.Where(x=>keys.Any(k=>((string)x["key"]??"").StartsWith(k)));
                preview=Group("members_").Take(3).Concat(Group("wealth","election"))
                    .Concat(Group("bonus_")).Concat(Group("effect_")).Concat(Group("strength","national"));
            }
            int reserve=(entry["bandBar"] is JObject?1:0)+(entry["hint"]?.Type==JTokenType.String?1:0);
            var shown=preview.Take(Math.Min(8,remaining-reserve)).ToList();
            foreach(var row in shown)Line(row,false);
            remaining-=shown.Count;
            if(rows.Count>shown.Count && remaining>reserve)Note($"… {rows.Count-shown.Count} more in the drawer");
            Note((string)view["band"]);
            if(remaining>0 && view["series"] is JObject history && history["values"] is JArray values && values.First is JArray series)
            {
                var points=series.Where(x=>x.Type==JTokenType.Integer||x.Type==JTokenType.Float).Select(x=>(float)x).ToArray();
                if(points.Length>1)
                {
                    var plot=new VisualElement();
                    plot.style.height=30;body.Add(plot);
                    plot.generateVisualContent+=ctx=>{
                        var pen=ctx.painter2D;
                        pen.lineWidth=1.5f;pen.strokeColor=Brass;
                        float min=points.Min(),max=points.Max();
                        pen.BeginPath();
                        for(int i=0;i<points.Length;i++)
                        {
                            var p=new Vector2(i*plot.contentRect.width/(points.Length-1),max==min?15:27-24*(points[i]-min)/(max-min));
                            if(i==0)pen.MoveTo(p);else pen.LineTo(p);
                        }
                        pen.Stroke();
                    };
                    Note(points.Length+" weeks");
                }
            }
            Note((string)entry["hint"]);
        }
    }
}
