using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using static Ledger.Simulation.CampaignFields;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        public static string Interference(NativeWorld w,int n)
        {
            var x=NativeImposition.Pending(w,n);
            return Scalar.Text(x?["stage"])!="open"?null:Scalar.Integer(x["enacted"])!=0?"cancel":"start";
        }
        internal static void CampaignRetry(NativeWorld w,int n,JObject c)
        {
            if(c["lg"].Type!=JTokenType.Integer)return;
            var p=w.State["politics"];
            int width=w.Data["laws"]["rows"].Count(), size=width*Scalar.Integer(w.State["dims"]["nNations"]);
            if(!(p["lockUntil"] is JObject)||w.Column(p["lockUntil"]).Length!=size)p["lockUntil"]=w.AddColumn(new int[size]);
            Put(w,p["lockUntil"],n*width+LawRow(w,Scalar.Integer(c["lg"]),Scalar.Integer(c["target"])),Scalar.Integer(w.State["week"])+104);
        }
        static void CampaignFail(NativeWorld w,JArray reasons,int n,JObject c)
        {
            w.State["politics"]["campaign"][n]=null;
            CampaignRetry(w,n,c);
            reasons.Add(new JObject { ["week"]=w.State["week"], ["kind"]="law", ["actor"]=new JObject { ["type"]="nation",
                ["id"]=Country(w,n) }, ["act"]="fail", ["amount"]=c["spent"],
                ["because"]=new JArray { new JObject { ["factor"]="setbacks", ["value"]=c["setbacks"] },
                new JObject { ["factor"]="checks", ["value"]=c["checks"] } } });
            Notice(w,new JObject{["kind"]="campaign-failed",["nation"]=Country(w,n),["code"]="setbacks"});
        }
        public static double WeeklyCost(NativeWorld w,JObject pin,int n)=>.006*Scalar.Real(pin["weekOutput"][n])*PVal(w,"campaignCostMult",n);
        static int CampaignCapital(NativeWorld w,int n)
        {
            string id=Scalar.Text(w.Data["nations"]["rows"][n]["capital"]);
            if(id!=null&&w.Data["states"]["index"][id]!=null)return Scalar.Integer(w.Data["states"]["index"][id]);
            for(int s=0;s<Scalar.Integer(w.State["dims"]["nStates"]);s++)if(Read(w,w.State["states"]["nation"],s)==n)return s;
            return -1;
        }
        static void CampaignFinish(NativeWorld w,JArray reasons,JObject scratch,int n,JObject c,JObject odds)
        {
            int week=Scalar.Integer(w.State["week"]);
            w.State["politics"]["campaign"][n]=null;
            var because=new JArray();
            void Add(string factor,JToken value)=>because.Add(new JObject{["factor"]=factor,["value"]=value});
            Add("support",odds["S"]);Add("weeks",week+1-Scalar.Integer(c["start"]));Add("checks",c["checks"]);Add("cost",c["spent"]);
            if(c["lg"].Type==JTokenType.Integer)
            {
                Enact(w,reasons,scratch,n,Scalar.Integer(c["lg"]),Scalar.Integer(c["target"]),"campaign",because);
                return;
            }
            string tax=(Scalar.Text(c["lg"])).Substring(4);
            int t=Array.IndexOf(Taxes,tax);
            if(w.State["fiscal"] is JObject f&&t>=0)
            {
                int i=n*5+t;
                Put(w,f["on"],i,1);
                if(Read(w,f["passed"],i)==0){Put(w,f["passed"],i,1);Put(w,f["onWeek"],i,week);}
            }
            reasons.Add(new JObject { ["week"]=week, ["kind"]="law", ["actor"]=new JObject { ["type"]="nation",
                ["id"]=Country(w,n) }, ["act"]="enact", ["target"]=new JObject { ["type"]="tax", ["id"]=tax }, ["amount"]=1,
                ["because"]=because });
            Notice(w,new JObject{["kind"]="law-enacted",["nation"]=Country(w,n),["tax"]=tax});
        }
        public static void Campaigns(NativeWorld w,JArray reasons,JObject scratch)
        {
            var p=w.State["politics"];int week=Scalar.Integer(w.State["week"]);
            var rng=w.Random["politics"];
            var pin=scratch["politicsPin"] as JObject??Gather(w);
            for(int n=0;n<Scalar.Integer(w.State["dims"]["nNations"]);n++)
            {
                if(!(p["campaign"][n] is JObject c))continue;
                var lg=c["lg"];int target=Scalar.Integer(c["target"]);
                if(!Convert.ToBoolean((object)(c["imposed"] as JValue)?.Value)&&MovementRequired(w,n,lg,target))continue;
                foreach(var key in new[]{"phase","setbacks","checks"})if(c[key]==null||c[key].Type==JTokenType.Null)c[key]=0;
                foreach(var key in new[]{"mods","fired"})if(!(c[key] is JArray))c[key]=new JArray();
                double cost=WeeklyCost(w,pin,n);
                int cap=CampaignCapital(w,n),steps=Math.Min(new GameDate(week).WeekOfMonth+1,week+1-Scalar.Integer(c["start"]));
                var actor=new JObject { ["type"]="nation", ["id"]=Country(w,n) };
                for(int j=0;j<steps;j++)
                {
                    var o=Odds(w,n,lg,target,c);
                    if(!(Scalar.OptionalInteger(c["next"])>0))c["next"]=o["interval"];
                    if(Read(w,w.State["nations"]["treasury"],n)>=cost)
                    {
                        if(cost>0&&cap>=0)
                        {
                            double paid=NativeMoney.HhPayIn(w,4,n,cap,cost,new JObject{["prof"]="professionals"});
                            if(w.State["fiscal"] is JObject)NativePublicFinance.BookSpend(w,n,13,paid);
                        }
                        c["paidWeeks"]=Scalar.Integer(c["paidWeeks"])+1;c["spent"]=Scalar.Real(c["spent"])+cost;
                        Put(w,p["spent"],n,PVal(w,"spent",n)+cost);
                        if(Scalar.Integer(c["stalled"])!=0)
                        {
                            c["stalled"]=0;
                            reasons.Add(new JObject { ["week"]=week, ["kind"]="law", ["actor"]=actor, ["act"]="resume", ["amount"]=cost });
                        }
                        if(Scalar.Real(c["progress"])<1)c["next"]=Scalar.Integer(c["next"])-1;
                        if(Scalar.Real(c["progress"])<1&&Scalar.Integer(c["next"])<=0)
                        {
                            double x=rng.Next(),pass=Scalar.Real(o["pass"]),adv=Scalar.Real(o["adv"]),stall=Scalar.Real(o["stall"]);
                            c["checks"]=Scalar.Integer(c["checks"])+1;c["next"]=o["interval"];
                            string last;
                            if(x<pass){c["progress"]=1;last="pass";}
                            else if(x<pass+adv){c["phase"]=Scalar.Integer(c["phase"])+1;last="advance";c["progress"]=Math.Min(1,Scalar.Integer(c["phase"])/3d);}
                            else if(x<pass+adv+stall){c["setbacks"]=Scalar.Integer(c["setbacks"])+1;last="stall";}
                            else last="debate";
                            c["last"]=last;c["hist"]=Scalar.Text(c["hist"])+char.ToUpperInvariant(last[0]);
                            reasons.Add(new JObject { ["week"]=week, ["kind"]="law", ["actor"]=actor, ["act"]="checkpoint",
                                ["amount"]=c["phase"], ["because"]=new JArray { new JObject { ["factor"]=last, ["value"]=1 },
                                new JObject { ["factor"]="pass", ["value"]=pass }, new JObject { ["factor"]="advance",
                                ["value"]=adv }, new JObject { ["factor"]="stall", ["value"]=stall },
                                new JObject { ["factor"]="setbacks", ["value"]=c["setbacks"] } } });
                            if(Scalar.Integer(c["setbacks"])>=3){CampaignFail(w,reasons,n,c);break;}
                            if(Scalar.Real(c["progress"])<1&&last!="pass")
                            {
                                DrawCampaignEvent(w,reasons,scratch,pin,n,c,last);
                                if(!ReferenceEquals(p["campaign"][n],c))break;
                            }
                        }
                        else if(Scalar.Real(c["progress"])>=1)c["hist"]=Scalar.Text(c["hist"])+"h";
                    }
                    else
                    {
                        c["unpaid"]=Scalar.Integer(c["unpaid"])+1;c["hist"]=Scalar.Text(c["hist"])+"u";
                        if(Scalar.Integer(c["stalled"])==0)
                        {
                            c["stalled"]=1;
                            reasons.Add(new JObject { ["week"]=week, ["kind"]="law", ["actor"]=actor, ["act"]="stall", ["amount"]=cost });
                            Notice(w,new JObject{["kind"]="campaign-stalled",["nation"]=actor["id"]});
                        }
                    }
                    if(Scalar.Real(c["progress"])<1)continue;
                    c["progress"]=1;
                    if(lg.Type==JTokenType.Integer)
                    {
                        if(Scalar.Integer(lg)==2&&Read(w,w.State["nations"]["standard"],n)==3&&target!=3&&!ReservesOk(w,n))
                        {
                            if(Scalar.Integer(c["held"])==0){c["held"]=1;Notice(w,new JObject{["kind"]="reserves-short",["nation"]=actor["id"]});}
                            continue;
                        }
                        if(CampaignGate(w,n,Scalar.Integer(lg),target)!=null)
                        {
                            p["campaign"][n]=null;
                            Notice(w,new JObject{["kind"]="campaign-failed",["nation"]=actor["id"],["code"]="gate"});
                            break;
                        }
                    }
                    CampaignFinish(w,reasons,scratch,n,c,o);
                    break;
                }
            }
            NativeImposition.Month(w,reasons,scratch);
            var keep=new JArray();
            foreach(var pr in p["promises"])
            {
                if(PVal(w,"law",21*Scalar.Integer(pr["nation"])+Scalar.Integer(pr["lg"]))==Scalar.Integer(pr["step"]))continue;
                if(week>Scalar.Integer(pr["by"]))((JArray)p["memory"]).Add(new JObject{["nation"]=pr["nation"],["group"]=pr["group"],
                    ["value"]=-4,["until"]=week+260,["code"]="promise_broken"});
                else keep.Add(pr);
            }
            p["promises"]=keep;
        }
    }
}
