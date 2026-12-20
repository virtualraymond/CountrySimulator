using System;
using System.Collections.Generic;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        internal static Texture MethodPainting(string id)=>Painting("pm-"+id);

        internal VisualElement SitePanel(ScrollView page,JObject b,string title,string sid,string state,Action<string,object> send)
        {
            string id=(string)b["id"],type=(string)b["type"];
            var t=setup.Tables;
            var record=session.Inspect("ui/site|"+id)["record"] as JObject;
            if(record==null)
            {
                Text(page,"This building is no longer available.");
                Control(page,"Back to buildings",()=>Open("buildings"));
                return page;
            }
            string Name(string table,string key)=>(string)t.Find(table,key)?["name"]??key;
            string Compact(double n)=>Math.Abs(n)>=1e6?$"{n/1e6:0.##}m":Math.Abs(n)>=1000?$"{n/1000:0.##}k":n.ToString("N1");
            VisualElement Strip(VisualElement root)
            {
                var row=Row(root);
                row.style.flexWrap=Wrap.NoWrap;
                row.style.marginBottom=3;
                row.style.backgroundColor=(Color)new Color32(31,43,48,225);
                return row;
            }
            Label Caption(VisualElement root,string text,bool gold=false)
            {
                var field=Text(root,text,13,gold);
                field.style.marginTop=field.style.marginBottom=3;
                if(root.style.flexDirection.value==FlexDirection.Row){field.style.flexGrow=1;field.style.flexBasis=0;}
                field.style.minWidth=0;
                return field;
            }
            Button Link(VisualElement root,string label,Action next)
            {
                var button=Control(root,label,next);
                Enamel(button);
                button.style.minWidth=0;button.style.flexGrow=1;button.style.flexBasis=0;
                button.style.fontSize=12;
                button.style.height=32;
                button.style.paddingLeft=button.style.paddingRight=2;
                button.style.marginLeft=button.style.marginRight=1;
                button.style.whiteSpace=WhiteSpace.Normal;
                return button;
            }
            var hero=Strip(page);
            var picture=Art(hero,BuildingPaintingKey(type),79,79);
            Edge(picture,Brass,1,4);
            var facts=new VisualElement();
            facts.style.flexGrow=1;facts.style.flexBasis=0;hero.Add(facts);
            Text(facts,title,18,true);
            Link(facts,"Building in "+state,()=>Navigate("state",sid,1));
            Seal(hero,"ui-ic-pin","Pin building",28,()=>Pin("site",id,title+" · "+state));
            BuildSeal(hero,type,sid,"Add a level in "+state,28);
            var bar=Strip(page);
            var parts=new List<VisualElement>();
            void Select(int selected)
            {
                for(int k=0;k<parts.Count;k++)
                {
                    parts[k].style.display=k==selected?DisplayStyle.Flex:DisplayStyle.None;
                    bar[k].style.opacity=k==selected?1:.65f;
                }
            }
            foreach(var caption in new[]{"Information","Workforce","Modifiers","History"})
            {
                int index=parts.Count;
                Link(bar,caption,()=>Select(index));
                var pane=new VisualElement();
                page.Add(pane);parts.Add(pane);
            }
            var info=parts[0];
            var staff=parts[1];
            var modifiers=parts[2];
            var charts=parts[3];
            Select(0);
            var a=b["acct"];
            bool settled=session.Clock.Next.Week>0;
            double workers=record["workforce"].Sum(x=>(double?)x["employed"]??0);
            double need=record["workforce"].Sum(x=>(double?)x["need"]??0);
            double revenue=(double?)a?["revenue"]??0, inputs=(double?)a?["inputs"]??0, wages=(double?)a?["wages"]??0;
            var numbers=Strip(info);
            Caption(numbers,$"Size\n{b["levels"]} levels",true);
            Caption(numbers,settled && workers>0?$"Productivity\n£{52*(revenue-inputs)/workers:N1}":"Productivity\n—",true).tooltip="Value added each year per 1,000 workers";
            Caption(numbers,settled && workers>0?$"Annual wage\n£{52*wages/workers:N1}":"Annual wage\n—",true).tooltip="Annual pay per 1,000 workers";
            var stats=Strip(info);
            var labor=Link(stats,$"{Compact(workers*1000)} / {Compact(need*1000)} staff",()=>Select(1));
            labor.style.unityBackgroundImageTintColor=new Color(.55f,1,.93f);
            var cash=Link(stats,$"Cash £{(double?)b["cash"]:N1}",()=>Navigate("drawer","bprofit:"+id));
            cash.style.unityBackgroundImageTintColor=new Color(1,.72f,.38f);
            var methods=new VisualElement();
            var balance=Strip(info);
            Link(balance,settled?$"Weekly balance £{(double?)a?["profit"]:N2}":"Weekly balance · awaiting first settlement",()=>Navigate("drawer","bprofit:"+id));
            if(settled)Caption(info,$"Revenue £{revenue:N2} · Inputs £{inputs:N2} · Wages £{wages:N2}");
            if(settled && record["process"] is JObject process)
            {
                var flow=Strip(info);
                flow.style.alignItems=Align.FlexStart;
                foreach(string side in new[]{"inputs","outputs"})
                {
                    var column=new VisualElement();
                    column.style.flexBasis=0;
                    column.style.flexGrow=1;
                    column.style.minWidth=0;
                    flow.Add(column);
                    Caption(column,side=="inputs"?"Inputs per week":"Outputs per week",true);
                    foreach(var item in process[side])
                    {
                        var row=Strip(column);
                        string key=(string)item["good"];
                        Art(row,"g-"+key,21,21);
                        if(t.Find("goods",key)!=null)
                            Link(row,Name("goods",key),()=>Navigate("good",key)).tooltip=$"Local price £{(double?)item["price"]:N2}";
                        else Caption(row,Name("services",key));
                        Caption(row,$"{(double?)item["qty"]:N1}\n£{(double?)item["value"]:N1}");
                    }
                }
                Link(Strip(info),$"Throughput {(double?)process["throughput"]:P1} · Explain output",()=>Navigate("drawer","buse:"+id));
            }
            if(record["admin"] is JObject admin)
                Link(Strip(info),$"{(double?)admin["points"]:N1} bureaucracy · Institutions",()=>Open("laws","institutions"));
            if(record["trade"] is JObject trade)
            {
                Text(info,"Trade centre",16,true);
                Caption(info,$"{(double?)trade["units"]:N1} units each week · {(double?)trade["per"]:N1} per level · {(double?)trade["need"]:N1} levels needed");
                foreach(var good in trade["goods"].Take(15))
                {
                    var row=Strip(info);
                    string key=(string)good["good"];
                    Link(row,Name("goods",key),()=>Navigate("good",key));
                    Caption(row,$"In {(double?)good["in"]:N1} · Out {(double?)good["out"]:N1}");
                    Caption(row,$"£{(double?)good["value"]:N2}");
                }
                foreach(var partner in trade["partners"].Take(10))
                {
                    var row=Strip(info);
                    if((string)partner["state"] is string other)Link(row,(string)partner["name"],()=>Navigate("state",other));
                    else Caption(row,(string)partner["name"]);
                    Caption(row,$"From {(double?)partner["in"]:N1} · To {(double?)partner["out"]:N1}");
                }
                Link(Strip(info),"Open trade",()=>Open("trade"));
            }
            Caption(modifiers,$"Run rate {(double?)b["run"]:P1} · Inputs {(double?)b["inFactor"]:P1} · Staffing {(double?)b["staffFill"]:P1}");
            foreach(var (label,key) in new[]{("Output and input limits","buse:"),("Hiring, pay and staffing","bstaff:"),("Revenue, costs and balance","bprofit:")})
                Link(Strip(modifiers),label,()=>Navigate("drawer",key+id));
            Text(info,"Stockpile",16,true);
            if(record["stockView"] is JObject stock)
            {
                foreach(var side in new[]{"inputs","outputs"})
                {
                    if(!stock[side].HasValues)continue;
                    Caption(info,side=="inputs"?"Inputs":"Outputs",true);
                    foreach(var item in stock[side])
                    {
                        var entry=Strip(info);
                        string key=(string)item["good"];
                        Art(entry,"g-"+key,23,23);
                        if(t.Find("goods",key)!=null)Link(entry,Name("goods",key),()=>Navigate("good",key));
                        else Caption(entry,Name("services",key));
                        Caption(entry,(bool?)item["service"]==true?$"Fill {(double?)item["fill"]:P0}":
                            $"{(double?)item[side=="inputs"?"stock":"held"]:N1} held");
                        Caption(entry,(double?)item["weeks"] is double weeks?$"{weeks:N1} weeks":"—");
                    }
                }
            }
            info.Add(methods);
            foreach(var vacancy in record["staffShort"])
            {
                string job=Name("professions",(string)vacancy["prof"]);
                Caption(info,$"{job} · {Compact((double)vacancy["short"]*1000)} vacancies · {Compact((double)vacancy["joblessHere"]*1000)} jobless here");
                if(vacancy["nearest"] is JObject nearby)
                {
                    string next=(string)nearby["state"];
                    Link(Strip(info),Name("states",next)+" · "+Compact((double)nearby["jobless"]*1000)+" jobless",()=>Navigate("state",next,2));
                }
            }
            Text(info,"Ownership",16,true);
            foreach(var share in record["shares"])
            {
                int owner=(int?)share["nation"]??-1;
                string country=owner>=0?(string)t["nations"][owner]["name"]:"";
                Caption(Strip(info),$"{country} {share["kind"]} · {share["lv"]} levels · {(double?)share["pct"]:P1} · £{(double?)share["div"]:N2} dividends");
            }
            foreach(var loan in record["loans"])
                Caption(info,$"{loan["kind"]} loan £{(double?)loan["principal"]:N2} · Arrears £{(double?)loan["arrears"]:N2}");
            var actions=Row(info);
            actions.style.marginBottom=2;
            var nudges=record["nudges"];
            if((bool?)nudges?["subsidy"]?["eligible"]==true)
            {
                bool on=(bool)nudges["subsidy"]["on"];
                var subsidy=Link(actions,on?"Stop subsidy":"Subsidise",()=>send("nudge",new {kind="subsidy",building=id,on=!on,buildingName=title}));
                subsidy.tooltip=$"The treasury covers weekly losses. Paid £{(double?)nudges["subsidy"]["paid"]:N2} last week.";
            }
            if((bool?)nudges?["private"]==true)
            {
                if(nudges["guarantee"] is JObject guarantee)
                    Link(actions,"Stop guarantee",()=>send("nudge",new {cancel=(int)guarantee["id"],buildingName=title}));
                else Link(actions,$"Guarantee {(double?)nudges["guaranteeReturn"]:P0} return",()=>send("nudge",new {kind="guarantee",building=id,buildingName=title}))
                    .tooltip=$"Treasury tops up the owners’ return for {nudges["guaranteeYears"]} years.";
            }
            if(b["sale"] is JObject sale)
            {
                bool listed=(bool)sale["on"];
                var saleButton=Link(actions,listed?"Withdraw from sale":"Privatise",()=>send("nudge",new {kind="privatize",building=id,on=!listed,buildingName=title}));
                saleButton.SetEnabled(!(bool)sale["blocked"]&&!(bool)sale["forced"]);
                saleButton.tooltip=(bool)sale["forced"]?"Required by law":(string)sale["wait"]??"Offer state levels for sale";
            }
            if(b["bankHeld"]?.Type==JTokenType.Boolean && (bool)b["bankHeld"])Link(Strip(info),"Buy from the bank",()=>send("buy_held",new {building=id,buildingName=title}));
            if(b["nat"] is JObject offer && (int?)offer["levels"]>0)
            {
                int maximum=(int)offer["levels"];
                string block=(string)offer["code"];
                if(block!=null)Caption(info,"Nationalisation unavailable · "+block.Replace('_',' '));
                else
                {
                    var quote=Caption(info,$"{maximum} private levels · £{(double?)offer["perLevel"]:N2} for one · £{(double?)offer["total"]:N2} for all");
                    quote.tooltip=string.Join("\n",offer["lines"].Select(x=>(string)x["label"]+" · "+((string)x["fmt"]=="pct"?$"{(double?)x["value"]:P1}":$"{(double?)x["value"]:N2}")));
                    var buy=Strip(info);
                    var levels=new IntegerField{value=maximum};
                    levels.style.width=66;
                    buy.Add(levels);
                    void Nationalize(bool paid)
                    {
                        levels.value=Mathf.Clamp(levels.value,1,maximum);
                        send("nationalize",new {building=id,levels=levels.value,paid,buildingName=title});
                    }
                    Link(buy,"Nationalise",()=>Nationalize(true));
                    if((bool?)offer["unpaid"]==true)
                        Link(buy,"Without compensation",()=>Nationalize(false)).tooltip="Triple the radicalism and diplomatic penalties.";
                }
            }
            Link(Strip(info),"Back to buildings",()=>Open("buildings"));
            var head=Strip(staff);
            var jobs=new VisualElement();staff.Add(jobs);
            void Employment(string key)
            {
                jobs.Clear();
                var records=record["workforce"].OfType<JObject>();
                foreach(var job in key=="name"?records.OrderBy(x=>(string)x["name"]):records.OrderByDescending(x=>(double?)x[key]))
                {
                    var line=Strip(jobs);
                    Art(line,"pf-"+job["prof"],24,24);
                    Caption(line,(string)job["name"],true);
                    Caption(line,$"£{(double?)job["wage"]:N2}");
                    Caption(line,Compact((double)job["employed"]*1000)+" / "+Compact((double)job["need"]*1000));
                    Caption(line,$"{(double?)job["sol"]:N1}");
                }
                if(!records.Any())Caption(jobs,"No hired staff.");
            }
            foreach(var (label,key) in new[]{("Profession","name"),("Wage /wk","wage"),("Staff / need","employed"),("Living","sol")})
                Link(head,label,()=>Employment(key));
            Employment("name");
            Link(Strip(staff),"Workforce",()=>Open("workforce"));
            Link(Strip(staff),"Explain hiring",()=>Navigate("drawer","bstaff:"+id));
            foreach(var (label,key) in new[]{("Weekly profit","profit"),("Output","made"),("Workers","staff")})
            {
                var values=record["history"].Select(x=>(double)x[key]*(key=="staff"?1000:1)).ToArray();
                if(values.Length==0)continue;
                Caption(charts,label+" · "+(key=="profit"?"£":"")+Compact(values.Last()),true);
                if(values.Length==1){Caption(charts,"One weekly report available.");continue;}
                var plot=new VisualElement{pickingMode=PickingMode.Ignore};
                plot.style.height=86;
                plot.style.backgroundColor=(Color)new Color32(21,32,35,255);
                charts.Add(plot);
                plot.generateVisualContent+=context=>{
                    var pen=context.painter2D;
                    pen.lineWidth=2;pen.strokeColor=Brass;
                    double low=Math.Min(0,values.Min()),span=Math.Max(.01,values.Max()-low);
                    pen.BeginPath();
                    for(int j=0;j<values.Length;j++)
                    {
                        var point=new Vector2(4+(plot.contentRect.width-8)*j/(values.Length-1),81-(float)((values[j]-low)*76/span));
                        if(j==0)pen.MoveTo(point);else pen.LineTo(point);
                    }
                    pen.Stroke();
                };
            }
            if(record["levels"] is JObject authority)
                methods.userData=authority;
            return methods;
        }
    }

    public static class BuildingScreen
    {
        static readonly Color Cream = new Color32(236, 227, 202, 255);
        static readonly Color Gold = new Color32(229, 190, 121, 255);
        static readonly Color Ink = new Color32(22, 35, 46, 255);

        public static void Show(VisualElement root, GameTables tables, JObject view, Action<JObject> issue, Action back, CampaignScreen desktop=null)
        {
            root.Clear();
            var page = root as ScrollView;
            if (page == null)
            {
                page = new ScrollView();
                page.style.flexGrow = 1;
                root.Add(page);
            }
            page.style.backgroundColor = Ink;
            page.style.width = Length.Percent(100);
            page.style.maxWidth = 1050;
            page.style.alignSelf = Align.Center;
            page.style.minHeight = 0;
            page.style.paddingLeft = page.style.paddingRight = desktop==null?14:4;
            page.style.paddingTop = 12;
            var recipes = new Recipes(tables);
            var services = tables.Has("services") ? tables.Rows("services").ToArray()
                : tables.Rows("goods").Where((_, i) => MarketOrder.ServiceSlot(tables, i)).ToArray();
            var nation = (string)view["nation"];
            var states = new HashSet<string>(view["states"].Values<string>());
            var retooling = new HashSet<string>(view["retooling"]?.Values<string>() ?? Enumerable.Empty<string>());
            var buildings = view["buildings"].OfType<JObject>().ToArray();
            string search = (string)tables.Find("states", (string)view["selectedState"])?["name"] ?? "";
            int offset = 0;
            const int count = 12;

            JObject State(JObject b) => tables["states"][(int)b["state"]];
            string Name(JObject b) => Caption(tables.Find("buildings", (string)b["type"])) ?? (string)b["type"];
            string Summary(JObject b)
            {
                double cap = Math.Max(0, Number(b, "capacity"));
                double idle = Flag(b, "mothballed") ? cap : Math.Min(cap, Math.Max(0, Number(b, "moth")));
                string status = Flag(b, "closed") ? "Closed" : $"{cap - idle:0.##} open · {idle:0.##} idle";
                if (Flag(b, "short")) status += " · Short of inputs";
                return status;
            }

            void List()
            {
                page.Clear();
                page.scrollOffset = Vector2.zero;
                Button(page, "Back", back);
                Text(page, "Buildings", 30, true);
                Text(page, "Filter by building, state or production method");
                var filter = new TextField { value = search };
                filter.style.fontSize = 17;
                filter.style.color = Ink;
                page.Add(filter);
                var list = new VisualElement();
                page.Add(list);
                var items = buildings.Select(b => new {
                    building = b, name = Name(b), state = Caption(State(b)),
                    method = Caption(tables.Find("methods", ((string)b["method"] ?? "").Split('+')[0]))
                }).OrderBy(x => x.name, StringComparer.Ordinal).ThenBy(x => x.state, StringComparer.Ordinal).ToArray();

                void DrawRows()
                {
                    list.Clear();
                    var visible = items.Where(x => $"{x.name} {x.state} {x.method} {x.building["method"]}"
                        .IndexOf(search.Trim(), StringComparison.OrdinalIgnoreCase) >= 0).ToArray();
                    if (visible.Length == 0) { Text(list, "No matching buildings."); return; }
                    offset = Math.Min(offset, (visible.Length - 1) / count * count);
                    var paging = Row(list);
                    Button(paging, "Previous", () => { offset -= count; DrawRows(); }).SetEnabled(offset > 0);
                    Text(paging, $"{offset + 1}–{Math.Min(offset + count, visible.Length)} of {visible.Length}", 16, true);
                    Button(paging, "Next", () => { offset += count; DrawRows(); }).SetEnabled(offset + count < visible.Length);
                    foreach (var item in visible.Skip(offset).Take(count))
                    {
                        var line = Row(list);
                        var open = Button(line, item.name + " · " + item.state, () => Details(item.building));
                        open.style.flexBasis = 340;
                        open.style.flexGrow = 1;
                        var summary = Text(line, Summary(item.building), 16);
                        summary.style.flexBasis = 275;
                        summary.style.flexGrow = 1;
                        summary.style.marginLeft = 10;
                    }
                }
                filter.RegisterValueChangedCallback(e => { search = e.newValue; offset = 0; DrawRows(); });
                DrawRows();
            }

            void Details(JObject b)
            {
                page.Clear();
                page.scrollOffset = Vector2.zero;
                string id = (string)b["id"], type = (string)b["type"];
                var state = State(b);
                var definition = tables.Find("buildings", type);
                var recipe = recipes.ForBuilding(b);
                bool own = states.Contains((string)state["id"]) && !Flag(b, "plot");
                if(desktop==null)
                {
                    Button(page, "Back to buildings", List);
                    Text(page, Name(b) + " · " + Caption(state), 22, true);
                    Text(page, Summary(b));
                }
                var feedback = Text(page, "", 16, true);
                void Send(string kind, object args)
                {
                    feedback.text = "Order submitted. Check the next settlement for results.";
                    page.scrollOffset = Vector2.zero;
                    try{issue(JObject.FromObject(new { kind, nation, args }));}
                    catch(Exception error){feedback.text="Order failed. "+error.Message;}
                }

                var sheet=desktop?.SitePanel(page,b,Name(b),(string)state["id"],Caption(state),Send)??page;
                if(desktop!=null)Text(sheet,Summary(b),14,true);
                string reason = !own ? "The government cannot manage this building." :
                    Flag(b, "closed") ? "This building is closed." :
                    type == "school" || type == "trade_centre" ? "Capacity follows education or trade demand." :
                    !Flag(definition, "public") && (int?)b["ownerType"] != 4 && (int?)view["econ"] != 3 ?
                        "Private owners decide when to idle or reopen levels." : null;
                if(sheet.userData is JObject authority && own && !Flag(b,"closed"))
                    reason=(bool)authority["canChange"]?null:(bool)authority["fixed"]?"Capacity follows demand.":"Private owners decide when to idle or reopen levels.";
                if (reason != null) Text(sheet, reason);
                else
                {
                    double cap = Math.Max(0, Number(b, "capacity"));
                    double idle = Flag(b, "mothballed") ? cap : Math.Min(cap, Math.Max(0, Number(b, "moth")));
                    var orders = Row(sheet);
                    Button(orders, "Idle one level", () => Send("set_idle", new { building = id, op = "idle", buildingName = Name(b) })).SetEnabled(cap > idle);
                    Button(orders, "Reopen one level", () => Send("set_idle", new { building = id, op = "open", buildingName = Name(b) })).SetEnabled(idle > 0);
                    Button(orders,"Downsize",()=>Send("downsize",new {building=id,buildingName=Name(b)}))
                        .SetEnabled(Number(b,"levels")>=2 && !Flag(b,"bankHeld"));
                    Text(sheet, "Levels you idle stay idle until you reopen them.", 13);
                }

                void ShowRecipe(VisualElement target, Recipe r)
                {
                    string Flow(Recipe.Flow f) => $"{Caption(f.IsService ? services[f.Index] : tables["goods"][f.Index])} × {f.PerCapacity:0.####}";
                    string Job(Recipe.Job j) => $"{(j.Profession < 0 ? "Workers" : Caption(tables["professions"][j.Profession]))} × {j.PerCapacity:0.####}";
                    Text(target, "Weekly amounts per unit of capacity at full production", 16, true);
                    if (r.Outputs.Length > 0) Text(target, "Output · " + string.Join(" · ", r.Outputs.Select(Flow)));
                    if (r.Inputs.Length + r.Running.Length > 0) Text(target, "Inputs · " + string.Join(" · ", r.Inputs.Concat(r.Running).Select(Flow)));
                    if (r.Staff.Length > 0) Text(target, "Staff · " + string.Join(" · ", r.Staff.Select(Job)));
                }

                Text(sheet, "Production methods", 22, true);
                var methods = tables.Rows("methods").Where(m => (string)m["building"] == type).ToArray();
                if (methods.Length == 0) { ShowRecipe(sheet, recipe); return; }
                var parts = recipe.Id.Split('+');
                var steps = tables.Rows("methodsteps").Where(m => (string)m["building"] == type &&
                    (string)m["group"] != "alias" && (string)m["group"] != "retired")
                    .GroupBy(m => (string)m["group"]).OrderBy(g => (int?)g.First()["groupOrder"] ?? int.MaxValue)
                    .Select(g => g.OrderBy(m => (int)m["step"]).ToArray());
                var groups = new[] { methods }.Concat(steps).ToArray();
                var selected = groups.Select(group => group.FirstOrDefault(m => parts.Contains((string)m["id"])) ?? group[0]).ToArray();
                Text(sheet, "Current · " + string.Join(" · ", selected.Select(Caption)));
                if (Flag(b, "playerMethod")) Text(sheet, "Owners will keep your chosen methods.", 15);
                var preview = new VisualElement();
                void Forecast(Recipe target)
                {
                    if (Flag(b, "plot") || !(view["methodInputs"]?[(string)b["state"]] is JObject local))
                    {
                        ShowRecipe(preview, target);
                        return;
                    }
                    double capacity = Number(b, "capacity");
                    double levels = Math.Max(1,(double?)b["levels"]??capacity);
                    bool active = recipe.Id == target.Id;
                    var result = MethodForecast.Compare(tables, local, capacity, recipe, target);
                    double delta = (result.Predicted - result.Current) / levels;
                    Text(preview, "At full capacity · per level each week", 18, true);
                    Text(preview, active ? $"Weekly balance £{result.Current / levels:N2}" :
                        $"Weekly balance £{result.Current / levels:N2} → £{result.Predicted / levels:N2}   ·   Change {delta:+£#,0.00;-£#,0.00;£0.00}", 19, true);
                    if (!active)
                    {
                        Text(preview, "The estimate adjusts local goods prices for the change in production and purchases. It assumes the building can hire everyone it needs.", 15);
                        if (result.Items.Any(x => x.Service))
                            Text(preview, "Current earnings include services. The switch estimate excludes service revenue and costs.", 15);
                    }
                    foreach (bool output in new[] { true, false })
                    {
                        var lines = new List<string>();
                        foreach (var x in result.Items)
                        {
                            double before = (output ? x.Made : x.Used) / levels;
                            double after = (output ? x.NextMade : x.NextUsed) / levels;
                            if (before <= 0 && after <= 0) continue;
                            string name = Caption(x.Service ? services[x.Index] : tables["goods"][x.Index]);
                            string price = x.Price.HasValue ? $" at £{x.Price:N2}" : "";
                            if (!active && x.Price.HasValue && x.NextPrice.HasValue && Math.Abs(x.NextPrice.Value - x.Price.Value) >= .005)
                                price += $" → £{x.NextPrice:N2}";
                            string quantity = active ? $"{before:N1}" : $"{before:N1} → {after:N1}";
                            lines.Add($"{name} {quantity}{price}");
                        }
                        if (lines.Count > 0) Text(preview, (output ? "Output · " : "Inputs · ") + string.Join("   ·   ", lines));
                    }
                    var jobs = new List<string>();
                    foreach (var j in result.Jobs)
                    {
                        if (!active && Math.Abs(j.after - j.before) <= .0005) continue;
                        string name = j.profession < 0 ? "Workers" : Caption(tables["professions"][j.profession]);
                        double people = (active ? j.after : j.after - j.before) * 1000 / levels;
                        jobs.Add(name + " " + people.ToString(active ? "N0" : "+#,0;-#,0;0"));
                    }
                    if (jobs.Count > 0) Text(preview, (active ? "Jobs · " : "Change in jobs · ") + string.Join("   ·   ", jobs));
                }

                void Preview(int picked = -1)
                {
                    preview.Clear();
                    string Locked(JObject option) => (string)view["methodLocks"]?[(string)option["id"]] ??
                        (Flag(option, "river") && !Flag(state, "river") ? "This production method needs a river." : null);
                    string problem = !own ? "You cannot change this building’s methods." :
                        Flag(b, "bankHeld") ? "The bank controls the building until it is sold." :
                        retooling.Contains(id) ? "Retooling is underway." : null;
                    var mix = MethodForecast.Resolve(groups, selected, picked, Locked, out string unavailable);
                    problem ??= unavailable;
                    string method = string.Join("+", mix.Select(x => (string)x["id"]));
                    var target = recipes.Find(method);
                    if (target == null) { Text(preview, "This combination is unavailable."); return; }
                    if (!mix.SequenceEqual(selected))
                        Text(preview, "Required combination · " + string.Join(" · ", mix.Select(Caption)), 17, true);
                    Forecast(target);
                    if (problem != null) { if (picked >= 0) Text(preview, "Locked · " + problem, 16, true); return; }
                    if (target.Id == recipe.Id) return;
                    Text(preview, "Switching is free. Owners will keep this choice until you change it.", 15);
                    Button(preview, "Apply production methods", () => Send("set_method", new {
                        building = id, method, methodName = string.Join(" · ", mix.Select(Caption)), buildingName = Name(b)
                    }));
                }

                for (int i = 0; i < groups.Length; i++)
                {
                    int pos = i;
                    var group = groups[i];
                    var line=Row(sheet);
                    line.style.flexWrap=Wrap.NoWrap;
                    var plate=CampaignScreen.Art(line,"pm-"+selected[pos]["id"],32,32);
                    Text(line,i==0?"Technique":(string)group[0]["groupName"]??(string)group[0]["group"],13,true).style.width=96;
                    var field = new DropdownField(group.Select(Caption).ToList(), Array.IndexOf(group, selected[i]));
                    field.style.color = Cream;
                    field.style.height = 32;
                    field.style.fontSize = 13;
                    field.style.flexGrow=1;field.style.flexBasis=0;field.style.minWidth=0;
                    field.SetEnabled(own && !Flag(b,"bankHeld") && !retooling.Contains(id));
                    field.RegisterValueChangedCallback(_ => {
                        selected[pos] = group[field.index];
                        plate.image=CampaignScreen.MethodPainting((string)selected[pos]["id"]);
                        Preview(pos);
                    });
                    line.Add(field);
                }
                if (!own || Flag(b, "bankHeld") || retooling.Contains(id))
                    Text(sheet, Flag(b, "bankHeld") ? "Under bank control until sold." : !own ? "Outside government control." : "Retooling is underway.");
                sheet.Add(preview);
                Preview();
            }
            var selectedBuilding = buildings.FirstOrDefault(x => (string)x["id"] == (string)view["selectedBuilding"]);
            if (selectedBuilding != null) Details(selectedBuilding);
            else List();
        }

        static string Caption(JObject row) => (string)row?["name"] ?? (string)row?["id"];
        static double Number(JObject row, string key) => (double?)row?[key] ?? 0;
        static bool Flag(JObject row, string key)
        {
            var value = row?[key];
            if (value == null || value.Type == JTokenType.Null) return false;
            if (value.Type == JTokenType.String) return !string.IsNullOrEmpty((string)value);
            return value.Type == JTokenType.Boolean ? (bool)value : value.Type != JTokenType.Integer || (int)value != 0;
        }

        static Label Text(VisualElement parent, string value, int size = 17, bool gold = false)
        {
            var label = new Label(value) { enableRichText = false };
            label.style.whiteSpace = WhiteSpace.Normal;
            label.style.fontSize = Math.Min(17,size>15?size-2:size);
            label.style.marginTop = 2;
            label.style.marginBottom = 2;
            label.style.color = gold ? Gold : Cream;
            parent.Add(label);
            return label;
        }

        static Button Button(VisualElement parent, string text, Action action)
        {
            var b = new Button(action) { text = text, enableRichText = false };
            CampaignScreen.Enamel(b);
            b.style.fontSize = 13;
            b.style.minHeight = 27;
            b.style.whiteSpace = WhiteSpace.Normal;
            parent.Add(b);
            return b;
        }

        static VisualElement Row(VisualElement parent)
        {
            var row = new VisualElement();
            row.style.flexDirection = FlexDirection.Row;
            row.style.flexWrap = Wrap.Wrap;
            row.style.alignItems = Align.Center;
            parent.Add(row);
            return row;
        }
    }
}
