# BuildingViewsDetails.cs (act)

- C# file: `Unity/Assets/Simulation/Native/BuildingViewsDetails.cs`
- JavaScript reference: `ui/screens/building.js`
- Model: claude-opus-5-5 (high effort); 36176 tokens in, 20821 out, about $0.56
- Prompt: first version (performance, allocation-light)
- Result: candidate not applied and not parity-checked.

---

1. **Changes**

- **`Bloc`**: when `blocs` is a `JArray`, the first-match search is now a plain `foreach`. This removes the LINQ iterator and the closure delegate. Any other token type still goes through the original `OfType().FirstOrDefault()`, so exceptions are unchanged.
- **`Effects`**: the `politicsConstants.PRINCIPLES.GROUPS` token is looked up once, the first time a principle is reached, instead of once per principle.
- **`Inputs`**: the closure-capturing local `Slice` is replaced by a static helper that takes the column array directly.
- **`Inputs`**: each `w.Column(...)` result (price, sales, demand, base, wage) is fetched once, on first use, instead of once per owned state.
- **`Inputs`**: the services column already read to compute `nk` is reused instead of calling `w.Column(price)` again for every state.
- **`Inputs`**: `w.Data["states"]["rows"]` is looked up once, on first use.
- **`Locks`**: `t.Has("techs")` and `t["techs"]` are read once instead of once per row and per tech check.
- **`Locks`**: `w.State["nations"]["tech"]` is cached on first use.
- **`Locks`**: `needs.Values<string>().All(Knows)` becomes an early-exit loop. This removes the delegate and closure heap allocation for every row; the short-circuit order is the same.
- **`Locks`**: the `{"methods","methodsteps"}` array is now a static field instead of being allocated on every call.
- **`Read`**: `NativeData.Tables(w.Data)` is fetched once, the first time a building needs it, instead of once per building.
- **`Read`**: `Flag(b,"plot")` and `Flag(b,"closed")` are evaluated once per building instead of twice.
- **`Read`**: `b["acct"]` is looked up once instead of twice.
- **`Read`**: the subsidy list is turned into a `string[]` once, on first need, when every entry is a string `JValue`. The per-building `Values<string>().Contains` LINQ call is replaced by an ordinal loop. Any other list shape falls back to the original LINQ call.

2. **Risks**

- **GROUPS cache in `Effects`**: results only differ if `w.Data["politicsConstants"]` is replaced while a consumer is part-way through enumerating `Effects`. Game data is static, so this is not expected.
- **Column caching in `Inputs`**: this assumes `w.Column(token)` is deterministic and has no side effects for the same token while `Inputs` runs, which writes nothing to State.
  - It also assumes `Column` returns a `System.Array`. That is a compile-time assumption, implied by the existing `.Length` and `.GetValue` usage.
- **Tech caching in `Locks`**: this assumes `t.Has`, `t["techs"]` and the `State["nations"]["tech"]` lookup are pure.
- **Tables caching in `Read`**: this assumes `NativeData.Tables(w.Data)` returns equivalent tables on every call and that `Offers` does not replace `w.Data` mid-loop.
- **Flag caching in `Read`**: this assumes `Flag` is a pure read. Only `copy` is written between the two original evaluations.
- **Subsidy snapshot in `Read`**: the list's string entries are captured on first use. Results would differ only if `Offers`, `Restore` or `Project` mutated `state.fiscal.fullSubsidy` during the buildings loop.

3. **Optimised file**

```csharp
using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class BuildingViews
    {
        static readonly string[] LockTableNames={"methods","methodsteps"};

        static JObject Bloc(NativeWorld w,int n)
        {
            var d=w.State["diplo"] as JObject;
            int leader=(int)At(w,d?["union"],n,-1);
            if(leader<0) return null;
            var blocs=d["blocs"];
            if(blocs is JArray arr)
            {
                foreach(var item in arr)
                    if(item is JObject b && (int)b["leader"]==leader) return b;
                return null;
            }
            return blocs.OfType<JObject>().FirstOrDefault(b=>(int)b["leader"]==leader);
        }

        static IEnumerable<(string text,double amount)> Effects(NativeWorld w,int n,string field)
        {
            if(!(Bloc(w,n)?["principles"] is JObject principles)) yield break;
            JToken groups=null;
            bool haveGroups=false;
            foreach(var entry in principles.Properties())
            {
                int level=(int)entry.Value;
                if(!haveGroups)
                {
                    groups=w.Data["politicsConstants"]["PRINCIPLES"]["GROUPS"];
                    haveGroups=true;
                }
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

        // Same result as subsidies.Values<string>().Contains(type); the fast path is used only when every entry is a string JValue.
        static bool SubsidyListed(JArray subsidies,string type,ref string[] cache,ref bool scanned)
        {
            if(!scanned)
            {
                scanned=true;
                var arr=new string[subsidies.Count];
                for(int k=0;k<arr.Length;k++)
                {
                    if(subsidies[k] is JValue v && v.Value is string s) arr[k]=s;
                    else { arr=null; break; }
                }
                cache=arr;
            }
            if(cache==null) return subsidies.Values<string>().Contains(type);
            for(int k=0;k<cache.Length;k++)
                if(string.Equals(cache[k],type)) return true;
            return false;
        }

        static JArray SliceColumn(Array values,int offset,int count)
        {
            var result=new JArray();
            for(int j=0;j<count;j++) result.Add(new JValue(values.GetValue(offset+j)));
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
            Array servicesCol=null;
            int nk=0;
            if(price is JObject)
            {
                servicesCol=w.Column(price);
                nk=servicesCol.Length/ns;
            }
            Array priceCol=null,salesCol=null,demandCol=null,wageCol=null,baseCol=null;
            JToken rows=null;
            for(int i=0;i<ns;i++) if(Nation(w,i)==n)
            {
                if(rows==null) rows=w.Data["states"]["rows"];
                var row=rows[i];
                if(priceCol==null) priceCol=w.Column(m["price"]);
                var priceSlice=SliceColumn(priceCol,i*ng,ng);
                if(salesCol==null) salesCol=w.Column(m["sellOrd"]??m["supply"]);
                var salesSlice=SliceColumn(salesCol,i*ng,ng);
                if(demandCol==null) demandCol=w.Column(m["demand"]);
                var demandSlice=SliceColumn(demandCol,i*ng,ng);
                var servicesSlice=nk>0?SliceColumn(servicesCol,i*nk,nk):new JArray();
                var inputs=new JObject { ["price"]=priceSlice,["sales"]=salesSlice,
                    ["demand"]=demandSlice,["services"]=servicesSlice,
                    ["yield"]=At(w,x["states"]["fertility"],i,(double?)row["farmYield"]??(double?)row["fertility"]??1) };
                if(wageCol==null) wageCol=w.Column(x["labour"]["wage"]);
                inputs["wages"]=SliceColumn(wageCol,i*np,prof);
                inputs["workers"]=At(w,x["labour"]["wage"],i*np+(int)lp["generic"]);
                if(m["base"] is JObject)
                {
                    if(baseCol==null) baseCol=w.Column(m["base"]);
                    inputs["basis"]=SliceColumn(baseCol,i*ng,ng);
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
            bool hasTechs=t.Has("techs");
            var techs=hasTechs?t["techs"]:default;
            JToken techTok=null;
            bool Knows(string id)
            {
                int i=techs.IndexOf(id);
                if(i<0) return false;
                if(techTok==null) techTok=w.State["nations"]["tech"];
                return At(w,techTok,n*techs.Count+i)==1;
            }
            bool AllKnown(JArray needs)
            {
                foreach(string need in needs.Values<string>())
                    if(!Knows(need)) return false;
                return true;
            }
            foreach(string table in LockTableNames)
            foreach(var row in w.Data[table]?["rows"] as JArray ?? new JArray())
            {
                string id=(string)row["id"];
                bool locked=row["principle"] is JObject rule && ((int?)principles?[(string)rule["group"]]??0)<(int)rule["level"];
                if(hasTechs)
                {
                    bool techLocked=Flag(row,"openTech");
                    if(!techLocked && !Flag(row,"start") && row["needs"] is JArray needs) techLocked=!AllKnown(needs);
                    locked|=techLocked;
                }
                if(locked)
                {
                    string text=(string)row["needsText"];
                    locks[id]=string.IsNullOrEmpty(text)?"Requires research":text;
                }
                else if(table=="methodsteps" && w.State["politics"] is JObject politics && row["forbiddenBy"] is JArray forbidden)
                    foreach(string law in forbidden)
                    {
                        var r=t.Find("laws",law);
                        int group=groups.IndexOf((string)r?["group"]);
                        if(group>=0 && At(w,politics["law"],n*groups.Count+group)==(int)r["order"]-1)
                        { locks[id]="Forbidden by "+(string)r["name"]; break; }
                    }
            }
            return locks;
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
            string[] subsidyTypes=null;
            bool subsidyScanned=false;
            // typed from NativeData.Tables without calling it; filled on first use
            bool tablesReady=false;
            var tables=false?NativeData.Tables(w.Data):default;
            foreach(JObject b in w.State["buildings"]) if(Nation(w,(int)b["state"])==n)
            {
                var copy=(JObject)b.DeepClone();
                NativeFirms.SoleOwner.Restore(b,copy);
                BuildingMetrics.Project(b,copy,BuildingMetrics.Field.StaffFill);
                BuildingMetrics.Project(b,copy,BuildingMetrics.Field.Run);
                var acct=b["acct"];
                if(acct?.Annotation<WeeklyAccount>()!=null)copy["acct"]=WeeklyAccount.View(acct);
                string type=(string)b["type"];
                bool plot=Flag(b,"plot");
                bool closed=Flag(b,"closed");
                copy["subsidised"]=!plot && !closed && type!="construction" &&
                    ((bool?)b["subsidyOrder"]??SubsidyListed(subsidies,type,ref subsidyTypes,ref subsidyScanned));
                if(!closed && !plot && !Has(b["into"]) && !Fixed(type))
                {
                    if(!tablesReady){ tables=NativeData.Tables(w.Data); tablesReady=true; }
                    if(!Flag(tables.Find("buildings",type),"public"))
                        Offers(w,n,b,copy);
                }
                list.Add(copy);
            }
            view["directory"]=IndustryDirectory.Facts(w,n);
            view["buildings"]=list;
            view["methodInputs"]=Inputs(w,n);
            view["methodLocks"]=Locks(w,n);
            var seen=new HashSet<int>();
            var ids=new JArray();
            foreach(var site in w.State["sites"] as JArray ?? new JArray())
                if(site["retool"] is JObject r && !Flag(site,"done") && !Flag(site,"abandoned") && seen.Add((int)r["b"]))
                    ids.Add(w.State["buildings"][(int)r["b"]]["id"]);
            view["retooling"]=ids;
        }
    }
}
```