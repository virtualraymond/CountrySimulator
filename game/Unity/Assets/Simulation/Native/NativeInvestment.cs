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

        struct Proposal
        {
            public Bid Candidate;
            public SwitchChoice Switch;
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
            // Short runs are often already ordered after repricing. Insert
            // only across strictly worse neighbours to retain the tie order.
            if(end-start<=8)
            {
                for(int i=start+1;i<end;i++)
                {
                    var value=bids[i];
                    int j=i;
                    while(j>start && !BeforeOrEqual(bids[j-1],value))
                    {
                        bids[j]=bids[j-1];
                        j--;
                    }
                    if(j<i)bids[j]=value;
                }
                return;
            }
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
                index.Lending=null;
                index.RecipeKeys=null;
                index.Sites=null;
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
            var available=Col(w,x["banks"]?["room"]);
            for(int n=0;n<N;n++) room[n]=Math.Max(0,available?[n]??0);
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
            Dictionary<(int,string),double> queued=null;
            if(x["fiscal"]?["queue"] is JArray orders && orders.Count!=0)
            {
                queued=new Dictionary<(int,string),double>();
                foreach(var q in orders)
                {
                    if(Scalar.OptionalInteger(q["leg"])>=0)continue;
                    var key=(Scalar.Integer(q["state"]),QueueSlot(Scalar.Text(q["type"])));
                    queued.TryGetValue(key,out double previous);
                    queued[key]=previous+Scalar.Real(q["size"]);
                }
            }
            var eligible=new int[N][];
            var members=new Dictionary<JObject,int[]>();
            var ranks=new int?[N];
            int Standing(int id)=>ranks[id]??(ranks[id]=Rank(w,id)).Value;
            var terms=new Terms[N];
            var bids=new BidRows { Demand=w.InvestmentBuffers };
            var queue=Array.Empty<Proposal>();
            var work=Array.Empty<Proposal>();
            int revision=0;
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
                List<Bid> Options(int host) => !NativeData.Tables(w.Data).Has("buildings") ? new List<Bid>() :
                    ScanCandidates(w,reasons,scratch,n,host,priv,null,null,audit!=null && !audit.Deferred,ownerRate:hurdle,rows:bids);
                var candidates=Options(n);
                if(moth) ReopenBids(w,reasons,scratch,n,candidates);
                if(!priv) continue;
                var bloc=Bloc(w,n);
                if(Scalar.OptionalInteger((bloc?["principles"] as JObject)?["foreign_investment"])>=3)
                {
                    if(!members.TryGetValue(bloc,out var hosts))
                    {
                        var set=new HashSet<int>(bloc["members"].Values<int>());
                        members.Add(bloc,hosts=Enumerable.Range(0,N).Where(set.Contains).ToArray());
                    }
                    foreach(int h in hosts)if(n!=h && Standing(n)>Standing(h) && Allowed(h))
                        { audit?.Scan(h); candidates.AddRange(Options(h)); }
                }
                if(queued!=null)
                {
                    foreach(var c in candidates)
                    {
                        if(c.Leg.HasValue || !c.Project.Room.HasValue) continue;
                        if(queued.TryGetValue((c.State,QueueSlot(c.Type)),out double held) && held>0)
                            c.Project.Room=Math.Max(0,c.Project.Room.Value-held);
                    }
                }
                double budget=Budget(w,n), conf=Col(w,x["banks"]?["conf"])?[n]??60;
                var switches=SwitchChoices(w,n,byOwner[n]??(IEnumerable<int>)Array.Empty<int>(),HostBuildings(w,n));
                var rng=w.Random["private-investment"];
                var types=new Dictionary<string,double>(); var states=new Dictionary<int,double>();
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
                foreach(var change in switches) queue[tail++]=new Proposal { Switch=change, Score=double.PositiveInfinity, Return=double.PositiveInfinity };
                int head=0;
                RankBids(queue,work,0,tail);
                Repricing dependencies=null;
                var limits=new Dictionary<int,SiteCapacity>();
                var peasants=new Dictionary<int,double>();
                var promised=new Dictionary<(int,int),double>();
                Bid blocked=null; string problem=null;
                while(head<tail)
                {
                    var it=queue[head++];
                    if(it.Switch!=null) { string outcome=FundChoice(w,reasons,scratch,n,it.Switch,conf); revision++; audit?.Switch(it.Switch.View(),outcome); continue; }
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
                    int changed=0, moved=-1;
                    if(c.Book!=null)
                    {
                        c.Book.Add(s,c.Type,size);
                        if(dependencies==null && tail-head>=128)
                        {
                            dependencies=new Repricing();
                            for(int j=head;j<tail;j++)dependencies.Add(queue[j].Candidate,j);
                        }
                        var positions=dependencies?.Positions(c,head,tail);
                        int visits=positions?.Count??(tail-head);
                        for(int j=0;j<visits;j++)
                        {
                            int i=positions==null?head+j:positions[j];
                            var p=queue[i]; var next=p.Candidate;
                            if(positions==null && (next?.Book!=c.Book || !next.Keys.Overlaps(c.Keys))) continue;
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
                            if(p.Score!=oldScore || p.Return!=oldReturn){changed++;moved=i;}
                        }
                    }
                    if(changed!=0)
                    {
                        // Merge a singleton into the sorted remainder. Never
                        // cross an equal neighbour, even when moving right.
                        if(changed==1)
                        {
                            var value=queue[moved];
                            int dest=moved;
                            while(dest>head && !BeforeOrEqual(queue[dest-1],value))dest--;
                            if(dest<moved)Array.Copy(queue,dest,queue,dest+1,moved-dest);
                            else
                            {
                                while(dest+1<tail && !BeforeOrEqual(value,queue[dest+1]))dest++;
                                if(dest>moved)Array.Copy(queue,moved+1,queue,moved,dest-moved);
                            }
                            queue[dest]=value;
                        }
                        else RankBids(queue,work,head,tail);
                        if(dependencies!=null)for(int j=head;j<tail;j++)
                            if(queue[j].Candidate is Bid row)row.Position=j;
                    }
                    if(size<planned)
                    {
                        item=Reason(w,n,c,"shrink"); item["amount"]=size; item["because"]=new JArray(Factor("owners_cash",equity));
                        reasons.Add(item);
                    }
                }
                // Merge sort copies only the left half. Drop bid references before the next investor.
                Array.Clear(queue,0,tail);
                Array.Clear(work,0,tail/2);
                audit?.Finish();
                Hold(w,reasons,n,blocked,problem);
            }
        }
    }
}
