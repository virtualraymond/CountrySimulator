# NativeFinance.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeFinance.cs`
- JavaScript reference: `core/stages/finance.js`
- Model: claude-opus-5-5 (high effort); 6732 tokens in, 16036 out, about $0.35
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

Ranked from largest to smallest expected gain. All speedups are estimates and have not been measured.

1. **`LendOpen`: LINQ replaced with a manual loop.** Area: allocations / hot-path restructuring. `overrides.Any(lambda)` allocated a closure and a delegate, boxed the `JArray` enumerator, and re-parsed `S["week"]` for every embargo row. It also called `Scalar.Text(o["nation"])` up to twice per row. The new indexed loop allocates nothing, computes `Week` once (lazily, at the same point the original first needed it), and caches the nation and target text. Estimated 2–5× on the embargo scan, depending on the number of overrides.
2. **`Post`: per-call JToken lookups hoisted.** Area: data layout / hot-path restructuring.
   - `S["flows"]`, `S["banks"]` and `Count` (which parses `S["dims"]["nNations"]` each time) are now fetched once per call.
   - `sign*amount` is computed once.
   - `F["treasuryOut"]` is looked up once.
   - The `capital` column is fetched once in case 3, and `Fx(cur,b)` is computed once.
   - Before, the path made roughly 8–14 dictionary lookups plus column resolutions; now it makes about 4–7.
   - Estimated 1.3–1.8× per `Post`, which is the hottest entry point (`BankOp`, `WriteOff`, `Open`).
3. **`Open`: lookups and repeated work hoisted.** Area: hot-path restructuring / allocations.
   - `Week` is parsed once instead of up to 4 times, at the same short-circuit points as before.
   - `S["banks"]`, `S["credit"]` and the `room`/`foreign` columns are fetched once per region.
   - The interbank tuple key is built once.
   - `GetValue(C, lambda)` became `GetOrCreateValue`, which is equivalent because `OpenBook` has a parameterless constructor.
   - Estimated 1.2–1.5×.
4. **`Asset` (inside `Post`): fewer reads of `loan["arrears"]`.** Area: hot-path. The field is read once instead of twice, and only when `delta<0`, exactly as before. Estimated around 1.1× on loan-backed operations.
5. **`Fx`/`Par`: single lookup.** Area: hot-path. `Fx` now looks up `N["par"]` and resolves the column once instead of twice. `Par` does one lookup instead of two. Estimated around 1.1× on the currency conversion helpers.
6. **`Tech`: cached lookups.** Area: hot-path. `w.Data["techs"]` and `N["tech"]` are each looked up once instead of twice. Estimated around 1.1×.
7. **`Run` / `BankRateOf`: duplicate state lookups removed.** Area: hot-path. `w.State["fin"]` is looked up once instead of three times, and `w.State["central"]` once instead of twice. The gain is negligible because these run once per stage.
8. **Removed `using System.Linq`.** Nothing in this file uses it any more. Using directives are per file, so other partial files are unaffected. No runtime gain.

## 2. Risks

- **Caching `S["banks"]`, `S["flows"]` and columns within one call.** This assumes `Home`, `Borrower`, `Balance` and `NativeWorld.Put` never replace the `banks`/`flows` objects or reallocate bank columns. `ShipMetal`, called through `Transfer`, is always the last action in its branch, so every bank access still happens before it, as in the original. Results are identical under these assumptions, which match how the code is used.
- **Fewer repeated calls.** `Scalar.Text`, `Scalar.Integer`, `Scalar.Real` and `w.Column` are assumed to be pure. They are now called fewer times, but in the same first-evaluation order, so exceptions are raised at the same points as before.
- **Larger gains need other files, so they were not made here:**
  - Turning `Book` into a reusable struct or pooled instance (it is allocated per `BankOp` call and the other partial parts depend on it being a class).
  - Typed, pre-resolved bank column handles cached on `NativeWorld`.
  - A pre-indexed embargo set on the trade state.
  - Caching `Count` and `Week` per stage across the other `Book` partials.

## 3. Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeFinance
    {
        public static void Run(NativeWorld w, JArray reasons, JObject scratch)
        {
            var fin = w.State["fin"];
            if (fin == null || fin.Type == JTokenType.Null || fin.Type == JTokenType.Boolean && !Scalar.Flag(fin)) return;
            NativeCurrency.WeeklyCurrency(w, reasons, scratch);
            NativeCurrency.CentralBank(w, reasons, scratch);
            Service(w, reasons, scratch);
            NativePublicFinance.FiscalWeekly(w, reasons, scratch);
            NativeCurrency.WeeklyBonds(w, reasons, scratch);
            NativeFirms.Run(w, reasons, scratch);
            Weekly(w, reasons, scratch);
        }

        public static void Service(NativeWorld w, JArray reasons, JObject scratch) => new Book(w,reasons,scratch).Service();
        public static void Weekly(NativeWorld w, JArray reasons, JObject scratch) => new Book(w,reasons,scratch).Weekly();
        public static double LoanRate(double bankRate, double conf, bool foreign = false) =>
            bankRate + .02 + .04 * (1 - Math.Min(100, Math.Max(0, conf)) / 100) + (foreign ? .005 : 0);
        public static double BankRateOf(NativeWorld w, int n)
        {
            var central = w.State["central"];
            return central?["on"] is JObject on && NativeWorld.IntegerAt(w.Column(on), n) != 0
                ? w.Column<double>(central["rate"])[n] : Scalar.OptionalReal(w.State["continent"]?["rate"]) ?? .05;
        }

        public static double BankOp(NativeWorld w, JArray reasons, JObject scratch, int n, int op, int holderType, int holderId, double amount, JObject loan = null)
            => new Book(w,reasons,scratch).Post(n,op,holderType,holderId,amount,loan);
        public static double WriteOff(NativeWorld w, JArray reasons, JObject scratch, JObject loan, double amount, string why)
            => loan["face"] != null
                ? BankOp(w,reasons,scratch,Scalar.Integer(loan["holder"]),3,4,Scalar.Integer(loan["issuer"]),Math.Max(0,amount),loan)
                : BankOp(w,reasons,scratch,Scalar.Integer(loan["bank"]),3,Scalar.Integer(loan["bType"]),Scalar.Integer(loan["bId"]),
                    Math.Min(amount,Scalar.Real(loan["principal"])+Scalar.Real(loan["arrears"])),loan);
        public static JObject NewLoan(NativeWorld w, JArray reasons, JObject scratch, JObject spec) => new Book(w,reasons,scratch).Open(spec);

        sealed partial class Book
        {
            readonly NativeWorld w;
            readonly JArray reasons;
            readonly JObject scratch;
            const double Eps = 1e-9;
            readonly static int[] Signs = {1,-1,-1,0,1,1,-1,-1,1,1,-1,-1,-1,0,-1,1};
            JObject S => w.State;
            JToken B => S["banks"];
            JToken N => S["nations"];
            JToken F => S["flows"];
            JToken C => S["credit"];
            JArray Loans => (JArray)C["loans"];
            int Week => Scalar.Integer(S["week"]);
            int Count => Scalar.Integer(S["dims"]["nNations"]);
            int Professions => w.Column(S["households"]["cash"]).Length / w.Column(S["states"]["nation"]).Length;
            double[] D(JToken marker) => w.Column<double>(marker);
            double[] Bank(string key) => D(B[key]);
            int I(JToken marker,int i) => NativeWorld.IntegerAt(w.Column(marker), i);
            void Set(JToken marker,int i,int value)
            {
                var a = w.Column(marker);
                NativeWorld.SetNumber(a, i, value);
            }
            double Par(int n)
            {
                var p = N["par"];
                return p == null ? 1 : D(p)[n];
            }
            double Fx(int from,int to)
            {
                if (from == to) return 1;
                var p = N["par"];
                if (p == null) return 1;
                var par = D(p);
                return par[from]/par[to];
            }
            double Silver => Scalar.OptionalReal(S["continent"]?["bullion"]?["silverPrice"]) ?? 1/15.5;
            double Reserves(int n) => (Bank("gold")[n]+Bank("silver")[n]*Silver)/Par(n);
            bool Tech(int n,string id)
            {
                var techs = w.Data["techs"];
                if (!(techs?["index"]?[id] is JValue t)) return false;
                var tech = N["tech"];
                return tech != null && I(tech,n*((JArray)techs["rows"]).Count+(int)t)==1;
            }
            bool Backed(int n) => Bank("capital")[n]>0 && I(N["banking"],n)==3 && Tech(n,"T-38");
            public Book(NativeWorld world,JArray log,JObject context) { w=world; reasons=log; scratch=context; }
            JToken Borrower(int type,int id) => type==1 ? S["buildings"][id] : type==6 ? S["sites"][id] : null;
            int Home(int type,int id) => type switch {
                1 => I(S["states"]["nation"],Scalar.Integer(S["buildings"][id]["state"])),
                2 => I(S["states"]["nation"],id/Professions),
                6 => Scalar.Integer(S["sites"][id]["nation"]), _ => id
            };
            double[] Balance(int type) => D(type switch {
                2 => S["households"]["cash"], 3 or 5 => N["ownersCash"], 4 => N["treasury"],
                _ => throw new ArgumentOutOfRangeException(nameof(type))
            });
            double Cash(int type,int id) => Scalar.OptionalReal(Borrower(type,id)?["cash"]) ?? Balance(type)[id];
            // Newtonsoft ignores assignments to nearly equal JValues, including tiny payments to zero.
            public static void Exact(JToken row,string field,double value)
            {
                NativeWorld.Put(row,field,value);
            }
            double Ship(int from,int to,double gold) => NativeCurrency.ShipMetal(w,reasons,scratch,from,to,gold);

            public double Post(int n,int op,int type,int id,double amount,JObject loan=null)
            {
                if (op==13 ? amount==0 || double.IsNaN(amount) || double.IsInfinity(amount) : !(amount>0)) return 0;
                var s=S;
                var f=s["flows"];
                var flows=D(f["bankOp"]);
                int count=Count;
                int size=Signs.Length*count;
                if (flows.Length < size)
                {
                    Array.Resize(ref flows,size);
                    f["bankOp"]=w.AddColumn(flows);
                }
                var banks=s["banks"];
                bool bond=loan?["face"]!=null, inter=!bond && Scalar.OptionalInteger(loan?["bType"])==8;
                int cur=loan==null?n:Scalar.Integer(loan[bond?"issuer":"cur"]), h=n;
                double k=Fx(cur,n);
                bool home=cur==n && !inter;
                int sign=Signs[op];
                if (sign!=0)
                {
                    h=Home(type,id);
                    var br=Borrower(type,id);
                    double signed=sign*amount;
                    if (br!=null) Exact(br,"cash",Scalar.Real(br["cash"])+signed);
                    else Balance(type)[id]+=signed;
                    D(banks["deposits"])[h]+=signed;
                    if (type==4 && (op==6 || op==1 || op==12))
                    {
                        var tOut=f["treasuryOut"];
                        if (tOut!=null) D(tOut)[id]+=amount;
                    }
                }
                flows[op*count+h]+=amount;
                void Asset(double delta)
                {
                    if (loan!=null && !bond)
                    {
                        double a=0;
                        if (delta<0)
                        {
                            double arrears=Scalar.Real(loan["arrears"]);
                            a=Math.Min(arrears,-delta);
                            Exact(loan,"arrears",arrears-a);
                        }
                        Exact(loan,"principal",Scalar.Real(loan["principal"])+(delta+a));
                    }
                    bool bonds=bond || loan==null && (op==5 || op==7);
                    D(banks[bonds?(home?"bondsHeld":"foreignBonds"):(home?"loans":"foreign")])[n]+=home?delta:delta*k;
                }
                void Transfer(int a,int b) { if (loan!=null && !bond && !home && !inter) Ship(a,b,amount*Par(cur)); }
                switch (op)
                {
                    case 0: Asset(amount); Transfer(n,cur); break;
                    case 1: case 6: D(banks["capital"])[n]+=amount*k; Transfer(cur,n); break;
                    case 2: Asset(-amount); Transfer(cur,n); break;
                    case 3:
                    {
                        Asset(-amount);
                        double ak=amount*k;
                        var capital=D(banks["capital"]);
                        capital[n]-=ak;
                        D(banks["lossRing"])[n*12+11]+=ak;
                        if (inter)
                        {
                            int b=Scalar.Integer(loan["bId"]);
                            double fb=Fx(cur,b);
                            D(banks["foreign"])[b]+=amount*fb;
                            capital[b]+=amount*fb;
                        }
                        break;
                    }
                    case 4: D(banks["capital"])[n]-=amount; break;
                    case 5: Asset(amount); break;
                    case 7: Asset(-amount); break;
                    case 8: break;
                    case 9: D(banks["cbDebt"])[n]-=amount; break;
                    case 14: case 15:
                        banks["issued"]??=w.AddColumn(new double[count]);
                        D(banks["issued"])[n]+=sign*amount;
                        break;
                    default: D(banks["capital"])[n]+=amount; break;
                }
                return amount;
            }

            bool LendOpen(int m,int n)
            {
                var s=S;
                var d=s["diplo"];
                if (d==null || d.Type==JTokenType.Null) return true;
                if (NativeWorld.NumberAt(w.Column(d["rel"]), m*Count+n) < -25) return false;
                var ids=d["ids"];
                string a=Scalar.Text(ids[m]),b=Scalar.Text(ids[n]);
                if (!(s["trade"]?["overrides"] is JArray overrides)) return true;
                int week=0;
                bool haveWeek=false;
                int len=overrides.Count;
                for (int i=0;i<len;i++)
                {
                    var o=overrides[i];
                    if (Scalar.Text(o["kind"])!="embargo") continue;
                    int until=Scalar.Integer(o["until"]);
                    if (!haveWeek) { week=Week; haveWeek=true; }
                    if (!(until>week)) continue;
                    string nat=Scalar.Text(o["nation"]);
                    string tgt=null;
                    bool haveTgt=false;
                    if (nat==a)
                    {
                        tgt=Scalar.Text(o["target"]); haveTgt=true;
                        if (tgt==b) return false;
                    }
                    if (nat==b)
                    {
                        if (!haveTgt) tgt=Scalar.Text(o["target"]);
                        if (tgt==a) return false;
                    }
                }
                return true;
            }

            // A restored credit book starts with no open records even when a loaded loan has the same start week.
            sealed class OpenBook
            {
                public int Week;
                public readonly Dictionary<(int,int,int,double),JObject> Records = new Dictionary<(int,int,int,double),JObject>();
            }
            static readonly ConditionalWeakTable<JToken,OpenBook> InterbankBooks = new ConditionalWeakTable<JToken,OpenBook>();

            public JObject Open(JObject spec)
            {
                int m=Scalar.Integer(spec["bank"]),type=Scalar.Integer(spec["bType"]),id=Scalar.Integer(spec["bId"]);
                string kind=Scalar.Text(spec["kind"]);
                bool inter=kind=="interbank";
                int cur=inter?(Scalar.OptionalInteger(spec["cur"])??m):Home(type,id);
                bool foreign=inter || m!=cur;
                double principal=Scalar.OptionalReal(spec["principal"])??0,k=Fx(cur,m),add=principal*k;
                var banks=B;
                int week=0;
                if (!inter)
                {
                    if (I(N["banking"],m)==0) return null;
                    week=Week;
                    if (week<I(banks["freezeUntil"],m)) return null;
                    var room=D(banks["room"]);
                    if (room[m]<=0 || add>room[m]+Eps) return null;
                    if (foreign)
                    {
                        if (!Tech(m,"T-43")) return null;
                        var credit=C;
                        if (I(credit["controls"],m)!=0 || I(credit["controls"],cur)!=0 || !LendOpen(m,cur)) return null;
                        var foreignCol=D(banks["foreign"]);
                        if (foreignCol[m]+add>D(credit["foreignLimit"])[m]*(D(banks["loans"])[m]+foreignCol[m]+add)+Eps) return null;
                    }
                }
                double rate=Scalar.OptionalReal(spec["rate"])??LoanRate(BankRateOf(w,m),D(banks["conf"])[m],foreign);
                var c=C;
                OpenBook book=null;
                var key=(m,id,cur,rate);
                if (inter)
                {
                    book=InterbankBooks.GetOrCreateValue(c);
                    week=Week;
                    if (book.Week!=week) { book.Week=week; book.Records.Clear(); }
                    if (book.Records.TryGetValue(key,out var old) && Scalar.Integer(old["start"])==week)
                    {
                        Exact(old,"principal",Scalar.Real(old["principal"])+principal);
                        var fc=D(banks["foreign"]);
                        fc[m]+=add;
                        fc[id]-=principal*Fx(cur,id);
                        return old;
                    }
                }
                int next=Scalar.Integer(c["nextId"]);
                c["nextId"]=next+1;
                var rec=new JObject { ["id"]=next, ["bank"]=m, ["kind"]=kind, ["bType"]=type, ["bId"]=id, ["cur"]=cur,
                    ["principal"]=0d, ["arrears"]=0d, ["rate"]=rate, ["weekly"]=0d, ["start"]=week, ["missedMonths"]=0,
                    ["foreign"]=foreign };
                ((JArray)c["loans"]).Add(rec);
                if (inter)
                {
                    book.Records[key]=rec;
                    Exact(rec,"principal",principal);
                    var fc=D(banks["foreign"]);
                    fc[m]+=add;
                    fc[id]-=principal*Fx(cur,id);
                    return rec;
                }
                if (principal>0)
                {
                    Post(m,0,type,id,principal,rec);
                    D(banks["room"])[m]-=add;
                }
                var br=Borrower(type,id);
                if (type==6) br["loanId"]=next;
                else if (br!=null) ((JArray)(br["loanIds"]??=new JArray())).Add(next);
                if (kind=="term" || kind=="site")
                    reasons.Add(new JObject { ["week"]=week, ["kind"]="lend", ["actor"]=new JObject { ["type"]="bank", ["id"]=m },
                        ["act"]="loan", ["target"]=new JObject { ["type"]=type==6?"site":"building", ["id"]=id },
                        ["amount"]=principal, ["because"]=new JArray { new JObject { ["factor"]="rate", ["value"]=rate },
                        new JObject { ["factor"]="room", ["value"]=D(banks["room"])[m] }, new JObject { ["factor"]="conf",
                        ["value"]=D(banks["conf"])[m] } } });
                return rec;
            }
        }
    }
}
```