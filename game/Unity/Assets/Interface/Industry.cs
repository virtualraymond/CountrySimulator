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
            var nav = Row(panel);
            Control(nav, "Back to desk", Desk);
            Control(nav, "Markets", () => Open("markets"));
            Control(nav, "Trade", () => Open("trade"));
            Control(nav, "Construction", () => Open("construction"));
            var t = setup.Tables;
            var states = view["states"].Values<string>().ToList();
            string Name(string table,string id) => (string)t.Find(table,id)?["name"] ?? id;
            string State(string id) => Name("states",id);
            var selection = (string)view["selection"];
            if (states.Count == 0) { Text(panel, "No states under your control."); return; }
            var feedbackLine = Text(panel, "", 16, true);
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
                Text(panel, "Building Registry", 28, true);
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
                Control(row,Good(item),()=>Navigate("good",Id(item)));
                Text(row,Quote(item),16);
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

            void Local(VisualElement root,JObject item,string sid,bool byState)
            {
                var x = item["local"][sid];
                var row = Row(root);
                Control(row,byState ? State(sid) : Good(item),()=>Navigate(byState ? "state" : "good",byState ? sid : Id(item)));
                Text(row,Quote(x),16);
                Control(row,"Why?",()=>Navigate("drawer","price:"+sid+":"+Id(item)));
                double demand = (double)x["demand"], stock = (double)x["stock"];
                double weeks = demand > 1e-9 ? Math.Max(0,stock)/demand : double.PositiveInfinity;
                string cover = double.IsInfinity(weeks) ? "No orders" : $"{(weeks<1 ? "Critical · " : weeks<3 ? "Low · " : "")}{weeks:N1} weeks of cover";
                var line = Text(root,$"{cover}   ·   Shelf {x["shelf"]:N1}   ·   Inputs {x["inputs"]:N1}   ·   Stores {x["store"]:N1}   ·   Spoiled {x["spoiled"]:N1}",15);
                if (weeks<3) line.style.color = (Color)(weeks<1 ? new Color32(255,139,123,255) : new Color32(245,192,101,255));
            }
            if (route == "state")
            {
                int index = states.IndexOf(selection);
                if (index<0) index = states.IndexOf(cap);
                string sid = states[index];
                Text(panel,State(sid),28,true);
                var choose = new DropdownField(states.Select(id=>State(id)+" · "+id).ToList(),index);
                choose.RegisterValueChangedCallback(_=>Navigate("state",states[choose.index]));
                panel.Add(choose);
                Text(panel,$"Population {(double)view["population"][index]*1000:N0}   ·   {sites.Count(b=>(string)b["state"]==sid)} sites   ·   {t["states"][sid]["terrain"]}");
                var links = Row(panel);
                Control(links,"Local buildings",()=>Open("buildings",sid));
                Control(links,"Local markets",()=>Open("markets",sid));
                Control(links,"Population",()=>Open("population"));
                Control(links,"Pin state",()=>Pin("state",sid,State(sid)));
                Text(panel,"Supply orders",21,true);
                var orders = Row(panel);
                var choice = new DropdownField(goods.Select(Good).ToList(),0);
                choice.style.width = 195;
                orders.Add(choice);
                string Pick() => Id(goods[choice.index]);
                void Override(string kind) => Submit("override",new {kind,state=sid,good=Pick(),weeks=26},choice.value+" · "+kind.Replace('_',' '));
                Control(orders,"Guarantee here · 26 weeks",()=>Override("guarantee"));
                Control(orders,"Ban exports · 26 weeks",()=>Override("export_ban"));
                var store = Row(panel);
                Text(store,"Units per week   ");
                var qty = new DoubleField();
                qty.style.width = 126;
                store.Add(qty);
                Control(store,"Set store order",()=>{
                    double q=qty.value;
                    if (!(q>=0) || double.IsInfinity(q)) { feedbackLine.text="Enter a finite, non-negative quantity."; return; }
                    Submit("set_store_order",new {state=sid,good=Pick(),qtyWeek=q},choice.value+" · "+q+" per week");
                });
                Text(store,"Zero cancels the order.",15);
                orders.SetEnabled(!session.Ended);
                store.SetEnabled(!session.Ended);
                Text(panel,"Local prices",21,true);
                IndustryList(panel,goods,Good,(root,item)=>Local(root,item,sid,false),
                    ("Dearest",x=>Vs(x["local"][sid])),("Lowest fill",x=>-(double)x["local"][sid]["fill"]));
                return;
            }

            var good = goods.FirstOrDefault(g=>Id(g)==selection) ?? goods[0];
            Text(panel,Good(good),28,true);
            var picker = new DropdownField(goods.Select(Good).ToList(),goods.IndexOf(good));
            picker.RegisterValueChangedCallback(_=>Navigate("good",Id(goods[picker.index])));
            panel.Add(picker);
            Text(panel,"Capital price · "+State(cap)+"   "+Quote(good));
            var world = good["world"];
            double total = (double)world["total"], made = (double)world["made"];
            string standing = made>0 && total>0 ? $"Rank {world["rank"]} of {world["producers"]}   ·   {made/total:P1} of production" : "No domestic production recorded";
            Text(panel,"World market   ·   "+standing,18,true);
            Text(panel,$"Produced {made:N1} of {total:N1} units   ·   World supply {(double)world["supply"]:N1}   ·   Orders {(double)world["demand"]:N1}",16);
            var needs = good["needs"].Values<string>().ToList();
            if (needs.Count > 0) Text(panel,"Household needs   ·   "+string.Join(", ",needs),15);
            var buttons = Row(panel);
            Control(buttons,"Pin good",()=>Pin("good",Id(good),Good(good)));
            Control(buttons,"Pinned goods",()=>Navigate("olgoods"));
            Control(buttons,"Market movers",()=>Navigate("olmarket"));
            Text(panel,"National trade order",21,true);
            var tariff = Row(panel);
            var dir = new DropdownField(new List<string>{"Import","Export"},0);
            var level = new DropdownField(new List<string>{"Subvention 3","Subvention 2","Subvention 1","None","Tariff 1","Tariff 2","Tariff 3"},3);
            tariff.Add(dir); tariff.Add(level);
            Control(tariff,"Submit order",()=>Submit("setTariffLevel",new {good=Id(good),dir=dir.index==0?"import":"export",level=level.index-3},Good(good)+" · "+dir.value+" · "+level.value));
            tariff.SetEnabled(!session.Ended);
            Text(panel,"Subventions draw on the treasury. Tariffs raise border costs. Trade law and cooldowns apply.",15);
            Text(panel,"Local prices and stocks",21,true);
            var local = ((JObject)good["local"]).Properties().Select(p=>new JObject {["id"]=p.Name});
            IndustryList(panel,local,x=>State(Id(x)),(root,x)=>Local(root,good,Id(x),true),
                ("Dearest",x=>Vs(good["local"][Id(x)])),("Lowest fill",x=>-(double)good["local"][Id(x)]["fill"]));
        }
    }
}
