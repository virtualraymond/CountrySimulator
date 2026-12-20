# ExplanationViewsWalkPrices.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ExplanationViewsWalkPrices.cs`
- JavaScript reference: `worker/why-walks.js`
- Model: claude-opus-5-5 (high effort); 20181 tokens in, 17575 out, about $0.43
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

1. **WalkIndustry building loop** (allocations, hot path). This loop runs over every building, up to twice per `WalkPrice` step and recursively up to 5 steps deep.
   - The per-building `FirstOrDefault(lambda)` (a delegate plus an enumerator each time) is replaced by a plain `foreach` with an early `break`.
   - When `buildings` is a `JArray`, it is walked by index, so the JToken enumerator is not used.
   - Estimated ~1.5–3× on this function (unmeasured).

2. **WalkImports `Fill` caching** (repeated work). Before, `Fill(r)` ran once in the `Where`, again for each key in `OrderBy(Fill)`, and twice more for `full`.
   - Each call can go through `world.Column(marker)` plus a LINQ `Min`.
   - Now it runs once per route with flow, and the minimum is found in the same pass.
   - Estimated 2–4× on the freight path (unmeasured).

3. **WalkImports cost parts** (algorithmic and allocations). Before: one sum pass, three `FirstOrDefault` scans, a 4-element LINQ `Select/Where/OrderByDescending` pipeline, and a fifth `Find`.
   - Now: one sum pass, plus one key pass that stops as soon as all three keys are found.
   - The top part is picked with a stable max scan.
   - The `Find(top.key)` result is reused.
   - Removing the lambdas also removes the closure display-class allocation for the whole method.
   - Estimated ~2–5× on this block (unmeasured).

4. **WalkImports route filters** (LINQ removal). `Where().ToList()` and the `FirstOrDefault(lambda)` calls for `blocked` and `ramp` become manual loops.
   - Each pass is still evaluated eagerly, in the same order as before.
   - `target` is converted once instead of twice.
   - Estimated ~1.3–2× on that block (unmeasured).

5. **WalkPrice leaving-route loop** (hot-path restructuring). Each route's flow is converted once, and the current `far` flow is cached, instead of up to 4 JToken lookup-and-convert operations per route. Estimated ~1.3× on that loop (unmeasured).

6. **WalkIndustry final pick** (allocations). `OrderByDescending().FirstOrDefault()` becomes a single scan using `double.CompareTo`.
   - It keeps the same stable first-maximum result, including the NaN ordering.
   - Small gain (unmeasured).

## 2. Risks

- **Change 2:** assumes `world.Column(marker)` is pure, i.e. it returns the same values on repeated calls with no side effects. The original called it several times per route.
- **Change 3:** assumes `ImportParts` returns a stable collection that gives the same tokens when enumerated more than once. The original already enumerated it 4–5 times; the new code enumerates it twice.
- **Not applied:** `WalkIndustry(s,g,false)` could be skipped when the "ship" branch is taken, which would save a full building scan. It was left eager because skipping it could hide exceptions from malformed building data, or skip side effects in `Recipes.Shared`.

## 3. Optimised file

```csharp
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

            void Visit(JObject b)
            {
                if((int)b["state"]!=s || WalkFlag(b["plot"]) || WalkFlag(b["closed"]) || !((double?)b["capacity"]>0)) return;
                var r=recipes.ForBuilding(b);
                double perCap=0;
                bool found=false;
                foreach(var x in buyers?r.Inputs:r.Outputs)
                {
                    if(!x.IsService && x.Index==g && x.PerCapacity>0) { perCap=x.PerCapacity;found=true;break; }
                }
                if(!found) return;
                string type=(string)b["type"];
                if(!types.TryGetValue(type,out var group)) { group=types[type]=new WalkGroup();ordered.Add(group); }
                double cap=perCap*WalkOpen(b),thr=Throughput(b),loss=cap*(1-thr);
                group.Potential+=cap;
                group.Made+=cap*thr;
                group.Loss+=loss;
                if(loss>group.WorstLoss) { group.WorstLoss=loss;group.Worst=b; }
            }

            var all=w["buildings"];
            if(all is JArray arr)
            {
                for(int k=0;k<arr.Count;k++) Visit((JObject)arr[k]);
            }
            else
            {
                foreach(JObject b in all) Visit(b);
            }

            // stable descending pick: first element with the greatest key under double.CompareTo (as OrderByDescending)
            WalkGroup best=null;
            double bestKey=0;
            for(int k=0;k<ordered.Count;k++)
            {
                var x=ordered[k];
                double key=buyers?x.Potential:x.Loss;
                if(best==null || key.CompareTo(bestKey)>0) { best=x;bestKey=key; }
            }
            return best;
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
            double leaving=0,farFlow=0;
            JObject far=null;
            foreach(var r in WalkRoutes(s,g))
            {
                if((int)r["src"]!=s || (int)r["good"]!=g) continue;
                double? fq=(double?)r["flow"];
                if(!(fq>0) || WalkFlag(r["blocked"]) || seen.Contains(((int)r["dst"],g))) continue;
                double f=fq.Value;
                leaving+=f;
                if(far==null || f>farFlow) { far=r;farFlow=f; }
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

        double WalkFill(JObject r)
        {
            if(r["fill"] is JArray a) return a.Values<double>().DefaultIfEmpty(1).Min();
            if(r["fill"] is JObject marker) return world.Column(marker).Cast<object>().Select(Convert.ToDouble).DefaultIfEmpty(1).Min();
            return 1;
        }

        static double WalkSigned(JToken x) => x==null?0:(double)x["value"]*(double)x["sign"];

        bool WalkImports(int s,int g,JObject trail,JObject into,double price,WalkVisited seen)
        {
            int src=(int)into["src"];
            string from=EndLabel(src);
            bool DearSource() => src>=0 && WalkBase(src,g)>0 && Get(w["markets"],"price",WalkCell(src,g))/WalkBase(src,g)>1.15;
            string Ref(JToken r) => "explain:route:"+r["key"];
            if(price>0)
            {
                var parts=ImportParts(into,s);
                double sum=0;
                foreach(JToken x in parts) sum+=WalkSigned(x);
                // first part per key; stops once every key is found (the furthest any original Find scanned)
                JToken fSource=null,fFreight=null,fTariff=null;
                foreach(JToken x in parts)
                {
                    if(fSource!=null && fFreight!=null && fTariff!=null) break;
                    string k=(string)x["key"];
                    if(fSource==null && k=="source") fSource=x;
                    else if(fFreight==null && k=="freight") fFreight=x;
                    else if(fTariff==null && k=="tariff") fTariff=x;
                }
                double vSource=WalkSigned(fSource),vFreight=WalkSigned(fFreight),vTariff=WalkSigned(fTariff),vAbove=price-sum;
                // stable descending pick over source, freight, tariff, above (only values > 0)
                string topKey=null;
                double topV=0;
                JToken topTok=null;
                if(vSource>0 && (topKey==null || vSource>topV)) { topKey="source";topV=vSource;topTok=fSource; }
                if(vFreight>0 && (topKey==null || vFreight>topV)) { topKey="freight";topV=vFreight;topTok=fFreight; }
                if(vTariff>0 && (topKey==null || vTariff>topV)) { topKey="tariff";topV=vTariff;topTok=fTariff; }
                if(vAbove>0 && (topKey==null || vAbove>topV)) { topKey="above";topV=vAbove;topTok=null; }
                if(topKey!=null && topKey!="above")
                {
                    string share=WalkPct(topV/price),link=(string)topTok?["link"];
                    string label=topKey=="source"?$"Comes from {from}: the source price is {share} of the price":
                        topKey=="freight"?$"Freight from {from} is {share} of the price":$"Tariff is {share} of the price";
                    bool added=StepLink(trail,topKey=="source"?"trade":topKey=="freight"?"wagon":"tax",label,topV,"money",
                        topKey=="freight"?Ref(into):link==null?null:"explain:"+link);
                    if(topKey=="source" && !added) return true;
                    if(topKey=="source" && DearSource() && WhyLinks(trail).Count<5) WalkPrice(src,g,trail);
                    else trail["stop"]=topKey=="tariff"?"decision":"start";
                    return true;
                }
            }
            var routes=new List<JObject>();
            foreach(JObject r in WalkRoutes(s,g))
                if((int)r["dst"]==s && (int)r["good"]==g) routes.Add(r);
            int n=routes.Count;
            JObject full=null;
            double fullFill=0;
            for(int k=0;k<n;k++)
            {
                var r=routes[k];
                if((double?)r["flow"]>0)
                {
                    double f=WalkFill(r);
                    if(f<.9 && (full==null || f<fullFill)) { full=r;fullFill=f; }
                }
            }
            JObject blocked=null;
            for(int k=0;k<n;k++)
            {
                var r=routes[k];
                if(WalkFlag(r["blocked"])) { blocked=r;break; }
            }
            JObject ramp=null;
            for(int k=0;k<n;k++)
            {
                var r=routes[k];
                double? tg=(double?)r["target"];
                if(tg>0 && (double?)r["flow"]<.8*tg.Value) { ramp=r;break; }
            }
            if(full!=null)
            {
                int end=(int)full["src"];
                StepLink(trail,"wagon",$"Freight is full on the way from {EndLabel(end)}: {WalkPct(fullFill)} of the cargo gets through",fullFill,"pct",Ref(full));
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
                for(int k=0;k<n;k++) { var r=routes[k];double q=(double?)r["flow"]??0;got+=q;want+=Math.Max((double?)r["target"]??0,q); }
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
```