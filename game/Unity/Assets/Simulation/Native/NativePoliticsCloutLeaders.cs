using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        public static void Leaders(NativeWorld w,JArray reasons,JObject scratch,bool first=false) =>
            new GroupContext(w).Draw(reasons,(JObject)scratch["politicsPin"],first);

        public static void DrawLeaders(NativeWorld w,JArray reasons,JObject scratch,int n,bool first) =>
            new GroupContext(w).Draw(reasons,(JObject)scratch["politicsPin"]??Gather(w),first,n);

        public static void SetRuling(NativeWorld w,JArray reasons,JObject scratch,int n,int g,string why) =>
            new GroupContext(w).Rule(reasons,n,g,why);

        sealed partial class GroupContext
        {
            public void Rule(JArray reasons,int n,int g,string why)
            {
                int mask=Coalition(world,n,g);
                Put("cabinet",n,mask);Put("ruling",n,g);Put("rulingSince",n,week);
                if(Exists(p["rulers"]))Appoint(world,n,g);
                Put("legitimacy",n,CabinetScore(world,n,GovernmentInputs(world,false,n)["nations"][0],mask,out _));
                double amount=Get("clout",n*8+g);
                reasons.Add(new JObject{["week"]=week,["kind"]="politics",["actor"]=new JObject{["type"]="nation",["id"]=Nation(n)},
                    ["act"]="ruling",["target"]=new JObject{["type"]="group",["id"]=c["G"][g]},["amount"]=amount,
                    ["because"]=new JArray(new JObject{["factor"]="clout",["value"]=amount},new JObject{["factor"]="why",["value"]=why})});
            }
        }

        sealed partial class GroupContext
        {
            // A GroupContext belongs to one consumer, after any diplomatic transfers.
            double[] stateHeads, jobless;
            bool singleDraw;
            double Heads(JObject pin,int s)
            {
                stateHeads??=pin.Annotation<HeadTotals>()?.Values;
                if(stateHeads==null&&singleDraw)
                {
                    double sum=0;
                    for(int j=0;j<P;j++)sum+=At(pin["heads"],s*P+j);
                    return sum;
                }
                if(stateHeads==null)
                {
                    stateHeads=new double[S];
                    var source=new NativeWorld.NumericColumn(world,pin["heads"]);
                    for(int i=0;i<S;i++) for(int j=0;j<P;j++) stateHeads[i]+=source.At(i*P+j);
                }
                return stateHeads[s];
            }
            double Jobless(JObject pin,int n)
            {
                if(jobless==null)
                {
                    jobless=new double[N];
                    var population=new double[N];
                    for(int s=0;s<S;s++)
                    {
                        int ownerId=Country(s);
                        if(ownerId<0||ownerId>=N)continue;
                        double h=Heads(pin,s);
                        jobless[ownerId]+=h*Scalar.Real(pin["jobless"][s]);
                        population[ownerId]+=h;
                    }
                    for(int i=0;i<N;i++)jobless[i]=population[i]>0?jobless[i]/population[i]:0;
                }
                return jobless[n];
            }
            double[] debt,assets,interest;
            NativeWorld.NumericColumn? tradeYear;
            void PrepareBonds()
            {
                debt=new double[N];assets=new double[N];interest=new double[N];
                foreach(var bond in state["credit"]?["bonds"] as JArray??new JArray())
                {
                    int issuer=Scalar.Integer(bond["issuer"]);
                    double face=Scalar.Real(bond["face"]);
                    if(issuer>=0&&issuer<N)interest[issuer]+=face*(Scalar.OptionalReal(bond["rate"])??0);
                    if(Scalar.Text(bond["holderType"])!="bank")continue;
                    int holder=Scalar.Integer(bond["holder"]);
                    if(holder==issuer)continue;
                    if(issuer>=0&&issuer<N)debt[issuer]+=face;
                    if(holder>=0&&holder<N)assets[holder]+=face;
                }
            }
            JToken Nation(int n)=>data["nations"]["rows"][n]["id"];
            JObject Actor(int n,int g)=>new JObject{["type"]="group",["id"]=c["G"][g],["nation"]=Nation(n)};
            JObject LeaderInputs(JObject pin,int n,bool first,int[] works)
            {
                JArray Slice(string key,int length)=>new JArray(Enumerable.Range(n*length,length).Select(i=>Get(key,i)));
                double Tariff(int step)=>At(info["stance"],Row(Law("TARIFF"),step)*8);
                var row=new JObject{["types"]=Slice("leader",8),["retire"]=Slice("retire",8),["low"]=Tariff(0),["high"]=Tariff(2)};
                if(first)return row;
                var year=tradeYear??=new NativeWorld.NumericColumn(world,state["trade"]?["book"]?["year"]);
                double Total(int g,bool export)
                {
                    double sum=0;
                    if(g>=0)for(int m=0;m<N;m++)sum+=year.At(((export?m:n)*N+(export?n:m))*K+g);
                    return sum;
                }
                double weightedJobs=0,imports=0,incoming=0,outgoing=0,heads=0,deaths=0,owe=0,own=0,service=0,shortRing=0,longRing=0;
                bool arable=false;
                var byGood=new double[K];
                if(state["trade"]?["book"]?["year"] is JObject marker &&
                    world.Column(marker) is double[] values && (long)N*N*K<=values.Length)
                {
                    // Walk contiguous partner rows. Each good still accumulates
                    // in ascending partner order before summing across goods.
                    for(int m=0;m<N;m++)
                    {
                        int start=(n*N+m)*K;
                        for(int g=0;g<K;g++)byGood[g]+=values[start+g];
                    }
                }
                else for(int g=0;g<K;g++)byGood[g]=Total(g,false);
                for(int g=0;g<K;g++)imports+=byGood[g];
                foreach(int g in works){incoming+=byGood[g];outgoing+=Total(g,true);}
                for(int s=0;s<S;s++)if(Country(s)==n)
                {
                    double h=Heads(pin,s);heads+=h;deaths+=h*Scalar.Real(pin["deathRate"][s]);
                    weightedJobs+=h*Scalar.Real(pin["jobless"][s]);
                    arable|=Scalar.Integer(pin["arable"][s])!=0;
                    double a=0,b=0;
                    int pos=Scalar.Integer(p["grainPos"]);
                    var ring=new NativeWorld.NumericColumn(world,p["grainRing"]);
                    for(int j=0;j<60;j++)
                    {
                        int slot=s*60+(pos+599-j)%60;
                        double x=slot<0?0:ring.At(slot);
                        if(j<12)a+=x;b+=x;
                    }
                    if(h==0)h=1;shortRing+=h*a/12;longRing+=h*b/60;
                }
                if(debt!=null){owe=debt[n];own=assets[n];service=interest[n];}
                else foreach(var b in state["credit"]?["bonds"] as JArray??new JArray())
                {
                    double face=Scalar.Real(b["face"]);bool issued=Scalar.Integer(b["issuer"])==n;
                    if(issued)service+=face*(Scalar.OptionalReal(b["rate"])??0);
                    if(Scalar.Text(b["holderType"])!="bank")continue;
                    if(issued && Scalar.Integer(b["holder"])!=n)owe+=face;
                    if(!issued && Scalar.Integer(b["holder"])==n)own+=face;
                }
                int tech=0,size=data["techs"]?["rows"].Count()??0;
                for(int i=0;i<size;i++)tech+=(int)At(state["nations"]["tech"],n*size+i);
                int grain=Scalar.OptionalInteger(data["goods"]["index"]["grain"])??-1;
                row["tech"]=tech;row["imports"]=imports;row["worksIn"]=incoming;row["worksOut"]=outgoing;
                row["arable"]=arable;row["owe"]=owe;row["own"]=own;row["service"]=service;
                row["clout"]=Get("clout",n*8+3);
                row["open"]=Scalar.Real(row["clout"])>=.4&&LawOpen(world,n,Law("ECONOMIC_SYSTEM"),3);
                row["grainIn"]=grain<0?0:byGood[grain];row["grainOut"]=Total(grain,true);row["jobless"]=heads>0?weightedJobs/heads:0;
                row["mortality"]=heads>0?deaths/heads:0;row["revenue"]=At(state["nations"]["revenueYear"],n);
                row["land"]=LawAt(n,"LAND_REFORM");row["press"]=LawAt(n,"PRESS");row["combination"]=LawAt(n,"COMBINATION");
                row["ratio"]=longRing>0?shortRing/longRing:1;row["grain"]=Slice("grainYear",4);row["years"]=p["grainN"];
                return row;
            }
            public void Draw(JArray reasons,JObject pin,bool first,int only=-1)
            {
                var rng=world.Random["politics"];
                singleDraw=only>=0;
                if(!first&&!singleDraw)PrepareBonds();
                var works=first?Array.Empty<int>():data["buildings"]["rows"]
                    .Where(b=>Scalar.OptionalInteger(data["classMap"][Scalar.Text(b["id"])])==2 && b["output"]!=null)
                    .Select(b=>Scalar.OptionalInteger(data["goods"]["index"][Scalar.Text(b["output"])])??-1).Where(i=>i>=0).Distinct().ToArray();
                JObject Single()
                {
                    var row=LeaderInputs(pin,only,first,works);
                    if(!first)
                    {
                        foreach(int step in new[]{0,2})
                        {
                            int law=Row(Law("TARIFF"),step);
                            double value=Get("calc",only*8*Scalar.Integer(info["nL"])+law);
                            if(value!=127)row[step==0?"low":"high"]=value;
                        }
                        row["worksOut"]=0;
                    }
                    return row;
                }
                var result=GroupLeaders.Run(new JObject{["first"]=first,["groups"]=8,["week"]=week,
                    ["nations"]=only>=0?new JArray(Single()):new JArray(Enumerable.Range(0,N).Select(n=>LeaderInputs(pin,n,first,works))),
                    ["tech"]=data["techs"]!=null && state["nations"]["tech"]!=null,["leader"]=c["LEADER"],["laws"]=c["L"],
                    ["rng"]=new JArray(rng.Capture())});
                int ri=0,si=0;
                var rules=(JArray)result["rules"];var seats=(JArray)result["seats"];
                for(int n=0;n<N;n++)
                {
                    if(only>=0 && only!=n)continue;
                    while(only<0 && ri<rules.Count && Scalar.Integer(rules[ri][0])==n)
                    {
                        var r=rules[ri++];int g=Scalar.Integer(r[1]),lg=Scalar.Integer(r[2]);bool changed=false;
                        for(int j=0;j<Scalar.Integer(info["nSteps"][lg]);j++)
                        {
                            int i=(n*8+g)*Scalar.Integer(info["nL"])+Row(lg,j);double v=At(r[4],j,127);
                            if(Get("calc",i)!=v){Put("calc",i,v);changed=true;}
                        }
                        if(changed)reasons.Add(new JObject{["week"]=week,["kind"]="politics",["actor"]=Actor(n,g),["act"]="want",
                            ["target"]=new JObject{["type"]="lawGroup",["id"]=c["LG_IDS"][lg]},["amount"]=Scalar.Flag(r[3])?1:0,
                            ["because"]=new JArray(new JObject{["factor"]="test",["value"]=r[3]})});
                    }
                    while(si<seats.Count && (only>=0||Scalar.Integer(seats[si][0])==n))
                    {
                        var seat=seats[si++];int g=Scalar.Integer(seat[1]),next=Scalar.Integer(seat[2]),i=n*8+g;
                        // One fit draw and one retirement draw per occupied seat.
                        rng.NextU32();rng.NextU32();Put("retire",i,Scalar.Integer(seat[3]));
                        var name=c["LEADER_NAMES"][g][next];
                        if(!first && Get("governance",n)==1 && Get("headGroup",n)==g && Exists(p["rulers"]))
                        {
                            Appoint(world,n,g);p["rulers"][n]["ideology"]=name;
                        }
                        if(Get("leader",i)==next)continue;
                        Put("leader",i,next);
                        if(!first)reasons.Add(new JObject{["week"]=week,["kind"]="politics",["actor"]=Actor(n,g),["act"]="leader",
                            ["target"]=new JObject{["type"]="leader",["id"]=name},["amount"]=next,
                            ["because"]=new JArray(new JObject{["factor"]="fit",["value"]=seat[4]})});
                    }
                }
                if(!rng.Capture().SequenceEqual(result["rng"].Values<uint>()))throw new InvalidOperationException("Leader draw count changed");
            }
        }
    }
}
