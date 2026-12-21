using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ProgressViews
    {
        string Title(string id) => ProgressText.Name(world,"event",id);

        string DecisionDetails(string id,JObject unit)
        {
            if(id=="P5_PETITION")return "The Reform Clubs have petitioned for a change in the law.";
            if(unit==null)return null;
            if(id=="P5_DEFAULT")return ProgressText.Name(world,"nation",unit["debtor"])+" has defaulted on its debt.";
            if(id!="P5_AGREE")return null;
            string sender=ProgressText.Name(world,"nation",unit["from"]);
            return (string)unit["kind"] switch {
                "treaty"=>sender+" proposes a Treaty. Both countries would charge 70% of their usual tariffs on each other’s goods.",
                "pact"=>sender+" proposes a Trade Agreement. Both countries would charge 40% of their usual tariffs on each other’s goods.",
                "guarantee"=>sender+" offers to guarantee your independence.",
                "alliance"=>sender+" proposes an alliance.",
                _=>sender+" proposes an agreement."
            };
        }

        static string DecisionEffect(string id,string choice) => (id,choice) switch {
            ("P5_DEFAULT","A")=>"Improve relations with the debtor at the cost of support from the Millmasters.",
            ("P5_DEFAULT","B")=>"Double the term and halve the interest rate on the bonds held by your banks.",
            ("P5_DEFAULT","C")=>"Supervise the debtor’s finances for ten years.",
            ("P5_PETITION","A")=>"Open a one-year reform opportunity for voting rights or the press.",
            ("P5_PETITION","B")=>"Lose support from the Reform Clubs and the Leagues.",
            _=>null
        };

        IEnumerable<JObject> Options(string id,string stage)
        {
            var copy=data["eventCopy"];
            var special=copy["CODE_CHOICES"][id];
            return Rows((stage!=null?special?[stage]:null) ?? special?["default"] ?? copy["rows"][id]);
        }
        bool CrisisQueued()=>Rows(world.Inbox).Any(c=>(string)c["kind"]=="crisisCard" && (string)c["nation"]==nation);
        List<JObject> OwnCards()
        {
            var result=new List<JObject>();
            foreach (var card in Rows(Obj(state["events"])?["cards"]))
            {
                if ((int)card["nation"]!=n || NativeEvents.Stale(world,card)) continue;
                var queued=Rows(world.Inbox).LastOrDefault(c=>(string)c["kind"]=="event_choose" && (string)c["nation"]==nation &&
                    (Exists(c["args"]["card"])?JToken.DeepEquals(c["args"]["card"],card["id"]):JToken.DeepEquals(c["args"]["event"],card["event"])));
                var chosen=queued?["args"]["choice"] ?? (card["choice"]?.Type==JTokenType.Integer && (int)card["choice"]==-1?null:card["choice"]);
                var item=new JObject { ["card"]=card,["remaining"]=Exists(card["due"])?new JValue(Math.Max(0,(int)card["due"]-week)):null };
                if (chosen!=null || card["choice"]!=null) item["chosen"]=chosen;
                result.Add(item);
            }
            return result;
        }
        JObject Status(List<JObject> cards)
        {
            var waiting=cards.Where(c=>!Exists(c["chosen"])).ToArray();
            int? due=waiting.Select(c=>(int?)c["remaining"]).Min();
            string tech=null;
            foreach (var alert in Rows(state["alerts"]).Reverse())
            {
                if ((int?)alert["week"]<week-1) break;
                if ((string)alert["kind"]!="tech" || !Mine(alert["nation"])) continue;
                tech=(string)Lookup("techs",(string)alert["tech"])?["name"] ?? (string)alert["tech"];
                break;
            }
            bool crisis=At(Obj(state["banks"])?["panic"],n)==1 && At(Obj(state["central"])?["card"],n,-1)==0 && !CrisisQueued();
            return new JObject { ["pending"]=waiting.Length,["due"]=due,["crisis"]=crisis,["pause"]=tech!=null,["tech"]=tech };
        }
        JObject Cards(List<JObject> cards,JObject status)
        {
            var result=(JObject)status.DeepClone();
            var details=new JArray();
            foreach (var entry in cards)
            {
                var card=(JObject)entry["card"];
                string id=(string)card["event"];
                var row=Lookup("events",id);
                var enact=(string)card["kind"]=="enactment"?Lookup("enact_events",id):null;
                var offered=NativeEvents.OfferedChoices(world,card) ?? new JArray();
                int? unit=card["unit"]?.Type==JTokenType.Integer && data["eventCopy"]["STATE_UNIT"].Values<string>().Contains(id)?(int?)card["unit"]:null;
                var where=unit.HasValue && unit>=0 && unit<((JArray)data["states"]["rows"]).Count?data["states"]["rows"][unit.Value]:null;
                var bloc=id.StartsWith("BLOC_",StringComparison.Ordinal)?NativeBlocs.CardView(world,card):null;
                if (bloc!=null) bloc["from"]=Lookup("nations",(string)bloc["from"])?["name"] ?? bloc["from"];
                var labels=enact==null?Options(id,(string)card["stage"]).ToList():EnactLabels(enact,card);
                foreach (var option in offered)
                    if (!labels.Any(o=>JToken.DeepEquals(o["id"],option))) labels.Add(new JObject { ["id"]=option,["label"]=ProgressText.DecisionChoice(id,(string)option)??(string)option,
                            ["text"]=DecisionEffect(id,(string)option) });
                var replies=new JArray();
                foreach (var label in labels)
                {
                    var reply=new JObject { ["id"]=label["id"],["label"]=label["label"],["open"]=offered.Any(o=>JToken.DeepEquals(o,label["id"])),
                        ["default"]=JToken.DeepEquals(offered.First,label["id"]),["cost"]=id=="L10" && (string)label["id"]=="A"?new JValue(13*WeeklyCost()):null };
                    foreach (string key in new[]{"text","chips","chipTones","tone"})
                        if (label[key]!=null) reply[key]=label[key];
                    if ((double?)reply["cost"]>0 && reply["chips"] is JArray chips)
                        for (int i=0;i<chips.Count;i++) if ((string)chips[i]=="£ cost") chips[i]="−"+ProgressText.Money(reply["cost"]);
                    replies.Add(reply);
                }
                var item=new JObject { ["id"]=card["id"],["title"]=enact!=null?Resolve(card,(string)enact["title"]):Title(id),
                    ["remaining"]=entry["remaining"],["replies"]=replies,["enactment"]=enact!=null,
                    ["turmoil"]=where!=null?new JValue(At(Obj(state["politics"])?["unrest"],unit.Value)):null,["bloc"]=bloc };
                if (entry["chosen"]!=null) item["chosen"]=entry["chosen"];
                if (where?["id"]!=null) item["stateId"]=where["id"];
                if (where?["name"]!=null) item["state"]=where["name"];
                if (enact!=null)
                {
                    item["description"]=Resolve(card,(string)enact["desc"]);
                    item["because"]=Resolve(card,(string)enact["because"]);
                }
                else if(DecisionDetails(id,card["unit"] as JObject) is string description)item["description"]=description;
                else if (row?["trigger"]!=null) item["because"]=row["trigger"];
                details.Add(item);
            }
            result["cards"]=details;
            result["options"]=(bool)status["crisis"]?CrisisOptions():new JArray();
            result["crisisQueued"]=CrisisQueued();
            result["notices"]=new JArray(notices.Where(r=>(string)r["nation"]==nation));
            return result;
        }

        JArray CrisisOptions()
        {
            var b=state["banks"];
            var nat=state["nations"];
            int banking=(int)At(nat["banking"],n), standard=(int)At(nat["standard"],n);
            int? t=(int?)data["techs"]?["index"]?["T-38"];
            bool known=t.HasValue && At(nat["tech"],n*((JArray)data["techs"]["rows"]).Count+t.Value)==1;
            double capital=At(b["capital"],n), deposits=At(b["deposits"],n);
            double silver=(double?)state["continent"]?["bullion"]?["silverPrice"] ?? 1/15.5;
            double reserves=(At(b["gold"],n)+At(b["silver"],n)*silver)/At(nat["par"],n,1);
            double ratio=banking==0?0:banking==1?.15:.25;
            double need=capital>0 && ratio>0?Math.Max(0,1.2*ratio*deposits-reserves):0;
            JObject Line(string label,double value,string unit="money")=>new JObject { ["label"]=label,["value"]=value,["unit"]=unit };
            JObject Option(string id,string title,string reason,JArray lines)=>new JObject { ["id"]=id,["title"]=title,["lock"]=reason,["lines"]=lines };
            var output=new JArray(Option("lend","Lend as last resort",banking!=3?"Requires a central bank.":known?null:
                "Research "+((string)Lookup("techs","T-38")?["name"]??"T-38")+".",new JArray(Line("Reserves to 1.2 × the requirement",need),
                Line("Central bank gold",At(Obj(state["central"])?["gold"],n)))));
            double owners=At(nat["ownersCash"],n), treasury=At(nat["treasury"],n), cash=0;
            var owner=world.Column<int>(state["states"]["nation"]);
            var balances=world.Column<double>(state["households"]["cash"]);
            int professions=balances.Length/owner.Length;
            for (int i=0;i<balances.Length;i++) if (owner[i/professions]==n) cash+=Math.Max(0,balances[i]);
            cash+=Math.Max(0,owners);
            cash+=Math.Max(0,treasury);
            foreach (var bd in Rows(state["buildings"])) if (owner[(int)bd["state"]]==n) cash+=Math.Max(0,(double?)bd["cash"]??0);
            foreach (var site in Rows(state["sites"])) if ((int?)site["nation"]==n) cash+=Math.Max(0,(double?)site["cash"]??0);
            double protectedWeeks=At(b["noFailUntil"],n)-week;
            foreach (bool rescue in new[]{true,false})
            {
                double d=Math.Max(0,deposits);
                double hole=protectedWeeks<=0 && capital<0?(.016*d-capital)/1.016:0;
                double recap=Math.Min(hole,Math.Min(Math.Max(0,owners),d));
                double rescued=rescue?Math.Min(hole-recap,Math.Min(Math.Max(0,treasury),d-recap)):0;
                double eligible=Math.Max(0,cash-recap-rescued), gap=hole-recap-rescued;
                double cut=Math.Min(gap,.30*Math.Min(d-recap-rescued,eligible)), share=eligible>0?cut/eligible:0;
                var lines=new JArray(Line("Private owners pay",recap),Line("Treasury bailout",rescued),
                    Line("Treasury deposits lost",Math.Max(0,treasury-rescued)*share),Line("All deposit losses",cut),Line("Share lost per holder",share,"pct"));
                if (protectedWeeks>0) lines.Add(Line("Weeks until another failure is possible",protectedWeeks,"qty"));
                if (gap>cut) lines.Add(Line("Capital still needed",(gap-cut)*1.016));
                output.Add(Option(rescue?"bailout":"fail",rescue?"Bail the banks out":"Let the banks fail",
                    rescue && banking<2?"Requires chartered banks.":null,lines));
            }
            output.Add(Option("suspend_gold","Suspend gold payments",standard==2?null:standard==3?"Already on paper money.":"Requires the gold standard.",
                new JArray(Line("Vault metal kept",reserves))));
            foreach (var option in output)
            {
                string id=(string)option["id"];
                var lines=(JArray)option["lines"];
                double total=id=="lend" || id=="suspend_gold" ? (double)lines[0]["value"] : (double)lines[1]["value"]+(double)lines[2]["value"];
                option["total"]=ProgressText.Money(total);
                foreach (JObject line in lines)
                {
                    var value=line["value"];
                    line["text"]=(string)line["unit"] switch {
                        "pct"=>ProgressText.Pct(value),"qty"=>ProgressText.Num(value),_=>ProgressText.Money(value)
                    };
                    line.Remove("value"); line.Remove("unit");
                }
            }
            return output;
        }
    }
}
