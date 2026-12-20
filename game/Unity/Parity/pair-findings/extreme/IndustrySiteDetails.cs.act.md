# IndustrySiteDetails.cs (act)

- C# file: `Unity/Assets/Simulation/Native/IndustrySiteDetails.cs`
- JavaScript reference: `ui/screens/building.js`
- Model: claude-opus-5-5 (high effort); 37977 tokens in, 22175 out, about $0.60
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked from largest to smallest expected gain. All speedups are estimates and have not been measured.

1. **Workforce, top-3 spend per profession (algorithmic + allocations).** The old code ran `Range/Select/Where/OrderByDescending/Take(3)` over every good for each profession group. That is a full O(G log G) stable sort plus iterator, closure and tuple allocations. It is now one O(G) pass that keeps the three largest values and puts ties in index order, which is exactly what the stable descending sort returned. Estimated 5–20× for this part (unmeasured).
2. **Workforce, "nearest jobless state" scan (hoisting in the hot path).** The old code repeated these lookups for every state, for every short profession:
   - `t["states"].Count`
   - `state["states"]["nation"]`
   - `h["employed"]` and `h["onPlot"]` inside `Jobless`

   They are now resolved once, in the same evaluation order. A candidate `JObject` used to be allocated on every improvement; now only the final winner is built. Estimated 2–4× for this loop (unmeasured).
3. **Workforce, `staffShort` ordering (allocations + algorithmic).** The old code added rows to a `JArray` and then built `new JArray(OrderByDescending(...))`, which deep-cloned every parented row and re-read `(double)x["short"]`. Rows are now inserted into a small list in stable descending order with the same `double.CompareTo` semantics, and one fresh `JArray` is filled without clones. Estimated 2–3× for this part (unmeasured).
4. **Workforce, grouping (allocations).** `Select((line,i)).GroupBy(...)` (tuples, lookup, groupings, enumerators) is replaced by a single key pass and an in-place grouping. Group order is first occurrence and element order is preserved. Estimated 1.5–2× for the grouping (unmeasured).
5. **Workforce, per-group lookups (caching/hoisting).** Three groups of repeated per-group work are now done once:
   - `t.Rows("professions").ElementAtOrDefault(q)` (possibly an O(q) walk each time) is materialised once into an array.
   - `t["goods"]` and its count are read once.
   - The `wage`, `wl` and `solAdd` tokens are resolved lazily on first use, in their original order.
   - `b["emp"] is JArray` is tested once.

   Estimated 1.2–1.5× for the workforce body (unmeasured).
6. **Hires (hoisting).** `state["households"]["onPlot"]` is resolved once instead of P times. `state["labour"]["wage"]` is resolved once instead of per staff line. `(int)lp["generic"]` is cached lazily, so it is still only read, and can only throw, when a generic profession appears. Estimated 1.2–1.5× (unmeasured).
7. **Stock (hoisting).** `b["inFill"]`, `b["inStock"]`, `b["held"]` and `b["outAvg"]` are now read once each instead of once per input or output. Small gain, about 1.1× (unmeasured).
8. **Office (allocations).** The `new[]{"inFill","runFill"}` array and its enumerator are replaced by a non-allocating local function called twice in the same order. Under 1.05× (unmeasured).
9. **Trade (hoisting).** `t["goods"]` is read once instead of once per qualifying route. Under 1.1× (unmeasured).

## Risks

- **Change 3: partial output on exceptions.** If an exception is thrown in the middle of `Workforce`, `output["staffShort"]` is left as an empty array rather than a partly filled one. Results on every normal path are identical: same rows, same order, equal content. The only other difference is that rows are no longer clones of parented objects, which is not observable.
- **Changes 2, 5, 9: errors from hoisted table reads.** Lookups such as `t["states"]`, `t["goods"]` and `t.Rows("professions")` are read once, before the first group or route, instead of at their first use inside it. These are pure reads. The only possible difference is which of two simultaneous errors surfaces first if a table is malformed.
- **Change 4: element type of `NativeLabour.Lines`.** The new code assumes `Lines` yields `JToken`, as the original's `line["p"]` and `line["perCap"]` casts imply. If it yields some other type, this is a compile-time issue only, not a behaviour change.
- **Left out on purpose.** In `Stock`, the `services` array is still built eagerly. Making it lazy would skip `(string)row["kind"]` casts that can throw.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class IndustrySite
    {
        JObject Hires()
        {
            var lp=w.Data["labourParams"];
            int co=(int)lp["co"];
            if (On(b["plot"]) || On(lp["test"]) || co<0 || !(D(b["wage"])>0)) return null;
            var home=t.Find("nations",(string)t["states"][s]["nation"]);
            double par=D(home?["par0"]);
            double land=(string)home?["archetype"]=="frontier_union" || (string)home?["id"]=="unclaimed" ? 1.3 : 1;
            double cash=.1*(.8*(2.4*(12.0/52))/(par>0?par:1)*land);
            var labour=state["labour"];
            double peas=Math.Max(0,NativeLabour.Workers(w,s,co)-At(labour["crewPeas"],s));
            if (P>0)
            {
                var onPlot=state["households"]["onPlot"];
                int bp=s*P;
                for (int q=0;q<P;q++) peas+=At(onPlot,bp+q);
            }
            double staff=Staff(b), pay=0;
            var emp=List(Employment.View(b["emp"]));
            var staffLines=recipe.Staff;
            if (staffLines.Length>0)
            {
                var wageTok=labour["wage"];
                int generic=0; bool haveGeneric=false;
                int sp=s*P;
                for (int i=0;i<staffLines.Length;i++)
                {
                    int q=staffLines[i].Profession;
                    if (q<0)
                    {
                        if (!haveGeneric) { generic=(int)lp["generic"]; haveGeneric=true; }
                        q=generic;
                    }
                    pay+=D(emp.ElementAtOrDefault(i))*At(wageTok,sp+q);
                }
            }
            double wage=staff>0?pay/staff:0;
            return new JObject { ["staff"]=staff,["peasantsLeft"]=peas,["wage"]=wage,["peasantSpend"]=cash,["demand"]=staff*Math.Max(0,wage-cash) };
        }

        void Workforce(JObject output,double[] purchases)
        {
            var workforce=new JArray();
            var vacancies=new JArray();
            output["workforce"]=workforce;
            output["staffShort"]=vacancies;
            if (On(b["plot"])) return;
            var lines=NativeLabour.Lines(w,b);
            var emp=List(Employment.View(b["emp"]));
            bool active=!On(b["mothballed"]) && !On(b["closed"]);
            double utilization=Math.Max(.35,(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0));
            var h=state["households"];

            JToken hEmployed=null,hOnPlot=null; bool hInit=false;
            double Jobless(int st,int q)
            {
                double workers=NativeLabour.Workers(w,st,q);
                if (!hInit) { hEmployed=h["employed"]; hOnPlot=h["onPlot"]; hInit=true; }
                int k=st*P+q;
                return Math.Max(0,workers-At(hEmployed,k)-At(hOnPlot,k));
            }

            // group lines by profession: first-occurrence key order, original element order (as GroupBy)
            var lineList=new List<JToken>();
            var keyList=new List<int>();
            foreach (JToken line in lines) { lineList.Add(line); keyList.Add((int)line["p"]); }
            int L=lineList.Count;

            var vacList=new List<JObject>();
            var vacKeys=new List<double>();

            if (L>0)
            {
                var profArr=t.Rows("professions").ToArray();
                var goodsTok=purchases!=null ? t["goods"] : null;
                int nGoods=purchases!=null ? goodsTok.Count : 0;
                bool empIsArray=b["emp"] is JArray;
                var statesTok=empIsArray ? t["states"] : null;
                int nStates=empIsArray ? statesTok.Count : 0;
                JToken nationTok=null; bool nationInit=false;
                JToken wageTok=null,wlTok=null,solTok=null; bool tokInit=false;
                var done=new bool[L];

                for (int start=0;start<L;start++)
                {
                    if (done[start]) continue;
                    int q=keyList[start];
                    double full=0,employed=0,need=0;
                    for (int i=start;i<L;i++)
                    {
                        if (keyList[i]!=q) continue;
                        done[i]=true;
                        double f=(double)lineList[i]["perCap"]*cap;
                        full+=f;
                        employed+=D(emp.ElementAtOrDefault(i));
                        if (active) need+=f*utilization;
                    }
                    var prof=q>=0 && q<profArr.Length ? profArr[q] : default;
                    var spend=new JArray();
                    if (purchases!=null)
                    {
                        // stable top-3 by value descending among v>0 (ties keep lower index first)
                        int g0=-1,g1=-1,g2=-1;
                        double v0=0,v1=0,v2=0;
                        int off=(n*P+q)*nGoods;
                        for (int g=0;g<nGoods;g++)
                        {
                            double v=purchases[off+g];
                            if (!(v>0)) continue;
                            if (g0<0 || v>v0) { g2=g1; v2=v1; g1=g0; v1=v0; g0=g; v0=v; }
                            else if (g1<0 || v>v1) { g2=g1; v2=v1; g1=g; v1=v; }
                            else if (g2<0 || v>v2) { g2=g; v2=v; }
                        }
                        if (g0>=0) spend.Add(new JObject { ["good"]=goodsTok[g0]["id"],["value"]=v0 });
                        if (g1>=0) spend.Add(new JObject { ["good"]=goodsTok[g1]["id"],["value"]=v1 });
                        if (g2>=0) spend.Add(new JObject { ["good"]=goodsTok[g2]["id"],["value"]=v2 });
                    }
                    int gi=s*P+q;
                    string profId=(string)prof?["id"]??q.ToString();
                    string profName=(string)prof?["name"]??q.ToString();
                    if (!tokInit) { wageTok=state["labour"]["wage"]; tokInit=true; }
                    double wageHere=At(wageTok,gi);
                    if (wlTok==null) wlTok=h["wl"];
                    double wl=At(wlTok,gi);
                    if (solTok==null) solTok=(state["health"] as JObject)?["solAdd"];
                    double sol=Math.Max(0,Math.Min(99,wl+At(solTok,gi)));
                    workforce.Add(new JObject { ["prof"]=profId,["name"]=profName,
                        ["employed"]=employed,["need"]=need,["full"]=full,["wage"]=wageHere,
                        ["sol"]=sol,["spend"]=spend });
                    if (!empIsArray || need<=0 || employed>=need*.95) continue;
                    int bestSt=-1;
                    double maximum=.05;
                    for (int st=0;st<nStates;st++)
                    {
                        if (st==s) continue;
                        if (!nationInit) { nationTok=state["states"]["nation"]; nationInit=true; }
                        if (At(nationTok,st)!=n) continue;
                        double available=Jobless(st,q);
                        if (available<=maximum) continue;
                        maximum=available;
                        bestSt=st;
                    }
                    JObject best=bestSt>=0 ? new JObject { ["state"]=statesTok[bestSt]["id"],["jobless"]=maximum } : null;
                    double shortBy=need-employed;
                    var row=new JObject { ["prof"]=prof?["id"]??new JValue(q),["need"]=need,["employed"]=employed,
                        ["short"]=shortBy,["joblessHere"]=Jobless(s,q),["nearest"]=best };
                    // stable descending insertion (same ordering as OrderByDescending with Comparer<double>.Default)
                    int pos=vacKeys.Count;
                    while (pos>0 && vacKeys[pos-1].CompareTo(shortBy)<0) pos--;
                    vacKeys.Insert(pos,shortBy);
                    vacList.Insert(pos,row);
                }
            }
            var sorted=new JArray();
            for (int i=0;i<vacList.Count;i++) sorted.Add(vacList[i]);
            output["staffShort"]=sorted;
        }

        JObject Stock()
        {
            if (On(b["plot"])) return null;
            double run=(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0), running=cap*(run>0?run:1);
            var inputs=new JArray();
            var outputs=new JArray();
            var services=(t.Has("services")?t.Rows("services"):t.Rows("goods").Where(row=>(string)row["kind"] is "freight" or "service")).ToArray();
            var inFill=b["inFill"];
            var inStock=b["inStock"] as JObject;
            var recipeInputs=recipe.Inputs;
            for (int k=0;k<recipeInputs.Length;k++)
            {
                var x=recipeInputs[k];
                if (!(x.PerCapacity>0)) continue;
                if (x.IsService)
                {
                    inputs.Add(new JObject { ["good"]=services[x.Index]["id"],["service"]=true,["fill"]=At(inFill,k,1) });
                    continue;
                }
                var good=t["goods"][x.Index];
                string id=(string)good["id"];
                double stock=NativeWorld.Shelf.Read(inStock,id)??0, need=x.PerCapacity*running;
                inputs.Add(new JObject { ["good"]=id,["service"]=(string)good["spoil"]=="Never stored",["stock"]=stock,["need"]=need,
                    ["weeks"]=need>0 ? stock/need : (double?)null,["normal"]=4,["fill"]=need>0?Math.Min(1,stock/need):1 });
            }
            var heldTok=b["held"] as JObject;
            var outAvg=b["outAvg"] as JObject;
            foreach (var x in recipe.Outputs)
            {
                if (x.IsService) continue;
                var good=t["goods"][x.Index];
                string id=(string)good["id"],spoil=(string)good["spoil"];
                if (spoil=="Never stored") continue;
                var curve=PriceCurve.ForGood(id,spoil,D(good["spoilWeek"]),D(good["cover"]),D(good["eta"]));
                double held=NativeWorld.Shelf.Read(heldTok,id)??0, sales=NativeWorld.Shelf.Read(outAvg,id)??0;
                outputs.Add(new JObject { ["good"]=id,["held"]=held,["normal"]=sales,["weeks"]=sales>0?held/sales:(double?)null,
                    ["cover"]=curve.Cover,["ask"]=sales>0?curve.ShelfPrice(1,held,sales):(double?)null });
            }
            return new JObject { ["inputs"]=inputs,["outputs"]=outputs,["factor"]=(BuildingMetrics.Read(b,BuildingMetrics.Field.InputFactor)??1),["floor"]=.5 };
        }

        JObject Office()
        {
            var row=t.Find("buildings",type);
            double level=!t.Has("methods") && D(row?["jobsPerLevel"])>0 ? D(row["jobsPerLevel"]) : 1;
            string tech=(string)ProductionMethods.Shared(t).Parts((string)b["method"])?["technique"];
            double rate=D(t.Find("methods",tech)?["bureaucracy"]);
            if (rate==0) rate=10;
            double staff=(BuildingMetrics.Read(b,BuildingMetrics.Field.StaffFill)??1), run=(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0), plan=BuildingMetrics.Read(b,BuildingMetrics.Field.RunPlan)??run;
            double low=1;
            void Fold(string key)
            {
                if(b[key]?.Annotation<InputFills>() is InputFills fills)low=fills.Minimum(low);
                else foreach (var f in List(b[key])) low=Math.Min(low,D(f,1));
            }
            Fold("inFill");
            Fold("runFill");
            double inputs=.5+.5*Math.Max(0,low);
            double eff=On(row?["public"]) && !On(b["closed"]) && !On(b["mothballed"])? cap/level*Math.Min(run,plan*staff)*inputs:0;
            return new JObject { ["effective"]=eff,["rate"]=rate,["points"]=eff*rate,["staff"]=staff,["inputs"]=inputs,["run"]=plan };
        }

        JObject Trade()
        {
            var goods=new Dictionary<string,JObject>();
            var partners=new Dictionary<int,JObject>();
            double units=0;
            var goodsTok=t["goods"];
            foreach (var route in List(NativeWorld.RouteView((state["trade"] as JObject)?["routes"],state:s)))
            {
                int src=(int)route["src"],dest=(int)route["dst"];
                double q=D(route["avg"],D(route["flow"]));
                if ((src!=s && dest!=s) || q<=0) continue;
                string dir=src==s?"out":"in";
                int other=src==s?dest:src;
                units+=q;
                string id=(string)goodsTok[(int)route["good"]]["id"];
                if (!goods.TryGetValue(id,out var g))
                    goods[id]=g=new JObject { ["good"]=id,["in"]=0,["out"]=0,["value"]=0 };
                NativeWorld.Put(g,dir,D(g[dir])+q);
                NativeWorld.Put(g,"value",D(g["value"])+q*D(route["landed"]));
                if (!partners.TryGetValue(other,out var partner))
                {
                    partner=new JObject { ["in"]=0,["out"]=0 };
                    if (other>=0)
                    {
                        var st=t["states"][other];
                        partner["state"]=st["id"];
                        partner["name"]=st["name"]??st["id"];
                    }
                    else
                    {
                        partner["region"]=-1-other;
                        partner["name"]=(string)t.Rows("overseas").ElementAtOrDefault(-1-other)?["name"]??"Overseas";
                    }
                    partners[other]=partner;
                }
                NativeWorld.Put(partner,dir,D(partner[dir])+q);
            }
            bool leader=At((state["diplo"] as JObject)?["union"],n,-1)==n;
            double bonus=NativeBlocs.Fx(w,n,"tradeCap");
            double per=4800*(1+(leader?.25:0)+bonus);
            var lines=new JArray();
            if (leader) lines.Add("Trade League leader +25%");
            if (bonus!=0) lines.Add($"Trade League principle: External trade +{Math.Floor(bonus*100+.5)}%");
            JArray Sort(IEnumerable<JObject> rows) => new JArray(rows.OrderByDescending(x=>D(x["in"])+D(x["out"])));
            return new JObject { ["units"]=units,["per"]=per,["base"]=4800,["lines"]=lines,["need"]=units/per,
                ["goods"]=Sort(goods.Values),["partners"]=Sort(partners.Values) };
        }
    }
}
```