# NativeHouseholdsPlots.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeHouseholdsPlots.cs`
- JavaScript reference: `core/households.js`
- Model: claude-opus-5-5 (high effort); 25295 tokens in, 14496 out, about $0.39
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

1. **Per-tables cache of the cottage constants** (hoisting and caching; estimated 5–20× on `CottageOf` / `Cottage`, unmeasured). Every `CottageOf` call builds a new `PlotInputs`, so `PrepareCottage` used to run on every call. Each run did two `goods.IndexOf` scans, a `t.Find("methodsteps", …)`, three LINQ `FirstOrDefault` scans with closure allocations, string compares on `spoil`, and several `basePrice` reads. All of these depend only on the immutable `GameTables`. They are now computed once per tables instance in a `ConditionalWeakTable`, the same pattern `GroupsFor` already uses. The per-call checks (`needs.Test`, `needs.Co`, `g < 0`) and the `pe` / `base` column reads still run per call, in the original order.
2. **Per-tables, per-state cache of `PiWeek`** (caching; estimated 3–10× on `PiWeek`, which is used by `SubsistOf` and the cottage fallback rate, unmeasured). It previously did a `t.Find("nations", …)` and string compares on every call. The result depends only on the tables and the state index. Entries are filled lazily, with a volatile set-flag so concurrent readers are safe. Out-of-range indices bypass the cache, so they fail exactly as before.
3. **Per-tables, per-nation cache of the law-based land-reform fallback in `Reform`** (caching and allocations; estimated 3–10× on the fallback path of `Dues` / `SubsistOf`, unmeasured). The fallback allocated a `Split('.')` array, ran LINQ `Last()` and a string switch on every call.
   - The world-state branch (`politics` / `landReform` column) is still checked first on every call.
   - The tables are only read when that branch does not apply, as before.
   - On a cache miss, `Split('.').Last()` is replaced by `LastIndexOf` + `Substring`, which gives the same string in every case, including no dot and a trailing dot.
4. **`Reform`: `w.Column(step)` evaluated once instead of twice** (repeated lookup; small, about 1.1–1.5× on that branch, unmeasured).
5. **Hoisted index arithmetic** in `Count` and `Cottage` (`s*NP`, `s*ng`) (hot-path micro; under 5%, unmeasured). The summation order and floating-point expressions are unchanged.

Considered but not done:
- **Caching whole `PlotInputs` per world.** The source comment says column references must not outlive a pass or a restored world, and the state columns (`coOwnS`, `crewPeas`, `onPlot`, `heads`) change between calls.
- **Making `heads` / `ages` / `pop` lazy.** This would remove exceptions the original raises on malformed state, which breaks the "same errors" rule.

## 2. Risks

- **Changes 1–3** assume `GameTables` contents are not mutated after first use. `GroupsFor` / `HouseholdBudget.PricesFor` already cache per tables on the same assumption. If tables were edited in place at runtime, cached values would be stale.
- **Changes 2–3** read `t["states"].Count` / `t["nations"].Count` once to size the caches. With valid tables this changes nothing. If that table were missing entirely, the null failure would now come from `.Count` rather than the row indexer.
- **Not changed, flagged only:** C# `Count()` sums `onPlot` over all professions, including Cottagers. JS `plotShares` excludes Cottagers from that sum. I left the existing C# behaviour as is, since `groups.PlotShares` lives in another file.

## 3. Optimised file

```csharp
using System;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Threading;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeHouseholds
    {
        static readonly ConditionalWeakTable<GameTables,HouseholdGroups> Groups = new ConditionalWeakTable<GameTables,HouseholdGroups>();
        static HouseholdGroups GroupsFor(GameTables tables) => Groups.GetValue(tables,t => new HouseholdGroups(t,HouseholdBudget.PricesFor(t)));

        // Table-only data used by plots: computed once per GameTables (tables are immutable once loaded).
        static readonly ConditionalWeakTable<GameTables,PlotTableMemo> PlotMemos = new ConditionalWeakTable<GameTables,PlotTableMemo>();
        static readonly ConditionalWeakTable<GameTables,CottageMemo> CottageMemos = new ConditionalWeakTable<GameTables,CottageMemo>();
        static PlotTableMemo PlotMemoFor(GameTables t) => PlotMemos.GetValue(t,_ => new PlotTableMemo());

        sealed class PiSlots
        {
            internal readonly double[] V;
            internal readonly int[] Set;
            internal PiSlots(int n){V=new double[n];Set=new int[n];}
        }

        sealed class PlotTableMemo
        {
            PiSlots pi;
            int[] land;
            internal PiSlots Pi(GameTables t)
            {
                var p=Volatile.Read(ref pi);
                if(p!=null)return p;
                Interlocked.CompareExchange(ref pi,new PiSlots(t["states"].Count),null);
                return Volatile.Read(ref pi);
            }
            internal int[] Land(GameTables t)
            {
                var l=Volatile.Read(ref land);
                if(l!=null)return l;
                var fresh=new int[t["nations"].Count];
                for(int i=0;i<fresh.Length;i++)fresh[i]=-1;
                Interlocked.CompareExchange(ref land,fresh,null);
                return Volatile.Read(ref land);
            }
        }

        sealed class CottageRates
        {
            internal readonly double Cloth, Staff, Per, Cover, FabricBase, WoolBase;
            internal CottageRates(GameTables t,int g,int wool)
            {
                var goods = t["goods"];
                var delta = t.Find("methodsteps","plots.secondary.cottage_spinning")?["delta"];
                double Qty(string key,string id,string name="good") =>
                    Scalar.OptionalReal(delta?[key]?.FirstOrDefault(x => Scalar.Text(x[name]) == id)?["qty"]) ?? 0;
                double cloth = Qty("outputs","fabric"); double staff = Qty("staff","cottagers","profession"); double input = Qty("inputs","wool");
                double per = wool >= 0 && cloth > 0 && input > 0 ? input/cloth : 0;
                double cover = Scalar.OptionalReal(goods[g]["cover"]) ?? 0;
                if (!(cover > 0)) cover = Scalar.Text(goods[g]["spoil"]) == "Never stored" ? .2 :
                        Scalar.Text(goods[g]["spoil"]) == "Fast" || Scalar.OptionalReal(goods[g]["spoilWeek"]) >= .03 ? 2 : 6;
                double fabricBase=Scalar.OptionalReal(goods[g]["basePrice"])??1;
                double woolBase=0;
                if(wool>=0)woolBase=Scalar.OptionalReal(goods[wool]["basePrice"])??0;
                Cloth=cloth;Staff=staff;Per=per;Cover=cover;FabricBase=fabricBase;WoolBase=woolBase;
            }
        }

        sealed class CottageMemo
        {
            internal readonly int Fabric, Wool;
            CottageRates rates;
            internal CottageMemo(GameTables t)
            {
                var goods=t["goods"];
                Fabric=goods.IndexOf("fabric"); Wool=goods.IndexOf("wool");
            }
            internal CottageRates Rates(GameTables t)
            {
                var r=Volatile.Read(ref rates);
                if(r!=null)return r;
                r=new CottageRates(t,Fabric,Wool);
                Volatile.Write(ref rates,r);
                return r;
            }
        }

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
            }

            double Workers(int s)
            {
                if(needs.Co<0)return 0;
                int i=s*needs.NP+needs.Co;
                return groups.Workers(needs.Co,heads[i],population?.Length==heads.Length*3 ? population[3*i+1] : (double?)null,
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
                var spec=CottageMemos.GetValue(t,x => new CottageMemo(x));
                g = spec.Fabric; wool = spec.Wool;
                if (needs.Test || needs.Co < 0 || g < 0) return;
                var m = w.State["markets"];
                pe = Values(w,m["pe"]);
                basis = Values(w,m["base"]);
                var r = spec.Rates(t);
                cloth = r.Cloth; staff = r.Staff; per = r.Per; cover = r.Cover;
                fabricBase = r.FabricBase; woolBase = r.WoolBase;
                enabled=true;
            }

            internal (double q,double made,double cash,double price,double wool) Cottage(int s,int plotIndex)
            {
                if(!ready)PrepareCottage();
                if(!enabled)return default;
                int sg = s*ng;
                double price = pe[sg+g], b = basis?[sg+g] ?? fabricBase;
                if (!(price > 0 && b > 0)) return default;
                double margin = price - per*(per > 0 ? pe[sg+wool] : 0);
                double normal = b - per*(per > 0 ? basis?[sg+wool] ?? woolBase : 0);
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
            var slots=PlotMemoFor(t).Pi(t);
            bool inRange=(uint)s<(uint)slots.Set.Length;
            if(inRange && Volatile.Read(ref slots.Set[s])!=0)return slots.V[s];
            double v=PiWeekRaw(t,s);
            if(inRange){slots.V[s]=v;Volatile.Write(ref slots.Set[s],1);}
            return v;
        }

        static double PiWeekRaw(GameTables t,int s)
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
            var land=PlotMemoFor(t).Land(t);
            bool inRange=(uint)n<(uint)land.Length;
            if(inRange)
            {
                int c=Volatile.Read(ref land[n]);
                if(c>=0)return c;
            }
            int v=LawReformRaw(t,n);
            if(inRange)Volatile.Write(ref land[n],v);
            return v;
        }

        static int LawReformRaw(GameTables t,int n)
        {
            var laws = t["nations"][n]["laws"];
            string text = Scalar.Text((laws?["land_reform"] ?? laws?["land_tenure"]));
            string id = null;
            if (text != null)
            {
                int dot = text.LastIndexOf('.');
                id = dot < 0 ? text : text.Substring(dot + 1);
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