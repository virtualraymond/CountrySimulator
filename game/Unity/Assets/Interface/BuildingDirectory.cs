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
        // Use the same existing fallback paintings as the browser directory.
        static string BuildingPaintingKey(string type)=>paintings?["bi-"+type]!=null?"bi-"+type:type switch {
            "teap" or "coffeep" or "silkp" or "opiump"=>"b-cotton",
            "orchard"=>"b-farm","armory"=>"b-steel","arts_academy"=>"b-university",
            "urban_centre"=>"b-exchange","construction"=>"ui-ic-crane",_=>"b-"+type
        };

        // Luxury furniture's first step still has a secondary.* ID. Use the
        // production group and step from the catalog instead of parsing names.
        static string BuildingVariant(string type,bool luxury)
        {
            if(luxury && type is ("garment" or "furniture"))
            {
                string key="bi-"+type+"_luxury";
                if(paintings?[key]!=null)return key;
            }
            return BuildingPaintingKey(type);
        }

        internal static string LuxuryChoice(string type,JToken step)=>
            type is ("garment" or "furniture") && (string)step?["group"]=="luxury"
                && paintings?["pm-"+(string)step["id"]]==null
                ?BuildingVariant(type,(int?)step["step"]>0):null;

        // Dedicated plates distinguish active defaults (such as clerical educators)
        // from disabled methods whose artwork already includes the cancellation bar.
        void MarkEmptyStep(VisualElement plate,string id)
        {
            var step=setup.Tables.Find("methodsteps",id);
            if((int?)step?["step"]!=0||(string)step["group"]=="power"||paintings?["pm-"+id]!=null)return;
            var art=plate as Image??plate.Q<Image>();
            if(art!=null)art.style.opacity=.18f;
            var mark=new VisualElement{pickingMode=PickingMode.Ignore};
            mark.style.position=Position.Absolute;
            mark.style.left=mark.style.right=mark.style.top=mark.style.bottom=0;
            plate.Add(mark);
            mark.generateVisualContent+=context=>{
                var pen=context.painter2D;
                var center=new Vector2(mark.layout.width*.5f,mark.layout.height*.5f);
                float radius=Mathf.Min(center.x,center.y)*.62f;
                var diagonal=new Vector2(radius*.707f,radius*.707f);
                pen.lineWidth=Mathf.Max(1.5f,radius*.2f);
                pen.strokeColor=new Color32(174,138,189,255);
                pen.BeginPath();
                pen.Arc(center,radius,Angle.Degrees(0),Angle.Degrees(360));
                pen.Stroke();
                pen.BeginPath();
                pen.MoveTo(center-diagonal);
                pen.LineTo(center+diagonal);
                pen.Stroke();
            };
        }

        sealed class MethodPickerState { public string site,type,group; }

        sealed class DirectoryVisit
        {
            public string search="",area,type,sort="Size";
            public bool filters=true,reverse,grouped=true,domestic;
            public readonly Dictionary<string,string> picks=new();
            public readonly HashSet<string> opened=new(),selected=new();
        }
        readonly System.Runtime.CompilerServices.ConditionalWeakTable<CampaignSession,DirectoryVisit> directoryVisits=new();
        DirectoryVisit DirectoryState()=>directoryVisits.GetValue(session,_=>new DirectoryVisit());

        void OpenBuildingType(string id)
        {
            var visit=DirectoryState();
            visit.type=id;
            visit.opened.Add(id);
            Open("buildings");
        }

        double directoryQueuedLevels;
        int directoryUnfunded;

        // One card per type. Expanding it exposes the exact sites and their orders.
        void BuildingDirectory(JObject view,ReportChoices retained=null)
        {
            directoryQueuedLevels=(double?)view["directory"]?["queuedLevels"]??0;
            directoryUnfunded=(int?)view["directory"]?["unfunded"]??0;
            var panel=Panel(retained);
            panel.AddToClassList("building-directory");
            var tables=setup.Tables;
            int owner=tables["nations"].IndexOf((string)view["nation"]);
            var visit=DirectoryState();
            visit.area=(string)view["selectedState"]??visit.area;
            JToken Facts(JObject b)=>view["directory"]?["byId"]?[(string)b["id"]]??b;
            // Paint the accepted mix now. Report refresh recalculates locks and deltas.
            var previews=new Dictionary<string,JObject>();
            JToken Selection(JObject b)=>previews.TryGetValue((string)b["id"],out var preview)?preview:Facts(b);
            string SelectedMethod(JObject b)=>(string)(Selection(b)["method"]??b["method"]);
            double Staff(JObject b)=>(double?)Facts(b)["staff"]??(b["emp"] as JArray)?.Values<double>().Sum()??0;
            int Queued(JObject b)=>(int?)Facts(b)["queued"]??0;
            var places=ReportStateNames(view["states"].Values<string>());
            if(visit.area!=null && !places.ContainsKey(visit.area))visit.area=null;
            string State(JObject b)
            {
                var state=tables["states"][(int)b["state"]];
                return places.TryGetValue((string)state["id"],out var name)?name:(string)state["name"];
            }
            string TypeId(JObject b) => (string)b["type"];
            string Caption(string type) => (string)tables.Find("buildings",type)?["name"]??type;
            static bool Flag(JObject b,string key)
            {
                var value=b[key];
                return value!=null && value.Type!=JTokenType.Null && (value.Type==JTokenType.Boolean ? (bool)value :
                    value.Type==JTokenType.String ? !string.IsNullOrEmpty((string)value) : (double)value!=0);
            }
            static double Size(JObject b) => (double?)b["levels"]??(double?)b["built"]??0;
            // As on the browser's Registry, staffing is in thousands and output is weekly.
            bool openingWeek=(int?)view["week"]==0;
            const string awaiting="Awaiting first weekly report";
            bool Unreported(JObject b)
            {
                if(!openingWeek)return false;
                var account=b["acct"] as JObject;
                return ((double?)account?["revenue"]??0)==0 && ((double?)account?["inputs"]??0)==0 &&
                    ((double?)account?["wages"]??0)==0 && ((double?)account?["profit"]??0)==0;
            }
            double? Productivity(JObject b)
            {
                double staff=Staff(b);
                if(staff<=0 || !(b["acct"] is JObject a) || Unreported(b))return null;
                return (((double?)a["revenue"]??0)-((double?)a["inputs"]??0))*52/staff;
            }
            string Group(string type)
            {
                if(type=="wagonyard" || type=="stock_exchange" || type=="tenements")return "Urban";
                if(type=="powerstation" || type=="construction")return "Development";
                string sector=(string)tables.Find("buildings",type)?["group"]??"";
                if(sector.StartsWith("Land") || sector.StartsWith("Mines"))return "Rural";
                return sector.StartsWith("Public") || sector=="Transport" ? "Development" : "Urban";
            }
            string Ownership(JObject b) => (int?)b["ownerType"]==4 ? "Government" :
                (int?)b["ownerNation"] is int n && n!=owner ? "Foreign" : "Private";
            string Status(JObject b)
            {
                if(Flag(b,"closed"))return "Closed";
                if(Flag(b,"mothballed"))return "Mothballed";
                if((bool?)Facts(b)["strike"]==true)return "On strike";
                if(Flag(b,"short"))return "Short of inputs";
                if((double?)Facts(b)["staffFill"]<.9)return "Short of staff";
                return (double?)b["acct"]?["profit"]<0 ? "Losing money" : "Running";
            }
            var sites=view["buildings"].OfType<JObject>()
                .Where(b=>!Flag(b,"plot") && TypeId(b)!="plots" && b["into"]?.Type is null or JTokenType.Null).ToList();
            // Pins, subsidies and bulk methods always use national scope, even
            // when the user filters the displayed sites.
            var byType=new Dictionary<string,List<JObject>>();
            foreach(var site in sites)
            {
                string type=TypeId(site);
                if(!byType.TryGetValue(type,out var members))byType.Add(type,members=new List<JObject>());
                members.Add(site);
            }
            var opened=visit.opened;
            bool expandFirst=Environment.GetEnvironmentVariable("LEDGER_UI_ROUTE")=="buildings-expanded";
            var subsidyOrders=new Dictionary<string,bool>();
            var saleOrders=new Dictionary<string,bool>();
            var constructionOrders=new Dictionary<string,double>();
            // A click queues an order, then the publication refresh rebuilds
            // the directory before settlement. Replay the inbox in issue order
            // so the last intent (including a reversal) stays visible.
            foreach(var order in session.PendingOrders){
                if((string)order["nation"]!=nation||!(order["args"] is JObject args))continue;
                string id=(string)args["type"];
                switch((string)order["kind"]){
                    case "state_build" when id!=null:
                        constructionOrders.TryGetValue(id,out double count);
                        constructionOrders[id]=count+((double?)args["size"]??1);
                        break;
                    case "nudge" when args["on"]?.Type==JTokenType.Boolean:
                        if((string)args["kind"]=="subsidy"&&id!=null)subsidyOrders[id]=(bool)args["on"];
                        if((string)args["kind"]=="privatize"&&(string)args["building"] is string site)
                            saleOrders[site]=(bool)args["on"];
                        break;
                }
            }
            var messages=new Dictionary<string,string>();
            var bronze=new Color32(106,89,62,255);
            var dark=new Color32(31,29,25,255);
            VisualElement Line(VisualElement parent)
            {
                var row=Row(parent);
                row.style.flexWrap=Wrap.NoWrap;
                row.style.marginBottom=2;
                row.style.minWidth=0;
                return row;
            }
            Label CompactLabel(VisualElement root,string caption)
            {
                var label=Text(root,caption,13);
                label.style.color=(Color)new Color32(175,166,147,255);
                label.style.marginTop=label.style.marginBottom=0;
                label.style.whiteSpace=WhiteSpace.NoWrap;
                return label;
            }
            static void SingleLine(Button title,int preferred)
            {
                var style=title.style;
                style.whiteSpace=WhiteSpace.NoWrap;
                style.overflow=Overflow.Hidden;
                style.textOverflow=TextOverflow.Ellipsis;
                style.fontSize=preferred;
                title.RegisterCallback<GeometryChangedEvent>(e=>{
                    if(e.newRect.width==e.oldRect.width || title.contentRect.width<=0)return;
                    float measured=title.MeasureTextSize(title.text,0,VisualElement.MeasureMode.Undefined,
                        0,VisualElement.MeasureMode.Undefined).x;
                    if(measured>0)style.fontSize=Mathf.Clamp(Mathf.Floor(title.resolvedStyle.fontSize*
                        title.contentRect.width/measured),11,preferred);
                });
            }
            Button Key(VisualElement root,string caption,Action clicked,int height=24)
            {
                var b=Control(root,caption,clicked);
                Enamel(b);
                b.style.minWidth=0;
                b.style.marginTop=b.style.marginBottom=0;
                b.style.marginLeft=b.style.marginRight=2;
                b.style.paddingLeft=b.style.paddingRight=2;
                b.style.height=height;
                b.style.flexGrow=1;
                b.style.flexBasis=0;
                b.style.fontSize=13;
                b.style.alignItems=Align.Center;
                b.style.justifyContent=Justify.Center;
                return b;
            }
            Button Icon(VisualElement root,string key,string description,Action click,int size=20,bool gilded=false)
            {
                var b=Key(root,"",click);
                var image=Art(b,key,size,size,gilded);
                if(image.image==null) image.image=Painting(key.StartsWith("pm-")?"ui-rail-building":"ui-ic-grid");
                b.tooltip=description;
                return b;
            }
            var searchBox=new VisualElement();
            searchBox.style.backgroundImage=Lacquer(true);
            Edge(searchBox,bronze,1,1);
            panel.Add(searchBox);
            var searchRow=Band(searchBox,33);
            searchRow.style.justifyContent=Justify.Center;
            var glass=Art(searchRow,"action-filter-magnifier",17,17);
            glass.style.marginRight=8;
            var well=new VisualElement();
            well.style.width=Length.Percent(56);
            well.style.height=26;
            searchRow.Add(well);
            var query=new TextField { name="directory-search",value=visit.search };
            query.style.width=Length.Percent(100);
            query.style.height=26;
            query.style.paddingTop=query.style.paddingBottom=0;
            // The text element sits inside Unity's clipping viewport. Size every
            // intermediate box, since a taller editor cannot enlarge its clip.
            var editor=(TextElement)query.textEdition;
            for(VisualElement line=editor;line!=null && line!=query;line=line.parent)
            {
                line.style.paddingTop=line.style.paddingBottom=0;
                line.style.marginTop=line.style.marginBottom=0;
                line.style.height=line.style.minHeight=22;
                line.style.flexShrink=0;
                line.style.alignSelf=Align.Stretch;
            }
            editor.style.fontSize=13;
            editor.style.unityTextAlign=TextAnchor.MiddleLeft;
            query.RegisterCallback<PointerDownEvent>(evt=>{
                // Leave clicks on the text to Unity's caret and selection handling.
                if(evt.button==0 && evt.target!=editor) editor.Focus();
            },TrickleDown.TrickleDown);
            query.style.marginTop=query.style.marginBottom=0;
            query.style.marginLeft=query.style.marginRight=0;
            query.style.fontSize=13;
            query.tooltip="Search by building, state or production method";
            var input=query.Q<VisualElement>("unity-text-input")??query;
            input.style.backgroundImage=StyleKeyword.None;
            input.AddToClassList("directory-search-well");
            input.style.backgroundColor=(Color)new Color32(33,30,26,255);
            input.style.color=Paper;
            input.style.paddingLeft=7;
            input.style.marginLeft=0;
            void Recess()
            {
                Edge(input,new Color32(48,43,36,255),1,3);
                input.style.borderTopColor=(Color)new Color32(22,20,18,255);
                input.style.borderBottomColor=(Color)new Color32(81,72,57,255);
            }
            Recess();
            query.RegisterCallback<FocusInEvent>(_=>Edge(input,Brass,1,3));
            query.RegisterCallback<FocusOutEvent>(_=>Recess());
            well.Add(query);
            // Keep the empty prompt outside the scrolling edit viewport.
            var prompt=Inscription(well,"Search…",13);
            prompt.name="directory-search-prompt";
            prompt.pickingMode=PickingMode.Ignore;
            prompt.style.position=Position.Absolute;
            prompt.style.top=prompt.style.bottom=0;
            prompt.style.left=7;
            prompt.style.right=3;
            prompt.style.color=(Color)new Color32(187,178,163,255);
            bool editing=false;
            void ShowPrompt()=>prompt.style.display=!editing && string.IsNullOrEmpty(query.value)
                ?DisplayStyle.Flex:DisplayStyle.None;
            ShowPrompt();
            query.RegisterCallback<FocusInEvent>(_=>{editing=true;ShowPrompt();});
            query.RegisterCallback<FocusOutEvent>(_=>{editing=false;ShowPrompt();});
            Action Draw=null;
            var summary=Key(searchBox,"",()=>{},25);
            summary.name="directory-filter-toggle";
            summary.style.flexGrow=0;
            summary.style.flexBasis=25;
            summary.style.flexDirection=FlexDirection.Row;
            summary.style.marginLeft=summary.style.marginRight=0;
            summary.style.paddingTop=summary.style.paddingBottom=0;
            summary.style.paddingLeft=8;
            summary.style.paddingRight=10;
            summary.style.backgroundImage=Painting("bn-filter-gradient",true);
            summary.style.backgroundColor=Color.clear;
            Edge(summary,Color.clear,0,0);
            var chevron=Art(summary,"action-filter-chevron",16,16);
            chevron.style.marginRight=4;
            var filterTitle=Inscription(summary,"Filters",13);
            filterTitle.style.color=(Color)new Color32(187,174,155,255);
            filterTitle.pickingMode=PickingMode.Ignore;
            var filterValue=Inscription(summary,"",13,true);
            filterValue.pickingMode=PickingMode.Ignore;
            filterValue.style.flexGrow=1;
            filterValue.style.flexBasis=0;
            filterValue.style.minWidth=0;
            filterValue.style.height=22;
            filterValue.style.paddingTop=filterValue.style.paddingBottom=0;
            filterValue.style.unityTextAlign=TextAnchor.MiddleRight;
            filterValue.style.whiteSpace=WhiteSpace.NoWrap;
            filterValue.style.overflow=Overflow.Hidden;
            filterValue.style.textOverflow=TextOverflow.Ellipsis;
            var typeLink=Key(panel,"",()=>{visit.type=null;Draw();});
            var filters=new VisualElement {name="directory-filters"};
            filters.style.backgroundColor=(Color)dark;
            filters.style.marginBottom=5;
            filters.style.paddingTop=filters.style.paddingBottom=5;
            filters.style.paddingRight=2;
            Edge(filters,bronze);
            panel.Add(filters);
            var picked=visit.picks;
            bool expanded=visit.filters;
            filters.style.display=expanded?DisplayStyle.Flex:DisplayStyle.None;
            summary.clicked+=()=>{visit.filters=expanded=!expanded;filters.style.display=expanded?DisplayStyle.Flex:DisplayStyle.None;UpdateSummary();};

            var selectors=new Dictionary<string,Func<JObject,string>>();
            string sorting=visit.sort;
            bool reverse=visit.reverse;
            var sortBar=Line(panel);
            var list=new VisualElement();
            panel.Add(list);
            // Start the thumb beside the first row. Folded filters and small windows need less inset.
            sortBar.RegisterCallback<GeometryChangedEvent>(evt=>{
                float top=Mathf.Min(evt.newRect.yMax-24,panel.contentRect.height*.44f);
                panel.verticalScroller.style.marginTop=Mathf.Max(0,top);
            });
            void UpdateSummary()
            {
                var current=picked.Values.Where(x=>x!="All").ToList();
                string location=visit.domestic?"Domestic":"Everywhere";
                string text=current.Count==0?"All Buildings":string.Join(", ",current);
                chevron.style.rotate=new Rotate(Angle.Degrees(expanded?0:-90));
                filterValue.text=text+", "+location;
                // The live chevron and summary already describe the fold state.
                // A tooltip opened on focus would describe the state before the click.
            }
            var normalPlate=Painting("bn-filter-normal");
            var selectedPlate=Painting("bn-filter-selected");
            void Chips(string title,Func<JObject,string> selector,params (string key,string icon)[] options)
            {
                selectors[title]=selector;
                picked.TryAdd(title,"All");
                var row=Line(filters);
                row.style.marginBottom=5;
                var label=CompactLabel(row,title);
                label.style.width=91;
                label.style.marginLeft=6;
                string prefix=title switch {
                    "Owners"=>"action-owners-","Status"=>"action-status-",_=>"action-filter-"
                };
                var chips=new Dictionary<string,VisualElement>();
                void Highlight()
                {
                    foreach(var pair in chips)
                    {
                        bool on=pair.Key==picked[title];
                        pair.Value.style.backgroundImage=on?selectedPlate:normalPlate;
                    }
                }
                var matching=new Dictionary<string,HashSet<string>>();
                foreach(var site in sites)
                {
                    string kind=selector(site),type=TypeId(site);
                    if(!matching.TryGetValue(kind,out var types))matching.Add(kind,types=new HashSet<string>());
                    types.Add(type);
                }
                foreach(var option in new (string key,string icon)[]{("All","filter-all")}.Concat(options))
                {
                    string value=option.key;
                    int count=value=="All"?byType.Count:matching.TryGetValue(value,out var matches)?matches.Count:0;
                    void SelectFilter()
                    {
                        picked[title]=value;
                        Highlight();
                        Draw();
                    }
                    string tip=value+" · "+count+" building types";
                    var chip=Key(row,"",SelectFilter);
                    chip.tooltip=tip;
                    chip.name="directory-filter-"+title+"-"+value;
                    string symbol=value=="All"?"action-location-everywhere":prefix+option.icon;
                    FilterPlate(chip,symbol);
                    chips[value]=chip;
                }
                Highlight();
            }
            var locationRow=Line(filters);
            locationRow.style.marginBottom=5;
            var locationLabel=CompactLabel(locationRow,"Location");
            locationLabel.style.width=91;
            locationLabel.style.marginLeft=6;
            var everywhere=Key(locationRow,"",()=>{visit.domestic=false;Draw();});
            everywhere.name="directory-everywhere";
            everywhere.tooltip="Everywhere · Show all available locations";
            var domestic=Key(locationRow,"",()=>{visit.domestic=true;Draw();});
            domestic.name="directory-domestic";
            domestic.tooltip="Domestic · All buildings in your states, including foreign-owned sites";
            var foreignScope=new VisualElement {
                name="directory-foreign-investments",
                tooltip="Foreign investments unavailable · This directory only lists buildings in your own states."
            };
            locationRow.Add(foreignScope);
            void FilterPlate(VisualElement control,string icon)
            {
                var style=control.style;
                style.flexGrow=1;
                style.flexBasis=0;
                style.minWidth=0;
                style.height=24;
                style.marginLeft=style.marginRight=2;
                style.marginTop=style.marginBottom=0;
                style.paddingTop=style.paddingBottom=style.paddingLeft=style.paddingRight=0;
                style.backgroundColor=(Color)new Color32(92,98,123,255);
                style.backgroundImage=normalPlate;
                // Blend the painted grain over a lighter slate base. Restore it after Enamel hover.
                var grain=new Color(1,1,1,.73f);
                style.unityBackgroundImageTintColor=grain;
                control.RegisterCallback<PointerEnterEvent>(_=>style.unityBackgroundImageTintColor=new Color(1,1,1,.43f));
                control.RegisterCallback<PointerLeaveEvent>(_=>style.unityBackgroundImageTintColor=grain);
                Edge(control,new Color32(58,54,49,255),1,3);
                style.borderTopColor=(Color)new Color32(105,97,79,255);
                style.borderBottomColor=(Color)new Color32(17,16,15,255);
                // The 640px export has a 14px bevel and corner radius. Match
                // the source height on every row while stretching the centre.
                style.unitySliceLeft=style.unitySliceRight=14;
                style.unitySliceTop=style.unitySliceBottom=14;
                style.unitySliceScale=24f/107f;
                style.justifyContent=Justify.Center;
                style.alignItems=Align.Center;
                var symbol=Art(control,icon,17,17);
                symbol.tintColor=new Color32(224,215,197,255);
                if(symbol.image==null)symbol.image=Painting("ui-ic-grid");
            }
            FilterPlate(everywhere,"action-location-everywhere");
            FilterPlate(domestic,"action-location-select-state-blue");
            FilterPlate(foreignScope,"action-location-foreign-investments");
            foreignScope.style.opacity=.43f;
            Chips("Group",b=>Group(TypeId(b)),("Development","development"),("Rural","rural"),("Urban","urban"));
            string Sector(JObject b)
            {
                string group=(string)tables.Find("buildings",TypeId(b))?["group"]??"";
                if(group.StartsWith("Land"))return "Farms and land";
                if(group.StartsWith("Mines"))return "Extraction";
                if(group.StartsWith("Works"))return "Factories";
                if(group.StartsWith("Public"))return "Public";
                return group;
            }
            Chips("Sector",Sector,("Farms and land","farms"),("Extraction","extraction"),("Factories","factories"),
                ("Transport","transport"),("Town services","town-services"),("Public","public"));
            Chips("Owners",Ownership,("Government","government"),("Private","private"),("Foreign","foreign"));
            Chips("Status",Status,("Running","running"),("Short of inputs","short-inputs"),("Short of staff","short-staff"),
                ("Losing money","losing"),("Mothballed","mothballed"));
            var methodPicker=ReportMemory<MethodPickerState>(panel);
            // Use the painted relief for every state. Cool the secondary actions and
            // leave the primary Build, blue state flag and prohibition sign untouched.
            static void FinishAction(Button button,bool active)
            {
                Color rest=active?new Color32(164,222,218,255):new Color32(210,211,219,255);
                button.style.unityBackgroundImageTintColor=rest;
                button.RegisterCallback<PointerLeaveEvent>(_=>button.style.unityBackgroundImageTintColor=rest);
            }
            var controls=Line(filters);
            controls.style.alignItems=Align.Center;
            var bulkLabel=CompactLabel(controls,"Bulk Actions");
            bulkLabel.style.width=94;
            bulkLabel.style.marginLeft=6;
            List<IGrouping<string,JObject>> displayed=null;
            Seal(controls,"action-registry","Open the Building Registry with your current selection",26,()=>Navigate("registry"));
            var selectVisible=Seal(controls,"action-methods","Review filtered sites in the Building Registry",26,()=>{
                visit.selected.Clear();
                foreach(var set in displayed)
                    foreach(var member in set)visit.selected.Add((string)member["id"]);
                Navigate("registry");
            });
            selectVisible.name="directory-bulk-filtered";
            selectVisible.style.marginLeft=12;
            var foldAll=Seal(controls,"action-manage","Collapse all expanded building types",26,()=>{
                opened.Clear();
                methodPicker.type=null;
                Draw();
            });
            foldAll.name="directory-collapse-all";
            foldAll.style.marginLeft=12;
            var queue=Seal(controls,"action-construction-queue","Construction queue",26,()=>Open("construction"));
            queue.name="directory-open-queue";
            queue.style.marginLeft=12;

            var construct=Key(controls,"+  Build",()=>Plan(null,visit.area),27);
            construct.name="directory-build";
            construct.tooltip="Choose a building and construction site";
            construct.style.maxWidth=77;
            construct.style.marginLeft=12;
            construct.style.color=BarGold;

            var headings=new Dictionary<string,(Button button,Image arrow)>();
            var sortIdle=Painting("bn-directory-sort-normal");
            var sortCurrent=Painting("bn-directory-sort-selected");
            foreach(string column in new[]{"Name","Size","Building Type","Productivity"})
            {
                var heading=Key(sortBar,column,()=>{
                    visit.reverse=reverse=sorting==column && !reverse;
                    visit.sort=sorting=column;
                    Draw();
                },24);
                heading.name="directory-sort-"+column.ToLowerInvariant().Replace(' ','-');
                var arrow=Art(heading,"action-status-sort-up",10,10);
                arrow.style.position=Position.Absolute;
                arrow.style.right=3;
                arrow.style.top=7;
                headings[column]=(heading,arrow);
                Edge(heading,Color.clear,0,0);
                heading.style.backgroundColor=Color.clear;
                heading.style.unitySliceLeft=heading.style.unitySliceRight=10;
                heading.style.unitySliceTop=heading.style.unitySliceBottom=8;
                heading.style.unitySliceScale=24f/52f;
                heading.style.fontSize=12;
                heading.style.unityTextAlign=TextAnchor.MiddleLeft;
                heading.style.paddingLeft=5;
                heading.style.marginLeft=heading.style.marginRight=1;
                heading.style.flexGrow=1;
                heading.style.paddingTop=heading.style.paddingBottom=0;
                heading.tooltip=column switch {
                    "Productivity"=>"Sort by productivity weighted by employment · annual output less inputs per 1,000 workers",
                    "Size"=>"Sort by total built levels",
                    "Building Type"=>"Sort by group, then sector",
                    _=>"Sort by building name and state name"
                };
            }
            bool showFirst=Environment.GetEnvironmentVariable("LEDGER_UI_ROUTE")=="buildings-methods";
            var retooling=new HashSet<string>(view["retooling"]?.Values<string>()??Enumerable.Empty<string>());
            // The report scrolls inside a narrow panel. Mount its menu beside the
            // frame so neither the viewport nor a row layout clips the choices.
            Button methodAnchor=null;
            VisualElement methodMenu=null;
            Action restoreAnchor=null;
            void CloseMethods()
            {
                // Keep the outside pointer target mounted through its click.
                methodPicker.type=null;
                UnmountMethods();
                restoreAnchor?.Invoke();
                restoreAnchor=null;
                foldAll.SetEnabled(opened.Count>0);
            }
            void OutsideMethods(PointerDownEvent evt)
            {
                if(methodMenu!=null && evt.target is VisualElement hit && hit!=methodMenu && !methodMenu.Contains(hit) &&
                    hit!=methodAnchor && !methodAnchor.Contains(hit))CloseMethods();
            }
            void UnmountMethods()
            {
                if(methodMenu==null)return;
                page.UnregisterCallback<PointerDownEvent>(OutsideMethods,TrickleDown.TrickleDown);
                methodMenu.RemoveFromHierarchy();
                methodMenu=null;
            }
            void MountMethods(VisualElement menu,Button anchor)
            {
                methodMenu=menu;
                BindBack(menu,CloseMethods);
                menu.style.position=Position.Absolute;
                menu.style.visibility=Visibility.Hidden;
                void Place()
                {
                    if(methodMenu!=menu || anchor.panel==null)return;
                    var bounds=menu.parent.contentRect;
                    var tile=anchor.worldBound;
                    if(!(tile.width>0 && bounds.width>12 && bounds.height>12))return;
                    if(!tile.Overlaps(panel.contentViewport.worldBound))
                    {
                        menu.schedule.Execute(()=>{if(methodMenu==menu)CloseMethods();});
                        return;
                    }
                    float width=Mathf.Min(456,bounds.width-12);
                    menu.style.width=width;
                    menu.style.maxHeight=bounds.height-12;
                    if(!(menu.layout.height>0))return;
                    var point=menu.parent.WorldToLocal(new Vector2(tile.xMax,tile.yMin));
                    menu.style.left=Mathf.Clamp(point.x+3,6,bounds.width-width-6);
                    menu.style.top=Mathf.Clamp(point.y,6,bounds.height-menu.layout.height-6);
                    menu.style.visibility=Visibility.Visible;
                }
                void Attach()
                {
                    if(methodMenu!=menu || anchor.panel==null)return;
                    actions.Add(menu);
                    page.RegisterCallback<PointerDownEvent>(OutsideMethods,TrickleDown.TrickleDown);
                    menu.RegisterCallback<GeometryChangedEvent>(_=>Place());
                    menu.schedule.Execute(Place).Every(32);
                }
                // Initial renders precede CampaignFrame mounting its report.
                if(panel.parent==page)anchor.schedule.Execute(Attach);
                else Attach();
            }
            panel.RegisterCallback<DetachFromPanelEvent>(_=>{
                if(methodMenu?.parent!=null)
                {
                    page.UnregisterCallback<PointerDownEvent>(OutsideMethods,TrickleDown.TrickleDown);
                    methodMenu=null;
                }
            });
            void RenderDirectory()
            {
                UnmountMethods();
                methodAnchor=null;
                restoreAnchor=null;
                UpdateSummary();
                everywhere.style.backgroundImage=visit.domestic?normalPlate:selectedPlate;
                domestic.style.backgroundImage=visit.domestic?selectedPlate:normalPlate;
                typeLink.style.display=visit.type==null?DisplayStyle.None:DisplayStyle.Flex;
                typeLink.text=visit.type==null?"":Caption(visit.type)+"   ×";
                visit.search=query.value;
                foreach(var h in headings)
                {
                    bool current=h.Key==sorting;
                    var (button,arrow)=h.Value;
                    button.style.backgroundImage=current?sortCurrent:sortIdle;
                    button.style.color=current?Brass:Color.white;
                    button.style.paddingRight=current?14:2;
                    button.style.fontSize=current && h.Key.Length>10?11:12;
                    arrow.style.display=current?DisplayStyle.Flex:DisplayStyle.None;
                    if(current)arrow.image=Painting((sorting=="Name")==reverse?"action-status-sort-down":"action-status-sort-up");
                }
                list.Clear();
                var pinned=Pins.Where(x=>(string)x["route"]=="site").Select(x=>(string)x["id"]).ToHashSet();
                string[] words=query.value.Split(new[]{' '},StringSplitOptions.RemoveEmptyEntries);
                var groups=sites.Where(b=>visit.type==null||TypeId(b)==visit.type)
                    .Where(b=>!visit.domestic || places.ContainsKey((string)tables["states"][(int)b["state"]]["id"]))
                    .Where(b=>selectors.All(f=>picked[f.Key]=="All" || f.Value(b)==picked[f.Key]))
                    .Where(b=>{
                        if(words.Length==0)return true;
                        string methods=string.Join(" ",(SelectedMethod(b)??"").Split('+').Select(m=>
                            (string)(tables.Find("methods",m)??tables.Find("methodsteps",m))?["name"]??m));
                        string hay=Caption(TypeId(b))+" "+State(b)+" "+Ownership(b)+(Ownership(b)=="Government"?" state ":" ")+Status(b)+" "+methods;
                        return words.All(w=>hay.IndexOf(w,StringComparison.OrdinalIgnoreCase)>=0);
                    })
                    .GroupBy(TypeId).ToList();
                displayed=groups;
                int visibleSites=groups.Sum(g=>g.Count());
                selectVisible.SetEnabled(visibleSites>0);
                selectVisible.tooltip=$"Select only these {visibleSites:N0} sites in the Building Registry to review bulk actions";
                foldAll.SetEnabled(opened.Count>0 || methodPicker.type!=null);
                if(groups.Count==0) Text(list,"No sites match these filters.",14);
                double? Weighted(IEnumerable<JObject> items)
                {
                    double workers=0,total=0;
                    foreach(var item in items)
                    {
                        if(!(Productivity(item) is double value))continue;
                        double count=Staff(item);
                        workers+=count;
                        total+=value*count;
                    }
                    return workers>0?total/workers:null;
                }
                var order=sorting switch {
                    "Size"=>groups.OrderByDescending(g=>g.Sum(Size)),
                    "Building Type"=>groups.OrderByDescending(g=>Group(g.Key)).ThenByDescending(g=>Sector(g.First())),
                    "Productivity"=>groups.OrderByDescending(g=>Weighted(g)),
                    _=>groups.OrderBy(g=>Caption(g.Key))
                };
                var sorted=order.ThenBy(g=>Caption(g.Key)).AsEnumerable();
                foreach(var group in reverse?sorted.Reverse():sorted)
                {
                    string type=group.Key;
                    if(expandFirst){opened.Add(type);expandFirst=false;}
                    var row=Line(list);
                    row.name="directory-row-"+type;
                    row.style.marginBottom=0;
                    row.style.backgroundColor=(Color)new Color32(38,40,37,255);
                    Edge(row,new Color32(54,51,45,255));
                    bool luxury=type is ("garment" or "furniture") && byType[type].All(site=>
                        Methods(site).Any(slot=>(string)slot["group"]=="luxury" &&
                            (int?)tables.Find("methodsteps",(string)slot["id"])?["step"]>0));
                    string illustration=BuildingVariant(type,luxury);
                    bool dedicated=illustration.StartsWith("bi-",StringComparison.Ordinal);
                    var cover=Art(row,illustration,75,75,directoryTile:dedicated);
                    if(!dedicated)
                    {
                        var primary=tables.Find("methods",(SelectedMethod(group.First())??"").Split('+')[0]);
                        string product=(string)primary?["outputs"]?.First?["good"];
                        if(product!=null && paintings?["g-"+product]!=null)
                        {
                            var badge=Art(row,"g-"+product,31,31);
                            badge.style.position=Position.Absolute;
                            badge.style.left=40;badge.style.bottom=1;
                        }
                    }
                    if(cover.image==null)cover.image=Painting("b-"+type,true);
                    cover.scaleMode=ScaleMode.ScaleAndCrop;
                    Edge(cover,bronze,1,5);
                    int queued=group.Sum(Queued);
                    double built=group.Sum(Size);
                    var size=Text(row,built.ToString("0.#")+(queued>0?" +"+queued:""),15);
                    size.tooltip=$"{built:N0} levels built · {queued} under construction";
                    size.style.position=Position.Absolute;
                    size.style.left=4;
                    size.style.bottom=0;
                    size.style.backgroundColor=(Color)new Color32(24,21,19,201);
                    var right=new VisualElement();
                    right.style.flexBasis=0; right.style.flexGrow=1; right.style.minWidth=0;
                    row.Add(right);
                    var top=Line(right);
                    top.style.backgroundImage=Painting("bn-directory-building-title",true);
                    var toggle=Key(top,Caption(type),()=>{
                        if(!opened.Add(type))opened.Remove(type);
                        Draw();
                    },28);
                    Edge(toggle,Color.clear,0,0);
                    toggle.style.backgroundImage=StyleKeyword.None;
                    toggle.style.backgroundColor=Color.clear;
                    toggle.style.paddingLeft=19;
                    var disclosure=Art(toggle,"action-status-expand",13,13);
                    disclosure.style.position=Position.Absolute;
                    disclosure.style.left=2;
                    disclosure.style.top=7;
                    if(opened.Contains(type))disclosure.style.rotate=new Rotate(Angle.Degrees(90));
                    toggle.RegisterCallback<PointerEnterEvent>(_=>top.style.unityBackgroundImageTintColor=new Color(1.2f,1.2f,1.2f));
                    toggle.RegisterCallback<PointerLeaveEvent>(_=>top.style.unityBackgroundImageTintColor=Color.white);
                    toggle.style.unityTextAlign=TextAnchor.MiddleLeft;
                    toggle.style.unityFontStyleAndWeight=FontStyle.Bold;
                    toggle.style.unityFontDefinition=FontDefinition.FromFont(displayFace);
                    SingleLine(toggle,16);
                    toggle.tooltip=Caption(type);
                    ContextLink(toggle,"type",type);
                    int observations=0;
                    double low=double.PositiveInfinity,high=double.NegativeInfinity,totalProductivity=0;
                    foreach(var site in group)
                    {
                        if(!(Productivity(site) is double value))continue;
                        low=Math.Min(low,value);
                        high=Math.Max(high,value);
                        totalProductivity+=value;
                        observations++;
                    }
                    bool pendingReport=observations==0 && openingWeek && group.All(Unreported);
                    var range=CompactLabel(top,pendingReport?"Pending":observations==0 ? "—" : low==high ? $"£{low:N1}" : $"£{low:N1} – £{high:N1}");
                    range.style.color=observations==0?(Color)new Color32(194,184,164,255):(Color)(low<0 ? new Color32(230,135,110,255) : new Color32(158,201,124,255));
                    range.style.fontSize=range.text.Length>15?13:15;
                    range.style.unityFontStyleAndWeight=FontStyle.Bold;
                    range.style.marginRight=5;
                    range.tooltip=pendingReport?awaiting:(observations==0?"":low==high?$"£{low:N2} · ":$"£{low:N2} – £{high:N2} · ")+
                        "Productivity · (weekly revenue − inputs) × 52 ÷ staff in thousands";
                    var tools=Line(right);
                    tools.style.height=42;
                    tools.style.alignItems=Align.Center;
                    var first=group.First();
                    var nationwide=byType[type];
                    var best=nationwide.OrderByDescending(x=>(double?)x["acct"]?["profit"]??double.NegativeInfinity).First();
                    void Details(JObject site)=>Open("buildings","site:"+(string)site["id"]);
                    IEnumerable<JObject> Methods(JObject b)=>Selection(b)["plates"]?.OfType<JObject>()??Enumerable.Empty<JObject>();
                    string IconKey(JObject item)
                    {
                        string id=(string)item["id"];
                        if(type is ("garment" or "furniture") &&
                            LuxuryChoice(type,tables.Find("methodsteps",id)) is string art)return art;
                        if(paintings?["pm-"+id]!=null)return "pm-"+id;
                        var method=tables.Find("methods",id)??tables.Find("methodsteps",id);
                        string good=(string)(method?["outputs"]?.First?["good"]??method?["delta"]?["inputs"]?.First?["good"]);
                        if(good!=null&&paintings?["g-"+good]!=null)return "g-"+good;
                        return "ui-ic-"+(id.Split('.').Last() switch {
                            "horse"=>"wagon","water"=>"river","hand" or "muscle"=>"unrest",
                            _=>(string)item["group"] switch {"labour"=>"worker","secondary"=>"crate",_=>"gear-run"}
                        });
                    }
                    void Plates(VisualElement container,JObject site,bool aggregate)
                    {
                        string target=aggregate?null:(string)site["id"];
                        var plates=Methods(site).ToArray();
                        int side=Math.Min(aggregate?36:52,(aggregate?166:222)/Math.Max(1,plates.Length)-4);
                        side=Math.Max(20,side);
                        foreach(var item in plates)
                        {
                            string slot=(string)item["group"];
                            var choices=aggregate?group.SelectMany(Methods).Where(x=>(string)x["group"]==slot).ToArray():new[]{item};
                            var variants=choices.GroupBy(x=>(string)x["id"]).ToArray();
                            var common=variants.OrderByDescending(g=>g.Count()).First();
                            if(showFirst){methodPicker.type=type;methodPicker.group=slot;methodPicker.site=null;showFirst=false;}
                            bool active=methodPicker.type==type && methodPicker.site==target && methodPicker.group==slot;
                            var plate=Icon(container,IconKey(common.First()),item["label"]+" · "+common.First()["name"],()=>{
                                methodPicker.type=active?null:type;methodPicker.site=target;methodPicker.group=slot;Draw();
                            },Mathf.RoundToInt(side*.88f));
                            if(active)methodAnchor=plate;
                            if(aggregate)plate.name="method-"+type+"-"+slot;
                            // A locked plate remains inspectable so players can read its requirements.
                            bool available=!session.Ended && (aggregate?nationwide.AsEnumerable():new[]{site}).Any(b=>
                                !retooling.Contains((string)b["id"]) && Methods(b).Any(m=>(string)m["group"]==slot &&
                                    m["options"].OfType<JObject>().Any(o=>(string)o["id"]!=(string)m["id"] && (string)o["lock"]==null)));
                            string finish=active?"selected":variants.Length>1?"mixed":available?"normal":"disabled";
                            var surface=Painting("action-plates-"+finish,true);
                            plate.style.backgroundImage=surface;
                            plate.style.backgroundColor=Color.clear;
                            plate.RegisterCallback<PointerEnterEvent>(_=>{
                                if(!active && available)plate.style.backgroundImage=Painting("action-plates-hover",true);
                            });
                            plate.RegisterCallback<PointerLeaveEvent>(_=>plate.style.backgroundImage=surface);
                            plate.style.height=plate.style.width=side;
                            plate.style.flexGrow=0;
                            plate.style.flexBasis=side;
                            plate.style.paddingLeft=plate.style.paddingRight=0;
                            plate.style.paddingTop=plate.style.paddingBottom=0;
                            // Keep locked methods legible and distinguish an open slot from an available one.
                            Color rim=available?new Color32(137,117,81,255):new Color32(65,58,49,255);
                            Edge(plate,active?Brass:rim,1,3);
                            if(active)restoreAnchor=()=>{
                                active=false;
                                surface=Painting("action-plates-"+(variants.Length>1?"mixed":available?"normal":"disabled"),true);
                                plate.style.backgroundImage=surface;
                                Edge(plate,rim,1,3);
                            };
                            MarkEmptyStep(plate,common.Key);
                            if(variants.Length>1)
                            {
                                var badge=new Label(variants.Length.ToString()){pickingMode=PickingMode.Ignore};
                                plate.Add(badge);
                                PlaceBox(badge,0,0,15,15);
                                badge.style.left=StyleKeyword.Auto;
                                badge.style.right=-1;
                                badge.style.backgroundImage=Painting("action-plates-badge");
                                badge.style.unityTextAlign=TextAnchor.MiddleCenter;
                                badge.style.fontSize=10;
                                badge.style.color=Paper;
                                plate.tooltip+=$" · {variants.Length} different methods in use";
                            }
                            var switching=choices.SelectMany(x=>x["options"].OfType<JObject>())
                                .Where(x=>(double?)x["delivery"]!=null&&(string)x["id"]!=common.Key).ToList();
                            if(switching.Count>0)
                            {
                                var wrench=Art(plate,"action-wrench",13,13);
                                wrench.style.position=Position.Absolute;
                                wrench.style.left=wrench.style.bottom=0;
                                wrench.pickingMode=PickingMode.Ignore;
                                plate.tooltip+="\nSwitching to "+string.Join(", ",switching.Select(o=>(string)o["name"]).Distinct())+
                                    $" · {switching.Average(o=>(double)o["delivery"]):P0} of equipment delivered. The current method remains in use until delivery.";
                            }
                            var fresh=choices.SelectMany(x=>x["fresh"]?.Values<string>()??Enumerable.Empty<string>()).Distinct().ToList();
                            if(fresh.Count>0)
                            {
                                plate.tooltip+=" · Available: "+string.Join(", ",fresh);
                                var dot=new VisualElement { pickingMode=PickingMode.Ignore };
                                plate.Add(dot);
                                dot.style.position=Position.Absolute;
                                dot.style.right=dot.style.bottom=1;
                                dot.style.width=dot.style.height=6;
                                dot.style.backgroundColor=(Color)new Color32(144,214,114,255);
                                dot.style.borderTopLeftRadius=dot.style.borderTopRightRadius=3;
                                dot.style.borderBottomLeftRadius=dot.style.borderBottomRightRadius=3;
                            }
                            if(aggregate)
                                plate.tooltip+=" · "+common.Count()+" sites using this method";
                        }
                    }
                    string MethodRequirement(string reason)
                    {
                        const string prefix="needs ";
                        if(reason==null || !reason.StartsWith(prefix,StringComparison.Ordinal))return reason;
                        // Resolve the IDs in technology requirements without discarding site or law conditions.
                        var terms=reason.Substring(prefix.Length).Split(new[]{" + "},StringSplitOptions.None);
                        for(int i=0;i<terms.Length;i++)
                        {
                            string term=terms[i];
                            int end=term.IndexOf(' ');
                            string id=end<0?term:term.Substring(0,end);
                            if((string)tables.Find("techs",id)?["name"] is string technology)
                            {
                                string rest=end<0?"":term.Substring(end+1);
                                terms[i]=rest.Length==0?technology:rest;
                            }
                        }
                        return prefix+string.Join(" + ",terms);
                    }
                    void Picker(JObject site)
                    {
                        if(methodPicker.type!=type || methodPicker.site!=(string)site?["id"])return;
                        var targets=site==null?nationwide:new List<JObject>{site};
                        var slots=targets.Select(b=>(building:b,slot:Methods(b).FirstOrDefault(x=>(string)x["group"]==methodPicker.group)))
                            .Where(x=>x.slot!=null).ToList();
                        if(slots.Count==0 || methodAnchor==null)return;
                        var picker=new VisualElement{name="directory-methods"};
                        picker.style.backgroundImage=Lacquer(true);
                        picker.style.paddingLeft=picker.style.paddingRight=9;
                        picker.style.paddingTop=4;
                        picker.style.paddingBottom=7;
                        Edge(picker,Brass,1,4);
                        var heading=Line(picker);
                        heading.style.alignItems=Align.Center;
                        heading.style.flexShrink=0;
                        var title=Text(heading,(string)slots[0].slot["label"],15);
                        title.style.marginTop=title.style.marginBottom=2;
                        title.style.flexGrow=1;
                        title.style.flexShrink=1;
                        title.style.unityFontStyleAndWeight=FontStyle.Bold;
                        var scope=Text(heading,site==null?targets.Count+" sites nationwide":State(site),12,true);
                        scope.style.flexShrink=1;
                        scope.style.marginTop=scope.style.marginBottom=2;
                        Seal(heading,"action-close","Close methods",21,CloseMethods);
                        var choices=new ScrollView(ScrollViewMode.Vertical);
                        choices.style.minHeight=0;
                        choices.style.flexShrink=1;
                        picker.Add(choices);
                        MountMethods(picker,methodAnchor);
                        foreach(var option in slots[0].slot["options"].OfType<JObject>())
                        {
                            string optionId=(string)option["id"],name=(string)option["name"];
                            var offers=slots.Select(x=>(building:x.building,id:(string)x.building["id"],same:(string)x.slot["id"]==optionId,
                                offer:x.slot["options"].OfType<JObject>().First(o=>(string)o["id"]==optionId))).ToList();
                            var eligibleOffers=offers.Where(x=>!x.same && (string)x.offer["lock"]==null && !retooling.Contains(x.id)).ToList();
                            var line=new VisualElement();
                            choices.Add(line);
                            line.style.flexShrink=0;
                            var choose=new Button(()=>{
                                int sent=0;
                                try
                                {
                                    if(session.Ended || (int)view["week"]!=session.DisplayDay.Week)
                                        throw new InvalidOperationException("Refresh Buildings before placing orders.");
                                    foreach(var x in eligibleOffers)
                                    {
                                        string target=(string)x.offer["method"];
                                        // Send the default step explicitly when removing the final modifier.
                                        string send=!target.Contains("+") && methodPicker.group!="technique"?optionId:target;
                                        var args=new {building=x.id,method=send,methodName=name,buildingName=Caption(type)};
                                        session.Issue(JObject.FromObject(new {kind="set_method",nation,args}));
                                        var parts=Ledger.Simulation.NativeMethodGates.Parts(tables,target);
                                        var plates=new JArray();
                                        foreach(var source in Methods(x.building))
                                        {
                                            var preview=(JObject)source.DeepClone();
                                            string selectedId=(string)parts[(string)preview["group"]];
                                            var selectedRow=preview["options"].First(o=>(string)o["id"]==selectedId);
                                            preview["id"]=selectedId;
                                            preview["name"]=selectedRow["name"];
                                            plates.Add(preview);
                                        }
                                        previews[x.id]=new JObject{["method"]=target,["plates"]=plates};
                                        sent++;
                                    }
                                    pending=messages[type]=$"{sent} orders queued for {name}.";
                                }
                                catch(Exception e){messages[type]=$"{sent} orders queued. "+e.Message;}
                                methodPicker.type=null;Draw();
                            });
                            line.Add(choose);
                            choose.name="choose-method-"+optionId;
                            choose.AddToClassList("enamel");
                            choose.SetEnabled(eligibleOffers.Count>0&&!session.Ended && previews.Count==0);
                            var required=eligibleOffers.SelectMany(x=>x.offer["requires"]?.Values<string>()??Enumerable.Empty<string>()).Distinct();
                            int active=offers.Count(x=>x.same);
                            string reason=offers.Where(x=>!x.same).Select(x=>(string)x.offer["lock"]).FirstOrDefault(x=>x!=null);
                            string note=eligibleOffers.Count>0?"Switch "+eligibleOffers.Count+" sites":active==offers.Count?"In use":MethodRequirement(reason)??"Switching";
                            var deliveries=offers.Where(x=>!x.same&&(double?)x.offer["delivery"]!=null).ToList();
                            if(deliveries.Count>0)
                                note+=$" · {deliveries.Count} switching · {deliveries.Average(x=>(double)x.offer["delivery"]):P0} equipment delivered";
                            if(required.Any())note+=" · Includes "+string.Join(", ",required);
                            choose.tooltip=note;
                            var delta=offers.Average(x=>(double)x.offer["delta"]);
                            string price=$"{delta:+£0.00;-£0.00;±0}/wk";
                            var lines=new List<string>();
                            string jobs=null;
                            if((double?)option["bureaucracy"]>0)lines.Add("Bureaucracy +"+option["bureaucracy"]);
                            foreach(var groupEffects in option["effects"].OfType<JObject>().GroupBy(x=>(string)x["field"]))
                            {
                                string label=groupEffects.Key switch {"staff"=>"Jobs (thousands)","inputs"=>"Inputs",_=>"Outputs"};
                                string effect=label+" "+string.Join(", ",groupEffects.Select(x=>x["name"]+"\u00a0"+((double)x["qty"]).ToString("0.###")));
                                if(groupEffects.Key=="staff")jobs=effect;
                                else lines.Add(effect);
                            }
                            string statusLine=$"{active}/{offers.Count} active · {note}";
                            string effects=string.Join(" · ",lines);
                            line.tooltip=name+" · "+statusLine+"\n"+price+" per level at current local prices and wages, averaged across sites"+
                                (effects.Length==0?"":"\n"+effects)+(jobs==null?"":"\n"+jobs);
                            bool current=active==offers.Count;
                            bool enabled=choose.enabledSelf;
                            var style=choose.style;
                            style.flexDirection=FlexDirection.Row;
                            style.alignItems=Align.Center;
                            style.height=StyleKeyword.Auto;
                            style.minHeight=47;
                            style.paddingTop=style.paddingBottom=5;
                            style.paddingLeft=style.paddingRight=7;
                            style.marginLeft=style.marginRight=0;
                            style.marginTop=style.marginBottom=2;
                            style.opacity=1;
                            Edge(choose,current?Brass:new Color32(21,20,18,255),1,3);
                            if(!current)style.borderTopColor=(Color)new Color32(87,82,74,255);
                            Color rest=current?new Color32(255,231,202,255):enabled?
                                new Color32(161,176,194,255):new Color32(115,113,113,255);
                            void Paint(bool hover)
                            {
                                style.backgroundImage=Lacquer(!enabled);
                                style.unityBackgroundImageTintColor=hover?Color.white:rest;
                            }
                            Paint(false);
                            if(enabled)
                            {
                                choose.RegisterCallback<PointerEnterEvent>(_=>Paint(true));
                                choose.RegisterCallback<PointerLeaveEvent>(_=>Paint(false));
                            }
                            Art(choose,IconKey(option),25,25);
                            var caption=Text(choose,name,15);
                            caption.style.unityTextAlign=TextAnchor.MiddleLeft;
                            if(!current && !enabled)caption.style.color=(Color)new Color32(197,192,181,255);
                            caption.style.marginLeft=6;
                            caption.style.flexGrow=1;
                            caption.style.flexShrink=1;
                            caption.style.flexBasis=0;
                            caption.style.marginTop=caption.style.marginBottom=0;
                            var figures=new VisualElement();
                            choose.Add(figures);
                            figures.style.width=Length.Percent(46);
                            string brief=active>0 && !current?$"{active}/{offers.Count} active · {price}":price;
                            if(!current && !enabled)brief=note;
                            var amount=Text(figures,brief,12,true);
                            amount.style.unityTextAlign=TextAnchor.MiddleRight;
                            amount.style.marginTop=amount.style.marginBottom=0;
                            if(effects.Length>0)
                            {
                                var details=Text(figures,effects,12);
                                details.style.unityTextAlign=TextAnchor.MiddleRight;
                                details.style.marginTop=details.style.marginBottom=0;
                            }
                            foreach(var child in choose.Query<Label>().ToList())child.tooltip=line.tooltip;
                            figures.tooltip=line.tooltip;
                        }
                    }
                    Plates(tools,first,true);
                    var gap=new VisualElement();
                    gap.style.flexGrow=1;
                    tools.Add(gap);
                    bool subsidised=subsidyOrders.TryGetValue(type,out bool ordered)?ordered:nationwide.All(x=>(bool?)x["subsidised"]==true);
                    var eligible=group.Where(x=>x["sale"] is JObject sale && !(bool)sale["blocked"] && !(bool)sale["forced"]).ToList();
                    bool ForSale(JObject site)=>saleOrders.TryGetValue((string)site["id"],out bool prior)?prior:(bool?)site["sale"]?["on"]==true;
                    bool selling=eligible.Count>0 && eligible.All(ForSale);
                    void Order(bool sale,JObject single=null)
                    {
                        int sent=0;
                        if(session.Ended || (int)view["week"]!=session.DisplayDay.Week)
                        {
                            messages[type]="Refresh Buildings before placing orders.";
                            Draw();return;
                        }
                        void Send(object args)
                        {
                            var command=JObject.FromObject(new {kind="nudge",nation,args});
                            if(sale)session.Issue(command);
                            else IssueLocal(command,"buildings");
                            sent++;
                        }
                        try
                        {
                            if(sale)
                            {
                                bool listed=single==null?selling:ForSale(single);
                                foreach(var site in eligible.Where(x=>(single==null||ReferenceEquals(x,single))&&ForSale(x)==listed))
                                {
                                    string id=(string)site["id"];
                                    Send(new {kind="privatize",building=id,buildingName=Caption(type),on=!listed});
                                    saleOrders[id]=!listed;
                                }
                            }
                            else
                            {
                                Send(new {kind="subsidy",type,buildingName=Caption(type),on=!subsidised});
                                subsidyOrders[type]=!subsidised;
                            }
                            pending=messages[type]=sale?$"{sent} sale orders queued.":(subsidised?"End":"Start")+" nationwide subsidy queued.";
                        }
                        catch(Exception e){messages[type]=$"{sent} submitted. "+e.Message;}
                        Draw();
                    }
                    void Explain(string reason){
                        messages[type]=reason;
                        Draw();
                    }
                    string blocked=eligible.Count>0?null:
                        group.Any(x=>(bool?)x["sale"]?["forced"]==true)?"The law requires these levels to stay for sale.":
                        group.Any(x=>(bool?)x["sale"]?["blocked"]==true)?"Command Economy bars private purchases.":
                        "No government levels are eligible for sale in these sites.";
                    var listing=Seal(tools,blocked!=null?"action-unavailable":selling?"action-withdraw":"action-sell",blocked??(selling?"Withdraw filtered sites from sale":"Privatize eligible filtered sites"),28,
                        ()=>{if(blocked!=null)Explain(blocked);else Order(true);},selling);
                    listing.name="directory-sale";
                    if(blocked!=null)listing.style.opacity=.55f;
                    else FinishAction(listing,selling);
                    var subsidy=Seal(tools,subsidised?"action-end-subsidy":"action-subsidize",subsidised?"Stop subsidy nationwide":"Subsidise every "+Caption(type)+" site nationwide",28,()=>Order(false),subsidised);
                    subsidy.name="directory-subsidy";
                    FinishAction(subsidy,subsidised);
                    string bestId=(string)best["id"];
                    bool watched=pinned.Contains(bestId);
                    var watch=Seal(tools,watched?"action-pinned":"action-pin",(watched?"Unpin ":"Pin ")+Caption(type)+" · "+State(best),28,()=>{
                        ToggleWatch("site",bestId,Caption(type)+" · "+State(best));
                        Explain((watched?"Unpinned ":"Pinned ")+State(best)+(watched?" from the Outliner.":" in the Outliner."));
                    },watched);
                    watch.name="directory-pin";
                    FinishAction(watch,watched);
                    var chooseState=Seal(tools,"action-choose-state","Choose a state to build "+Caption(type),28,()=>Plan(type));
                    chooseState.name="directory-location";
                    var build=BuildSeal(tools,type,null,"Build one level of "+Caption(type)+" in the best state",30);
                    build.name="directory-add";
                    // Leave more air before the primary action than between toggles.
                    for(int j=tools.IndexOf(listing);j<tools.childCount;j++)
                        tools[j].style.marginLeft=tools[j]==build?5:3;
                    string queuedNote=null;
                    if(constructionOrders.TryGetValue(type,out double submitted))
                        queuedNote=$"+{submitted:0.##} {(submitted==1?"level":"levels")} nationwide";
                    void Append(string part)=>queuedNote=queuedNote==null?part:queuedNote+" · "+part;
                    if(subsidyOrders.TryGetValue(type,out bool intent))Append(intent?"Start subsidy":"Stop subsidy");
                    if(saleOrders.Count!=0){
                        int offer=0,withdraw=0;
                        foreach(var member in group)
                            if(saleOrders.TryGetValue((string)member["id"],out bool listingIntent)){
                                if(listingIntent)offer++;else withdraw++;
                            }
                        if(offer>0)Append($"Offer {offer} {(offer==1?"site":"sites")} for sale");
                        if(withdraw>0)Append($"Withdraw {withdraw} {(withdraw==1?"site":"sites")} from sale");
                    }
                    if(queuedNote!=null){
                        var summaryLine=Text(list,"Pending   ·   "+queuedNote,13,true);
                        summaryLine.name="pending-"+type;
                        summaryLine.style.whiteSpace=WhiteSpace.Normal;
                        summaryLine.style.backgroundImage=Lacquer(true);
                        summaryLine.style.paddingLeft=8;
                    }
                    if(messages.TryGetValue(type,out string note))Text(list,note,13,true).name="notice-"+type;
                    Picker(null);
                    if(!opened.Contains(type))continue;
                    IOrderedEnumerable<JObject> orderedSites=sorting switch {
                        "Name"=>group.OrderBy(State),
                        "Productivity"=>group.OrderByDescending(Productivity),
                        _=>group.OrderByDescending(Size)
                    };
                    foreach(var site in reverse && sorting!="Building Type"?orderedSites.Reverse():orderedSites)
                    {
                        string sid=(string)tables["states"][(int)site["state"]]["id"];
                        var inset=new VisualElement();
                        list.Add(inset);
                        inset.style.backgroundColor=(Color)new Color32(24,24,21,255);
                        inset.style.marginBottom=5;
                        inset.style.paddingBottom=3;
                        Edge(inset,new Color32(62,56,47,255),1,3);
                        var entry=Line(inset);
                        entry.style.height=31;
                        entry.style.marginBottom=3;
                        entry.style.alignItems=Align.Center;
                        entry.style.backgroundImage=Painting("bn-directory-building-title",true);
                        var button=Key(entry,State(site),()=>Details(site),22);
                        button.style.unityTextAlign=TextAnchor.MiddleLeft;
                        button.style.paddingLeft=5;
                        button.style.marginRight=7;
                        SingleLine(button,13);
                        button.tooltip=State(site)+" · "+Caption(type);
                        ContextLink(button,"site",(string)site["id"]);
                        string statusIcon=Status(site) switch {
                            "Short of inputs"=>"short-inputs","Short of staff"=>"short-staff",
                            "Losing money"=>"losing","Mothballed"=>"mothballed","Closed" or "On strike"=>"warning",_=>"running"};
                        var indicators=Line(entry);
                        indicators.tooltip=Status(site)+" · "+Ownership(site);
                        Art(indicators,"action-status-"+statusIcon,20,20);
                        Art(indicators,"action-owners-"+Ownership(site).ToLowerInvariant(),20,20);
                        double? productivity=Productivity(site);
                        bool unread=Unreported(site);
                        var metric=Text(entry,unread?"Pending":productivity.HasValue?$"£{productivity:N2}":"—",12,true);
                        metric.style.width=53;
                        metric.style.marginTop=metric.style.marginBottom=0;
                        metric.style.whiteSpace=WhiteSpace.NoWrap;
                        metric.style.fontSize=metric.text.Length>8?10:12;
                        metric.style.unityTextAlign=TextAnchor.MiddleCenter;
                        metric.tooltip=unread?awaiting:"Productivity · (weekly revenue − inputs) × 52 ÷ staff in thousands";
                        if(productivity<0)metric.style.color=BarRed;
                        else if(observations>1 && productivity>totalProductivity/observations*1.05)metric.style.color=(Color)new Color32(144,214,114,255);
                        var limit=(double?)Facts(site)["limit"];
                        var levelBox=new VisualElement();
                        levelBox.style.width=76;
                        levelBox.style.backgroundColor=(Color)new Color32(45,45,43,255);
                        levelBox.style.paddingTop=levelBox.style.paddingBottom=2;
                        levelBox.style.marginRight=3;
                        Edge(levelBox,new Color32(98,92,80,255),1,5);
                        levelBox.style.alignItems=Align.Center;
                        entry.Add(levelBox);
                        var levels=Text(levelBox,$"{Size(site):N0}"+(limit.HasValue?$"/{limit:N0}":"")+
                            (Queued(site)>0?" +"+Queued(site):""),12);
                        levels.style.unityTextAlign=TextAnchor.MiddleCenter;
                        levels.style.marginTop=levels.style.marginBottom=0;
                        levels.style.whiteSpace=WhiteSpace.NoWrap;
                        int ticks=Math.Clamp((int)Math.Floor(Size(site)+.5),0,12);
                        int filled=(int)Math.Floor(((double?)Facts(site)["staffFill"]??1)*ticks+.5);
                        levels.tooltip=levels.text+" · Built levels / local level limit + levels under construction"+
                            ((double?)Facts(site)["staffFill"] is double staffingShare?$" · {staffingShare:P0} staffed":"");
                        var pips=new VisualElement{pickingMode=PickingMode.Ignore};
                        pips.style.marginTop=2;
                        pips.style.flexDirection=FlexDirection.Row;
                        levelBox.Add(pips);
                        for(int k=0;k<ticks;k++)
                        {
                            var pip=new VisualElement{pickingMode=PickingMode.Ignore};
                            pip.style.height=3;pip.style.width=5;pip.style.marginRight=1;
                            pip.style.backgroundColor=k<filled?(Color)new Color32(83,174,198,255):(Color)new Color32(181,109,58,255);
                            pips.Add(pip);
                        }
                        var sale=site["sale"] as JObject;
                        bool on=ForSale(site);
                        string offerText=sale==null?"No eligible state levels":(bool)sale["blocked"]?"Command Economy bars private purchases":
                            (bool)sale["forced"]?"Required by law":on?"Stop offering state levels":"Offer current and future state levels";
                        if(sale!=null)offerText+=$" · {sale["levels"]} state levels · £{(double?)sale["price"]:N2} each. {sale["wait"]}";
                        bool canOffer=eligible.Contains(site);
                        var offerButton=Seal(entry,!canOffer?"action-unavailable":on?"action-withdraw":"action-sell",offerText,25,
                            ()=>{if(canOffer)Order(true,site);else Explain(offerText);},on);
                        if(!canOffer)offerButton.style.opacity=.55f;
                        BuildSeal(entry,type,sid,"Build in "+State(site),25);
                        Seal(entry,"action-manage","Manage this site",25,()=>Details(site));
                        var detail=Line(inset);
                        detail.style.alignItems=Align.Center;
                        detail.style.marginBottom=0;
                        detail.style.paddingRight=3;
                        Plates(detail,site,false);
                        var books=new VisualElement();
                        books.style.flexGrow=1; books.style.flexBasis=0;
                        books.style.marginLeft=7;
                        books.style.minWidth=0;
                        detail.Add(books);
                        void Track(string caption,double? ratio,Color colour,string tip)
                        {
                            var band=new VisualElement();
                            band.style.height=24;
                            if(books.childCount>0)band.style.marginTop=3;
                            band.style.backgroundColor=(Color)new Color32(31,29,26,255);
                            var track=Painting("queue-progress-track",true);
                            if(track!=null)
                            {
                                band.style.backgroundImage=track;
                                band.style.unitySliceLeft=band.style.unitySliceRight=64;
                                band.style.unitySliceScale=24f/track.height;
                            }
                            else Edge(band,new Color32(99,87,67,255),1,3);
                            band.style.overflow=Overflow.Hidden;
                            band.tooltip=tip;
                            books.Add(band);
                            // Clip all fills inside the same inset well, including a full reserve.
                            var well=new VisualElement{pickingMode=PickingMode.Ignore};
                            well.style.position=Position.Absolute;
                            well.style.left=well.style.right=3;
                            well.style.top=well.style.bottom=4;
                            well.style.overflow=Overflow.Hidden;
                            Edge(well,Color.clear,0,2);
                            band.Add(well);
                            var fill=new VisualElement{pickingMode=PickingMode.Ignore};
                            fill.style.flexGrow=1;
                            fill.style.width=Length.Percent(Mathf.Clamp01((float)(ratio??0))*100);
                            fill.style.backgroundColor=colour;
                            fill.style.backgroundImage=Lacquer();
                            fill.style.unityBackgroundImageTintColor=new Color(1,1,1,.34f);
                            if(ratio>0)
                            {
                                fill.style.borderTopWidth=fill.style.borderBottomWidth=1;
                                fill.style.borderTopColor=Color.Lerp(colour,Color.white,.36f);
                                fill.style.borderBottomColor=Color.Lerp(colour,Color.black,.48f);
                                if(ratio<1)
                                {
                                    fill.style.borderRightWidth=1;
                                    fill.style.borderRightColor=Color.Lerp(colour,Color.white,.55f);
                                }
                            }
                            well.Add(fill);
                            var label=Inscription(band,caption,13,true);
                            label.style.whiteSpace=WhiteSpace.NoWrap;
                            label.style.overflow=Overflow.Hidden;
                            label.style.textOverflow=TextOverflow.Ellipsis;
                            label.style.right=ratio.HasValue?42:3;
                            if(ratio.HasValue)
                            {
                                var share=Inscription(band,$"{ratio:P0}",11);
                                share.style.position=Position.Absolute;
                                share.style.right=6;
                                share.style.top=share.style.bottom=0;
                                share.style.unityTextAlign=TextAnchor.MiddleRight;
                                share.pickingMode=PickingMode.Ignore;
                            }
                            band.tooltip=label.text+(ratio.HasValue?$" · {ratio:P0}":"")+" · "+tip;
                            label.style.position=Position.Absolute;
                            label.style.left=6;
                            label.style.unityTextAlign=TextAnchor.MiddleLeft;
                            label.style.top=label.style.bottom=0;
                            label.style.marginTop=label.style.marginBottom=0;
                            label.pickingMode=PickingMode.Ignore;
                        }
                        Track($"{Staff(site)*1000:N0} workers",(double?)Facts(site)["staffFill"],
                            new Color32(23,114,137,255),"Workers employed and share of desired jobs filled");
                        double? reserve=(double?)Facts(site)["reserve"];
                        Track($"£{(double?)site["cash"]:N1} cash",reserve.HasValue?Math.Clamp(reserve.Value,0,1):null,
                            new Color32(185,122,48,255),"Cash held and share of target reserves");
                        Picker(site);
                    }
                }
            }
            Draw=RenderDirectory;
            query.RegisterValueChangedCallback(_=>{
                ShowPrompt();
                Draw();
            });
            Draw();
        }
    }
}
