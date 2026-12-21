using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Numerics;
using System.Text.RegularExpressions;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class ProgressText
    {
        static bool Missing(JToken x) => x == null || x.Type == JTokenType.Null;
        static bool Numeric(JToken x) => (x?.Type == JTokenType.Float || x?.Type == JTokenType.Integer) &&
            !double.IsNaN((double)x) && !double.IsInfinity((double)x);
        static bool Positive(JToken x) => Numeric(x) && (double)x > 0;
        static bool Flag(JToken x) => !Missing(x) && (Numeric(x) ? (double)x != 0 :
            x.Type == JTokenType.Boolean ? (bool)x : x.Type != JTokenType.String || (string)x != "");
        static string Raw(JToken x,string fallback = "") => Missing(x) ? fallback :
            x.Type == JTokenType.Boolean ? ((bool)x ? "true" : "false") :
            x is JArray a ? string.Join(",",a.Select(y => Raw(y))) :
            x is JObject ? "[object Object]" : (string)x;
        static string Plain(string id) => id.Replace('_',' ');

        // Match toFixed on the actual binary value, including ties and
        // amounts just below a half penny. Mono's default formatting differs.
        static string Fixed(double a, int dp)
        {
            long bits = BitConverter.DoubleToInt64Bits(a);
            int exp = (int)((bits >> 52) & 2047);
            long significand = bits & ((1L<<52)-1);
            if (exp > 0) significand |= 1L<<52;
            int shift = Math.Max(1,exp)-1075;
            var units = significand*BigInteger.Pow(10,dp);
            units = shift >= 0 ? units << shift : (units+(BigInteger.One << (-shift-1))) >> -shift;
            string s = units.ToString(CultureInfo.InvariantCulture).PadLeft(dp+1,'0');
            int n = s.Length-dp;
            if (dp > 0) s = s.Insert(n,".");
            for (int i = n-3; i > 0; i -= 3) s = s.Insert(i,",");
            return s;
        }
        static bool Visible(string s) => s.Any(c => c >= '1' && c <= '9');
        public static string Num(JToken x, int? dp = null)
        {
            if (!Numeric(x)) return "—";
            double v = (double)x, a = Math.Abs(v);
            string s = Fixed(a,dp ?? (a < 10 && a != Math.Truncate(a) ? 2 : 0));
            if (!Visible(s)) return !dp.HasValue && v >= .0005 ? "<0.01" : s;
            return v < 0 ? "−"+s : s;
        }
        public static string Pct(JToken x)
        {
            if (!Numeric(x)) return "—";
            double v = (double)x, a = Math.Abs(v)*100;
            string s = Fixed(a,a < 10 ? 1 : 0);
            return Visible(s) ? (v < 0 ? "−" : "")+s+"%" : "0%";
        }
        public static string Money(JToken x)
        {
            if (!Numeric(x)) return "—";
            double v = (double)x, a = Math.Abs(v);
            string s = a >= 1e6 ? Fixed(a/1e6,a < 1e7 ? 1 : 0)+"M" :
                a >= 1e3 ? Fixed(a/1e3,a < 1e4 ? 1 : 0)+"k" : Fixed(a,a < 10 ? 2 : 0);
            return (v < 0 && Visible(s) ? "−£" : "£")+s;
        }
        public static string Heads(JToken x)
        {
            if (!Numeric(x)) return "—";
            double v = (double)x, a = Math.Abs(v);
            return a >= 1000 ? Num(v/1000,a >= 10000 ? 1 : 2)+"M" :
                a >= 1 ? Num(v,a < 10 ? 1 : 0)+"k" : Num(Math.Floor(v*1000+.5),0);
        }

        // These cards originate in diplomacy and politics without an events table row.
        internal static string DecisionTitle(string id) => id switch {
            "BLOC_INVITE"=>"Trade League invitation",
            "BLOC_ASK"=>"Request to join your Trade League",
            "BLOC_IMPOSE"=>"Foreign legislative demand",
            "P5_AGREE"=>"Diplomatic proposal",
            "P5_DEFAULT"=>"Foreign debt default",
            "P5_PETITION"=>"Petition for reform",
            _=>null
        };

        internal static string DecisionChoice(string id,string choice) => (id,choice) switch {
            ("P5_AGREE","A")=>"Accept",
            ("P5_AGREE","B")=>"Decline",
            ("P5_DEFAULT","A")=>"Forgive the default",
            ("P5_DEFAULT","B")=>"Reschedule the debt",
            ("P5_DEFAULT","C")=>"Establish a debt commission",
            ("P5_DEFAULT","D")=>"Take land for debt",
            ("P5_PETITION","A")=>"Hear the petition",
            ("P5_PETITION","B")=>"Reject the petition",
            _=>null
        };

        public static string Name(NativeWorld w,string type,JToken x)
        {
            if (Missing(x)) return "";
            string id = Raw(x), plain = Plain(id);
            JToken Row(string key,JToken value)
            {
                var table = w.Data[key];
                if (!(table?["rows"] is JArray rows)) return null;
                int i = Numeric(value) ? (int)value : (int?)table["index"]?[Raw(value)] ?? -1;
                return i >= 0 && i < rows.Count ? rows[i] : null;
            }
            string Label(string key,JToken v) => (string)Row(key,v)?["name"];
            if ((type == "building" || type == "group") && id.Contains(":"))
            {
                var parts = id.Split(':');
                string place = Label("states",parts[0]) ?? parts[0];
                string kind = Label("buildings",parts[1]) ?? Label("professions",parts[1]) ?? Plain(parts[1]);
                return kind+" in "+place;
            }
            if (type == "place") return Label("states",x) ?? Label("overseas_regions",x) ?? plain;
            if (type == "lawGroup") return (string)w.Data["laws"]?["rows"]?.FirstOrDefault(r => (string)r["group"] == id)?["groupName"] ?? plain;
            if (type == "event") return Label("events",x) ?? (string)w.Data["eventCopy"]?["CARD_TITLES"]?[id]
                ?? (string)Row("enact_events",x)?["title"] ?? DecisionTitle(id) ?? plain;
            if (type == "choice")
            {
                var parts = id.Split(':');
                if (parts.Length < 2 || parts[1] == "") return id;
                string letter = parts[1];
                var copy=w.Data["eventCopy"];
                var options=(copy?["CODE_CHOICES"]?[parts[0]]?["default"] ?? copy?["rows"]?[parts[0]]) as JArray;
                string caption=(string)options?.FirstOrDefault(o=>(string)o["id"]==letter)?["label"] ?? DecisionChoice(parts[0],letter);
                if(!string.IsNullOrWhiteSpace(caption))return caption;
                // Historical records carry no enactment roles. Keep the authored action
                // without assigning a party or law from a different, later campaign.
                if(letter.Length==1 && Row("enact_events",parts[0])?["options"] is JArray enact &&
                    letter[0]>='A' && letter[0]-'A'<enact.Count && (string)enact[letter[0]-'A']["text"] is string action)
                    return action.Replace("{A}","the group").Replace("{B}","the group").Replace("{law}","the proposed law")
                        .Replace("{A:its|their}","their").Replace("{B:its|their}","their").Replace("{B:it|them}","them");
                var choices = Row("events",parts[0])?["choices"];
                if (choices?.Type != JTokenType.String) return letter;
                var match = Regex.Match((string)choices,@"(?:^|\s)"+Regex.Escape(letter)+@"\)\s*(.+?)\s*(?:[:.;]|(?=\s[A-E]\))|$)");
                string label = Regex.Replace(match.Groups[1].Value,@"\s*\([^)]*\)?","").Trim();
                return label == "" ? letter : label;
            }
            string tableName = type switch {
                "nation" or "bank" or "owners" or "central" or "trader" => "nations",
                "state"=>"states", "good"=>"goods", "tech"=>"techs", "profession"=>"professions",
                "law"=>"laws", "event"=>"events", "region"=>"overseas_regions", "building"=>"buildings",
                "group"=>"interest_groups", _=>null
            };
            return tableName == null ? plain : Label(tableName,x) ?? plain;
        }

        static readonly Dictionary<string,string> Words = new Dictionary<string,string> {
            ["band_high"] = "upper cash band",
            ["band_low"] = "lower cash band",
            ["crews_target"] = "construction workers wanted",
            ["crews_live"] = "construction workers at work",
            ["payers_clout"] = "payers’ clout",
            ["hated_per_pound"] = "resentment per pound",
            ["premium_base"] = "base premium",
            ["premium_standard"] = "standard-credit premium",
            ["premium_low_conf"] = "low-confidence premium",
            ["premium_debt"] = "debt premium",
            ["highest_rate"] = "highest rate",
            ["tax_floor"] = "minimum tax level",
            ["score"] = "case for it",
            ["bar"] = "bar to act",
            ["cost_level"] = "weekly cost of a Schools level",
            ["spend_week"] = "spending a week",
            ["war_cost"] = "cost of the war",
            ["cost_fail"] = "cost of letting banks fail",
            ["cost_bailout"] = "cost of a bail-out",
            ["hole"] = "hole in the banks",
            ["weeks_low"] = "weeks short of food",
            ["food_fill"] = "food supplied",
            ["ban_weeks"] = "weeks banned",
            ["premium_past_default"] = "past-default premium",
            ["conf"] = "bank confidence",
            ["profit_trend"] = "profit trend",
            ["coming_share"] = "share already being built",
            ["open_sites"] = "sites open",
            ["site_limit"] = "site limit",
            ["low_employment"] = "levels under 80% employed",
            ["shortage_cut"] = "shortage cut",
        };
        static readonly string[] Phases = { "recovery","expansion","overheating","panic","depression" };
        public static string FactorLabel(string key) => Words.TryGetValue(key,out var text)?text:key.Replace('_',' ');

        static string Factor(string f,JToken value)
        {
            string raw = Raw(value);
            string name = Words.TryGetValue(f,out var word) ? word : Plain(f);
            if (f == "kind") return raw == "protect" ? "it was a tariff" : raw == "subsidise" ? "it was a subsidy" : "it was a "+Plain(raw);
            if (f == "choice" || f == "good") return "";
            if (f == "phase") return (Numeric(value) && (double)value >= 0 && (double)value < Phases.Length &&
                (int)value == (double)value ? Phases[(int)value] : raw)+" phase";
            if ((f is "deficit" or "surplus" or "debt_output" or "tax_floor") &&
                (raw == "1" || raw == "-1" || raw == "true")) return "to meet a "+name;
            if (!Numeric(value)) return name+" "+raw;
            double v = (double)value;
            if (f == "good_year" && (v == 1 || v == 0)) return v == 1 ? "a good year" : "a lean year";
            if (f == "debt_output") return "debt "+Pct(v)+" of a year's output";
            if (f == "service_revenue") return "debt service "+(v > 1 ? Num(v,1)+"× revenue" : Pct(v)+" of revenue");
            if (f == "premium") return "risk premium "+Pct(v);
            if (f is "expected_return" or "hurdle" or "coming_share" or "shortage_cut") return name+" "+Pct(v);
            if (f == "profit_trend") return "profits "+(v < 0 ? "falling " : "rising ")+Money(Math.Abs(v))+" a week";
            if (f == "conf") return "bank confidence "+Num(v,0);
            if (Regex.IsMatch(f,@"^(cash|band_high|band_low|gap_year|debt|treasury|spend|spend_week|revenue|cost|cost_\w+|war_cost|hole|face|loss12|amount)$"))
                return name+" "+Money(v);
            if (f.Contains("weeks") || f.Contains("rounds")) return name+" "+Num(v,0);
            return name+" "+(Math.Abs(v) <= 1 ? Pct(v) : Num(v,1));
        }

        public static string Why(JArray because) => Why((JToken)because);
        public static string Why(JToken because)
        {
            if (because?.Type == JTokenType.String) return (string)because;
            var list = because is JObject obj ?
                obj.Properties().Select(p => (factor:p.Name,value:p.Value)).ToArray() :
                (because as JArray ?? new JArray()).OfType<JObject>().Select(b => (factor:Raw(b["factor"],"undefined"),value:b["value"])).ToArray();
            var score = list.FirstOrDefault(x => x.factor == "score").value;
            if (Numeric(score) && (double)score <= .0005 && list.Any(x => x.factor == "kind")) return "the case for it has gone";
            return string.Join("; ",list.Where(x => !Missing(x.value) && Raw(x.value) != "" &&
                (!Numeric(x.value) || Math.Abs((double)x.value) >= .0005))
                .Select(x => Factor(x.factor,x.value)).Where(x => x != "").Take(3));
        }

        static JObject Line(string icon,string tone,string text) => new JObject {["icon"]=icon,["tone"]=tone,["text"]=text};
        static string Article(string noun) => Regex.IsMatch(noun,"^[aeiouAEIOU]") ? "an" : "a";

        public static JObject Format(NativeWorld w,JObject r)
        {
            r ??= new JObject();
            var to = r["target"] as JObject;
            var from = r["actor"] as JObject;
            var id = to?["id"];
            string targetId = Raw(id);
            string actor = Name(w,(string)from?["type"],from?["id"]);
            string target = Name(w,(string)to?["type"],id);
            var amount = r["amount"];
            string Amount(string format = "") => Missing(amount) ? "" : format switch {
                "money"=>Money(amount), "kHeads"=>Heads(amount), "pct"=>Pct(amount), "int"=>Num(amount,0),
                "times"=>Num(amount,2)+"×", _=>Num(amount)
            };
            JToken F(string factor) => (r["because"] as JArray)?.OfType<JObject>().FirstOrDefault(b => (string)b["factor"] == factor)?["value"];
            JToken Value(string key) { var v = F(key); return Missing(v) ? 0 : v; }
            string Location(JToken state) => Missing(state) ? "" : " in "+Name(w,"state",state);
            string Wait() => Raw(F("no_cash"),Raw(F("no_progress"),"52"));
            string Bank() => from != null ? "Banks in "+actor : "Banks";
            string On() => (string)to?["type"] == "site" ? "a building site" : target;
            string Choice() => Missing(F("choice")) ? "" : Name(w,"choice",targetId+":"+Raw(F("choice")));
            string Route()
            {
                if (!(r["where"] is JObject loc)) return "";
                return Name(w,"place",Missing(loc["from"]) ? loc["state"] : loc["from"]) +
                    (Flag(loc["to"]) ? " → "+Name(w,"place",loc["to"]) : "");
            }
            string kind = Raw(r["kind"],"?"), act = Raw(r["act"],"?");
            return (kind+"."+act) switch
            {
                "produce.cut" => Line("gear-short","warn",$"{actor} cut its run to {Amount("pct")}"),
                "produce.raise" => Line("gear-run","pos",$"{actor} raised its run to {Amount("pct")}"),
                "produce.short" => Line("gear-short","warn",$"{actor} is short of {target} (inputs {Amount("pct")})"),
                "produce.supplied" => Line("check","pos",$"{actor} has its inputs again"),
                "finance.cover" => Line("coin","warn",$"Owners covered a loss of {Amount("money")} at {target}"),
                "finance.guarantee" => Line("shield","info",$"{actor} paid {Amount("money")} to guarantee {target}"),
                "price.ceiling" => Line("lid","neg",$"{target} hit the price ceiling in {actor}"),
                "price.floor" => Line("pallet","info",$"{target} fell to the price floor in {actor}"),
                "price.normal" => Line("check","neutral",$"{target} is back in the normal band in {actor}"),
                "ration.ration" => Line("warning","warn",$"{target} rationed in {actor} ({Amount()} short)"),
                "trade.route" => Line("trade","info",$"Traders opened {Article(target)} {target} route {Route()}"),
                "trade.drop" => Line("cross","neutral",$"Traders dropped the {target} route {Route()}"),
                "trade.start" => Line("trade","pos",$"{target} starts to flow {Route()}"),
                "trade.stop" => Line("cross","warn",$"{target} stops flowing {Route()}"),
                "trade.raise" => Line("up-arrow","neutral",$"More {target} shipped {Route()} ({Amount()})"),
                "trade.cut" => Line("down-arrow","neutral",$"Less {target} shipped {Route()} ({Amount()})"),
                "trade.blocked" => Line("barred-gate","neg",$"The {target} route {Route()} is blocked"),
                "trade.no_cash" => Line("coin","warn",$"{actor} merchants are short of cash: the owners' cash is spent"),
                "trade.cash_ok" => Line("coin","pos",$"{actor} merchants can pay again from the owners' cash"),
                "trade.sell_overseas" => Line("ship","info",$"First {target} sold overseas {Route()}"),
                "trade.buy_overseas" => Line("ship","info",$"First {target} bought overseas {Route()}"),
                "trade.unship" => Line("ship","warn",$"{target} could not ship {Route()}"),
                "overseas.glut" => Line("pallet","warn",$"{actor} is glutted with {target}"),
                "overseas.normal" => Line("check","neutral",$"{actor} buys {target} normally again"),
                "overseas.thin_purse" => Line("coin","warn",$"{actor} is short of money for {target}"),
                "overseas.barter" => Line("trade","info",$"{actor} pays for {target} in goods"),
                "freight.full" => Line("warning","warn",$"{target} on {actor} is full ({Amount()} sent by road)"),
                "freight.free" => Line("check","pos",$"{target} on {actor} has room again"),
                "lend.loan" => Line("bank","info",Positive(amount) ? $"{Bank()} lent {Amount("money")} for {On()}" : $"{Bank()} opened a credit line for {On()} at {Pct(Value("rate"))}"),
                "lend.call" => Line("bank","neg",$"Banks in {actor} are calling in loans"),
                "lend.resume" => Line("bank","pos",$"Banks in {actor} lend again"),
                "bank.phase" => Line("gauge","info",$"Credit in {actor} enters a new phase"),
                "bank.panic" => Line("broken-bank","neg",$"Panic in {actor}: losses {Amount("money")} in a year"),
                "bank.calm" => Line("check","pos",$"The panic in {actor} is over"),
                "bank.contagion" => Line("broken-bank","neg",$"{actor} lost {Amount()} confidence points from {target}"),
                "bank.fail" => Line("broken-bank","neg",$"Banks in {actor} failed: deposits cut {Amount("money")}"),
                "bank.recap" => Line("coin","info",$"Owners put {Amount("money")} back into the banks of {actor}"),
                "bank.run" => Line("warning","neg",$"A run on the banks of {actor}: {Amount("money")} withdrawn"),
                "bank.return" => Line("check","pos",$"Coin returns to the banks of {actor}"),
                "bank.crisis" => Line("broken-bank","neg","A continent-wide banking crisis"),
                "invest.build" => Line("crane","pos",$"Investors start {(target.EndsWith("s",StringComparison.Ordinal) ? "" : Article(target)+" ")}{target}{Location((r["where"] as JObject)?["state"])}"),
                "invest.shrink" => Line("crane","warn",$"Investors build a smaller {target} (size {Amount()})"),
                "invest.hold" => Line("hard-hat","warn",$"Investors hold back from {target}"),
                "invest.finish" => Line("check","pos",$"Site {target} finished"),
                "invest.stall" => Line("timer","warn",$"Site {target} stalled"),
                "invest.resume" => Line("crane","pos",$"Site {target} resumes"),
                "invest.abandon" => Line("cross","neg",$"Site {target} abandoned"),
                "invest.privatized" => Line("coin","warn",$"Laissez-faire: private owners bought the state's {target}{Location((r["where"] as JObject)?["state"])} for {Amount("money")}"),
                "default.missed" => Line("warning","warn",$"{target} missed a loan payment"),
                "default.bankrupt" => Line("broken-bank","neg",$"{target}: its owners went bankrupt ({Amount("money")} owed). The bank holds it, keeps it running and puts its profit to the loan; nothing is written off until it is sold"),
                "default.foreclose" => Line("broken-bank","neg",Flag(F("method_switch")) ? $"The bank took the cash of this method switch ({target}): it was stuck for {Wait()} weeks. The building stays with its owners and the switch keeps waiting." : $"The bank took over this site ({target}): it was stuck for {Wait()} weeks. The bank will finish it and sell the building."),
                "default.sold" => Line("coin","info",$"{target} sold by the bank for {Amount("money")}" + (Positive(F("written_off")) ? $"; the {Money(F("written_off"))} left unpaid is written off now" : "")),
                "default.mothball" => Line("gear-idle","warn",Flag(F("player_order")) ? $"A level of {target} idled on your decision" : $"A level of {target} mothballed"),
                "default.reopen" => Line("gear-run","pos",Flag(F("player_order")) ? $"An idle level of {target} reopens on your decision" : $"A mothballed level of {target} reopens"),
                "default.scrap" => Line("cross","neg",$"{target} closed"),
                "default.downsize" => Line("cross","warn",$"{target} lost a level it did not use"),
                "central.rate" => Line("bank","info",$"{actor} set the bank rate to {Amount("pct")}"),
                "central.limit" => Line("bank","info",$"{actor} set the lending limit to {Amount()}×"),
                "central.lolr" => Line("life-ring","info",$"{actor} lent {Amount("money")} as lender of last resort"),
                "central.lolr_repaid" => Line("check","pos",$"{actor}: last-resort loans repaid"),
                "bond.issue" => Line("scroll","info",(Positive(amount) ? $"{actor} issued bonds: {Amount("money")}" : $"{actor} offered bonds but none sold") + (Positive(F("unsold")) ? $" ({Money(F("unsold"))} unsold)" : "")),
                "bond.reschedule" => Line("scroll","warn",$"{actor} rescheduled its debt"),
                "bond.partial_default" => Line("warning","neg",$"{actor} paid only part of its debt"),
                "bond.default" => Line("cross","neg",$"{actor} defaulted on its bonds"),
                "fx.era" => Line("gold","info",$"A new era for gold and silver"),
                "fx.float" => Line("coin","info",$"{actor}'s paper money moved to {Amount()}"),
                "wage.rise" => Line("coin","pos",$"{actor} raised its wage to {Amount("money")} a week"),
                "wage.fall" => Line("coin","warn",$"{actor} cut its wage to {Amount("money")} a week"),
                "wage.floor" => Line("coin","info",$"{actor} pays the floor wage, {Amount("money")} a week"),
                "hire.staffed" => Line("worker","pos",$"{actor} filled its {target} posts"),
                "hire.short" => Line("worker","warn",$"{actor} is short of {target} ({Heads(Value("openings"))} vacancies, {Heads(Value("jobseekers"))} looking)"),
                "hire.fail" => Line("worker","warn",$"{actor} could not hire: nobody looking for its {Amount("kHeads")} openings"),
                "fire.layoff" => Line("worker","neg",$"{actor} laid off {Amount("kHeads")} workers (losing money)"),
                "fire.excess" => Line("worker","neutral",$"{actor} let {Amount("kHeads")} surplus workers go"),
                "fire.quit" => Line("worker","neutral",$"{Amount("kHeads")} workers left {actor} for better pay"),
                "fire.mothball" => Line("gear-idle","warn",$"{actor} let {Amount("kHeads")} workers go as levels shut"),
                "fire.dismiss" => Line("worker","neutral",$"Pops in {actor} let {Amount("kHeads")} {target} go"),
                "poach.poach" => Line("worker","info",$"{actor} drew {Amount()} workers with higher pay ({Money(Value("wage"))} vs {Money(Value("from_wage"))})"),
                "finance.reserve_full" => Line("coin","pos",$"{actor} has a full cash reserve"),
                "finance.reserve_low" => Line("coin","warn",$"{actor} is running down its cash reserve"),
                "loss.mark" => Line("warning","neg",$"{actor} took a loss on its record ({Amount()})"),
                "needs.up" => Line("level","pos",$"{actor} can afford more (income {Money(Value("income"))} vs Pop Needs {Money(Value("basket_cost"))})"),
                "needs.down" => Line("level","warn",$"{actor} cut back (income {Money(Value("income"))} vs Pop Needs {Money(Value("basket_cost"))})"),
                "cottagers.tier" => Line("plot","info",$"{actor} moved from tier {Raw(F("tier_from"),"?")} to {Raw(F("tier_to"),"?")}"),
                "plots.absorb" => Line("plot","info",$"{Amount()} went back to subsistence farming in {actor}"),
                "plots.leave" => Line("plot","info",$"{Amount()} left subsistence farming for wage work in {actor}"),
                "profession.promote" => Line("worker","pos",$"{Amount()} {Name(w,"profession",F("from"))} became {target} in {actor}"),
                "profession.demote" => Line("worker","warn",$"{Amount()} {Name(w,"profession",F("from"))} fell back to {target} in {actor}"),
                "migrate.move" => Line("migration","info",$"{Amount()} moved from {actor} to {target}"),
                "migrate.emigrate" => Line("ship","warn",$"{Amount()} left {actor} for {target} overseas"),
                "migrate.cap" => Line("migration","info",$"{actor} can take no more settlers this month"),
                "pop.famine" => Line("grain","neg",$"Famine in {actor}: {Pct(Value("starving"))} of people starving, {Pct(Value("severe"))} severely"),
                "pop.fed" => Line("grain","pos",$"The famine in {actor} is over"),
                "disease.cholera" => Line("warning","neg",$"Cholera breaks out in {actor}"),
                "disease.cholera_end" => Line("check","pos",$"Cholera has passed in {actor}"),
                "unrest.rise" => Line("warning","neg",$"Turmoil rises in {actor} ({Amount()})"),
                "unrest.fall" => Line("check","pos",$"Turmoil eases in {actor} ({Amount()})"),
                "harvest.outlook" => Line("grain","info",$"Harvest outlook in {actor}: {target}"),
                "harvest.quality" => Line("grain","info",$"Harvest in {actor}: {Amount("times")} normal"),
                "harvest.flood" => Line("warning","neg",$"Floods cut the harvest in {actor} to {Amount("times")}"),
                "harvest.frost" => Line("warning","neg",$"Frost cut the harvest in {actor} to {Amount("times")}"),
                "harvest.drought" => Line("warning","neg",$"Drought cut the harvest in {actor} to {Amount("times")}"),
                "harvest.regime" => Line("grain","warn",targetId switch { "wet"=>"The weather turns: a run of wet summers begins", "dry"=>"The weather turns: dry years begin", "normal"=>"The weather settles: ordinary seasons return", _=>"The weather turns" }),
                "harvest.blight" => Line("warning","neg","Blight strikes the fields" + (Flag(id) ? $" ({target})" : "")),
                "bond.default_spell" => Line("warning","neg",$"{actor} cannot borrow: {Amount("money")} short of its bills"),
                "budget.revenue_cap" => Line("coin","neg",$"{actor} could only pay what its revenue covered"),
                "budget.spell_over_revenue" => Line("coin","warn",$"{actor} spent {Amount("money")} more than its revenue"),
                "default.takeover" => Line("broken-bank","neg",$"{actor} lost {target} to its creditors"),
                "research.pick" => Line("book","info",$"{actor} began researching {target}"),
                "politics.pleased" => Line("people","pos",$"{actor} are loyal"),
                "politics.content" => Line("people","neutral",$"{actor} are happy"),
                "politics.angry" => Line("people","neg",$"{actor} are unhappy"),
                "politics.defiant" => Line("people","neg",$"{actor} defy the government"),
                "politics.lead" => Line("people","info",$"{target} lead in {actor} (clout {Amount("pct")})"),
                "politics.want" => Line("laws","info",$"{actor} want a change to {target}"),
                "law.campaign" => Line("laws","info",$"{actor} enacts {target}"),
                "law.enact" => Line("laws","pos",$"{actor} enacted {target}"),
                "law.stall" => Line("laws","warn",$"{actor}: the law enactment stalled, unpaid" + (Positive(amount) ? $" ({Money(amount)} a week due)" : "")),
                "law.resume" => Line("laws","info",$"{actor}: the law enactment resumed"),
                "diplo.war_start" => Line("warning","neg",$"{actor} started a trade war with {target}"),
                "diplo.war_round" => Line("warning","neg",$"{actor} hit {target} in the trade war ({Name(w,"good",F("good"))})"),
                "verdict.year" => Line("gauge","info",$"{actor}: the year's verdict {Amount("int")}"),
                "event.choose" => Line("scroll","info",$"{actor} chose {Choice()} in \"{target}\""),
                "event.auto" => Line("scroll","info",$"\"{target}\" resolved itself for {actor}"),
                "event.default" => Line("scroll","warn",$"{actor} made no choice in \"{target}\"" + (Choice() != "" ? $": {Choice()} was taken" : "")),
                "event.fire" => Line("scroll","info",$"Event \"{target}\" for {actor}"),
                "event.defiant" => Line("people","neg",$"{actor}: {Name(w,"group",F("group"))} defy the government"),
                "trade.top_up" => Line("coin","info",$"{actor} traders were topped up by {Amount("money")}"),
                "ai.band" => Line("bank","info",$"{actor}'s treasury is " + (targetId switch { "short"=>"below its cash band (short)", "in"=>"within its cash band", "over"=>"above its cash band", "surplus"=>"well above its cash band (surplus)", "freeze"=>"short and frozen", _=>$"in its {target} band" })),
                "ai.freeze" => Line("bank","warn",$"{actor} froze new spending"),
                "ai.repay" => Line("bank","pos",$"{actor} repaid {Amount("money")} of debt"),
                "ai.repay_pace" => Line("bank","info",$"{actor} set its repay pace to {Amount("pct")}"),
                "ai.rate_target" => Line("bank","info",$"{actor} aims for a bank rate of {Amount("pct")}"),
                "ai.tax" => Line("coin","info",$"{actor} changed its {target} tax" + (Numeric(amount) ? " to " + (targetId switch { "land"=>Money(amount)+" per worker a year", "head"=>Money(amount)+" a head a year", _=>Pct(amount) }) : "")),
                "ai.subsidise" => Line("coin","info",$"{actor} subsidises {target}"),
                "ai.protect" => Line("shield","info",$"{actor} protects {target} with a tariff"),
                "ai.drop" => Line("cross","neutral",(string)F("kind") switch { "protect"=>$"{actor} dropped its tariff on {target}", "subsidise"=>$"{actor} stopped subsidising {target}", _=>$"{actor} dropped its support for {target}" }),
                "ai.card" => Line("scroll","info",$"{actor} chose \"{target}\" in a crisis" + (Positive(amount) ? $" (cost {Money(amount)})" : "")),
                "ai.concede" => Line("laws","info",$"{actor} gave way to {target}"),
                "ai.pact" => Line("diplomacy","pos",$"{actor} sought a Trade Agreement with {target}"),
                "ai.embassy" => Line("diplomacy","pos",$"{actor} opened an embassy to improve relations with {target}"),
                "ai.bloc_form" => Line("crown","pos",$"{actor} formed a Trade League"),
                "ai.bloc_invite" => Line("crown","pos",$"{actor} invited {target} into its Trade League"),
                "ai.bloc_ask" => Line("crown","pos",$"{actor} asked to join the Trade League of {target}"),
                "ai.bloc_impose_law" => Line("crown","warn",$"{actor} demanded that {target} adopt its Education System law"),
                "diplo.impose_demand" => Line("crown","warn",$"{actor} was told by {target} to adopt its Education System law"),
                "diplo.impose_enact" => Line("crown","info",$"{actor} began enacting the Education System law {target} demanded"),
                "diplo.impose_defer" => Line("crown","warn",$"{actor} put off the demand of {target}: no other law can start meanwhile"),
                "diplo.impose_refused" => Line("crown","neg",$"{actor} refused the law {target} demanded (relations {Raw(F("relations"),"undefined")}, cohesion {Raw(F("cohesion"),"undefined")})"),
                "diplo.impose_done" => Line("crown","pos",$"{actor} adopted the Education System law {target} demanded (relations +{Raw(F("relations"),"undefined")})"),
                "diplo.impose_ended" => Line("crown","info",$"The demand of {target} on {actor} lapsed"),
                "ai.bloc_principle" => Line("crown","pos",$"{actor} bought a Trade League principle"),
                "diplo.bloc_principle_added" => Line("crown","pos",$"{actor} adopted a Trade League principle"),
                "diplo.bloc_principle_upgraded" => Line("crown","pos",$"{actor} upgraded a Trade League principle"),
                "diplo.bloc_principle_removed" => Line("crown","warn",$"{actor} removed a Trade League principle"),
                "diplo.bloc_principle_swapped" => Line("crown","info",$"{actor} swapped a Trade League principle"),
                "ai.bloc_principle_swap" => Line("crown","info",$"{actor} swapped a Trade League principle"),
                "ai.bloc_leave" => Line("crown","neutral",$"{actor} left the Trade League of {target}"),
                "diplo.bloc_form" => Line("crown","pos",$"{actor} formed a Trade League"),
                "diplo.bloc_joined" => Line("crown","pos",$"{actor} joined the Trade League of {target}"),
                "diplo.bloc_joined_invited" => Line("crown","pos",$"{actor} accepted the invitation to the Trade League of {target}"),
                "diplo.bloc_leave" => Line("crown","neutral",$"{actor} left the Trade League" + (Flag(r["target"]) ? $" of {target}" : " it led, which is disbanded")),
                "diplo.bloc_invite_declined" => Line("crown","neg",$"{actor} declined the Trade League invitation of {target}"),
                "diplo.bloc_ask_declined" => Line("crown","neg",$"{actor} declined the request of {target} to join its Trade League"),
                "ai.embassy_recall" => Line("diplomacy","neutral",$"{actor} recalled its embassy from {target}: the treasury could not carry it"),
                "diplo.embassy" => Line("diplomacy","pos",$"{actor} opened an embassy to improve relations with {target}"),
                "diplo.embassy_end" => Line("diplomacy","neutral",$"{actor}'s embassy to {target} ended"),
                "diplo.embassy_stall" => Line("warning","neg",$"{actor} could not pay its embassy to {target} this week"),
                "ai.limit" => Line("bank","info",$"{actor} set its central bank's lending limit to {Amount("times")}"),
                "ai.rate_stuck" => Line("bank","warn",$"{actor}: the bank rate is stuck at {Amount("pct")}"),
                "ai.embargo" => Line("crossed-export","neg",$"{actor} put an embargo on {target}"),
                "ai.bolster" => Line("people","info",$"{actor} bolstered the {target.Replace("_"," ")} movement (Authority)"),
                "ai.suppress" => Line("lock","info",$"{actor} suppressed the {target.Replace("_"," ")} movement (Authority)"),
                "ai.cancel_suppress" => Line("lock","neutral",$"{actor} lifted its suppression of the {target.Replace("_"," ")} movement"),
                "ai.truce" => Line("diplomacy","pos",$"{actor} offered {target} a truce in the trade war"),
                "ai.adopt_tax" => Line("coin","info",$"{actor} brought in a {target} tax"),
                "ai.drop_tax" => Line("coin","info",$"{actor} dropped its {target} tax"),
                "ai.duty" => Line("shield","info",$"{actor} set a duty of {Amount("pct")} on {target}"),
                "ai.lend_abroad" => Line("bank","info",$"{actor} lent {Amount("money")} to {target}"),
                "ai.licence_off" => Line("cross","neutral",$"{actor} ended its {target} licence to save money"),
                "ai.guarantee_cost" => Line("grain","warn",$"{actor}: food guarantees cost {Amount("pct")} of revenue"),
                "ai.drop_subsidy" => Line("cross","neutral",$"{actor} stopped subsidising {target} exports to cut the budget"),
                "ai.spend" => Line("coin","info",$"{actor} raised {target} spending to {Amount("pct")}"),
                "ai.police" => Line("book","pos",$"{actor} raised Police investment to level {Amount("int")}"),
                "ai.police_cut" => Line("book","neg",$"{actor} cut Police investment to level {Amount("int")} to free Bureaucracy"),
                "ai.home_affairs" => Line("book","pos",$"{actor} raised Home Affairs investment to level {Amount("int")}"),
                "ai.home_affairs_cut" => Line("book","neg",$"{actor} cut Home Affairs investment to level {Amount("int")} to free Bureaucracy"),
                "ai.health" => Line("book","pos",$"{actor} raised Health System investment to level {Amount("int")}"),
                "ai.health_cut" => Line("book","neg",$"{actor} cut Health System investment to level {Amount("int")} to free Bureaucracy"),
                "ai.social_security" => Line("book","pos",$"{actor} raised Social Security investment to level {Amount("int")}"),
                "ai.social_security_cut" => Line("book","neg",$"{actor} cut Social Security investment to level {Amount("int")} to free Bureaucracy"),
                "ai.schools" => Line("book","pos",$"{actor} raised its investment in the Schools institution to level {Amount("int")}"),
                "ai.schools_cut" => Line("book","neg",$"{actor} cut its investment in the Schools institution to level {Amount("int")}, to free Bureaucracy"),
                "ai.workplace" => Line("hard-hat","pos",$"{actor} raised its investment in the Workplace Safety institution to level {Amount("int")}"),
                "ai.workplace_cut" => Line("hard-hat","neg",$"{actor} cut its investment in the Workplace Safety institution to level {Amount("int")}, to free Bureaucracy"),
                "ai.tariff" => Line("shield","info",$"{actor} moved its tariff law to {target}"),
                "ai.tariff_campaign" => Line("laws","info",$"{actor} enacts {target}"),
                "ai.build" => Line("crane","info",$"{actor} builds {Name(w,"building",id)}" + (Flag(to?["state"]) ? Location(to["state"]) : "")),
                "diplo.truce" => Line("diplomacy","pos",$"{actor} and {target} made a truce"),
                "politics.temperament" => Line("people","info",$"{actor}: {target} change their leader"),
                "ai.export_ban" => Line("crossed-export","warn",$"{actor} banned exports of {target}"),
                "ai.lift_ban" => Line("check","neutral",$"{actor} lifted its ban on {target} exports"),
                "ai.guarantee" => Line("padlocked-crate","info",$"{actor} guaranteed food to {target}"),
                "ai.works_on" => Line("crane","info",$"{actor} started public works against unemployment"),
                "ai.works_off" => Line("crane","neutral",$"{actor} ended its public works"),
                "ai.nudge" => Line("coin","info",$"{actor} nudged investment into {target}"),
                "ai.campaign" => Line("laws","info",$"{actor} enacts {target}"),
                "ai.event" => Line("scroll","info",$"{actor} chose {Choice()} in \"{target}\""),
                _ when kind == "event" => Line("scroll","info",$"Event \"{Name(w,"event",r["act"])}\" for {actor}"),
                _ => Line("info","info",kind+" "+act)
            };
        }
    }
}
