#if !UNITY_5_3_OR_NEWER
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        bool WhyFed(int s,JToken fed,JObject trail)
        {
            if(s<0 || !(w["markets"] is JObject))return false;
            string id=(string)Row("states",s)["id"];
            var h=w["households"];
            int np=(int)t["labourParams"]["nP"];
            double heads=0,food=0;
            for(int i=s*np;i<(s+1)*np;i++)
            {
                double x=Get(h,"heads",i);
                if(x>0){heads+=x;food+=x*Get(h,"foodFill",i);}
            }
            WhyLinks(trail).Add(WhyLink(WhyWeek,"basket","fed share in "+id,(double?)fed??(heads>0?food/heads:1),"pct","explain:fed:"+id));
            int g=DearestStaple(s);
            if(g<0)return false;
            WalkPrice(s,g,trail);return true;
        }

        bool WhyUnrest(int n,JObject trail,int best=-1)
        {
            var p=w["politics"] as JObject;
            if((n<0 && best<0) || p?["unrest"]==null)return false;
            var links=WhyLinks(trail);
            if(best<0)
            {
                string nation=(string)Row("nations",n)["id"];
                int np=(int)t["labourParams"]["nP"],ages=((int?)w["pop"]?["nP"]??np)*3;
                double total=0,sum=0,largest=-1;
                for(int s=0;s<(int)w["dims"]["nStates"];s++)
                {
                    if(Get(w["states"],"nation",s)!=n)continue;
                    double h=0,pop=0,u=Get(p,"unrest",s);
                    for(int i=s*np;i<(s+1)*np;i++)
                    {
                        double fixedHeads=Get(p["fix"],"heads",i,double.NaN);
                        h+=double.IsNaN(fixedHeads)?Get(w["households"],"heads",i):fixedHeads;
                    }
                    for(int i=s*ages;i<(s+1)*ages;i++)pop+=Get(w["pop"],"n",i);
                    sum+=u*h;total+=h;
                    if(u*pop>largest){largest=u*pop;best=s;}
                }
                links.Add(WhyLink(WhyWeek,"unrest","turmoil in "+nation,total>0?sum/total:0,"qty","explain:unrest:"+nation));
            }
            trail["stop"]="start";
            if(best<0)return true;
            string state=(string)Row("states",best)["id"],reference="explain:unrest:"+state;
            links.Add(WhyLink(WhyWeek,"unrest","turmoil in "+state,Get(p,"unrest",best),"qty",reference));
            var causes=new[]{(0,"coin","Living standard fell"),(1,"basket","Living standard below what people expect"),
                (2,"grain","Hunger"),(3,"worker","People who lost their jobs"),(4,"scroll","Events"),
                (7,"crown","Low legitimacy"),(8,"ig","Political movements"),(9,"worker","Living standard fell after moving")}
                .Select(x=>(index:x.Item1,icon:x.Item2,label:x.Item3,size:Get(p,"gainR",best*11+x.Item1)))
                .Where(x=>x.size>0).OrderByDescending(x=>x.size).ToArray();
            if(causes.Length==0)return true;
            double amount=causes.Sum(x=>x.size);
            foreach(var x in causes)
                if(x.index==causes[0].index || x.size/amount>=.2)
                    (x.index==causes[0].index?links:WhyAlso(trail)).Add(WhyLink(WhyWeek,x.icon,x.label,x.size,"qty",reference));
            switch(causes[0].index)
            {
                case 2:
                    int g=DearestStaple(best);
                    if(g>=0 && links.Count<5)WalkPrice(best,g,trail);
                    break;
                case 3:
                    if(links.Count>=5)break;
                    links.Add(WhyLink(WhyWeek,"worker","unemployed in "+state,At(w["households"]?["jobless"],best),"heads","explain:jobless:"+state));
                    trail["acts"]=new JArray(WorksLever(best));break;
                case 0:case 1:trail["acts"]=new JArray(LawsLever(best,"Open Laws (what people earn)"));break;
            }
            return true;
        }

        IEnumerable<JObject> WhyReasons(string kind,int weeks) =>
            (Journal?.Reasons(new[]{kind},WhyWeek-weeks,200)??new JArray()).OfType<JObject>();
        static bool WhyNation(JObject rec,int n,string id)
        {
            var key=(rec["actor"] as JObject)?["id"];
            return key?.Type==JTokenType.Integer?(int)key==n:(string)key==id;
        }
        void WhyConf(int n,JObject trail)
        {
            var banks=w["banks"];var links=WhyLinks(trail);
            string id=(string)Row("nations",n)["id"];
            links.Add(WhyLink(WhyWeek,"gauge","Confidence in "+id,At(banks["conf"],n),"qty","explain:conf:"+id));
            var top=WhyReasons("bank",13).FirstOrDefault(r=>WhyNation(r,n,id) &&
                (string)r["act"] is "panic" or "phase" or "contagion" or "fail");
            if(top!=null)
            {
                string act=(string)top["act"];
                links.Add(WhyRec(top,act=="contagion"?"broken-bank":"bank","Banks: "+act));
                double Magnitude(JToken b)=>Math.Abs((double?)b["value"]??0);
                var parts=(top["because"] as JArray??new JArray()).OrderByDescending(Magnitude).ToArray();
                double sum=parts.Sum(Magnitude);
                foreach(var b in parts.Skip(1))
                    if(sum>0 && Magnitude(b)/sum>=.2)
                        WhyAlso(trail).Add(WhyLink((int)top["week"],"info",(string)b["factor"],b["value"],"qty",null));
            }
            var bad=WhyReasons("default",52).Where(r=>WhyNation(r,n,id) && (string)r["act"]=="bankrupt")
                .OrderByDescending(r=>(double?)r["amount"]??0).FirstOrDefault();
            if(bad==null && top==null && banks["profitRing"]!=null)
            {
                double old=0,recent=0;
                for(int i=0;i<36;i++)
                {
                    double value=Get(banks,"profitRing",36*n+i);
                    if(i<33)old+=value;else recent+=value;
                }
                double expected=old/33*3;
                double loans=Get(banks,"loans",n)+Get(banks,"foreign",n)+Get(banks,"bondsHeld",n)+Get(banks,"foreignBonds",n);
                double capital=Math.Max(Get(banks,"capital",n),.08*loans);
                var parts=new[]{
                    ("coin","Bank profits against their trend in "+id,100*((recent-expected)/Math.Max(Math.Abs(expected),1)),"explain:health:"+id),
                    ("broken-bank","Bad loans of the last 12 months in "+id,-300*Get(banks,"loss12",n)/Math.Max(capital,1),"explain:health:"+id),
                    ("ig","Politics (approvals, turmoil) in "+id,Get(w["politics"],"confAdd",n),"explain:conf:"+id)}
                    .Where(x=>x.Item3<0 && !double.IsInfinity(x.Item3)).OrderBy(x=>x.Item3).ToArray();
                double sum=parts.Sum(x=>-x.Item3);
                for(int i=0;i<parts.Length;i++)
                {
                    var x=parts[i];
                    if(i==0 || -x.Item3/sum>=.2)
                        (i==0?links:WhyAlso(trail)).Add(WhyLink(WhyWeek,x.Item1,x.Item2,x.Item3,"qty",x.Item4));
                }
            }
            trail["stop"]=top==null?"start":"event";
            if(bad==null)return;
            string target=(string)(bad["target"] as JObject)?["id"];
            links.Add(WhyRec(bad,"broken-bank","Bankruptcy: "+(target??"?")));
            if(links.Count>=5){trail["stop"]="depth";return;}
            if(WhyBuilding(target) is JObject bld)WalkBuilding(bld,trail);else trail["stop"]="event";
        }
    }
}
#endif
