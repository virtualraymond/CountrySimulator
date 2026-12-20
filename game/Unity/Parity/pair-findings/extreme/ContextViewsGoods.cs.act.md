# ContextViewsGoods.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ContextViewsGoods.cs`
- JavaScript reference: `ui/kit/ctxmenu.js`
- Model: claude-opus-5-5 (high effort); 15880 tokens in, 16642 out, about $0.40
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Fused output and input passes into one `AddTypes(good, roleA, roleB)` call** (algorithmic complexity). The old code ran `AddTypes` twice, so every `methods` and `methodsteps` row, every site, every fiscal queue entry and every building was read twice. Now each is read once and checked for both roles in the same pass. Rows that match both roles work out their missing techs once. Estimate (unmeasured): about 1.8–2× for the "Produced in / Consumed in" part of the menu, which is nearly all of the work in `Good`.

2. **Shared `coming` map and one building scan** (algorithmic complexity / hot-path restructuring). Each building's method string is split once and tested against both roles' `via` sets. This gives the same result as before: for each (type, state), the first eligible building takes the queued levels whichever role it serves, exactly as the two separate passes did. Estimate (unmeasured): about 2× for that loop.

3. **LINQ and closures replaced with plain loops** (allocations). This covers `Any`, `Concat`, `Distinct`, `Where`, `ToArray`, `Select`, `OrderBy`/`ThenBy*` and the pin check. They are replaced by `foreach` over `IEnumerable<JToken>`, a small `HashSet` for the distinct check, and a stable `Array.Sort` that breaks ties on insertion index. Each row no longer allocates delegates, iterators or temporary arrays. Estimate (unmeasured): about 1.3–1.5× on the per-row scan.

4. **Building-table lookups cached per call** (data layout / caching). `t.Find("buildings", id)` was called once for `unlockTechs` and again for `name`, per row and per role. It is now memoised in a dictionary for the duration of the call. Estimate (unmeasured): about 1.2× if `Find` scans; negligible if it is already indexed.

5. **Name comparer cached in a static field** (allocations). `StringComparer.Create(CultureInfo.GetCultureInfo("en-US"), false)` was built on every call. Estimate (unmeasured): small, roughly 1–2 µs per call.

6. **Small hoists** (hot-path restructuring). The recipe keys are fixed strings (`"outputs"`/`"inputs"`), `t["nations"][me]` is read once, and `x["state"]` is cast once in the pin check. Estimate (unmeasured): negligible.

## Risks

- **Change 1, malformed data only.** If table or state data is malformed enough to throw during the input part, the output section would previously already have been appended to `items` before the exception. Now nothing is appended. The same exception type is still thrown at the same data, so only the partial state of an already-failed menu differs.
- **Change 4.** This assumes `t.Find` is a pure lookup and tables do not change during one menu build. That is true for menu construction.
- **Divergences from the JS reference, left unchanged on purpose.** These already exist in the original C#. Fixing them would change the current saved and visible output, and tests or callers elsewhere may depend on it, so they would need coordinated changes:
  - The "Prices on the map" item is missing.
  - The `off` text lacks the `|| 'a technology'` fallback.
  - The tech-name fallback is `Name()` rather than `words()`.
  - Tariff gating is different.
  - The pinned check uses `hit["pins"]` rather than `env.watched`.

## Optimised file

```csharp
using System;
using System.Linq;
using System.Globalization;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ContextViews
    {
        sealed partial class Menu
        {
            void Good(string good,string sid)
            {
                int g=t["goods"].IndexOf(good);
                var nation=t["nations"][me];
                string name=Name("goods",good),home=(string)nation["name"];
                title=home==null?name:name+" in the "+home+" market";
                icon="g-"+good;
                var args=Action("good",good);
                if(!string.IsNullOrEmpty(sid)) args["state"]=sid;
                items.Add(Item("Information"+(string.IsNullOrEmpty(sid)?"":" in "+Name("states",sid)),"info",Open("good",args)));
                int cap=t["states"].IndexOf((string)nation["capital"]??"");
                if(cap<0) cap=Array.IndexOf(owners,me);
                string at=sid??(cap>=0?(string)t["states"][cap]["id"]:null);
                if(!string.IsNullOrEmpty(at))
                {
                    bool pinned=false;
                    JToken pins=hit["pins"];
                    if(pins!=null)
                    {
                        foreach(var x in (IEnumerable<JToken>)pins)
                        {
                            if((string)x["route"]=="good"&&(string)x["id"]==good)
                            {
                                string ps=(string)x["state"];
                                if(string.IsNullOrEmpty(ps)||ps==at) { pinned=true; break; }
                            }
                        }
                    }
                    items.Add(Item(pinned?"Unpin from Outliner":"Pin to Outliner","pin",Action(pinned?"unwatch":"watch",
                        new JObject {["kind"]="price",["state"]=at,["good"]=good})));
                }
                items.Add(Duty(good,g,name));
                items.Add(Item("Routes carrying it","wagon",Open("trade",new JObject {["tab"]="routes",["good"]=good})));
                items.Add(Item("Guarantee supply or ban exports","shield",Open("trade",new JObject {["tab"]="overrides",["good"]=good})));
                bool service=t.Has("services")?t["services"].IndexOf(good)>=0:(string)t.Find("goods",good)?["kind"] is "service" or "freight";
                if(g>=0 && !service && state["nations"]["tariffImp"] is JObject)
                {
                    items.Add(Rule("Tariffs"));
                    items.Add(Tariff(good,g,true));items.Add(Tariff(good,g,false));
                }
                AddTypes(good,"output","input");
            }
            sealed class TypeInfo
            {
                public string Id,Name;
                public string[] Needs;
                public int Levels,Coming,Order;
                public bool Locked=>Needs.Length>0;
            }
            static bool Present(JToken value)=>value!=null && value.Type!=JTokenType.Null;

            static readonly StringComparer NameOrder=StringComparer.Create(CultureInfo.GetCultureInfo("en-US"),false);
            static readonly Comparison<TypeInfo> TypeOrder=CompareTypes;
            static int CompareTypes(TypeInfo a,TypeInfo b)
            {
                int c=a.Locked.CompareTo(b.Locked);
                if(c!=0) return c;
                c=(b.Levels+b.Coming).CompareTo(a.Levels+a.Coming);
                if(c!=0) return c;
                c=NameOrder.Compare(a.Name,b.Name);
                if(c!=0) return c;
                return a.Order.CompareTo(b.Order);   // stable: dictionary insertion order, as LINQ OrderBy kept it
            }
            static string RecipeKey(string role)=>role=="output"?"outputs":role=="input"?"inputs":role+"s";
            static bool Lists(JToken recipe,string key,string good)
            {
                JToken list=recipe?[key];
                if(list==null) return false;
                foreach(var x in (IEnumerable<JToken>)list)
                    if((string)x["good"]==good&&(double?)x["qty"]>0) return true;
                return false;
            }
            static bool AnyIn(string[] parts,HashSet<string> via)
            {
                for(int i=0;i<parts.Length;i++) if(via.Contains(parts[i])) return true;
                return false;
            }

            void AddTypes(string good,string role)=>AddTypes(good,role,null);

            // One pass over methods, method steps, sites, queue and buildings for both roles; sections are emitted roleA then roleB.
            void AddTypes(string good,string roleA,string roleB)
            {
                string keyA=RecipeKey(roleA),keyB=roleB==null?null:RecipeKey(roleB);
                var typesA=new Dictionary<string,TypeInfo>();
                var viaA=new HashSet<string>();
                var typesB=roleB==null?null:new Dictionary<string,TypeInfo>();
                var viaB=roleB==null?null:new HashSet<string>();
                Dictionary<string,JToken> buildingRows=null;

                JToken BuildingRow(string id)
                {
                    if(buildingRows==null) buildingRows=new Dictionary<string,JToken>();
                    if(!buildingRows.TryGetValue(id,out var row)) { row=t.Find("buildings",id); buildingRows[id]=row; }
                    return row;
                }
                string[] Missing(JToken row,string id,bool step)
                {
                    var own=row["needs"] as JArray??new JArray();
                    JArray unlock=step?null:(BuildingRow(id)?["unlockTechs"] as JArray??new JArray());
                    List<string> missing=null;
                    HashSet<string> seen=step?null:new HashSet<string>();
                    foreach(var key in own.Values<string>())
                    {
                        if(seen!=null&&!seen.Add(key)) continue;
                        if(!Known(key)) (missing??=new List<string>()).Add(key);
                    }
                    if(unlock!=null)
                        foreach(var key in unlock.Values<string>())
                        {
                            if(!seen.Add(key)) continue;
                            if(!Known(key)) (missing??=new List<string>()).Add(key);
                        }
                    return missing==null?Array.Empty<string>():missing.ToArray();
                }
                void Register(Dictionary<string,TypeInfo> types,string id,string[] missing)
                {
                    if(!types.TryGetValue(id,out var type))
                    {
                        string name=id=="plots"?"Subsistence Farming":(string)BuildingRow(id)?["name"]??id;
                        types[id]=new TypeInfo {Id=id,Name=name,Needs=missing,Order=types.Count};
                    }
                    else if(missing.Length==0) type.Needs=missing;
                }

                for(int pass=0;pass<2;pass++)
                {
                    bool step=pass==1;
                    foreach(var row in t.Rows(step?"methodsteps":"methods"))
                    {
                        string id=(string)row["building"];
                        if(string.IsNullOrEmpty(id)||step&&((string)row["group"]=="alias"||id=="plots")) continue;
                        var recipe=step?row["delta"] as JObject:row;
                        bool inA=Lists(recipe,keyA,good);
                        bool inB=keyB!=null&&Lists(recipe,keyB,good);
                        if(!inA&&!inB) continue;
                        string rid=(string)row["id"];
                        if(inA) viaA.Add(rid);
                        if(inB) viaB.Add(rid);
                        string[] missing=Missing(row,id,step);
                        if(inA) Register(typesA,id,missing);
                        if(inB) Register(typesB,id,missing);
                    }
                }
                bool anyA=typesA.Count>0,anyB=typesB!=null&&typesB.Count>0;
                if(!anyA&&!anyB) return;

                var coming=new Dictionary<(string,int),int>();
                void Queue(JToken q)
                {
                    if((int?)q["nation"]!=me || !((int?)q["size"]>0)) return;
                    var key=((string)q["type"],(int)q["state"]);
                    coming.TryGetValue(key,out int current);
                    coming[key]=current+(int)q["size"];
                }
                foreach(var s in state["sites"]??new JArray())
                    if(!Flag(s["done"])&&!Flag(s["abandoned"])&&!Flag(s["retool"])) Queue(s);
                foreach(var q in state["fiscal"]?["queue"]??new JArray())
                    if(!((int?)q["leg"]>=0)) Queue(q);
                foreach(var b in state["buildings"])
                {
                    string id=(string)b["type"];
                    int s=(int)b["state"];
                    if(Flag(b["plot"])||id=="plots"||Present(b["into"])||owners[s]!=me) continue;
                    TypeInfo typeA=null,typeB=null;
                    bool hasA=anyA&&typesA.TryGetValue(id,out typeA);
                    bool hasB=anyB&&typesB.TryGetValue(id,out typeB);
                    if(!hasA&&!hasB) continue;
                    var key=(id,s);
                    coming.TryGetValue(key,out int pending);
                    coming.Remove(key);
                    string[] parts=((string)b["method"]??"").Split('+');
                    if(hasA&&AnyIn(parts,viaA))
                    {
                        typeA.Levels+=(int?)b["levels"]??0;
                        typeA.Coming+=pending;
                    }
                    if(hasB&&AnyIn(parts,viaB))
                    {
                        typeB.Levels+=(int?)b["levels"]??0;
                        typeB.Coming+=pending;
                    }
                }
                if(anyA) EmitTypes(typesA,good,roleA);
                if(anyB) EmitTypes(typesB,good,roleB);
            }

            void EmitTypes(Dictionary<string,TypeInfo> types,string good,string role)
            {
                items.Add(Rule(role=="output"?"Produced in":"Consumed in"));
                var list=new TypeInfo[types.Count];
                types.Values.CopyTo(list,0);
                Array.Sort(list,TypeOrder);
                for(int k=0;k<list.Length;k++)
                {
                    var type=list[k];
                    string name=type.Name;
                    bool built=type.Levels+type.Coming>0;
                    string off=null;
                    if(type.Locked)
                    {
                        var names=new string[type.Needs.Length];
                        for(int i=0;i<names.Length;i++) names[i]=Name("techs",type.Needs[i]);
                        off="needs "+string.Join(", ",names);
                    }
                    var item=Item("Expand "+name,"crane",Open("planner",new JObject {["type"]=type.Id,["good"]=good,["role"]=role}),off);
                    item["type"]=type.Id;item["name"]=name;
                    item["count"]=type.Levels+(type.Coming!=0?"+"+type.Coming:"");
                    item["dim"]=!type.Locked&&!built;
                    item["countAct"]=Open(built?"building":"planner",Action("type",type.Id));
                    item["countTip"]=built?"Your "+name+": "+type.Levels+" levels"+(type.Coming!=0?", "+type.Coming+" queued or under construction":"")+". Open them":
                        "You have no "+name+": open Construction";
                    items.Add(item);
                }
            }
        }
    }
}
```