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
        string WatchKey => "ledger.watch." + setup.Map + "." + nation;
        JArray Pins => JArray.Parse(PlayerPrefs.GetString(WatchKey,"[]"));
        bool IsPinned(string route,string id) => Pins.Any(x => (string)x["route"] == route && (string)x["id"] == id);
        void StorePins(JArray pins)
        {
            PlayerPrefs.SetString(WatchKey,pins.ToString(Newtonsoft.Json.Formatting.None));
            PlayerPrefs.Save();
        }
        void Pin(string route,string id,string label)
        {
            if (!IsPinned(route,id))
            {
                var pins = Pins;
                var group = pins.Where(x => (string)x["route"]==route).ToList();
                if (group.Count >= (route=="good" ? 24 : 8)) group.First().Remove();
                pins.Add(new JObject { ["route"]=route, ["id"]=id, ["label"]=label });
                StorePins(pins);
            }
            Navigate("watch");
        }

        ScrollView Book(string title)
        {
            var panel = Panel();
            var header = Row(panel);
            Text(header,title,28,true).style.flexGrow = 1;
            Control(header,"Campaign",Desk);
            return panel;
        }

        string WatchWarnings(JObject view)
        {
            var prices = view["watch"]?["prices"];
            if (prices == null) return "";
            var warnings = Pins.Where(x => x["limit"] != null && (string)x["route"] == "good")
                .Where(x => prices[(string)x["id"]] is JValue price && price.Type != JTokenType.Null &&
                    ((bool?)x["above"] == true ? (double)price > (double)x["limit"] : (double)price < (double)x["limit"]))
                .Select(x => (string)x["label"]).ToList();
            return warnings.Count == 0 ? "" : "Price watch    ·    " + string.Join(", ", warnings);
        }

        void Outliner(JObject view)
        {
            var panel = Book("Outliner");
            var bar = Row(panel);
            Control(bar,"Markets",()=>Navigate("olmarket"));
            Control(bar,"Pinned goods",()=>Navigate("olgoods"));
            Control(bar,"Interest groups",()=>Navigate("oligs"));
            Control(bar,"Add good",()=>Navigate("good"));
            Control(bar,"Add state",()=>Navigate("state"));
            Text(panel,$"Treasury   £{(double)view["treasury"]:N2}     ·     Debt   £{(double)view["debt"]:N2}",21,true);
            Control(panel,"Explain the weekly balance",()=>Navigate("why"));
            var pins = Pins;
            if (!pins.Any()) Text(panel,"Pin goods or states to follow their prices and populations here.");
            foreach (var item in pins)
            {
                string route=(string)item["route"], id=(string)item["id"];
                var row=Row(panel);
                Control(row,(string)item["label"],()=>Navigate(route,id));
                int at = view["states"].Values<string>().ToList().IndexOf(id);
                double? price=(double?)view["prices"][id];
                string value = route=="good" && price.HasValue ? $"£{price:N2} in {view["place"]}" :
                    at>=0 ? $"{(double)view["population"][at]*1000:N0} people" : "Unavailable";
                Text(row,value).style.flexGrow=1;
                if (route=="good" && price.HasValue)
                    Control(row,"Explain",()=>Navigate("drawer","price:"+view["stateId"]+":"+id));
                Control(row,"Remove",()=>{ item.Remove(); StorePins(pins); Outliner(view); });
                if (route!="good" || !price.HasValue) continue;
                var condition=Row(panel);
                var op=new DropdownField(new System.Collections.Generic.List<string>{"Above £","Below £"},(bool?)item["above"]==false?1:0);
                var limit=new DoubleField { value=(double?)item["limit"]??price.Value };
                limit.style.width=120;
                condition.Add(op);
                condition.Add(limit);
                Control(condition,"Set alert",()=>{
                    if (!(limit.value>=0) || double.IsInfinity(limit.value)) return;
                    item["limit"]=limit.value;
                    item["above"]=op.index==0;
                    StorePins(pins);
                    Outliner(view);
                });
                if (item["limit"]!=null)
                {
                    Text(condition,$"Alert when {op.value}{limit.value:N2}",16,true);
                    Control(condition,"Clear",()=>{ ((JObject)item).Remove("limit"); StorePins(pins); Outliner(view); });
                }
            }
        }

        static string Figure(JToken value,string unit)
        {
            if (value==null || value.Type==JTokenType.Null) return "—";
            if (value.Type!=JTokenType.Integer && value.Type!=JTokenType.Float) return value.ToString();
            double v=(double)value;
            switch(unit)
            {
                case "money": case "price": return $"£{v:N2}";
                case "pct": return v.ToString("P1");
                case "weeks": return $"{v:N1} weeks";
                case "heads": return $"{v*1000:N0} people";
                default: return v.ToString("#,##0.###");
            }
        }

        void ExplainEntry(JObject view)
        {
            var e=view["entry"];
            var panel=Book((string)e["title"]);
            string unit=(string)e["unit"];
            Text(panel,Figure(e["value"],unit),30,true);
            if (!string.IsNullOrEmpty((string)e["hint"])) Text(panel,(string)e["hint"]);
            foreach (var key in new[]{"lines","extra"})
            {
                if (!(e[key] is JArray lines)) continue;
                foreach (var line in lines)
                {
                    var row=Row(panel);
                    Text(row,(string)line["label"]).style.flexGrow=1;
                    int sign=(int?)line["sign"]??0;
                    Text(row,(sign<0 ? "− " : sign>0 ? "+ " : "")+Figure(line["value"],(string)line["unit"]??unit),18,true);
                    if (line["link"]?.Type==JTokenType.String) Control(row,"Why?",()=>Navigate("drawer",(string)line["link"]));
                }
            }
            var links=Row(panel);
            foreach (string id in e["links"].Values<string>())
                Control(links,id.Split(':')[0].Replace('_',' '),()=>Navigate("drawer",id));
            Control(links,"Budget",()=>Open("budget"));
            Control(links,"Debt",()=>Open("debt"));
            Control(links,"Markets",()=>Open("markets"));
            Control(links,"Trade",()=>Open("trade"));
            Control(links,"Action log",()=>Navigate("log"));
        }

        void Journal(string route,JObject view)
        {
            bool news=route=="gazette";
            var panel=Book(news ? "The National Gazette" : "Action log");
            var bar=Row(panel);
            Control(bar,news ? "Action log" : "Gazette",()=>Navigate(news ? "log" : "gazette"));
            Control(bar,"Alerts and notices",()=>Alerts(0));
            Control(bar,"Events",()=>Open("events"));
            Text(panel,"Based on the latest 4,000 decisions since opening this campaign.",14);
            if (news)
            {
                var paper=view["paper"];
                int year=(int)paper["year"];
                var years=Row(panel);
                if(year>1836) Control(years,"Previous",()=>Navigate(route,(year-1).ToString()));
                Text(years,year.ToString(),24,true);
                if(year<new GameDate((int)view["week"]).Year) Control(years,"Next",()=>Navigate(route,(year+1).ToString()));
                if (paper["crisisName"]?.Type==JTokenType.String) Text(panel,(string)paper["crisisName"],22,true);
                bool any=false;
                foreach(var section in paper["sections"])
                {
                    if (!section["items"].Any()) continue;
                    any=true;
                    Text(panel,(string)section["title"],21,true);
                    foreach(var item in section["items"]) Text(panel,$"Week {(int)item["week"]%52+1}    {item["text"]}");
                }
                if (!any) Text(panel,"No reports for this year in the current log.");
                return;
            }
            var types=Row(panel);
            Control(types,"All",()=>Navigate(route));
            foreach(string kind in view["kinds"].Values<string>()) Control(types,kind.Replace('_',' '),()=>Navigate(route,kind));
            if (!view["records"].Any()) Text(panel,"No decisions recorded yet.");
            foreach (var item in view["records"])
            {
                var when=new GameDate((int)item["week"]);
                Text(panel,$"{when.Year}   ·   Week {when.WeekOfYear+1}    {item["text"]}",17,true);
                if(!string.IsNullOrEmpty((string)item["why"])) Text(panel,(string)item["why"],15);
            }
        }
    }
}
