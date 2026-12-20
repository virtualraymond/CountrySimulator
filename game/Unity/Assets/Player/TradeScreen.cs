using System;
using System.Collections.Generic;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public static class TradeScreen
    {
        static readonly Color Rim = new Color32(107, 90, 61, 255);
        static readonly Color Cream = new Color32(236, 227, 202, 255);
        static readonly Color Gold = new Color32(229, 190, 121, 255);

        static readonly Color Surplus = new Color32(163,200,129,255);
        static readonly Color Deficit = new Color32(247,125,100,255);
        static readonly Color Blue = new Color32(110,200,220,255);
        static string Amount(double v)=>v>=1e6?$"{v/1e6:0.#}M":v>=1000?$"{v/1000:0.#}k":v.ToString(v<10?"0.##":"0.#");
        static string Money(double v)=>(v<0?"−£":"£")+Amount(Math.Abs(v));
        static void Icon(VisualElement row,string id)=>CampaignScreen.GoodsPicture(row,id,24);
        static Label Column(VisualElement row,string value,int width,bool left=false)
        {
            var label=Text(row,value,11);
            label.style.width=width;
            label.style.unityTextAlign=left?TextAnchor.MiddleLeft:TextAnchor.MiddleRight;
            label.style.flexShrink=0;
            label.style.whiteSpace=WhiteSpace.NoWrap;
            label.style.overflow=Overflow.Hidden;
            label.style.textOverflow=TextOverflow.Ellipsis;
            return label;
        }

        static VisualElement Row(VisualElement parent)
        {
            var row = new VisualElement();
            row.style.flexDirection = FlexDirection.Row;
            row.style.alignItems = Align.Center;
            row.style.flexWrap = Wrap.Wrap;
            row.style.marginBottom = 3;
            row.style.flexShrink = 0;
            parent.Add(row);
            return row;
        }

        static Label Text(VisualElement parent, string value, int size = 13, bool accent = false)
        {
            var label = new Label(value);
            label.style.color = accent ? Gold : Cream;
            label.style.whiteSpace = WhiteSpace.Normal;
            label.style.fontSize = Math.Min(16,size);
            label.style.marginBottom = 3;
            label.style.marginTop = 2;
            label.style.marginLeft = label.style.marginRight = 0;
            label.style.maxWidth = 414;
            if (accent) label.style.unityFontStyleAndWeight = FontStyle.Bold;
            parent.Add(label);
            return label;
        }

        static T Control<T>(VisualElement parent, T item) where T : VisualElement
        {
            item.style.color = Cream;
            if (item is Button) item.style.height = 28;
            item.style.fontSize = 13;
            item.style.marginLeft = 0;
            item.style.marginRight = 3;
            parent.Add(item);
            return item;
        }

        static Button ButtonFor(VisualElement parent, string title, Action action, bool enabled = true)
        {
            var button = Control(parent, new Button(action) { text = title });
            CampaignScreen.Enamel(button);
            button.style.paddingLeft = button.style.paddingRight = 5;
            button.SetEnabled(enabled);
            return button;
        }

        static DropdownField Choice(VisualElement parent, IEnumerable<string> values, int selected = 0)
        {
            var field = Control(parent, new DropdownField(values.ToList(), selected));
            field.style.width = 230;
            CampaignScreen.Decorate(field);
            return field;
        }

        public static void Show(VisualElement root, GameTables tables, JObject view, Action<JObject> issue, Action back, Action<string,string> open = null)
        {
            root.Clear();
            var panel = root as ScrollView ?? new ScrollView();
            if (panel != root)
            {
                root.Add(panel);
                panel.style.width = Length.Percent(94);
                panel.style.maxWidth = 1080;
                panel.style.flexGrow = 1;
            }
            if (!(view["trade"] is JObject data) || !(data["goods"] is JArray goods) || goods.Count == 0)
            {
                Text(panel, "Trade is unavailable on this map.");
                return;
            }
            string nation = (string)view["nation"];
            bool active = issue != null && !string.IsNullOrEmpty(nation);
            string Name(string tab, string id) => (string)tables.Find(tab, id)?["name"] ?? id;
            string Good(string id) => Name("goods", id);
            string State(string id) => Name("states", id);
            string Country(string id) => Name("nations", id);
            string Leg(JToken leg) => $"{State((string)leg["from"])} – {State((string)leg["to"])} · {leg["id"]}";
            var states = view["states"].Values<string>().ToList();
            var own = new HashSet<string>(states);
            var targets = data["targets"].Values<string>().ToList();
            var legs = tables.Rows("legs").Where(l => own.Contains((string)l["from"]) || own.Contains((string)l["to"])).ToList();
            var embargoes = new HashSet<string>(data["embargoes"].Values<string>());
            bool canCancel = (bool)data["canCancel"];
            var keys = goods.Select(g => (string)g["good"]).ToList();
            string selection=(string)view["selectedState"] ?? "";
            if(Environment.GetCommandLineArgs().Contains("-ledgerLayoutCheck"))
            {
                string route=Environment.GetEnvironmentVariable("LEDGER_UI_ROUTE");
                if(route=="trade-charts"||route=="trade-railways"||route=="trade-quotes"||route=="trade-orders"||route=="trade-tariffs"||route=="trade-routes")selection=route.Substring(6);
            }
            string[] entry=selection.Split(':');
            int chosen = Math.Max(0, keys.IndexOf(entry.Length>1?entry[1]:"grain"));
            int weeks = (int)data["weeks"];
            var navigation = Row(panel);
            var plate = Row(panel);
            plate.style.backgroundImage = CampaignScreen.Lacquer();
            plate.style.height = 30;
            double exports=goods.Sum(g=>(double)g["exportValue"]), imports=goods.Sum(g=>(double)g["importValue"]);
            CampaignScreen.Art(plate,"ui-ic-coin",22,22).style.marginLeft=5;
            var net=Text(plate,Money(exports-imports),15,true);
            net.style.color=exports>=imports?Surplus:Deficit;
            Text(plate,"Trade balance /wk",13).style.marginLeft=6;
            Text(plate,$"·   {data["partners"].Count()} partners",13,true).style.marginLeft=6;
            var stats = Row(panel);
            void Tile(string title,string value,string key)
            {
                var tile=new VisualElement();
                stats.Add(tile);
                tile.style.backgroundColor=(Color)new Color32(42,46,46,204);
                tile.style.borderLeftColor=Rim;tile.style.borderLeftWidth=2;
                tile.style.width=102;tile.style.marginRight=3;
                tile.style.alignItems=Align.Center;
                var top=Row(tile);top.style.marginBottom=0;
                CampaignScreen.Art(top,key,16,16);
                Text(top,value,13,true).style.marginLeft=3;
                Text(tile,title,12);
            }
            Tile("Exports",Money(exports),"ui-ic-pallet");
            Tile("Imports",Money(imports),"ui-ic-wagon");
            Tile("Tariffs",Money((double)data["income"]),"ui-ic-coin");
            Tile("Subventions",Money((double)data["subsidy"]),"ui-ic-scales");
            var tabs = Row(panel);
            var status = Text(panel, !active ? "Orders unavailable." : (int)data["pending"] > 0 ?
                $"{data["pending"]} orders await settlement." : "Merchants choose routes. Orders take effect at weekly settlement.", 13, true);
            var body = new VisualElement();
            body.style.width=422;
            panel.Add(body);

            void Submit(string kind, JObject args, string description)
            {
                if (!active) return;
                try
                {
                    issue(new JObject { ["kind"] = kind, ["nation"] = nation, ["args"] = args });
                    status.text = "Submitted · " + description + ". Awaiting settlement.";
                    if (kind == "override") canCancel = false;
                    else if ((string)args["kind"] == "embargo") embargoes.Add((string)args["good"]);
                    else embargoes.Remove((string)args["good"]);
                    Orders();
                }
                catch (Exception error) { status.text = "Order failed. " + error.Message; }
            }

            void Begin(string title,string activeTab)
            {
                body.Clear();
                foreach(var item in navigation.Children().Concat(tabs.Children()).OfType<Button>())
                {
                    bool on=item.text==activeTab || item.text=="Trade" && activeTab!="Tariffs";
                    CampaignScreen.MarketTab(item,on);
                }
                panel.scrollOffset = Vector2.zero;
                var band=Row(body);
                band.style.backgroundImage=CampaignScreen.Lacquer(true);
                CampaignScreen.Edge(band,Rim);
                CampaignScreen.Art(band,"ui-rail-trade",20,20).style.marginLeft=5;
                Text(band,title,15,true).style.marginLeft=5;
            }

            void Routes()
            {
                Begin($"Trade routes   ·   {data["count"]} routes   ·   {data["interrupted"]} blocked","Routes");
                Text(body, "Imports and exports exclude traffic between your own states.", 12);
                var selected = new VisualElement();
                body.Add(selected);
                void Inspect()
                {
                    selected.Clear();
                    var g = goods[chosen];
                    var line = Row(selected);
                    Icon(line,keys[chosen]);
                    Text(line, $"{Good(keys[chosen])}  ·  {g["count"]} routes  ·  {g["blocked"]} blocked", 18, true);
                    ButtonFor(line, "Orders", Orders);
                    ButtonFor(line, "Tariffs", Tariffs);
                    var routes = (JArray)g["routes"];
                    if (routes.Count == 0) Text(selected, "No routes for this good.");
                    if (routes.Count < (int)g["count"]) Text(selected, "Showing the top three by shipments and the largest blocked request, if different.", 14);
                    foreach (var route in routes)
                    {
                        string blocked = (string)route["blocked"];
                        Text(selected, $"{route["from"]} → {route["to"]}  ·  {(double)route["shipped"]:N2} shipped  ·  {(double)route["asked"]:N2} requested" +
                            ((bool)route["sea"] ? "  ·  Sea" : "") + (string.IsNullOrEmpty(blocked) ? "" : "  ·  Blocked by " + blocked.Replace('_',' ')));
                    }
                }
                Inspect();
                var filters = Row(body);
                CampaignScreen.Art(filters,"ui-ic-search",18,18);
                var search = Control(filters, new TextField());
                search.style.width = 169;
                search.textEdition.placeholder="Search goods";
                var mode = Choice(filters, new[] { "Most routes", "Most blocked", "Name" });
                mode.style.width=218;
                var header=Row(body);
                Column(header,"Good",147,true);
                Column(header,"Exports",62);Column(header,"Imports",62);Column(header,"Internal",63);
                Column(header,"Routes",43);Column(header,"Blocked",44);
                var list = new VisualElement();
                body.Add(list);
                void Populate()
                {
                    list.Clear();
                    var matches = Enumerable.Range(0, keys.Count).Where(i =>
                        (Good(keys[i]) + " " + keys[i]).IndexOf(search.value ?? "", StringComparison.OrdinalIgnoreCase) >= 0);
                    var sorted = mode.index == 2 ? matches.OrderBy(i => Good(keys[i])) :
                        matches.OrderByDescending(i => (int)goods[i][mode.index == 0 ? "count" : "blocked"]);
                    foreach (int i in sorted)
                    {
                        var g = goods[i];
                        var row = Row(list);
                        CampaignScreen.MarketSurface(row);
                        row.style.flexWrap=Wrap.NoWrap;
                        Icon(row,keys[i]);
                        var button=ButtonFor(row, Good(keys[i]), () => { chosen = i; Inspect(); panel.scrollOffset = Vector2.zero; });
                        button.style.width = 118;
                        button.style.fontSize=12;
                        button.style.unityTextAlign=TextAnchor.MiddleLeft;
                        button.style.overflow=Overflow.Hidden;button.style.textOverflow=TextOverflow.Ellipsis;
                        button.tooltip=Good(keys[i]);
                        foreach(string field in new[]{"exports","imports","internal"})
                        {
                            double v=(double)g[field];
                            var cell=Column(row,v>0?Amount(v):"—",field=="internal"?63:62);
                            cell.tooltip=v.ToString("N2")+" /wk";
                            if(v>0)cell.style.color=field=="exports"?Surplus:field=="imports"?Blue:Cream;
                        }
                        Column(row,g["count"].ToString(),43);
                        var stopped=Column(row,g["blocked"].ToString(),44);
                        if((int)g["blocked"]>0)stopped.style.color=Deficit;
                    }
                    if (list.childCount == 0) Text(list, "No matching goods.");
                }
                mode.RegisterValueChangedCallback(_ => Populate());
                search.RegisterValueChangedCallback(_ => Populate());
                Populate();
                CampaignScreen.Decorate(filters);
            }

            void Orders()
            {
                Begin("Trade orders","Orders");
                var form = Row(body);
                var kind = Choice(form, new[] { "Guarantee supply", "Ban exports", "Embargo a nation", "Close a leg" });
                Text(form, "Weeks");
                var duration = Control(form, new IntegerField { value = weeks });
                duration.style.width = 76;
                Text(form, $"1–{weeks}");
                var fields = new VisualElement();
                body.Add(fields);
                void Configure()
                {
                    fields.Clear();
                    int mode = kind.index;
                    bool all = mode == 1 || mode == 2;
                    var row = Row(fields);
                    DropdownField good = null, location = null;
                    if (mode != 3)
                    {
                        Text(row,"Good").style.width=58;
                        var labels = keys.Select(Good).ToList();
                        if (all) labels.Insert(0, "All goods");
                        good = Choice(row, labels, chosen + (all ? 1 : 0));
                        good.style.width=346;
                        good.RegisterValueChangedCallback(_ =>
                        {
                            int i = good.index - (all ? 1 : 0);
                            if (i >= 0) chosen = i;
                        });
                    }
                    var options = mode == 3 ? legs.Select(Leg).ToList() : mode == 2 ?
                        targets.Select(id => Country(id) + " · " + id).ToList() : states.Select(id => State(id) + " · " + id).ToList();
                    if (mode == 1) options.Insert(0, "All states");
                    if (options.Count == 0) { Text(fields, "No eligible target for this order."); return; }
                    var targetRow=Row(fields);
                    Text(targetRow,mode==3?"Leg":mode==2?"Nation":"State").style.width=58;
                    location=Choice(targetRow,options);
                    location.style.width=346;
                    Text(fields, new[] { "Treasury payments can cover merchant losses on deliveries to this state.",
                        "Keeps goods at home and reduces opportunities for export sales.",
                        "Blocks trade with the named nation. Power bloc rules can exclude partners.",
                        "Closes the selected connection for all traffic." }[mode]);
                    ButtonFor(fields, "Submit order", () =>
                    {
                        int length = duration.value;
                        if (length < 1 || length > weeks) { status.text = $"Choose 1–{weeks} weeks."; return; }
                        var args = new JObject { ["weeks"] = length, ["kind"] = new[] { "guarantee", "export_ban", "embargo", "close_leg" }[mode] };
                        if (good != null)
                        {
                            int i = good.index - (all ? 1 : 0);
                            args["good"] = i < 0 ? null : keys[i];
                        }
                        int pos = location.index;
                        if (mode == 3) args["leg"] = legs[pos]["id"];
                        else if (mode == 2) args["target"] = targets[pos];
                        else if (mode == 1) args["state"] = pos == 0 ? null : states[pos - 1];
                        else args["state"] = states[pos];
                        Submit("override", args, $"{kind.value} · {good?.value ?? ""} · {location.value} · {length} weeks");
                    }, active);
                }
                kind.RegisterValueChangedCallback(_ => Configure());
                Configure();
                Text(body, "Active orders", 18, true);
                var orders = (JArray)data["orders"];
                if (orders.Count == 0) Text(body, "No temporary orders are active.");
                if (orders.Count > 0 && !canCancel) Text(body, "Wait for pending orders to settle before cancelling another order.");
                foreach (var o in orders)
                {
                    string action = ((string)o["kind"]).Replace('_',' ');
                    string target = (string)o["target"], state = (string)o["state"], good = (string)o["good"];
                    string scope = (string)o["leg"] ?? ((good == null ? "All goods" : Good(good)) +
                        (state == null ? "" : " · " + State(state)) + (target == null ? "" : " · " + Country(target)));
                    var row = Row(body);
                    Text(row, $"{action} · {scope} · {o["left"]} weeks left");
                    ButtonFor(row, "Cancel", () => Submit("override", new JObject { ["cancel"] = (int)o["index"] },
                        "Cancel " + action + " · " + scope), active && canCancel);
                }
                Text(body, "Import embargoes", 18, true);
                Text(body, "Stops imports of one good from every foreign source until lifted.");
                var controls = Row(body);
                var product = Choice(controls, keys.Select(Good), chosen);
                var toggle = ButtonFor(controls, "", () =>
                {
                    string key = keys[product.index];
                    bool lift = embargoes.Contains(key);
                    Submit("tariffException", new JObject { ["good"] = key, ["kind"] = lift ? null : "embargo" },
                        (lift ? "Lift embargo on " : "Embargo ") + Good(key));
                }, active);
                void SetLabel() => toggle.text = embargoes.Contains(keys[product.index]) ? "Lift embargo" : "Embargo imports";
                product.style.width=211;
                product.RegisterValueChangedCallback(_ => { chosen = product.index; SetLabel(); });
                SetLabel();
                CampaignScreen.Decorate(body);
            }

            void Overseas()
            {
                Begin("Overseas markets","Overseas");
                var regions = (JArray)data["markets"];
                if (regions.Count == 0) { Text(body, "No overseas regions are available on this map."); return; }
                var region = Choice(body, regions.Select(x => (string)x["name"]));
                var details = new VisualElement();
                body.Add(details);
                void Draw()
                {
                    details.Clear();
                    var market = regions[region.index];
                    Text(details, $"Spending power £{(double)market["purse"]:N0} · Prices in your currency. Volume compares the last 52 weeks with normal trade.");
                    foreach (var item in market["goods"])
                    {
                        string id = (string)item["good"];
                        var row = Row(details);
                        Icon(row,id);
                        ButtonFor(row, Good(id), () => { chosen = keys.IndexOf(id); Routes(); }).style.width = 145;
                        var volume = (double?)item["share"];
                        Text(row, $"{item["side"]} at £{(double)item["price"]:N2} · Normal £{(double)item["normal"]:N2} · Volume {volume?.ToString("P0") ?? "—"} · {item["status"]}");
                    }
                }
                region.RegisterValueChangedCallback(_ => Draw());
                Draw();
            }
            // Orders submitted from a quote use the same commands as the full forms.
            var sent=new HashSet<string>();
            void ActionFor(VisualElement parent,JToken action,int index)
            {
                string kind=(string)action["kind"],label=(string)action["label"]??"Build railway";
                var args=action["args"];
                string key=kind+"|"+args?.ToString(Newtonsoft.Json.Formatting.None);
                string warning=(string)action["catchText"];
                double lost=(double?)action["lost"]??0;
                if(lost>.005)warning+="  Current tariff income falls by "+Money(lost)+"/wk.";
                if((double?)action["after"] is double next)
                    Text(parent,$"Trader profit per unit   {Money((double)action["profit"])} → {Money(next)}",12);
                if(!string.IsNullOrEmpty(warning))Text(parent,warning,12);
                string reason=(string)action["reason"];
                var line=Row(parent);
                if(reason!=null)
                {
                    Text(line,reason=="locked"?"Research required":reason.Replace('_',' '),12,true);
                    if(reason=="locked" && open!=null)ButtonFor(line,"Research",()=>open("research",null));
                    return;
                }
                Button button=null;
                button=ButtonFor(line,sent.Contains(key)?"Queued":label,()=>{
                    if(kind=="diplomacy"){open?.Invoke("diplomacy",(string)action["partner"]);return;}
                    if(kind=="review"){chosen=index;Orders();return;}
                    if(!sent.Add(key)){button.SetEnabled(false);button.text="Queued";return;}
                    try
                    {
                        issue(new JObject {["kind"]=kind,["nation"]=nation,["args"]=args.DeepClone()});
                        if(kind=="override")canCancel=false;
                        else if(kind=="tariffException")embargoes.Remove(keys[index]);
                        else if(kind=="setTariffLevel")goods[index][(string)args["dir"]]["pending"]=(int)args["level"];
                        button.SetEnabled(false);
                        button.text="Queued";
                        status.text=label+" submitted for weekly settlement.";
                    }
                    catch(Exception error){sent.Remove(key);status.text="Order failed. "+error.Message;}
                },kind=="diplomacy"?open!=null:kind=="review"||active&&!sent.Contains(key));
            }

            void Savings()
            {
                Begin("Railway savings","Railways");
                Text(body,"Annual freight savings on busy roads at current prices and traffic. Construction and operating costs are excluded.",13);
                var savings=(JArray)data["savings"];
                if(savings.Count==0)Text(body,"No domestic road shows a saving from new track at current prices.");
                foreach(var item in savings)
                {
                    var row=Row(body);CampaignScreen.MarketSurface(row);
                    CampaignScreen.Art(row,"ui-ic-rail",22,22);
                    Text(row,State((string)item["from"])+" – "+State((string)item["to"]),13,true).style.marginLeft=4;
                    Text(row,Money((double)item["perYear"])+"/yr",13).style.marginLeft=8;
                    Text(body,$"{item["routes"]} routes   ·   "+string.Join(", ",item["goods"].Values<string>().Select(Good)),12);
                    ActionFor(body,item["order"],-1);
                }
            }

            void BestMoves()
            {
                var list=(JArray)data["moves"];
                if(list.Count==0)return;
                Text(body,"Best moves this week",15,true);
                foreach(var move in list)
                {
                    int i=(int)move["g"];
                    var action=move["action"];
                    var line=Row(body);
                    CampaignScreen.MarketSurface(line);
                    Icon(line,keys[i]);
                    var detail=new VisualElement();detail.style.display=DisplayStyle.None;
                    body.Add(detail);
                    var toggle=ButtonFor(line,Good(keys[i])+"   ·   "+action["label"]+"  ›",()=>{
                        detail.style.display=detail.style.display.value==DisplayStyle.None?DisplayStyle.Flex:DisplayStyle.None;
                    });
                    toggle.style.width=259;
                    toggle.style.fontSize=12;
                    toggle.style.whiteSpace=WhiteSpace.Normal;
                    toggle.style.height=StyleKeyword.Auto;toggle.style.minHeight=29;
                    toggle.tooltip=Good(keys[i]);
                    Column(line,((bool)action["upTo"]?"up to ":"")+Money((double)action["weekly"])+"/wk",122).style.color=Surplus;
                    Text(detail,$"{Good(keys[i])}   ·   {move["from"]} → {move["to"]}",13,true);
                    ActionFor(detail,action,i);
                }
            }

            void QuoteReport(VisualElement details,JToken q,int index)
            {
                var parts=q["parts"];
                double pay=(double)q["pay"],margin=(double)parts["margin"];
                string block=(string)q["block"];
                string condition=string.IsNullOrEmpty(block)?(string)q["status"]:block.Replace('_',' ');
                var caption=Text(details,$"{q["from"]} → {q["to"]}   ·   {condition}",13,true);
                caption.style.marginTop=7;
                Text(details,$"Source {Money((double)parts["src"])}   ·   Freight {Money((double)parts["freight"])}   ·   Exchange {Money((double)parts["fee"])}",12);
                Text(details,$"Duties {Money((double)parts["impDuty"]+(double)parts["expDuty"])}   ·   Subvention {Money((double)parts["sub"])}   ·   Margin {Money(margin)}",12);
                var result=Text(details,$"Buyer {Money((double)q["buyer"])}   −   Delivered {Money((double)q["landed"])}   =   {Money(pay)} per unit",12,true);
                result.style.color=pay<0?Deficit:Surplus;
                foreach(var option in q["actions"])ActionFor(details,option,index);
            }

            void BlockedTrade()
            {
                var stopped=(JArray)data["stopped"];
                if(stopped.Count==0)return;
                var folds=Row(body);
                var groups=new VisualElement();
                groups.style.display=DisplayStyle.None;
                body.Add(groups);
                ButtonFor(folds,"Blocked trade   ·   "+stopped.Count+" routes   ›",()=>{
                    groups.style.display=groups.style.display.value==DisplayStyle.None?DisplayStyle.Flex:DisplayStyle.None;
                    if(groups.childCount>0)return;
                    Text(groups,"Price gap at the full shortage or surplus, before freight, taxes and fees.",12);
                    foreach(var obstacle in stopped)
                    {
                        int i=(int)obstacle["g"];
                        var row=Row(groups);CampaignScreen.MarketSurface(row);
                        Icon(row,keys[i]);
                        ButtonFor(row,Good(keys[i]),()=>{chosen=i;Routes();});
                        Text(row,"Potential gap   "+Money((double)obstacle["gain"])+"/wk",12,true);
                        QuoteReport(groups,obstacle["report"],i);
                    }
                    CampaignScreen.Decorate(groups);
                });
                ButtonFor(folds,"Railway savings",Savings);
            }
            void Quotes()
            {
                Begin("Trade desk   ·   Short and surplus goods","Trade desk");
                BestMoves();
                BlockedTrade();
                Text(body,"Select a good to compare up to six routes at expected prices. Traders choose which routes to run.",12);
                var desk=(JArray)data["desk"];
                if(desk.Count==0)Text(body,"No goods with a supply gap this week.");
                foreach(var side in desk.GroupBy(item=>(string)item["dir"]))
                {
                    Text(body,side.Key=="imp"?"Short goods":"Surplus goods",15,true);
                    foreach(var item in side)
                    {
                        int index=(int)item["g"];
                        var quotes=(JArray)item["routes"];
                        var band=Row(body);
                        CampaignScreen.MarketSurface(band);
                        Icon(band,keys[index]);
                        var details=new VisualElement();
                        details.style.display=DisplayStyle.None;
                        body.Add(details);
                        var toggle=ButtonFor(band,Good(keys[index]),()=>{
                            bool expand=details.style.display.value==DisplayStyle.None;
                            details.style.display=expand?DisplayStyle.Flex:DisplayStyle.None;
                            if(!expand || details.childCount>0)return;
                            var links=Row(details);
                            ButtonFor(links,"Orders",()=>{chosen=index;Orders();});
                            ButtonFor(links,"Tariffs",()=>{chosen=index;Tariffs();});
                            ButtonFor(links,"Shipments",()=>{chosen=index;Routes();});
                            if(quotes.Count==0)Text(details,"No route quoted for this good.");
                            foreach(var q in quotes)QuoteReport(details,q,index);
                            CampaignScreen.Decorate(details);
                        });
                        toggle.style.width=158;
                        Column(band,Amount((double)item["qty"])+" /wk",77);
                        Column(band,quotes.Count==0?"No quotes":quotes.Count+" quotes   ›",133).style.color=Gold;
                    }
                }
            }
            void Charts()
            {
                Begin("Charts   ·   Weekly values at local prices","Charts");
                var palette = new Color[]{new Color32(185,146,82,255),Blue,Surplus,Deficit,new Color32(112,111,115,255)};
                void Card(VisualElement parent,string title,IEnumerable<JToken> source,string field,int sign=1)
                {
                    var rows = source.Where(item=>sign*(double)item[field]>0)
                        .OrderByDescending(item=>sign*(double)item[field]).ToList();
                    double sum=rows.Sum(item=>sign*(double)item[field]);
                    var card=new VisualElement();
                    card.style.width=208;card.style.height=117;card.style.marginRight=3;
                    card.style.paddingLeft=card.style.paddingRight=3;
                    card.style.backgroundColor=(Color)new Color32(23,28,30,190);
                    CampaignScreen.Edge(card,Rim,1,3);
                    parent.Add(card);
                    var head=Row(card);
                    head.style.justifyContent=Justify.SpaceBetween;
                    Text(head,title,12,true);
                    Text(head,Money(sum),12);
                    if(rows.Count==0){Text(card,"None this week",12);return;}
                    var chart=Row(card);
                    var area=new VisualElement();
                    area.style.width=area.style.height=84;
                    chart.Add(area);
                    var legend=new VisualElement();
                    chart.Add(legend);
                    float x=0,y=0,w=84,h=84;
                    double left=sum;
                    for(int i=0;i<Math.Min(5,rows.Count);i++)
                    {
                        bool rest=i==4;
                        var item=rows[i];
                        string id=(string)item["good"];
                        double amount=rest?left:sign*(double)item[field];
                        string name=rest?$"+{rows.Count-4} more":id==null?(string)item["name"]:Good(id);
                        var tile=new VisualElement();
                        tile.tooltip=$"{name}   {Money(amount)}   {amount/sum:P1}";
                        var style=tile.style;
                        style.position=Position.Absolute;style.left=x;style.top=y;
                        style.backgroundColor=palette[i];
                        float f=left>0?Mathf.Clamp01((float)(amount/left)):1;
                        float dx=w>=h?w*f:w,dy=w>=h?h:h*f;
                        style.width=Mathf.Max(0,dx-1);style.height=Mathf.Max(0,dy-1);
                        area.Add(tile);
                        if(w>=h){w-=dx;x+=dx;}else {h-=dy;y+=dy;}
                        left-=amount;
                        if(rest)break;
                        var line=Row(legend);
                        line.style.width=113;line.style.height=20;line.style.marginBottom=1;
                        CampaignScreen.MarketSurface(line);
                        line.style.borderLeftColor=palette[i];line.style.borderLeftWidth=3;
                        line.style.flexWrap=Wrap.NoWrap;
                        line.tooltip=tile.tooltip;
                        if(id!=null)
                        {
                            CampaignScreen.GoodsPicture(line,id,17);
                            string qty=field=="gapValue"?"gap":field=="exportValue"?"exports":"imports";
                            Column(line,Amount(Math.Abs((double)item[qty])),40);
                            void Select(){chosen=keys.IndexOf(id);Routes();}
                            line.RegisterCallback<ClickEvent>(_=>Select());
                            tile.RegisterCallback<ClickEvent>(_=>Select());
                        }
                        else Column(line,name,57,true);
                        Column(line,Money(amount),50).style.color=Gold;
                    }
                }
                var io=Row(body);
                Card(io,"Exports",goods,"exportValue");
                Card(io,"Imports",goods,"importValue");
                var supply=Row(body);
                var gaps=goods.Where(g=>Math.Sign((double)g["gap"])==Math.Sign((double)g["gapValue"])).ToList();
                Card(supply,"Supply surplus",gaps,"gapValue");
                Card(supply,"Supply deficit",gaps,"gapValue",-1);
                var partners=Row(body);
                Card(partners,"Export partners",data["partners"],"exportValue");
                Card(partners,"Import partners",data["partners"],"importValue");
                Text(body,"Select a good to inspect its routes. Exports and imports count only shipments crossing your border.",12);
            }

            void Tariffs()
            {
                Begin("Trade policy   ·   "+new[]{"Free Trade","Mercantilism","Protectionism"}[(int)data["law"]],"Tariffs");
                Text(body,"Choose a level to queue an order. Negative levels subsidise shipments from the treasury. Positive levels apply tariffs.");
                var product=Choice(body,keys.Select(Good),chosen);
                var editor=new VisualElement();
                body.Add(editor);
                void Draw()
                {
                    editor.Clear();
                    var g=goods[chosen];
                    var band=Row(editor);
                    Icon(band,keys[chosen]);
                    Text(band,Good(keys[chosen]),15,true);
                    if(embargoes.Contains(keys[chosen]))Text(band,"Import embargo",13,true);
                    foreach(string dir in new[]{"import","export"})
                    {
                        var level=g[dir];
                        int current=(int)level["level"];
                        int? pending=(int?)level["pending"];
                        bool locked=(bool)level["locked"];
                        var row=Row(editor);
                        Text(row,(dir=="import"?"Imports":"Exports")+"   ·   "+(pending!=null?$"queued {pending:+0;-0;0}":locked?
                            $"locked until week {level["until"]}":(int?)level["undoUntil"]!=null?$"undo until week {level["undoUntil"]}":"level "+current),13,true);
                        var control=Row(editor);
                        for(int k=-3;k<=3;k++)
                        {
                            int step=k;
                            double rate=(double)data["bands"][dir][step+3];
                            var button=ButtonFor(control,step==0?"None":(step<0?"−":"+")+rate.ToString("0.##%"),()=>{
                                try
                                {
                                    var args=new JObject { ["good"]=keys[chosen], ["dir"]=dir, ["level"]=step };
                                    issue(new JObject { ["kind"]="setTariffLevel", ["nation"]=nation, ["args"]=args });
                                    level["pending"]=step;
                                    status.text=$"Queued {Good(keys[chosen])} · {dir} level {step:+0;-0;0}.";
                                    Draw();
                                }
                                catch(Exception error){status.text="Order failed. "+error.Message;}
                            },active && !locked && step!=(pending??current) && (step==0||rate>0));
                            button.style.paddingLeft=button.style.paddingRight=0;
                            button.style.width=57;button.style.fontSize=12;
                            button.style.color=step<0?Surplus:step>0?Gold:Cream;
                            if(step==(pending??current))CampaignScreen.Edge(button,Gold,2);
                            button.tooltip=step!=0&&rate==0?"Prohibited by trade policy":$"{dir} level {step:+0;-0;0}";
                        }
                    }
                    var links=Row(editor);
                    ButtonFor(links,"Trade orders",Orders);
                    ButtonFor(links,"Routes",Routes);
                    if(open!=null)ButtonFor(links,"Change trade law",()=>open("laws",null));
                }
                product.RegisterValueChangedCallback(_=>{chosen=product.index;Draw();});
                Draw();
            }
            if(open!=null)
            {
                void Tab(string title,int width,Action action)
                {
                    var b=ButtonFor(navigation,title,action);
                    b.style.width=width;b.style.marginRight=2;
                    b.style.paddingLeft=b.style.paddingRight=1;

                }
                Tab("Goods",61,()=>open("markets",null));
                Tab("Trade",58,Quotes);
                Tab("Food",53,()=>open("markets","tab:food"));
                Tab("Unfilled",73,()=>open("markets","tab:unfilled"));
                Tab("Tariffs",64,Tariffs);
                Tab("Agreements",101,()=>open("diplomacy",null));
            }
            else ButtonFor(navigation,"Back",back);
            ButtonFor(tabs, "Trade desk", Quotes);
            ButtonFor(tabs, "Charts", Charts);
            ButtonFor(tabs, "Routes", Routes);
            ButtonFor(tabs, "Orders", Orders);
            ButtonFor(tabs, "Railways", Savings);
            ButtonFor(tabs, "Overseas", Overseas);
            foreach(var b in tabs.Children().OfType<Button>()){
                b.style.fontSize=12;b.style.marginRight=2;b.style.paddingLeft=b.style.paddingRight=0;
                b.style.width=b.text=="Trade desk"?84:b.text=="Overseas"||b.text=="Railways"?71:61;
            }
            if(entry[0]=="orders")Orders();
            else if(entry[0]=="tariffs")Tariffs();
            else if(entry[0]=="routes")Routes();
            else if(entry[0]=="quotes")Quotes();
            else if(entry[0]=="railways")Savings();
            else if(entry[0]=="charts")Charts();
            else Quotes();
        }
    }
}
