using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using static Ledger.Simulation.CampaignFields;

namespace Ledger.Simulation
{
    public static class NativeImposition
    {
        internal static JObject Pending(NativeWorld w,int n)=>
            (w.State["diplo"]?["impose"] as JArray)?.OfType<JObject>().FirstOrDefault(x=>Scalar.Integer(x["target"])==n);
        static int Edu(NativeWorld w,int n)=>(int)PVal(w,"law",21*n+9);
        static JObject Current(NativeWorld w,int n)=>w.State["politics"]["campaign"][n] as JObject;
        static bool Enacting(NativeWorld w,int n,int step)
        {
            var c=Current(w,n);
            return c?["lg"]?.Type==JTokenType.Integer&&Scalar.Integer(c["lg"])==9&&Scalar.Integer(c["target"])==step;
        }
        public static double Chance(NativeWorld w,int t,int lg,int step)
        {
            var o=NativePolitics.Odds(w,t,lg,step);
            return Scalar.Real(o["pass"])+Scalar.Real(o["adv"]);
        }
        static string Rights(NativeWorld w,int leader,int t,int step)
        {
            if(leader==t)return "self";
            var d=w.State["diplo"];
            var bloc=(d?["blocs"] as JArray)?.FirstOrDefault(x=>x["members"].Values<int>().Contains(t));
            if(Scalar.OptionalInteger(bloc?["leader"])!=leader||Read(w,d["union"],t,-1)!=leader)return "not_leader";
            if(!(NativeBlocs.Fx(w,leader,"imposeEdu")>0))return "principle";
            return Edu(w,leader)!=step?"leader_law":null;
        }
        public static string Check(NativeWorld w,int n,int m)
        {
            int step=Edu(w,n);
            var why=Rights(w,n,m,step);
            if(why!=null)return why;
            if(Edu(w,m)==step)return "same_law";
            if(Pending(w,m)!=null)return "pending";
            var cool=(w.State["diplo"]["imposeCool"] as JArray)?.FirstOrDefault(x=>Scalar.Integer(x["nation"])==m);
            if(Scalar.OptionalInteger(cool?["until"])>Scalar.Integer(w.State["week"]))return "cooldown";
            return NativePolitics.CampaignGate(w,m,9,step)!=null?"gate":null;
        }
        public static string CanEnact(NativeWorld w,int n,int step)
        {
            if(Enacting(w,n,step))return "enacting";
            if(NativePolitics.RetryWeek(w,n,9,step)>Scalar.Integer(w.State["week"]))return "locked";
            return NativePolitics.CampaignGate(w,n,9,step)!=null?"gate":null;
        }
        public static string CheckAnswer(NativeWorld w,int n,string choice)
        {
            var x=Pending(w,n);
            if(Scalar.Text(x?["stage"])!="open")return "none";
            return choice=="refuse"?null:choice=="enact"?CanEnact(w,n,Scalar.Integer(x["step"])):"bad_args";
        }
        public static JObject AskOptions(NativeWorld w,int n)
        {
            var x=Pending(w,n);
            bool ok=x!=null&&CanEnact(w,n,Scalar.Integer(x["step"]))==null,busy=Current(w,n)!=null;
            return new JObject{["enact"]=ok&&!busy,["enact_cancel"]=ok&&busy,["defer"]=true,["refuse"]=true};
        }
        static void Bump(NativeWorld w,JArray reasons,JObject x,int rel,int coh,string act)
        {
            int a=Scalar.Integer(x["target"]),b=Scalar.Integer(x["leader"]),count=Scalar.Integer(w.State["dims"]["nNations"]);
            var d=w.State["diplo"];
            if(rel!=0)
            {
                double value=Math.Max(-100,Math.Min(100,Read(w,d["rel"],a*count+b)+rel));
                Put(w,d["rel"],a*count+b,value);Put(w,d["rel"],b*count+a,value);
            }
            if(coh!=0&&d["blocs"].FirstOrDefault(k=>Scalar.Integer(k["leader"])==b) is JObject bloc)
                bloc["cohesion"]=Math.Max(0,Math.Min(100,Scalar.Real(bloc["cohesion"])+coh));
            var row=w.Data["laws"]["rows"][NativePolitics.LawRow(w,9,Scalar.Integer(x["step"]))];
            string law=Scalar.Text(row["id"]),lawName=Scalar.Text(row["name"])??law,target=Country(w,a),leader=Country(w,b);
            reasons.Add(new JObject { ["week"]=w.State["week"], ["kind"]="diplo", ["actor"]=new JObject { ["type"]="nation",
                ["id"]=target }, ["act"]=act, ["target"]=new JObject { ["type"]="nation", ["id"]=leader }, ["amount"]=rel,
                ["because"]=new JArray { new JObject { ["factor"]="law", ["value"]=law }, new JObject { ["factor"]="relations",
                ["value"]=rel }, new JObject { ["factor"]="cohesion", ["value"]=coh } } });
            foreach(string nation in new[]{target,leader})
                Notice(w,new JObject { ["kind"]="bloc", ["nation"]=nation, ["with"]=nation==target?leader:target, ["act"]=act,
                    ["target"]=target, ["leader"]=leader, ["law"]=law, ["lawName"]=lawName, ["rel"]=rel, ["coh"]=coh });
        }
        public static void Answer(NativeWorld w,int n,string choice,JArray reasons,JObject scratch)
        {
            var x=Pending(w,n);if(x==null)return;
            var d=w.State["diplo"];var p=w.State["politics"];
            bool ask=Scalar.Text(x["stage"])=="ask";
            if(!(d["imposeCool"] is JArray))d["imposeCool"]=new JArray();
            if(ask&&choice!="refuse")d["imposeCool"]=new JArray(d["imposeCool"].Where(k=>Scalar.Integer(k["nation"])!=n));
            if(choice=="enact"||choice=="enact_cancel")
            {
                var c=Current(w,n);
                if(Scalar.OptionalInteger(c?["checks"])>0)NativePolitics.CampaignRetry(w,n,c);
                var imposed=NativePolitics.NewCampaign(w,n,9,Scalar.Integer(x["step"]));
                imposed["imposed"]=true;
                ((JArray)imposed["mods"]).Add(new JObject{["name"]="agreeable_to_imposition",["success"]=.1});
                x["stage"]="open";x["enacted"]=1;Bump(w,reasons,x,0,0,"impose_enact");
            }
            else if(choice=="defer")
            {
                x["stage"]="open";x["enacted"]=0;Bump(w,reasons,x,0,0,"impose_defer");
            }
            else if(choice=="refuse")
            {
                if(!ask&&Enacting(w,n,Scalar.Integer(x["step"])))p["campaign"][n]=null;
                x.Remove();Bump(w,reasons,x,ask?-30:-50,ask?-5:-10,"impose_refused");
            }
        }
        public static void Impose(NativeWorld w,int n,int m,JArray reasons,JObject scratch)
        {
            var d=w.State["diplo"];int step=Edu(w,n),week=Scalar.Integer(w.State["week"]);
            if(!(d["impose"] is JArray))d["impose"]=new JArray();
            d["imposeCool"]=new JArray((d["imposeCool"] as JArray??new JArray()).Where(k=>Scalar.Integer(k["nation"])!=m));
            ((JArray)d["imposeCool"]).Add(new JObject{["nation"]=m,["until"]=week+52});
            var x=new JObject { ["leader"]=n, ["target"]=m, ["lg"]=9, ["step"]=step, ["start"]=week, ["stage"]="ask", ["enacted"]=0 };
            ((JArray)d["impose"]).Add(x);Bump(w,reasons,x,0,0,"impose_demand");
            if(Scalar.OptionalInteger(w.State["setup"]?["player"])==m)
            {
                NativeEvents.Open(w,reasons,scratch,new JObject { ["event"]="BLOC_IMPOSE", ["nation"]=m,
                    ["unit"]=new JObject { ["from"]=n }, ["kind"]="diplo" });return;
            }
            var o=AskOptions(w,m);var c=Current(w,m);
            double ch=Chance(w,m,9,step),cur=c?["lg"]?.Type==JTokenType.Integer?Chance(w,m,Scalar.Integer(c["lg"]),Scalar.Integer(c["target"])):0;
            double rel=Read(w,d["rel"],n*Scalar.Integer(w.State["dims"]["nNations"])+m);
            int Weight(double v)=>10*new[]{.1,.15,.2,.25,.3,.35,.4}.Count(s=>v>s);
            var weights=new[]{Scalar.Flag(o["enact"])?10+Weight(ch):0,Scalar.Flag(o["enact_cancel"])?Math.Max(0,10+Weight(ch)-Weight(cur)):0,
                c==null?5:10,1+(ch<.1&&rel<20?10:0)+(ch<.1&&rel<=-20?20:0)+(ch<.1&&rel<=-50?50:0)};
            double roll=w.Random["politics"].Next()*weights.Sum();
            string choice="defer";
            for(int i=0;i<4;i++)if((roll-=weights[i])<0){choice=new[]{"enact","enact_cancel","defer","refuse"}[i];break;}
            Answer(w,m,choice,reasons,scratch);
        }
        internal static void Month(NativeWorld w,JArray reasons,JObject scratch)
        {
            if(!(w.State["diplo"]?["impose"] is JArray list)||list.Count==0)return;
            int week=Scalar.Integer(w.State["week"]);var rng=w.Random["politics"];
            foreach(var x in list.OfType<JObject>().ToArray())
            {
                int n=Scalar.Integer(x["target"]),step=Scalar.Integer(x["step"]);
                if(Edu(w,n)==step)
                {
                    if(w.State["politics"]["impositionUntil"] is JObject until)Put(w,until,n,week+260);
                    x.Remove();Bump(w,reasons,x,20,0,"impose_done");continue;
                }
                if(Rights(w,Scalar.Integer(x["leader"]),n,step)!=null)
                {
                    if(Enacting(w,n,step))w.State["politics"]["campaign"][n]=null;
                    x.Remove();Bump(w,reasons,x,0,0,"impose_ended");continue;
                }
                if(Scalar.Text(x["stage"])!="open"||Scalar.OptionalInteger(w.State["setup"]?["player"])==n)continue;
                var rules=w.Data["politicsConstants"]["IMPOSE"];
                var result=Impositions.Run(new JObject { ["chance"]=Chance(w,n,9,step), ["age"]=week-Scalar.Integer(x["start"]),
                    ["enacting"]=Enacting(w,n,step), ["eligible"]=CanEnact(w,n,step)==null, ["steps"]=rules["BUTTON_STEPS"],
                    ["ages"]=rules["AGE_WEEKS"] });
                while(Scalar.Text(result["act"])=="draw"){result["roll"]=rng.Next();result=Impositions.Run(result);}
                if(Scalar.Text(result["act"])!="skip")Answer(w,n,Scalar.Text(result["act"]),reasons,scratch);
            }
        }
    }
}
