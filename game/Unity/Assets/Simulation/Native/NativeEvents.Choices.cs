using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeEvents
    {
        static double Value(NativeWorld w,JToken root,string field,int i,double fallback=0)
        {
            if(!(root is JObject) || !(root[field] is JObject col)) return fallback;
            return NativeWorld.NumberAt(w.Column(col), i);
        }
        static double ReliefCap(NativeWorld w,int n) => Value(w,w.State["nations"],"publicSpending",n) switch
        {
            1=>1.25, 2=>1.5, _=>1
        };

        public static JArray OfferedChoices(NativeWorld w,JObject card) => Choices(w,card,out _);

        public static bool Stale(NativeWorld w,JObject card)
        {
            Choices(w,card,out bool stale);
            return stale;
        }

        static JArray DomainChoices(NativeWorld w,JObject card,out bool stale,JArray reasons=null,JObject scratch=null,string choice=null)
        {
            JArray choices=null;
            stale=false;
            LawCards(w,card,ref choices,ref stale,reasons,scratch,choice);
            if(choices==null) PoliticalCards(w,card,ref choices,ref stale,reasons,scratch,choice);
            if(choices==null) DiplomaticCards(w,card,ref choices,ref stale,reasons,scratch,choice);
            return choices;
        }

        static JArray Choices(NativeWorld w,JObject card,out bool stale)
        {
            stale=false;
            var s=w.State; var f=s["fiscal"]; var banks=s["banks"];
            int n=Scalar.Integer(card["nation"]);
            var choices=new JArray("A");
            double banking=Value(w,s["nations"],"banking",n);
            bool rate=banks is JObject && s["central"] is JObject && banking==3;
            switch(Scalar.Text(card["event"]))
            {
                case "M01": if(rate) choices.Add("B"); break;
                case "M03":
                    if(rate && w.Data["techs"]?["index"]?["T-38"] is JToken t &&
                        Value(w,s["nations"],"tech",n*((JArray)w.Data["techs"]["rows"]).Count+Scalar.Integer(t))==1 &&
                        Value(w,banks,"capital",n)>0) choices.Add("B");
                    if(banking>=2) choices.Add("C");
                    break;
                case "M04":
                    if(rate) choices.Add("B");
                    if(Value(w,s["nations"],"standard",n)==2) choices.Add("C");
                    break;
                case "M06":
                    if(f is JObject && Value(w,f,"forced",n)==0)
                    {
                        if(Value(w,f,"works",n)==0) choices.Add("B");
                        if(Value(w,f,"level",18*n+7)<ReliefCap(w,n)-1e-9) choices.Add("C");
                    }
                    break;
                case "M07": return rate?new JArray("A","B","C"):new JArray("B","C");
                case "M09": return Scalar.Text(card["stage"])=="default"?new JArray("reschedule","partial","full"):new JArray();
                case "H01": case "H03": break;
                case "H02": choices.Add("B"); if(s["politics"] is JObject) choices.Add("C"); break;
                case "H07": if(w.Data["goods"]?["index"]?["grain"]!=null) choices.Add("B"); break;
                case "H08": if(f is JObject) { choices.Add("B"); choices.Add("C"); } break;
                case "H09": if(f is JObject) choices.Add("C"); break;
                default: return DomainChoices(w,card,out stale);
            }
            return choices;
        }

        static void Apply(NativeWorld w,JArray reasons,JObject scratch,JObject card,string choice,string action)
        {
            int n=Scalar.Integer(card["nation"]);
            string id=Scalar.Text(card["event"]);
            var s=w.State; var nation=NationId(w,n); int week=Scalar.Integer(s["week"]);
            void Issue(string kind,JObject args) => Dispatch(w,reasons,scratch,kind,nation,args,"event");
            void Queue(string kind,JObject args) => w.Inbox.Add(new JObject { ["kind"]=kind,["nation"]=nation,["src"]="event",["args"]=args });
            void Timer(int delay,string kind,JObject args) => ((JArray)s["events"]["timers"]).Add(new JObject {
                ["week"]=week+delay,["nation"]=n,["kind"]=kind,["args"]=args });
            bool applied=false;
            if(choice!=null) switch(id)
            {
                case "M01": case "M04": case "M07":
                    if(id=="M07"?choice=="A":choice=="B")
                    {
                        double rate=Value(w,s["central"],"rateTarget",n);
                        Issue("setBankRate",new JObject { ["rate"]=id=="M04"?Math.Max(.02,rate-.02):Math.Min(.1,rate+(id=="M01"?.01:.02)) });
                        Timer(26,"setBankRate",new JObject { ["auto"]=true });
                    }
                    else if(choice=="C")
                    {
                        if(id=="M04") Issue("crisisCard",new JObject { ["card"]="suspend_gold" });
                        else Issue("suspendGold",new JObject());
                    }
                    else if(id=="M07") goto case "M09";
                    break;
                case "M03":
                    Issue("crisisCard",new JObject { ["card"]=choice=="A"?"fail":choice=="B"?"lend":"bailout" });
                    break;
                case "M06":
                    if(choice=="B") Issue("set_works",new JObject { ["on"]=true });
                    if(choice=="C") Issue("set_spending",new JObject { ["line"]="relief",["level"]=ReliefCap(w,n) });
                    break;
                case "M09":
                    BondChoice(w,card,reasons,scratch,choice,ref applied);
                    if(!applied) throw new InvalidOperationException("Missing bond event "+id);
                    break;
                case "H01": case "H03": break;
                case "H02":
                    if(choice=="C") goto case "H08";
                    if(choice=="B" && w.Data["goods"]?["index"]?["grain"]!=null)
                        Queue("override",new JObject { ["kind"]="export_ban",["good"]="grain",
                            ["state"]=w.Data["states"]["rows"][Scalar.Integer(card["unit"])]["id"],["weeks"]=26 });
                    break;
                case "H07":
                    if(choice!="B") break;
                    for(int state=0;state<Scalar.Integer(s["dims"]["nStates"]);state++)
                    {
                        if(Value(w,s["states"],"nation",state)!=n) continue;
                        int i=state*Scalar.Integer(s["dims"]["nGoods"])+Scalar.Integer(w.Data["goods"]["index"]["grain"]);
                        double want=13*Math.Max(0,Value(w,s["markets"],"demand",i))-Value(w,s["stocks"],"store",i);
                        if(!(want>0)) continue;
                        var args=new JObject { ["state"]=w.Data["states"]["rows"][state]["id"],["good"]="grain",["qtyWeek"]=want/13 };
                        Queue("set_store_order",args);
                        var stop=(JObject)args.DeepClone(); stop["qtyWeek"]=0;
                        Timer(14,"set_store_order",stop);
                    }
                    break;
                case "H08": case "H09":
                    if(choice=="A") break;
                    HarvestChoice(w,card,reasons,scratch,choice,ref applied);
                    if(!applied) throw new InvalidOperationException("Missing harvest event "+id);
                    break;
                default:
                    if(DomainChoices(w,card,out _,reasons,scratch,choice)==null)
                        throw new InvalidOperationException("Missing event "+id);
                    break;
            }
            Reason(w,reasons,n,id,action,Scalar.Integer(card["id"]),Factor("choice",choice));
        }
    }
}
