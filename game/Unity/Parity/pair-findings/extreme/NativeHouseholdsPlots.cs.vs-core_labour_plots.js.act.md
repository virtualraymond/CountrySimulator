# NativeHouseholdsPlots.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeHouseholdsPlots.cs`
- JavaScript reference: `core/labour/plots.js`
- Model: claude-opus-5-5 (high effort); 14159 tokens in, 13310 out, about $0.32
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Cottage table constants cached per `GameTables`** (caching / allocations). `CottageOf` builds a new `PlotInputs` on every call, so `PrepareCottage` used to rerun the `t.Find("methodsteps",…)` lookup each time, plus three LINQ `FirstOrDefault` scans with closures, string comparisons and the cover/spoil rules. These values depend only on the tables. They now live in a `ConditionalWeakTable` entry, the same pattern the file already uses for `HouseholdGroups`. World reads (`pe`, `base`) still happen first and on every call, so the order of errors is unchanged. Estimated 3–10× on `CottageOf` setup (unmeasured).
2. **`PiWeek` memoised per state per `GameTables`** (caching / hash lookups). Each call did a nation `Find`, several JToken reads and `Scalar.Text` string compares. The result is now stored in a lazily filled `double[]` with a NaN sentinel; `PiWeek` can never return NaN. Out-of-range states fall back to the original code path, so exceptions are unchanged. Estimated 3–5× on `SubsistOf` and on the no-row path of `CottageOf` (unmeasured).
3. **Law-based land reform cached per nation, with no `Split`/LINQ** (caching / allocations). The fallback branch of `Reform` reads only tables. It now computes once per nation with `LastIndexOf` + `Substring`, which gives the same token as `Split('.').Last()`, including the empty and no-dot cases. This removes the `string[]` allocation and the LINQ enumerator. Estimated 2–5× on `Dues`/`SubsistOf` when politics is off (unmeasured).
4. **`w.Column(step)` evaluated once in `Reform`** (hot-path hoisting). It was called twice on the politics path. Estimated ~1.1–1.3× on that path (unmeasured).
5. **Population-shape check precomputed in the constructor; plot index base hoisted in `Count`** (hoisting / micro). The check is guarded on `heads != null`, so `heads[i]` still throws first exactly as before. Estimated <1.1× (unmeasured).

Not done:
- **Lazy loading of `heads`/`ages`/`population`.** It would change when an error from missing state is thrown, for `CottageOf` early returns.
- **Caching world columns across calls.** The file's contract forbids it ("never carry them across a restored world").

## Risks

- Changes 1–3 assume `GameTables` contents (methodsteps, goods, nations, states, laws) are immutable for the lifetime of a `GameTables` instance. The existing `GroupsFor`/`PricesFor` caches already rely on this. If tables can be mutated in place, the cached values would go stale. Otherwise none.

```csharp
using System;
using System.Linq;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeHouseholds
    {
        static readonly ConditionalWeakTable<GameTables,HouseholdGroups> Groups = new ConditionalWeakTable<GameTables,HouseholdGroups>();
        static HouseholdGroups GroupsFor(GameTables tables) => Groups.GetValue(tables,t => new HouseholdGroups(t,HouseholdBudget.PricesFor(t)));

        // Table-only cottage constants (same values PrepareCottage computed on every call).
        sealed class CottageTable
        {
            internal readonly int G, Wool;
            internal double Cloth, Staff, Per, Cover, FabricBase, WoolBase;
            volatile bool rated;

            internal CottageTable(GameTables t)
            {
                var goods = t["goods"];
                G = goods.IndexOf("fabric"); Wool = goods.IndexOf("wool");
            }

            internal void Rate(GameTables t)
            {
                if (rated) return;
                var goods = t["goods"];
                int g = G, wool = Wool;
                var delta = t.Find("methodsteps","plots.secondary.cottage_spinning")?["delta"];
                double Qty(string key,string id,string name="good") =>
                    Scalar.OptionalReal(delta?[key]?.FirstOrDefault(x => Scalar.Text(x[name]) == id)?["qty"]) ?? 0;
                double cloth = Qty("outputs","fabric"), staff = Qty("staff","cottagers","profession"), input = Qty("inputs","wool");
                double per = wool >= 0 && cloth > 0 && input > 0 ? input/cloth : 0;
                double cover = Scalar.OptionalReal(goods[g]["cover"]) ?? 0;
                if (!(cover > 0)) cover = Scalar.Text(goods[g]["spoil"]) == "Never stored" ? .2 :
                        Scalar.Text(goods[g]["spoil"]) == "Fast" || Scalar.OptionalReal(goods[g]["spoilWeek"]) >= .03 ? 2 : 6;
                double fabricBase = Scalar.OptionalReal(goods[g]["basePrice"]) ?? 1;
                double woolBase = 0;
                if (wool >= 0) woolBase = Scalar.OptionalReal(goods[wool]["basePrice"]) ?? 0;
                Cloth = cloth; Staff = staff; Per = per; Cover = cover; FabricBase = fabricBase; WoolBase = woolBase;
                rated = true;
            }
        }
        static readonly ConditionalWeakTable<GameTables,CottageTable> Cottages = new ConditionalWeakTable<GameTables,CottageTable>();
        static CottageTable CottageFor(GameTables tables) => Cottages.GetValue(tables,t => new CottageTable(t));

        // Table-only per-state / per-nation memo (PiWeek, law-based land reform).
        sealed class NationTable
        {
            internal double[] Pi;
            internal int[] Laws;
        }
        static readonly ConditionalWeakTable<GameTables,NationTable> Nations = new ConditionalWeakTable<GameTables,NationTable>();
        static NationTable NationsFor(GameTables tables) => Nations.GetValue(tables,t => new NationTable());

        // Owned by one posting pass or budget calculation. Column references
        // stay live during clearing. Never carry them across a restored world.
        internal sealed class PlotInputs
        {
            readonly NativeWorld w;
            readonly GameTables t;
            readonly HouseholdPrices needs;
            readonly HouseholdGroups groups;
            readonly int ng;
            readonly double[] heads, ages, population;
            readonly bool popShaped;
            double[] crew, own, on, plotYield, plotP0, fertility, output;

            internal PlotInputs(NativeWorld world)
            {
                w=world;
                t=NativeData.Tables(w.Data);
                needs=HouseholdBudget.PricesFor(t);
                groups=GroupsFor(t);
                ng=t["goods"].Count;
                if(needs.Co<0)return;
                var h=w.State["households"];
                heads=Values(w,h["heads"]);
                ages=Values(w,h["startAges"]);
                var pop=w.State["pop"] as JObject;
                if(Scalar.OptionalFlag(pop?["on"])==true)population=Values(w,pop["n"]);
                popShaped=population!=null && heads!=null && population.Length==heads.Length*3;
            }

            double Workers(int s)
            {
                if(needs.Co<0)return 0;
                int i=s*needs.NP+needs.Co;
                return groups.Workers(needs.Co,heads[i],popShaped ? population[3*i+1] : (double?)null,
                    ages?[3*i+1]??0,ages==null?0:ages[3*i]+ages[3*i+1]+ages[3*i+2]);
            }

            double Own(int s)=>(own??=Values(w,w.State["labour"]["coOwnS"]))?[s]??0;
            double Crew(int s)=>(crew??=Values(w,w.State["labour"]["crewPeas"]))?[s]??0;
            double[] OnPlot=>on??=Values(w,w.State["households"]["onPlot"]);
            internal double Free(int s)=>Math.Max(0,Workers(s)-Own(s)-Crew(s));

            internal double[] Shares(int s,double? coOwn,out double total)
            {
                double workers=Workers(s), occupied=coOwn??Own(s), assigned=Crew(s);
                total=Count(s,workers,occupied,assigned);
                return groups.PlotShares(workers,occupied,assigned,OnPlot,s*needs.NP);
            }

            double Count(int s,double workers,double occupied,double assigned)
            {
                double total=Math.Max(0,workers-occupied-assigned);
                var plots=OnPlot;
                if(plots!=null)
                {
                    int np=needs.NP, o=s*np;
                    for(int p=0;p<np;p++)total+=plots[o+p];
                }
                return total;
            }

            internal double Count(int s,double coOwn)=>Count(s,Workers(s),coOwn,Crew(s));

            internal double Made(int s,JObject bd)
            {
                if(needs.StapleGood<0)return 0;
                var l=w.State["labour"];
                plotYield??=Values(w,l["plotYield"]);
                plotP0??=Values(w,l["plotP0"]);
                fertility??=Values(w,w.State["states"]["fertility"]);
                output??=Values(w,w.State["mods"]["output"]);
                return groups.PlotMade(s,Scalar.Real(bd["capacity"]),BuildingMetrics.Read(bd,BuildingMetrics.Field.Run)??0,
                    plotYield[s],plotP0[s],Workers(s),fertility?[s],output[s*ng+needs.StapleGood]);
            }

            bool ready,enabled;
            int g,wool;
            double[] pe,basis;
            double cloth,staff,per,cover,fabricBase,woolBase;
            void PrepareCottage()
            {
                ready=true;
                var c = CottageFor(t);
                g = c.G; wool = c.Wool;
                if (needs.Test || needs.Co < 0 || g < 0) return;
                var m = w.State["markets"];
                pe = Values(w,m["pe"]);
                basis = Values(w,m["base"]);
                c.Rate(t);
                cloth = c.Cloth; staff = c.Staff; per = c.Per; cover = c.Cover;
                fabricBase = c.FabricBase; woolBase = c.WoolBase;
                enabled=true;
            }

            internal (double q,double made,double cash,double price,double wool) Cottage(int s,int plotIndex)
            {
                if(!ready)PrepareCottage();
                if(!enabled)return default;
                double price = pe[s*ng+g], b = basis?[s*ng+g] ?? fabricBase;
                if (!(price > 0 && b > 0)) return default;
                double margin = price - per*(per > 0 ? pe[s*ng+wool] : 0);
                double normal = b - per*(per > 0 ? basis?[s*ng+wool] ?? woolBase : 0);
                if (!(normal > 0)) return default;
                double free = Free(s), rate = cloth > 0 && staff > 0 ? cloth/staff*12/52 : .1*PiWeek(t,s)/normal;
                double made = rate*free;
                var plot = plotIndex >= 0 ? w.State["buildings"][plotIndex] : null;
                if (made > 0 && NativeWorld.Shelf.Read(plot?["soldAvg"],"fabric") is double sold)
                {
                    made = Math.Max(0,Math.Min(made,sold+(cover*sold-(NativeWorld.Shelf.Read(plot["held"],"fabric") ?? 0))/4));
                }
                double q = free > 0 ? made/free : rate;
                return (q,made,q*Math.Max(0,margin),price,q*per);
            }
        }

        public static double[] PlotShares(NativeWorld w,int s,double? coOwn=null)=>new PlotInputs(w).Shares(s,coOwn,out _);
        public static double PlotWorkers(NativeWorld w,int s,double coOwn)=>new PlotInputs(w).Count(s,coOwn);
        public static double PlotMade(NativeWorld w,JObject bd)=>new PlotInputs(w).Made(Scalar.Integer(bd["state"]),bd);
        public static (double q,double made,double cash,double price,double wool) CottageOf(NativeWorld w,int s,int plotIndex)
            =>new PlotInputs(w).Cottage(s,plotIndex);

        static double PiWeek(GameTables t,int s)
        {
            var cache = NationsFor(t);
            var a = cache.Pi;
            if (a == null)
            {
                int n = t["states"].Count;
                a = new double[n];
                for (int i = 0; i < n; i++) a[i] = double.NaN;
                cache.Pi = a;
            }
            if ((uint)s < (uint)a.Length)
            {
                double v = a[s];
                if (!double.IsNaN(v)) return v;
                v = ComputePiWeek(t,s);
                a[s] = v;
                return v;
            }
            return ComputePiWeek(t,s);
        }

        static double ComputePiWeek(GameTables t,int s)
        {
            var n = t.Find("nations",Scalar.Text(t["states"][s]["nation"]));
            double par = Scalar.OptionalReal(n?["par0"]) ?? 1;
            return .8*(2.4*(12d/52))/(par > 0 ? par : 1) *
                (Scalar.Text(n?["archetype"]) == "frontier_union" || Scalar.Text(n?["id"]) == "unclaimed" ? 1.3 : 1);
        }

        static int Reform(NativeWorld w,int n)
        {
            var step = w.State["nations"]["landReform"];
            if (w.State["politics"] is JObject && step != null)
            {
                var col = w.Column(step);
                if (col.Length > n) return NativeWorld.IntegerAt(col, n);
            }
            return LawReform(NativeData.Tables(w.Data), n);
        }

        static int LawReform(GameTables t,int n)
        {
            var cache = NationsFor(t);
            var a = cache.Laws;
            if (a == null)
            {
                int c = t["nations"].Count;
                a = new int[c];
                for (int i = 0; i < c; i++) a[i] = -1;
                cache.Laws = a;
            }
            if ((uint)n < (uint)a.Length)
            {
                int v = a[n];
                if (v >= 0) return v;
                v = ComputeLawReform(t,n);
                a[n] = v;
                return v;
            }
            return ComputeLawReform(t,n);
        }

        static int ComputeLawReform(GameTables t,int n)
        {
            var laws = t["nations"][n]["laws"];
            string id = Scalar.Text(laws?["land_reform"] ?? laws?["land_tenure"]);
            if (id != null)
            {
                int dot = id.LastIndexOf('.');
                if (dot >= 0) id = id.Substring(dot + 1);
            }
            return id switch {
                "serfdom" or "bonded_tenancy" => 0,
                "tenant_farmers" or "estates_enclosure" or "common_land" => 1,
                "homesteading" or "settlers_grants" => 3,
                _ => 2
            };
        }

        public static double Dues(NativeWorld w,int s)
        {
            int n = w.Column<int>(w.State["states"]["nation"])[s];
            double rate = Reform(w,n) switch {0 => .25, 1 => .15, _ => 0};
            var marker=w.State["labour"]["emancWeek"];
            double e=marker is JObject ? NativeWorld.NumberAt(w.Column(marker),n) : Values(w,marker)?[n]??-1;
            return e >= 0 && Scalar.Integer(w.State["week"])-e < 1040 ? Math.Min(.25,rate+.125) : rate;
        }

        public static double SubsistOf(NativeWorld w,int s)
        {
            var t = NativeData.Tables(w.Data);
            if (HouseholdBudget.PricesFor(t).Co < 0) return 0;
            return .3 * PiWeek(t,s) * (Reform(w,w.Column<int>(w.State["states"]["nation"])[s]) == 0 ? .75 : 1);
        }

    }
}
```