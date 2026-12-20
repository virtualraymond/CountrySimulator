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
            if(!Yes(w.State["fin"]) || new GameDate((int)w.State["week"]).WeekOfMonth>=3) return;
            var t=NativeData.Tables(w.Data);
            if(!t.Has("methods")) return;
            foreach(var row in t.Rows("buildings")) Mixes(t,(string)row["id"]);
        }

        public static void Run(NativeWorld w,JArray reasons,JObject scratch)
        {
            foreach(var _ in Days(w,reasons,scratch)) { }
        }
        public static IEnumerable<string> Days(NativeWorld w,JArray reasons,JObject scratch)
        {
            var x=w.State; var date=new GameDate((int)x["week"]);
            if(Yes(x["fin"]))
            {
                RecordProfits(w,scratch);
                NotePoolIn(w);
                NativeConstruction.Run(w,reasons,scratch);
                if(date.MonthEnd) foreach(string label in Plan(w,reasons,scratch)) yield return label;
                if((int?)x["setup"]?["player"] is int player && player>=0 && At(w,x["ai"]?["autoBuild"],player)!=0)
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
            string type=(string)q["type"];
            if((int?)q["leg"]>=0 || type=="railway" || type=="construction" || Yes(q["freight"]))
                return new JObject { ["size"]=q["size"] };
            var c=Candidates(w,reasons,scratch,n,n,false,q).OfType<JObject>().FirstOrDefault(z=>
                (int)z["state"]==(int)q["state"] && (string)z["type"]==type && z["leg"]==null);
            string why=c==null ? "not_buildable" : PlaceHold(c);
            if(why!=null) return new JObject { ["drop"]=why };
            double size=Math.Min(Free(c),Math.Min((double)q["size"],SizeOf(c)));
            return size<Minimum(c) ? new JObject { ["drop"]="no_staff" } :
                new JObject { ["size"]=Yes(c["whole"]) ? 1 : size };
        }
        static int Rank(NativeWorld w,int n)
        {
            var t=NativeData.Tables(w.Data); var x=w.State;
            bool Active(int i)=> (bool?)t["nations"][i]["playable"]!=false && (string)t["nations"][i]["id"]!="unclaimed";
            if(!Active(n)) return 0;
            int rank=At(w,x["diplo"]?["rank"],n);
            if(rank>0) return rank;
            double Prestige(int i)=>3*((Col(w,x["nations"]["outputYear"])?[i]??0)*(Col(w,x["nations"]["par"])?[i]??1))/1e6;
            var field=Enumerable.Range(0,t["nations"].Count).Where(Active).Select(Prestige).ToArray();
            double top=field.Max(),avg=field.Average(),p=Prestige(n);
            bool Meets(double a,double b)=>(avg>0 && p>=a*avg) || (top>0 && p>=b*top);
            return Meets(5,.75)?7:Meets(2.5,.5)?6:Meets(.6,.15)?4:2;
        }

        sealed class Proposal
        {
            public JObject Candidate, Switch;
            public double Variation, Score, Return;
            public void Value()
            {
                Return=(double)Candidate["perUnit"]["ret"];
                Score=((double?)Candidate["priority"]?["score"]??Return)*Variation;
            }
        }
        static JObject Factor(string key,JToken value)=>new JObject { ["factor"]=key, ["value"]=value };
        static JObject Reason(NativeWorld w,int n,JObject c,string act)=>new JObject
        {
            ["week"]=w.State["week"], ["kind"]="invest", ["actor"]=new JObject { ["type"]="owners", ["id"]=n },
            ["act"]=act, ["target"]=new JObject { ["type"]="building", ["id"]=c["type"] },
            ["where"]=new JObject { ["state"]=c["state"] }
        };
        static void Hold(NativeWorld w,JArray reasons,int n,JObject c,string why)
        {
            var held=w.State["invest"]["held"];
            string key=c==null ? null : $"{c["state"]}|{c["type"]}|{why}";
            if((string)(held[n] as JObject)?["key"]==key) return;
            if(key==null) { held[n]=JValue.CreateNull(); return; }
            held[n]=new JObject { ["key"]=key, ["state"]=c["state"], ["type"]=c["type"], ["why"]=why };
            var item=Reason(w,n,c,"hold");
            item["because"]=new JArray(Factor(why,1),Factor("expected_return",c["perUnit"]["ret"]),Factor("hurdle",c["perUnit"]["hurdle"]));
            reasons.Add(item);
        }
        internal static IEnumerable<string> Plan(NativeWorld w,JArray reasons,JObject scratch)
        {
            bool scoped=w.State.Annotation<BuildingIndex>()==null;
            if(scoped) w.State.AddAnnotation(new BuildingIndex(w));
            var index=w.State.Annotation<BuildingIndex>();
            index.Planning=true;
            try { foreach(var day in PlanOwners(w,reasons,scratch)) yield return day; }
            finally
            {
                index.Supply=null;
                index.Planning=false;
                if(scoped) w.State.RemoveAnnotations<BuildingIndex>();
            }
        }

        static IEnumerable<string> PlanOwners(NativeWorld w,JArray reasons,JObject scratch)
        {
            var x=w.State; var inv=x["invest"]; int N=(int)x["dims"]["nNations"];
            if(Col(w,inv["unfunded"])?.Length!=N)
            {
                inv["unfunded"]=w.AddColumn(new double[N]);
                inv["unfundedCost"]=w.AddColumn(new double[N]);
            }
            var unf=Col(w,inv["unfunded"]); var unfCost=Col(w,inv["unfundedCost"]);
            Array.Clear(unf,0,N); Array.Clear(unfCost,0,N);
            var room=new double[N];
            for(int n=0;n<N;n++) room[n]=Math.Max(0,Col(w,x["banks"]?["room"])?[n]??0);
            // Planning changes methods and starts sites. Ownership and location stay fixed.
            // Keep the original order and read mutable building data through the live rows.
            var buildings=(JArray)x["buildings"];
            var byOwner=Enumerable.Range(0,buildings.Count).ToLookup(i=>
                (int?)buildings[i]["ownerNation"]??Nation(w,(int)buildings[i]["state"]));
            var eligible=new int[N][];
            bool Allowed(int n)=>At(w,x["politics"]?["law"],n*21)!=3;
            if(N==0) { yield return "early investment"; yield return "investment"; }
            for(int n=0;n<N;n++)
            {
                if(n==N/7) yield return "early investment";
                if(n==3*N/4) yield return "investment";
                bool priv=Allowed(n) && !Yes(inv["banPrivate"]), moth=HasMoth(w,n);
                var audit=NativeInvestmentAudit.Begin(w,scratch,n,"owners");
                if(!priv) audit?.Finish(Yes(inv["banPrivate"]) ? "private_disabled" : "private_banned");
                if(!priv && !moth) continue;
                var home=Candidates(w,reasons,scratch,n,n,priv);
                if(moth) Reopen(w,reasons,scratch,n,home);
                if(!priv) continue;
                var candidates=home.OfType<JObject>().ToList();
                var bloc=Bloc(w,n);
                if((int?)(bloc?["principles"] as JObject)?["foreign_investment"]>=3)
                    for(int h=0;h<N;h++) if(n!=h && bloc["members"].Values<int>().Contains(h) && Rank(w,n)>Rank(w,h) && Allowed(h))
                        { audit?.Scan(h); candidates.AddRange(Candidates(w,reasons,scratch,n,h,true).OfType<JObject>()); }
                foreach(var c in candidates)
                {
                    if(c["leg"]!=null || c["place"]?["room"]==null) continue;
                    double held=QueuedLevels(w,(int)c["state"],(string)c["type"]);
                    if(held>0) c["place"]["room"]=Math.Max(0,(double)c["place"]["room"]-held);
                }
                double budget=Budget(w,n), conf=Col(w,x["banks"]?["conf"])?[n]??60;
                var switches=SwitchCandidates(w,reasons,scratch,n,Cheapest(w,n),byOwner[n],HostBuildings(w,n));
                var rng=w.Random["private-investment"];
                var types=new Dictionary<string,double>(); var states=new Dictionary<int,double>();
                double Draw<T>(Dictionary<T,double> map,T key,double width)
                {
                    if(!map.TryGetValue(key,out double v)) map[key]=v=rng.Range(1-width,1+width);
                    return v;
                }
                var queue=new List<Proposal>();
                foreach(var c in candidates)
                {
                    var p=new Proposal { Candidate=c, Variation=c["priority"] is JObject ?
                        Draw(types,(string)c["type"],.20)*Draw(states,(int)c["state"],.0075) : 1 };
                    p.Value(); queue.Add(p);
                }
                foreach(JObject change in switches) queue.Add(new Proposal { Switch=change, Score=double.PositiveInfinity, Return=(double)change["ret"] });
                int head=0;
                void Sort()
                {
                    queue=queue.Skip(head).OrderByDescending(p=>p.Score).ThenByDescending(p=>p.Return).ToList();
                    head=0;
                }
                Sort();
                var limits=new Dictionary<int,JObject>();
                var peasants=new Dictionary<int,double>();
                var promised=new Dictionary<(int,int),double>();
                JObject blocked=null; string problem=null;
                while(head<queue.Count)
                {
                    var it=queue[head++];
                    if(it.Switch!=null) { string outcome=FundSwitch(w,reasons,scratch,n,it.Switch,conf); audit?.Switch(it.Switch,outcome); continue; }
                    var c=it.Candidate; var u=c["perUnit"]; var pl=c["place"]; var staff=pl["staff"];
                    int s=(int)c["state"], prof=(int)staff["prof"], host=(int?)c["host"]??n;
                    if(c["priority"] is JObject priority) { priority["variation"]=it.Variation; priority["score"]=it.Score; }
                    promised.TryGetValue((s,prof),out double used);
                    peasants.TryGetValue(s,out double taken);
                    double pool=(double?)staff["pool"]??0;
                    var quote=PrivateQuote(w,n,c,budget,room,used+(pool!=0?taken:0),eligible);
                    if(!limits.TryGetValue(host,out var lim)) limits[host]=lim=SiteLimit(w,host);
                    bool counts=c["leg"]==null && (string)c["type"]!="railway";
                    bool full=counts && !((double)lim["open"]<(double)lim["limit"]);
                    string why=(string)quote["why"];
                    double planned=(double)quote["planned"], k=(double)quote["k"];
                    if(why!=null || full)
                    {
                        if(full && (why==null || why=="owners_cash")) why="site_limit";
                        audit?.Record(c,why);
                        if(why=="owners_cash") { unf[n]++; unfCost[n]+=planned*(double)u["cost"]/k; }
                        if(why=="below_hurdle") why=(double?)u["raw"]>(double)u["hurdle"] ? "shortage" : null;
                        if(blocked==null && why!=null) { blocked=c; problem=why; }
                        continue;
                    }
                    double size=(double)quote["size"],equity=(double)quote["equity"];
                    budget-=equity/k;
                    if(prof>=0)
                    {
                        double total=used+size*(double)staff["perCap"],local=Math.Min(total,(double)staff["free"]-pool);
                        promised[(s,prof)]=local;
                        if(total>local) peasants[s]=taken+(total-local);
                    }
                    var lender=quote["lender"] as JObject;
                    if(lender!=null) room[(int)lender["bank"]]-=(double)lender["amt"];
                    var spec=new JObject { ["state"]=s, ["type"]=c["type"], ["owner"]=n, ["size"]=size, ["cost"]=quote["cost"],
                        ["equity"]=equity, ["loan"]=quote["loan"], ["bank"]=(int?)lender?["bank"]??-1,
                        ["rate"]=(double?)lender?["rate"]??0, ["priority"]=false };
                    foreach(string prop in new[]{"leg","end"}) if(c[prop]!=null) spec[prop]=c[prop];
                    int site=NativeConstruction.StartSite(w,reasons,scratch,spec);
                    var because=new JArray(Factor("expected_return",u["ret"]),Factor("hurdle",u["hurdle"]),
                        Factor("investment_priority",it.Score),Factor("profit_trend",u["trend"]),
                        Factor("open_sites",lim["open"]),Factor("site_limit",lim["limit"]));
                    if(c["host"]!=null)
                    {
                        var h=NativeData.Tables(w.Data)["nations"][host];
                        because.Add(Factor("foreign_investment_in",h["name"]??h["id"]));
                    }
                    because.Add(Factor("build_years",(double?)u["T"]??0)); because.Add(Factor("conf",conf));
                    if(prof>=0) because.Add(Factor("free_workers",staff["free"]));
                    if(Yes(pl["newLine"])) because.Add(Factor("imports",(double)pl["buys"]-(double)pl["makes"]));
                    var item=Reason(w,n,c,"build"); item["amount"]=size; item["because"]=because; item["site"]=site;
                    reasons.Add(item);
                    audit?.Record(c,"highest_priority",null,true);
                    if(counts) lim["open"]=(int)lim["open"]+1;
                    Reprice(c,queue.Skip(head),size,p=>p.Candidate,p=>
                    {
                        audit?.Changed(p.Candidate,p.Return);
                        p.Value();
                    });
                    Sort();
                    if(size<planned)
                    {
                        item=Reason(w,n,c,"shrink"); item["amount"]=size; item["because"]=new JArray(Factor("owners_cash",equity));
                        reasons.Add(item);
                    }
                }
                audit?.Finish();
                Hold(w,reasons,n,blocked,problem);
            }
        }
    }
}
