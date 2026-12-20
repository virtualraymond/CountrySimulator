using System;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        void NationalPaths(JObject view,Action<JObject> issue)
        {
            var panel=Panel();
            var v=view["verdict"];
            string nation=(string)view["nation"],arch=(string)v["arch"];
            string Name(string table,string id)=>(string)setup.Tables.Find(table,id)?["name"]??id.Replace('_',' ');
            Label Entry(VisualElement parent,string icon,string text,int size=13,bool bold=false)
            {
                var row=ReportLine(parent);
                row.style.marginTop=4;
                Art(row,icon,size+2,size+2).style.marginRight=4;
                var label=ReportCopy(row,text,size,bold);
                label.style.flexShrink=1;
                label.style.unityTextAlign=TextAnchor.MiddleLeft;
                return label;
            }
            Entry(panel,"ui-nav-paths","National path",17,true).style.marginBottom=11;
            if(arch==null||!v["paths"].HasValues){
                ReportCopy(panel,"This nation has no national path. Only great works count toward Destiny.");
                return;
            }
            Entry(panel,"ui-ic-flag",Name("archetypes",arch)+" · "+Name("nations",nation),14,true).style.marginBottom=10;
            if(labels["starts"]?[arch] is JArray start){
                Entry(panel,"ui-ic-check","Strong in: "+start[0],12);
                Entry(panel,"ui-ic-warning","Bottleneck: "+start[1],12);
                Entry(panel,"ui-ic-crane","First builds: "+start[2],12);
            }
            bool open=(bool)v["open"];
            int fork=(int)v["fork"],year=(int)v["year"];
            string status=(string)v["pending"] is string queued?$"Set {queued} awaits settlement.":
                fork>=0?$"Path chosen · Set {(fork==1?"B":"A")}.":
                year<(int)v["from"]?$"fork closed    The fork opens in the first week of {v["from"]}.":
                open?$"The fork is open. Choose before the end of {v["to"]}. Until then set A counts.":
                $"fork closed    The fork closed at the end of {v["to"]}.";
            Entry(panel,open?"ui-ic-timer":fork>=0?"ui-ic-check":"ui-ic-lock",status).style.marginTop=13;
            string Goal(JToken g)
            {
                double x=(double)g["x"];
                string count=x.ToString(x<10?"0.00":"0");
                return (string)g["kind"] switch{
                    "made_share"=>$"Make {ReportRate(x)} of the continent's {Name("goods",(string)g["good"])}",
                    "svc_share"=>$"Sell {ReportRate(x)} of the continent's {Name("services",(string)g["service"])}",
                    "foreign"=>$"Lend abroad {ReportRate(x)} of a year's output",
                    "deposits_share"=>$"Hold {ReportRate(x)} of the continent's bank deposits",
                    "techs"=>$"Own {x:0} techs",
                    "firsts"=>$"Be first to {x:0} techs",
                    "literacy"=>$"Reach {ReportRate(x)} literacy",
                    "pop_ratio"=>$"Grow your people {count} times over",
                    "wage_g"=>$"Raise workers' real income {count} times",
                    "works"=>$"Finish {x:0} great work"+(x==1?"":"s"),
                    "law_not"=>$"End {Name("laws",(string)g["step"])} ({((string)g["group"]).Replace('_',' ')})",
                    _=>(string)g["kind"]
                };
            }
            var sets=new VisualElement();panel.Add(sets);
            foreach(int j in new[]{0,1}){
                string set=j==0?"A":"B";
                bool active=(int)v["active"]==j;
                string title=(string)labels["forks"]?[arch]?[j]??set;
                string suffix=active?fork>=0?"   chosen":"   counts until you choose":"";
                var heading=Entry(sets,active?"ui-ic-check":"ui-nav-paths",$"Set {set}: {title}"+suffix,15,true);
                heading.style.marginTop=22;heading.style.marginBottom=10;
                int index=0;
                foreach(var goal in v["paths"][j]){
                    double? progress=(double?)goal["progress"];
                    var block=new VisualElement();sets.Add(block);
                    block.style.marginLeft=25;
                    string text=$"{++index}.  "+Goal(goal);
                    if(active&&progress==null)text+=(bool)v["scored"]?"    not yet":$"    first scored at the end of {year}";
                    Entry(block,progress>=1?"ui-ic-check":"ui-nav-paths",text);
                    if(!active||!progress.HasValue)continue;
                    double now=progress.Value*(double)goal["x"];
                    string info=(string)goal["kind"] switch{
                        "law_not"=>"","techs" or "firsts" or "works"=>$", now {now:0}",
                        "pop_ratio" or "wage_g"=>$", now {now:0.00}×",_=>", now "+ReportRate(now)
                    };
                    block.Add(new ProgressBar{value=Mathf.Clamp01((float)progress.Value)*100,highValue=100,
                        title=progress>=1?"met: 25 points":ReportRate(progress.Value)+" done"+info+" (15 points × share, 25 when met)"});
                }
                var choose=ReportLink(sets,"Choose set "+set,()=>{
                    try{
                        issue(JObject.FromObject(new{kind="choose_path",nation,args=new{set}}));
                        sets.SetEnabled(false);
                        ReportCopy(panel,"Set "+set+" submitted for the next weekly settlement.");
                    }catch(Exception e){ReportCopy(panel,e.Message);}
                });
                choose.SetEnabled(open);
                choose.style.alignSelf=Align.FlexStart;
                choose.style.marginTop=12;
                choose.tooltip=status;
            }
            var mine=v["rows"].FirstOrDefault(x=>(string)x["id"]==nation);
            var destiny=Entry(panel,"ui-ic-laurel",$"Destiny   {(double?)mine?["scores"]?[5]??0:0} of 100 (goals plus 12.5 per great work)");
            destiny.style.marginTop=16;
            BarAction(destiny.parent,"Explain Destiny",()=>Navigate("drawer","verdict:"+nation+":destiny"));
        }
    }

    public static class VerdictScreen
    {
        static readonly Color Ink = new Color32(22, 35, 46, 255);
        static readonly Color Cream = new Color32(236, 227, 202, 255);
        static readonly Color Gold = new Color32(229, 190, 121, 255);
        static readonly string[] Grades = { "Exemplar of Aurelith", "Commended", "Respectable", "Faltering", "Found Wanting" };

        public static void Show(VisualElement root, GameTables tables, JObject view, Action<JObject> issue, Action back)
        {
            root.Clear();
            var page = root as ScrollView;
            if (page == null)
            {
                page = new ScrollView();
                page.style.flexGrow = 1;
                page.style.minHeight = 0;
                root.Add(page);
            }
            page.style.backgroundColor = Ink;
            page.style.width = Length.Percent(100);
            page.style.maxWidth = 1050;
            page.style.alignSelf = Align.Center;
            page.style.paddingLeft = page.style.paddingRight = 14;
            page.style.paddingTop = 12;
            var heading = Row(page);
            Text(heading, "Verdict of 1900", 28, true).style.flexGrow = 1;
            Click(heading, "Back", back);
            if (!(view["verdict"] is JObject v)) { Text(page, "Scoring is unavailable."); return; }
            string nation = (string)view["nation"];
            string Name(string table, JToken key)
            {
                string id = (string)key;
                return (string)tables.Find(table, id)?["name"] ?? id?.Replace('_', ' ');
            }
            string Grade(JToken row) => Grades[(int)row["grade"]];
            string over = (string)v["over"];
            var rows = v["rows"].OfType<JObject>().ToArray();
            var mine = rows.FirstOrDefault(x => (string)x["id"] == nation);
            Text(page, Name("nations", nation) + " · " + v["year"], 20);
            if (over != null)
            {
                Text(page, over switch
                {
                    "verdict" => "The year 1900 has closed. The Verdict is final.",
                    "receivership" => $"Receivership ended the campaign after a second default in ten years. The score is capped at {v["earlyCap"]}.",
                    "collapse" => $"The government fell with an empty treasury. The score is capped at {v["earlyCap"]}.",
                    _ => "This campaign has ended."
                }, 18, true);
            }
            if (mine == null) Text(page, "The first score arrives at the end of the first year. Scores update each December.");
            else
            {
                string place = (int)mine["rank"] > 0 ? $"Rank {mine["rank"]} of {v["ranked"]}" : "Unranked";
                Text(page, $"{mine["total"]:N1} / 100 · {Grade(mine)} · {place} · Prestige {mine["standing"]:N0}", 22, true);
            }

            var tabs = Row(page);
            var panel = new VisualElement();
            page.Add(panel);
            void Select(Action draw) { panel.Clear(); draw(); page.scrollOffset = Vector2.zero; }
            Click(tabs, "Scores", () => Select(Scores));
            Click(tabs, "National path", () => Select(Paths));
            Click(tabs, "Standings", () => Select(Standings));
            Click(tabs, "Risks", () => Select(Risks));
            Select(Scores);

            void Scores()
            {
                foreach (var m in v["measures"])
                {
                    var (title, detail) = (string)m["key"] switch
                    {
                        "weight" => ("Weight", "Your share of continental real output and its growth."),
                        "pros" => ("Prosperity", "Real income per person compared with the median nation."),
                        "welfare" => ("Welfare", "The level and growth of workers’ real income."),
                        "knowledge" => ("Knowledge", "Technologies owned and literacy."),
                        "stability" => ("Stability", $"Defaults, famines and upheaval cost stability. Marks lost so far · {v["marks"]:N1}"),
                        "destiny" => ("Destiny", "Three national goals and completed great works."),
                        _ => ((string)m["key"], "")
                    };
                    Text(panel, $"{title} · {m["weight"]:P0} of the total", 20, true);
                    Text(panel, detail);
                    if ((double?)m["score"] is double score)
                    {
                        var bar = new ProgressBar { lowValue = 0, highValue = 100, value = (float)score, title = $"{score:N1} / 100" };
                        panel.Add(bar);
                        string place = (int?)m["rank"] is int rank ? $"Rank {rank} of {v["ranked"]}" : "Unranked";
                        if ((int?)m["tied"] > 0) place += $" · Tied with {m["tied"]}";
                        Text(panel, $"{place} · Continental median {m["median"]:N1} · Weighted points {score * (double)m["weight"]:N2}", 15);
                    }
                }
                Click(panel, "View national goals", () => Select(Paths));
            }

            string Goal(JToken g)
            {
                double x = (double)g["x"];
                return (string)g["kind"] switch
                {
                    "made_share" => $"Make {x:P0} of the continent’s {Name("goods", g["good"])}",
                    "svc_share" => $"Sell {x:P0} of the continent’s {Name("services", g["service"])}",
                    "foreign" => $"Lend {x:P0} of annual output abroad",
                    "deposits_share" => $"Hold {x:P0} of the continent’s deposits",
                    "techs" => $"Own {x:N0} technologies",
                    "firsts" => $"Discover {x:N0} technologies first",
                    "literacy" => $"Reach {x:P0} literacy",
                    "pop_ratio" => $"Grow population to {x:0.##} times its starting size",
                    "wage_g" => $"Raise workers’ real income to {x:0.##} times the baseline",
                    "works" => x == 1 ? "Finish one great work" : $"Finish {x:N0} great works",
                    "law_not" => $"End {Name("laws", g["step"])} in {((string)g["group"]).Replace('_', ' ')}",
                    _ => (string)g["kind"]
                };
            }

            void Paths()
            {
                string arch = (string)v["arch"];
                if (!v["paths"].HasValues)
                {
                    Text(panel, "This nation has no national path. Only great works count toward Destiny.");
                    return;
                }
                Text(panel, Name("archetypes", arch), 21, true);
                bool open = (bool)v["open"];
                string pending = (string)v["pending"];
                int fork = (int)v["fork"], year = (int)v["year"];
                string status = pending != null ? $"Set {pending} awaits settlement." :
                    fork >= 0 ? $"Set {(fork == 1 ? "B" : "A")} was chosen permanently." :
                    year < (int)v["from"] ? $"Set A counts until you choose. Choose once between {v["from"]} and {v["to"]}." :
                    open ? $"Choose once by the end of {v["to"]}. Set A counts by default." : "The choice window is closed.";
                Text(panel, status);
                Text(panel, "A completed goal is worth 25 points. A partial goal earns 15 times its completion share. Each of the first two great works adds 12.5 points.", 16);
                if (mine != null)
                    Text(panel, $"Last assessment · Goals {v["goalPts"]:N1} · Great works {v["workPts"]:N1} · Destiny {mine["scores"][5]:N1} / 100");
                var boxes = new VisualElement();
                panel.Add(boxes);
                var confirm = new VisualElement();
                panel.Add(confirm);
                for (int j = 0; j < 2; j++)
                {
                    string set = j == 0 ? "A" : "B";
                    string label = (string)view["forks"]?[arch]?[j] ?? "Set " + set;
                    bool active = (int)v["active"] == j;
                    Text(boxes, $"{set} · {label}" + (active ? " · Active" : ""), 20, true);
                    foreach (var goal in v["paths"][j])
                    {
                        Text(boxes, Goal(goal));
                        if (!active) continue;
                        if ((double?)goal["progress"] is double pct)
                            boxes.Add(new ProgressBar { value = (float)(pct * 100), highValue = 100,
                                title = $"{(pct >= 1 ? "Met" : pct.ToString("P1"))} · {goal["points"]:N1} points" });
                        else Text(boxes, "First assessed at year end.", 15);
                    }
                    if (!open) continue;
                    Click(boxes, "Choose " + label, () =>
                    {
                        boxes.SetEnabled(false);
                        Text(confirm, $"Choose {label} permanently? You cannot switch to the other set later.", 18, true);
                        var buttons = Row(confirm);
                        Click(buttons, "Cancel", () => { confirm.Clear(); boxes.SetEnabled(true); });
                        Click(buttons, "Confirm set " + set, () =>
                        {
                            confirm.Clear();
                            Text(confirm, $"Set {set} submitted for the next weekly settlement.");
                            issue(JObject.FromObject(new { kind = "choose_path", nation, args = new { set } }));
                        });
                        confirm.schedule.Execute(() => { if (confirm.panel != null) page.ScrollTo(confirm); });
                    });
                }
            }

            void Standings()
            {
                if (mine == null) { Text(panel, "Ranks appear after the first assessment."); return; }
                Text(panel, "Find a nation", 16);
                var filter = new TextField();
                filter.style.color = Ink;
                filter.style.fontSize = 16;

                panel.Add(filter);
                var list = new VisualElement();
                panel.Add(list);
                void Draw(string term)
                {
                    list.Clear();
                    foreach (var r in rows)
                    {
                        string name = Name("nations", r["id"]);
                        if (name.IndexOf(term, StringComparison.OrdinalIgnoreCase) < 0) continue;
                        string rank = (int)r["rank"] > 0 ? "#" + r["rank"] : "Unranked";
                        Text(list, $"{rank} · {name} · {r["total"]:N1} · {Grade(r)}", 18, (string)r["id"] == nation);
                        Text(list, $"Weight {r["scores"][0]:N0} · Prosperity {r["scores"][1]:N0} · Welfare {r["scores"][2]:N0} · Knowledge {r["scores"][3]:N0} · Stability {r["scores"][4]:N0} · Destiny {r["scores"][5]:N0}", 15);
                    }
                    if (list.childCount == 0) Text(list, "No matching nation.");
                }
                filter.RegisterValueChangedCallback(e => Draw(e.newValue));
                Draw("");
            }

            void Risks()
            {
                var risk = v["risk"];
                Text(panel, "Receivership", 20, true);
                Text(panel, $"{risk["defaults"]} of 2 defaults in the last ten years.");
                if ((int?)risk["untilYear"] is int until) Text(panel, $"Last default in {risk["lastYear"]}. It leaves the count in {until}.");
                Text(panel, "Collapse", 20, true);
                if ((double?)risk["treasuryWeeks"] is double weeks)
                    Text(panel, $"Treasury covers {weeks:N1} weeks of spending. Danger below {risk["collapseWeeks"]} weeks.");
                else Text(panel, "No spending baseline yet.");
                if ((double?)risk["unrest"] is double unrest)
                    Text(panel, $"Unrest {unrest:N1} · Danger threshold {risk["dangerUnrest"]}");
                Text(panel, "Gap to expected standard of living", 20, true);
                if (!risk["gap"].HasValues) Text(panel, "No expectations recorded yet.");
                foreach (var item in risk["gap"])
                    Text(panel, $"{Name("professions", item["prof"])} · Actual {item["wl"]:N1} · Expected {item["expect"]:N1} · Gap {item["gap"]:+0.0;-0.0;0.0}");
            }
        }

        static Label Text(VisualElement parent, string value, int size = 17, bool gold = false)
        {
            var label = new Label(value) { enableRichText = false };
            label.style.whiteSpace = WhiteSpace.Normal;
            label.style.fontSize = size;
            label.style.marginTop = label.style.marginBottom = 6;
            label.style.color = gold ? Gold : Cream;
            parent.Add(label);
            return label;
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

        static void Click(VisualElement parent, string text, Action click)
        {
            var button = new Button(click) { text = text, enableRichText = false };
            button.style.color = Ink;
            button.style.minHeight = 34;
            button.style.fontSize = 16;
            parent.Add(button);
        }
    }
}
