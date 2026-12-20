using System;
using System.Linq;
using System.Globalization;
using Newtonsoft.Json.Linq;
using static Ledger.Simulation.NativeDiplomacy;

namespace Ledger.Simulation
{
    public static partial class NativeBlocs
    {
        static JObject RoundParts(JObject parts) => new JObject(parts.Properties().Select(p=>new JProperty(p.Name,Hundredth(Scalar.Real(p.Value)))));
        static JObject League(NativeWorld w,JObject b)
        {
            int leader=Scalar.Integer(b["leader"]);
            var members=b["members"].Values<int>().ToArray();
            var parts=new JObject();
            double target=Cohesion(w,b,-1,parts);
            var tiers=w.Data["politicsConstants"]["BLOC"]["COHESION_LEVELS"];
            var tier=tiers.Last(x=>Scalar.Real(x[0])<=Scalar.Real(b["cohesion"]));
            double Output(JToken bloc)=>bloc["members"].Values<int>().Sum(n=>GdpGold(w,n));
            double output=Output(b);
            int rank=1+w.State["diplo"]["blocs"].Count(other=>other!=b&&other["members"].Count()>=2&&Output(other)>output);
            var ranks=members.Where(n=>n!=leader).Select(n=>RankOf(w,n)).ToArray();
            int great=ranks.Count(x=>x==7),major=ranks.Count(x=>x==6),minor=ranks.Count(x=>x==4);
            int raw=Math.Max(1,6-rank)+10*great+5*major+2*minor;
            double mult=1+Scalar.Real(tier[2]);
            var joined=new JObject();
            foreach(var p in ((JObject)b["joined"]).Properties().OrderBy(p=>int.Parse(p.Name))) joined[Id(w,int.Parse(p.Name))]=p.Value;
            return new JObject{["leader"]=Id(w,leader),["members"]=new JArray(members.Select(n=>Id(w,n))),["active"]=members.Length>=2,
                ["cohesion"]=Hundredth(Scalar.Real(b["cohesion"])),["target"]=Hundredth(target),["targetParts"]=parts,
                ["level"]=tier[0],["levelLeverage"]=tier[1],["levelMandate"]=tier[2],["mandates"]=b["mandates"],
                ["progress"]=Hundredth(Scalar.Real(b["mandateProgress"])),["need"]=2000,["maxMandates"]=3,
                ["rate"]=new JObject{["weekly"]=members.Length>=2?Hundredth(raw*mult):0,["raw"]=raw,["mult"]=Hundredth(mult),
                    ["rank"]=rank,["great"]=great,["major"]=major,["minor"]=minor},
                ["principles"]=b["principles"]??new JObject(),["free"]=b["free"]??0,["principleWeek"]=b["principleWeek"],
                ["rank"]=rank,["gdp"]=Hundredth(output),["formed"]=b["formed"],["joined"]=joined};
        }
        static string RankName(int value)=>value switch{7=>"Great Power",6=>"Major Power",4=>"Minor Power",2=>"Insignificant Power",_=>"Unorganised"};
        static JObject Ranks(NativeWorld w,int me)
        {
            var result=new JObject();
            var nations=Enumerable.Range(0,Size(w)).Where(n=>Organized(w,n)).ToArray();
            double Prestige(int n)=>3*GdpGold(w,n)/1e6;
            double avg=nations.Length>0?nations.Average(Prestige):0,top=nations.Length>0?nations.Max(Prestige):0;
            string F(double value)=>Hundredth(value).ToString("F2",CultureInfo.InvariantCulture);
            string Name(int i)=>Scalar.Text(w.Data["nations"]["rows"][i]["name"])??Id(w,i);
            foreach(int n in nations)
            {
                int rank=RankOf(w,n);
                double p=Prestige(n);
                var lines=new JArray($"Prestige {F(p)}: 3 per million of yearly GDP in gold (Victoria 3; no army, navy or monuments here)",
                    $"{F(avg>0?p/avg:0)} x the average of the nations, {F(top>0?p/top:0)} x the highest");
                foreach(var (r,a,b) in new[]{(7,5d,.75),(6,2.5,.5),(4,.6,.15)})
                {
                    bool met=avg>0&&p>=a*avg||top>0&&p>=b*top;
                    lines.Add(FormattableString.Invariant($"{(met?"✓":"✗")} {RankName(r)}: {a} x the average or {b} x the highest"));
                }
                int low=w.State["diplo"]["rankLow"] is JObject mark?At(w,mark,n):-1;
                if(low>=0) lines.Add($"Under 90% of the {RankName(rank)} bar since week {low}: the rank is lost after 26 weeks");
                string invest=null;
                if(me!=n&&Fx(w,me,"investLower")>0&&SameBloc(w,me,n)&&RankOf(w,me)>rank)
                    invest=$"Trade League principle Foreign investment: {Name(me)} ({RankName(RankOf(w,me))}) invests in {Name(n)} ({RankName(rank)}), a lower rank";
                result[Id(w,n)]=new JObject{["name"]=RankName(rank),["lines"]=lines,["invest"]=invest};
            }
            return result;
        }

        static JObject Offer(NativeWorld w,int l,int n)
        {
            JToken LawName(int s)=>w.Data["laws"]["rows"].First(r=>Scalar.Text(r["group"])=="education"&&Scalar.Integer(r["order"])==s+1);
            int step=Law(w,l,9);
            var law=LawName(step);
            var lines=new JArray();
            if(Effect(Led(w,l),"imposeEdu")>0) lines.Add("Trade League principle: Advanced research yes");
            return new JObject{["reason"]=NativeImposition.Check(w,l,n),["law"]=law["id"],["lawName"]=law["name"]??law["id"],
                ["cur"]=LawName(Law(w,n,9))["name"],["chance"]=Hundredth(NativeImposition.Chance(w,n,9,step)),
                ["aiMin"]=.2,["cooldown"]=52,["principle"]=lines};
        }

        public static JObject View(NativeWorld w,int me)
        {
            var tables=NativeData.Tables(w.Data);
            var mine=Member(w,me);
            var led=Led(w,me);
            var map=new JObject();
            var leverage=new JObject();
            var invite=new JObject();
            var ask=new JObject();
            var impose=new JObject();
            var d=w.State["diplo"];
            var values=w.Column<double>(d["leverage"]);
            for(int n=0;n<Size(w);n++)
            {
                if(!Organized(w,n)) continue;
                string id=Id(w,n);
                var b=Member(w,n);
                map[id]=b==null?null:Id(w,Scalar.Integer(b["leader"]));
                if(n==me) continue;
                if(led!=null)
                {
                    var detail=new JObject{["value"]=Hundredth(values[me*Size(w)+n]),["advantage"]=Hundredth(Advantage(w,me,n))};
                    Resistance(w,n,me,detail);
                    leverage[id]=detail;
                    var score=Invite(w,me,n);
                    invite[id]=new JObject{["reason"]=Check(w,"inviteToBloc",me,n,new JObject{["target"]=id},tables),
                        ["score"]=Hundredth(Scalar.Real(score["score"])),["parts"]=RoundParts((JObject)score["parts"]),["accept"]=10};
                    if(led["members"].Values<int>().Contains(n)) impose[id]=Offer(w,me,n);
                }
                if(Led(w,n)!=null)
                {
                    var parts=new JObject();
                    double score=Ask(w,n,me,parts);
                    ask[id]=new JObject{["reason"]=Check(w,"askToJoin",me,n,new JObject{["leader"]=id},tables),
                        ["score"]=Hundredth(score),["parts"]=RoundParts(parts),["advantage"]=Hundredth(Advantage(w,n,me)),
                        ["leverage"]=Hundredth(values[n*Size(w)+me]),["mine"]=Hundredth(Scalar.Real(Invite(w,n,me)["score"])),["accept"]=10};
                }
            }
            JObject leave=null;
            if(mine!=null) leave=new JObject{["reason"]=Check(w,"leaveBloc",me,-1,new JObject(),tables),
                ["advantage"]=led!=null?(double?)null:Hundredth(Advantage(w,Scalar.Integer(mine["leader"]),me)),["limit"]=30,["weeks"]=26,
                ["joined"]=mine["joined"][me.ToString()]};
            return new JObject{["principles"]=PrinciplesView(w,me,led,tables),["me"]=new JObject{["bloc"]=mine==null?null:League(w,mine),
                ["leads"]=led!=null,["form"]=mine!=null?null:Check(w,"formBloc",me,-1,new JObject(),tables),
                ["major"]=RankOf(w,me)>=6,["leave"]=leave,["cooldown"]=104,["inviteAt"]=200},
                ["list"]=new JArray(d["blocs"].OfType<JObject>().Select(x=>League(w,x))),["of"]=map,["ranks"]=Ranks(w,me),
                ["leverage"]=leverage,["invite"]=invite,["ask"]=ask,["impose"]=impose,["imposed"]=DemandView(w,me)};
        }
    }
}
