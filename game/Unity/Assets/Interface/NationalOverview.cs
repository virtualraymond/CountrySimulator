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
        // Keep the full reports available for targeted links and tutorial steps.
        sealed class OverviewOrders
        {
            internal readonly ListSort.State revenue = new ListSort.State(), expenses = new ListSort.State(), professions = new ListSort.State();
        }

        void OpenOverview(string route, string selected = null, OverviewOrders orders = null)
        {
            orders ??= new OverviewOrders();
            ReadReport(route, view => {
                page.Clear();
                var veil = new VisualElement { name = "national-overview" };
                page.Add(veil);
                BindBack(veil, Previous);
                veil.styleSheets.Add(Resources.Load<StyleSheet>("NationalOverview"));
                var frame = GBox(veil, "folio");
                veil.RegisterCallback<GeometryChangedEvent>(e => {
                    float scale = Mathf.Min(1f, e.newRect.width / 1172f, e.newRect.height / 686f);
                    frame.style.scale = new Scale(new Vector3(scale, scale, 1));
                });
                bool budget = route == "budget", census = route == "population";
                var head = GBox(frame, "masthead");
                head.style.backgroundImage = Lacquer();
                var banner = GBox(head, "mural frontage");
                banner.pickingMode = PickingMode.Ignore;
                banner.style.backgroundImage = Painting(budget ? "bn-bank" : census ? "bn-workers" : "bn-laboratory", true);
                Art(head, budget ? "ui-ic-coin" : census ? "ui-ic-people" : "tc-production", 58, 58).AddToClassList("crest");
                var brand = GBox(head, "brand");
                GLabel(brand, "N A T I O N A L    R E P O R T S", "overline");
                GLabel(brand, budget ? "The Treasury" : census ? "The National Census" : "The Academy", "display");
                var nav = GBox(head, "rail");
                foreach (var key in new[] { "budget", "population", "research" })
                {
                    var tab = GButton(nav, key == "budget" ? "Budget" : key == "population" ? "Population" : "Technology",
                        () => { if (key != route) OpenOverview(key); });
                    tab.name = "overview-" + key;
                    tab.EnableInClassList("chosen", key == route);
                }
                var close = GButton(head, "×", Desk);
                close.tooltip = "Close";
                close.AddToClassList("dismiss");
                var canvas = GBox(frame, "canvas");
                var foot = GBox(frame, "foot");
                GLabel(foot, budget ? "Select an entry to inspect its share of this week’s accounts." :
                    census ? "Choose a stratum to inspect its professions." : "Choose a discovery to explore its research path.", "caption");
                var previous = refreshVisit?.content;
                void Select(string key) => selected = key;
                GButton(foot, "Back", Previous).tooltip = "Back";
                var full = GButton(foot, budget ? "Taxes and spending" : census ? "Population details" : "Open technology tree",
                    () => Open(route, budget ? "overview" : census ? null : selected));
                full.name = "overview-details";
                full.AddToClassList("primary");
                if (budget) TreasuryOverview(canvas, view, selected, Select, orders);
                else if (census) CensusOverview(canvas, view, selected, Select, orders);
                else AcademyOverview(canvas, view, selected, Select);
                if (previous != null)
                {
                    var offsets = previous.Query<ScrollView>().ToList().Select(v => v.scrollOffset).ToArray();
                    var lists = veil.Query<ScrollView>().ToList();
                    for (int i = 0; i < Math.Min(offsets.Length, lists.Count); i++)
                    {
                        var list = lists[i];
                        var offset = offsets[i];
                        list.schedule.Execute(() => list.scrollOffset = offset);
                    }
                }
                Frame(route, () => OpenOverview(route, selected, orders), "overview");
            });
        }

        static VisualElement GBox(VisualElement parent, string classes)
        {
            var element = new VisualElement();
            foreach (string tag in classes.Split(' ')) element.AddToClassList(tag);
            parent.Add(element);
            return element;
        }

        static Label GLabel(VisualElement parent, string text, string role)
        {
            var label = new Label(text);
            label.pickingMode = PickingMode.Ignore;
            label.AddToClassList(role);
            if (role == "display" || role == "figure" || role == "hero")
                label.style.unityFontDefinition = FontDefinition.FromFont(displayFace);
            parent.Add(label);
            return label;
        }

        static Button GButton(VisualElement parent, string text, Action action)
        {
            var control = new Button(action) { text = text };
            parent.Add(control);
            return control;
        }

        static ScrollView GScroll(VisualElement host)
        {
            var scroll = new ScrollView(ScrollViewMode.Vertical);
            scroll.horizontalScrollerVisibility = ScrollerVisibility.Hidden;
            scroll.AddToClassList("scroller");
            host.Add(scroll);
            return scroll;
        }

        static void GMural(VisualElement host, string key)
        {
            var art = GBox(host, "mural");
            art.style.backgroundImage = Painting(key, true);
            art.pickingMode = PickingMode.Ignore;
            art.SendToBack();
        }

        static void GBar(VisualElement host, double ratio, string color)
        {
            var track = GBox(host, "groove");
            var fill = GBox(track, "ink " + color);
            fill.style.width = Length.Percent(100 * Mathf.Clamp01((float)ratio));
        }

        static void GStat(VisualElement parent, string label, string value, string icon)
        {
            var block = GBox(parent, "stat");
            Art(block, icon, 33, 33);
            var words = GBox(block, "words");
            GLabel(words, label, "overline");
            GLabel(words, value, "figure");
        }

        void TreasuryOverview(VisualElement canvas, JObject view, string initial, Action<string> select, OverviewOrders orders)
        {
            if (!(view["fiscal"] is JObject f) || !(view["books"] is JObject book))
            {
                GLabel(canvas, "Budget unavailable for this country.", "subhead");
                return;
            }
            string[] labels = { "Head tax", "Land tax", "Duties", "Profit tax", "Income tax", "Tariffs", "Stamp duties and fees", "Minting" };
            var income = f["taxWeek"].Values<double>().Concat(new[] { (double)book["levy"], (double)book["mint"] }).ToArray();
            var expenses = f["spendWeek"].Values<double>().ToArray();
            var names = book["lines"].Select(x => (string)x["label"]).ToArray();
            string Pounds(double n) => n < 0 ? $"−£{Math.Abs(n):N2}" : $"£{n:N2}";
            var sums = GBox(canvas, "summary");
            GStat(sums, "WEEKLY RECEIPTS", Pounds(income.Sum()), "ui-ic-coin");
            GStat(sums, "WEEKLY OUTLAYS", Pounds(expenses.Sum()), "ui-ic-crane");
            GStat(sums, "NET PER WEEK", Pounds(income.Sum() - expenses.Sum()), "ui-ic-book");
            var ledger = GBox(canvas, "split");
            var a = GBox(ledger, "account");
            var b = GBox(ledger, "account");
            var detail = GBox(ledger, "receipt");
            Button selected = null;
            void Inspect(Button row, string title, double amount, double total, bool paid)
            {
                selected?.RemoveFromClassList("chosen");
                select(row.name);
                selected = row;
                selected.AddToClassList("chosen");
                detail.Clear();
                var picture = GBox(detail, "vignette");
                GMural(picture, title.StartsWith("Universities") || title == "Research" ? "bn-laboratory" : paid ? "bn-factory" : "bn-bank");
                GLabel(detail, "CAMPAIGN FIGURES", "overline");
                GLabel(detail, title, "subhead");
                var figure = GLabel(detail, Pounds(amount), "hero");
                if (figure.text.Length > 13) figure.style.fontSize = 24;
                GLabel(detail, paid ? "Weekly expense" : "Weekly receipt", "muted");
                GBar(detail, total > 0 ? amount / total : 0, paid ? "rust" : "jade");
                GLabel(detail, total > 0 ? $"{amount / total:P1} of {Pounds(total)}" : "No share to calculate this week.", "copy");
                GButton(detail, !paid && row.name == "income-5" ? "Manage tariffs" : "Open budget",
                    () => { if (!paid && row.name == "income-5") Open("trade"); else Open("budget", "overview"); });
            }
            void Column(VisualElement host, string title, string[] keys, double[] values, bool paid)
            {
                GLabel(host, title, "subhead");
                var ordering = new SortRows<int>((j,k)=>j<keys.Length?keys[j]:"Line "+(j+1),(j,k)=>values[j],paid?orders.expenses:orders.revenue);
                ordering.Strip(host,("name","Entry",false),("amount","Amount",true));
                var list = GScroll(host);
                double total = values.Sum();
                foreach (int j in Enumerable.Range(0, values.Length))
                {
                    string key = j < keys.Length ? keys[j] : "Line " + (j + 1);
                    double amount = values[j];
                    var row = GButton(list, "", () => { });
                    ordering.Add(j,row);
                    row.AddToClassList("amount");
                    row.name = (paid ? "expense-" : "income-") + j;
                    var top = GBox(row, "amountline");
                    GLabel(top, key, "key").style.unityTextAlign = TextAnchor.MiddleLeft;
                    GLabel(top, Pounds(amount), "money");
                    row.tooltip = key + "  ·  " + Pounds(amount) + " this week";
                    GBar(row, total > 0 ? amount / total : 0, paid ? "rust" : "jade");
                    row.clicked += () => Inspect(row, key, amount, total, paid);
                    if (selected == null || initial == row.name) Inspect(row, key, amount, total, paid);
                }
                ordering.Restore();
            }
            Column(a, "National revenue", labels, income, false);
            Column(b, "National expenses", names, expenses, true);
        }

        void CensusOverview(VisualElement canvas, JObject view, string initial, Action<string> select, OverviewOrders orders)
        {
            var report = view["report"];
            if (!(report?["strata"] is JArray groups) || groups.Count == 0)
            {
                GLabel(canvas, "The census has no strata to display.", "subhead");
                return;
            }
            var summary = GBox(canvas, "summary");
            var totals = report["totals"];
            GStat(summary, "POPULATION", ReportHeads(totals["people"]), "ui-ic-people");
            GStat(summary, "STANDARD OF LIVING", (string)report["standard"] + "   " + ((double?)report["living"])?.ToString("N1"), "ui-ic-level");
            GStat(summary, "JOBLESS", ReportHeads(totals["jobless"]), "ui-ic-worker");
            var gallery = GBox(canvas, "split");
            var portraits = GBox(gallery, "portraits");
            var register = GBox(gallery, "register");
            Button active = null;
            void Pick(Button card, JToken group)
            {
                active?.RemoveFromClassList("chosen");
                select(card.name);
                active = card;
                card.AddToClassList("chosen");
                register.Clear();
                GLabel(register, "PROFESSIONS", "overline");
                GLabel(register, group["name"] + " strata", "subhead");
                var professions = new SortRows<JToken>((x,k)=>(string)x[k],(x,k)=>(double?)x[k]??double.NaN,orders.professions);
                professions.Strip(register,("name","Profession",false),("heads","People",true),("wage","Wage",true));
                var list = GScroll(register);
                var jobs = group["profs"].OrderByDescending(x => (double?)x["heads"]).ToList();
                if (jobs.Count == 0) GLabel(list, "No professions recorded.", "copy");
                foreach (var job in jobs)
                {
                    var line = GBox(list, "job");
                    professions.Add(job,line);
                    Art(line, "pf-" + job["id"], 38, 38);
                    var text = GBox(line, "words");
                    GLabel(text, (string)job["name"], "key");
                    GLabel(text, ReportHeads(job["heads"]) + " people", "muted");
                    GLabel(line, ReportMoney(job["wage"]), "money");
                }
                professions.Restore();
            }
            foreach (var group in groups)
            {
                string id = (string)group["id"];
                var card = GButton(portraits, "", () => { });
                card.name = "census-" + id;
                card.AddToClassList("portrait");
                var image = GBox(card, "cameo");
                string key = id == "lower" ? "pt-grange" : id == "middle" ? "pt-reform_clubs" : "pt-squires";
                GMural(image, key);
                GLabel(card, group["name"] + " strata", "subhead");
                GLabel(card, ReportHeads(group["people"]), "figure");
                GLabel(card, group["standard"] + "  ·  " + ((double?)group["living"])?.ToString("N1"), "muted");
                GBar(card, (double?)group["fed"] ?? 0, "jade");
                GLabel(card, "Food needs met   " + ReportRate(group["fed"]), "copy");
                card.clicked += () => Pick(card, group);
                if (active == null || initial == card.name) Pick(card, group);
            }
        }

        void AcademyOverview(VisualElement canvas, JObject view, string initial, Action<string> select)
        {
            if (!(view["research"]?["techs"] is JArray rows) || rows.Count == 0)
            {
                GLabel(canvas, "No research records.", "subhead");
                return;
            }
            var index = rows.ToDictionary(t => (string)t["id"]);
            var catalog = view["research"]["catalog"] as JObject;
            JToken Info(string id) => catalog?[id] ?? setup.Tables.Find("techs", id);
            string Name(string id) => ((string)Info(id)?["name"] ?? id).Split('[')[0].Trim();
            string Branch(string id) => (string)Info(id)?["branch"] ?? "P";
            string Status(string id) => (bool)index[id]["known"] ? "Known" :
                (string)view["research"]["studying"] == id ? "Studying" :
                (bool)index[id]["open"] ? "Available" : "Locked";
            string[] Needs(string id) => index[id]["needs"].Values<string>().Where(index.ContainsKey).ToArray();
            string[] Next(string id) => index.Keys.Where(k => Needs(k).Contains(id)).ToArray();
            string Icon(string id) => Branch(id) == "P" ? "tc-production" : Branch(id) == "T" ? "tc-statecraft" : "tc-society";
            var toolbar = GBox(canvas, "summary");
            var content = GBox(canvas, "split");
            var diagram = GBox(content, "diagram");
            var inspector = GBox(content, "register");
            var disciplines = new Dictionary<string, Button>();
            string FocusIn(string branch) => index.Keys.Where(k => Branch(k) == branch)
                .OrderByDescending(k => Math.Min(3, Needs(k).Length) + Math.Min(3, Next(k).Length))
                .ThenBy(Name).FirstOrDefault();
            void FocusTech(string id)
            {
                select(id);
                foreach (var pair in disciplines)
                    pair.Value.EnableInClassList("chosen", pair.Key == Branch(id));
                diagram.Clear();
                inspector.Clear();
                GMural(diagram, "bg-techtree");
                var from = Needs(id);
                var to = Next(id);
                // Columns have fixed logical centres. Extra links remain in the inspector.
                float Y(int number, int count) => 228 + (number - (count - 1) / 2f) * 112;
                var routes = GBox(diagram, "routes");
                routes.pickingMode = PickingMode.Ignore;
                routes.generateVisualContent += context => {
                    var pen = context.painter2D;
                    pen.lineWidth = 2;
                    pen.strokeColor = new Color32(214, 181, 111, 255);
                    void Link(float x1, float y1, float x2, float y2)
                    {
                        float middle = (x1 + x2) / 2;
                        pen.BeginPath();
                        pen.MoveTo(new Vector2(x1, y1));
                        pen.BezierCurveTo(new Vector2(middle, y1), new Vector2(middle, y2), new Vector2(x2, y2));
                        pen.Stroke();
                    }
                    for (int j = 0; j < Math.Min(3, from.Length); j++)
                        Link(208, Y(j, Math.Min(3, from.Length)), 290, 228);
                    for (int j = 0; j < Math.Min(3, to.Length); j++)
                        Link(480, 228, 562, Y(j, Math.Min(3, to.Length)));
                };
                void Node(string key, float x, float y, bool center)
                {
                    var button = GButton(diagram, "", () => FocusTech(key));
                    button.name = "study-" + key;
                    button.tooltip = Name(key) + " · " + Status(key);
                    button.AddToClassList("node");
                    button.EnableInClassList("chosen", center);
                    button.style.left = x;
                    button.style.top = y - 39;
                    Art(button, Icon(key), 38, 38);
                    var copy = GBox(button, "words");
                    GLabel(copy, Name(key), "nodename");
                    var state = GLabel(copy, Status(key), "muted");
                    state.AddToClassList(Status(key).ToLowerInvariant());
                }
                Node(id, 290, 228, true);
                for (int j = 0; j < Math.Min(3, from.Length); j++) Node(from[j], 18, Y(j, Math.Min(3, from.Length)), false);
                for (int j = 0; j < Math.Min(3, to.Length); j++) Node(to[j], 562, Y(j, Math.Min(3, to.Length)), false);
                var legend = GBox(diagram, "legend");
                foreach (var word in new[] { "REQUIRES", "SELECTED", "LEADS TO" }) GLabel(legend, word, "overline");
                GLabel(diagram, "Up to three links per side    ·    All direct links at right", "legendnote");
                var image = GBox(inspector, "bookplate");
                GMural(image, "bn-laboratory");
                GLabel(inspector, Name(id), "subhead");
                GLabel(inspector, Status(id) + "   ·   Cost " + ((double?)index[id]["cost"])?.ToString("N1"), "copy");
                var list = GScroll(inspector);
                void Section(string label, string[] keys)
                {
                    GLabel(list, label, "overline");
                    if (keys.Length == 0) GLabel(list, "None", "muted");
                    foreach (string key in keys)
                        GButton(list, Name(key) + "  ·  " + Status(key), () => FocusTech(key)).AddToClassList("link");
                }
                Section("REQUIRES", from);
                Section("LEADS TO", to);
            }
            GLabel(toolbar, "Explore a branch", "subhead");
            foreach (var branch in new[] { "P", "T", "S" })
            {
                string start = FocusIn(branch);
                var b = GButton(toolbar, branch == "P" ? "Production" : branch == "T" ? "Transport and money" : "Society", () => FocusTech(start));
                b.name = "branch-" + branch;
                b.SetEnabled(start != null);
                disciplines.Add(branch, b);
            }
            var current = initial ?? (string)view["research"]["studying"];
            FocusTech(current != null && index.ContainsKey(current) ? current : FocusIn("P") ?? index.Keys.First());
        }
    }
}
