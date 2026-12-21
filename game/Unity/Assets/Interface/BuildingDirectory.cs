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
            public bool filters=true,reverse,grouped=true;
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

        int directoryQueuedLevels, directoryUnfunded;

        // One card per type. Expanding it exposes the exact sites and their orders.
        void BuildingDirectory(JObject view)
        {
            directoryQueuedLevels=(int?)view["directory"]?["queuedLevels"]??0;
            directoryUnfunded=(int?)view["directory"]?["unfunded"]??0;
            var panel=Panel();
            var tables=setup.Tables;
            int owner=tables["nations"].IndexOf((string)view["nation"]);
            var visit=DirectoryState();
            string area=visit.area=(string)view["selectedState"]??visit.area;
            JToken Facts(JObject b)=>view["directory"]?["byId"]?[(string)b["id"]]??b;
            double Staff(JObject b)=>(double?)Facts(b)["staff"]??(b["emp"] as JArray)?.Values<double>().Sum()??0;
            int Queued(JObject b)=>(int?)Facts(b)["queued"]??0;
            var stateIds=view["states"].Values<string>().OrderBy(id=>(string)tables.Find("states",id)?["name"]).ToList();
            var places=ReportStateNames(stateIds);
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
            double? Productivity(JObject b)
            {
                double staff=Staff(b);
                if(staff<=0 || !(b["acct"] is JObject a))return null;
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
            // when the user narrows the directory to one state.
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
            var dark=new Color32(40,38,33,255);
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
                label.style.marginTop=label.style.marginBottom=0;
                label.style.whiteSpace=WhiteSpace.NoWrap;
                return label;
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
            var searchRow=Line(panel);
            searchRow.style.justifyContent=Justify.Center;
            Art(searchRow,"ui-ic-search",21,21);
            var query=new TextField { value=visit.search };
            query.style.width=258;
            query.style.height=26;
            query.style.paddingTop=query.style.paddingBottom=0;
            // An empty field needs a full editable line even before its first value.
            var editor=(TextElement)query.textEdition;
            editor.style.minHeight=20;
            editor.style.unityTextAlign=TextAnchor.MiddleLeft;
            query.RegisterCallback<PointerDownEvent>(evt=>{
                // Leave clicks on the text to Unity's caret and selection handling.
                if(evt.button==0 && evt.target!=editor) editor.Focus();
            },TrickleDown.TrickleDown);
            query.style.marginTop=query.style.marginBottom=0;
            query.style.fontSize=15;
            query.tooltip="Search by building, state or production method";
            query.textEdition.placeholder="Search…";
            searchRow.Add(query);
            Action Draw=null;
            var typeLink=Key(panel,"",()=>{visit.type=null;Draw();});
            var summary=Key(panel,"",()=>{},29);
            summary.style.flexBasis=25;
            summary.style.backgroundImage=Lacquer(true);
            summary.style.unityTextAlign=TextAnchor.MiddleLeft;
            var filters=new VisualElement();
            filters.style.backgroundColor=(Color)dark;
            filters.style.marginBottom=5;
            filters.style.paddingTop=filters.style.paddingBottom=3;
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
            void UpdateSummary()
            {
                var current=picked.Values.Where(x=>x!="All").ToList();
                string location=area==null ? "Everywhere" : places.TryGetValue(area,out var display)?display:area;
                string text=current.Count==0?"All Buildings":string.Join(", ",current);
                summary.text=(expanded?"▼":"▶")+"  Filters      "+text+", "+location;
                summary.tooltip=summary.text;
            }
            void Chips(string title,Func<JObject,string> selector,params (string key,string icon)[] options)
            {
                selectors[title]=selector;
                picked.TryAdd(title,"All");
                var row=Line(filters);
                var label=CompactLabel(row,title);
                label.style.width=91;
                label.style.marginLeft=6;
                var chips=new Dictionary<string,Button>();
                void Highlight()
                {
                    foreach(var pair in chips)
                    {
                        bool on=pair.Key==picked[title];
                        Edge(pair.Value,on?Brass:(Color)bronze,1);
                        pair.Value.style.opacity=on?1:.7f;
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
                    var chip=Icon(row,"ui-ic-"+option.icon,value+" · "+count+" building types",()=>{
                        picked[title]=value;
                        Highlight();
                        Draw();
                    },gilded:true);
                    chips[value]=chip;
                }
                Highlight();
            }
            var locationRow=Line(filters);
            var locationLabel=CompactLabel(locationRow,"Location");
            locationLabel.style.width=91;
            locationLabel.style.marginLeft=6;
            var locations=new DropdownField(new[]{"Everywhere"}.Concat(stateIds.Select(id=>places[id])).ToList(),stateIds.IndexOf(area)+1);
            locations.style.marginTop=locations.style.marginBottom=0;
            locations.style.flexGrow=1;
            locations.style.minWidth=0;
            locations.RegisterValueChangedCallback(_=>{visit.area=area=locations.index<=0?null:stateIds[locations.index-1];Draw();});
            locationRow.Add(locations);
            Chips("Group",b=>Group(TypeId(b)),("Development","bg-development"),("Rural","bg-rural"),("Urban","bg-urban"));
            string Sector(JObject b)
            {
                string group=(string)tables.Find("buildings",TypeId(b))?["group"]??"";
                if(group.StartsWith("Land"))return "Farms and land";
                if(group.StartsWith("Mines"))return "Extraction";
                if(group.StartsWith("Works"))return "Factories";
                if(group.StartsWith("Public"))return "Public";
                return group;
            }
            Chips("Sector",Sector,("Farms and land","wheat"),("Extraction","g-raw"),("Factories","factory"),
                ("Transport","rail"),("Town services","people"),("Public","capitol"));
            Chips("Owners",Ownership,("Government","own-state"),("Private","own-private"),("Foreign","own-foreign"));
            Chips("Status",Status,("Running","st-running"),("Short of inputs","st-short-inputs"),("Short of staff","st-short-staff"),
                ("Losing money","st-losing"),("Mothballed","st-mothballed"));
            var controls=Line(filters);
            CompactLabel(controls,"Bulk actions").style.width=91;
            Seal(controls,"ui-ic-grid","Select sites in the Building Registry",27,()=>Navigate("registry"));
            Seal(controls,"ui-ic-crane","Construction queue",27,()=>Open("construction"));

            var headings=new Dictionary<string,Button>();
            foreach(string column in new[]{"Name","Size","Building Type","Productivity"})
            {
                var heading=Key(sortBar,column,()=>{
                    visit.reverse=reverse=sorting==column && !reverse;
                    visit.sort=sorting=column;
                    Draw();
                },24);
                headings[column]=heading;
                heading.style.backgroundImage=Lacquer(true);
                heading.style.fontSize=12;
                heading.tooltip=column=="Productivity"?"Annual output less inputs per 1,000 workers":"Sort by "+column;
            }
            var methodPicker=ReportMemory<MethodPickerState>(panel);
            bool showFirst=Environment.GetEnvironmentVariable("LEDGER_UI_ROUTE")=="buildings-methods";
            var retooling=new HashSet<string>(view["retooling"]?.Values<string>()??Enumerable.Empty<string>());
            void RenderDirectory()
            {
                UpdateSummary();
                typeLink.style.display=visit.type==null?DisplayStyle.None:DisplayStyle.Flex;
                typeLink.text=visit.type==null?"":Caption(visit.type)+"   ×";
                visit.search=query.value;
                foreach(var h in headings)
                {
                    h.Value.text=h.Key+(h.Key==sorting?((sorting=="Name")==reverse?" ▼":" ▲"):"");
                    h.Value.style.color=h.Key==sorting?Brass:Color.white;
                }
                list.Clear();
                var pinned=Pins.Where(x=>(string)x["route"]=="site").Select(x=>(string)x["id"]).ToHashSet();
                string[] words=query.value.Split(new[]{' '},StringSplitOptions.RemoveEmptyEntries);
                var groups=sites.Where(b=>visit.type==null||TypeId(b)==visit.type).Where(b=>area==null || (string)tables["states"][(int)b["state"]]["id"]==area)
                    .Where(b=>selectors.All(f=>picked[f.Key]=="All" || f.Value(b)==picked[f.Key]))
                    .Where(b=>{
                        if(words.Length==0)return true;
                        string methods=string.Join(" ",((string)b["method"]??"").Split('+').Select(m=>
                            (string)(tables.Find("methods",m)??tables.Find("methodsteps",m))?["name"]??m));
                        string hay=Caption(TypeId(b))+" "+State(b)+" "+Ownership(b)+(Ownership(b)=="Government"?" state ":" ")+Status(b)+" "+methods;
                        return words.All(w=>hay.IndexOf(w,StringComparison.OrdinalIgnoreCase)>=0);
                    })
                    .GroupBy(TypeId).ToList();
                if(groups.Count==0) Text(list,"No sites match these filters.",14);
                double? Weighted(IEnumerable<JObject> items)
                {
                    double workers=items.Sum(Staff);
                    return workers>0?items.Sum(b=>(Productivity(b)??0)*Staff(b))/workers:null;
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
                    row.style.backgroundColor=(Color)new Color32(38,40,37,255);
                    Edge(row,new Color32(54,51,45,255));
                    bool luxury=type is ("garment" or "furniture") && byType[type].All(site=>
                        Methods(site).Any(slot=>(string)slot["group"]=="luxury" &&
                            (int?)tables.Find("methodsteps",(string)slot["id"])?["step"]>0));
                    string illustration=BuildingVariant(type,luxury);
                    bool dedicated=illustration.StartsWith("bi-",StringComparison.Ordinal);
                    var cover=Art(row,illustration,76,76,directoryTile:dedicated);
                    if(!dedicated)
                    {
                        var primary=tables.Find("methods",((string)group.First()["method"]??"").Split('+')[0]);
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
                    top.style.backgroundImage=Lacquer(true);
                    var toggle=Key(top,(opened.Contains(type)?"▼  ":"▶  ")+Caption(type),()=>{
                        if(!opened.Add(type))opened.Remove(type);
                        Draw();
                    },32);
                    toggle.style.backgroundImage=Lacquer(true);
                    toggle.style.unityTextAlign=TextAnchor.MiddleLeft;
                    toggle.style.fontSize=16;
                    toggle.style.unityFontStyleAndWeight=FontStyle.Bold;
                    toggle.style.unityFontDefinition=FontDefinition.FromFont(displayFace);
                    toggle.style.whiteSpace=WhiteSpace.Normal;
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
                    var range=CompactLabel(top,observations==0 ? "—" : low==high ? $"£{low:N2}" : $"£{low:N2} – {high:N2}");
                    range.style.color=(Color)(low<0 ? new Color32(230,135,110,255) : new Color32(158,201,124,255));
                    range.style.fontSize=range.text.Length>15?13:15;
                    range.style.unityFontStyleAndWeight=FontStyle.Bold;
                    range.style.marginRight=5;
                    range.tooltip="Productivity · (weekly revenue − inputs) × 52 ÷ staff in thousands";
                    var tools=Line(right);
                    var first=group.First();
                    var nationwide=byType[type];
                    var best=nationwide.OrderByDescending(x=>(double?)x["acct"]?["profit"]??double.NegativeInfinity).First();
                    void Details(JObject site)=>OpenSite(view,(string)site["id"]);
                    IEnumerable<JObject> Methods(JObject b)=>Facts(b)["plates"]?.OfType<JObject>()??Enumerable.Empty<JObject>();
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
                        foreach(var item in plates)
                        {
                            string slot=(string)item["group"];
                            var choices=aggregate?group.SelectMany(Methods).Where(x=>(string)x["group"]==slot):new[]{item};
                            var common=choices.GroupBy(x=>(string)x["id"]).OrderByDescending(g=>g.Count()).First();
                            if(showFirst){methodPicker.type=type;methodPicker.group=slot;methodPicker.site=null;showFirst=false;}
                            bool active=methodPicker.type==type && methodPicker.site==target && methodPicker.group==slot;
                            var plate=Icon(container,IconKey(common.First()),item["label"]+" · "+common.First()["name"],()=>{
                                methodPicker.type=active?null:type;methodPicker.site=target;methodPicker.group=slot;Draw();
                            },aggregate?22:28);
                            plate.style.backgroundImage=Lacquer(true);
                            plate.style.height=aggregate?34:42;
                            plate.style.maxWidth=aggregate?35:45;
                            Edge(plate,active?Brass:(Color)bronze,active?2:1);
                            MarkEmptyStep(plate,common.Key);
                            var switching=choices.SelectMany(x=>x["options"].OfType<JObject>())
                                .Where(x=>(double?)x["delivery"]!=null&&(string)x["id"]!=common.Key).ToList();
                            if(switching.Count>0)
                            {
                                var wrench=Art(plate,"ui-ic-wrench",13,13);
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
                    void Picker(JObject site)
                    {
                        if(methodPicker.type!=type || methodPicker.site!=(string)site?["id"])return;
                        var targets=site==null?nationwide:new List<JObject>{site};
                        var slots=targets.Select(b=>(building:b,slot:Methods(b).FirstOrDefault(x=>(string)x["group"]==methodPicker.group)))
                            .Where(x=>x.slot!=null).ToList();
                        if(slots.Count==0)return;
                        var picker=new VisualElement();
                        list.Add(picker);
                        picker.style.backgroundColor=(Color)new Color32(29,30,27,255);
                        Edge(picker,bronze);
                        var heading=Line(picker);
                        var title=Text(heading,slots[0].slot["label"]+" · "+(site==null?targets.Count+" sites nationwide":State(site)),14,true);
                        title.style.flexGrow=1;
                        Seal(heading,"ui-ic-close","Close methods",24,()=>{methodPicker.type=null;Draw();});
                        foreach(var option in slots[0].slot["options"].OfType<JObject>())
                        {
                            string optionId=(string)option["id"],name=(string)option["name"];
                            var offers=slots.Select(x=>(id:(string)x.building["id"],same:(string)x.slot["id"]==optionId,
                                offer:x.slot["options"].OfType<JObject>().First(o=>(string)o["id"]==optionId))).ToList();
                            var eligibleOffers=offers.Where(x=>!x.same && (string)x.offer["lock"]==null && !retooling.Contains(x.id)).ToList();
                            var line=Line(picker);
                            Art(line,IconKey(option),27,27);
                            var choose=Key(line,name,()=>{
                                int sent=0;
                                try
                                {
                                    if(session.Ended || (int)view["week"]!=session.DisplayDay.Week)
                                        throw new InvalidOperationException("Refresh Buildings before placing orders.");
                                    foreach(var x in eligibleOffers)
                                    {
                                        var args=new {building=x.id,method=(string)x.offer["method"],methodName=name,buildingName=Caption(type)};
                                        session.Issue(JObject.FromObject(new {kind="set_method",nation,args}));
                                        retooling.Add(x.id);
                                        sent++;
                                    }
                                    pending=messages[type]=$"{sent} orders queued for {name}.";
                                }
                                catch(Exception e){messages[type]=$"{sent} orders queued. "+e.Message;}
                                methodPicker.type=null;Draw();
                            },35);
                            choose.style.whiteSpace=WhiteSpace.Normal;
                            choose.SetEnabled(eligibleOffers.Count>0&&!session.Ended);
                            var required=eligibleOffers.SelectMany(x=>x.offer["requires"]?.Values<string>()??Enumerable.Empty<string>()).Distinct();
                            int active=offers.Count(x=>x.same);
                            string reason=offers.Where(x=>!x.same).Select(x=>(string)x.offer["lock"]).FirstOrDefault(x=>x!=null);
                            string note=eligibleOffers.Count>0?"Switch "+eligibleOffers.Count+" sites":active==offers.Count?"In use":reason??"Switching";
                            var deliveries=offers.Where(x=>!x.same&&(double?)x.offer["delivery"]!=null).ToList();
                            if(deliveries.Count>0)
                                note+=$" · {deliveries.Count} switching · {deliveries.Average(x=>(double)x.offer["delivery"]):P0} equipment delivered";
                            if(required.Any())note+=" · Includes "+string.Join(", ",required);
                            choose.tooltip=note;
                            var delta=offers.Average(x=>(double)x.offer["delta"]);
                            var price=Text(line,$"{delta:+£0.00;-£0.00;±0}/wk",12,true);
                            price.tooltip="Change per level at current local prices and wages, averaged across sites";
                            var lines=new List<string>{$"{active}/{offers.Count} active",note};
                            if((double?)option["bureaucracy"]>0)lines.Add("Bureaucracy +"+option["bureaucracy"]);
                            foreach(var groupEffects in option["effects"].OfType<JObject>().GroupBy(x=>(string)x["field"]))
                            {
                                string label=groupEffects.Key switch {"staff"=>"Jobs (thousands)","inputs"=>"Inputs",_=>"Outputs"};
                                lines.Add(label+" "+string.Join(", ",groupEffects.Select(x=>x["name"]+" "+((double)x["qty"]).ToString("0.###"))));
                            }
                            Text(picker,string.Join(" · ",lines),12).style.whiteSpace=WhiteSpace.Normal;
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
                    var listing=Seal(tools,"ui-ic-own-private",blocked??(selling?"Withdraw filtered sites from sale":"Privatize eligible filtered sites"),28,
                        ()=>{if(blocked!=null)Explain(blocked);else Order(true);},selling);
                    listing.name="directory-sale";
                    if(blocked!=null)listing.style.opacity=.55f;
                    var subsidy=Seal(tools,"ui-ic-coin",subsidised?"Stop subsidy nationwide":"Subsidise every "+Caption(type)+" site nationwide",28,()=>Order(false),subsidised);
                    subsidy.name="directory-subsidy";
                    string bestId=(string)best["id"];
                    bool watched=pinned.Contains(bestId);
                    var watch=Seal(tools,"ui-ic-pin",(watched?"Unpin ":"Pin ")+Caption(type)+" · "+State(best),28,()=>{
                        ToggleWatch("site",bestId,Caption(type)+" · "+State(best));
                        Explain((watched?"Unpinned ":"Pinned ")+State(best)+(watched?" from the Outliner.":" in the Outliner."));
                    },watched);
                    watch.name="directory-pin";
                    var chooseState=Seal(tools,"ui-ic-flag","Choose a state to build "+Caption(type),28,()=>Plan(type));
                    chooseState.name="directory-location";
                    var build=BuildSeal(tools,type,null,"Build one level of "+Caption(type)+" in the best state",30);
                    build.name="directory-add";
                    build.Q<Image>()?.RemoveFromHierarchy();
                    build.text="+";
                    build.style.fontSize=22;
                    // Leave more air before the primary action than between toggles.
                    for(int j=tools.IndexOf(listing);j<tools.childCount;j++)
                        tools[j].style.marginLeft=tools[j]==build?6:2;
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
                        inset.style.marginBottom=4;
                        Edge(inset,bronze,1,3);
                        var entry=Line(inset);
                        var button=Key(entry,State(site),()=>Details(site),24);
                        button.style.unityTextAlign=TextAnchor.MiddleLeft;
                        button.style.whiteSpace=WhiteSpace.NoWrap;
                        button.style.overflow=Overflow.Hidden;
                        button.style.textOverflow=TextOverflow.Ellipsis;
                        button.tooltip=State(site)+" · "+Caption(type);
                        ContextLink(button,"site",(string)site["id"]);
                        string statusIcon=Status(site) switch {
                            "Short of inputs"=>"st-short-inputs","Short of staff"=>"st-short-staff",
                            "Losing money"=>"st-losing","Mothballed"=>"st-mothballed","Closed" or "On strike"=>"warning",_=>"st-running"};
                        var indicators=Line(entry);
                        indicators.tooltip=Status(site)+" · "+Ownership(site);
                        Art(indicators,"ui-ic-"+statusIcon,20,20);
                        Art(indicators,"ui-ic-own-"+(Ownership(site)=="Government"?"state":Ownership(site).ToLowerInvariant()),20,20);
                        double? productivity=Productivity(site);
                        var metric=Text(entry,productivity.HasValue?$"£{productivity:N2}":"—",12,true);
                        metric.style.width=60;
                        metric.style.unityTextAlign=TextAnchor.MiddleCenter;
                        metric.tooltip=range.tooltip;
                        if(observations>1 && productivity>totalProductivity/observations*1.05)metric.style.color=(Color)new Color32(144,214,114,255);
                        var limit=(double?)Facts(site)["limit"];
                        var levelBox=new VisualElement();
                        levelBox.style.width=80;
                        levelBox.style.alignItems=Align.Center;
                        entry.Add(levelBox);
                        var levels=Text(levelBox,$"{Size(site):N0}"+(limit.HasValue?$"/{limit:N0}":"")+
                            (Queued(site)>0?" +"+Queued(site):""),12);
                        levels.style.unityTextAlign=TextAnchor.MiddleCenter;
                        levels.style.marginTop=levels.style.marginBottom=0;
                        levels.style.whiteSpace=WhiteSpace.NoWrap;
                        int ticks=Math.Clamp((int)Math.Floor(Size(site)+.5),0,12);
                        int filled=(int)Math.Floor(((double?)Facts(site)["staffFill"]??1)*ticks+.5);
                        levels.tooltip=$"Built levels / local level limit + levels under construction · {filled} of {ticks} staffed";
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
                        var offerButton=Seal(entry,on?"ui-ic-coin":"ui-ic-own-private",offerText,25,
                            ()=>{if(canOffer)Order(true,site);else Explain(offerText);},on);
                        if(!canOffer)offerButton.style.opacity=.55f;
                        BuildSeal(entry,type,sid,"Build in "+State(site),25);
                        Seal(entry,"ui-ic-menu","Manage this site",25,()=>Details(site));
                        var detail=Line(inset);
                        Plates(detail,site,false);
                        var books=new VisualElement();
                        books.style.flexGrow=1; books.style.flexBasis=0;
                        books.style.marginLeft=6;
                        detail.Add(books);
                        void Track(string caption,double? ratio,Color colour,string tip)
                        {
                            var band=new VisualElement();
                            band.style.height=20;
                            band.style.marginBottom=2;
                            band.style.backgroundColor=(Color)new Color32(31,29,26,255);
                            band.tooltip=tip;
                            books.Add(band);
                            var fill=new VisualElement{pickingMode=PickingMode.Ignore};
                            fill.style.height=Length.Percent(100);
                            fill.style.width=Length.Percent(Mathf.Clamp01((float)(ratio??0))*100);
                            fill.style.backgroundColor=colour;
                            band.Add(fill);
                            var label=Text(band,caption+(ratio.HasValue?$" · {ratio:P0}":""),12);
                            label.style.whiteSpace=WhiteSpace.NoWrap;
                            label.style.overflow=Overflow.Hidden;
                            label.style.textOverflow=TextOverflow.Ellipsis;
                            label.style.right=3;
                            band.tooltip=label.text+" · "+tip;
                            label.style.position=Position.Absolute;
                            label.style.left=3;
                            label.style.top=0;
                            label.style.marginTop=0;
                            label.pickingMode=PickingMode.Ignore;
                        }
                        Track($"{Staff(site)*1000:N0} workers",(double?)Facts(site)["staffFill"],
                            new Color32(25,83,98,255),"Workers employed and share of desired jobs filled");
                        double? reserve=(double?)Facts(site)["reserve"];
                        Track($"£{(double?)site["cash"]:N1} cash",reserve.HasValue?Math.Clamp(reserve.Value,0,1):null,
                            new Color32(122,83,39,255),"Cash held and share of target reserves");
                        Picker(site);
                    }
                }
            }
            Draw=RenderDirectory;
            query.RegisterValueChangedCallback(_=>Draw());
            Draw();
        }
    }
}
