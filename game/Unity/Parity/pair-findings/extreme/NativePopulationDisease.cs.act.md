# NativePopulationDisease.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePopulationDisease.cs`
- JavaScript reference: `core/pop/disease.js`
- Model: claude-opus-5-5 (high effort); 7019 tokens in, 7110 out, about $0.17
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

1. **Changes**

- **Algorithmic complexity (largest expected gain).** In the legs loop, each leg made two `t["states"].IndexOf(id)` calls. If `IndexOf` is a linear scan, that costs O(legs × S). The results are now memoised per id string in a `Dictionary<string,int>` that is built once per call. `IndexOf` therefore runs at most once per distinct id, and `null` ids still go straight to `IndexOf`. Estimated 5–50× on that loop if `IndexOf` is linear, about 1–2× if it is already hashed (unmeasured).
- **Hot-path hoisting.** `t["states"]` is now looked up once per call. Before, it was looked up once per state in the main loop and twice per leg. Estimated 1.2–2× on the per-state loop (unmeasured).
- **Allocations / LINQ removal.** `Enumerable.Range(0,P).Select(CityType).ToArray()` is replaced by a plain loop. That loop resolves `w.Data["populationMeta"]["prof"]` once instead of once per profession, and runs only when `P>0`, matching the old behaviour where `CityType` was never called for `P==0`. It also drops the iterator and delegate allocations and P×2 dictionary lookups. Estimated 2–4× on that step (unmeasured).
- **Not changed, to keep behaviour identical:**
  - The lambdas passed to `Disease.Regions` and `Disease.ActiveMonth` stay as they are, because their delegate types are not visible here.
  - The per-call `new[]{x,y,z}` passed to `TakeOut` stays, because `TakeOut` may keep the array.
  - All alerts and reasons, and their order, are kept exactly.

2. **Risks**

- The `IndexOf` memoisation assumes `t["states"].IndexOf` returns the same result for the same id during one call. The table is not changed inside this loop, so this should hold.
- Hoisting `t["states"]` assumes the indexer returns the same table each time. It is a table lookup with no side effects visible from here.
- Otherwise none.

3. **Optimised file**

```csharp
using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativePopulation
    {
        int CityType(int j)
        {
            var row=w.Data["populationMeta"]["prof"][j];
            return Scalar.Text(row["city"])=="sv" ? 2 : Scalar.Integer(row["city"]);
        }

        void Epidemics(JObject city,int weeks)
        {
            int week=Scalar.Integer(world["week"]), goods=Scalar.Integer(world["dims"]["nGoods"]);
            var chol=w.Column<short>(p["cholera"]);
            var immune=w.Column<int>(p["immune"]);
            var region=Values(p["regionChol"]);
            var pressure=Values(p["pressure"]);
            var portUse=Values(p["portAcc"]);
            var quarantine=Values(world["nations"]["quarantine"]);
            var overseas=world["continent"]?["overseas"];
            var shipped=Values(overseas?["shipped"]);
            var bought=Values(overseas?["bought"]);
            var ports=new bool[S];
            if (t.Has("methods") || (Scalar.OptionalReal(t.Find("buildings","port")?["outPerJobWeek"])??40)>0)
                foreach (var bd in world["buildings"])
                    if (Scalar.Text(bd["type"])=="port" && !IsOn(bd["closed"]) && !IsOn(bd["mothballed"]) &&
                        Scalar.Real(bd["capacity"])>Math.Max(0,Scalar.OptionalReal(bd["moth"])??0)) ports[Scalar.Integer(bd["state"])]=true;
            var rng=w.Random["population"];
            double Shipment(int r,int lot)
            {
                int j=(r*goods+lot/4)*52+((week-lot%4)%52+52)%52;
                return shipped[j]+bought[j];
            }
            var levels=w.Column<double>(p["regionChol"]);
            double mean=Disease.Regions(rng,R,shipped==null?0:goods*4,r=>region[r],
                r=>Scalar.OptionalReal((w.Data["populationMeta"]["regions"][r]["prof"] as JObject)?["chol"])??0,
                Shipment,(r,v)=>levels[r]=v);
            var states=new Disease.State[S];
            var high=w.Column<byte>(p["pressHigh"]);
            var residents=Values(city["Pr"]);var slums=Values(city["Ps"]);
            var statesTab=t["states"];
            int portCount=0,active=0;
            double portSum=0;
            for(int s=0;s<S;s++)
            {
                var zone=statesTab[s]["seaZone"];
                short cs=chol[s];
                bool port=ports[s] && (zone?.Type==JTokenType.String ? !string.IsNullOrEmpty(Scalar.Text(zone)) : Scalar.OptionalInteger(zone)>=0);
                if(port){portCount++;portSum+=portUse[s];}
                if(cs>0) active++;
                double ps=pressure[s];
                states[s]=new Disease.State {
                    Pressure=ps,PortUse=portUse[s],Quarantine=nation[s]>=0?quarantine[nation[s]]:0,
                    Residents=residents[s],Slums=slums[s],Left=cs,Immune=immune[s],Port=port,Active=cs>0
                };
                byte flag=(byte)(ps>70 && mean>.5?1:0);
                if (flag!=0 && high[s]==0) Alert(new JObject { ["kind"]="disease-pressure",["state"]=Id(s),["pressure"]=pressure[s],["abar"]=mean });
                high[s]=flag;
            }
            var deaths=Values(p["cholDead"]);
            var source=w.Column<sbyte>(p["cholSrc"]);
            if(active>0)
            {
                var ages=Values(p["n"]);var servant=Values(city["svCity"]);
                var types=new int[P];
                if(P>0)
                {
                    var prof=w.Data["populationMeta"]["prof"];
                    for(int j=0;j<P;j++)
                    {
                        var row=prof[j];
                        types[j]=Scalar.Text(row["city"])=="sv" ? 2 : Scalar.Integer(row["city"]);
                    }
                }
                var links=new List<int>[S];
                void Link(int a,int dest)
                {
                    if(a>=0 && dest>=0 && states[a].Active) (links[a]??=new List<int>()).Add(dest);
                }
                var indexCache=new Dictionary<string,int>(StringComparer.Ordinal);
                int Lookup(string id)
                {
                    if(id==null) return statesTab.IndexOf(id);
                    if(!indexCache.TryGetValue(id,out int k))
                    {
                        k=statesTab.IndexOf(id);
                        indexCache[id]=k;
                    }
                    return k;
                }
                foreach(var row in t.Rows("legs"))
                {
                    int a=Lookup(Scalar.Text(row["from"])),dest=Lookup(Scalar.Text(row["to"]));
                    Link(a,dest);Link(dest,a);
                }
                foreach(var route in TradeRows.Get(w))
                {
                    if(route.Path.Sea is not RouteUnits.Voyage sea || sea.Region.HasValue || !(route.Flow>0)) continue;
                    int a=route.Src,dest=route.Dst;
                    if(a==dest || a<0 || dest<0 || a>=S || dest>=S) continue;
                    if(states[a].Active) (states[a].Sea??=new List<int>()).Add(dest);
                    if(states[dest].Active) (states[dest].Sea??=new List<int>()).Add(a);
                }
                var flow=Values(world["flows"]["pop"]);
                for(int s=0;s<S;s++)
                {
                    var state=states[s];
                    if(!state.Active) continue;
                    state.Adjacent=links[s]?.ToArray()??Array.Empty<int>();
                    double dead=Disease.ActiveMonth(state,s,types,week,weeks,servant[s],i=>ages[i],
                        (cell,x,y,z)=>NativeMigration.TakeOut(w,cell,new[]{x,y,z}));
                    immune[s]=state.Immune;
                    flow[8*s+2]+=dead;
                    deaths[s]+=dead;
                    chol[s]=(short)state.Left;
                    if (chol[s]!=0) continue;
                    Reason(new JObject { ["kind"]="disease",["actor"]=Actor(s),["act"]="cholera_end",["amount"]=deaths[s],
                        ["because"]=new JArray(Factor("source",(int)source[s]),Factor("pressure",pressure[s])) });
                    deaths[s]=0;
                }
            }
            Disease.Spread(states,week,weeks,rng,mean,portCount,portSum,(s,src,from,share)=>{
                chol[s]=(short)states[s].Left;immune[s]=states[s].Immune;source[s]=(sbyte)src;deaths[s]=0;
                Reason(new JObject { ["kind"]="disease",["actor"]=Actor(s),["act"]="cholera",
                    ["because"]=new JArray(Factor("source",src),Factor(src==3?"from":"region",from),Factor("pressure",pressure[s]),
                        Factor("slum_share",share),new JObject { ["factor"]="cover" }) });
                Alert(new JObject { ["kind"]="cholera",["state"]=Id(s),["source"]=src,["from"]=from,["pressure"]=pressure[s],["slum_share"]=share });
            });
        }
    }
}
```