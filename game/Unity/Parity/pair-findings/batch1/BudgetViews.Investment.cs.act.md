# BudgetViews.Investment.cs (act)

- C# file: `Unity/Assets/Simulation/Native/BudgetViews.Investment.cs`
- JavaScript reference: `ui/screens/money/invest.js`
- Model: claude-opus-5-5 (high effort); 11132 tokens in, 12514 out, about $0.29
- Prompt: first version (performance, allocation-light)
- Result: candidate not applied and not parity-checked.

---

1. **Changes**
- **`Coming`, state count:** `Count(w,"nStates")` is now read once instead of on every loop test. It is a pure lookup that does not change inside the loop.
- **`Coming`, nation token:** `w.State["states"]["nation"]` is looked up once, and only when there is at least one state. That is where the original first read it.
- **`Coming`, made flows:** `w.State["flows"]["made"]` is looked up on first use, at the same point the original first evaluated it. This keeps the same failure point if the path is missing.
- **`Coming`, goods rows:** `w.Data["goods"]["rows"]` is looked up lazily on the first non-zero good.
- **`Coming`, row index:** `s*goods` is computed once per state instead of twice per good.
- **`Coming`, sorting:** the LINQ `OrderByDescending` is replaced by an `Array.Sort` of indices. The sort key is the stored `double`, not re-read from the `JObject`. Ties break on original position, so the order is identical to LINQ's stable sort, including NaN handling via `double.CompareTo`.
- **`Sites`, key list:** the per-site `new[]{...}` key array is now a static readonly array.
- **`Sites`, empty array:** the `?? new JArray()` allocation is replaced by a type check.
- **`Sites`, labour tokens:** `labour["crewFill"]` is read once. `labour["fillProd"]`, the `hands` profession index and `w.Column(labour["wp"]).Length` are computed once, on first need, instead of per site.
- **`Sites`, sorting:** the LINQ `OrderByDescending.ThenBy` is replaced by an index sort. The `frac` keys are kept from computation. The `(int)row["id"]` keys are converted for every row after the loop, as LINQ does, so any conversion error happens at the same point. Ties break on position.
- **`Returns`, nation token:** `w.State["states"]["nation"]` is looked up once, lazily, at the point the original first evaluated it.
- **`Returns`, key list:** the per-candidate key array is now a static readonly array.
- **`Returns`, places counter:** `places` is kept in an `int` list and written to the row once at the end. This avoids a property lookup, an unbox and a `JValue` allocation per candidate. The property already exists from row creation, so its position in the JSON is unchanged. Rows whose count stays 0 keep their original 0 value.
- **Usings:** removed `using System.Linq`, which is no longer used.

2. **Risks**
- **`w.Column` call count:** `w.Column(labour["wp"])` is now called once per `Sites` call instead of once per qualifying site. This is identical as long as `Column` returns the same length for the same token, which is true of any column reader. If it had side effects that depended on how often it is called, that would differ.
- All other changes: none.

3. **Optimised file**
```csharp
using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class BudgetViews
    {
        static readonly string[] InvestSiteKeys={"id","type","state","nation","size","weeks","age","stall"};
        static readonly string[] InvestReturnKeys={"ret","hurdle","exp","cost","raw","signal","coming"};

        static JArray Coming(NativeWorld w,int n)
        {
            if(!((w.State["invest"] as JObject)?["pipeline"] is JObject pipeline)) return new JArray();
            int goods=Count(w,"nGoods");
            var pipe=new double[goods]; var made=new double[goods];
            int states=Count(w,"nStates");
            if(states>0)
            {
                JToken nation=w.State["states"]["nation"];
                JToken madeFlow=null; bool haveMade=false;
                for(int s=0;s<states;s++)
                {
                    if(V(w,nation,s)!=n) continue;
                    int b=s*goods;
                    for(int g=0;g<goods;g++)
                    {
                        pipe[g]+=V(w,pipeline,b+g);
                        if(!haveMade) { madeFlow=w.State["flows"]["made"]; haveMade=true; }
                        made[g]+=V(w,madeFlow,b+g);
                    }
                }
            }
            var rows=new JObject[goods<0?0:goods]; var keys=new double[rows.Length]; int count=0;
            JToken goodRows=null; bool haveRows=false;
            for(int g=0;g<goods;g++)
            {
                double value=made[g]>0?pipe[g]/made[g]:pipe[g]>0?-1:0;
                if(value!=0)
                {
                    if(!haveRows) { goodRows=w.Data["goods"]["rows"]; haveRows=true; }
                    rows[count]=new JObject {["id"]=goodRows[g]["id"],["value"]=value};
                    keys[count]=value==-1?1e9:value;
                    count++;
                }
            }
            var result=new JArray();
            if(count==0) return result;
            var idx=new int[count];
            for(int i=0;i<count;i++) idx[i]=i;
            if(count>1)
                Array.Sort(idx,(a,b)=>{ int c=keys[b].CompareTo(keys[a]); return c!=0?c:a.CompareTo(b); });
            for(int i=0;i<count;i++) result.Add(rows[idx[i]]);
            return result;
        }
        static JArray Sites(NativeWorld w,int n)
        {
            var rows=new List<JObject>(); var fracs=new List<double>(); var labour=w.State["labour"] as JObject;
            if(w.State["sites"] is JArray siteArr)
            {
                JToken crewFill=labour?["crewFill"];
                bool useProd=labour!=null && !(crewFill is JObject);
                bool handsDone=false; int? handsVal=null;
                bool prodDone=false; JToken fillProd=null; int wpLen=0;
                foreach(var s in siteArr)
                {
                    if((int)s["nation"]!=n || (bool?)s["done"]==true || (bool?)s["abandoned"]==true) continue;
                    var row=new JObject();
                    var siteKeys=InvestSiteKeys;
                    for(int k=0;k<siteKeys.Length;k++)
                    {
                        string key=siteKeys[k];
                        var t=s[key];
                        if(t!=null) row[key]=t;
                    }
                    double frac=(double?)s["crewWeeks"]>0?(double)s["workDone"]/(double)s["crewWeeks"]:1;
                    row["frac"]=frac;
                    row["stuck"]=(int?)s["stuck"]??0; row["priority"]=s["priority"]??0;
                    row["want"]=s["want"] as JObject??new JObject();
                    row["cp"]=new JObject {["bought"]=(double?)s["cpLast"]??0,["own"]=(double?)s["ownLast"]??0};
                    row["pub"]=(int?)s["ownerType"]==4 && (string)s["purpose"]=="state"?1:0;
                    int state=(int)s["state"];
                    double crew=V(w,crewFill,state,1);
                    if(useProd)
                    {
                        if(!handsDone) { handsVal=(int?)w.Data["professions"]?["index"]?["hands"]; handsDone=true; }
                        if(handsVal is int hands)
                        {
                            if(!prodDone) { fillProd=labour["fillProd"]; wpLen=w.Column(labour["wp"]).Length; prodDone=true; }
                            crew=V(w,fillProd,state*wpLen+hands,1);
                        }
                    }
                    row["crew"]=crew;
                    rows.Add(row); fracs.Add(frac);
                }
            }
            int count=rows.Count;
            var result=new JArray();
            if(count==0) return result;
            var fr=fracs.ToArray();
            var ids=new int[count];
            for(int i=0;i<count;i++) ids[i]=(int)rows[i]["id"];
            var idx=new int[count];
            for(int i=0;i<count;i++) idx[i]=i;
            if(count>1)
                Array.Sort(idx,(a,b)=>{
                    int c=fr[b].CompareTo(fr[a]); if(c!=0) return c;
                    c=ids[a].CompareTo(ids[b]); return c!=0?c:a.CompareTo(b);
                });
            for(int i=0;i<count;i++) result.Add(rows[idx[i]]);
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
            JToken nation=null; bool haveNation=false;
            foreach(var b in w.State["buildings"])
            {
                if((bool?)b["closed"]==true || (bool?)b["mothballed"]==true) continue;
                if(!haveNation) { nation=w.State["states"]["nation"]; haveNation=true; }
                if(V(w,nation,(int)b["state"])==n && (double)b["capacity"]>Math.Max(0,(double?)b["moth"]??0))
                    active.Add((string)b["type"]);
            }
            var by=new Dictionary<string,int>();
            var rowList=new List<JObject>(); var places=new List<int>();
            // Forecast calculations can create temporary caches. Keep them off the live world.
            var preview=NativeInvestment.ReportFork(w);
            var returnKeys=InvestReturnKeys;
            foreach(JObject c in NativeInvestment.Candidates(preview,new JArray(),new JObject(),n,n))
            {
                string hold=(string)NativeInvestment.PrivateQuote(preview,n,c)["why"],type=(string)c["type"];
                var u=c["perUnit"];
                double gap=(double)u["ret"]-(double)u["hurdle"];
                JObject row;
                if(!by.TryGetValue(type,out int idx))
                {
                    row=new JObject {["type"]=type,["places"]=0,["has"]=active.Contains(type)};
                    idx=rowList.Count;
                    by[type]=idx;
                    rowList.Add(row); places.Add(0);
                    result.Add(row);
                }
                else row=rowList[idx];
                if(string.IsNullOrEmpty(hold)) places[idx]++;
                var g0=row["gap"];
                if(g0!=null && gap<=(double)g0) continue;
                row["state"]=c["state"]; row["hold"]=hold; row["reason"]=Hold(hold);
                NativeWorld.Put(row,"gap",gap);
                for(int k=0;k<returnKeys.Length;k++)
                {
                    string key=returnKeys[k];
                    var t=u[key];
                    if(t!=null) { row.Remove(key); row[key]=t; }
                }
            }
            for(int i=0;i<rowList.Count;i++)
                if(places[i]!=0) rowList[i]["places"]=places[i];
            return result;
        }
    }
}
```