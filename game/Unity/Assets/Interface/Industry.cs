using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        static void IndustryInset(VisualElement surface,Color background)
        {
            surface.style.backgroundColor=background;
            Edge(surface,new Color32(21,19,17,255),1,2);
            surface.style.borderBottomColor=(Color)new Color32(94,84,66,255);
            surface.style.borderRightColor=(Color)new Color32(66,60,49,255);
        }

        static VisualElement RegistryScene(Texture2D painting)
        {
            var scene=new VisualElement();
            scene.generateVisualContent+=context=>{
                var rect=scene.contentRect;
                if(rect.width<=0 || rect.height<=0)return;
                // Center-crop the cached panorama to fill the strip. Unity 6 maps
                // normalized texture UVs into the dynamic atlas during rendering.
                float scale=Mathf.Max(rect.width/painting.width,rect.height/painting.height);
                float spanU=rect.width/(painting.width*scale);
                float spanV=rect.height/(painting.height*scale);
                var mesh=context.Allocate(6,12,painting);
                void Column(float fraction,byte alpha)
                {
                    float x=rect.x+rect.width*fraction;
                    float u=.5f+(fraction-.5f)*spanU;
                    var tint=new Color32(255,255,255,alpha);
                    mesh.SetNextVertex(new Vertex{position=new Vector3(x,rect.yMin,Vertex.nearZ),
                        uv=new Vector2(u,.5f+.5f*spanV),tint=tint});
                    mesh.SetNextVertex(new Vertex{position=new Vector3(x,rect.yMax,Vertex.nearZ),
                        uv=new Vector2(u,.5f-.5f*spanV),tint=tint});
                }
                Column(0,0);Column(.38f,255);Column(1,255);
                for(ushort i=0;i<4;i+=2)
                {
                    mesh.SetNextIndex(i);mesh.SetNextIndex((ushort)(i+2));mesh.SetNextIndex((ushort)(i+1));
                    mesh.SetNextIndex((ushort)(i+1));mesh.SetNextIndex((ushort)(i+2));mesh.SetNextIndex((ushort)(i+3));
                }
            };
            return scene;
        }

        sealed class IndustrySortMemory : Dictionary<string,ListSort.State>
        {
            internal ListSort For(string section)
            {
                if(!TryGetValue(section,out var state))Add(section,state=new ListSort.State());
                return new ListSort(state);
            }
        }

        static void IndustryRows(ListSort sort,VisualElement parent,IEnumerable<JToken> source,Func<JToken,string> name,
            Action<VisualElement,JToken> draw,params (string key,string title,bool numeric)[] fields)
        {
            var rows=source.ToList();
            var list=new VisualElement();
            void Refresh()
            {
                list.Clear();
                foreach(var item in sort.Apply(rows,(x,k)=>name(x),(x,k)=>(double?)x[k]??0))draw(list,item);
            }
            if(rows.Count>1)sort.Strip(parent,Refresh,fields);
            parent.Add(list);
            Refresh();
        }

        sealed class RegistryState
        {
            public readonly HashSet<string> open=new();
            public int offset,sort=-1;
            public bool descending=true,filtersOpen=true,goodsSearch;
            public string review;
        }

        sealed class IndustryVisit
        {
            public int tab=-1,buildingSort;
            public bool reverse,orders;
            public string good,filter="";
            public int priceSort,localSort;
            public bool localDescending;
            // Stale Back rebuilds Goods without the previous panel. Keep choices only.
            public HashSet<string> goodSections;
            public IndustrySortMemory goodSorts;
        }

        void RegistryTable(VisualElement parent, List<JObject> sites, HashSet<JObject> selected, Action changed, VisualElement batch, JObject view, Action<JObject> saleOrder, Func<JObject,string,bool?> pendingIntent)
        {
            var t=setup.Tables;
            var visit=DirectoryState();
            string capture=Environment.GetEnvironmentVariable("LEDGER_UI_ROUTE");
            bool expandFirst=capture=="registry-expanded";
            var stored=visit.selected;
            selected.UnionWith(sites.Where(b=>stored.Contains((string)b["id"])));
            changed();
            void SelectionChanged()
            {
                stored.Clear();
                stored.UnionWith(selected.Select(b=>(string)b["id"]));
                changed();
            }
            string Qty(double v) => Math.Abs(v)>=1e6 ? $"{v/1e6:0.#}m" :
                Math.Abs(v)>=1000 ? $"{v/1000:0.#}k" : $"{v:0.##}";
            string Name(string table,string id)=>(string)t.Find(table,id)?["name"]??id;
            string Type(JObject b)=>(string)b["type"];
            string Title(JObject b)=>Name("buildings",Type(b));
            string State(JObject b)=>Name("states",(string)b["state"]);
            string Methods(JObject b)=>string.Join(" · ",((string)b["method"]??"").Split('+').Select(id=>
                (string)t.Find("methods",id)?["name"]??Name("methodsteps",id)));
            string Status(JObject b)=>(bool)b["closed"]?"Closed":(bool)b["idle"]?"Mothballed":
                (bool?)b["strike"]==true?"On strike":(bool)b["short"]?"Short of inputs":
                (double?)b["staffFill"]<.9?"Short of staff":(double?)b["profit"]<0?"Losing money":"Running";
            string Sector(JObject b)
            {
                string key=(string)t.Find("buildings",Type(b))?["group"]??"";
                foreach(string prefix in new[]{"Land","Mines","Works","Public"}) if(key.StartsWith(prefix)) return prefix;
                return key;
            }
            string Group(JObject b)=>Type(b) switch {
                "wagonyard" or "stock_exchange" or "tenements"=>"Urban",
                "powerstation" or "construction"=>"Development",
                _=>Sector(b) switch {"Land" or "Mines"=>"Rural","Public" or "Transport"=>"Development",_=>"Urban"}
            };
            var row=Row(parent);
            row.style.flexWrap=Wrap.NoWrap;
            row.style.alignItems=Align.FlexStart;
            var rail=new VisualElement();
            rail.style.width=226;
            rail.style.flexShrink=0;
            rail.style.marginRight=9;
            rail.style.backgroundColor=(Color)new Color32(35,38,35,223);
            rail.style.paddingLeft=rail.style.paddingRight=5;
            Edge(rail,new Color32(99,87,67,255));
            row.Add(rail);
            var right=new VisualElement();
            right.style.flexBasis=0;
            right.style.flexGrow=1;
            right.style.minWidth=0;
            row.Add(right);
            VisualElement Line(VisualElement root)
            {
                var line=Row(root);
                line.style.flexWrap=Wrap.NoWrap;
                line.style.marginBottom=2;
                return line;
            }
            Button Key(VisualElement root,string title,Action click,int width=0)
            {
                var key=Control(root,title,click);
                Enamel(key);
                key.style.height=27;
                key.style.fontSize=12;
                key.style.minWidth=0;
                key.style.marginLeft=key.style.marginRight=1;
                key.style.marginTop=key.style.marginBottom=1;
                key.style.paddingLeft=key.style.paddingRight=1;
                key.style.whiteSpace=WhiteSpace.Normal;
                if(width>0)key.style.width=width;
                else {key.style.flexBasis=0;key.style.flexGrow=1;}
                return key;
            }
            var registry=ReportMemory<RegistryState>(parent);
            Action toggleFilters=null;
            var heading=Key(rail,"",()=>toggleFilters(),211);
            heading.name="registry-filter-toggle";
            heading.style.flexDirection=FlexDirection.Row;
            heading.style.justifyContent=Justify.FlexStart;
            heading.style.alignItems=Align.Center;
            heading.style.paddingLeft=7;
            var gradient=Painting("bn-filter-gradient",true);
            if(gradient!=null)
            {
                heading.style.backgroundImage=gradient;
                heading.style.backgroundColor=Color.clear;
                Edge(heading,Color.clear,0,0);
            }
            var chevron=Art(heading,"action-filter-chevron",16,16);
            chevron.style.display=chevron.image==null?DisplayStyle.None:DisplayStyle.Flex;
            chevron.style.marginRight=4;
            var caption=Text(heading,"Filters",15,true);
            caption.pickingMode=PickingMode.Ignore;
            var searchTools=new VisualElement();
            rail.Add(searchTools);
            var typeChip=Key(searchTools,visit.type==null?"":Name("buildings",visit.type)+" ×",()=>{visit.type=null;Navigate("registry");},211);
            typeChip.style.display=visit.type==null?DisplayStyle.None:DisplayStyle.Flex;
            var searchWell=new VisualElement();
            searchWell.style.position=Position.Relative;
            searchTools.Add(searchWell);
            var search=new TextField{value=visit.search};
            search.style.marginLeft=search.style.marginRight=0;
            searchWell.Add(search);
            search.name="registry-search";
            search.textEdition.placeholder="Search…";
            var input=search.Q<VisualElement>("unity-text-input");
            if(input!=null)
            {
                IndustryInset(input,new Color32(24,26,24,255));
                input.style.color=Paper;
                var magnifier=Painting("action-filter-magnifier");
                input.style.paddingLeft=magnifier==null?6:25;
                if(magnifier!=null)
                {
                    var glass=new Image{image=magnifier,pickingMode=PickingMode.Ignore};
                    glass.style.position=Position.Absolute;
                    glass.style.width=glass.style.height=17;
                    glass.style.left=6;
                    glass.style.top=Length.Percent(50);
                    glass.style.marginTop=-8.5f;
                    searchWell.Add(glass);
                }
            }
            var clearSearch=Seal(searchWell,HasPainting("action-close")?"action-close":"ui-ic-close",
                "Clear search",22,()=>{search.value="";search.Focus();});
            clearSearch.name="registry-search-clear";
            clearSearch.AddToClassList("registry-filter-hint");
            clearSearch.style.position=Position.Absolute;
            clearSearch.style.right=5;
            clearSearch.style.top=Length.Percent(50);
            clearSearch.style.marginTop=-11;
            (input??search).style.paddingRight=31;
            var summary=Text(rail,"",13,true);
            summary.style.marginTop=summary.style.marginBottom=2;
            bool grouped=capture!="registry-table" && visit.grouped,desc=registry.descending;
            int sort=registry.sort>=0?registry.sort:grouped?2:7;
            var open=registry.open;
            var choices=visit.picks;
            var matches=new List<Func<JObject,bool>>();
            var refresh=new List<Action>();
            Action redraw=null;
            var titleSurface=Painting("bn-directory-building-title",true)??Lacquer(true);
            var expandIcon=Painting("action-status-expand");
            var slot=Painting("action-plates-normal",true);
            var idleBase=Painting("bn-filter-normal");
            var litBase=Painting("bn-filter-selected");
            var stateFace=Painting("action-reg-surfaces-state",true);
            var stateHover=Painting("action-reg-surfaces-state-hover",true);
            var staffFace=Painting("action-reg-surfaces-employment",true);
            var cashFace=Painting("action-reg-surfaces-reserves",true);
            var buildFace=Painting("action-reg-buttons-brass");
            var buildHover=Painting("action-reg-buttons-brass-hover");
            var buildGlyph=Painting("action-reg-symbols-add");
            var openFace=Painting("action-reg-buttons-pewter");
            var openHover=Painting("action-reg-buttons-pewter-hover");
            var openGlyph=Painting("action-reg-symbols-open");
            void ActionFace(Button button,Texture2D normal,Texture2D hover,Texture2D glyph)
            {
                // CheckBuildRoom can replace the image and disable a build seal after a click.
                if(!button.enabledSelf||normal==null||hover==null||glyph==null)return;
                button.style.backgroundImage=normal;
                button.RegisterCallback<PointerEnterEvent>(_=>{if(button.enabledSelf)button.style.backgroundImage=hover;});
                button.RegisterCallback<PointerLeaveEvent>(_=>{if(button.enabledSelf)button.style.backgroundImage=normal;});
                // Paint on the button itself so the unavailable seal never has an active glyph over it.
                button.generateVisualContent+=context=>{
                    if(!button.enabledSelf)return;
                    var rect=button.contentRect;
                    float radius=Mathf.Min(rect.width,rect.height)*.34f;
                    if(radius<=0)return;
                    var middle=rect.center;
                    var mesh=context.Allocate(4,6,glyph);
                    void Corner(float x,float y,float u,float v)=>mesh.SetNextVertex(new Vertex{
                        position=new Vector3(middle.x+x,middle.y+y,Vertex.nearZ),uv=new Vector2(u,v),tint=Color.white});
                    Corner(-radius,-radius,0,1);Corner(radius,-radius,1,1);
                    Corner(radius,radius,1,0);Corner(-radius,radius,0,0);
                    mesh.SetNextIndex(0);mesh.SetNextIndex(1);mesh.SetNextIndex(2);
                    mesh.SetNextIndex(2);mesh.SetNextIndex(3);mesh.SetNextIndex(0);
                };
            }
            void InsetFace(VisualElement target,Texture2D face)
            {
                if(face==null)return;
                var style=target.style;
                style.backgroundImage=face;
                style.backgroundSize=new BackgroundSize(Length.Percent(100),Length.Percent(100));
                style.unitySliceLeft=style.unitySliceRight=Mathf.RoundToInt(face.width*.16f);
                style.unitySliceTop=style.unitySliceBottom=Mathf.RoundToInt(face.height*.16f);
                style.unitySliceScale=40f/face.width;
                style.unityBackgroundImageTintColor=new Color(1,1,1,.65f);
            }
            void StateFace(Button button)
            {
                InsetFace(button,stateFace);
                if(stateFace==null||stateHover==null)return;
                button.RegisterCallback<PointerEnterEvent>(_=>button.style.backgroundImage=stateHover);
                button.RegisterCallback<PointerLeaveEvent>(_=>button.style.backgroundImage=stateFace);
            }
            void Highlight(Button button,bool selected)
            {
                if(idleBase==null || litBase==null)
                {
                    Edge(button,selected?Brass:(Color)new Color32(87,78,62,255),selected?2:1);
                    return;
                }
                var style=button.style;
                style.backgroundImage=selected?litBase:idleBase;
                style.backgroundColor=Color.clear;
                Edge(button,Color.clear,0,0);
                style.unitySliceLeft=style.unitySliceRight=14;
                style.unitySliceTop=style.unitySliceBottom=14;
                style.unitySliceScale=24f/107f;
            }
            Button Symbol(VisualElement line,Action click)
            {
                var button=Key(line,"",click);
                button.AddToClassList("registry-filter-hint");
                button.style.alignItems=Align.Center;
                button.style.justifyContent=Justify.Center;
                button.style.flexDirection=FlexDirection.Column;
                return button;
            }
            var scope=Line(searchTools);
            var standardScope=Key(scope,"Standard",()=>{registry.goodsSearch=false;redraw();});
            var goodsScope=Key(scope,"Goods",()=>{registry.goodsSearch=true;redraw();});
            standardScope.name="registry-search-standard";
            standardScope.AddToClassList("registry-filter-hint");
            goodsScope.name="registry-search-goods";
            goodsScope.AddToClassList("registry-filter-hint");
            standardScope.tooltip="Search by building, state, owner, status or production method";
            goodsScope.tooltip="Search by goods consumed or produced";
            // Keep the index with this report. A fresh report can have different recipes.
            string CommodityId(string id)=>id.StartsWith("service:",StringComparison.Ordinal)?id.Substring(8):id;
            Dictionary<string,(string name,string search)> commodityNames=null;
            string CommodityName(string id,bool searchTerms=false)
            {
                commodityNames??=new Dictionary<string,(string name,string search)>(StringComparer.Ordinal);
                if(!commodityNames.TryGetValue(id,out var names))
                {
                    string key=CommodityId(id);
                    string good=(string)t.Find("goods",key)?["name"];
                    string display=good??(string)t.Find("services",key)?["name"]??id;
                    // Preserve raw service ids that were searchable before they had display names.
                    names=(display,display!=id && (good==null || id!=key)?display+" "+id:display);
                    commodityNames.Add(id,names);
                }
                return searchTerms?names.search:names.name;
            }
            var recipeTips=new Dictionary<string,string>(StringComparer.Ordinal);
            string BaseRecipe(JObject site)
            {
                string id=(string)site["method"];
                if(string.IsNullOrEmpty(id) || !(view["baseRecipes"]?[id] is JObject recipe))return null;
                if(recipeTips.TryGetValue(id,out string tip))return tip;
                string Lines(string field)
                {
                    var flows=recipe[field];
                    if(!flows.HasValues)return "None";
                    return string.Join(", ",flows.Select(flow=>{
                        string label=CommodityName((string)flow["good"]);
                        return (double?)flow["qty"] is double qty?$"{label}\u00a0×\u00a0{qty:0.###}":label;
                    }));
                }
                return recipeTips[id]="Weekly base per unit of capacity\nProduces   "+Lines("outputs")+"\nConsumes   "+Lines("inputs");
            }
            Dictionary<JObject,string> goodsIndex=null;
            string GoodsText(JObject site)
            {
                if(goodsIndex==null)
                {
                    goodsIndex=new Dictionary<JObject,string>(sites.Count);
                    foreach(var b in sites)
                        goodsIndex.Add(b,string.Join(" ",b["consumes"].Values<string>().Concat(b["makes"].Values<string>())
                            .Where(id=>!string.IsNullOrEmpty(id)).Select(id=>CommodityName(id,true))));
                }
                return goodsIndex[site];
            }
            var layout=Line(searchTools);
            Text(layout,"Grouping",12).style.width=56;
            var byType=Symbol(layout,()=>{visit.grouped=grouped=true;sort=2;desc=true;redraw();});
            var flat=Symbol(layout,()=>{visit.grouped=grouped=false;sort=7;desc=true;redraw();});
            byType.tooltip="Group sites by building type";
            flat.tooltip="Show individual sites in a table";
            for(int i=0;i<3;i++)
            {
                void Bar(Button button,int width)
                {
                    var bar=new VisualElement{pickingMode=PickingMode.Ignore};
                    bar.style.width=width;
                    bar.style.height=3;
                    bar.style.marginTop=bar.style.marginBottom=1;
                    bar.style.backgroundColor=Brass;
                    bar.style.borderTopWidth=1;
                    bar.style.borderTopColor=(Color)new Color32(241,219,162,255);
                    button.Add(bar);
                }
                Bar(byType,22-5*i);
                Bar(flat,22);
            }
            var ids=sites.Select(b=>(string)b["state"]).Distinct().OrderBy(id=>Name("states",id)).ToList();
            var location=new DropdownField(new[]{"Everywhere"}.Concat(ids.Select(id=>Name("states",id))).ToList(),ids.IndexOf(visit.area)+1);
            var stack=new VisualElement();
            stack.Add(location);
            VisualElement guidance=null;
            toggleFilters=()=>{registry.filtersOpen=!registry.filtersOpen;RefreshHeading();};
            void RefreshHeading()
            {
                bool expanded=registry.filtersOpen;
                batch.style.display=guidance.style.display=expanded || selected.Count>0?DisplayStyle.Flex:DisplayStyle.None;
                searchTools.style.display=stack.style.display=expanded?DisplayStyle.Flex:DisplayStyle.None;
                chevron.style.rotate=new Rotate(Angle.Degrees(expanded?0:-90));
                int active=choices.Count(pair=>pair.Value!="All")+(visit.type==null?0:1)+
                    (location.index>0?1:0)+(string.IsNullOrWhiteSpace(search.value)?0:1);
                string arrow=chevron.image!=null?"":expanded?"▼ ":"▶ ";
                bool foldedGoods=!expanded && registry.goodsSearch;
                caption.style.fontSize=foldedGoods?12:15;
                caption.text=arrow+"Filters"+(foldedGoods?" · Goods":"")+(active>0?$" · {active} active":"");
            }
            void Filter(string title,Func<JObject,string> get,params (string label,string icon)[] items)
            {
                var line=Line(stack);
                Text(line,title,12).style.width=56;
                choices.TryAdd(title,"All");
                matches.Add(b=>choices[title]=="All" || choices[title]==get(b));
                foreach(var (label,icon) in new[]{("All","filter-all")}.Concat(items))
                {
                    var chip=Symbol(line,()=>{choices[title]=label;redraw();});
                    string symbol=label=="All"?"action-location-everywhere":title switch {
                        "Owners"=>"action-owners-"+label.ToLowerInvariant(),
                        "Status"=>"action-status-"+icon.Substring(3),
                        "Group"=>"action-filter-"+icon.Substring(3),
                        _=>"action-filter-"+(icon switch {
                            "wheat"=>"farms","g-raw"=>"extraction","factory"=>"factories",
                            "rail"=>"transport","people"=>"town-services",_=>"public"
                        })
                    };
                    int size=title=="Sector"?14:18;
                    var glyph=Art(chip,symbol,size,size);
                    if(glyph.image==null)glyph.image=Painting("ui-ic-"+icon);
                    glyph.pickingMode=PickingMode.Ignore;
                    int total=sites.Where(b=>label=="All"||get(b)==label).Select(Type).Distinct().Count();
                    chip.tooltip=label+" · "+total+" building types";

                    refresh.Add(()=>Highlight(chip,choices[title]==label));
                }
            }
            Filter("Group",Group,("Development","bg-development"),("Rural","bg-rural"),("Urban","bg-urban"));
            Filter("Sector",b=>Sector(b) switch {"Land"=>"Farms and land","Mines"=>"Extraction","Works"=>"Factories",_=>Sector(b)},("Farms and land","wheat"),("Extraction","g-raw"),("Factories","factory"),("Transport","rail"),("Town services","people"),("Public","capitol"));
            Filter("Owners",b=>(string)b["owner"],("Government","own-state"),("Private","own-private"),("Foreign","own-foreign"));
            Filter("Status",Status,("Running","st-running"),("Short of inputs","st-short-inputs"),("Short of staff","st-short-staff"),("Losing money","st-losing"),("Mothballed","st-mothballed"));
            double ReserveRatio(JObject site)=>Math.Clamp((double?)site["reserve"]??0,0,1);
            choices.TryAdd("Reserves","All");
            bool ReserveMatch(JObject site,string mode)
            {
                if(mode=="All")return true;
                double ratio=ReserveRatio(site);
                return mode switch {
                    "Full"=>ratio==1,"Not full"=>ratio<1,"Empty"=>ratio==0,"Partial"=>ratio>0 && ratio<1,
                    _=>false
                };
            }
            matches.Add(site=>ReserveMatch(site,choices["Reserves"]));
            var reserves=Line(stack);
            reserves.style.marginBottom=0;
            var reserveLabel=Text(reserves,"Reserves",12);
            reserveLabel.style.width=56;
            reserveLabel.style.marginTop=reserveLabel.style.marginBottom=0;
            var refinements=Line(stack);
            refinements.style.marginLeft=56;
            void ReserveButton(VisualElement host,string label)
            {
                var chip=Key(host,label,()=>{choices["Reserves"]=label;redraw();});
                chip.AddToClassList("registry-filter-hint");
                chip.name="registry-reserve-"+label.ToLowerInvariant().Replace(' ','-');
                chip.style.height=host==reserves?23:21;
                chip.style.fontSize=11;
                chip.style.whiteSpace=WhiteSpace.NoWrap;
                int total=sites.Where(site=>ReserveMatch(site,label)).Select(Type).Distinct().Count();
                chip.tooltip=label+" · "+total+" building types"+(label=="Not full"?" · Empty or partial cash reserves":"");
                refresh.Add(()=>{
                    string mode=choices["Reserves"];
                    Highlight(chip,mode==label || (label=="Not full" && (mode=="Empty" || mode=="Partial")));
                });
            }
            ReserveButton(reserves,"All");
            ReserveButton(reserves,"Full");
            ReserveButton(reserves,"Not full");
            ReserveButton(refinements,"Empty");
            ReserveButton(refinements,"Partial");
            Key(rail,"Reset filters",()=>{
                visit.type=null;typeChip.style.display=DisplayStyle.None;
                registry.goodsSearch=false;
                search.SetValueWithoutNotify("");
                location.SetValueWithoutNotify(location.choices[0]);
                foreach(var id in choices.Keys.ToList())choices[id]="All";
                redraw();
            },211);
            rail.Add(stack);
            Text(rail,"Bulk actions",15,true);
            var bulk=Line(rail);
            var filtered=sites;
            Key(bulk,"Select filtered",()=>{selected.UnionWith(filtered);SelectionChanged();redraw();});
            Key(bulk,"Clear",()=>{selected.Clear();SelectionChanged();redraw();});
            var warning=Text(rail,"",12,true);
            warning.name="registry-hidden-selection";
            warning.style.marginTop=warning.style.marginBottom=1;
            warning.tooltip="Bulk actions include every selected site, even outside these results. Clear to start a new selection.";
            batch.RemoveFromHierarchy();
            rail.Add(batch);
            batch.style.flexDirection=FlexDirection.Column;
            batch.style.flexWrap=Wrap.NoWrap;
            foreach(var child in batch.Children())
            {
                child.style.width=209;
                child.style.fontSize=13;
                child.style.marginLeft=child.style.marginRight=0;
                child.style.marginBottom=1;
                if(child is Button button)button.style.height=26;
            }
            guidance=Text(rail,"Selections carry across filters and pages. Subsidies cover weekly losses from the treasury.",12);
            guidance.style.marginTop=guidance.style.marginBottom=2;
            var pager=Line(right);
            var scroll=new ScrollView(ScrollViewMode.Horizontal);
            scroll.style.flexShrink=0;
            right.Add(scroll);
            var table=new VisualElement();
            table.style.flexGrow=1;
            table.style.minWidth=1080;
            string Relative(double prod,double? avg)=>avg>0&&double.IsFinite(prod)?(prod/avg.Value-1).ToString("+0.0%;-0.0%;0.0%"):"—";
            double Ratio(List<JObject> set,string key)=>(double?)set[0][key] is double avg && avg>0?Productivity(set)/avg-1:double.NegativeInfinity;
            double Fill(List<JObject> set)=>Sum(set,"need")>0?Math.Min(1,Sum(set,"staff")/Sum(set,"need")):-1;
            double Reserve(List<JObject> set)=>set.Average(ReserveRatio);
            scroll.Add(table);
            int[] summaryWidths={0,0,110,0,184,0,148,148};
            int[] siteWidths={0,146,53,90,53,53,80,75,75,69,64,77,100};
            string OwnerLabel(string owner)=>owner=="Government"?"State":owner;
            Toggle SelectionBox(bool selectedNow,string label)
            {
                var toggle=new Toggle{value=selectedNow,tooltip="Select "+label};
                var box=toggle.Q("unity-checkmark");
                if(box!=null)
                {
                    box.style.backgroundColor=(Color)new Color32(31,40,43,255);
                    Edge(box,new Color32(149,123,76,255),1,2);
                    box.style.unityBackgroundImageTintColor=Brass;
                }
                return toggle;
            }
            double Sum(IEnumerable<JObject> set,string key)=>set.Sum(x=>(double?)x[key]??0);
            static double AnnualProductivity(double staff,double revenue,double inputs)=>
                staff>0?52*(revenue-inputs)/staff:double.NegativeInfinity;
            double Productivity(List<JObject> set)=>AnnualProductivity(Sum(set,"staff"),Sum(set,"revenue"),Sum(set,"inputs"));
            const string firstReport="Awaiting first weekly report";
            bool opening=(int?)view["week"]==0;
            static bool EmptyAccount(JObject site)=>
                ((double?)site["revenue"]??0)==0 && ((double?)site["inputs"]??0)==0 &&
                ((double?)site["wages"]??0)==0 && ((double?)site["profit"]??0)==0;
            (double levels,double staff,bool awaiting,string balance) Totals(List<JObject> subset)
            {
                double levels=0,staff=0,profit=0;
                bool awaiting=opening && subset.Count>0;
                foreach(var site in subset)
                {
                    levels+=(double?)site["levels"]??0;
                    staff+=(double?)site["staff"]??0;
                    profit+=(double?)site["profit"]??0;
                    if(awaiting && !EmptyAccount(site))awaiting=false;
                }
                return (levels,staff*1000,awaiting,subset.Count==0?"—":awaiting?"Awaiting report":$"£{profit:N2}/wk");
            }
            var national=Totals(sites);
            bool nationPending=national.awaiting;
            int unfunded=(int?)view["unfunded"]??0;
            string queueLine=$"Nationwide: {view["queuedLevels"]} queued"+(unfunded>0?$" · {unfunded} unfunded":"");
            string nationalTip=$"Nationwide: {national.staff:N0} staff · Weekly balance: {national.balance}\n"+
                $"Queue: {view["queuedLevels"]} building levels nationwide, including work in progress."+
                (unfunded>0?$" Unfunded projects: {unfunded}.":"");
            void Draw(int offset=0)
            {
                RefreshHeading();
                foreach(var repaint in refresh)repaint();
                Highlight(standardScope,!registry.goodsSearch);
                Highlight(goodsScope,registry.goodsSearch);
                clearSearch.style.display=string.IsNullOrEmpty(search.value)?DisplayStyle.None:DisplayStyle.Flex;
                search.tooltip=registry.goodsSearch?goodsScope.tooltip:standardScope.tooltip;
                Highlight(byType,grouped);
                Highlight(flat,!grouped);
                var activeGrouping=grouped?byType:flat;
                Edge(activeGrouping,new Color32(241,219,162,255),1.5f);
                activeGrouping.style.unityBackgroundImageTintColor=Color.white;
                (grouped?flat:byType).style.unityBackgroundImageTintColor=(Color)new Color32(184,194,209,255);
                // The flexible name column yields space for full state names in site view.
                var widths=grouped?summaryWidths:siteWidths;
                visit.search=search.value;
                visit.area=location.index>0?ids[location.index-1]:null;
                var words=search.value.Split(new[]{' '},StringSplitOptions.RemoveEmptyEntries);
                filtered=sites.Where(b=>{
                    if(visit.type!=null&&Type(b)!=visit.type)return false;
                    if(location.index>0 && ids[location.index-1]!=(string)b["state"] || !matches.All(test=>test(b)))return false;
                    if(words.Length==0)return true;
                    var hay=registry.goodsSearch?GoodsText(b):Title(b)+" "+State(b)+" "+b["owner"]+((string)b["owner"]=="Government"?" state ":" ")+Status(b)+" "+Methods(b);
                    return words.All(w=>hay.IndexOf(w,StringComparison.OrdinalIgnoreCase)>=0);
                }).ToList();
                int outside=selected.Count==0?0:selected.Count-filtered.Count(selected.Contains);
                warning.style.display=outside>0?DisplayStyle.Flex:DisplayStyle.None;
                warning.text=outside>0?$"{outside} selected outside results":"";
                var matching=filtered.Count==sites.Count?national:Totals(filtered);
                summary.text=$"{filtered.Count} {(filtered.Count==1?"site":"sites")} · {matching.levels:N0} levels\n"+
                    $"{(matching.staff<10000?matching.staff.ToString("N0"):Qty(matching.staff))} staff · {matching.balance}\n"+queueLine;
                summary.tooltip=$"All matches across all pages employ {matching.staff:N0} staff. Site counts, levels and weekly balance use the same filters.\n"+
                    (matching.awaiting?firstReport+".\n":"")+nationalTip;
                var rows=filtered.GroupBy(b=>grouped?Type(b):(string)b["id"]).Select(g=>g.ToList()).ToList();
                IComparable Value(List<JObject> set)=>sort switch {
                    0=>Title(set[0]),1=>set.Count==1?State(set[0]):set.Count+" states",2=>Sum(set,"levels"),
                    3=>Methods(set[0]),4=>Fill(set),5=>Reserve(set),6=>Productivity(set),7=>Sum(set,"profit"),
                    8=>Ratio(set,"typeAverage"),9=>Ratio(set,"worldAverage"),
                    10=>(string)set[0]["owner"] switch {"Government"=>2,"Foreign"=>1,_=>0},
                    _=>Array.IndexOf(new[]{"Running","Short of inputs","Short of staff","Losing money","Mothballed"},Status(set[0]))
                };
                rows=(desc?rows.OrderByDescending(Value):rows.OrderBy(Value)).ThenBy(x=>Title(x[0])).ToList();
                table.Clear();pager.Clear();
                int page=grouped?12:15;
                registry.offset=offset=Math.Clamp(offset,0,Math.Max(0,(rows.Count-1)/page*page));
                registry.sort=sort;
                registry.descending=desc;
                bool empty=rows.Count==0;
                right.style.alignSelf=empty?Align.Stretch:Align.Auto;
                pager.style.flexGrow=empty?1:0;
                scroll.style.display=empty?DisplayStyle.None:DisplayStyle.Flex;
                if(empty)
                {
                    var emptyMessage=Text(pager,"No matching buildings",16);
                    emptyMessage.name="registry-page";
                    emptyMessage.style.marginTop=emptyMessage.style.marginBottom=0;
                    emptyMessage.style.flexGrow=1;
                    emptyMessage.style.unityTextAlign=TextAnchor.MiddleCenter;
                    emptyMessage.style.color=(Color)new Color32(184,177,158,255);
                    emptyMessage.style.alignSelf=Align.Stretch;
                    return;
                }
                Key(pager,"Previous",()=>Draw(offset-page),81).SetEnabled(offset>0);
                var count=Text(pager,$"{offset+1}–{Math.Min(offset+page,rows.Count)} of {rows.Count} "+(grouped?"building types":"sites"),14,true);
                count.style.flexGrow=1;
                count.style.unityTextAlign=TextAnchor.MiddleCenter;
                Key(pager,"Next",()=>Draw(offset+page),81).SetEnabled(offset+page<rows.Count);
                var header=Line(table);
                var titles=new[]{"Name","State","Levels","Methods","Staff","Cash","Productivity","Balance/wk","Profitability","Prof. vs all","Owner","Status","Actions"};
                if(grouped)titles[7]="Weekly balance";
                foreach(int at in grouped?new[]{0,2,4,6,7}:new[]{0,1,10,2,3,4,5,7,8,9,6,11,12})
                {
                    string title=titles[at];
                    if(at==12){Text(header,title,13,true).style.width=widths[at];continue;}
                    var column=Key(header,title,()=>{
                        desc=sort==at?!desc:at>=2;sort=at;Draw();
                    },widths[at]);
                    var strip=Painting(sort==at?"bn-directory-sort-selected":"bn-directory-sort-normal");
                    if(strip!=null)
                    {
                        Edge(column,Color.clear,0,0);
                        column.style.backgroundImage=strip;
                        column.style.unitySliceLeft=column.style.unitySliceRight=10;
                        column.style.unitySliceTop=column.style.unitySliceBottom=8;
                        column.style.unitySliceScale=24f/52f;
                    }
                    column.style.whiteSpace=WhiteSpace.NoWrap;
                    column.style.height=32;
                    column.tooltip="Sort by "+title;
                    if(sort==at)
                    {
                        column.style.color=Brass;
                        var sortIcon=Painting(desc?"action-status-sort-down":"action-status-sort-up");
                        if(sortIcon==null)column.text=title+(desc?" ▼":" ▲");
                        else
                        {
                            column.style.paddingRight=13;
                            var indicator=new Image{image=sortIcon,pickingMode=PickingMode.Ignore};
                            indicator.style.position=Position.Absolute;
                            indicator.style.width=indicator.style.height=10;
                            indicator.style.right=2;
                            indicator.style.top=Length.Percent(50);
                            indicator.style.marginTop=-5;
                            column.Add(indicator);
                        }
                        column.style.fontSize=at==2||at==7||at==8||at==9||at==6?10.5f:12;
                        column.tooltip+=desc?" · Descending":" · Ascending";
                    }
                    if(grouped)column.style.fontSize=15;
                }
                int num=0;
                var pinnedSites=Pins.Where(x=>(string)x["route"]=="site").Select(x=>(string)x["id"]).ToHashSet();
                foreach(var set in rows.Skip(offset).Take(page))
                {
                    var first=set[0];
                    string type=Type(first),key=(grouped?"group:"+type:"site:"+first["id"]);
                    if(expandFirst){open.Add(key);expandFirst=false;}
                    var entry=Line(table);
                    IndustryInset(entry,num++%2==0?new Color32(43,43,39,246):new Color32(33,35,34,246));
                    var tick=SelectionBox(set.All(selected.Contains),Title(first));
                    tick.showMixedValue=!tick.value && set.Any(selected.Contains);
                    tick.RegisterValueChangedCallback(e=>{
                        if(e.newValue) selected.UnionWith(set);else selected.ExceptWith(set);
                        tick.showMixedValue=false;SelectionChanged();Draw(offset);
                    });
                    entry.Add(tick);
                    bool expanded=open.Contains(key);
                    string marker=expandIcon!=null?"":expanded?"▼":"▶";
                    Button disclosure=null;
                    if(!grouped)
                    {
                        disclosure=Key(entry,marker,()=>{if(!open.Add(key))open.Remove(key);Draw(offset);},18);
                        disclosure.tooltip="Show production process";
                    }
                    var name=Key(entry,(grouped&&expandIcon==null?marker+" ":"")+Title(first),()=>{
                        if(!grouped){Navigate("site",(string)first["id"]);return;}
                        if(!open.Add(key))open.Remove(key);
                        Draw(offset);
                    });
                    name.style.height=grouped?51:39;
                    name.style.backgroundImage=titleSurface;
                    var landscape=Painting("action-reg-vignettes-pan-"+type,true)
                        ??Painting(BuildingPaintingKey(type),large:true,tilePixels:236);
                    if(landscape!=null)
                    {
                        var backdrop=RegistryScene(landscape);
                        backdrop.pickingMode=PickingMode.Ignore;
                        backdrop.style.position=Position.Absolute;
                        backdrop.style.right=backdrop.style.top=backdrop.style.bottom=1;
                        backdrop.style.width=Length.Percent(grouped?52:42);
                        backdrop.style.opacity=.87f;
                        name.Add(backdrop);
                        // Percentage padding resolves against the entire row, not the button.
                        float reserved=grouped?.49f:.38f;
                        name.RegisterCallback<GeometryChangedEvent>(e=>{
                            if(e.newRect.width!=e.oldRect.width)name.style.paddingRight=e.newRect.width*reserved;
                        });
                    }
                    if(expandIcon!=null)
                    {
                        var arrow=new Image{image=expandIcon,pickingMode=PickingMode.Ignore};
                        arrow.style.width=arrow.style.height=13;
                        arrow.style.position=Position.Absolute;
                        arrow.style.left=grouped?4:1;
                        arrow.style.top=Length.Percent(50);
                        arrow.style.marginTop=-6.5f;
                        if(expanded)arrow.style.rotate=new Rotate(Angle.Degrees(90));
                        if(grouped)name.style.paddingLeft=21;
                        (disclosure??name).Add(arrow);
                    }
                    name.style.fontSize=grouped?19:14;
                    name.style.unityTextAlign=TextAnchor.MiddleLeft;
                    if(grouped && expanded)
                    {
                        name.AddToClassList("registry-expanded-type");
                        // NativeHints reads the square portrait only for the expanded tooltip.
                        var portrait=Art(entry,BuildingPaintingKey(type),36,36);
                        portrait.name="registry-type-portrait";
                        portrait.style.display=DisplayStyle.None;
                        string[] GroupIds(string field)=>set.SelectMany(site=>site[field].Values<string>())
                            .Where(id=>!string.IsNullOrEmpty(id)).Distinct().ToArray();
                        string GroupGoods(string[] ids)=>ids.Length==0?"None":string.Join(", ",ids.Select(id=>CommodityName(id)).Distinct());
                        var produces=GroupIds("makes");
                        var consumes=GroupIds("consumes");
                        name.userData=new[]{produces.Select(CommodityId).Distinct().ToArray(),consumes.Select(CommodityId).Distinct().ToArray()};
                        string target=set.All(site=>(double?)site["need"]!=null)
                            ?$"Active staffing target {Sum(set,"need")*1000:N0}\n":"";
                        bool mixed=set.Any(site=>(string)site["method"]!=(string)first["method"]);
                        string methodSummary=mixed?"Mixed · "+string.Join(" / ",set.GroupBy(site=>(string)site["method"]).Select(group=>Methods(group.First())).Where(m=>m.Length>0).Distinct()):Methods(first);
                        string recipe=mixed?null:BaseRecipe(first);
                        recipe??=$"Produces   {GroupGoods(produces)}\nConsumes   {GroupGoods(consumes)}";
                        name.tooltip=$"{Title(first)} · Collapse sites and production\n"+
                            $"{set.Count} {(set.Count==1?"site":"sites")} · {Sum(set,"levels"):N0} levels · {Sum(set,"staff")*1000:N0} employed\n"+target+
                            $"£{Sum(set,"cash"):N2} held\n{recipe}\n"+
                            "Methods   "+(string.IsNullOrEmpty(methodSummary)?"—":methodSummary);
                    }
                    else name.tooltip=Title(first)+(grouped?" · Show sites and production":" · Open building");
                    ContextLink(name,grouped?"type":"site",grouped?type:(string)first["id"]);
                    void Cell(string value,int at,string tip="")
                    {
                        var text=Text(entry,value,grouped?15:12,at==6);
                        text.style.width=widths[at];
                        text.style.marginLeft=text.style.marginRight=1;
                        text.tooltip=string.IsNullOrEmpty(tip)?value:tip;
                        if(at==4||at==5)
                        {
                            double ratio=at==4?Fill(set):Reserve(set);
                            IndustryInset(text,new Color32(26,24,21,255));
                            if(ratio>=0)InsetFace(text,at==4?staffFace:cashFace);
                            text.style.paddingBottom=4;
                            text.style.height=grouped?33:25;
                            var meter=new VisualElement{pickingMode=PickingMode.Ignore};
                            meter.style.position=Position.Absolute;
                            meter.style.left=meter.style.bottom=0;
                            meter.style.height=4;
                            meter.style.width=Length.Percent(Mathf.Clamp01((float)ratio)*100);
                            meter.style.backgroundColor=at==4?(Color)new Color32(81,171,183,255):Brass;
                            text.Add(meter);
                        }
                        text.style.whiteSpace=WhiteSpace.Normal;
                        text.style.unityTextAlign=TextAnchor.MiddleCenter;
                    }
                    void SaleButton(VisualElement row,JObject site,JObject offer)
                    {
                        var ownerButton=Key(row,OwnerLabel((string)site["owner"]),()=>{saleOrder(site);Draw(offset);},siteWidths[10]);
                        bool? listingOrder=pendingIntent(site,"privatize");
                        ownerButton.tooltip=(bool)offer["forced"]?"Sale required by law":(bool)offer["blocked"]?"Privatization prohibited":
                            listingOrder==true?"Sale queued · Withdraw from sale":
                            listingOrder==false?"Withdrawal queued · Privatize state levels":
                            (bool)offer["on"]?"Withdraw from sale":"Privatize state levels";
                        ownerButton.SetEnabled(!(bool)offer["forced"]&&!(bool)offer["blocked"]&&!session.Ended);
                        if(listingOrder??(bool)offer["on"])Edge(ownerButton,Brass);
                    }
                    bool groupPending=nationPending || (opening && set.All(EmptyAccount));
                    VisualElement actionRow=entry;
                    if(grouped)
                    {
                        Cell(Sum(set,"levels").ToString("N0"),2,"Total built levels");
                        double employed=Sum(set,"staff")*1000,needed=Sum(set,"need")*1000;
                        Cell(needed>0?$"{employed:N0}  ({Fill(set):P0})":$"{employed:N0}",4,$"{employed:N0} employed / {needed:N0} needed");
                        var productivity=Productivity(set);
                        Cell(groupPending||!double.IsFinite(productivity)?"—":$"£{productivity:N2}",6,
                            groupPending?firstReport:"Annual value added per 1,000 workers");
                        Cell(groupPending?"—":$"£{Qty(Sum(set,"profit"))}",7,
                            groupPending?firstReport:$"Weekly balance £{Sum(set,"profit"):N2} · Revenue £{Sum(set,"revenue"):N2} less inputs and wages, plus subsidies less licence fees");
                        if(!expanded)continue;
                        actionRow=Line(table);
                        actionRow.style.flexWrap=Wrap.Wrap;
                        Text(actionRow,$"{set.Count} {(set.Count==1?"site":"sites")} · Sort types by",12,true);
                        foreach(int field in new[]{1,10,3,5,8,9,11})
                        {
                            string label=field switch {8=>"vs type",9=>"vs all",_=>titles[field]};
                            Key(actionRow,label+(sort==field?(desc?" ▼":" ▲"):""),()=>{
                                desc=sort==field?!desc:field>=2;sort=field;Draw();
                            },82);
                        }
                        Text(actionRow,"Group actions",12,true).style.marginLeft=StyleKeyword.Auto;
                    }
                    else
                    {
                        if(set.Count==1)
                        {
                            var stateKey=Key(entry,State(first),()=>Navigate("state",(string)first["state"],1),widths[1]);
                            stateKey.tooltip=State(first);
                            StateFace(stateKey);
                        }
                        else Cell(set.Count+" sites",1,string.Join(", ",set.Select(State)));
                        var owners=set.Select(b=>(string)b["owner"]).Distinct().ToList();
                        if(first["sale"] is JObject offer)SaleButton(entry,first,offer);
                        else Cell(owners.Count==1?OwnerLabel(owners[0]):"Mixed",10,string.Join(", ",owners));
                        double queued=Sum(set,"queued");
                        Cell(Sum(set,"levels").ToString("N0")+(queued>0?" +"+queued:""),2,"Built levels + levels under construction");
                        var plates=Line(entry);
                        string flatRecipe=BaseRecipe(first);
                        plates.style.width=widths[3]+2;
                        int plateWidth=21;
                        int plateHeight=25;
                        foreach(var id in (first["plates"]?.Values<string>()??((string)first["method"]??"").Split('+')).Take(4))
                        {
                            var mount=new VisualElement();
                            mount.style.width=plateWidth;mount.style.height=plateHeight;
                            plates.Add(mount);
                            string emblem=id switch {
                                "construction.iron_framing"=>"action-reg-method-variants-iron-frame",
                                "farm.secondary.apple_orchards"=>"action-reg-method-variants-fruit",
                                "plots.base.subsistence_farming"=>"action-reg-method-variants-subsistence",
                                "farm.open_fields"=>"action-reg-methods-planting",
                                "shipyard.wooden_sail"=>"action-reg-methods-ship",_=>null
                            };
                            var icon=Art(mount,emblem!=null&&paintings?[emblem]!=null?emblem:"pm-"+id,plateWidth,plateHeight);
                            MarkEmptyStep(mount,id);
                            if(icon.image==null)icon.image=Painting("ui-ic-gear-run")??Painting("ui-ic-grid");
                            if(slot==null)Edge(icon,new Color32(101,88,62,255));
                            else
                            {
                                mount.style.backgroundImage=slot;
                                mount.style.alignItems=Align.Center;
                                mount.style.justifyContent=Justify.Center;
                                icon.style.width=plateWidth-4;
                                icon.style.height=plateHeight-4;
                            }
                            icon.tooltip=(string)(t.Find("methods",id)??t.Find("methodsteps",id))?["name"]??Methods(first);
                            if(flatRecipe!=null)icon.tooltip+="\n"+flatRecipe;
                            icon.AddToClassList(PressSurface);
                            icon.RegisterCallback<ClickEvent>(_=>OpenBuildingType(type));
                            icon.pickingMode=PickingMode.Position;
                        }
                        Cell(Fill(set)>=0?$"{Fill(set):P0}":"—",4,$"{Sum(set,"staff")*1000:N0} employed / {Sum(set,"need")*1000:N0} needed");
                        Cell($"{Reserve(set):P0}",5,$"£{Sum(set,"cash"):N2} held · average share of target reserves");
                        if(groupPending)
                        {
                            Cell("—",7,firstReport);
                            Cell("—",8,firstReport);
                            Cell("—",9,firstReport);
                            Cell("—",6,firstReport);
                        }
                        else
                        {
                            Cell($"£{Qty(Sum(set,"profit"))}",7,$"Weekly balance £{Sum(set,"profit"):N2} · Revenue £{Sum(set,"revenue"):N2} less inputs and wages, plus subsidies less licence fees");
                            var productivity=Productivity(set);
                            Cell(Relative(productivity,(double?)first["typeAverage"]),8,"Productivity compared with the worldwide average for this building type");
                            Cell(Relative(productivity,(double?)first["worldAverage"]),9,"Productivity compared with all buildings worldwide");
                            Cell(double.IsNegativeInfinity(productivity)?"—":$"£{productivity:N2}",6,"Annual value added per 1,000 workers");
                        }
                        var statuses=set.Select(Status).Distinct().ToList();
                        Cell(statuses.Count==1?statuses[0]:"Mixed",11,string.Join(", ",statuses));
                    }
                    var tools=Line(actionRow);
                    tools.style.width=siteWidths[12];
                    var best=first;
                    foreach(var candidate in set)
                        if(Nullable.Compare((double?)candidate["profit"],(double?)best["profit"])>0)best=candidate;
                    bool watched=pinnedSites.Contains((string)best["id"]);
                    Seal(tools,watched?"action-pinned":"action-pin","Pin highest earning site",23,
                        ()=>Pin("site",(string)best["id"],Title(best)+" · "+State(best)),watched);
                    Seal(tools,"action-registry","Select only these sites for bulk actions",23,()=>{
                        selected.Clear();selected.UnionWith(set);SelectionChanged();Draw(offset);
                    });
                    ActionFace(BuildSeal(tools,type,set.Count==1?(string)first["state"]:null,"Build "+Title(first),23),buildFace,buildHover,buildGlyph);
                    ActionFace(Seal(tools,"action-manage","Open "+Title(first)+" in "+State(first),23,()=>Navigate("site",(string)first["id"])),openFace,openHover,openGlyph);
                    if(!open.Contains(key))continue;
                    foreach(var b in set)
                    {
                        var child=new VisualElement();
                        IndustryInset(child,new Color32(29,30,28,245));
                        child.style.marginLeft=22;
                        child.style.marginBottom=3;
                        child.style.paddingLeft=child.style.paddingRight=6;
                        child.style.paddingTop=child.style.paddingBottom=3;
                        table.Add(child);
                        var detail=Line(child);
                        detail.style.alignItems=Align.Center;
                        detail.style.flexWrap=Wrap.Wrap;
                        var check=SelectionBox(selected.Contains(b),Title(b)+" · "+State(b));
                        check.RegisterValueChangedCallback(e=>{if(e.newValue)selected.Add(b);else selected.Remove(b);SelectionChanged();Draw(offset);});
                        detail.Add(check);
                        string sid=(string)b["state"];
                        var stateButton=Key(detail,State(b),()=>Navigate("state",sid,1),154);
                        stateButton.style.minHeight=27;
                        stateButton.style.height=StyleKeyword.Auto;
                        StateFace(stateButton);
                        if(grouped && b["sale"] is JObject siteOffer)SaleButton(detail,b,siteOffer);
                        void Commodity(string good)
                        {
                            var art=Art(detail,"g-"+CommodityId(good),20,20);
                            art.tooltip=CommodityName(good);
                            art.pickingMode=PickingMode.Position;
                            art.AddToClassList(PressSurface);
                            art.RegisterCallback<ClickEvent>(_=>Navigate("good",good));
                            ContextLink(art,"good",good,sid);
                        }
                        foreach(var good in b["consumes"].Values<string>())Commodity(good);
                        if(!b["consumes"].HasValues)Text(detail,"No inputs",12);
                        if(expandIcon==null)Text(detail," → ",13,true);
                        else
                        {
                            var flow=new Image{image=expandIcon,pickingMode=PickingMode.Ignore};
                            flow.style.width=flow.style.height=13;
                            flow.style.flexShrink=0;
                            flow.style.marginLeft=flow.style.marginRight=4;
                            detail.Add(flow);
                        }
                        foreach(var good in b["makes"].Values<string>())Commodity(good);
                        if(!b["makes"].HasValues)Text(detail,"No output",12);
                        var method=Key(detail,(grouped?"Methods · ":"")+Methods(b),()=>Navigate("site",(string)b["id"]));
                        method.style.maxWidth=380;
                        method.style.minWidth=96;
                        method.style.minHeight=38;
                        method.style.height=StyleKeyword.Auto;
                        method.style.marginLeft=method.style.marginRight=8;
                        method.tooltip=BaseRecipe(b) is string siteRecipe?method.text+"\n"+siteRecipe:method.text;

                        void Figure(string value,string tip,int width,double? ratio=null,bool money=false,bool firstFigure=false)
                        {
                            var box=new VisualElement{tooltip=tip};
                            IndustryInset(box,new Color32(26,24,21,255));
                            if(ratio>=0)InsetFace(box,money?cashFace:staffFace);
                            box.style.width=width;
                            box.style.height=27;
                            box.style.flexShrink=0;
                            box.style.marginRight=5;
                            if(firstFigure)box.style.marginLeft=StyleKeyword.Auto;
                            box.style.justifyContent=Justify.Center;
                            detail.Add(box);
                            if(ratio>0)
                            {
                                var bar=new VisualElement{pickingMode=PickingMode.Ignore};
                                bar.style.position=Position.Absolute;
                                bar.style.left=bar.style.bottom=0;
                                bar.style.height=4;
                                bar.style.width=Length.Percent(Mathf.Clamp01((float)ratio.Value)*100);
                                bar.style.backgroundColor=money?Brass:(Color)new Color32(81,171,183,255);
                                box.Add(bar);
                            }
                            var label=Text(box,value,12,true);
                            label.pickingMode=PickingMode.Ignore;
                            label.style.unityTextAlign=TextAnchor.MiddleCenter;
                            label.style.paddingBottom=4;
                        }
                        double built=(double?)b["levels"]??0,waiting=(double?)b["queued"]??0;
                        double? limit=(double?)b["limit"],staff=(double?)b["staff"]*1000,need=(double?)b["need"]*1000;
                        double? cash=(double?)b["cash"],reserve=(double?)b["reserve"];
                        Figure($"Lv {built:N0}"+(waiting>0?$" +{waiting:N0}":""),
                            $"{built:N0} built · {waiting:N0} under construction"+(limit.HasValue?$" · Level limit {limit:N0}":""),92,firstFigure:true);
                        Figure(staff.HasValue?"Staff "+Qty(staff.Value):"Staff —",
                            (staff.HasValue?$"{staff:N0} employed":"Employment unavailable")+(need>0?$" / {need:N0} needed":""),
                            104,(double?)b["staffFill"]);
                        Figure((grouped?"Cash ":"")+(cash.HasValue?"£"+Qty(cash.Value):"£—"),
                            (cash.HasValue?$"£{cash:N2} held":"Cash unavailable")+(reserve.HasValue?$" · {ReserveRatio(b):P0} of target reserves":""),
                            grouped?135:93,reserve,true);
                        string staffing=((double?)b["staffFill"])?.ToString("0%")??"—";
                        var status=Text(detail,$"Owner {b["owner"]} · Status {Status(b)} · Staff {staffing} · Run {(double?)b["run"]:0%}",12);
                        status.style.width=248;
                        status.style.whiteSpace=WhiteSpace.Normal;
                        if(grouped)
                        {
                            string siteId=(string)b["id"];
                            bool pinned=pinnedSites.Contains(siteId);
                            Seal(detail,pinned?"action-pinned":"action-pin","Pin "+Title(b)+" in "+State(b),24,
                                ()=>Pin("site",siteId,Title(b)+" · "+State(b)),pinned);
                            ActionFace(Seal(detail,"action-manage","Open "+Title(b)+" in "+State(b),24,
                                ()=>Navigate("site",siteId)),openFace,openHover,openGlyph);
                        }
                        ActionFace(BuildSeal(detail,type,sid,"Build in "+State(b),24),buildFace,buildHover,buildGlyph);
                        string listing=b["sale"] is JObject sale?" · "+((bool)sale["blocked"]?"Private investment prohibited":(bool)sale["forced"]?"Sale required by law":(bool)sale["on"]?"For sale":"Unlisted")+" · "+sale["levels"]+" state levels "+sale["wait"]:"";
                        string account=groupPending || (opening && EmptyAccount(b))?firstReport:
                            $"Revenue £{(double?)b["revenue"]:N2} · Wages £{(double?)b["wages"]:N2} · Balance £{(double?)b["profit"]:N2}";
                        if(pendingIntent(b,"privatize") is bool offerOn)listing+=offerOn?" · Sale queued":" · Withdrawal queued";
                        if(pendingIntent(b,"subsidy") is bool subsidyOn)listing+=subsidyOn?" · Start subsidy queued":" · Stop subsidy queued";
                        if(grouped)
                        {
                            bool pending=groupPending || (opening && EmptyAccount(b));
                            double output=pending?double.NegativeInfinity:AnnualProductivity(
                                (double?)b["staff"]??0,(double?)b["revenue"]??0,(double?)b["inputs"]??0);
                            string value=double.IsFinite(output)?$"£{output:N2}":"—";
                            var comparison=Text(child,$"Productivity {value} · vs worldwide type average {Relative(output,(double?)b["typeAverage"])} · vs all buildings {Relative(output,(double?)b["worldAverage"])} · Cash reserves {ReserveRatio(b):P0}",12);
                            comparison.style.marginLeft=24;
                            comparison.style.whiteSpace=WhiteSpace.Normal;
                        }
                        var financial=Text(child,$"{account} · {((bool)b["subsidised"]?"Subsidised":"No subsidy")}{listing}",12,true);
                        financial.style.marginLeft=24;
                        financial.style.whiteSpace=WhiteSpace.Normal;
                        financial.style.color=Brass;
                    }
                }
            }
            redraw=()=>Draw();
            search.RegisterValueChangedCallback(_=>Draw());
            location.RegisterValueChangedCallback(_=>Draw());
            Draw(registry.offset);
        }

        void Industry(string route,JObject view,IndustryVisit retained)
        {
            string Units(double value){
                if(value>=.0005&&value<.005)return "<0.01";
                return value.ToString(Math.Abs(value)<10&&value!=Math.Truncate(value)?"N2":"N0",System.Globalization.CultureInfo.InvariantCulture);
            }
            var panel = Panel();
            var t = setup.Tables;
            string layoutRoute=GoodsLayoutCheck?
                Environment.GetEnvironmentVariable("LEDGER_UI_ROUTE"):null;
            var states = view["states"].Values<string>().ToList();
            string Name(string table,string id) => (string)t.Find(table,id)?["name"] ?? id;
            string State(string id) => Name("states",id);
            var selection = (string)view["selection"];
            if (states.Count == 0) { Text(panel, "No states under your control."); return; }
            var feedbackLine = Text(panel, "", 14, true);
            feedbackLine.style.marginTop=feedbackLine.style.marginBottom=0;
            feedbackLine.style.minHeight=0;
            void Queue(string kind, object args, string label)
            {
                if(session.Ended || session.DisplayDay.Week!=(int)view["week"])
                    throw new InvalidOperationException("Refresh the panel before placing an order.");
                session.Issue(JObject.FromObject(new {kind, nation, args}));
                pending = feedbackLine.text = label + " queued for settlement.";
            }
            void Submit(string kind, object args, string label)
            {
                try { Queue(kind,args,label); }
                catch (Exception e) { feedbackLine.text = "Order failed. " + e.Message; }
            }
            var sites = view["sites"].OfType<JObject>();
            if (route == "registry")
            {
                var selected = new HashSet<JObject>();
                var batch = Row(panel);
                var count = Text(batch, "0 selected   ");
                // A later reversal supersedes the earlier request, without changing settled site data.
                var intents=new Dictionary<(string site,string kind),bool>();
                ILookup<string,JObject> subsidySites=null;
                foreach(var cmd in session.PendingOrders)
                {
                    if((string)cmd["nation"]!=nation || (string)cmd["kind"]!="nudge" ||
                        !(cmd["args"] is JObject payload) || payload["on"]?.Type!=JTokenType.Boolean)continue;
                    string intent=(string)payload["kind"];
                    if(intent!="privatize" && intent!="subsidy")continue;
                    bool requested=(bool)payload["on"];
                    if((string)payload["building"] is string siteId)
                        intents[(siteId,intent)]=requested;
                    else if(intent=="subsidy" && (string)payload["type"] is string targetType)
                    {
                        // A national order rewrites all local sites of this type at settlement.
                        // Later site orders can still reverse individual requests.
                        subsidySites??=sites.ToLookup(site=>(string)site["type"]);
                        foreach(var target in subsidySites[targetType])
                            intents[((string)target["id"],intent)]=requested;
                    }
                }
                bool? Queued(JObject b,string kind)=>intents.TryGetValue(((string)b["id"],kind),out bool value)?value:(bool?)null;
                bool Listed(JObject b)=>Queued(b,"privatize")??(bool)b["sale"]["on"];
                if(intents.Count>0)
                {
                    int offers=0,withdrawals=0,starts=0,stops=0;
                    foreach(var entry in intents)
                        if(entry.Key.kind=="privatize"){if(entry.Value)offers++;else withdrawals++;}
                        else if(entry.Value)starts++;else stops++;
                    var receipts=new List<string>();
                    if(offers>0)receipts.Add($"Offer for sale × {offers}");
                    if(withdrawals>0)receipts.Add($"Withdraw from sale × {withdrawals}");
                    if(starts>0)receipts.Add($"Start subsidy × {starts}");
                    if(stops>0)receipts.Add($"Stop subsidy × {stops}");
                    feedbackLine.text="Queued · "+string.Join(" · ",receipts);
                }
                void Subsidise(bool on)
                {
                    int sent = 0;
                    try
                    {
                        foreach (var b in selected)
                        {
                            if(Queued(b,"subsidy")==on)continue;
                            Queue("nudge", new {kind="subsidy", building=(string)b["id"], on,
                                buildingName=Name("buildings",(string)b["type"])}, "Subsidy change");
                            intents[((string)b["id"],"subsidy")]=on;
                            sent++;
                        }
                        pending = feedbackLine.text = $"{sent} orders queued to {(on ? "start" : "stop")} subsidies.";
                    }
                    catch (Exception e) { feedbackLine.text = $"{sent} orders queued. " + e.Message; }
                }
                var registry=ReportMemory<RegistryState>(panel);
                string restoreReview=registry.review;
                var preview = new VisualElement();
                void CloseReview()
                {
                    registry.review=null;
                    preview.Clear();
                }
                panel.Add(preview);
                void ReviewSubsidies()
                {
                    CloseReview();
                    registry.review="Subsidies";
                    var names=selected.Select(b=>Name("buildings",(string)b["type"])).Distinct();
                    Text(preview,$"Subsidy for {selected.Count} {(selected.Count==1?"building":"buildings")} · "+string.Join(", ",names),16,true);
                    Text(preview,"The treasury covers each selected building’s weekly losses under Subsidies so it can retain staff and wages, regardless of ownership. Railways and ports start subsidised. The coin on a type row changes every site of that type.",14).style.whiteSpace=WhiteSpace.Normal;
                    var actions=Row(preview);
                    Control(actions,"Start subsidy",()=>{Subsidise(true);CloseReview();}).SetEnabled(selected.Any(b=>Queued(b,"subsidy")!=true));
                    Control(actions,"Stop subsidy",()=>{Subsidise(false);CloseReview();}).SetEnabled(selected.Any(b=>Queued(b,"subsidy")!=false));
                    BindBack(Control(actions,"Back",CloseReview),CloseReview);
                    Decorate(preview);
                }
                var subsidies=Control(batch,"Subsidy",ReviewSubsidies);
                void ChangeSale(JObject b,bool on)
                {
                    Queue("nudge",new {kind="privatize",building=(string)b["id"],buildingName=Name("buildings",(string)b["type"]),on},"Sale");
                    intents[((string)b["id"],"privatize")]=on;
                }
                void ReviewSales()
                {
                    CloseReview();
                    registry.review="Sales";
                    var eligible=selected.Where(b=>b["sale"] is JObject sale && !(bool)sale["forced"] && !(bool)sale["blocked"]).ToList();
                    Text(preview,$"{eligible.Count} of {selected.Count} {(selected.Count==1?"site":"sites")} can change. Sales include future state levels. The investment pool buys profitable levels at month end as funds allow. Withdrawing preserves unsold state levels.",14).style.whiteSpace=WhiteSpace.Normal;
                    var actions=Row(preview);
                    foreach(bool on in new[]{true,false})
                    {
                        var targets=eligible.Where(b=>Listed(b)!=on).ToList();
                        Control(actions,(on?"Offer for sale":"Withdraw from sale")+" ("+targets.Count+")",()=>{
                            int sent=0;
                            try
                            {
                                foreach(var b in targets)
                                {
                                    if(Listed(b)==on)continue;
                                    ChangeSale(b,on);
                                    sent++;
                                }
                                pending=feedbackLine.text=sent+" sale orders queued.";
                                CloseReview();
                            }
                            catch(Exception e){ feedbackLine.text=sent+" orders queued. "+e.Message; }
                        }).SetEnabled(targets.Count>0);
                    }
                }
                void ReviewMethods()
                {
                    CloseReview();
                    registry.review="Methods";
                    if(selected.Select(b=>(string)b["type"]).Distinct().Count()!=1)
                    {
                        Text(preview,"Select buildings of one type to switch production methods together.");
                        return;
                    }
                    var choices=selected.SelectMany(b=>b["options"].Select(o=>(site:b,option:o)))
                        .GroupBy(x=>(string)x.option["id"]).OrderBy(g=>g.Key).ToList();
                    if(choices.Count==0) Text(preview,"No unlocked alternative for these sites.");
                    foreach(var group in choices)
                    {
                        string title=(string)group.First().option["name"]??group.Key;
                        var row=Row(preview);
                        Control(row,"Apply "+title+" to "+group.Count()+" of "+selected.Count,()=>{
                            int sent=0;
                            try
                            {
                                foreach(var x in group)
                                {
                                    Queue("set_method",new {building=(string)x.site["id"],method=(string)x.option["method"],
                                        methodName=title,buildingName=Name("buildings",(string)x.site["type"])},"Method");
                                    sent++;
                                }
                                pending=feedbackLine.text=sent+" method orders queued.";
                                CloseReview();
                            }
                            catch(Exception e){ feedbackLine.text=sent+" orders queued. "+e.Message; }
                        });
                        var needs=group.SelectMany(x=>x.option["requires"].Values<string>()).Distinct().ToList();
                        if(needs.Count>0) Text(row,"Includes "+string.Join(", ",needs),15);
                    }
                }
                void ShowMethods(){ ReviewMethods();BindBack(Control(preview,"Back",CloseReview),CloseReview);Decorate(preview); }
                void ShowSales(){ ReviewSales();BindBack(Control(preview,"Back",CloseReview),CloseReview);Decorate(preview); }
                var methods=Control(batch,"Switch method",ShowMethods);
                var sales=Control(batch,"Privatize",ShowSales);
                void UpdateSelection()
                {
                    CloseReview();
                    methods.SetEnabled(selected.Count>0 && !session.Ended);
                    sales.SetEnabled(selected.Count>0 && !session.Ended);
                    count.text = selected.Count + " selected   ";
                    subsidies.SetEnabled(selected.Count > 0 && !session.Ended);
                }
                UpdateSelection();
                RegistryTable(panel,sites.ToList(),selected,UpdateSelection,batch,view,b=>{
                    try {ChangeSale(b,!Listed(b));}
                    catch(Exception e){feedbackLine.text="Sale order failed. "+e.Message;}
                },Queued);
                if(selected.Count>0 && !session.Ended)
                {
                    if(restoreReview=="Methods")ShowMethods();
                    if(restoreReview=="Sales")ShowSales();
                    if(restoreReview=="Subsidies")ReviewSubsidies();
                }
                return;
            }

            var goods = view["commodities"].OfType<JObject>().ToList();
            if (goods.Count == 0) { Text(panel,"No goods in this market."); return; }
            string cap = (string)view["capital"];
            string Good(JObject x) => (string)x["name"];
            string Id(JObject x) => (string)x["id"];
            double Vs(JToken x) => (double)x["base"] > 0 ? (double)x["price"] / (double)x["base"] - 1 : 0;
            if (route == "olmarket" || route == "olgoods")
            {
                GoodsOutline(panel,goods,State(cap),route=="olgoods");
                return;
            }

            VisualElement Strip(VisualElement parent)
            {
                var line=Row(parent);
                line.style.flexWrap=Wrap.NoWrap;
                line.style.marginBottom=3;
                line.style.paddingTop=line.style.paddingBottom=2;
                line.style.backgroundColor=(Color)new Color32(27,42,54,230);
                return line;
            }
            Label Cell(VisualElement parent,string value,int width=0,bool gold=false)
            {
                var label=Text(parent,value,13,gold);
                label.style.marginTop=label.style.marginBottom=2;
                label.style.minWidth=0;
                label.style.unityTextAlign=width>0 ? TextAnchor.MiddleRight : TextAnchor.MiddleLeft;
                if(width>0) label.style.width=width;
                else { label.style.flexBasis=0; label.style.flexGrow=1; }
                return label;
            }
            Button Small(VisualElement parent,string caption,Action action)
            {
                var button=Control(parent,caption,action);
                Enamel(button);
                button.style.fontSize=13;
                button.style.minWidth=0;
                button.style.height=28;
                button.style.marginLeft=button.style.marginRight=1;
                button.style.paddingLeft=button.style.paddingRight=4;
                button.style.whiteSpace=WhiteSpace.Normal;
                return button;
            }
            var collapsed=route=="good" ? (retained.goodSections??=new HashSet<string>()) : ReportMemory<HashSet<string>>(panel);
            var industrySorts=route=="good" ? (retained.goodSorts??=new IndustrySortMemory()) : ReportMemory<IndustrySortMemory>(panel);
            VisualElement Fold(VisualElement parent,string title,string key=null,bool buildingSection=false){
                key??=title;
                var contents=new VisualElement();
                bool expanded=!collapsed.Contains(key);
                contents.style.display=expanded?DisplayStyle.Flex:DisplayStyle.None;
                var icon=buildingSection?Painting("action-status-expand"):null;
                Image arrow=null;
                Button toggle=null;
                toggle=Small(parent,icon!=null?title:(expanded?"▼   ":"›   ")+title,()=>{
                    expanded=!expanded;
                    if(expanded)collapsed.Remove(key);else collapsed.Add(key);
                    contents.style.display=expanded?DisplayStyle.Flex:DisplayStyle.None;
                    if(arrow==null)toggle.text=(expanded?"▼   ":"›   ")+title;
                    else arrow.style.rotate=new Rotate(Angle.Degrees(expanded?90:0));
                });
                if(icon!=null)
                {
                    toggle.style.paddingLeft=toggle.style.paddingRight=25;
                    arrow=new Image{image=icon,pickingMode=PickingMode.Ignore};
                    arrow.style.position=Position.Absolute;
                    arrow.style.width=arrow.style.height=13;
                    arrow.style.left=6;
                    arrow.style.top=Length.Percent(50);
                    arrow.style.marginTop=-6.5f;
                    arrow.style.rotate=new Rotate(Angle.Degrees(expanded?90:0));
                    toggle.Add(arrow);
                }
                if(buildingSection)
                {
                    toggle.style.backgroundImage=Lacquer();
                    toggle.style.unityTextAlign=TextAnchor.MiddleCenter;
                    toggle.style.borderTopColor=(Color)new Color32(144,124,85,255);
                    toggle.style.borderBottomColor=(Color)new Color32(106,90,61,255);
                    toggle.style.color=Paper;
                }
                else
                {
                    toggle.style.backgroundImage=Binding("row");
                    toggle.style.color=BarGold;
                }
                toggle.style.fontSize=15;
                parent.Add(contents);
                return contents;
            }
            // This small record belongs to the history entry, not the report.
            // Weekly reads and Back after settlement both reuse the same choices.
            Action<int> chooseTab=null;
            void Tabs(string[] names,int initial,Action<VisualElement,int> show)
            {
                var bar=Strip(panel);
                var body=new VisualElement();
                panel.Add(body);
                void Change(int at,bool clicked=false)
                {
                    if(route=="good" && view["goodsReport"] is JObject report && (int)report["tab"]!=at){
                        NavigateReport(route,selection,0,retained,at);
                        return;
                    }
                    // A local tab click supersedes an older destination even when this tab is already visible.
                    if(clicked && route=="good"){
                        if(opening!=null && !goingBack)CancelNavigation();
                        if(retained.tab==at)return;
                    }
                    retained.tab=at;
                    body.Clear();
                    for(int i=0;i<bar.childCount;i++)ReportTab((Button)bar[i],i==at);
                    show(body,at);
                    Decorate(body);
                }
                for(int i=0;i<names.Length;i++) {
                    int at=i;
                    var button=Small(bar,names[i],()=>Change(at,true));
                    button.style.flexGrow=1;
                    button.style.flexBasis=0;
                    button.style.height=32;
                    button.style.fontSize=11;
                    button.style.paddingLeft=button.style.paddingRight=1;
                }
                chooseTab=at=>Change(at);
                Change(retained.tab>=0&&retained.tab<names.Length?retained.tab:initial);
            }
            void Plate(string key,string subtitle,List<string> choices,int index,Action<int> change,Action pin)
            {
                var head=Strip(panel);
                head.style.backgroundColor=(Color)new Color32(48,74,99,255);
                head.style.marginBottom=route=="state"?4:10;
                head.style.height=route=="state"?42:64;
                if(route=="state")head.style.backgroundImage=Lacquer(true);
                head.style.paddingLeft=8;
                head.style.borderBottomWidth=head.style.borderTopWidth=1;
                head.style.borderBottomColor=head.style.borderTopColor=(Color)new Color32(179,154,92,255);
                if(route=="state")NationBanner(head,(string)view["foreign"]??nation,42,30).style.marginRight=5;
                else Art(head,key,42,42);
                var center=new VisualElement();
                center.style.flexGrow=1;
                center.style.flexBasis=0;
                center.style.minWidth=0;
                head.Add(center);
                var choose=new DropdownField(choices,index);
                choose.style.fontSize=18;
                choose.RegisterValueChangedCallback(_=>{
                    int chosen=choose.index;
                    // Back reuses this panel, so retain its original state or good.
                    choose.SetValueWithoutNotify(choices[index]);
                    if((uint)chosen<(uint)choices.Count && chosen!=index)change(chosen);
                });
                if(route=="state"){
                    choose.formatSelectedValueCallback=_=>"States";
                    choose.tooltip="Change state";
                    choose.style.fontSize=13;
                    choose.style.width=120;choose.style.flexShrink=0;
                    head.Add(choose);
                }else center.Add(choose);
                var sub=Text(center,subtitle,13,true);
                sub.style.marginTop=1;
                sub.style.marginBottom=2;
                sub.style.unityTextAlign=TextAnchor.MiddleCenter;
                if(route=="state"&&setup.UsesEarthAtlas){
                    var locate=Small(head,"Locate",()=>FocusState(states[index]));
                    locate.name="state-locate";
                    locate.tooltip="Centre the map on this state";
                }
                Small(head,"Pin",pin).tooltip="Pin to Outliner";
            }
            void Banner(VisualElement parent,string key)
            {
                var image=Art(parent,key,400,66);
                if(image==null) return;
                image.style.width=Length.Percent(100);
                image.scaleMode=ScaleMode.ScaleAndCrop;
            }
            void Metric(VisualElement line,string key,string title,string number,string why=null,double? fraction=null)
            {
                var tile=new VisualElement();
                tile.style.flexBasis=0;
                tile.style.flexGrow=1;
                tile.style.minWidth=0;
                tile.style.alignItems=Align.Center;
                tile.style.marginLeft=tile.style.marginRight=1;
                tile.style.paddingTop=5;
                tile.style.backgroundColor=(Color)new Color32(39,57,70,255);
                line.Add(tile);
                tile.style.borderLeftWidth=3;
                tile.style.borderLeftColor=(Color)new Color32(131,106,51,255);
                tile.style.backgroundColor=(Color)new Color32(44,57,65,255);
                if(key=="pool")
                {
                    var gauge=new VisualElement();
                    gauge.style.width=68;
                    gauge.style.height=38;
                    tile.Add(gauge);
                    float portion=Mathf.Clamp01((float)(fraction??0));
                    gauge.generateVisualContent+=ctx=>{
                        var pen=ctx.painter2D;
                        pen.lineWidth=6;
                        foreach(var span in new[]{1f,portion}) {
                            pen.strokeColor=span==1f && portion<1 ? new Color32(78,88,87,255) : new Color32(174,166,140,255);
                            pen.BeginPath();
                            for(int j=0;j<=36;j++){
                                float t=Mathf.PI*span*j/36;
                                var point=new Vector2(34-30*Mathf.Cos(t),35-30*Mathf.Sin(t));
                                if(j==0)pen.MoveTo(point);else pen.LineTo(point);
                            }
                            pen.Stroke();
                        }
                    };
                }
                else Art(tile,key,18,18);
                var figure=Text(tile,number,16,true);
                figure.style.marginTop=figure.style.marginBottom=1;
                var caption=Text(tile,title,12);
                caption.style.marginTop=1;
                caption.style.unityTextAlign=TextAnchor.MiddleCenter;
            }
            string Qty(double v) => Math.Abs(v)>=1e6 ? $"{v/1e6:0.#}m" :
                Math.Abs(v)>=1000 ? $"{v/1000:0.#}k" : $"{v:0.##}";
            void Prices(VisualElement body,string sid,DropdownField choice=null)
            {
                bool opening=(int?)view["week"]==0;
                string Shipment(double amount)=>opening && amount==0?"—":amount.ToString("N1");
                var controls=Strip(body);
                Text(controls,"Filter ",13);
                var search=new TextField{value=retained.filter};
                search.style.flexGrow=1;
                search.style.minWidth=0;
                controls.Add(search);
                var sorter=new DropdownField(new List<string>{"Default","Name ↑","Name ↓","Price ↑","Price ↓","Stock ↑","Stock ↓","Supply ↑","Supply ↓","Demand ↑","Demand ↓"},retained.priceSort);
                sorter.style.width=170;
                controls.Add(sorter);
                var table=new VisualElement();
                body.Add(table);
                const int priceWidth=88,volumeWidth=109,stockWidth=68;
                var bronze=Painting("bn-directory-sort-normal");
                void Column(Label label,int width,bool left=false)
                {
                    label.style.marginLeft=label.style.marginRight=0;
                    label.style.paddingLeft=label.style.paddingRight=4;
                    label.style.unityTextAlign=left?TextAnchor.MiddleLeft:TextAnchor.MiddleRight;
                    if(width==0)return;
                    label.style.width=width;
                    label.style.flexShrink=0;
                }
                void Paint(){
                    table.Clear();
                    var header=Strip(table);
                    header.style.backgroundColor=Color.clear;
                    header.style.paddingTop=header.style.paddingBottom=0;
                    header.style.paddingLeft=header.style.paddingRight=1;
                    void Heading(string title,int width,int ascending,bool left=false)
                    {
                        var label=Cell(header,title,width,true);
                        Column(label,width,left);
                        label.style.marginTop=label.style.marginBottom=0;
                        label.style.height=25;
                        label.style.fontSize=12;
                        if(ascending>=7)
                        {
                            label.style.paddingLeft=label.style.paddingRight=1;
                            label.style.fontSize=11;
                            label.style.unityTextAlign=TextAnchor.MiddleCenter;
                        }
                        if(sorter.index==ascending||sorter.index==ascending+1)
                            label.text+=sorter.index==ascending?"↑":"↓";
                        label.pickingMode=PickingMode.Position;
                        label.AddToClassList(PressSurface);
                        label.tooltip="Sort by "+title+". Click again to reverse, then restore default order.";
                        label.RegisterCallback<ClickEvent>(evt=>{
                            if(evt.button!=0)return;
                            evt.StopPropagation();
                            int first=ascending==1?ascending:ascending+1;
                            int second=ascending==1?ascending+1:ascending;
                            sorter.index=sorter.index==first?second:sorter.index==second?0:first;
                        });
                        if(bronze==null)IndustryInset(label,new Color32(54,46,38,255));
                        else
                        {
                            label.style.backgroundImage=bronze;
                            label.style.unitySliceLeft=label.style.unitySliceRight=10;
                            label.style.unitySliceTop=label.style.unitySliceBottom=8;
                            label.style.unitySliceScale=25f/52f;
                        }
                    }
                    Heading("Good",0,1,true);
                    Heading("Price",priceWidth,3,true);
                    Heading("Offered",volumeWidth/2,7);
                    Heading("Wanted",volumeWidth-volumeWidth/2,9);
                    Heading("Stock",stockWidth,5);
                    retained.filter=search.value??"";
                    retained.priceSort=sorter.index;
                    string query=retained.filter.Trim();
                    var rows=goods.Select(item=>(item,local:item["local"][sid]))
                        .Where(r=>(double)r.local["supply"]+(double)r.local["demand"]>0||(double)r.local["shelf"]>0||
                            choice!=null&&r.item==goods[choice.index])
                        .Concat(view["services"].OfType<JObject>().Select(item=>(item,local:(JToken)item)))
                        .Where(r=>Good(r.item).IndexOf(query,StringComparison.OrdinalIgnoreCase)>=0).ToList();
                    if(rows.Count==0)Text(table,"No matching entries.",14);
                    if(sorter.index==1)rows=rows.OrderBy(r=>Good(r.item)).ToList();
                    else if(sorter.index==2)rows=rows.OrderByDescending(r=>Good(r.item)).ToList();
                    else if(sorter.index>=3){
                        string field=sorter.index<=4?"price":sorter.index<=6?"stock":sorter.index<=8?"supply":"demand";
                        rows=rows.OrderBy(r=>(double?)r.local[field]*(sorter.index%2==1?1:-1)??double.PositiveInfinity).ToList();
                    }
                    int stripe=0;
                    foreach(var (item,x) in rows){
                        string id=Id(item);
                        bool service=(bool?)item["service"]==true;
                        string why=(service?"sprice:":"price:")+sid+":"+id;
                        var line=Strip(table);
                        line.style.marginBottom=0;
                        line.style.paddingTop=line.style.paddingBottom=1;
                        line.style.backgroundColor=(Color)(stripe++%2==0?new Color32(43,48,53,248):new Color32(34,40,46,248));
                        Edge(line,new Color32(25,23,21,255),1,2);
                        line.style.borderTopColor=(Color)new Color32(78,73,63,255);
                        if(!service&&choice!=null&&item==goods[choice.index])Edge(line,Brass,1,2);
                        Art(line,"g-"+id,22,22);
                        VisualElement link=service ? Readout(line,Good(item)) : Small(line,Good(item),()=>{
                            if(choice!=null)choice.index=goods.IndexOf(item);
                            else Navigate("good",id+"|"+sid);
                        });
                        link.style.flexGrow=1;
                        link.style.flexBasis=0;
                        link.style.height=30;
                        link.style.fontSize=12;
                        if(!service)ContextLink(link,"good",id,sid);
                        var quote=Readout(line,$"£{(double)x["price"]:N2}\n{Vs(x):+0%;-0%;0%}  {x["band"]}");
                        Column(quote,priceWidth,true);
                        quote.style.minHeight=32;
                        quote.style.fontSize=11;
                        quote.tooltip="Price against local base";
                        if((double?)item["change"] is double change&&Math.Abs(change)>=.005){
                            string span=(int)item["span"]>=52?"yr":item["span"]+" wk";
                            quote.tooltip+="\n"+(change>0?"▲ ":"▼ ")+Math.Abs(change).ToString("P1")+" "+span;
                        }
                        if(Math.Abs(Vs(x))>=.005)quote.style.color=Vs(x)>0?BarGold:BarBlue;
                        double supply=(double)x["supply"],demand=(double)x["demand"];
                        bool pendingOrders=opening && supply==0 && demand==0;
                        bool showFill=(string)x["band"]=="Short" && (!opening || demand>0);
                        var volume=Cell(line,pendingOrders?"—":Units(supply)+" / "+Units(demand)+
                            (showFill?$"\n{(double)x["fill"]:P0} filled":""),volumeWidth);
                        Column(volume,volumeWidth);
                        if(pendingOrders)volume.tooltip="Supply, demand and fill await the first weekly report.";
                        volume.style.fontSize=12;
                        if(service){Column(Cell(line,"—",stockWidth),stockWidth);continue;}
                        double stock=(double)x["stock"];
                        double weeks=demand>0?stock/demand:double.PositiveInfinity;
                        var cover=Cell(line,(double.IsInfinity(weeks)?"—":weeks>=99?"99+ wk":weeks.ToString("0.#")+" wk")+"\n"+Units(stock),stockWidth);
                        Column(cover,stockWidth);
                        cover.style.fontSize=12;
                        double shippedIn=(double)x["imp"],shippedOut=(double)x["exp"];
                        cover.tooltip=$"Shelf {(double)x["shelf"]:N1} · Inputs {(double)x["inputs"]:N1} · Stores {(double)x["store"]:N1}\n"+
                            $"Shipped in {Shipment(shippedIn)} · Shipped out {Shipment(shippedOut)}"+
                            (opening && (shippedIn==0 || shippedOut==0)?"\n— Awaiting the first weekly shipment report.":"");
                        if(weeks<3)cover.style.color=weeks<1?BarRed:BarGold;
                        if(choice!=null&&item!=goods[choice.index])continue;
                        var links=Strip(table);
                        links.style.backgroundColor=Color.clear;
                        Small(links,"View good",()=>Navigate("good",id+"|"+sid));
                        Small(links,"Market",()=>Open("markets","good:"+id));
                        Small(links,"Routes",()=>Open("trade","routes:"+id));
                        foreach(string type in t.Rows("methods").Where(m=>m["outputs"] is JArray a&&a.Any(z=>(string)z["good"]==id)).Select(m=>(string)m["building"]).Distinct()
                            .Where(type=>sites.Any(b=>(string)b["state"]==sid&&(string)b["type"]==type)).Take(3)){
                            var maker=Art(links,BuildingPaintingKey(type),26,26);
                            maker.tooltip=Name("buildings",type)+" · Open planner";
                            maker.AddToClassList(PressSurface);
                            maker.RegisterCallback<ClickEvent>(_=>Plan(type,sid));
                        }
                    }
                }
                choice?.RegisterValueChangedCallback(_=>Paint());
                sorter.RegisterValueChangedCallback(_=>Paint());
                search.RegisterValueChangedCallback(_=>Paint());
                Paint();
            }
            void Trend(VisualElement body,JToken history)
            {
                var readings=history.Values<double>().ToArray();
                string title="GDP per week";
                if(readings.Length>=2)
                {
                    if(readings[0]>0)
                        title+="   ·   "+(readings[readings.Length-1]/readings[0]-1).ToString("+0.#%;-0.#%;0%");
                    title+=$"   ·   {readings.Length} weekly readings";
                }
                Text(body,title,14,true);
                if(readings.Length<2)Text(body,"GDP history starts when you open the campaign. The chart needs two weekly readings.",13);
                else
                {
                    var chart=new VisualElement();
                    chart.style.height=93;
                    chart.style.backgroundColor=(Color)new Color32(22,32,38,255);
                    body.Add(chart);
                    double bottom=readings.Min(), top=readings.Max();
                    chart.AddToClassList("construction-side-hint");
                    chart.tooltip=$"First £{readings[0]:N2}   ·   Latest £{readings[readings.Length-1]:N2}\nLow £{bottom:N2}   ·   High £{top:N2}";
                    chart.generateVisualContent+=ctx=>{
                        var pen=ctx.painter2D;
                        pen.lineWidth=2;
                        pen.strokeColor=new Color32(225,196,120,255);
                        pen.BeginPath();
                        for(int j=0;j<readings.Length;j++) {
                            var point=new Vector2(4+(chart.contentRect.width-8)*j/(readings.Length-1),top==bottom ? 46 : 85-76*(float)((readings[j]-bottom)/(top-bottom)));
                            if(j==0)pen.MoveTo(point);else pen.LineTo(point);
                        }
                        pen.Stroke();
                    };
                }
            }
            string country=Name("nations",nation);
            if(route=="state")
            {
                int index=states.IndexOf(selection);
                if(index<0) index=states.IndexOf(cap);
                string sid=states[index];
                keyboardState=sid;
                bool foreign=view["foreign"]!=null;
                if(foreign)country=Name("nations",(string)view["foreign"]);
                var state=t["states"][sid];
                var book=view["books"][sid];
                bool headsAvailable=(bool)book["headsAvailable"];
                double currentHeads=headsAvailable?(double)book["heads"]:0;
                string populationTitle=headsAvailable?"Population":"Population · At labour update";
                string populationValue=Qty((headsAvailable?currentHeads:(double)view["population"][index])*1000);
                string populationTip=headsAvailable?"Current residents across all professions":
                    "Population at the last labour update. Current profession counts are incomplete.";
                var here=sites.Where(x=>(string)x["state"]==sid).ToList();
                var census=view["census"];
                void Stat(VisualElement parent,string title,string value,string why=null){
                    var line=Strip(parent);
                    Cell(line,title);
                    if(why==null)Cell(line,value,150,true);
                    else Readout(line,value).style.width=150;
                }
                void Census(VisualElement parent,bool full){
                    foreach(var (key,title,format,why) in new (string,string,string,string)[]{
                        ("fed","Fed (staple filled)","%","fed"),("jobless","Unemployed","people","jobless"),
                        ("onPlot","In subsistence farming","people","plots"),("literacy","Literacy","%","literacy"),
                        ("births","Births last month","people",null),
                        ("deaths","Deaths last month","people","deaths"),("migIn","Moved in last month","people","migration"),
                        ("migOut","Moved out last month","people","migration"),("cityShare","Living in towns","%",null),
                        ("rent","Rent (lodging price)","£","rent"),("housing","Housing places","people",null),
                        ("hhCash","Pops’ cash","£",null)
                    }){
                        if(!full && key!="hhCash"&&key!="onPlot"&&key!="fed"&&key!="jobless"&&key!="literacy")continue;
                        if((double?)census[key] is double value)
                            Stat(parent,title,format switch{"%"=>value.ToString("P1"),"people"=>Qty(value*1000),"week"=>Qty(value)+" wk",_=>"£"+Qty(value)},why);
                    }
                }
                string BuildDetails(JToken option)
                {
                    var lines=new System.Text.StringBuilder();
                    if((double?)option?["cost"] is double cost && (double?)option["weeks"] is double duration)
                        lines.Append($"£{cost:N2} construction per level · {duration:0} weeks\n");
                    if((double?)option?["infra"] is double adds)lines.Append($"+{adds:0.#} infrastructure per level\n");
                    if(option?["materials"] is JArray materials && materials.Count>0)
                    {
                        lines.Append("Materials per level\n");
                        foreach(var material in materials)
                        {
                            lines.Append(Name("goods",(string)material["good"])).Append(" × ")
                                .Append(((double)material["qty"]).ToString("N2"));
                            if((bool)material["shortage"])lines.Append(" · short");
                            lines.Append('\n');
                        }
                    }
                    return lines.ToString();
                }
                // Victoria 3's answer to a full state is more infrastructure, offered where it is shown.
                void Relief(VisualElement host,string type,string railTech)
                {
                    if(type==null)
                    {
                        Text(host,"Railways need "+railTech+".",13).style.whiteSpace=WhiteSpace.Normal;
                        return;
                    }
                    SyncBuildOrders(session.DisplayDay.Week);
                    if(PendingRoom(type,sid)>0 || view["land"]["projects"].Concat(view["land"]["waiting"])
                        .Any(x=>(string)x["type"]==type && (int?)x["retool"]!=1))
                    {
                        Text(host,Name("buildings",type)+" queued in "+State(sid)+".",14,true);
                        return;
                    }
                    var option=view["stateConstruction"]?[type];
                    string why=(string)option?["reason"];
                    double sizeInfra=(double?)option?["infra"]??0;
                    Button order=null;
                    order=Small(host,"Build "+type,()=>{
                        try
                        {
                            Queue("state_build",new JObject{["type"]=type,["state"]=sid,["size"]=1},Name("buildings",type));
                            order.text=Name("buildings",type)+" queued";
                            order.SetEnabled(false);
                        }
                        catch(Exception error){feedbackLine.text="Order failed. "+error.Message;}
                    });
                    order.name="state-relief-"+type;
                    var mark=Art(order,why==null?"action-build":"action-unavailable",18,18);
                    mark.style.position=Position.Absolute;
                    mark.style.left=4;mark.style.top=4;
                    order.style.paddingLeft=23;
                    order.AddToClassList("construction-side-hint");
                    order.tooltip=why==null?BuildDetails(option)+"Adds one level to the construction queue":
                        why=="no_room"?"No room for another level here.":why.Replace('_',' ');
                    order.SetEnabled(why==null && option!=null && !session.Ended);
                    if(why==null && sizeInfra>0)Text(host,$"+{sizeInfra:0.#} infrastructure per level",13);
                }
                List<JToken> sortedProfessions=null;
                List<JToken> ByPopulation()=>sortedProfessions??=book["professions"].OrderByDescending(x=>(double)x["heads"]).ToList();
                void Professions(VisualElement body,double total,string foldKey)
                {
                    var peopleRows=ByPopulation();
                    if(total>0 && peopleRows.Count>0) {
                        var section=Fold(body,"Population by profession   "+Qty(total*1000),foldKey);
                        section.style.flexDirection=FlexDirection.Row;
                        section.style.alignItems=Align.FlexStart;
                        var tree=Strip(section);
                        tree.style.width=155;
                        var legend=new VisualElement();
                        legend.style.flexBasis=0;
                        legend.style.flexGrow=1;
                        legend.style.marginLeft=5;
                        section.Add(legend);
                        tree.style.height=150;
                        tree.style.alignItems=Align.Stretch;
                        var colors=new[]{new Color32(202,164,124,255),new Color32(137,169,75,255),new Color32(222,189,88,255),new Color32(126,160,162,255),new Color32(133,105,146,255),new Color32(92,95,102,255)};
                        for(int i=0;i<Math.Min(6,peopleRows.Count);i++){
                            var job=peopleRows[i];
                            double heads=i==5?peopleRows.Skip(5).Sum(x=>(double)x["heads"]):(double)job["heads"];
                            string title=i==5?"+"+(peopleRows.Count-5)+" more":(string)job["name"];
                            var slice=new VisualElement();
                            slice.style.flexBasis=0;
                            slice.style.flexGrow=(float)(heads/total);
                            slice.style.backgroundColor=(Color)colors[i];
                            slice.tooltip=title+"  "+(heads/total).ToString("P1");
                            tree.Add(slice);
                            if(heads/total>.4) Text(slice,title+"\n"+(heads/total).ToString("P0"),12).style.color=Color.black;
                            var entry=Strip(legend);
                            entry.style.backgroundColor=Color.clear;
                            entry.style.marginBottom=0;
                            var swatch=new VisualElement();
                            swatch.style.width=swatch.style.height=10;
                            swatch.style.backgroundColor=(Color)colors[i];
                            entry.Add(swatch);
                            if(i<5) Art(entry,"pf-"+job["id"],15,15);
                            Cell(entry,title).style.fontSize=12;
                            Cell(entry,(heads/total).ToString("P1"),46,true).style.fontSize=12;
                            Cell(entry,Qty(heads*1000),55).style.fontSize=12;
                            entry.style.paddingTop=entry.style.paddingBottom=0;
                        }
                    }
                }
                var repeated=states.GroupBy(State).Where(g=>g.Count()>1).Select(g=>g.Key).ToHashSet();
                Plate(sid==cap?"ui-ic-crown":"ui-nav-state",(foreign?"Read only · ":sid==cap?"Capital · ":"State in ")+country,
                    states.Select(s=>State(s)+(repeated.Contains(State(s))?" · "+s:"")).ToList(),index,
                    i=>Navigate("state",states[i]),()=>Pin("state",sid,State(sid)));
                Tabs(new[]{"Overview","Buildings","Population","Local Prices","Information"},layoutRoute switch {
                    "state-buildings" or "state-blocked" or "state-construct" or "state-forecast" or "state-order"=>1,"state-population"=>2,"state-local"=>3,"state-information"=>4,
                    _=>(int?)view["initialTab"]??0},(body,tab)=>{
                    if(tab==0)
                    {
                        body.style.paddingTop=4;
                        var coast=state["coast"];
                        bool coastal=coast?.Type==JTokenType.Boolean?(bool)coast:(string)coast is "long" or "short";
                        bool woodland=(string)state["terrain"]=="Plains" && (string)state["climate"]=="Temperate" &&
                            (double?)state["slots"]?["forest"]>0;
                        var landscape=Art(body,woodland?"bn-temperate-woodland":coastal?"bn-port":"bn-harvest",400,181);
                        landscape.style.width=Length.Percent(100);
                        landscape.scaleMode=ScaleMode.ScaleAndCrop;

                        VisualElement Band(VisualElement host,bool inset)
                        {
                            var band=new VisualElement();
                            band.style.flexDirection=FlexDirection.Row;
                            band.style.flexShrink=0;
                            band.style.marginTop=5;
                            if(inset)IndustryInset(band,new Color32(40,39,34,255));
                            host.Add(band);
                            return band;
                        }
                        void Summary(VisualElement host,string icon,string title,string value,string tip,bool framed=true)
                        {
                            var card=Band(host,framed);
                            card.tooltip=tip;
                            card.style.marginTop=0;
                            card.style.minWidth=0;
                            card.style.flexBasis=0;
                            card.style.flexGrow=framed && icon=="ui-ic-rail"?1.35f:1;
                            card.style.minHeight=framed?60:48;
                            card.style.alignItems=Align.Center;
                            card.style.paddingLeft=card.style.paddingRight=4;
                            if(framed && host.childCount>1)card.style.marginLeft=4;
                            int size=framed?32:29;
                            Art(card,icon,size,size);
                            var copy=new VisualElement{pickingMode=PickingMode.Ignore};
                            copy.style.flexGrow=1;
                            copy.style.flexBasis=0;
                            copy.style.minWidth=0;
                            copy.style.marginLeft=3;
                            card.Add(copy);
                            var heading=Text(copy,title,12,true);
                            var amount=Text(copy,value,15);
                            heading.style.marginTop=heading.style.marginBottom=0;
                            amount.style.marginTop=amount.style.marginBottom=0;
                            heading.pickingMode=amount.pickingMode=PickingMode.Ignore;
                        }
                        var economy=Band(body,false);
                        double annualOutput=(double)book["output"];
                        bool pendingGdp=(int?)view["week"]==0 && annualOutput==0;
                        Summary(economy,"ui-ic-gdp","GDP /yr",pendingGdp?"—":"£"+Qty(annualOutput),
                            pendingGdp?"GDP awaits the first weekly report.":"Annualized value added in this state");
                        var infra=book["infra"];
                        double supply=(double)infra["supply"],used=(double)infra["used"];
                        bool full=(bool)infra["full"];
                        string sources=$"Roads {(double)infra["roads"]:N1} · Railways {(double)infra["rail"]:N1} · Ports {(double)infra["port"]:N1}";
                        string fee=$"Fee next week £{(double)infra["fee"]:N3} per bulk unit loaded or unloaded";
                        Summary(economy,"ui-ic-rail","Infrastructure",$"{used:N1} / {supply:N1}",
                            $"{used:N2} used of {supply:N2} supplied\n{sources}\n{fee}");
                        Summary(economy,"ui-ic-coin","Taxes /wk",book["taxes"]==null?"—":"£"+Qty((double)book["taxes"]),"Weekly taxes in this state");

                        var people=Band(body,true);
                        var figures=new VisualElement();
                        figures.style.minWidth=152;
                        figures.style.flexGrow=1;
                        people.Add(figures);
                        Summary(figures,"ui-ic-people",populationTitle,populationValue,populationTip,false);
                        Summary(figures,"ui-ic-level","Standard of living",((double?)book["living"])?.ToString("N1")??"—",
                            "Population-weighted standard of living",false);
                        var detail=new VisualElement{name="state-infrastructure"};
                        detail.style.flexShrink=0;
                        detail.style.marginTop=5;
                        detail.style.paddingLeft=detail.style.paddingRight=4;
                        IndustryInset(detail,new Color32(40,39,34,255));
                        body.Insert(body.IndexOf(people),detail);
                        Text(detail,sources,13).style.whiteSpace=WhiteSpace.Normal;
                        Text(detail,fee,13).style.whiteSpace=WhiteSpace.Normal;
                        if(full)
                        {
                            Text(detail,"Infrastructure full",15,true).style.color=BarRed;
                            if(!foreign)Relief(detail,(string)infra["relief"],(string)infra["railTech"]);
                        }
                        var workers=new VisualElement();
                        workers.AddToClassList("construction-side-hint");
                        workers.style.width=Length.Percent(52);
                        workers.style.height=104;
                        workers.style.flexShrink=1;
                        workers.style.alignSelf=Align.Center;
                        workers.style.flexDirection=FlexDirection.Row;
                        workers.style.justifyContent=Justify.Center;
                        people.Add(workers);
                        if(headsAvailable && currentHeads>0)
                        {
                            foreach(var job in ByPopulation())
                            {
                                if(workers.childCount==3 || (double)job["heads"]<=0)break;
                                var portrait=Painting("pf-"+job["id"],true);
                                if(portrait==null)continue;
                                var figure=new VisualElement{pickingMode=PickingMode.Ignore};
                                figure.style.width=100;
                                figure.style.flexShrink=1;
                                figure.style.backgroundImage=portrait;
                                figure.style.backgroundSize=new BackgroundSize(BackgroundSizeType.Contain);
                                figure.style.backgroundPositionX=new BackgroundPosition(BackgroundPositionKeyword.Center);
                                figure.style.backgroundPositionY=new BackgroundPosition(BackgroundPositionKeyword.Bottom);
                                figure.style.backgroundRepeat=new BackgroundRepeat(Repeat.NoRepeat,Repeat.NoRepeat);
                                if(workers.childCount>0)figure.style.marginLeft=Length.Percent(-12);
                                workers.tooltip+=(workers.childCount==0?"":", ")+(string)job["name"];
                                workers.Add(figure);
                            }
                        }
                        if(workers.childCount==0)
                        {
                            var scene=Art(workers,"bn-workers",200,104);
                            scene.style.width=Length.Percent(100);
                            scene.scaleMode=ScaleMode.ScaleAndCrop;
                        }

                        double? crowd=foreign?null:(double?)book["crowd"];
                        var plots=Band(body,true);
                        plots.style.alignItems=Align.Center;
                        plots.style.paddingLeft=plots.style.paddingRight=8;
                        plots.tooltip=crowd.HasValue?$"People working plots relative to base plot places · {crowd.Value:P1}":
                            foreign?"Plot use unavailable for foreign states":"No base plot places";
                        Text(plots,"Peasants vs plot places",13,true).pickingMode=PickingMode.Ignore;
                        var gauge=new VisualElement{pickingMode=PickingMode.Ignore};
                        gauge.style.flexGrow=1;
                        gauge.style.height=10;
                        gauge.style.marginLeft=gauge.style.marginRight=8;
                        IndustryInset(gauge,new Color32(22,21,18,255));
                        plots.Add(gauge);
                        if(crowd.HasValue){
                            var fill=new VisualElement{pickingMode=PickingMode.Ignore};
                            fill.style.width=Length.Percent(100*Mathf.Clamp01((float)crowd.Value));
                            fill.style.flexGrow=1;
                            fill.style.backgroundColor=crowd.Value>1?BarRed:Brass;
                            gauge.Add(fill);
                        }
                        Text(plots,crowd.HasValue?Math.Round(100*crowd.Value)+"%":"—",15).pickingMode=PickingMode.Ignore;
                        Trend(body,book["history"]);
                        if(headsAvailable)Professions(body,currentHeads,"professions");
                        var staple=goods.FirstOrDefault(x=>Id(x)==(string)view["staple"]);
                        if(staple!=null){
                            var food=Fold(body,"Food and land");
                            var line=Strip(food);
                            Art(line,"g-"+Id(staple),25,25);
                            Small(line,Good(staple),()=>Navigate("good",Id(staple)+"|"+sid));
                            var local=staple["local"][sid];
                            Readout(line,$"£{(double)local["price"]:N2} {Vs(local):+0%;-0%;0%}");
                            double fed=(double)book["fed"];
                            Cell(line,fed>=.95?"No hunger":(1-fed).ToString("P0")+" hungry");
                            if(currentHeads>0&&(double?)census["onPlot"] is double onPlot)
                                Text(food,Math.Min(1,onPlot/currentHeads).ToString("P0")+" eat from plots",13);
                        }
                        var glance=Fold(body,"At a glance");
                        Census(glance,false);
                        Stat(glance,"Standard of living",((double?)book["living"])?.ToString("N2")??"—","needs");
                        Stat(glance,"Buildings",view["buildingCount"].ToString());
                        Stat(glance,"Active construction projects",view["land"]["projects"].Count().ToString());
                        if(!view["short"].HasValues)Stat(glance,"Short here","None");
                        else foreach(string id in view["short"].Values<string>())Small(glance,"Short here  ·  "+Name("goods",id),()=>Navigate("good",id+"|"+sid));
                        var largest=Fold(body,"Largest markets here");
                        if(!view["top"].HasValues)Text(largest,"No trade here yet.",13);
                        var marketState=ReportOrder(panel,"largest-markets");
                        var marketOrder=new SortRows<(string id,JToken local)>(
                            (x,k)=>Name("goods",x.id),
                            (x,k)=>k=="change"?((double?)x.local["last"]>0?(double)x.local["price"]/(double)x.local["last"]-1:
                                marketState.Descending?double.NegativeInfinity:double.PositiveInfinity):(double)x.local[k],
                            marketState);
                        if(view["top"].Count()>1)marketOrder.Strip(largest,("name","Good",false),("price","Price",true),("change","Change",true),("supply","Offered",true),("demand","Wanted",true));
                        foreach(string id in view["top"].Values<string>()){
                            var x=goods.FirstOrDefault(item=>Id(item)==id)?["local"]?[sid];
                            if(x==null)continue;
                            var line=Strip(largest);
                            marketOrder.Add((id,x),line);
                            Art(line,"g-"+id,22,22);
                            Small(line,Name("goods",id),()=>Navigate("good",id+"|"+sid)).style.flexGrow=1;
                            double price=(double)x["price"],last=(double?)x["last"]??0;
                            Readout(line,$"£{price:N2} "+(last>0?(price/last-1).ToString("+0.#%;-0.#%;0%"):""));
                            Cell(line,Qty((double)x["supply"])+" / "+Qty((double)x["demand"]),104).tooltip="Offered / wanted";
                        }
                        marketOrder.Restore();
                        if(foreign)
                        {
                            if((double?)view["land"]["relations"] is double relations)
                                {
                                    string tone=relations< -40?"Hostile":relations< -10?"Cool":relations<30?"Neutral":relations<60?"Cordial":"Friendly";
                                    var line=Strip(body);
                                    Cell(line,"Relations (−100 to 100)");
                                    Readout(line,tone+" · "+Math.Floor(relations+.5).ToString("+0;-0;±0"));
                                }
                            Small(body,country+" · Diplomacy",()=>Open("diplomacy"));
                            return;
                        }
                        Small(body,"Trade and store orders",()=>Navigate("state",sid,3));
                        Small(body,"Construction",()=>Open("construction"));
                    }
                    else if(tab==1)
                    {
                        LessonEvent("open",new {screen="state",tab="buildings"});
                        bool openingAccounts=(int?)view["week"]==0;
                        var projects=view["land"]["projects"].Concat(view["land"]["waiting"]).Where(x=>(int?)x["retool"]!=1).ToList();
                        if(!foreign){
                            var actions=Strip(body);
                            Small(actions,"Building Registry",()=>Navigate("registry"));
                            Small(actions,"Local buildings",()=>Open("buildings",sid));
                        }
                        var tools=Strip(body);
                        var sorter=new DropdownField(new List<string>{"Sector order","Name","Levels","Profit","£ / worker","Staff"},retained.buildingSort){name="state-building-sort"};
                        sorter.style.flexGrow=1;
                        tools.Add(sorter);
                        bool reverse=false;
                        var deck=new VisualElement();
                        var options=(JObject)view["stateConstruction"];
                        var location=new JObject[]{state};
                        var present=new HashSet<string>(here.Select(x=>(string)x["type"]));
                        var cards=here.Concat(options.Properties().Where(x=>!present.Contains(x.Name)).Select(x=>(JObject)x.Value)).ToList();
                        SyncBuildOrders(session.DisplayDay.Week);
                        void RenderCards(){
                            deck.Clear();
                            var watchedSites=Pins.Where(x=>(string)x["route"]=="site").Select(x=>(string)x["id"]).ToHashSet();
                            void Grid(VisualElement parent,List<JObject> entries){
                                VisualElement band=null;
                                int count=0;
                                foreach(var site in entries){
                                    if(count++%4==0){
                                        band=Strip(parent);
                                        band.style.backgroundColor=Color.clear;
                                        band.style.alignItems=Align.Stretch;
                                    }
                                    string type=(string)site["type"],siteId=(string)site["id"];
                                    var tile=new VisualElement();
                                    tile.style.width=Length.Percent(24.4f);
                                    tile.style.marginRight=2;
                                    band.Add(tile);
                                    string building=Name("buildings",type);
                                    var title=Small(tile,building,()=>Navigate("site",siteId));
                                    title.style.fontSize=10;
                                    title.style.height=31;
                                    title.style.flexShrink=0;
                                    title.style.marginLeft=title.style.marginRight=0;
                                    title.style.marginTop=0;title.style.marginBottom=2;
                                    title.style.paddingTop=title.style.paddingBottom=0;
                                    title.style.paddingLeft=title.style.paddingRight=2;
                                    title.style.unityTextAlign=TextAnchor.MiddleCenter;
                                    title.style.whiteSpace=WhiteSpace.Normal;
                                    title.style.overflow=Overflow.Hidden;
                                    title.style.textOverflow=TextOverflow.Clip;
                                    title.tooltip=building;
                                    if(siteId==null){
                                        title.focusable=false;
                                        title.pickingMode=PickingMode.Ignore;
                                    }else title.SetEnabled(!foreign);

                                    string[] methods=((string)site["method"]??"").Split('+',StringSplitOptions.RemoveEmptyEntries);
                                    bool luxury=type is ("garment" or "furniture") && methods.Any(method=>{
                                        var step=t.Find("methodsteps",method);
                                        return (string)step?["group"]=="luxury" && (int?)step["step"]>0;
                                    });
                                    var plate=new VisualElement();
                                    plate.style.height=102;
                                    plate.style.backgroundImage=Painting(BuildingVariant(type,luxury),true,tilePixels:236);
                                    plate.style.marginBottom=1;
                                    plate.style.backgroundColor=(Color)new Color32(28,25,21,255);
                                    Edge(plate,new Color32(88,73,50,255),1,4);
                                    plate.style.borderTopColor=(Color)new Color32(154,132,91,255);
                                    plate.style.borderBottomColor=(Color)new Color32(28,23,17,255);
                                    tile.Add(plate);
                                    string methodNames=string.Join("\n",methods.Select(method=>
                                        (string)t.Find("methodsteps",method)?["name"]??Name("methods",method)));
                                    plate.tooltip=methodNames;
                                    if(!foreign && siteId!=null)
                                    {
                                        plate.AddToClassList(PressSurface);
                                        plate.RegisterCallback<ClickEvent>(e=>{
                                            if(e.target is VisualElement hit && hit!=plate &&
                                                (hit is Button || hit.GetFirstAncestorOfType<Button>()!=null))return;
                                            Navigate("site",siteId);
                                        });
                                        var controls=new VisualElement();
                                        controls.style.position=Position.Absolute;
                                        controls.style.right=1;controls.style.top=23;
                                        plate.Add(controls);
                                        Seal(controls,"action-methods","Open production methods\n"+methodNames,20,()=>Navigate("site",siteId));
                                        bool watched=watchedSites.Contains(siteId);
                                        Seal(controls,watched?"action-pinned":"action-pin","Pin "+building,20,()=>Pin("site",siteId,building+" · "+State(sid)),watched).style.marginTop=3;
                                    }
                                    Label Figure(VisualElement parent,string value,int font,Color ink,int height)
                                    {
                                        var label=new Label(value);
                                        var style=label.style;
                                        style.fontSize=font;style.color=ink;
                                        style.height=height;style.flexShrink=0;
                                        style.marginLeft=style.marginRight=style.marginBottom=style.marginTop=0;
                                        style.paddingLeft=style.paddingRight=style.paddingBottom=style.paddingTop=0;
                                        style.unityTextAlign=TextAnchor.MiddleCenter;
                                        style.textShadow=new TextShadow{offset=new Vector2(0,1),blurRadius=2,color=Color.black};
                                        parent.Add(label);
                                        return label;
                                    }
                                    double queued=projects.Where(p=>(string)p["type"]==type).Sum(p=>(double?)p["size"]??0);
                                    var levels=Figure(plate,site["levels"]+(queued>0?"/"+Qty(queued):""),12,Paper,17);
                                    levels.style.position=Position.Absolute;levels.style.left=4;levels.style.top=1;
                                    levels.tooltip="Levels / being built";
                                    if(siteId!=null){
                                        double revenue=(double?)site["revenue"]??0,costs=(double?)site["costs"]??0;
                                        double? profit=(double?)site["profit"];
                                        bool awaitingReport=openingAccounts && revenue==0 && costs==0 && (profit??0)==0;
                                        double? per=awaitingReport?null:(double?)site["perWorker"];
                                        double magnitude=Math.Abs(per??0);
                                        string sign=per<0?"−":per>0?"+":"";
                                        string amount=!per.HasValue?"—":magnitude==0?"£0.00":
                                            magnitude<.0001?sign+"(<£0.0001)":
                                            sign+"£"+(magnitude<.1?magnitude.ToString("0.00##"):magnitude<100?magnitude.ToString("F2"):Qty(magnitude));
                                        var productivity=Figure(plate,amount,amount.Length>8?10:12,per>0?BarGreen:per<0?BarRed:Paper,17);
                                        productivity.style.position=Position.Absolute;productivity.style.right=4;productivity.style.top=1;
                                        productivity.AddToClassList("construction-side-hint");
                                        productivity.pickingMode=PickingMode.Position;
                                        productivity.tooltip=awaitingReport?"Profit per worker awaits the first weekly report.":
                                            per.HasValue?"Weekly profit per worker "+sign+"£"+(magnitude>0 && magnitude<.000001?
                                                magnitude.ToString("G6"):magnitude.ToString("#,0.00####")):"Profit per worker unavailable";

                                        var accounts=new VisualElement();
                                        accounts.style.height=40;
                                        accounts.style.marginBottom=2;
                                        accounts.style.justifyContent=Justify.Center;
                                        IndustryInset(accounts,new Color32(37,37,33,245));
                                        tile.Add(accounts);
                                        if(awaitingReport){
                                            accounts.tooltip="Revenue, expenses and profit await the first weekly report.";
                                            Figure(accounts,"Awaiting report",11,Paper,15).pickingMode=PickingMode.Ignore;
                                        }else{
                                            accounts.tooltip=$"Weekly revenue and expenses · Profit £{profit:N2}";
                                            Figure(accounts,"£ +"+Qty(revenue),11,BarGreen,15);
                                            Figure(accounts,"£ −"+Qty(costs),11,BarRed,15);
                                        }
                                        double? staff=(double?)site["staff"],need=(double?)site["need"];
                                        var staffing=new VisualElement();
                                        staffing.style.height=18;
                                        IndustryInset(staffing,new Color32(15,29,37,255));
                                        tile.Add(staffing);
                                        var fill=new VisualElement();
                                        fill.style.height=16;
                                        fill.style.width=Length.Percent(100*Mathf.Clamp01((float)(need>0?(staff??0)/need.Value:(double?)site["run"]??0)));
                                        fill.style.backgroundColor=(Color)new Color32(43,105,121,255);
                                        staffing.Add(fill);
                                        string StaffCount(double thousands)=>thousands>0&&thousands<.001?"<1":Qty(Math.Round(thousands*1000));
                                        string caption=staff.HasValue?StaffCount(staff.Value)+(need>0&&staff<need*.995?" / "+StaffCount(need.Value):""):"—";
                                        var figures=Figure(staffing,caption,12,Paper,16);
                                        figures.style.position=Position.Absolute;
                                        figures.style.left=figures.style.right=figures.style.top=0;
                                        staffing.tooltip="Employed / needed\n"+
                                            (staff.HasValue?(staff.Value*1000).ToString("N2"):"—")+" / "+
                                            (need.HasValue?(need.Value*1000).ToString("N2"):"—");
                                            string status=(bool?)site["closed"]==true?"Closed":(bool?)site["idle"]==true?"Mothballed":(bool?)site["strike"]==true?"On strike":(bool?)site["short"]==true?"Short of inputs":null;
                                            if(status!=null)Text(tile,status,12).style.color=BarRed;
                                    }
                                    var option=options[type];
                                    if((double?)option?["room"] is double availableRoom)knownRoom[(type,sid)]=availableRoom;
                                    double sent=PendingRoom(type,sid);
                                    string reason=session.Ended?"Campaign ended.":FixedBuildingNote(type)??((option==null?"fixed":(string)option["reason"]) switch {
                                        "not_own"=>"You do not control "+State(sid)+".",
                                        "locked" when (string)option["requiredTech"] is string tech=>"Research "+Name("techs",tech)+" first.",
                                        "locked" when t.Find("buildings",type) is JObject definition && (bool?)definition["start"]!=true &&
                                            definition["unlockTechs"] is JArray unlock && unlock.Count==0=>Name("buildings",type)+" has no construction unlock.",
                                        "locked"=>"Unlock a production method for "+Name("buildings",type)+" first.",
                                        "no_room" when MissingBuildingResource(type,location) is string resource=>State(sid)+" lacks "+resource+".",
                                        "no_fiscal"=>"Government construction is unavailable.",
                                        "fixed"=>"This building cannot be constructed manually.",
                                        "no_quote"=>"Construction costs are unavailable.",
                                        null when !((double?)option?["room"]-sent+1e-9<1)=>null,
                                        _=>"No capacity for another level of "+Name("buildings",type)+" in "+State(sid)+"."
                                    });
                                    if(siteId==null)
                                        plate.style.unityBackgroundImageTintColor=reason==null?
                                            (Color)new Color32(188,185,178,255):(Color)new Color32(112,108,102,255);
                                    string buildHint=reason??$"{(siteId==null?"Build":"Expand")} {building} in {State(sid)}\n{BuildDetails(option)}Open planner";
                                    var slot=new VisualElement {tooltip=buildHint};
                                    slot.AddToClassList("construction-side-hint");
                                    slot.style.flexGrow=1;
                                    slot.style.justifyContent=Justify.FlexEnd;
                                    tile.Add(slot);
                                    var build=Small(slot,"Build",()=>Plan(type,sid));
                                    var mark=Art(build,reason==null?"action-build":"action-unavailable",18,18);
                                    mark.style.position=Position.Absolute;
                                    mark.style.left=4;mark.style.top=4;
                                    build.style.paddingLeft=23;
                                    build.name="state-build-"+type;
                                    build.tooltip=slot.tooltip;
                                    build.AddToClassList("construction-side-hint");
                                    build.userData=((double?)option?["room"]??double.PositiveInfinity)-sent;
                                    if(reason!=null){
                                        build.SetEnabled(false);
                                        build.pickingMode=PickingMode.Ignore;
                                        build.style.opacity=1;
                                        build.style.backgroundImage=StyleKeyword.None;
                                        build.style.backgroundColor=(Color)new Color32(64,64,64,255);
                                        build.style.color=(Color)new Color32(212,212,212,255);
                                    }
                                }
                            }
                            if(sorter.index==0){
                                foreach(var title in new[]{"Urban Buildings","Resource","Agriculture","Development"}){
                                    var entries=cards.Where(x=>(string)x["category"]==title).OrderByDescending(x=>(bool?)x["town"]).ThenByDescending(x=>(double?)x["levels"]).ToList();
                                    if(entries.Count==0)continue;
                                    var section=Fold(deck,title+"   "+entries.Count,title,buildingSection:true);
                                    if(title=="Agriculture"&&(double?)view["land"]["farmed"] is double farmed&&(double?)state["slots"]?["arable"] is double arable)
                                        Readout(section,"Undeveloped arable land  "+Qty(Math.Max(0,arable-farmed)));
                                    Grid(section,entries);
                                }
                            }else{
                                string field=new[]{"","","levels","profit","perWorker","staff"}[sorter.index];
                                var ranked=sorter.index==1?cards.OrderBy(x=>Name("buildings",(string)x["type"])):
                                    cards.OrderByDescending(x=>(double?)x[field]);
                                Grid(deck,(reverse?ranked.Reverse():ranked).OrderBy(x=>sorter.index!=1&&(double?)x[field]==null).ToList());
                            }
                            foreach(var project in projects.Where(p=>!here.Any(x=>(string)x["type"]==(string)p["type"]))){
                                string type=(string)project["type"];
                                var link=Small(deck,Name("buildings",type)+" × "+project["size"]+" · In construction",()=>OpenBuildingProject(type,sid));
                                link.SetEnabled(!foreign);
                            }
                        }
                        var direction=Small(tools,"Reverse",()=>{retained.reverse=reverse=!reverse;RenderCards();});
                        reverse=retained.reverse;
                        direction.SetEnabled(sorter.index!=0);
                        sorter.RegisterValueChangedCallback(_=>{retained.buildingSort=sorter.index;direction.SetEnabled(sorter.index!=0);retained.reverse=reverse=false;RenderCards();});
                        body.Add(deck);
                        RenderCards();
                    }
                    else if(tab==2)
                    {
                        var row=Strip(body);
                        Metric(row,"ui-population",populationTitle,populationValue);
                        row[0].tooltip=populationTip;
                        Metric(row,"ui-nav-workforce","Unemployed",Qty((double)book["jobless"]*1000),"jobless:"+sid);
                        Metric(row,"ui-food","Food needs met",((double)book["fed"]).ToString("P0"));
                        if(headsAvailable)Professions(body,currentHeads,"population-professions");
                        Census(body,true);
                        if(currentHeads>0&&(double?)census["births"] is double births&&(double?)census["deaths"] is double deaths&&(births>0||deaths>0)){
                            Text(body,"Annual rate per 1,000 people · Last month",14,true);
                            void Rate(string label,double count,string why=null){
                                double rate=12000*count/currentHeads;
                                var line=Strip(body);
                                Cell(line,label);
                                var track=new VisualElement();
                                track.style.width=168;
                                track.style.height=10;
                                track.style.backgroundColor=(Color)new Color32(17,26,30,255);
                                line.Add(track);
                                var fill=new VisualElement();
                                fill.style.width=Length.Percent(Mathf.Min(100,(float)Math.Abs(rate)*100/60));
                                fill.style.height=10;
                                fill.style.backgroundColor=why=="deaths"||rate<0?BarRed:BarGreen;
                                track.Add(fill);
                                Cell(line,(why=="migration"&&rate>0?"+":"")+rate.ToString("N1")+"‰",78,true);
                            }
                            Rate("Births",births);
                            Rate("Deaths",deaths,"deaths");
                            if((double?)census["migIn"] is double incoming&&(double?)census["migOut"] is double outgoing)
                                Rate("Net migration",incoming-outgoing,"migration");
                        }
                        if(!foreign){
                            var classes=Strip(body);
                            Small(classes,"Schools",()=>Open("laws","institutions"));
                            Small(classes,"University",()=>Plan("university",sid));
                            Small(classes,"Laws",()=>Open("laws"));
                        }
                        IndustryRows(industrySorts.For("workforce"),body,book["workforce"],x=>(string)x["name"],(host,job)=>{
                            var line=Strip(host);
                            var portrait=Art(line,"pf-"+job["id"],46,55);
                            Edge(portrait,Brass,1,3);
                            var card=new VisualElement();
                            card.style.flexGrow=1;
                            card.style.flexBasis=0;
                            card.style.marginLeft=4;
                            line.Add(card);
                            var stats=Strip(card);
                            stats.style.backgroundImage=Lacquer(true);
                            stats.style.marginBottom=1;
                            var profession=Cell(stats,(string)job["name"],0,true);
                            if(!foreign)profession.tooltip="Open workforce for "+job["name"];
                            if(!foreign)profession.AddToClassList(PressSurface);
                            if(!foreign)profession.RegisterCallback<ClickEvent>(_=>Open("workforce","profession:"+job["id"]));
                            Cell(stats,Qty((double)job["heads"]*1000),55,true);
                            Cell(stats,$"Living {(double)job["living"]:N1}",75);
                            Cell(stats,$"Fed {(double)job["food"]:P0}",68);
                            var detail=Strip(card);
                            detail.style.backgroundColor=Color.clear;
                            detail.style.marginBottom=0;
                            Cell(detail,"Employed "+Qty((double)job["employed"]*1000));
                            Cell(detail,"Jobless "+Qty((double)job["jobless"]*1000));
                            if((double?)job["plots"] is double plots) Cell(detail,"Plots "+Qty(plots*1000));
                            if((double?)job["literacy"] is double lit) Cell(detail,$"Literacy {lit:P0}");
                            var wages=Strip(card);
                            if((double?)job["vacant"] is double open)Cell(wages,"Open jobs "+Qty(open*1000));
                            if((double?)job["wage"] is double wage)Cell(wages,$"Wage £{wage:N2}");
                            if((double?)job["real"] is double real)Cell(wages,$"Real £{real:N2}");
                        },("name","Profession",false),("heads","People",true),("living","Living",true),("food","Fed",true),("employed","Employed",true),("jobless","Jobless",true),("vacant","Open jobs",true),("wage","Wage",true),("real","Real",true));
                        if(!foreign)Small(body,"Workforce",()=>Open("workforce"));
                    }
                    else if(tab==3)
                    {
                        if(foreign){Prices(body,sid);return;}
                        var controls=Strip(body);
                        var supply=new VisualElement();
                        body.Add(supply);
                        supply.style.display=retained.orders?DisplayStyle.Flex:DisplayStyle.None;
                        var expand=Small(controls,retained.orders?"▼ Supply orders":"› Supply orders",null);
                        expand.clicked+=()=>{
                            retained.orders=!retained.orders;
                            supply.style.display=retained.orders?DisplayStyle.Flex:DisplayStyle.None;
                            expand.text=retained.orders?"▼ Supply orders":"› Supply orders";
                        };
                        var choice=new DropdownField(goods.Select(Good).ToList(),Math.Max(0,goods.FindIndex(g=>Id(g)==retained.good)));
                        choice.style.flexGrow=1;choice.style.minWidth=0;
                        controls.Add(choice);
                        string Pick()=>Id(goods[choice.index]);
                        void Override(string kind)=>Submit("override",new {kind,state=sid,good=Pick(),weeks=26},choice.value+" · "+kind.Replace('_',' '));
                        var orders=Strip(supply);
                        Small(orders,"Guarantee here · 26 weeks",()=>Override("guarantee")).style.flexGrow=1;
                        Small(orders,"Ban exports · 26 weeks",()=>Override("export_ban")).style.flexGrow=1;
                        var store=Strip(supply);
                        Text(store,"Units /wk ",13);
                        var qty=new DoubleField();
                        qty.style.width=86;
                        store.Add(qty);
                        Small(store,"Set store order",()=>{
                            double q=qty.value;
                            if(!(q>=0)||double.IsInfinity(q)){feedbackLine.text="Enter a finite, non-negative quantity.";return;}
                            Submit("set_store_order",new {state=sid,good=Pick(),qtyWeek=q},choice.value+" · "+q+" per week");
                        }).style.flexGrow=1;
                        Text(supply,"Set zero to cancel the order.",13);
                        orders.SetEnabled(!session.Ended);
                        store.SetEnabled(!session.Ended);
                        var links=Strip(supply);
                        Small(links,"View good",()=>Navigate("good",Pick()+"|"+sid));
                        Small(links,"Trade orders",()=>Open("trade","orders:"+Pick()));
                        var build=Small(links,"",()=>{
                            if((string)goods[choice.index]["maker"] is string type)DirectBuild(type,sid);
                        });
                        void Maker()
                        {
                            string type=(string)goods[choice.index]["maker"];
                            build.style.display=type==null?DisplayStyle.None:DisplayStyle.Flex;
                            if(type!=null)build.text="Build "+Name("buildings",type);
                            build.SetEnabled(!session.Ended);
                        }
                        choice.RegisterValueChangedCallback(_=>{retained.good=Pick();Maker();});
                        Maker();
                        Prices(body,sid,choice);
                    }
                    else
                    {
                        var resources=new VisualElement();
                        IndustryInset(resources,new Color32(39,39,35,248));
                        body.Add(resources);
                        void ResourceHeading(string title)
                        {
                            var heading=Text(resources,title,14,true);
                            heading.style.marginTop=heading.style.marginBottom=0;
                            heading.style.height=27;
                            heading.style.unityTextAlign=TextAnchor.MiddleCenter;
                            heading.style.backgroundImage=Lacquer();
                            Edge(heading,new Color32(31,30,27,255),1,1);
                            heading.style.borderTopColor=(Color)new Color32(148,124,81,255);
                            heading.style.borderBottomColor=(Color)new Color32(110,90,60,255);
                        }
                        VisualElement ResourceRow(VisualElement parent)
                        {
                            var line=Strip(parent);
                            line.style.backgroundColor=Color.clear;
                            line.style.marginBottom=0;
                            line.style.paddingLeft=line.style.paddingRight=5;
                            line.style.borderBottomWidth=1;
                            line.style.borderBottomColor=(Color)new Color32(76,69,55,255);
                            return line;
                        }
                        ResourceHeading("Resource potentials");
                        foreach(string key in new[]{"terrain","coast","climate","arable","region"})
                            if(state[key] is JValue value && value.Value!=null) {
                                var line=ResourceRow(resources);
                                Cell(line,char.ToUpperInvariant(key[0])+key.Substring(1),0,true);
                                Cell(line,value.ToString().Replace('_',' ')).style.unityTextAlign=TextAnchor.MiddleRight;
                            }
                        var land=view["land"];
                        if((double?)state["fertility"] is double fertility)
                            Cell(ResourceRow(resources),$"Fertility   ×{fertility:N2}");
                        if(land["harvest"] is JObject harvest)
                        {
                            int year=(int)harvest["year"];
                            string outlook=(int)harvest["outlook"] switch {-1=>"poor",1=>"good",_=>"fair"};
                            string weather=(int)harvest["disaster"] switch {1=>" · Flood",2=>" · Drought",3=>" · Frost",_=>""};
                            Cell(ResourceRow(resources),year<0?"Harvest outlook available in April":$"Harvest {year}   ×{(double)harvest["q"]:N2}   ·   {outlook} outlook{weather}");
                        }
                        if(state["risks"] is JObject risks)
                        {
                            var threats=risks.Properties().Where(x=>(double)x.Value>0).Select(x=>x.Name+((double)x.Value>1?" (high)":"")).ToArray();
                            Cell(ResourceRow(resources),"Weather risks   "+(threats.Length==0?"None":string.Join(", ",threats)));
                        }
                        if((double?)land["farmed"] is double used && state["slots"] is JObject slots)
                        {
                            double arable=(double)slots["arable"];
                            ResourceHeading("Arable land");
                            Cell(ResourceRow(resources),$"{used:N1} of {arable:N1} levels farmed · {Math.Max(0,arable-used):N1} free");
                            if((double?)land["jobs"] is double jobs){
                                string share=jobs>0&&(double?)land["worked"] is double worked?"  ·  "+Math.Min(1,worked/jobs).ToString("P0")+" worked":"";
                                Cell(ResourceRow(resources),Qty(jobs*1000)+" peasant plot jobs"+share);
                            }
                            var crops=new[]{"grain"}.Concat((state["crops"] as JArray??new JArray()).Values<string>()).Distinct();
                            Cell(ResourceRow(resources),"Crops   "+string.Join(", ",crops.Select(id=>Name("goods",id))));
                        }
                        ResourceHeading("Known deposits");
                        var deposits=(state["deposits"] as JArray??new JArray()).Where(d=>(double?)d["known"]>0).ToList();
                        if(deposits.Count==0)Cell(ResourceRow(resources),"No surveyed deposits.");
                        IndustryRows(industrySorts.For("deposits"),resources,deposits,x=>Name("goods",(string)x["good"]),(host,deposit)=>{
                            string id=(string)deposit["good"];
                            var row=ResourceRow(host);
                            Art(row,"g-"+id,27,27);
                            Small(row,Name("goods",id),()=>Navigate("good",id)).style.flexGrow=1;
                            Cell(row,$"{deposit["known"]} levels",88);
                        },("name","Good",false),("known","Levels",true));
                        var allowed=(state["allowed"] as JArray??new JArray()).Values<string>().Select(id=>Name("buildings",id)).ToArray();
                        Stat(body,"Can only be built here",allowed.Length==0?"None":string.Join(", ",allowed));
                        Stat(body,"Government construction",(int?)land["works"] is int works?(works>0?"On":"Off"):"—");
                        var transport=here.Where(x=>(string)t.Find("buildings",(string)x["type"])?["group"]=="Transport"&&(double?)x["levels"]>0).ToList();
                        Text(body,"Transport",16,true);
                        if(transport.Count==0)Text(body,"None built.",13);
                        IndustryRows(industrySorts.For("transport"),body,transport,x=>Name("buildings",(string)x["type"]),(host,site)=>{
                            string type=(string)site["type"];
                            var row=Strip(host);
                            Art(row,BuildingPaintingKey(type),29,29);
                            Cell(row,Name("buildings",type));
                            double run=(double?)site["run"]??1;
                            Cell(row,$"{(double)site["levels"]:N1}"+(run<.995?$" · {1-run:P0} idle":""),135,true);
                        },("name","Building",false),("levels","Levels",true));
                        var moodBody=Fold(body,"Radicals and Loyalists");
                        var mood=view["mood"];
                        if((bool?)mood?["ready"]==true){
                            var scale=Strip(moodBody);
                            scale.style.height=16;
                            double people=(double)mood["people"];
                            foreach(string key in new[]{"rad","neutral","loy"}){
                                var color=key=="rad"?BarRed:key=="loy"?BarGreen:MutedInk;
                                double heads=(double)mood[key], share=people>0?heads/people:0;
                                var slice=new VisualElement();
                                slice.style.flexGrow=(float)share;
                                slice.style.backgroundColor=color;
                                scale.Add(slice);
                                var line=Strip(moodBody);
                                string title=key=="rad"?"Radicals":key=="loy"?"Loyalists":"Neutral";
                                slice.tooltip=title+" "+share.ToString("P1");
                                Cell(line,title).style.color=color;
                                Cell(line,Qty(heads*1000)+" · "+share.ToString("P1"),140);
                                double diff=key=="neutral"?0:(double)mood[key=="rad"?"dRad":"dLoy"];
                                if(Math.Abs(diff)>=.0005)Cell(line,(diff>0?"+":"")+Qty(diff*1000)+" last month",145);
                            }
                            bool heading=false;
                            foreach(bool red in new[]{true,false}){
                                var changes=(JObject)mood[red?"srcR":"srcL"];
                                foreach(var source in changes.Properties().Where(v=>Math.Abs((double)v.Value)>=.0005).OrderByDescending(v=>(double)v.Value)){
                                    if(!heading)Text(moodBody,"What moved them last month",14,true);
                                    heading=true;
                                    var (icon,title,help,links)=ChangeDescription(source.Name,red);
                                    var line=Strip(moodBody);
                                    line.tooltip=help;
                                    Art(line,icon,19,19);
                                    Cell(line,title);
                                    double change=(double)source.Value;
                                    Cell(line,(change>0?"+":"")+Qty(change*1000)+(red?" radicals":" loyalists"),136).style.color=(change>0)==red?BarRed:BarGreen;
                                    if(red&&change>0)AllegianceActions(moodBody,links);
                                }
                            }
                            if(!heading)Text(moodBody,"No one changed side here last month.",13);
                            var more=Strip(moodBody);
                            Small(more,"All states",()=>Navigate("radicals",null,3));
                        }else Text(moodBody,"Radicals and loyalists are not tracked in this game.",13);
                        var projectBody=Fold(body,"Being built");
                        IndustryRows(industrySorts.For("projects"),projectBody,land["projects"].Concat(land["waiting"]),x=>Name("buildings",(string)x["type"]),(host,project)=>{
                            string type=(string)project["type"];
                            var row=Strip(host);
                            Art(row,BuildingPaintingKey(type),28,28);
                            Cell(row,$"{Name("buildings",type)} × {project["size"]}");
                            if(project["weeks"]?.Type==JTokenType.Integer)Cell(row,project["weeks"]+" wk",58);
                            Cell(row,project["place"]!=null?$"Queue #{project["place"]}":(double?)project["stall"]>0?"Stalled":$"{(double)project["frac"]:P0} done",116,true);
                        },("name","Building",false),("size","Size",true),("weeks","Weeks",true),("frac","Progress",true));
                        if(!land["projects"].HasValues&&!land["waiting"].HasValues)Text(projectBody,"Nothing being built here.",13);
                        if(!foreign)Small(projectBody,"Construction queue",()=>Open("construction"));
                        Small(body,country+" · Diplomacy",()=>Open("diplomacy"));
                    }
                });
                return;
            }
            var parts=(selection??"").Split('|');
            var good=goods.FirstOrDefault(g=>Id(g)==parts[0])??goods[0];
            string localState=layoutRoute=="good-context"?cap:parts.Length>1&&states.Contains(parts[1])?parts[1]:null;
            // An opening quote or existing building level does not imply a weekly flow report.
            var projection=view["goodsReport"] as JObject;
            bool narrow=projection!=null;
            if(narrow)retained.tab=(int)projection["tab"];
            bool awaitingReport=(int?)view["week"]==0 && !(narrow?(bool)good["hasOrders"]:good["orders"]!=null);
            bool HasOrders(JToken row)=>!awaitingReport || (double)row["supply"]!=0 || (double)row["demand"]!=0;
            string LocalFlow(double value)=>awaitingReport && value==0?"—":Qty(value);
            string BalanceText(double value,bool localRow)
            {
                if(value==0)return localRow?"±0":"0";
                if(Math.Abs(value)<.005)return value>0?"+<0.01":"−<0.01";
                return localRow && value>0?"+"+Units(value):Units(value);
            }
            string BalanceTip(double value)=>$"Sell orders minus buy orders including traders: {value:R} units";
            var products=narrow?null:good["uses"].Where(u=>(string)u["side"]=="outputs").ToList();
            var primary=products?.GroupBy(p=>(string)p["type"]).OrderByDescending(group=>group.Sum(p=>(int)p["sites"])).Select(group=>group.First()).FirstOrDefault();
            string actionType=narrow?(string)good["actionType"]:(string)primary?["type"];
            if(actionType!=null)panel.RegisterCallback<PointerDownEvent>(evt=>{
                if(evt.button!=1)return;
                evt.StopPropagation();
                if((narrow?(int)good["actionSites"]:(int)primary["sites"])>0)OpenBuildingType(actionType);
                else Plan(actionType);
            });
            Plate("g-"+Id(good),"in the "+country+" Market",goods.Select(Good).ToList(),goods.IndexOf(good),
                i=>Navigate("good",Id(goods[i])+(localState==null?"":"|"+localState)),()=>Pin("good",Id(good),Good(good)));
            Tabs(new[]{"World overview","Market","Local Prices","Applications"},GoodsDefaultTab(layoutRoute),(body,tab)=>{
                if(tab==2){
                    var marketQuote=Text(body,$"Market Price   £{(double)good["price"]:N2}"+(awaitingReport?"   ·   Weekly flows pending":""),16,true);
                    marketQuote.style.unityTextAlign=TextAnchor.MiddleCenter;
                    var sortBar=Strip(body);
                    var keys=new[]{"Default","State","Made","Imports","Used","Exports","Balance","Local price","Levels"};
                    var fields=new[]{"","","made","imp","used","exp","balance","price","levels"};
                    var sort=new DropdownField(keys.ToList(),retained.localSort);
                    sort.style.flexGrow=1;
                    sort.style.minWidth=0;
                    sortBar.Add(sort);
                    bool desc=retained.localDescending;
                    var order=Small(sortBar,"Ascending",()=>{});
                    order.name="good-local-reverse";
                    order.style.width=85;
                    const string flowKey="good-local-trade";
                    bool showTrade=collapsed.Contains(flowKey);
                    var disclosure=Small(sortBar,"",()=>{});
                    disclosure.name=flowKey;
                    disclosure.style.width=136;
                    disclosure.style.fontSize=12;
                    var headings=BarBox(body,415,24);
                    headings.style.backgroundImage=Lacquer(true);
                    Label Column(VisualElement parent,string value,int width,int size=12)
                    {
                        var label=BarText(parent,value,size,Paper);
                        label.style.width=width;
                        label.style.unityTextAlign=TextAnchor.MiddleCenter;
                        label.style.overflow=Overflow.Hidden;
                        label.style.textOverflow=TextOverflow.Ellipsis;
                        label.pickingMode=PickingMode.Position;
                        return label;
                    }
                    const int placeWidth=104,flowWidth=46,balanceWidth=58,priceWidth=93,levelsWidth=68;
                    var localRows=new Dictionary<string,(VisualElement block,Action updateTrade)>();
                    void LocalHeading(int index,int width)
                    {
                        var heading=Column(headings,keys[index],width);
                        heading.AddToClassList(PressSurface);
                        heading.tooltip="Sort by "+keys[index]+". Click again to reverse, then restore default order.";
                        heading.RegisterCallback<ClickEvent>(evt=>{
                            if(evt.button!=0)return;
                            evt.StopPropagation();
                            if(sort.index!=index)sort.index=index;
                            else if(desc==(index>1)){desc=!desc;DrawLocal();}
                            else sort.index=0;
                        });
                    }
                    var list=new VisualElement{name="good-local-rows"};
                    body.Add(list);
                    LocalHeading(1,placeWidth);
                    LocalHeading(2,flowWidth);
                    LocalHeading(4,flowWidth);
                    LocalHeading(6,balanceWidth);
                    LocalHeading(7,priceWidth);
                    LocalHeading(8,levelsWidth);
                    void DrawLocal(){
                        retained.localSort=sort.index;
                        retained.localDescending=desc;
                        order.text=desc?"Descending":"Ascending";
                        order.SetEnabled(sort.index!=0);
                        IEnumerable<string> ranked=states;
                        if(sort.index==1)ranked=states.OrderBy(State);
                        else if(sort.index>1)ranked=states.OrderBy(s=>(double)good["local"][s][fields[sort.index]]).ThenBy(State);
                        if(desc)ranked=ranked.Reverse();
                        if(localRows.Count!=0){
                            // Assign positions after reversal so equal values reverse in the same order too.
                            var positions=new Dictionary<VisualElement,int>(localRows.Count);
                            foreach(var sid in ranked)positions.Add(localRows[sid].block,positions.Count);
                            list.Sort((left,right)=>positions[left].CompareTo(positions[right]));
                            return;
                        }
                        foreach(var sid in ranked){
                            var local=good["local"][sid];
                            var block=BarBox(list,415,0,false);
                            var line=BarBox(block,415,37);
                            MarketFold(line);
                            if(sid==localState){
                                line.style.borderTopColor=line.style.borderBottomColor=Brass;
                                line.style.backgroundColor=(Color)new Color32(78,68,51,230);
                            }
                            string stateName=State(sid);
                            var link=Small(line,stateName,()=>Navigate("state",sid,3));
                            link.style.width=placeWidth-2;
                            link.style.flexShrink=0;
                            link.style.height=33;
                            link.style.marginTop=link.style.marginBottom=0;
                            link.style.fontSize=stateName.Length>21?10:12;
                            link.style.paddingTop=link.style.paddingBottom=0;
                            link.style.paddingLeft=link.style.paddingRight=2;
                            link.style.whiteSpace=WhiteSpace.Normal;
                            link.style.overflow=Overflow.Hidden;
                            link.tooltip=stateName+" · Local Prices";
                            void Quantity(VisualElement host,int k,int width)
                            {
                                double q=(double)local[fields[k]];
                                bool pendingFlow=awaitingReport && q==0 && (k!=6 || !HasOrders(local));
                                string amount=pendingFlow?"—":Math.Abs(q)>=1000?(k==6 && q>0?"+":"")+Qty(q):
                                    k==6?BalanceText(q,true):q>0 && q<.005?"<0.01":Units(q);
                                var cell=Column(host,amount,width,amount.Length>5?11:12);
                                cell.tooltip=pendingFlow?"Awaiting first weekly report":
                                    k==6?BalanceTip(q):$"{keys[k]} per week: {q:R}";
                                if(k==6 && q!=0)cell.style.color=q>0?BarGold:BarGreen;
                            }
                            Quantity(line,2,flowWidth);
                            Quantity(line,4,flowWidth);
                            Quantity(line,6,balanceWidth);
                            double price=(double)local["price"],premium=Vs(local);
                            var quoteCell=Column(line,$"£{price:N2}  {premium:+0%;-0%;0%}",priceWidth,11);
                            quoteCell.tooltip=$"Local price £{price:R} · Base £{(double)local["base"]:R}";
                            if(premium!=0)quoteCell.style.color=(Color)(premium>0?new Color32(255,165,109,255):new Color32(128,203,215,255));
                            double queued=(double)local["queued"];
                            bool hostable=(bool?)local["host"]==true;
                            var levelsCell=Column(line,local["levels"]+(queued>0?"+"+Qty(queued):""),levelsWidth-(hostable?25:0),11);
                            levelsCell.tooltip=$"{local["levels"]} levels · {queued:R} queued";
                            if(hostable)BuildSeal(line,(string)good["maker"],sid,"Build in "+stateName,25);
                            VisualElement tradeLine=null;
                            void UpdateTrade(){
                                if(tradeLine!=null){
                                    tradeLine.style.display=showTrade?DisplayStyle.Flex:DisplayStyle.None;
                                    return;
                                }
                                if(!showTrade)return;
                                tradeLine=BarBox(block,415,22);
                                MarketSurface(tradeLine);
                                Column(tradeLine,"Imports",placeWidth);
                                Quantity(tradeLine,3,94);
                                Column(tradeLine,"Exports",placeWidth);
                                Quantity(tradeLine,5,94);
                            }
                            localRows.Add(sid,(block,UpdateTrade));
                        }
                    }
                    void UpdateDisclosure(){
                        disclosure.text=(showTrade?"▼ ":"› ")+"Imports / Exports";
                        foreach(var row in localRows.Values)row.updateTrade();
                    }
                    disclosure.clicked+=()=>{
                        showTrade=!showTrade;
                        if(showTrade)collapsed.Add(flowKey);else collapsed.Remove(flowKey);
                        UpdateDisclosure();
                    };
                    sort.RegisterValueChangedCallback(_=>{desc=sort.index>1;DrawLocal();});
                    order.clicked+=()=>{desc=!desc;DrawLocal();};
                    DrawLocal();
                    UpdateDisclosure();
                    return;
                }
                if(tab==3)
                {
                    foreach(string key in new[]{"outputs","inputs"}){
                        bool producing=key=="outputs";
                        var section=BarBox(body,415,28);
                        section.style.backgroundImage=Lacquer();
                        section.style.justifyContent=Justify.Center;
                        section.style.borderTopWidth=section.style.borderBottomWidth=1;
                        section.style.borderTopColor=section.style.borderBottomColor=Brass;
                        BarText(section,producing?"Can be produced by":"Can be used by",15,Paper);
                        var methods=good["uses"].Where(m=>(string)m["side"]==key).ToList();
                        if(methods.Count==0){Text(body,"No matching production methods.",13);continue;}
                        var levels=good[key=="outputs"?"sold":"bought"].ToDictionary(x=>(string)x["type"],x=>(double?)x["levels"]??0);
                        var groups=methods.GroupBy(m=>(string)m["type"]).OrderByDescending(g=>levels.TryGetValue(g.Key,out var nLevels)?nLevels:0).ThenBy(g=>g.All(m=>m["needs"].HasValues)).ThenBy(g=>Name("buildings",g.Key));
                        var tileSort=industrySorts.For(key);
                        var tiles=new VisualElement();
                        void DrawTiles()
                        {
                            tiles.Clear();
                            int count=0;
                            VisualElement band=null;
                            foreach(var group in tileSort.Apply(groups,(g,k)=>Name("buildings",g.Key),(g,k)=>levels.TryGetValue(g.Key,out var n)?n:0)){
                                if(count++%4==0){
                                    band=BarBox(tiles,415,0);
                                    band.style.justifyContent=Justify.Center;
                                    band.style.alignItems=Align.Stretch;
                                    band.style.marginBottom=4;
                                }
                                string type=group.Key;
                                bool locked=group.All(m=>m["needs"].HasValues);
                                var tile=new VisualElement();
                                tile.style.width=99;
                                tile.style.marginLeft=tile.style.marginRight=2;
                                tile.style.paddingTop=3;
                                tile.style.backgroundImage=Binding("row");
                                Edge(tile,Brass,1,2);
                                tile.style.alignItems=Align.Center;
                                band.Add(tile);
                                var icon=Art(tile,BuildingPaintingKey(type),48,48);
                                if(locked)icon.style.opacity=.48f;
                                icon.pickingMode=PickingMode.Position;
                                icon.AddToClassList(PressSurface);
                                icon.RegisterCallback<ClickEvent>(evt=>{if(evt.button==0)Plan(type);});
                                var link=Small(tile,Name("buildings",type),()=>Plan(type));
                                link.style.width=95;
                                link.style.fontSize=11;
                                link.style.height=30;
                                link.style.paddingTop=link.style.paddingBottom=0;
                                link.style.whiteSpace=WhiteSpace.Normal;
                                link.style.overflow=Overflow.Hidden;
                                link.tooltip=Name("buildings",type);
                                levels.TryGetValue(type,out double lv);
                                var caption=locked?"Needs "+string.Join(", ",group.First()["needs"].Values<string>().Select(id=>Name("techs",id))):Qty(lv)+" levels";
                                tile.tooltip=caption;
                                var note=BarText(tile,caption,11,BarGold);
                                note.style.width=95;
                                note.style.unityTextAlign=TextAnchor.MiddleCenter;
                                note.style.whiteSpace=WhiteSpace.Normal;
                                note.style.flexGrow=1;
                                note.style.marginBottom=3;
                            }
                        }
                        if(methods.Count>1)tileSort.Strip(body,DrawTiles,("name","Building",false),("levels","Levels",true));
                        body.Add(tiles);
                        DrawTiles();
                        string methodKey="good-methods-"+key;
                        // Fold defaults open. Seed its closed state only on the first visit.
                        if(collapsed.Add(methodKey+"-initialized"))collapsed.Add(methodKey);
                        var steps=Fold(body,"Production Methods "+(producing?"producing ":"using ")+Good(good),methodKey);
                        var toggle=(Button)body[body.IndexOf(steps)-1];
                        toggle.name=methodKey;
                        toggle.style.unityTextAlign=TextAnchor.MiddleLeft;
                        toggle.style.paddingLeft=8;
                        toggle.style.fontSize=14;
                        var methodSort=industrySorts.For(methodKey);
                        var methodList=new VisualElement{name="good-method-list-"+key};
                        void DrawMethods()
                        {
                            methodList.Clear();
                            bool inactive=false;
                            foreach(var method in methodSort.Apply(methods.OrderByDescending(m=>(int)m["sites"]),(m,k)=>k=="type"?Name("buildings",(string)m["type"]):(string)m["name"],(m,k)=>(double)m[k])){
                                string type=(string)method["type"];
                                int active=(int)method["sites"];
                                if(methodSort.Key==null&&active==0&&!inactive){Text(methodList,"Not currently active",14,true);inactive=true;}
                                var row=Strip(methodList);
                                MarketFold(row);
                                var makerIcon=Art(row,BuildingPaintingKey(type),30,30);
                                makerIcon.pickingMode=PickingMode.Position;
                                makerIcon.tooltip=Name("buildings",type);
                                makerIcon.AddToClassList(PressSurface);
                                makerIcon.RegisterCallback<ClickEvent>(evt=>{if(evt.button==0)Plan(type);});
                                if(active>0||methodSort.Key!=null)Cell(row,active.ToString(),28,true);
                                Cell(row,(string)method["name"],0,true);
                                Cell(row,Name("buildings",type)+" · "+Units((double)method["qty"])+"/lvl");
                                foreach(var tech in method["needs"].Values<string>()){
                                    var unlock=Small(methodList,"Requires "+Name("techs",tech),()=>Open("research",tech));
                                    unlock.style.minHeight=32;
                                }
                            }
                        }
                        if(methods.Count>1)methodSort.Strip(steps,DrawMethods,("name","Method",false),("type","Building",false),("sites","Active sites",true),("qty","Units per level",true));
                        steps.Add(methodList);
                        DrawMethods();
                    }
                    if(!good["needs"].HasValues)Text(body,"No pop need includes this good.",13);
                    IndustryRows(industrySorts.For("needs"),body,good["needs"],x=>(string)x["name"],(host,need)=>{
                        string from=(string)need["from"],to=(string)need["to"];
                        string range=from+(to!=null&&from!=to?" to "+to:"");
                        Text(host,"Consumed by Pops at "+((bool)need["wealth"]?"wealth ":"standard of living ")+range+" ("+need["name"]+")",13);
                    },("name","Need",false));
                    return;
                }
                var world=good["world"];
                double made=(double)world["made"], total=(double)world["total"];
                if(tab==1&&localState!=null){
                    var here=good["local"][localState];
                    Text(body,"In "+State(localState)+"   ·   "+here["levels"]+" maker levels",16,true);
                    var line=Strip(body);
                    Readout(line,$"£{(double)here["price"]:N2}   {Vs(here):+0%;-0%;0%}");
                    Cell(line,$"Made {LocalFlow((double)here["made"])}  ·  Used {LocalFlow((double)here["used"])} per week");
                    string cheapest=null,dearest=null;
                    double lowest=double.PositiveInfinity,highest=0;
                    if(narrow){
                        cheapest=(string)good["low"];
                        dearest=(string)good["high"];
                        if(cheapest!=null){
                            lowest=(double)good["lowPrice"];
                            highest=(double)good["highPrice"];
                        }
                    }
                    else foreach(var sid in states){
                        double localPrice=(double)good["local"][sid]["price"];
                        if(!(localPrice>0))continue;
                        if(localPrice<lowest){lowest=localPrice;cheapest=sid;}
                        if(localPrice>=highest){highest=localPrice;dearest=sid;}
                    }
                    if(cheapest!=null){
                        if(lowest==highest)Text(body,$"All quoted states   £{lowest:N2}",13);
                        else {
                            Text(body,"Cheapest  ·  "+State(cheapest)+(cheapest==localState?" (here)":"")+$"   £{lowest:N2}",13);
                            Text(body,"Most expensive  ·  "+State(dearest)+(dearest==localState?" (here)":"")+$"   £{highest:N2}",13);
                        }
                    }
                    var tools=Strip(body);
                    if((bool?)here["host"]==true)Small(tools,"Build "+Name("buildings",(string)good["maker"]),()=>DirectBuild((string)good["maker"],localState)).SetEnabled(!session.Ended);
                    Small(tools,"Compare your states",()=>chooseTab(2));
                }
                var hero=Strip(body);
                var medallion=Art(hero,"g-"+Id(good),86,86);
                medallion.style.backgroundColor=(Color)new Color32(26,46,42,255);
                Edge(medallion,Brass,1,43);
                var card=new VisualElement();
                card.style.flexGrow=1;
                card.style.flexBasis=0;
                hero.Add(card);
                if(tab==0)Text(card,"World production",17,true);
                else Small(card,country+" Market  →",()=>Open("markets","good:"+Id(good))).style.minHeight=34;
                bool pendingProduction=awaitingReport && total==0 && made==0;
                var quote=Text(card,tab==0?(pendingProduction?"Awaiting first report":$"{Qty(made)} of {Qty(total)} units"):$"£{(double)good["price"]:N2}   ·   {Vs(good):+0.0%;-0.0%;0%} vs base",17);
                if(tab!=0)
                {
                    quote.pickingMode=PickingMode.Position;
                    quote.tooltip=(double?)good["base"] is double basePrice && basePrice>0
                        ?$"{State(cap)} · Current price for this good compared with its 1836 base price of £{basePrice:N2}."
                        :$"{State(cap)} · No base price available for this good.";
                }
                if(tab!=0 && Math.Abs(Vs(good))>=.005)
                    quote.style.color=(Color)(Vs(good)>0?new Color32(255,165,109,255):new Color32(128,203,215,255));
                Text(card,pendingProduction?(tab==0?"Production after week 1":"Awaiting first weekly report"):made>0 && total>0 ? $"Rank {world["rank"]} of {world["producers"]}   ·   {made/total:P1} of production" : "No domestic production",13);
                var figures=tab==0 ? world : good;
                var info=Strip(body);
                double demand=(double)figures["demand"], supply=(double)figures["supply"];
                bool pendingOrders=!HasOrders(figures);
                Metric(info,"ui-nav-building","Sell orders",pendingOrders?"Pending":Units(supply),tab==1?"marketorders:sell:"+Id(good):null);
                Metric(info,"ui-nav-market","Buy orders",pendingOrders?"Pending":Units(demand),tab==1?"marketorders:buy:"+Id(good):null);
                Metric(info,"ui-nav-trade","Balance",pendingOrders?"Pending":BalanceText(supply-demand,false));
                if(!pendingOrders)info[info.childCount-1].tooltip=BalanceTip(supply-demand);
                void ShowPrices(string key,string title,bool compare,VisualElement root=null)
                {
                    var values=world[key].OfType<JObject>().ToList();
                    if(values.Count==0)return;
                    root??=body;
                    Text(root,title,15,true);
                    foreach(var entry in values)
                    {
                        string stateId=(string)entry["state"];
                        double price=(double)entry["price"];
                        var line=Strip(root);
                        var button=Small(line,State(stateId),()=>Navigate("state",stateId,3));
                        button.style.flexGrow=1;
                        button.style.flexBasis=0;
                        Cell(line,$"£{price:N2}",86,true);
                        if(compare && (double)good["price"]>0)
                            Cell(line,$"{price/(double)good["price"]-1:+0%;-0%;0%}",60);
                    }
                }
                if(tab==0)
                {
                    var prices=Strip(body);
                    void PriceNote(string caption,string tip,bool gold=false)
                    {
                        var label=Cell(prices,caption,0,gold);
                        label.pickingMode=PickingMode.Position;
                        label.tooltip=tip;
                    }
                    // Both stable rankings preserve state order on ties. Compare raw extrema,
                    // since opening quotes have no spread and distinct prices can round alike.
                    double? median=(double?)world["median"];
                    if(median is double uniform && (double?)world["cheap"].First?["price"]==uniform &&
                        (double?)world["dear"].First?["price"]==uniform)
                    {
                        PriceNote($"All quoted states   £{uniform:N2}",
                            "Every quoted state has the same price for this good after conversion to your currency.",true);
                        ShowPrices("cheap","State quotes",false);
                    }
                    else
                    {
                        if(median.HasValue)PriceNote($"Median £{median.Value:N2}",
                            "Median price for this good across quoted states after conversion to your currency.",true);
                        if((double?)world["spread"] is double spread)PriceNote($"High / low {spread:N1}×",
                            "Highest quoted state price divided by the lowest after conversion to your currency.");
                        ShowPrices("dear","Most expensive states",false);
                        ShowPrices("cheap","Cheapest states",false);
                    }
                    Small(body,"Trade partners",()=>Open("trade","routes:"+Id(good)));
                    var overseas=Fold(body,"Overseas");
                    IndustryRows(industrySorts.For("overseas"),overseas,good["overseas"],x=>(string)x["name"],(host,quoteRow)=>{
                        double value=(double)quoteRow["price"],reference=(double)quoteRow["ref"];
                        var line=Strip(host);
                        Cell(line,quoteRow["name"]+" "+quoteRow["side"]);
                        Cell(line,$"£{value:N2}",68,true);
                        Cell(line,reference>0?(value/reference-1).ToString("+0%;-0%;0%"):"—",64).tooltip="Against normal";
                    },("name","Market",false),("price","Price",true));
                    Small(overseas,"Overseas markets",()=>Navigate("overseas"));
                    return;
                }
                var charges=Strip(body);
                Cell(charges,"Consumption taxes  "+((double)good["duty"]).ToString("P1"),0,true);
                Cell(charges,awaitingReport && (double)good["net"]==0?"Tariffs   Pending":$"Tariffs   £{(double)good["net"]:N2}",0,true);
                for(int i=0;i<2;i++)
                {
                    var policy=good["tariffs"][i];
                    string direction=i==0?"import":"export";
                    int current=(int)policy["level"];
                    var tariff=Strip(body);
                    Cell(tariff,i==0?"Imports":"Exports");
                    var tariffSession=session;
                    string tariffNation=nation,tariffGood=Id(good),prefix="good-tariff-"+direction+"-";
                    var status=Text(body,"",12,true);
                    status.name=prefix+"status";
                    status.style.whiteSpace=WhiteSpace.NoWrap;
                    status.style.height=18;
                    var choices=new List<(Button button,int level,bool blocked,string tip)>(7);
                    int? requested=null;
                    foreach(var order in tariffSession.PendingOrders)
                        if((string)order["kind"]=="setTariffLevel" && (string)order["nation"]==tariffNation &&
                           order["args"] is JObject args && (string)args["good"]==tariffGood && (string)args["dir"]==direction)
                            requested=(int?)args["level"];
                    void ShowTariff()
                    {
                        status.text=$"Settled {current:+0;-0;0}"+(requested is int target?$" · Queued {target:+0;-0;0}":"");
                        foreach(var choice in choices){
                            bool pressed=choice.level==(requested??current);
                            Edge(choice.button,pressed?BarGold:Color.clear,2,3);
                            choice.button.tooltip=choice.tip+(requested==choice.level?" · queued":"");
                            choice.button.style.opacity=pressed || !choice.blocked?1f:.55f;
                            choice.button.SetEnabled(!tariffSession.Ended && !choice.blocked && !pressed);
                        }
                    }
                    foreach(var step in policy["steps"]){
                        int level=(int)step["level"];
                        string label=(string)step["name"];
                        bool blocked=(bool)policy["locked"]||level!=0&&(double)step["cap"]<=0;
                        var button=Small(tariff,level.ToString("+0;-0;0",System.Globalization.CultureInfo.InvariantCulture),()=>{
                            if(blocked || level==(requested??current) || tariff.panel==null)return;
                            if(session!=tariffSession || nation!=tariffNation || session.Ended || session.DisplayDay.Week!=(int)view["week"]){
                                status.text="Refresh the panel before placing an order.";
                                return;
                            }
                            try{
                                IssueLocal(JObject.FromObject(new {kind="setTariffLevel",nation=tariffNation,
                                    args=new {good=tariffGood,dir=direction,level}}),route);
                            }
                            catch(Exception error){status.text="Order failed. "+error.Message;return;}
                            requested=level;
                            ShowTariff();
                        });
                        button.name=prefix+level;
                        button.style.width=39;
                        button.style.paddingLeft=button.style.paddingRight=0;
                        button.style.color=level<0?BarGreen:level>0?BarGold:Color.white;
                        button.tooltip=label+$" · {(double)step["rate"]:P1} · law cap {(double)step["cap"]:P0}"+
                            (level==current?" · active":(bool)policy["locked"]?" · locked until week "+policy["until"]:blocked?" · unavailable under current law":"");
                        choices.Add((button,level,blocked,button.tooltip));
                    }
                    ShowTariff();
                    if((int?)policy["undoUntil"] is int until)Text(body,$"Undo until week {until}, then locked until week {policy["until"]}.",12);
                    if((bool)policy["locked"])Text(body,$"{direction} level locked until week {policy["until"]}",13);
                }
                Text(body,"Market Price   ·   "+State(cap),16,true);
                var samples=(JArray)good["history"];
                if(samples.Count>=2)
                {
                    var series=samples.Values<double>().ToArray();
                    int lastWeek=series.Length-1;
                    double low=series.Min(),high=series.Max();
                    // Leave at least a quarter of the price on each side so a small move
                    // cannot fill the plot. Round the displayed limits outwards.
                    double pad=Math.Max(.01,high*.25);
                    double tick=Math.Pow(10,Math.Floor(Math.Log10(high+pad))-1);
                    double floor=Math.Max(0,Math.Floor((low-pad)/tick)*tick);
                    double ceiling=Math.Ceiling((high+pad)/tick)*tick;
                    string Axis(double value)=>value>=100000?$"£{value:0.#E+0}":$"£{value:0.00#}";
                    string Ago(int ago)=>ago==0?"Latest":ago==1?"1 week ago":$"{ago} weeks ago";
                    var chart=BarBox(body,415,93,false);
                    chart.name="goods-price-history";
                    chart.style.backgroundColor=(Color)new Color32(57,48,42,255);
                    if(!chartBacking)chartBacking=Resources.Load<Texture2D>("chart-backing");
                    if(chartBacking)chart.style.backgroundImage=chartBacking;
                    Edge(chart,new Color32(85,73,60,255),1,1);
                    chart.tooltip=$"Low £{low:N2}   ·   High £{high:N2}   ·   {series.Length} weekly prices";
                    var plot=BarBox(chart,328,62);
                    plot.name="goods-price-plot";
                    BarPlace(plot,76,6);
                    plot.style.backgroundColor=(Color)new Color32(39,35,32,224);
                    Edge(plot,new Color32(56,49,43,255),1,1);
                    plot.style.borderTopColor=plot.style.borderLeftColor=(Color)new Color32(22,19,17,255);
                    plot.style.borderBottomColor=(Color)new Color32(107,91,70,210);
                    void AxisLabel(string caption,float x,float y,int width,TextAnchor align)
                    {
                        var mark=BarText(chart,caption,12,Paper);
                        BarPlace(mark,x,y);
                        mark.style.width=width;
                        mark.style.height=17;
                        mark.style.unityTextAlign=align;
                    }
                    AxisLabel(Axis(ceiling),2,3,69,TextAnchor.MiddleRight);
                    AxisLabel(Axis(floor),2,53,69,TextAnchor.MiddleRight);
                    AxisLabel(Ago(lastWeek),76,70,90,TextAnchor.MiddleLeft);
                    AxisLabel(Ago(0),346,70,58,TextAnchor.MiddleRight);
                    var hover=BarText(chart,"",12,BarGold);
                    hover.name="goods-price-sample";
                    BarPlace(hover,166,70);
                    hover.style.width=180;
                    hover.style.height=17;
                    hover.style.unityTextAlign=TextAnchor.MiddleCenter;
                    int selectedWeek=-1;
                    void SelectWeek(int week)
                    {
                        if(week==selectedWeek)return;
                        selectedWeek=week;
                        hover.text=week<0?"":$"{Ago(lastWeek-week)} · £{series[week]:G7}";
                        plot.MarkDirtyRepaint();
                    }
                    plot.RegisterCallback<PointerMoveEvent>(evt=>{
                        var rect=plot.contentRect;
                        if(rect.width>6)SelectWeek(Mathf.RoundToInt(lastWeek*Mathf.Clamp01((evt.localPosition.x-rect.xMin-3)/(rect.width-6))));
                    });
                    plot.RegisterCallback<PointerLeaveEvent>(_=>SelectWeek(-1));
                    plot.generateVisualContent+=ctx=>{
                        var rect=plot.contentRect;
                        if(rect.width<=6 || rect.height<=6)return;
                        var pen=ctx.painter2D;
                        pen.lineWidth=1;
                        pen.strokeColor=new Color32(156,139,118,35);
                        pen.BeginPath();
                        for(float x=rect.xMin+12;x<rect.xMax;x+=12){
                            pen.MoveTo(new Vector2(x,rect.yMin));
                            pen.LineTo(new Vector2(x,rect.yMax));
                        }
                        for(float y=rect.yMin+10;y<rect.yMax;y+=10){
                            pen.MoveTo(new Vector2(rect.xMin,y));
                            pen.LineTo(new Vector2(rect.xMax,y));
                        }
                        pen.Stroke();
                        Vector2 Point(int j)=>new Vector2(rect.xMin+3+(rect.width-6)*j/lastWeek,
                            rect.yMax-3-(rect.height-6)*(float)((series[j]-floor)/(ceiling-floor)));
                        void Trace(float width,Color tint)
                        {
                            pen.lineWidth=width;
                            pen.strokeColor=tint;
                            pen.BeginPath();
                            pen.MoveTo(Point(0));
                            for(int j=1;j<=lastWeek;j++)pen.LineTo(Point(j));
                            pen.Stroke();
                        }
                        Trace(3,new Color32(111,147,229,54));
                        Trace(1.35f,new Color32(157,181,239,255));
                        if(selectedWeek<0)return;
                        var dot=Point(selectedWeek);
                        pen.lineWidth=1;
                        pen.strokeColor=new Color32(206,221,255,134);
                        pen.BeginPath();
                        pen.MoveTo(new Vector2(dot.x,rect.yMin));
                        pen.LineTo(new Vector2(dot.x,rect.yMax));
                        pen.Stroke();
                        pen.fillColor=new Color32(212,229,255,255);
                        pen.BeginPath();
                        pen.Arc(dot,2.5f,Angle.Degrees(0),Angle.Degrees(360));
                        pen.Fill();
                    };
                }
                else
                {
                    var emptyChart=BarBox(body,415,65);
                    emptyChart.style.justifyContent=Justify.Center;
                    emptyChart.style.marginBottom=5;
                    emptyChart.style.backgroundColor=(Color)new Color32(39,35,32,245);
                    Edge(emptyChart,new Color32(56,49,43,255),1,1);
                    emptyChart.style.borderTopColor=emptyChart.style.borderLeftColor=(Color)new Color32(22,19,17,255);
                    emptyChart.style.borderBottomColor=(Color)new Color32(107,91,70,210);
                    emptyChart.tooltip=(samples.Count==0?"No weekly prices recorded.":$"One weekly price recorded: £{(double)samples[0]:N2}.")+
                        " At least two observations are needed to draw the price history.";
                    emptyChart.generateVisualContent+=ctx=>{
                        var rect=emptyChart.contentRect;
                        var pen=ctx.painter2D;
                        pen.lineWidth=1;
                        pen.strokeColor=new Color32(139,125,104,35);
                        pen.BeginPath();
                        for(float x=rect.xMin+12;x<rect.xMax;x+=12){
                            pen.MoveTo(new Vector2(x,rect.yMin));
                            pen.LineTo(new Vector2(x,rect.yMax));
                        }
                        for(float y=rect.yMin+12;y<rect.yMax;y+=12){
                            pen.MoveTo(new Vector2(rect.xMin,y));
                            pen.LineTo(new Vector2(rect.xMax,y));
                        }
                        pen.Stroke();
                    };
                    BarText(emptyChart,"No price history yet",14,Paper);
                }
                var links=Strip(body);
                Small(links,"Trade",()=>Open("trade","routes:"+Id(good)));
                Small(links,"Market movers",()=>Navigate("olmarket"));
                var actions=Strip(body);
                Small(actions,"Embargo",()=>Open("trade","orders:"+Id(good)));
                Small(actions,"Ban exports",()=>Submit("override",new {kind="export_ban",good=Id(good),weeks=26},Good(good)+" · 26 week export ban")).SetEnabled(!session.Ended);
                Small(actions,"Guarantee supply",()=>Submit("override",new {kind="guarantee",state=cap,good=Id(good),weeks=26},Good(good)+" · 26 week guarantee in "+State(cap))).SetEnabled(!session.Ended);
                if((string)good["maker"] is string maker && (narrow?(bool)good["host"]:states.Any(s=>(bool?)good["local"][s]["host"]==true)))
                    Small(body,"Build "+Name("buildings",maker),()=>DirectBuild(maker)).SetEnabled(!session.Ended);
                var partners=Fold(body,"Best partners for this good");
                ShowPrices("sell","Sell to",true,partners);
                ShowPrices("buy","Buy from",true,partners);
                if(!world["buy"].HasValues && !world["sell"].HasValues)Text(partners,"No partner pays more or sells for less than your market right now.",13);
                var books=Strip(body);
                books.style.alignItems=Align.FlexStart;
                void Orders(bool sold)
                {
                    var column=new VisualElement();
                    column.style.flexBasis=0;
                    column.style.flexGrow=1;
                    column.style.minWidth=0;
                    books.Add(column);
                    string side=sold?"sell":"buy";
                    var tally=good["orders"];
                    double amount=tally==null?(sold?supply:demand):(double)tally[side+"Total"];
                    var header=Readout(column,(sold?"Sold by":"Bought by")+"   "+(pendingOrders?"Pending":Units(amount)));
                    header.tooltip=side+" orders";
                    if(tally!=null){
                        if(!tally[side].HasValues)Text(column,(sold?"Nothing of yours sells ":"No one of yours buys ")+Good(good)+".",13);
                        string OrderLabel(JToken entry)
                        {
                            string type=(string)entry["type"],kind=(string)entry["kind"];
                            return kind switch{
                                "building"=>Name("buildings",type),"pops"=>"Pop Needs","sites"=>"Construction sites",
                                "imports"=>"Trade routes in","exports"=>"Trade routes out","freight"=>"Trade routes",
                                "store"=>"State stores",_=>((int?)entry["holder"]) switch{3=>"Owners",4=>"State stores",6=>"Construction sites",7=>"Overseas buyers",_=>"Other"}
                            };
                        }
                        IndustryRows(industrySorts.For(side),column,tally[side],x=>OrderLabel(x),(host,entry)=>{
                            var line=Strip(host);
                            string type=(string)entry["type"],kind=(string)entry["kind"];
                            string label=OrderLabel(entry);
                            Action jump=kind switch{
                                "building"=>()=>Plan(type),"pops"=>()=>Open("population"),"sites"=>()=>Open("construction"),
                                "imports" or "exports"=>()=>Open("trade","routes:"+Id(good)),_=>null
                            };
                            if(kind=="building")Art(line,BuildingPaintingKey(type),21,21);
                            if(jump!=null){
                                var link=Small(line,label,jump);
                                link.style.flexGrow=1;
                                link.style.flexBasis=0;
                                link.style.height=StyleKeyword.Auto;
                                link.style.minHeight=32;
                                link.style.fontSize=12;
                            }else Cell(line,label);
                            if(sold&&kind=="building"&&type!="plots"&&(narrow?good["producers"].Values<string>().Contains(type):products.Any(x=>(string)x["type"]==type&&!x["needs"].HasValues)))
                                BuildSeal(line,type,null,"Build "+label,22);
                            var qty=Cell(line,"≈"+Qty((double)entry["amount"]),55,true);
                            qty.tooltip=((double)entry["amount"]).ToString("N3")+" units";
                            if(entry["parts"] is JArray details)foreach(var part in details){
                                var sub=Strip(host);
                                sub.style.marginLeft=10;
                                sub.style.backgroundColor=Color.clear;
                                string sid=(string)part["state"];
                                if(sid!=null){
                                    var place=Small(sub,(sold?"From ":"To ")+State(sid)+((bool?)part["own"]==false&&part["nation"]?.Type==JTokenType.String?" ("+Name("nations",(string)part["nation"])+")":""),()=>Navigate("state",sid));
                                    place.style.flexBasis=0;
                                    place.style.flexGrow=1;
                                    place.style.height=StyleKeyword.Auto;
                                    place.style.minHeight=26;
                                }else Cell(sub,kind=="pops"?Name("professions",(string)part["prof"]):
                                    kind=="sites"?Name("buildings",(string)part["type"]):
                                    part["regionName"]!=null?(sold?"From ":"To ")+part["regionName"]:sold?"Landed earlier":"Route stopped");
                                Cell(sub,"≈"+Qty((double)part["amount"]),55);
                            }
                        },("name","Source",false),("amount","Units",true));
                        return;
                    }
                    double rest=amount-good[sold?"sold":"bought"].Sum(x=>(double)x["amount"]);
                    IndustryRows(industrySorts.For(side),column,good[sold?"sold":"bought"],x=>Name("buildings",(string)x["type"]),(host,entry)=>{
                        string type=(string)entry["type"];
                        var line=Strip(host);
                        double units=(double)entry["amount"];
                        var button=Small(line,Name("buildings",type),()=>Plan(type));
                        button.style.flexGrow=1;
                        button.style.flexBasis=0;
                        button.style.height=42;
                        button.style.fontSize=12;
                        button.tooltip=$"{entry["levels"]} levels · Open construction planner";
                        if(sold && type!="plots")BuildSeal(line,type,null,"Build "+Name("buildings",type),23);
                        Cell(line,units>0?"≈"+Qty(units):LocalFlow(units),52);
                    },("name","Building",false),("amount","Units",true));
                    if(rest>.005*Math.Max(1,amount))Text(column,(sold?"Other sellers":"Other buyers")+" ≈"+Qty(rest),12);
                }
                Orders(true);
                Orders(false);
                if(good["orders"]==null)Text(body,"Building quantities are estimates from production methods and weekly output.",12);
                Small(body,"Pinned goods",()=>Navigate("olgoods"));
            });
        }
    }
}
