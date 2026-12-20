# ProgressViewsEvents.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ProgressViewsEvents.cs`
- JavaScript reference: `ui/screens/cards.js`
- Model: claude-opus-5-5 (high effort); 19285 tokens in, 14977 out, about $0.38
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **`OwnCards`: index the inbox once instead of scanning it for every card** (algorithmic complexity / allocations). The original called `Rows(world.Inbox).LastOrDefault(predicate)` per card. That is O(cards × inbox), with a closure on every call and the kind and nation strings re-parsed for every entry. The inbox is now walked once into a compact list of `event_choose` entries for this nation. The list holds each entry's pre-resolved match token (`args.card` if it exists, otherwise `args.event`). Each card then scans that short list backwards and stops at the first hit, which is the same element `LastOrDefault` returns. The index is built lazily at the first card that passes the filter, so any exception from a malformed inbox entry is still thrown at the same point and in the same entry order. Estimated 5–50× for this method on a busy inbox (unmeasured).

2. **`CrisisOptions` household cash: skip states owned by other nations** (hot-path restructuring / cache-friendly access). The original did an integer division `owner[i/professions]` for every household slot of every state in the world. Now each owning state's contiguous `professions` slice is summed and foreign states are skipped entirely. Summation order and `Math.Max` per element are unchanged, so the double result is bit-identical. Any tail (a length that is not a multiple, or `professions == 0`) still runs the original expression, so the same exceptions occur. Estimated 3–20× on that loop, roughly proportional to the number of nations (unmeasured).

3. **`Cards`: remove per-card and per-label waste** (allocations / hot-path hoisting). Specifically:
   - The `new[]{"text","chips","chipTones","tone"}` array is now static instead of allocated per label.
   - The `labels.Any` and `offered.Any` closures are replaced by loops.
   - `offered.First` and `label["id"]` are read once instead of repeatedly.
   - The `STATE_UNIT` token, the `states.rows` array and the politics unrest token are fetched lazily once per call. They are still read only on the same paths as before.
   - The `notices.Where` iterator is replaced by a loop.

   Estimated 1.2–1.6× for `Cards` (unmeasured).

4. **`Status`: one pass instead of `Where().ToArray()` plus `Select().Min()`** (allocations / loop fusion). This drops an array, two iterators, a closure and boxing through LINQ's nullable `Min`. The min semantics are identical: nulls are ignored, and the result is null if no value is present. Estimated 1.5–3× for that part (unmeasured).

5. **`CrisisQueued`: a loop instead of the `Any` closure** (allocations). This is minor, about 1.1× (unmeasured).

## Risks

None. Every change keeps the same values, order of operations, floating-point summation order and exception points.

These larger gains were left out because they need other files or knowledge of them:
- **Event lookup:** `Lookup("events", id)` probably scans rows linearly. An id→row index belongs in the file that defines `Lookup`.
- **Alerts scan in `Status`:** `Rows(state["alerts"]).Reverse()` buffers the whole alert history. A direct backward index walk needs `Rows` to be guaranteed a plain `JArray`→`JObject` view.
- **Repeated `CrisisQueued` call:** caching its result between `Status` and `Cards` is only safe if callers guarantee the inbox does not change between the two calls.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ProgressViews
    {
        static readonly string[] CardReplyCopyKeys={"text","chips","chipTones","tone"};

        string Title(string id) => (string)Lookup("events",id)?["name"] ?? (string)data["eventCopy"]["CARD_TITLES"][id] ?? id;
        IEnumerable<JObject> Options(string id,string stage)
        {
            var copy=data["eventCopy"];
            var special=copy["CODE_CHOICES"][id];
            return Rows((stage!=null?special?[stage]:null) ?? special?["default"] ?? copy["rows"][id]);
        }
        bool CrisisQueued()
        {
            foreach (var c in Rows(world.Inbox))
                if ((string)c["kind"]=="crisisCard" && (string)c["nation"]==nation) return true;
            return false;
        }
        // The player's queued event_choose commands, in inbox order, each with the token it matches cards on.
        List<(JObject entry,JToken key,bool byCard)> QueuedEventChoices()
        {
            var list=new List<(JObject entry,JToken key,bool byCard)>();
            foreach (var c in Rows(world.Inbox))
            {
                if ((string)c["kind"]!="event_choose" || (string)c["nation"]!=nation) continue;
                var args=c["args"];
                var cardTok=args["card"];
                if (Exists(cardTok)) list.Add((c,cardTok,true));
                else list.Add((c,args["event"],false));
            }
            return list;
        }
        List<JObject> OwnCards()
        {
            var result=new List<JObject>();
            List<(JObject entry,JToken key,bool byCard)> queuedChoices=null;
            foreach (var card in Rows(Obj(state["events"])?["cards"]))
            {
                if ((int)card["nation"]!=n || NativeEvents.Stale(world,card)) continue;
                if (queuedChoices==null) queuedChoices=QueuedEventChoices();
                JObject queued=null;
                if (queuedChoices.Count>0)
                {
                    JToken cardId=card["id"], cardEvent=card["event"];
                    for (int i=queuedChoices.Count-1;i>=0;i--)
                    {
                        var q=queuedChoices[i];
                        if (JToken.DeepEquals(q.key,q.byCard?cardId:cardEvent)) { queued=q.entry; break; }
                    }
                }
                var chosen=queued?["args"]["choice"] ?? (card["choice"]?.Type==JTokenType.Integer && (int)card["choice"]==-1?null:card["choice"]);
                var item=new JObject { ["card"]=card,["remaining"]=Exists(card["due"])?new JValue(Math.Max(0,(int)card["due"]-week)):null };
                if (chosen!=null || card["choice"]!=null) item["chosen"]=chosen;
                result.Add(item);
            }
            return result;
        }
        JObject Status(List<JObject> cards)
        {
            int pending=0;
            int? due=null;
            for (int i=0;i<cards.Count;i++)
            {
                var c=cards[i];
                if (Exists(c["chosen"])) continue;
                pending++;
                var r=(int?)c["remaining"];
                if (r.HasValue && (!due.HasValue || r.Value<due.Value)) due=r;
            }
            string tech=null;
            foreach (var alert in Rows(state["alerts"]).Reverse())
            {
                if ((int?)alert["week"]<week-1) break;
                if ((string)alert["kind"]!="tech" || !Mine(alert["nation"])) continue;
                tech=(string)Lookup("techs",(string)alert["tech"])?["name"] ?? (string)alert["tech"];
                break;
            }
            bool crisis=At(Obj(state["banks"])?["panic"],n)==1 && At(Obj(state["central"])?["card"],n,-1)==0 && !CrisisQueued();
            return new JObject { ["pending"]=pending,["due"]=due,["crisis"]=crisis,["pause"]=tech!=null,["tech"]=tech };
        }
        JObject Cards(List<JObject> cards,JObject status)
        {
            var result=(JObject)status.DeepClone();
            var details=new JArray();
            JToken stateUnit=null; bool stateUnitRead=false;
            JArray stateRows=null;
            JToken unrest=null; bool unrestRead=false;
            foreach (var entry in cards)
            {
                var card=(JObject)entry["card"];
                string id=(string)card["event"];
                var row=Lookup("events",id);
                var enact=(string)card["kind"]=="enactment"?Lookup("enact_events",id):null;
                var offered=NativeEvents.OfferedChoices(world,card) ?? new JArray();
                int? unit=null;
                if (card["unit"]?.Type==JTokenType.Integer)
                {
                    if (!stateUnitRead) { stateUnit=data["eventCopy"]["STATE_UNIT"]; stateUnitRead=true; }
                    if (stateUnit.Values<string>().Contains(id)) unit=(int?)card["unit"];
                }
                JToken where=null;
                if (unit.HasValue && unit>=0)
                {
                    if (stateRows==null) stateRows=(JArray)data["states"]["rows"];
                    if (unit<stateRows.Count) where=stateRows[unit.Value];
                }
                var bloc=id.StartsWith("BLOC_",StringComparison.Ordinal)?NativeBlocs.CardView(world,card):null;
                if (bloc!=null) bloc["from"]=Lookup("nations",(string)bloc["from"])?["name"] ?? bloc["from"];
                var labels=enact==null?Options(id,(string)card["stage"]).ToList():EnactLabels(enact,card);
                foreach (var option in offered)
                {
                    bool found=false;
                    for (int i=0;i<labels.Count;i++)
                        if (JToken.DeepEquals(labels[i]["id"],option)) { found=true; break; }
                    if (!found) labels.Add(new JObject { ["id"]=option,["label"]=option });
                }
                var firstOffered=offered.First;
                var replies=new JArray();
                foreach (var label in labels)
                {
                    var labelId=label["id"];
                    bool open=false;
                    foreach (var o in offered)
                        if (JToken.DeepEquals(o,labelId)) { open=true; break; }
                    var reply=new JObject { ["id"]=labelId,["label"]=label["label"],["open"]=open,
                        ["default"]=JToken.DeepEquals(firstOffered,labelId),["cost"]=id=="L10" && (string)labelId=="A"?new JValue(13*WeeklyCost()):null };
                    for (int k=0;k<CardReplyCopyKeys.Length;k++)
                    {
                        string key=CardReplyCopyKeys[k];
                        if (label[key]!=null) reply[key]=label[key];
                    }
                    if ((double?)reply["cost"]>0 && reply["chips"] is JArray chips)
                        for (int i=0;i<chips.Count;i++) if ((string)chips[i]=="£ cost") chips[i]="−"+ProgressText.Money(reply["cost"]);
                    replies.Add(reply);
                }
                JToken turmoil=null;
                if (where!=null)
                {
                    if (!unrestRead) { unrest=Obj(state["politics"])?["unrest"]; unrestRead=true; }
                    turmoil=new JValue(At(unrest,unit.Value));
                }
                var item=new JObject { ["id"]=card["id"],["title"]=enact!=null?Resolve(card,(string)enact["title"]):Title(id),
                    ["remaining"]=entry["remaining"],["replies"]=replies,["enactment"]=enact!=null,
                    ["turmoil"]=turmoil,["bloc"]=bloc };
                if (entry["chosen"]!=null) item["chosen"]=entry["chosen"];
                if (where?["id"]!=null) item["stateId"]=where["id"];
                if (where?["name"]!=null) item["state"]=where["name"];
                if (enact!=null)
                {
                    item["description"]=Resolve(card,(string)enact["desc"]);
                    item["because"]=Resolve(card,(string)enact["because"]);
                }
                else if (row?["trigger"]!=null) item["because"]=row["trigger"];
                details.Add(item);
            }
            result["cards"]=details;
            result["options"]=(bool)status["crisis"]?CrisisOptions():new JArray();
            result["crisisQueued"]=CrisisQueued();
            var mineNotices=new JArray();
            foreach (var r in notices)
                if ((string)r["nation"]==nation) mineNotices.Add(r);
            result["notices"]=mineNotices;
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
            // Same summation order as the flat loop: state by state, profession by profession, owned states only.
            int covered=0;
            if (professions>0)
            {
                int states=owner.Length;
                for (int s=0;s<states;s++)
                {
                    int start=s*professions;
                    if (owner[s]!=n) continue;
                    int end=start+professions;
                    for (int i=start;i<end;i++) cash+=Math.Max(0,balances[i]);
                }
                covered=states*professions;
            }
            for (int i=covered;i<balances.Length;i++) if (owner[i/professions]==n) cash+=Math.Max(0,balances[i]);
            cash+=Math.Max(0,owners);
            cash+=Math.Max(0,treasury);
            foreach (var bd in Rows(state["buildings"])) if (owner[(int)bd["state"]]==n) cash+=Math.Max(0,(double?)bd["cash"]??0);
            foreach (var site in Rows(state["sites"])) if ((int?)site["nation"]==n) cash+=Math.Max(0,(double?)site["cash"]??0);
            double protectedWeeks=At(b["noFailUntil"],n)-week;
            for (int pass=0;pass<2;pass++)
            {
                bool rescue=pass==0;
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
```