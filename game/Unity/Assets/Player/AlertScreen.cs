using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        readonly List<JObject> feed = new List<JObject>();
        readonly Dictionary<string,int> snoozed = new Dictionary<string,int>();
        readonly Dictionary<string,int> dismissed = new Dictionary<string,int>();
        int alertIndex;
        Button notices;

        void ReceiveAlerts(bool reset)
        {
            if (reset) { feed.Clear(); snoozed.Clear(); dismissed.Clear(); alertIndex = 0; }
            foreach (var a in session.View["alerts"].OfType<JObject>())
            {
                a["serial"] = ++alertIndex;
                feed.Add(a);
            }
            if (feed.Count > 3000) feed.RemoveRange(0, feed.Count - 3000);
            int week = (int)session.View["week"];
            foreach (var key in snoozed.Keys.Where(k => snoozed[k] <= week).ToList()) snoozed.Remove(key);
        }

        IEnumerable<IGrouping<string,JObject>> ActiveAlerts()
        {
            int now = (int)session.View["week"];
            return feed.Where(a => {
                string kind = (string)a["kind"];
                if (kind == null || snoozed.ContainsKey(kind) ||
                    (dismissed.TryGetValue(kind, out int last) && last >= (int)a["serial"])) return false;
                var info = labels["alerts"][kind];
                return (bool?)info?["bar"] != false && now - ((int?)a["week"] ?? 0) <= ((int?)info?["keep"] ?? 4)
                    && (kind != "servants-dismissed" || ((double?)a["amount"] ?? 0) >= .05);
            }).GroupBy(a => (string)a["kind"]).OrderByDescending(g => (int?)labels["alerts"][g.Key]?["keep"] ?? 4)
              .ThenByDescending(g => (int)g.Last()["serial"]);
        }

        string Subject(JObject a)
        {
            var parts = new List<string>();
            foreach (var p in a.Properties())
            {
                if (p.Name == "kind" || p.Name == "week" || p.Name == "serial" || !(p.Value is JValue value) || value.Value == null) continue;
                string table = p.Name == "tech" ? "techs" : p.Name + "s";
                string display = value.ToString();
                if (setup.Tables.Has(table))
                {
                    var rows = setup.Tables[table];
                    int index = value.Type == JTokenType.Integer ? (int)value : rows.IndexOf(display);
                    if (index >= 0 && index < rows.Count) display = (string)rows[index]["name"] ?? display;
                }
                else if (value.Type == JTokenType.Float) display = ((double)value).ToString("N3");
                parts.Add(p.Name + " " + display.Replace('_',' '));
            }
            return string.Join("   ·   ", parts);
        }

        static string AlertPanel(string link)
        {
            switch (link)
            {
                case "market": return "markets";
                case "interests": case "radicals": return "laws";
                case "techtree": return "research";
                case "paths": return "verdict";
                case "invest": return "construction";
                case "banks": case "credit": case "currency": return "debt";
                case "log": case "gazette": return "events";
                case "trade": case "budget": case "population": case "diplomacy":
                case "laws": case "workforce": case "verdict": case "debt": return link;
                default: return null;
            }
        }

        void Alerts(int offset = -1)
        {
            var panel = Panel();
            Text(panel, "Alerts and recent news", 28, true);
            var top = Row(panel);
            Control(top, "Campaign", Desk);
            Control(top, offset < 0 ? "Recent news" : "Active alerts", () => Alerts(offset < 0 ? 0 : -1));
            if (snoozed.Count > 0) Control(top, "Restore snoozed alerts", () => { snoozed.Clear(); Alerts(); });
            if (offset >= 0)
            {
                if (offset > 0) Control(top, "Newer", () => Alerts(offset - 50));
                if (feed.Count > offset + 50) Control(top, "Older", () => Alerts(offset + 50));
                foreach (var a in feed.AsEnumerable().Reverse().Skip(offset).Take(50))
                {
                    Text(panel, $"Week {a["week"]}   ·   {((string)a["kind"]).Replace('-', ' ')}", 19, true);
                    Text(panel, Subject(a));
                }
                if (feed.Count == 0) Text(panel, "No news yet.");
                return;
            }
            var groups = ActiveAlerts().ToList();
            if (groups.Count == 0) Text(panel, "No active alerts.");
            foreach (var group in groups)
            {
                string kind = group.Key;
                var info = labels["alerts"][kind];
                string severity = (string)info?["sev"];
                string priority = severity == "red" ? "Urgent" : severity == "amber" ? "Warning" : "News";
                var latest = group.Last();
                Text(panel, $"{priority}   ·   {kind.Replace('-', ' ')}   ×{group.Count()}   ·   Week {latest["week"]}", 20, true);
                Text(panel, Subject(latest));
                var buttons = Row(panel);
                var links = info?["links"]?.Values<string>().Select(AlertPanel).Where(x => x != null).Distinct() ?? Enumerable.Empty<string>();
                if (kind == "event-card") links = new[] { "events" };
                foreach (string link in links) Control(buttons, "Open " + link, () => Open(link));
                Control(buttons, "Snooze 26 weeks", () => { snoozed[kind] = (int)session.View["week"] + 26; Alerts(); });
                Control(buttons, "Dismiss", () => { dismissed[kind] = (int)latest["serial"]; Alerts(); });
            }
        }
    }
}
