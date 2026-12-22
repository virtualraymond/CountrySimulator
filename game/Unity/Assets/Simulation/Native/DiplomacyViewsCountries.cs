using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeDiplomacy
    {
        (double target,JArray rows) Breakdown(int a,int b,byte[] borders,double homeShare)
        {
            int i=a*N+b,h=(int)d["hegemon"];
            double trade=Math.Min(20,50*(homeShare+Share(b,a))/2);
            double agree=new[]{0,10,15,25}[(int)D("agree",i)];
            double ally=Math.Max(D("ally",i),D("ally",b*N+a));
            double alliance=ally==2?30:ally==1?25:0;
            double war=d["wars"].Any(x=>Pair(x,a,b))?-20:0,embargo=Embargo(a,b)?-35:0;
            double goodwill=GoodwillOf(w,a,b),hegemon=h>=0 && a!=h && b!=h?10:0;
            double commission=d["commissions"].Any(c=>(int)c["until"]>week && Pair(c,a,b,"debtor","creditor"))?-20:0;
            bool Controls(int n,int other)=>Read(state["banks"]?["controls"],n)!=0 &&
                (state["credit"]?["bonds"] as JArray??new JArray()).Any(x=>(int)x["issuer"]==n &&
                    (string)x["holderType"]=="bank" && (int)x["holder"]==other && (double)x["face"]>0);
            double target=trade+agree+alliance+(borders[i]!=0?-10:0)+war+embargo+hegemon+goodwill;
            if(Controls(a,b)||Controls(b,a)) target-=10;
            target+=commission;
            double memory=0;
            foreach(var m in d["memory"])
            {
                int age=week-(int)m["start"];
                if(!Pair(m,a,b) || age>=(int)m["fade"]) continue;
                double v=(double)m["value"]*(1-age/(double)m["fade"]);
                target+=v;memory+=v;
            }
            target=Math.Max(-100,Math.Min(100,target));
            double sum=0;
            var rows=new JArray();
            void Line(string key,string label,string icon,double amount)
            {
                sum+=amount;
                if(amount!=0) rows.Add(new JObject{["key"]=key,["label"]=label,["icon"]=icon,["v"]=amount});
            }
            Line("trade","Trade between them (12 months)","trade",trade);
            Line("agree","Agreement","scroll",agree);
            Line("ally","Guarantee or alliance","shield",alliance);
            Line("war","Tariff war","barred-gate",war);
            Line("embargo","Embargo","barred-gate",embargo);
            Line("goodwill","Improve relations (embassies, kept)","diplomacy",goodwill);
            Line("hegemon","Both wary of the leading power","crown",hegemon);
            Line("commission","Debt commission","scroll",commission);
            Line("memory","Remembered (defaults, forgiveness, war rounds)","scroll",memory);
            Line("border","Shared border, capital controls and the ±100 limit","state",target-sum);
            return (target,rows);
        }
        static double RoundJs(double x)=>Math.Floor(x)+(x-Math.Floor(x)>=.5?1:0);
        static string Drift(double now,double target)
        {
            if(Math.Abs(target-now)<1) return "steady";
            double r=RoundJs(target*10)/10;
            string value=r==0?"±0":(r>0?"+":"−")+ProgressText.Num(Math.Abs(r),r==Math.Truncate(r)?0:1);
            return (target>now?"rising to ":"falling to ")+value;
        }
        internal JObject Panel(int me,Func<string,JArray> recent)
        {
            var ag=Agreements(me);var claims=ClaimView(me);var countries=new JArray();var groups=new JObject();
            string home=Id(me);
            var output=Enumerable.Range(0,N).Select(i=>Read(nations["outputYear"],i)).ToArray();
            double total=0;foreach(double v in output) total+=v;
            var borders=Borders(w);
            var debts=Debts(me);
            // Match Share's partner order while sharing the home denominator across rows.
            var mutual=new double[N];double homeTotal=0;
            for(int i=0;i<N;i++) if(i!=me)
            {
                mutual[i]=Mutual(me,i);
                homeTotal+=mutual[i];
            }
            var flows=new Dictionary<(int partner,bool sell),Dictionary<int,double>>();
            var routes=state["trade"]?["routes"];
            var native=routes?.Annotation<TradeRows>();
            var legacy=native==null?NativeWorld.RouteView(routes) as JArray:null;
            int count=native?.Count??legacy?.Count??0;
            for(int r=0;r<count;r++)
            {
                int s,t,g;double avg;
                if(native!=null)
                {
                    var route=native[r];
                    if(!string.IsNullOrEmpty(route.Blocked) || !(route.Avg>0)) continue;
                    s=route.Src;t=route.Dst;g=route.Good;avg=route.Avg.Value;
                }
                else
                {
                    var route=legacy[r];
                    if(Truth(route["blocked"]) || !((double?)route["avg"]>0)) continue;
                    s=(int)route["src"];t=(int)route["dst"];g=(int)route["good"];avg=(double)route["avg"];
                }
                if(s<0 || t<0) continue;
                int a=Owner(s),b=Owner(t);
                if(a==b || a!=me && b!=me) continue;
                bool sell=a==me;
                var key=(sell?b:a,sell);
                double value=avg*Read(state["markets"]["price"],(sell?s:t)*G+g);
                if(value<=0) continue;
                if(!flows.TryGetValue(key,out var bucket)) flows[key]=bucket=new Dictionary<int,double>();
                bucket.TryGetValue(g,out double prev);bucket[g]=prev+value;
            }
            JArray Top(int i,bool sell)
            {
                if(!flows.TryGetValue((i,sell),out var bucket)) return new JArray();
                return new JArray(bucket.OrderByDescending(k=>k.Value).Take(3).Select(k=>{
                    var good=tables["goods"][k.Key];
                    return new JObject{["gid"]=good["id"],["good"]=(string)good["name"]??(string)good["id"],["value"]=k.Value};
                }));
            }
            JArray Works(JToken works)=>new JArray(works.Select(site=>new JObject{
                ["type"]=ProgressText.Name(w,"building",site["type"]),["state"]=ProgressText.Name(w,"state",site["state"]),
                ["to"]=string.IsNullOrEmpty((string)site["to"])?null:ProgressText.Name(w,"state",site["to"])}));
            string Name(int i)=>(string)tables["nations"][i]["name"]??Id(i);
            for(int i=0;i<N;i++)
            {
                if(i==me || (bool?)tables["nations"][i]["playable"]==false) continue;
                string id=Id(i);var intent=ag["intents"][i];
                var (target,lines)=Breakdown(me,i,borders,homeTotal>0?mutual[i]/homeTotal:0);
                double rel=D("rel",me*N+i);
                int phase=(int)Read(state["banks"]?["phase"],i,-1);
                countries.Add(new JObject{["id"]=id,["actions"]=Actions(me,i,ag),["drift"]=Drift(rel,target),
                    ["building"]=Works(intent["building"]),["works"]=Works(intent["works"]),
                    ["share"]=total>0?(double?)(output[i]/total):null,
                    ["rank"]=total>0?(int?)(1+output.Count(v=>v>output[i])):null,
                    ["ties"]=new JArray(Enumerable.Range(0,N).Select(k=>D("rel",i*N+k))),
                    ["name"]=Name(i),["i"]=i,["debts"]=debts[i],["phase"]=phase>=0 && phase<Phases.Length?Phases[phase]:null,
                    ["phaseOrder"]=phase,["confidence"]=state["banks"]?["conf"] is JObject col?(double?)Read(col,i):null,
                    ["buy"]=Top(i,false),["sell"]=Top(i,true),["moves"]=recent(id),["relations"]=rel,["target"]=target,["lines"]=lines});
            }
            var embargoes=new JArray();
            int index=0;
            foreach(var o in state["trade"]?["overrides"] as JArray??new JArray())
            {
                if((string)o["kind"]=="embargo" && ((int?)o["until"]??week+1)>week &&
                    ((string)o["nation"]==home || (string)o["target"]==home))
                {
                    var copy=o.DeepClone();copy["index"]=index;embargoes.Add(copy);
                }
                index++;
            }
            foreach(var g in tables.Rows("interest_groups")) groups[(string)g["id"]]=(string)g["name"]??(string)g["id"];
            return new JObject{["groups"]=groups,["ag"]=ag,["claims"]=claims,["countries"]=countries,
                ["embargoes"]=embargoes,["home"]=new JObject{["i"]=me,["id"]=home,["name"]=Name(me),["moves"]=recent(home)},
                ["queued"]=new JArray(w.Inbox.Where(c=>(string)c["nation"]==home))};
        }
    }
}
