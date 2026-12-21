using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeOrders
    {
        public static void Bloc(NativeWorld w,JObject cmd,JArray reasons,JObject scratch,GameTables tables) =>
            NativeBlocs.Execute(w,cmd,reasons,scratch,tables);
    }

    public static partial class NativeBlocs
    {
        static string Check(NativeWorld w,string kind,int n,int t,JObject args,GameTables tables,Decision batch=null)
        {
            if(n<0) return "unknown_nation";
            if(!(w.State["politics"] is JObject)) return "politics";
            var d=w.State["diplo"];
            if(kind=="imposeAnswer") return NativeImposition.CheckAnswer(w,n,Scalar.Text(args["choice"]));
            if(kind=="imposeLaw") return t<0?"bad_args":NativeImposition.Check(w,n,t);
            var packet=new JObject{["kind"]=kind,["nation"]=Id(w,n),["week"]=Week(w),["args"]=args,["politics"]=true,["blocs"]=d["blocs"]};
            if(kind=="formBloc")
            {
                packet["rank"]=NativeDiplomacy.RankOf(w,n);
                packet["last"]=At(w,d["blocCooldown"],n);
            }
            else if(kind=="leaveBloc") packet["joined"]=Member(w,n)?["joined"]?[n.ToString()];
            else if(kind=="adoptPrinciple"||kind=="changePrinciple")
            {
                var b=Led(w,n);
                if(b!=null)
                {
                    packet["groups"]=new JArray(Effects.Properties().Select(p=>p.Name));
                    packet["levels"]=b["principles"]??new JObject();
                    packet["mandates"]=b["mandates"];
                    packet["free"]=b["free"];
                    packet["last"]=b["principleWeek"];
                    packet["picked"]=b["groupWeek"];
                    packet["immigration"]=Law(w,n,8);
                }
            }
            else if(t>=0)
            {
                packet["own"]=NativeDiplomacy.GdpGold(w,n);
                packet["other"]=NativeDiplomacy.GdpGold(w,t);
            }
            var r=BlocOrders.Run(packet,tables);
            if(Scalar.Text(r["observe"])=="leverage")
            {
                int leader=Scalar.Integer(r["leader"]),member=Scalar.Integer(r["member"]);
                double adv=Advantage(w,leader,member,batch);
                if(kind=="leaveBloc"?adv>30:adv<200) return "leverage";
                if(kind=="inviteToBloc"&&d["declined"].Any(x=>Scalar.Integer(x["leader"])==leader&&Scalar.Integer(x["target"])==member&&Week(w)-Scalar.Integer(x["week"])<104))
                    return "declined";
            }
            return Scalar.Text(r["alert"]?["code"]);
        }
        static JObject Factor(string name,double value)=>new JObject{["factor"]=name,["value"]=value};
        static void Alert(NativeWorld w,int a,int b,string act) =>
            ((JArray)w.State["alerts"]).Add(new JObject{["week"]=Week(w),["kind"]="bloc",["nation"]=Id(w,a),["with"]=b<0?null:Id(w,b),["act"]=act});
        static void Note(NativeWorld w,JArray reasons,int a,int b,string act,params JObject[] factors)
        {
            Alert(w,a,b,act);
            reasons.Add(new JObject{["week"]=Week(w),["kind"]="diplo",["actor"]=Actor(w,a),["act"]=act,
                ["target"]=Actor(w,b),["amount"]=0,["because"]=new JArray(factors)});
        }
        static void Sync(NativeWorld w)
        {
            var d=w.State["diplo"];
            var union=w.Column<sbyte>(d["union"]);
            Array.Fill(union,(sbyte)-1);
            foreach(var b in d["blocs"]) if(b["members"].Count()>=2)
                foreach(int m in b["members"]) union[m]=(sbyte)b["leader"];
        }
        static void Drop(NativeWorld w,JArray reasons,int n)
        {
            var b=Member(w,n);
            if(b==null) return;
            int leader=Scalar.Integer(b["leader"]);
            if(n==leader)
            {
                b.Remove();
                Array.Clear(w.Column(w.State["diplo"]["leverage"]),n*Size(w),Size(w));
                foreach(int m in b["members"]) if(m!=n) Alert(w,m,n,"bloc_disband");
            }
            else
            {
                b["members"].First(x=>Scalar.Integer(x)==n).Remove();
                ((JObject)b["joined"]).Remove(n.ToString());
            }
            Sync(w);
            Note(w,reasons,n,n==leader?-1:leader,"bloc_leave");
        }
        static void Resolve(NativeWorld w,JArray reasons,int l,int t,bool invite,string choice,double score)
        {
            var d=w.State["diplo"];
            if(choice=="A")
            {
                Drop(w,reasons,t);
                var b=Led(w,l);
                ((JArray)b["members"]).Add(t);
                b["joined"][t.ToString()]=Week(w);
                Sync(w);
                Note(w,reasons,t,l,invite?"bloc_joined_invited":"bloc_joined");
                return;
            }
            if(choice=="B") ((JArray)d["memory"]).Add(new JObject{["a"]=invite?l:t,["b"]=invite?t:l,["value"]=invite?-50:-20,
                ["start"]=Week(w),["fade"]=104,["code"]=invite?"bloc_decline":"bloc_ask_declined"});
            if(invite)
            {
                ((JArray)d["declined"]).Add(new JObject{["leader"]=l,["target"]=t,["week"]=Week(w)-(choice=="B"?0:78)});
                if(choice=="B") Note(w,reasons,t,l,"bloc_invite_declined",Factor("score",score));
            }
            else
            {
                var lev=w.Column<double>(d["leverage"]);
                int i=l*Size(w)+t;
                lev[i]=Math.Max(0,lev[i]-Math.Max(0,Advantage(w,l,t)));
                Note(w,reasons,l,t,"bloc_ask_declined",Factor("score",score));
            }
        }
        internal static void Execute(NativeWorld w,JObject cmd,JArray reasons,JObject scratch,GameTables tables)
        {
            string kind=Scalar.Text(cmd["kind"]);
            var args=cmd["args"] as JObject??new JObject();
            int Index(JToken id)=>id?.Type==JTokenType.String?tables["nations"].IndexOf(Scalar.Text(id)):-1;
            int n=Index(cmd["nation"]),t=Index(args[kind=="askToJoin"?"leader":"target"]);
            string error=Check(w,kind,n,t,args,tables);
            if(error!=null)
            {
                ((JArray)w.State["alerts"]).Add(new JObject{["week"]=Week(w),["kind"]="command-rejected",["command"]=kind,["code"]=error});
                return;
            }
            var d=w.State["diplo"];
            switch(kind)
            {
                case "formBloc":
                    var cooldown=w.Column(d["blocCooldown"]);
                    cooldown.SetValue(Convert.ChangeType(Week(w),cooldown.GetType().GetElementType()),n);
                    var b=new JObject{["leader"]=n,["members"]=new JArray(n),["cohesion"]=0,["mandateProgress"]=0,["mandates"]=0,
                        ["formed"]=Week(w),["joined"]=new JObject{[n.ToString()]=Week(w)},["principles"]=new JObject(),["free"]=1,["principleWeek"]=-1000000000};
                    b["cohesion"]=Cohesion(w,b);
                    ((JArray)d["blocs"]).Add(b);
                    Sync(w);
                    Note(w,reasons,n,-1,"bloc_form",Factor("cohesion",Scalar.Real(b["cohesion"])));
                    break;
                case "leaveBloc": Drop(w,reasons,n); break;
                case "imposeLaw": NativeImposition.Impose(w,n,t,reasons,scratch); break;
                case "imposeAnswer": NativeImposition.Answer(w,n,Scalar.Text(args["choice"]),reasons,scratch); break;
                case "adoptPrinciple": case "changePrinciple":
                    Change(w,reasons,n,kind=="adoptPrinciple",Scalar.Text(args["group"]),Scalar.Text(args["into"]));
                    PrincipleMethods(w,reasons,scratch);
                    break;
                default:
                    bool invite=kind=="inviteToBloc";
                    int leader=invite?n:t,member=invite?t:n;
                    if(Scalar.OptionalInteger(w.State["setup"]?["player"])==t)
                    {
                        string ev=invite?"BLOC_INVITE":"BLOC_ASK";
                        if(w.State["events"]?["cards"]?.Any(c=>Scalar.Text(c["event"])==ev&&Scalar.Integer(c["nation"])==t&&Scalar.OptionalInteger(c["unit"]?["from"])==n)!=true)
                            NativeEvents.Open(w,reasons,scratch,new JObject{["event"]=ev,["nation"]=t,["unit"]=new JObject{["from"]=n},["kind"]="diplo"});
                    }
                    else
                    {
                        double score=invite?Scalar.Real(Invite(w,leader,member)["score"]):Ask(w,leader,member);
                        Resolve(w,reasons,leader,member,invite,score>=10?"A":"B",score);
                    }
                    break;
            }
        }
        static void Change(NativeWorld w,JArray reasons,int n,bool adopt,string group,string into)
        {
            var b=Led(w,n);
            var levels=(JObject)(b["principles"]??=new JObject());
            int held=Scalar.OptionalInteger(levels[group])??0;
            int cost=adopt&&held==0&&Scalar.OptionalInteger(b["free"])>0?0:1;
            string pay=cost==0?"free":"mandates";
            b[pay]=Scalar.Integer(b[pay])-1;
            if(!adopt)
            {
                levels.Remove(group);
                (b["groupWeek"] as JObject)?.Remove(group);
            }
            if(adopt||into!=null)
            {
                string key=adopt?group:into;
                levels[key]=adopt?held+1:1;
                b["principleWeek"]=Week(w);
                (b["groupWeek"]??=new JObject())[key]=Week(w);
            }
            Sync(w);
            string act=adopt?(held>0?"bloc_principle_upgraded":"bloc_principle_added"):(into==null?"bloc_principle_removed":"bloc_principle_swapped");
            Note(w,reasons,n,-1,act,Factor("level",adopt?held+1:held),Factor("mandates_spent",cost));
        }
    }
}
