using System;
using System.Linq;
using System.Collections.Generic;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeFinance
    {
        public static void Run(NativeWorld w, JArray reasons, JObject scratch)
        {
            if (w.State["fin"] == null || w.State["fin"].Type == JTokenType.Null || w.State["fin"].Type == JTokenType.Boolean && !Scalar.Flag(w.State["fin"])) return;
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
        public static double BankRateOf(NativeWorld w, int n) =>
            w.State["central"]?["on"] is JObject on && NativeWorld.IntegerAt(w.Column(on), n) != 0
                ? w.Column<double>(w.State["central"]["rate"])[n] : Scalar.OptionalReal(w.State["continent"]?["rate"]) ?? .05;

        public static double BankOp(NativeWorld w, JArray reasons, JObject scratch, int n, int op, int holderType, int holderId, double amount, JObject loan = null)
            => new Book(w,reasons,scratch).Post(n,op,holderType,holderId,amount,loan);
        // Only the ledger context is reused for this settlement. Every
        // adjustment still resolves and updates the live bank columns in Post.
        internal static Action<int,int,int,int,double> DividendPass(NativeWorld w,JArray reasons,JObject scratch)
        {
            var ledger=new Book(w,reasons,scratch);
            return (n,op,type,id,amount)=>ledger.Post(n,op,type,id,amount);
        }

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
            // A batch lasts for exactly one service pass or bank close. No
            // balances are copied. Reentrant credit issuance updates the same arrays.
            sealed class Batch
            {
                internal readonly Dictionary<string,double[]> Banks=new(24);
                internal NativeCurrency.ReserveColumns Shipping;
                internal double[] Par;
                internal readonly int Week,Count;
                internal Batch(Book owner)
                {
                    Week=owner.Week;
                    Count=owner.Count;
                }
            }
            Batch batch;
            int Week => batch?.Week??Scalar.Integer(S["week"]);
            int Count => batch?.Count??Scalar.Integer(S["dims"]["nNations"]);
            int Professions => w.Column(S["households"]["cash"]).Length / w.Column(S["states"]["nation"]).Length;
            double[] D(JToken marker) => w.Column<double>(marker);
            double[] Bank(string key)
            {
                if(batch==null)return D(B[key]);
                var columns=batch.Banks;
                if(!columns.TryGetValue(key,out var column))columns[key]=column=D(B[key]);
                return column;
            }
            int I(JToken marker,int i) => NativeWorld.IntegerAt(w.Column(marker), i);
            void Set(JToken marker,int i,int value)
            {
                var a = w.Column(marker);
                NativeWorld.SetNumber(a, i, value);
            }
            double Par(int n)
            {
                if(batch?.Par!=null)return batch.Par[n];
                var marker=N["par"];
                if(marker==null)return 1;
                var values=D(marker);
                if(batch!=null)batch.Par=values;
                return values[n];
            }
            double Fx(int from,int to) => from == to ? 1 : Par(from)/Par(to);
            double Silver => Scalar.OptionalReal(S["continent"]?["bullion"]?["silverPrice"]) ?? 1/15.5;
            double Reserves(int n) => (Bank("gold")[n]+Bank("silver")[n]*Silver)/Par(n);
            bool Tech(int n,string id) => w.Data["techs"]?["index"]?[id] is JValue t && N["tech"] != null &&
                I(N["tech"],n*((JArray)w.Data["techs"]["rows"]).Count+(int)t)==1;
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
            double Ship(int from,int to,double gold)
            {
                if(batch==null || !(gold>0) || from==to || !w.LiveAccounts || from<0 || to<0)
                    return NativeCurrency.ShipMetal(w,reasons,scratch,from,to,gold);
                if(batch.Shipping==null && N["par"] is JObject && N["standard"] is JObject)
                    batch.Shipping=new NativeCurrency.ReserveColumns(w);
                return NativeCurrency.ShipMetal(w,reasons,scratch,from,to,gold,-1,batch.Shipping);
            }

            public double Post(int n,int op,int type,int id,double amount,JObject loan=null)
            {
                if (op==13 ? amount==0 || double.IsNaN(amount) || double.IsInfinity(amount) : !(amount>0)) return 0;
                var flows=D(F["bankOp"]);
                int count=Count;
                if (flows.Length < Signs.Length*count)
                {
                    Array.Resize(ref flows,Signs.Length*count);
                    F["bankOp"]=w.AddColumn(flows);
                }
                bool bond=loan?["face"]!=null, inter=!bond && Scalar.OptionalInteger(loan?["bType"])==8;
                int cur=loan==null?n:Scalar.Integer(loan[bond?"issuer":"cur"]), h=n;
                double k=Fx(cur,n);
                bool home=cur==n && !inter;
                int sign=Signs[op];
                if (sign!=0)
                {
                    h=Home(type,id);
                    var br=Borrower(type,id);
                    if (br!=null) Exact(br,"cash",Scalar.Real(br["cash"])+sign*amount);
                    else Balance(type)[id]+=sign*amount;
                    Bank("deposits")[h]+=sign*amount;
                    if (type==4 && (op==6 || op==1 || op==12) && F["treasuryOut"]!=null) D(F["treasuryOut"])[id]+=amount;
                }
                flows[op*count+h]+=amount;
                void Asset(double delta)
                {
                    if (loan!=null && !bond)
                    {
                        double a=delta<0?Math.Min(Scalar.Real(loan["arrears"]),-delta):0;
                        if (delta<0) Exact(loan,"arrears",Scalar.Real(loan["arrears"])-a);
                        Exact(loan,"principal",Scalar.Real(loan["principal"])+(delta+a));
                    }
                    bool bonds=bond || loan==null && (op==5 || op==7);
                    Bank(bonds?(home?"bondsHeld":"foreignBonds"):(home?"loans":"foreign"))[n]+=home?delta:delta*k;
                }
                void Transfer(int a,int b) { if (loan!=null && !bond && !home && !inter) Ship(a,b,amount*Par(cur)); }
                switch (op)
                {
                    case 0: Asset(amount); Transfer(n,cur); break;
                    case 1: case 6: Bank("capital")[n]+=amount*k; Transfer(cur,n); break;
                    case 2: Asset(-amount); Transfer(cur,n); break;
                    case 3:
                        Asset(-amount);
                        Bank("capital")[n]-=amount*k;
                        Bank("lossRing")[n*12+11]+=amount*k;
                        if (inter)
                        {
                            int b=Scalar.Integer(loan["bId"]);
                            Bank("foreign")[b]+=amount*Fx(cur,b);
                            Bank("capital")[b]+=amount*Fx(cur,b);
                        }
                        break;
                    case 4: Bank("capital")[n]-=amount; break;
                    case 5: Asset(amount); break;
                    case 7: Asset(-amount); break;
                    case 8: break;
                    case 9: Bank("cbDebt")[n]-=amount; break;
                    case 14: case 15:
                        B["issued"]??=w.AddColumn(new double[Count]);
                        Bank("issued")[n]+=sign*amount;
                        break;
                    default: Bank("capital")[n]+=amount; break;
                }
                return amount;
            }

            bool LendOpen(int m,int n)
            {
                var d=S["diplo"];
                if (d==null || d.Type==JTokenType.Null) return true;
                if (NativeWorld.NumberAt(w.Column(d["rel"]), m*Count+n) < -25) return false;
                string a=Scalar.Text(d["ids"][m]),b=Scalar.Text(d["ids"][n]);
                return !(S["trade"]?["overrides"] is JArray overrides && overrides.Any(o =>
                    Scalar.Text(o["kind"])=="embargo" && Scalar.Integer(o["until"])>Week &&
                    (Scalar.Text(o["nation"])==a && Scalar.Text(o["target"])==b || Scalar.Text(o["nation"])==b && Scalar.Text(o["target"])==a)));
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
                if (!inter)
                {
                    if (I(N["banking"],m)==0 || Week<I(B["freezeUntil"],m) || Bank("room")[m]<=0 || add>Bank("room")[m]+Eps) return null;
                    if (foreign && (!Tech(m,"T-43") || I(C["controls"],m)!=0 || I(C["controls"],cur)!=0 || !LendOpen(m,cur) ||
                        Bank("foreign")[m]+add>D(C["foreignLimit"])[m]*(Bank("loans")[m]+Bank("foreign")[m]+add)+Eps)) return null;
                }
                double rate=Scalar.OptionalReal(spec["rate"])??LoanRate(BankRateOf(w,m),Bank("conf")[m],foreign);
                OpenBook book=null;
                if (inter)
                {
                    book=InterbankBooks.GetValue(C,_=>new OpenBook());
                    if (book.Week!=Week) { book.Week=Week; book.Records.Clear(); }
                    if (book.Records.TryGetValue((m,id,cur,rate),out var old) && Scalar.Integer(old["start"])==Week)
                    {
                        Exact(old,"principal",Scalar.Real(old["principal"])+principal);
                        Bank("foreign")[m]+=add;
                        Bank("foreign")[id]-=principal*Fx(cur,id);
                        return old;
                    }
                }
                int next=Scalar.Integer(C["nextId"]);
                C["nextId"]=next+1;
                var rec=new JObject { ["id"]=next, ["bank"]=m, ["kind"]=kind, ["bType"]=type, ["bId"]=id, ["cur"]=cur,
                    ["principal"]=0d, ["arrears"]=0d, ["rate"]=rate, ["weekly"]=0d, ["start"]=Week, ["missedMonths"]=0,
                    ["foreign"]=foreign };
                Loans.Add(rec);
                if (inter)
                {
                    book.Records[(m,id,cur,rate)]=rec;
                    Exact(rec,"principal",principal);
                    Bank("foreign")[m]+=add;
                    Bank("foreign")[id]-=principal*Fx(cur,id);
                    return rec;
                }
                if (principal>0)
                {
                    Post(m,0,type,id,principal,rec);
                    Bank("room")[m]-=add;
                }
                var br=Borrower(type,id);
                if (type==6) br["loanId"]=next;
                else if (br!=null) ((JArray)(br["loanIds"]??=new JArray())).Add(next);
                if (kind=="term" || kind=="site")
                    reasons.Add(new JObject { ["week"]=Week, ["kind"]="lend", ["actor"]=new JObject { ["type"]="bank", ["id"]=m },
                        ["act"]="loan", ["target"]=new JObject { ["type"]=type==6?"site":"building", ["id"]=id },
                        ["amount"]=principal, ["because"]=new JArray { new JObject { ["factor"]="rate", ["value"]=rate },
                        new JObject { ["factor"]="room", ["value"]=Bank("room")[m] }, new JObject { ["factor"]="conf",
                        ["value"]=Bank("conf")[m] } } });
                return rec;
            }
        }
    }
}
