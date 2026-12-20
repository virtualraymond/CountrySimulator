# NativeInvestmentPrices.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeInvestmentPrices.cs`
- JavaScript reference: `core/finance/investment.js`
- Model: claude-opus-5-5 (high effort); 74071 tokens in, 29910 out, about $0.89
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Opening recipe memo in `UpdatePipeline`** (algorithmic complexity / caching). Sites that join no building used to re-run `Opening` for every site: `Mixes`, a `MixLock` per mix and a full `Margin` per surviving mix. The result is now memoised per `(state, type)` for the duration of the pass. The pass only writes the invest `pipeline`/`coming`/`owed` arrays, which none of these reads touch. This is the same memoisation the JS does with `recipeMemo` in `outputNow`. Estimated 2–10× on the site loop when several sites share a state and type (unmeasured).
2. **`MarginContext` struct for `Margin` and `Opening`** (data layout, hoisting, allocations). The context resolves and lazily caches, per call and per state:
   - `dims.nGoods`, the market and service price columns and the output-modifier column;
   - `goods.Count`, `ServiceCount` and the state yield;
   - the wage column, profession count and hands index.

   In `Opening` one context is shared across every mix. This removes about 10–30 JToken/dictionary lookups and column resolutions per recipe, plus the `Concat` iterator allocation. Every lazy cache is first filled at the exact point the original first read it, so the first exception (if any) is unchanged. The `Concat` null-argument exceptions are reproduced explicitly. Estimated 2–5× on unmemoised `Opening`/`Margin` (unmeasured).
3. **`RateContext` in `Cheapest`** (hoisting). Per foreign nation, the old code re-walked `central`/`continent`/`banks` and re-resolved the rate and confidence columns. These are now cached lazily in the original evaluation order, and the rate formula is textually unchanged. Estimated 2–3× on `HeldReturn`'s hurdle scan (unmeasured).
4. **Per-tables cache of building-type scaling eligibility in `Scale`** (caching). The `Find` → group text → three `StartsWith` chain is replaced by a `ConditionalWeakTable` + `ConcurrentDictionary` lookup, the same pattern the file already uses for `Mixes`. A null type bypasses the cache. Estimated 1.2–2× on `Scale` per building in the pipeline loop (unmeasured).
5. **`EnumerateMixes` step lists built once per group** (algorithmic, one-time). The old code filtered and sorted `methodsteps` again at every node of the recursion tree, which grows with the product of earlier groups' step counts. Each group's list is now built lazily on first reach. A null step id is still rendered as `"+"` exactly as before. Large speedup on the first `Mixes` call per type; nothing changes after caching (unmeasured).
6. **`OpeningPrices` per-state yield cache** (caching). `farmYield ?? fertility` was looked up per output per scored option; it is now cached lazily per state, with an out-of-range fallback to direct evaluation. Estimated 1.1–1.5× on `Score` for yield recipes (unmeasured).
7. **`ForeignPolicy` week read hoisted** (hoisting). The `week` integer is now read lazily once per embargo scan, still after the first embargo's `until`. Minor gain (unmeasured).

## Risks

- **Change 1:** this assumes `NativeMethodGates.MixLock`, `Recipes.Find`/`ForType` and the price, wage and modifier columns do not read the invest `pipeline`/`coming`/`owed` arrays written during the pass. They are separate state branches, and the JS memoises identically. If one of them did, results could differ.
- **Change 4:** this assumes `GameTables` building rows are immutable for the lifetime of a tables object. The existing `Mixes` cache already makes the same assumption.
- **All other changes:** none beyond that.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeInvestment
    {
        static int Nation(NativeWorld w,int s) => w.Column<int>(w.State["states"]["nation"])[s];
        static int At(NativeWorld w,JToken token,int i,int fallback=0) =>
            token is JObject ? w.Column(token) switch {
                int[] a=>a[i], byte[] a=>a[i], sbyte[] a=>a[i], short[] a=>a[i],
                ushort[] a=>a[i], double[] a=>Convert.ToInt32(a[i]),
                var other=>NativeWorld.IntegerAt(other, i)
            } : fallback;
        static bool Knows(NativeWorld w,int n,string id)
        {
            var t=NativeData.Tables(w.Data);
            if(!t.Has("techs")) return false;
            int i=t["techs"].IndexOf(id);
            return i>=0 && At(w,w.State["nations"]["tech"],n*t["techs"].Count+i)==1;
        }
        static double Scale(NativeWorld w,JToken b) => Scale(w,b,Scalar.OptionalReal(b["levels"])??0);
        static double Scale(NativeWorld w,JToken b,double levels,int[] limits=null)
        {
            if(levels<=1 || BuildingMetrics.Plot(b)) return 1;
            string type=BuildingMetrics.KindOf(b);
            if(!ScalesType(NativeData.Tables(w.Data),type)) return 1;
            int n=Nation(w,BuildingMetrics.StateOf(b));
            // Diplomacy and technologies cannot change inside one pipeline
            // refresh or one private funding plan. Each has a separate cache.
            if(limits==null && w.State.Annotation<BuildingIndex>() is BuildingIndex index && index.AllOwners)
                limits=index.ScaleLimits??=new int[NativeData.Tables(w.Data)["nations"].Count];
            if(limits==null || (uint)n>=(uint)limits.Length)return ScaleFactor(levels,ScaleLimit(w,n));
            if(limits[n]==0)limits[n]=ScaleLimit(w,n);
            return ScaleFactor(levels,limits[n]);
        }

        // Building rows are fixed for one tables object (as the Mixes cache assumes).
        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<GameTables,
            System.Collections.Concurrent.ConcurrentDictionary<string,bool>> ScalingTypes = new();
        static bool ScalesType(GameTables t,string type)
        {
            if(type==null) return Scales(type,Scalar.Text(t.Find("buildings",type)?["group"]));
            var cache=ScalingTypes.GetOrCreateValue(t);
            if(cache.TryGetValue(type,out bool v)) return v;
            v=Scales(type,Scalar.Text(t.Find("buildings",type)?["group"]));
            cache.TryAdd(type,v);
            return v;
        }

        static bool Scales(string type,string group) => type!="construction" &&
            (type=="tenements" || type=="university" || type=="government_offices" ||
            group?.StartsWith("Land",StringComparison.Ordinal)==true || group?.StartsWith("Mines",StringComparison.Ordinal)==true ||
            group?.StartsWith("Works",StringComparison.Ordinal)==true);

        static double ScaleFactor(double levels,int limit) => levels<=1 ? 1 : 1+.01*(Math.Min(levels,limit)-1);

        static int ScaleLimit(NativeWorld w,int n)
        {
            int cap=20+(Knows(w,n,"P-45")?10:0)+(Knows(w,n,"P-51")?20:0);
            var d=w.State["diplo"] as JObject;
            int union=At(w,d?["union"],n,-1);
            if(union>=0 && Scalar.OptionalInteger(d["blocs"].FirstOrDefault(z=>Scalar.Integer(z["leader"])==union)?["principles"]?["transport"])>=3) cap+=10;
            return cap;
        }
        static double Wage(NativeWorld w,int s,int p)
        {
            var t=NativeData.Tables(w.Data);
            if(w.State["labour"]?["wage"] is JObject a)
            {
                int count=t.Has("professions") ? t["professions"].Count : 1;
                if(p<0) p=t.Has("professions") ? Math.Max(0,t["professions"].IndexOf("hands")) : 0;
                return w.Column<double>(a)[s*count+p];
            }
            if(p<0 && t["states"][s]["wageWeek"]!=null) return Scalar.Real(t["states"][s]["wageWeek"]);
            double par=Scalar.OptionalReal(t["nations"][Nation(w,s)]["par0"])??1;
            double mult=p>=0 && t.Has("professions") ? Scalar.OptionalReal(t["professions"][p]["wageMultiplier"])??1 : 1;
            return 2.4*(12.0/52)*mult/(par>0?par:1);
        }
        static double Output(NativeWorld w,int s,Recipe r,Recipe.Flow o)
        {
            var t=NativeData.Tables(w.Data);
            double q=o.PerCapacity;
            if(!o.IsService) q*=Col(w,w.State["mods"]?["output"])?[s*t["goods"].Count+o.Index]??1;
            if(r.YieldApplies) q*=Scalar.OptionalReal(t["states"][s]["farmYield"])??Scalar.OptionalReal(t["states"][s]["fertility"])??1;
            return q;
        }

        // Per-state margin evaluator. Every cached value is resolved lazily at the
        // point the original Margin/Output/Wage first read it, so results and the
        // first exception thrown are unchanged; repeated reads reuse the value.
        struct MarginContext
        {
            NativeWorld w; Recipes recipes; GameTables t; int s;
            JToken x; int G; bool ready;
            double[] goods; bool goodsReady;
            double[] services; bool servicesReady;
            int serviceCount; bool serviceCountReady;
            double[] output; bool outputReady;
            int goodsCount; bool goodsCountReady;
            double stateYield; bool yieldReady;
            int wageMode; JObject wageToken;
            int wageCount; bool wageCountReady;
            int hands; bool handsReady;
            double[] wages; bool wagesReady;

            internal MarginContext(NativeWorld w,Recipes recipes,GameTables t,int s)
            {
                this=default;
                this.w=w; this.recipes=recipes; this.t=t; this.s=s;
            }

            internal double Margin(Recipe r,double scale)
            {
                if(!ready){ x=w.State; G=Scalar.Integer(x["dims"]["nGoods"]); ready=true; }
                double m=0;
                foreach(var o in r.Outputs) m+=scale*Produced(r,o)*PriceOf(o);
                var inputs=r.Inputs; var running=r.Running;
                if(inputs==null) throw new ArgumentNullException("first");
                if(running==null) throw new ArgumentNullException("second");
                foreach(var i in inputs) m-=scale*i.PerCapacity*PriceOf(i);
                foreach(var i in running) m-=scale*i.PerCapacity*PriceOf(i);
                foreach(var j in r.Staff) m-=j.PerCapacity*WageOf(j.Profession);
                return m;
            }

            double Produced(Recipe r,Recipe.Flow o)
            {
                double q=o.PerCapacity;
                if(!o.IsService)
                {
                    if(!outputReady){ output=Col(w,w.State["mods"]?["output"]); outputReady=true; }
                    if(output!=null)
                    {
                        if(!goodsCountReady){ goodsCount=t["goods"].Count; goodsCountReady=true; }
                        q*=output[s*goodsCount+o.Index];
                    }
                }
                if(r.YieldApplies)
                {
                    if(!yieldReady)
                    {
                        stateYield=Scalar.OptionalReal(t["states"][s]["farmYield"])??Scalar.OptionalReal(t["states"][s]["fertility"])??1;
                        yieldReady=true;
                    }
                    q*=stateYield;
                }
                return q;
            }

            double PriceOf(Recipe.Flow f)
            {
                if(f.IsService)
                {
                    if(!servicesReady){ services=Col(w,x["services"]?["pe"]); servicesReady=true; }
                    if(services==null) return 1;
                    if(!serviceCountReady){ serviceCount=recipes.ServiceCount; serviceCountReady=true; }
                    return services[s*serviceCount+f.Index];
                }
                if(!goodsReady){ goods=Col(w,x["markets"]["pe"]); goodsReady=true; }
                return goods[s*G+f.Index];
            }

            double WageOf(int p)
            {
                if(wageMode==0)
                {
                    if(w.State["labour"]?["wage"] is JObject a){ wageToken=a; wageMode=1; }
                    else wageMode=2;
                }
                if(wageMode==2) return NativeInvestment.Wage(w,s,p);
                if(!wageCountReady){ wageCount=t.Has("professions") ? t["professions"].Count : 1; wageCountReady=true; }
                if(p<0)
                {
                    if(!handsReady){ hands=t.Has("professions") ? Math.Max(0,t["professions"].IndexOf("hands")) : 0; handsReady=true; }
                    p=hands;
                }
                if(!wagesReady){ wages=w.Column<double>(wageToken); wagesReady=true; }
                return wages[s*wageCount+p];
            }
        }

        static double Margin(NativeWorld w,Recipes recipes,int s,Recipe r,double scale)
        {
            var context=new MarginContext(w,recipes,NativeData.Tables(w.Data),s);
            return context.Margin(r,scale);
        }

        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<GameTables,
            System.Collections.Concurrent.ConcurrentDictionary<string,string[]>> Combinations = new();
        static string[] Mixes(GameTables t,string type) =>
            Combinations.GetOrCreateValue(t).GetOrAdd(type,id=>EnumerateMixes(t,id).ToArray());

        // Ordered steps of one group: null for step 0 (prefix unchanged), else "+"+id.
        static string[] StepSuffixes(GameTables t,string type,string group)
        {
            var rows=t.Rows("methodsteps").Where(a=>Scalar.Text(a["building"])==type &&
                Scalar.Text(a["group"])==group).OrderBy(a=>Scalar.Integer(a["step"])).ToArray();
            var result=new string[rows.Length];
            for(int k=0;k<rows.Length;k++)
                result[k]=Scalar.Integer(rows[k]["step"])==0 ? null : "+"+Scalar.Text(rows[k]["id"]);
            return result;
        }

        static IEnumerable<string> EnumerateMixes(GameTables t,string type)
        {
            foreach(var m in t.Rows("methods").Where(a=>Scalar.Text(a["building"])==type))
            {
                string id=Scalar.Text(m["id"]);
                var groups=NativeMethodGates.ReadParts(t,id).Properties().Skip(2).Select(p=>p.Name).ToArray();
                var suffixes=new string[groups.Length][];
                IEnumerable<string> Enumerate(int i,string prefix)
                {
                    if(i==groups.Length) { yield return prefix; yield break; }
                    var steps=suffixes[i]??=StepSuffixes(t,type,groups[i]);
                    foreach(var suffix in steps)
                        foreach(var mix in Enumerate(i+1,suffix==null ? prefix : prefix+suffix)) yield return mix;
                }
                foreach(var mix in Enumerate(0,id)) yield return mix;
            }
        }
        // Host laws and technologies are fixed during the funding pass.
        // Hold column references, never margins, across repeat scans of a host.
        internal sealed class OpeningPrices
        {
            readonly NativeWorld world;
            readonly GameTables tables;
            readonly double[] goods,services,output,wages;
            readonly int ng,nk,np,hands;
            internal readonly (string Id,Recipe Method)[][] Options;
            internal readonly int Host;
            double[] yieldOf;
            bool[] yieldKnown;

            internal OpeningPrices(NativeWorld w,Recipes recipes,int types,int host)
            {
                world=w;tables=NativeData.Tables(w.Data);
                Host=host;
                Options=new (string,Recipe)[2*types][];
                var state=w.State;
                ng=Scalar.Integer(state["dims"]["nGoods"]);nk=recipes.ServiceCount;
                np=tables.Has("professions") ? tables["professions"].Count : 1;
                hands=tables.Has("professions") ? Math.Max(0,tables["professions"].IndexOf("hands")) : 0;
                goods=Col(w,state["markets"]?["pe"]);
                services=Col(w,state["services"]?["pe"]);
                output=Col(w,state["mods"]?["output"]);
                wages=Col(w,state["labour"]?["wage"]);
            }

            double StateYield(int s)
            {
                if(yieldKnown==null)
                {
                    int count=tables["states"].Count;
                    yieldOf=new double[count]; yieldKnown=new bool[count];
                }
                if((uint)s>=(uint)yieldKnown.Length)
                    return Scalar.OptionalReal(tables["states"][s]["farmYield"])??Scalar.OptionalReal(tables["states"][s]["fertility"])??1;
                if(!yieldKnown[s])
                {
                    yieldOf[s]=Scalar.OptionalReal(tables["states"][s]["farmYield"])??Scalar.OptionalReal(tables["states"][s]["fertility"])??1;
                    yieldKnown[s]=true;
                }
                return yieldOf[s];
            }

            internal double Score(int s,Recipe r)
            {
                double Price(Recipe.Flow f)=>f.IsService ? services?[s*nk+f.Index]??1 : goods[s*ng+f.Index];
                double m=0;
                foreach(var o in r.Outputs)
                {
                    double q=o.PerCapacity;
                    if(!o.IsService)q*=output?[s*ng+o.Index]??1;
                    if(r.YieldApplies)q*=StateYield(s);
                    m+=q*Price(o);
                }
                foreach(var i in r.Inputs)m-=i.PerCapacity*Price(i);
                foreach(var i in r.Running)m-=i.PerCapacity*Price(i);
                foreach(var j in r.Staff)
                    m-=j.PerCapacity*(wages==null?Wage(world,s,j.Profession):wages[s*np+(j.Profession<0?hands:j.Profession)]);
                return m;
            }
        }

        public static string OpeningMethod(NativeWorld w,int n,string type,int s) =>
            Opening(w,Recipes.Shared(NativeData.Tables(w.Data)),n,type,s);
        static string Opening(NativeWorld w,Recipes recipes,int n,string type,int s,OpeningPrices allowed=null,int typeIndex=-1)
        {
            var t=NativeData.Tables(w.Data);
            string best=null; double margin=double.NegativeInfinity;

            // Some scenarios store a river name. Leave those rows to the original gate.
            var river=t["states"][s]["river"];
            if(river!=null && river.Type!=JTokenType.Boolean) allowed=null;
            if(allowed!=null)
            {
                int slot=2*typeIndex+(Scalar.OptionalFlag(river)==true?1:0);
                var options=allowed.Options[slot];
                if(options==null)
                {
                    var mixes=Mixes(t,type);
                    options=new (string Id,Recipe Method)[mixes.Length];
                    int count=0;
                    foreach(var id in mixes)
                    {
                        if(NativeMethodGates.MixLock(w,t,n,id,s)!=null)continue;
                        var recipe=recipes.Find(id);
                        if(recipe!=null)options[count++]=(id,recipe);
                    }
                    if(count!=options.Length)Array.Resize(ref options,count);
                    allowed.Options[slot]=options;
                }
                foreach(var option in options)
                {
                    double value=allowed.Score(s,option.Method);
                    if(value>margin){best=option.Id;margin=value;}
                }
                return best;
            }
            var prices=new MarginContext(w,recipes,t,s);
            foreach(string id in Mixes(t,type))
            {
                if(NativeMethodGates.MixLock(w,t,n,id,s)!=null) continue;
                var r=recipes.Find(id);
                if(r==null) continue;
                double value=prices.Margin(r,1);
                if(value>margin) { best=id; margin=value; }
            }
            return best;
        }
        static Recipe LevelRecipe(NativeWorld w,Recipes recipes,int s,string type,int pref=-1)
        {
            var buildings=(JArray)w.State["buildings"];
            bool Ok(JToken b)=>BuildingMetrics.StateOf(b)==s && BuildingMetrics.KindOf(b)==type &&
                !Yes(b["closed"]) && !BuildingMetrics.Plot(b) && Scalar.OptionalInteger(b["into"])==null;
            if(pref>=0 && pref<buildings.Count && Ok(buildings[pref]))
                return RecipeForLevel(w,recipes,s,type,(JObject)buildings[pref]);
            foreach(var b in LocalBuildings(w,s))
                if(Ok(b))return RecipeForLevel(w,recipes,s,type,(JObject)b);
            return RecipeForLevel(w,recipes,s,type,null);
        }

        static Recipe RecipeForLevel(NativeWorld w,Recipes recipes,int s,string type,JObject b,OpeningPrices allowed=null,int typeIndex=-1)
        {
            if(b!=null) return recipes.ForBuilding(b);
            return recipes.Find(Opening(w,recipes,allowed?.Host??Nation(w,s),type,s,allowed,typeIndex)) ?? recipes.ForType(type);
        }

        public static void UpdatePipeline(NativeWorld w)
        {
            var x=w.State; var a=x["invest"]; var t=NativeData.Tables(w.Data); var recipes=Recipes.Shared(t);
            int G=t["goods"].Count;
            var pipeline=Col(w,a["pipeline"]); var coming=Col(w,a["coming"]); var owed=Col(w,a["owed"]);
            Array.Clear(pipeline,0,pipeline.Length);
            Array.Clear(owed,0,owed.Length);
            Array.Clear(coming,0,coming.Length);
            // Only states with a non-retool site can have a positive pipeline.
            // Material commitments below still include every live site.
            var active=new bool[t["states"].Count];
            bool any=false;
            foreach(var site in x["sites"])
                if(Live(site) && !(site["retool"] is JObject))
                {
                    active[Scalar.Integer(site["state"])]=true;
                    any=true;
                }
            // The coming column is output-only during this pass. Accumulate
            // current supply there before converting each cell into a ratio.
            var current=coming;
            var output=Col(w,x["mods"]?["output"]);
            var yields=FactsFor(t).Yield;
            double Produced(int s,Recipe r,Recipe.Flow o)
            {
                double q=o.PerCapacity*(output?[s*G+o.Index]??1);
                return r.YieldApplies?q*yields[s]:q;
            }
            var limits=new int[t["nations"].Count];
            var live=new Dictionary<(int State,string Type),JObject>();
            var buildings=(JArray)x["buildings"];
            if(any)foreach(JObject b in buildings)
            {
                int s=BuildingMetrics.StateOf(b);
                if((uint)s>=(uint)active.Length || !active[s] || Yes(b["closed"]))continue;
                if(!BuildingMetrics.Plot(b) && Scalar.OptionalInteger(b["into"])==null)
                    live.TryAdd((s,BuildingMetrics.KindOf(b)),b);
                if(!(Scalar.OptionalReal(b["capacity"])>0)) continue;
                var r=recipes.ForBuilding(b); var o=r.Outputs.FirstOrDefault();
                if(o!=null && !o.IsService) current[s*G+o.Index]+=Open(b)*Scale(w,b,Scalar.OptionalReal(b["levels"])??0,limits)*Produced(s,r,o);
            }
            // Prices, wages, technologies and laws are fixed during this pass:
            // a new building's opening recipe is worked out once per state x type.
            Dictionary<(int State,string Type),Recipe> openings=null;
            foreach(var site in x["sites"])
            {
                if(!Live(site)) continue;
                if(!(site["retool"] is JObject))
                {
                    int s=Scalar.Integer(site["state"]);
                    string type=Scalar.Text(site["type"]);
                    int pref=Scalar.OptionalInteger(site["bOpen"])??-1;
                    live.TryGetValue((s,type),out var building);
                    if(pref>=0 && pref<buildings.Count && buildings[pref] is JObject target &&
                        !Yes(target["closed"]) && !Yes(target["plot"]) && Scalar.OptionalInteger(target["into"])==null &&
                        Scalar.Text(target["type"])==type && Scalar.Integer(target["state"])==s) building=target;
                    Recipe r;
                    if(building!=null) r=RecipeForLevel(w,recipes,s,type,building);
                    else
                    {
                        openings??=new Dictionary<(int State,string Type),Recipe>();
                        if(!openings.TryGetValue((s,type),out r))
                        {
                            r=RecipeForLevel(w,recipes,s,type,null);
                            openings.Add((s,type),r);
                        }
                    }
                    var o=r.Outputs.FirstOrDefault();
                    if(o!=null && !o.IsService) pipeline[s*G+o.Index]+=Scalar.Real(site["size"])*Produced(s,r,o);
                }
                foreach(var m in ((JObject)site["mat"]).Properties())
                    owed[Scalar.Integer(site["owner"])*G+t["goods"].IndexOf(m.Name)]+=Math.Max(0,Scalar.Real(m.Value)-
                        Scalar.Real(site["got"][m.Name])-(Scalar.OptionalReal((site["skip"] as JObject)?[m.Name])??0));
            }
            for(int s=0;s<active.Length;s++)if(active[s])
                for(int i=s*G,end=i+G;i<end;i++)
                    coming[i]=pipeline[i]>0 ? current[i]>0 ? pipeline[i]/current[i] : 1 : 0;
        }

        static bool ForeignOk(NativeWorld w,int m,int n)
        {
            var plan=w.State.Annotation<BuildingIndex>();
            if(plan?.AllOwners!=true)return ForeignPolicy(w,m,n);
            int count=Scalar.Integer(w.State["dims"]["nNations"]);
            var flags=plan.ForeignEligibility??=new sbyte[count*count];
            int i=m*count+n;
            if(flags[i]==0)flags[i]=ForeignPolicy(w,m,n)?(sbyte)1:(sbyte)-1;
            return flags[i]>0;
        }
        static bool ForeignPolicy(NativeWorld w,int m,int n)
        {
            var x=w.State; var control=x["credit"]?["controls"];
            if(At(w,x["nations"]["banking"],m,2)==0 || At(w,control,m)!=0 || At(w,control,n)!=0 || !Knows(w,m,"T-43")) return false;
            if(!(x["diplo"] is JObject d)) return true;
            if(NativeWorld.NumberAt(w.Column(d["rel"]), m*Scalar.Integer(x["dims"]["nNations"])+n) < -25) return false;
            string a=Scalar.Text(d["ids"][m]), b=Scalar.Text(d["ids"][n]);
            if(x["trade"]?["overrides"] is JArray overrides)
            {
                int week=0; bool weekReady=false;
                for(int i=0;i<overrides.Count;i++)
                {
                    var o=overrides[i];
                    if(Scalar.Text(o["kind"])!="embargo") continue;
                    int until=Scalar.Integer(o["until"]);
                    if(!weekReady){ week=Scalar.Integer(x["week"]); weekReady=true; }
                    if(until>week &&
                        (Scalar.Text(o["nation"])==a && Scalar.Text(o["target"])==b ||
                         Scalar.Text(o["nation"])==b && Scalar.Text(o["target"])==a))return false;
                }
            }
            return true;
        }
        static double Rate(NativeWorld w,int n,bool foreign)
        {
            var x=w.State;
            double r=At(w,x["central"]?["on"],n)!=0 ? Col(w,x["central"]["rate"])[n] : Scalar.OptionalReal(x["continent"]?["rate"])??.05;
            double conf=Col(w,x["banks"]?["conf"])?[n]??60;
            return r+.02+.04*(1-Math.Min(100,Math.Max(0,conf))/100)+(foreign?.005:0);
        }

        // Rate over many nations: each token and column is resolved lazily at the
        // point Rate first reads it, then reused. Same formula and order as Rate.
        struct RateContext
        {
            NativeWorld w; JToken x;
            JToken on; bool onReady;
            double[] rates; bool ratesReady;
            double continent; bool continentReady;
            double[] confs; bool confsReady;

            internal RateContext(NativeWorld w)
            {
                this=default;
                this.w=w; x=w.State;
            }

            internal double Rate(int n,bool foreign)
            {
                if(!onReady){ on=x["central"]?["on"]; onReady=true; }
                double r;
                if(At(w,on,n)!=0)
                {
                    if(!ratesReady){ rates=Col(w,x["central"]["rate"]); ratesReady=true; }
                    r=rates[n];
                }
                else
                {
                    if(!continentReady){ continent=Scalar.OptionalReal(x["continent"]?["rate"])??.05; continentReady=true; }
                    r=continent;
                }
                if(!confsReady){ confs=Col(w,x["banks"]?["conf"]); confsReady=true; }
                double conf=confs!=null ? confs[n] : 60;
                return r+.02+.04*(1-Math.Min(100,Math.Max(0,conf))/100)+(foreign?.005:0);
            }
        }

        static double Cheapest(NativeWorld w,int n)
        {
            var rates=new RateContext(w);
            double r=rates.Rate(n,false);
            for(int m=0,count=Scalar.Integer(w.State["dims"]["nNations"]);m<count;m++)
                if(m!=n && ForeignOk(w,m,n)) r=Math.Min(r,rates.Rate(m,true));
            return r;
        }
        public static JObject HeldReturn(NativeWorld w,JArray reasons,JObject scratch,int b,double price,double frac=1)
        {
            var bd=(JObject)w.State["buildings"][b]; int s=Scalar.Integer(bd["state"]);
            var recipes=Recipes.Shared(NativeData.Tables(w.Data));
            double year=52*Margin(w,recipes,s,recipes.ForBuilding(bd),Scale(w,bd))*Open(bd)*frac;
            return new JObject { ["ret"]=price>0 ? year/price : 0, ["need"]=Cheapest(w,Nation(w,s)) };
        }
    }
}
```