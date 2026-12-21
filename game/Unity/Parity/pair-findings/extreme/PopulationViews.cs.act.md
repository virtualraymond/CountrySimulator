# PopulationViews.cs (act)

- C# file: `Unity/Assets/Simulation/Native/PopulationViews.cs`
- JavaScript reference: `ui/screens/population.js`
- Model: claude-opus-5-5 (high effort); 28777 tokens in, 14262 out, about $0.40
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Allocations, `ReadCore` households.** `JObject.FromObject(new{...})` ran reflection-based serialisation once per state×profession cell. It is replaced by building the `JObject` directly, with the same property names, order and `Float` values. Estimated 5–20× on that loop (unmeasured).
2. **Data layout / hoisting, `ReadCore`.** Each cell made about 13 `Num` calls, and each call did a `JObject` key lookup plus a `Dictionary<JToken,…>` lookup. Column arrays are now resolved once, during the first iteration, in exactly the original order. The `supply` column is still resolved lazily, only when first needed. Inner work becomes plain array indexing. Estimated 3–6× on the remaining per-cell cost (unmeasured).
3. **LINQ, closures and enumerators, `ReadCore`.** The nested `Select`, `Enumerable.Range`, the `JArray(IEnumerable)` builds and the `own.Sum` lambdas are replaced by explicit loops. The additions happen in the same order. Estimated 1.3–2× on the panel build (unmeasured).
4. **Hoisting, `FarmShares`.** The per-state `Num` lookups are replaced by columns resolved lazily, once. Array bounds checks still run before column resolution (via `ref` locals), so any exception order is preserved. Estimated 2–4× on the state loop (unmeasured).
5. **Regex, `FarmShares`.** The static `Regex.IsMatch` call (cache lookup on every call) is replaced by one static `Regex` instance with the same pattern and options. Estimated 1.2–2× on the building-type scan (unmeasured).
6. **Allocations / LINQ, `Bind`.** `own` is now built with two plain loops, with no `Range`/`Where`/closure/`ToArray` growth. `FarmShares`' final `Select` is also a plain loop. Small gain, about 1.1–1.5× for those lines (unmeasured).
7. **Closure removal, `Summarise`.** The `Reset` local function captured `data` and allocated a display class; it is now a static method. The `want` null test is lifted out of the inner goods loop, using two loops with identical per-element operation order. Estimated 1.05–1.3× (unmeasured).
8. **Micro, `Record`.** `samples.Last()` is replaced by direct indexing. Negligible gain.

## Risks

- **Change 1.** `JObject.FromObject` goes through `JsonSerializer.CreateDefault()`, which applies `JsonConvert.DefaultSettings`. If the project registers a global converter for `double`, the old path would have applied it and the new one does not. The values, types and property order are otherwise identical.
- **All other changes:** none. Column resolution order, exception order, arithmetic order and the shared-dictionary mutation order in `Summarise` are preserved.

## Optimised file

```csharp
using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class PopulationViews
    {
        static readonly System.Text.RegularExpressions.Regex LandGroup =
            new System.Text.RegularExpressions.Regex(@"^Land\b");

        readonly List<(int week,float[] heads,float[] wages)> samples = new List<(int,float[],float[])>();
        readonly SortedDictionary<int,double?[]> years = new SortedDictionary<int,double?[]>();
        readonly Dictionary<int,Queue<(int week,double price)>> channels = new Dictionary<int,Queue<(int,double)>>();
        Dictionary<string,double[]> purchases;
        public Dictionary<string,double[]> Purchases => purchases;
        NativeWorld world;
        GameTables tables;
        Recipes recipes;
        int[] owners, own;
        int me, week, np, ng, ns;
        JToken H,L,Pop;
        readonly Dictionary<JToken,double[]> values = new Dictionary<JToken,double[]>();

        double[] Column(JToken field)
        {
            if(field == null || field.Type == JTokenType.Null) return null;
            if(values.TryGetValue(field,out var numbers)) return numbers;
            if(field is JArray a) return values[field] = a.ToObject<double[]>();
            var data = world.Column(field);
            return values[field] = NativeWorld.Numbers(data);
        }

        double Num(JToken o,string key,int i,double fallback=0) =>
            o is JObject && Column(o[key]) is double[] a && i>=0 && i<a.Length ? a[i] : fallback;

        // Same resolution as Num without the index: null when o is not an object or the column is missing.
        double[] Col(JToken o,string key) => o is JObject ? Column(o[key]) : null;

        static double Get(double[] a,int i) => a!=null && i>=0 && i<a.Length ? a[i] : 0;

        void Bind(NativeWorld w,int n)
        {
            world=w;
            me=n;
            values.Clear();
            var t=NativeData.Tables(w.Data);
            if(t!=tables) {tables=t;recipes=Recipes.Shared(t);}
            np=t.Rows("professions").Count(); ng=t["goods"].Count; ns=t["states"].Count;
            owners=w.Column<int>(w.State["states"]["nation"]);
            int count=0;
            for(int s=0;s<ns;s++) if(owners[s]==n) count++;
            var list=new int[count];
            for(int s=0,k=0;s<ns && k<count;s++) if(owners[s]==n) list[k++]=s;
            own=list;
            H=w.State["households"]; L=w.State["labour"]; Pop=w.State["pop"] as JObject;
            week=(int)w.State["week"];
        }

        double?[] FarmShares()
        {
            var labour=new double[tables["nations"].Count];
            var farm=new double[labour.Length];
            double[] lab=null,plotS=null;
            bool ready=false;
            for(int s=0;s<ns;s++)
            {
                int o=owners[s];
                if(o<0) continue;
                ref double lo=ref labour[o];
                if(!ready) lab=Col(H,"labour");
                lo+=Math.Max(0,Get(lab,s));
                ref double fo=ref farm[o];
                if(!ready) {plotS=Col(H,"onPlotS"); ready=true;}
                fo+=Get(plotS,s);
            }
            var farms=new HashSet<string>(StringComparer.Ordinal);
            foreach(var type in tables.Rows("buildings"))
                if(LandGroup.IsMatch(Scalar.Text(type["group"])??""))
                    farms.Add(Scalar.Text(type["id"]));
            foreach(var b in world.State["buildings"])
            {
                if(BuildingMetrics.Plot(b) || !farms.Contains(BuildingMetrics.KindOf(b)) ||
                    Scalar.OptionalFlag(b["closed"])==true || !(b["emp"] is JArray emp))continue;
                int n=owners[BuildingMetrics.StateOf(b)];
                if(n>=0)for(int i=0,size=Employment.Count(emp);i<size;i++)farm[n]+=Employment.At(emp,i);
            }
            var result=new double?[farm.Length];
            for(int n=0;n<farm.Length;n++)
                result[n]=labour[n]>0 ? farm[n]/labour[n] : (double?)null;
            return result;
        }

        public void Record(NativeWorld w,int n,JObject scratch,JArray reasons)
        {
            Bind(w,n);
            if(scratch?["hh"] == null || samples.Count>0 && samples[samples.Count-1].week>week)
            {
                samples.Clear(); years.Clear(); channels.Clear(); purchases=null;
            }
            if(samples.Count>0 && samples[samples.Count-1].week==week) return;
            purchases=Summarise(scratch?["hh"] as JObject);
            int start=(int?)w.State["startYear"] ?? 1836;
            if(samples.Count==0 || new GameDate(week-1,start).MonthEnd)
            {
                years[new GameDate(week,start).Year]=FarmShares();
                if(years.Count>64) years.Remove(years.First().Key);
            }
            samples.Add((week,Array.ConvertAll(Column(H["heads"]),x=>(float)x),Array.ConvertAll(Column(L["wage"]),x=>(float)x)));
            if(samples.Count>52) samples.RemoveAt(0);
        }

        static void Reset(Dictionary<string,double[]> data,string key,int size)
        {
            if(!data.TryGetValue(key,out var row) || row.Length!=size)data[key]=new double[size];
            else Array.Clear(row,0,size);
        }

        Dictionary<string,double[]> Summarise(JObject hh)
        {
            if(hh?["got"]==null) return null;
            // Campaign panels read only the latest summary. Standalone readers
            // can retain earlier snapshots and therefore get independent arrays.
            var data=world.LiveAccounts && purchases!=null?purchases:new Dictionary<string,double[]>(10);
            int count=tables["nations"].Count*np*ng;
            Reset(data,"qty",count); Reset(data,"val",count); Reset(data,"want",count);
            Reset(data,"stapleShort",ns); Reset(data,"stapleNeed",ns); Reset(data,"stapleGot",ns);
            Reset(data,"stapleOrd",ns); Reset(data,"plotEat",ns);
            Reset(data,"qtyS",ns*ng); Reset(data,"stapleShortG",ns*np);
            var got=Column(hh["got"]); var want=Column(hh["qG"]); var price=Column(world.State["markets"]["price"]);
            var eatG=Column(hh["eatG"]); var stapleQ=Column(hh["stapleQ"]);
            var stapleNeed=Column(hh["stapleNeed"]); var stapleGot=Column(hh["stapleGot"]);
            var shortState=data["stapleShort"]; var shortGroup=data["stapleShortG"];
            var needed=data["stapleNeed"]; var eaten=data["plotEat"];
            var received=data["stapleGot"]; var ordered=data["stapleOrd"];
            var qty=data["qty"];var val=data["val"];var stateQty=data["qtyS"];var wanted=data["want"];
            static double At(double[] values,int i)=>values!=null && i<values.Length ? values[i] : 0;
            for(int s=0;s<ns;s++) for(int p=0;p<np;p++)
            {
                int i=s*np+p;
                double eat=At(eatG,i),ord=At(stapleQ,i)+eat;
                double need=At(stapleNeed,i),fed=At(stapleGot,i);
                shortState[s]+=shortGroup[i]=Math.Max(0,Math.Max(ord,need)-(fed+eat));
                needed[s]+=need; received[s]+=fed; ordered[s]+=ord; eaten[s]+=eat;
                if(owners[s]<0)continue;
                int origin=i*ng,destination=(owners[s]*np+p)*ng,local=s*ng;
                if(want!=null)
                {
                    for(int g=0;g<ng;g++)
                    {
                        double q=got[origin+g];
                        if(q>0)
                        {
                            qty[destination+g]+=q;
                            val[destination+g]+=q*price[local+g];
                            stateQty[local+g]+=q;
                        }
                        if(want[origin+g]>0)wanted[destination+g]+=want[origin+g];
                    }
                }
                else
                {
                    for(int g=0;g<ng;g++)
                    {
                        double q=got[origin+g];
                        if(q>0)
                        {
                            qty[destination+g]+=q;
                            val[destination+g]+=q*price[local+g];
                            stateQty[local+g]+=q;
                        }
                    }
                }
            }
            return data;
        }

        double Living(int i) => Math.Max(0,Math.Min(99,Num(H,"wl",i)+Num(world.State["health"],"solAdd",i)));
        double Jobless(int i) => Math.Max(0,Num(L,"supply",i)-Num(H,"employed",i)-Num(H,"onPlot",i));
        string StateName(int s) => (string)(tables["states"][s]["name"] ?? tables["states"][s]["id"]);

        internal void ReadCore(NativeWorld w,int n,string panel,JObject view)
        {
            if(panel!="workforce" && panel!="population" && panel?.StartsWith("population|",StringComparison.Ordinal)!=true) return;
            Bind(w,n);
            if(panel=="workforce") {view["workforce"]=Workforce(); return;}
            view["report"]=Report(panel);
            var ownStates=own;
            int nOwn=ownStates.Length;

            double jobs=0;
            if(nOwn>0)
            {
                var cLabour=Col(H,"labour");
                for(int k=0;k<nOwn;k++) jobs+=Get(cLabour,ownStates[k]);
            }
            if(jobs>0)
            {
                var cJobless=Col(H,"jobless");
                double jobless=0;
                for(int k=0;k<nOwn;k++) jobless+=Get(cJobless,ownStates[k]);
                view["unemployment"]=jobless/jobs;
            }
            else view["unemployment"]=(double)0;

            var health=world.State["health"];
            bool hasLit=Pop?["lit"]!=null;
            double[] cHeads=null,cEmployed=null,cOnPlot=null,cWp=null,cSupply=null,cVacant=null,cWage=null,
                cWl=null,cSol=null,cFood=null,cCash=null,cLit=null;
            bool ready=false,supplyReady=false;

            var outer=new JArray();
            for(int k=0;k<nOwn;k++)
            {
                int s=ownStates[k];
                var inner=new JArray();
                for(int p=0;p<np;p++)
                {
                    int g=s*np+p;
                    if(!ready)
                    {
                        cHeads=Col(H,"heads"); cEmployed=Col(H,"employed"); cOnPlot=Col(H,"onPlot"); cWp=Col(L,"wp");
                    }
                    double heads=Get(cHeads,g),employed=Get(cEmployed,g),plots=Get(cOnPlot,g);
                    double unemployed=0;
                    if(Get(cWp,p)>0)
                    {
                        if(!supplyReady){cSupply=Col(L,"supply"); supplyReady=true;}
                        unemployed=Math.Max(0,Get(cSupply,g)-Get(cEmployed,g)-Get(cOnPlot,g));
                    }
                    if(!ready)
                    {
                        cVacant=Col(L,"vacant"); cWage=Col(L,"wage");
                        cWl=Col(H,"wl"); cSol=Col(health,"solAdd");
                        cFood=Col(H,"foodFill"); cCash=Col(H,"cash");
                    }
                    double vacancies=Get(cVacant,g),wage=Get(cWage,g);
                    double living=Math.Max(0,Math.Min(99,Get(cWl,g)+Get(cSol,g)));
                    double food=Get(cFood,g),cash=Get(cCash,g);
                    var x=new JObject
                    {
                        ["heads"]=heads,
                        ["employed"]=employed,
                        ["plots"]=plots,
                        ["unemployed"]=unemployed,
                        ["vacancies"]=vacancies,
                        ["wage"]=wage,
                        ["living"]=living,
                        ["food"]=food,
                        ["cash"]=cash
                    };
                    if(hasLit)
                    {
                        if(!ready) cLit=Col(Pop,"lit");
                        x["literacy"]=Get(cLit,g);
                    }
                    ready=true;
                    inner.Add(x);
                }
                outer.Add(inner);
            }
            view["households"]=outer;
        }
    }
}
```