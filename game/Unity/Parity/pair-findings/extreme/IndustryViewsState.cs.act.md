# IndustryViewsState.cs (act)

- C# file: `Unity/Assets/Simulation/Native/IndustryViewsState.cs`
- JavaScript reference: `ui/screens/state.js`
- Model: claude-opus-5-5 (high effort); 43518 tokens in, 31585 out, about $0.81
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Books: one pass over buildings instead of one pass per state** (algorithmic complexity). `Books` used to rescan every building for each state, which is O(S·B). It now makes a single pass, the first time a state reaches its building section, and builds per-state arrays for output, transport and used. Each state's sums are added in the same building order as before, so the floating-point results are bit-identical. If anything throws during that pass, the code drops back to the original per-state scan, so the same exception is raised at the same point. Estimated **~S× on that section** (for example 10–60×), unmeasured.
2. **Books: cache the `t.Find("buildings", type)` "is Transport" result per type within one call** (hash lookup instead of a repeated table lookup). Each type is looked up once instead of once per building. A null type is never cached. Estimated **2–10× on the transport check** if `Find` scans a list, unmeasured.
3. **StateDetails "top 5": bounded insertion instead of a full sort** (algorithmic complexity and allocations). The `OrderByDescending().ThenBy().Take(5)` pipeline, with its tuples and closures, is replaced by a stable top-5 insertion. It uses the same order: value descending, then id by ordinal comparison, then original index. The JArray content is added through the same `object` path, so null ids still become a JValue of type Null. Estimated **3–6× on that block**, unmeasured.
4. **Hoist JToken property lookups out of inner loops** (hot-path restructuring). This covers `Mood`, `StateDetails`, `Worked` and the `Books` profession loop. Lookups that could throw (`labour[...]`, `s["health"]?[...]`, `s["pop"]?[...]`) are resolved lazily, at exactly the place in the evaluation sequence where they were first used, so the order of any exception is unchanged. Estimated **1.5–3× on those loops**, unmeasured.
5. **Remove LINQ, closures and temporaries** (allocations).
   - `Enumerable.Range(...).Sum` and `buildings.Count(...)` become plain loops.
   - The `Properties().Sum` calls in `Mood` become running sums of the same values in the same order.
   - The `goods` tuple array becomes a `string[]`.
   - The dummy `new JArray()` fallbacks in `Land` are removed.
   - The `Range` checks that throw for a negative count are kept.

   Estimated **1.2–2× on GC and allocation**, unmeasured.
6. **Compute repeated pure reads once** (micro-optimisation). This covers `D(b,"capacity")`, `D(x,"crewWeeks")`, `D(b,"levels")`, the per-state `cpi` and the invariant `monthHeads` factor. Each is evaluated at its original first position. Reading the stored `row["wage"]` back is replaced by the local double, which is the same value. Estimated **small, under 1.2×**, unmeasured.

## Risks

- Changes 1, 2, 4 and 6 assume these are deterministic, side-effect-free reads: `At`, `D`, `Flag`, `t.Find`, the `t[...]` indexer, `WeeklyAccount.Read` and `BuildingMetrics.Read`. Nothing in this file suggests otherwise. If any of them has side effects, the number of calls changes.
- Change 1 also visits every building of the listed states once, rather than state by state. Results and exceptions are unchanged under the purity assumption above.
- Bigger changes left out because they need other files or knowledge of object lifetimes:
  - A per-state building index shared by `Land`, `StateDetails.buildingCount` and `Books` across calls. This needs to know when `buildings` changes.
  - Caching `PopulationViews.CensusRow`. It binds a whole nation on every state call, and caching needs `Bind` to have no mutable inputs.
  - Reading `w.Column()` double arrays directly instead of calling `At`. This needs `At`'s exact out-of-range and null rules.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class PopulationViews
    {
        internal static JObject CensusRow(NativeWorld w,int nation,int state)
        {
            var report=new PopulationViews();
            report.Bind(w,nation);
            return report.Row(state);
        }
    }

    public sealed partial class IndustryViews
    {
        sealed partial class Projection
        {
            static readonly string[] Rad={"sol_fall","below_expected","hunger","fired","events","cooled","diluted","legitimacy","movements","moves","revolution"};
            static readonly string[] Loy={"sol_rise","events","turned","diluted","legitimacy","movements","moves"};
            internal static readonly HashSet<string> Farms=new HashSet<string> {
                "farm","opiump","orchard","cottonp","sugarp","tobaccop","teap","coffeep","silkp","vineyard","stock" };

            JObject Mood(int state)
            {
                var politics=s["politics"] as JObject;
                bool ready=P>0 && politics?["rad"] is JObject rad && politics["loy"] is JObject &&
                    h["heads"] is JObject heads && w.Column(rad).Length>=(state+1)*P && w.Column(heads).Length>=(state+1)*P;
                double pop=0,r=0,l=0;
                if (ready)
                {
                    JToken headsCol=h["heads"], radCol=politics["rad"], loyCol=politics["loy"];
                    int baseIdx=state*P;
                    for (int p=0;p<P;p++)
                    {
                        int i=baseIdx+p;
                        double q=At(headsCol,i);
                        pop+=q; r+=q*At(radCol,i); l+=q*At(loyCol,i);
                    }
                }
                JObject Causes(string key,string[] names,out double sum)
                {
                    bool active=ready && politics[key] is JObject col && w.Column(col).Length==nations.Length*names.Length;
                    var result=new JObject();
                    sum=0;
                    if (active)
                    {
                        JToken src=politics[key], monthHeads=politics["monthHeads"];
                        int baseJ=state*names.Length;
                        double mh=0;
                        for (int j=0;j<names.Length;j++)
                        {
                            double a=At(src,baseJ+j);
                            if (j==0) mh=At(monthHeads,state,pop);
                            double v=a*mh/100;
                            result[names[j]]=v;
                            sum+=v;
                        }
                    }
                    else
                    {
                        for (int j=0;j<names.Length;j++) { result[names[j]]=0d; sum+=0d; }
                    }
                    return result;
                }
                var sr=Causes("gainR",Rad,out double dRad); var sl=Causes("gainL",Loy,out double dLoy);
                return new JObject { ["ready"]=ready,["people"]=pop,["rad"]=r,["loy"]=l,["neutral"]=Math.Max(0,pop-r-l),
                    ["srcR"]=sr,["srcL"]=sl,["dRad"]=dRad,["dLoy"]=dLoy };
            }

            void StateDetails(JObject view,int i)
            {
                var row=PopulationViews.CensusRow(w,n,i);
                if (P<0) throw new ArgumentOutOfRangeException("count");
                double hhCash=0;
                if (P>0)
                {
                    JToken cash=h["cash"];
                    int baseIdx=i*P;
                    for (int p=0;p<P;p++) hhCash+=At(cash,baseIdx+p);
                }
                var census=new JObject { ["hhCash"]=hhCash };
                Copy(census,row,"onPlot","literacy","disease","births","deaths","migIn","migOut","rent","housing","jobless","fed");
                if(row["city"]!=null) census["cityShare"]=row["city"];
                view["census"]=census;

                if (G<0) throw new ArgumentOutOfRangeException("count");
                var ids=new string[G];
                if (G>0)
                {
                    var goodsTab=t["goods"];
                    for (int g=0;g<G;g++) ids[g]=(string)goodsTab[g]["id"];
                }
                var top=new JArray();
                var shortList=new JArray();
                if (G>0)
                {
                    JToken price=m["price"], demand=m["demand"], supply=m["supply"];
                    var tId=new string[5]; var tVal=new double[5]; int tn=0;
                    int baseK=i*G;
                    for (int g=0;g<G;g++)
                    {
                        int k=baseK+g;
                        double v=At(price,k)*(At(demand,k)+At(supply,k));
                        if (!(v>0)) continue;
                        string id=ids[g];
                        int pos=tn;
                        while (pos>0 && (v>tVal[pos-1] || (v==tVal[pos-1] && string.CompareOrdinal(id,tId[pos-1])<0))) pos--;
                        if (pos>=5) continue;
                        int end=tn<5?tn:4;
                        for (int q=end;q>pos;q--) { tId[q]=tId[q-1]; tVal[q]=tVal[q-1]; }
                        tId[pos]=id; tVal[pos]=v;
                        if (tn<5) tn++;
                    }
                    for (int q=0;q<tn;q++) top.Add((object)tId[q]);
                    view["top"]=top;
                    JToken band=m["band"];
                    for (int g=0;g<G;g++) if (At(band,baseK+g)>0) shortList.Add((object)ids[g]);
                    view["short"]=shortList;
                }
                else
                {
                    view["top"]=top;
                    view["short"]=shortList;
                }

                var services=MarketViews.Services(t);
                var sv=s["services"];
                var rows=new JArray();
                int nS=services.Length;
                if (nS>0)
                {
                    JToken svBand=sv["band"], svPrice=sv["price"], svBase=sv["base"], svSupply=sv["supply"], svDemand=sv["demand"];
                    for(int k=0;k<nS;k++)
                    {
                        int j=i*nS+k;
                        var def=services[k];
                        double band=At(svBand,j);
                        rows.Add(new JObject { ["id"]=def["id"],["name"]=def["name"]??t.Find("goods",(string)def["id"])?["name"]??def["id"],
                            ["service"]=true,["price"]=At(svPrice,j),["base"]=At(svBase,j),["supply"]=At(svSupply,j),
                            ["demand"]=At(svDemand,j),["band"]=band>0?"At ceiling":band<0?"Below cost":"" });
                    }
                }
                view["services"]=rows;
                view["staple"]=(t.Rows("goods").FirstOrDefault(g=>(string)g["category"]=="staple")??t["goods"][0])["id"];
                int count=0;
                foreach (var b in buildings)
                    if ((int)b["state"]==i && b["into"]?.Type is null or JTokenType.Null) count++;
                view["buildingCount"]=count;
            }

            double Worked(int i)
            {
                if(At(h["rural"],i)<=0) return 0;
                int co=(int?)w.Data["labourParams"]?["co"]??-1;
                double plots=co<0 ? 0 : Math.Max(0,NativeLabour.Workers(w,i,co)-At(labour?["coOwnS"],i)-At(labour?["crewPeas"],i));
                if (P>0)
                {
                    JToken onPlot=h["onPlot"];
                    int baseIdx=i*P;
                    for(int p=0;p<P;p++) plots+=At(onPlot,baseIdx+p);
                }
                return plots;
            }

            JObject Land(int i)
            {
                var hv=s["harvest"] as JObject;
                var projects=new JArray(); var waiting=new JArray();
                double farmed=0;
                foreach (var b in buildings)
                {
                    double cap;
                    if ((int)b["state"]==i && !Flag(b,"plot") && !Flag(b,"closed") && (cap=D(b,"capacity"))>0 && Farms.Contains((string)b["type"]))
                        farmed+=cap;
                }
                if (s["sites"] is JArray sites)
                {
                    foreach (var x in sites)
                    {
                        if ((int)x["state"]!=i || Flag(x,"done") || Flag(x,"abandoned")) continue;
                        if (!(x["retool"] is JObject) && Farms.Contains((string)x["type"])) farmed+=D(x,"size");
                        double crew=D(x,"crewWeeks");
                        var row=new JObject { ["frac"]=crew>0 ? D(x,"workDone")/crew : 1 };
                        row["retool"]=x["retool"] is JObject?1:0;
                        Copy(row,x,"id","type","size","weeks","stall"); projects.Add(row);
                    }
                }
                int place=0;
                if (s["fiscal"]?["queue"] is JArray queue)
                {
                    foreach (var q in queue)
                    {
                        place++;
                        if ((int)q["state"]!=i) continue;
                        var row=new JObject { ["place"]=place };
                        row["id"]="q"+(place-1);
                        Copy(row,q,"type","size","week"); waiting.Add(row);
                    }
                }
                var land=new JObject { ["farmed"]=t["states"][i]["slots"]?["arable"]?.Type is JTokenType.Integer or JTokenType.Float ? farmed : (double?)null,
                    ["projects"]=projects,["waiting"]=waiting,["harvest"]=Flag(hv,"on") ? new JObject {
                        ["year"]=hv["year"],["q"]=At(hv["q"],i),["outlook"]=At(hv["outlook"],i),["disaster"]=At(hv["disaster"],i) } : null };
                if (labour?["plotP0"] is JObject jobs) { land["jobs"]=At(jobs,i); land["worked"]=Worked(i); }
                int country=nations[i];
                if(country>=0 && s["fiscal"]?["works"]!=null) land["works"]=At(s["fiscal"]["works"],country);
                if(!own.Contains(i) && s["diplo"]?["rel"] is JObject rel) land["relations"]=At(rel,n*t["nations"].Count+country);
                return land;
            }

            /// <summary>One pass over all buildings: per-state output, transport levels and used levels, summed in building order.
            /// Returns false (caller falls back to the per-state scan) when anything throws or the state ids are unusable.</summary>
            bool BookBuildingTotals(out double[] output,out double[] transport,out double[] used)
            {
                output=null; transport=null; used=null;
                int max=-1;
                foreach (int st in states) { if (st<0) return false; if (st>max) max=st; }
                if (max<0 || max>=(1<<24)) return false;
                var inStates=new bool[max+1];
                foreach (int st in states) inStates[st]=true;
                var o=new double[max+1]; var tr=new double[max+1]; var u=new double[max+1];
                var transportType=new Dictionary<string,bool>(StringComparer.Ordinal);
                try
                {
                    foreach (var b in buildings)
                    {
                        int st=(int)b["state"];
                        if (st<0 || st>max || !inStates[st]) continue;
                        var acct=b["acct"] as JObject;
                        o[st]+=(WeeklyAccount.Read(acct,WeeklyAccount.Field.Revenue)-WeeklyAccount.Read(acct,WeeklyAccount.Field.Inputs))*52;
                        string type=(string)b["type"];
                        bool isTransport;
                        if (type==null) isTransport=(string)t.Find("buildings",type)?["group"]=="Transport";
                        else if (!transportType.TryGetValue(type,out isTransport))
                        {
                            isTransport=(string)t.Find("buildings",type)?["group"]=="Transport";
                            transportType[type]=isTransport;
                        }
                        if (!isTransport) continue;
                        double lv=D(b,"levels");
                        if (lv<=0) continue;
                        tr[st]+=lv; u[st]+=lv*Math.Max(0,Math.Min(1,(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??1)));
                    }
                }
                catch (Exception) { return false; }
                output=o; transport=tr; used=u;
                return true;
            }

            JObject Books()
            {
                var result=new JObject();
                bool hoisted=false;
                JToken hHeads=null, hOnPlot=null, hWl=null, hFood=null, hEmp=null, hCpi=null;
                bool onPlotIsObj=false;
                bool solReady=false; JToken solAdd=null;
                bool labReady=false; JToken lWp=null, lSupply=null, lWage=null, lVacant=null;
                bool litReady=false; JObject lit=null;
                int aggMode=0; double[] aOut=null, aTr=null, aUsed=null;
                foreach (int i in states)
                {
                    var profs=new JArray(); var workforce=new JArray();
                    double heads=0, living=0, fed=0;
                    double plots=Worked(i);
                    if (!hoisted)
                    {
                        hHeads=h["heads"]; hOnPlot=h["onPlot"]; hWl=h["wl"]; hFood=h["foodFill"]; hEmp=h["employed"]; hCpi=h["cpi"];
                        onPlotIsObj=hOnPlot is JObject;
                        hoisted=true;
                    }
                    double cpi=0;
                    int baseK=i*P;
                    for (int p=0;p<P;p++)
                    {
                        int k=baseK+p;
                        double count=At(hHeads,k), plot=At(hOnPlot,k);

                        var def=t["professions"][p];
                        double wl=At(hWl,k);
                        if (!solReady) { solAdd=s["health"]?["solAdd"]; solReady=true; }
                        double sol=Math.Max(0,Math.Min(99,wl+At(solAdd,k)));
                        double food=At(hFood,k), employed=At(hEmp,k);
                        if (!labReady) { lWp=labour["wp"]; lSupply=labour["supply"]; lWage=labour["wage"]; lVacant=labour["vacant"]; labReady=true; }
                        double unemployed=At(lWp,p)>0 ? Math.Max(0,At(lSupply,k)-employed-plot) : 0;
                        var row=new JObject { ["id"]=def["id"],["name"]=string.IsNullOrEmpty((string)def["name"])?def["id"]:def["name"],
                            ["heads"]=count,["living"]=sol,["food"]=food,["employed"]=employed,["jobless"]=unemployed };
                        if (onPlotIsObj) row["plots"]=plot;
                        if (!litReady) { lit=s["pop"]?["lit"] as JObject; litReady=true; }
                        if (lit!=null) row["literacy"]=At(lit,k);
                        bool hasWage=lWage!=null; double wage=0;
                        if (hasWage) { wage=At(lWage,k); row["wage"]=wage; }
                        if (lVacant!=null) row["vacant"]=At(lVacant,k);
                        if (p==0) cpi=At(hCpi,i);
                        row["real"]=cpi>0 && hasWage?wage/cpi:(double?)null;
                        workforce.Add(row);
                        if(count<=0) continue;
                        profs.Add(row); heads+=count; living+=count*sol; fed+=count*food;
                    }
                    double basePlots=At(labour?["plotP0"],i), output=0, transport=0, used=0;
                    if (aggMode==0) aggMode=BookBuildingTotals(out aOut,out aTr,out aUsed) ? 1 : 2;
                    if (aggMode==1)
                    {
                        output=aOut[i]; transport=aTr[i]; used=aUsed[i];
                    }
                    else
                    {
                        foreach (var b in buildings)
                        {
                            if ((int)b["state"]!=i) continue;
                            var acct=b["acct"] as JObject;
                            output+=(WeeklyAccount.Read(acct,WeeklyAccount.Field.Revenue)-WeeklyAccount.Read(acct,WeeklyAccount.Field.Inputs))*52;
                            if ((string)t.Find("buildings",(string)b["type"])?["group"]!="Transport" || D(b,"levels")<=0) continue;
                            transport+=D(b,"levels"); used+=D(b,"levels")*Math.Max(0,Math.Min(1,(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??1)));
                        }
                    }
                    var book=new JObject { ["id"]=State(i),["professions"]=profs,["workforce"]=workforce,["heads"]=heads,["output"]=output,
                        ["history"]=new JArray(owner.history.Select(x=>x.output[i])),["jobless"]=At(h["jobless"],i),
                        ["crowd"]=basePlots>0 ? (At(h["rural"],i)>0?plots:0)/basePlots : (double?)null,
                        ["fed"]=heads>0 ? fed/heads : 1,["living"]=heads>0?living/heads:(double?)null,["transport"]=transport,["used"]=used };
                    if (flows["taxState"] is JObject taxes) book["taxes"]=At(taxes,i);
                    result[State(i)]=book;
                }
                return result;
            }
        }
    }
}
```