# BuildingViewsDetails.cs (act)

- C# file: `Unity/Assets/Simulation/Native/BuildingViewsDetails.cs`
- JavaScript reference: `ui/screens/building.js`
- Model: claude-opus-5-5 (high effort); 36490 tokens in, 16020 out, about $0.47
- Prompt: extreme performance, ranked by estimated speedup
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Inputs: column hoisting** (hot-path restructuring / algorithmic). The original called `w.Column(...)` up to 7 times per state of the nation. Each array is now fetched once, lazily, at the same point in evaluation order as before. The `services/price` array already fetched to compute `nk` is reused. If `Column` decodes or copies, this turns work proportional to (states × column size) into a single pass per column. Estimated 10–100× on `Inputs` if `Column` is uncached, about 1× if it is already cached (unmeasured).
2. **Locks: `Knows` memoised per tech id** (hash lookups / caching). Each distinct tech id now costs one `IndexOf` and one `At`, not one per row and per need. The `All(Knows)` delegate became a short-circuiting loop with the same order. Estimated 2–10× on `Locks` with many methods sharing techs (unmeasured).
3. **Inputs: `double[]` fast path in `Slice`** (allocations). When the column is a `double[]`, it skips `Array.GetValue` boxing and the `JValue(object)` type probe. `JValue(double)` stores the same boxed double with token type `Float`. Other array types keep the original path. Estimated 1.5–2× on slice building (unmeasured).
4. **Read: building-type "public" flag cached per type** (caching / hoisting). `NativeData.Tables(...).Find("buildings",type)` now runs once per distinct type, not once per building. It is still only evaluated when the earlier conditions reach it. Estimated 1.2–2× on the non-clone part of the building loop (unmeasured).
5. **Locks: forbidden-law result cached per law id; `politics` lookup hoisted** (caching). `t.Find("laws",…)`, `groups.IndexOf` and `At` run once per distinct law. Estimated 1.1–1.5× on `Locks` (unmeasured).
6. **Effects: `PRINCIPLES.GROUPS` token hoisted** (hoisting). It is fetched lazily at the same point as before, then reused. About 1.05× on `Effects` (unmeasured).
7. **Bloc and retooling: LINQ and closure replaced by a loop; `w.State["buildings"]` hoisted** (allocations). The `ArgumentNullException` that `OfType` would throw on missing `blocs` is reproduced. Under 1.05× (unmeasured).

## Risks

These are all assumptions about code outside this file; none of them changes behaviour if it holds:

- **Change 1:** assumes `w.Column(token)` is deterministic and its returned array isn't mutated during `Inputs`. Nothing in `Inputs` writes to state.
- **Change 2:** assumes `At` and the techs table are pure for the duration of `Locks`. Only successful results are cached, so exceptions surface exactly as before.
- **Change 4:** assumes `Offers`, `Restore` and `Project` do not modify the static `w.Data` buildings table.
- **Change 5:** same assumption as change 2.
- **Not done:** I did not share one `NativeData.Tables` result between `Read` and `Locks`. Its return type isn't visible from this file, and sharing it would need a signature visible in another partial.
- **Not done:** the subsidy list is not precomputed into a set. Building the set eagerly could change when conversion exceptions surface, and the list is tiny.

## Optimised file

```csharp
using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class BuildingViews
    {
        static JObject Bloc(NativeWorld w,int n)
        {
            var d=w.State["diplo"] as JObject;
            int leader=(int)At(w,d?["union"],n,-1);
            if(leader<0) return null;
            var blocs=d["blocs"];
            if(blocs==null) throw new ArgumentNullException("source");
            foreach(var tok in blocs)
                if(tok is JObject b && (int)b["leader"]==leader) return b;
            return null;
        }

        static IEnumerable<(string text,double amount)> Effects(NativeWorld w,int n,string field)
        {
            if(!(Bloc(w,n)?["principles"] is JObject principles)) yield break;
            JToken groups=null; bool haveGroups=false;
            foreach(var entry in principles.Properties())
            {
                int level=(int)entry.Value;
                if(!haveGroups){ groups=w.Data["politicsConstants"]["PRINCIPLES"]["GROUPS"]; haveGroups=true; }
                var group=groups[entry.Name];
                if(group==null || level<1) continue;
                double value=(double?)group["levels"][Math.Min(3,level)-1][field]??0;
                if(value==0) continue;
                string pct=(Math.Floor(value*1000+.5)/10).ToString("+0.#;-0.#;0",System.Globalization.CultureInfo.InvariantCulture);
                yield return ("Trade League principle: "+(string)group["name"]+" "+pct+"%",value);
            }
        }

        static JArray Subsidies(NativeWorld w,int n)
        {
            var f=w.State["fiscal"]?["fullSubsidy"];
            var list=f is JArray arr ? n<arr.Count?arr[n]:null : (f as JObject)?[n.ToString()];
            return list as JArray ?? new JArray("wagonyard","railway","port");
        }

        static JArray SliceOf(Array values,int i,int stride,int count)
        {
            var result=new JArray();
            int b=i*stride;
            if(values is double[] d)
            {
                for(int j=0;j<count;j++) result.Add(new JValue(d[b+j]));
            }
            else
            {
                for(int j=0;j<count;j++) result.Add(new JValue(values.GetValue(b+j)));
            }
            return result;
        }

        static JObject Inputs(NativeWorld w,int n)
        {
            var x=w.State;
            var m=x["markets"];
            var local=new JObject();
            var lp=w.Data["labourParams"];
            int ns=(int)x["dims"]["nStates"],ng=(int)x["dims"]["nGoods"],np=(int)lp["nP"];
            int prof=(w.Data["professions"]?["rows"] as JArray)?.Count??0;
            var price=x["services"]?["price"];
            Array cServices=null;
            int nk=0;
            if(price is JObject){ cServices=w.Column(price); nk=cServices.Length/ns; }

            Array cPrice=null,cSales=null,cDemand=null,cWage=null,cBase=null;
            JToken rows=null,fert=null,wageTok=null;
            int? generic=null;

            for(int i=0;i<ns;i++) if(Nation(w,i)==n)
            {
                if(rows==null) rows=w.Data["states"]["rows"];
                var row=rows[i];
                if(cPrice==null) cPrice=w.Column(m["price"]);
                var pPrice=SliceOf(cPrice,i,ng,ng);
                if(cSales==null) cSales=w.Column(m["sellOrd"]??m["supply"]);
                var pSales=SliceOf(cSales,i,ng,ng);
                if(cDemand==null) cDemand=w.Column(m["demand"]);
                var pDemand=SliceOf(cDemand,i,ng,ng);
                var pServices=nk>0?SliceOf(cServices,i,nk,nk):new JArray();
                if(fert==null) fert=x["states"]["fertility"];
                var pYield=At(w,fert,i,(double?)row["farmYield"]??(double?)row["fertility"]??1);
                if(wageTok==null) wageTok=x["labour"]["wage"];
                if(cWage==null) cWage=w.Column(wageTok);
                var pWages=SliceOf(cWage,i,np,prof);
                if(generic==null) generic=(int)lp["generic"];
                var pWorkers=At(w,wageTok,i*np+generic.Value);
                var inputs=new JObject { ["price"]=pPrice,["sales"]=pSales,
                    ["demand"]=pDemand,["services"]=pServices,
                    ["yield"]=pYield,
                    ["wages"]=pWages,["workers"]=pWorkers };
                var baseTok=m["base"];
                if(baseTok is JObject)
                {
                    if(cBase==null) cBase=w.Column(baseTok);
                    inputs["basis"]=SliceOf(cBase,i,ng,ng);
                }
                local[i.ToString()]=inputs;
            }
            return local;
        }

        static JObject Locks(NativeWorld w,int n)
        {
            var locks=new JObject();
            var t=NativeData.Tables(w.Data);
            var groups=w.Data["politicsConstants"]["LG_IDS"].Values<string>().ToList();
            var principles=Bloc(w,n)?["principles"];
            var knownCache=new Dictionary<string,bool>();
            bool Knows(string id)
            {
                if(id!=null && knownCache.TryGetValue(id,out bool k)) return k;
                int i=t["techs"].IndexOf(id);
                bool r=i>=0 && At(w,w.State["nations"]["tech"],n*t["techs"].Count+i)==1;
                if(id!=null) knownCache[id]=r;
                return r;
            }
            var politics=w.State["politics"] as JObject;
            Dictionary<string,string> lawLock=null;
            foreach(string table in new[]{"methods","methodsteps"})
            foreach(var row in w.Data[table]?["rows"] as JArray ?? new JArray())
            {
                string id=(string)row["id"];
                bool locked=row["principle"] is JObject rule && ((int?)principles?[(string)rule["group"]]??0)<(int)rule["level"];
                if(t.Has("techs"))
                {
                    bool extra=Flag(row,"openTech");
                    if(!extra && !Flag(row,"start") && row["needs"] is JArray needs)
                    {
                        bool all=true;
                        foreach(string need in needs.Values<string>())
                            if(!Knows(need)){ all=false; break; }
                        extra=!all;
                    }
                    locked|=extra;
                }
                if(locked)
                {
                    string text=(string)row["needsText"];
                    locks[id]=string.IsNullOrEmpty(text)?"Requires research":text;
                }
                else if(table=="methodsteps" && politics!=null && row["forbiddenBy"] is JArray forbidden)
                    foreach(string law in forbidden)
                    {
                        string msg;
                        if(law==null || lawLock==null || !lawLock.TryGetValue(law,out msg))
                        {
                            msg=null;
                            var r=t.Find("laws",law);
                            int group=groups.IndexOf((string)r?["group"]);
                            if(group>=0 && At(w,politics["law"],n*groups.Count+group)==(int)r["order"]-1)
                                msg="Forbidden by "+(string)r["name"];
                            if(law!=null)
                            {
                                if(lawLock==null) lawLock=new Dictionary<string,string>();
                                lawLock[law]=msg;
                            }
                        }
                        if(msg!=null){ locks[id]=msg; break; }
                    }
            }
            return locks;
        }

        static bool IsPublicType(NativeWorld w,string type,ref Dictionary<string,bool> cache)
        {
            if(type==null) return Flag(NativeData.Tables(w.Data).Find("buildings",type),"public");
            if(cache==null) cache=new Dictionary<string,bool>();
            if(cache.TryGetValue(type,out bool v)) return v;
            v=Flag(NativeData.Tables(w.Data).Find("buildings",type),"public");
            cache[type]=v;
            return v;
        }

        public void Read(NativeWorld w,int n,string panel,JObject view)
        {
            if(panel?.StartsWith("plan/",StringComparison.Ordinal) == true)
            {
                var plan=Funding(w,n);
                CompletePlan(w,n,panel.Substring(5),1,plan,this);
                view["plan"]=plan;
                return;
            }
            if(panel!="buildings") return;
            var list=new JArray();
            var subsidies=Subsidies(w,n);
            Dictionary<string,bool> publicByType=null;
            foreach(JObject b in w.State["buildings"]) if(Nation(w,(int)b["state"])==n)
            {
                var copy=(JObject)b.DeepClone();
                NativeFirms.SoleOwner.Restore(b,copy);
                BuildingMetrics.Project(b,copy,BuildingMetrics.Field.StaffFill);
                BuildingMetrics.Project(b,copy,BuildingMetrics.Field.Run);
                if(b["acct"]?.Annotation<WeeklyAccount>()!=null)copy["acct"]=WeeklyAccount.View(b["acct"]);
                string type=(string)b["type"];
                copy["subsidised"]=!Flag(b,"plot") && !Flag(b,"closed") && type!="construction" &&
                    ((bool?)b["subsidyOrder"]??subsidies.Values<string>().Contains(type));
                if(!Flag(b,"closed") && !Flag(b,"plot") && !Has(b["into"]) && !Fixed(type) &&
                    !IsPublicType(w,type,ref publicByType))
                    Offers(w,n,b,copy);
                list.Add(copy);
            }
            view["directory"]=IndustryDirectory.Facts(w,n);
            view["buildings"]=list;
            view["methodInputs"]=Inputs(w,n);
            view["methodLocks"]=Locks(w,n);
            var seen=new HashSet<int>();
            var ids=new JArray();
            var buildings=w.State["buildings"];
            foreach(var site in w.State["sites"] as JArray ?? new JArray())
                if(site["retool"] is JObject r && !Flag(site,"done") && !Flag(site,"abandoned") && seen.Add((int)r["b"]))
                    ids.Add(buildings[(int)r["b"]]["id"]);
            view["retooling"]=ids;
        }
    }
}
```