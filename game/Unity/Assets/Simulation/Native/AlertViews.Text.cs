using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class AlertViews
    {
        static string Message(GameTables t,string me,JObject a,string kind)
        {
            string Name(string table,JToken id)
            {
                if (!Has(id)) return "?";
                if (!t.Has(table)) return Value(id);
                var rows=t[table];
                int index=id.Type is JTokenType.Integer or JTokenType.Float ? (int)id : rows.IndexOf((string)id);
                return index>=0 && index<rows.Count ? Value(rows[index]["name"],Value(id)) : Value(id);
            }
            string Nation(string field)=>Name("nations",a[field]);
            string Words(string field)=>Value(a[field]).Replace('_',' ');
            string P(string field)=>Percent(Number(a[field]));
            string M(string field)=>Money(Number(a[field]));
            string D(string field,int dp=0)=>Num(Number(a[field]),dp);
            string Group(string field,bool lower=false)
            {
                string name=Name("interest_groups",a[field]);
                if (!name.StartsWith("the ",StringComparison.OrdinalIgnoreCase)) name="The "+name;
                return lower && name.StartsWith("The ",StringComparison.Ordinal) ? "the "+name.Substring(4) : name;
            }
            string nation=Nation("nation");
            string Other()=>Nation("with");
            string State()=>Name("states",a["state"]);
            string Good()=>Name("goods",a["good"]);
            string EventName()
            {
                if(!Has(a["event"]))return "an event";
                string id=(string)a["event"];
                return (string)t.Find("events",id)?["name"] ?? (string)t.Find("enact_events",id)?["title"]
                    ?? ProgressText.DecisionTitle(id) ?? Name("events",a["event"]);
            }
            bool Rival()=>me!=null && Has(a["nation"]) && nation!=Name("nations",me);
            string Where()=>Rival()?" in "+nation:"";
            string Buildings()
            {
                double count=Number(a["count"]);
                return Num(count)+" building"+(count==1?"":"s");
            }
            switch (kind)
            {
                case "owners-overdrawn": return $"Owners in {nation} are overdrawn ({M("amount")})";
                case "override-expiring":
                case "override-expired": return "Your "+Words("override")+(On(a["good"])?" on "+Good():"")+
                    (kind=="override-expiring"?" ends in 2 weeks":" has ended");
                case "command-rejected": return $"Decision \"{Value(a["command"],"undefined")}\" was not carried out ({Words("code")})";
                case "command-unknown": return $"Decision \"{Value(a["command"],"undefined")}\" is not known yet";
                case "panic": return $"Panic in {nation}'s banks: a year's losses are {P("loss_share")} of their capital";
                case "strain": return $"Strain in {nation}'s banks: confidence fell {D("conf_drop")} points; {Value(a["timer"],"13")} weeks to steady them";
                case "continent-crisis": return $"A continent-wide banking crisis: {P("panic_deposit_share")} of deposits are in panic";
                case "bank-failure":
                    string title=$"Banks in {nation} failed";
                    if (!Has(a["recap"])) return title+". Deposits cut "+P("cut_share")+(On(a["bailout"])?" (bailed out)":"");
                    string jobs="";
                    if(a["professions"] is JArray professions && professions.Count>0)
                    {
                        var names=new string[professions.Count];
                        for(int i=0;i<names.Length;i++) names[i]=Name("professions",professions[i]);
                        jobs=string.Join(", ",names);
                    }
                    return $"{title}. Owners paid {M("recap")}. Treasury lost {M("treasuryLoss")} in deposits and paid {M("rescued")} in aid. "+
                        $"Deposit cut {P("cut_share")}. Businesses lost {M("businesses")}. Households lost {M("households")}"+
                        (jobs.Length>0?" ("+jobs+")":"")+"."+(Number(a["shortfall"])>0?" Capital still needed "+M("shortfall")+".":"");
                case "tax-crisis": return $"Tax crisis in {nation}: debt is {P("debt_output")} of yearly output";
                case "gold-drain": return $"Gold drain in {nation}: the vault lost {P("lost")} in 13 weeks";
                case "unemployment": return $"Unemployment in {nation} is {P("amount")}";
                case "servants-dismissed": return $"Servants dismissed in {State()}: a quarter or more of their places gone this month (about {Heads(Number(a["amount"]))} people)";
                case "plots-full": return $"Subsistence Farming in {State()} is full: the unemployed there stay unemployed";
                case "mine-exhausted": return $"The {Good()} deposit in {State()} is worked out";
                case "disease-pressure": return $"Disease pressure is high in {State()}";
                case "cholera": return "Cholera in "+State();
                case "famine": return $"Famine in {State()}: "+(Has(a["starving"])?
                    $"{P("starving")} starving, {Percent(Number(a["severe"],0))} severely":"fed "+P("fed"));
                case "treasury-overdrawn": return $"The treasury of {nation} is overdrawn"+(Has(a["amount"])?" ("+M("amount")+")":"");
                case "works-advice": return $"Unemployment in {nation} has stayed past the works line ({P("avg3")})";
                case "budget-act": return $"A budget act for the {Words("tax")} tax goes to the Interest Groups{Where()}";
                case "relations-hit": return nation+"'s partial default hurt relations";
                case "default-card": return nation+" must choose how to meet its debts";
                case "forced-budget": return nation+" is on a forced budget";
                case "law-enacted": return nation+" enacted "+(On(a["law"])?Words("law"):"the "+Words("tax")+" tax");
                case "campaign-stalled": return nation+"'s law enactment has stalled";
                case "movement-formed": return $"A {Words("movement")} movement formed in {nation}";
                case "campaign-failed": return nation+"'s law enactment failed";
                case "reserves-short": return nation+" lacks the reserves the law needs";
                case "bloc":
                    string leader=Nation("leader"), target=Nation("target"), law=Value(a["lawName"],"the Education System law");
                    return (string)a["act"] switch
                    {
                        "bloc_form"=>nation+" formed a Trade League",
                        "bloc_joined" or "bloc_joined_invited"=>nation+" joined the Trade League of "+Other(),
                        "bloc_leave"=>nation+" left the Trade League of "+Other(),
                        "bloc_disband"=>"The Trade League of "+Other()+" is disbanded",
                        "bloc_invite_declined"=>nation+" declined the Trade League invitation of "+Other(),
                        "bloc_principle_added"=>nation+"'s Trade League adopted a principle",
                        "bloc_principle_upgraded"=>nation+"'s Trade League upgraded a principle",
                        "bloc_principle_removed"=>nation+"'s Trade League removed a principle",
                        "bloc_principle_swapped"=>nation+"'s Trade League swapped a principle",
                        "bloc_ask_declined"=>nation+" declined the request of "+Other()+" to join its Trade League",
                        "impose_demand"=>$"{leader} demands that {target} adopt {law} (Education System)",
                        "impose_enact"=>$"{target} began enacting {law} at the demand of {leader}",
                        "impose_defer"=>$"{target} put off the demand of {leader} to adopt {law}",
                        "impose_refused"=>$"{target} refused to adopt {law}: relations {Value(a["rel"],"undefined")}, cohesion {Value(a["coh"],"undefined")}",
                        "impose_done"=>$"{target} adopted {law} as {leader} demanded: relations +{Value(a["rel"],"undefined")}",
                        "impose_ended"=>$"The demand of {leader} that {target} adopt {law} lapsed",
                        _=>"A Power Bloc changed"
                    };
                case "agreement": return $"{nation} and {Other()} signed "+(On(a["agreement"])?"a "+Words("agreement")+" agreement":"an agreement");
                case "agreement-strained": return $"The {Words("agreement")} agreement with {Other()} is strained";
                case "embassy-ended": return $"Your embassy to {Other()} ended"+(On(a["why"])?": "+Words("why"):"");
                case "tariff-war": return "Tariff war with "+Other();
                case "secession-vote": return $"{State()} votes on leaving {nation}";
                case "general-strike": return "General strike in "+nation;
                case "strike": return "Strike in "+State();
                case "bread-riot": return "Bread riot in "+State();
                case "defiant": return Group("group")+" defy the government"+(Rival()?" of "+nation:"");
                case "group-angry": return Group("group")+Where()+" are unhappy";
                case "temperament": return Value(a["leader"],"A new leader")+" leads "+Group("group",true)+Where();
                case "regime-fall": return $"The government of {nation} fell; {Group("ruling",true)} rule";
                case "revolution-brewing": return "Revolution is brewing in "+nation;
                case "revolution": return "Revolution in "+nation;
                case "regime-danger": return $"The regime in {nation} is in danger ({D("unrest")}% of the people radical)";
                case "tech": return nation+" learned "+Name("techs",a["tech"]);
                case "methods-law": return $"{nation}: a law in force forbids a production method; {Buildings()} switched back";
                case "methods-auto": return $"{nation} moved {Buildings()} to the newest production method";
                case "research-idle": return $"Innovation in {nation} is unused: nothing to study";
                case "fork-open": return Rival()?nation+" reaches a fork in its national path":"A fork in the national path is open";
                case "creditors-restless":
                    string time=Number(a["weeksLeft"])>=52 ? Num(Number(a["weeksLeft"])/52)+" years" : Value(a["weeksLeft"],"?")+" weeks";
                    return $"{nation} defaulted: creditors are restless. Another default within {time} means receivership";
                case "receivership": return nation+" is under a debt commission";
                case "collapse": return nation+" has collapsed";
                case "game-over": return "The game is over ("+Words("end")+")";
                case "ai-lead": return nation+" takes a new course";
                case "event-card": return (Rival()?nation+" faces a decision: ":"A decision is waiting: ")+EventName();
                case "shortage-forecast": return $"{Good()} in {State()} is on course to be rationed (every stock in the state empty) in about {D("weeks")} week"+(Number(a["weeks"])==1?"":"s");
                case "debt-nearing": return $"Debt in {nation} is {P("debt_output")} of yearly output: a tax crisis comes at 80%";
                case "service-nearing": return $"Debt service takes {P("service_share")} of {nation}'s revenue: default comes at 40%";
                case "overheat-nearing": return $"Bank lending is up {Num(Number(a["growth"],0)*100)}% on the year and still rising: past 15% the boom overheats";
                case "rent-squeeze": return $"Rents are squeezing: lodging at {D("ratio",2)}× its usual level in {D("count")} of your states";
                case "bread-dear": return $"{Good()} is expensive (1.4× normal or more) in {D("count")} of your states";
                case "gazette": return Rival()?$"{EventName()} in {nation}: settled without a card":"Decided for you and reported in the Gazette: "+EventName();
                default: return kind.Replace('-',' ');
            }
        }
    }
}
