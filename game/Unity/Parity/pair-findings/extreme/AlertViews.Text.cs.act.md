# AlertViews.Text.cs (act)

- C# file: `Unity/Assets/Simulation/Native/AlertViews.Text.cs`
- JavaScript reference: `ui/screens/alerts.js`
- Model: claude-opus-5-5 (high effort); 22739 tokens in, 10559 out, about $0.30
- Prompt: extreme performance, ranked by estimated speedup
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Hot-path restructuring / algorithmic: lazy evaluation of names.** The original resolves `nation`, `with`, `state`, `good`, `event`, `rival` (which runs a second nation lookup for `me`), `where`, `count` and `buildings` on every call, whatever the kind. Each `Name` call can run a linear `IndexOf` over a table plus JToken conversions. Most kinds use one or two of these values, so each case now computes only what its text needs, in the same order. This also matches the JS, which only calls `N.*` for the fields a template uses. Estimated 3–8× per call for most kinds (unmeasured).
2. **Hot-path restructuring: `bloc` builds only its own sub-case.** `leader`, `target` and `law` were resolved for every `bloc` alert, together with `nation` and `other`. The switch expression is now a switch statement, and each act resolves only the names its text uses. Estimated 2–4× on `bloc` alerts (unmeasured).
3. **Allocations: no heap closure.**
   - The `Select(j=>Name(...))` lambda forced every captured local (`t`, `a`, `me`, `nation`…) into a heap display class plus a delegate on every call, even for kinds that never reach `bank-failure`.
   - Without the lambda, the local functions capture through a stack struct, so these allocations are gone. The LINQ enumerator and the `new JArray()` fallback are also removed.
   - Professions are now joined with a plain indexed loop into a `string[]`, giving the same order and separator.
   - Estimated 2 to 4 fewer allocations per call, about 10–20% less GC pressure (unmeasured).
4. **Hot-path restructuring: `t[table]` fetched once per `Name` call.** It was fetched up to 4 times; it is now held in a local. Estimated 5–15% faster per name lookup (unmeasured).
5. **Hot-path restructuring: repeated `Number(...)` calls hoisted.** `count`, `weeks` and `weeksLeft` were each parsed twice; each is now read once and reused, with the same values and the same `Num` arguments. Under 5% (unmeasured).

## Risks

- **Lazy evaluation (changes 1 and 2):** results differ only for malformed data, where an unused field lookup would have thrown. Examples are an integer id larger than `int` range, an object or array used as an id, or `a == null` for kinds that read no fields. In those cases the original threw before reaching the switch; the new code throws only if that kind actually uses the field. This matches the JS reference, which never evaluates unused fields. For valid alerts the output is identical.
- **Not done, needs other files:** a cached string-to-index dictionary per `GameTables` table would turn `IndexOf` from O(n) into O(1). It is left out because the semantics and mutability of `GameTables`' indexer and `IndexOf` are defined elsewhere.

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
            string State()=>Name("states",a["state"]);
            string Good()=>Name("goods",a["good"]);
            string Ev()=>Has(a["event"])?Name("events",a["event"]):"an event";
            bool Rival(string nation)=>me!=null && Has(a["nation"]) && nation!=Name("nations",me);
            string Where(string nation)=>Rival(nation)?" in "+nation:"";
            string Words(string field)=>Value(a[field]).Replace('_',' ');
            string P(string field)=>Percent(Number(a[field]));
            string M(string field)=>Money(Number(a[field]));
            string D(string field,int dp=0)=>Num(Number(a[field]),dp);
            string Buildings()
            {
                var c=Number(a["count"]);
                return Num(c,0)+" building"+(c==1?"":"s");
            }
            string Group(string field,bool lower=false)
            {
                string name=Name("interest_groups",a[field]);
                if (!name.StartsWith("the ",StringComparison.OrdinalIgnoreCase)) name="The "+name;
                return lower && name.StartsWith("The ",StringComparison.Ordinal) ? "the "+name.Substring(4) : name;
            }
            switch (kind)
            {
                case "owners-overdrawn": return $"Owners in {Nation("nation")} are overdrawn ({M("amount")})";
                case "override-expiring":
                case "override-expired": return "Your "+Words("override")+(On(a["good"])?" on "+Good():"")+
                    (kind=="override-expiring"?" ends in 2 weeks":" has ended");
                case "command-rejected": return $"Decision \"{Value(a["command"],"undefined")}\" was not carried out ({Words("code")})";
                case "command-unknown": return $"Decision \"{Value(a["command"],"undefined")}\" is not known yet";
                case "panic": return $"Panic in {Nation("nation")}'s banks: a year's losses are {P("loss_share")} of their capital";
                case "strain": return $"Strain in {Nation("nation")}'s banks: confidence fell {D("conf_drop")} points; {Value(a["timer"],"13")} weeks to steady them";
                case "continent-crisis": return $"A continent-wide banking crisis: {P("panic_deposit_share")} of deposits are in panic";
                case "bank-failure":
                {
                    string title=$"Banks in {Nation("nation")} failed";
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
                case "tax-crisis": return $"Tax crisis in {Nation("nation")}: debt is {P("debt_output")} of yearly output";
                case "gold-drain": return $"Gold drain in {Nation("nation")}: the vault lost {P("lost")} in 13 weeks";
                case "unemployment": return $"Unemployment in {Nation("nation")} is {P("amount")}";
                case "servants-dismissed": return $"Servants dismissed in {State()}: a quarter or more of their places gone this month (about {Heads(Number(a["amount"]))} people)";
                case "plots-full": return $"Subsistence Farming in {State()} is full: the unemployed there stay unemployed";
                case "mine-exhausted":
                {
                    string good=Good(), state=State();
                    return $"The {good} deposit in {state} is worked out";
                }
                case "disease-pressure": return $"Disease pressure is high in {State()}";
                case "cholera": return "Cholera in "+State();
                case "famine": return $"Famine in {State()}: "+(Has(a["starving"])?
                    $"{P("starving")} starving, {Percent(Number(a["severe"],0))} severely":"fed "+P("fed"));
                case "treasury-overdrawn": return $"The treasury of {Nation("nation")} is overdrawn"+(Has(a["amount"])?" ("+M("amount")+")":"");
                case "works-advice": return $"Unemployment in {Nation("nation")} has stayed past the works line ({P("avg3")})";
                case "budget-act":
                {
                    string nation=Nation("nation");
                    return $"A budget act for the {Words("tax")} tax goes to the Interest Groups{Where(nation)}";
                }
                case "relations-hit": return Nation("nation")+"'s partial default hurt relations";
                case "default-card": return Nation("nation")+" must choose how to meet its debts";
                case "forced-budget": return Nation("nation")+" is on a forced budget";
                case "law-enacted": return Nation("nation")+" enacted "+(On(a["law"])?Words("law"):"the "+Words("tax")+" tax");
                case "campaign-stalled": return Nation("nation")+"'s law enactment has stalled";
                case "movement-formed": return $"A {Words("movement")} movement formed in {Nation("nation")}";
                case "campaign-failed": return Nation("nation")+"'s law enactment failed";
                case "reserves-short": return Nation("nation")+" lacks the reserves the law needs";
                case "bloc":
                    switch ((string)a["act"])
                    {
                        case "bloc_form": return Nation("nation")+" formed a Trade League";
                        case "bloc_joined":
                        case "bloc_joined_invited": { string n=Nation("nation"); return n+" joined the Trade League of "+Nation("with"); }
                        case "bloc_leave": { string n=Nation("nation"); return n+" left the Trade League of "+Nation("with"); }
                        case "bloc_disband": return "The Trade League of "+Nation("with")+" is disbanded";
                        case "bloc_invite_declined": { string n=Nation("nation"); return n+" declined the Trade League invitation of "+Nation("with"); }
                        case "bloc_principle_added": return Nation("nation")+"'s Trade League adopted a principle";
                        case "bloc_principle_upgraded": return Nation("nation")+"'s Trade League upgraded a principle";
                        case "bloc_principle_removed": return Nation("nation")+"'s Trade League removed a principle";
                        case "bloc_principle_swapped": return Nation("nation")+"'s Trade League swapped a principle";
                        case "bloc_ask_declined": { string n=Nation("nation"); return n+" declined the request of "+Nation("with")+" to join its Trade League"; }
                        case "impose_demand":
                        {
                            string leader=Nation("leader"), target=Nation("target"), law=Value(a["lawName"],"the Education System law");
                            return $"{leader} demands that {target} adopt {law} (Education System)";
                        }
                        case "impose_enact":
                        {
                            string leader=Nation("leader"), target=Nation("target"), law=Value(a["lawName"],"the Education System law");
                            return $"{target} began enacting {law} at the demand of {leader}";
                        }
                        case "impose_defer":
                        {
                            string leader=Nation("leader"), target=Nation("target"), law=Value(a["lawName"],"the Education System law");
                            return $"{target} put off the demand of {leader} to adopt {law}";
                        }
                        case "impose_refused":
                        {
                            string target=Nation("target"), law=Value(a["lawName"],"the Education System law");
                            return $"{target} refused to adopt {law}: relations {Value(a["rel"],"undefined")}, cohesion {Value(a["coh"],"undefined")}";
                        }
                        case "impose_done":
                        {
                            string leader=Nation("leader"), target=Nation("target"), law=Value(a["lawName"],"the Education System law");
                            return $"{target} adopted {law} as {leader} demanded: relations +{Value(a["rel"],"undefined")}";
                        }
                        case "impose_ended":
                        {
                            string leader=Nation("leader"), target=Nation("target"), law=Value(a["lawName"],"the Education System law");
                            return $"The demand of {leader} that {target} adopt {law} lapsed";
                        }
                        default: return "A Power Bloc changed";
                    }
                case "agreement":
                {
                    string nation=Nation("nation"), other=Nation("with");
                    return $"{nation} and {other} signed "+(On(a["agreement"])?"a "+Words("agreement")+" agreement":"an agreement");
                }
                case "agreement-strained": return $"The {Words("agreement")} agreement with {Nation("with")} is strained";
                case "embassy-ended": return $"Your embassy to {Nation("with")} ended"+(On(a["why"])?": "+Words("why"):"");
                case "tariff-war": return "Tariff war with "+Nation("with");
                case "secession-vote":
                {
                    string state=State(), nation=Nation("nation");
                    return $"{state} votes on leaving {nation}";
                }
                case "general-strike": return "General strike in "+Nation("nation");
                case "strike": return "Strike in "+State();
                case "bread-riot": return "Bread riot in "+State();
                case "defiant":
                {
                    string nation=Nation("nation");
                    return Group("group")+" defy the government"+(Rival(nation)?" of "+nation:"");
                }
                case "group-angry":
                {
                    string nation=Nation("nation");
                    return Group("group")+Where(nation)+" are unhappy";
                }
                case "temperament":
                {
                    string nation=Nation("nation");
                    return Value(a["leader"],"A new leader")+" leads "+Group("group",true)+Where(nation);
                }
                case "regime-fall": return $"The government of {Nation("nation")} fell; {Group("ruling",true)} rule";
                case "revolution-brewing": return "Revolution is brewing in "+Nation("nation");
                case "revolution": return "Revolution in "+Nation("nation");
                case "regime-danger": return $"The regime in {Nation("nation")} is in danger ({D("unrest")}% of the people radical)";
                case "tech": return Nation("nation")+" learned "+Name("techs",a["tech"]);
                case "methods-law": return $"{Nation("nation")}: a law in force forbids a production method; {Buildings()} switched back";
                case "methods-auto": return $"{Nation("nation")} moved {Buildings()} to the newest production method";
                case "research-idle": return $"Innovation in {Nation("nation")} is unused: nothing to study";
                case "fork-open":
                {
                    string nation=Nation("nation");
                    return Rival(nation)?nation+" reaches a fork in its national path":"A fork in the national path is open";
                }
                case "creditors-restless":
                {
                    string nation=Nation("nation");
                    var wl=Number(a["weeksLeft"]);
                    string time=wl>=52 ? Num(wl/52)+" years" : Value(a["weeksLeft"],"?")+" weeks";
                    return $"{nation} defaulted: creditors are restless. Another default within {time} means receivership";
                }
                case "receivership": return Nation("nation")+" is under a debt commission";
                case "collapse": return Nation("nation")+" has collapsed";
                case "game-over": return "The game is over ("+Words("end")+")";
                case "ai-lead": return Nation("nation")+" takes a new course";
                case "event-card":
                {
                    string nation=Nation("nation");
                    return (Rival(nation)?nation+" faces a decision: ":"A decision is waiting: ")+Ev();
                }
                case "shortage-forecast":
                {
                    string good=Good(), state=State();
                    var w=Number(a["weeks"]);
                    return $"{good} in {state} is on course to be rationed (every stock in the state empty) in about {Num(w,0)} week"+(w==1?"":"s");
                }
                case "debt-nearing": return $"Debt in {Nation("nation")} is {P("debt_output")} of yearly output: a tax crisis comes at 80%";
                case "service-nearing":
                {
                    string share=P("service_share");
                    return $"Debt service takes {share} of {Nation("nation")}'s revenue: default comes at 40%";
                }
                case "overheat-nearing": return $"Bank lending is up {Num(Number(a["growth"],0)*100)}% on the year and still rising: past 15% the boom overheats";
                case "rent-squeeze": return $"Rents are squeezing: lodging at {D("ratio",2)}× its usual level in {D("count")} of your states";
                case "bread-dear":
                {
                    string good=Good();
                    return $"{good} is expensive (1.4× normal or more) in {D("count")} of your states";
                }
                case "gazette":
                {
                    string nation=Nation("nation");
                    if (Rival(nation)) { string ev=Ev(); return $"{ev} in {nation}: settled without a card"; }
                    return "Decided for you and reported in the Gazette: "+Ev();
                }
                default: return kind.Replace('-',' ');
            }
        }
    }
}
```