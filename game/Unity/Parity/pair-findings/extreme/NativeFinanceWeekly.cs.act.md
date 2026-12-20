# NativeFinanceWeekly.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeFinanceWeekly.cs`
- JavaScript reference: `core/stages/finance.js`
- Model: claude-opus-5-5 (high effort); 5115 tokens in, 10945 out, about $0.24
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Algorithmic: `Book.Weekly` loan scan.** Before, every bank with negative room and no backing walked the whole `Loans` array, which is O(banks × loans) per week. Now `TermBuckets()` builds per-bank lists of same-currency `"term"` loans once per `Weekly` call. It is built lazily, only if some bank needs to call loans. Each bank then visits only its own candidates, in their original order, with the same `want > Eps` early break and a live `Owed` check. The section becomes O(loans + banks). Estimated 5–50× on this section when several banks are calling, depending on bank and loan counts (unmeasured).
2. **Allocations / hot path: `LoanById`.** The `OfType` / `LastOrDefault` LINQ chain, its closure and its enumerators are replaced by a plain indexed loop over the `JArray`. It still checks every element and still returns the last match, so it gives the same result and calls `Scalar.Integer` on the same elements. `Draw` calls `LoanById` once per site loan in `Service`, which makes that path O(L²), so the constant factor matters. Non-`JArray` inputs fall back to the original LINQ path. Estimated 2–4× per call (unmeasured).
3. **Hot path: `Weekly` inner loop.** `Owed(l)` is read once per loan instead of twice. Nothing between the two reads changes the loan (`Cash`, `Borrower` and `Costs` only read). Estimated about 1.2× on the loop body (unmeasured).
4. **Hot path: `Book.Due`.** `Owed(l)` is computed once instead of twice, with the same order of evaluation and the same short-circuit. Estimated about 1.3× per call (unmeasured).
5. **Hot path: `Service`.** In the site-draw branch, the two back-to-back `Cash(type,id)` reads with nothing in between are merged into one. `Cash` is still re-read after `Draw`. Estimated a few percent (unmeasured).
6. **Allocations: `Reason`.** The LINQ `Select` and its closure are replaced by a loop that adds the factor objects to the `JArray` in the same order. The JSON produced is identical. Small gain, because this only runs on state flips (unmeasured).

## Risks

- **Change 1 assumes `bank`, `cur` and `kind` do not change on loans during `Weekly`, and that `Post` does not add or remove loans.**
  - These look like identity fields, so the assumption should hold.
  - If `Post` did add or remove loans, the original `foreach` would already throw `InvalidOperationException`, so working game data cannot rely on that.
  - Malformed entries can throw at a different moment, or throw where the original did not. This covers non-`JObject` entries, an unparsable `cur` or `kind`, and loans whose `bank` is out of range. The cause is that the buckets read these fields for all loans up front, whereas the original early `break` could skip some of them.
  - For valid data the results are identical.
- **Not done (would need wider changes):**
  - A reverse scan or an `id → loan` index for `LoanById` would give O(1) or about 2× more. A reverse scan stops evaluating `Scalar.Integer` on earlier elements, which changes error behaviour on malformed ids. An index would need invalidation hooks wherever loans are created, probably in `BankOp` or other files.
  - Caching `kind` or `arrears` across `Post`/`Draw` in `Service` was left out, because those calls may mutate the loan.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeFinance
    {
        public static JObject LoanById(NativeWorld w,int id)
        {
            if (id<0) return null;
            var loans=w.State["credit"]?["loans"];
            if (loans==null) return null;
            if (loans is JArray arr)
            {
                JObject found=null;
                int count=arr.Count;
                for (int i=0;i<count;i++)
                    if (arr[i] is JObject l && Scalar.Integer(l["id"])==id) found=l;
                return found;
            }
            return loans.OfType<JObject>().LastOrDefault(l=>Scalar.Integer(l["id"])==id);
        }
        public static double Draw(NativeWorld w,JArray reasons,JObject scratch,int siteId,double amount)
        {
            var site=w.State["sites"][siteId];
            double want=Math.Min(amount,Scalar.Real(site["credit"]));
            if (!(want>1e-9)) return 0;
            var loan=LoanById(w,Scalar.OptionalInteger(site["loanId"])??-1);
            if (loan==null) return 0;
            double got=BankOp(w,reasons,scratch,Scalar.Integer(loan["bank"]),0,6,siteId,want,loan);
            Book.Exact(site,"credit",Scalar.Real(site["credit"])-got);
            return got;
        }
        public static double ServiceDue(NativeWorld w,JObject loan) => new Book(w,null,null).Due(loan);
        public static double RoomOf(NativeWorld w,int n) => new Book(w,null,null).Room(n);
        sealed partial class Book
        {
            static double Owed(JObject l) => Scalar.Real(l["principal"])+Scalar.Real(l["arrears"]);
            static double Costs(JToken b) => b?["acct"] is JObject a ? WeeklyAccount.Read(a,WeeklyAccount.Field.Wages)+WeeklyAccount.Read(a,WeeklyAccount.Field.Inputs) : 0;
            double Instal(JObject l,bool inter=false)
            {
                if (!inter && Scalar.Text(l["kind"])!="term") return 0;
                int n=Scalar.Integer(l["bank"]);
                return LoanService.Instalment(Scalar.Real(l["principal"]),Scalar.Integer(l["start"]),Week,
                    !inter && Bank("conf")[n]<30 && !Backed(n),inter);
            }
            public double Due(JObject l)
            {
                double owed=Owed(l);
                if (!(owed>Eps) || Scalar.Integer(l["bType"])==8) return 0;
                return Scalar.Real(l["rate"])/52*owed+Scalar.Real(l["arrears"])+Instal(l);
            }
            public void Service()
            {
                for (int i=0;i<Loans.Count;i++)
                {
                    var l=(JObject)Loans[i];
                    double owed=Owed(l);
                    if (!(owed>Eps)) continue;
                    int n=Scalar.Integer(l["bank"]),type=Scalar.Integer(l["bType"]),id=Scalar.Integer(l["bId"]);
                    double interest=Scalar.Real(l["rate"])/52*owed;
                    if (type==8) { Interbank(l,id,n,interest); continue; }
                    var br=Borrower(type,id);
                    if (Scalar.Text(l["kind"])=="site" && type==6)
                    {
                        double c0=Cash(type,id);
                        if (c0<interest) Draw(w,reasons,scratch,id,interest-Math.Max(0,c0));
                    }
                    double cash=Math.Max(0,Cash(type,id)),instal=Instal(l);
                    Exact(l,"weekly",instal);
                    double pi=Math.Min(interest,cash);
                    Post(n,1,type,id,pi,l);
                    cash-=pi;
                    double pa=Math.Min(Scalar.Real(l["arrears"]),cash);
                    Post(n,2,type,id,pa,l);
                    cash-=pa;
                    if (Scalar.Text(l["kind"])=="overdraft")
                        Post(n,2,type,id,Math.Min(Scalar.Real(l["principal"]),Math.Max(0,cash-Costs(br))),l);
                    else if (instal>0)
                    {
                        double pp=Math.Min(instal,cash);
                        Post(n,2,type,id,pp,l);
                        double unpaid=instal-pp;
                        if (unpaid>Eps)
                        {
                            Exact(l,"principal",Scalar.Real(l["principal"])-unpaid);
                            Exact(l,"arrears",Scalar.Real(l["arrears"])+unpaid);
                        }
                    }
                    if (pi<interest-Eps || Scalar.Real(l["arrears"])>Eps)
                    {
                        l["arrWeek"]=Week;
                        if (br!=null) br["arrearsWeek"]=Week;
                    }
                }
            }
            void Interbank(JObject l,int n,int m,double interest)
            {
                int cur=Scalar.Integer(l["cur"]);
                double kn=Fx(cur,n),km=Fx(cur,m),instal=Instal(l,true);
                double due=Math.Min(interest+Scalar.Real(l["arrears"])+instal,Math.Max(0,Reserves(n))/kn);
                double paid=due>0?Ship(n,m,due*Par(cur))/Par(cur):0;
                double pi=Math.Min(interest,paid);
                Bank("capital")[n]-=pi*kn;
                Bank("capital")[m]+=pi*km;
                double pr=paid-pi;
                Bank("foreign")[n]+=pr*kn;
                Bank("foreign")[m]-=pr*km;
                double a=Math.Min(Scalar.Real(l["arrears"]),pr);
                Exact(l,"arrears",Scalar.Real(l["arrears"])-a);
                pr-=a;
                Exact(l,"principal",Scalar.Real(l["principal"])-instal);
                Exact(l,"arrears",Scalar.Real(l["arrears"])+(instal-Math.Min(instal,pr)));
            }
            double Lending(int n) => Bank("loans")[n]+Bank("foreign")[n]+Bank("bondsHeld")[n]+Bank("foreignBonds")[n];
            public double Room(int n)
            {
                int law=I(N["banking"],n);
                double room=0;
                if (law!=0 && Week>=I(B["freezeUntil"],n))
                {
                    double ratio=law==1?.05:.08;
                    if (law==3 && S["central"] is JObject cb && Tech(n,"T-44")) ratio*=D(cb["limitFactor"])[n];
                    double reserves=Reserves(n)+(B["issued"] is JObject issued ? D(issued)[n]:0);
                    if (ratio!=0) room=Math.Min(reserves/(law==1?.15:.25)-Bank("deposits")[n],Bank("capital")[n]/ratio-Lending(n))
                        *(.5+.5*Math.Min(100,Math.Max(0,Bank("conf")[n]))/100);
                }
                return Bank("room")[n]=room;
            }
            void Reason(string kind,int n,string act,double amount,params (string factor,double value)[] factors)
            {
                var rec=new JObject { ["week"]=Week, ["kind"]=kind, ["actor"]=new JObject { ["type"]="bank", ["id"]=n },
                    ["act"]=act, ["amount"]=amount };
                if (factors.Length>0)
                {
                    var because=new JArray();
                    for (int i=0;i<factors.Length;i++)
                        because.Add(new JObject { ["factor"]=factors[i].factor,["value"]=factors[i].value });
                    rec["because"]=because;
                }
                reasons.Add(rec);
            }
            void Runs(int n)
            {
                ref double dep=ref Bank("deposits")[n];
                ref double hoard=ref Bank("hoard")[n];
                double conf=Bank("conf")[n],gap=.3*Math.Max(0,45-conf)/45*Math.Max(0,dep+hoard)-hoard;
                double move=(gap>0?.3:.1)*gap/(52.0/12);
                move=Math.Max(-hoard,Math.Min(move,Math.Max(0,Math.Min(dep,.5*Reserves(n)))));
                if (Math.Abs(move)<=Eps) return;
                if (move>0)
                {
                    double left=move*Par(n);
                    for (int pass=0;pass<2;pass++)
                    {
                        bool silver=(I(N["standard"],n)==0)==(pass==0);
                        double price=silver?Silver:1;
                        ref double vault=ref Bank(silver?"silver":"gold")[n];
                        double take=Math.Min(vault,left/price);
                        vault-=take;
                        Bank(silver?"hoardSilver":"hoardGold")[n]+=take;
                        left-=take*price;
                    }
                    move-=left/Par(n);
                }
                else
                {
                    double share=-move/hoard;
                    double g=Bank("hoardGold")[n]*share,s=Bank("hoardSilver")[n]*share;
                    Bank("hoardGold")[n]-=g; Bank("gold")[n]+=g;
                    Bank("hoardSilver")[n]-=s; Bank("silver")[n]+=s;
                }
                dep-=move;
                hoard+=move;
                bool running=I(B["running"],n)!=0;
                if ((!running && move>.01*Math.Max(dep,0)) || (running && move<0))
                {
                    Set(B["running"],n,running?0:1);
                    Reason("bank",n,running?"return":"run",Math.Abs(move),("conf",conf));
                }
            }
            // Per-bank lists of same-currency term loans, in original Loans order.
            List<JObject>[] TermBuckets()
            {
                int count=Count;
                var buckets=new List<JObject>[count];
                foreach (JObject l in Loans)
                {
                    int bank=Scalar.Integer(l["bank"]);
                    if ((uint)bank>=(uint)count) continue;
                    if (Scalar.Integer(l["cur"])!=bank || Scalar.Text(l["kind"])!="term") continue;
                    (buckets[bank]??=new List<JObject>()).Add(l);
                }
                return buckets;
            }
            public void Weekly()
            {
                List<JObject>[] buckets=null;
                for (int n=0;n<Count;n++)
                {
                    Runs(n);
                    double room=Room(n),want=-room;
                    if (room<0 && !Backed(n))
                    {
                        buckets??=TermBuckets();
                        var list=buckets[n];
                        if (list!=null)
                        {
                            for (int k=0;k<list.Count;k++)
                            {
                                if (!(want>Eps)) break;
                                var l=list[k];
                                double owed=Owed(l);
                                if (!(owed>Eps)) continue;
                                int type=Scalar.Integer(l["bType"]),id=Scalar.Integer(l["bId"]);
                                double free=Math.Max(0,Cash(type,id)-Costs(Borrower(type,id)));
                                want-=Post(n,2,type,id,Math.Min(owed,Math.Min(free,want)),l);
                            }
                        }
                    }
                    if ((room<0)!=(I(B["calling"],n)==1))
                    {
                        Set(B["calling"],n,room<0?1:0);
                        Reason("lend",n,room<0?"call":"resume",room,("conf",Bank("conf")[n]),("capital_ratio",Bank("capital")[n]/Math.Max(Lending(n),1)));
                    }
                }
                if (new GameDate(Week).MonthEnd) Month();
            }
        }
    }
}
```