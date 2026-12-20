using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        void Debt(JObject view,VisualElement host=null,int section=-1)
        {
            var panel = host??Panel();
            if(host==null){
                var header = Row(panel);
                Text(header, "Debt and credit", 28, true).style.flexGrow = 1;
                Control(header, "Budget", () => Open("budget"));
                Control(header, "Back", Desk);
            }
            var finance=host==null?view["debt"]:view["books"]["finance"];
            if (!(finance is JObject d))
            {
                Text(panel, "This map does not run the banking system.");
                return;
            }
            var c = d["credit"];
            var orders = d["pending"].Values<string>().ToList();
            var feedback = Text(panel, orders.Count == 0 ? "Orders are processed at weekly settlement." :
                $"{orders.Count} financial orders await settlement.", 15, true);
            if(host!=null&&orders.Count==0)feedback.style.display=DisplayStyle.None;
            var tabs = Row(panel);
            var content = new VisualElement();
            panel.Add(content);
            void StartTab()
            {
                if(host!=null)return;
                content.Clear();
                if(panel is ScrollView scroll)scroll.scrollOffset = Vector2.zero;
            }
            bool Send(string kind, object args, string label)
            {
                try
                {
                    session.Issue(new JObject { ["kind"] = kind, ["nation"] = (string)view["nation"], ["args"] = JObject.FromObject(args) });
                    orders.Add(kind);
                    feedback.style.display=DisplayStyle.Flex;
                    feedback.text = $"Submitted · {label}. Awaiting settlement.";
                    pending = feedback.text;
                    if(panel is ScrollView scroll)scroll.scrollOffset = Vector2.zero;
                    return true;
                }
                catch (Exception error)
                {
                    feedback.style.display=DisplayStyle.Flex;
                    feedback.text = "Submission failed. " + error.Message;
                    if(panel is ScrollView scroll)scroll.scrollOffset = Vector2.zero;
                    return false;
                }
            }
            DoubleField Number(VisualElement parent, double initial)
            {
                var field = new DoubleField { value = initial };
                field.style.width = 140;
                field.style.height = 32;
                field.style.fontSize = 16;
                field.style.color = (Color)new Color32(17, 30, 39, 255);
                field.style.marginRight = 8;
                parent.Add(field);
                return field;
            }
            bool Check(double v, double lo, double hi)
            {
                if (v >= lo && v <= hi && !double.IsInfinity(v)) return true;
                feedback.style.display=DisplayStyle.Flex;
                feedback.text = double.IsInfinity(hi) ? $"Enter an amount of at least £{lo:N0}." : $"Choose a value from {lo:0.##} to {hi:0.##}.";
                if(panel is ScrollView scroll)scroll.scrollOffset = Vector2.zero;
                return false;
            }
            double balance = (double)d["debt"], revenue = (double)d["revenue"], service = (double)d["service"];
            double? limit = (double?)d["limit"];
            double room = (bool)d["spell"] ? 0 : Math.Max(0, (limit ?? double.PositiveInfinity) - balance);
            string Ratio(double value, double total) => total > 0 ? (value / total).ToString("P1") : "—";

            void Assets()
            {
                StartTab();
                Text(content, $"Treasury £{(double)view["treasury"]:N0}    ·    Debt £{balance:N0}    ·    {Ratio(balance,(double)d["output"])} of yearly output", 21, true);
                if ((bool)d["spell"]) Text(content, $"In default since week {d["spellWeek"]}. New bond sales are suspended.");
                else if (limit.HasValue)
                {
                    Text(content, $"Credit limit £{limit:N0}    ·    Available borrowing £{room:N0}");
                    if (limit > 0) content.Add(new ProgressBar { lowValue = 0, highValue = 100,
                        value = (float)Math.Min(100, balance / limit.Value * 100), title = Ratio(balance, limit.Value) + " of limit" });
                }
                else Text(content, "The credit limit is pending the first output figures.");
                Text(content, $"Yearly service £{service:N0}    ·    Revenue £{revenue:N0}    ·    Service share {Ratio(service,revenue)}");
                Text(content, $"Default threshold {(double)d["serviceThreshold"]:P0} of revenue. Unpaid weekly service can also trigger default.", 15, (bool)d["breach"]);
                Text(content, $"New bond rate {(double)d["rate"]:P2}    ·    Risk premium {(double)d["premium"]["total"]:P2}", 19, true);
                var parts = ((JObject)d["premium"]["parts"]).Properties().Where(p => (double)p.Value != 0)
                    .Select(p => p.Name.Replace('_',' ') + " " + ((double)p.Value).ToString("+0.00%;-0.00%;0%"));
                Text(content, "Premium components  ·  " + string.Join("  ·  ", parts), 15);
                Text(content, $"Outstanding issues from the last year £{(double)d["raised"]:N0}. Owners put £{(double)d["diverted"]:N0} into bonds instead of construction.", 15);
                if (!(d["fiscal"] is JObject f)) { Text(content, "Budget orders unavailable."); return; }
                Text(content, "Issue bonds", 19, true);
                var loan = Row(content);
                Text(loan, "Face value £");
                var face = Number(loan, 1000);
                var kinds = f["kinds"].Values<string>().ToList();
                var term = new DropdownField(kinds.Select(x => x == "perpetual" ? "Perpetual" : x.Replace("y"," years")).ToList(),
                    Math.Max(0,kinds.IndexOf("20y")));
                term.style.width = 155;
                term.style.height = 32;
                term.style.color = (Color)new Color32(17, 30, 39, 255);
                loan.Add(term);
                Control(loan, "Issue bonds", () =>
                {
                    if (Check(face.value,1,double.PositiveInfinity))
                        Send("issue_bond", new { face = face.value, kind = kinds[term.index] }, $"Issue £{face.value:N0} · {term.value}");
                }).SetEnabled(room > 0);
                var effect = Text(content, "", 15);
                void Quote()
                {
                    double sales = Math.Min(room, face.value);
                    effect.text = sales >= 1 && !double.IsInfinity(sales)
                        ? $"At most £{sales:N2} can sell at today's credit limit. Annual coupon at today's rate £{sales*(double)d["rate"]:N2} if sold. Buyers may take less."
                        : "No sale at this amount or credit limit.";
                }
                face.RegisterValueChangedCallback(_ => Quote());
                Quote();
                Text(content, "Repayment", 19, true);
                var payment = Row(content);
                Text(payment, "Amount £");
                var amount = Number(payment, 1000);
                Control(payment, "Repay at month end", () =>
                {
                    if (Check(amount.value,1,double.PositiveInfinity))
                        Send("repay_now", new { amount = amount.value }, $"Repay £{amount.value:N0} at month end");
                }).SetEnabled(balance > 0);
                Text(content, $"Repayment orders £{(double)f["repay"]:N0}    ·    Pending issues £{(double)f["issues"]:N0}    ·    Treasury buffer {(double)f["keep"]:N1} weeks", 15);
                var paceRow = Row(content);
                Text(paceRow, $"Monthly pace (% of remaining debt, up to {(double)f["maximum"]:P0})");
                var pace = Number(paceRow, Math.Round((double)f["pace"]*100, 2));
                Control(paceRow, "Set pace", () =>
                {
                    if (Check(pace.value, 0, (double)f["maximum"]*100))
                        Send("set_repay", new { pace = pace.value / 100 }, $"Repay {pace.value:0.##}% monthly");
                });
                var time = Text(content, "", 15);
                void Forecast()
                {
                    double fraction = pace.value / 100;
                    time.text = fraction > 0 && fraction <= (double)f["maximum"] && balance > 0
                        ? $"About {Math.Log(.01)/Math.Log(1-fraction)/12:N1} years to repay 99% with sufficient cash and no new debt."
                        : "Repayment uses available cash above the treasury buffer.";
                }
                pace.RegisterValueChangedCallback(_ => Forecast());
                Forecast();
            }

            void Holdings()
            {
                StartTab();
                var bonds = (JArray)d["bonds"];
                foreach (bool issued in new[] { true, false })
                {
                    Text(content, issued ? "Government bonds outstanding" : "Foreign bonds held by domestic banks", 20, true);
                    var rows = bonds.Where(x => (bool)x["own"] == issued).OrderByDescending(x => (double)x["face"]);
                    if (!rows.Any()) Text(content, "None outstanding.");
                    foreach (var b in rows)
                    {
                        string name = (string)b[issued ? "holder" : "issuer"];
                        string term = b["remaining"].Type == JTokenType.Null ? "Perpetual" : $"{b["remaining"]} weeks left";
                        Text(content, $"{name}  ·  £{(double)b["face"]:N1}  ·  {(double)b["rate"]:P2}  ·  {term}  ·  {b["purpose"]}");
                    }
                }
            }

            void Credit()
            {
                StartTab();
                Text(content, $"Credit cycle · {c["phase"]}    ·    Confidence {(double)c["conf"]:N1}/100", 21, true);
                Text(content, $"Deposits £{(double)c["deposits"]:N0}    ·    Reserves £{(double)c["reserves"]:N0}    ·    Capital £{(double)c["capital"]:N0}");
                Text(content, $"Lending book £{(double)c["loans"]:N0}    ·    Lending room £{(double)c["room"]:N0}    ·    New loan rate {(double)c["loan"]:P2}");
                if ((double)c["room"] < 0) Text(content, "Negative room means banks are calling in loans.", 15, true);
                var policy = c["policy"];
                void Tool(bool rate)
                {
                    string key = rate ? "rate" : "factor";
                    string cmd = rate ? "setBankRate" : "setLendingLimit";
                    var options = (JArray)c[rate ? "rates" : "limits"];
                    bool manual = (bool)c[rate ? "manualRate" : "manualLimit"];
                    double now = (double)c[key];
                    string value = rate ? now.ToString("P2") : now.ToString("N2")+"×";
                    Text(content, (rate ? "Bank rate" : "Lending limit") + "  ·  " + value, 19, true);
                    if (!(bool)policy[rate ? "rate" : "limit"])
                    {
                        Text(content, rate ? "Requires the Central Bank law." : "Requires the Central Bank law and Bank inspection (T-44).");
                        return;
                    }
                    Text(content, (manual ? "Manual" : "Bank desk") + (rate ? $"  ·  Target {(double)c["rateTarget"]:P2}" : "  ·  Multiple of the capital rule"));
                    double initial = rate ? (double)c["rateTarget"] : now;
                    int pos = Enumerable.Range(0, options.Count).OrderBy(i => Math.Abs((double)options[i][key]-initial)).First();
                    var row = Row(content);
                    var picker = new DropdownField(options.Select(x => rate ? ((double)x[key]).ToString("P2") : ((double)x[key]).ToString("N2")+"×").ToList(), pos);
                    picker.style.width = 148;
                    picker.style.height = 32;
                    picker.style.color = (Color)new Color32(17, 30, 39, 255);
                    row.Add(picker);
                    Control(row, "Set manually", () => Send(cmd, new JObject { [key] = options[picker.index][key] }, "Set " + key + " to " + picker.value));
                    Control(row, "Return to bank desk", () => Send(cmd, new { auto = true }, "Automatic " + key));
                    var preview = Text(content, "", 15);
                    void Explain()
                    {
                        var opt = options[picker.index];
                        preview.text = rate ? $"New loan rate {(double)opt["loan"]:P2} at current confidence. Target reached in about {opt["weeks"]} weeks."
                            : $"Lending room at this limit £{(double)opt["room"]:N1} at current capital and reserves.";
                    }
                    picker.RegisterValueChangedCallback(_ => Explain());
                    Explain();
                }
                Tool(true);
                Tool(false);
                Text(content, (bool)policy["lolr"] ? $"Last-resort lending £{(double)c["lent"]:N0} · Central bank gold £{(double)c["gold"]:N0}"
                    : "Last-resort lending requires the Central Bank law and T-38.");
                if (!(bool)c["panic"]) return;
                Text(content, "Bank panic", 20, true);
                if ((int)c["card"] != 0 || orders.Contains("crisisCard")) { Text(content, "A crisis response has already been chosen."); return; }
                void Card(string card, string title, string effect, bool available)
                {
                    var row = Row(content);
                    Control(row, title, () =>
                    {
                        if (Send("crisisCard", new { card }, title)) Credit();
                    }).SetEnabled(available);
                    Text(row, effect, 15);
                }
                Card("lend", "Lend as last resort", "Supply emergency metal. Requires T-38 and a central bank.", (bool)policy["lolr"]);
                Card("bailout", "Bail out banks", "Owners pay first, then the treasury, then depositors. Requires chartered banks.", (bool)c["canBail"]);
                Card("fail", "Allow failures", "Owners pay first, then depositors including the treasury.", true);
                Card("suspend_gold", "Suspend gold", "Switch to paper currency and retain gold.", (bool)c["canSuspend"]);
            }

            void Currency()
            {
                StartTab();
                Text(content, $"{c["standard"]} standard    ·    Gold per unit {(double)c["par"]:N4}", 20, true);
                if ((bool)c["canSuspend"])
                {
                    Text(content, "Suspending gold payments keeps gold in the vaults and switches the nation to paper currency.");
                    var confirm = Row(content);
                    var suspend = Control(confirm, "Suspend gold payments", () => {});
                    suspend.SetEnabled(!orders.Contains("suspendGold"));
                    suspend.clicked += () =>
                    {
                        confirm.Clear();
                        Control(confirm, "Confirm switch to paper", () =>
                        {
                            if (Send("suspendGold", new { }, "Switch to paper")) Currency();
                        });
                        Control(confirm, "Cancel", Currency);
                    };
                }
                Text(content, $"Foreign lending limit {(double)c["foreignLimit"]:P1}", 19, true);
                var row = Row(content);
                Text(row, "Share (%) · 0 to 40");
                var amount = Number(row, (double)c["foreignLimit"]*100);
                Control(row, "Set foreign limit", () =>
                {
                    if (Check(amount.value,0,40)) Send("setForeignLimit", new { share = amount.value/100 }, $"Foreign limit {amount.value:0.##}%");
                });
                Text(content, (bool)c["controls"] ? "Capital controls are in force." : "Capital controls are off.");
                var actions = Row(content);
                Control(actions, "Impose controls", () => Send("capitalControls", new { on = true }, "Impose capital controls"));
                Control(actions, "Lift controls", () => Send("capitalControls", new { on = false }, "Lift capital controls"));
            }
            if(host!=null){
                if(section==2){Assets();Holdings();}
                else{Credit();Currency();}
                return;
            }
            Control(tabs, "Assets and repayment", Assets);
            Control(tabs, "Bond holders", Holdings);
            Control(tabs, "Credit and banks", Credit);
            Control(tabs, "Currency", Currency);
            if ((bool)c["panic"]) Credit(); else Assets();
        }
    }
}
