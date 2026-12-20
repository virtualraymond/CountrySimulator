using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;
using static Ledger.Simulation.CampaignFields;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        public static double[] StanceGains(NativeWorld w,int n,JToken lg,int step)=>CampaignGains(w,n,lg,step);
        public static JObject NewCampaign(NativeWorld w,int n,JToken lg,int target)
        {
            var c=new JObject { ["lg"]=lg, ["target"]=target, ["progress"]=0, ["start"]=w.State["week"], ["paidWeeks"]=0,
                ["unpaid"]=0, ["half"]=0, ["conceded"]=new JArray(), ["patron"]=new JArray(), ["hist"]="", ["spent"]=0,
                ["stalled"]=0, ["held"]=0, ["phase"]=0, ["setbacks"]=0, ["checks"]=0, ["next"]=(int?)null, ["last"]=(string)null,
                ["mods"]=new JArray(), ["fired"]=new JArray() };
            w.State["politics"]["campaign"][n]=c;
            return c;
        }
        static bool CampaignRelevant(NativeWorld w,int n,int g)
        {
            int k=8*n+g;
            return ((int)PVal(w,"cabinet",n)&(1<<g))!=0||PVal(w,"ruling",n,-1)==g||PVal(w,"party",k,-1)>=0||
                PVal(w,"clout",k)>=(PVal(w,"rank",k)!=0?.04:.05);
        }
        static double CampaignStat(NativeWorld w,JObject pin,int n,string stat)
        {
            var headCounts=new NativeWorld.NumericColumn(w,pin["heads"]);
            var literacy=new NativeWorld.NumericColumn(w,pin["lit"]);
            int np=Scalar.Integer(pin["nP"]);double h=0,u=0,pe=0,weighted=0;
            for(int s=0;s<Scalar.Integer(pin["nS"]);s++)
            {
                if(Read(w,w.State["states"]["nation"],s)!=n)continue;
                u=Math.Max(u,PVal(w,"unrest",s));
                double hs=0;
                for(int i=0;i<np;i++)
                {
                    int k=s*np+i;
                    double x=headCounts.At(k);
                    if(stat=="literacy"){h+=x;weighted+=x*literacy.At(k);continue;}
                    hs+=x;
                    var id=Scalar.Text(w.Data["professions"]["rows"][i]["id"]);
                    if(id=="cottagers"||id=="farmers")pe+=x;
                }
                if(stat=="literacy")continue;
                h+=hs;weighted+=hs*Scalar.Real(pin[stat=="jobless"?"jobless":"city"][s]);
            }
            return stat=="turmoil"?u:h>0?(stat=="peasants"?pe:weighted)/h:0;
        }
        static JObject BindCampaignRoles(NativeWorld w,JObject pin,int n,JObject c,JArray needs)
        {
            int lg=Scalar.Integer(c["lg"]),dest=LawRow(w,lg,Scalar.Integer(c["target"])),cur=LawRow(w,lg,(int)PVal(w,"law",n*21+lg));
            var rows=w.Data["laws"]["rows"];
            int Mood(string key)=>key switch{"happy"=>1,"neutral"=>0,"unhappy"=>-1,_=>-2};
            bool Match(JToken cd,int g)
            {
                if(cd["group"]!=null&&Scalar.Text(cd["group"])!=GroupKeys[g])return false;
                if(cd["stance"]!=null)
                {
                    if(cd["group"]==null&&!CampaignRelevant(w,n,g))return false;
                    int stance=Stance(w,n,g,dest);
                    if(Scalar.Text(cd["stance"])=="support"?stance<=0:Scalar.Text(cd["stance"])=="oppose"?stance>=0:stance!=0)return false;
                }
                double md=PVal(w,"mood",n*8+g);
                if(cd["mood"]!=null&&md!=Mood(Scalar.Text(cd["mood"])))return false;
                if(cd["moodAtMost"]!=null&&md>Mood(Scalar.Text(cd["moodAtMost"])))return false;
                if(cd["moodAtLeast"]!=null&&md<Mood(Scalar.Text(cd["moodAtLeast"])))return false;
                if(cd["ruling"]!=null&&(((int)PVal(w,"cabinet",n)&(1<<g))!=0)!=Scalar.Flag(cd["ruling"]))return false;
                return !(PVal(w,"clout",8*n+g)<Scalar.OptionalReal(cd["cloutAtLeast"]));
            }
            bool Holds(JToken cd)
            {
                if(cd["not"]!=null)return !Holds(cd["not"]);
                if(cd["any"]!=null)return cd["any"].Any(Holds);
                if(cd["group"]!=null||cd["stance"]!=null)return Enumerable.Range(0,8).Any(g=>Match(cd,g));
                if(cd["enacting"]!=null)return cd["enacting"].Values<string>().Contains(Scalar.Text(rows[dest]["id"]));
                if(cd["has"]!=null)return cd["has"].Values<string>().Contains(Scalar.Text(rows[cur]["id"]));
                if(cd["direction"]!=null)return (Scalar.Integer(rows[dest]["order"])>Scalar.Integer(rows[cur]["order"]))==(Scalar.Text(cd["direction"])=="up");
                if(cd["phaseAtLeast"]!=null)return Scalar.Integer(c["phase"])>=Scalar.Integer(cd["phaseAtLeast"]);
                if(cd["setbacksAtLeast"]!=null)return Scalar.Integer(c["setbacks"])>=Scalar.Integer(cd["setbacksAtLeast"]);
                if(cd["stat"]==null)return false;
                double stat=CampaignStat(w,pin,n,Scalar.Text(cd["stat"]));
                return !(stat<Scalar.OptionalReal(cd["atLeast"])||stat>Scalar.OptionalReal(cd["atMost"]));
            }
            JObject Solve(JToken[] rest,JObject roles)
            {
                if(rest.Length==0)return roles;
                var cd=rest[0];var tail=rest.Skip(1).ToArray();
                if(cd["any"] is JArray branches)
                {
                    foreach(var b in branches)if(Solve(new[]{b}.Concat(tail).ToArray(),roles) is JObject match)return match;
                    return null;
                }
                if(cd["group"]==null&&cd["stance"]==null)return Holds(cd)?Solve(tail,roles):null;
                string role=Scalar.Text(cd["as"]);
                foreach(int g in Enumerable.Range(0,8).Where(i=>Match(cd,i)).OrderByDescending(i=>PVal(w,"clout",n*8+i)))
                {
                    if(role!=null&&(roles[role]!=null?Scalar.Integer(roles[role])!=g:roles.Properties().Any(x=>Scalar.Integer(x.Value)==g)))continue;
                    var next=(JObject)roles.DeepClone();if(role!=null)next[role]=g;
                    if(Solve(tail,next) is JObject match)return match;
                }
                return null;
            }
            return Solve(needs.ToArray(),new JObject());
        }
        static void DrawCampaignEvent(NativeWorld w,JArray reasons,JObject scratch,JObject pin,int n,JObject c,string result)
        {
            var p=w.State["politics"];
            if((Scalar.OptionalInteger(p["eventsOff"])??1)==1||c["lg"].Type!=JTokenType.Integer||
                !(w.Data["enact_events"]?["rows"] is JArray events)||events.Count==0)return;
            int week=Scalar.Integer(w.State["week"]);
            var fired=new JArray((p["enactFired"] as JArray??new JArray()).Where(x=>week-Scalar.Integer(x["week"])<260));
            p["enactFired"]=fired;
            var list=new List<(string id,JObject roles,double weight)>();
            double total=0;
            foreach(var ev in events)
            {
                string id=Scalar.Text(ev["id"]),group=Scalar.Text(ev["group"]);
                double weight=Scalar.OptionalReal(ev["when"][result])??0;
                if(weight<=0||group!="any"&&group!=LawKeys[Scalar.Integer(c["lg"])]||c["fired"].Values<string>().Contains(id)||
                    fired.Any(x=>Scalar.Integer(x["nation"])==n&&Scalar.Text(x["ev"])==id))continue;
                var roles=BindCampaignRoles(w,pin,n,c,(JArray)ev["needs"]);
                if(roles!=null){list.Add((id,roles,weight));total+=weight;}
            }
            if(list.Count==0)return;
            double roll=w.Random["politics"].Next()*total;
            var pick=list.Last();
            foreach(var item in list){if(roll<item.weight){pick=item;break;}roll-=item.weight;}
            ((JArray)c["fired"]).Add(pick.id);
            fired.Add(new JObject { ["nation"]=n, ["ev"]=pick.id, ["week"]=week });
            var unit=new JObject { ["ev"]=pick.id, ["roles"]=pick.roles, ["lg"]=c["lg"], ["target"]=c["target"],
                ["start"]=c["start"], ["result"]=result };
            NativeEvents.Open(w,reasons,scratch,new JObject { ["event"]=pick.id, ["nation"]=n, ["unit"]=unit, ["kind"]="enactment" });
        }
        internal static bool CampaignMatches(JObject c,JToken unit)=>c!=null&&unit is JObject&&
            JToken.DeepEquals(c["lg"],unit["lg"])&&JToken.DeepEquals(c["target"],unit["target"])&&JToken.DeepEquals(c["start"],unit["start"]);
        public static int[] WhoGroups(NativeWorld w,int n,JObject c,JObject roles,JToken who)
        {
            string key=Scalar.Text(who);
            if(key=="A"||key=="B")return roles?[key]!=null?new[]{Scalar.Integer(roles[key])}:Array.Empty<int>();
            if(key=="all")return Enumerable.Range(0,8).ToArray();
            if(Array.IndexOf(GroupKeys,key)>=0)return new[]{Array.IndexOf(GroupKeys,key)};
            var st=CampaignGains(w,n,c["lg"],Scalar.Integer(c["target"]));
            return Enumerable.Range(0,8).Where(g=>CampaignRelevant(w,n,g)&&(key=="supporters"?st[g]>0:st[g]<0)).ToArray();
        }
        public static bool OptionOpen(NativeWorld w,JObject ev,JObject option,JObject card)
        {
            if(!option["effects"].Any(x=>x["pay"]!=null))return true;
            int n=Scalar.Integer(card["nation"]);var c=w.State["politics"]["campaign"][n] as JObject;
            if(!CampaignMatches(c,card["unit"]))return false;
            double k=0;
            foreach(var ef in option["effects"])if(ef["pay"] is JObject pay)
                k+=Scalar.Real(pay["k"])*WhoGroups(w,n,c,card["unit"]["roles"] as JObject,pay["who"]).Length;
            return Read(w,w.State["nations"]["treasury"],n)>=k*WeeklyCost(w,Gather(w),n);
        }
        static void CampaignPay(NativeWorld w,JObject pin,int n,int g,double amount)
        {
            var headCounts=new NativeWorld.NumericColumn(w,pin["heads"]);
            int cap=CampaignCapital(w,n),np=Scalar.Integer(pin["nP"]);
            if(amount<=0||cap<0)return;
            var weights=new double[np];double total=0,paid=0;
            for(int s=0;s<Scalar.Integer(pin["nS"]);s++)if(Read(w,w.State["states"]["nation"],s)==n)
                for(int i=0;i<np;i++)weights[i]+=headCounts.At(s*np+i)*PVal(w,"lean",(n*np+i)*8+g)/100;
            foreach(double weight in weights)total+=weight;
            if(total>0)
            {
                for(int i=0;i<np;i++)if(weights[i]>0)paid+=NativeMoney.HhPayIn(w,4,n,cap,amount*weights[i]/total,i);
            }
            else paid=NativeMoney.HhPayIn(w,4,n,cap,amount,"heads");
            if(w.State["fiscal"] is JObject)NativePublicFinance.BookSpend(w,n,13,paid);
        }
        internal static void CampaignEffects(NativeWorld w,JArray reasons,int n,JObject c,JObject roles,JArray effects,string code)
        {
            var p=w.State["politics"];int week=Scalar.Integer(w.State["week"]);JObject pin=null;
            foreach(var ef in effects)
            {
                if(ef["enact"] is JObject mod)
                {
                    var mods=(JArray)(c["mods"]??=new JArray());
                    var value=new JObject{["name"]=mod["name"],["success"]=mod["success"]??0,["speed"]=mod["speed"]??0,["ev"]=code};
                    var old=mods.FirstOrDefault(x=>Scalar.Text(x["name"])==Scalar.Text(mod["name"]));
                    if(old==null)mods.Add(value);else old.Replace(value);
                }
                else if(ef["approval"] is JObject a)
                {
                    foreach(int g in WhoGroups(w,n,c,roles,a["who"]))((JArray)p["memory"]).Add(new JObject{["nation"]=n,["group"]=g,
                        ["value"]=a["value"],["until"]=week+Scalar.Integer(a["weeks"]),["code"]=code});
                }
                else if(ef["org"] is JObject org)
                {
                    var mult=(JArray)(p["orgMult"]??=new JArray());
                    foreach(int g in WhoGroups(w,n,c,roles,org["who"]))mult.Add(new JObject{["nation"]=n,["group"]=g,["mult"]=org["mult"],
                        ["until"]=week+Scalar.Integer(org["weeks"]),["code"]=code});
                }
                else if(ef["turmoil"]!=null)
                {
                    for(int s=0;s<Scalar.Integer(w.State["dims"]["nStates"]);s++)if(Read(w,w.State["states"]["nation"],s)==n)
                        NativeMovements.AddUnrest(w,s,Scalar.Real(ef["turmoil"]));
                }
                else if(ef["pay"] is JObject pay)
                {
                    pin??=Gather(w);
                    double each=Scalar.Real(pay["k"])*WeeklyCost(w,pin,n);
                    foreach(int g in WhoGroups(w,n,c,roles,pay["who"]))CampaignPay(w,pin,n,g,Math.Min(each,Read(w,w.State["nations"]["treasury"],n)));
                }
            }
            foreach(var ef in effects)if(ef["phase"]!=null)
            {
                int phase=Math.Max(0,Math.Min(3,(Scalar.OptionalInteger(c["phase"])??0)+Scalar.Integer(ef["phase"])));
                c["phase"]=phase;c["progress"]=phase/3d;
            }
            foreach(var ef in effects)if(ef["setback"]!=null)
            {
                c["setbacks"]=Math.Max(0,(Scalar.OptionalInteger(c["setbacks"])??0)+Scalar.Integer(ef["setback"]));
                if(Scalar.Integer(c["setbacks"])>=3){CampaignFail(w,reasons,n,c);break;}
            }
        }
    }

    public static partial class NativeEvents
    {
        static partial void LawCards(NativeWorld w,JObject card,ref JArray choices,ref bool stale,JArray reasons,JObject scratch,string choice)
        {
            if(!(w.Data["enact_events"]?["rows"]?.FirstOrDefault(x=>Scalar.Text(x["id"])==Scalar.Text(card["event"])) is JObject ev))return;
            int n=Scalar.Integer(card["nation"]);var c=w.State["politics"]["campaign"][n] as JObject;
            stale=!NativePolitics.CampaignMatches(c,card["unit"]);
            choices=new JArray();
            int i=0;
            foreach(JObject option in ev["options"])
            {
                string id=((char)('A'+i++)).ToString();
                if(choice==null&&NativePolitics.OptionOpen(w,ev,option,card))choices.Add(id);
                if(choice==id&&!stale)NativePolitics.CampaignEffects(w,reasons,n,c,card["unit"]["roles"] as JObject,(JArray)option["effects"],Scalar.Text(ev["id"]));
            }
        }
    }
}
