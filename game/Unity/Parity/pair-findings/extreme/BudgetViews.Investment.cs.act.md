# BudgetViews.Investment.cs (act)

- C# file: `Unity/Assets/Simulation/Native/BudgetViews.Investment.cs`
- JavaScript reference: `ui/screens/money/invest.js`
- Model: claude-opus-5-5 (high effort); 11446 tokens in, 12581 out, about $0.30
- Prompt: extreme performance, ranked by estimated speedup
- Result: candidate not applied and not parity-checked.

---

**Changes**

1. **Sites: per-site invariants computed once (hot-path restructuring).** `w.Column(labour["wp"]).Length` is now computed once, on first use. If `Column` builds an array, this removes one array build per site. The three-level `w.Data["professions"]["index"]["hands"]` lookup and cast, and the `labour["crewFill"]` / `labour["fillProd"]` lookups, now run once, lazily on the first site. That keeps the original order of evaluation and exception timing. The `crewFill` V call is still made for every site. Estimated 2–10x on the Sites loop (unmeasured; depends on what `Column` does).
2. **Coming: inner-loop lookups hoisted (hot-path restructuring / data layout).**
   - `w.State["flows"]["made"]` was a two-level JSON lookup on every (state, good) pair; it is now loaded once, lazily, at the same point it was first needed.
   - `w.State["states"]["nation"]` was looked up on every state; it is now loaded once.
   - `Count(w,"nStates")` was re-evaluated on every loop condition; it is now evaluated once.
   - Estimated 2–4x on the aggregation loop (unmeasured).
3. **Sorting without LINQ (allocations / algorithmic constant).** `OrderByDescending`/`ThenBy` read keys back from JSON with `(double)r["value"]`, `(int)r["id"]`, and allocated an ordered enumerable, buffers and key maps. They are replaced by an `Array.Sort` over an index array with a total-order comparer. The comparer uses the same `Double.CompareTo`/`Int32.CompareTo` semantics, including NaN, and breaks ties by original index. That reproduces the stable LINQ order exactly. Keys are kept in plain arrays, and ids are read in the same order LINQ reads them (all rows, when count > 0). Estimated 1.5–3x on the sort and output stage (unmeasured).
4. **Coming: rows built only for kept goods (allocations).** Surviving values go into arrays, and the `JObject`s are created directly in sorted order. The intermediate `List<JObject>` and the JSON round-trip of values for sorting are gone. `w.Data["goods"]["rows"]` is looked up once instead of once per good. Small to moderate gain (unmeasured).
5. **Sites/Returns: static key arrays (allocations).** `new[]{"id",...}` was allocated per site and `new[]{"ret",...}` per candidate; both are now static readonly fields. Repeated `s[key]` / `s["crewWeeks"]` lookups now go into locals. Estimated 5–15% on those loops (unmeasured).
6. **Returns: places counted in an int (allocations).** `row["places"]=(int)row["places"]+1` allocated a JValue and did two lookups per candidate. The count is now kept in a plain int and written once at the end. That gives the same final JSON (same property position, same Integer JValue). The `state→nation` token lookup is hoisted, lazily, in the active-building scan. Minor gain: Returns is dominated by `ReportFork`/`Candidates`/`PrivateQuote` in other files (unmeasured, under 5% overall).

**Risks**

- Hoisting the `labour["crewFill"]`, `labour["fillProd"]`, `w.State[...]` and `w.Data[...]` lookups, and caching `Column(...).Length`, assumes `V` and `Column` only read `w`. Nothing in this file writes to `w` during these loops, and the cached values are loaded lazily at their original first-use point. If `V` or `Column` rewrites those tokens in place, results could differ.
- Writing `places` at the end of Returns differs only if `Put`/`PrivateQuote` read `row["places"]` mid-loop. They never receive `row`, so this should not happen.
- Otherwise none known. `gap` is still read back from `row` because `NativeWorld.Put` may transform the stored value.

```csharp
using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class BudgetViews
    {
        static readonly string[] InvestSiteKeys={"id","type","state","nation","size","weeks","age","stall"};
        static readonly string[] InvestQuoteKeys={"ret","hurdle","exp","cost","raw","signal","coming"};

        // Total-order comparer reproducing LINQ's stable OrderByDescending(primary)[.ThenBy(secondary)].
        sealed class InvestOrder : IComparer<int>
        {
            readonly double[] primary; readonly int[] secondary;
            public InvestOrder(double[] primary,int[] secondary){this.primary=primary;this.secondary=secondary;}
            public int Compare(int a,int b)
            {
                int c=primary[b].CompareTo(primary[a]);
                if(c!=0) return c;
                if(secondary!=null)
                {
                    c=secondary[a].CompareTo(secondary[b]);
                    if(c!=0) return c;
                }
                return a.CompareTo(b);
            }
        }

        sealed class InvestTypeRow
        {
            public JObject Row; public int Places;
        }

        static JArray Coming(NativeWorld w,int n)
        {
            if(!((w.State["invest"] as JObject)?["pipeline"] is JObject pipeline)) return new JArray();
            int goods=Count(w,"nGoods");
            var pipe=new double[goods]; var made=new double[goods];
            int nStates=Count(w,"nStates");
            if(nStates>0)
            {
                JToken nation=w.State["states"]["nation"];
                JToken madeTok=null; bool madeInit=false;
                for(int s=0;s<nStates;s++)
                {
                    if(V(w,nation,s)!=n) continue;
                    int b=s*goods;
                    for(int g=0;g<goods;g++)
                    {
                        pipe[g]+=V(w,pipeline,b+g);
                        if(!madeInit){ madeTok=w.State["flows"]["made"]; madeInit=true; }
                        made[g]+=V(w,madeTok,b+g);
                    }
                }
            }
            var goodIdx=new int[goods]; var vals=new double[goods]; var keys=new double[goods];
            int k=0;
            for(int g=0;g<goods;g++)
            {
                double value=made[g]>0?pipe[g]/made[g]:pipe[g]>0?-1:0;
                if(value!=0)
                {
                    goodIdx[k]=g; vals[k]=value; keys[k]=value==-1?1e9:value; k++;
                }
            }
            var result=new JArray();
            if(k==0) return result;
            var order=new int[k];
            for(int i=0;i<k;i++) order[i]=i;
            if(k>1) Array.Sort(order,0,k,new InvestOrder(keys,null));
            JToken goodsRows=w.Data["goods"]["rows"];
            for(int i=0;i<k;i++)
            {
                int j=order[i];
                result.Add(new JObject {["id"]=goodsRows[goodIdx[j]]["id"],["value"]=vals[j]});
            }
            return result;
        }

        static JArray Sites(NativeWorld w,int n)
        {
            var rows=new List<JObject>(); var fracs=new List<double>();
            var labour=w.State["labour"] as JObject;
            JToken crewFill=null, fillProd=null; bool crewInit=false, useProd=false; int hands=0, wpLen=-1;
            foreach(var s in w.State["sites"] as JArray??new JArray())
            {
                if((int)s["nation"]!=n || (bool?)s["done"]==true || (bool?)s["abandoned"]==true) continue;
                var row=new JObject();
                var siteKeys=InvestSiteKeys;
                for(int i=0;i<siteKeys.Length;i++)
                {
                    string key=siteKeys[i];
                    var t=s[key];
                    if(t!=null) row[key]=t;
                }
                double? crewWeeks=(double?)s["crewWeeks"];
                double frac=crewWeeks>0?(double)s["workDone"]/crewWeeks.Value:1;
                row["frac"]=frac;
                row["stuck"]=(int?)s["stuck"]??0; row["priority"]=s["priority"]??0;
                row["want"]=s["want"] as JObject??new JObject();
                row["cp"]=new JObject {["bought"]=(double?)s["cpLast"]??0,["own"]=(double?)s["ownLast"]??0};
                row["pub"]=(int?)s["ownerType"]==4 && (string)s["purpose"]=="state"?1:0;
                int state=(int)s["state"];
                if(!crewInit) crewFill=labour?["crewFill"];
                double crew=V(w,crewFill,state,1);
                if(!crewInit)
                {
                    crewInit=true;
                    if(labour!=null && !(crewFill is JObject) && (int?)w.Data["professions"]?["index"]?["hands"] is int h)
                    {
                        useProd=true; hands=h; fillProd=labour["fillProd"];
                    }
                }
                if(useProd)
                {
                    if(wpLen<0) wpLen=w.Column(labour["wp"]).Length;
                    crew=V(w,fillProd,state*wpLen+hands,1);
                }
                row["crew"]=crew;
                rows.Add(row); fracs.Add(frac);
            }
            int count=rows.Count;
            var result=new JArray();
            if(count==0) return result;
            var fracArr=fracs.ToArray();
            var ids=new int[count];
            for(int i=0;i<count;i++) ids[i]=(int)rows[i]["id"];
            var order=new int[count];
            for(int i=0;i<count;i++) order[i]=i;
            if(count>1) Array.Sort(order,0,count,new InvestOrder(fracArr,ids));
            for(int i=0;i<count;i++) result.Add(rows[order[i]]);
            return result;
        }

        static string Hold(string key)=>key switch {
            "owners_cash"=>"insufficient pool cash and bank credit","minimum_size"=>"below the minimum project size",
            "below_hurdle"=>"return is below what investors need","no_imports"=>"new line: buyers here order no more than the state already makes",
            "state_return"=>"it does not pay in this state","mothballed"=>"idle levels reopen first",
            "limit"=>"no room left (land, deposits or harbour)","no_staff"=>"too few local workers for a new level",
            "low_employment"=>"its levels here are under 80% employed and stopped hiring: they fill before new ones are built",
            "site_limit"=>"as many sites open as construction allows (1 + 5% of construction points a week): more construction levels let more start",
            _=>key
        };

        static JArray Returns(NativeWorld w,int n)
        {
            var result=new JArray();
            if(!((w.State["invest"] as JObject)?["profitRing"] is JObject)) return result;
            var active=new HashSet<string>();
            JToken nation=null; bool nationInit=false;
            foreach(var b in w.State["buildings"])
            {
                if((bool?)b["closed"]==true || (bool?)b["mothballed"]==true) continue;
                if(!nationInit){ nation=w.State["states"]["nation"]; nationInit=true; }
                if(V(w,nation,(int)b["state"])==n && (double)b["capacity"]>Math.Max(0,(double?)b["moth"]??0))
                    active.Add((string)b["type"]);
            }
            var by=new Dictionary<string,InvestTypeRow>();
            var accs=new List<InvestTypeRow>();
            // Forecast calculations can create temporary caches. Keep them off the live world.
            var preview=NativeInvestment.ReportFork(w);
            var quoteKeys=InvestQuoteKeys;
            foreach(JObject c in NativeInvestment.Candidates(preview,new JArray(),new JObject(),n,n))
            {
                string hold=(string)NativeInvestment.PrivateQuote(preview,n,c)["why"],type=(string)c["type"];
                var u=c["perUnit"];
                double gap=(double)u["ret"]-(double)u["hurdle"];
                if(!by.TryGetValue(type,out var acc))
                {
                    var newRow=new JObject {["type"]=type,["places"]=0,["has"]=active.Contains(type)};
                    acc=new InvestTypeRow {Row=newRow,Places=0};
                    by[type]=acc;
                    accs.Add(acc);
                    result.Add(newRow);
                }
                var row=acc.Row;
                if(string.IsNullOrEmpty(hold)) acc.Places++;
                var prevGap=row["gap"];
                if(prevGap!=null && gap<=(double)prevGap) continue;
                row["state"]=c["state"]; row["hold"]=hold; row["reason"]=Hold(hold);
                NativeWorld.Put(row,"gap",gap);
                for(int i=0;i<quoteKeys.Length;i++)
                {
                    string key=quoteKeys[i];
                    var t=u[key];
                    if(t!=null) { row.Remove(key); row[key]=t; }
                }
            }
            for(int i=0;i<accs.Count;i++)
                if(accs[i].Places!=0) accs[i].Row["places"]=accs[i].Places;
            return result;
        }
    }
}
```