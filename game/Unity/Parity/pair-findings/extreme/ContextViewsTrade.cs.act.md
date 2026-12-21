# ContextViewsTrade.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ContextViewsTrade.cs`
- JavaScript reference: `ui/kit/ctxmenu.js`
- Model: claude-opus-5-5 (high effort); 16369 tokens in, 9701 out, about $0.26
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

This is right-click menu code, so the gains are per-call constant factors. Nothing here is asymptotic. The cost of each method is dominated by building `JObject`/`JArray` results and by `world.Column` lookups. Those cannot change without changing the output shape.

1. **`Country` truce check** (allocations / hot-path restructuring). `d["wars"].Any(lambda)` captured `other`, which forced a heap closure (display class) for the whole method, plus a delegate and an enumerator. It is replaced by a plain loop, with an indexed fast path when `wars` is a `JArray`. Each war's `"a"` is read once. `"b"` is read only when `a` matches `me` or `other`, exactly as the original short-circuit did. Estimated 1.3–2× for the war check, about 10–20% for `Country` overall when there are many wars (unmeasured).
2. **`Country` embargo lookup** (algorithmic, 2 passes → 1). `FirstOrDefault` followed by `JArray.IndexOf` (a reference search) is now one indexed pass that records the match index. This also drops the `new JArray()` fallback, the lambda and the LINQ enumerator. About 2× for this lookup (unmeasured).
3. **`Tariff` per-step allocations** (allocations).
   - `new[]{0,.25,.5,1}` was allocated on every one of the 7 steps; it is now a static array.
   - `new[]{"Free Trade",...}` was allocated on every call; it is now a static array.
   - `"tariff"+suffix`, `"tariff"+suffix+"Wk"` and `"duty"+suffix` were built at runtime; they are now constant strings chosen by direction.
   - Estimated 5–15% for `Tariff` (unmeasured).
4. **`Duty` dutiable test** (allocations / data layout). The per-call `new[]{...}.Contains(good)` (array allocation plus LINQ) is now a `switch` on the string, which uses the same ordinal equality and also returns false for null. The `f?["on"]` lookup is hoisted, and the `pct` string is formatted only when it is used (`rate>0`). Estimated 5–10% for `Duty` (unmeasured).
5. **`Known` / `Country` repeated lookups** (hot-path hoisting). `t["techs"]`, `state["nations"]["tech"]` and `t["nations"]` are each fetched once instead of two or three times. Evaluation order is unchanged: the tech token is still read only after the `Has` and `Count==0` checks. About 1.1× for those methods (unmeasured).

## Risks

- **War check:** if `d["wars"]` is missing, the original threw `ArgumentNullException` from LINQ. The new code throws the same `ArgumentNullException("source")` explicitly. Element order, the casts and their exceptions are all preserved.
- **Embargo lookup:** `JArray.IndexOf` matches by reference. A token can sit in only one container slot, so the first match found by the loop has the same index the original returned.
- **Cached `t["…"]` / `state["nations"]` lookups:** these assume the indexers have no side effects and return the same value when read again within a call, as every caller already relies on. No other behavioural change.

```csharp
using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ContextViews
    {
        sealed partial class Menu
        {
            double At(JToken field,int index,double fallback=0)
            {
                if(field is JArray a) return index>=0 && index<a.Count?(double)a[index]:fallback;
                if(!(field is JObject)) return fallback;
                var array=world.Column(field);
                return index>=0 && index<array.Length?NativeWorld.NumberAt(array, index):fallback;
            }
            static string Money(double x)=>StatusViews.Format(x,"money");
            static string Pct(double x)=>StatusViews.Format(x,"pct");

            // Same semantics as wars.Any(x=>((int)x["a"]==me&&(int)x["b"]==other)||((int)x["a"]==other&&(int)x["b"]==me)),
            // without the closure / delegate / LINQ enumerator. "b" is read only when "a" matches, as the short-circuit did.
            bool AtWar(JToken wars,int other)
            {
                if(wars==null) throw new ArgumentNullException("source");
                if(wars is JArray arr)
                {
                    for(int i=0;i<arr.Count;i++)
                    {
                        var x=arr[i];
                        int a=(int)x["a"];
                        if(a!=me && a!=other) continue;
                        int b=(int)x["b"];
                        if((a==me&&b==other)||(a==other&&b==me)) return true;
                    }
                    return false;
                }
                foreach(var x in wars)
                {
                    int a=(int)x["a"];
                    if(a!=me && a!=other) continue;
                    int b=(int)x["b"];
                    if((a==me&&b==other)||(a==other&&b==me)) return true;
                }
                return false;
            }

            void Country(string id)
            {
                var nationIds=t["nations"];
                int other=nationIds.IndexOf(id);
                var d=state["diplo"];
                void Send(string label,string ic,string tip,string kind,JObject args)
                {
                    var row=Item(label,ic,Action("send",new JObject {["kind"]=kind,["args"]=args}));
                    row["tip"]=tip; items.Add(row);
                }
                if(other>=0 && d is JObject)
                {
                    int index=me*nationIds.Count+other;
                    double rel=At(d["rel"],index,double.NaN);
                    bool active=At(d["embassy"],index)==1;
                    if(active||NativeDiplomacy.CheckEmbassy(world,me,other)==null)
                    {
                        string cost=Money(NativeDiplomacy.EmbassyCost(world,me))+" a week";
                        string tip="An embassy lifts relations by 0.21 a week, up to +50 in all, for "+cost+"; the goodwill earned stays when it ends.";
                        if(active) Send("Recall embassy","close","Stop paying "+cost+". The goodwill earned stays. "+tip,"recallEmbassy",Action("to",id));
                        else Send("Improve relations","diplomacy",tip,"improveRelations",Action("to",id));
                    }
                    bool Propose(string kind,int need,bool held,string label,string ic,string tip)
                    {
                        if(held||!(rel>=need)) return false;
                        var code=NativeDiplomacy.CheckPropose(world,me,other,kind);
                        if(code!=null && code!="relations") return false;
                        Send("Propose "+label,ic,tip,"proposeAgreement",new JObject {["to"]=id,["kind"]=kind});
                        return true;
                    }
                    var level=At(d["agree"],index);var ally=At(d["ally"],index);
                    if(!Propose("pact",40,level==2,"Trade Agreement","trade","Tariffs between you cut to ×0.4 both ways."))
                        Propose("treaty",20,level==1||level==2,"Treaty","scroll","Tariffs between you cut to ×0.7 both ways.");
                    if(!Propose("alliance",60,ally==2,"Alliance","diplomacy","A full alliance: relations rise (+30 to the relations target) and your claim power joins theirs."))
                        Propose("guarantee",40,ally>0,"Guarantee","shield","You guarantee their independence: relations rise (+25 to the relations target) and claims on them are harder.");
                    if(rel>=-40 && AtWar(d["wars"],other))
                        Send("Truce","diplomacy","Offer a truce: ends the tariff war if they accept (relations −40 or more).","truce",Action("with",id));
                }
                var overrides=state["trade"]?["overrides"] as JArray;
                int ownIndex=-1;
                if(overrides!=null)
                {
                    for(int i=0;i<overrides.Count;i++)
                    {
                        var o=overrides[i];
                        if((string)o["kind"]=="embargo"&&(string)o["nation"]==nation&&(string)o["target"]==id&&((int?)o["until"]??week+1)>week)
                        { ownIndex=i; break; }
                    }
                }
                if(ownIndex>=0) Send("Lift embargo","barred-gate","Lift your embargo: trade with them may open again.","override",Action("cancel",ownIndex));
                else Send("Embargo","barred-gate","Stops all trade with them for 26 weeks; relations target −35 while it lasts. Lift or renew it on the Trade screen.",
                    "override",new JObject {["kind"]="embargo",["target"]=id});
            }

            bool Known(string tech)
            {
                if(!t.Has("techs")) return true;
                var techs=t["techs"];
                if(techs.Count==0) return true;
                var techTok=state["nations"]["tech"];
                if(techTok==null) return true;
                int i=techs.IndexOf(tech);
                return i>=0 && At(techTok,me*techs.Count+i)==1;
            }
            static bool Dutiable(string good)
            {
                switch(good)
                {
                    case "sugar": case "tea": case "coffee": case "tobacco": case "liquor": case "wine": return true;
                    default: return false;
                }
            }
            JObject Duty(string good,int g,string name)
            {
                if(!Dutiable(good))
                    return Item("Add Consumption Tax","tax",null,"not dutiable");
                var f=state["fiscal"];
                var onTok=f?["on"];
                bool on=At(onTok,me*5+2)==1;
                if(onTok!=null && !(t.Has("techs")?Known("T-28"):At(f["testTech"],me*5+2,1)==1))
                    return Item("Add Consumption Tax","tax",null,"locked: needs a technology");
                double rate=g<0?0:At(f?["duty"],me*t["goods"].Count+g);
                if(rate>0)
                {
                    string pct=Math.Floor(rate*100+.5)+"%";
                    var rem=Item("Remove Consumption Tax ("+pct+")","tax",
                        Action("duty",new JObject {["good"]=good,["rate"]=0}));
                    rem["tip"]=on?"Ends the "+pct+" duty on "+name+" that households pay":
                        "Consumption duties are switched off in Money → Budget; this clears the "+pct+" rate set on "+name;
                    return rem;
                }
                var item=Item("Add Consumption Tax (10%)","tax",
                    Action("duty",new JObject {["good"]=good,["rate"]=.1}));
                item["tip"]="A 10% duty on what households spend on "+name+(on?"":". Consumption duties are switched off: switch them on in Money → Budget for it to be collected");
                return item;
            }
            static readonly string[] StepNames={"Maximum Subventions","High Subventions","Low Subventions","No Tariffs or Subventions","Low Tariffs","High Tariffs","Maximum Tariffs"};
            static readonly string[] LawNames={"Free Trade","Mercantilism","Protectionism"};
            static readonly double[] StepFracs={0,.25,.5,1};
            JObject Tariff(string good,int g,bool import)
            {
                var nations=state["nations"];
                string dir=import?"import":"export";
                string levelKey=import?"tariffImp":"tariffExp",weekKey=import?"tariffImpWk":"tariffExpWk",dutyKey=import?"dutyImp":"dutyExp";
                int law=(int)At(nations["tariffLevel"],me),index=me*t["goods"].Count+g;
                string label=LawNames[law];
                int current=(int)At(nations[levelKey],index),start=(int)At(nations[weekKey],index,-1000000);
                bool cooling=start>-1000000 && week-start<13,locked=cooling && week-start>1;
                double net=At(nations[dutyKey],index);
                var steps=new JArray();
                string lockedOff=locked?"Locked until week "+(start+13):null;
                for(int level=-3;level<=3;level++)
                {
                    double cap=law==0&&level>0?0:law==1&&(import==(level<=0))?.2:.5;
                    double frac=StepFracs[Math.Abs(level)];
                    string off=locked?lockedOff:level!=0&&cap==0?label+" allows no "+dir+(level>0?" tariffs":" subventions"):null;
                    string name=StepNames[level+3];
                    steps.Add(new JObject {["level"]=level,["name"]=name,["icon"]=level<0?"push-arrow":level>0?"tax":"cross",
                        ["tone"]=level<0?"pos":level==0?"neutral":level==3?"neg":"warn",["frac"]=frac,["pressed"]=level==current,["off"]=off,
                        ["tip"]=name+(off!=null&&current!=level?". "+off:level==0?"":": "+Pct(cap*frac)+" ("+label+" cap "+Pct(cap)+")")});
                }
                return new JObject {["tariff"]=dir,["good"]=good,["flow"]=Math.Abs(net)>.0005?(net>0?"+":"−")+Money(Math.Abs(net)):"",
                    ["lock"]=locked?Math.Max(1,start+13-week)+"w":cooling?"Undo until week "+(start+1):"",["steps"]=steps};
            }
        }
    }
}
```