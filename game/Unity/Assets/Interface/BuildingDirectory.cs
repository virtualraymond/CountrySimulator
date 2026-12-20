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
        // One card per type. Expanding it exposes the exact sites and their orders.
        void BuildingDirectory(JObject view)
        {
            var panel=Panel();
            var tables=setup.Tables;
            int owner=tables["nations"].IndexOf((string)view["nation"]);
            string area=(string)view["selectedState"];
            string State(JObject b) => (string)tables["states"][(int)b["state"]]["name"];
            string TypeId(JObject b) => (string)b["type"];
            string Caption(string type) => (string)tables.Find("buildings",type)?["name"]??type;
            static bool Flag(JObject b,string key)
            {
                var value=b[key];
                return value!=null && value.Type!=JTokenType.Null && (value.Type==JTokenType.Boolean ? (bool)value :
                    value.Type==JTokenType.String ? !string.IsNullOrEmpty((string)value) : (double)value!=0);
            }
            static double Size(JObject b) => (double?)b["built"]??(double?)b["capacity"]??0;
            // As on the browser's Registry, staffing is in thousands and output is weekly.
            double? Productivity(JObject b)
            {
                if(session.Clock.Next.Week==0)return null;
                double staff=(b["emp"] as JArray)?.Values<double>().Sum()??0;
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
            static string Status(JObject b)
            {
                if(Flag(b,"closed")||Flag(b,"mothballed"))return "Idle";
                if(Flag(b,"short"))return "Input shortage";
                if((double?)b["staffFill"]<.9)return "Short of workers";
                return (double?)b["acct"]?["profit"]<0 ? "Losing money" : "Running";
            }
            var sites=view["buildings"].OfType<JObject>()
                .Where(b=>!Flag(b,"plot") && TypeId(b)!="plots" && b["into"]?.Type is null or JTokenType.Null).ToList();
            var opened=new HashSet<string>();
            var bronze=new Color32(106,89,62,255);
            var dark=new Color32(40,38,33,255);
            VisualElement Line(VisualElement parent)
            {
                var row=Row(parent);
                row.style.flexWrap=Wrap.NoWrap;
                row.style.marginBottom=3;
                row.style.minWidth=0;
                return row;
            }
            Button Key(VisualElement root,string caption,Action clicked,int height=28)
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
            Button Icon(VisualElement root,string key,string description,Action click,int size=20)
            {
                var b=Key(root,"",click);
                var image=Art(b,key,size,size);
                if(image.image==null) image.image=Painting(key.StartsWith("pm-")?"ui-rail-building":"ui-ic-grid");
                b.tooltip=description;
                return b;
            }
            var searchRow=Line(panel);
            searchRow.style.justifyContent=Justify.Center;
            Art(searchRow,"ui-ic-search",21,21);
            var query=new TextField { value="" };
            query.style.width=258;
            query.style.fontSize=15;
            query.tooltip="Search by building, state or production method";
            query.textEdition.placeholder="Search…";
            searchRow.Add(query);
            var summary=Key(panel,"",()=>{},29);
            summary.style.backgroundImage=Lacquer(true);
            summary.style.unityTextAlign=TextAnchor.MiddleLeft;
            var filters=new VisualElement();
            filters.style.backgroundColor=(Color)dark;
            filters.style.marginBottom=5;
            filters.style.paddingTop=filters.style.paddingBottom=5;
            Edge(filters,bronze);
            panel.Add(filters);
            var picked=new Dictionary<string,string>();
            bool expanded=true;
            summary.clicked+=()=>{expanded=!expanded;filters.style.display=expanded?DisplayStyle.Flex:DisplayStyle.None;UpdateSummary();};

            var selectors=new Dictionary<string,Func<JObject,string>>();
            string sorting="Name";
            bool reverse=false;
            var sortBar=Line(panel);
            var list=new VisualElement();
            panel.Add(list);
            void UpdateSummary()
            {
                var current=picked.Values.Where(x=>x!="All").ToList();
                string location=area==null ? "Everywhere" : (string)tables.Find("states",area)?["name"]??area;
                string text=current.Count==0?"All Buildings":string.Join(", ",current);
                summary.text=(expanded?"▼":"▶")+"  Filters      "+text+", "+location;
                summary.tooltip=summary.text;
            }
            void Chips(string title,Func<JObject,string> selector,params (string key,string icon)[] options)
            {
                selectors[title]=selector;
                picked[title]="All";
                var row=Line(filters);
                var label=Text(row,title,13);
                label.style.width=91;
                label.style.marginLeft=6;
                var chips=new Dictionary<string,Button>();
                void Highlight()
                {
                    foreach(var pair in chips)
                    {
                        bool on=pair.Key==picked[title];
                        Edge(pair.Value,on?Brass:(Color)bronze,on?2:1);
                        pair.Value.style.opacity=on?1:.76f;
                    }
                }
                foreach(var option in new (string key,string icon)[]{("All","filter-all")}.Concat(options))
                {
                    string value=option.key;
                    int count=sites.Where(b=>value=="All" || selector(b)==value).Select(TypeId).Distinct().Count();
                    var chip=Icon(row,"ui-ic-"+option.icon,value+" · "+count+" building types",()=>{
                        picked[title]=picked[title]==value?"All":value;
                        Highlight();
                        Draw();
                    });
                    chip.SetEnabled(count>0 || value=="All");
                    chips[value]=chip;
                }
                Highlight();
            }
            var locationRow=Line(filters);
            var locationLabel=Text(locationRow,"Location",13);
            locationLabel.style.width=91;
            locationLabel.style.marginLeft=6;
            var stateIds=view["states"].Values<string>().OrderBy(id=>(string)tables.Find("states",id)?["name"]).ToList();
            var stateNames=stateIds.Select(id=>(string)tables.Find("states",id)?["name"]??id).ToList();
            var duplicates=stateNames.GroupBy(x=>x).Where(g=>g.Count()>1).Select(g=>g.Key).ToHashSet();
            var locations=new DropdownField(new[]{"Everywhere"}.Concat(stateNames.Select((s,i)=>duplicates.Contains(s)?s+" · "+stateIds[i]:s)).ToList(),stateIds.IndexOf(area)+1);
            locations.style.flexGrow=1;
            locations.style.minWidth=0;
            locations.RegisterValueChangedCallback(_=>{area=locations.index<=0?null:stateIds[locations.index-1];Draw();});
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
            Chips("Status",Status,("Running","st-running"),("Input shortage","st-short-inputs"),("Short of workers","st-short-staff"),
                ("Losing money","st-losing"),("Idle","st-mothballed"));
            var controls=Line(filters);
            Text(controls,"Bulk actions",13).style.width=91;
            Icon(controls,"ui-ic-grid","Select sites in the Building Registry",()=>Navigate("registry"));
            Icon(controls,"ui-ic-crane","Construction",()=>Open("construction"));

            foreach(string column in new[]{"Name","Size","Building Type","Productivity"})
            {
                var heading=Key(sortBar,column,()=>{
                    reverse=sorting==column && !reverse;
                    sorting=column;
                    Draw();
                },24);
                heading.style.backgroundImage=Lacquer(true);
                heading.style.fontSize=12;
                heading.tooltip=column=="Productivity"?"Annual output less inputs per 1,000 workers":"Sort by "+column;
            }
            void Draw()
            {
                UpdateSummary();
                list.Clear();
                string needle=query.value.Trim();
                var groups=sites.Where(b=>area==null || (string)tables["states"][(int)b["state"]]["id"]==area)
                    .Where(b=>selectors.All(f=>picked[f.Key]=="All" || f.Value(b)==picked[f.Key]))
                    .Where(b=>(Caption(TypeId(b))+" "+State(b)+" "+b["method"]).IndexOf(needle,StringComparison.OrdinalIgnoreCase)>=0)
                    .GroupBy(TypeId).ToList();
                if(groups.Count==0) Text(list,"No sites match these filters.",14);
                var order=sorting switch {
                    "Size"=>groups.OrderByDescending(g=>g.Sum(Size)),
                    "Building Type"=>groups.OrderBy(g=>Group(g.Key)),
                    "Productivity"=>groups.OrderByDescending(g=>g.Max(Productivity)),
                    _=>groups.OrderBy(g=>Caption(g.Key))
                };
                var sorted=order.ThenBy(g=>Caption(g.Key)).AsEnumerable();
                foreach(var group in reverse?sorted.Reverse():sorted)
                {
                    string type=group.Key;
                    var row=Line(list);
                    row.style.backgroundColor=(Color)new Color32(38,40,37,255);
                    Edge(row,new Color32(54,51,45,255));
                    var cover=Art(row,"bi-"+type,74,74);
                    if(cover.image==null)cover.image=Painting("b-"+type,true);
                    cover.scaleMode=ScaleMode.ScaleAndCrop;
                    Edge(cover,bronze,1,5);
                    var size=Text(row,group.Sum(Size).ToString("0.#"),16);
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
                    toggle.style.fontSize=15;
                    toggle.style.whiteSpace=WhiteSpace.Normal;
                    toggle.tooltip=Caption(type);
                    var prod=group.Select(Productivity).Where(x=>x.HasValue).Select(x=>x.Value).ToArray();
                    var range=Text(top,prod.Length==0 ? "—" : prod.Min()==prod.Max() ? $"£{prod.Min():N1}" : $"£{prod.Min():N1} – {prod.Max():N1}",13);
                    range.style.color=(Color)(prod.Length>0 && prod.Min()<0 ? new Color32(230,135,110,255) : new Color32(158,201,124,255));
                    range.style.marginRight=5;
                    range.tooltip="Productivity · (weekly revenue − inputs) × 52 ÷ staff in thousands";
                    var tools=Line(right);
                    var first=group.First();
                    void Details(JObject site)=>OpenSite(view,(string)site["id"]);
                    foreach(var method in ((string)first["method"]??"").Split('+').Take(4))
                    {
                        string title=(string)(tables.Find("methods",method)??tables.Find("methodsteps",method))?["name"]??method;
                        var plate=Icon(tools,"pm-"+method,State(first)+" · "+title,()=>Details(first),24);
                        plate.style.backgroundImage=Lacquer(true);
                        plate.style.height=34;
                        plate.style.maxWidth=39;
                    }
                    var gap=new VisualElement();
                    gap.style.flexGrow=1;
                    tools.Add(gap);
                    foreach(var action in new (string key,string tip,Action click)[]{
                        ("ui-ic-grid","Registry · bulk orders",()=>Navigate("registry")),
                        ("ui-ic-wrench","Edit "+State(first),()=>Details(first)),
                        ("ui-ic-crane","Build "+Caption(type),()=>Plan(type))})
                    {
                        var circle=Icon(tools,action.key,action.tip,action.click,18);
                        circle.style.flexGrow=0;circle.style.flexBasis=30;
                        circle.style.height=30;
                        Edge(circle,bronze,1,15);
                    }
                    if(!opened.Contains(type))continue;
                    foreach(var site in group.OrderBy(State))
                    {
                        var entry=Line(list);
                        var button=Key(entry,State(site),()=>Details(site));
                        button.style.unityTextAlign=TextAnchor.MiddleLeft;
                        button.tooltip=State(site)+" · "+Caption(type);
                        Text(entry,$"Lv {Size(site):0.#}   ·   {Status(site)}   ·   {Ownership(site)}",12,true);
                    }
                }
            }
            query.RegisterValueChangedCallback(_=>Draw());
            Draw();
        }
    }
}
