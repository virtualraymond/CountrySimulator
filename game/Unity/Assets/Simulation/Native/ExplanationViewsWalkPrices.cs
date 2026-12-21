#if !UNITY_5_3_OR_NEWER
using System;
using System.Collections.Generic;
using System.Linq;
using System.Globalization;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        sealed class WalkVisited : HashSet<(int,int)> { }
        sealed class WalkGroup
        {
            public double Potential,Made,Loss,WorstLoss=-1;
            public JObject Worst;
            public double Used => Potential>0?Made/Potential:1;
        }

        WalkGroup WalkIndustry(int s,int g,bool buyers)
        {
            var recipes=Recipes.Shared(NativeData.Tables(t));
            var types=new Dictionary<string,WalkGroup>();
            var ordered=new List<WalkGroup>();
            foreach(JObject b in w["buildings"])
            {
                if((int)b["state"]!=s || WalkFlag(b["plot"]) || WalkFlag(b["closed"]) || !((double?)b["capacity"]>0)) continue;
                var r=recipes.ForBuilding(b);
                var flow=(buyers?r.Inputs:r.Outputs).FirstOrDefault(x=>!x.IsService && x.Index==g && x.PerCapacity>0);
                if(flow==null) continue;
                string type=(string)b["type"];
                if(!types.TryGetValue(type,out var group)) { group=types[type]=new WalkGroup();ordered.Add(group); }
                double cap=flow.PerCapacity*WalkOpen(b),thr=Throughput(b),loss=cap*(1-thr);
                group.Potential+=cap;
                group.Made+=cap*thr;
                group.Loss+=loss;
                if(loss>group.WorstLoss) { group.WorstLoss=loss;group.Worst=b; }
            }
            return ordered.OrderByDescending(x=>buyers?x.Potential:x.Loss).FirstOrDefault();
        }

        void WalkPrice(int s,int g,JObject trail)
        {
            if(s<0 || g<0 || !(w["markets"] is JObject m))
            {
                StepLink(trail,"coin","price",null,"word",null);
                trail["stop"]="start";
                return;
            }
            if(WhyLinks(trail).Count>=5) { trail["stop"]="depth";return; }
            var seen=trail.Annotation<WalkVisited>();
            if(seen==null) trail.AddAnnotation(seen=new WalkVisited());
            if(!seen.Add((s,g))) { trail["stop"]="start";return; }
            int i=WalkCell(s,g);
            string sid=WalkState(s),gid=WalkGood(g),reference=$"explain:price:{sid}:{gid}";
            double price=Get(m,"price",i),basis=WalkBase(s,g),ratio=basis>0?price/basis:1;
            bool dear=ratio>1.15,cheap=ratio<.9,empty=Get(m,"band",i)>0;
            string extra=dear || cheap?$": {WalkPct(Math.Abs(ratio-1))} {(dear?"above":"below")} normal":"";
            StepLink(trail,"g-"+gid,$"{gid} price in {sid}{extra}",price,"money",reference);
            trail["acts"]=new JArray();
            if(empty && !StepLink(trail,"warning",$"Shelves empty: {WalkPct(Get(m,"fill",i))} of orders filled",At(m["fill"],i),"pct",$"explain:ration:{sid}:{gid}")) return;
            if(!dear && !cheap && !empty) { WalkNear(s,g,trail);return; }
            trail["acts"]=WalkActions(s,g,cheap && !empty);
            WalkChanges(i,trail);
            double supply=Get(m,"supply",i),demand=Get(m,"demand",i);
            if(cheap && !empty)
            {
                string word=supply>demand*1.02?"More reaches the shelves than is bought":"Stock on the shelves is above normal";
                if(!StepLink(trail,"supply",$"{word}: supply {WalkNumber(supply)}, demand {WalkNumber(demand)} a week",supply-demand,"qty",reference)) return;
                var main=WalkIndustry(s,g,true);
                if(main?.Used<.9)
                    RunLink(main.Worst,trail,$"{WalkName(main.Worst)}, the main buyer, runs at {WalkPct(Throughput(main.Worst))}");
                else trail["stop"]="start";
                return;
            }
            var into=LiveRoute(g,r=>(int)r["dst"]==s);
            var outgoing=LiveRoute(g,r=>(int)r["src"]==s);
            if(into!=null && outgoing!=null && (double)into["flow"]<(double)outgoing["flow"]) into=null;
            if(into!=null && WalkImports(s,g,trail,into,price,seen)) return;
            double leaving=0;
            JObject far=null;
            foreach(var r in WalkRoutes(s,g))
            {
                if((int)r["src"]!=s || (int)r["good"]!=g || !((double?)r["flow"]>0) || WalkFlag(r["blocked"]) ||
                    seen.Contains(((int)r["dst"],g))) continue;
                leaving+=(double)r["flow"];
                if(far==null || (double)r["flow"]>(double)far["flow"]) far=r;
            }
            var worst=WalkIndustry(s,g,false);
            if(far!=null && leaving>=.25*Math.Max(supply,leaving))
                StepLink(trail,"ship",$"{WalkNumber(leaving)} {gid} a week leaves {sid}, most for {EndLabel((int)far["dst"])}",leaving,"qty","explain:route:"+far["key"]);
            else if(worst==null)
                StepLink(trail,"g-"+gid,into!=null?$"{WalkNumber((double)into["flow"])} {gid} a week arrives from {EndLabel((int)into["src"])}; buyers want {WalkNumber(demand)}":
                    $"Nothing makes {gid} in {sid} and no route brings it",into?["flow"],into!=null?"qty":"word",reference);
            else if(worst.Used<.9) { RunLink(worst.Worst,trail);return; }
            else StepLink(trail,"gear-run",$"Makers here at full use: {WalkNumber(supply)} a week reaches the shelves, buyers want {WalkNumber(demand)}",
                demand-supply,"qty",reference);
            trail["stop"]="start";
        }

        bool WalkImports(int s,int g,JObject trail,JObject into,double price,WalkVisited seen)
        {
            int src=(int)into["src"];
            string from=EndLabel(src);
            bool DearSource() => src>=0 && WalkBase(src,g)>0 && Get(w["markets"],"price",WalkCell(src,g))/WalkBase(src,g)>1.15;
            string Ref(JToken r) => "explain:route:"+r["key"];
            if(price>0)
            {
                var parts=ImportParts(into,s);
                double Signed(JToken x) => x==null?0:(double)x["value"]*(double)x["sign"];
                JToken Find(string k) => parts.FirstOrDefault(x=>(string)x["key"]==k);
                double sum=0;
                foreach(var x in parts) sum+=Signed(x);
                var top=new[]{"source","freight","tariff","above"}.Select(k=>(key:k,v:k=="above"?price-sum:Signed(Find(k))))
                    .Where(x=>x.v>0).OrderByDescending(x=>x.v).FirstOrDefault();
                if(top.key!=null && top.key!="above")
                {
                    string share=WalkPct(top.v/price),link=(string)Find(top.key)?["link"];
                    string label=top.key=="source"?$"Comes from {from}: the source price is {share} of the price":
                        top.key=="freight"?$"Freight from {from} is {share} of the price":$"Tariff is {share} of the price";
                    bool added=StepLink(trail,top.key=="source"?"trade":top.key=="freight"?"wagon":"tax",label,top.v,"money",
                        top.key=="freight"?Ref(into):link==null?null:"explain:"+link);
                    if(top.key=="source" && !added) return true;
                    if(top.key=="source" && DearSource() && WhyLinks(trail).Count<5) WalkPrice(src,g,trail);
                    else trail["stop"]=top.key=="tariff"?"decision":"start";
                    return true;
                }
            }
            var routes=WalkRoutes(s,g).Where(r=>(int)r["dst"]==s && (int)r["good"]==g).ToList();
            double Fill(JObject r)
            {
                if(r["fill"] is JArray a) return a.Values<double>().DefaultIfEmpty(1).Min();
                if(r["fill"] is JObject marker) return world.Column(marker).Cast<object>().Select(Convert.ToDouble).DefaultIfEmpty(1).Min();
                return 1;
            }
            var full=routes.Where(r=>(double?)r["flow"]>0 && Fill(r)<.9).OrderBy(Fill).FirstOrDefault();
            var blocked=routes.FirstOrDefault(r=>WalkFlag(r["blocked"]));
            var ramp=routes.FirstOrDefault(r=>(double?)r["target"]>0 && (double?)r["flow"]<.8*(double)r["target"]);
            if(full!=null)
            {
                int end=(int)full["src"];
                StepLink(trail,"wagon",$"Freight is full on the way from {EndLabel(end)}: {WalkPct(Fill(full))} of the cargo gets through",Fill(full),"pct",Ref(full));
                var lever=WalkFreight(s,end);
                if(lever!=null && WalkMine(s)) ((JArray)trail["acts"]).Insert(0,lever);
            }
            else if(Get(w["trade"],"noCash",(int)Get(w["states"],"nation",s))!=0)
                StepLink(trail,"coin","Imports are cut for lack of trade cash",null,"word",Ref(into));
            else if(blocked!=null)
            {
                StepLink(trail,"barred-gate",$"The route from {EndLabel((int)blocked["src"])} is blocked",null,"word",Ref(blocked));
                trail["stop"]="decision";
                return true;
            }
            else if(ramp!=null)
            {
                double got=0,want=0;
                foreach(var r in routes) { double q=(double?)r["flow"]??0;got+=q;want+=Math.Max((double?)r["target"]??0,q); }
                StepLink(trail,"trade",$"Imports are still rising: {WalkNumber(got)} {WalkGood(g)} a week arrives, traders aim for {WalkNumber(want)}",got,"qty",Ref(ramp));
            }
            else if(src>=0 && !seen.Contains((src,g)) && WhyLinks(trail).Count<5 && (Get(w["markets"],"band",WalkCell(src,g))>0 || DearSource()))
            {
                if(StepLink(trail,"trade","Short at the source too: "+from,null,"word",Ref(into))) WalkPrice(src,g,trail);
                return true;
            }
            else return false;
            trail["stop"]="start";
            return true;
        }
    }
}
#endif
