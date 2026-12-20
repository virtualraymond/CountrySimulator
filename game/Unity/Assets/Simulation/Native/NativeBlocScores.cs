using System.Collections.Generic;
using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using static Ledger.Simulation.NativeDiplomacy;

namespace Ledger.Simulation
{
    public static partial class NativeBlocs
    {
        sealed class Decision
        {
            public byte[] Border;
            public double[] Population, Gdp;
            public int[] First, Winners;
            public double Total;
            public Dictionary<int,double> Resistance;
            public Dictionary<(int,int),double> Advantage;
            public Dictionary<int,int> Shortages;
        }
        static bool Organized(NativeWorld w,int n)
        {
            var row=w.Data["nations"]["rows"][n];
            return Scalar.OptionalFlag(row["playable"])!=false && Scalar.Text(row["id"])!="unclaimed";
        }
        static int Week(NativeWorld w)=>Scalar.Integer(w.State["week"]);
        static string Id(NativeWorld w,int n)=>Scalar.Text(w.Data["nations"]["rows"][n]["id"]);
        static JObject Actor(NativeWorld w,int n)=>n<0?null:new JObject{["type"]="nation",["id"]=Id(w,n)};
        static double Resistance(NativeWorld w,int t,int leader=-1,JObject details=null,Decision batch=null)
        {
            var d=w.State["diplo"];
            int count=Size(w);
            double sum=0,pop=0;
            var border=batch==null?Borders(w):batch.Border??=Borders(w);
            foreach(JObject b in d["blocs"])
            {
                int l=Scalar.Integer(b["leader"]);
                if(t==l || !Organized(w,l)) continue;
                double c=Scalar.Real(b["cohesion"]),mult=c>=80?1.2:c>=60?1.1:c>=40?1:c>=20?.8:.5;
                int i=t*count+l;
                double depValue=Dependency(w)[i],dep=200*depValue*(1+DepMult(b));
                int member=b["members"].Values<int>().Contains(t)?300:0,edge=border[i]!=0?150:0,agreement=At(w,d["agree"],i)>=1?300:0;
                double total=(100+member+dep+edge+agreement)*mult;
                sum+=total;
                if(details!=null&&leader==l)
                {
                    var lines=new JArray();
                    if(DepMult(b)>0) lines.Add("Trade League principle: Foreign investment +50%");
                    details["gen"]=new JObject{["base"]=100,["member"]=member,["dep"]=Hundredth(dep),["depValue"]=Hundredth(depValue),
                        ["depLines"]=lines,["border"]=edge,["agreement"]=agreement,["mult"]=Hundredth(mult),["total"]=Hundredth(total)};
                    details["target"]=total;
                }
            }
            if(batch?.Population==null)
            {
                var people=w.Column<double>(w.State["households"]["pop"]);
                if(batch!=null) batch.Population=new double[count];
                for(int i=0;i<people.Length;i++)
                {
                    int owner=At(w,w.State["states"]["nation"],i);
                    if(batch==null) { if(owner==t) pop+=people[i]; }
                    else if(owner>=0&&owner<count) batch.Population[owner]+=people[i];
                }
            }
            if(batch!=null) pop=batch.Population[t];
            double res=(25+25*Math.Min(100,pop*1000/1e6))*Math.Max(0,1+ResistanceLaws(w,t));
            if(details!=null)
            {
                details["target"]=Hundredth(1000*(Scalar.OptionalReal(details["target"])??0)/(res+sum));
                details["resistance"]=Hundredth(res);
                details["own"]=Hundredth(1000*res/(res+sum));
            }
            return 1000*res/(res+sum);
        }
        static double Advantage(NativeWorld w,int l,int t,Decision batch=null)
        {
            var d=w.State["diplo"];
            var leverage=w.Column<double>(d["leverage"]);
            if(batch!=null)
            {
                batch.Advantage??=new Dictionary<(int,int),double>();
                if(batch.Advantage.TryGetValue((l,t),out double cached))return cached;
                batch.Resistance??=new Dictionary<int,double>();
            }
            double top;
            if(batch==null) top=Resistance(w,t);
            else if(!batch.Resistance.TryGetValue(t,out top))
                batch.Resistance[t]=top=Resistance(w,t,batch:batch);
            foreach(int rival in d["blocs"].Select(b=>Scalar.Integer(b["leader"])))
                if(rival!=l) top=Math.Max(top,leverage[rival*Size(w)+t]);
            double value=leverage[l*Size(w)+t]-top;
            if(batch!=null) batch.Advantage[(l,t)]=value;
            return value;
        }
        static double Cohesion(NativeWorld w,JObject bloc,int extra=-1,JObject parts=null,Decision batch=null)
        {
            int l=Scalar.Integer(bloc["leader"]),count=Size(w),goods=Scalar.Integer(w.State["dims"]["nGoods"]);
            var members=bloc["members"].Values<int>().ToList();
            if(extra>=0&&!members.Contains(extra)) members.Add(extra);
            string capital=Scalar.Text(w.Data["nations"]["rows"][l]["capital"]);
            int cap=capital==null?-1:Scalar.OptionalInteger(w.Data["states"]["index"][capital])??-1;
            batch??=new Decision();
            if(batch.Winners==null)
            {
                batch.Shortages=new Dictionary<int,int>();
                batch.First=Enumerable.Repeat(-1,count).ToArray();
                batch.Winners=new int[goods];
                var made=new double[count*goods];
                var output=w.Column<double>(w.State["flows"]["made"]);
                for(int s=0;s<Scalar.Integer(w.State["dims"]["nStates"]);s++)
                {
                    int n=At(w,w.State["states"]["nation"],s);
                    if(n>=0&&batch.First[n]<0) batch.First[n]=s;
                    if(n>=0) for(int g=0;g<goods;g++) made[n*goods+g]+=output[s*goods+g];
                }
                for(int g=0;g<goods;g++)
                {
                    double best=0;
                    int leader=-1;
                    for(int n=0;n<count;n++) if(Organized(w,n)&&made[n*goods+g]>best)
                    { best=made[n*goods+g]; leader=n; }
                    batch.Winners[g]=leader;
                }
                batch.Gdp=Enumerable.Range(0,count).Select(n=>GdpGold(w,n)).ToArray();
                batch.Total=Enumerable.Range(0,count).Where(n=>Organized(w,n)).Sum(n=>batch.Gdp[n]);
            }
            if(cap<0) cap=batch.First[l];
            if(!batch.Shortages.TryGetValue(l,out int shortage))
            {
                if(cap>=0) for(int g=0;g<goods;g++)
                    if(At(w,w.State["markets"]["band"],cap*goods+g)==1) shortage++;
                batch.Shortages[l]=shortage;
            }
            int top=batch.Winners.Count(members.Contains);
            double share=batch.Total>0?members.Sum(n=>batch.Gdp[n])/batch.Total:0;
            var others=members.Where(n=>n!=l);
            var rel=w.Column(w.State["diplo"]["rel"]);
            double worst=others.Select(n=>NativeWorld.NumberAt(rel, n*count+l)).Append(0).Min();
            var dep=Dependency(w);
            double dependence=others.Select(n=>dep[n*count+l]).DefaultIfEmpty(3.5).Min();
            if(parts!=null)
            {
                parts["base"]=15;
                parts["short"]=-5*shortage;
                parts["top"]=3*top;
                parts["gdp"]=Hundredth(50*share);
                parts["relations"]=Hundredth(worst);
                parts["dependence"]=Hundredth(50*(dependence-3.5)/5);
                parts["members"]=-members.Count;
                parts["nShort"]=shortage;
                parts["nTop"]=top;
                parts["share"]=Hundredth(share);
                parts["worstRel"]=Hundredth(worst);
                parts["worstDep"]=Hundredth(dependence);
            }
            return Math.Min(100,Math.Max(0,15-5*shortage+3*top+50*share+worst+50*(dependence-3.5)/5-members.Count));
        }
        static JObject Invite(NativeWorld w,int l,int t,Decision batch=null)
        {
            var mine=Member(w,t);
            bool member=Scalar.OptionalInteger(mine?["leader"])==l;
            double adv=Advantage(w,l,t,batch)+(member?200:0);
            double leverage=Math.Min(200,Math.Max(member?-200:0,.5*adv));
            double ownC=Scalar.OptionalReal(mine?["cohesion"])??50,c=Scalar.Real(Led(w,l)["cohesion"]);
            double own=mine==null?0:-(ownC-50)*(ownC<20?2:ownC<40?1.5:1);
            double term=(c-50)*(c<20?4:c<40?2:1)*(member?2:1);
            return new JObject{["score"]=-100+leverage+own+term,["adv"]=adv-(member?200:0),
                ["parts"]=new JObject{["base"]=-100,["leverage"]=leverage,["own"]=own,["bloc"]=term}};
        }
        static double Ask(NativeWorld w,int l,int t,JObject parts=null,Decision batch=null)
        {
            var bloc=Led(w,l);
            double c=Scalar.Real(bloc["cohesion"]);
            double loss=Math.Min(0,(Cohesion(w,bloc,t,batch:batch)-c)*2*(c<=20?5:c<=40?2:1));
            double min=Math.Max(30000,Math.Min(batch?.Gdp[l]??GdpGold(w,l),batch?.Gdp[t]??GdpGold(w,t)));
            int count=Size(w),goods=Scalar.Integer(w.State["dims"]["nGoods"]);
            double trade=0;
            if(w.State["trade"]?["book"]?["year"] is JObject y)
            {
                var values=w.Column<double>(y);
                for(int g=0;g<goods;g++) trade+=values[(l*count+t)*goods+g]+values[(t*count+l)*goods+g];
            }
            double rel=NativeWorld.NumberAt(w.Column(w.State["diplo"]["rel"]), l*count+t);
            double dep=Dependency(w)[t*count+l];
            double leverage=Math.Max(0,Math.Min(200,.5*Advantage(w,l,t,batch))),commerce=Math.Min(50,50000*(trade/52)/min);
            double relations=rel>=80?100:rel>=50?50:0,dependence=dep>1?Math.Min(50,25*(dep-1)):Math.Max(-50,50*(dep-1));
            if(parts!=null)
            {
                parts["base"]=-100;
                parts["leverage"]=leverage;
                parts["cohesion"]=loss;
                parts["trade"]=commerce;
                parts["relations"]=relations;
                parts["dependence"]=dependence;
            }
            return -100+leverage+loss+commerce+relations+dependence;
        }
    }
}
