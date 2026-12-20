# ExplanationViewsWhyProblems.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ExplanationViewsWhyProblems.cs`
- JavaScript reference: `worker/why.js`
- Model: claude-opus-5-5 (high effort); 13551 tokens in, 13226 out, about $0.32
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Building losses: one profit read and one nation lookup per building** *(algorithmic / hot-path; est. 2–4× on this section, unmeasured).*
   - The original calls `Profit(b)` up to three times per losing building (in `Where`, `OrderBy` and `Sum`). Each call goes through `WeeklyAccount.Optional` and JToken access. It is now computed once per member.
   - `Get(w["states"],"nation",state)` ran once per building. It is now served from a lazy per-state cache, which also feeds the shelves loop. Many buildings share a state.
   - `GroupBy`, `ToArray`, `OrderBy` and the repeated `Count()` are replaced by one ordered dictionary grouping pass and one linear scan per group. Group order, member order, null-type grouping, the first-minimum tie rule and summation order are all kept.

2. **Shelves: single-pass accumulators instead of `GroupBy`** *(algorithmic / allocations; est. 1.5–3× on this section, unmeasured).*
   - Per-good arrays now hold count, running sum (added in the same order, from 0.0), first-maximum size and its state, plus the first-appearance order of goods. This removes the tuple list, the `GroupBy` lookup, the per-group `OrderByDescending`, two `Count()` calls and `Sum`.
   - `(int)w["dims"]["nStates"]` was re-read on every loop test. It is now read once, at the same point.
   - States of other nations are skipped using the cached nation value.

3. **`Finish`: top-6 selection instead of a full stable sort** *(algorithmic / allocations; est. 1.2–2× for `Finish`, unmeasured).*
   - Picks the greatest item by `double.CompareTo`, taking the earliest on ties. This matches the stable `OrderByDescending`, including NaN placement.
   - `make()` is still called lazily, in rank order, only for the rows shown.

4. **Hungry acts built without LINQ** *(allocations; small, est. <1.1× overall, unmeasured).*
   - A direct loop builds the array: `best` if it is a JObject, then the first two `also` entries filtered to JObjects.
   - It runs at the same time as before (inside the lazy row builder, as Problem's last argument). Adding to the JArray clones exactly as before.

## Risks

1. Caching `Get(states,"nation",s)` and computing `Profit` once per building assumes both are pure, and that `WhyRaw` (which runs between the sections) does not modify `w["states"]`. The JS reference states the Why code is read-only on the world. Results are otherwise identical.
2. Bigger possible gain, needing other files: the shelves loop still makes four `Get(m,...)` calls per state×good, each repeating a string-keyed JToken lookup. Replacing these with typed arrays requires knowing or changing `Get`'s implementation in another partial file, so it is left out.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        public PopulationViews WhyPopulation { get; set; }
        JArray WhyFamine() => PopulationTriage.Read(world,me,WhyPopulation?.Purchases);

        static JArray HungryActs(JObject x)
        {
            var acts=new JArray();
            if(x["best"] is JObject best)acts.Add(best);
            var also=x["also"] as JArray;
            if(also!=null)
            {
                int k=0;
                foreach(var a in also)
                {
                    if(k++>=2)break;
                    if(a is JObject ao)acts.Add(ao);
                }
            }
            return acts;
        }

        public JObject Problems()
        {
            var groups=new JArray();
            var result=new JObject {["week"]=w["week"],["groups"]=groups};
            if(me<0)return result;
            var items=new List<(double size,Func<JObject> make)>();
            bool[] taken=Array.Empty<bool>();
            void Finish(string id)
            {
                int n=items.Count;
                if(n>0)
                {
                    var grp=new JObject {["id"]=id,["more"]=Math.Max(0,n-6)};
                    if(taken.Length<n)taken=new bool[Math.Max(n,16)];
                    else Array.Clear(taken,0,n);
                    int k=n<6?n:6;
                    var rows=new JArray();
                    for(int r=0;r<k;r++)
                    {
                        int best=-1;
                        for(int i=0;i<n;i++)
                        {
                            if(taken[i])continue;
                            if(best<0 || items[i].size.CompareTo(items[best].size)>0)best=i;
                        }
                        taken[best]=true;
                        rows.Add(items[best].make());
                    }
                    grp["rows"]=rows;
                    groups.Add(grp);
                }
                items.Clear();
            }
            JObject Problem(string key,string icon,string title,string text,double size,string unit,string label,string reference,
                string screen,string field,string target,JArray acts=null)
            {
                var trail=(JObject)WhyRaw(reference)["trail"];
                return new JObject {["key"]=key,["icon"]=icon,["title"]=title,["text"]=text,["size"]=size,["unit"]=unit,
                    ["sizeLabel"]=label,["ref"]=reference,["trail"]=trail,["acts"]=acts??trail["acts"],
                    ["open"]=new JObject {["screen"]=screen,["args"]=new JObject{[field]=target}}};
            }

            var hungry=new HashSet<int>();
            foreach(JObject x in WhyFamine())
            {
                string id=(string)x["state"], good=(string)x["good"];
                hungry.Add(Idx("states",id));
                double amount=(double)x["hungry"];
                items.Add((amount,()=>Problem("fed:"+id,"basket",x["name"]+": hungry",(string)x["text"],amount,"heads","hungry",
                    string.IsNullOrEmpty(good)?"explain:fed:"+id:$"explain:price:{id}:{good}","population","tab","famine",
                    HungryActs(x))));
            }
            Finish("hunger");

            int ng=(int)w["dims"]["nGoods"], staple=WhyIndex("goods","grain");
            var needs=t["labourParams"]?["needs"];
            if((int?)needs?["staple"]>=0)
            {
                var first=needs["list"][(int)needs["staple"]]["items"].First;
                if((string)first?["kind"]=="good")staple=(int)first["idx"];
            }

            // lazy per-state nation cache (Get is read-only on the world)
            var states=w["states"];
            double[] natVal=Array.Empty<double>();
            bool[] natHas=Array.Empty<bool>();
            double Nation(int s)
            {
                if(s<0)return Get(states,"nation",s);
                if(s>=natHas.Length)
                {
                    int len=Math.Max(s+1,natHas.Length*2);
                    Array.Resize(ref natVal,len);
                    Array.Resize(ref natHas,len);
                }
                if(!natHas[s]){natVal[s]=Get(states,"nation",s);natHas[s]=true;}
                return natVal[s];
            }

            var m=w["markets"];
            if(m?["band"]!=null)
            {
                int nStates=(int)w["dims"]["nStates"];
                int ngA=Math.Max(0,ng);
                var cnt=new int[ngA];
                var sum=new double[ngA];
                var bestSize=new double[ngA];
                var bestS=new int[ngA];
                var order=new int[ngA];
                int nOrder=0;
                for(int s=0;s<nStates;s++)
                {
                    if(Nation(s)!=me)continue;
                    int baseI=s*ng;
                    for(int g=0;g<ng;g++)
                    {
                        int i=baseI+g;
                        if(Get(m,"band",i)<=0 || g==staple && hungry.Contains(s))continue;
                        double demand=Get(m,"demand",i);
                        if(demand<=0)continue;
                        double amount=demand*(1-Get(m,"fill",i))*Get(m,"price",i);
                        if(amount>0)
                        {
                            if(cnt[g]==0){order[nOrder++]=g;bestSize[g]=amount;bestS[g]=s;}
                            else if(amount>bestSize[g]){bestSize[g]=amount;bestS[g]=s;}
                            cnt[g]++;
                            sum[g]+=amount;
                        }
                    }
                }
                for(int k=0;k<nOrder;k++)
                {
                    int gi=order[k];
                    var g=Row("goods",gi);string id=(string)g["id"], name=(string)g["name"]??id;
                    var worst=Row("states",bestS[gi]);
                    int c=cnt[gi];
                    string place=c==1?(string)worst["name"]??(string)worst["id"]:c+" states";
                    double amount=sum[gi];
                    items.Add((amount,()=>Problem("shelves:"+id,"g-"+id,name+" short in "+place,null,amount,"money",
                        "of orders unfilled a week","explain:price:"+worst["id"]+":"+id,"market","good",id)));
                }
            }
            Finish("shelves");

            double Profit(JObject b)=>WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Profit)??0;
            var bKeys=new List<string>();
            var bMembers=new List<List<JObject>>();
            var bIndex=new Dictionary<string,int>();
            int nullIdx=-1;
            foreach(var b in w["buildings"].OfType<JObject>())
            {
                if(!NativeLabour.IsActive(b) || Nation((int)b["state"])!=me)continue;
                string type=(string)b["type"];
                int gi;
                if(type==null)
                {
                    if(nullIdx<0){nullIdx=bKeys.Count;bKeys.Add(null);bMembers.Add(new List<JObject>());}
                    gi=nullIdx;
                }
                else if(!bIndex.TryGetValue(type,out gi))
                {
                    gi=bKeys.Count;bIndex.Add(type,gi);bKeys.Add(type);bMembers.Add(new List<JObject>());
                }
                bMembers[gi].Add(b);
            }
            for(int gi=0;gi<bKeys.Count;gi++)
            {
                var members=bMembers[gi];
                string key=bKeys[gi];
                int lc=0;
                JObject worst=null;
                double worstP=0, amount=0;
                for(int j=0;j<members.Count;j++)
                {
                    var b=members[j];
                    double p=Profit(b);
                    if(p<0)
                    {
                        lc++;
                        if(worst==null || p<worstP){worst=b;worstP=p;}
                        amount+=-p;
                    }
                }
                if(lc==0)continue;
                string id=(string)worst["id"];
                string name=WhyName("buildings",key);
                int total=members.Count;
                int losersCount=lc;
                var worstB=worst;
                double amt=amount;
                items.Add((amt,()=>Problem("loss:"+key,"b-"+key,$"{name}: {losersCount} of {total} lose money",
                    "Largest loss: "+name+" in "+WhyState((int)worstB["state"]),amt,"money","lost a week",
                    "explain:bprofit:"+id,"building","building",id)));
            }
            Finish("losses");
            return result;
        }
    }
}
```