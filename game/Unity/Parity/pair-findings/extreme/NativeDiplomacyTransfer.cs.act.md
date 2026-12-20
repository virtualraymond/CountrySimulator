# NativeDiplomacyTransfer.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeDiplomacyTransfer.cs`
- JavaScript reference: `core/politics/transfer.js`
- Model: claude-opus-5-5 (high effort); 8934 tokens in, 21726 out, about $0.47
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

Ranked by expected gain. All speedups are estimates and unmeasured.

1. **`Neighbours`: road/rail adjacency index built once per instance.** Area: algorithmic complexity and data layout. Before, every call scanned every leg row, converting tokens to text and testing modes. Now the leg table is scanned once into an id → adjacent-ids dictionary, and `tables["states"].IndexOf` results are memoised. Each later call does O(degree) work instead of O(legs). `LandState` drops from O(S·L) to O(L + S·deg). Estimate: 10–100× on `LandState` (unmeasured).
2. **`CanMove` / `LandState`: removed the O(S²) path.** Area: algorithmic complexity and hoisting. `Enumerable.Range(0,S).Count(...) > 1` scanned all states every time. It now stops at the second owned state. `LandState` also computes the "owns more than one state" test, `Capital(n)` and `fiscal.capital[n]` lazily, once per call, in the original short-circuit order. Estimate: 5–50× on `LandState`, about 2–10× on `CanMove` (unmeasured).
3. **`LandState`: smaller loop savings.** Area: hot-path restructuring. The nations column token and `S` are read once instead of on every iteration. The current best state's population is cached so `Read(pop,best)` is not repeated. The neighbour membership test is a plain loop instead of LINQ `Contains`. Estimate: 1.5–2× on the remaining loop (unmeasured).
4. **`Move`: removed LINQ and temporary collections.** Area: allocations. `Skip`/`Take`/`ToList`, `Where`/`Concat`/`ToArray` and `Where` filters feeding `new JArray(...)` are replaced with direct loops. The amount buffers are now flat arrays. The edge-case handling of `Skip`/`Take` (negative or past-the-end ranges) is reproduced exactly. Estimate: 1.5–3× on `Move` bookkeeping (unmeasured).
5. **`Claims`/`Power`: per-claim `GdpGold` memo.** Area: caching. `Power(a)` and `Power(b)` usually ask for the same allies' GDP, and nothing is mutated between the two calls. Each nation's value is now computed at most once per claim, and `N` is hoisted out of the loop. Estimate: up to 2× on `Claims` (unmeasured).
6. **`Move` loan loop: per-loan invariants hoisted.** Area: hoisting. `Fx(n,m)`, the building/site `JArray` lookups and the two bank columns are each fetched once, lazily, instead of once per loan. Estimate: 1.2–2× on that loop (unmeasured).

## 2. Risks

- **Change 6 (bank columns):** this assumes `w.Column<double>(banks["loans"/"foreign"])` returns the same live array on repeated calls. The existing code already depends on this when it writes `treasury`, `cash` and `debt` in place. If `Column` returned a fresh copy per call, totals could differ.
- **Change 5 (GDP memo):** this assumes `GdpGold(w,g)` is a pure read. Nothing is mutated between the two `Power` calls of a claim, so the memo only lasts within one claim.
- **Changes 1–3 (fewer calls):** these assume `Read`, `Capital`, `IndexOf` and `Scalar.Text` have no side effects. The edits call some of them fewer times or in a different order, so a side effect or exception from one of them could happen at a different point.
- **No other behavioural changes.** Ownership changes after a `Move` are still seen, because only the static leg/state-id topology is cached and owners are always read live.

## 3. Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeDiplomacy
    {
        // Static-topology caches (tables do not change during the lifetime of an instance).
        Dictionary<string,List<string>> landAdj;
        List<string> landAdjNull;
        Dictionary<string,int> stateIndexMemo;

        int Owner(int s)=>(int)Read(state["states"]["nation"],s);
        int S=>Scalar.Integer(state["dims"]["nStates"]);
        double Fx(int a,int b)=>a==b?1:Read(nations["par"],a,1)/Read(nations["par"],b,1);

        bool CanMove(int s,int m)
        {
            JToken nat=state["states"]["nation"];
            int n=(int)Read(nat,s);
            return m>=0 && m<N && m!=n && OwnsMoreThanOne(nat,n)
                && Capital(n)!=s && Read(state["fiscal"]?["capital"],n,-1)!=s;
        }

        bool OwnsMoreThanOne(JToken nat,int n)
        {
            int nS=S;
            if(nS<0) throw new ArgumentOutOfRangeException("count");
            int count=0;
            for(int i=0;i<nS;i++)
                if((int)Read(nat,i)==n && ++count>1) return true;
            return false;
        }

        static bool IsLandModes(JArray modes)
        {
            foreach(var x in modes)
            {
                string t=Scalar.Text(x);
                if(t=="road" || t=="rail") return true;
            }
            return false;
        }

        static void AddAdj(Dictionary<string,List<string>> adj,ref List<string> nul,string key,string other)
        {
            if(other==null) return;
            List<string> list;
            if(key==null)
            {
                if(nul==null) nul=new List<string>();
                list=nul;
            }
            else if(!adj.TryGetValue(key,out list))
            {
                list=new List<string>();
                adj.Add(key,list);
            }
            list.Add(other);
        }

        void BuildLandAdjacency()
        {
            var adj=new Dictionary<string,List<string>>();
            List<string> nul=null;
            foreach(var r in tables.Rows("legs"))
            {
                if(r["modes"] is JArray modes && !IsLandModes(modes)) continue;
                string from=Scalar.Text(r["from"]);
                string to=Scalar.Text(r["to"]);
                // a state whose id == from sees "to"; a state whose id == to (and != from) sees "from"
                AddAdj(adj,ref nul,from,to);
                if(!string.Equals(from,to)) AddAdj(adj,ref nul,to,from);
            }
            landAdj=adj;
            landAdjNull=nul;
        }

        int StateIndex(string id)
        {
            if(stateIndexMemo==null) stateIndexMemo=new Dictionary<string,int>();
            int i;
            if(!stateIndexMemo.TryGetValue(id,out i))
            {
                i=tables["states"].IndexOf(id);
                stateIndexMemo[id]=i;
            }
            return i;
        }

        int[] Neighbours(int s)
        {
            string id=Scalar.Text(tables["states"][s]["id"]);
            if(landAdj==null) BuildLandAdjacency();
            List<string> others;
            if(id==null) others=landAdjNull;
            else landAdj.TryGetValue(id,out others);
            if(others==null || others.Count==0) return Array.Empty<int>();
            JToken nat=null;
            bool ownKnown=false;
            int own=0;
            List<int> found=null;
            for(int k=0;k<others.Count;k++)
            {
                int i=StateIndex(others[k]);
                if(i<0) continue;
                if(nat==null) nat=state["states"]["nation"];
                int o=(int)Read(nat,i);
                if(o<0) continue;
                if(!ownKnown){own=(int)Read(nat,s);ownKnown=true;}
                if(o==own) continue;
                if(found==null) found=new List<int>(4);
                int pos=found.BinarySearch(o);
                if(pos<0) found.Insert(~pos,o);
            }
            return found==null?Array.Empty<int>():found.ToArray();
        }

        bool IsNeighbour(int s,int m)
        {
            var arr=Neighbours(s);
            for(int i=0;i<arr.Length;i++) if(arr[i]==m) return true;
            return false;
        }

        public static int DefectTarget(NativeWorld w,int s)
        {
            var ctx=new NativeDiplomacy(w);
            var inc=w.State["progress"]?["feed"]?["inc"];
            double own=ctx.Read(inc,ctx.Owner(s)),high=0;
            int best=-1;
            foreach(int m in ctx.Neighbours(s))
            {
                double value=ctx.Read(inc,m);
                if(value>high && (own<=0 || value>=1.25*own)){high=value;best=m;}
            }
            return best;
        }

        int LandState(int m,int n)
        {
            if(n<0 || n==m) return -1;
            double tax=Read(state["fiscal"]?["taxYear"]??nations["revenueYear"],n);
            if(Read(nations["debt"],n)<=3*tax) return -1;
            int best=-1;
            double bestPop=0;
            var pop=state["households"]["pop"];
            int nS=S;
            if(nS<=0) return -1;
            JToken nat=state["states"]["nation"];
            bool checkedM=false;
            int multi=0;
            bool capKnown=false; double cap=0;
            bool fcapKnown=false; double fcap=0;
            for(int s=0;s<nS;s++)
            {
                if((int)Read(nat,s)!=n) continue;
                // CanMove(s,m), same short-circuit order, invariants computed once
                if(!checkedM)
                {
                    if(!(m>=0 && m<N && m!=n)) return -1;
                    checkedM=true;
                }
                if(multi==0) multi=OwnsMoreThanOne(nat,n)?1:2;
                if(multi==2) return -1;
                if(!capKnown){cap=Capital(n);capKnown=true;}
                if(cap==s) continue;
                if(!fcapKnown){fcap=Read(state["fiscal"]?["capital"],n,-1);fcapKnown=true;}
                if(fcap==s) continue;
                if(!IsNeighbour(s,m)) continue;
                if(best<0){best=s;bestPop=Read(pop,s);}
                else
                {
                    double p=Read(pop,s);
                    if(p<bestPop){best=s;bestPop=p;}
                }
            }
            return best;
        }

        void LandForDebt(int m,int n)
        {
            int s=LandState(m,n);
            if(s<0) return;
            var credit=state["credit"];
            var debt=w.Column<double>(nations["debt"]);
            double gone=0;
            if(credit?["bonds"] is JArray bonds)
            {
                foreach(JObject b in bonds)
                {
                    if(Scalar.Integer(b["issuer"])!=n || Scalar.Text(b["holderType"])!="bank" || Scalar.Integer(b["holder"])!=m || Scalar.Real(b["face"])<=0) continue;
                    NativeFinance.WriteOff(w,reasons,scratch,b,Scalar.Real(b["face"]),"land_for_debt");
                    debt[n]-=Scalar.Real(b["face"]); gone+=Scalar.Real(b["face"]); b["face"]=0;
                }
                var kept=new JArray();
                foreach(var b in bonds) if(Scalar.Real(b["face"])>0) kept.Add(b);
                credit["bonds"]=kept;
            }
            if(credit?["loans"] is JArray loanRows)
                foreach(JObject loan in loanRows)
                    if(Scalar.Integer(loan["bank"])==m && Scalar.Integer(loan["bType"])==4 && Scalar.Integer(loan["bId"])==n)
                        gone+=NativeFinance.WriteOff(w,reasons,scratch,loan,Scalar.Real(loan["principal"])+Scalar.Real(loan["arrears"]),"land_for_debt");
            Reason(m,"land_for_debt",n,gone,Factor("state",tables["states"][s]["id"]),Factor("debt",debt[n]));
            Move(s,m,"land_for_debt");
        }

        void Territory(int a,string act,int s,double amount,params JObject[] why)
        {
            reasons.Add(new JObject{["week"]=week,["kind"]="diplo",["actor"]=Nation(a),["act"]=act,
                ["target"]=new JObject{["type"]="state",["id"]=tables["states"][s]["id"]},
                ["amount"]=amount,["because"]=new JArray(why)});
        }

        double Power(int n,bool defending)=>Power(n,defending,null);

        double GdpMemo(int g,double[] memo)
        {
            if(memo==null || g<0 || g>=memo.Length) return GdpGold(w,g);
            double v=memo[g];
            if(double.IsNaN(v)){v=GdpGold(w,g);memo[g]=v;}
            return v;
        }

        double Power(int n,bool defending,double[] memo)
        {
            double total=GdpMemo(n,memo);
            int nN=N;
            for(int g=0;g<nN;g++) if(g!=n && (D("ally",g*nN+n)==2 || D("ally",n*nN+g)==2 ||
                defending && D("ally",g*nN+n)==1)) total+=GdpMemo(g,memo);
            return total;
        }

        void Claims()
        {
            if(!(d["claims"] is JArray claims) || claims.Count==0) return;
            d["claims"]=new JArray();
            double[] memo=null;
            foreach(var claim in claims)
            {
                int a=Scalar.Integer(claim["claimant"]),s=Scalar.Integer(claim["state"]),b=Owner(s);
                if(a==b) continue;
                Memory(a,b,-25,260,"claim");
                int nN=N;
                if(nN>0)
                {
                    if(memo==null || memo.Length!=nN) memo=new double[nN];
                    for(int i=0;i<nN;i++) memo[i]=double.NaN;
                }
                double[] mm=nN>0?memo:null;
                double power=Power(a,false,mm),holder=Power(b,true,mm);
                double ratio=holder>0?power/holder:power>0?double.PositiveInfinity:0;
                Territory(a,"claim",s,ratio,Factor("power",power),Factor("holder_power",holder),Factor("bar",2));
                if(ratio>=2) Move(s,a,"claim");
            }
        }

        public static bool TransferState(NativeWorld w,JArray reasons,JObject scratch,int s,int m,string why)
            => new NativeDiplomacy(w,reasons,scratch).Move(s,m,why);

        bool Move(int s,int m,string why)
        {
            if(!CanMove(s,m)) return false;
            int n=Owner(s);
            var treasury=w.Column<double>(nations["treasury"]);
            var cash=w.Column<double>(state["households"]["cash"]);
            int np=cash.Length/S;
            int start=s*np;
            // reproduce cash.Skip(start).Take(np) exactly
            int skip=start<0?0:start;
            int hcount=cash.Length-skip;
            if(hcount<0) hcount=0;
            if(hcount>np) hcount=np;
            if(np<=0) hcount=0;

            var buildingList=new List<JObject>();
            foreach(var x in state["buildings"].OfType<JObject>())
                if(Scalar.Integer(x["state"])==s) buildingList.Add(x);
            var siteList=new List<JObject>();
            if(state["sites"] is JArray siteRows)
                foreach(var t in siteRows)
                    if(t is JObject x && Scalar.Integer(x["state"])==s) siteList.Add(x);

            int nb=buildingList.Count,ns=siteList.Count;
            var holders=new JObject[nb+ns];
            for(int i=0;i<nb;i++) holders[i]=buildingList[i];
            for(int i=0;i<ns;i++) holders[nb+i]=siteList[i];

            int count=hcount+holders.Length;
            var amounts=new double[count];
            for(int i=0;i<hcount;i++) amounts[i]=cash[skip+i];
            for(int i=0;i<holders.Length;i++) amounts[hcount+i]=Scalar.Real(holders[i]["cash"]);

            double total=0;
            for(int i=0;i<count;i++)
            {
                double v=amounts[i];
                total+=v; treasury[n]+=v;
                if(i<np) cash[start+i]=0; else holders[i-np]["cash"]=0;
            }
            double k;
            if(total>0) k=NativeTrade.PayAcross(w,reasons,scratch,4,n,4,m,total,"redeem")/total;
            else if(total<0)
            {
                double send=-total/(Fx(m,n)*.995);
                NativeTrade.PayAcross(w,reasons,scratch,4,m,4,n,send,"redeem");
                k=send/-total;
            }
            else k=Fx(n,m);
            var owner=w.Column(state["states"]["nation"]);
            NativeWorld.SetNumber(owner, s, m);
            for(int i=0;i<siteList.Count;i++)
            {
                var x=siteList[i];
                x["nation"]=m;
                if(Scalar.OptionalInteger(x["owner"])==n) x["owner"]=m;
            }
            for(int i=0;i<buildingList.Count;i++)
            {
                var b=buildingList[i];
                if(b["shares"] is JArray shares && shares.Count>1)
                {
                    foreach(var sh in shares) if(Scalar.Integer(sh["id"])==n) sh["id"]=m;
                    NativeFirms.SyncOwner(b,week);
                }
                if(b["ownerNation"]==null || Scalar.OptionalInteger(b["ownerNation"])==n) b["ownerNation"]=m;
            }
            for(int i=0;i<count;i++)
            {
                double v=amounts[i]*k;
                treasury[m]-=v;
                if(i<np) cash[start+i]=v; else holders[i-np]["cash"]=v;
            }
            if(state["banks"] is JObject banks && state["credit"]?["loans"] is JArray loans)
            {
                JArray bRows=null,sRows=null;
                bool bRowsKnown=false,sRowsKnown=false;
                double[] bankLoans=null,bankForeign=null;
                bool rateKnown=false;
                double rate=0;
                foreach(var l in loans)
                {
                    if(Scalar.Integer(l["cur"])!=n) continue;
                    int type=Scalar.Integer(l["bType"]),id=Scalar.Integer(l["bId"]);
                    JArray rows=null;
                    if(type==1)
                    {
                        if(!bRowsKnown){bRows=state["buildings"] as JArray;bRowsKnown=true;}
                        rows=bRows;
                    }
                    else if(type==6)
                    {
                        if(!sRowsKnown){sRows=state["sites"] as JArray;sRowsKnown=true;}
                        rows=sRows;
                    }
                    if(rows==null || id<0 || id>=rows.Count || Scalar.Integer(rows[id]["state"])!=s) continue;
                    int lender=Scalar.Integer(l["bank"]);
                    double value=(Scalar.Real(l["principal"])+Scalar.Real(l["arrears"]))*Fx(n,lender);
                    if(lender==n || lender==m)
                    {
                        double delta=lender==n?-value:value;
                        if(bankLoans==null) bankLoans=w.Column<double>(banks["loans"]);
                        bankLoans[lender]+=delta;
                        if(bankForeign==null) bankForeign=w.Column<double>(banks["foreign"]);
                        bankForeign[lender]-=delta;
                    }
                    if(!rateKnown){rate=Fx(n,m);rateKnown=true;}
                    l["principal"]=Scalar.Real(l["principal"])*rate;l["arrears"]=Scalar.Real(l["arrears"])*rate;
                    if((Scalar.OptionalReal(l["weekly"])??0)!=0) l["weekly"]=Scalar.Real(l["weekly"])*rate;
                    l["cur"]=m;l["foreign"]=lender!=m;
                }
            }
            if(state["fiscal"]?["queue"] is JArray q)
            {
                var kept=new JArray();
                foreach(var x in q)
                    if(Scalar.OptionalInteger(x["state"])!=s || Scalar.OptionalInteger(x["nation"])==m) kept.Add(x);
                state["fiscal"]["queue"]=kept;
            }
            if(politics?["mods"] is JArray mods)
            {
                var kept=new JArray();
                foreach(var x in mods)
                    if(Scalar.OptionalInteger(x["state"])!=s || Scalar.OptionalInteger(x["nation"])!=n) kept.Add(x);
                politics["mods"]=kept;
            }
            if(politics?["queue"] is JArray pq)
            {
                var kept=new JArray();
                foreach(var x in pq)
                    if(Scalar.OptionalInteger(x["state"])!=s || Scalar.OptionalInteger(x["nation"])!=n) kept.Add(x);
                politics["queue"]=kept;
            }
            Territory(m,"transfer",s,total,Factor("why",why),Factor("from",Id(n)),Factor("fx",k));
            return true;
        }
    }
}
```