# TradeViewsLive.cs (act)

- C# file: `Unity/Assets/Simulation/Native/TradeViewsLive.cs`
- JavaScript reference: `ui/screens/trade.js`
- Model: claude-opus-5-5 (high effort); 39439 tokens in, 24551 out, about $0.65
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Route ranking in `Catalogue`** (algorithmic complexity / allocations; estimated 3–10× on this block for thousands of live routes, unmeasured).
   - The original fully sorted every live route (O(n log n) plus a copied list), then ran `Take`, `Where` and `Union` iterators.
   - Now one O(n·20) pass keeps two bounded, stable top-20 buffers.
   - The "mine" buffer keeps every entry up to the 20th certain-true one. Each kept entry is checked with the original `(bool)q["mine"]` cast, in ranked order, at the point `Union` would have checked it. Lazy evaluation, any exceptions and the order of `last` writes are therefore unchanged.
   - Deduplication uses `EqualityComparer<JToken>.Default`, the same as `Union`.
2. **Partners per good** (algorithmic / allocations; estimated 2–5× per good, unmeasured). `OrderByDescending(...).Take(6)` becomes a stable, bounded insertion top-6. Each key is computed once with the same `double.CompareTo` ordering, so ties and NaN order exactly as LINQ orders them. The key and item buffers are reused across goods, and the closure and enumerator allocations are gone.
3. **Own-site counts** (data layout / allocations; estimated 2–3×, unmeasured). `Where`, `GroupBy` and `ToDictionary`, which built a lookup plus groupings, become a single dictionary-count pass. A null `source` or a null building type still throws `ArgumentNullException`.
4. **`Live` mode string and repeated `Num` calls** (allocations / hot path; estimated 1.2–1.5× per call, unmeasured).
   - The `Select` closure and the `string.Join` enumerator are gone.
   - Zero or one mode allocates no builder at all.
   - `Num(r,"avg")`, `Num(r,"tariff")` and `Num(r,"border")` are each read once.
   - The `JObject` is filled in the same key order and evaluation order as before.
5. **Goods loop invariants** (hoisting; small, about 1.1×, unmeasured). `t["goods"]` is looked up once, not twice per good. The category token is read once. The makers `Select` is replaced by a plain loop.
6. **Not done:** caching the method/building catalogue across calls. It would be a large win if `Catalogue` runs often, but it is only safe if the tables are never mutated or reloaded, which I can't verify from this file.

## Risks

- `Num` is assumed to be a pure accessor returning `double`. Hoisting repeated reads of the same key relies on this, and it matches every use in this file.
- With a null building type, `ArgumentNullException("key")` is still thrown after the scan. Its message text may differ slightly from the `Dictionary.Add` message.
- "mine" values are pre-classified to bound the candidate buffer. Results would only differ if `ProgressText.Format` or `records.latest.Find` changed the `"mine"` field of other live routes while running, which they don't plausibly do.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class TradeViews
    {
        sealed partial class Report
        {
            static readonly string[] Modes={"road","river","canal","rail","coast","sea"};
            const int LivePartnersShown=6, LiveRoutesShown=20;

            struct LiveMineCandidate
            {
                public double Key;
                public JToken Item;
                public bool Sure;
                public LiveMineCandidate(double key,JToken item,bool sure){Key=key;Item=item;Sure=sure;}
            }

            JObject Live(JObject r,bool mine)
            {
                int src=(int)r["src"],dst=(int)r["dst"],g=(int)r["good"];
                double landed=(double?)r["landed"]??(dst<0?0:price[dst*width+g]);
                string description=string.Empty;
                StringBuilder joined=null;
                bool first=true;
                foreach(var m in NativeRoutes.Path(w,r).Modes)
                {
                    string name=(uint)m<Modes.Length?Modes[m]:"?";
                    if(first){description=name;first=false;}
                    else
                    {
                        if(joined==null) joined=new StringBuilder(description,32);
                        joined.Append(" / ").Append(name);
                    }
                }
                if(joined!=null) description=joined.ToString();

                var item=new JObject();
                item["key"]=r["key"];
                item["g"]=g;
                item["from"]=End(src);
                item["to"]=End(dst);
                item["src"]=NativeRoutes.End(t,src);
                item["dst"]=NativeRoutes.End(t,dst);
                item["fromSea"]=src<0;
                item["toSea"]=dst<0;
                item["mine"]=mine;
                item["nation"]=t["nations"][(int)r["nation"]]["id"];
                double avg=Num(r,"avg");
                item["shipped"]=avg;
                item["asked"]=r["flow"];
                item["landed"]=landed;
                item["value"]=avg*landed;
                item["freight"]=Num(r,"freightUnit");
                double tariff=Num(r,"tariff"),duty=0;
                if(tariff>0)
                {
                    double border=Num(r,"border");
                    if(border>0) duty=tariff*border;
                }
                item["tariff"]=duty;
                item["modes"]=description.Length==0 && r["sea"] is JObject?"sea":description;
                if(r["margin"]!=null) item["margin"]=r["margin"];
                return item;
            }

            // Stable bounded descending insertion (same order as OrderByDescending(...).Take(cap) with Comparer<double>.Default).
            static int LiveInsertTop<T>(double[] keys,T[] items,int n,double key,T item)
            {
                int cap=keys.Length;
                int pos=n;
                while(pos>0 && key.CompareTo(keys[pos-1])>0) pos--;
                if(pos>=cap) return n;
                int end=n<cap?n:cap-1;
                for(int j=end;j>pos;j--){keys[j]=keys[j-1];items[j]=items[j-1];}
                keys[pos]=key; items[pos]=item;
                return n<cap?n+1:n;
            }

            void LiveMarkLast(JToken r,List<JToken> seen)
            {
                var cmp=EqualityComparer<JToken>.Default;
                for(int i=0;i<seen.Count;i++) if(cmp.Equals(seen[i],r)) return;
                seen.Add(r);
                var last=records.latest.Find(goods[(int)r["g"]]["good"],r["src"],r["dst"]);
                if(last!=null) r["last"]=ProgressText.Format(w,last.Resolve())["text"];
            }

            void Catalogue(Dictionary<string,JObject>[] perGood,JArray live)
            {
                var buildings=w.State["buildings"];
                if(buildings==null) throw new ArgumentNullException("source");
                var sites=new Dictionary<string,int>();
                bool nullType=false;
                foreach(var b in buildings)
                {
                    if(!Own((int)b["state"])) continue;
                    string type=(string)b["type"];
                    if(type==null){nullType=true;continue;}
                    int count;
                    sites.TryGetValue(type,out count);
                    sites[type]=count+1;
                }
                if(nullType) throw new ArgumentNullException("key");

                var catalogue=new Dictionary<string,List<string>>();
                foreach(var row in t.Rows("methods").Concat(t.Rows("methodsteps")))
                {
                    string type=(string)row["building"];
                    if(type==null || !((row["delta"]?["outputs"]??row["outputs"]) is JArray outputs)) continue;
                    foreach(var output in outputs)
                    {
                        string id=(string)output["good"];
                        if(id==null || Num(output,"qty")<=0) continue;
                        if(!catalogue.TryGetValue(id,out var list)) catalogue[id]=list=new List<string>();
                        if(list.Count<4 && !list.Contains(type)) list.Add(type);
                    }
                }

                var goodsTable=t["goods"];
                var partnerKeys=new double[LivePartnersShown];
                var partnerItems=new JObject[LivePartnersShown];
                for(int g=0;g<width;g++)
                {
                    var row=goods[g];
                    var category=goodsTable[g]["category"];
                    if(category!=null) row["category"]=category;

                    int n=0;
                    foreach(var p in perGood[g].Values)
                        n=LiveInsertTop(partnerKeys,partnerItems,n,Num(p,"value"),p);
                    var partners=new JArray();
                    for(int i=0;i<n;i++) partners.Add(partnerItems[i]);
                    Array.Clear(partnerItems,0,LivePartnersShown);
                    row["partners"]=partners;

                    var makers=new JArray();
                    if(catalogue.TryGetValue((string)row["good"],out var makerList))
                    {
                        for(int i=0;i<makerList.Count;i++)
                        {
                            string type=makerList[i];
                            makers.Add(new JObject {["type"]=type,["count"]=sites.TryGetValue(type,out var count)?count:0});
                        }
                    }
                    row["makers"]=makers;
                }

                // Top 20 overall and the candidates for the first 20 "mine" routes, both in stable descending order.
                var topKeys=new double[LiveRoutesShown];
                var topRoutes=new JToken[LiveRoutesShown];
                int topN=0;
                var mineCands=new List<LiveMineCandidate>(LiveRoutesShown+4);
                int sureCount=0;
                int liveCount=live.Count;
                for(int i=0;i<liveCount;i++)
                {
                    JToken r=live[i];
                    double key=Num(r,"asked")*Num(r,"landed");
                    topN=LiveInsertTop(topKeys,topRoutes,topN,key,r);

                    // 0: certainly false, 1: certainly true, 2: decided later by the original cast
                    int kind=2;
                    if(r is JObject o && o["mine"] is JValue v && v.Type==JTokenType.Boolean) kind=(bool)v.Value?1:0;
                    if(kind==0) continue;
                    if(sureCount>=LiveRoutesShown && key.CompareTo(mineCands[mineCands.Count-1].Key)<=0) continue;
                    int pos=mineCands.Count;
                    while(pos>0 && key.CompareTo(mineCands[pos-1].Key)>0) pos--;
                    mineCands.Insert(pos,new LiveMineCandidate(key,r,kind==1));
                    if(kind==1)
                    {
                        sureCount++;
                        if(sureCount>=LiveRoutesShown)
                        {
                            int seenSure=0;
                            for(int j=0;j<mineCands.Count;j++)
                            {
                                if(mineCands[j].Sure && ++seenSure==LiveRoutesShown)
                                {
                                    if(j+1<mineCands.Count) mineCands.RemoveRange(j+1,mineCands.Count-j-1);
                                    break;
                                }
                            }
                            sureCount=LiveRoutesShown;
                        }
                    }
                }

                var seen=new List<JToken>(LiveRoutesShown*2);
                for(int i=0;i<topN;i++) LiveMarkLast(topRoutes[i],seen);
                int matches=0;
                for(int i=0;i<mineCands.Count && matches<LiveRoutesShown;i++)
                {
                    JToken q=mineCands[i].Item;
                    if(!(bool)q["mine"]) continue;
                    matches++;
                    LiveMarkLast(q,seen);
                }
            }
        }
    }
}
```