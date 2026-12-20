using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        void Diplomacy(JObject view)
        {
            var panel = Panel();
            var header = Row(panel);
            Text(header, "Diplomacy", 28, true).style.flexGrow = 1;
            Control(header, "Trade", () => Open("trade"));
            Control(header, "Events", () => Open("events"));
            Control(header, "Back", Desk);
            var data = view["diplomacy"];
            var ag = data["ag"];
            var blocs = ag["blocs"] as JObject;
            var countries = data["countries"].OrderByDescending(c => (double)c["relations"]).ToArray();
            var queued = (JArray)data["queued"];
            string me = (string)view["nation"];
            string Name(string id) => id == me ? "You" : (string)countries.FirstOrDefault(x => (string)x["id"] == id)?["name"] ?? id;
            var status = Text(panel, (string)view["result"] ?? "", 16);
            var nav = Row(panel);
            var body = new VisualElement();
            panel.Add(body);
            var index = 0;

            void Order(string title, string kind, object args, string why = null, VisualElement parent = null)
            {
                var payload = JObject.FromObject(args);
                bool sent = queued.Any(q => (string)q["kind"] == kind &&
                    payload.Properties().All(p => JToken.DeepEquals(q["args"]?[p.Name], p.Value)));
                var row = Row(parent ?? body);
                Button button = null;
                button = Control(row, title, () =>
                {
                    var command = new JObject { ["nation"] = me, ["kind"] = kind, ["args"] = payload };
                    session.Issue(command);
                    queued.Add(command);
                    button.SetEnabled(false);
                    button.text = title + " · queued";
                    pending = status.text = title + " queued for the next weekly settlement.";
                });
                if (sent) button.text += " · queued";
                button.SetEnabled(!sent && why == null);
                if (!sent && why != null) Text(row, why.Replace('_',' '), 16);
            }

            void Country()
            {
                body.Clear();
                if (countries.Length == 0) { Text(body, "No foreign governments."); return; }
                var c = countries[index];
                string id = (string)c["id"];
                int i = (int)c["i"];
                double rel = (double)c["relations"];
                Choice(body, "Country   ·   ordered by relations",
                    countries.Select(x => $"{x["name"]}   {(double)x["relations"]:+0.0;-0.0;0}").ToArray(),
                    index, j => { if (j >= 0 && j != index) { index = j; Country(); } });
                var rank = blocs?["ranks"]?[id];
                var league = (string)blocs?["of"]?[id];
                Text(body, $"{c["name"]}   ·   {rank?["name"]}" + (league == null ? "" : "   ·   League of " + Name(league)), 22, true);
                Text(body, $"Relations {rel:N1} heading to {(double?)c["target"]:N1}   ·   closes 1% of the gap each week");
                Text(body, string.Join("    ", c["lines"].Select(l => $"{l["label"]} {(double)l["value"]:+0.0;-0.0;0}")), 15);
                var e = ag["embassy"];
                var embassy = e["to"][id];
                bool on = (bool)embassy["on"];
                Text(body, $"Embassy   ·   £{(double)e["cost"]:N2} per week   ·   +{e["gain"]} weekly   ·   goodwill {(double)embassy["goodwill"]:N1} / {e["max"]}");
                if ((bool)embassy["stalled"]) Text(body, "Unpaid this week. Goodwill is unchanged.");
                Order(on ? "Recall embassy" : "Improve relations", on ? "recallEmbassy" : "improveRelations",
                    new { to = id }, on ? null : (string)embassy["blocked"] switch
                    {
                        "relations" => "Relations have reached the embassy limit",
                        "goodwill" => "All goodwill earned", "war" => "Tariff war", "embargo" => "Embargo in force",
                        "decentralized" => "No government", var code => code
                    });
                var deal = ag["list"].FirstOrDefault(x => (string)x["nation"] == id);
                var answer = ag["answers"][i];
                Text(body, $"Trade offer score   {(double)answer["score"]:N1}   ·   accepts at zero or more", 19, true);
                Text(body, $"Economic effect {(double)answer["econ"]:N1}   ·   Interest groups {(double)answer["groups"]:N1}   ·   Free trade {answer["freeTrade"]}", 15);
                void Offer(string kind, string label, bool active, bool trade)
                {
                    int need = (int)ag["thresh"][kind];
                    string code = (string)ag["proposals"][id][kind];
                    string why = active ? "Active" : rel < need ? $"Needs relations of {need}" : code switch
                    {
                        "limit" => "Trade agreement limit reached", "standard" => "Living standards too far apart",
                        "exists" => "Already signed", _ => code
                    };
                    if (why == null) label += trade && (double)answer["score"] < 0 ? " · will refuse" : " · will accept";
                    Order(label, "proposeAgreement", new { to = id, kind }, why);
                }
                string signed = (string)deal?["kind"], ally = (string)deal?["ally"];
                Offer("treaty","Treaty · cut tariffs 30%",signed == "treaty" || signed == "pact",true);
                Offer("pact","Trade agreement · cut tariffs 60%",signed == "pact",true);
                Offer("guarantee","Guarantee independence · +25 relations target",ally != null,false);
                Offer("alliance","Alliance · +30 relations target and shared claim power",ally == "alliance",false);

                var invite = blocs?["invite"]?[id];
                var offer = invite ?? blocs?["ask"]?[id];
                if (offer != null && (league == null || league != (string)blocs["of"][me]))
                {
                    Text(body,$"Trade League score {offer["score"]}   ·   accepts at {offer["accept"]}",19,true);
                    Text(body,string.Join("   ·   ", ((JObject)offer["parts"]).Properties().Select(p => p.Name + " " + p.Value)),15);
                    var leverage = blocs["leverage"][id];
                    if (leverage != null) Text(body,$"Leverage {leverage["value"]} heading to {leverage["target"]}   ·   advantage {leverage["advantage"]}");
                    string reason = (string)offer["reason"] switch
                    {
                        "gdp" => "Their economy must be smaller", "declined" => "They declined in the past two years",
                        "leverage" => $"Needs a leverage advantage of {blocs["me"]["inviteAt"]}", var reasonCode => reasonCode
                    };
                    if (invite != null) Order("Invite to your Trade League","inviteToBloc",new {target=id},reason);
                    else Order("Ask to join their Trade League","askToJoin",new {leader=id},reason);
                }
                var demand = blocs?["impose"]?[id];
                string blocked = (string)demand?["reason"];
                if (demand != null && blocked != "principle" && blocked != "not_leader")
                {
                    Text(body,$"Education   ·   {demand["cur"]} to {demand["lawName"]}   ·   {(double)demand["chance"]:P0} per checkpoint");
                    Text(body,"Adoption earns +20 relations. Refusal costs 30 relations and 5 cohesion.",15);
                    Order("Demand Education System","imposeLaw",new {target=id},blocked switch
                    {
                        "gate" => "They cannot enact that law", "same_law" => "They have your law already",
                        "pending" => "Demand pending", "cooldown" => "They refused within the past year", _ => blocked
                    });
                }
                var embargo = data["embargoes"].FirstOrDefault(o => (string)o["target"] == id);
                if (data["embargoes"].Any(o => (string)o["nation"] == id)) Text(body,"They embargo your trade.");
                if (embargo == null) Order("Embargo · stop trade for 26 weeks, −35 relations target","override",new {kind="embargo",target=id});
                else Order("Lift embargo","override",new {cancel=(int)embargo["index"]},
                    queued.Any(q => (string)q["kind"]=="override") ? "Settle existing trade orders first" : null);
                var war = ag["wars"].FirstOrDefault(w => (string)w["with"] == id);
                if (war != null) Order($"Offer truce · {war["rounds"]} tariff war rounds","truce",new {with=id},rel < -40 ? "Relations below −40" : null);
                var risk = ag["risk"].FirstOrDefault(r => (string)r["nation"] == id);
                if (risk != null) Text(body,$"Tariff war risk   ·   You buy {(double)risk["share"]:P0} of their exports. Leading good is {risk["good"]}.");

                Text(body,"Border claims",20,true);
                var claims = data["claims"];
                var states = claims["states"].Where(s => (string)s["holder"] == id).ToArray();
                if (states.Length == 0) Text(body,"No shared border.");
                else
                {
                    Text(body,$"Power £{(double)claims["power"]:N0}   ·   requires {claims["bar"]}× their power at month end. Relations {claims["rel"]} for five years even on failure.");
                    foreach (var s in states)
                    {
                        double? ratio = (double?)s["ratio"];
                        string label = $"Press claim on {s["name"]}   ·   " + (ratio.HasValue ? $"{ratio:N2}×" : "unknown power");
                        if (!(ratio >= (double)claims["bar"])) label += " · will fail";
                        Order(label,"press_claim",new {state=(string)s["state"]},(string)s["code"] switch
                        {
                            "cooldown" => $"{claims["coolLeft"]} weeks left", "capital" => "Their capital",
                            "last_state" => "Their last state", "pending" => "Claim pending", var why => why
                        });
                    }
                }
                foreach (string direction in new[] {"buy","sell"})
                {
                    if (!c[direction].Any()) continue;
                    Text(body,"You " + direction + " per week   ·   " +
                        string.Join("   ·   ",c[direction].Select(g => $"{g["good"]} £{(double)g["value"]:N0}")));
                }
                var debt = c["debts"];
                Text(body,$"They owe £{(double)debt["theyOwe"]:N0}   ·   You owe £{(double)debt["weOwe"]:N0}");
                var intent = ag["intents"][i];
                if (intent["campaign"] is JObject law) Text(body,$"Campaigning for {law["law"]}   ·   {law["progress"]}");
                foreach (var site in intent["building"].Concat(intent["works"])) Text(body,$"Public works   ·   {site["type"]} in {site["state"]}");
                foreach (var m in c["moves"].Take(6)) Move(body,c,m);
                Control(body,"All moves by " + c["name"], () => Moves(index + 2));
            }

            void Move(VisualElement feed, JToken country, JToken move) =>
                Text(feed,$"Week {move["week"]}   ·   {country["name"]}   ·   {move["kind"]}   ·   {move["act"]} {move["target"]}".Replace('_',' '));

            void Moves(int filter)
            {
                body.Clear();
                var all = new[] {data["home"]}.Concat(countries).ToArray();
                var feed = new VisualElement();
                void Filter(int j)
                {
                    feed.Clear();
                    var recent = all.Where((_,i) => j == 0 || j == i+1).SelectMany(c => c["moves"].Select(m => (c,m)))
                        .OrderByDescending(x => (int)x.m["week"]).Take(120);
                    if (!recent.Any()) Text(feed,"No decisions recorded this session.");
                    foreach (var entry in recent) Move(feed,entry.c,entry.m);
                }
                Choice(body,"Decisions by country",new[]{"All"}.Concat(all.Select(c => (string)c["name"])).ToArray(),filter,Filter);
                body.Add(feed);
                Filter(filter);
            }

            void League()
            {
                body.Clear();
                if (blocs == null) { Text(body,"Trade Leagues unavailable."); return; }
                var player = blocs["me"];
                var bloc = player["bloc"] as JObject;
                Text(body,"Trade League",22,true);
                Text(body,"Once a second member joins, members trade tariff-free and share the leader’s external tariff. The leader’s trade centres handle 25% more.");
                if (bloc == null)
                    Order("Form a Trade League","formBloc",new {},(string)player["form"] switch
                    {
                        "minor" => "Requires Great or Major Power rank", "cooldown" => "Formation attempted in the last 24 months", var code => code
                    });
                else
                {
                    bool leads = (bool)player["leads"];
                    Text(body,$"Leader   ·   {Name((string)bloc["leader"])}   ·   cohesion {bloc["cohesion"]} heading to {bloc["target"]}");
                    Text(body,$"Mandates {bloc["mandates"]} / {bloc["maxMandates"]}   ·   {bloc["progress"]} of {bloc["need"]}   ·   {bloc["rate"]["weekly"]} per week");
                    var leave = player["leave"];
                    Order(leads ? "Disband the league for all members" : "Leave league","leaveBloc",new {},(string)leave["reason"] switch
                    {
                        "cooldown" => $"Requires {leave["weeks"]} weeks of membership",
                        "leverage" => $"Leader advantage {leave["advantage"]} exceeds {leave["limit"]}", var code => code
                    });
                    var p = blocs["principles"];
                    Text(body,$"Principles   ·   {p["free"]} free picks   ·   up to {p["max"]} groups",20,true);
                    foreach (var g in p["groups"])
                    {
                        string group = (string)g["id"];
                        int level = (int?)bloc["principles"][group] ?? 0;
                        if (!leads && level == 0) continue;
                        Text(body,$"{g["name"]}   ·   level {level}",18,true);
                        foreach (var tier in g["levels"])
                        {
                            string effects = string.Join("   ·   ",tier["effects"].Select(x => $"{x["label"]} {x["text"]}"));
                            Text(body,$"{tier["level"]}   ·   " + (effects.Length == 0 ? "No modeled effect" : effects),15);
                        }
                        if (!leads) continue;
                        string Why(string code, JToken timer) => code switch
                        {
                            "maxed" => "Maximum level", "too_many" => "Group limit reached",
                            "cooldown" => $"{timer} weeks left", "mandates" => "Insufficient mandates",
                            "closed_borders" => "Requires opening borders", "identity" => "Unavailable to Trade Leagues", _ => code
                        };
                        var adopt = g["adopt"];
                        Order((level > 0 ? "Upgrade" : "Adopt") + $" · {adopt["cost"]} mandates","adoptPrinciple",
                            new {group},Why((string)adopt["code"],p["weeksLeft"]));
                        if (!(g["change"] is JObject change)) continue;
                        Order($"Remove · {p["cost"]} mandate","changePrinciple",new {group},Why((string)change["remove"],change["weeksLeft"]));
                        var swaps = change["into"].ToArray();
                        if (swaps.Length == 0) continue;
                        var slot = new VisualElement();
                        void Swap(int j)
                        {
                            if (j < 0) return;
                            slot.Clear();
                            var s = swaps[j];
                            Order($"Swap for {s["name"]} · {p["cost"]} mandate","changePrinciple",new {group,into=(string)s["id"]},
                                Why((string)s["code"],change["weeksLeft"]),slot);
                        }
                        Choice(body,"Replace at level one",swaps.Select(s => (string)s["name"]).ToArray(),0,Swap);
                        body.Add(slot);
                        Swap(0);
                    }
                }
                Text(body,"World leagues",20,true);
                if (!blocs["list"].Any()) Text(body,"No leagues formed yet.");
                foreach (var b in blocs["list"])
                    Text(body,$"#{b["rank"]}   ·   {Name((string)b["leader"])}   ·   cohesion {b["cohesion"]}   ·   " +
                        string.Join(", ",b["members"].Values<string>().Select(Name)));
            }

            Control(nav,"Countries",Country);
            Control(nav,"Moves",() => Moves(0));
            Control(nav,"Trade League",League);
            Country();
        }
    }
}
