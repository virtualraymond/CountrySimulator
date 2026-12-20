# AlertViews.Text.cs (act)

- C# file: `Unity/Assets/Simulation/Native/AlertViews.Text.cs`
- JavaScript reference: `ui/screens/alerts.js`
- Model: claude-opus-5-5 (high effort); 22425 tokens in, 8745 out, about $0.26
- Prompt: first version (performance, allocation-light)
- Result: candidate not applied and not parity-checked.

---

1. **Changes**

- **Per-kind evaluation.** `nation`, `other`, `state`, `good`, `ev`, `rival`, `where`, `count` and `buildings` were all computed before the `switch` for every alert. Each one is a table lookup, often a linear `IndexOf`. They are now computed only in the cases that use them, as the JS template literals do. `nation` is cached in a local, because the rival check and the text can both need it.
- **`bloc` case.** It no longer resolves `leader`, `target` and `lawName` for every `act`. Each branch resolves only the names it prints.
- **`Name`.** `t[table]` is looked up once into a local instead of up to four times.
- **`bank-failure` professions.** The LINQ `Select` and the fallback `new JArray()` are replaced by a plain loop into a `string[]`. The lambda forced `t`, `a` and `me` into a heap closure object that was allocated on every call to `Message`. Without it, all local functions use stack closures and that allocation is gone. Element order and the `", "` joining are unchanged.
- **`creditors-restless`.** `Number(a["weeksLeft"])` is read once instead of twice.
- **`using System.Linq;`.** Removed, as it is no longer used.

2. **Risks**

- **Per-kind evaluation (including `bloc`).** Before, a malformed field that the current kind does not print could still throw. Examples are an object-valued `state` on a `panic` alert, or an out-of-range float id on `with`. The C# then failed where the JS reference does not. Now no exception is raised and the normal text is produced, which matches the JS reference.
- This change also assumes the `GameTables` indexer, `Has`, `Value`, `Number`, `Num`, `Percent` and `Money` have no side effects. They read as pure lookup and format helpers.
- For well-formed alerts the output is identical.

3. **Optimised file**

```csharp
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
            string nationCache=null;
            string Nat()=>nationCache??=Nation("nation");
            string Other()=>Nation("with");
            string State()=>Name("states",a["state"]);
            string Good()=>Name("goods",a["good"]);
            string Ev()=>Has(a["event"])?Name("events",a["event"]):"an event";
            bool Rival()=>me!=null && Has(a["nation"]) && Nat()!=Name("nations",me);
            string Where()=>Rival()?" in "+Nat():"";
            string Buildings()=>D("count")+" building"+(Number(a["count"])==1?"":"s");
            switch (kind)
            {
                case "owners-overdrawn": return $"Owners in {Nat()} are overdrawn ({M("amount")})";
                case "override-expiring":
                case "override-expired": return "Your "+Words("override")+(On(a["good"])?" on "+Good():"")+
                    (kind=="override-expiring"?" ends in 2 weeks":" has ended");
                case "command-rejected": return $"Decision \"{Value(a["command"],"undefined")}\" was not carried out ({Words("code")})";
                case "command-unknown": return $"Decision \"{Value(a["command"],"undefined")}\" is not known yet";
                case "panic": return $"Panic in {Nat()}'s banks: a year's losses are {P("loss_share")} of their capital";
                case "strain": return $"Strain in {Nat()}'s banks: confidence fell {D("conf_drop")} points; {Value(a["timer"],"13")} weeks to steady them";
                case "continent-crisis": return $"A continent-wide banking crisis: {P("panic_deposit_share")} of deposits are in panic";
                case "bank-failure":
                {
                    string title=$"Banks in {Nat()} failed";
                    if (!Has(a["recap"])) return title+". Deposits cut "+P("cut_share")+(On(a["bailout"])?" (bailed out)":"");
                    string jobs="";
                    if (a["professions"] is JArray profs && profs.Count>0)
                    {
                        var parts=new string[profs.Count];
                        for (int i=0;i<parts.Length;i++) parts[i]=Name("professions",profs[i]);
                        jobs=string.Join(", ",parts);
                    }
                    return $"{title}. Owners paid {M("recap")}. Treasury lost {M("treasuryLoss")} in deposits and paid {M("rescued")} in aid. "+
                        $"Deposit cut {P("cut_share")}. Businesses lost {M("businesses")}. Households lost {M("households")}"+
                        (jobs.Length>0?" ("+jobs+")":"")+"."+(Number(a["shortfall"])>0?" Capital still needed "+M("shortfall")+".":"");
                }
                case "tax-crisis": return $"Tax crisis in {Nat()}: debt is {P("debt_output")} of yearly output";
                case "gold-drain": return $"Gold drain in {Nat()}: the vault lost {P("lost")} in 13 weeks";
                case "unemployment": return $"Unemployment in {Nat()} is {P("amount")}";
                case "servants-dismissed": return $"Servants dismissed in {State()}: a quarter or more of their places gone this month (about {Heads(Number(a["amount"]))} people)";
                case "plots-full": return $"Subsistence Farming in {State()} is full: the unemployed there stay unemployed";
                case "mine-exhausted": return $"The {Good()} deposit in {State()} is worked out";
                case "disease-pressure": return $"Disease pressure is high in {State()}";
                case "cholera": return "Cholera in "+State();
                case "famine": return $"Famine in {State()}: "+(Has(a["starving"])?
                    $"{P("starving")} starving, {Percent(Number(a["severe"],0))} severely":"fed "+P("fed"));
                case "treasury-overdrawn": return $"The treasury of {Nat()} is overdrawn"+(Has(a["amount"])?" ("+M("amount")+")":"");
                case "works-advice": return $"Unemployment in {Nat()} has stayed past the works line ({P("avg3")})";
                case "budget-act": return $"A budget act for the {Words("tax")} tax goes to the Interest Groups{Where()}";
                case "relations-hit": return Nat()+"'s partial default hurt relations";
                case "default-card": return Nat()+" must choose how to meet its debts";
                case "forced-budget": return Nat()+" is on a forced budget";
                case "law-enacted": return Nat()+" enacted "+(On(a["law"])?Words("law"):"the "+Words("tax")+" tax");
                case "campaign-stalled": return Nat()+"'s law enactment has stalled";
                case "movement-formed": return $"A {Words("movement")} movement formed in {Nat()}";
                case "campaign-failed": return Nat()+"'s law enactment failed";
                case "reserves-short": return Nat()+" lacks the reserves the law needs";
                case "bloc":
                    return (string)a["act"] switch
                    {
                        "bloc_form"=>Nat()+" formed a Trade League",
                        "bloc_joined" or "bloc_joined_invited"=>Nat()+" joined the Trade League of "+Other(),
                        "bloc_leave"=>Nat()+" left the Trade League of "+Other(),
                        "bloc_disband"=>"The Trade League of "+Other()+" is disbanded",
                        "bloc_invite_declined"=>Nat()+" declined the Trade League invitation of "+Other(),
                        "bloc_principle_added"=>Nat()+"'s Trade League adopted a principle",
                        "bloc_principle_upgraded"=>Nat()+"'s Trade League upgraded a principle",
                        "bloc_principle_removed"=>Nat()+"'s Trade League removed a principle",
                        "bloc_principle_swapped"=>Nat()+"'s Trade League swapped a principle",
                        "bloc_ask_declined"=>Nat()+" declined the request of "+Other()+" to join its Trade League",
                        "impose_demand"=>$"{Nation("leader")} demands that {Nation("target")} adopt {Value(a["lawName"],"the Education System law")} (Education System)",
                        "impose_enact"=>$"{Nation("target")} began enacting {Value(a["lawName"],"the Education System law")} at the demand of {Nation("leader")}",
                        "impose_defer"=>$"{Nation("target")} put off the demand of {Nation("leader")} to adopt {Value(a["lawName"],"the Education System law")}",
                        "impose_refused"=>$"{Nation("target")} refused to adopt {Value(a["lawName"],"the Education System law")}: relations {Value(a["rel"],"undefined")}, cohesion {Value(a["coh"],"undefined")}",
                        "impose_done"=>$"{Nation("target")} adopted {Value(a["lawName"],"the Education System law")} as {Nation("leader")} demanded: relations +{Value(a["rel"],"undefined")}",
                        "impose_ended"=>$"The demand of {Nation("leader")} that {Nation("target")} adopt {Value(a["lawName"],"the Education System law")} lapsed",
                        _=>"A Power Bloc changed"
                    };
                case "agreement": return $"{Nat()} and {Other()} signed "+(On(a["agreement"])?"a "+Words("agreement")+" agreement":"an agreement");
                case "agreement-strained": return $"The {Words("agreement")} agreement with {Other()} is strained";
                case "embassy-ended": return $"Your embassy to {Other()} ended"+(On(a["why"])?": "+Words("why"):"");
                case "tariff-war": return "Tariff war with "+Other();
                case "secession-vote": return $"{State()} votes on leaving {Nat()}";
                case "general-strike": return "General strike in "+Nat();
                case "strike": return "Strike in "+State();
                case "bread-riot": return "Bread riot in "+State();
                case "defiant": return Group("group")+" defy the government"+(Rival()?" of "+Nat():"");
                case "group-angry": return Group("group")+Where()+" are unhappy";
                case "temperament": return Value(a["leader"],"A new leader")+" leads "+Group("group",true)+Where();
                case "regime-fall": return $"The government of {Nat()} fell; {Group("ruling",true)} rule";
                case "revolution-brewing": return "Revolution is brewing in "+Nat();
                case "revolution": return "Revolution in "+Nat();
                case "regime-danger": return $"The regime in {Nat()} is in danger ({D("unrest")}% of the people radical)";
                case "tech": return Nat()+" learned "+Name("techs",a["tech"]);
                case "methods-law": return $"{Nat()}: a law in force forbids a production method; {Buildings()} switched back";
                case "methods-auto": return $"{Nat()} moved {Buildings()} to the newest production method";
                case "research-idle": return $"Innovation in {Nat()} is unused: nothing to study";
                case "fork-open": return Rival()?Nat()+" reaches a fork in its national path":"A fork in the national path is open";
                case "creditors-restless":
                {
                    double weeksLeft=Number(a["weeksLeft"]);
                    string time=weeksLeft>=52 ? Num(weeksLeft/52)+" years" : Value(a["weeksLeft"],"?")+" weeks";
                    return $"{Nat()} defaulted: creditors are restless. Another default within {time} means receivership";
                }
                case "receivership": return Nat()+" is under a debt commission";
                case "collapse": return Nat()+" has collapsed";
                case "game-over": return "The game is over ("+Words("end")+")";
                case "ai-lead": return Nat()+" takes a new course";
                case "event-card": return (Rival()?Nat()+" faces a decision: ":"A decision is waiting: ")+Ev();
                case "shortage-forecast": return $"{Good()} in {State()} is on course to be rationed (every stock in the state empty) in about {D("weeks")} week"+(Number(a["weeks"])==1?"":"s");
                case "debt-nearing": return $"Debt in {Nat()} is {P("debt_output")} of yearly output: a tax crisis comes at 80%";
                case "service-nearing": return $"Debt service takes {P("service_share")} of {Nat()}'s revenue: default comes at 40%";
                case "overheat-nearing": return $"Bank lending is up {Num(Number(a["growth"],0)*100)}% on the year and still rising: past 15% the boom overheats";
                case "rent-squeeze": return $"Rents are squeezing: lodging at {D("ratio",2)}× its usual level in {D("count")} of your states";
                case "bread-dear": return $"{Good()} is expensive (1.4× normal or more) in {D("count")} of your states";
                case "gazette": return Rival()?$"{Ev()} in {Nat()}: settled without a card":"Decided for you and reported in the Gazette: "+Ev();
                default: return kind.Replace('-',' ');
            }
        }
    }
}
```