# NativeInvestment.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeInvestment.cs`
- JavaScript reference: `core/stages/investment.js`
- Model: claude-opus-5-5 (high effort); 9059 tokens in, 16552 out, about $0.37
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

1. **Changes**

1. **Algorithmic complexity and caching: foreign-investment rank checks** (estimated 10–50× on that block for N≈100, more for larger N; unmeasured). For each owner whose bloc allows foreign investment, the old loop called `Rank(w,n)` and `Rank(w,h)` for every `h`. Each call scanned every nation through JToken lookups (`playable`, `id`, two column lookups), built an array through LINQ, and took Max and Average. That is O(N²) per owner and O(N³) per plan. The new `RankMemo` is built lazily once per owner:
   - It computes the active-nation prestige field, Max and Average once, using the same `Enumerable.Max` and `Enumerable.Average` on the same array, so results are bit-identical.
   - It memoizes each nation's rank, keeping the same short-circuit conditions.
   - It reads the `outputYear` and `par` columns once.
2. **Hash lookup instead of repeated scans: bloc membership** (estimated 5–20× on that block; unmeasured). `bloc["members"].Values<int>().Contains(h)` re-enumerated and converted JTokens for every `h`, which is O(N·M) plus an iterator allocation per call. It is now one lazily built `HashSet<int>` per owner.
3. **Allocations: per-owner dictionaries reused** (estimated 1.1–1.3× on the per-owner overhead, less GC churn; unmeasured). The dictionaries `types`, `states`, `limits`, `peasants`, `promised` and `queued` are now allocated once per plan and cleared for each owner. They are only used for lookups, never enumerated, so the results are identical.
4. **Hoisting invariant work: bank `room` column** (small, about N→1 column resolutions; unmeasured). `Col(w,x["banks"]?["room"])` was resolved inside the N-loop. It is now resolved once, and only when N>0, as before.
5. **Hoisting invariant work: `Tables(w.Data).Has("buildings")`** (small; unmeasured). This was re-evaluated on every `Options(host)` call and is now evaluated once per owner. Static data does not change during planning.

2. **Risks**

- **Rank memo (change 1):** it assumes `ScanCandidates` (run via `Options(h)` between rank checks) does not write any of these within one owner's foreign scan:
  - `diplo.rank`;
  - `nations.outputYear` or `nations.par`;
  - nation `playable` or `id` data.

  It is a read-only candidate scan, so values stay identical under that assumption. The memo is rebuilt for every owner.
- **Members set (change 2):** the whole members list is now enumerated on first use. If a member entry could not be converted to `int`, the exception could fire earlier than with the old short-circuiting `Contains`. Valid data behaves identically.
- **Possible existing mismatch (not changed):** the JS calls `startQueued(ctx,n)` for every nation when `fiscal.queue` is non-empty, after progress and before the month-end plan. The C# `Days` has no explicit equivalent. It may live inside `NativeConstruction.Run`. I left it as is because verifying it needs other files.

3. **Optimised file**

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeInvestment
    {
        public static void Prepare(NativeWorld w,JArray reasons,JObject scratch)
        {
            if(!Yes(w.State["fin"]) || new GameDate(Scalar.Integer(w.State["week"])).WeekOfMonth>=3) return;
            var t=NativeData.Tables(w.Data);
            if(!t.Has("methods")) return;
            foreach(var row in t.Rows("buildings")) Mixes(t,Scalar.Text(row["id"]));
        }

        public static void Run(NativeWorld w,JArray reasons,JObject scratch)
        {
            foreach(var _ in Days(w,reasons,scratch)) { }
        }
        public static IEnumerable<string> Days(NativeWorld w,JArray reasons,JObject scratch)
        {
            var x=w.State; var date=new GameDate(Scalar.Integer(x["week"]));
            if(Yes(x["fin"]))
            {
                RecordProfits(w,scratch);
                NotePoolIn(w);
                NativeConstruction.Run(w,reasons,scratch);
                if(date.MonthEnd) foreach(string label in Plan(w,reasons,scratch)) yield return label;
                if(Scalar.OptionalInteger(x["setup"]?["player"]) is int player && player>=0 && At(w,x["ai"]?["autoBuild"],player)!=0)
                    NativeWorks.FillGovernment(w,reasons,scratch,player);
                UpdatePipeline(w);
                if(date.MonthEnd && date.Month==11) CompactSites(w,scratch);
            }
            else if(date.MonthEnd) { yield return "early investment"; yield return "investment"; }
            NativeProgress.Run(w,reasons,scratch);
            NativeResearch.Weekly(w,reasons,scratch);
        }

        public static JObject QueuedCheck(NativeWorld w,JArray reasons,JObject scratch,int n,JObject q)
        {
            string type=Scalar.Text(q["type"]);
            if(Scalar.OptionalInteger(q["leg"])>=0 || type=="railway" || type=="construction" || Yes(q["freight"]))
                return new JObject { ["size"]=q["size"] };
            var bids=QueuedBids(w,reasons,scratch,n,q);
            int state=Scalar.Integer(q["state"]);
            foreach(var c in bids)
            {
                if(c.State!=state || c.Type!=type || c.Leg.HasValue)continue;
                var project=c.Project;
                double minimum=project.Whole?1:.5;
                string why=PlacementHold(c);
                if(why!=null)return new JObject { ["drop"]=why };
                double room=project.Room??double.PositiveInfinity;
                double size=project.Whole?1:project.Scale*.02*Math.Min(5,(c.Return-c.Hurdle)/.05);
                if(!project.Whole)size=project.Max.HasValue?Math.Min(size,project.Max.Value):Math.Min(room,Math.Max(.5,size));
                var staff=c.Staff;
                double free=staff.Profession>=0 && staff.PerCap>0?Math.Max(0,staff.Free)/staff.PerCap:double.PositiveInfinity;
                size=Math.Min(free,Math.Min(Scalar.Real(q["size"]),size));
                return size<minimum ? new JObject { ["drop"]="no_staff" } :
                    new JObject { ["size"]=project.Whole?1:size };
            }
            return new JObject { ["drop"]="not_buildable" };
        }
        static int Rank(NativeWorld w,int n)
        {
            var t=NativeData.Tables(w.Data); var x=w.State;
            bool Active(int i)=> Scalar.OptionalFlag(t["nations"][i]["playable"])!=false && Scalar.Text(t["nations"][i]["id"])!="unclaimed";
            if(!Active(n)) return 0;
            int rank=At(w,x["diplo"]?["rank"],n);
            if(rank>0) return rank;
            double Prestige(int i)=>3*((Col(w,x["nations"]["outputYear"])?[i]??0)*(Col(w,x["nations"]["par"])?[i]??1))/1e6;
            var field=Enumerable.Range(0,t["nations"].Count).Where(Active).Select(Prestige).ToArray();
            double top=field.Max(),avg=field.Average(),p=Prestige(n);
            bool Meets(double a,double b)=>(avg>0 && p>=a*avg) || (top>0 && p>=b*top);
            return Meets(5,.75)?7:Meets(2.5,.5)?6:Meets(.6,.15)?4:2;
        }

        // Memoized equivalent of Rank for one owner's foreign-investment scan.
        // Same formulas, same LINQ Max/Average on the same field array, same short-circuit order.
        sealed class RankMemo
        {
            readonly NativeWorld w;
            readonly Dictionary<int,int> known=new Dictionary<int,int>();
            bool fieldReady;
            double[] prestige;
            double top,avg;
            public RankMemo(NativeWorld world) { w=world; }

            public int Get(int n)
            {
                if(known.TryGetValue(n,out int r)) return r;
                r=Compute(n);
                known[n]=r;
                return r;
            }

            int Compute(int n)
            {
                var t=NativeData.Tables(w.Data); var x=w.State;
                bool Active(int i)=> Scalar.OptionalFlag(t["nations"][i]["playable"])!=false && Scalar.Text(t["nations"][i]["id"])!="unclaimed";
                if(!Active(n)) return 0;
                int rank=At(w,x["diplo"]?["rank"],n);
                if(rank>0) return rank;
                if(!fieldReady)
                {
                    int count=t["nations"].Count;
                    var output=Col(w,x["nations"]["outputYear"]);
                    var par=Col(w,x["nations"]["par"]);
                    prestige=new double[count];
                    var field=new List<double>(count);
                    for(int i=0;i<count;i++)
                    {
                        if(!Active(i)) continue;
                        double v=3*((output?[i]??0)*(par?[i]??1))/1e6;
                        prestige[i]=v;
                        field.Add(v);
                    }
                    var arr=field.ToArray();
                    top=arr.Max(); avg=arr.Average();
                    fieldReady=true;
                }
                double p=prestige[n];
                double a0=avg,t0=top;
                bool Meets(double a,double b)=>(a0>0 && p>=a*a0) || (t0>0 && p>=b*t0);
                return Meets(5,.75)?7:Meets(2.5,.5)?6:Meets(.6,.15)?4:2;
            }
        }

        struct Proposal
        {
            public Bid Candidate;
            public JObject Switch;
            public double Variation, Score, Return;
            public void Value()
            {
                Return=Candidate.Return;
                Score=(Candidate.Priority??Return)*Variation;
            }
        }
        // Repricing can change only some scores. Keep equal bids in their
        // previous order and skip runs that are still sorted after funding.
        static bool BeforeOrEqual(in Proposal a,in Proposal b)
        {
            int rank=a.Score.CompareTo(b.Score);
            return rank>0 || (rank==0 && a.Return.CompareTo(b.Return)>=0);
        }

        static void RankBids(Proposal[] bids,Proposal[] work,int start,int end)
        {
            if(end-start<2)return;
            int middle=start+((end-start)>>1);
            RankBids(bids,work,start,middle);
            RankBids(bids,work,middle,end);
            if(BeforeOrEqual(bids[middle-1],bids[middle]))return;
            int length=middle-start;
            Array.Copy(bids,start,work,0,length);
            int left=0,right=middle;
            for(int i=start;left<length;i++)
                bids[i]=right==end || BeforeOrEqual(work[left],bids[right]) ? work[left++] : bids[right++];
        }

        static JObject Factor(string key,JToken value)=>new JObject { ["factor"]=key, ["value"]=value };
        static JObject Reason(NativeWorld w,int n,Bid c,string act)=>new JObject
        {
            ["week"]=w.State["week"], ["kind"]="invest", ["actor"]=new JObject { ["type"]="owners", ["id"]=n },
            ["act"]=act, ["target"]=new JObject { ["type"]="building", ["id"]=c.Type },
            ["where"]=new JObject { ["state"]=c.State }
        };
        static void Hold(NativeWorld w,JArray reasons,int n,Bid c,string why)
        {
            var held=w.State["invest"]["held"];
            string key=c==null ? null : $"{c.State}|{c.Type}|{why}";
            if(Scalar.Text((held[n] as JObject)?["key"])==key) return;
            if(key==null) { held[n]=JValue.CreateNull(); return; }
            held[n]=new JObject { ["key"]=key, ["state"]=c.State, ["type"]=c.Type, ["why"]=why };
            var item=Reason(w,n,c,"hold");
            item["because"]=new JArray(Factor(why,1),Factor("expected_return",c.Return),Factor("hurdle",c.Hurdle));
            reasons.Add(item);
        }
        internal static IEnumerable<string> Plan(NativeWorld w,JArray reasons,JObject scratch)
        {
            bool scoped=w.State.Annotation<BuildingIndex>()==null;
            if(scoped) w.State.AddAnnotation(new BuildingIndex(w));
            var index=w.State.Annotation<BuildingIndex>();
            index.Planning=index.AllOwners=true;
            try { foreach(var day in PlanOwners(w,reasons,scratch)) yield return day; }
            finally
            {
                index.Supply=null;
                index.Prices=null;
                index.OpeningByHost=null;
                index.OwnerGates=null;
                index.OpeningRecipes=null;
                index.ScaleLimits=null;
                index.HostRows=null;
                index.Bills=null;
                index.ProfitScratch=null;
                index.ForeignEligibility=null;
                index.RecipeKeys=null;
                index.Planning=index.AllOwners=false;
                if(scoped) w.State.RemoveAnnotations<BuildingIndex>();
            }
        }

        static IEnumerable<string> PlanOwners(NativeWorld w,JArray reasons,JObject scratch)
        {
            var x=w.State; var inv=x["invest"]; int N=Scalar.Integer(x["dims"]["nNations"]);
            if(Col(w,inv["unfunded"])?.Length!=N)
            {
                inv["unfunded"]=w.AddColumn(new double[N]);
                inv["unfundedCost"]=w.AddColumn(new double[N]);
            }
            var unf=Col(w,inv["unfunded"]); var unfCost=Col(w,inv["unfundedCost"]);
            Array.Clear(unf,0,N); Array.Clear(unfCost,0,N);
            var room=new double[N];
            var roomCol=N>0 ? Col(w,x["banks"]?["room"]) : null;
            for(int n=0;n<N;n++) room[n]=Math.Max(0,roomCol?[n]??0);
            // Planning changes methods and starts sites. Ownership and location stay fixed.
            // Keep the original order and read mutable building data through the live rows.
            var buildings=(JArray)x["buildings"];
            // Ownership may change without any change to the number of buildings.
            var byOwner=new List<int>[N];
            var stateOwners=w.Column<int>(x["states"]["nation"]);
            for(int i=0;i<buildings.Count;i++)
            {
                var building=buildings[i];
                int owner=Scalar.OptionalInteger(building["ownerNation"])??stateOwners[Scalar.Integer(building["state"])];
                if((uint)owner<(uint)N)(byOwner[owner]??=new List<int>()).Add(i);
            }
            var eligible=new int[N][];
            var terms=new Terms[N];
            var bids=new BidRows { Demand=w.InvestmentBuffers };
            var queue=Array.Empty<Proposal>();
            var work=Array.Empty<Proposal>();
            int revision=0;
            // Per-owner lookup tables, cleared for each owner instead of reallocated.
            var types=new Dictionary<string,double>(); var states=new Dictionary<int,double>();
            var limits=new Dictionary<int,SiteCapacity>();
            var peasants=new Dictionary<int,double>();
            var promised=new Dictionary<(int,int),double>();
            var queued=new Dictionary<(int,string),double>();
            bool Allowed(int n)=>At(w,x["politics"]?["law"],n*21)!=3;
            if(N==0) { yield return "early investment"; yield return "investment"; }
            for(int n=0;n<N;n++)
            {
                bids.Clear();
                if(n==N/7) yield return "early investment";
                if(n==3*N/4) yield return "investment";
                revision++;
                bool priv=Allowed(n) && !Yes(inv["banPrivate"]), moth=HasMoth(w,n);
                var audit=NativeInvestmentAudit.Begin(w,scratch,n,"owners");
                if(!priv) audit?.Finish(Yes(inv["banPrivate"]) ? "private_disabled" : "private_banned");
                if(!priv && !moth) continue;
                // Reopening changes capacity, but leaves banking policy and lender rates unchanged.
                double hurdle=Cheapest(w,n);
                bool hasBuildings=NativeData.Tables(w.Data).Has("buildings");
                List<Bid> Options(int host) => !hasBuildings ? new List<Bid>() :
                    ScanCandidates(w,reasons,scratch,n,host,priv,null,null,audit!=null && !audit.Deferred,ownerRate:hurdle,rows:bids);
                var candidates=Options(n);
                if(moth) ReopenBids(w,reasons,scratch,n,candidates);
                if(!priv) continue;
                var bloc=Bloc(w,n);
                if(Scalar.OptionalInteger((bloc?["principles"] as JObject)?["foreign_investment"])>=3)
                {
                    HashSet<int> members=null;
                    var ranks=new RankMemo(w);
                    for(int h=0;h<N;h++)
                        if(n!=h && (members??=new HashSet<int>(bloc["members"].Values<int>())).Contains(h)
                            && ranks.Get(n)>ranks.Get(h) && Allowed(h))
                            { audit?.Scan(h); candidates.AddRange(Options(h)); }
                }
                if(x["fiscal"]?["queue"] is JArray orders && orders.Count!=0)
                {
                    queued.Clear();
                    foreach(var q in orders)
                    {
                        if(Scalar.OptionalInteger(q["leg"])>=0)continue;
                        var key=(Scalar.Integer(q["state"]),QueueSlot(Scalar.Text(q["type"])));
                        queued.TryGetValue(key,out double previous);
                        queued[key]=previous+Scalar.Real(q["size"]);
                    }
                    foreach(var c in candidates)
                    {
                        if(c.Leg.HasValue || !c.Project.Room.HasValue) continue;
                        if(queued.TryGetValue((c.State,QueueSlot(c.Type)),out double held) && held>0)
                            c.Project.Room=Math.Max(0,c.Project.Room.Value-held);
                    }
                }
                double budget=Budget(w,n), conf=Col(w,x["banks"]?["conf"])?[n]??60;
                var switches=SwitchCandidates(w,reasons,scratch,n,hurdle,byOwner[n]??(IEnumerable<int>)Array.Empty<int>(),HostBuildings(w,n));
                var rng=w.Random["private-investment"];
                types.Clear(); states.Clear();
                double Draw<T>(Dictionary<T,double> map,T key,double width)
                {
                    if(!map.TryGetValue(key,out double v)) map[key]=v=rng.Range(1-width,1+width);
                    return v;
                }
                int required=candidates.Count+switches.Count;
                if(queue.Length<required)
                {
                    queue=new Proposal[Math.Max(required,queue.Length*2)];
                    work=new Proposal[queue.Length/2];
                }
                int tail=0;
                foreach(var c in candidates)
                {
                    var p=new Proposal { Candidate=c, Variation=c.Priority.HasValue ?
                        Draw(types,c.Type,.20)*Draw(states,c.State,.0075) : 1 };
                    p.Value(); queue[tail++]=p;
                }
                foreach(JObject change in switches) queue[tail++]=new Proposal { Switch=change, Score=double.PositiveInfinity, Return=Scalar.Real(change["ret"]) };
                int head=0;
                RankBids(queue,work,0,tail);
                limits.Clear();
                peasants.Clear();
                promised.Clear();
                Bid blocked=null; string problem=null;
                while(head<tail)
                {
                    var it=queue[head++];
                    if(it.Switch!=null) { string outcome=FundSwitch(w,reasons,scratch,n,it.Switch,conf); revision++; audit?.Switch(it.Switch,outcome); continue; }
                    var c=it.Candidate;
                    int s=c.State,prof=c.Staff.Profession,host=c.Host??n;
                    if(c.Report?["priority"] is JObject priority) { priority["variation"]=it.Variation; priority["score"]=it.Score; }
                    promised.TryGetValue((s,prof),out double used);
                    peasants.TryGetValue(s,out double taken);
                    double pool=c.Staff.Pool,reserved=used+(pool!=0?taken:0);
                    var project=c.Project;
                    project.Free=prof>=0 && c.Staff.PerCap>0 ?
                        Math.Max(0,c.Staff.Free-reserved)/c.Staff.PerCap : double.PositiveInfinity;
                    var quote=PrivateQuote(w,n,host,project,budget,room,eligible,terms,revision);
                    c.Return=quote.Return; c.Hurdle=quote.Hurdle;
                    if(audit!=null && !audit.Deferred) Funding(c.Report,quote);
                    if(!limits.TryGetValue(host,out var lim)) limits[host]=lim=CapacityFor(w,host);
                    bool counts=!c.Leg.HasValue && c.Type!="railway";
                    bool full=counts && !(lim.Open<lim.Limit);
                    string why=quote.Why;
                    double planned=quote.Planned, k=quote.K;
                    if(why!=null || full)
                    {
                        if(full && (why==null || why=="owners_cash")) why="site_limit";
                        audit?.Record(c,quote,it.Variation,it.Score,why);
                        if(why=="owners_cash") { unf[n]++; unfCost[n]+=planned*project.Cost/k; }
                        if(why=="below_hurdle") why=project.Exp/project.Cost>c.Hurdle ? "shortage" : null;
                        if(blocked==null && why!=null) { blocked=c; problem=why; }
                        continue;
                    }
                    double size=quote.Size,equity=quote.Equity;
                    budget-=equity/k;
                    if(prof>=0)
                    {
                        double total=used+size*c.Staff.PerCap,local=Math.Min(total,c.Staff.Free-pool);
                        promised[(s,prof)]=local;
                        if(total>local) peasants[s]=taken+(total-local);
                    }
                    var lender=quote.Lender;
                    if(lender.HasValue) room[lender.Value.Bank]-=lender.Value.Amount;
                    var spec=new JObject { ["state"]=s, ["type"]=c.Type, ["owner"]=n, ["size"]=size, ["cost"]=quote.Cost,
                        ["equity"]=equity, ["loan"]=quote.Debt, ["bank"]=lender?.Bank??-1,
                        ["rate"]=lender?.Rate??0, ["priority"]=false };
                    if(c.Leg.HasValue) { spec["leg"]=c.Leg.Value; spec["end"]=c.End.Value; }
                    int site=NativeConstruction.StartSite(w,reasons,scratch,spec);
                    revision++;
                    var because=new JArray(Factor("expected_return",c.Return),Factor("hurdle",c.Hurdle),
                        Factor("investment_priority",it.Score),Factor("profit_trend",c.Leg.HasValue ? (JToken)0 : c.Trend),
                        Factor("open_sites",lim.Open),Factor("site_limit",lim.Limit));
                    if(c.Host.HasValue)
                    {
                        var h=NativeData.Tables(w.Data)["nations"][host];
                        because.Add(Factor("foreign_investment_in",h["name"]??h["id"]));
                    }
                    because.Add(Factor("build_years",project.Time)); because.Add(Factor("conf",conf));
                    if(prof>=0) because.Add(Factor("free_workers",c.Staff.Free));
                    if(c.Fresh) because.Add(Factor("imports",c.Buys-c.Makes));
                    var item=Reason(w,n,c,"build"); item["amount"]=size; item["because"]=because; item["site"]=site;
                    reasons.Add(item);
                    audit?.Record(c,quote,it.Variation,it.Score,"highest_priority",true);
                    if(counts) lim.Open++;
                    bool changed=false;
                    if(c.Book!=null)
                    {
                        c.Book.Add(s,c.Type,size);
                        for(int i=head;i<tail;i++)
                        {
                            var p=queue[i]; var next=p.Candidate;
                            if(next?.Book!=c.Book || !next.Keys.Overlaps(c.Keys)) continue;
                            next.Update(next.Report);
                            if(next.Display!=null)
                            {
                                var entry=next.Display;
                                if(entry.Goods?.Length>0 && !entry.Prior.HasValue && p.Return!=next.Return)entry.Prior=p.Return;
                            }
                            else audit?.Changed(next.Report,p.Return);
                            double oldScore=p.Score,oldReturn=p.Return;
                            p.Value();
                            queue[i]=p;
                            changed|=p.Score!=oldScore || p.Return!=oldReturn;
                        }
                    }
                    if(changed) RankBids(queue,work,head,tail);
                    if(size<planned)
                    {
                        item=Reason(w,n,c,"shrink"); item["amount"]=size; item["because"]=new JArray(Factor("owners_cash",equity));
                        reasons.Add(item);
                    }
                }
                // Merge sort copies only the left half. Drop bid references before the next investor.
                Array.Clear(queue,0,tail);
                Array.Clear(work,0,tail/2);
                // Drop references held by reused per-owner tables.
                limits.Clear();
                audit?.Finish();
                Hold(w,reasons,n,blocked,problem);
            }
        }
    }
}
```