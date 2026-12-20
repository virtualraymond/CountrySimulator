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
        static readonly Color Ink = new Color32(17, 30, 39, 255);
        static readonly Color Panel = new Color32(27, 46, 58, 255);

        static VisualElement Row(VisualElement parent)
        {
            var row = new VisualElement();
            row.style.flexDirection = FlexDirection.Row;
            row.style.alignItems = Align.Center;
            row.style.marginBottom = 5;
            parent.Add(row);
            return row;
        }

        static Label Text(VisualElement parent, string value, int size = 16, bool gold = false)
        {
            var label = new Label(value);
            label.style.fontSize = size;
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
            field.style.marginRight = 6;
            field.style.height = 32;
            field.style.color = Ink;
            field.style.fontSize = 16;
            row.Add(field);
            return field;
        }

        static void Cell(VisualElement row, string content, float weight, bool heading = false)
        {
            var label = Text(row, content, 15, heading);
            label.style.flexBasis = 0;
            label.style.flexGrow = weight;
            label.style.minWidth = 0;
            label.style.unityTextAlign = TextAnchor.MiddleRight;
        }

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
            var legend = Row(parent);
            Text(legend, $"{prices.Length - 1} wk ago", 14).style.flexGrow = 1;
            Text(legend, $"Weekly price   ·   Low {Number(low)}   ·   High {Number(high)}", 14);
            Text(legend, $"    Dashed line = base {Number(basis)}", 14, true);
            var latest = Text(legend, "Latest", 14);
            latest.style.flexGrow = 1;
            latest.style.unityTextAlign = TextAnchor.MiddleRight;
        }

        public static void Show(VisualElement root, GameTables tables, JObject view, Action<JObject> issue, Action back)
        {
            root.Clear();
            var panel = new VisualElement();
            panel.style.width = Length.Percent(100);
            panel.style.maxWidth = 1050;
            panel.style.flexGrow = 1;
            panel.style.minHeight = 0;
            panel.style.alignSelf = Align.Center;
            panel.style.paddingLeft = panel.style.paddingRight = 14;
            panel.style.paddingTop = 12;
            panel.style.backgroundColor = Ink;
            root.Add(panel);

            var nation = (string)view["nation"];
            var top = Row(panel);
            var title = Text(top, "Markets  ·  " + ((string)tables.Find("nations", nation)?["name"] ?? nation), 24, true);
            title.style.flexGrow = 1;
            var exit = new Button(back) { text = "Back" };
            exit.style.width = 100;
            exit.style.height = 32;
            exit.style.color = Ink;
            top.Add(exit);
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

            var filters = Row(panel);
            Text(filters, "State");
            var state = Control(filters, new DropdownField(names, Math.Max(0, states.Values<string>().ToList().IndexOf((string)view["selectedState"]))), 3);
            Text(filters, "Search");
            var search = Control(filters, new TextField(), 2);
            Text(filters, "Rank by");
            var sort = Control(filters, new DropdownField(new List<string> { "Highest premium", "Lowest fill", "Lowest price vs base", "Name", "Shortages first" }, 0), 3);
            Text(panel, "Supply shows units offered. Demand includes all posted orders. Fill shows the share received.", 14);

            var summary = Text(panel, "", 15, true);
            var header = Row(panel);
            var nameHeading = Text(header, "Select a good", 15, true);
            nameHeading.style.flexBasis = 0;
            nameHeading.style.flexGrow = 2.2f;
            foreach (var col in new[] { "Price", "vs base", "Supply", "Demand", "Fill", "Shortage" }) Cell(header, col, 1, true);
            var list = new ScrollView();
            list.style.flexGrow = 1;
            list.style.minHeight = 150;
            if (root is ScrollView) list.style.height = 365;
            panel.Add(list);

            var selected = Text(panel, "Select a good to set its national trade level.", 17, true);
            var history = new VisualElement();
            panel.Add(history);
            var desk = Row(panel);
            Text(desk, "National order");
            var direction = Control(desk, new DropdownField(new List<string> { "Import", "Export" }, 0), 2);
            var levels = new List<string> { "Subvention 3", "Subvention 2", "Subvention 1", "None", "Tariff 1", "Tariff 2", "Tariff 3" };
            var level = Control(desk, new DropdownField(levels, 3), 3);
            var send = Control(desk, new Button { text = "Submit order" }, 2);
            send.style.backgroundColor = Gold;
            var message = Text(panel, "Subventions draw on the treasury. Tariffs increase border costs. Trade law and cooldowns apply.", 14);
            int good = -1;
            bool hasBand = Available("band"), hasWeekly = Available("weekly");
            int Index(int g) => state.index * goods.Count + g;
            double Value(string key, int g) => (double)markets[key][Index(g)];
            bool Shortage(int g) => hasBand && MarketState.IsShortage((int)markets["band"][Index(g)]);
            double Premium(int g) => Value("base", g) > 0 ? Value("price", g) / Value("base", g) - 1 : double.NaN;
            string Name(int g) => (string)goods[g]["name"] ?? (string)goods[g]["id"];
            Button previous = null;
            void Select(int g, Button button)
            {
                if (previous != null) previous.style.backgroundColor = Cream;
                previous = button;
                previous.style.backgroundColor = Gold;
                good = g;
                string warning = Shortage(g) ? "  ·  Shortage" : "";
                selected.text = $"{Name(g)} in {state.value}  ·  Price {Number(Value("price", g))}  ·  Base {Number(Value("base", g))}{warning}";
                PriceHistory(history, hasWeekly ? markets["weekly"][Index(g)] as JArray : null, Value("base", g));
                send.SetEnabled(issue != null && tables.Find("nations", nation) != null);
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
                    message.text = $"Submitted {Name(good)} · {dir} · {level.value}. Awaiting settlement.";
                }
                catch (Exception error) { message.text = "Order failed. " + error.Message; }
            };

            void Draw()
            {
                list.Clear();
                list.scrollOffset = Vector2.zero;
                previous = null;
                int keep = good;
                good = -1;
                history.Clear();
                int shortages = Enumerable.Range(0, goods.Count).Count(Shortage);
                summary.text = hasBand
                    ? $"{shortages} of {goods.Count} goods in shortage in {state.value}. Buyers of these goods were rationed at the price ceiling."
                    : "Shortage figures unavailable.";
                send.SetEnabled(false);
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
                    _ => matches.OrderByDescending(Premium)
                };
                int rank = 0;
                foreach (int g in ranked)
                {
                    var row = Row(list);
                    if (++rank % 2 == 1) row.style.backgroundColor = Panel;
                    var button = Control(row, new Button { text = Name(g), tooltip = Name(g) }, 2.2f);
                    button.style.backgroundColor = Cream;
                    button.style.unityTextAlign = TextAnchor.MiddleLeft;
                    button.clicked += () => Select(g, button);
                    double ratio = Premium(g);
                    Cell(row, Number(Value("price", g)), 1);
                    Cell(row, double.IsNaN(ratio) ? "—" : ratio.ToString("+0.0%;-0.0%;0%"), 1);
                    Cell(row, Number(Value("supply", g)), 1);
                    Cell(row, Number(Value("demand", g)), 1);
                    Cell(row, Value("fill", g).ToString("P1"), 1);
                    bool shortage = Shortage(g);
                    Cell(row, shortage ? "Shortage" : hasBand ? "—" : "N/A", 1, shortage);
                    if (g == keep) Select(g, button);
                }
                if (rank == 0) Text(list, "No goods match this search.");
            }
            state.RegisterValueChangedCallback(_ => Draw());
            search.RegisterValueChangedCallback(_ => Draw());
            sort.RegisterValueChangedCallback(_ => Draw());
            Draw();
        }
    }
}
