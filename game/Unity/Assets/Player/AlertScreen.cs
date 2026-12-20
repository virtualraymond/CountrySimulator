using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        readonly List<JObject> feed = new List<JObject>();
        readonly Dictionary<string,int> snoozed = new Dictionary<string,int>();
        readonly Dictionary<string,int> dismissed = new Dictionary<string,int>();
        readonly Dictionary<string,int> hiddenRows = new Dictionary<string,int>();
        readonly HashSet<string> foldedAlerts = new HashSet<string>();
        bool allUrgent;
        int alertIndex;
        Button notices;

        void ReceiveAlerts(bool reset)
        {
            if (reset) { feed.Clear(); snoozed.Clear(); dismissed.Clear(); alertIndex = 0; hiddenRows.Clear(); foldedAlerts.Clear(); allUrgent = false; closedEvents.Clear(); }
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
            var live = session.View["standingFamine"] as JArray;
            var records = feed.AsEnumerable();
            if (live != null && live.Count > 0)
            {
                var fresh = live.OfType<JObject>().ToDictionary(a => (string)a["state"]);
                foreach (var pair in fresh)
                {
                    var previous = feed.LastOrDefault(a => (string)a["kind"] == "famine" && (string)a["state"] == pair.Key);
                    pair.Value["serial"] = (int?)previous?["serial"] ?? 0;
                    pair.Value["journalIndex"] = previous?["journalIndex"];
                }
                records = records.Where(a => (string)a["kind"] != "famine" || !fresh.ContainsKey((string)a["state"] ?? "")).Concat(fresh.Values);
            }
            return records.Where(a => {
                string kind = (string)a["kind"];
                if (kind == null || (hiddenRows.TryGetValue(AlertKey(a),out int through) && through >= (int)a["serial"]) || snoozed.ContainsKey(kind) ||
                    (dismissed.TryGetValue(kind, out int last) && last >= (int)a["serial"])) return false;
                var info = labels["alerts"][kind];
                return (bool?)info?["bar"] != false && now - ((int?)a["week"] ?? 0) <= ((int?)info?["keep"] ?? 4)
                    && (kind != "servants-dismissed" || ((double?)a["amount"] ?? 0) >= .05);
            }).OrderBy(a => (int)a["serial"]).GroupBy(a => (string)a["kind"]).OrderByDescending(g => (int?)labels["alerts"][g.Key]?["keep"] ?? 4)
              .ThenByDescending(g => (int)g.Last()["serial"]);
        }

        string Subject(JObject a)
        {
            if ((string)a["info"]?["text"] is string line) return line;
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

        static string AlertKey(JObject a) => (string)a["kind"] + "|" + (string)a["info"]?["key"];

        void OpenAlert(JToken lever)
        {
            var args = lever["args"];
            string tab = (string)args?["tab"];
            switch ((string)lever["screen"])
            {
                case "money":
                    if (tab == "budget") Open("budget");
                    else if (tab == "invest") Open("budget","capital");
                    else if ((string)args?["highlight"] == "crisisCard") Open("events");
                    else Open("debt",tab);
                    break;
                case "techtree": Open("research"); break;
                case "market": Open("markets"); break;
                case "state": Navigate("state",(string)args["state"]); break;
                case "building": Navigate("site",(string)args["building"]); break;
                case "trade": Open("trade",tab == "tariff" ? "tariffs" : tab == "overrides" ? "orders" : tab); break;
                case "population": Open("population",tab); break;
                default: Go((string)lever["screen"]); break;
            }
        }

        static Button AlertButton(VisualElement parent, string title, System.Action click)
        {
            var b = Control(parent,title,click);
            Enamel(b);
            b.style.fontSize = 13;
            b.style.paddingLeft = b.style.paddingRight = 8;
            b.style.height = StyleKeyword.Auto;
            b.style.whiteSpace = WhiteSpace.Normal;
            b.style.minHeight = 28;
            b.style.maxWidth = Length.Percent(98);
            b.style.marginTop = 3;
            return b;
        }

        void Relief(VisualElement box, JObject x)
        {
            Text(box,(string)x["summary"],14,true);
            Text(box,$"Cause: {x["text"]}. {x["recovery"]}.",13);
            foreach (var note in x["notes"]) Text(box,(string)note,13);
            if (!(x["best"] is JObject best)) { Text(box,"No order needed. It lifts by itself.",13); return; }
            Text(box,(string)best["tip"],13);
            foreach (var action in new[]{best}.Concat((x["also"] as JArray ?? new JArray()).OfType<JObject>()))
            {
                Button button = null;
                button = AlertButton(box,(string)action["label"],()=>{
                    if ((string)action["kind"] == "laws") { Open("laws"); return; }
                    if ((string)action["kind"] == "build") { DirectBuild((string)action["type"],(string)action["state"],(int?)action["size"] ?? 1); return; }
                    if (!(action["cmd"] is JObject command)) return;
                    var order = (JObject)command.DeepClone();
                    order["nation"] = session.View["nation"];
                    session.Issue(order);
                    button.text = "Queued · " + action["label"];
                    button.SetEnabled(false);
                });
                button.tooltip = (string)action["tip"];
            }
        }

        void Alerts(int offset = -1)
        {
            var panel = Panel();
            void Refresh(int start = -1) { Alerts(start); Frame("alerts"); }
            var top = Row(panel);
            AlertButton(top, offset < 0 ? "Recent news" : "Active alerts", () => Refresh(offset < 0 ? 0 : -1));
            AlertButton(top,"Log",()=>Navigate("log"));
            if (snoozed.Count > 0) AlertButton(top,$"Restore snoozed ({snoozed.Count})",()=>{ snoozed.Clear(); Refresh(); });
            if (offset >= 0)
            {
                if (offset > 0) AlertButton(top,"Newer",()=>Refresh(offset-50));
                if (feed.Count > offset + 50) AlertButton(top,"Older",()=>Refresh(offset+50));
                foreach (var a in feed.AsEnumerable().Reverse().Skip(offset).Take(50))
                {
                    Text(panel,$"Week {a["week"]}   ·   {a["info"]?["title"] ?? a["kind"]}",15,true);
                    Text(panel,Subject(a),14);
                }
                if (feed.Count == 0) Text(panel,"No news yet.");
                return;
            }
            var groups = ActiveAlerts().ToList();
            if (groups.Count == 0)
            {
                var scene = Art(panel,"bn-parliament",380,94);
                scene.style.width = Length.Percent(100);
                scene.scaleMode = ScaleMode.ScaleAndCrop;
                scene.style.opacity = .72f;
                Text(panel,"No active alerts.",17).style.unityTextAlign = TextAnchor.MiddleCenter;
            }
            int red = 0;
            foreach (var group in groups)
            {
                string kind = group.Key;
                var info = group.Last()["info"];
                string severity = (string)info?["sev"] ?? (string)labels["alerts"][kind]?["sev"];
                if (severity == "red" && ++red > 5 && !allUrgent) continue;
                string priority = severity == "red" ? "Urgent" : severity == "amber" ? "Warning" : "News";
                void Snooze() { snoozed[kind] = (int)session.View["week"] + 26; Refresh(); }
                var box = new VisualElement();
                panel.Add(box);
                box.style.flexShrink = 0;
                box.style.backgroundColor = (Color)new Color32(44,42,38,248);
                box.style.marginBottom = 7;
                Edge(box,new Color32(125,103,68,255),1,3);
                box.RegisterCallback<PointerDownEvent>(e=>{ if(e.button==1){ e.StopPropagation(); Snooze(); } });
                var rows = group.Reverse().GroupBy(AlertKey).Select(g=>g.First()).ToList();
                string title = (string)info?["title"] ?? kind.Replace('-',' ');
                string count = rows.Count > 1 ? $" ({rows.Count})" : group.Count() > 1 ? $" ×{group.Count()}" : "";
                var head = AlertButton(box,(foldedAlerts.Contains(kind) ? "› " : "⌄ ") + priority + " · " + title + count,()=>{
                    if (!foldedAlerts.Remove(kind)) foldedAlerts.Add(kind);
                    Refresh();
                });
                head.style.fontSize = 15;
                head.style.unityTextAlign = TextAnchor.MiddleLeft;
                head.style.paddingLeft = 32;
                var badge = Art(head,"ui-ic-" + ((string)info?["icon"] ?? "info"),18,18);
                badge.style.position = Position.Absolute;
                badge.style.left = 7;
                badge.pickingMode = PickingMode.Ignore;
                head.style.color = (Color)(severity=="red" ? new Color32(255,148,128,255) : severity=="amber" ? new Color32(235,197,123,255) : new Color32(192,223,236,255));
                head.tooltip = "Right-click to snooze this kind for 26 weeks";
                if (foldedAlerts.Contains(kind)) continue;
                foreach (var a in rows)
                {
                    var body = new VisualElement();
                    body.style.paddingLeft = body.style.paddingRight = 9;
                    box.Add(body);
                    var copy = Text(body,Subject(a),14);
                    copy.style.backgroundImage = Lacquer();
                    copy.style.paddingLeft = copy.style.paddingRight = 8;
                    copy.style.paddingTop = copy.style.paddingBottom = 5;
                    Edge(copy,new Color32(109,97,73,255),1,2);
                    var links = a["info"]?["levers"] as JArray;
                    var first = links?.FirstOrDefault();
                    if (first != null && (bool?)first["acts"] != true)
                    {
                        copy.tooltip = "Open " + first["label"];
                        copy.RegisterCallback<ClickEvent>(e=>{if (e.button==0) OpenAlert(first);});
                    }
                    if (a["triage"] is JObject x) Relief(body,x);
                    var buttons = Row(body);
                    if (kind=="event-card") AlertButton(buttons,"Events",()=>Open("events"));
                    if (links != null) foreach (var link in links)
                        if ((bool?)link["acts"] != true) AlertButton(buttons,(string)link["label"],()=>OpenAlert(link));
                    string why = a["triage"] != null ? "fed:"+a["state"] : a["journalIndex"] != null && a["journalIndex"].Type==JTokenType.Integer ? "alert:"+a["journalIndex"] : null;
                    if (why != null) AlertButton(buttons,"Why?",()=>Navigate("drawer",why));
                    AlertButton(buttons,"Dismiss",()=>{ hiddenRows[AlertKey(a)] = alertIndex; Refresh(); });
                }
                var actions = Row(box);
                AlertButton(actions,"Snooze 26 weeks",Snooze);
                if (rows.Count>1) AlertButton(actions,"Dismiss all",()=>{ dismissed[kind] = alertIndex; Refresh(); });
            }
            if (red>5) AlertButton(panel,allUrgent ? "Fewer urgent alerts" : $"{red-5} more urgent",()=>{ allUrgent=!allUrgent; Refresh(); });
        }
    }
}
