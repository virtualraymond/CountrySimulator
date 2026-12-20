using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        static void SocietyHeading(VisualElement parent, string icon, string title)
        {
            var header = WelcomeLine(parent,icon,19);
            header.style.backgroundColor = (Color)new Color32(49,71,90,255);
            header.style.paddingLeft = 7;
            header.style.marginTop = 4;
            header.style.borderBottomWidth = 1;
            header.style.borderBottomColor = (Color)new Color32(125,97,40,255);
            Text(header,title,14,true).style.flexShrink = 1;
        }

        static void SocietyBand(VisualElement parent, double fraction, Color colour, double right = 0)
        {
            var track = new VisualElement();
            track.style.flexDirection = FlexDirection.Row;
            track.style.justifyContent = Justify.SpaceBetween;
            track.style.backgroundColor = (Color)new Color32(26,28,24,255);
            track.style.height = 6;
            track.style.marginBottom = 4;
            parent.Add(track);
            void Fill(double share,Color tint)
            {
                var mark = new VisualElement();
                mark.style.width = Length.Percent(Mathf.Clamp01((float)share)*100);
                mark.style.backgroundColor = tint;
                track.Add(mark);
            }
            Fill(fraction,colour);
            if (right > 0) Fill(right,new Color32(134,196,110,255));
        }

        static void SocietyTabs(VisualElement parent,string[] names,Action<VisualElement,int> draw)
        {
            var row = Row(parent);
            row.style.marginBottom = 2;
            var body = new VisualElement();
            parent.Add(body);
            var tabs = new Button[names.Length];
            void SelectTab(int index)
            {
                for (int i=0;i<tabs.Length;i++)
                {
                    tabs[i].style.borderBottomWidth = i==index ? 3 : 1;
                    tabs[i].style.borderBottomColor = i==index ? (Color)new Color32(216,184,102,255) : (Color)new Color32(93,104,115,255);
                }
                body.Clear();
                draw(body,index);
                Decorate(body);
            }
            for (int i=0;i<names.Length;i++)
            {
                int index=i;
                var tab = tabs[i] = Control(row,names[i],()=>SelectTab(index));
                tab.style.flexGrow = 1;
                tab.style.paddingLeft = tab.style.paddingRight = 4;
                tab.style.fontSize = 13;
                tab.style.marginRight = 2;
            }
            SelectTab(0);
        }

        void Society(string route, JObject view)
        {
            var panel = Panel();
            if (!(view["society"] is JObject data))
            {
                Text(panel, "No government has been formed in this scenario.");
                return;
            }
            if (route=="radicals") { AllegiancePanel(panel,data); return; }
            void GroupCard(VisualElement parent,JToken g,bool compact)
            {
                var row = WelcomeLine(parent,"ig-"+g["id"],compact ? 30 : 42);
                var detail = new VisualElement();
                detail.style.flexGrow = detail.style.flexShrink = 1;
                detail.style.minWidth = 0;
                row.Add(detail);
                string title = $"{g["name"]}    ·    {(double)g["clout"]:P1} clout";
                Text(detail,title,14,true).style.marginBottom = 0;
                Text(detail,$"{g["role"]}    ·    {g["mood"]}    ·    Approval {(double)g["approval"]:+0.0;-0.0;0}",12);
                SocietyBand(detail,(double)g["clout"],new Color32(216,184,102,255));
                if (compact) return;
                var fold = new Foldout { text="Backers and preferred laws", value=false };
                parent.Add(fold);
                fold.style.color = (Color)new Color32(236,228,207,255);
                if (!string.IsNullOrEmpty((string)g["backers"])) Text(fold,(string)g["backers"],13);
                Text(fold,g["wants"].Any() ? "Favours "+string.Join(", ",g["wants"].Values<string>()) :
                    "No preferred changes to current laws.",13);
                Control(fold,"Enact a Law",()=>Open("laws"));
            }
            var groups = data["groups"].OrderByDescending(x=>(double)x["clout"]).ToList();
            if (route=="oligs")
            {
                SocietyHeading(panel,"ui-ic-ig","Interest Groups by clout");
                foreach (var g in groups) GroupCard(panel,g,true);
                Control(panel,"Government",()=>Navigate("interests"));
                return;
            }
            var links = Row(panel);
            WelcomeAction(links,"ui-rail-laws","Enact a Law",()=>Open("laws"));
            WelcomeAction(links,"ui-ic-people","Radicals",()=>Navigate("radicals"));
            SocietyTabs(panel,new[]{"Government","Opposition","Reform"},(body,index)=>
            {
                if (index==2) { CabinetPanel(body,data,view,true); return; }
                bool government=index==0;
                if (government) CabinetPanel(body,data,view,false);
                SocietyHeading(body,government ? "ui-ic-crown" : "ui-ic-warning",government ? "Government" : "Opposition");
                Text(body,government ? "Only governing parties and independents vote on laws. Movements can still influence the outcome." :
                    "Opposition groups have no law vote. They can still win elections, join movements and react to laws.",13);
                var selected = groups.Where(x=>government ? ((string)x["role"]=="Government" || (string)x["role"]=="Ruling") : (string)x["role"]=="Opposition");
                if (!selected.Any()) Text(body,government ? "No governing groups." : "No group opposes you.",13);
                foreach (var bloc in selected.GroupBy(x=>(string)x["party"]))
                {
                    SocietyHeading(body,"ui-ic-flag",bloc.Key==null ? "Independent" :
                        $"{bloc.Key} Party    ·    {bloc.Sum(x=>(double)x["votes"]):P1} votes");
                    foreach (var g in bloc) GroupCard(body,g,false);
                }
                if (government) return;
                var marginal=groups.Where(x=>(string)x["role"]=="Marginal").ToList();
                if (marginal.Count==0) return;
                SocietyHeading(body,"ui-ic-warning",$"Marginalized Interest Groups ({marginal.Count})");
                Text(body,"Cannot back an enactment.",13);
                foreach (var g in marginal) GroupCard(body,g,false);
            });
        }
        void CabinetPanel(VisualElement panel, JObject data, JObject view, bool reform)
        {
            int week = (int)view["week"], election = (int)data["election"], free = (int)data["freeUntil"];
            Text(panel, (election < 0 ? "No election scheduled" : $"Election in {election-week} weeks") +
                (free > week ? $"    ·    Free reform for {free-week} weeks" : ""), 16);
            void Breakdown(VisualElement parent, JToken c)
            {
                Text(parent, $"{c["score"]} / 100    ·    {c["level"]}", 18, true);
                SocietyBand(parent,(double)c["score"]/100,new Color32(216,184,102,255));
                Text(parent,(string)c["names"],14);
                Text(parent, string.Join("    ·    ", ((JObject)c["parts"]).Properties().Where(x => (double)x.Value != 0)
                    .Select(x => $"{(x.Name=="head" ? "Head of state" : x.Name)} {(double)x.Value:+0.0;-0.0;0}")), 15);
                if (c["conflicts"].Any()) Text(parent, "Disagreements over " + string.Join(", ", c["conflicts"].Values<string>()), 15);
            }
            SocietyHeading(panel,"ui-ic-scales","Legitimacy");
            Breakdown(panel, data["current"]);
            if (!reform) return;
            var options = data["options"].ToList();
            if (options.Count == 0) { Text(panel, "No other eligible coalition."); return; }
            var preview = new VisualElement();
            void SelectOption(int index)
            {
                preview.Clear();
                var c = options[index];
                Breakdown(preview, c);
                Text(preview, $"{(double)c["cost"]:P2} of the population exposed to radicalisation.");
                bool warn = (int)c["score"] < 25;
                if (warn) Text(preview, "Illegitimate government. Passing laws may require a political movement.", 16, true);
                var confirm = Control(preview, warn ? "Confirm illegitimate government" : "Reform government", () =>
                {
                    try
                    {
                        session.Issue(new JObject { ["kind"]="reform_government", ["nation"]=view["nation"],
                            ["args"]=new JObject { ["mask"]=c["mask"], ["confirmed"]=warn } });
                        pending = "Government reform queued. Check the result after settlement.";
                        Desk();
                    }
                    catch (Exception error) { Text(preview, error.Message); }
                });
                confirm.SetEnabled(!session.Ended);
                Decorate(preview);
            }
            SocietyHeading(panel,"ui-ic-crown","Proposed government");
            Choice(panel, "Compare eligible coalitions", options.Select((x,i) => $"{i+1}.    Legitimacy {x["score"]}    ·    {(double)x["cost"]:P2} at risk").ToArray(), 0, SelectOption);
            panel.Add(preview);
            SelectOption(0);
        }

        void AllegiancePanel(VisualElement panel, JObject data)
        {
            void Counts(VisualElement parent, string caption, JToken x)
            {
                double people = (double)x["people"], r = (double)x["rad"], l = (double)x["loy"];
                if (people <= 0) return;
                WelcomeCopy(parent,null,$"{caption}    ·    {people*1000:N0} people",14);
                SocietyBand(parent,r/people,new Color32(217,105,90,255),l/people);
                Text(parent,$"{r*1000:N0} radicals ({r/people:P1})    ·    {l*1000:N0} loyalists ({l/people:P1})",13);
            }
            SocietyHeading(panel,"ui-ic-people","Radicals and Loyalists");
            Counts(panel,"Nation",data["total"]);
            string[] keys = { "causes", "states", "professions", "groups" };
            SocietyTabs(panel,new[]{"Overview","States","Professions","Groups"},(body,index)=>
            {
                if (index==0)
                {
                    SocietyHeading(body,"ui-ic-calendar","Last month    ·    Change in people");
                    MonthlyAllegiance(body,data);
                    return;
                }
                SocietyHeading(body,"ui-ic-trend","Most radicals first");
                var rows = data[keys[index]].Where(x=>(double)x["people"]>0).OrderByDescending(x=>(double)x["rad"]).ToList();
                if (rows.Count==0) Text(body,"No members recorded.",13);
                foreach (var x in rows)
                {
                    var line = WelcomeLine(body,index==3 ? "ig-"+x["id"] : index==1 ? "ui-rail-state" : "ui-ic-worker",26);
                    var detail = new VisualElement();
                    detail.style.flexGrow = detail.style.flexShrink = 1;
                    detail.style.minWidth = 0;
                    line.Add(detail);
                    Counts(detail,(string)x["name"],x);
                    if (index==1)
                    {
                        string state = (string)x["id"];
                        Control(detail,"Local markets",()=>Open("markets",state));
                    }
                }
            });
        }

        void MonthlyAllegiance(VisualElement panel,JObject data)
        {
            bool any = false;
            foreach (var item in ((JObject)data["causes"]).Properties())
            {
                double r = (double)item.Value["rad"]*1000, l = (double)item.Value["loy"]*1000;
                if (Math.Abs(r)+Math.Abs(l) < 0.5) continue;
                any = true;
                string cause = item.Name switch {
                    "sol_fall" => "Falling standard of living", "sol_rise" => "Rising standard of living",
                    "below_expected" => "Below expected living standard", "diluted" => "Migration and deaths",
                    "turned" => "Loyalists turning neutral", "cooled" => "Radicals turning neutral",
                    "moves" => "Living standard after moving", "fired" => "Lost jobs", _ => item.Name };
                Text(panel, $"{cause}    ·    {r:+#,0;-#,0;0} radicals    ·    {l:+#,0;-#,0;0} loyalists");
            }
            if (!any) Text(panel, "No monthly changes recorded.");
            var links = Row(panel);
            Control(links, "Government",()=>Navigate("interests"));
            Control(links, "Food and living standards", () => Open("population"));
            Control(links, "Wages", () => Open("workforce"));
            Control(links, "Taxes", () => Open("budget"));
            Control(links, "Construction", () => Open("construction"));
        }
    }
}
