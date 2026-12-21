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
        readonly HashSet<string> closedEvents = new HashSet<string>();
        void ShowEvents(JObject view, Action<JObject> issue)
        {
            void Visit(string route, string key) => Navigate(route,key);
            int? Source(int id) => (int?)feed.LastOrDefault(a => (string)a["kind"]=="event-card" && (int?)a["card"]==id)?["journalIndex"];
            if (JournalPreview("events-populated"))
            {
                // Present both enabled and locked choices without issuing orders or retaining card IDs.
                var sample = JObject.FromObject(new
                {
                    result="Layout preview · Sample decision",
                    events=new
                    {
                        pending=1,crisis=false,crisisQueued=false,pause=false,
                        cards=new[]{new
                        {
                            id=-1,title="Trade League invitation",remaining=2,enactment=false,
                            replies=new[]{
                                new {id="A",label="Accept",open=true,@default=true,
                                    text="Join the Trade League for tariff-free trade with its members.",chips=new string[0],chipTones=new string[0]},
                                new {id="B",label="Decline",open=false,@default=false,
                                    text="Relations −50 with the leader, no new invitation for two years.",chips=new[]{"−50"},chipTones=new[]{"neg"}}
                            }
                        }},
                        notices=new[]{new {week=1,act="default",@event="Request to join your Trade League",choice="Decline",@ref="sample"}}
                    }
                });
                EventsScreen.Show(Panel(),setup.Tables,sample,_=>{},Desk);
                return;
            }
            EventsScreen.Show(Panel(), setup.Tables, view, issue, Previous, Visit, Source, closedEvents);
        }
    }

    public static class EventsScreen
    {
        static readonly Color Ink = new Color32(21, 34, 44, 255);
        static readonly Color Cream = new Color32(242, 233, 210, 255);
        static readonly Color Gold = new Color32(233, 193, 126, 255);

        static Label Text(VisualElement parent, string value, int size = 16, bool gold = false)
        {
            var label = new Label(value);
            label.style.color = gold ? Gold : Cream;
            label.style.fontSize = size;
            label.style.whiteSpace = WhiteSpace.Normal;
            label.style.marginTop = gold ? 12 : 4;
            label.style.marginBottom = 4;
            parent.Add(label);
            return label;
        }

        static Button Button(VisualElement parent, string title, Action onClick)
        {
            var button = new Button(onClick) { text = title };
            CampaignScreen.Enamel(button);
            button.style.fontSize = 16;
            button.style.whiteSpace = WhiteSpace.Normal;
            button.style.minHeight = 34;
            button.style.marginTop = 5;
            parent.Add(button);
            return button;
        }

        static VisualElement Heading(VisualElement parent, string title, string icon)
        {
            var band = new VisualElement();
            band.style.flexDirection = FlexDirection.Row;
            band.style.alignItems = Align.Center;
            band.style.backgroundImage = CampaignScreen.Lacquer();
            band.style.paddingLeft = band.style.paddingRight = 8;
            band.style.marginLeft = band.style.marginRight = -11;
            band.style.marginBottom = 6;
            band.style.minHeight = 43;
            band.style.borderBottomWidth = 1;
            band.style.borderBottomColor = (Color)new Color32(155, 125, 78, 255);
            parent.Add(band);
            CampaignScreen.Art(band, icon, 26, 26).style.marginRight = 8;
            var label = Text(band, title, 19);
            label.style.flexGrow = label.style.flexShrink = 1;
            label.style.minWidth = 0;
            label.style.unityFontStyleAndWeight = FontStyle.Bold;
            label.style.textShadow = new TextShadow { offset = new Vector2(0, 1), blurRadius = 2, color = Color.black };
            return band;
        }

        static Button Choice(VisualElement parent, string title, Action select)
        {
            var button = Button(parent, title, select);
            button.style.unityTextAlign = TextAnchor.MiddleLeft;
            button.style.paddingLeft = 14;
            button.style.paddingRight = 42;
            button.style.minHeight = 40;
            var seal = CampaignScreen.Art(button, "ui-ic-check", 20, 20);
            seal.style.position = Position.Absolute;
            seal.style.right = 10;
            seal.style.top = 9;
            seal.pickingMode = PickingMode.Ignore;
            return button;
        }

        static VisualElement Panel(VisualElement root)
        {
            var panel = new VisualElement();
            panel.style.backgroundColor = (Color)new Color32(37, 36, 32, 245);
            panel.style.flexShrink = 0;
            panel.style.overflow = Overflow.Hidden;
            CampaignScreen.Edge(panel, new Color32(105, 89, 65, 255), 1, 3);
            panel.style.paddingLeft = 12;
            panel.style.paddingRight = 12;
            panel.style.paddingBottom = 14;
            panel.style.marginBottom = 8;
            root.Add(panel);
            return panel;
        }

        static void DescribeBloc(VisualElement target, JObject bloc)
        {
            Text(target, "From " + bloc["from"], 17, true);
            if ((string)bloc["kind"] == "impose")
            {
                Text(target, $"{bloc["lawName"]} · Enactment success +{(double)bloc["success"]:P0} · " +
                    $"Relations +{bloc["done"]} once in force.");
                if ((bool)bloc["busy"]) Text(target, "Accepting now cancels the current enactment.");
                if (bloc["principle"] is JArray principles)
                    foreach (var line in principles) Text(target, (string)line);
                return;
            }
            Text(target, $"Score {bloc["score"]} · Acceptance threshold {bloc["accept"]} · Leverage advantage {bloc["advantage"]}");
            if (bloc["parts"] is JObject parts)
                foreach (var pair in parts.Properties())
                    Text(target, pair.Name.Replace('_', ' ') + "   " + pair.Value, 15);
        }

        public static void Show(VisualElement root, GameTables tables, JObject view, Action<JObject> issue, Action back,
            Action<string,string> visit = null, Func<int,int?> source = null, HashSet<string> closed = null)
        {
            closed ??= new HashSet<string>();
            void Close(VisualElement box,string key)
            {
                closed.Add(key);
                box.RemoveFromHierarchy();
            }
            var page = new VisualElement();
            page.style.width = Length.Percent(100);
            page.style.maxWidth = 640;
            page.style.alignSelf = Align.Center;
            page.style.flexShrink = 0;
            root.Add(page);
            var header = Panel(page);
            header.style.backgroundColor = Ink;
            var band = Heading(header, "Decisions", "ui-ic-cards");
            var backButton = Button(band, "Back", back);
            backButton.style.width = 84;
            backButton.style.marginTop = 0;
            var scene = CampaignScreen.Art(header, "bn-parliament", 640, 124);
            scene.scaleMode = ScaleMode.ScaleAndCrop;
            scene.style.height = (int?)view["events"]?["pending"] > 0 ? 76 : 124;
            scene.style.width = Length.Percent(100);
            scene.style.opacity = .78f;
            scene.style.marginBottom = 8;
            CampaignScreen.Edge(scene, new Color32(133, 108, 70, 255));
            if (!string.IsNullOrEmpty((string)view["result"])) Text(header, (string)view["result"]);
            if (!(view["events"] is JObject events))
            {
                Text(header, "Event information is unavailable.");
                return;
            }
            string nation = (string)view["nation"];
            if ((int)events["pending"] == 0 && !(bool)events["crisis"])
            {
                var quiet = new VisualElement();
                quiet.style.flexDirection = FlexDirection.Row;
                quiet.style.alignItems = Align.Center;
                quiet.style.justifyContent = Justify.Center;
                header.Add(quiet);
                CampaignScreen.Art(quiet, "ui-ic-check", 22, 22).style.marginRight = 7;
                Text(quiet, "No decisions need your attention.", 17);
            }
            else Text(header, "Orders take effect at weekly settlement. Deadlines run while time advances.",14);
            if ((bool)events["pause"]) Text(header, "Technology learned · " + events["tech"], 18, true);

            void Send(VisualElement panel, string caption, string kind, object args)
            {
                panel.Clear();
                Text(panel, "Queued · " + caption, 18, true);
                issue(new JObject { ["kind"] = kind, ["nation"] = nation, ["args"] = JObject.FromObject(args) });
            }
            if ((bool)events["crisisQueued"]) Text(header, "A response to the bank panic is queued.");
            if ((bool)events["crisis"])
            {
                var panic = Panel(page);
                var crisis = Heading(panic, "Panic in your banks", "ui-ic-bank");
                Text(panic, "If no card is played, the banks are let fail. Costs use current balances and can change before failure. Owners pay first, then any chosen bailout. All depositors share remaining losses.");
                foreach (var option in events["options"])
                {
                    string id = (string)option["id"], caption = (string)option["title"];
                    if ((string)option["lock"] is string reason)
                    {
                        var locked = Button(panic,caption+" · "+reason,()=>{});
                        locked.tooltip = reason;
                        locked.SetEnabled(false);
                    }
                    else Choice(panic, caption, () => Send(panic, caption, "crisisCard", new { card = id }));
                    Text(panic,(string)option["total"],15,true);
                    foreach (var line in option["lines"])
                        Text(panic,line["label"]+" · "+line["text"],15);
                }
            }
            var cards = new CampaignScreen.SortRows<JToken>((x,k)=>(string)x[k],(x,k)=>(double?)x[k]??double.NaN,CampaignScreen.ReportOrder(root,"cards"));
            if (events["cards"].Count()>1) cards.Strip(page,("title","Event",false),("remaining","Weeks left",true),("state","State",false));
            foreach (var card in events["cards"])
            {
                int id = (int)card["id"];
                string key = "card:"+id;
                if (closed.Contains(key)) continue;
                var box = Panel(page);
                cards.Add(card,box);
                var title = Heading(box,(string)card["title"],(bool)card["enactment"] ? "ui-ic-scales" : "ui-ic-cards");
                if ((int?)card["remaining"] is int remaining)
                    Text(box,remaining == 0 ? "Due at the next settlement" :
                        remaining == 1 ? "1 week to choose" : remaining+" weeks to choose",16,true);
                if ((string)card["state"] is string state)
                {
                    string line = state + ((double?)card["turmoil"] is double turmoil ? $" · Turmoil {turmoil:N0} now" : "");
                    if (visit != null && (string)card["stateId"] is string stateId)
                        Button(box,line,()=>visit("state",stateId)).tooltip="Open "+state;
                    else Text(box,line);
                }
                if (card["bloc"] is JObject bloc) DescribeBloc(box,bloc);
                if (!string.IsNullOrEmpty((string)card["description"])) Text(box,(string)card["description"]);
                if (!string.IsNullOrEmpty((string)card["because"])) Text(box,(string)card["because"],15);
                string chosen = (string)card["chosen"];
                var replies = new VisualElement();
                box.Add(replies);
                void Paint()
                {
                    replies.Clear();
                    foreach (var reply in card["replies"])
                    {
                        string choice = (string)reply["id"], caption = (string)reply["label"];
                        bool locked = !(bool)reply["open"];
                        string reason = (bool)card["enactment"] ? "The treasury cannot pay for it." :
                            "The game has no rule for this choice here yet, or its condition is not met.";
                        string text = (choice.Length == 1 ? choice + ") " : "") + caption;
                        if (locked) text += " · Not open";
                        else if ((bool)reply["default"]) text += " · Default";
                        if (choice == chosen) text += " · Chosen";
                        var button = Choice(replies,text,()=>{
                            issue(new JObject { ["kind"]="event_choose", ["nation"]=nation,
                                ["args"]=new JObject { ["card"]=id, ["choice"]=choice } });
                            chosen = choice;
                            Paint();
                        });
                        if (locked) { button.tooltip = reason; button.SetEnabled(false); }
                        if (chosen == choice) CampaignScreen.Edge(button,Gold,2,3);
                        if ((string)reply["text"] is string effects && effects.Length>0 && effects!=caption)
                            Text(replies,effects,14);
                        if (reply["chips"] is JArray chips && chips.Count>0)
                        {
                            var strip = new VisualElement();
                            strip.style.flexDirection=FlexDirection.Row;
                            strip.style.flexWrap=Wrap.Wrap;
                            replies.Add(strip);
                            int i=0;
                            foreach (string value in chips.Values<string>())
                            {
                                var chip = Text(strip,value,14);
                                chip.style.backgroundColor=Ink;
                                chip.style.marginRight=5;
                                chip.style.paddingLeft=chip.style.paddingRight=6;
                                string tone = (reply["chipTones"] as JArray)?.Values<string>().ElementAtOrDefault(i++);
                                if (tone=="neg") chip.style.color=(Color)new Color32(255,135,115,255);
                                if (tone=="pos") chip.style.color=(Color)new Color32(144,214,114,255);
                            }
                        }
                        if ((double?)reply["cost"] is double cost) Text(replies,$"Treasury cost £{cost:N2}",15);
                    }
                    if (!card["replies"].HasValues) Text(replies,"This card’s choices are not in the events table.",15);
                    else if (chosen == null) Text(replies,"If time runs out, the first available option applies.",15);
                    else
                    {
                        string selected=(string)card["replies"].FirstOrDefault(o=>(string)o["id"]==chosen)?["label"]??chosen;
                        Text(replies,$"Chosen · {selected.TrimEnd('.')}. It takes effect next week.",15,true);
                        Button(replies,"Close",()=>Close(box,key));
                    }
                }
                Paint();
            }
            cards.Restore();
            if (events["notices"] is JArray notices && notices.Any(r=>!closed.Contains((string)r["ref"])))
            {
                var history = Panel(page);
                Heading(history,"Recent outcomes","ui-ic-scroll");
                if (visit!=null) Button(history,"Log",()=>visit("log",null));
                var outcomes = new CampaignScreen.SortRows<JToken>((x,k)=>(string)x[k],(x,k)=>(double)x[k],CampaignScreen.ReportOrder(root,"outcomes"));
                outcomes.Strip(history,("week","Week",true),("event","Event",false),("choice","Choice",false));
                foreach (var record in notices)
                {
                    string key = (string)record["ref"];
                    if (closed.Contains(key)) continue;
                    var note = new VisualElement();
                    history.Add(note);
                    outcomes.Add(record,note);
                    string result = (string)record["act"] switch { "default" => "Time expired", "auto" => "Automatic", _ => "Chosen" };
                    Text(note,$"Week {record["week"]} · {record["event"]} · {result} · {record["choice"]}");
                    Button(note,"Close",()=>{
                        Close(note,key);
                        if (notices.All(r=>closed.Contains((string)r["ref"]))) history.RemoveFromHierarchy();
                    });
                }
                outcomes.Restore();
            }
            if (page.childCount > 1)
            {
                var bottom = Button(page, "Back", back);
                bottom.style.width = 108;
                bottom.style.alignSelf = Align.FlexEnd;
            }
        }
    }
}
