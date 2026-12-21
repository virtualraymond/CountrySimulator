using System;
using System.Collections.Generic;
using System.Linq;
using Ledger.Simulation;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public static class MarketScreen
    {
        static readonly Color Cream = new Color32(236, 227, 202, 255);
        static readonly Color Gold = new Color32(229, 190, 121, 255);
        static readonly Color Rim = new Color32(108, 94, 72, 255);
        static readonly Color Panel = new Color32(27, 46, 58, 255);

        static VisualElement Row(VisualElement parent)
        {
            var row = new VisualElement();
            row.style.flexDirection = FlexDirection.Row;
            row.style.alignItems = Align.Center;
            row.style.marginBottom = 3;
            row.style.flexShrink = 0;
            parent.Add(row);
            return row;
        }

        static Label Text(VisualElement parent, string value, int size = 16, bool gold = false)
        {
            var label = new Label(value);
            label.style.fontSize = Math.Min(size,14);
            label.style.marginLeft=label.style.marginRight=0;
            label.style.marginTop=1;
            label.style.paddingLeft=label.style.paddingRight=0;
            if(gold)label.style.unityFontStyleAndWeight=FontStyle.Bold;
            label.style.color = gold ? Gold : Cream;
            label.style.whiteSpace = WhiteSpace.Normal;
            label.style.marginBottom = 4;
            parent.Add(label);
            return label;
        }

        static T Control<T>(VisualElement row, T field, float weight) where T : VisualElement
        {
            field.style.flexBasis = 0;
            field.style.flexGrow = weight;
            field.style.minWidth = 0;
            field.style.marginRight = 3;
            field.style.marginLeft = 0;
            field.style.color = Cream;
            field.style.fontSize = 13;
            if(field is Button b)
            {
                CampaignScreen.Enamel(b);
                b.style.height=28;
                b.style.paddingLeft=b.style.paddingRight=3;
                b.style.overflow=Overflow.Hidden;
                b.style.textOverflow=TextOverflow.Ellipsis;
            }
            row.Add(field);
            return field;
        }

        static Label Cell(VisualElement row,string value,int width,bool heading=false)
        {
            var label=Text(row,value,heading?11:12,heading);
            label.style.width=width;
            label.style.flexShrink=0;
            label.style.whiteSpace=WhiteSpace.NoWrap;
            label.style.unityTextAlign=TextAnchor.MiddleRight;
            label.style.overflow=Overflow.Hidden;
            label.style.textOverflow=TextOverflow.Ellipsis;
            return label;
        }

        static string Count(double v)=>v>=1e6?$"{v/1e6:0.#}M":v>=10000?$"{v/1000:0.#}k":
            v.ToString(v<10?"0.#":"N0");
        static string Number(double value) => value.ToString(Math.Abs(value) < 10 ? "N2" : "N1");

        static void PriceHistory(VisualElement parent, JArray weekly, double basis)
        {
            parent.Clear();
            var prices = weekly?.Values<double?>().ToArray() ?? Array.Empty<double?>();
            if (prices.Count(p => p.HasValue) < 2)
            {
                Text(parent, "Price history needs at least two weekly observations.", 14);
                return;
            }
            double low = prices.Min().Value, high = prices.Max().Value;
            double bottom = Math.Min(low, basis), top = Math.Max(high, basis);
            if (top - bottom < 1e-9) { top += .5; bottom = Math.Max(0, bottom - .5); }
            double padding = (top - bottom) * .12;
            bottom = Math.Max(0, bottom - padding);
            top += padding;
            var chart = new VisualElement();
            chart.style.height = 86;
            chart.style.flexShrink = 0;
            chart.style.backgroundColor = Panel;
            chart.generateVisualContent += context =>
            {
                float width = chart.contentRect.width - 16, height = chart.contentRect.height - 12;
                if (width <= 0 || height <= 0) return;
                float Y(double value) => 6 + height * (float)((top - value) / (top - bottom));
                var pen = context.painter2D;
                pen.lineWidth = 1.5f;
                pen.strokeColor = Gold;
                pen.BeginPath();
                for (float x = 8; x < width + 8; x += 10)
                {
                    pen.MoveTo(new Vector2(x, Y(basis)));
                    pen.LineTo(new Vector2(Math.Min(x + 6, width + 8), Y(basis)));
                }
                pen.Stroke();
                pen.lineWidth = 2.5f;
                pen.strokeColor = new Color32(122, 210, 196, 255);
                pen.BeginPath();
                for (int i = 0; i < prices.Length; i++)
                {
                    if (!prices[i].HasValue) continue;
                    var point = new Vector2(8 + width * i / (prices.Length - 1), Y(prices[i].Value));
                    if (i > 0 && prices[i - 1].HasValue) pen.LineTo(point);
                    else pen.MoveTo(point);
                    if (i + 1 == prices.Length || !prices[i + 1].HasValue)
                        pen.LineTo(point + Vector2.right * 2);
                }
                pen.Stroke();
            };
            parent.Add(chart);
            CampaignScreen.Edge(chart,Rim);
            var legend=Row(parent);
            Text(legend,$"{prices.Length-1} wk ago",12).style.flexGrow=1;
            Text(legend,$"Low £{Number(low)}   ·   High £{Number(high)}",12);
            Text(legend,$"Dashed base £{Number(basis)}",12,true).style.marginLeft=8;
            Text(legend,"Latest",12).style.flexGrow=1;
            legend.Children().Last().style.unityTextAlign=TextAnchor.MiddleRight;
        }

        sealed class MarketOrdersMemory
        {
            public string state,query,good;
            public int sort,direction;
        }

        public static void Show(VisualElement root, GameTables tables, JObject view, Action<JObject> issue, Action back)
        {
            root.Clear();
            var panel = new VisualElement();
            panel.style.width=422;
            panel.style.flexShrink=0;
            root.Add(panel);
            var nation=(string)view["nation"];
            var states = view["states"] as JArray;
            var goods = tables["goods"];
            if (states == null || states.Count == 0 || goods.Count == 0)
            {
                Text(panel, "There are no local markets to show.");
                return;
            }
            var markets = view["markets"] as JObject;
            bool Available(string key) => markets?[key] is JArray values && values.Count == states.Count * goods.Count;
            if (!new[] { "price", "base", "supply", "demand", "fill" }.All(Available))
            {
                Text(panel, "Market figures are incomplete. Reopen Markets after settlement.");
                return;
            }
            var names = states.Values<string>().Select(id => (string)tables.Find("states", id)?["name"] ?? id).ToList();
            var repeated = new HashSet<string>(names.GroupBy(name => name).Where(group => group.Count() > 1).Select(group => group.Key));
            for (int i = 0; i < names.Count; i++)
                if (repeated.Contains(names[i])) names[i] += " (" + states[i] + ")";

            var memory=CampaignScreen.ReportMemory<MarketOrdersMemory>(root);
            var filters = Row(panel);
            CampaignScreen.Art(filters,"ui-rail-market",23,23);
            var state = Control(filters, new DropdownField(names, Math.Max(0, states.Values<string>().ToList().IndexOf(memory.state??(string)view["selectedState"]))), 3);
            var search=Control(filters,new TextField(),2);
            search.SetValueWithoutNotify(memory.query??"");
            search.textEdition.placeholder="Search goods";
            var ranking=Row(panel);
            Text(ranking,"Rank by",13,true).style.marginRight=8;
            var sort = Control(ranking, new DropdownField(new List<string> { "Highest premium", "Lowest fill", "Lowest price vs base", "Name", "Shortages first",
                "Name Z–A", "Highest fill", "Highest price", "Lowest price", "Highest supply", "Lowest supply",
                "Highest demand", "Lowest demand", "Shortages last" }, memory.sort), 3);
            sort.tooltip="Rank by any column or shortage";
            Text(panel,"Supply and demand are weekly orders. Fill is the share received.",12);

            var summary = Text(panel, "", 15, true);
            var header = Row(panel);
            header.style.backgroundImage=CampaignScreen.Lacquer(true);
            void MarketHeading(string title,int width,int primary,int reverse)
            {
                var label=Cell(header,title,width,true);
                if(primary==3)label.style.unityTextAlign=TextAnchor.MiddleLeft;
                label.style.fontSize=11;
                label.pickingMode=PickingMode.Position;
                label.tooltip="Sort by "+title+" · click again to reverse";
                void Refresh()=>label.text=title+(sort.index==primary?(primary==3?" ↑":" ↓"):sort.index==reverse?(primary==3?" ↓":" ↑"):" ↕");
                label.AddToClassList(CampaignScreen.PressSurface);
                label.RegisterCallback<ClickEvent>(evt=>{
                    if(evt.button==0)sort.index=sort.index==primary?reverse:primary;
                });
                sort.RegisterValueChangedCallback(_=>Refresh());
                Refresh();
            }
            MarketHeading("Good",136,3,5);MarketHeading("Price",50,7,8);MarketHeading("vs base",54,0,2);
            MarketHeading("Supply",58,9,10);MarketHeading("Demand",59,11,12);MarketHeading("Fill",51,6,1);
            var list=new ScrollView();
            list.style.height=192;
            list.style.flexShrink=0;
            panel.Add(list);

            var selected = Text(panel, "Select a good to set its national trade level.", 17, true);
            var history = new VisualElement();
            panel.Add(history);
            Text(panel,"National order   ·   Tariffs and subventions",13,true);
            var scale=Row(panel);
            var steps=new List<Button>();
            var desk = Row(panel);
            var direction = Control(desk, new DropdownField(new List<string> { "Import", "Export" }, memory.direction), 2.6f);
            var levels = new List<string> { "Subvention 3", "Subvention 2", "Subvention 1", "None", "Tariff 1", "Tariff 2", "Tariff 3" };
            var level = Control(desk, new DropdownField(levels, 3), 3.5f);
            var send = Control(desk, new Button { text = "Submit order" }, 2.6f);
            send.style.fontSize=12;
            var message=Text(panel,"",13);
            int good = memory.good==null?-1:Enumerable.Range(0,goods.Count).FirstOrDefault(i=>(string)goods[i]["id"]==memory.good);
            bool hasBand = Available("band"), hasWeekly = Available("weekly");
            bool opening = (int?)view["week"] == 0;
            int Index(int g) => state.index * goods.Count + g;
            bool OrdersPending(int g) => opening && Value("supply",g)==0 && Value("demand",g)==0;
            double Value(string key, int g) => (double)markets[key][Index(g)];
            string Fill(int g,string format) => opening && Value("demand",g)==0 ? "—" : Value("fill",g).ToString(format);
            bool Shortage(int g) => hasBand && MarketState.IsShortage((int)markets["band"][Index(g)]);
            double Premium(int g) => Value("base", g) > 0 ? Value("price", g) / Value("base", g) - 1 : double.NaN;
            string Name(int g) => (string)goods[g]["name"] ?? (string)goods[g]["id"];
            Button previous = null;
            string Direction()=>direction.index==0?"import":"export";
            JToken Terms()=>view["marketUI"]?["terms"]?[Direction()];
            for(int j=6;j>=0;j--)
            {
                int index=j;
                var tile=Control(scale,new Button(()=>level.value=levels[index]),1);
                tile.style.fontSize=11;
                steps.Add(tile);
            }
            void Preview(bool reset)
            {
                send.SetEnabled(false);
                scale.style.display=good>=0 && Terms()!=null?DisplayStyle.Flex:DisplayStyle.None;
                if(good<0){message.text="Select a good to review national trade levels.";return;}
                var terms=Terms();
                if(terms==null){message.text="Trade orders unavailable.";return;}
                var rule=terms["levels"][good];
                int current=(int)rule["level"];
                int? pending=(int?)rule["pending"];
                if(reset)level.SetValueWithoutNotify(levels[(pending??current)+3]);
                int step=level.index-3;
                if(step< -3 || step>3)return;
                for(int j=0;j<steps.Count;j++)
                {
                    var tile=steps[6-j];
                    double fraction=(double)terms["rates"][j];
                    bool prohibited=j!=3 && fraction==0;
                    tile.text=j==3?"None":(j>3?"+":"−")+fraction.ToString("0.##%");
                    tile.tooltip=levels[j]+" · "+direction.value+" · "+fraction.ToString("0.##%")+
                        ((bool)rule["locked"]?$" · Locked until week {rule["until"]}":prohibited?" · Prohibited by trade policy":"");
                    tile.style.color=j==3?Cream:j>3?Gold:(Color)new Color32(122,208,218,255);
                    CampaignScreen.Edge(tile,j==step+3?Gold:Rim,j==step+3?1.5f:1f);
                    tile.SetEnabled(!(bool)rule["locked"]&&!prohibited);
                }
                double rate=(double)terms["rates"][step+3];
                string action=step<0?"Subvention":step>0?"Tariff":"No duty";
                string warning=(bool)rule["locked"]?$"Locked until week {rule["until"]}.":
                    step!=0 && rate==0?"Prohibited by current trade policy.":
                    step<0?"Subventions draw on the treasury.":step>0?"Tariffs raise border costs.":"";
                message.text=$"Current   {levels[current+3]}"+(pending.HasValue?$"   ·   Queued   {levels[pending.Value+3]}":"")+
                    $"   ·   {action} {rate:0.##%}"+"  "+warning;
                send.SetEnabled(issue!=null && tables.Find("nations",nation)!=null && !(bool)rule["locked"] &&
                    (step==0 || rate>0) && step!=(pending??current));
            }
            void Select(int g, Button button)
            {
                if(previous!=null)CampaignScreen.Edge(previous,Rim);
                previous=button;
                CampaignScreen.Edge(previous,Gold,1.5f);
                good = g;
                memory.good=(string)goods[g]["id"];
                string warning = Shortage(g) ? "  ·  Shortage" : "";
                string orders = OrdersPending(g) ? "Supply, demand and fill after week 1."
                    : $"Supply {Number(Value("supply",g))}   ·   Demand {Number(Value("demand",g))}   ·   Fill {Fill(g,"P1")}";
                selected.text = $"{Name(g)} in {state.value}  ·  Price £{Number(Value("price", g))}  ·  Base £{Number(Value("base", g))}{warning}\n{orders}";
                PriceHistory(history, hasWeekly ? markets["weekly"][Index(g)] as JArray : null, Value("base", g));
                Preview(true);
            }

            send.clicked += () =>
            {
                if (good < 0 || issue == null) return;
                string dir = direction.index == 0 ? "import" : "export";
                var args = new JObject { ["good"] = (string)goods[good]["id"], ["dir"] = dir, ["level"] = level.index - 3 };
                var command = new JObject { ["kind"] = "setTariffLevel", ["nation"] = nation, ["args"] = args };
                try
                {
                    issue(command);
                    Terms()["levels"][good]["pending"]=level.index-3;
                    send.SetEnabled(false);
                    message.text = $"Submitted {Name(good)} · {dir} · {level.value}. Awaiting settlement.";
                }
                catch (Exception error) { message.text = "Order failed. " + error.Message; }
            };

            bool first=good<0;
            void Draw()
            {
                memory.state=(string)states[state.index];memory.query=search.value;memory.sort=sort.index;
                list.Clear();
                list.scrollOffset = Vector2.zero;
                previous = null;
                int keep = good;
                good = -1;
                history.Clear();
                int shortages = Enumerable.Range(0, goods.Count).Count(Shortage);
                summary.text = opening && shortages==0 ? "Awaiting the first weekly report."
                    : !hasBand ? "Shortage figures unavailable." : shortages==0
                    ? $"No shortages among {goods.Count} goods in {state.value}."
                    : $"{shortages} of {goods.Count} goods rationed at the price ceiling in {state.value}.";
                Preview(false);
                selected.text = "Select a good to view its local price history and national trade controls.";
                string filter = (search.value ?? "").Trim();
                var matches = Enumerable.Range(0, goods.Count).Where(g =>
                    Name(g).IndexOf(filter, StringComparison.OrdinalIgnoreCase) >= 0 ||
                    ((string)goods[g]["id"]).IndexOf(filter, StringComparison.OrdinalIgnoreCase) >= 0);
                var ranked = sort.index switch
                {
                    1 => matches.OrderBy(g => Value("fill", g)),
                    2 => matches.OrderBy(g => double.IsNaN(Premium(g))).ThenBy(Premium),
                    3 => matches.OrderBy(Name, StringComparer.OrdinalIgnoreCase),
                    4 => matches.OrderByDescending(Shortage).ThenBy(g => Value("fill", g)),
                    5 => matches.OrderByDescending(Name, StringComparer.OrdinalIgnoreCase),
                    6 => matches.OrderByDescending(g => Value("fill", g)),
                    7 => matches.OrderByDescending(g => Value("price", g)),
                    8 => matches.OrderBy(g => Value("price", g)),
                    9 => matches.OrderByDescending(g => Value("supply", g)),
                    10 => matches.OrderBy(g => Value("supply", g)),
                    11 => matches.OrderByDescending(g => Value("demand", g)),
                    12 => matches.OrderBy(g => Value("demand", g)),
                    13 => matches.OrderBy(Shortage).ThenByDescending(g => Value("fill", g)),
                    _ => matches.OrderByDescending(Premium)
                };
                int rank = 0;
                foreach (int g in ranked)
                {
                    var row = Row(list);
                    row.style.marginBottom=1;
                    row.style.height=31;
                    CampaignScreen.MarketSurface(row);
                    bool shortage=Shortage(g);
                    row.style.borderLeftColor=shortage?(Color)new Color32(229,110,88,255):Rim;
                    row.style.borderLeftWidth=3;
                    string id=(string)goods[g]["id"];
                    CampaignScreen.GoodsPicture(row,id,21);
                    CampaignScreen.ContextLink(row,"good",id,(string)states[state.index]);
                    var button=Control(row,new Button{text=Name(g),tooltip=Name(g)+(shortage?" · Shortage":"")},0);
                    button.style.flexBasis=109;button.style.flexShrink=0;
                    button.style.fontSize=Name(g).Length>14?11:12;
                    button.style.whiteSpace=WhiteSpace.Normal;
                    button.style.paddingTop=button.style.paddingBottom=0;
                    button.style.unityTextAlign=TextAnchor.MiddleLeft;
                    button.clicked+=()=>Select(g,button);
                    row.AddToClassList(CampaignScreen.PressSurface);
                    row.RegisterCallback<ClickEvent>(evt=>{
                        if(evt.button==0 && evt.target!=button)Select(g,button);
                    });
                    double ratio=Premium(g);
                    var amount=Cell(row,"£"+Number(Value("price",g)),50);
                    amount.style.fontSize=11;
                    CampaignScreen.SetContextKey(amount,"price:"+states[state.index]+":"+id);
                    var price=Cell(row,double.IsNaN(ratio)?"—":ratio.ToString("+0%;−0%;±0%"),54);
                    price.style.color=ratio>=.15?(Color)new Color32(240,161,93,255):ratio<-.10?(Color)new Color32(99,200,216,255):Cream;
                    bool pending = OrdersPending(g);
                    Cell(row,pending?"—":Count(Value("supply",g)),58);
                    Cell(row,pending?"—":Count(Value("demand",g)),59);
                    Cell(row,(shortage?"! ":"")+Fill(g,"0%"),51,shortage);
                    rank++;
                    if (g == keep || first && rank==1) Select(g, button);
                }
                first=false;
                if (rank == 0) Text(list, "No goods match this search.");
            }
            direction.RegisterValueChangedCallback(_=>{memory.direction=direction.index;Preview(true);});
            level.RegisterValueChangedCallback(_=>Preview(false));
            state.RegisterValueChangedCallback(_ => Draw());
            search.RegisterValueChangedCallback(_ => Draw());
            sort.RegisterValueChangedCallback(_ => Draw());
            Draw();
            CampaignScreen.Decorate(panel);
        }
    }
}
