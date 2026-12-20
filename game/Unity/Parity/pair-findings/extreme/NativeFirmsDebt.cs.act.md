# NativeFirmsDebt.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeFirmsDebt.cs`
- JavaScript reference: `core/finance/firms.js`
- Model: claude-opus-5-5 (high effort); 33391 tokens in, 14089 out, about $0.42
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

# NativeFirmsDebt.cs: optimisation of the debt, bankruptcy and scrap paths

## Changes

Ranked by expected gain. All estimates are unmeasured.

1. **`Bankrupt`: loan-id split (algorithmic).** The old code checked every remaining loan id against the picked ids with a linear `ids.Contains`, which is O(n·m). It now uses a `HashSet<long>`, which is O(n+m). The original `Values<long>()` conversion is kept, so ids convert exactly as before. Expected ~m× faster on that step; ~1.3–2× on the whole function for buildings with many loans.
2. **`Debts` (allocations / hot path).** The LINQ `Select`/`Where`/`ToArray` chain is replaced by one loop into a pre-sized array, and an empty loan list returns a shared empty array. This removes the iterator objects, the closure, the growth buffers and the copy. It is called from `HeldSettle` every week for every bank-held share, and from bankrupt and scrap. Expected ~2–4× on this helper.
3. **`Bankrupt`: LINQ removed (allocations).** The `pick` filter, the `financed` filter, the two `Sum` calls and the `new[]{"book","cash"}` array are replaced by loops and unrolled code.
   - The two filters are fused into one pass.
   - Sums are still sequential, start at 0 and add in the same order, so the doubles are bit-identical.
   - `D(sh,"lv")` is still read before the sum, as before.
   - Expected ~1.5–2× on that block.
4. **`DownsizeLevel` (algorithmic + allocations).** `OrderByDescending(...).First()` was a full stable sort plus key buffers, O(n log n). It is now a single linear max scan, O(n).
   - The scan uses `double.CompareTo`, so ties go to the first share and NaN ranks lowest, exactly as the stable descending sort did.
   - An empty list still throws `InvalidOperationException`.
   - Expected ~2–3× on the selection.
5. **`HeldSettle`: lambda/`FirstOrDefault` removed (allocations).** The held-share search and `loans.FirstOrDefault()` are now plain loops and index checks. `NormShares` is still called first, and `shares[0]` is still evaluated only as the fallback. `Multi(bd)` is hoisted out of the repayment loop, as JS computes `multi` once. Expected ~1.2–1.5×.
6. **`TakeOver` (hoisting).** `Multi(bd)`, the fiscal/line test and `Scalar.Integer(bd["state"])` are computed once per call instead of per share or per loan. Expected ~1.1–1.3×.
7. **`Force` (hoisting).** `Multi(bd)` is evaluated once instead of twice (JS also computes `sub` once). Small gain.
8. **`Scrap` (allocations).** The removal-key array is a `static readonly` field, so it is no longer allocated on every call. Negligible gain.

## Risks

- **Hoisting `Multi(bd)` (changes 5, 6, 7):** this assumes `NativeFinance.BankOp` and `NativeMoney.Pay` never add or remove entries in `bd["shares"]`. If they did, a `Multi` re-read mid-loop in the old code could differ. The JS reference computes `multi` once per call, so the hoisted form matches the reference.
- **Hoisting the fiscal test (change 6):** this assumes `Pay`, `BookPaid` and `BankOp` never create or remove `w.State["fiscal"]` during the call. That object is a world-setup field.
- **Larger options left out** (they need changes in other files):
  - A typed loan store (an array indexed by id instead of `JObject` loans looked up via `LoanById`).
  - Typed share structs instead of `JObject` shares.
  
  Either would give order-of-magnitude gains but would change the serialized world layout.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeFirms
    {
        static readonly JObject[] NoDebts = new JObject[0];
        static readonly string[] ScrapKeys = {"shares","bankHeld","heldBy","heldSince","moth","hold"};

        static double Owed(JObject loan) => Math.Max(0,D(loan,"principal"))+Math.Max(0,D(loan,"arrears"));
        static JObject[] Debts(NativeWorld w,JObject h)
        {
            var ids=Loans(h);
            int c=ids.Count;
            if (c==0) return NoDebts;
            var buf=new JObject[c]; int k=0;
            foreach (var id in ids)
            {
                var l=LoanById(w,id);
                if (Owed(l)>0) buf[k++]=l;
            }
            if (k==0) return NoDebts;
            if (k!=c) Array.Resize(ref buf,k);
            return buf;
        }
        static bool Multi(JObject b) => b["shares"] is JArray s && s.Count>1;
        public static JObject EnsureOverdraft(NativeWorld w,int b,JObject sh=null)
        {
            var bd=Building(w,b); int n=Host(w,bd);
            if (Col(w,w.State["nations"]["banking"],n,1)==0 || !(w.State["credit"] is JObject credit)) return null;
            if (!Multi(bd)) sh=null;
            foreach (var id in Loans(sh??bd))
            {
                var l=LoanById(w,id);
                if (Scalar.Text(l?["kind"])=="overdraft") return l;
            }
            double rate=Col(w,w.State["central"]?["on"],n)!=0 ? Col(w,w.State["central"]["rate"],n) : D(w.State["continent"],"rate",.05);
            double conf=Col(w,w.State["banks"]?["conf"],n,60);
            long next=Scalar.Long(credit["nextId"]);
            credit["nextId"]=next+1;
            var loan=new JObject {["id"]=next,["bank"]=n,["kind"]="overdraft",["bType"]=1,["bId"]=b,["cur"]=n,
                ["principal"]=0,["arrears"]=0,["rate"]=rate+.02+.04*(1-Math.Max(0,Math.Min(100,conf))/100),
                ["weekly"]=0,["start"]=Week(w),["missedMonths"]=0,["foreign"]=false};
            ((JArray)credit["loans"]).Add(loan);
            if (!Has(bd["loanIds"])) bd["loanIds"]=new JArray();
            Loans(bd).Add(next);
            if (sh!=null) Loans(sh).Add(next);
            return loan;
        }
        static void Force(NativeWorld w,JArray reasons,JObject scratch,int b,JObject sh)
        {
            var bd=Building(w,b);
            bool multi=Multi(bd);
            double cash=D(multi?sh:bd,"cash");
            if (cash>=0) return;
            var l=EnsureOverdraft(w,b,sh);
            if (l==null) return;
            NativeFinance.BankOp(w,reasons,scratch,Scalar.Integer(l["bank"]),0,1,b,-cash,l);
            if (multi) sh["cash"]=0;
        }
        public static double HeldSettle(NativeWorld w,JArray reasons,JObject scratch,int b,double avail,double reserve,JObject sh=null)
        {
            var bd=Building(w,b); var shares=NormShares(w,bd);
            JObject h=sh;
            if (h==null)
            {
                JToken found=null;
                foreach (var s in shares)
                {
                    if (Has(s["heldBy"])) { found=s; break; }
                }
                h=(JObject)(found??shares[0]);
            }
            var loans=Debts(w,h);
            bool multi=Multi(bd);
            if (avail<0)
            {
                var l=loans.Length>0?loans[0]:EnsureOverdraft(w,b,h);
                if (l!=null)
                {
                    NativeFinance.BankOp(w,reasons,scratch,Scalar.Integer(l["bank"]),0,1,b,-avail,l);
                    if (multi) h["cash"]=D(h,"cash")-avail;
                }
                return 0;
            }
            double sweep=avail-reserve;
            for (int i=0;i<loans.Length;i++)
            {
                if (sweep<=0) break;
                var l=loans[i];
                double x=Math.Min(sweep,Owed(l));
                NativeFinance.BankOp(w,reasons,scratch,Scalar.Integer(l["bank"]),2,1,b,x,l);
                sweep-=x;
                if (multi) h["cash"]=D(h,"cash")-x;
            }
            return 0;
        }
        static double TakeOver(NativeWorld w,JArray reasons,JObject scratch,int b,bool all,JObject only=null)
        {
            var bd=Building(w,b); var shares=NormShares(w,bd);
            int line=NativePublicFinance.LineOf(w,bd);
            bool multi=Multi(bd);
            bool book=line>=0 && Has(w.State["fiscal"]);
            int state=0; bool stateRead=false;
            double paid=0;
            foreach (JObject s in shares)
            {
                if (Scalar.Integer(s["type"])!=4 || Has(s["heldBy"]) || (only!=null && only!=s)) continue;
                int n=Scalar.Integer(s["id"]); var mark=multi?s:bd; double hole=-D(mark,"cash");
                if (hole>0)
                {
                    NativeMoney.Pay(w,4,n,1,b,hole);
                    if (multi) s["cash"]=0;
                    if (book) NativePublicFinance.BookPaid(w,n,line,hole);
                    paid+=hole;
                    if (mark["unpaid"]!=null) mark["unpaid"]=0;
                }
                foreach (var id in Loans(s).ToArray())
                {
                    var l=LoanById(w,id); double x=all?Owed(l):Math.Max(0,D(l,"arrears"));
                    if (x<=0) continue;
                    NativeMoney.Pay(w,4,n,1,b,x);
                    if (book)
                    {
                        if (!stateRead) { state=Scalar.Integer(bd["state"]); stateRead=true; }
                        NativePublicFinance.BookSpend(w,n,line,x,state);
                    }
                    NativeFinance.BankOp(w,reasons,scratch,Scalar.Integer(l["bank"]),2,1,b,x,l);
                    paid+=x;
                }
            }
            return paid;
        }
        static void Bankrupt(NativeWorld w,JArray reasons,JObject scratch,int b,JObject sh)
        {
            var bd=Building(w,b); var shares=NormShares(w,bd); int week=Week(w);
            if (Has(sh["heldBy"]) || !shares.Contains(sh)) return;
            if (Scalar.Integer(sh["type"])==4)
            {
                double paid=TakeOver(w,reasons,scratch,b,false,sh); int n=Scalar.Integer(sh["id"]);
                sh["missedMonths"]=0; sh["arrearsWeek"]=-1;
                Note(w,reasons,"nation",n,"takeover",bd,paid,new JArray(Factor("missed_months",3),Factor("treasury_cash",Col(w,w.State["nations"]["treasury"],n))));
                SyncOwner(bd,week);
                return;
            }
            ReconcileCash(bd); Force(w,reasons,scratch,b,sh);
            var loans=Debts(w,sh);
            if (loans.Length>0)
            {
                double debt=0;
                for (int i=0;i<loans.Length;i++) debt+=Owed(loans[i]);
                Note(w,reasons,"bank",Scalar.Integer(loans[0]["bank"]),"bankrupt",bd,debt,new JArray(Factor("missed_months",D(sh,"missedMonths")),
                    Factor("debt",debt),Factor("book",D(sh,"book")),Factor("bank_holds",1)));
                int start=week-new GameDate(week).WeekOfMonth;
                var buf=new JObject[loans.Length]; int pc=0;
                for (int i=0;i<loans.Length;i++)
                {
                    var l=loans[i];
                    if (D(l,"arrears")>0 || Scalar.Text(l["kind"])=="overdraft" || D(l,"arrWeek",-1)>=start) buf[pc++]=l;
                }
                JObject[] pick;
                if (pc==0) pick=loans;
                else { if (pc!=buf.Length) Array.Resize(ref buf,pc); pick=buf; }
                double total=D(sh,"lv");
                int financedCount=0; double financedSum=0;
                for (int i=0;i<pick.Length;i++)
                {
                    var l=pick[i];
                    if (Scalar.Text(l["kind"])!="overdraft") { financedCount++; financedSum+=Math.Min(D(l,"lv",total),total); }
                }
                double lv=financedCount==0?total:Math.Min(total,Math.Max(1,financedSum));
                BuildingMetrics.Put(bd,BuildingMetrics.Field.LossWeeks,0);
                var held=sh;
                if (lv<total)
                {
                    held=NewShare(Scalar.Integer(sh["type"]),Scalar.Integer(sh["id"]),lv);
                    held["book"]=D(sh,"book")*(lv/total); sh["book"]=D(sh,"book")-D(held,"book");
                    held["cash"]=D(sh,"cash")*(lv/total); sh["cash"]=D(sh,"cash")-D(held,"cash");
                    sh["lv"]=total-lv;
                    var ids=new long[pick.Length];
                    for (int i=0;i<pick.Length;i++) ids[i]=Scalar.Long(pick[i]["id"]);
                    held["loanIds"]=new JArray(ids);
                    var set=new HashSet<long>(ids);
                    var keep=new JArray();
                    foreach (long id in Loans(sh).Values<long>()) if (!set.Contains(id)) keep.Add(id);
                    sh["loanIds"]=keep;
                    for (int i=0;i<pick.Length;i++) { var l=pick[i]; if (Has(l["lv"])) l["lv"]=Math.Min(D(l,"lv"),lv); }
                    shares.Add(held);
                }
                held["heldBy"]=pick[0]["bank"]; held["heldSince"]=week;
            }
            sh["missedMonths"]=0; sh["arrearsWeek"]=-1;
            SyncOwner(bd,week);
        }
        static double WriteOff(NativeWorld w,JArray reasons,JObject scratch,JObject h)
        {
            double lost=0;
            var debts=Debts(w,h);
            for (int i=0;i<debts.Length;i++)
            {
                var l=debts[i];
                double amount=Owed(l);
                NativeFinance.WriteOff(w,reasons,scratch,l,amount,"scrap");
                lost+=amount;
            }
            return lost;
        }
        public static void Scrap(NativeWorld w,JArray reasons,JObject scratch,int b)
        {
            var bd=Building(w,b); var shares=NormShares(w,bd);
            ReconcileCash(bd); TakeOver(w,reasons,scratch,b,true);
            foreach (JObject s in shares) Force(w,reasons,scratch,b,s);
            double cap=D(bd,"capacity"), lost=WriteOff(w,reasons,scratch,bd);
            bd["loanIds"]=new JArray();
            for (int i=0;i<ScrapKeys.Length;i++) bd.Remove(ScrapKeys[i]);
            bd["closed"]=true; BuildingMetrics.PutCount(bd,BuildingMetrics.Field.Run,0); bd["capacity"]=0; bd["mothballed"]=false;
            OwnerNote(w,reasons,bd,"scrap",lost,new JArray(Factor("capacity",cap),Factor("built",D(bd,"built")),Factor("debt",lost)));
        }
        public static void DownsizeLevel(NativeWorld w,JArray reasons,JObject scratch,int b)
        {
            var bd=Building(w,b); var shares=NormShares(w,bd);
            ReconcileCash(bd);
            double empty=Empty(bd), lv=D(bd,"levels"), lost=0;
            if (shares.Count==0) throw new InvalidOperationException("Sequence contains no elements");
            var best=shares[0]; double bestLv=D(best,"lv");
            for (int i=1;i<shares.Count;i++)
            {
                var s=shares[i]; double v=D(s,"lv");
                if (v.CompareTo(bestLv)>0) { best=s; bestLv=v; }
            }
            var sh=(JObject)best;
            bd["capacity"]=Math.Max(0,D(bd,"capacity")-1); bd["built"]=D(bd,"built")-1; bd["levels"]=lv-1;
            if (D(bd,"foundingLevels")>lv-1) bd["foundingLevels"]=lv-1;
            if (D(bd,"moth")>D(bd,"capacity")) bd["moth"]=bd["capacity"];
            if (Multi(bd))
            {
                sh["book"]=D(sh,"book")-D(sh,"book")/D(sh,"lv"); sh["lv"]=D(sh,"lv")-1;
                if (D(sh,"lv")<=0)
                {
                    TakeOver(w,reasons,scratch,b,true,sh); Force(w,reasons,scratch,b,sh);
                    lost=WriteOff(w,reasons,scratch,sh);
                    sh["loanIds"]=new JArray(); sh.Remove();
                }
            }
            else bd["book"]=D(bd,"book")-D(bd,"book")/lv;
            SyncOwner(bd,Week(w)); NormShares(w,bd);
            if (scratch!=null) scratch["prod"]=null;
            OwnerNote(w,reasons,bd,"downsize",lost,new JArray(Factor("empty_levels",empty),Factor("levels",lv-1)),Scalar.Integer(sh["id"]));
        }
        public static bool Foreclose(NativeWorld w,JArray reasons,JObject scratch,int i,JArray because=null)
        {
            var site=(JObject)w.State["sites"][i];
            if (Flag(site,"done") || Flag(site,"abandoned") || Flag(site,"foreclosed") || (Scalar.OptionalInteger(site["ownerType"])??3)!=3) return false;
            var l=LoanById(w,site["loanId"]); double debt=Owed(l);
            if (debt<=0) return false;
            double back=Math.Min(debt,Math.Max(0,D(site,"cash"))); int n=Scalar.Integer(l["bank"]);
            if (back>0) NativeFinance.BankOp(w,reasons,scratch,n,2,6,i,back,l);
            bool retool=Has(site["retool"]);
            if (!retool) { site["foreclosed"]=true; site["bank"]=n; }
            var why=because==null?new JArray():new JArray(because);
            why.Add(Factor("debt",debt)); why.Add(Factor("repaid",back)); why.Add(Factor(retool?"method_switch":"bank_takes_site",1));
            Note(w,reasons,"bank",n,"foreclose",site,debt,why,"site");
            return true;
        }
        public static void AbandonSite(NativeWorld w,JArray reasons,JObject scratch,int i)
        {
            var site=(JObject)w.State["sites"][i];
            if (Flag(site,"done")) return;
            var l=LoanById(w,site["loanId"]); double debt=Owed(l);
            if (debt>0) NativeFinance.WriteOff(w,reasons,scratch,l,debt,"abandon");
            if (D(site,"cash")>0) NativeTrade.PayAcross(w,reasons,scratch,6,i,Scalar.OptionalInteger(site["ownerType"])??3,Scalar.Integer(site["owner"]),D(site,"cash"));
            site["done"]=true; site["abandoned"]=true;
            Note(w,reasons,"bank",Scalar.OptionalInteger(l?["bank"])??Scalar.Integer(site["nation"]),"abandon",site,debt,new JArray(Factor("debt",debt),Factor("book",D(site,"cost"))),"site");
        }
    }
}
```