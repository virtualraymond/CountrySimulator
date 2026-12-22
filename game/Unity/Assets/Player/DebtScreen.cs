using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        sealed class DebtSelection
        {
            public int tab=-1;
            public double face=1000, amount=1000;
            public string term="20y", receipt="";
        }
        bool repaying;

        void Debt(JObject view,VisualElement host=null,int section=-1,Action<int> changeTab=null,Button bondShortcut=null)
        {
            var panel = host??Panel();
            var finance=host==null?view["debt"]:view["books"]["finance"];
            if (!(finance is JObject d))
            {
                Copy(panel, "This map does not run the banking system.");
                return;
            }
            var selection=ReportMemory<DebtSelection>(panel);
            var c = d["credit"];
            var orders = d["pending"].Values<string>().ToList();
            var intro=host==null?Line(panel):panel;
            var feedback = Copy(intro, orders.Count == 0 ? "Orders are processed at weekly settlement." :
                $"{orders.Count} financial orders await settlement.", 15, true);
            if(host!=null&&orders.Count==0)feedback.style.display=DisplayStyle.None;
            var tabs = host==null?Line(panel):null;
            var tabButtons=new System.Collections.Generic.List<Button>();
            var content = new VisualElement {style={flexShrink=0,minWidth=0,maxWidth=Length.Percent(100)}};
            var scrollHost = panel as ScrollView ?? panel.GetFirstAncestorOfType<ScrollView>();
            void Reveal(VisualElement element) => element.schedule.Execute(()=> {
                if(element.panel!=null)scrollHost?.ScrollTo(element);
            });
            Label Copy(VisualElement parent,string caption,int size=14,bool gold=false)
            {
                var label=ReportCopy(parent,caption,Math.Min(size,15),gold);
                label.style.marginTop=label.style.marginBottom=3;
                label.style.unityTextAlign=TextAnchor.MiddleLeft;
                label.style.flexShrink=1;
                label.style.minWidth=0;
                label.style.maxWidth=Length.Percent(100);
                if(gold)label.style.color=BarGold;
                return label;
            }
            VisualElement Line(VisualElement parent)
            {
                var line=ReportLine(parent);
                line.style.flexWrap=Wrap.Wrap;
                line.style.minWidth=0;
                line.style.maxWidth=Length.Percent(100);
                line.style.marginTop=line.style.marginBottom=3;
                return line;
            }
            void Entry(string title,string amount,string explain=null,string tip=null)
            {
                var line=ReportLine(content);
                line.style.backgroundImage=Binding("inset");
                line.style.minHeight=29;
                line.style.paddingLeft=line.style.paddingRight=7;
                Copy(line,title).style.flexGrow=1;
                var value=Copy(line,amount,14,true);
                value.style.unityTextAlign=TextAnchor.MiddleRight;
                line.tooltip=tip??title;
            }
            string nation=(string)view["nation"];
            void Book(string id,JToken[] rows,string[] keys,string[] titles,Action<VisualElement,JToken> draw)
            {
                if(rows.Length==0)return;
                var bar=Line(content);
                var table=new VisualElement();content.Add(table);
                table.style.flexShrink=0;
                var order=new ListSort(ReportOrder(panel,id));
                void Show()
                {
                    table.Clear();
                    foreach(var row in order.Apply(rows,(x,k)=>(string)x[k],(x,k)=>(double?)x[k]??double.NaN))
                        draw(table,row);
                }
                for(int i=0;i<keys.Length;i++)
                {
                    var label=ReportCopy(bar,titles[i],13,true);
                    label.style.marginRight=8;label.style.minHeight=24;
                    label.style.flexShrink=0;label.style.color=BarGold;
                    bool numeric=keys[i] switch {
                        "kind" or "issuer" or "holder" or "nation" or "health" or "phase" or "standard"=>false,
                        _=>true
                    };
                    order.Bind(label,keys[i],numeric,Show);
                }
                Show();
            }
            var stack=content;
            panel.Add(stack);
            var folds=ReportMemory<System.Collections.Generic.Dictionary<string,bool>>(panel);
            var expand=new System.Collections.Generic.Dictionary<VisualElement,Action>();
            void Section(string title,string icon,bool folded=false)
            {
                if(folds.TryGetValue(title,out var remembered))folded=remembered;
                var strip=ReportStrip(stack,title,"ui-ic-"+icon);
                var box=new VisualElement {style={flexShrink=0,minWidth=0,maxWidth=Length.Percent(100)}};
                stack.Add(box);
                content=box;
                var label=strip.Q<Label>();
                void Paint(){
                    folds[title]=folded;
                    if(label!=null)label.text=(folded?"▸  ":"▾  ")+title;
                    box.style.display=folded?DisplayStyle.None:DisplayStyle.Flex;
                }
                Paint();
                expand[box]=()=>{folded=false;Paint();};
                BarAction(strip,"Expand or collapse "+title,()=>{folded=!folded;Paint();});
            }
            void ShowTools(string target)
            {
                var control=stack.Q<VisualElement>(target);
                if(control==null)return;
                var box=control;
                while(box.parent!=stack&&box.parent!=null)box=box.parent;
                if(expand.TryGetValue(box,out var show))show();
                Reveal(control);
            }
            void StartTab(int selected)
            {
                if(host!=null)return;
                selection.tab=selected;
                for(int i=0;i<tabButtons.Count;i++)ReportTab(tabButtons[i],i==selected);
                expand.Clear();stack.Clear();content=stack;
                if(refreshVisit==null)Reveal(feedback);
            }
            bool Send(string kind, object args, string label)
            {
                try
                {
                    var command=new JObject { ["kind"] = kind, ["nation"] = (string)view["nation"], ["args"] = JObject.FromObject(args) };
                    if(kind is "issue_bond" or "set_repay")
                        IssueLocal(command,host==null?"debt":"budget");
                    else session.Issue(command);
                    orders.Add(kind);
                    feedback.style.display=DisplayStyle.Flex;
                    feedback.text = $"Submitted · {label}. Awaiting settlement.";
                    pending = feedback.text;
                    Reveal(feedback);
                    return true;
                }
                catch (Exception error)
                {
                    feedback.style.display=DisplayStyle.Flex;
                    feedback.text = "Submission failed. " + error.Message;
                    Reveal(feedback);
                    return false;
                }
            }
            void FitEditor(VisualElement field,float width)
            {
                field.style.width=width;
                field.style.height=40;
                field.style.flexShrink=0;
                field.style.fontSize=15;
                var input=field.Q<VisualElement>(className:"unity-base-field__input");
                if(input==null)return;
                input.style.paddingTop=input.style.paddingBottom=2;
                input.style.paddingLeft=input.style.paddingRight=5;
                var text=input.Q<TextElement>();
                if(text==null)return;
                text.style.marginTop=text.style.marginBottom=0;
                text.style.paddingTop=text.style.paddingBottom=0;
                text.style.unityTextAlign=TextAnchor.MiddleLeft;
            }
            DoubleField Number(VisualElement parent, double initial)
            {
                var field = new DoubleField { value = initial };
                field.style.width = 100;
                field.style.minWidth = 0;
                field.style.flexShrink = 0;
                field.style.height = 32;
                field.style.fontSize = 16;
                field.style.color = (Color)new Color32(245, 237, 209, 255);
                field.style.marginRight = 8;
                parent.Add(field);
                return field;
            }
            bool Check(double v, double lo, double hi)
            {
                if (v >= lo && v <= hi && !double.IsInfinity(v)) return true;
                feedback.style.display=DisplayStyle.Flex;
                feedback.text = double.IsInfinity(hi) ? $"Enter an amount of at least £{lo:N0}." : $"Choose a value from {lo:0.##} to {hi:0.##}.";
                Reveal(feedback);
                return false;
            }
            double balance = (double)d["debt"], revenue = (double)d["revenue"], service = (double)d["service"];
            double? limit = (double?)d["limit"];
            double room = (bool)d["spell"] ? 0 : Math.Max(0, (limit ?? double.PositiveInfinity) - balance);
            string Ratio(double value, double total) => total > 0 ? (value / total).ToString("P1") : "—";

            void Assets()
            {
                StartTab(0);
                double output=(double)d["output"];
                double share=revenue>0?service/revenue:0;
                double ratio=output>0?balance/output:0;
                Section("Debt against yearly output","coin");
                if ((bool)d["spell"]){
                    Copy(content,$"In default since week {d["spellWeek"]}. No bonds sell. Spending is capped at revenue.",15,true);
                    Copy(content,"Default ends at a month end with no treasury overdraft and debt at most "+(limit.HasValue?$"£{limit.Value*.9:N0}":"90% of the credit limit")+".");
                }
                if(host==null){
                    Entry("Treasury",$"£{(double)view["treasury"]:N0}");
                    Entry("Principal",$"£{balance:N0}","debt:"+nation);
                    Entry("Available borrowing",limit.HasValue?$"£{room:N0} of £{limit:N0}":"Awaiting output");
                }
                if(output>0||revenue>0){
                    bool danger=ratio>=.8||share>.4,heavy=danger||ratio>=.5||share>.25;
                    Copy(content,danger?"Debt is dangerous":heavy?"Debt is getting heavy":"Debt is light",15,true).style.color=danger?BarRed:heavy?BarGold:BarGreen;
                    Copy(content,heavy?"Cut debt or raise revenue. Above 0.5 × output new bonds cost more. At 0.8 × output there is a risk of tax crisis.":"Borrowing pays when the investment earns more than the annual bond rate.");
                    var links=Line(content);
                    if(heavy)ReportLink(links,"Open Budget",()=>{if(changeTab!=null)changeTab(0);else Open("budget");});
                    ReportLink(links,heavy?"Repay early":"Issue bonds",()=>ShowTools(heavy?"debt-repay":"debt-issue"));
                    ReportLink(links,"Investment",()=>{if(changeTab!=null)changeTab(3);else Open("budget","capital");});
                    if(!heavy)ReportLink(links,"Build a railway",()=>Plan("railway"));
                }
                Entry("Yearly output",output>0?$"£{output:N0}":"Awaiting output","gdp:"+nation);
                Entry("Debt ÷ yearly output",output>0?$"{ratio:N2} ×":"—","debt:"+nation);
                void Gauge(double value,Color color,string tip){
                    var track=ReportLine(content,8);track.style.backgroundColor=Color.black;track.tooltip=tip;
                    track.style.marginRight=1;
                    var fill=new VisualElement();track.Add(fill);fill.style.height=6;
                    fill.style.width=Length.Percent(100*Mathf.Clamp01((float)value));fill.style.backgroundColor=color;
                }
                if(output>0){
                    Gauge(ratio/1.2,ratio>=.8?BarRed:BarGold,"Debt ÷ yearly output from 0 to 1.2 ×.");
                    var track=content[content.childCount-1];
                    foreach(float mark in new[]{.5f,.8f}){
                        var tick=new VisualElement();track.Add(tick);tick.style.position=Position.Absolute;
                        tick.style.left=Length.Percent(100*mark/1.2f);tick.style.height=8;tick.style.width=2;
                        tick.style.backgroundColor=mark>.5f?BarRed:BarIvory;
                    }
                    if((double?)d["oldRatio"] is double old)
                        Copy(content,$"{ratio-old:+0.00;-0.00;0.00} × over {d["cycle"].Count()} weeks",13);
                }
                Entry("Bonds outstanding",$"£{balance:N0}","debt:"+nation);
                Copy(content,"Above 0.5 × output bonds cost more. At 0.8 × a tax crisis can come.",13);
                Section("Paying for the debt","tax");
                double scale=Math.Max(1,Math.Max(service,revenue));
                Entry("Interest a year",$"£{service:N0}");
                Gauge(service/scale,BarRed,"Annual interest");
                Entry("Revenue a year",$"£{revenue:N0}");
                Gauge(revenue/scale,BarGreen,"Annual revenue");
                if((double?)d["taxGrowth"] is double tax&&(double?)d["interestGrowth"] is double interest){
                    bool faster=interest>.005&&interest>tax+.005;
                    Copy(content,(faster?"Interest grows faster than tax":"Tax keeps pace with interest")+$" · Interest {interest:+0%;-0%;0%} · Tax {tax:+0%;-0%;0%}",13,true).style.color=faster?BarRed:BarGreen;
                }
                Entry("Share of revenue",revenue>0?Ratio(service,revenue):"No revenue yet");
                Copy(content,$"Default threshold {(double)d["serviceThreshold"]:P0} of revenue. Unpaid weekly service can also trigger default.",13,(bool)d["breach"]);
                Entry("Rate of a new bond",$"{(double)d["displayRate"]:P2}","bond:"+nation);
                Entry("Risk premium",$"{(double)d["premium"]["total"]:P2}","bond:"+nation);
                var parts = ((JObject)d["premium"]["parts"]).Properties().Where(p => (double)p.Value != 0)
                    .Select(p => p.Name.Replace('_',' ') + " " + ((double)p.Value).ToString("+0.00%;-0.00%;0%"));
                Copy(content, "Premium components  ·  " + string.Join("  ·  ", parts), 15);
                Copy(content, $"Outstanding issues from the last year £{(double)d["raised"]:N0}. Owners put £{(double)d["diverted"]:N0} into bonds instead of construction.", 15);
                if (!(d["fiscal"] is JObject f)) { Copy(content, "Budget orders unavailable."); return; }
                Section("Borrow and repay","scroll");
                content.name="debt-issue";
                var loan = Line(content);
                Copy(loan, "New bond £");
                var face = Number(loan, selection.face);
                FitEditor(face,145);
                var kinds = f["kinds"].Values<string>().ToList();
                var term = new DropdownField(kinds.Select(x => x == "perpetual" ? "Perpetual" : x.Replace("y"," years")).ToList(),
                    Math.Max(0,kinds.IndexOf(selection.term)));
                FitEditor(term,150);
                term.style.color = (Color)new Color32(245, 237, 209, 255);
                loan.Add(term);
                term.RegisterValueChangedCallback(_=>selection.term=kinds[term.index]);
                var bondActions=Line(content);
                ReportLink(bondActions, "Issue bonds", () =>
                {
                    if (Check(face.value,1,double.PositiveInfinity))
                        Send("issue_bond", new { face = face.value, kind = kinds[term.index] }, $"Issue £{face.value:N0} · {term.value}");
                });
                var effect = Copy(content, "", 13);
                int request=0;
                async void Quote()
                {
                    double ask=face.value;
                    if(!Check(ask,1,double.PositiveInfinity))return;
                    int current=++request;
                    var active=session;
                    effect.text="Reading the bond quote…";
                    try{
                        var panelName="debt|"+ask.ToString("R",System.Globalization.CultureInfo.InvariantCulture);
                        var response=await System.Threading.Tasks.Task.Run(()=>active.Inspect(panelName));
                        if(this==null||session!=active||effect.panel==null||current!=request)return;
                        var quote=response["quote"];
                        var lines=quote["lines"];
                        double rate=(double)lines[0]["value"],sales=(double)lines[1]["value"];
                        string after=lines[2]["value"].Type==JTokenType.Null?"—":$"{(double)lines[2]["value"]:N2} ×";
                        effect.text=$"New rate {rate:P2}   ·   Can sell £{sales:N2}, buyers permitting.\nAnnual coupon if sold £{sales*rate:N2}   ·   Debt ÷ output after {after}\n"+lines[3]["label"]+" "+quote["hint"];
                    }catch(Exception e){if(current==request)effect.text="Quote unavailable. "+e.Message;}
                }
                face.RegisterValueChangedCallback(_=>{selection.face=face.value;request++;effect.text="";});
                var preview=ReportLink(bondActions,"Show effect",Quote);
                preview.PlaceBehind(bondActions.Children().OfType<Button>().First());
                Copy(content, "Repay at face value", 15, true).name="debt-repay";
                Copy(content,$"Treasury £{(double)view["treasury"]:N2}    ·    Principal £{balance:N2}",14);
                var payment = Line(content);
                Copy(payment, "Amount £");
                var amount = Number(payment, selection.amount);
                FitEditor(amount,145);
                const string invalidAmount="Enter a positive, finite amount.";
                var receipt=Copy(content,selection.receipt,14,true);
                receipt.name="repayment-result";
                receipt.style.display=selection.receipt.Length==0?DisplayStyle.None:DisplayStyle.Flex;
                amount.RegisterValueChangedCallback(e=>{
                    selection.amount=e.newValue;
                    if(selection.receipt!=invalidAmount)return;
                    selection.receipt=receipt.text="";
                    receipt.style.display=DisplayStyle.None;
                });
                void Result(string message)
                {
                    selection.receipt=receipt.text=message;
                    receipt.style.display=DisplayStyle.Flex;
                    Reveal(receipt);
                }
                var repay=ReportLink(payment,"Repay now",null);
                repay.clicked+=Repay;
                repay.tooltip="Pay at face value, up to the treasury balance or outstanding debt.";
                void Repay()
                {
                    if(repaying)return;
                    if(session.HeldOrders?.Invoke() is string held){Result(held);return;}
                    // Move focus off the numeric editor so it commits and permits report refresh.
                    repay.Focus();
                    double requested=amount.value;
                    if(!(requested>0) || double.IsInfinity(requested)){
                        Result(invalidAmount);
                        return;
                    }
                    var active=session;
                    repaying=true;
                    repay.SetEnabled(false);
                    Result("Repaying…");
                    // Queue the payment separately from navigation, which can be superseded.
                    if(!QueueAction(Pay))Pay();
                    async void Pay()
                    {
                        busy=true;
                        try{
                            if(session!=active)return;
                            var paymentTask=System.Threading.Tasks.Task.Run(()=>active.RepayNow(requested));
                            activeStep=paymentTask;
                            double paid=await paymentTask;
                            if(this==null || session!=active)return;
                            Result(pending=$"Repaid £{paid:G15} at face value.");
                        }catch(Exception error){
                            if(this!=null && session==active)Result(error.Message);
                        }finally{
                            activeStep=System.Threading.Tasks.Task.CompletedTask;
                            repaying=false;
                            repay.SetEnabled(true);
                            Ready();
                        }
                    }
                }
                Copy(content, $"Repayment orders £{(double)f["repay"]:N0}    ·    Pending issues £{(double)f["issues"]:N0}    ·    Treasury buffer {(double)f["keep"]:N1} weeks", 15);
                Copy(content, $"Monthly pace (% of remaining debt, up to {(double)f["maximum"]:P0})");
                var paceRow = Line(content);
                var pace = Number(paceRow, Math.Round((double)f["pace"]*100, 2));
                ReportLink(paceRow, "Set pace", () =>
                {
                    if (Check(pace.value, 0, (double)f["maximum"]*100))
                        Send("set_repay", new { pace = pace.value / 100 }, $"Repay {pace.value:0.##}% monthly");
                });
                var time = Copy(content, "", 15);
                void Forecast()
                {
                    double fraction = pace.value / 100;
                    string end="n/a";
                    if(balance>0&&fraction>=0&&fraction<=(double)f["maximum"])
                        end=fraction==0?"never (no repayment)":$"about {Math.Floor((double)d["date"]["year"]+(double)d["date"]["month"]/12+Math.Log(.01)/Math.Log(1-fraction)/12+.5):0} (99% repaid without new bonds)";
                    time.text=$"Current pace {(double)f["pace"]:P1} monthly. At the selected pace debt clears {end}. Paid in good years after retaining {(double)f["keep"]:0.#} weeks of spending.";
                }
                pace.RegisterValueChangedCallback(_ => Forecast());
                Forecast();
                Copy(content,"Print money  ·  Not available yet.",13);
            }

            void Holdings()
            {
                StartTab(1);
                Section("Bonds","coin",true);
                var bonds = (JArray)d["bonds"];
                foreach (bool issued in new[] { true, false })
                {
                    var rows=bonds.Where(x=>(bool)x["own"]==issued).OrderByDescending(x=>(double)x["face"]).ThenBy(x=>(int?)x["id"]).ToArray();
                    if(!issued&&rows.Length==0)continue;
                    Copy(content,issued?"Government bonds outstanding":"Other nations’ bonds held by our banks",14,true);
                    if(rows.Length==0){Copy(content,"No bonds out");continue;}
                    int count=issued?40:20;
                    if(rows.Length>count)Copy(content,$"{count} largest of {rows.Length}");
                    Book(issued?"issued-bonds":"held-bonds",rows.Take(count).ToArray(),
                        new[]{"kind","issuer","face","rate","start","term","holder"},
                        new[]{"Bond","Issuer","Face","Rate","Issued","Term","Held by"},(parent,b)=>{
                        var row=new VisualElement();parent.Add(row);row.style.backgroundImage=Binding("inset");
                        row.style.paddingLeft=6;row.style.marginTop=2;
                        string kind=(string)b["kind"]=="perpetual"?"Perpetual":((string)b["kind"])?.Replace("y"," years");
                        string term=(double?)b["term"] is double weeks&&kind!="Perpetual"?$"{weeks/52:0.#} years":"no end";
                        Copy(row,$"{kind}  ·  {b["issuer"]}  ·  £{(double)b["face"]:N2}  ·  {(double)b["rate"]:P2}",14,true);
                        Copy(row,$"Issued week {b["start"]}   ·   Term {term}   ·   Held by {b["holder"]}",13);
                        row.tooltip=(string)b["purpose"]+((int?)b["remaining"] is int n?$" · {n} weeks left":"");
                    });
                }
                foreach(string buyer in new[]{"bank","owners","foreign"}){
                    double total=bonds.Where(x=>(bool)x["own"]&&(string)x["purpose"]!="start"&&(int)view["week"]-(int)x["start"]<52&&(string)x["holderType"]==buyer).Sum(x=>(double)x["face"]);
                    if(total>0)Entry(buyer=="bank"?"Banks":buyer=="owners"?"Investment pool":"Foreign holders",$"£{total:N0} this year");
                }
                Copy(content,"Bond list as of the last month end.",13);
            }

            void Crisis()
            {
                var policy=c["policy"];
                if (!(bool)c["panic"]) return;
                Section("Bank panic","bank");
                if ((int)c["card"] != 0 || orders.Contains("crisisCard")) { Copy(content, "A crisis response has already been chosen."); return; }
                Copy(content,"Choose one response. Without action, banks are allowed to fail. Costs can change before failure.",13,true);
                void Card(string card, string title, string effect, bool available)
                {
                    var row = Line(content);
                    ReportLink(row, title, () =>
                    {
                        if (Send("crisisCard", new { card }, title)) Refresh(Credit);
                    }).SetEnabled(available);
                    Copy(row, effect, 14);
                    foreach(var item in d["cards"][card]){
                        var number=item["value"];
                        Entry((string)item["label"],(string)item["unit"] switch{
                            "money"=>ReportMoney(number),"pct"=>ReportRate(number),_=>number.ToString()
                        },"crisis:"+nation+":"+card);
                    }
                }
                Card("lend", "Lend as last resort", "Supply emergency metal. Requires T-38 and a central bank.", (bool)policy["lolr"]);
                Card("bailout", "Bail out banks", "Owners pay first, then the treasury, then depositors. Requires chartered banks.", (bool)c["canBail"]);
                Card("fail", "Allow failures", "Owners pay first, then depositors including the treasury.", true);
                Card("suspend_gold", "Suspend gold", "Switch to paper currency and retain gold.", (bool)c["canSuspend"]);
            }

            void Dial(VisualElement parent,JToken data,int size,string id)
            {
                var dial=new VisualElement();
                parent.Add(dial);
                dial.style.width=size;dial.style.height=size*.6f;dial.style.flexShrink=0;
                float fraction=Mathf.Clamp01((float)data["conf"]/100);
                bool panic=(bool)data["panic"],strain=(int)data["strain"]>0;
                dial.generateVisualContent+=ctx=>{
                    var pen=ctx.painter2D;
                    float radius=size*.43f;
                    var center=new Vector2(size*.5f,size*.54f);
                    Vector2 Point(float f,float r)=>center+new Vector2(-Mathf.Cos(Mathf.PI*f),-Mathf.Sin(Mathf.PI*f))*r;
                    void Arc(float f,Color color,float width){
                        pen.lineWidth=width;pen.strokeColor=color;pen.BeginPath();pen.MoveTo(Point(0,radius));
                        for(int k=1;k<=48;k++)pen.LineTo(Point(k*f/48,radius));
                        pen.Stroke();
                    }
                    Arc(1,Color.black,size*.102f);
                    Arc(1,FineRule,size*.067f);
                    Arc(fraction,panic?BarRed:strain?BarGold:BarGreen,size*.06f);
                    pen.lineWidth=2;pen.strokeColor=panic?Color.gray:BarIvory;
                    pen.BeginPath();pen.MoveTo(Point(.2f,radius*.84f));pen.LineTo(Point(.2f,radius*1.12f));pen.Stroke();
                    pen.strokeColor=BarGold;pen.BeginPath();pen.MoveTo(center);pen.LineTo(Point(fraction,radius*.92f));pen.Stroke();
                    if(strain){
                        pen.fillColor=BarGold;pen.BeginPath();pen.MoveTo(new Vector2(0,0));
                        pen.LineTo(new Vector2(9,0));pen.LineTo(new Vector2(4,9));pen.ClosePath();pen.Fill();
                    }
                };
            }

            void Credit()
            {
                StartTab(2);
                Crisis();
                Section("Credit confidence","gauge");
                bool scarce=(string)c["phase"]=="depression"||(double)c["conf"]<40;
                bool hot=(string)c["phase"]=="overheating";
                bool falling=(double)c["target"]<(double)c["conf"]-10;
                double confidence=Math.Floor((double)c["conf"]+.5);
                double target=Math.Floor((double)c["target"]+.5);
                string phase=(string)c["phase"]??"steady";
                Copy(content,(bool)c["panic"]?"Bank panic. Depositors run and banks call in loans. Choose a response above.":
                    scarce?$"Credit is scarce (confidence {confidence}). Banks lend less and charge more. Bad loans age out over 12 months.":
                    hot?"Credit is overheating. Lending grows over 15% a year, pushing up wages and prices.":
                    falling?$"Credit confidence is sliding ({confidence}, heading for {target}). Banks may tighten lending.":
                    $"Credit is healthy ({phase}, confidence {confidence}). Banks lend at normal rates for operating costs.",14,true);
                var levers=Line(content);
                if((bool)c["policy"]["rate"])ReportLink(levers,scarce||falling?"Lower bank rate":hot?"Raise bank rate":"Set bank rate",()=>ShowTools("bank-tools"));
                else{
                    ReportLink(levers,"Central bank law",()=>Open("laws","laws"));
                    ReportLink(levers,"Research T-29",()=>Open("research","T-29"));
                }
                ReportLink(levers,"Banks",()=>ShowTools("bank-list"));
                ReportLink(levers,"Investment",()=>{if(changeTab!=null)changeTab(3);else Open("budget","capital");});
                ReportLink(levers,"Works programme",()=>Open("budget"));
                var gauge=Line(content);
                Dial(gauge,c,122,nation);
                Copy(gauge,$"{(double)c["conf"]:N1} / 100 · Target {(double)c["target"]:N1}\n{c["phase"]}",15,true);
                if((string)c["phase"]=="expansion"&&(double?)c["growth"]<.05)
                    Copy(content,"Expansion kept from before. Lending is shrinking or growing below 5%.",13);
                Entry("Credit cycle",(string)c["phase"],"phase:"+nation);
                Entry("Confidence",$"{(double)c["conf"]:N1} / 100","conf:"+nation);
                Entry("Lending growth, 12 months",ReportRate(c["growth"]),"phase:"+nation);
                Entry("Strain",$"{c["strain"]} weeks");
                Entry("Panic",(bool)c["panic"]?"In a panic":"No panic");
                Entry("Continent rate",ReportRate(c["continent"]));
                Entry("Deposits",ReportMoney(c["deposits"]));
                Entry("Reserves",ReportMoney(c["reserves"]));
                Entry("Capital",ReportMoney(c["capital"]),"health:"+nation);
                Entry("Lending book",ReportMoney(c["loans"]));
                Entry("Lending room",ReportMoney(c["room"]));
                Entry("New loan rate",$"{(double)c["loan"]:P2}");
                if ((double)c["room"] < 0) Copy(content, "Negative room means banks are calling in loans.", 15, true);
                Section("Credit cycle","trend",true);
                var cycle=d["cycle"].Values<double>().Select(x=>x/100).ToArray();
                if(cycle.Length<2)Copy(content,"Too few weeks held for the chart yet.",13);
                if(cycle.Length>1){
                    int chartIndex=content.childCount;
                    ReportTrend(content,cycle,0,1,"Confidence · 0 to 100",true);
                    var chart=content[chartIndex];
                    int start=(int)view["week"]-cycle.Length+1;
                    var pins=d["pins"].Where(p=>(int)p["week"]>=start).ToArray();
                    chart.tooltip+="\n"+string.Join("\n",pins.Select(p=>p["kind"]+" · week "+p["week"]));
                    chart.generateVisualContent+=ctx=>{
                        float w=chart.contentRect.width-12,h=chart.contentRect.height-12;
                        if(w<=0||h<=0)return;
                        var pen=ctx.painter2D;pen.lineWidth=1;pen.strokeColor=MutedInk;
                        foreach(float mark in new[]{.4f,.2f}){
                            float y=6+h*(1-mark);
                            for(float x=6;x<w;x+=7){pen.BeginPath();pen.MoveTo(new Vector2(x,y));pen.LineTo(new Vector2(x+4,y));pen.Stroke();}
                        }
                        foreach(var pin in pins){
                            pen.strokeColor=(string)pin["kind"]=="panic"?BarRed:BarGold;
                            float x=6+w*((int)pin["week"]-start)/(cycle.Length-1);
                            pen.BeginPath();pen.MoveTo(new Vector2(x,5));pen.LineTo(new Vector2(x,h+6));pen.Stroke();
                        }
                    };
                }
                Copy(content,$"{cycle.Length} weekly readings   ·   {c["crises"]} continent crises   ·   Depression line 40, floor 20",12);
                var policy = c["policy"];
                void Tool(bool rate)
                {
                    string key = rate ? "rate" : "factor";
                    string cmd = rate ? "setBankRate" : "setLendingLimit";
                    var options = (JArray)c[rate ? "rates" : "limits"];
                    bool manual = (bool)c[rate ? "manualRate" : "manualLimit"];
                    double now = (double)c[key];
                    string value = rate ? now.ToString("P2") : now.ToString("N2")+"×";
                    Copy(content, (rate ? "Bank rate" : "Lending limit") + "  ·  " + value, 19, true);
                    if (!(bool)policy[rate ? "rate" : "limit"])
                    {
                        Copy(content, rate ? "Requires the Central Bank law." : "Requires the Central Bank law and Bank inspection (T-44).");
                        return;
                    }
                    Copy(content, (manual ? "Manual" : "Bank desk") + (rate ? $"  ·  Target {(double)c["rateTarget"]:P2}" : "  ·  Multiple of the capital rule"));
                    if(rate)Entry("Rule of thumb",ReportRate(c["rule"]));
                    double initial = rate ? (double)c["rateTarget"] : now;
                    int pos = Enumerable.Range(0, options.Count).OrderBy(i => Math.Abs((double)options[i][key]-initial)).First();
                    var row = Line(content);
                    var picker = new DropdownField(options.Select(x => rate ? ((double)x[key]).ToString("P2") : ((double)x[key]).ToString("N2")+"×").ToList(), pos);
                    picker.style.width = 148;
                    picker.style.height = 32;
                    picker.style.color = (Color)new Color32(245, 237, 209, 255);
                    row.Add(picker);
                    var preview = Copy(content, "", 13);
                    ReportLink(row,"Show effect",()=>{Explain();Reveal(preview);});
                    ReportLink(row, "Set manually", () => Send(cmd, new JObject { [key] = options[picker.index][key] }, "Set " + key + " to " + picker.value));
                    ReportLink(row, "Return to bank desk", () => Send(cmd, new { auto = true }, "Automatic " + key));

                    void Explain()
                    {
                        var opt = options[picker.index];
                        preview.text = rate ? $"Loan rate now {(double)c["loan"]:P2}, then {(double)opt["loan"]:P2}. Target in {opt["weeks"]} weeks at 0.5 point every 4 weeks. Steers prices and currency, with little effect on the slump and no clear change in jobs."
                            : $"Room now £{(double)c["room"]:N1}, then £{(double)opt["room"]:N1} at current capital and reserves. Fewer bank failures when the boom ends.";
                    }
                    picker.RegisterValueChangedCallback(_ => Explain());
                    Explain();
                }
                Section("Central bank tools","bank");
                content.name="bank-tools";
                Tool(true);
                var extra=ReportLink(content,"More tools ▸",()=>{});
                int first=content.childCount;
                Tool(false);
                var group=content.Children().Skip(first).ToArray();
                bool shown=folds.TryGetValue("tools",out var toolsOpen)&&toolsOpen;
                void Toggle(){
                    folds["tools"]=shown;
                    extra.text=shown?"Fewer tools ▾":"More tools ▸";
                    foreach(var item in group)item.style.display=shown?DisplayStyle.Flex:DisplayStyle.None;
                }
                extra.clicked+=()=>{shown=!shown;Toggle();};
                Toggle();
                Copy(content, (bool)policy["lolr"] ? $"Last-resort lending £{(double)c["lent"]:N0} · Central bank gold £{(double)c["gold"]:N0}"
                    : "Last-resort lending requires the Central Bank law and T-38.");
                if(d["neighbours"].Any()){
                    Section("Neighbours","flag",true);
                    Copy(content,"The largest other economies by output.",13);
                    var peers=new SortRows<JToken>((x,k)=>(string)x[k],(x,k)=>(double)x[k],ReportOrder(panel,"neighbours"));
                    peers.Strip(content,("name","Nation",false),("conf","Confidence",true),("phase","Phase",false),("rate","Bank rate",true));
                    foreach(var peer in d["neighbours"]){
                        var row=Line(content);
                        peers.Add(peer,row);
                        Dial(row,peer,58,(string)peer["id"]);
                        Copy(row,$"{peer["name"]}  ·  {(double)peer["conf"]:N1}  ·  {peer["phase"]}\nBank rate {(double)peer["rate"]:P2}",13);
                    }
                    peers.Restore();
                }
                Section("Banks by nation","bank");
                content.name="bank-list";
                var own=d["banks"].FirstOrDefault(b=>(string)b["id"]==nation);
                if(own!=null){
                    string health=(string)own["health"];
                    string advice=health switch {
                        "sound"=>"Banks can keep lending to cover operating costs.",
                        "stretched"=>"Banks are near the lending limit. Businesses may struggle to cover operating costs.",
                        "weak"=>"Thin capital leaves banks vulnerable to a panic.",
                        "failing"=>"Owners pay first. Depositors share losses remaining after a bailout.",
                        "rebuilding"=>"Banks rebuild capital before returning to normal lending.",
                        _=>""
                    };
                    Copy(content,$"Our banks · {health}   {advice}",14,true);
                    var actions=Line(content);
                    if(health=="sound")ReportLink(actions,"Investment",()=>{if(changeTab!=null)changeTab(3);else Open("budget","capital");});
                    else{
                        ReportLink(actions,"Credit tools",()=>ShowTools("bank-tools"));
                        ReportLink(actions,"Works programme",()=>Open("budget"));
                        ReportLink(actions,"Bailout room",()=>Open("budget","assets"));
                    }
                }
                Copy(content,"Health is assessed monthly. The other figures are weekly.",13);
                Book("banks",d["banks"].ToArray(),new[]{"nation","health","deposits","loans","capital","ratio","conf","phase","failures","timers"},
                    new[]{"Nation","Health","Deposits","Loans","Capital","Capital ÷ loans","Confidence","Cycle","Failures","Weeks left"},(parent,b)=>{
                    var block=new VisualElement();parent.Add(block);
                    block.style.backgroundImage=Binding("inset");block.style.marginTop=3;block.style.paddingLeft=6;
                    string id=(string)b["id"];
                    var header=Line(block);
                    Copy(header,(string)b["nation"]+(id==nation?" (us)":"")+"   ",14,true);
                    Readout(header,(string)b["health"]).tooltip=$"{b["cracks"]} cracks · Health and capital";
                    Readout(header,$"{b["phase"]}");
                    Readout(header,$"Confidence {(double)b["conf"]:0.#}");
                    var funds=Copy(block,$"Deposits {ReportMoney(b["deposits"])}    Loans {ReportMoney(b["loans"])}    Capital {ReportMoney(b["capital"])}",13);
                    funds.pickingMode=PickingMode.Position;
                    string ratio=(double?)b["ratio"] is double r?r.ToString("P1"):"no loans";
                    string timers=((int)b["strain"]>0?$" · Strain {b["strain"]} wk":"")+((int)b["freeze"]>0?$" · Rebuilding {b["freeze"]} wk":"");
                    if(b["last"] is JObject last){
                        var month=new DateTime((int)d["date"]["year"]-(int)view["week"]/52,1,1)
                            .AddMonths((int)last["week"]*12/52);
                        Copy(block,$"Failed {month:MMM yyyy}"+((double?)last["cut"] is double cut?$" · Depositors lost {cut:P0}":""),13,true);
                    }
                    Copy(block,$"Capital ÷ loans {ratio}   ·   Failures {b["failures"]}"+timers,13);
                });
                Copy(content,"Failing below zero capital. Rebuilding lasts 26 weeks. Weak below 1.6% of deposits. Stretched below 8% of loans or when calling in loans. Otherwise sound.",12);

            }

            void Currency()
            {
                StartTab(3);
                Section("Our currency","gold");
                double flow=(double?)c["goldNet"]??0,vault=(double)c["reserves"];
                double lasts=flow<0&&vault>0?vault/-flow:0;
                bool drain=flow<0&&lasts<520;
                Copy(content,flow>0?"Gold is flowing in":drain?"Gold is flowing out":flow<0?"Gold is trickling out":"Currency steady",15,true).style.color=drain?(lasts<52?BarRed:BarGold):BarGreen;
                if(flow<0)Copy(content,"A trade deficit is paid in metal. Less backing tightens credit."+(lasts>0?$" Vaults at this pace last {lasts:N0} weeks.":""));
                if((double?)c["claims"]>0)Copy(content,"Money lent abroad is unavailable for domestic loans.",13);
                var links=Line(content);
                ReportLink(links,"Imports and exports",()=>Open("trade"));
                if(drain){
                    ReportLink(links,"Markets",()=>Open("markets"));
                    ReportLink(links,"Bank rate",()=>{if(host==null)Credit();ShowTools("bank-tools");});
                }
                Entry("Price level",(double?)c["price"] is double price?$"{price:N2}×   ·   {price-1:+0%;-0%;0%} vs base":"Not yet available",
                    (double?)c["price"]!=null?"plevel:"+nation:null,
                    "National goods demand at current capital prices compared with the capital’s 1836 base prices (1.00×).");
                var prices=d["prices"].Where(x=>x.Type!=JTokenType.Null).Values<double>().ToArray();
                if(prices.Length>3){
                    double max=Math.Max(1,prices.Max());
                    ReportTrend(content,prices.Select(p=>p/max).ToArray(),0,1,$"Price level · {prices.First():N2} to {prices.Last():N2}",true);
                }
                Entry("Standard",(string)c["standard"]);
                Entry("Par against gold",$"{(double)c["par"]:N4}");
                var metal=d["metal"].Values<double>().ToArray();
                string delta=metal.Length>=2&&metal[0]>0?$"  {(metal.Last()/metal[0]-1):+0.0%;-0.0%;0%} in {metal.Length-1} wk":"";
                Entry("Metal in the vaults",ReportMoney(c["reserves"])+delta);
                Entry("Gold from trade this week",ReportMoney(c["goldNet"]),"gold:"+nation);
                Entry("Coin hoarded",ReportMoney(c["hoard"]));
                Entry("Our banks’ claims abroad",ReportMoney(c["claims"]));
                Section("Exchange","coin",true);
                Copy(content,"One of ours buys the amount shown after fees. Select a rate for its parts.",13);
                if(!d["exchange"].Any())Copy(content,"No other nations");
                Book("exchange",d["exchange"].ToArray(),new[]{"nation","standard","rate"},new[]{"Nation","Standard","One of ours buys"},(parent,x)=>{
                    var row=ReportLine(parent);
                    Copy(row,$"{x["nation"]} · {x["standard"]}").style.flexGrow=1;
                    var rate=Readout(row,$"{(double)x["rate"]:N4}");
                    rate.tooltip=string.Join("\n",x["parts"].Select(p=>p["label"]+"  "+((double)p["value"]).ToString((string)p["unit"]=="pct"?"P2":"N4")));
                });
                Section("Money abroad","coin");
                if ((bool)c["canSuspend"])
                {
                    Copy(content, "Suspending gold payments keeps gold in the vaults and switches the nation to paper currency.");
                    var suspend = ReportLink(Line(content), "Suspend gold payments", () =>
                    {
                        if (Send("suspendGold", new { }, "Switch to paper")) Refresh(Currency);
                    });
                    suspend.tooltip="Suspend gold payments and switch to paper currency.";
                    suspend.SetEnabled(!orders.Contains("suspendGold"));
                }
                else Copy(content,"Suspend gold payments · Requires the gold standard.",13);
                Copy(content, $"Foreign lending limit {(double)c["foreignLimit"]:P1}", 19, true);
                var row = Line(content);
                Copy(row, "Share (%) · 0 to 40");
                var amount = Number(row, (double)c["foreignLimit"]*100);
                ReportLink(row, "Set foreign limit", () =>
                {
                    if (Check(amount.value,0,40)) Send("setForeignLimit", new { share = amount.value/100 }, $"Foreign limit {amount.value:0.##}%");
                });
                Copy(content, (bool)c["controls"] ? "Capital controls are in force." : "Capital controls are off.");
                var actions = Line(content);
                ReportLink(actions, "Impose controls", () => Send("capitalControls", new { on = true }, "Impose capital controls"));
                ReportLink(actions, "Lift controls", () => Send("capitalControls", new { on = false }, "Lift capital controls"));
            }
            void Refresh(Action standalone){
                if(host==null){standalone();return;}
                expand.Clear();stack.Clear();content=stack;Credit();Currency();Reveal(feedback);
            }
            if(host!=null){
                if(section==2){
                    Assets();Holdings();
                    if(bondShortcut!=null){
                        bondShortcut.SetEnabled(stack.Q<VisualElement>("debt-issue")!=null);
                        bondShortcut.clicked+=()=>ShowTools("debt-issue");
                    }
                }
                else{Credit();Currency();}
                return;
            }
            void Tab(string caption,string hint,Action action)
            {
                var b=ReportLink(tabs,caption,action);
                b.style.width=Length.Percent(24);
                b.style.minWidth=0;
                b.style.fontSize=13;
                b.style.height=31;
                b.tooltip=hint;
                tabButtons.Add(b);
            }
            var home=ReportLink(intro,"Budget",()=>Open("budget"));
            feedback.style.flexGrow=1;
            feedback.style.flexBasis=0;
            Tab("Assets","Assets and repayment",Assets);
            Tab("Bonds","Bond holders",Holdings);
            Tab("Credit","Credit and banks",Credit);
            Tab("Currency","Currency and exchange",Currency);
            if(selection.tab>=0){
                new Action[]{Assets,Holdings,Credit,Currency}[selection.tab]();
                return;
            }
            switch((string)view["selectedState"]){
                case "credit": case "central": case "banks": Credit();break;
                case "currency": Currency();break;
                case "debt": Assets();break;
                default: if((bool)c["panic"])Credit();else Assets();break;
            }
        }
    }
}
