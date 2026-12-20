# DiplomacyViewsActions.cs (act)

- C# file: `Unity/Assets/Simulation/Native/DiplomacyViewsActions.cs`
- JavaScript reference: `ui/screens/diplomacy.js`
- Model: claude-opus-5-5 (high effort); 30692 tokens in, 16853 out, about $0.46
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Gains are estimates for one `Actions` call and unmeasured. This method builds a dozen small JSON tiles. No step in it is asymptotically bad, so there is no order-of-magnitude rewrite available inside this file. The gains below are constant-factor.

1. **Deal loop: lookups done once per call instead of once per deal** (hot-path hoisting, caching). `D("agree",i)`, `D("ally",i)`, `emb["goodwill"]`, `ag["proposals"][nid]` and `ag["answers"][b]["score"]` were re-read for each of the 4 deals, and `D("agree",i)` was read twice for a held trade deal. Each is now read at most once, and only the first time it is needed, so errors are raised at the same points as before. Estimated ~1.3–1.6× on the deal loop (unmeasured).
2. **War lookup without LINQ** (allocations). `ag["wars"].FirstOrDefault(lambda)` allocated a closure over `nid`, a delegate and an enumerator. It is now a plain `foreach` with an identical null check (`ArgumentNullException`). Estimated ~1.1× on that step (unmeasured).
3. **Embargo scan** (allocations, hot path):
   - When there are no overrides, an empty `new JArray()` is no longer allocated.
   - The scan uses an indexed loop.
   - `o["nation"]` is converted once instead of twice, and `o["target"]` at most once. Both are still read only when the original would have read them.
   - Estimated ~1.2–1.5× on this loop (unmeasured).
4. **Text building** (allocations). `ScoreLines` and the impose tip used `List<string>` plus `string.Join`; they now use `StringBuilder`. `Values<string>()` is still used, so array flattening and null handling are the same, and null entries still come out as empty. Estimated ~1.2× on those strings (unmeasured).
5. **Fixed strings computed once** (hoisting):
   - The "… Signed." tips for each deal are precomputed into a static array.
   - The held statuses ("active · tariffs cut 30%" / "60%") and the bloc tips are constants.
   - Repeated reads of `imp["reason"]`, `imp["lawName"]`, `blocs["of"]`, `ag["embassy"]` and `EmbassyWhy(blocked)` are cached.
   - Estimated ~1.05–1.1× (unmeasured).
6. **Tile objects built with `JObject.Add(new JProperty)`** (data layout, micro). This replaces 10 indexer sets per tile, which each did a lookup and fired change hooks. It goes through the same `JProperty(string, object)` constructor and the same implicit `JToken` conversions, so the tokens and their order are identical. Estimated ~1.05× (unmeasured).

## Risks

- None of the changes above alter values, the order of operations, the floating-point maths, the exceptions thrown or the serialized output.
- **Not done, for that reason:** caching the embargo/override scan across all `Actions` calls of one `NativeDiplomacy` instance. Scanning once per `Agreements` call instead of once per nation would turn N × overrides into a single pass. It is only safe if no code mutates `state["trade"]["overrides"]` during the instance's lifetime, which this file cannot guarantee. It would need confirmation from the other partial files, or `Agreements` would have to pass in a precomputed index.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeDiplomacy
    {
        public static JObject Agreements(NativeWorld w,int me)=>new NativeDiplomacy(w).Agreements(me);
        static readonly (string kind,string label,string icon,int bar,string tip)[] Deals={
            ("treaty","Treaty","scroll",20,"Tariffs between you cut to ×0.7 both ways."),
            ("pact","Trade Agreement","trade",40,"Tariffs between you cut to ×0.4 both ways."),
            ("guarantee","Guarantee","shield",40,"You guarantee their independence: relations rise (+25 to the relations target) and claims on them are harder."),
            ("alliance","Alliance","diplomacy",60,"A full alliance: relations rise (+30 to the relations target) and your claim power joins theirs.")};
        // Deals[d].tip + " Signed." precomputed (declared after Deals: textual static init order within this file)
        static readonly string[] DealSignedTips=BuildSignedTips();
        static string[] BuildSignedTips()
        {
            var r=new string[Deals.Length];
            for(int k=0;k<Deals.Length;k++) r[k]=Deals[k].tip+" Signed.";
            return r;
        }
        const string InviteTip="Invite them into your Trade League: members trade tariff-free, the leader's tariff faces outsiders.";
        const string AskTip="Ask to join their Trade League: members trade tariff-free, the leader's tariff faces outsiders.";
        static string EmbassyWhy(string code)=>code switch {
            "self"=>"that is you","decentralized"=>"no government to open an embassy with","exists"=>"already open",
            "relations"=>"relations are already 50 or more","goodwill"=>"the embassy has earned all the goodwill it can (50)",
            "war"=>"a tariff war stands between you","embargo"=>"an embargo stands between you",_=>code};
        static string BlocWhy(string code)=>code switch {
            "self"=>"that is you","decentralized"=>"no government","not_leader"=>"you lead no Power Bloc",
            "member"=>"already in the bloc","gdp"=>"their economy is not smaller than the leader's",
            "leverage"=>"leverage advantage under 200","declined"=>"they declined within 2 years",
            "in_bloc"=>"already in a bloc","minor"=>"below Major Power rank","cooldown"=>"formed or tried within 24 months",
            "same_law"=>"they already have your Education System law","pending"=>"a demand to them is open",
            "gate"=>"they can't enact that law","leader_law"=>"your law changed",_=>code};
        static string ScoreLines(JToken offer,bool invite)
        {
            var sb=new StringBuilder(256);var parts=offer["parts"];bool first=true;
            void Add(string key,string label)
            {
                var t=parts?[key];
                if(t==null)return;
                double v=(double)t;
                if(!first) sb.Append('\n');
                first=false;
                sb.Append(label).Append(": ").Append(v>=0?"+":"−").Append(ProgressText.Num(Math.Abs(RoundJs(v*10)/10),1));
            }
            Add("base","V3 starting score");
            if(invite)
            {
                Add("leverage","Your leverage advantage over them, halved (at most 200)");
                Add("own","Their own bloc's cohesion"); Add("bloc","Your bloc's cohesion");
            }
            else
            {
                Add("leverage","Their leverage advantage over you, halved (at most 200)");
                Add("cohesion","Cohesion their bloc loses by taking you"); Add("trade","Trade between you");
                Add("relations","Relations (50 amicable, 80 friendly)");Add("dependence","Your dependence on them");
            }
            sb.Append("\nScore ").Append(ProgressText.Num(offer["score"],1)).Append(" (accepts at ").Append((object)offer["accept"]).Append(" or more)");
            return sb.ToString();
        }
        JArray Actions(int me,int b,JObject ag)
        {
            int i=me*N+b;
            double rel=D("rel",i);
            string nid=Id(b),home=Id(me);
            var actions=new JArray();
            JObject Cmd(string kind,JObject args)=>new JObject{["kind"]=kind,["args"]=args};
            void Tile(string id,string label,string icon,string tone,string status,string tip,JObject cmd=null,string sent=null,string dialog=null)
            {
                var tile=new JObject();
                tile.Add(new JProperty("id",(JToken)id));
                tile.Add(new JProperty("label",(JToken)label));
                tile.Add(new JProperty("icon",(JToken)icon));
                tile.Add(new JProperty("tone",(JToken)tone));
                tile.Add(new JProperty("status",(JToken)status));
                tile.Add(new JProperty("statusIcon",(JToken)(tone=="neg"?"lock":tone=="warn"?"timer":"check")));
                tile.Add(new JProperty("tip",(JToken)tip));
                tile.Add(new JProperty("cmd",(object)(JToken)cmd));
                tile.Add(new JProperty("dialog",(JToken)dialog));
                tile.Add(new JProperty("off",(JToken)(cmd==null && dialog==null)));
                if(sent!=null) tile["sent"]=sent;
                if(sent!=null || id=="truce" && cmd!=null) tile["refresh"]=true;
                actions.Add(tile);
            }
            var embassy=ag["embassy"];
            var emb=embassy["to"][nid];
            bool on=(bool)emb["on"];
            string blocked=(string)emb["blocked"],cost=ProgressText.Money(embassy["cost"])+" a week";
            string embassyTip=$"An embassy lifts relations by 0.21 a week, up to +50 in all, for {cost}; the goodwill earned stays when it ends.";
            if(on) Tile("embassy","Recall embassy","close","active",(bool)emb["stalled"]?"unpaid: no gain this week · "+cost:"active · +0.21 a week · "+cost,
                $"Stop paying {cost}. The goodwill earned stays. {embassyTip}",Cmd("recallEmbassy",new JObject{["to"]=nid}),"embassy");
            else if(blocked!=null)
            {
                string ew=EmbassyWhy(blocked);
                Tile("embassy","Improve relations","diplomacy","neg",ew,$"Improve relations: {ew}. {embassyTip}");
            }
            else Tile("embassy","Improve relations","diplomacy","pos","available · "+cost,embassyTip,Cmd("improveRelations",new JObject{["to"]=nid}),"embassy");

            // values read at most once, and only when first needed (same evaluation points as before)
            double agree=0,ally=0,goodwill=0,ansScore=0;
            bool hasAgree=false,hasAlly=false,hasGoodwill=false,hasAns=false,hasProps=false;
            JToken props=null;
            for(int d=0;d<Deals.Length;d++)
            {
                var (kind,label,icon,bar,tip)=Deals[d];
                bool trade=d<2;   // treaty, pact
                bool held;
                if(trade)
                {
                    if(!hasAgree){agree=D("agree",i);hasAgree=true;}
                    held=agree>=(d==0?1:2);
                }
                else
                {
                    if(!hasAlly){ally=D("ally",i);hasAlly=true;}
                    held=ally>=(d==2?1:2);
                }
                if(held)
                {
                    string status=trade?(agree==1?"active · tariffs cut 30%":"active · tariffs cut 60%"):"active";
                    Tile(kind,label,icon,"active",status,DealSignedTips[d]);
                    continue;
                }
                if(rel<bar)
                {
                    string shortText="",title="";
                    if(on || blocked==null || blocked=="relations")
                    {
                        if(!hasGoodwill){goodwill=(double)emb["goodwill"];hasGoodwill=true;}
                        if(bar-rel>50-goodwill)
                        {
                            shortText=" · beyond an embassy";
                            title="; one embassy lifts relations by at most 50 in all";
                        }
                        else
                        {
                            var wk=ProgressText.Num(Math.Ceiling((bar-rel)/.21-1e-9),0);
                            shortText=$" · ~{wk} wk with an embassy";
                            title=$"; about {wk} weeks with an embassy (+0.21 a week)";
                        }
                    }
                    Tile(kind,label,icon,"warn",$"needs {bar}{shortText}",$"{tip} Relations {RoundJs(rel)}: needs {bar} or more{title}.");
                    continue;
                }
                if(!hasProps){props=ag["proposals"][nid];hasProps=true;}
                string code=(string)props[kind];
                if(code!=null && code!="relations")
                {
                    string why=code=="limit"?"you hold as many trade agreements as you may":code=="exists"?"already signed":code;
                    Tile(kind,label,icon,"neg",why,$"{tip} Blocked: {why}.");
                    continue;
                }
                bool yes;
                if(!trade) yes=true;
                else
                {
                    if(!hasAns){ansScore=(double)ag["answers"][b]["score"];hasAns=true;}
                    yes=ansScore>=0;
                }
                Tile(kind,label,icon,yes?"pos":"warn",yes?"available · they accept":"available · they will refuse",tip,
                    Cmd("proposeAgreement",new JObject{["to"]=nid,["kind"]=kind}),kind);
            }
            var blocs=ag["blocs"] as JObject;
            var invite=blocs?["invite"]?[nid] as JObject;
            var offer=invite??blocs?["ask"]?[nid] as JObject;
            if(offer!=null)
            {
                var ofTok=blocs["of"];
                string ofN=(string)ofTok?[nid];
                if(ofN==null || ofN!=(string)ofTok[home])
                {
                    bool own=invite!=null,yes=(double)offer["score"]>=(double)offer["accept"];
                    string label=own?"Invite to Power Bloc":"Ask to join Power Bloc";
                    string tip=own?InviteTip:AskTip;
                    string why=BlocWhy((string)offer["reason"]);
                    if(why!=null) Tile("bloc",label,"crown","neg",why,$"{tip} Blocked: {why}.");
                    else Tile("bloc",label,"crown",yes?"pos":"warn","available · "+(yes?"they accept":"they will refuse")+
                        " ("+ProgressText.Num(offer["score"],0)+" of "+offer["accept"]+")",tip+"\n"+ScoreLines(offer,own),
                        Cmd(own?"inviteToBloc":"askToJoin",new JObject{[own?"target":"leader"]=nid}),"bloc");
                }
            }
            if(blocs?["impose"]?[nid] is JObject imp)
            {
                string reason=(string)imp["reason"];
                if(reason!="principle" && reason!="not_leader")
                {
                    string why=reason=="cooldown"?"they refused within a year":BlocWhy(reason);
                    double chance=(double?)imp["chance"]??0;string ch=RoundJs(chance*100)+"%";
                    var lawName=imp["lawName"];
                    var sb=new StringBuilder(512);
                    sb.Append("Demand that they adopt your Education System law, ").Append((object)lawName).Append(" (they have ").Append((object)imp["cur"])
                      .Append("). They may enact it at once (+10% Success), put it off (then they can start no other law), or refuse (relations −30, Trade League cohesion −5). No new demand to them for a year after a refusal.");
                    if(imp["principle"] is JArray terms)
                        foreach(var s in terms.Values<string>()) sb.Append('\n').Append(s);
                    sb.Append("\nChance a checkpoint moves the law on for them: ").Append(ch).Append('.');
                    sb.Append("\nOnce the law is in force: relations +20.");
                    string tip=sb.ToString();
                    if(why!=null) Tile("impose","Demand Education System","book","neg",why,tip+"\nBlocked: "+why+".");
                    else Tile("impose","Demand Education System","book",chance>=.2?"pos":"warn","available · "+lawName+", "+ch+" a checkpoint",
                        tip,Cmd("imposeLaw",new JObject{["target"]=nid}),"impose");
                }
            }
            int ownEmbargo=-1;bool theirs=false;
            if(state["trade"]?["overrides"] is JArray ovr)
            {
                int count=ovr.Count;
                for(int index=0;index<count;index++)
                {
                    var o=ovr[index];
                    if((string)o["kind"]=="embargo" && ((int?)o["until"]??week+1)>week)
                    {
                        string nation=(string)o["nation"];
                        string target=null;bool hasTarget=false;
                        if(ownEmbargo<0 && nation==home)
                        {
                            target=(string)o["target"];hasTarget=true;
                            if(target==nid) ownEmbargo=index;
                        }
                        if(nation==nid)
                        {
                            if(!hasTarget){target=(string)o["target"];hasTarget=true;}
                            if(target==home) theirs=true;
                        }
                    }
                }
            }
            if(ownEmbargo>=0) Tile("embargo","Lift embargo","barred-gate","active","embargo in force","Lift your embargo: trade with them may open again.",Cmd("override",new JObject{["cancel"]=ownEmbargo}));
            else Tile("embargo","Embargo","barred-gate","warn",theirs?"they embargo you · answer in kind":"available · −35 relations","Stops all trade with them for 26 weeks; relations target −35 while it lasts. Lift or renew it on the Trade screen.",Cmd("override",new JObject{["kind"]="embargo",["target"]=nid}));
            Tile("claim","Claim a state…","flag","pos","pick a border state","Press a claim on one of their border states: taken at the month end if your power is enough; relations fall by 25 for 5 years.",dialog:"claim");
            var wars=ag["wars"];
            if(wars==null) throw new ArgumentNullException("source");
            JToken war=null;
            foreach(var x in wars)
            {
                if((string)x["with"]==nid){war=x;break;}
            }
            if(war!=null) Tile("truce","Truce","diplomacy",rel< -40?"neg":"pos",rel< -40?"relations below −40: they refuse":
                "available · tariff war, "+ProgressText.Num(war["rounds"]??0,0)+" rounds","Offer a truce: ends the tariff war if they accept (relations −40 or more).",
                rel< -40?null:Cmd("truce",new JObject{["with"]=nid}));
            return actions;
        }
    }
}
```