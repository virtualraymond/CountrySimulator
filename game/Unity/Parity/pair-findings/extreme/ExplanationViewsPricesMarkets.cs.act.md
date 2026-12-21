# ExplanationViewsPricesMarkets.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ExplanationViewsPricesMarkets.cs`
- JavaScript reference: `worker/explain/prices.js`
- Model: claude-opus-5-5 (high effort); 16073 tokens in, 9791 out, about $0.26
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Most of the remaining cost is the `nStates × width` calls to `Get` in `PriceLevelEntry`. That cost is unchanged here because `Get`'s storage format is defined in another file. The gains below are constant-factor only, and all speedups are estimates, unmeasured.

1. **PriceOrders: build state lines only when they are shown** (allocations / hot-path restructuring). The original always built a `Line` token and called `EndLabel` for every state with orders. It then threw them away on the detailed path. On the other path, `new JArray(...)` deep-cloned every token because each already had a parent. Lines are now built only on the non-detailed path, straight into `parts`, with no clone. Estimated 1.5–3× for this method, unmeasured.
2. **PriceOrders and PriceLevelEntry: LINQ sorts replaced by an in-place stable insertion sort** (allocations / algorithmic). The new sort orders by `CompareTo`, descending, with ties kept in original order. That is exactly what `OrderByDescending` with the default comparer does, including NaN placement. This removes the sort's enumerator and iterator allocations; the rows are now held in plain arrays, and the `Take` and `Skip` passes are gone. The rest-of-goods sum is still added in the same sorted order. Estimated 1.2–1.5× on the sort-and-emit section, unmeasured.
3. **Loop invariants hoisted out of the loops** (hot-path restructuring):
   - `(int)w["dims"]["nStates"]`, which was two JSON lookups plus a conversion on every iteration;
   - `w[service?"services":"markets"]` and the `"supply"`/`"demand"` key choice;
   - `NativeData.Tables(t)`;
   - `s*width`;
   - the price-link prefix, so `EndName(capital)` is called once instead of up to 8 times;
   - the overseas ring key, chosen once instead of 52 times.

   Estimated 1.1–1.3× on the loops, unmeasured.
4. **PriceOrders: the closure inside `Array.FindIndex` replaced with a plain loop** (allocations). This removes one closure and delegate allocation; the result is identical. Negligible to about 1.05×, unmeasured.

## Risks

- **Change 1:** `EndLabel(s)` and `Line(...)` for the state lines now run after `NativeOrderTally.Rows`, and only on the non-detailed path. The output is identical as long as both are side-effect-free formatters, which is how they are used. The sort key is still read from the created token's `"value"`, so ordering is unchanged even if `Line` transforms the value.
- **Change 3:** `NativeData.Tables(t)`, `EndName(capital)`, `PriceWidth` and `w["dims"]["nStates"]` are assumed to be pure, invariant getters. The original already treats them that way.
- **Not done (needs another file to change):** reading `markets.demand`, `price` and `base` once into a typed `double[]`, instead of calling `Get` per element. This would likely be the largest win, an estimated 3–10× on `PriceLevelEntry` (unmeasured). It needs `Get`'s storage and decoding contract to be exposed from the file that defines it.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        // Stable descending sort of order[0..count) by keys[order[k]], using double.CompareTo
        // (identical ordering to LINQ OrderByDescending with Comparer<double>.Default: ties keep input order).
        static void StableSortDesc(int[] order,double[] keys,int count)
        {
            for(int i=1;i<count;i++)
            {
                int cur=order[i];
                double ck=keys[cur];
                int j=i-1;
                while(j>=0 && keys[order[j]].CompareTo(ck)<0)
                {
                    order[j+1]=order[j];
                    j--;
                }
                order[j+1]=cur;
            }
        }

        JObject PriceLevelEntry(string[] args,string id)
        {
            int n=Idx("nations",args[0]);
            var nat=Row("nations",n);
            int capital=Idx("states",(string)nat["capital"]);
            var m=w["markets"];
            if(m["base"]==null) throw new ArgumentException("explain plevel: no capital market");
            int width=PriceWidth;
            int nStates=(int)w["dims"]["nStates"];
            var want=new double[width];
            for(int s=0;s<nStates;s++)
            {
                if(PriceNation(s)!=n) continue;
                int off=s*width;
                for(int g=0;g<width;g++) want[g]+=Get(m,"demand",off+g);
            }
            var tables=NativeData.Tables(t);
            double a=0,b=0;
            var rg=new int[width];
            var rd=new double[width];
            var rr=new double[width];
            int count=0;
            int capOff=capital*width;
            for(int g=0;g<width;g++)
            {
                if(want[g]<=0 || MarketOrder.ServiceSlot(tables,g)) continue;
                int i=capOff+g;
                double price=Get(m,"price",i),basis=Get(m,"base",i);
                if(price<=0 || basis<=0) continue;
                a+=price*want[g]; b+=basis*want[g];
                rg[count]=g; rd[count]=(price-basis)*want[g]; rr[count]=price/basis;
                count++;
            }
            if(!(b>0)) throw new ArgumentException("explain plevel: nothing wanted");
            var keys=new double[count];
            var order=new int[count];
            for(int k=0;k<count;k++){ keys[k]=Math.Abs(rd[k]); order[k]=k; }
            StableSortDesc(order,keys,count);
            var parts=new JArray(Line("base","At normal 1836 prices","calendar",1));
            int top=count<8?count:8;
            if(top>0)
            {
                string linkPrefix="price:"+EndName(capital)+":";
                for(int k=0;k<top;k++)
                {
                    int r=order[k];
                    var row=Row("goods",rg[r]);
                    string gid=(string)row["id"];
                    parts.Add(Line("g_"+gid,$"{PriceLabel(row)} ({JsRound(rr[r]*100)}% of normal)","g-"+gid,rd[r]/b,
                        PriceExtra(null,linkPrefix+gid)));
                }
            }
            if(count>8)
            {
                double rest=0;
                for(int k=8;k<count;k++) rest+=rd[order[k]];
                parts.Add(Line("rest",$"{count-8} other goods","market",rest/b));
            }
            var e=PriceModel(id,"Price level: "+PriceLabel(nat),"scales","ratio",a/b,true,
                Ledger(a/b,parts,PriceResidual("rounding","rounding",null,"info")));
            e["hint"]=$"Prices at {EndLabel(capital)} against normal 1836 prices, each good weighted by how much your people and buildings want of it. Services are not in it.";
            return e;
        }

        JObject PriceOrders(string[] args,string id)
        {
            string side=args[0],gid=args[1];
            bool sell=side=="sell";
            var services=PriceServices();
            int k=-1;
            for(int j=0;j<services.Length;j++)
                if((string)services[j]["id"]==gid){ k=j; break; }
            bool service=k>=0;
            int i=service?k:Idx("goods",gid),width=service?services.Length:PriceWidth;
            string name=PriceLabel(service?services[k]:Row("goods",i));
            int nStates=(int)w["dims"]["nStates"];
            var market=w[service?"services":"markets"];
            string field=sell?"supply":"demand";
            var stIdx=new int[nStates];
            int stCount=0;
            double total=0;
            for(int s=0;s<nStates;s++)
            {
                if(PriceNation(s)!=me) continue;
                double q=Get(market,field,s*width+i);
                if(!(q>0)) continue;
                stIdx[stCount++]=s;
                total+=q;
            }
            var tally=NativeOrderTally.Rows(world,me,service?~i:i);
            bool detailed=tally["week"]?.Type==JTokenType.Integer &&
                Math.Abs((double)tally[side+"Total"]-total)<=1e-9*Math.Max(1,total);
            var parts=new JArray();
            if(!detailed)
            {
                var lineTokens=new JToken[stCount];
                var keys=new double[stCount];
                var order=new int[stCount];
                for(int j=0;j<stCount;j++)
                {
                    int s=stIdx[j];
                    var ln=Line("state"+s,EndLabel(s),"state",Get(market,field,s*width+i));
                    lineTokens[j]=ln;
                    keys[j]=(double)ln["value"];
                    order[j]=j;
                }
                StableSortDesc(order,keys,stCount);
                for(int j=0;j<stCount;j++) parts.Add(lineTokens[order[j]]);
            }
            else
            {
                var tables=NativeData.Tables(t);
                foreach(var r in tally[side])
                {
                    string type=(string)r["type"];
                    var (label,icon)=((string)r["kind"]) switch
                    {
                        "pops"=>("Pop Needs","people"), "sites"=>("Construction sites","crane"), "store"=>("State stores","basket"),
                        "imports"=>("Trade routes in","ship"), "exports"=>("Trade routes out","ship"), "freight"=>("Trade routes","wagon"),
                        "building"=>(type=="plots"?"Subsistence Farming":(string)tables.Find("buildings",type)?["name"]??type,"factory"),
                        _=>(((int?)r["holder"]) switch { 3=>"Owners",4=>"State stores",6=>"Construction sites",7=>"Overseas buyers",_=>"Other" },"crate")
                    };
                    parts.Add(Line(side+parts.Count,label,icon,(double)r["amount"]));
                }
            }
            var lines=Ledger(total,parts,PriceResidual("rounding","Rounding",null,"info"));
            bool compare=detailed && sell && !service && Math.Abs((double)tally["normalTotal"]-total)>=.5;
            if(compare) lines.Add(Info("normal","Normal output","factory",tally["normalTotal"]));
            var e=PriceModel(id,name+(sell?" · Sell orders /wk":" · Buy orders /wk"),sell?"supply":"demand","qty",total,true,lines);
            e["extraInfo"]=compare?1:0;
            e["hint"]=total==0?"No orders this week.":!detailed?"Weekly orders by state.":sell?
                "Units offered at this week’s price, including unsold offers.":"Units wanted, including unfilled orders.";
            return e;
        }

        JObject PriceOverseas(string[] args,string id)
        {
            if(!(w["continent"]?["overseas"] is JObject o)) throw new ArgumentException("explain oprice: overseas trade is off in this game");
            int region=Idx("overseas_regions",args[0]),g=Idx("goods",args[1]),i=region*PriceWidth+g;
            double side=Get(o,"side",i);
            if(side==0) throw new ArgumentException($"explain oprice: {args[0]} does not trade {args[1]}");
            double par=Get(w["nations"],"par",me,1);
            if(par==0) par=1;
            double reference=Get(o,"ref",i), cycle=Get(o,"cycle",i),normal=Get(o,"normal",i),price=Get(o,"price",i);
            var lines=new JArray(Info("ref","Reference price","coin",reference/par,PriceExtra("money")),
                Info("cycle","Its own trade cycle","gauge",cycle,PriceExtra("ratio")));
            double volume=0,target;
            string ringKey=side>0?"shipped":"bought";
            int ringOff=52*i;
            for(int j=0;j<52;j++) volume+=Get(o,ringKey,ringOff+j);
            double percent=JsRound(normal>0?100*volume/normal:0);
            string hint="Its price sits at its reference times its own cycle.";
            if(side>0)
            {
                var gold=w["continent"]["bullion"];
                double now=(double?)gold?["goldStock"]??0,start=(double?)gold?["goldStock0"]??0;
                double yard=Get(o,"normalPurse",region)*(now>0 && start>0?now/start:1),purse=Get(o,"purse",region);
                double depth=Overseas.DepthFactor(volume,normal),pf=Overseas.PurseFactor(purse,yard);
                lines.Add(Info("depth",$"Depth: shipped {percent}% of normal in 52 weeks (−30% per 100% over, floor 0.4×)","ship",depth,PriceExtra("ratio")));
                lines.Add(Info("purse",$"Purse: {JsRound(yard>0?100*purse/yard:100)}% of normal (under 50% bids fall; under 20% it barters)","gold",pf,PriceExtra("ratio")));
                target=reference*cycle*depth*pf;
                if(pf<1) hint="Its purse is short of gold: the price recovers as your imports from it refill the purse.";
                else if(depth<1) hint="Aurelith shipped more than it normally takes: ship less there for a year and the price recovers.";
            }
            else
            {
                double factor=Overseas.AskFactor(volume,normal);
                lines.Add(Info("ask",$"Demand on it: bought {percent}% of normal in 52 weeks (+30% per 100% over, cap 1.75×)","crate",factor,PriceExtra("ratio")));
                target=reference*cycle*factor;
                if(factor>1) hint="Aurelith bought more than it normally sells: buy less there for a year and its asking price falls back.";
            }
            lines.Add(Info("target","Where the price is heading","up-arrow",target/par,PriceExtra("money")));
            lines.Add(Info("now","Price now (closes 1/13 of the gap a week)","coin",price/par,PriceExtra("money")));
            var e=PriceModel(id,$"{PriceLabel(Row("goods",g))}: {EndLabel(~region)} {(side>0?"buys":"sells")}","ship","money",price/par,false,lines);
            e["hint"]=hint;
            return e;
        }
    }
}
```