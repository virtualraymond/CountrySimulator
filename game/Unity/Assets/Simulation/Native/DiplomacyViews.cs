using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class DiplomacyViews
    {
        static readonly HashSet<string> Kinds=new HashSet<string>{"ai","law","research","diplo","bond",
            "budget","event","central","politics","lend","bank","verdict"};
        readonly Dictionary<string,List<JObject>> history=new Dictionary<string,List<JObject>>();

        public void Record(NativeWorld w,int n,JObject scratch,JArray reasons)
        {
            var nations=NativeData.Tables(w.Data)["nations"];
            foreach(JObject record in reasons??new JArray())
            {
                string kind=(string)record["kind"],act=(string)record["act"];
                if(!Kinds.Contains(kind)) continue;
                var actor=(record["actor"] as JObject)?["id"];
                int i=actor?.Type==JTokenType.Integer?(int)actor:actor?.Type==JTokenType.String?nations.IndexOf((string)actor):-1;
                if(i<0 || i>=nations.Count) continue;
                string id=(string)nations[i]["id"];
                if(!history.TryGetValue(id,out var moves)) history[id]=moves=new List<JObject>();
                int prior=moves.FindIndex(x=>JToken.DeepEquals((x["target"] as JObject)?["id"],(record["target"] as JObject)?["id"]) &&
                    (string)(x["target"] as JObject)?["type"]==(string)(record["target"] as JObject)?["type"] &&
                    (int)record["week"]-(int)x["week"]<=4 &&
                    ((string)x["act"]==act || (string)x["kind"]=="ai" && (string)x["act"]=="event" &&
                     kind=="event" && act=="choose" && (double?)x["amount"]==(double?)record["amount"]));
                if(prior>=0) moves.RemoveAt(prior);
                moves.Insert(0,(JObject)record.DeepClone());
                if(moves.Count>20) moves.RemoveAt(20);
            }
        }

        public void Read(NativeWorld w,int n,string panel,JObject view)
        {
            if(panel!="diplomacy") return;
            JArray Recent(string id)
            {
                var rows=new JArray();
                if(history.TryGetValue(id,out var moves)) foreach(var record in moves)
                {
                    var text=ProgressText.Format(w,record);
                    rows.Add(new JObject{["week"]=record["week"],["text"]=text["text"],["icon"]=text["icon"]});
                }
                return rows;
            }
            view["diplomacy"]=new NativeDiplomacy(w).Panel(n,Recent);
        }
    }

    public sealed partial class NativeDiplomacy
    {
        static readonly string[] LawGroups={"economic_system","tariff","monetary_standard","banking","working_hours",
            "combination","poor_relief","land_reform","immigration","education","press","public_spending","factory_smoke",
            "franchise","patents","housing","health_system","bureaucracy","church_and_state","policing","internal_security"};
        static readonly string[] Phases={"recovery","expansion","overheating","panic","depression"};
        // An unblocked route can carry a null string JValue before its first save/reload.
        static bool Truth(JToken x)=>x!=null && x.Type!=JTokenType.Null &&
            (x.Type==JTokenType.String ? !string.IsNullOrEmpty((string)x) : x is JContainer || (bool)x);
        string Sid(int i)=>i>=0 && i<S?(string)tables["states"][i]["id"]:null;
        JObject Intent(int n,JArray works,JArray building)
        {
            JObject campaign=null;
            if(politics?["campaign"]?[n] is JObject c)
            {
                int lg=c["lg"]?.Type==JTokenType.Integer?(int)c["lg"]:-1;
                string group=lg>=0 && lg<LawGroups.Length?LawGroups[lg]:null;
                var row=group==null?null:tables.Rows("laws").Where(x=>(string)x["group"]==group)
                    .OrderBy(x=>(int?)x["order"]??0).ElementAtOrDefault((int)c["target"]);
                campaign=new JObject{["law"]=row?["name"]??row?["id"],["progress"]=c["progress"]};
                if(group!=null) campaign["group"]=group;
            }
            return new JObject{["campaign"]=campaign,["works"]=works,["building"]=building};
        }
        JObject Agreements(int me)
        {
            var works=new JArray[N];var buildings=new JArray[N];
            for(int n=0;n<N;n++){works[n]=new JArray();buildings[n]=new JArray();}
            foreach(var q in state["fiscal"]?["queue"] as JArray??new JArray())
                if((int?)q["nation"] is int owner && owner>=0 && owner<N && works[owner].Count<3)
                    works[owner].Add(new JObject{["type"]=q["type"],["state"]=Sid((int)q["state"]),
                        ["to"]=q["end"]?.Type==JTokenType.Integer?Sid((int)q["end"]):null});
            foreach(var site in state["sites"] as JArray??new JArray())
                if((int?)site["ownerType"]==4 && (string)site["purpose"]=="state" &&
                    (int?)site["owner"] is int country && country>=0 && country<N && buildings[country].Count<3 &&
                    !Truth(site["done"]) && !Truth(site["abandoned"]))
                    buildings[country].Add(new JObject{["type"]=site["type"],["state"]=Sid((int)site["state"])});
            var list=new JArray();var wars=new JArray();var risk=new List<JObject>();
            var answers=new JArray();var intents=new JArray();var to=new JObject();var proposals=new JObject();
            foreach(var x in d["wars"])
            {
                int a=(int)x["a"],b=(int)x["b"],g=(int)x["good"];
                if(a!=me && b!=me) continue;
                int other=a==me?b:a;
                wars.Add(new JObject{["with"]=Id(other),["good"]=g>=0?tables["goods"][g]["id"]:null,
                    ["since"]=x["since"],["rounds"]=x["rounds"],["rel"]=D("rel",me*N+other)});
            }
            for(int b=0;b<N;b++)
            {
                intents.Add(Intent(b,works[b],buildings[b]));answers.Add(b==me?null:Answer(b,me));
                if(b==me) continue;
                int i=me*N+b,level=(int)D("agree",i),ally=(int)D("ally",i);
                string id=Id(b);
                if(level!=0 || ally!=0) list.Add(new JObject{["nation"]=id,["kind"]=level==1?"treaty":level==2?"pact":null,
                    ["cut"]=level==1?1-.7:level==2?1-.4:level==3?1:0,["ally"]=ally==2?"alliance":ally==1?"guarantee":null,
                    ["rel"]=D("rel",i)});
                bool on=D("embassy",i)==1;
                to[id]=new JObject{["on"]=on,["goodwill"]=GoodwillOf(w,me,b),["stalled"]=on && D("embassyStall",i)==1,
                    ["blocked"]=on?null:EmbassyError(me,b)};
                var codes=new JObject();
                foreach(var p in Thresholds.Properties()) codes[p.Name]=ProposalError(me,b,p.Name);
                proposals[id]=codes;
                var row=tables["nations"][b];
                if(wars.Any(x=>(string)x["with"]==id) || (string)row["capital"]==null && (string)row["archetype"]==null) continue;
                double imports=0,all=0,best=0; int good=-1;
                for(int g=0;g<G;g++)
                {
                    double v=Book(me,b,g); imports+=v;
                    if(v>best){best=v;good=g;}
                    for(int m=0;m<N;m++) if(m!=b) all+=Book(m,b,g);
                }
                if(all>0 && imports/all>.10) risk.Add(new JObject{["nation"]=id,["share"]=imports/all,
                    ["good"]=good>=0?tables["goods"][good]["id"]:null});
            }
            int leader=0,h=(int)d["hegemon"];
            double total=0,second=0;
            for(int n=0;n<N;n++){total+=GdpGold(w,n);if(GdpGold(w,n)>GdpGold(w,leader))leader=n;}
            for(int n=0;n<N;n++) if(n!=leader) second=Math.Max(second,GdpGold(w,n));
            var hegemon=new JObject{["nation"]=h>=0?Id(h):null,["leader"]=Id(leader),["share"]=total>0?GdpGold(w,leader)/total:0,
                ["ratio"]=second>0?(double?)(GdpGold(w,leader)/second):null,["next"]=1.5,["shareLine"]=.2,["bonus"]=10};
            return new JObject{["list"]=list,["wars"]=wars,["risk"]=new JArray(risk.OrderByDescending(x=>(double)x["share"]).Take(6)),
                ["warShare"]=.1,["hegemon"]=hegemon,["blocs"]=d["blocs"] is JArray?NativeBlocs.View(w,me):null,
                ["answers"]=answers,["thresh"]=Thresholds,["intents"]=intents,["proposals"]=proposals,
                ["embassy"]=new JObject{["cost"]=EmbassyCost(w,me),["gain"]=.21,["max"]=50,["end"]=50,["to"]=to}};
        }

        JObject ClaimView(int me)
        {
            double power=Power(me,false);
            var pending=new JArray((d["claims"] as JArray??new JArray()).Where(x=>(int)x["claimant"]==me).Select(x=>Sid((int)x["state"])));
            int left=Math.Max(0,52-week+(int)Read(d["claimWeek"],me,-100000));
            var states=new JArray();
            for(int s=0;s<S;s++)
            {
                int h=Owner(s);
                if(h==me || !Neighbours(s).Contains(me)) continue;
                double hp=Power(h,true);
                string code=CanMove(s,me)?pending.Count>0?"pending":left>0?"cooldown":null:
                    Enumerable.Range(0,S).Count(x=>Owner(x)==h)<=1?"last_state":"capital";
                states.Add(new JObject{["state"]=Sid(s),["name"]=(string)tables["states"][s]["name"]??Sid(s),["holder"]=Id(h),
                    ["holderPower"]=hp,["ratio"]=hp>0?(double?)(power/hp):null,["code"]=code});
            }
            return new JObject{["power"]=power,["bar"]=2,["rel"]=-25,["coolLeft"]=left,["pending"]=pending,["states"]=states};
        }

        JObject[] Debts(int me)
        {
            double Par(int n){double p=Read(nations["par"],n);return p==0?1:p;}
            var totals=new (double bh,double bo,double lh,double lo)[N];
            foreach(var b in state["credit"]?["bonds"] as JArray??new JArray())
            {
                if((string)b["holderType"]!="bank" || (double)b["face"]<=0) continue;
                int i=(int)b["issuer"],h=(int)b["holder"];
                if(i>=0 && i<N && h==me) totals[i].bh+=(double)b["face"]*Par(i)/Par(me);
                if(i==me && h>=0 && h<N) totals[h].bo+=(double)b["face"]*Par(me)/Par(me);
            }
            foreach(var l in state["credit"]?["loans"] as JArray??new JArray())
            {
                if(!Truth(l["foreign"]) || (double)l["principal"]<=0) continue;
                int i=(int)l["cur"],h=(int)l["bank"];
                if(i>=0 && i<N && h==me) totals[i].lh+=(double)l["principal"]*Par(i)/Par(me);
                if(i==me && h>=0 && h<N) totals[h].lo+=(double)l["principal"]*Par(me)/Par(me);
            }
            var rows=new JObject[N];
            for(int n=0;n<N;n++)
            {
                var (bh,bo,lh,lo)=totals[n];
                rows[n]=new JObject{["bondsHeld"]=bh,["bondsOwed"]=bo,["loansHeld"]=lh,["loansOwed"]=lo,
                    ["theyOwe"]=bh+lh,["weOwe"]=bo+lo};
            }
            return rows;
        }
    }
}
