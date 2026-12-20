using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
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
            var lines=new List<string>();var parts=offer["parts"];
            void Add(string key,string label)
            {
                if(parts?[key]==null)return;
                double v=(double)parts[key];
                lines.Add(label+": "+(v>=0?"+":"−")+ProgressText.Num(Math.Abs(RoundJs(v*10)/10),1));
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
            return string.Join("\n",lines)+"\nScore "+ProgressText.Num(offer["score"],1)+" (accepts at "+offer["accept"]+" or more)";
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
                var tile=new JObject{["id"]=id,["label"]=label,["icon"]=icon,["tone"]=tone,["status"]=status,
                    ["statusIcon"]=tone=="neg"?"lock":tone=="warn"?"timer":"check",["tip"]=tip,
                    ["cmd"]=cmd,["dialog"]=dialog,["off"]=cmd==null && dialog==null};
                if(sent!=null) tile["sent"]=sent;
                if(sent!=null || id=="truce" && cmd!=null) tile["refresh"]=true;
                actions.Add(tile);
            }
            var emb=ag["embassy"]["to"][nid];
            bool on=(bool)emb["on"];
            string blocked=(string)emb["blocked"],cost=ProgressText.Money(ag["embassy"]["cost"])+" a week";
            string embassyTip=$"An embassy lifts relations by 0.21 a week, up to +50 in all, for {cost}; the goodwill earned stays when it ends.";
            if(on) Tile("embassy","Recall embassy","close","active",(bool)emb["stalled"]?"unpaid: no gain this week · "+cost:"active · +0.21 a week · "+cost,
                $"Stop paying {cost}. The goodwill earned stays. {embassyTip}",Cmd("recallEmbassy",new JObject{["to"]=nid}),"embassy");
            else if(blocked!=null) Tile("embassy","Improve relations","diplomacy","neg",EmbassyWhy(blocked),$"Improve relations: {EmbassyWhy(blocked)}. {embassyTip}");
            else Tile("embassy","Improve relations","diplomacy","pos","available · "+cost,embassyTip,Cmd("improveRelations",new JObject{["to"]=nid}),"embassy");
            foreach(var (kind,label,icon,bar,tip) in Deals)
            {
                bool trade=kind=="treaty" || kind=="pact";
                bool held=trade?D("agree",i)>=(kind=="treaty"?1:2):D("ally",i)>=(kind=="guarantee"?1:2);
                if(held)
                {
                    string cut=trade?" · tariffs cut "+(D("agree",i)==1?30:60)+"%":"";
                    Tile(kind,label,icon,"active","active"+cut,tip+" Signed.");
                    continue;
                }
                if(rel<bar)
                {
                    string shortText="",title="";
                    if(on || blocked==null || blocked=="relations")
                    {
                        if(bar-rel>50-(double)emb["goodwill"])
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
                string code=(string)ag["proposals"][nid][kind];
                if(code!=null && code!="relations")
                {
                    string why=code=="limit"?"you hold as many trade agreements as you may":code=="exists"?"already signed":code;
                    Tile(kind,label,icon,"neg",why,$"{tip} Blocked: {why}.");
                    continue;
                }
                bool yes=!trade || (double)ag["answers"][b]["score"]>=0;
                Tile(kind,label,icon,yes?"pos":"warn",yes?"available · they accept":"available · they will refuse",tip,
                    Cmd("proposeAgreement",new JObject{["to"]=nid,["kind"]=kind}),kind);
            }
            var blocs=ag["blocs"] as JObject;
            var invite=blocs?["invite"]?[nid] as JObject;
            var offer=invite??blocs?["ask"]?[nid] as JObject;
            if(offer!=null && ((string)blocs["of"]?[nid]==null || (string)blocs["of"][nid]!=(string)blocs["of"][home]))
            {
                bool own=invite!=null,yes=(double)offer["score"]>=(double)offer["accept"];
                string label=own?"Invite to Power Bloc":"Ask to join Power Bloc";
                string tip=(own?"Invite them into your Trade League":"Ask to join their Trade League")+
                    ": members trade tariff-free, the leader's tariff faces outsiders.";
                string why=BlocWhy((string)offer["reason"]);
                if(why!=null) Tile("bloc",label,"crown","neg",why,$"{tip} Blocked: {why}.");
                else Tile("bloc",label,"crown",yes?"pos":"warn","available · "+(yes?"they accept":"they will refuse")+
                    " ("+ProgressText.Num(offer["score"],0)+" of "+offer["accept"]+")",tip+"\n"+ScoreLines(offer,own),
                    Cmd(own?"inviteToBloc":"askToJoin",new JObject{[own?"target":"leader"]=nid}),"bloc");
            }
            if(blocs?["impose"]?[nid] is JObject imp && (string)imp["reason"]!="principle" && (string)imp["reason"]!="not_leader")
            {
                string why=(string)imp["reason"]=="cooldown"?"they refused within a year":BlocWhy((string)imp["reason"]);
                double chance=(double?)imp["chance"]??0;string ch=RoundJs(chance*100)+"%";
                var tips=new List<string>{"Demand that they adopt your Education System law, "+imp["lawName"]+" (they have "+imp["cur"]+"). They may enact it at once (+10% Success), put it off (then they can start no other law), or refuse (relations −30, Trade League cohesion −5). No new demand to them for a year after a refusal."};
                if(imp["principle"] is JArray terms) tips.AddRange(terms.Values<string>());
                tips.Add("Chance a checkpoint moves the law on for them: "+ch+".");tips.Add("Once the law is in force: relations +20.");
                string tip=string.Join("\n",tips);
                if(why!=null) Tile("impose","Demand Education System","book","neg",why,tip+"\nBlocked: "+why+".");
                else Tile("impose","Demand Education System","book",chance>=.2?"pos":"warn","available · "+imp["lawName"]+", "+ch+" a checkpoint",
                    tip,Cmd("imposeLaw",new JObject{["target"]=nid}),"impose");
            }
            int index=0,ownEmbargo=-1;bool theirs=false;
            foreach(var o in state["trade"]?["overrides"] as JArray??new JArray())
            {
                if((string)o["kind"]=="embargo" && ((int?)o["until"]??week+1)>week)
                {
                    if(ownEmbargo<0 && (string)o["nation"]==home && (string)o["target"]==nid) ownEmbargo=index;
                    if((string)o["nation"]==nid && (string)o["target"]==home) theirs=true;
                }
                index++;
            }
            if(ownEmbargo>=0) Tile("embargo","Lift embargo","barred-gate","active","embargo in force","Lift your embargo: trade with them may open again.",Cmd("override",new JObject{["cancel"]=ownEmbargo}));
            else Tile("embargo","Embargo","barred-gate","warn",theirs?"they embargo you · answer in kind":"available · −35 relations","Stops all trade with them for 26 weeks; relations target −35 while it lasts. Lift or renew it on the Trade screen.",Cmd("override",new JObject{["kind"]="embargo",["target"]=nid}));
            Tile("claim","Claim a state…","flag","pos","pick a border state","Press a claim on one of their border states: taken at the month end if your power is enough; relations fall by 25 for 5 years.",dialog:"claim");
            var war=ag["wars"].FirstOrDefault(x=>(string)x["with"]==nid);
            if(war!=null) Tile("truce","Truce","diplomacy",rel< -40?"neg":"pos",rel< -40?"relations below −40: they refuse":
                "available · tariff war, "+ProgressText.Num(war["rounds"]??0,0)+" rounds","Offer a truce: ends the tariff war if they accept (relations −40 or more).",
                rel< -40?null:Cmd("truce",new JObject{["with"]=nid}));
            return actions;
        }
    }
}
