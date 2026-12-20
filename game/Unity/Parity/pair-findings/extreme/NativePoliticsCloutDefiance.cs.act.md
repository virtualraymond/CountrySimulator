# NativePoliticsCloutDefiance.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePoliticsCloutDefiance.cs`
- JavaScript reference: `core/politics/groups.js`
- Model: claude-opus-5-5 (high effort); 20992 tokens in, 14591 out, about $0.38
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

All speedups are estimates and have not been measured.

1. **Per-type resolution cache in the g==4 production pass.** Area: algorithmic complexity / caching. Each building used to repeat 4–6 JSON lookups on static data (`data["buildings"]["index"][id]`, the rows lookup, the goods index lookup and the `classMap` lookup). Now each building type is resolved once per call and kept in an ordinal `Dictionary<string,(ok,good,cls)>`. Later buildings of the same type do one hash lookup. The full lookup sequence still runs the first time a type is seen, and a `null` type id is never cached, so the same exceptions are raised in the same order. Estimate: about 3–6× on that loop.
2. **Hoisted JSON paths in the g==4 loop.** Area: hot-path restructuring. `data["buildings"]["index"]`, `data["buildings"]["rows"]`, `data["goods"]["index"]`, `data["classMap"]` and `state["markets"]["price"]` are fetched lazily, once, and reused. `b["acct"]` is read once per building instead of twice. Each is fetched at the same point it was first evaluated before, so a missing node fails in the same place. Estimate: about 1.5–2× on top of change 1 for cache misses.
3. **Hoisted heads token in the g==3 state loop.** Area: hot-path restructuring. `scratch["politicsPin"]["heads"]` was looked up twice for each of S×P cells. It is now fetched lazily on the first matching state, and `s*P` is hoisted. Estimate: about 2× on the state/heads packet build.
4. **LINQ removed for strikes and general-strike filtering.** Area: allocations. The `Where`/`Select` closures, iterators and lazy `JArray(IEnumerable)` build are replaced by plain loops. The output arrays, their order and the predicate evaluation order are unchanged. The `ArgumentNullException` that LINQ throws on a null source is kept. Estimate: about 1.3–2× on those two packet fields, with fewer GC allocations.
5. **`Get("defiantCool",k)` read once.** Area: hot-path restructuring. The keyed lookup was done twice (early-out and packet) and is now done once; nothing mutates state between the two reads. This benefits every call, including the early return. Estimate: about 1.1–1.3× on the early-return path.
6. **Target arrays cached in the result-application loops.** Area: hot-path restructuring. The `(JArray)p["mods"]` and `(JArray)p["strikes"]` casts were redone per item and are now done lazily, once. `result["general"]` and `result["farms"]` are read once. `Scalar.Integer(result["unrest"])` is computed once, on the first farm. Estimate: small, 1.05–1.2× on result application.
7. **Window-law loop unrolled.** Area: allocations. The `new[]{"COMBINATION","WORKING_HOURS"}` array and its enumerator are gone. The per-key call order (`Law`, `Get`, then the constant lookup) is unchanged. Estimate: negligible; this path only runs on a general strike.

## Risks

- None that alter results. Values, floating-point operation order (`sums[cls] += Read*At(...)` keeps the same expression shape), RNG draw order, JSON output order and the exception points are all preserved.
- Not done, because it needs other files:
  - A precomputed nation→states index (to replace the `Country(s)==n` scan over all states) belongs in `GroupContext`/`NativeWorld`.
  - Replacing the JSON packet and `SortedDictionary` with structs would require changing `Defiance.Run`'s signature.
  - Caching `NativeData.Tables(data)` and `GroupContext` across calls depends on their invalidation rules.
- `result["farms"].Values<int>()` is deliberately kept. Its `ChangeType` conversion differs from the explicit `(int)` cast for some token types.

```csharp
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        public static void Defiant(NativeWorld w,JArray reasons,JObject scratch,int n,int g) =>
            new GroupContext(w).Defy(reasons,scratch,n,g);

        sealed partial class GroupContext
        {
            public void Defy(JArray reasons,JObject scratch,int n,int g)
            {
                int k=n*8+g;
                var cool=Get("defiantCool",k);
                if(week<cool)return;
                System.Collections.Generic.SortedDictionary<int,double[]> production=null;
                var packet=new JObject{["week"]=week,["n"]=n,["g"]=g,["cool"]=cool,["refuse"]=Get("bondRefuseUntil",n)};
                if(g==3)
                {
                    packet["rng"]=new JArray(world.Random["politics"].Capture());
                    var states=new JArray();
                    int stateCount=S,profCount=P;
                    JToken heads=null;bool haveHeads=false;
                    for(int s=0;s<stateCount;s++)if(Country(s)==n)
                    {
                        if(!haveHeads){heads=scratch["politicsPin"]["heads"];haveHeads=true;}
                        var row=new JArray(s);
                        int baseIndex=s*profCount;
                        for(int j=0;j<profCount;j++)row.Add(At(heads,baseIndex+j));
                        states.Add(row);
                    }
                    packet["states"]=states;

                    var strikeSource=p["strikes"];
                    if(strikeSource==null)throw new System.ArgumentNullException("source");
                    var strikesOut=new JArray();
                    foreach(var x in strikeSource)
                        if(Country(Scalar.Integer(x["state"]))==n)strikesOut.Add(new JArray(x["state"],x["until"]));
                    packet["strikes"]=strikesOut;

                    var coolSource=p["cool"];
                    if(coolSource==null)throw new System.ArgumentNullException("source");
                    var generalOut=new JArray();
                    foreach(var x in coolSource)
                        if(Scalar.Text(x["code"])=="L03"&&Scalar.Integer(x["nation"])==n)generalOut.Add(new JArray(x["state"],x["until"]));
                    packet["general"]=generalOut;
                }
                if(g==4)
                {
                    production=new System.Collections.Generic.SortedDictionary<int,double[]>();
                    JToken buildingIndex=null,buildingRows=null,goodsIndex=null,classTable=null,priceTable=null;
                    var resolved=new System.Collections.Generic.Dictionary<string,(bool ok,int good,int cls)>(System.StringComparer.Ordinal);
                    foreach(var b in state["buildings"])
                    {
                        int s=Scalar.Integer(b["state"]);string id=Scalar.Text(b["type"]);
                        if(Country(s)!=n)continue;
                        JToken acct=b["acct"];
                        if(!(WeeklyAccount.Optional(acct,WeeklyAccount.Field.Made)>0))continue;
                        double[] sums;int good,cls;
                        if(id!=null&&resolved.TryGetValue(id,out var hit))
                        {
                            if(!hit.ok)continue;
                            good=hit.good;
                            if(!production.TryGetValue(s,out sums))production.Add(s,sums=new double[4]);
                            cls=hit.cls;
                        }
                        else
                        {
                            if(buildingIndex==null)buildingIndex=data["buildings"]["index"];
                            int? index=Scalar.OptionalInteger(buildingIndex[id]);
                            if(index==null){if(id!=null)resolved[id]=(false,0,0);continue;}
                            if(buildingRows==null)buildingRows=data["buildings"]["rows"];
                            string output=Scalar.Text(buildingRows[index.Value]["output"]);
                            int? goodIndex=null;
                            if(output!=null)
                            {
                                if(goodsIndex==null)goodsIndex=data["goods"]["index"];
                                goodIndex=Scalar.OptionalInteger(goodsIndex[output]);
                            }
                            if(goodIndex==null){if(id!=null)resolved[id]=(false,0,0);continue;}
                            good=goodIndex.Value;
                            if(!production.TryGetValue(s,out sums))production.Add(s,sums=new double[4]);
                            if(classTable==null)classTable=data["classMap"];
                            cls=Scalar.OptionalInteger(classTable[id])??3;
                            if(id!=null)resolved[id]=(true,good,cls);
                        }
                        sums[cls]+=WeeklyAccount.Read(acct,WeeklyAccount.Field.Made)*At(priceTable??(priceTable=state["markets"]["price"]),s*K+good);
                    }
                }
                var result=Defiance.Run(packet,NativeData.Tables(data),production);
                Put("defiantCool",k,Scalar.Integer(result["cool"]));
                void Reason(string act,int amount,JArray because)=>reasons.Add(new JObject{["week"]=week,["kind"]="event",
                    ["actor"]=new JObject{["type"]="nation",["id"]=Nation(n)},["act"]=act,["amount"]=amount,["because"]=because});
                Reason("defiant",g,new JArray(new JObject{["factor"]="group",["value"]=c["G"][g]}));
                if(Scalar.OptionalFlag(result["boycott"])==true)Put("boycott",n,1);
                if(result["refuse"]!=null)Put("bondRefuseUntil",n,Scalar.Integer(result["refuse"]));
                JArray modsTarget=null;
                foreach(var mod in result["mods"])
                {
                    if(modsTarget==null)modsTarget=(JArray)p["mods"];
                    modsTarget.Add(mod);
                }
                if(result["rng"]!=null)
                {
                    JArray strikesTarget=null;
                    foreach(var strike in result["strikes"])
                    {
                        world.Random["politics"].NextU32();
                        if(strikesTarget==null)strikesTarget=(JArray)p["strikes"];
                        strikesTarget.Add(strike);
                    }
                    var general=result["general"];
                    if(general!=null)
                    {
                        ((JArray)p["cool"]).Add(general);
                        int i=n*21+Law("COMBINATION");
                        Put("window",i,System.Math.Max(Get("window",i),week+Scalar.Integer(c["LAW"]["WINDOW_WEEKS"])));
                        i=n*21+Law("WORKING_HOURS");
                        Put("window",i,System.Math.Max(Get("window",i),week+Scalar.Integer(c["LAW"]["WINDOW_WEEKS"])));
                        ((JArray)state["alerts"]).Add(new JObject{["week"]=week,["kind"]="general-strike",["nation"]=Nation(n)});
                        Reason("L03",Scalar.Integer(result["count"]),new JArray());
                        NativeEvents.Open(world,reasons,scratch,new JObject{["event"]="L03",["nation"]=n,["unit"]=n,["kind"]="situation"});
                    }
                }
                var farms=result["farms"];
                if(farms!=null)
                {
                    bool haveUnrest=false;int unrest=0;
                    foreach(int s in farms.Values<int>())
                    {
                        if(!haveUnrest){unrest=Scalar.Integer(result["unrest"]);haveUnrest=true;}
                        NativeMovements.AddUnrest(world,s,unrest,null);
                    }
                }
                if(Scalar.OptionalFlag(result["petition"])==true)NativeEvents.Open(world,reasons,scratch,new JObject{["event"]="P5_PETITION",["nation"]=n,["unit"]=n});
            }
        }
    }
}
```