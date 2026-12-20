# NativeInvestmentCandidates.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeInvestmentCandidates.cs`
- JavaScript reference: `core/finance/investment.js`
- Model: claude-opus-5-5 (high effort); 79792 tokens in, 19542 out, about $0.71
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

This file has no safe order-of-magnitude change. The expensive work is in other files' types: `HostIndices`, the `IndexOf` behind the buildings table, `CandidateDemand`, `ForecastBook`, `LimitRoom` and `RecipeForLevel`, and I can't see or change those. The changes below are constant-factor gains on the per-scan and per-candidate paths, largest first. All estimates are unmeasured.

1. **Restricted-state gate (allocations / hot path).** `t["states"][s]["allowed"]?.Any(a=>...)` ran per restricted type per state. It allocated a closure capturing `type` plus a LINQ enumerator, and repeated two table lookups each time. The `allowed` token is now read lazily once per state and checked with a plain `foreach`. Expected: ~2–5× on that check, ~3–8% of a test-model scan; nothing on full tables. Unmeasured.
2. **Per-candidate inner loop (hot-path hoisting).** These invariants moved out of the loop:
   - the `t["buildings"]` and `t["states"]` lookups;
   - `x["legs"] is JObject`, now computed once;
   - `cells.Offset[s]`, now read once per state;
   - `Scalar.Integer(only["state"])`, now evaluated lazily once instead of per state.
   - The building row `t["buildings"][j]` is now fetched only for the railway candidate, the only place it is used.
   - Expected: ~3–6% of scan time. Unmeasured.
3. **Building pass, profit ring and trend loops (hoisting).** The table reference is hoisted, and the ring offsets `(s*nt+j)*36` and `j*36` are computed once per cell instead of per month. The arithmetic and summation order are unchanged. Expected: ~1.2–1.5× on these loops, ~1–3% overall. Unmeasured.
4. **`Candidates` (allocations / LINQ).** `new JArray(list.Select(b=>b.Report))` is replaced by a direct loop of `JArray.Add` calls. The resulting elements are the same. Expected: small, under 1%, plus fewer allocations. Unmeasured.
5. **Public `Reprice` (allocations).** The method-group delegate `changed.Add` and the generic Func/Action indirection per entry are gone; the specialised loop is otherwise identical. The changed list is still built eagerly. The generic overload stays for other callers. Expected: ~1.2–1.5× on repricing dispatch. Unmeasured.
6. **`Priority` (hoisting).** `facts.Price.Length` and `s*len` are hoisted out of the active-goods loop. The index arithmetic is identical. Expected: under 1%. Unmeasured.

## Risks

None of the changes alters results, order or errors. Lazy hoisting keeps the original evaluation points: `only["state"]` is only read when a state is reached, and `allowed` is only read for restricted rows.

Larger changes that need other files (left out):
- **Buildings table index.** Replace `t["buildings"].IndexOf(KindOf(b))` with a cached type-id map on `BuildingIndex`. I can't see the table type, so I don't know whether `IndexOf` is already O(1).
- **Pooled profit ring.** Pool the `nt*36` ring array in `BidRows` for non-plan scans. This needs `BidRows` reuse from callers.
- **Per-state allowed set.** Precompute a `HashSet` of each state's `allowed` list in the tables layer.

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
        // During owner planning only the player's audit needs a projection.
        // The same numeric bid feeds the inspector and the actual funding decision.
        // An investor retains every host's bids until funding has finished.
        // A recorded ranking stores its own Entry, never the live bid.
        sealed class BidRows
        {
            internal DemandPool Demand;
            // Bids copy scalar results. Only the current host needs these grids.
            internal double[] Capacity,Total,Moth,National,Trend,Discount;
            internal int[] Live,Types;
            internal void StartHost(int cells,int types)
            {
                if(Capacity==null || Capacity.Length<cells)
                {
                    int size=Math.Max(cells,(Capacity?.Length??0)*2);
                    Capacity=new double[size]; Total=new double[size];
                    Moth=new double[size]; Live=new int[size];
                }
                else
                {
                    Array.Clear(Capacity,0,cells); Array.Clear(Total,0,cells);
                    Array.Clear(Moth,0,cells); Array.Clear(Live,0,cells);
                }
                if(National==null || National.Length<types)
                {
                    National=new double[types]; Trend=new double[types];
                    Discount=new double[types]; Types=new int[types];
                }
                else Array.Clear(National,0,types);
                // Trend is read only for types with current national capacity.
                // Discounts and Types are assigned for every eligible type.
            }
            readonly List<Bid> rows=new List<Bid>();
            int used;
            internal Bid Take()
            {
                if(used==rows.Count)rows.Add(new Bid());
                return rows[used++];
            }
            internal void Clear()
            {
                for(int i=0;i<used;i++)
                {
                    var row=rows[i];
                    row.Inputs=null;row.Book=null;row.Display=null;row.Current=null;
                    row.Recipe=null;row.Keys=default;row.Priority=null;
                }
                used=0;
                Demand?.NextInvestor();
            }
        }

        internal sealed class ScoreInputs
        {
            internal NativeWorld World;
            internal CandidateDemand Demand;
            internal PriceScan Prices;
            internal int Goods;
            internal bool SellOrders,HasLocal,PrivateRank;
            internal double Need,Confidence;
        }

        internal sealed class Bid
        {
            public int State,ScanOrder;
            public string Type;
            public int? Host,Leg,End;
            public PrivateQuotes.Project Project;
            public (int Profession,double PerCap,double Free,double Pool) Staff;
            public double Return,Hurdle,Trend,Buys,Makes,Signal;
            public double? Priority;
            public bool Fresh;
            // The funding loop already owns this bid. Keep repricing state
            // here and expose it to report readers only when a report exists.
            public ForecastBook Book;
            public Dependencies Keys;
            internal ScoreInputs Inputs;
            internal int TypeIndex,Main;
            internal Recipe Recipe;
            internal JObject Current;
            internal double CrewWeeks;
            internal bool National,Existing,Ringed;
            internal void Update(JObject target)=>Score(this,target,Book);
            internal JObject Details()=>new JObject {
                ["at"]=Score(this,null,Book,true,true,true),
                ["no"]=Book==null?null:Score(this,null,Book,false,false,true),
                ["now"]=Score(this,null,null,true,true,true)
            };
            public JObject Report;
            internal NativeInvestmentAudit.Entry Display;
        }

        // A recipe depends on goods and services in one combined index space.
        // Keep higher ids distinct even when an extension exceeds two words.
        internal struct Dependencies
        {
            ulong first,second;
            HashSet<int> extra;
            public void Add(int id)
            {
                if((uint)id<64) first|=1UL<<id;
                else if((uint)id<128) second|=1UL<<(id-64);
                else (extra??=new HashSet<int>()).Add(id);
            }
            public bool Overlaps(in Dependencies other) =>
                (first&other.first)!=0 || (second&other.second)!=0 ||
                (extra!=null && other.extra!=null && extra.Overlaps(other.extra));
        }

        public static JObject Detail(JObject c) => c?.Annotation<Bid>()?.Details();

        public static IEnumerable<JObject> Reprice(JObject c,IEnumerable<JObject> remaining,double size)
        {
            // Specialised form of the generic overload: no delegates per entry.
            var changed=new List<JObject>();
            var update=c.Annotation<Bid>();
            if(update?.Book==null) return changed;
            update.Book.Add(Scalar.Integer(c["state"]),Scalar.Text(c["type"]),size);
            var book=update.Book;
            foreach(var x in remaining)
            {
                var rev=x.Annotation<Bid>();
                if(rev?.Book!=book || !rev.Keys.Overlaps(update.Keys)) continue;
                rev.Update(x);
                changed.Add(x);
            }
            return changed;
        }

        static void Reprice<T>(JObject c,IEnumerable<T> remaining,double size,Func<T,JObject> candidate,Action<T> changed)
        {
            var update=c.Annotation<Bid>();
            if(update?.Book==null) return;
            update.Book.Add(Scalar.Integer(c["state"]),Scalar.Text(c["type"]),size);
            foreach(var entry in remaining)
            {
                var x=candidate(entry);
                var rev=x.Annotation<Bid>();
                if(rev?.Book!=update.Book || !rev.Keys.Overlaps(update.Keys)) continue;
                rev.Update(x);
                changed(entry);
            }
        }

        static readonly HashSet<string> IndustrialGoods=new HashSet<string>(
            "clippers steamers silk sulphur coal iron copper rubber oil steel glass fertilizer tools explosives".Split(' '));

        // Same as allowed?.Any(a=>Scalar.Text(a)==type)==true, without a closure or LINQ enumerator.
        static bool AllowsType(JToken allowed,string type)
        {
            if(allowed==null) return false;
            foreach(var a in allowed) if(Scalar.Text(a)==type) return true;
            return false;
        }

        static double Priority(ForecastBook book,int s,double crew,Recipe r,double profit,double run,JObject report,NativeInvestmentAudit.Entry display)
        {
            var facts=book.Facts;
            double staff=0;
            foreach(var job in r.Staff)staff+=job.PerCapacity;
            double employees=1000*staff;
            double output=0,price=0,industry=0;
            bool relief=false,worsens=false;
            book.ResetFlows();
            foreach(var x in r.Outputs)if(!x.IsService)book.Flow(x.Index,run*book.Produced(s,r,x));
            foreach(var x in r.Inputs)if(!x.IsService)book.Flow(x.Index,-run*x.PerCapacity);
            foreach(var x in r.Running)if(!x.IsService)book.Flow(x.Index,-run*x.PerCapacity);
            var factPrice=facts.Price;
            int baseIndex=s*factPrice.Length;
            var active=book.Active;
            int activeCount=book.ActiveCount;
            for(int j=0;j<activeCount;j++)
            {
                int g=active[j],i=baseIndex+g;
                double q=book.Net[g];
                book.LocalQueue.TryGetValue(i,out double queued);
                if(book.Band.At(i)==1 && book.Wait.At(i)-queued>1e-9)
                {
                    relief|=q>1e-9; worsens|=q< -1e-9;
                }
                if(!(q>0)) continue;
                double b=book.Basis(s,g), value=q*(factPrice[g]??b)/.035;
                output+=.25*1.25*value;
                double ratio=b>0?book.Expected(i)*book.Factor(g)/b:1;
                price+=value*(ratio>1.25?.25:ratio<.75?-.5:0);
                double mult=facts.IndustryWeight[g];
                if(mult==0 || !(book.Industry[g]+book.Qb[g]>1e-9)) continue;
                double deficit=book.Use[g]+book.Qb[g]-(book.Sell[g]-book.Imp[g]+book.Qs[g]);
                if(deficit>= -1e-9) industry+=value*mult*(deficit>1e-9?.5:.25);
            }
            double earnings=7500*profit/(52*.035*Math.Max(1,employees));
            double shortage=(relief?5:1)*(worsens?.01:1), divisor=1+.001*crew;
            double score=Math.Max(0,1000+earnings+output+price+industry)*shortage/divisor;
            if(display!=null)
            {
                display.Ranked=true;display.Earnings=earnings;display.Output=output;display.Price=price;
                display.Industry=industry;display.Shortage=shortage;display.Divisor=divisor;
            }
            if(report!=null) report["priority"]=new JObject { ["score"]=score,["earnings"]=earnings,["output"]=output,["price"]=price,
                ["industry"]=industry,["shortage"]=shortage,["divisor"]=divisor };
            return score;
        }

        public static JArray Candidates(NativeWorld w,JArray reasons,JObject scratch,int n,int host,
            bool privateRank=false,JObject only=null,string reportType=null)
        {
            var t=NativeData.Tables(w.Data);
            if(!t.Has("buildings")) return new JArray();
            bool scoped=w.State.Annotation<BuildingIndex>()==null;
            if(scoped) w.State.AddAnnotation(new BuildingIndex(w));
            try
            {
                var bids=ScanCandidates(w,reasons,scratch,n,host,privateRank,only,reportType,true);
                var result=new JArray();
                for(int i=0;i<bids.Count;i++) result.Add(bids[i].Report);
                return result;
            }
            finally { if(scoped) w.State.RemoveAnnotations<BuildingIndex>(); }
        }

        internal static List<Bid> WorksBids(NativeWorld w,JArray reasons,JObject scratch,int nation,bool reprice=false)
        {
            if(!NativeData.Tables(w.Data).Has("buildings"))return new List<Bid>();
            bool scoped=w.State.Annotation<BuildingIndex>()==null;
            if(scoped)w.State.AddAnnotation(new BuildingIndex(w));
            try
            {
                bool audit=scratch?.Annotation<NativeInvestmentAudit>()!=null;
                return ScanCandidates(w,reasons,scratch,nation,nation,false,null,null,audit,!reprice);
            }
            finally { if(scoped)w.State.RemoveAnnotations<BuildingIndex>(); }
        }

        static List<Bid> QueuedBids(NativeWorld w,JArray reasons,JObject scratch,int n,JObject q)
        {
            if(!NativeData.Tables(w.Data).Has("buildings"))return new List<Bid>();
            bool scoped=w.State.Annotation<BuildingIndex>()==null;
            if(scoped)w.State.AddAnnotation(new BuildingIndex(w));
            try
            {
                bool audit=scratch?.Annotation<NativeInvestmentAudit>()!=null;
                return ScanCandidates(w,reasons,scratch,n,n,false,q,null,audit,true);
            }
            finally { if(scoped)w.State.RemoveAnnotations<BuildingIndex>(); }
        }

        static string PlacementHold(Bid bid)
        {
            var project=bid.Project;
            if(!(bid.Return>bid.Hurdle))return "below_hurdle";
            if(project.Room<(project.Whole?1:.5))return "limit";
            if(project.Local && !(project.Own/(project.Cost*(1+bid.Hurdle*project.Time))>=bid.Hurdle))return "state_return";
            if(project.Moth)return "mothballed";
            if(project.Employment<.8 && !project.Hired)return "low_employment";
            return null;
        }

        internal static bool Eligible(Bid bid)
        {
            if(PlacementHold(bid)!=null)return false;
            double min=bid.Project.Whole?1:.5;
            var staff=bid.Staff;
            return !(staff.Profession>=0 && staff.PerCap>0 && Math.Max(0,staff.Free)/staff.PerCap<min);
        }

        // Repricing uses a shared host context and the original candidate
        // inputs. The funding quote can replace Bid.Hurdle after scoring.
        static JObject Score(Bid bid,JObject target,ForecastBook book,bool withOwn=true,bool lines=false,bool detailOnly=false)
        {
            var inputs=bid.Inputs;
            var w=inputs.World;var demand=inputs.Demand;var priceScan=inputs.Prices;
            int ng=inputs.Goods,s=bid.State,j=bid.TypeIndex,main=bid.Main;
            bool hasLocal=inputs.HasLocal,sellOrders=inputs.SellOrders,privateRank=inputs.PrivateRank;
            bool test=!bid.Project.Whole,fresh=bid.Fresh,ringed=bid.Ringed;
            var current=bid.Current;var type=bid.Type;var r=bid.Recipe;
            double crew=bid.CrewWeeks,cost=bid.Project.Cost,duration=bid.Project.Time,signal=bid.Signal;
            double conf=inputs.Confidence,need=inputs.Need;
            double Return(double exp)=>exp/(cost*(1+need*duration));
            int Key(Recipe.Flow a)=>a.Index+(a.IsService?ng:0);
            double scale=book?.Marginal(s,type)??1,sold=1;
            if(book==null && current!=null)
            {
                double levels=Scalar.OptionalReal(current["levels"])??0;
                double before=levels*Scale(w,current,levels);
                scale=(levels+1)*Scale(w,current,levels+1)-before;
            }
            // Most projects have only one additional output order.
            int firstKey=-1;
            double firstExtra=0;
            Dictionary<int,double> extra=null;
            bool remaining=hasLocal;
            if(!test && sellOrders)
            {
                double? st=bid.National?demand.SellThrough(j):null;
                foreach(var a in r.Outputs)
                {
                    int k=Key(a);
                    if(bid.National && !a.IsService && demand.Remaining(s,k) is double left)
                    {
                        remaining=true;
                        double q=scale*(book?.Produced(s,r,a) ?? Output(w,s,r,a));
                        if(k==main) sold=q>0?Math.Min(st??1,left/q):0;
                        continue;
                    }
                    if(st.HasValue) { if(k==main) sold=st.Value; continue; }
                    var orders=demand.NewOrders(s,r,a,book,withOwn,scale);
                    if(k==main) sold=orders.st;
                    if(orders.add>0)
                    {
                        if(firstKey<0 || firstKey==k){firstKey=k;firstExtra=orders.add;}
                        else (extra??=new Dictionary<int,double>())[k]=orders.add;
                    }
                }
            }
            double run=Math.Min(1,Math.Max(0,sold));
            double PriceOf(Recipe.Flow a,bool best=false,bool own=true)
            {
                double price=best && !a.IsService && priceScan!=null ? priceScan.Price(s,a.Index) :
                    book?.LocalPrice(s,a) ?? ItemPrice(w,s,a);
                int key=Key(a);
                double add=0;
                if(key==firstKey)add=firstExtra;
                else extra?.TryGetValue(key,out add);
                return book?.Quote(r,s,key,own && withOwn,run*scale,add,price)??price;
            }
            double impact=0;
            if(book!=null && withOwn && run>0 && remaining && book.Levels(s,type)>0)
            {
                double levels=book.Levels(s,type);
                var b=current;
                double active=Math.Max(0,levels-(Scalar.OptionalReal(b?["levels"])??Scalar.OptionalReal(b?["capacity"])??0));
                if(b!=null) active+=Open(b)*(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??1)*(BuildingMetrics.Read(b,BuildingMetrics.Field.InputFactor)??1);
                double units=active*book.Mult(s,type,levels);
                double Delta(Recipe.Flow a)=>PriceOf(a)-PriceOf(a,false,false);
                foreach(var a in r.Outputs) impact+=units*(book?.Produced(s,r,a) ?? Output(w,s,r,a))*Delta(a);
                foreach(var a in r.Inputs) impact-=units*a.PerCapacity*Delta(a);
                foreach(var a in r.Running) impact-=units*a.PerCapacity*Delta(a);
            }
            double Revenue(bool best)
            {
                double sum=0;
                foreach(var a in r.Outputs) sum+=scale*(book?.Produced(s,r,a) ?? Output(w,s,r,a))*PriceOf(a,best);
                return sum;
            }
            // Both valuations buy the same inputs and labour. Quote
            // them once, subtracting in the original order for each.
            bool useBest=!(ringed && bid.Existing);
            double localRevenue=fresh?0:Revenue(false);
            double bestRevenue=useBest?Revenue(true):0;
            double local=localRevenue,best=bestRevenue;
            void Charge(double cost)
            {
                if(!fresh)local-=cost;
                if(useBest)best-=cost;
            }
            if(!fresh || useBest)
            {
                foreach(var a in r.Inputs)Charge(scale*a.PerCapacity*PriceOf(a));
                foreach(var a in r.Running)Charge(scale*a.PerCapacity*PriceOf(a));
                foreach(var job in r.Staff)Charge(job.PerCapacity*(book?.Pay(s,job.Profession) ?? Wage(w,s,job.Profession)));
            }
            double start=.7*52*(run*best+impact)*conf, here=52*(run*local+impact)*conf;
            double exp=ringed?here:start, own=bid.Existing?here:start;
            double rev=detailOnly || target!=null ? run*(fresh?(useBest?bestRevenue:Revenue(true)):localRevenue) : 0, bal=run*(fresh?best:local);
            if(!detailOnly)
            {
                bid.Project.Exp=exp; bid.Project.Own=own; bid.Return=Return(exp);
                if(target!=null)
                {
                    target["perUnit"]=new JObject { ["exp"]=exp,["cost"]=cost,["ret"]=bid.Return,["raw"]=exp/cost,
                        ["rev"]=rev,["bal"]=bal,["signal"]=signal,["T"]=duration,["coming"]=0,
                        ["trend"]=bid.Trend,["hurdle"]=need };
                    target["place"]["own"]=new JObject { ["exp"]=own,["ret"]=Return(own),["ring"]=bid.Existing };
                }
                if(privateRank && book!=null) bid.Priority=Priority(book,s,crew,r,exp,scale*run,target,bid.Display);
                return null;
            }
            var detail=new JObject { ["exp"]=exp, ["ownExp"]=own, ["rev"]=rev, ["bal"]=bal,
                ["impact"]=remaining?(double?)impact:null, ["run"]=run, ["kE"]=scale };
            if(!lines) return detail;
            JObject Line(Recipe.Flow a,bool produced)
            {
                double qty=scale*run*(produced?(book?.Produced(s,r,a) ?? Output(w,s,r,a)):a.PerCapacity);
                return new JObject { ["item"]=new JObject { ["kind"]=a.IsService?"service":"good", ["idx"]=a.Index }, ["qty"]=qty,
                    ["value"]=qty*PriceOf(a,produced && fresh) };
            }
            var outs=new JArray();var ins=new JArray();var staff=new JArray();
            foreach(var a in r.Outputs)outs.Add(Line(a,true));
            foreach(var a in r.Inputs)ins.Add(Line(a,false));
            foreach(var a in r.Running)ins.Add(Line(a,false));
            foreach(var job in r.Staff)staff.Add(new JObject { ["prof"]=job.Profession, ["n"]=run*job.PerCapacity,
                ["wage"]=run*job.PerCapacity*Wage(w,s,job.Profession) });
            detail["out"]=outs; detail["in"]=ins; detail["staff"]=staff;
            return detail;
        }

        static List<Bid> ScanCandidates(NativeWorld w,JArray reasons,JObject scratch,int n,int host,
            bool privateRank,JObject only,string reportType,bool report,bool worksOnly=false,double? ownerRate=null,BidRows rows=null)
        {
            var t=NativeData.Tables(w.Data);
            var buildingTable=t["buildings"];
            var stateTable=t["states"];
            var x=w.State; var inv=x["invest"];
            var recipes=CostRecipes(w);
            int ng=t["goods"].Count,ns=stateTable.Count,nt=buildingTable.Count,ni=ng+recipes.ServiceCount;
            double conf=.7+.6*Math.Min(100,Math.Max(0,Col(w,x["banks"]?["conf"])?[n]??60))/100;
            double need=ownerRate??Cheapest(w,n);
            // Keep national scratch data dense. Historical profit still uses global state ids.
            var buildingsIndex=x.Annotation<BuildingIndex>();
            var plan=buildingsIndex?.AllOwners==true ? buildingsIndex : null;
            HostCells cells;
            if(plan==null) cells=new HostCells(w,host,ns,nt);
            else if(!(plan.HostRows??=new Dictionary<int,HostCells>()).TryGetValue(host,out cells))
                plan.HostRows.Add(host,cells=new HostCells(w,host,ns,nt));
            bool hasLegs=x["legs"] is JObject;
            PriceScan priceScan=null;
            if(hasLegs)
                priceScan=buildingsIndex?.Planning==true ? (buildingsIndex.Prices??=new PriceScan(w)) : new PriceScan(w);
            var revisionKeys=plan==null ? new Dictionary<Recipe,Dependencies>() : plan.RecipeKeys??=new Dictionary<Recipe,Dependencies>();
            Dependencies Keys(Recipe recipe)
            {
                if(revisionKeys.TryGetValue(recipe,out var keys)) return keys;
                keys=new Dependencies();
                void Add(Recipe.Flow[] flows)
                {
                    foreach(var a in flows) keys.Add(a.IsService ? ng+a.Index : a.Index);
                }
                Add(recipe.Outputs); Add(recipe.Inputs); Add(recipe.Running);
                return revisionKeys[recipe]=keys;
            }
            var offsets=cells.Offset;
            var placement=new NativeConstruction.Placement(w,cells.States,offsets);
            var scan=rows??new BidRows();
            scan.StartHost(cells.Count,nt);
            var cap=scan.Capacity; var all=scan.Total; var moth=scan.Moth;
            var live=scan.Live;
            var buildings=(JArray)x["buildings"];
            foreach(int id in HostIndices(w,host))
            {
                var b=(JObject)buildings[id];
                int s=BuildingMetrics.StateOf(b),j=buildingTable.IndexOf(BuildingMetrics.KindOf(b));
                if(j<0 || Yes(b["closed"])) continue;
                int i=offsets[s]+j;
                bool plot=BuildingMetrics.Plot(b);
                double open=Open(b), capacity=Scalar.Real(b["capacity"]);
                if(!plot && Scalar.OptionalInteger(b["into"])==null && live[i]==0) live[i]=id+1;
                cap[i]+=open; all[i]+=capacity;
                if(!plot && !Yes(b["hold"])) moth[i]+=Math.Max(0,capacity-open);
            }
            var natCap=scan.National; var ring=plan==null ? new double[nt*36] : plan.ProfitScratch??=new double[nt*36];
            if(plan!=null) Array.Clear(ring,0,ring.Length);
            var profit=Col(w,inv["profitRing"]);
            foreach(int s in cells.States)
            {
                int off=offsets[s],profitBase=s*nt;
                for(int j=0;j<nt;j++)
                {
                    int i=off+j;
                    double k=cap[i];
                    if(!(k>0)) continue;
                    natCap[j]+=k;
                    int ro=j*36,po=(profitBase+j)*36;
                    for(int p=0;p<36;p++) ring[ro+p]+=k*profit[po+p];
                }
            }
            var trend=scan.Trend;
            for(int j=0;j<nt;j++) if(natCap[j]>0)
            {
                double old=0,recent=0,nc=natCap[j];
                int ro=j*36;
                for(int p=0;p<36;p++)
                {
                    double v=ring[ro+p]/nc;
                    if(p>=24) recent+=v; else old+=v;
                }
                trend[j]=recent/12-old/24;
            }
            var fc=x["markets"]?["pe"] is JObject && x["flows"]?["made"] is JObject ?
                new ForecastBook(w,host,recipes,scratch?["pending"] as JArray):null;
            var demand=new CandidateDemand(w,host,recipes,fc,scratch,cells,priceScan,rows?.Demand?.Take());
            // Laws, technology and bloc principles stay fixed for one host scan.
            // River access is the only state-dependent gate. Margins remain local.
            OpeningPrices allowed;
            if(buildingsIndex?.Planning==true)
            {
                var byHost=buildingsIndex.OpeningByHost??=new Dictionary<int,OpeningPrices>();
                if(!byHost.TryGetValue(host,out allowed))
                    byHost.Add(host,allowed=new OpeningPrices(w,recipes,nt,host));
            }
            else allowed=new OpeningPrices(w,recipes,nt,host);
            bool sellOrders=x["markets"]?["sellOrd"] is JObject;
            bool hasLocal=fc!=null && sellOrders && x["markets"]["localWanted"] is JObject;
            var population=Col(w,x["households"]?["pop"]);
            var output=new List<Bid>();
            var inputs=new ScoreInputs { World=w,Demand=demand,Prices=priceScan,Goods=ng,
                SellOrders=sellOrders,HasLocal=hasLocal,PrivateRank=privateRank,Need=need,Confidence=conf };
            double[] railCapacity=null;
            var audit=scratch?.Annotation<NativeInvestmentAudit>();
            var fillLast=Col(w,inv["fillLast"]);
            var buyLast=Col(w,inv["buyLast"]);
            var makeLast=Col(w,inv["makeLast"]);
            // Technology is checked against the investor, even on foreign
            // projects. Cache those gates independently of the host prices.
            var ownerGates=buildingsIndex?.AllOwners==true
                ? buildingsIndex.OwnerGates??=new Dictionary<int,(string Id,bool Test,bool Restricted,string Denied)[]>()
                : null;
            var openings=ownerGates==null?null:buildingsIndex.OpeningRecipes??=new Recipe[ns*nt];
            (string Id,bool Test,bool Restricted,string Denied)[] gates;
            if(ownerGates==null || !ownerGates.TryGetValue(n,out gates))
            {
                gates=new (string Id,bool Test,bool Restricted,string Denied)[nt];
                for(int j=0;j<nt;j++)
                {
                    var row=buildingTable[j];
                    string id=Scalar.Text(row["id"]),denied=null;
                    bool test=row["output"]?.Type==JTokenType.String;
                    if(Yes(row["public"]) || id=="construction") denied="government_only";
                    else if(test)
                    {
                        if(Scalar.OptionalInteger(row["fromYear"])>(Scalar.OptionalInteger(x["startYear"])??1836)+Scalar.Integer(x["week"])/52) denied="year";
                    }
                    else if(!(row["build"] is JObject)) denied="not_buildable";
                    else if(row["unlockTechs"] is JArray unlock)
                        foreach(string tech in unlock) if(!Knows(w,n,tech)) { denied="locked:"+tech; break; }
                    gates[j]=(id,test,test && Yes(row["restricted"]),denied);
                }
                if(ownerGates!=null)ownerGates.Add(n,gates);
            }
            // Keep the full table for exclusion reports. Other hosts need
            // only eligible types, in table order, for each of their states.
            var types=scan.Types;
            int typeCount=0;
            string requested=only==null?null:Scalar.Text(only["type"]);
            for(int j=0;j<nt;j++)
            {
                var gate=gates[j];
                if(audit==null && gate.Denied!=null)continue;
                if(reportType!=null && reportType!=gate.Id)continue;
                if(only!=null && requested!=gate.Id)continue;
                types[typeCount++]=j;
            }
            // Prices, bloc discounts and project bills stay fixed while
            // scoring this host. Only construction inputs depend on the state.
            var prices=Col(w,inv["avgPrice"])??Col(w,x["markets"]["pe"]);
            var principles=Bloc(w,host)?["principles"] as JObject;
            var bills=plan==null ? new ProjectBill[nt] : plan.Bills??=new ProjectBill[nt];
            var discounts=scan.Discount;
            for(int k=0;k<typeCount;k++)
            {
                int typeId=types[k];
                if(gates[typeId].Denied!=null)continue;
                if(bills[typeId].Goods==null)bills[typeId]=new ProjectBill(t,buildingTable[typeId]);
                discounts[typeId]=CostFactor(gates[typeId].Id,principles);
            }
            int rate=ProjectRateForNation(w,host);
            // Read lazily, at the same point as before: the first state reached.
            bool onlyStateRead=false;
            int onlyState=0;
            foreach(int state in cells.States)
            {
                int s=state;
                if(only!=null)
                {
                    if(!onlyStateRead){onlyState=Scalar.Integer(only["state"]);onlyStateRead=true;}
                    if(onlyState!=s) continue;
                }
                int off=offsets[s];
                (int g,double q)[] points=null;
                double cpCost=0;
                double pointFill=1;
                bool pointShortage=false;
                double pop=population?[s]??Scalar.OptionalReal(stateTable[s]["pop"])??0;
                // The state's allowed list, read once for restricted rows.
                bool allowedRead=false;
                JToken allowedList=null;
                int fillBase=s*ng,tradeBase=s*ni;
                for(int index=0;index<typeCount;index++)
                {
                    int j=types[index],i=off+j;
                    var (type,test,restricted,denied)=gates[j];
                    if(denied==null && restricted)
                    {
                        if(!allowedRead){allowedList=stateTable[s]["allowed"];allowedRead=true;}
                        if(!AllowsType(allowedList,type)) denied="restricted";
                    }
                    if(denied!=null) { audit?.Inspect(s,type,null,null,denied); continue; }
                    // live holds the first eligible building in the same order as LevelRecipe.
                    var current=live[i]==0 ? null : (JObject)buildings[live[i]-1];
                    // A reopened building can change live capacity. Memoize only
                    // unbuilt methods, whose inputs are fixed for PlanOwners.
                    var r=current==null && openings!=null
                        ? (openings[s*nt+j]??=RecipeForLevel(w,recipes,s,type,null,allowed,j))
                        : RecipeForLevel(w,recipes,s,type,current,allowed,j);
                    var o=r!=null && r.Outputs.Length>0?r.Outputs[0]:null;
                    if(o==null) { audit?.Inspect(s,type,r,null,"no_output"); continue; }
                    if(points==null)
                    {
                        points=PointQty(w,s).ToArray();
                        cpCost=CpCost(w,s,points);
                        foreach(var point in points)
                        {
                            double f=fillLast[fillBase+point.g];
                            pointFill=Math.Min(pointFill,f);
                            if(f<.99)pointShortage=true;
                        }
                    }
                    ref readonly var bill=ref bills[j];
                    double cost=bill.Cost(cpCost,prices,fillBase,1,discounts[j]);
                    if(!(cost>0)) { audit?.Inspect(s,type,r,null,"no_build_cost"); continue; }
                    double fill=1,signal=0;
                    foreach(var mt in bill.Goods)
                    {
                        double f=fillLast[fillBase+mt.g];
                        fill=Math.Min(fill,f);
                        if(f<.99)signal=1;
                    }
                    double crew=bill.CrewWeeks;
                    double duration=bill.Years(rate,Math.Min(fill,pointFill));
                    if(type=="railway" && hasLegs &&
                        RailCandidates(w,t,recipes,s,buildingTable[j],r,conf,need,cost,signal,duration,output,privateRank?fc:null,report,audit?.Deferred==true,ref railCapacity)) continue;
                    // Regular projects also depend on the inputs of the local
                    // construction sector. Rail lines use their own bill above.
                    if(pointShortage) signal=1;
                    bool fresh=all[i]<=0 && !(demand.Live(s,j)>0);
                    bool ringed=natCap[j]>0 && !fresh;
                    var forecast=test?null:fc;
                    int main=o.Index+(o.IsService?ng:0);
                    double buys=buyLast?[tradeBase+main]??0,makes=makeLast?[tradeBase+main]??0;
                    double q1=report?Output(w,s,r,o):0;
                    var staff=demand.Staff(s,r);
                    var employment=demand.Employ(s,j);
                    double capHere=cap[i];
                    // A detailed report exposes its bid to subsequent UI requests.
                    var bid=report || rows==null ? new Bid() : rows.Take();
                    bid.ScanOrder=output.Count;
                    bid.Inputs=inputs;bid.Recipe=r;bid.Current=current;
                    bid.TypeIndex=j;bid.Main=main;bid.CrewWeeks=crew;
                    bid.National=natCap[j]>0;bid.Existing=capHere>0;bid.Ringed=ringed;
                    bid.Display=audit?.Deferred==true?new NativeInvestmentAudit.Entry():null;
                    bid.State=s;bid.Type=type;bid.Signal=signal;bid.Host=host==n?null:host;
                    bid.Staff=staff;bid.Fresh=fresh;bid.Buys=buys;bid.Makes=makes;
                    bid.Trend=ringed?trend[j]:0;bid.Hurdle=need;
                    bid.Project=new PrivateQuotes.Project {
                        Cost=cost,Time=duration,Whole=!test,Local=capHere>0 || fresh,
                        Scale=capHere>0?capHere:Math.Max(5,.03*pop),
                        Room=NativeConstruction.LimitRoom(w,s,type,placement),Moth=moth[i]>0,
                        Employment=employment?.Share??1,Hired=employment?.Hired??false
                    };
                    if(report)
                    {
                        var jobs=new JObject { ["prof"]=staff.Profession,["perCap"]=staff.PerCap,["free"]=staff.Free };
                        if(staff.Profession>=0) jobs["pool"]=staff.Pool;
                        else jobs["perCap"]=0;
                        var place=new JObject {
                            ["newLine"]=fresh,["imports"]=buys>makes,["buys"]=buys,["makes"]=makes,
                            ["gapUnits"]=q1>0?Math.Max(0,buys-makes)/(q1*52/12):double.PositiveInfinity,
                            ["moth"]=bid.Project.Moth,["room"]=bid.Project.Room,["staff"]=jobs,
                            ["employ"]=employment.HasValue?new JObject { ["share"]=employment.Value.Share,["hired"]=employment.Value.Hired }:null
                        };
                        bid.Report=new JObject {["state"]=s,["type"]=type,["whole"]=!test,
                            ["scale"]=bid.Project.Scale,["place"]=place};
                        if(host!=n) bid.Report["host"]=host;
                    }
                    Score(bid,bid.Report,forecast);
                    audit?.Inspect(s,type,r,bid.Report,null,bid.Display);
                    if(worksOnly && !report){output.Add(bid);continue;}
                    bid.Book=forecast;
                    bid.Keys=Keys(r);
                    bid.Report?.AddAnnotation(bid);
                    output.Add(bid);
                }
            }
            // Preserve scan order on equal returns. Random variations are drawn in this order.
            output.Sort((a,b)=>{
                int rank=b.Return.CompareTo(a.Return);
                return rank==0 ? a.ScanOrder.CompareTo(b.ScanOrder) : rank;
            });
            return output;
        }
    }
}
```