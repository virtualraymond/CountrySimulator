# ExplanationViewsPricesLocal.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ExplanationViewsPricesLocal.cs`
- JavaScript reference: `worker/explain/prices.js`
- Model: claude-opus-5-5 (high effort); 16829 tokens in, 14040 out, about $0.35
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Movers lines: one pass with a top-2 pick instead of two LINQ sort pipelines.** Area: algorithmic complexity and allocations. The original enumerated `PriceRoutes(g)` twice, called `PriceLive` twice per route, and fully sorted each filtered set with `OrderByDescending().ThenBy()` just to `Take(2)`. That cost O(R log R) plus about 10 allocations per direction (delegates, closure, sorter, key buffers, enumerators). Now a single O(R) pass calls `PriceLive` once per route and keeps the two best routes per direction. The comparison is the same as the sort: descending `double.CompareTo` on flow, then `StringComparer.InvariantCulture` on key. Strict comparisons keep the stable-sort order on full ties. Flow and key are still read for every matching route, as the sorter did. Estimated 2–5× on this section (unmeasured).

2. **Buildings scan: removed closure delegates and LINQ `Any`.** Area: allocations and hot-path restructuring. `recipe.Outputs.Any(o=>…g…)` and `recipe.Running.Any(…)` built a new delegate, and usually a boxed enumerator, for every qualifying building. They are now plain `foreach` loops with an early `break`. Estimated 1.2–2× on the O(B) building loop (unmeasured).

3. **Closure scope narrowed.** Area: data layout and allocations. The `LiveRoute` lambdas now capture a dedicated copy `sc`. The movers and recipe lambdas no longer exist, so `s` and `g` are no longer read through a heap display class in every loop. Estimated 5–15% on the route and building loops (unmeasured).

4. **Tariff line looked up once.** Area: repeated scans. The import branch used two `FirstOrDefault` scans of `lines` for the same `"tariff"` line. It now uses one helper scan with no delegate, reused for both the hint and the link. Small gain, about 2 fewer short scans (unmeasured).

5. **`freightWait` parsed once per matching route instead of twice.** Area: repeated conversion. Same evaluation order as before: `dst` is checked first. About 1.1× on that loop (unmeasured).

## Risks

1. **Movers fusion: order of evaluation inside the loop.** The order in which `dst`/`src`/`flow`/`key` are read across routes changes. Results are identical. Only the order in which a malformed route token would throw could differ; it throws either way. This assumes `PriceLive` and `PriceRoutes` are pure, which holds for read-only explanation helpers.

2. **Tariff lookup skipped in the exporting branch.** The original's second `"tariff"` lookup ran in both branches but its result was only used when importing. It is now skipped when exporting, so a non-string line key could no longer throw there. Lines built by `Line`/`Ledger` always have string keys.

Every other change has none.

```csharp
using System;
using System.Linq;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        // Same order as OrderByDescending(flow).ThenBy(key, InvariantCulture): strict "a before b".
        static bool PriceMoverBefore(double af,string ak,double bf,string bk)
        {
            int c=af.CompareTo(bf);
            if(c!=0) return c>0;
            return StringComparer.InvariantCulture.Compare(ak,bk)<0;
        }

        // Insert into a stable top-2 (earlier element wins full ties, as a stable sort would).
        static void PriceMoverInsert(JToken r,double f,string k,
            ref JToken r0,ref double f0,ref string k0,ref JToken r1,ref double f1,ref string k1)
        {
            if(r0==null) { r0=r; f0=f; k0=k; return; }
            if(PriceMoverBefore(f,k,f0,k0)) { r1=r0; f1=f0; k1=k0; r0=r; f0=f; k0=k; return; }
            if(r1==null || PriceMoverBefore(f,k,f1,k1)) { r1=r; f1=f; k1=k; }
        }

        void PriceMoverLine(JArray lines,bool from,int k,JToken route,string gid)
        {
            int other=(int)route[from?"src":"dst"];
            lines.Add(Info((from?"from":"to")+k,(from?"Comes from ":"Goes to ")+EndLabel(other)+" (a week)",
                from?"crate":"ship",route["flow"],PriceExtra("qty",other<0?null:$"price:{EndName(other)}:{gid}")));
        }

        static JToken PriceFindLine(JArray lines,string key)
        {
            foreach(var x in lines) if((string)x["key"]==key) return x;
            return null;
        }

        JObject PriceLocal(string[] args,string id)
        {
            int s=Idx("states",args[0]),g=Idx("goods",args[1]),i=s*PriceWidth+g;
            var good=Row("goods",g);
            string gid=(string)good["id"],sid=EndName(s);
            var m=w["markets"];
            double price=Get(m,"price",i),band=Get(m,"band",i),basis=Get(m,"base",i,(double?)good["basePrice"]??1);
            var e=PriceModel(id,$"{PriceLabel(good)} in {EndLabel(s)}","g-"+gid,"money",price,true,new JArray());
            e["spark"]=new JObject { ["field"]="price",["axis"]="C",["index"]=i };
            e["bandBar"]=new JObject { ["lo"]=.25*basis,["hi"]=1.75*basis,["at"]=price,["base"]=basis };
            var links=(JArray)e["links"];
            int sc=s;
            var incoming=LiveRoute(g,r=>(int)r["dst"]==sc);
            var outgoing=LiveRoute(g,r=>(int)r["src"]==sc);
            string ration=$"ration:{sid}:{gid}",glut=$"glut:{sid}:{gid}";
            JArray lines;
            string Money(double x)=>"£"+Fixed(x,x>=10?1:2).Replace(",","");
            string Share(double x)=>JsRound(x/price*100)+"%";
            if(incoming!=null || outgoing!=null)
            {
                bool import=incoming!=null && (outgoing==null || (double)incoming["flow"]>=(double)outgoing["flow"]);
                var r=import?incoming:outgoing;
                e["form"]=import?"importing":"exporting";
                e["route"]=r["key"];
                double freight=(double?)r["freightUnit"]??0;
                JToken tariffLine=null;
                if(import)
                {
                    lines=Ledger(price,ImportParts(r,s),PriceResidual("above_landed","Above landed cost","Below landed cost"));
                    tariffLine=PriceFindLine(lines,"tariff");
                    double tariff=(double?)tariffLine?["value"]??0;
                    if(price>0) e["hint"]=tariff>freight && tariff>.05*price
                        ? $"Your tariff adds {Money(tariff)} a unit ({Share(tariff)} of the price): a tariff exception on this good would take it off."
                        : freight>.1*price ? $"Freight is {Money(freight)} a unit ({Share(freight)} of the price): a railway or a better road on this route would cut it."
                        : "Most of the price is the source price: cheaper makers at the source, or your own, would bring it down.";
                }
                else
                {
                    int dst=(int)r["dst"],a=PriceNation(s),b=PriceNation(dst);
                    double fx=NativeTrade.Convert(world,1,b,a);
                    double dstPrice=dst<0?NativeTrade.BidPrice(world,~dst,g):Get(m,"price",dst*PriceWidth+g);
                    var parts=new JArray(Line("buyer",$"Buyer's price in {EndLabel(dst)}"+(Math.Abs(fx-1)>1e-9?", in our money":""),"coin",
                        dstPrice*fx,PriceExtra(null,dst<0?null:$"price:{EndName(dst)}:{gid}")),
                        Line("freight","Freight","wagon",-freight*fx,PriceExtra(null,"route:"+r["key"])));
                    if(a!=b) parts.Add(Line("tariff","Tariff","tax",-((double?)r["tariff"]??0)*((double?)r["border"]??0)*fx));
                    parts.Add(Line("margin","Traders' margin","trade",-.03*(double)r["srcPrice"]));
                    lines=Ledger(price,parts,PriceResidual("gap","Above export value","Below export value"));
                }
                if(lines[0]["link"]!=null) links.Add(lines[0]["link"]);
                links.Add("route:"+r["key"]);
                if(import)
                {
                    var tariffLink=tariffLine?["link"];
                    if(tariffLink!=null) links.Add(tariffLink);
                }
                int first=lines.Count;
                JToken fr0=null,fr1=null,to0=null,to1=null;
                double ff0=0,ff1=0,tf0=0,tf1=0;
                string fk0=null,fk1=null,tk0=null,tk1=null;
                foreach(var route in PriceRoutes(g))
                {
                    if(!PriceLive(route)) continue;
                    bool isFrom=(int)route["dst"]==s,isTo=(int)route["src"]==s;
                    if(!isFrom && !isTo) continue;
                    double flow=(double)route["flow"];
                    string rkey=(string)route["key"];
                    if(isFrom) PriceMoverInsert(route,flow,rkey,ref fr0,ref ff0,ref fk0,ref fr1,ref ff1,ref fk1);
                    if(isTo) PriceMoverInsert(route,flow,rkey,ref to0,ref tf0,ref tk0,ref to1,ref tf1,ref tk1);
                }
                if(fr0!=null) PriceMoverLine(lines,true,0,fr0,gid);
                if(fr1!=null) PriceMoverLine(lines,true,1,fr1,gid);
                if(to0!=null) PriceMoverLine(lines,false,0,to0,gid);
                if(to1!=null) PriceMoverLine(lines,false,1,to1,gid);
                if(import && band>0)
                {
                    lines.Add(Info("filled","Orders filled (rationing in effect)","warning",Get(m,"fill",i),PriceExtra("pct",ration)));
                    links.Add(ration);
                }
                if(!import && band<0) links.Add(glut);
                e["extraInfo"]=lines.Count-first;
            }
            else if((int)w["week"]==0)
            {
                e["form"]="start";
                lines=new JArray(Line("start","Start price","coin",price));
                e["hint"]="No week has run yet. Trade routes are priced in the first week; then this ledger shows their lines.";
            }
            else
            {
                e["form"]="local";
                lines=Ledger(price,new JArray(Line("last","Last week","coin",Get(m,"lastPrice",i))),
                    PriceResidual("change","Change this week ▲","Change this week ▼","trend"));
                double cover=PriceCurve.ForGood(gid,(string)good["spoil"],(double?)good["spoilWeek"]??0,(double?)good["cover"]??0).Cover;
                double flow=Get(m,"flowAvg",i);
                double? weeks=flow>1e-9?Get(w["stocks"],"qty",i)/flow:(double?)null;
                if(weeks.HasValue) lines.Add(Info("shelf",$"On the shelves: {Fixed(weeks.Value,1).Replace(",","")} weeks of normal sales (normal cover {cover})","pallet",weeks,PriceExtra("ratio")));
                lines.Add(Info("clearing","Clearing price this week (one price for every sale)","coin",price,PriceExtra("money")));
                lines.Add(Info("expected","Expected price (decisions read it; moves half way to the clearing price each week)","trend",Get(m,"pe",i,price),PriceExtra("money")));
                lines.Add(Info("buy","Wanted (buy orders)","demand",Get(m,"demand",i),PriceExtra("qty")));
                lines.Add(Info("sell","On the shelves for sale","supply",Get(m,"supply",i),PriceExtra("qty")));
                e["extraInfo"]=lines.Count-2;
                string why=weeks<cover?" The shelves are thinner than normal, so sellers ask more.":weeks>cover?" The shelves are fuller than normal, so sellers ask less.":"";
                string hint=price<=0?"":band>0?" Every shelf is empty: more makers here, or an import route, would bring it down.":
                    band<0?" The shelves are overfull: an export route or more local buyers would lift it.":
                    basis>0 && price>1.15*basis?" Dear against normal: more makers here, or an import route, would bring it down.":
                    basis>0 && price<.9*basis?" Cheap against normal: an export route or more local buyers would lift it.":"";
                e["hint"]="Made and used here: no freight."+why+hint;
                if(band!=0) links.Add(band>0?ration:glut);
            }
            e["lines"]=lines;
            if(m["localWait"]==null || (int)w["week"]==0) return e;
            double gap=Get(m,"localWait",i)+Get(m,"expWait",i),budget=Get(m,"budgetGap",i),bid=Get(m,"bidGap",i);
            var notes=new JArray();
            if(gap>1e-9) notes.Add(Info("rationedQty","Unfilled at this price","warning",gap,PriceExtra("qty","ration:"+string.Join(":",args))));
            if(budget>1e-9) notes.Add(Info("budgetGap","Beyond household budgets","people",budget,PriceExtra("qty")));
            if(bid>1e-9) notes.Add(Info("bidGap","Bid below the price","coin",bid,PriceExtra("qty")));
            double held=0,peak=0;
            string key=null;
            foreach(var route in PriceRoutes(g))
            {
                if((int)route["dst"]!=s) continue;
                double? fw=(double?)route["freightWait"];
                if(!(fw>0)) continue;
                double wait=fw.Value;
                held+=wait;
                if(wait>peak) { peak=wait; key=(string)route["key"]; }
            }
            int idle=0,capped=0;
            Recipes recipes=null;
            foreach(JObject b in w["buildings"])
            {
                if((int)b["state"]!=s || (bool?)b["closed"]==true || (bool?)b["mothballed"]==true || !((double?)b["capacity"]>0)) continue;
                bool stopped=BuildingMetrics.Read(b,BuildingMetrics.Field.IdleSales)>0,limited=BuildingMetrics.Read(b,BuildingMetrics.Field.Cap)<1;
                if(!stopped && !limited) continue;
                var recipe=(recipes??=Recipes.Shared(NativeData.Tables(t))).ForBuilding(b);
                if(stopped)
                {
                    foreach(var o in recipe.Outputs)
                        if(!o.IsService && o.Index==g) { idle++; break; }
                }
                if(limited)
                {
                    foreach(var o in recipe.Running)
                        if(!o.IsService && o.Index==g) { capped++; break; }
                }
            }
            if(held>1e-9) notes.Add(Info("freightWait","Imports delayed by freight","wagon",held,PriceExtra("qty","route:"+key)));
            if(capped>0) notes.Add(Info("budgetCap","Users limited by the state budget","coin",capped,PriceExtra("qty","balance:"+Row("nations",PriceNation(s))["id"])));
            if(idle>0) notes.Add(Info("idleSales","Makers limited by sales","factory",idle,PriceExtra("qty")));
            if(notes.Count==0) return e;
            int extra=(int?)e["extraInfo"]??0;
            foreach(var note in notes) lines.Insert(lines.Count-extra,note);
            e["extraInfo"]=extra+notes.Count;
            if(gap<=1e-9 && (bid>1e-9 || budget>1e-9)) e["hint"]="All orders at this price were filled. Lower prices could bring more buyers within reach.";
            else if(gap>1e-9 && held>1e-9) e["hint"]="Check freight on the delayed route before adding more production.";
            else if(idle>0 && gap<=1e-9) e["hint"]="Existing producers have room for more buyers. Check export routes before expanding.";
            return e;
        }
    }
}
```