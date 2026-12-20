# NativePoliticsCloutLeaders.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePoliticsCloutLeaders.cs`
- JavaScript reference: `core/politics/groups.js`
- Model: claude-opus-5-5 (high effort); 22992 tokens in, 29014 out, about $0.67
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

Ranked from largest to smallest expected gain. All speedups are estimates and unmeasured.

1. **State bucketing (algorithmic).** The original calls `Country(s)` for every state twice per nation: once in the main loop and once in `Jobless`. That is 2·N·S calls. Now it runs once per state per `Draw`, and each nation walks only its own pre-bucketed states in ascending order. Expected about 2N× fewer `Country` calls; roughly 5–20× on the state-scan overhead for many nations (unmeasured).
2. **Bond facts parsed once per `Draw` (data layout / caching).** Each nation re-read and re-parsed every bond: `face`, `issuer`, `holderType`, `holder` and the `credit/bonds` lookup. Now each bond is parsed once, in the original per-field order, on the first nation's pass. `rate` is still parsed lazily, only by the issuing nation. Expected about N× on the bond section (unmeasured).
3. **Ring loop hoisting (hot path).** `Scalar.Integer(p["grainPos"])` was looked up and parsed 60 times per state; it is now parsed once per draw at the same first-use point. The `j<12` branch is split into two loops with identical additions. Expected about 1.5–2× on the ring loop (unmeasured).
4. **Heads computed once per state (hot path).** `Jobless` recomputed `Heads` for every state, P `At` calls each. The values are now buffered from the main loop and reused. The `pin["heads"]`, `pin["deathRate"]`, `pin["arable"]` and `pin["jobless"]` lookups are hoisted. Expected about 2× on heads work (unmeasured).
5. **Trade totals memoised per nation (caching).**
   - `Total` re-evaluated `state["trade"]?["book"]?["year"]` on every call; it is now evaluated once.
   - Import totals for works goods and the grain good were summed twice; they are now cached per good, with the same values and the same summation order.
   - Expected about 1.3–2× on the trade section (unmeasured).
6. **Per-draw invariants cached (hoisting).** Tech row count (LINQ `Count()`), grain goods index, the tariff `Row(Law("TARIFF"),step)` values and `info["nL"]` are each evaluated once, lazily at their original first-use point. In the rule loop, `info["nSteps"][lg]` is hoisted out of the loop condition. Expected small–moderate gain (unmeasured).
7. **Allocations (LINQ/closures removed).**
   - `Slice`, the works-goods pipeline (`Where`/`Select`/`Distinct`), the nations `Enumerable.Range`/`Select`, and the `new[]{0,2}` array in `Single` are replaced by plain loops.
   - The JSON tokens produced are the same (`JValue` Float/Integer), in the same order.
   - Expected minor gain: fewer GC allocations per draw (unmeasured).

## 2. Risks

1. **Purity assumption.** Results and saved output are identical provided `Country`, `At`, `Get`, `Row` and `Law` are pure reads. All `LeaderInputs` calls run before any `Put`/`Appoint`, and the cache is cleared before `GroupLeaders.Run` and in a `finally`.
2. **Exception order for `Country`.** If `Country(s)` itself throws for some state, it now throws before the heads/deathRate reads of earlier states instead of interleaved with them. The exception is the same; only the point it is raised differs.
3. **Not done (needs other files).** A larger gain would come from replacing the string-keyed `Get("grainRing"/"clout"/"calc",…)` and `JToken` `At(...)` reads with typed `double[]`/`int[]` views on `NativeWorld`. That needs changes to the helpers defined in other partial files, so it was left out.

## 3. Optimised file

```csharp
using System;
using System.Collections.Generic;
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
            // Per-Draw read cache. Valid only while LeaderInputs rows are being gathered (no world mutation happens then).
            sealed class LeaderDrawCache
            {
                public int[] StateStart,StateList;
                public double[] HeadsBuf;
                public bool GrainPosReady;public int GrainPos;
                public bool YearReady;public JToken Year;
                public double[] InVal,OutVal;public bool[] InHave,OutHave;
                public bool BondsReady;public JArray Bonds;public LeaderBond[] BondFacts;
                public bool TechReady;public int TechSize;
                public bool GrainReady;public int Grain;
                public bool TariffLowReady,TariffHighReady;public int TariffLow,TariffHigh;
            }
            struct LeaderBond
            {
                public bool Parsed,Bank,RateParsed;
                public double Face,Rate;
                public int Issuer,Holder;
            }
            LeaderDrawCache leaderDrawCache;

            double Heads(JObject pin,int s)
            {
                double total=0;
                for(int j=0;j<P;j++)total+=At(pin["heads"],s*P+j);
                return total;
            }
            double Jobless(JObject pin,int n)
            {
                double jobs=0,heads=0;
                for(int s=0;s<S;s++)if(Country(s)==n)
                {
                    double h=Heads(pin,s);jobs+=h*Scalar.Real(pin["jobless"][s]);heads+=h;
                }
                return heads>0?jobs/heads:0;
            }
            JToken Nation(int n)=>data["nations"]["rows"][n]["id"];
            JObject Actor(int n,int g)=>new JObject{["type"]="group",["id"]=c["G"][g],["nation"]=Nation(n)};

            double LeaderHeads(JToken heads,int s)
            {
                double total=0;
                for(int j=0;j<P;j++)total+=At(heads,s*P+j);
                return total;
            }

            JArray LeaderSlice(string key,int start,int length)
            {
                var a=new JArray();
                for(int i=start,end=start+length;i<end;i++)a.Add(Get(key,i));
                return a;
            }

            int LeaderTariffRow(LeaderDrawCache cache,int step)
            {
                if(step==0)
                {
                    if(!cache.TariffLowReady){cache.TariffLow=Row(Law("TARIFF"),0);cache.TariffLowReady=true;}
                    return cache.TariffLow;
                }
                if(step==2)
                {
                    if(!cache.TariffHighReady){cache.TariffHigh=Row(Law("TARIFF"),2);cache.TariffHighReady=true;}
                    return cache.TariffHigh;
                }
                return Row(Law("TARIFF"),step);
            }

            double LeaderTariff(LeaderDrawCache cache,int step)
            {
                var stance=info["stance"];
                return At(stance,LeaderTariffRow(cache,step)*8);
            }

            int[] LeaderStates(LeaderDrawCache cache,int n,out int from,out int count)
            {
                int nn=N;
                if((uint)n<(uint)nn)
                {
                    if(cache.StateStart==null)
                    {
                        int states=S;
                        var owner=new int[states>0?states:0];
                        var start=new int[nn+1];
                        for(int s=0;s<states;s++){int o=Country(s);owner[s]=o;if((uint)o<(uint)nn)start[o+1]++;}
                        for(int i=0;i<nn;i++)start[i+1]+=start[i];
                        var list=new int[start[nn]];
                        var fill=new int[nn];
                        Array.Copy(start,fill,nn);
                        for(int s=0;s<states;s++){int o=owner[s];if((uint)o<(uint)nn)list[fill[o]++]=s;}
                        cache.StateStart=start;cache.StateList=list;
                    }
                    from=cache.StateStart[n];count=cache.StateStart[n+1]-from;
                    return cache.StateList;
                }
                var own=new List<int>();
                for(int s=0;s<S;s++)if(Country(s)==n)own.Add(s);
                from=0;count=own.Count;
                return own.ToArray();
            }

            void LeaderResetTotals(LeaderDrawCache cache)
            {
                int k=K>0?K:0;
                if(cache.InVal==null||cache.InVal.Length!=k)
                {
                    cache.InVal=new double[k];cache.OutVal=new double[k];
                    cache.InHave=new bool[k];cache.OutHave=new bool[k];
                }
                else
                {
                    Array.Clear(cache.InHave,0,k);Array.Clear(cache.OutHave,0,k);
                }
            }

            double LeaderTotal(LeaderDrawCache cache,int n,int g,bool export)
            {
                if(!cache.YearReady){cache.Year=state["trade"]?["book"]?["year"];cache.YearReady=true;}
                var year=cache.Year;
                if(g<0)return 0;
                bool memo=g<cache.InHave.Length;
                if(memo)
                {
                    if(export){if(cache.OutHave[g])return cache.OutVal[g];}
                    else if(cache.InHave[g])return cache.InVal[g];
                }
                double sum=0;
                int nn=N,kk=K;
                for(int m=0;m<nn;m++)sum+=At(year,((export?m:n)*nn+(export?n:m))*kk+g);
                if(memo)
                {
                    if(export){cache.OutVal[g]=sum;cache.OutHave[g]=true;}
                    else{cache.InVal[g]=sum;cache.InHave[g]=true;}
                }
                return sum;
            }

            JObject LeaderInputs(JObject pin,int n,bool first,int[] works)
            {
                var cache=leaderDrawCache??new LeaderDrawCache();
                var row=new JObject{["types"]=LeaderSlice("leader",n*8,8),["retire"]=LeaderSlice("retire",n*8,8),
                    ["low"]=LeaderTariff(cache,0),["high"]=LeaderTariff(cache,2)};
                if(first)return row;
                LeaderResetTotals(cache);
                double imports=0,incoming=0,outgoing=0,heads=0,deaths=0,owe=0,own=0,service=0,shortRing=0,longRing=0;
                bool arable=false;
                for(int w=0;w<works.Length;w++)
                {
                    int g=works[w];
                    incoming+=LeaderTotal(cache,n,g,false);outgoing+=LeaderTotal(cache,n,g,true);
                }
                for(int g=0;g<K;g++)imports+=LeaderTotal(cache,n,g,false);

                int[] list=LeaderStates(cache,n,out int from,out int count);
                if(cache.HeadsBuf==null||cache.HeadsBuf.Length<count)cache.HeadsBuf=new double[Math.Max(count,S>0?S:0)];
                var hs=cache.HeadsBuf;
                JToken headsTok=pin["heads"],deathTok=pin["deathRate"],arableTok=pin["arable"];
                for(int k=0;k<count;k++)
                {
                    int s=list[from+k];
                    double h=LeaderHeads(headsTok,s);hs[k]=h;heads+=h;deaths+=h*Scalar.Real(deathTok[s]);
                    arable|=Scalar.Integer(arableTok[s])!=0;
                    if(!cache.GrainPosReady){cache.GrainPos=Scalar.Integer(p["grainPos"]);cache.GrainPosReady=true;}
                    int pos=cache.GrainPos,ring=s*60;
                    double a=0,b=0;
                    for(int j=0;j<12;j++)
                    {
                        double x=Get("grainRing",ring+(pos+599-j)%60);
                        a+=x;b+=x;
                    }
                    for(int j=12;j<60;j++)
                    {
                        double x=Get("grainRing",ring+(pos+599-j)%60);
                        b+=x;
                    }
                    if(h==0)h=1;shortRing+=h*a/12;longRing+=h*b/60;
                }

                if(!cache.BondsReady)
                {
                    cache.Bonds=state["credit"]?["bonds"] as JArray;
                    cache.BondFacts=new LeaderBond[cache.Bonds?.Count??0];
                    cache.BondsReady=true;
                }
                var bonds=cache.Bonds;
                if(bonds!=null)
                {
                    var facts=cache.BondFacts;
                    int bc=bonds.Count;
                    for(int i=0;i<bc;i++)
                    {
                        ref LeaderBond f=ref facts[i];
                        if(!f.Parsed)
                        {
                            var bond=bonds[i];
                            f.Face=Scalar.Real(bond["face"]);
                            f.Issuer=Scalar.Integer(bond["issuer"]);
                            if(f.Issuer==n){f.Rate=Scalar.OptionalReal(bond["rate"])??0;f.RateParsed=true;}
                            f.Bank=Scalar.Text(bond["holderType"])=="bank";
                            if(f.Bank)f.Holder=Scalar.Integer(bond["holder"]);
                            f.Parsed=true;
                        }
                        else if(f.Issuer==n && !f.RateParsed)
                        {
                            f.Rate=Scalar.OptionalReal(bonds[i]["rate"])??0;f.RateParsed=true;
                        }
                        double face=f.Face;bool issued=f.Issuer==n;
                        if(issued)service+=face*f.Rate;
                        if(!f.Bank)continue;
                        if(issued && f.Holder!=n)owe+=face;
                        if(!issued && f.Holder==n)own+=face;
                    }
                }

                if(!cache.TechReady){cache.TechSize=data["techs"]?["rows"].Count()??0;cache.TechReady=true;}
                int tech=0,size=cache.TechSize;
                if(size>0)
                {
                    var techTok=state["nations"]["tech"];
                    int baseIndex=n*size;
                    for(int i=0;i<size;i++)tech+=(int)At(techTok,baseIndex+i);
                }
                if(!cache.GrainReady){cache.Grain=Scalar.OptionalInteger(data["goods"]["index"]["grain"])??-1;cache.GrainReady=true;}
                int grain=cache.Grain;
                row["tech"]=tech;row["imports"]=imports;row["worksIn"]=incoming;row["worksOut"]=outgoing;
                row["arable"]=arable;row["owe"]=owe;row["own"]=own;row["service"]=service;
                row["clout"]=Get("clout",n*8+3);
                row["open"]=Scalar.Real(row["clout"])>=.4&&LawOpen(world,n,Law("ECONOMIC_SYSTEM"),3);
                row["grainIn"]=LeaderTotal(cache,n,grain,false);row["grainOut"]=LeaderTotal(cache,n,grain,true);
                {
                    double jobs=0,jh=0;var joblessTok=pin["jobless"];
                    for(int k=0;k<count;k++)
                    {
                        int s=list[from+k];double h=hs[k];
                        jobs+=h*Scalar.Real(joblessTok[s]);jh+=h;
                    }
                    row["jobless"]=jh>0?jobs/jh:0;
                }
                row["mortality"]=heads>0?deaths/heads:0;row["revenue"]=At(state["nations"]["revenueYear"],n);
                row["land"]=LawAt(n,"LAND_REFORM");row["press"]=LawAt(n,"PRESS");row["combination"]=LawAt(n,"COMBINATION");
                row["ratio"]=longRing>0?shortRing/longRing:1;row["grain"]=LeaderSlice("grainYear",n*4,4);row["years"]=p["grainN"];
                return row;
            }

            int[] LeaderWorks()
            {
                IEnumerable<JToken> rows=data["buildings"]["rows"];
                if(rows==null)throw new ArgumentNullException("source");
                var classMap=data["classMap"];
                JToken goodsIndex=null;bool goodsReady=false;
                var list=new List<int>();var seen=new HashSet<int>();
                foreach(var b in rows)
                {
                    if(Scalar.OptionalInteger(classMap[Scalar.Text(b["id"])])==2 && b["output"]!=null)
                    {
                        if(!goodsReady){goodsIndex=data["goods"]["index"];goodsReady=true;}
                        int i=Scalar.OptionalInteger(goodsIndex[Scalar.Text(b["output"])])??-1;
                        if(i>=0 && seen.Add(i))list.Add(i);
                    }
                }
                return list.ToArray();
            }

            public void Draw(JArray reasons,JObject pin,bool first,int only=-1)
            {
                var rng=world.Random["politics"];
                var works=first?Array.Empty<int>():LeaderWorks();
                JObject Single()
                {
                    var row=LeaderInputs(pin,only,first,works);
                    if(!first)
                    {
                        {
                            int law=Row(Law("TARIFF"),0);
                            double value=Get("calc",only*8*Scalar.Integer(info["nL"])+law);
                            if(value!=127)row["low"]=value;
                        }
                        {
                            int law=Row(Law("TARIFF"),2);
                            double value=Get("calc",only*8*Scalar.Integer(info["nL"])+law);
                            if(value!=127)row["high"]=value;
                        }
                        row["worksOut"]=0;
                    }
                    return row;
                }
                JArray Nations()
                {
                    leaderDrawCache=new LeaderDrawCache();
                    try
                    {
                        if(only>=0)return new JArray(Single());
                        var all=new JArray();
                        for(int n=0;n<N;n++)all.Add(LeaderInputs(pin,n,first,works));
                        return all;
                    }
                    finally{leaderDrawCache=null;}
                }
                var result=GroupLeaders.Run(new JObject{["first"]=first,["groups"]=8,["week"]=week,
                    ["nations"]=Nations(),
                    ["tech"]=data["techs"]!=null && state["nations"]["tech"]!=null,["leader"]=c["LEADER"],["laws"]=c["L"],
                    ["rng"]=new JArray(rng.Capture())});
                int ri=0,si=0;
                var rules=(JArray)result["rules"];var seats=(JArray)result["seats"];
                int nL=0;bool nLReady=false;
                for(int n=0;n<N;n++)
                {
                    if(only>=0 && only!=n)continue;
                    while(only<0 && ri<rules.Count && Scalar.Integer(rules[ri][0])==n)
                    {
                        var r=rules[ri++];int g=Scalar.Integer(r[1]),lg=Scalar.Integer(r[2]);bool changed=false;
                        int steps=Scalar.Integer(info["nSteps"][lg]);
                        var vals=r[4];
                        for(int j=0;j<steps;j++)
                        {
                            if(!nLReady){nL=Scalar.Integer(info["nL"]);nLReady=true;}
                            int i=(n*8+g)*nL+Row(lg,j);double v=At(vals,j,127);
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
```