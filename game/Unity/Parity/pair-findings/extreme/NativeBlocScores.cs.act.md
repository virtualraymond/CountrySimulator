# NativeBlocScores.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeBlocScores.cs`
- JavaScript reference: `core/politics/blocs.js`
- Model: claude-opus-5-5 (high effort); 20064 tokens in, 15238 out, about $0.39
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

1. **Cohesion: memoise `Organized(n)` per call** (algorithmic complexity / hot-path). The best-producer loop used to evaluate `Organized(w,n)` for every good and every nation. Each evaluation costs four JSON lookups plus a string compare. A lazy per-nation cache cuts this from `goods×count` evaluations to at most `count`. Nations are still first evaluated in the original order. Estimated 5–30× on `Cohesion`, and `Ask` calls `Cohesion` (unmeasured).
2. **Hoist invariant JSON token lookups out of the per-state loops** (data layout / hoisting). Affected: `w.State["states"]["nation"]` in the `Resistance` population loop and the `Cohesion` production loop, `w.State["dims"]["nStates"]` in the `Cohesion` loop condition, and `w.State["markets"]["band"]` in the goods loop. Each is now fetched once. Each fetch is guarded so it only happens when the original would have done it. Estimated 1.3–2× on those loops, which dominate `Resistance` and therefore `Advantage`, `Invite` and `Ask` (unmeasured).
3. **Cohesion: memoise `GdpGold(n)` per call** (caching). Bloc members were evaluated twice, once in the organised total and once in the member share. Summation order and arithmetic are unchanged. Estimated up to ~2× on the GDP-share part (unmeasured).
4. **Remove LINQ and closures** (allocations). Replaced `Where`, `Select`, `Append`, `DefaultIfEmpty`, `Min`, `Sum` and `Range` in `Cohesion`, the `Select` in `Advantage`, and `Values<int>().Contains` in `Resistance` with plain loops. The loops use identical sequential double arithmetic and identical Min semantics: NaN is sticky, sequential `<`, and the appended 0 comes last, so signed zeros behave the same. Estimated 1.1–1.3× and fewer GC allocations per call (unmeasured).
5. **`Dependency(w)` fetched once per `Resistance` call instead of once per bloc; `DepMult(b)` computed once per bloc; `Size(w)` hoisted in `Advantage`** (hoisting). `Dependency` is fetched lazily, on first need, so it is called at the same moment as before. Small gain (unmeasured).

## 2. Risks

- The `GdpGold`, `DepMult`, `Dependency` and `Organized` memoisation assumes these functions are pure within a single call. They only read world data and nothing is mutated between the original repeated calls, so results are identical under that assumption.
- The hand-written Min follows the .NET Framework/Mono LINQ behaviour, which evaluates every element and keeps NaN once seen. .NET Core's LINQ stops evaluating at the first NaN. The returned values are identical either way. The only difference is whether later `NumberAt` or `dep[...]` reads happen after a NaN; these are plain reads.
- Otherwise none.

## 3. Optimised file

```csharp
using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using static Ledger.Simulation.NativeDiplomacy;

namespace Ledger.Simulation
{
    public static partial class NativeBlocs
    {
        static bool Organized(NativeWorld w,int n)
        {
            var row=w.Data["nations"]["rows"][n];
            return Scalar.OptionalFlag(row["playable"])!=false && Scalar.Text(row["id"])!="unclaimed";
        }
        static int Week(NativeWorld w)=>Scalar.Integer(w.State["week"]);
        static string Id(NativeWorld w,int n)=>Scalar.Text(w.Data["nations"]["rows"][n]["id"]);
        static JObject Actor(NativeWorld w,int n)=>n<0?null:new JObject{["type"]="nation",["id"]=Id(w,n)};

        // Same enumeration as token.Values<int>().Contains(v), without the LINQ wrapper.
        static bool HasInt(JToken arr,int v)
        {
            foreach(int m in arr.Values<int>()) if(m==v) return true;
            return false;
        }

        // Lazily memoised Organized(w,n): 0 unknown, 1 organised, 2 not.
        static bool OrgCached(NativeWorld w,sbyte[] org,int n)
        {
            sbyte s=org[n];
            if(s==0){ s=Organized(w,n)?(sbyte)1:(sbyte)2; org[n]=s; }
            return s==1;
        }

        // Lazily memoised GdpGold(w,n) (indices outside the table are not cached).
        static double GdpCached(NativeWorld w,double[] gdp,bool[] have,int n)
        {
            if((uint)n>=(uint)gdp.Length) return GdpGold(w,n);
            if(!have[n]){ gdp[n]=GdpGold(w,n); have[n]=true; }
            return gdp[n];
        }

        static double Resistance(NativeWorld w,int t,int leader=-1,JObject details=null)
        {
            var d=w.State["diplo"];
            int count=Size(w);
            double sum=0,pop=0;
            var border=Borders(w);
            var dep=false?Dependency(w):default;
            bool haveDep=false;
            foreach(JObject b in d["blocs"])
            {
                int l=Scalar.Integer(b["leader"]);
                if(t==l || !Organized(w,l)) continue;
                double c=Scalar.Real(b["cohesion"]),mult=c>=80?1.2:c>=60?1.1:c>=40?1:c>=20?.8:.5;
                int i=t*count+l;
                if(!haveDep){ dep=Dependency(w); haveDep=true; }
                double depValue=dep[i],depMult=DepMult(b),depAmt=200*depValue*(1+depMult);
                int member=HasInt(b["members"],t)?300:0,edge=border[i]!=0?150:0,agreement=At(w,d["agree"],i)>=1?300:0;
                double total=(100+member+depAmt+edge+agreement)*mult;
                sum+=total;
                if(details!=null&&leader==l)
                {
                    var lines=new JArray();
                    if(depMult>0) lines.Add("Trade League principle: Foreign investment +50%");
                    details["gen"]=new JObject{["base"]=100,["member"]=member,["dep"]=Hundredth(depAmt),["depValue"]=Hundredth(depValue),
                        ["depLines"]=lines,["border"]=edge,["agreement"]=agreement,["mult"]=Hundredth(mult),["total"]=Hundredth(total)};
                    details["target"]=total;
                }
            }
            var people=w.Column<double>(w.State["households"]["pop"]);
            int nPeople=people.Length;
            if(nPeople>0)
            {
                var nations=w.State["states"]["nation"];
                for(int i=0;i<nPeople;i++) if(At(w,nations,i)==t) pop+=people[i];
            }
            double res=(25+25*Math.Min(100,pop*1000/1e6))*Math.Max(0,1+ResistanceLaws(w,t));
            if(details!=null)
            {
                details["target"]=Hundredth(1000*(Scalar.OptionalReal(details["target"])??0)/(res+sum));
                details["resistance"]=Hundredth(res);
                details["own"]=Hundredth(1000*res/(res+sum));
            }
            return 1000*res/(res+sum);
        }
        static double Advantage(NativeWorld w,int l,int t)
        {
            var d=w.State["diplo"];
            var leverage=w.Column<double>(d["leverage"]);
            double top=Resistance(w,t);
            int count=Size(w);
            foreach(var b in d["blocs"])
            {
                int rival=Scalar.Integer(b["leader"]);
                if(rival!=l) top=Math.Max(top,leverage[rival*count+t]);
            }
            return leverage[l*count+t]-top;
        }
        static double Cohesion(NativeWorld w,JObject bloc,int extra=-1,JObject parts=null)
        {
            int l=Scalar.Integer(bloc["leader"]),count=Size(w),goods=Scalar.Integer(w.State["dims"]["nGoods"]);
            var members=bloc["members"].Values<int>().ToList();
            if(extra>=0&&!members.Contains(extra)) members.Add(extra);
            string capital=Scalar.Text(w.Data["nations"]["rows"][l]["capital"]);
            int cap=capital==null?-1:Scalar.OptionalInteger(w.Data["states"]["index"][capital])??-1;
            var made=new double[count*goods];
            var output=w.Column<double>(w.State["flows"]["made"]);
            int nStates=Scalar.Integer(w.State["dims"]["nStates"]);
            if(nStates>0)
            {
                var stateNation=w.State["states"]["nation"];
                for(int s=0;s<nStates;s++)
                {
                    int n=At(w,stateNation,s);
                    if(cap<0&&n==l) cap=s;
                    if(n>=0)
                    {
                        int mo=n*goods,so=s*goods;
                        for(int g=0;g<goods;g++) made[mo+g]+=output[so+g];
                    }
                }
            }
            var org=new sbyte[count];
            int shortage=0,top=0;
            JToken band=(cap>=0&&goods>0)?w.State["markets"]["band"]:null;
            for(int g=0;g<goods;g++)
            {
                if(cap>=0&&At(w,band,cap*goods+g)==1) shortage++;
                double best=0;
                int leader=-1;
                for(int n=0;n<count;n++)
                {
                    if(OrgCached(w,org,n))
                    {
                        double v=made[n*goods+g];
                        if(v>best){ best=v; leader=n; }
                    }
                }
                if(members.Contains(leader)) top++;
            }
            var gdp=new double[count];
            var gdpHave=new bool[count];
            double total=0;
            for(int n=0;n<count;n++) if(OrgCached(w,org,n)) total+=GdpCached(w,gdp,gdpHave,n);
            double share=0;
            if(total>0)
            {
                double ms=0;
                for(int k=0;k<members.Count;k++) ms+=GdpCached(w,gdp,gdpHave,members[k]);
                share=ms/total;
            }
            var rel=w.Column(w.State["diplo"]["rel"]);
            // others.Select(rel).Append(0).Min() with LINQ Min semantics (sequential '<', NaN sticky)
            double worst=0;
            bool any=false;
            for(int k=0;k<members.Count;k++)
            {
                int n=members[k];
                if(n==l) continue;
                double x=NativeWorld.NumberAt(rel,n*count+l);
                if(!any){ worst=x; any=true; }
                else if(x<worst||double.IsNaN(x)) worst=x;
            }
            if(!any) worst=0;
            else if(0<worst) worst=0;
            var dep=Dependency(w);
            // others.Select(dep).DefaultIfEmpty(3.5).Min()
            double dependence=3.5;
            any=false;
            for(int k=0;k<members.Count;k++)
            {
                int n=members[k];
                if(n==l) continue;
                double x=dep[n*count+l];
                if(!any){ dependence=x; any=true; }
                else if(x<dependence||double.IsNaN(x)) dependence=x;
            }
            if(parts!=null)
            {
                parts["base"]=15;
                parts["short"]=-5*shortage;
                parts["top"]=3*top;
                parts["gdp"]=Hundredth(50*share);
                parts["relations"]=Hundredth(worst);
                parts["dependence"]=Hundredth(50*(dependence-3.5)/5);
                parts["members"]=-members.Count;
                parts["nShort"]=shortage;
                parts["nTop"]=top;
                parts["share"]=Hundredth(share);
                parts["worstRel"]=Hundredth(worst);
                parts["worstDep"]=Hundredth(dependence);
            }
            return Math.Min(100,Math.Max(0,15-5*shortage+3*top+50*share+worst+50*(dependence-3.5)/5-members.Count));
        }
        static JObject Invite(NativeWorld w,int l,int t)
        {
            var mine=Member(w,t);
            bool member=Scalar.OptionalInteger(mine?["leader"])==l;
            double adv=Advantage(w,l,t)+(member?200:0);
            double leverage=Math.Min(200,Math.Max(member?-200:0,.5*adv));
            double ownC=Scalar.OptionalReal(mine?["cohesion"])??50,c=Scalar.Real(Led(w,l)["cohesion"]);
            double own=mine==null?0:-(ownC-50)*(ownC<20?2:ownC<40?1.5:1);
            double term=(c-50)*(c<20?4:c<40?2:1)*(member?2:1);
            return new JObject{["score"]=-100+leverage+own+term,["adv"]=adv-(member?200:0),
                ["parts"]=new JObject{["base"]=-100,["leverage"]=leverage,["own"]=own,["bloc"]=term}};
        }
        static double Ask(NativeWorld w,int l,int t,JObject parts=null)
        {
            var bloc=Led(w,l);
            double c=Scalar.Real(bloc["cohesion"]);
            double loss=Math.Min(0,(Cohesion(w,bloc,t)-c)*2*(c<=20?5:c<=40?2:1));
            double min=Math.Max(30000,Math.Min(GdpGold(w,l),GdpGold(w,t)));
            int count=Size(w),goods=Scalar.Integer(w.State["dims"]["nGoods"]);
            double trade=0;
            if(w.State["trade"]?["book"]?["year"] is JObject y)
            {
                var values=w.Column<double>(y);
                int a=(l*count+t)*goods,b=(t*count+l)*goods;
                for(int g=0;g<goods;g++) trade+=values[a+g]+values[b+g];
            }
            double rel=NativeWorld.NumberAt(w.Column(w.State["diplo"]["rel"]), l*count+t);
            double dep=Dependency(w)[t*count+l];
            double leverage=Math.Max(0,Math.Min(200,.5*Advantage(w,l,t))),commerce=Math.Min(50,50000*(trade/52)/min);
            double relations=rel>=80?100:rel>=50?50:0,dependence=dep>1?Math.Min(50,25*(dep-1)):Math.Max(-50,50*(dep-1));
            if(parts!=null)
            {
                parts["base"]=-100;
                parts["leverage"]=leverage;
                parts["cohesion"]=loss;
                parts["trade"]=commerce;
                parts["relations"]=relations;
                parts["dependence"]=dependence;
            }
            return -100+leverage+loss+commerce+relations+dependence;
        }
    }
}
```