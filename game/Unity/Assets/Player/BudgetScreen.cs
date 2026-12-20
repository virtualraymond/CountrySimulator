using System;
using System.Globalization;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public static class BudgetScreen
    {
        static readonly Color Cream = new Color32(242, 233, 210, 255);
        static readonly Color Gold = new Color32(233, 193, 126, 255);
        static readonly Color Ink = new Color32(21, 34, 44, 255);
        static readonly Color Paper = new Color32(235, 230, 215, 255);
        static readonly string[] Taxes = { "head", "land", "duty", "profit", "income" };
        static readonly string[] Names = { "Head tax", "Land tax", "Duties", "Profit tax", "Income tax" };
        static readonly string[] Tech = { "S-AD1", "S-AD1", "T-28", "T-36", "T-42" };
        static readonly string[] Spending = { "Administration", "Universities and trade schools", "Health", "Police",
            "Subsidies", "Infrastructure", "Government construction", "Relief payments", "Works programme",
            "Interest on bonds", "Debt repayment", "Food guarantees", "Subventions", "Political costs",
            "Nationalisation", "Bank rescues", "Patent licences", "Embassies" };

        static VisualElement Row(VisualElement parent)
        {
            var row = new VisualElement();
            row.style.flexDirection = FlexDirection.Row;
            row.style.flexWrap = Wrap.Wrap;
            row.style.alignItems = Align.Center;
            row.style.marginTop = 5;
            parent.Add(row);
            return row;
        }

        static Label Text(VisualElement parent, string value, int size = 16, bool heading = false)
        {
            var label = new Label(value);
            label.style.color = heading ? Gold : Cream;
            label.style.fontSize = size;
            label.style.whiteSpace = WhiteSpace.Normal;
            label.style.marginTop = heading ? 13 : 4;
            label.style.marginBottom = 4;
            label.style.flexGrow = 1;
            parent.Add(label);
            return label;
        }

        static Button Button(VisualElement parent, string label, Action click)
        {
            var button = new Button(click) { text = label };
            button.style.color = Ink;
            button.style.backgroundColor = Paper;
            button.style.fontSize = 15;
            button.style.minHeight = 30;
            button.style.minWidth = 50;
            parent.Add(button);
            return button;
        }

        static JToken Slot(JObject f, string key, int i) =>
            f[key] is JArray list && i < list.Count ? list[i] : null;

        static bool Flag(JToken token) => token != null && token.Type != JTokenType.Null && (bool)token;
        static string Money(JToken amount) => (double?)amount is double v ? $"£{v:N2}" : "—";

        public static void Show(VisualElement root, GameTables tables, JObject view, Action<JObject> issue, Action back)
        {
            var panel = new VisualElement();
            panel.style.backgroundColor = Ink;
            panel.style.paddingLeft = 12;
            panel.style.paddingRight = 12;
            panel.style.paddingBottom = 24;
            root.Add(panel);
            string nation = (string)view["nation"];
            var header = Row(panel);
            Text(header, "National budget", 28, true);
            Button(header, "Back", back);
            Text(panel, $"Treasury {Money(view["treasury"])}     ·     Debt {Money(view["debt"])}", 19);
            if (view["result"]?.Type == JTokenType.String && !string.IsNullOrEmpty((string)view["result"]))
                Text(panel, (string)view["result"], 16, true);
            if (!(view["fiscal"] is JObject f) || string.IsNullOrEmpty(nation))
            {
                Text(panel, "The budget is unavailable for this nation.");
                return;
            }
            Text(panel, "Amounts show last week’s receipts and payments. New orders take effect when the week settles.");
            void Send(string kind, object args, Label feedback, string summary)
            {
                feedback.text = "Queued · " + summary;
                issue(new JObject { ["kind"] = kind, ["nation"] = nation, ["args"] = JObject.FromObject(args) });
            }

            void Switch(string title, bool enabled, string kind, Func<bool, object> args, bool locked = false)
            {
                var row = Row(panel);
                var status = Text(row, title + (enabled ? " · On" : " · Off"));
                var button = Button(row, enabled ? "Switch off" : "Switch on", () =>
                    Send(kind, args(!enabled), status, title + (enabled ? " off" : " on")));
                button.SetEnabled(!locked);
            }

            void Rate(string title, double current, double min, double max, double step, string command,
                Func<double, object> args, bool percent = true)
            {
                double scale = percent ? 100 : 1;
                string Format(double x) => (x * scale).ToString("0.####", CultureInfo.InvariantCulture);
                string Display(double x) => percent ? Format(x) + "%" : "£" + Format(x);
                var row = Row(panel);
                Text(row, title + " · " + Display(current));
                var field = new TextField { value = Format(current), maxLength = 12 };
                field.style.width = 87;
                field.style.fontSize = 16;
                field.style.color = Ink;
                var input = field.Q(className: "unity-base-field__input");
                if (input != null) { input.style.color = Ink; input.style.backgroundColor = Paper; }
                var note = new Label();
                note.style.color = Gold;
                note.style.fontSize = 14;
                note.style.whiteSpace = WhiteSpace.Normal;
                bool Read(out double x)
                {
                    bool valid = double.TryParse(field.value.Replace(',', '.'), NumberStyles.AllowDecimalPoint,
                        CultureInfo.InvariantCulture, out double value);
                    x = value / scale;
                    if (valid && x >= min && x <= max) return true;
                    note.text = $"Enter a value from {Display(min)} to {Display(max)}.";
                    return false;
                }
                void Adjust(double delta)
                {
                    if (!Read(out var value)) return;
                    field.value = Format(Math.Max(min, Math.Min(max, value + delta)));
                }
                Button(row, "−", () => Adjust(-step));
                row.Add(field);
                Button(row, "+", () => Adjust(step));
                Button(row, percent ? "Set %" : "Set £", () => {
                    if (Read(out var value)) Send(command, args(value), note, title + " " + Display(value));
                });
                field.RegisterValueChangedCallback(_ => note.text = $"Range {Display(min)} – {Display(max)}");
                panel.Add(note);
            }

            if (f["autoBudget"] != null)
                Switch("Automatic budget", Flag(f["autoBudget"]), "set_auto_budget", on => new { on });
            if (Flag(f["autoBudget"])) Text(panel, "The Treasury desk can revise tax, spending and repayment orders each week.");
            Text(panel, "Taxes", 22, true);
            Text(panel, "Switching a tax on for the first time may require a budget act.");
            for (int i = 0; i < Taxes.Length; i++)
            {
                string tax = Taxes[i];
                var flag = Slot(f, "on", i);
                if (flag == null) continue;
                bool enabled = Flag(flag);
                bool locked = !enabled && Slot(f, "open", i) != null && !Flag(Slot(f, "open", i));
                string name = Names[i] + " · " + Money(Slot(f, "taxWeek", i));
                if (locked)
                {
                    var technology = (string)tables.Find("techs", Tech[i])?["name"] ?? Tech[i];
                    Text(panel, name + " · Requires " + technology);
                    continue;
                }
                Switch(name, enabled, "set_tax_on", on => new { tax, on });
                if (!enabled) continue;
                if (tax == "income")
                {
                    string[] bands = { "lower", "middle", "upper" };
                    double[] min = { 0, .03, .05 }, max = { .05, .10, .20 };
                    for (int j = 0; j < bands.Length; j++)
                    {
                        string band = bands[j];
                        if ((double?)Slot(f, "band", j) is double current)
                            Rate(char.ToUpperInvariant(band[0]) + band.Substring(1) + " incomes", current, min[j], max[j], .005,
                                "set_tax", rate => new { tax, band, rate });
                    }
                }
                else if (tax == "duty")
                {
                    foreach (string good in new[] { "sugar", "tea", "coffee", "tobacco", "liquor", "wine" })
                    {
                        int g = tables["goods"].IndexOf(good);
                        if (g >= 0 && (double?)Slot(f, "duty", g) is double current)
                            Rate((string)tables["goods"][g]["name"] ?? good, current, 0, .5, .005,
                                "set_duty", rate => new { good, rate });
                    }
                }
                else if ((double?)Slot(f, "rate", i) is double value)
                {
                    bool profit = tax == "profit";
                    Rate(profit ? "Rate" : tax == "head" ? "Per head each year" : "Per worker each year",
                        value, 0, profit ? .2 : tax == "head" ? 1.5 : 1, profit ? .005 : .05,
                        "set_tax", rate => new { tax, rate }, profit);
                }
            }
            Text(panel, "Tariffs · " + Money(Slot(f, "taxWeek", 5)) + " · Set by good in Trade");
            Text(panel, "Spending", 22, true);
            bool forced = Flag(f["forced"]);
            double cap = forced ? .8 : (double?)f["cap"] ?? 1;
            Text(panel, forced ? "Forced budget · Funding capped at 80%. The works programme cannot start."
                : $"Funding limit under current law · {cap:P0}");
            foreach (var item in new[] { (0, "admin"), (1, "education"), (5, "infra"), (7, "relief") })
                if ((double?)Slot(f, "level", item.Item1) is double current)
                    Rate(Spending[item.Item1] + " · " + Money(Slot(f, "spendWeek", item.Item1)),
                        current, 0, cap, .1, "set_spending", level => new { line = item.Item2, level });
            if ((double?)f["pace"] is double pace)
                Rate("Debt repaid per month", pace, 0, .03, .001, "set_repay", amount => new { pace = amount });
            Text(panel, "Construction and employment", 21, true);
            bool paused = (int?)f["worksPaused"] == 1;
            bool auto = Flag(f["worksAutoPause"]);
            bool stopped = auto && (double?)view["treasury"] <= 0;
            var build = Row(panel);
            var status = Text(build, "Government construction · " + Money(Slot(f, "spendWeek", 6)) +
                (paused ? " · Paused" : stopped ? " · Paused automatically" : " · Active"));
            Button(build, paused ? "Resume all" : "Pause all", () =>
                Send("set_works_pause", new { paused = !paused }, status, paused ? "Resume construction" : "Pause construction"));
            Switch("Pause when the treasury is empty", auto, "set_works_autopause", on => new { on });
            if (stopped) Text(panel, "To resume, replenish the treasury or switch automatic pausing off.");
            bool works = Flag(f["works"]);
            Switch("Works programme · " + Money(Slot(f, "spendWeek", 8)), works, "set_works", on => new { on }, forced && !works);
            Text(panel, "The works programme borrows to hire unemployed workers.");
            Text(panel, "Other payments", 21, true);
            bool any = false;
            for (int i = 0; i < Spending.Length; i++)
            {
                if (i == 0 || i == 1 || i == 5 || i == 6 || i == 7 || i == 8) continue;
                var paid = Slot(f, "spendWeek", i);
                if (!((double?)paid > .005)) continue;
                Text(panel, Spending[i] + " · " + Money(paid));
                any = true;
            }
            if (!any) Text(panel, "No other payments this week.");
            Button(panel, "Back", back);
        }
    }
}
