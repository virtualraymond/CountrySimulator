using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeInvestment
    {
        sealed class Revision
        {
            public ForecastBook Book;
            public HashSet<int> Keys;
            public Action<JObject> Update;
            public Func<JObject> Detail;
        }

        public static JObject Detail(JObject c) => c?.Annotation<Revision>()?.Detail();

        public static IEnumerable<JObject> Reprice(JObject c,IEnumerable<JObject> remaining,double size)
        {
            var changed=new List<JObject>();
            Reprice(c,remaining,size,x=>x,changed.Add);
            return changed;
        }

        static void Reprice<T>(JObject c,IEnumerable<T> remaining,double size,Func<T,JObject> candidate,Action<T> changed)
        {
            var update=c.Annotation<Revision>();
            if(update?.Book==null) return;
            update.Book.Add((int)c["state"],(string)c["type"],size);
            foreach(var entry in remaining)
            {
                var x=candidate(entry);
                var rev=x.Annotation<Revision>();
                if(rev?.Book!=update.Book || !rev.Keys.Overlaps(update.Keys)) continue;
                rev.Update(x);
                changed(entry);
            }
        }

        static readonly HashSet<string> IndustrialGoods=new HashSet<string>(
            "clippers steamers silk sulphur coal iron copper rubber oil steel glass fertilizer tools explosives".Split(' '));

        static JObject Priority(NativeWorld w,ForecastBook book,int s,JObject row,Recipe r,double profit,double run)
        {
            var m=w.State["markets"]; var t=NativeData.Tables(w.Data);
            double employees=1000*r.Staff.Sum(j=>j.PerCapacity);
            double output=0,price=0,industry=0;
            bool relief=false,worsens=false;
            var net=new Dictionary<int,double>();
            void Add(int g,double amount)
            {
                net.TryGetValue(g,out double old);
                net[g]=old+amount;
            }
            foreach(var x in r.Outputs) if(!x.IsService) Add(x.Index,run*Output(w,s,r,x));
            foreach(var x in r.Inputs.Concat(r.Running)) if(!x.IsService) Add(x.Index,-run*x.PerCapacity);
            foreach(var entry in net)
            {
                int g=entry.Key,i=s*t["goods"].Count+g;
                double q=entry.Value;
                book.LocalQueue.TryGetValue(i,out double queued);
                if(At(w,m["band"],i)==1 && (Col(w,m["useWait"])?[i]??0)-queued>1e-9)
                {
                    relief|=q>1e-9; worsens|=q< -1e-9;
                }
                if(!(q>0)) continue;
                var good=t["goods"][g];
                double b=BaseOf(w,s,g), value=q*((double?)good["basePrice"]??b)/.035;
                output+=.25*1.25*value;
                double ratio=b>0?Col(w,m["pe"])[i]*book.Factor(g)/b:1;
                price+=value*(ratio>1.25?.25:ratio<.75?-.5:0);
                double mult=IndustrialGoods.Contains((string)good["id"])?4:(string)good["category"]=="military"?1.5:0;
                if(mult==0 || !(book.Industry[g]+book.Qb[g]>1e-9)) continue;
                double deficit=book.Use[g]+book.Qb[g]-(book.Sell[g]-book.Imp[g]+book.Qs[g]);
                if(deficit>= -1e-9) industry+=value*mult*(deficit>1e-9?.5:.25);
            }
            double earnings=7500*profit/(52*.035*Math.Max(1,employees));
            double shortage=(relief?5:1)*(worsens?.01:1), divisor=1+.001*Crew(row);
            double score=Math.Max(0,1000+earnings+output+price+industry)*shortage/divisor;
            return new JObject { ["score"]=score,["earnings"]=earnings,["output"]=output,["price"]=price,
                ["industry"]=industry,["shortage"]=shortage,["divisor"]=divisor };
        }

        public static JArray Candidates(NativeWorld w,JArray reasons,JObject scratch,int n,int host,
            bool privateRank=false,JObject only=null,string reportType=null)
        {
            var t=NativeData.Tables(w.Data);
            if(!t.Has("buildings")) return new JArray();
            bool scoped=w.State.Annotation<BuildingIndex>()==null;
            if(scoped) w.State.AddAnnotation(new BuildingIndex(w));
            try { return ScanCandidates(w,reasons,scratch,n,host,privateRank,only,reportType); }
            finally { if(scoped) w.State.RemoveAnnotations<BuildingIndex>(); }
        }

        static JArray ScanCandidates(NativeWorld w,JArray reasons,JObject scratch,int n,int host,
            bool privateRank,JObject only,string reportType)
        {
            var t=NativeData.Tables(w.Data);
            var x=w.State; var inv=x["invest"];
            var recipes=CostRecipes(w);
            int ng=t["goods"].Count,ns=t["states"].Count,nt=t["buildings"].Count,ni=ng+recipes.ServiceCount;
            double conf=.7+.6*Math.Min(100,Math.Max(0,Col(w,x["banks"]?["conf"])?[n]??60))/100;
            double need=Cheapest(w,n);
            // Keep national scratch data dense. Historical profit still uses global state ids.
            var cells=new HostCells(w,host,ns,nt);
            var placement=new NativeConstruction.Placement(w,cells.States,cells.Offset);
            var cap=new double[cells.Count]; var all=new double[cap.Length]; var moth=new double[cap.Length];
            var live=new int[cap.Length];
            var buildings=(JArray)x["buildings"];
            foreach(int id in HostIndices(w,host))
            {
                var b=(JObject)buildings[id];
                int s=(int)b["state"],j=t["buildings"].IndexOf((string)b["type"]);
                if(j<0 || Yes(b["closed"])) continue;
                int i=cells.Offset[s]+j;
                if(!Yes(b["plot"]) && (int?)b["into"]==null && live[i]==0) live[i]=id+1;
                cap[i]+=Open(b); all[i]+=(double)b["capacity"];
                if(!Yes(b["plot"]) && !Yes(b["hold"])) moth[i]+=Math.Max(0,(double)b["capacity"]-Open(b));
            }
            var natCap=new double[nt]; var ring=new double[nt*36]; var profit=Col(w,inv["profitRing"]);
            foreach(int s in cells.States)
            for(int j=0;j<nt;j++)
            {
                int i=cells.Offset[s]+j;
                if(!(cap[i]>0)) continue;
                natCap[j]+=cap[i];
                for(int p=0;p<36;p++) ring[j*36+p]+=cap[i]*profit[(s*nt+j)*36+p];
            }
            var trend=new double[nt];
            for(int j=0;j<nt;j++) if(natCap[j]>0)
            {
                double old=0,recent=0;
                for(int p=0;p<36;p++)
                {
                    double v=ring[j*36+p]/natCap[j];
                    if(p>=24) recent+=v; else old+=v;
                }
                trend[j]=recent/12-old/24;
            }
            var fc=x["markets"]?["pe"] is JObject && x["flows"]?["made"] is JObject ?
                new ForecastBook(w,host,recipes,scratch?["pending"] as JArray):null;
            var demand=new CandidateDemand(w,host,recipes,fc,scratch,cells);
            // Laws, technology and bloc principles stay fixed for one host scan.
            // River access is the only state-dependent gate. Margins remain local.
            var allowed=new string[nt*2][];
            var output=new List<JObject>();
            foreach(int state in cells.States)
            {
                int s=state;
                if(only!=null && (int)only["state"]!=s) continue;
                (int g,double q)[] points=null;
                double cpCost=0;
                bool? pointShortage=null;
                double pop=Col(w,x["households"]?["pop"])?[s]??(double?)t["states"][s]["pop"]??0;
                for(int index=0;index<nt;index++)
                {
                    int j=index,i=cells.Offset[s]+j;
                    var row=t["buildings"][j]; string type=(string)row["id"];
                    if(reportType!=null && reportType!=type) continue;
                    if(only!=null && (string)only["type"]!=type) continue;
                    var audit=scratch?.Annotation<NativeInvestmentAudit>();
                    bool test=row["output"]?.Type==JTokenType.String;
                    string denied=null;
                    if(Yes(row["public"]) || type=="construction") denied="government_only";
                    else if(test)
                    {
                        if((int?)row["fromYear"]>((int?)x["startYear"]??1836)+(int)x["week"]/52) denied="year";
                        else if(Yes(row["restricted"]) && t["states"][s]["allowed"]?.Any(a=>(string)a==type)!=true) denied="restricted";
                    }
                    else if(!(row["build"] is JObject)) denied="not_buildable";
                    else if(row["unlockTechs"] is JArray unlock)
                        foreach(string tech in unlock) if(!Knows(w,n,tech)) { denied="locked:"+tech; break; }
                    if(denied!=null) { audit?.Inspect(s,type,null,null,denied); continue; }
                    // live holds the first eligible building in the same order as LevelRecipe.
                    var current=live[i]==0 ? null : (JObject)buildings[live[i]-1];
                    var r=RecipeForLevel(w,recipes,s,type,current,allowed,j);
                    var o=r?.Outputs.FirstOrDefault();
                    if(o==null) { audit?.Inspect(s,type,r,null,"no_output"); continue; }
                    if(points==null)
                    {
                        points=PointQty(w,s).ToArray();
                        cpCost=CpCost(w,s,points);
                    }
                    double cost=ProjectCost(w,type,s,1,cpCost);
                    if(!(cost>0)) { audit?.Inspect(s,type,r,null,"no_build_cost"); continue; }
                    double duration=BuildYears(w,s,row,points);
                    double signal=Materials(t,row).Any(mt=>Col(w,inv["fillLast"])[s*ng+mt.g]<.99)?1:0;
                    if(type=="railway" && x["legs"] is JObject &&
                        RailCandidates(w,t,recipes,s,row,r,conf,need,cost,signal,duration,output,privateRank?fc:null)) continue;
                    // Regular projects also depend on the inputs of the local
                    // construction sector. Rail lines use their own bill above.
                    pointShortage??=points.Any(mt=>Col(w,inv["fillLast"])[s*ng+mt.g]<.99);
                    if(pointShortage.Value) signal=1;
                    bool fresh=all[i]<=0 && !(demand.Live(s,j)>0);
                    bool ringed=natCap[j]>0 && !fresh;
                    var forecast=test?null:fc;
                    int Key(Recipe.Flow a)=>a.Index+(a.IsService?ng:0);
                    int main=Key(o);
                    double buys=Col(w,inv["buyLast"])?[s*ni+main]??0,makes=Col(w,inv["makeLast"])?[s*ni+main]??0;
                    double q1=Output(w,s,r,o);
                    double Return(double exp)=>exp/(cost*(1+need*duration));
                    var place=new JObject {
                        ["newLine"]=fresh,["imports"]=buys>makes,["buys"]=buys,["makes"]=makes,
                        ["gapUnits"]=q1>0?Math.Max(0,buys-makes)/(q1*52/12):double.PositiveInfinity,
                        ["moth"]=moth[i]>0,["room"]=NativeConstruction.LimitRoom(w,s,type,placement),
                        ["staff"]=demand.Staff(s,r),["employ"]=demand.Employ(s,j)
                    };
                    var c=new JObject {["state"]=s,["type"]=type,["whole"]=!test,
                        ["scale"]=cap[i]>0?cap[i]:Math.Max(5,.03*pop),["place"]=place};
                    if(host!=n) c["host"]=host;
                    JObject Value(JObject target,ForecastBook book,bool withOwn=true,bool lines=false)
                    {
                        double scale=book?.Marginal(s,type)??1,sold=1;
                        if(book==null && current!=null)
                        {
                            double levels=(double?)current["levels"]??0;
                            double before=levels*Scale(w,current,levels);
                            scale=(levels+1)*Scale(w,current,levels+1)-before;
                        }
                        var extra=new Dictionary<int,double>();
                        bool remaining=fc!=null && x["markets"]["localWanted"] is JObject && x["markets"]["sellOrd"] is JObject;
                        if(!test && x["markets"]?["sellOrd"] is JObject)
                        {
                            double? st=natCap[j]>0?demand.SellThrough(j):null;
                            foreach(var a in r.Outputs)
                            {
                                int k=Key(a);
                                if(natCap[j]>0 && !a.IsService && demand.Remaining(s,k) is double left)
                                {
                                    remaining=true;
                                    double q=scale*Output(w,s,r,a);
                                    if(k==main) sold=q>0?Math.Min(st??1,left/q):0;
                                    continue;
                                }
                                if(st.HasValue) { if(k==main) sold=st.Value; continue; }
                                var orders=demand.NewOrders(s,r,a,book,withOwn,scale);
                                if(k==main) sold=orders.st;
                                if(orders.add>0) extra[k]=orders.add;
                            }
                        }
                        double run=Math.Min(1,Math.Max(0,sold));
                        double PriceOf(Recipe.Flow a,bool best=false,bool own=true)
                        {
                            double price=best?BestItemPrice(w,s,a):ItemPrice(w,s,a);
                            extra.TryGetValue(Key(a),out double add);
                            return book?.Quote(r,s,Key(a),own && withOwn,run*scale,add,price)??price;
                        }
                        double impact=0;
                        if(book!=null && withOwn && run>0 && remaining && book.Levels(s,type)>0)
                        {
                            double levels=book.Levels(s,type);
                            var b=current;
                            double active=Math.Max(0,levels-((double?)b?["levels"]??(double?)b?["capacity"]??0));
                            if(b!=null) active+=Open(b)*((double?)b["run"]??1)*((double?)b["inFactor"]??1);
                            double units=active*book.Mult(s,type,levels);
                            double Delta(Recipe.Flow a)=>PriceOf(a)-PriceOf(a,false,false);
                            foreach(var a in r.Outputs) impact+=units*Output(w,s,r,a)*Delta(a);
                            foreach(var a in r.Inputs.Concat(r.Running)) impact-=units*a.PerCapacity*Delta(a);
                        }
                        double Revenue(bool best)
                        {
                            double sum=0;
                            foreach(var a in r.Outputs) sum+=scale*Output(w,s,r,a)*PriceOf(a,best);
                            return sum;
                        }
                        double Balance(bool best)
                        {
                            double margin=Revenue(best);
                            foreach(var a in r.Inputs.Concat(r.Running)) margin-=scale*a.PerCapacity*PriceOf(a);
                            foreach(var job in r.Staff) margin-=job.PerCapacity*Wage(w,s,job.Profession);
                            return margin;
                        }
                        double local=fresh?0:Balance(false),best=ringed && cap[i]>0?0:Balance(true);
                        double start=.7*52*(run*best+impact)*conf, here=52*(run*local+impact)*conf;
                        double exp=ringed?here:start, own=cap[i]>0?here:start;
                        double rev=run*Revenue(fresh), bal=run*(fresh?best:local);
                        if(target!=null)
                        {
                            target["perUnit"]=new JObject { ["exp"]=exp,["cost"]=cost,["ret"]=Return(exp),["raw"]=exp/cost,
                                ["rev"]=rev,["bal"]=bal,["signal"]=signal,["T"]=duration,["coming"]=0,
                                ["trend"]=ringed?trend[j]:0,["hurdle"]=need };
                            target["place"]["own"]=new JObject { ["exp"]=own,["ret"]=Return(own),["ring"]=cap[i]>0 };
                            if(privateRank && book!=null) target["priority"]=Priority(w,book,s,row,r,exp,scale*run);
                            return null;
                        }
                        var detail=JObject.FromObject(new {exp,ownExp=own,rev,bal,impact=remaining?(double?)impact:null,run,kE=scale});
                        if(!lines) return detail;
                        JObject Line(Recipe.Flow a,bool produced)
                        {
                            double qty=scale*run*(produced?Output(w,s,r,a):a.PerCapacity);
                            return JObject.FromObject(new {item=new {kind=a.IsService?"service":"good",idx=a.Index},
                                qty,value=qty*PriceOf(a,produced && fresh)});
                        }
                        detail["out"]=new JArray(r.Outputs.Select(a=>Line(a,true)));
                        detail["in"]=new JArray(r.Inputs.Concat(r.Running).Select(a=>Line(a,false)));
                        detail["staff"]=new JArray(r.Staff.Select(job=>JObject.FromObject(new {prof=job.Profession,
                            n=run*job.PerCapacity,wage=run*job.PerCapacity*Wage(w,s,job.Profession)})));
                        return detail;
                    }
                    Value(c,forecast);
                    audit?.Inspect(s,type,r,c,null);
                    c.AddAnnotation(new Revision {Book=forecast,Update=target=>Value(target,forecast),
                        Detail=()=>new JObject {["at"]=Value(null,forecast,true,true),
                            ["no"]=forecast==null?null:Value(null,forecast,false),["now"]=Value(null,null,true,true)},
                        Keys=new HashSet<int>(r.Outputs.Concat(r.Inputs).Concat(r.Running).Select(Key))});
                    output.Add(c);
                }
            }
            return new JArray(output.OrderByDescending(c=>(double)c["perUnit"]["ret"]));
        }
    }
}
