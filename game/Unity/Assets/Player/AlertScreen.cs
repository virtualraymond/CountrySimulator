using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        // The Log keeps every note, including rivals. Status badges, the tutorial
        // and event-card links use the player's notes and continent-wide notices.
        readonly List<JObject> receivedNotes = new List<JObject>();
        IEnumerable<JObject> feed => receivedNotes.Where(a=>(bool?)a["mine"]!=false);

        bool VisibleNote(JObject note)
        {
            string kind=(string)note["kind"];
            int serial=(int)note["serial"];
            return kind!=null && !snoozed.ContainsKey(kind)
                && !(dismissed.TryGetValue(kind,out int last) && last>=serial)
                && !(hiddenRows.TryGetValue(AlertKey(note),out int through) && through>=serial);
        }
        IEnumerable<JObject> JournalFeed() => receivedNotes.Where(VisibleNote);
        readonly Dictionary<string,int> snoozed = new Dictionary<string,int>();
        readonly Dictionary<string,int> dismissed = new Dictionary<string,int>();
        readonly Dictionary<string,int> hiddenRows = new Dictionary<string,int>();
        readonly HashSet<string> foldedAlerts = new HashSet<string>();
        bool allUrgent;
        int alertIndex;
        Button notices;

        void ReceiveAlerts(bool reset)
        {
            if (reset) { receivedNotes.Clear(); snoozed.Clear(); dismissed.Clear(); alertIndex = 0; hiddenRows.Clear(); foldedAlerts.Clear(); foldedAlerts.UnionWith(PlayerPrefs.GetString("Ledger.AlertFolds","").Split(',').Where(k=>k.Length>0)); allUrgent = false; closedEvents.Clear(); }
            foreach (var a in session.View["alerts"].OfType<JObject>())
            {
                a["serial"] = ++alertIndex;
                // A child token keeps its whole weekly report alive through Parent.
                // Retain only the alert, including its journal index and display serial.
                receivedNotes.Add((JObject)a.DeepClone());
            }
            if (receivedNotes.Count > 3000) receivedNotes.RemoveRange(0, receivedNotes.Count - 3000);
            int week = (int)session.View["week"];
            foreach (var key in snoozed.Keys.Where(k => snoozed[k] <= week).ToList()) snoozed.Remove(key);
            repaintSituation?.Invoke();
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
                if (!VisibleNote(a)) return false;
                var info = labels["alerts"][kind];
                return (bool?)info?["bar"] != false && now - ((int?)a["week"] ?? 0) <= ((int?)info?["keep"] ?? 4)
                    && (kind != "servants-dismissed" || ((double?)a["amount"] ?? 0) >= .05);
            }).OrderBy(a => (int)a["serial"]).GroupBy(a => (string)a["kind"]).OrderByDescending(g => (int?)labels["alerts"][g.Key]?["keep"] ?? 4)
              .ThenByDescending(g => (int)g.Last()["serial"]);
        }

        string Subject(JObject a)
        {
            if((string)a["kind"]=="command-rejected")
            {
                string action=(string)a["command"] switch
                {
                    "buyLicence"=>"Technology licence", "setResearchAuto" or "researchQueue"=>"Research order",
                    "state_build" or "state_build_move" or "state_build_cancel"=>"Construction order",
                    "improveRelations"=>"Improve relations", "nudge"=>"Investment decision",
                    "set_method"=>"Production method change", "set_idle"=>"Building operation",
                    "set_works_pause" or "set_works_autopause" or "state_site_cancel"=>"Construction order",
                    "startCampaign" or "cancelCampaign" or "set_law"=>"Law change",
                    "nationalize"=>"Nationalisation", "issue_bond"=>"Bond issue",
                    "setTariff" or "setTariffLevel"=>"Tariff change",
                    _=>"Order"
                };
                bool licence=(string)a["command"]=="buyLicence";
                string reason=(string)a["code"] switch
                {
                    "patents" when licence=>"The seller’s country has no patent protection and cannot sell the licence.",
                    "refused" when licence=>"The seller is unwilling to license its technology.",
                    "known" when licence=>"We already know this technology.",
                    "needs" when licence=>"We do not meet the research requirements for this technology.",
                    "cash" when licence=>"The treasury could not cover the upfront licence payment.",
                    "tech"=>"The technology is unavailable or already known.",
                    "seller"=>"Choose another country to supply the licence.",
                    "range"=>"Choose a value within the allowed range.",
                    "duplicate"=>"This is already in effect.",
                    "quarter"=>"This was already changed this quarter.",
                    "no_river"=>"This method needs a river.",
                    "same_method"=>"The building already uses this method.",
                    "locked"=>"This option is still locked.",
                    "no_funds"=>"The treasury cannot cover the cost.",
                    "owners_no_funds"=>"The owners cannot afford to retool yet.",
                    "private_owners_choose"=>"The private owners choose this production method.",
                    "method_locked"=>"Research the required technology first.",
                    "nothing_idle"=>"All levels are already open.",
                    "nothing_open"=>"All levels are already idle.",
                    "no_project"=>"This project is no longer waiting in the queue.",
                    "stale"=>"The queue changed. Review it and try again.",
                    "edge"=>"The project is already at that end of the queue.",
                    "busy"=>"Another law is already being enacted.",
                    "no_campaign"=>"No law is being enacted.",
                    "not_own_state"=>"You do not control this state.",
                    "relations"=>"Relations with this country are too poor.",
                    "limit"=>"The limit has been reached.",
                    "off"=>"This option is switched off.",
                    _=>"Review the requirements before trying again."
                };
                return action+" declined. "+reason;
            }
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

        void Alerts(int offset = -1, ListSort newsSort = null)
        {
            var panel = Panel();
            void Refresh(int start = -1) { Alerts(start,newsSort); Frame("alerts"); }
            var top = Row(panel);
            AlertButton(top, offset < 0 ? "Recent news" : "Active alerts", () => Refresh(offset < 0 ? 0 : -1));
            AlertButton(top,"Log",()=>Navigate("log"));
            if (snoozed.Count > 0) AlertButton(top,$"Restore snoozed ({snoozed.Count})",()=>{ snoozed.Clear(); Refresh(); });
            if (offset >= 0)
            {
                var news=feed.Where(VisibleNote).ToList();
                newsSort ??= new ListSort();
                newsSort.Strip(panel,()=>Refresh(0),("week","Week",true),("title","Title",false),("subject","Subject",false));
                if (offset > 0) AlertButton(top,"Previous",()=>Refresh(offset-50));
                if (news.Count > offset + 50) AlertButton(top,"Next",()=>Refresh(offset+50));
                var ordered = newsSort.Apply(news.AsEnumerable().Reverse(),
                    (a,k)=>k=="subject"?Subject(a):(string)(a["info"]?["title"]??a["kind"]),(a,k)=>(double?)a[k]??0);
                foreach (var a in ordered.Skip(offset).Take(50))
                {
                    Text(panel,$"Week {a["week"]}   ·   {a["info"]?["title"] ?? a["kind"]}",15,true);
                    Text(panel,Subject(a),14);
                }
                if (news.Count == 0) Text(panel,"No news yet.");
                return;
            }
            AlertGroups(panel,()=>Refresh(),false);
        }

        VisualElement situationPopup;
        string situationSeverity;
        System.Action repaintSituation;

        void ToggleSituation(VisualElement anchor, string severity = null)
        {
            if (situationPopup != null)
            {
                bool same = severity == null || severity == situationSeverity;
                situationPopup.RemoveFromHierarchy();
                if (same) return;
            }
            situationSeverity = severity;
            var pop = situationPopup = new VisualElement();
            pop.style.position = Position.Absolute;
            var at = page.WorldToLocal(new Vector2(anchor.worldBound.center.x,anchor.worldBound.yMax));
            float width = Mathf.Min(355,page.layout.width - 20);
            pop.style.width = width;
            pop.style.left = Mathf.Clamp(at.x-width/2,10,page.layout.width-width-10);
            pop.style.top = at.y+5;
            pop.style.paddingLeft = pop.style.paddingRight = 8;
            pop.style.backgroundColor = (Color)new Color32(38,35,31,253);
            Edge(pop,new Color32(174,140,83,255),1,3);
            page.Add(pop);
            var bar = Row(pop);
            bar.style.marginBottom = 4;
            Text(bar,"Current Situation",16).style.flexGrow=1;
            BindBack(pop,pop.RemoveFromHierarchy);
            Seal(bar,"ui-ic-back","Back",26,pop.RemoveFromHierarchy);
            AlertButton(bar,"Alerts",()=>Go("alerts"));
            var scroll = new ScrollView();
            scroll.style.maxHeight = Mathf.Max(120,page.layout.height-at.y-72);
            pop.Add(scroll);
            void Outside(PointerDownEvent e)
            {
                var p = new Vector2(e.position.x,e.position.y);
                if (!pop.worldBound.Contains(p) && !anchor.worldBound.Contains(p)) pop.RemoveFromHierarchy();
            }
            page.RegisterCallback<PointerDownEvent>(Outside,TrickleDown.TrickleDown);
            pop.RegisterCallback<DetachFromPanelEvent>(e=>{
                if (e.target!=pop) return;
                page.UnregisterCallback<PointerDownEvent>(Outside,TrickleDown.TrickleDown);
                repaintSituation = null;
                situationPopup = null;
            });
            void Paint()
            {
                var position = scroll.scrollOffset;
                scroll.Clear();
                AlertGroups(scroll,Paint,true);
                if (snoozed.Count > 0) AlertButton(scroll,$"Restore snoozed ({snoozed.Count})",()=>{snoozed.Clear();Paint();});
                Decorate(pop);
                scroll.schedule.Execute(()=>scroll.scrollOffset=position);
            }
            repaintSituation = Paint;
            Paint();
            if (severity!=null) scroll.schedule.Execute(()=>{
                var target = scroll.Q("alert-"+severity);
                if (target!=null) scroll.scrollOffset = new Vector2(0,target.layout.y);
            });
        }

        // Detached layout fixtures never enter the campaign feed or journal.
        static bool JournalPreview(string route) =>
            System.Environment.GetEnvironmentVariable("LEDGER_UI_ROUTE")==route &&
            System.Environment.GetCommandLineArgs().Contains("-ledgerLayoutCheck");

        static IEnumerable<IGrouping<string,JObject>> AlertSamples()
        {
            object Link(string screen,string label,string tab=null) => new {screen,label,args=new {tab}};
            JObject Note(string kind,string title,string icon,string sev,string text,params object[] levers) =>
                JObject.FromObject(new {kind,serial=-1,info=new {title,icon,sev,text,levers,key=kind}});
            return new[]{
                Note("panic","Bank Panic","broken-bank","red",
                    "Panic in Free City of Yorsevholm's banks: a year's losses are 25% of their capital",
                    Link("money","Crisis cards","credit"),Link("money","Bank rate","credit"),Link("money","Banks","banks")),
                Note("gold-drain","Gold Drain","gold","amber",
                    "Gold drain in Free City of Yorsevholm: the vault lost 43% in 13 weeks",
                    Link("money","Currency","currency"),Link("money","Bank rate","credit"),Link("trade","Trade")),
                Note("research-idle","Unused Innovation","rp","amber",
                    "Innovation in Free City of Yorsevholm is unused: nothing to study",Link("techtree","Technology"))
            }.GroupBy(a=>(string)a["kind"]);
        }

        void AlertGroups(ScrollView panel, System.Action Refresh, bool compact)
        {
            bool preview = !compact && JournalPreview("alerts-populated");
            if (preview) Text(panel,"Layout preview · Sample alerts",13,true);
            var groups = (preview ? AlertSamples() : ActiveAlerts()).ToList();
            if (groups.Count == 0)
            {
                var scene = Art(panel,"bn-port",380,94);
                scene.style.width = Length.Percent(100);
                scene.scaleMode = ScaleMode.ScaleAndCrop;
                scene.style.opacity = .72f;
                Text(panel,"No active alerts.",17).style.unityTextAlign = TextAnchor.MiddleCenter;
            }
            var order = new SortRows<(string title,int severity,int count)>((x,k)=>x.title,(x,k)=>k=="count"?x.count:x.severity,ReportOrder(panel,"alert-groups"));
            if (groups.Count>1) order.Strip(panel,("title","Alert",false),("severity","Priority",true),("count","Count",true));
            int red = 0;
            foreach (var group in groups)
            {
                string kind = group.Key;
                var info = group.Last()["info"];
                string severity = (string)info?["sev"] ?? (string)labels["alerts"][kind]?["sev"];
                if (!compact && severity == "red" && ++red > 5 && !allUrgent) continue;
                string priority = severity == "red" ? "Urgent" : severity == "amber" ? "Warning" : "News";
                void Snooze() { snoozed[kind] = (int)session.View["week"] + 26; Refresh(); }
                var box = new VisualElement();
                box.name = "alert-"+severity;
                panel.Add(box);
                box.style.flexShrink = 0;
                box.style.backgroundColor = (Color)new Color32(44,42,38,248);
                box.style.marginBottom = 7;
                Edge(box,new Color32(125,103,68,255),1,3);
                box.RegisterCallback<PointerDownEvent>(e=>{ if(e.button==1){ e.StopPropagation(); Snooze(); } });
                var rows = group.Reverse().GroupBy(AlertKey).Select(g=>g.First()).ToList();
                string title = (string)info?["title"] ?? kind.Replace('-',' ');
                order.Add((title,severity=="red"?2:severity=="amber"?1:0,rows.Count>1?rows.Count:group.Count()),box);
                bool folded = !preview && foldedAlerts.Contains(kind);
                string count = compact ? $" ({rows.Count})" : rows.Count > 1 ? $" ({rows.Count})" : group.Count() > 1 ? $" ×{group.Count()}" : "";
                var head = AlertButton(box,(folded ? "› " : "▼ ") + priority + " · " + title + count,()=>{
                    if (!foldedAlerts.Remove(kind)) foldedAlerts.Add(kind);
                    PlayerPrefs.SetString("Ledger.AlertFolds",string.Join(",",foldedAlerts));
                    Refresh();
                });
                head.style.fontSize = 15;
                head.style.backgroundImage = StyleKeyword.None;
                head.style.backgroundColor = (Color)new Color32(63,57,51,255);
                head.style.unityTextAlign = TextAnchor.MiddleLeft;
                head.style.paddingLeft = 32;
                var badge = Art(head,"ui-ic-" + ((string)info?["icon"] ?? "info"),18,18);
                badge.style.position = Position.Absolute;
                badge.style.left = 7;
                badge.pickingMode = PickingMode.Ignore;
                head.style.color = (Color)(severity=="red" ? new Color32(255,148,128,255) : severity=="amber" ? new Color32(235,197,123,255) : new Color32(192,223,236,255));
                head.tooltip = "Right-click to snooze this kind for 26 weeks";
                if (folded) continue;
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
                        if ((!compact || link!=first) && (bool?)link["acts"] != true) AlertButton(buttons,(string)link["label"],()=>OpenAlert(link));
                    string why = a["triage"] != null ? "fed:"+a["state"] : a["journalIndex"] != null && a["journalIndex"].Type==JTokenType.Integer ? "alert:"+a["journalIndex"] : null;
                    AlertButton(buttons,compact ? "×" : "Dismiss",()=>{ hiddenRows[AlertKey(a)] = alertIndex; Refresh(); }).tooltip="Dismiss this row";
                    if (compact)
                    {
                        buttons.style.marginBottom = 2;
                        foreach(var b in buttons.Children()) { b.style.fontSize = 12; b.style.minHeight = 21; }
                    }
                }
                if (compact) continue;
                var actions = Row(box);
                AlertButton(actions,"Snooze 26 weeks",Snooze);
                if (rows.Count>1) AlertButton(actions,"Dismiss all",()=>{ dismissed[kind] = alertIndex; Refresh(); });
            }
            order.Restore();
            if (red>5) AlertButton(panel,allUrgent ? "Fewer urgent alerts" : $"{red-5} more urgent",()=>{ allUrgent=!allUrgent; Refresh(); });
        }
    }
}
