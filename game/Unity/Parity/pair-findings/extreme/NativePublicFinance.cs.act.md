# NativePublicFinance.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePublicFinance.cs`
- JavaScript reference: `core/fiscal/budget.js`
- Model: claude-opus-5-5 (high effort); 15565 tokens in, 13630 out, about $0.33
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

This file has no order-of-magnitude hotspot. The weekly cost sits mostly in callees in other files (`HhPayIn`, `PayAcross`, `InterestWeek`, `Works`, `Privatization`). The safe gains inside this file are listed below, largest expected gain first. All speedups are estimates and unmeasured.

1. **Projects: cache the nation-level speed factors once per nation** (area: hot-path restructuring / caching).
   - **Reason:** `NativeBlocs.Fx(w,n,"buildSpeed")` and `V(state["bureau"],"s",n)` were evaluated for every project. Each call does string-keyed JSON/column lookups.
   - **How:** both factors are now computed lazily the first time each nation is reached. The call order on that first evaluation is unchanged.
   - **Floating point:** `speed` is still `buildMult*(1+fx)*(1+.10*b)`, multiplied left to right as before, so the result is bit-identical.
   - **Expected gain:** about 1.5–3× on the per-project loop when nations have several projects.

2. **Projects and month-end Loans: remove finished entries in one batch** (area: algorithmic complexity).
   - **Reason:** each `JToken.Remove()` does a linear `IndexOf` plus a list shift, so k removals from an array of n entries cost O(n·k).
   - **How:** removed tokens are collected during the loop. In a `finally` block they are compacted out of the same `JArray` in one O(n) pass. The compaction keeps the order and the token identities (cleared tokens are re-added without cloning).
   - **Exceptions:** because the compaction runs in `finally`, an exception thrown mid-loop still leaves exactly the already-dropped entries removed, as before.
   - **Single removal:** when only one entry is dropped, a plain `Remove()` is used.
   - **Expected gain:** about 1× in normal weeks; 10×+ for the removal part in weeks where many projects finish or many loans clear.

3. **Projects: read `Scalar.Text(p["kind"])` once for completed projects** (area: allocations / repeated parsing).
   - **Expected gain:** negligible (fewer than 1% of the loop).

4. **Left unchanged:**
   - `Run`: its loops are already linear, and the month-end grouping is already a single pass.
   - The Loans `V(nat,"treasury",d)` lookup: `V`'s default semantics are defined in another file, so replacing it with a cached array could change results.
   - Per-state `buildMult` caching: each project mostly has its own state, so there is little to gain.

## Risks

1. **Per-nation factor cache:** results could differ only if `HhPayIn`, `BookSpend`, `BookSite` or `Notice` changed bloc effects or the bureau column partway through the projects loop. None of them plausibly does; the values are identical otherwise.
2. **Batched removal:** while the loop runs, entries marked for removal stay in `f["projects"]` / `f["govLoans"]` until the loop ends. This is only observable if a callee reads those arrays mid-loop: `HhPayIn`, `NativeBlocs.Fx` or `Notice` for projects, `PayAcross` for loans. Final saved contents and order are identical.

## Optimised file

```csharp
using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePublicFinance
    {
        public static void FiscalWeekly(NativeWorld w,JArray reasons,JObject scratch)
        {
            if(w.State["fiscal"] is JObject) new Week(w,reasons,scratch).Run();
        }

        sealed partial class Week
        {
            public void Run()
            {
                var wf=D(f,"wf");
                var wages=new NativeWorld.NumericColumn(w,labour["wage"]);
                for(int s=0;s<ns;s++) wf[s]=wages.At(s*np+hands);
                Transactions.AdvanceServices(w,7-(Scalar.OptionalInteger(state["institutionDays"])??0),true);
                Taxes();
                Budget();
                Levies();
                Obligations();
                Projects();
                Loans();
                var interest=new double[nn];
                for(int n=0;n<nn;n++) BookSpend(w,n,9,interest[n]=InterestWeek(w,n));
                if(date.MonthEnd)
                {
                    // Both passes use the same ownership map. Keep source order within each nation.
                    var districts=new List<int>[nn];
                    var offers=new List<JObject>[nn];
                    for(int n=0;n<nn;n++) districts[n]=new List<int>();
                    for(int s=0;s<ns;s++)
                    {
                        int n=Nation(s);
                        if((uint)n<(uint)nn) districts[n].Add(s);
                    }
                    foreach(JObject building in buildings)
                        if(Scalar.OptionalInteger(building["saleNation"]) is int n && (uint)n<(uint)nn)
                            (offers[n]??=new List<JObject>()).Add(building);
                    Unemployment(districts);
                    for(int n=0;n<nn;n++)
                    {
                        NativePublicServices.Works(w,reasons,scratch,n,(date.Month+1)%12,districts[n]);
                        NativePrivatization.Run(w,reasons,scratch,n,offers);
                    }
                    for(int n=0;n<nn;n++) Repay(n);
                }
                if(f["issueOrders"] is JArray orders && orders.Count>0)
                {
                    var pending=orders.ToArray();
                    orders.Clear();
                    foreach(var x in pending)
                        NativeCurrency.Issue(w,reasons,scratch,Scalar.Integer(x["nation"]),Scalar.Real(x["face"]),Scalar.Text(x["kind"]),"named");
                }
                Close(interest);
            }

            JObject Notice(int n,string act,double amount)
            {
                var notice=new JObject {["week"]=week,["kind"]="budget",["actor"]=new JObject{["type"]="nation",["id"]=tables["nations"][n]["id"]},
                    ["act"]=act,["amount"]=amount};
                reasons.Add(notice);
                return notice;
            }

            sealed class FinanceTokenRefEq : IEqualityComparer<JToken>
            {
                public static readonly FinanceTokenRefEq Instance=new FinanceTokenRefEq();
                public bool Equals(JToken a,JToken b)=>ReferenceEquals(a,b);
                public int GetHashCode(JToken t)=>System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(t);
            }

            // Removes the given tokens from arr in one pass, keeping the order and identity of the rest.
            static void RemoveTokens(JArray arr,List<JToken> drop)
            {
                if(drop.Count==1) { drop[0].Remove(); return; }
                var set=new HashSet<JToken>(FinanceTokenRefEq.Instance);
                for(int i=0;i<drop.Count;i++)
                {
                    var t=drop[i];
                    if(t.Parent==arr) set.Add(t);
                    else t.Remove();
                }
                if(set.Count==0) return;
                var keep=new JToken[arr.Count-set.Count];
                int k=0;
                foreach(var t in arr) if(!set.Contains(t)) keep[k++]=t;
                arr.Clear();
                for(int i=0;i<k;i++) arr.Add(keep[i]);
            }

            void Projects()
            {
                f["queue"]??=new JArray();
                f["projects"]??=new JArray();
                var paidTotal=D(f,"statePaid",nn);
                if(!(f["stateStarted"] is JObject c)||w.Column(c).Length!=nn) f["stateStarted"]=w.AddColumn(new int[nn]);
                byte[] Flags(string name,int count)
                {
                    if(!(f[name] is JObject marker)||w.Column(marker).Length!=count) f[name]=w.AddColumn(new byte[count]);
                    return w.Column<byte>(f[name]);
                }
                var levee=Flags("levee",ns);
                var irrigation=Flags("irrigation",ns);
                var paused=Flags("worksPaused",nn);
                var auto=Flags("worksAutoPause",nn);
                var treasury=D(nat,"treasury");
                bool Paused(int n)=>paused[n]==1 || (auto[n]!=0 && treasury[n]<=0);
                void AutoPause(int n)
                {
                    if(paused[n]==1) return;
                    if(!Paused(n)) { paused[n]=0; return; }
                    if(paused[n]==2) return;
                    paused[n]=2;
                    Notice(n,"works_autopause",treasury[n]);
                }
                for(int n=0;n<nn;n++) AutoPause(n);
                var list=f["projects"];
                var snapshot=list.ToArray();
                if(snapshot.Length==0) return;
                var arr=list as JArray;
                List<JToken> drop=null;
                double[] blocK=null,bureauK=null;
                bool[] haveK=null;
                try
                {
                    for(int i=0;i<snapshot.Length;i++)
                    {
                        var p=snapshot[i];
                        int n=Scalar.Integer(p["nation"]),s=Scalar.Integer(p["state"]);
                        if(Nation(s)!=n)
                        {
                            if(arr!=null) (drop??=new List<JToken>()).Add(p); else p.Remove();
                            continue;
                        }
                        if(Paused(n)) continue;
                        double cash=treasury[n],perWeek=Scalar.Real(p["perWeek"]),weeks=Scalar.Real(p["weeks"]);
                        double buildMult=V(pol,"buildMult",s,1);
                        if(haveK==null) { haveK=new bool[nn]; blocK=new double[nn]; bureauK=new double[nn]; }
                        if(!haveK[n])
                        {
                            double bk=1+NativeBlocs.Fx(w,n,"buildSpeed");
                            double rk=1+.10*V(state["bureau"],"s",n);
                            blocK[n]=bk; bureauK[n]=rk; haveK[n]=true;
                        }
                        double speed=buildMult*blocK[n]*bureauK[n];
                        double bill=On(p["splitPay"]) && speed>weeks?perWeek*(weeks/speed):perWeek;
                        double due=auto[n]!=0?Math.Min(cash,bill):bill;
                        if(due<bill) p["splitPay"]=true;
                        double paid=NativeMoney.HhPayIn(w,4,n,s,due,"heads");
                        if(paid==cash) treasury[n]=0;
                        AutoPause(n);
                        BookSpend(w,n,6,paid,s);
                        BookSite(w,n,paid);
                        paidTotal[n]+=paid;
                        weeks=paid>=bill && weeks<=speed?0:weeks-speed*(paid/perWeek);
                        NativeWorld.Put(p,"weeks",weeks);
                        if(weeks>0) continue;
                        string kind=Scalar.Text(p["kind"]);
                        if(kind=="levee") levee[s]=1;
                        else irrigation[s]=(byte)Math.Min(255,irrigation[s]+1);
                        Notice(n,kind+"_done",Scalar.Real(p["cost"]))["where"]=new JObject{["state"]=s};
                        if(arr!=null) (drop??=new List<JToken>()).Add(p); else p.Remove();
                    }
                }
                finally
                {
                    if(drop!=null) RemoveTokens(arr,drop);
                }
            }
            void Loans()
            {
                if(!(f["govLoans"] is JArray loans)) return;
                foreach(var loan in loans)
                {
                    double pending=Scalar.OptionalReal(loan["pending"])??0;
                    if(pending<=0) continue;
                    int n=Scalar.Integer(loan["lender"]),d=Scalar.Integer(loan["borrower"]);
                    double rate=NativeCurrency.BorrowRate(w,d);
                    NativeWorld.Put(loan,"rate",rate);
                    double got=NativeTrade.PayAcross(w,reasons,scratch,4,n,4,d,pending,"redeem");
                    var reason=Reason(n,"lend_abroad",pending,("rate",rate),("years",Scalar.Real(loan["months"])/12));
                    reason["kind"]="lend";
                    reason["target"]=new JObject{["type"]="nation",["id"]=tables["nations"][d]["id"]};
                    loan["pending"]=0; NativeWorld.Put(loan,"owed",got); NativeWorld.Put(loan,"orig",got); loan["start"]=week;
                }
                if(!date.MonthEnd) return;
                var snapshot=loans.ToArray();
                List<JToken> drop=null;
                try
                {
                    for(int i=0;i<snapshot.Length;i++)
                    {
                        var loan=snapshot[i];
                        int n=Scalar.Integer(loan["lender"]),d=Scalar.Integer(loan["borrower"]);
                        double owed=Scalar.Real(loan["owed"]),interest=owed*Scalar.Real(loan["rate"])/12;
                        owed+=interest;
                        double due=interest+Scalar.Real(loan["orig"])/Scalar.Real(loan["months"]);
                        double paid=Math.Min(due,Math.Min(owed,Math.Max(0,V(nat,"treasury",d))));
                        if(paid>0)
                        {
                            NativeTrade.PayAcross(w,reasons,scratch,4,d,4,n,paid,"redeem");
                            double interestPaid=Math.Min(paid,interest);
                            BookSpend(w,d,9,interestPaid);
                            NativeMoney.NoteTreasuryOut(w,d,interestPaid);
                            owed-=paid;
                        }
                        NativeWorld.Put(loan,"owed",owed);
                        loan["missed"]=paid+1e-9<due?Scalar.Integer(loan["missed"])+1:0;
                        if(owed<=1e-9) (drop??=new List<JToken>()).Add(loan);
                    }
                }
                finally
                {
                    if(drop!=null) RemoveTokens(loans,drop);
                }
            }
        }
    }
}
```