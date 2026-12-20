# NativePublicFinanceLevies.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePublicFinanceLevies.cs`
- JavaScript reference: `core/fiscal/levies.js`
- Model: claude-opus-5-5 (high effort); 11371 tokens in, 11003 out, about $0.27
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Guarantee building lookup.** Area: algorithmic complexity. The old code scanned every building with `JToken.DeepEquals` once per guarantee nudge, which is O(G·B). It now builds a `long id → first index` dictionary once, on the first guarantee, which makes the work O(B+G).
   - Only integer `JValue` ids use the dictionary. `JValue` equality needs the same `JTokenType`, so integer ids give exact `DeepEquals` semantics.
   - These cases fall back to the original scan: missing or null keys, non-integer keys, `BigInteger` ids and `ulong` ids above `long.MaxValue`.
   - The first matching index is kept, as before.
   - Estimated (unmeasured): about G× faster for the guarantee stage, so 10–100× with dozens of guarantees.
2. **Licence loop.** Area: data layout and caching. The subsidy pass already computes each building's nation and kind. These are now stored in `int[]`/`string[]` and reused, so the licence loop no longer calls `BuildingMetrics.KindOf`, `StateOf` and `Nation` per building per licence.
   - `Scalar.Text(x["type"])` is hoisted out of the per-building loop. `Scalar.Real(x["rate"])` is evaluated lazily, at the same first point the original evaluated it.
   - Estimated (unmeasured): 3–6× for the licence stage.
3. **Stamp-duty site loop.** Area: hoisting loop invariants. `tables.Has("techs")` and `tables["techs"].Count` were evaluated for every site. Each is now evaluated once per week. Estimated (unmeasured): about 1.2–2× for the site loop.
4. **LINQ and enumerators removed.** Area: allocations.
   - `Where/ToArray` filters, `Enumerable.Repeat`, `Enumerable.Range/Select` and the `nudges.ToArray()` snapshot are replaced by plain loops and arrays. Snapshot and removal order is unchanged.
   - The default carrier set was rebuilt each week from a fresh `JArray`. It is now a static read-only `HashSet`.
   - Estimated (unmeasured): small, roughly 5–10% fewer allocations per week.

## Risks

- **Caching building nation/kind and indexing guarantee ids.** Both assume that `NativeMoney.Pay`, `BookSpend` and `WeeklyAccount.Put` do not add, remove or retype buildings, or change their `state` or `id`, during this method. The original JS code relies on the same thing. If any of those helpers did mutate buildings, results could differ.
- Everything else keeps the same evaluation order and the same exception points.

## Optimised file

```csharp
using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePublicFinance
    {
        sealed partial class Week
        {
            static JArray Carriers()=>new JArray("wagonyard","railway","port");
            static readonly string[] LeviesCarrierTypes={"wagonyard","railway","port"};
            static readonly HashSet<string> LeviesDefaultSubsidised=new HashSet<string>(LeviesCarrierTypes);

            static bool LeviesTryLong(object v,out long k)
            {
                switch(v)
                {
                    case long l: k=l; return true;
                    case int i: k=i; return true;
                    case short s: k=s; return true;
                    case sbyte sb: k=sb; return true;
                    case byte by: k=by; return true;
                    case ushort us: k=us; return true;
                    case uint ui: k=ui; return true;
                    case ulong ul when ul<=long.MaxValue: k=(long)ul; return true;
                }
                k=0; return false;
            }

            void Levies()
            {
                if(D(f,"stamp")?.Length!=2*nn)
                {
                    var stamp=D(f,"stamp",2*nn);
                    for(int n=0;n<nn;n++) stamp[2*n]=.01;
                }
                if(!(f["stampQ"] is JObject q) || w.Column(q).Length!=nn*2)
                {
                    var init=new int[nn*2];
                    for(int i=0;i<init.Length;i++) init[i]=-1;
                    f["stampQ"]=w.AddColumn(init);
                }
                var levy=D(f,"levyTotal",nn*3);
                var subsidy=D(f,"subsidyTotal",nn);
                var nudges=f["nudges"] as JArray??(JArray)(f["nudges"]=new JArray());
                f["nudgeId"]??=1;
                if(f["invited"]!=null)
                {
                    ((JObject)f).Remove("invited");
                    var drop=new List<JToken>();
                    for(int i=0;i<nudges.Count;i++) if(Scalar.Text(nudges[i]["kind"])=="invite") drop.Add(nudges[i]);
                    for(int i=0;i<drop.Count;i++) drop[i].Remove();
                    if(pol?["mods"] is JArray mods)
                    {
                        drop.Clear();
                        for(int i=0;i<mods.Count;i++) if(Scalar.Text(mods[i]["code"])=="invite") drop.Add(mods[i]);
                        for(int i=0;i<drop.Count;i++) drop[i].Remove();
                    }
                }
                var weekly=D(fl,"levyWeek",nn);
                bool hasTechs=tables.Has("techs");
                int tech=hasTechs?tables["techs"].IndexOf("T-36"):-1;
                int techCount=hasTechs?tables["techs"].Count:0;
                var sites=state["sites"] as JArray??new JArray();
                for(int i=0;i<sites.Count;i++)
                {
                    var site=sites[i];
                    if(On(site["stamp"])||On(site["done"])||On(site["abandoned"])) continue;
                    site["stamp"]=1;
                    if((Scalar.OptionalInteger(site["ownerType"])??3)!=3 || (Scalar.Text(site["purpose"])??"private")!="private" || Scalar.OptionalInteger(site["age"])>1) continue;
                    int s=Scalar.Integer(site["state"]),n=Nation(s),owner=Scalar.Integer(site["owner"]);
                    if(hasTechs && (tech<0 || V(nat,"tech",n*techCount+tech)!=1)) continue;
                    double rate=V(f,"stamp",2*n+1),cost=Scalar.OptionalReal(site["cost"])??0;
                    double paid=Math.Min(rate*cost*V(f,"collect",s,1),Math.Max(0,V(nat,"ownersCash",owner)));
                    if(!(paid>0)) continue;
                    double got=NativeTrade.PayAcross(w,reasons,scratch,3,owner,4,n,paid);
                    levy[3*n+1]+=got; weekly[n]+=got;
                    Reason(n,"stamp",got,("rate",rate),("cost",cost))["target"]=new JObject{["type"]="site",["id"]=i};
                }
                {
                    List<JToken> subs=null;
                    for(int i=0;i<nudges.Count;i++)
                        if(Scalar.Text(nudges[i]["kind"])=="subsidy") (subs??=new List<JToken>()).Add(nudges[i]);
                    if(subs!=null)
                        for(int si=0;si<subs.Count;si++)
                        {
                            var x=subs[si];
                            int n=Scalar.Integer(x["nation"]);
                            if(!(f["fullSubsidy"] is JArray))
                            {
                                var all=new JArray();
                                for(int k=0;k<nn;k++) all.Add(Carriers());
                                f["fullSubsidy"]=all;
                            }
                            var lists=(JArray)f["fullSubsidy"];
                            if(!(lists[n] is JArray)) lists[n]=Carriers();
                            if(!lists[n].Values<string>().Contains(Scalar.Text(x["type"]))) ((JArray)lists[n]).Add(x["type"]);
                            x.Remove();
                        }
                }
                void Subsidize(int n,int b,double value)
                {
                    var bd=buildings[b];
                    NativeMoney.Pay(w,4,n,1,b,value);
                    BookSpend(w,n,4,value,BuildingMetrics.StateOf(bd));
                    subsidy[n]+=value;
                    if(bd["acct"] is JObject a) WeeklyAccount.Put(a,WeeklyAccount.Field.Profit,WeeklyAccount.Read(a,WeeklyAccount.Field.Profit)+value);
                }
                var defaults=LeviesDefaultSubsidised;
                var byNation=new HashSet<string>[nn];
                var orders=f["fullSubsidy"] as JArray;
                for(int n=0;n<nn;n++)
                    byNation[n]=orders!=null && n<orders.Count && orders[n] is JArray types
                        ? new HashSet<string>(types.Values<string>()) : defaults;
                int bCount=buildings.Count;
                var bNation=new int[bCount];
                var bKind=new string[bCount];
                for(int b=0;b<bCount;b++)
                {
                    var bd=buildings[b];
                    int n=Nation(BuildingMetrics.StateOf(bd));
                    string type=BuildingMetrics.KindOf(bd);
                    bNation[b]=n; bKind[b]=type;
                    bool enabled=!On(bd["plot"]) && !On(bd["closed"]) && type!="construction" &&
                        (Scalar.OptionalFlag(bd["subsidyOrder"])??byNation[n].Contains(type));
                    if(!enabled)
                    {
                        if(On(bd["subsidised"])) { bd["subsidised"]=false; bd["subsidyWeek"]=0; }
                        continue;
                    }
                    bd["subsidised"]=true;
                    double loss=-(WeeklyAccount.Optional(bd["acct"],WeeklyAccount.Field.Profit)??0);
                    NativeWorld.Put(bd,"subsidyWeek",loss>0?loss:0);
                    if(loss>0) Subsidize(n,b,loss);
                }
                if(nudges.Count==0) return;
                Dictionary<long,int> idIndex=null;
                bool idIndexOk=true;
                int FindBuilding(JToken key)
                {
                    if(idIndexOk && key is JValue kv && kv.Type==JTokenType.Integer && LeviesTryLong(kv.Value,out long k))
                    {
                        if(idIndex==null)
                        {
                            idIndex=new Dictionary<long,int>(bCount);
                            for(int b2=0;b2<bCount;b2++)
                            {
                                if(buildings[b2]["id"] is JValue iv && iv.Type==JTokenType.Integer)
                                {
                                    if(!LeviesTryLong(iv.Value,out long ik)) { idIndexOk=false; break; }
                                    if(!idIndex.ContainsKey(ik)) idIndex[ik]=b2;
                                }
                            }
                        }
                        if(idIndexOk) return idIndex.TryGetValue(k,out int found)?found:bCount;
                    }
                    int b=0;
                    while(b<bCount && !JToken.DeepEquals(buildings[b]["id"],key)) b++;
                    return b;
                }
                var snapshot=new JToken[nudges.Count];
                nudges.CopyTo(snapshot,0);
                for(int xi=0;xi<snapshot.Length;xi++)
                {
                    var x=snapshot[xi];
                    if(!(Scalar.OptionalInteger(x["until"])>week)) { x.Remove(); continue; }
                    int n=Scalar.Integer(x["nation"]);
                    string kind=Scalar.Text(x["kind"]);
                    if(kind=="licence")
                    {
                        if(bCount==0) continue;
                        string ltype=Scalar.Text(x["type"]);
                        bool haveRate=false; double lrate=0;
                        for(int b=0;b<bCount;b++)
                        {
                            if(bKind[b]!=ltype || bNation[b]!=n) continue;
                            var bd=buildings[b];
                            if((Scalar.OptionalInteger(bd["ownerType"])??3)!=3 || On(bd["closed"])) continue;
                            if(!haveRate) { lrate=Scalar.Real(x["rate"]); haveRate=true; }
                            double amount=lrate*Math.Max(0,WeeklyAccount.Optional(bd["acct"],WeeklyAccount.Field.Revenue)??0);
                            if(!(amount>0)) continue;
                            NativeMoney.Pay(w,1,b,4,n,amount);
                            levy[n*3+2]+=amount; weekly[n]+=amount;
                            WeeklyAccount.Put(bd["acct"],WeeklyAccount.Field.Profit,WeeklyAccount.Read(bd["acct"],WeeklyAccount.Field.Profit)-amount);
                        }
                    }
                    else if(kind=="guarantee")
                    {
                        int b=FindBuilding(x["building"]);
                        if(b==bCount || Nation(Scalar.Integer(buildings[b]["state"]))!=n) { x["until"]=week; continue; }
                        var gb=buildings[b];
                        double gap=.05/52*(Scalar.OptionalReal(gb["book"])??0)-(WeeklyAccount.Optional(gb["acct"],WeeklyAccount.Field.Profit)??0);
                        if(gap>0) Subsidize(n,b,gap);
                    }
                }
            }
        }
    }
}
```

**Notes on the code:**

- **Early `return` after the subsidy pass:** this fires when `nudges` is empty. It matches the original, which iterated an empty snapshot.
- **Guarded licence work:** the licence branch skips `Scalar.Text(x["type"])` entirely when there are no buildings. This keeps the original's lazy evaluation of that call.