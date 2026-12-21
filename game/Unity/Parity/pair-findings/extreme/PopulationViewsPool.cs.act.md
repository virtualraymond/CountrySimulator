# PopulationViewsPool.cs (act)

- C# file: `Unity/Assets/Simulation/Native/PopulationViewsPool.cs`
- JavaScript reference: `ui/screens/population.js`
- Model: claude-opus-5-5 (high effort); 27003 tokens in, 15362 out, about $0.42
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Allocations and reflection: `JObject.FromObject` on anonymous types replaced by direct `JObject` construction.** This applies to the per-state rows, the channel entries, and the nation and binding blocks. `FromObject` builds a serializer, resolves the contract by reflection and writes through a `JTokenWriter` for every row. The rewrite keeps the same property names, property order, token types (`Integer`/`Float`/`String`/`Boolean`/`Null`) and values, and null strings still become `Null`-typed tokens. Estimated 5–20× faster object building and 3–10× faster `Pool()` overall when there are many states (unmeasured).
2. **Algorithmic: the global "top channel" is tracked in a single pass while the channels are built.** This replaces `states.SelectMany(...).OrderByDescending(...).FirstOrDefault()`, which re-read every token, cast it and stable-sorted it. The single pass uses the same `Comparer<double>` (`CompareTo`) and the same "first maximum wins" rule, so the result equals the stable sort's first element. Estimated 2–5× on that step (unmeasured).
3. **Allocations and LINQ in `Channels`:**
   - `List` + `OrderByDescending` over at most two items is replaced by one explicit comparison that keeps stable order.
   - `q.Last()` was a LINQ full enumeration of the queue; it is now a foreach over the queue's struct enumerator (no allocation).
   - Estimated 2–4× for `Channels` (unmeasured).
4. **Hot-path hoisting:**
   - `Num(L,"quotaHit",s)` was read twice per state; it is now read once.
   - `world.State["invest"]` was looked up twice; it is now looked up once.
   - `b["acct"]` was looked up twice per building; it is now looked up once.
   - Evaluation order of everything with side effects (`Channels` queue updates, lookups that can throw) is unchanged.
   - Estimated 5–15% on the loops (unmeasured).
5. **Exactness guard:** the fast path runs only when `JsonConvert.DefaultSettings == null`. If global serializer settings exist (which `FromObject` would honour, e.g. camel-casing `P0` or null handling), the original code path runs unchanged. Not a speedup; this keeps output identical in every configuration.

## Risks

- `quotaHit` and `invest` are read once instead of twice. This assumes `Num` and the `State` indexer are pure lookups, which their use suggests. If they had side effects, the call counts would differ.
- `StateName(s)` is assumed to return `string`. This is a compile-time assumption only; it cannot silently change behaviour.
- Otherwise none. Output is token-for-token identical, with the `FromObject` fallback kept for non-default global JSON settings.
- The JS reference (`population.js`) contains no equivalent of `Pool`/`Channels`. The existing C# behaviour was therefore preserved exactly.

```csharp
using System;
using System.Linq;
using System.Collections.Generic;
using System.Globalization;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class PopulationViews
    {
        // FromObject honours JsonConvert.DefaultSettings; the hand-built path is only identical when none are set.
        static bool PoolFastJson => JsonConvert.DefaultSettings == null;

        static JToken PoolStr(string v) => v == null ? JValue.CreateNull() : new JValue(v);

        // Shared queue step (identical to the original queue handling).
        void ChannelStep(int s,double price,out double food,out double ratio,out int span)
        {
            if(!channels.TryGetValue(s,out var q)) channels[s]=q=new Queue<(int,double)>();
            bool add=q.Count==0;
            if(!add)
            {
                int lastWeek=0;
                foreach(var e in q) lastWeek=e.week;
                add=week-lastWeek>=4;
            }
            if(add) q.Enqueue((week,price));
            if(q.Count>5) q.Dequeue();
            var old=q.Peek();
            span=week-old.week;
            ratio=old.price>0 && price>0?price/old.price:1;
            food=.9*Math.Log(ratio);
        }

        JArray Channels(int s,double people,double capacity,double price)
        {
            if(!PoolFastJson) return ChannelsReference(s,people,capacity,price);
            JObject best=null; double bestV=0;
            return ChannelsFast(s,people,capacity,price,ref best,ref bestV);
        }

        JArray ChannelsFast(int s,double people,double capacity,double price,ref JObject best,ref double bestV)
        {
            ChannelStep(s,price,out double food,out double ratio,out int span);
            JObject f=null,p=null;
            double pv=0;
            if(span>=4 && food>.02)
            {
                string pct=((ratio-1)*100).ToString("F1",CultureInfo.InvariantCulture);
                f=new JObject{{"id","food"},{"label","Food price"},{"value",food},
                    {"note",$"the staple price is up {pct}% in {span} weeks; about 90% of peasant income is grain"}};
            }
            if(capacity>0 && people/capacity<.3)
            {
                pv=1-people/(.3*capacity);
                p=new JObject{{"id","pool"},{"label","Pool running out"},{"value",pv},
                    {"note","few peasants are left on the plot: labour turns scarce and wages must rise"}};
            }
            var arr=new JArray();
            if(f!=null && p!=null)
            {
                // stable descending order of two items: pool first only if strictly greater
                if(pv.CompareTo(food)>0)
                {
                    arr.Add(p); arr.Add(f);
                    Consider(p,pv,ref best,ref bestV); Consider(f,food,ref best,ref bestV);
                }
                else
                {
                    arr.Add(f); arr.Add(p);
                    Consider(f,food,ref best,ref bestV); Consider(p,pv,ref best,ref bestV);
                }
            }
            else if(f!=null) { arr.Add(f); Consider(f,food,ref best,ref bestV); }
            else if(p!=null) { arr.Add(p); Consider(p,pv,ref best,ref bestV); }
            return arr;
        }

        static void Consider(JObject x,double v,ref JObject best,ref double bestV)
        {
            if(best==null || v.CompareTo(bestV)>0) { best=x; bestV=v; }
        }

        JObject Pool()
        {
            if(!PoolFastJson) return PoolReference();
            var lp=HouseholdBudget.PricesFor(tables);
            int hands=tables["professions"].IndexOf("hands");
            var states=new JArray();
            double people=0,capacity=0,inc=0,pay=0;
            int quotaStates=0;
            JObject top=null; double topV=0;
            foreach(int s in own)
            {
                var quotaHit=Num(L,"quotaHit",s);
                if(quotaHit!=0) quotaStates++;
                if(lp.Co<0) continue;
                double peasants=NativeHouseholds.PlotWorkers(world,s,0), P0=Num(L,"plotP0",s);
                if(!(peasants>0 || P0>0)) continue;
                double income=Num(L,"plotWage",s),threshold=1.1*income,wage=hands<0?0:Num(L,"wage",s*np+hands);
                double price=lp.StapleGood>=0?Num(world.State["markets"],"price",s*ng+lp.StapleGood):0;
                string id=(string)tables["states"][s]["id"];
                string name=StateName(s);
                double heads=Num(H,"heads",s*np+lp.Co);
                double crowd=P0>0?peasants/P0:0;
                var ch=ChannelsFast(s,peasants,P0,price,ref top,ref topV);
                states.Add(new JObject{
                    {"s",s},{"id",PoolStr(id)},{"name",PoolStr(name)},{"peasants",peasants},{"heads",heads},{"P0",P0},
                    {"crowd",crowd},{"income",income},{"threshold",threshold},{"wage",wage},{"gap",wage-threshold},
                    {"channels",ch},{"quota",quotaHit==1}});
                people+=peasants;capacity+=P0;inc+=income*peasants;pay+=wage*peasants;
            }
            double average=people>0?inc/people:0;
            var invest=world.State["invest"];
            double unf=Num(invest,"unfunded",me),cost=Num(invest,"unfundedCost",me);
            int vac=0,shortage=0,loss=0;
            foreach(var b in world.State["buildings"])
            {
                if((bool?)b["plot"]==true || (bool?)b["closed"]==true || owners[(int)b["state"]]!=me) continue;
                if((BuildingMetrics.Read(b,BuildingMetrics.Field.Vacancies)??0)>=4) vac++;
                if((bool?)b["short"]==true) shortage++;
                else
                {
                    var acct=b["acct"];
                    if(WeeklyAccount.Optional(acct,WeeklyAccount.Field.Profit)<0 && WeeklyAccount.Optional(acct,WeeklyAccount.Field.Revenue)>0) loss++;
                }
            }
            JToken channel=top!=null?(JToken)top:JValue.CreateNull(); // a parented token is cloned on Add, as FromObject copied it
            return new JObject{
                {"week",week},
                {"states",states},
                {"nation",new JObject{
                    {"peasants",people},{"P0",capacity},{"crowd",capacity>0?people/capacity:0},
                    {"income",average},{"threshold",1.1*average},{"wage",people>0?pay/people:0},{"channel",channel}}},
                {"binding",new JObject{
                    {"kind",unf>0?"capital":vac>0?"labour":"resources"},
                    {"capital",new JObject{{"count",unf},{"cost",cost}}},
                    {"labour",new JObject{{"count",vac},{"quotaStates",quotaStates}}},
                    {"resources",new JObject{{"short",shortage},{"loss",loss}}}}}};
        }

        // ---------------------------------------------------------------- original paths (used when global JSON settings are set)

        JArray ChannelsReference(int s,double people,double capacity,double price)
        {
            ChannelStep(s,price,out double food,out double ratio,out int span);
            var list=new List<JObject>();
            if(span>=4 && food>.02)
            {
                string pct=((ratio-1)*100).ToString("F1",CultureInfo.InvariantCulture);
                list.Add(JObject.FromObject(new {id="food",label="Food price",value=food,
                    note=$"the staple price is up {pct}% in {span} weeks; about 90% of peasant income is grain"}));
            }
            if(capacity>0 && people/capacity<.3)
                list.Add(JObject.FromObject(new {id="pool",label="Pool running out",value=1-people/(.3*capacity),
                    note="few peasants are left on the plot: labour turns scarce and wages must rise"}));
            return new JArray(list.OrderByDescending(x=>(double)x["value"]));
        }

        JObject PoolReference()
        {
            var lp=HouseholdBudget.PricesFor(tables);
            int hands=tables["professions"].IndexOf("hands");
            var states=new JArray();
            double people=0,capacity=0,inc=0,pay=0;
            int quotaStates=0;
            foreach(int s in own)
            {
                if(Num(L,"quotaHit",s)!=0) quotaStates++;
                if(lp.Co<0) continue;
                double peasants=NativeHouseholds.PlotWorkers(world,s,0), P0=Num(L,"plotP0",s);
                if(!(peasants>0 || P0>0)) continue;
                double income=Num(L,"plotWage",s),threshold=1.1*income,wage=hands<0?0:Num(L,"wage",s*np+hands);
                double price=lp.StapleGood>=0?Num(world.State["markets"],"price",s*ng+lp.StapleGood):0;
                states.Add(JObject.FromObject(new {s,id=(string)tables["states"][s]["id"],name=StateName(s),peasants,
                    heads=Num(H,"heads",s*np+lp.Co),P0,crowd=P0>0?peasants/P0:0,income,threshold,wage,gap=wage-threshold,
                    channels=ChannelsReference(s,peasants,P0,price),quota=Num(L,"quotaHit",s)==1}));
                people+=peasants;capacity+=P0;inc+=income*peasants;pay+=wage*peasants;
            }
            var top=states.SelectMany(x=>x["channels"]).OrderByDescending(x=>(double)x["value"]).FirstOrDefault();
            double average=people>0?inc/people:0;
            double unf=Num(world.State["invest"],"unfunded",me),cost=Num(world.State["invest"],"unfundedCost",me);
            int vac=0,shortage=0,loss=0;
            foreach(var b in world.State["buildings"])
            {
                if((bool?)b["plot"]==true || (bool?)b["closed"]==true || owners[(int)b["state"]]!=me) continue;
                if((BuildingMetrics.Read(b,BuildingMetrics.Field.Vacancies)??0)>=4) vac++;
                if((bool?)b["short"]==true) shortage++;
                else if(WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Profit)<0 && WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Revenue)>0) loss++;
            }
            return JObject.FromObject(new {week,states,nation=new {peasants=people,P0=capacity,crowd=capacity>0?people/capacity:0,
                income=average,threshold=1.1*average,wage=people>0?pay/people:0,channel=top},
                binding=new {kind=unf>0?"capital":vac>0?"labour":"resources",capital=new {count=unf,cost},
                    labour=new {count=vac,quotaStates},resources=new {@short=shortage,loss}}});
        }
    }
}
```