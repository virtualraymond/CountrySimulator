# PopulationFood.cs (act)

- C# file: `Unity/Assets/Simulation/Native/PopulationFood.cs`
- JavaScript reference: `worker/famine.js`
- Model: claude-opus-5-5 (high effort); 16250 tokens in, 22783 out, about $0.52
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Column caching (data layout / allocations).** `At()` called `w.Column(col)` for every element: once per profession in every state, and four times per good in every selected state. Each column is now resolved once per `Read`/`Harvest` call through a small lazy `Col` wrapper and then indexed directly. A column is only resolved when the original would first have touched it, so the order of evaluation is unchanged. Estimated **5–50×** on the state and market loops, depending on what `Column` costs (unmeasured).
2. **Hoisted JToken lookups (hot-path restructuring).** String-keyed lookups such as `s["states"]["nation"]`, `h["heads"]`, `m["demand"]` and `s["pop"] is JObject` used to run inside the inner loops. Each is now evaluated once, at the first point the original evaluated it. Estimated **2–4×** on the same loops (unmeasured).
3. **Parallel struct rows (data layout).** Filtering, sums, the market index `(int)row["s"]`, `ownFamine` and the starving sort read plain fields of a `StateRow` struct instead of casting JTokens. The values are the same doubles and ints that were stored in the JObjects. The LINQ `OrderByDescending().ThenByDescending()` is replaced by a stable insertion sort using the same `CompareTo` semantics. Estimated **1.5–3×** on post-processing (unmeasured).
4. **Harvest accumulation (algorithmic / allocations).** `FirstOrDefault` over the JArray plus a JToken read-modify-write on every `Add` is replaced by small typed lists. JObjects are built once at the end, in the same order with the same property order and the same integer/float token types. Columns are cached here too, and the lowercase disaster keys are precomputed. Estimated **2–5×** for `Harvest` (unmeasured).
5. **Minor (hot path).**
   - `Name` looks up `t[table]` once instead of three times, and still skips the lookup when `i<0`.
   - The contribution shares use stored doubles instead of `(double)row["qty"]`.
   - The three `Sum` passes are fused into one loop, keeping separate accumulators in the same order.
   
   Estimated **<1.2×** (unmeasured).

## Risks

- **Change 1:** this assumes `NativeWorld.Column` is pure for the duration of one call and returns an array the caller may keep. If `Column` returns a shared scratch buffer that the next `Column` call overwrites, cached columns would read stale data. Please check `NativeWorld.Column`. Otherwise the change is behaviour-identical.
- **Changes 2–5:** none.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class PopulationFood
    {
        // Lazily resolved column: w.Column is called once (on first in-range-eligible access) instead of per element.
        // Semantics match the old At(): non-JObject or negative index -> fallback; index past the end -> fallback.
        sealed class Col
        {
            readonly NativeWorld w; readonly JToken tok; readonly bool obj;
            bool loaded; int len; Func<int,double> get;
            public Col(NativeWorld w,JToken tok) { this.w=w; this.tok=tok; obj=tok is JObject; }
            public double At(int i,double fallback=0)
            {
                if (!obj || i<0) return fallback;
                if (!loaded)
                {
                    var a=w.Column(tok);
                    len=a.Length;
                    get=j=>NativeWorld.NumberAt(a, j);
                    loaded=true;
                }
                return i<len ? get(i) : fallback;
            }
        }

        struct StateRow { public int S, Nation, Famine; public double Pop, Starve, Severe; }

        static readonly string[] Disasters={"","Flood","Drought","Frost"};
        static readonly string[] DisasterKeys={"","flood","drought","frost"};

        public static JObject Read(NativeWorld w,int n,string panel,Dictionary<string,double[]> purchases)
        {
            var t=NativeData.Tables(w.Data);
            var s=w.State; var h=s["households"]; var m=s["markets"];
            int G=t["goods"].Count, P=t.Has("professions") ? t["professions"].Count : 0;
            string Name(string table,int i)
            {
                if (i<0) return i.ToString();
                var tb=t[table];
                return i<tb.Count ? (string)tb[i]["name"]??(string)tb[i]["id"] : i.ToString();
            }
            var tStates=t["states"];
            int stateCount=tStates.Count;
            bool popObj=s["pop"] is JObject;
            Col cNation=null,cRelief=null,cSize=null,cHealth=null,cHeads=null,cFood=null,cFE=null,cFam=null;
            int hhFillObj=-1;
            var states=new List<JObject>(); var info=new List<StateRow>();
            for (int i=0;i<stateCount;i++)
            {
                int owner=(int)(cNation??(cNation=new Col(w,s["states"]["nation"]))).At(i);
                double step=Math.Max(0,Math.Min(3,(cRelief??(cRelief=new Col(w,s["nations"]["poorRelief"]))).At(owner)));
                double size=(cSize??(cSize=new Col(w,s["socsec"]?["size"]))).At(owner,2);
                double bonus=(cHealth??(cHealth=new Col(w,s["health"]?["food"]))).At(owner)+(step<=0 || size<=0 ? 0 : Math.Max(1,Math.Min(5,size))*(step==3?.03:.02));
                double pop=0,starve=0,severe=0,fed=0;
                int baseK=i*P;
                for (int p=0;p<P;p++)
                {
                    int k=baseK+p;
                    double heads=(cHeads??(cHeads=new Col(w,h["heads"]))).At(k);
                    if (heads<=0) continue;
                    pop+=heads;
                    fed+=heads*(cFood??(cFood=new Col(w,h["foodFill"]))).At(k);
                    double fill=(cFE??(cFE=new Col(w,h["fE"]))).At(k,1)+bonus;
                    if (popObj && fill<.4) starve+=heads;
                    if (popObj && fill<.2) severe+=heads;
                }
                if (pop<=0) continue;
                double starveR=starve/pop, severeR=severe/pop;
                int fam;
                var row=new JObject { ["s"]=i,["id"]=tStates[i]["id"],["name"]=Name("states",i),
                    ["nation"]=owner,["people"]=pop,["starve"]=starveR,["severe"]=severeR,
                    ["famine"]=(fam=(cFam??(cFam=new Col(w,s["pop"]?["famState"]))).At(i)>0?1:0) };
                if (hhFillObj<0) hhFillObj=m["hhFill"] is JObject ? 1 : 0;
                if (hhFillObj==1) row["fed"]=fed/pop;
                states.Add(row);
                info.Add(new StateRow { S=i,Nation=owner,Famine=fam,Pop=pop,Starve=starveR,Severe=severeR });
            }
            var parts=(panel??"").Split('|');
            string scope=parts.ElementAtOrDefault(1), state=parts.ElementAtOrDefault(2);
            bool all=scope=="all";
            int country=int.TryParse(scope,out int selected)?selected:n;
            var pool=new List<JObject>(); var poolIx=new List<int>();
            for (int r=0;r<states.Count;r++)
                if (all || info[r].Nation==country) { pool.Add(states[r]); poolIx.Add(r); }
            bool found=false;
            for (int r=0;r<pool.Count;r++)
                if ((string)pool[r]["id"]==state) { found=true; break; }
            if (!found) state=null;
            var sel=new List<JObject>(); var selIx=new List<int>();
            for (int r=0;r<pool.Count;r++)
                if (state==null || (string)pool[r]["id"]==state) { sel.Add(pool[r]); selIx.Add(poolIx[r]); }
            var selS=new int[selIx.Count];
            for (int j=0;j<selS.Length;j++) selS[j]=info[selIx[j]].S;
            var nations=info.Select(x=>x.Nation).Distinct().OrderBy(i=>i==n?0:1)
                .ThenBy(i=>Name("nations",i),StringComparer.CurrentCulture)
                .Select(i=>new JObject { ["n"]=i,["name"]=Name("nations",i) });
            var rows=new JArray(); var contribution=new JArray(); var contribQty=new List<double>();
            var goods=t.Rows("needs").FirstOrDefault(r=>(string)r["id"]=="staple_food")?["goods"] as JArray;
            double[] qty=null;
            purchases?.TryGetValue("qtyS",out qty);
            Col cDemand=null,cPrice=null,cSupply=null,cBand=null;
            double total=0;
            foreach (var item in goods??new JArray())
            {
                string id=(string)item["good"];
                int g=t["goods"].IndexOf(id);
                string name=g>=0 ? Name("goods",g) : id;
                double sell=0,buy=0,pw=0,pn=0,px=0,bought=0;
                int pu=0;
                bool ration=false;
                if (g>=0) for (int j=0;j<selS.Length;j++)
                {
                    int i=selS[j]*G+g;
                    double d=(cDemand??(cDemand=new Col(w,m["demand"]))).At(i), price=(cPrice??(cPrice=new Col(w,m["price"]))).At(i);
                    sell+=(cSupply??(cSupply=new Col(w,m["supply"]))).At(i); buy+=d;
                    ration|=(cBand??(cBand=new Col(w,m["band"]))).At(i)>0;
                    if (!double.IsNaN(price) && !double.IsInfinity(price)) { pw+=d; pn+=d*price; pu++; px+=price; }
                    if (qty?[i]>0) bought+=qty[i];
                }
                rows.Add(new JObject { ["id"]=id,["name"]=name,["price"]=pw>0 ? pn/pw : pu>0 ? px/pu : (double?)null,
                    ["sell"]=sell,["buy"]=buy,["balance"]=sell-buy,["short"]=ration,["priced"]=buy>0 && sell<buy*.98 && !ration });
                contribution.Add(new JObject { ["id"]=id,["name"]=name,["qty"]=bought });
                contribQty.Add(bought);
                total+=bought;
            }
            for (int k=0;k<contribution.Count;k++)
            {
                var row=contribution[k];
                row["share"]=total>0 ? contribQty[k]/total : 0;
                if (total<=0) row["qty"]=null;
            }
            double people=0, hungry=0, worst=0;
            for (int j=0;j<selIx.Count;j++)
            {
                var r=info[selIx[j]];
                people+=r.Pop;
                hungry+=r.Starve*r.Pop;
                worst+=r.Severe*r.Pop;
            }
            // starving: starve>0, famine desc, then people*starve desc (stable, CompareTo semantics as LINQ)
            var stIx=new List<int>();
            for (int j=0;j<selIx.Count;j++) if (info[selIx[j]].Starve>0) stIx.Add(selIx[j]);
            for (int a=1;a<stIx.Count;a++)
            {
                int x=stIx[a]; var rx=info[x]; double kx=rx.Pop*rx.Starve;
                int b=a;
                while (b>0)
                {
                    var ry=info[stIx[b-1]];
                    bool before=rx.Famine>ry.Famine || (rx.Famine==ry.Famine && kx.CompareTo(ry.Pop*ry.Starve)>0);
                    if (!before) break;
                    stIx[b]=stIx[b-1]; b--;
                }
                stIx[b]=x;
            }
            var starving=new List<JObject>(stIx.Count);
            for (int j=0;j<stIx.Count;j++) starving.Add(states[stIx[j]]);
            int ownFamine=0;
            for (int r=0;r<info.Count;r++) if (info[r].Nation==n && info[r].Famine>0) ownFamine++;
            var famineNames=new List<JToken>();
            for (int j=0;j<sel.Count;j++) if (info[selIx[j]].Famine>0) famineNames.Add(sel[j]["name"]);
            string target=state??(string)starving.FirstOrDefault()?["id"];
            var triage=PopulationTriage.Read(w,n,purchases);
            return new JObject {
                ["me"]=n,["filter"]=new JObject { ["country"]=all ? "all" : int.TryParse(scope,out _) ? new JValue(country) : "own",["state"]=state },
                ["nations"]=new JArray(nations),["pool"]=new JArray(pool),
                ["ownFamine"]=ownFamine,
                ["famineNames"]=new JArray(famineNames),
                ["rows"]=rows,["contribution"]=contribution,["haveBought"]=total>0,
                ["donut"]=new JObject { ["people"]=people,["none"]=Math.Max(0,people-hungry),["mild"]=Math.Max(0,hungry-worst),["severe"]=worst },
                ["starving"]=new JArray(starving),["harvest"]=Harvest(w,selS),["triage"]=triage,["target"]=target,
                ["targetTriage"]=triage.FirstOrDefault(x=>(string)x["state"]==target),
                ["scopeName"]=state!=null ? (string)sel[0]["name"] : all ? "all countries" : Name("nations",country) };
        }

        sealed class HarvestAcc
        {
            public readonly List<string> Keys=new List<string>(), Names=new List<string>(), Icons=new List<string>();
            public readonly List<int> States=new List<int>();
            public readonly List<double> Intensity=new List<double>();
            public void Add(string key,string name,string icon,int count,double amount)
            {
                int r=Keys.IndexOf(key);
                if (r<0)
                {
                    r=Keys.Count;
                    Keys.Add(key); Names.Add(name); Icons.Add(icon); States.Add(0); Intensity.Add(0.0);
                }
                States[r]=States[r]+count;
                Intensity[r]=Intensity[r]+amount*count;
            }
        }

        static JArray Harvest(NativeWorld w,int[] sel)
        {
            var result=new JArray();
            if (!(w.State["harvest"] is JObject hv) || (bool?)hv["on"]!=true || sel.Length==0) return result;
            var acc=new HarvestAcc();
            Col cDis=null,cMult=null,cQ=null;
            for (int j=0;j<sel.Length;j++)
            {
                int i=sel[j], d=(int)(cDis??(cDis=new Col(w,hv["disaster"]))).At(i);
                if (d>0 && d<Disasters.Length)
                    acc.Add(DisasterKeys[d],Disasters[d],"warning",1,((cMult??(cMult=new Col(w,hv["dMult"]))).At(i)-1)*100);
                double q=(cQ??(cQ=new Col(w,hv["q"]))).At(i,1);
                if (q<=.95) acc.Add("poor","Poor harvest","grain",1,(q-1)*100);
            }
            int regime=(int?)hv["regime"]??0;
            if (regime==1 || regime==2) acc.Add(regime==1?"wet":"dry",regime==1?"Wet run of years":"Dry run of years","weather",sel.Length,-10);
            if ((int?)hv["blightGood"]>=0)
            {
                var good=NativeData.Tables(w.Data)["goods"][(int)hv["blightGood"]];
                acc.Add("blight","Blight ("+((string)good["name"]??(string)good["id"])+")","warning",sel.Length,(.65-1)*100);
            }
            for (int r=0;r<acc.Keys.Count;r++)
            {
                int cnt=acc.States[r];
                result.Add(new JObject { ["key"]=acc.Keys[r],["name"]=acc.Names[r],["icon"]=acc.Icons[r],
                    ["states"]=cnt,["intensity"]=acc.Intensity[r]/cnt });
            }
            return result;
        }
    }
}
```