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
        // Keep the search control mounted while replacing the current page of rows.
        void IndustryList(VisualElement parent, IEnumerable<JObject> source, Func<JObject,string> caption,
            Action<VisualElement,JObject> draw, params (string title, Func<JObject,double> key)[] sorts)
        {
            var tools = Row(parent);
            Text(tools, "Filter  ");
            var filter = new TextField { value = "" };
            filter.style.width = 230;
            filter.style.color = (Color)new Color32(22,35,46,255);
            tools.Add(filter);
            var sort = new DropdownField(new[] { "Name" }.Concat(sorts.Select(s => s.title)).ToList(), 0);
            sort.style.width = 190;
            sort.style.color = (Color)new Color32(22,35,46,255);
            tools.Add(sort);
            var body = new VisualElement();
            parent.Add(body);
            const int size = 12;
            void Draw(int offset)
            {
                body.Clear();
                var matches = source.Where(x => caption(x).IndexOf(filter.value.Trim(), StringComparison.OrdinalIgnoreCase) >= 0);
                var rows = (sort.index <= 0 ? matches.OrderBy(caption) :
                    matches.OrderByDescending(sorts[sort.index-1].key).ThenBy(caption)).ToList();
                if (rows.Count == 0) { Text(body, "No matching entries."); return; }
                var pager = Row(body);
                Control(pager, "Previous", () => Draw(offset-size)).SetEnabled(offset > 0);
                Text(pager, $"{offset+1}–{Math.Min(offset+size,rows.Count)} of {rows.Count}   ", 16, true);
                Control(pager, "Next", () => Draw(offset+size)).SetEnabled(offset+size < rows.Count);
                foreach (var item in rows.Skip(offset).Take(size)) draw(body,item);
            }
            filter.RegisterValueChangedCallback(_ => Draw(0));
            sort.RegisterValueChangedCallback(_ => Draw(0));
            Draw(0);
        }

        void Industry(string route, JObject view)
        {
            var panel = Panel();
            var t = setup.Tables;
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

                Text(panel, "Select sites to cover their weekly losses from the treasury. Selection carries across pages.", 15);
                var selected = new HashSet<JObject>();
                var batch = Row(panel);
                var count = Text(batch, "0 selected   ");
                void Subsidise(bool on)
                {
                    int sent = 0;
                    try
                    {
                        foreach (var b in selected)
                        {
                            Queue("nudge", new {kind="subsidy", building=(string)b["id"], on,
                                buildingName=Name("buildings",(string)b["type"])}, "Subsidy change");
                            sent++;
                        }
                        pending = feedbackLine.text = $"{sent} orders queued to {(on ? "start" : "stop")} subsidies.";
                    }
                    catch (Exception e) { feedbackLine.text = $"{sent} orders queued. " + e.Message; }
                }
                var start = Control(batch,"Start subsidies",()=>Subsidise(true));
                var stop = Control(batch,"Stop subsidies",()=>Subsidise(false));
                var preview = new VisualElement();
                panel.Add(preview);
                void ReviewSales()
                {
                    preview.Clear();
                    var eligible=selected.Where(b=>b["sale"] is JObject sale && !(bool)sale["forced"] && !(bool)sale["blocked"]).ToList();
                    Text(preview,$"{eligible.Count} of {selected.Count} sites can change. Sales include future state levels. The investment pool buys profitable levels at month end as funds allow.",16);
                    var actions=Row(preview);
                    foreach(bool on in new[]{true,false})
                    {
                        var targets=eligible.Where(b=>(bool)b["sale"]["on"]!=on).ToList();
                        Control(actions,(on?"Offer for sale":"Withdraw from sale")+" ("+targets.Count+")",()=>{
                            int sent=0;
                            try
                            {
                                foreach(var b in targets)
                                {
                                    Queue("nudge",new {kind="privatize",building=(string)b["id"],buildingName=Name("buildings",(string)b["type"]),on},"Sale");
                                    sent++;
                                }
                                pending=feedbackLine.text=sent+" sale orders queued.";
                                preview.Clear();
                            }
                            catch(Exception e){ feedbackLine.text=sent+" orders queued. "+e.Message; }
                        }).SetEnabled(targets.Count>0);
                    }
                }
                void ReviewMethods()
                {
                    preview.Clear();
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
                                preview.Clear();
                            }
                            catch(Exception e){ feedbackLine.text=sent+" orders queued. "+e.Message; }
                        });
                        var needs=group.SelectMany(x=>x.option["requires"].Values<string>()).Distinct().ToList();
                        if(needs.Count>0) Text(row,"Includes "+string.Join(", ",needs),15);
                    }
                }
                var methods=Control(batch,"Switch method",ReviewMethods);
                var sales=Control(batch,"Privatize",ReviewSales);
                void UpdateSelection()
                {
                    preview.Clear();
                    methods.SetEnabled(selected.Count>0 && !session.Ended);
                    sales.SetEnabled(selected.Count>0 && !session.Ended);
                    count.text = selected.Count + " selected   ";
                    start.SetEnabled(selected.Count > 0 && !session.Ended);
                    stop.SetEnabled(selected.Count > 0 && !session.Ended);
                }
                UpdateSelection();
                IndustryList(panel,sites,b=>Name("buildings",(string)b["type"])+" "+State((string)b["state"])+" "+b["method"],(root,b)=>{
                    var row = Row(root);
                    var check = new Toggle {value=selected.Contains(b)};
                    check.RegisterValueChangedCallback(e=>{ if(e.newValue) selected.Add(b); else selected.Remove(b); UpdateSelection(); });
                    row.Add(check);
                    string sid = (string)b["state"];
                    Control(row,Name("buildings",(string)b["type"])+" · "+State(sid),()=>Open("buildings",sid));
                    if(b["sale"] is JObject sale)
                    {
                        string listing = (bool)sale["blocked"] ? "Private investment prohibited" : (bool)sale["forced"] ? "Sale required by law" :
                            (bool)sale["on"] ? "For sale" : "Unlisted";
                        Text(root,$"{listing}    ·    {sale["levels"]} state levels    {sale["wait"]}",15);
                    }
                    string status = (bool)b["closed"] ? "Closed" : (bool)b["short"] ? "Short of inputs" : "Open";
                    Text(row,$"{status}   ·   {b["capacity"]} levels   ·   Staff {(double?)b["staffFill"]:P0}   ·   Run {(double?)b["run"]:P0}",16);
                    Text(root, string.Join(" · ", ((string)b["method"] ?? "").Split('+').Select(id =>
                        (string)t.Find("methods",id)?["name"] ?? Name("methodsteps",id))) +
                        (b["revenue"] != null ? $"    Revenue £{(double)b["revenue"]:N2}" : ""),15,true);
                },("Most levels",b=>(double?)b["capacity"] ?? 0),("Lowest staffing",b=>-((double?)b["staffFill"] ?? 1)),
                    ("Highest revenue",b=>(double?)b["revenue"] ?? 0));
                return;
            }

            var goods = view["commodities"].OfType<JObject>().ToList();
            if (goods.Count == 0) { Text(panel,"No goods in this market."); return; }
            string cap = (string)view["capital"];
            string Good(JObject x) => (string)x["name"];
            string Id(JObject x) => (string)x["id"];
            double Vs(JToken x) => (double)x["base"] > 0 ? (double)x["price"] / (double)x["base"] - 1 : 0;
            string Quote(JToken x) => $"£{(double)x["price"]:N2}   ({Vs(x):+0.0%;-0.0%;0%} vs base)   ·   Supply {(double)x["supply"]:N1}   ·   Orders {(double)x["demand"]:N1}";
            void GoodRow(VisualElement root,JObject item)
            {
                var row = Row(root);
                Art(row,"g-"+Id(item),22,22); Control(row,Good(item),()=>Navigate("good",Id(item)));
                Text(row,Quote(item),13);
            }
            if (route == "olmarket" || route == "olgoods")
            {
                Text(panel,route == "olgoods" ? "Pinned goods" : "Market movers",28,true);
                Text(panel,"Prices in "+State(cap)+"   ·   National supply and orders");
                if (route == "olgoods")
                {
                    var pinned = goods.Where(x=>IsPinned("good",Id(x))).ToList();
                    foreach (var item in pinned) GoodRow(panel,item);
                    if (pinned.Count == 0) Text(panel,"Open a good and pin it to follow its price here.");
                }
                else foreach (int direction in new[] { 1,-1 })
                {
                    Text(panel,direction>0 ? "Dearest above base" : "Cheapest below base",20,true);
                    var movers = goods.Where(x=>direction*Vs(x)>.005).OrderByDescending(x=>direction*Vs(x)).Take(4).ToList();
                    if (movers.Count == 0) Text(panel,"No prices beyond 0.5% in this direction.");
                    foreach (var item in movers) GoodRow(panel,item);
                }
                Control(panel,"Browse all goods",()=>Navigate("good"));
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
                button.style.fontSize=13;
                button.style.minWidth=0;
                button.style.height=28;
                button.style.marginLeft=button.style.marginRight=1;
                button.style.paddingLeft=button.style.paddingRight=4;
                button.style.whiteSpace=WhiteSpace.Normal;
                return button;
            }
            void Tabs(string[] names,int initial,Action<VisualElement,int> show)
            {
                var bar=Strip(panel);
                var body=new VisualElement();
                panel.Add(body);
                void Change(int at)
                {
                    body.Clear();
                    for (int i=0;i<bar.childCount;i++) {
                        var button=bar[i];
                        button.style.backgroundColor=(Color)(i==at ? new Color32(65,96,122,255) : new Color32(26,39,51,255));
                        button.style.color=(Color)(i==at ? new Color32(255,226,164,255) : new Color32(210,203,185,255));
                        button.style.borderBottomColor=(Color)new Color32(181,152,88,255);
                        button.style.borderBottomWidth=i==at ? 3 : 0;
                    }
                    show(body,at);
                }
                for(int i=0;i<names.Length;i++) {
                    int at=i;
                    var button=Small(bar,names[i],()=>Change(at));
                    button.style.flexGrow=1;
                    button.style.flexBasis=0;
                    button.style.height=32;
                    button.style.fontSize=11;
                    button.style.paddingLeft=button.style.paddingRight=1;
                }
                Change(initial);
            }
            void Plate(string key,string subtitle,List<string> choices,int index,Action<int> change,Action pin)
            {
                var head=Strip(panel);
                head.style.backgroundColor=(Color)new Color32(48,74,99,255);
                head.style.marginBottom=10;
                head.style.height=64;
                head.style.paddingLeft=8;
                head.style.borderBottomWidth=head.style.borderTopWidth=1;
                head.style.borderBottomColor=head.style.borderTopColor=(Color)new Color32(179,154,92,255);
                Art(head,key,42,42);
                var center=new VisualElement();
                center.style.flexGrow=1;
                center.style.flexBasis=0;
                center.style.minWidth=0;
                head.Add(center);
                var choose=new DropdownField(choices,index);
                choose.style.fontSize=18;
                choose.RegisterValueChangedCallback(_=>change(choose.index));
                center.Add(choose);
                var sub=Text(center,subtitle,13,true);
                sub.style.marginTop=1;
                sub.style.marginBottom=2;
                sub.style.unityTextAlign=TextAnchor.MiddleCenter;
                Small(head,route=="state"?"Your state":"Pin",pin).tooltip="Pin to Outliner";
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
                if(why!=null) tile.RegisterCallback<ClickEvent>(_=>Navigate("drawer",why));
            }
            string Qty(double v) => Math.Abs(v)>=1e6 ? $"{v/1e6:0.#}m" :
                Math.Abs(v)>=1000 ? $"{v/1000:0.#}k" : $"{v:0.##}";
            void Prices(VisualElement body,JObject fixedGood,string fixedState)
            {
                bool byState=fixedGood!=null;
                var tools=Strip(body);
                Text(tools,"Filter ",13);
                var search=new TextField {value=""};
                search.style.flexGrow=1;
                search.style.minWidth=0;
                tools.Add(search);
                var sorter=new DropdownField(new List<string>{"Name","Dearest","Cheapest","Lowest fill","Most demand"},0);
                sorter.style.width=148;
                tools.Add(sorter);
                var table=new VisualElement();
                body.Add(table);
                void Paint()
                {
                    table.Clear();
                    var header=Strip(table);
                    Cell(header,byState?"State":"Good",0,true);
                    foreach(string name in new[]{"Supply","Orders","Cover","Price"}) Cell(header,name,58,true);
                    Cell(header,"Why",34,true);
                    var entries=byState ? states.Select(s=>(sid:s,item:fixedGood,title:State(s))) :
                        goods.Select(x=>(sid:fixedState,item:x,title:Good(x)));
                    var rows=entries.Where(x=>x.title.IndexOf(search.value.Trim(),StringComparison.OrdinalIgnoreCase)>=0)
                        .Select(x=>new {x.sid,x.item,x.title,local=x.item["local"][x.sid]}).ToList();
                    if(rows.Count==0) Text(table,"No matching entries.",14);
                    foreach(var r in rows.OrderBy(x=>sorter.index switch {
                        1=>-Vs(x.local),2=>Vs(x.local),3=>(double)x.local["fill"],4=>-(double)x.local["demand"],_=>0
                    }).ThenBy(x=>x.title)) {
                        var x=r.local;
                        var line=Strip(table);
                        if(!byState) Art(line,"g-"+Id(r.item),22,22);
                        var link=Small(line,r.title,()=>Navigate(byState?"state":"good",byState?r.sid:Id(r.item)));
                        link.style.flexBasis=0;
                        link.style.flexGrow=1;
                        link.style.fontSize=12;
                        link.style.height=39;
                        double demand=(double)x["demand"], stock=(double)x["stock"];
                        Cell(line,Qty((double)x["supply"]),58);
                        Cell(line,Qty(demand),58).tooltip=$"Orders filled {(double)x["fill"]:P1}";
                        double weeks=demand>1e-9 ? Math.Max(0,stock)/demand : double.PositiveInfinity;
                        var cover=Cell(line,double.IsInfinity(weeks)?"—":(weeks<3?"! ":"")+(weeks>=99?"99+":weeks.ToString("0.#"))+"w",58);
                        cover.tooltip=$"Shelf {(double)x["shelf"]:N1} · Inputs {(double)x["inputs"]:N1} · Stores {(double)x["store"]:N1} · Spoiled {(double)x["spoiled"]:N1}";
                        if(weeks<3) cover.style.color=(Color)(weeks<1 ? new Color32(246,130,118,255) : new Color32(246,192,105,255));
                        Cell(line,$"£{Qty((double)x["price"])}\n{Vs(x):+0%;-0%;0%}",58,true);
                        Small(line,"?",()=>Navigate("drawer","price:"+r.sid+":"+Id(r.item))).style.width=32;
                    }
                }
                sorter.RegisterValueChangedCallback(_=>Paint());
                search.RegisterValueChangedCallback(_=>Paint());
                Paint();
            }
            void Trend(VisualElement body,JToken history)
            {
                var prices=history.Values<double>().ToArray();
                if(prices.Length<2)Text(body,"Too few weeks yet. The chart fills in as the game runs.",13);
                else
                {
                    var chart=new VisualElement();
                    chart.style.height=93;
                    chart.style.backgroundColor=(Color)new Color32(22,32,38,255);
                    body.Add(chart);
                    double bottom=prices.Min(), top=prices.Max();
                    chart.tooltip=$"Low £{bottom:N2}   ·   High £{top:N2}   ·   {prices.Length} weeks";
                    chart.generateVisualContent+=ctx=>{
                        var pen=ctx.painter2D;
                        pen.lineWidth=2;
                        pen.strokeColor=new Color32(225,196,120,255);
                        pen.BeginPath();
                        for(int j=0;j<prices.Length;j++) {
                            var point=new Vector2(4+(chart.contentRect.width-8)*j/(prices.Length-1),top==bottom ? 46 : 85-76*(float)((prices[j]-bottom)/(top-bottom)));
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
                var state=t["states"][sid];
                var book=view["books"][sid];
                var here=sites.Where(x=>(string)x["state"]==sid).ToList();
                var repeated=states.GroupBy(State).Where(g=>g.Count()>1).Select(g=>g.Key).ToHashSet();
                Plate(sid==cap?"ui-ic-crown":"ui-nav-state","State in "+country,
                    states.Select(s=>State(s)+(repeated.Contains(State(s))?" · "+s:"")).ToList(),index,
                    i=>Navigate("state",states[i]),()=>Pin("state",sid,State(sid)));
                Tabs(new[]{"Overview","Buildings","Population","Local Prices","Information"},(int?)view["initialTab"]??0,(body,tab)=>{
                    if(tab==0)
                    {
                        body.style.paddingTop=10;
                        var a=Strip(body);
                        Metric(a,"ui-ic-gdp","GDP /yr","£"+Qty((double)book["output"]),"output:"+sid);
                        Metric(a,"ui-ic-people","Population",Qty((double)view["population"][index]*1000),"pop:"+sid);
                        Metric(a,"ui-ic-level","Standard of living",((double?)book["living"])?.ToString("N1")??"—","needs:"+sid);
                        var b=Strip(body);
                        double? crowd=(double?)book["crowd"];
                        Metric(b,"pool","Peasants vs plot places",crowd.HasValue?Math.Round(100*crowd.Value)+"%":"—",fraction:crowd);
                        Metric(b,"ui-ic-rail","Infrastructure used",(double)book["transport"]>0 ? ((double)book["used"]/(double)book["transport"]).ToString("P0") : "—");
                        Metric(b,"ui-ic-coin","Taxes /wk",book["taxes"]==null?"—":"£"+Qty((double)book["taxes"]));
                        Text(body,"GDP per week",14,true);
                        Trend(body,book["history"]);
                        var peopleRows=book["professions"].OrderByDescending(x=>(double)x["heads"]).ToList();
                        double total=(double)book["heads"];
                        if(total>0 && peopleRows.Count>0) {
                            var section=new VisualElement();
                            Small(body,"Population by profession   "+Qty(total*1000),()=>{
                                section.style.display=section.resolvedStyle.display==DisplayStyle.None ? DisplayStyle.Flex : DisplayStyle.None;
                            });
                            body.Add(section);
                            var tree=Strip(section);
                            tree.style.width=190;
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
                                var entry=Strip(section);
                                entry.style.backgroundColor=Color.clear;
                                entry.style.marginBottom=0;
                                var swatch=new VisualElement();
                                swatch.style.width=swatch.style.height=10;
                                swatch.style.backgroundColor=(Color)colors[i];
                                entry.Add(swatch);
                                if(i<5) Art(entry,"pf-"+job["id"],15,15);
                                Cell(entry,title);
                                Cell(entry,(heads/total).ToString("P1"),62,true);
                                Cell(entry,Qty(heads*1000),71);
                            }
                        }
                        Text(body,"Supply orders",17,true);
                        var choice=new DropdownField(goods.Select(Good).ToList(),0);
                        body.Add(choice);
                        string Pick()=>Id(goods[choice.index]);
                        void Override(string kind)=>Submit("override",new {kind,state=sid,good=Pick(),weeks=26},choice.value+" · "+kind.Replace('_',' '));
                        var orders=Strip(body);
                        Small(orders,"Guarantee here · 26 weeks",()=>Override("guarantee")).style.flexGrow=1;
                        Small(orders,"Ban exports · 26 weeks",()=>Override("export_ban")).style.flexGrow=1;
                        var store=Strip(body);
                        Text(store,"Units /wk ",13);
                        var qty=new DoubleField();
                        qty.style.width=86;
                        store.Add(qty);
                        Small(store,"Set store order",()=>{
                            double q=qty.value;
                            if(!(q>=0)||double.IsInfinity(q)){feedbackLine.text="Enter a finite, non-negative quantity.";return;}
                            Submit("set_store_order",new {state=sid,good=Pick(),qtyWeek=q},choice.value+" · "+q+" per week");
                        }).style.flexGrow=1;
                        Text(body,"Set zero to cancel the order.",13);
                        orders.SetEnabled(!session.Ended);
                        store.SetEnabled(!session.Ended);
                        Small(body,"Construction",()=>Open("construction"));
                    }
                    else if(tab==1)
                    {
                        Banner(body,"bn-factory");
                        var actions=Strip(body);
                        Small(actions,"Build",()=>Open("construction"));
                        Small(actions,"Building Registry",()=>Navigate("registry"));
                        Small(actions,"Local buildings",()=>Open("buildings",sid));
                        if(here.Count==0) Text(body,"No sites in this state.");
                        foreach(var site in here.OrderByDescending(x=>(double?)x["capacity"]??0))
                        {
                            string type=(string)site["type"];
                            var line=Strip(body);
                            Art(line,"bi-"+type,38,38);
                            Small(line,Name("buildings",type),()=>Open("buildings",sid)).style.flexGrow=1;
                            Cell(line,$"Lv {site["capacity"]}",54,true);
                            Cell(line,(bool)site["closed"]?"Closed":(bool)site["short"]?"Input shortage":$"Staff {(double?)site["staffFill"]:P0}",95);
                        }
                    }
                    else if(tab==2)
                    {
                        Banner(body,"bn-workers");
                        var row=Strip(body);
                        Metric(row,"ui-population","Population",Qty((double)view["population"][index]*1000));
                        Metric(row,"ui-nav-workforce","Unemployed",Qty((double)book["jobless"]*1000),"jobless:"+sid);
                        Metric(row,"ui-food","Food needs met",((double)book["fed"]).ToString("P0"));
                        foreach(var job in book["professions"].OrderByDescending(x=>(double)x["heads"]))
                        {
                            var line=Strip(body);
                            Art(line,"pf-"+job["id"],32,32);
                            Cell(line,(string)job["name"]);
                            Cell(line,Qty((double)job["heads"]*1000),69,true);
                            Cell(line,$"Living {(double)job["living"]:N1}",82);
                            Cell(line,$"Fed {(double)job["food"]:P0}",77);
                        }
                        Small(body,"Workforce",()=>Open("workforce"));
                    }
                    else if(tab==3) Prices(body,null,sid);
                    else
                    {
                        Banner(body,"bn-port");
                        foreach(string key in new[]{"terrain","coast","climate","arable","region"})
                            if(state[key] is JValue value && value.Value!=null) {
                                var line=Strip(body);
                                Cell(line,char.ToUpperInvariant(key[0])+key.Substring(1),0,true);
                                Cell(line,value.ToString().Replace('_',' '));
                            }
                        Small(body,country+" · Diplomacy",()=>Open("diplomacy"));
                    }
                });
                return;
            }
            var good=goods.FirstOrDefault(g=>Id(g)==selection)??goods[0];
            Plate("g-"+Id(good),"in the "+country+" Market",goods.Select(Good).ToList(),goods.IndexOf(good),
                i=>Navigate("good",Id(goods[i])),()=>Pin("good",Id(good),Good(good)));
            Tabs(new[]{"World Market","Market","Local Prices","Applications"},1,(body,tab)=>{
                var world=good["world"];
                double made=(double)world["made"], total=(double)world["total"];
                if(tab==2){Prices(body,good,null);return;}
                if(tab==3)
                {
                    Banner(body,"bn-factory");
                    foreach(string key in new[]{"outputs","inputs"})
                    {
                        Text(body,key=="outputs"?"Can be produced by":"Can be used by",17,true);
                        var methods=t.Rows("methods").Where(m=>m[key] is JArray list && list.Any(o=>(string)o["good"]==Id(good) && (double?)o["qty"]>0))
                            .GroupBy(m=>(string)m["building"]).ToList();
                        if(methods.Count==0)Text(body,"No matching production methods.",13);
                        foreach(var group in methods)
                        {
                            var row=Strip(body);
                            Art(row,"bi-"+group.Key,38,38);
                            Cell(row,Name("buildings",group.Key),0,true);
                            Small(row,"Buildings",()=>Open("buildings"));
                            Text(body,string.Join(" · ",group.Select(m=>(string)m["name"]??(string)m["id"])),13);
                        }
                    }
                    var needs=good["needs"].Values<string>().ToList();
                    if(needs.Count>0)Text(body,"Household needs   ·   "+string.Join(", ",needs),14,true);
                    return;
                }
                if(tab==0)Banner(body,"bn-port");
                var hero=Strip(body);
                Art(hero,"g-"+Id(good),72,72);
                var card=new VisualElement();
                card.style.flexGrow=1;
                card.style.flexBasis=0;
                hero.Add(card);
                Text(card,tab==0?"World production":country+" Market",17,true);
                Text(card,tab==0?$"{Qty(made)} of {Qty(total)} units":$"£{(double)good["price"]:N2}   ·   {Vs(good):+0.0%;-0.0%;0%} vs base",17);
                Text(card,made>0 && total>0 ? $"Rank {world["rank"]} of {world["producers"]}   ·   {made/total:P1} of production" : "No domestic production",13);
                var figures=tab==0 ? world : good;
                var info=Strip(body);
                double demand=(double)figures["demand"], supply=(double)figures["supply"];
                Metric(info,"ui-nav-building","Sell orders",Qty(supply));
                Metric(info,"ui-nav-market","Buy orders",Qty(demand));
                Metric(info,"ui-nav-trade","Balance",Qty(supply-demand));
                if(tab==0)
                {
                    Small(body,"Trade partners",()=>Open("trade"));
                    Small(body,"Overseas markets",()=>Navigate("overseas"));
                    return;
                }
                Text(body,"Tariffs and subventions",16,true);
                var tariff=Strip(body);
                var dir=new DropdownField(new List<string>{"Import","Export"},0);
                var level=new DropdownField(new List<string>{"Subvention 3","Subvention 2","Subvention 1","None","Tariff 1","Tariff 2","Tariff 3"},3);
                dir.style.width=103;
                level.style.flexGrow=1;
                tariff.Add(dir);tariff.Add(level);
                Small(tariff,"Submit order",()=>Submit("setTariffLevel",new {good=Id(good),dir=dir.index==0?"import":"export",level=level.index-3},Good(good)+" · "+dir.value+" · "+level.value));
                tariff.SetEnabled(!session.Ended);
                Text(body,"Subventions draw on the treasury. Tariffs raise border costs. Trade law and cooldowns apply.",13);
                Text(body,"Market Price   ·   "+State(cap),16,true);
                Trend(body,good["history"]);
                var links=Strip(body);
                Small(links,"Explain price",()=>Navigate("drawer","price:"+cap+":"+Id(good)));
                Small(links,"Trade",()=>Open("trade"));
                Small(links,"Market movers",()=>Navigate("olmarket"));
                Small(body,"Pinned goods",()=>Navigate("olgoods"));
            });
        }
    }
}
