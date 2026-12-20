# NativeInvestmentForecast.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeInvestmentForecast.cs`
- JavaScript reference: `core/finance/investment.js`
- Model: claude-opus-5-5 (high effort); 75720 tokens in, 25607 out, about $0.81
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **ForeignNeed reachability scan: shrinking "pending" list** (algorithmic complexity). Each nation's foreign states are listed once. After each owned source is solved, destinations it reaches are removed from the list, so the next source only checks the ones still unreached. The per-group scan drops from `owned × nStates` reads to roughly `nStates + owned × unreached`. On connected maps the list empties after one or two sources. The final sum walks only the foreign states, in ascending order. `CostsFrom` is still called for every owned source in the original order, so solver laziness and caching are untouched. Estimate (unmeasured): 5–50× on this loop for large nations; total `ForeignNeed` gain is smaller where path solving dominates.

2. **ForecastBook level index** (data layout and hashing). `Dictionary<(int,string),double>` is replaced by one entry per type: a string-keyed dictionary holding a dense array over the host's states. Out-of-range or foreign states fall back to an int-keyed dictionary. Each entry caches the type's `Scalable` flag. `Marginal` now does 1 string hash instead of 3 (tuple hash plus 2 `HashSet` probes). `Levels` and `Add` no longer hash a tuple. Reads stay read-only, so concurrent readers are as safe as before. Estimate (unmeasured): ~2–3× on `Levels`, `Marginal` and `Mult` inside `Add`.

3. **PriceScan.Price / Abroad: rates-null loop specialisation** (hot-path restructuring). The `rates==null ? 1 : …` branch is hoisted out of the inner loops. `x*1.0` is bit-identical to `x` (NaN stays NaN), so results are unchanged. Estimate (unmeasured): 1.1–1.3× on these loops.

4. **ForeignNeed small cleanups** (allocations / hoisting).
   - The `wait != null` test is moved out of the per-good loop.
   - Groups are stored as `int[]` in first-appearance order, the same order as the old dictionary enumeration.
   - LINQ `All` plus its lambda becomes an explicit short-circuit loop with the same `PrepareGood` call order.
   - The closure-based `Sum` becomes a static method.
   
   Estimate (unmeasured): ~1.1×.

5. **ForecastBook.Add without allocations** (allocations). `Inputs.Concat(Running)` and the captured local function are replaced by two loops in the same order and a private method. This removes 2–3 heap allocations per queued project. Estimate (unmeasured): ~1.1× on `Add`.

6. **LocalPrice: service row width precomputed** (hoisting). Removes one integer division per call. It falls back to the original expression when the state count is 0, so the divide-by-zero behaviour is kept. Estimate (unmeasured): minor.

7. **Queued property without LINQ** (allocations). A plain loop builds the same `JArray` in the same order. Estimate (unmeasured): minor.

## Risks

- **Change 1, exceptional paths only:** if a solver ever returned a cost row shorter than `nStates`, the original would throw at the first foreign index past its end. The new code throws only if that index is still pending. Results on valid data are identical.
- **Not done:** skipping `CostsFrom` once every destination is reached would save path solves. I left it out because it could change the solver's lazy/caching state, which lives in `NativePaths`.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeInvestment
    {
        sealed class MarketPaths
        {
            public int Week;
            public NativePaths Paths;
            public RouteUnits Units;
            public Dictionary<int,double[]> Foreign = new Dictionary<int,double[]>();
        }

        // A published world must not expose scratch rows borrowed by the
        // following week. Panel previews build their own graph on demand.
        internal static void ReleaseMarketPaths(NativeWorld w)=>w.State.RemoveAnnotations<MarketPaths>();

        static MarketPaths Markets(NativeWorld w)
        {
            var p = w.State.Annotation<MarketPaths>();
            int week = Scalar.Integer(w.State["week"]);
            if (p != null && p.Week == week) return p;
            w.State.RemoveAnnotations<MarketPaths>();
            p = new MarketPaths { Week = week };
            if (w.State["legs"] is JObject)
            {
                p.Paths = new NativePaths(w, NativeRoutes.Book(w),costsOnly:true,storage:w.ForecastBuffers);
                p.Units = RouteUnits.For(NativeData.Tables(w.Data));
            }
            w.State.AddAnnotation(p);
            return p;
        }

        static double BaseOf(NativeWorld w, int s, int g) =>
            Col(w,w.State["markets"]["base"])?[s*Scalar.Integer(w.State["dims"]["nGoods"])+g] ??
            Scalar.OptionalReal(NativeData.Tables(w.Data)["goods"][g]["basePrice"]) ?? 1;

        // One nation's foreign need over every path kind. Destinations are
        // visited in ascending state order; goods of a kind in table order.
        static void SumForeign(NativePaths paths,int[][] groups,int[] nat,int ns,
            double[] wait,double[] buy,double[] fill,int nation,double[] amounts)
        {
            int ownedCount=0,foreignCount=0;
            for(int s=0;s<ns;s++){ if(nat[s]==nation) ownedCount++; else foreignCount++; }
            var owned=new int[ownedCount]; var foreign=new int[foreignCount];
            {
                int a=0,b=0;
                for(int s=0;s<ns;s++){ if(nat[s]==nation) owned[a++]=s; else foreign[b++]=s; }
            }
            var reachable=new bool[ns];
            var pending=new int[foreignCount];
            for(int gi=0;gi<groups.Length;gi++)
            {
                var goods=groups[gi];
                Array.Clear(reachable,0,ns);
                Array.Copy(foreign,pending,foreignCount);
                int left=foreignCount;
                int g0=goods[0];
                for(int k=0;k<owned.Length;k++)
                {
                    var costs=paths.CostsFrom(g0,owned[k]);
                    int keep=0;
                    for(int j=0;j<left;j++)
                    {
                        int d=pending[j];
                        if(costs[d]<double.PositiveInfinity) reachable[d]=true;
                        else pending[keep++]=d;
                    }
                    left=keep;
                }
                if(wait!=null)
                {
                    for(int k=0;k<foreignCount;k++)
                    {
                        int d=foreign[k];
                        if(!reachable[d])continue;
                        int start=d*(amounts.Length);
                        for(int j=0;j<goods.Length;j++)
                        {
                            int g=goods[j];
                            amounts[g]+=wait[start+g];
                        }
                    }
                }
                else
                {
                    for(int k=0;k<foreignCount;k++)
                    {
                        int d=foreign[k];
                        if(!reachable[d])continue;
                        int start=d*(amounts.Length);
                        for(int j=0;j<goods.Length;j++)
                        {
                            int g=goods[j];
                            int i=start+g;
                            amounts[g]+=buy[i]*Math.Max(0,1-fill[i]);
                        }
                    }
                }
            }
        }

        static double[] ForeignNeed(NativeWorld w, int n)
        {
            int ns=Scalar.Integer(w.State["dims"]["nStates"]), ng=Scalar.Integer(w.State["dims"]["nGoods"]);
            var cache=Markets(w);
            if (cache.Foreign.TryGetValue(n,out var result)) return result;
            result=cache.Foreign[n]=new double[ng];
            var m=w.State["markets"];
            if (cache.Paths==null || !(m["expWait"] is JObject) || !(m["buyLocal"] is JObject)) return result;
            var wait=Col(w,m["localWait"]); var buy=Col(w,m["buyLocal"]); var fill=Col(w,m["fill"]);
            var nat=w.Column<int>(w.State["states"]["nation"]);
            var paths=cache.Paths;
            // Goods of one path kind share a solver. Visit each origin once
            // per kind and sum reachable destinations in ascending state order.
            var kindSlot=new Dictionary<int,int>();
            var lists=new List<List<int>>();
            for(int g=0;g<ng;g++)
            {
                if(cache.Units.ClassAt(g)>2) continue;
                int kind=paths.Kind(g);
                if(!kindSlot.TryGetValue(kind,out int slot))
                {
                    slot=lists.Count;
                    kindSlot.Add(kind,slot);
                    lists.Add(new List<int>());
                }
                lists[slot].Add(g);
            }
            var groups=new int[lists.Count][];
            for(int i=0;i<groups.Length;i++) groups[i]=lists[i].ToArray();
            // Monthly planning visits the whole map. Resolve disjoint source
            // blocks in parallel, leaving one-off previews lazy.
            bool fullPlan=w.State.Annotation<BuildingIndex>()?.AllOwners==true;
            // Read-only cost rows can be shared only after the solver has
            // prepared every source. Small maps keep their lazy serial solver.
            bool prepared=fullPlan && groups.Length!=0;
            if(prepared)
            {
                for(int i=0;i<groups.Length;i++)
                    if(!paths.PrepareGood(groups[i][0])){ prepared=false; break; }
            }
            if(prepared)
            {
                int count=Scalar.Integer(w.State["dims"]["nNations"]);
                var outputs=new double[count][];
                for(int nation=0;nation<count;nation++)
                {
                    if(nation==n)outputs[nation]=result;
                    else if(!cache.Foreign.ContainsKey(nation))outputs[nation]=new double[ng];
                }
                System.Threading.Tasks.Parallel.For(0,count,new System.Threading.Tasks.ParallelOptions {
                    MaxDegreeOfParallelism=Math.Min(6,Math.Max(1,Environment.ProcessorCount/2))
                },nation=>
                {
                    if(outputs[nation]!=null)SumForeign(paths,groups,nat,ns,wait,buy,fill,nation,outputs[nation]);
                });
                for(int nation=0;nation<count;nation++)
                    if(outputs[nation]!=null)cache.Foreign[nation]=outputs[nation];
                if((uint)n>=(uint)count)SumForeign(paths,groups,nat,ns,wait,buy,fill,n,result);
            }
            else SumForeign(paths,groups,nat,ns,wait,buy,fill,n,result);
            return result;
        }

        static double ItemPrice(NativeWorld w,int s,Recipe.Flow item)
        {
            int ng=Scalar.Integer(w.State["dims"]["nGoods"]);
            if(!item.IsService) return Col(w,w.State["markets"]["pe"])[s*ng+item.Index];
            var prices=Col(w,(w.State["services"] as JObject)?["pe"]);
            return prices?[s*(prices.Length/Scalar.Integer(w.State["dims"]["nStates"]))+item.Index]??1;
        }

        // Match the browser's planning scan. During this pass prices, FX and
        // buyers are fixed. Queued output affects the separate forecast book.
        internal sealed class PriceScan
        {
            readonly int width;
            readonly int[] nations;
            readonly double[] par,prices,wanted,waiting;
            // Queued projects may ask for a single state. Allocate a row
            // on first use instead of a world-sized table per such request.
            readonly (bool Known,double Price)[][] best;
            readonly double[][] conversion;
            double[] Rates(int host)
            {
                if(par==null)return null;
                if(conversion[host]!=null)return conversion[host];
                var row=conversion[host]=new double[par.Length];
                for(int n=0;n<row.Length;n++)row[n]=par[n]/par[host];
                return row;
            }
            readonly struct Destination
            {
                internal readonly int State,Nation;
                internal readonly double Price,Orders;
                internal Destination(int state,int nation,double price,double orders)
                { State=state;Nation=nation;Price=price;Orders=orders; }
            }
            readonly Destination[][] buyers,unfilled;
            readonly MarketPaths graph;

            public PriceScan(NativeWorld w)
            {
                var state=w.State;
                width=Scalar.Integer(state["dims"]["nGoods"]);
                nations=w.Column<int>(state["states"]["nation"]);
                par=Col(w,state["nations"]["par"]);
                if(par!=null)conversion=new double[par.Length][];
                var m=state["markets"];
                prices=Col(w,m["pe"]);
                wanted=Col(w,m["localWanted"])??Col(w,m["buyLocal"])??Col(w,m["demand"]);
                best=new (bool,double)[nations.Length][];
                buyers=new Destination[width][]; unfilled=new Destination[width][];
                waiting=Col(w,m["localWait"]);
                graph=Markets(w);
            }

            Destination[] OrderingStates(double[] orders,int g)
            {
                int count=0;
                for(int i=g;i<nations.Length*width;i+=width)if(orders[i]>0)count++;
                var rows=new Destination[count];
                int next=0;
                for(int d=0;d<nations.Length;d++)
                {
                    int i=d*width+g;
                    if(orders[i]>0)rows[next++]=new Destination(d,nations[d],prices[i],orders[i]);
                }
                return rows;
            }

            public double Abroad(int host,int s,int g)
            {
                if(waiting==null || graph.Paths==null) return 0;
                var destinations=unfilled[g]??=OrderingStates(waiting,g);
                if(destinations.Length==0) return 0;
                var costs=graph.Paths.CostsFrom(g,s);
                double bulk=graph.Units.BulkAt(g),local=prices[s*width+g],abroad=0;
                var rates=Rates(host);
                if(rates==null)
                {
                    for(int i=0;i<destinations.Length;i++)
                    {
                        ref readonly var buyer=ref destinations[i];
                        if(buyer.Nation==host)continue;
                        double cost=costs[buyer.State];
                        if(double.IsInfinity(cost)||double.IsNaN(cost))continue;
                        double net=buyer.Price-bulk*cost;
                        if(net>=local)abroad+=buyer.Orders;
                    }
                }
                else
                {
                    for(int i=0;i<destinations.Length;i++)
                    {
                        ref readonly var buyer=ref destinations[i];
                        if(buyer.Nation==host)continue;
                        double cost=costs[buyer.State];
                        if(double.IsInfinity(cost)||double.IsNaN(cost))continue;
                        double net=(buyer.Price-bulk*cost)*rates[buyer.Nation];
                        if(net>=local)abroad+=buyer.Orders;
                    }
                }
                return abroad;
            }

            public double Price(int s,int g)
            {
                int key=s*width+g;
                var row=best[s]??=new (bool,double)[width];
                if(row[g].Known)return row[g].Price;
                double value=prices[key];
                if(graph.Units.ClassAt(g)<=2)
                {
                    var active=buyers[g]??=OrderingStates(wanted,g);
                    double bulk=graph.Units.BulkAt(g);
                    var costs=graph.Paths.CostsFrom(g,s);
                    var rates=Rates(nations[s]);
                    if(rates==null)
                    {
                        for(int i=0;i<active.Length;i++)
                        {
                            ref readonly var buyer=ref active[i];
                            if(buyer.State==s)continue;
                            double cost=costs[buyer.State];
                            if(!(cost<double.PositiveInfinity))continue;
                            double net=buyer.Price-bulk*cost;
                            if(net>value)value=net;
                        }
                    }
                    else
                    {
                        for(int i=0;i<active.Length;i++)
                        {
                            ref readonly var buyer=ref active[i];
                            if(buyer.State==s)continue;
                            double cost=costs[buyer.State];
                            if(!(cost<double.PositiveInfinity))continue;
                            double net=(buyer.Price-bulk*cost)*rates[buyer.Nation];
                            if(net>value)value=net;
                        }
                    }
                }
                row[g]=(true,value);
                return value;
            }
        }

        static double BestItemPrice(NativeWorld w,int s,Recipe.Flow item,PriceScan scan)
        {
            if(item.IsService || scan==null) return ItemPrice(w,s,item);
            return scan.Price(s,item.Index);
        }

        // Table metadata is immutable. State ownership, market prices,
        // output modifiers and queue totals still come from the current pass.
        internal sealed class ForecastFacts
        {
            internal readonly HashSet<string> Scalable=new HashSet<string>(StringComparer.Ordinal);
            internal readonly double[] Yield,IndustryWeight;
            internal readonly double?[] Price;
            internal ForecastFacts(GameTables tables)
            {
                var states=tables["states"];
                Yield=new double[states.Count];
                for(int s=0;s<Yield.Length;s++)
                    Yield[s]=Scalar.OptionalReal(states[s]["farmYield"])??Scalar.OptionalReal(states[s]["fertility"])??1;
                var goods=tables["goods"];
                Price=new double?[goods.Count];
                IndustryWeight=new double[goods.Count];
                for(int g=0;g<goods.Count;g++)
                {
                    var row=goods[g];
                    Price[g]=Scalar.OptionalReal(row["basePrice"]);
                    IndustryWeight[g]=IndustrialGoods.Contains(Scalar.Text(row["id"]))?4:Scalar.Text(row["category"])=="military"?1.5:0;
                }
                foreach(var row in tables.Rows("buildings"))
                {
                    string type=Scalar.Text(row["id"]);
                    if(Scales(type,Scalar.Text(row["group"])))Scalable.Add(type);
                }
            }
        }
        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<GameTables,ForecastFacts> FactsByTable=new();
        static ForecastFacts FactsFor(GameTables tables)=>FactsByTable.GetValue(tables,t=>new ForecastFacts(t));

        public sealed class ForecastBook
        {
            public readonly double[] Buy,Sell,Qb,Qs,Imp,Use,Industry,Foreign;
            public readonly Dictionary<int,double> LocalQueue = new Dictionary<int,double>();

            // Levels per building type: a dense row over the host's states,
            // other states in a small side table. Scalable cached per type.
            sealed class TypeLevels
            {
                internal readonly bool Scalable;
                internal readonly double[] ByState;
                internal Dictionary<int,double> Other;
                internal TypeLevels(bool scalable,int hostStates)
                { Scalable=scalable; ByState=new double[hostStates]; }
            }
            readonly Dictionary<string,TypeLevels> levels = new Dictionary<string,TypeLevels>(StringComparer.Ordinal);
            TypeLevels nullTypeLevels;
            readonly int[] slot;
            readonly int hostStates;

            internal readonly ForecastFacts Facts;
            readonly int scaleLimit;
            readonly int[] nations;
            readonly int host;
            readonly List<(int State,string Type,double Size)> queued=new();
            public JArray Queued
            {
                get
                {
                    var array=new JArray();
                    for(int i=0;i<queued.Count;i++)
                    {
                        var q=queued[i];
                        array.Add(new JObject { ["state"]=q.State,["type"]=q.Type,["size"]=q.Size });
                    }
                    return array;
                }
            }
            readonly NativeWorld w;
            readonly Recipes recipes;
            readonly int ng;
            readonly double[] basis,marketPrices,servicePrices,outputModifiers,wages,openingFactor;
            readonly int professions,hands;
            readonly int serviceWidth;

            // One scoring pass at a time per forecast book. Preserve the
            // first appearance of each good across outputs and inputs.
            internal readonly double[] Net;
            internal readonly int[] Active;
            readonly bool[] touched;
            internal int ActiveCount;
            internal readonly NativeWorld.NumericColumn Band,Wait;
            internal double Basis(int state,int g)=>basis?[state*ng+g]??BaseOf(w,state,g);
            internal double Expected(int cell)=>marketPrices[cell];
            internal void ResetFlows()
            {
                for(int i=0;i<ActiveCount;i++)
                {
                    int g=Active[i];
                    touched[g]=false;
                    Net[g]=0;
                }
                ActiveCount=0;
            }
            internal void Flow(int g,double amount)
            {
                if(!touched[g]){touched[g]=true;Active[ActiveCount++]=g;}
                Net[g]+=amount;
            }

            internal double Produced(int state,Recipe recipe,Recipe.Flow item)
            {
                double q=item.PerCapacity;
                if(!item.IsService) q*=outputModifiers?[state*ng+item.Index] ?? 1;
                if(recipe.YieldApplies) q*=Facts.Yield[state];
                return q;
            }

            internal double LocalPrice(int state,Recipe.Flow item) => item.IsService
                ? (servicePrices==null ? 1
                    : servicePrices[state*(serviceWidth>=0?serviceWidth:servicePrices.Length/nations.Length)+item.Index])
                : marketPrices[state*ng+item.Index];

            internal double Pay(int state,int profession) => wages==null ? Wage(w,state,profession)
                : wages[state*professions+(profession<0?hands:profession)];

            public ForecastBook(NativeWorld world, int n, Recipes r, JArray pending=null)
            {
                w=world; recipes=r; host=n;
                var x=w.State; var t=NativeData.Tables(w.Data);
                nations=w.Column<int>(x["states"]["nation"]);
                slot=new int[nations.Length];
                {
                    int k=0;
                    for(int s=0;s<nations.Length;s++) slot[s]=nations[s]==n ? k++ : -1;
                    hostStates=k;
                }
                scaleLimit=ScaleLimit(w,n);
                Facts=FactsFor(t);
                ng=Scalar.Integer(x["dims"]["nGoods"]);
                int nk=r.ServiceCount, count=ng+nk;
                Buy=new double[count]; Sell=new double[count]; Qb=new double[count]; Qs=new double[count];
                Imp=new double[count]; Use=new double[ng]; Industry=new double[ng];
                var shipped=new double[ng]; var m=x["markets"]; var f=x["flows"]; var sv=x["services"] as JObject;
                Net=new double[ng]; Active=new int[ng]; touched=new bool[ng];
                Band=new NativeWorld.NumericColumn(w,m["band"]);
                Wait=new NativeWorld.NumericColumn(w,m["useWait"]);
                basis=Col(w,m["base"]);
                marketPrices=Col(w,m["pe"]);
                servicePrices=Col(w,sv?["pe"]);
                serviceWidth=servicePrices!=null && nations.Length!=0 ? servicePrices.Length/nations.Length : -1;
                outputModifiers=Col(w,x["mods"]?["output"]);
                wages=Col(w,x["labour"]?["wage"]);
                professions=t.Has("professions") ? t["professions"].Count : 1;
                hands=t.Has("professions") ? Math.Max(0,t["professions"].IndexOf("hands")) : 0;
                var use=Col(w,m["recurring"])??Col(w,m["localWanted"]); var industry=Col(w,m["buildingUse"]);
                var buy=Col(w,m["localWanted"])??Col(w,m["buyLocal"])??Col(w,m["demand"]);
                var made=Col(w,f["made"]); var from=Col(w,f["shippedOut"]); var to=Col(w,f["shippedIn"]);
                var demand=Col(w,sv?["demand"]); var supply=Col(w,sv?["supply"]);
                for(int s=0;s<nations.Length;s++) if(nations[s]==n)
                {
                    for(int g=0;g<ng;g++)
                    {
                        int i=s*ng+g;
                        Use[g]+=use?[i]??0; Industry[g]+=industry?[i]??0;
                        Buy[g]+=buy[i]; Sell[g]+=made[i];
                        if(from==null) continue;
                        Buy[g]+=from[i]; Sell[g]+=to[i]; shipped[g]+=from[i]; Imp[g]+=to[i];
                    }
                    for(int k=0;k<nk;k++)
                    {
                        Buy[ng+k]+=demand?[s*nk+k]??0;
                        Sell[ng+k]+=supply?[s*nk+k]??0;
                    }
                }
                Foreign=ForeignNeed(w,n);
                for(int g=0;g<ng;g++)
                {
                    double both=Math.Min(shipped[g],Imp[g]);
                    Buy[g]-=both; Sell[g]-=both; Imp[g]-=both; Buy[g]+=Foreign[g];
                }
                int staple=Scalar.OptionalInteger(x["households"]?["staple"])??t["goods"].IndexOf("grain");
                foreach(var b in HostBuildings(w,n))
                {
                    int s=BuildingMetrics.StateOf(b);
                    string type=BuildingMetrics.KindOf(b);
                    if(!Yes(b["closed"]) && Scalar.OptionalInteger(b["into"])==null && !Yes(b["plot"]))
                    {
                        var e=LevelsFor(type,true);
                        WriteLevels(e,s,ReadLevels(e,s)+(Scalar.OptionalReal(b["levels"])??Scalar.OptionalReal(b["capacity"])??0));
                    }
                    if(Yes(b["plot"]) && staple>=0 && WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Eaten)>0)
                        Sell[staple]=Math.Max(0,Sell[staple]-WeeklyAccount.Read(b["acct"],WeeklyAccount.Field.Eaten));
                }
                // Only Qb and Qs vary as projects are added to the queue.
                openingFactor=new double[count];
                for(int i=0;i<count;i++) openingFactor[i]=Price(Buy[i],Sell[i]);
                void Include(JToken q)
                {
                    int s=Scalar.Integer(q["state"]); string type=Scalar.Text(q["type"]);
                    var row=t.Find("buildings",type);
                    if(nations[s]==n && Scalar.OptionalReal(q["size"])>0 && row!=null && row["output"]?.Type!=JTokenType.String && type!="railway")
                        Add(s,type,Scalar.Real(q["size"]));
                }
                foreach(var q in x["sites"] as JArray??new JArray())
                    if(Live(q) && !(q["retool"] is JObject) && !Yes(q["retool"]) && !(Scalar.OptionalInteger(q["leg"])>=0)) Include(q);
                foreach(var q in (x["fiscal"] as JObject)?["queue"] as JArray??new JArray())
                    if(!(Scalar.OptionalInteger(q["leg"])>=0)) Include(q);
                if(pending!=null) foreach(var q in pending) Include(q);
            }

            TypeLevels LevelsFor(string type,bool create)
            {
                if(type==null)
                {
                    if(nullTypeLevels==null && create)
                        nullTypeLevels=new TypeLevels(Facts.Scalable.Contains(type),hostStates);
                    return nullTypeLevels;
                }
                if(levels.TryGetValue(type,out var e)) return e;
                if(!create) return null;
                e=new TypeLevels(Facts.Scalable.Contains(type),hostStates);
                levels.Add(type,e);
                return e;
            }
            double ReadLevels(TypeLevels e,int s)
            {
                if(e==null) return 0;
                int k=(uint)s<(uint)slot.Length ? slot[s] : -1;
                if(k>=0) return e.ByState[k];
                return e.Other!=null && e.Other.TryGetValue(s,out var v) ? v : 0;
            }
            void WriteLevels(TypeLevels e,int s,double value)
            {
                int k=(uint)s<(uint)slot.Length ? slot[s] : -1;
                if(k>=0){ e.ByState[k]=value; return; }
                (e.Other??=new Dictionary<int,double>())[s]=value;
            }
            double MultFor(bool scalable,int s,double size) => !scalable ? 1 :
                ScaleFactor(size,nations[s]==host ? scaleLimit : ScaleLimit(w,nations[s]));

            public int Key(Recipe.Flow x)=>x.Index+(x.IsService?ng:0);
            public double Levels(int s,string type)=>ReadLevels(LevelsFor(type,false),s);
            public double Mult(int s,string type,double size) => MultFor(Facts.Scalable.Contains(type),s,size);
            public double Marginal(int s,string type)
            {
                var e=LevelsFor(type,false);
                double l=ReadLevels(e,s);
                bool scalable=e!=null ? e.Scalable : Facts.Scalable.Contains(type);
                return (l+1)*MultFor(scalable,s,l+1)-l*MultFor(scalable,s,l);
            }
            void QueueFlow(int s,int k,double buy,double sell)
            {
                Qb[k]+=buy; Qs[k]+=sell;
                if(k>=ng) return;
                int i=s*ng+k;
                LocalQueue.TryGetValue(i,out double prev);
                LocalQueue[i]=prev+(sell-buy);
            }
            public void Add(int s,string type,double size)
            {
                var r=LevelRecipe(w,recipes,s,type);
                if(r==null || !(size>0)) return;
                var e=LevelsFor(type,true);
                double l=ReadLevels(e,s), before=l*MultFor(e.Scalable,s,l);
                l+=size;
                WriteLevels(e,s,l);
                double delta=l*MultFor(e.Scalable,s,l)-before;
                foreach(var x in r.Outputs) QueueFlow(s,Key(x),0,Produced(s,r,x)*delta);
                foreach(var x in r.Inputs) QueueFlow(s,Key(x),x.PerCapacity*delta,0);
                foreach(var x in r.Running) QueueFlow(s,Key(x),x.PerCapacity*delta,0);
                queued.Add((s,type,size));
            }

            static double Price(double b,double s) => 1+.75*(b>=s ?
                (s>0?Math.Min(1,b/s-1):b>0?1:0) : -(b>0?Math.Min(1,s/b-1):1));
            public double Factor(int k,double ob=0,double os=0) =>
                Price(Buy[k]+Qb[k]+ob,Sell[k]+Math.Max(0,Qs[k]+os-Imp[k]))/openingFactor[k];
            public double Quote(Recipe r,int s,int key,bool own,double run,double extra,double price)
            {
                double ob=0,os=0;
                if(own)
                {
                    foreach(var x in r.Outputs) if(Key(x)==key) os+=Produced(s,r,x)*run;
                    foreach(var x in r.Inputs) if(Key(x)==key) ob+=x.PerCapacity*run;
                    foreach(var x in r.Running) if(Key(x)==key) ob+=x.PerCapacity*run;
                    ob+=extra;
                }
                double result=price*Factor(key,ob,os);
                if(key>=ng) return result;
                double b=basis?[s*ng+key]??BaseOf(w,s,key);
                return Math.Min(1.75*b,Math.Max(.25*b,result));
            }
            // Each bisection step changes utilization, never the recipe.
            // Cache each matching quantity separately to retain summation order.
            internal readonly struct Offer
            {
                readonly ForecastBook book;
                readonly int key;
                readonly double basisPrice,price,first;
                readonly Recipe recipe;
                readonly int state;
                readonly bool own,fast;
                internal Offer(ForecastBook book,Recipe r,int s,int g,bool withOwn)
                {
                    this.book=book; key=g; recipe=r; state=s; own=withOwn;
                    int i=s*book.ng+g;
                    price=book.marketPrices[i];
                    basisPrice=book.basis?[i] ?? BaseOf(book.w,s,g);
                    first=0; fast=true;
                    if(!withOwn) return;
                    int count=0;
                    foreach(var a in r.Outputs) if(book.Key(a)==g)
                    {
                        first=book.Produced(s,r,a);
                        if(++count>1) fast=false;
                    }
                    foreach(var a in r.Inputs) if(book.Key(a)==g) fast=false;
                    foreach(var a in r.Running) if(book.Key(a)==g) fast=false;
                }
                internal double Quote(double scale,double extra,double share)
                {
                    if(!fast) return book.GoodQuote(recipe,state,key,own,scale,extra,share);
                    double factor=book.Factor(key,own ? extra : 0,own ? first*(share*scale) : 0);
                    return Math.Min(1.75*basisPrice,Math.Max(.25*basisPrice,price*factor));
                }
            }

            public double GoodQuote(Recipe r,int s,int g,bool withOwn,double scale,double extra,double share=1) =>
                Quote(r,s,g,withOwn,share*scale,extra,marketPrices[s*ng+g]);
        }
    }
}
```