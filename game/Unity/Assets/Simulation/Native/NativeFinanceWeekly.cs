using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeFinance
    {
        public static JObject LoanById(NativeWorld w,int id)
        {
            if(id<0) return null;
            var rows=w.State["credit"]?["loans"];
            if(rows is JArray loans)
            {
                // Site loans are appended. Search newest first even for unordered or duplicate IDs.
                for(int i=loans.Count-1;i>=0;--i)
                    if(loans[i] is JObject loan && Scalar.Integer(loan["id"])==id) return loan;
                return null;
            }
            return rows?.OfType<JObject>().LastOrDefault(l=>Scalar.Integer(l["id"])==id);
        }
        // Owned by one posting loop. These loops only append loans, never reorder
        // or replace existing IDs. Public one-off calls always read the live book.
        internal struct DrawLookup
        {
            Dictionary<int,JObject> last;
            int indexed;
            bool searched;
            internal JObject Find(NativeWorld w,int id)
            {
                if(id<0) return null;
                if(!searched || !(w.State["credit"]?["loans"] is JArray loans) || loans.Count<16)
                {
                    searched=true;
                    return LoanById(w,id);
                }
                last??=new Dictionary<int,JObject>(loans.Count);
                for(;indexed<loans.Count;indexed++)
                    if(loans[indexed] is JObject row) last[Scalar.Integer(row["id"])]=row;
                return last.TryGetValue(id,out var match)?match:null;
            }
        }
        public static double Draw(NativeWorld w,JArray reasons,JObject scratch,int siteId,double amount)
        {
            DrawLookup lookup=default;
            return Draw(w,reasons,scratch,siteId,amount,ref lookup);
        }
        internal static double Draw(NativeWorld w,JArray reasons,JObject scratch,int siteId,double amount,ref DrawLookup lookup)
        {
            var site=w.State["sites"][siteId];
            double want=Math.Min(amount,Scalar.Real(site["credit"]));
            if (!(want>1e-9)) return 0;
            var loan=lookup.Find(w,Scalar.OptionalInteger(site["loanId"])??-1);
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
            public double Due(JObject l) => !(Owed(l)>Eps) || Scalar.Integer(l["bType"])==8 ? 0 :
                Scalar.Real(l["rate"])/52*Owed(l)+Scalar.Real(l["arrears"])+Instal(l);
            public void Service()
            {
                DrawLookup lookup=default;
                // ShipMetal can append interbank loans. Keep reading the live count.
                var loans=Loans;
                if(w.LiveAccounts && loans.Count>=32)batch=new Batch(this);
                global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.FinanceLoans, loans.Count);
                for (int i=0;i<loans.Count;i++)
                {
                    var l=(JObject)loans[i];
                    double owed=Owed(l);
                    if (!(owed>Eps)) continue;
                    int n=Scalar.Integer(l["bank"]),type=Scalar.Integer(l["bType"]),id=Scalar.Integer(l["bId"]);
                    double interest=Scalar.Real(l["rate"])/52*owed;
                    if (type==8) { Interbank(l,id,n,interest); continue; }
                    var br=Borrower(type,id);
                    if (Scalar.Text(l["kind"])=="site" && type==6 && Cash(type,id)<interest)
                        Draw(w,reasons,scratch,id,interest-Math.Max(0,Cash(type,id)),ref lookup);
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
                if (factors.Length>0) rec["because"]=new JArray(factors.Select(f=>new JObject { ["factor"]=f.factor,["value"]=f.value }));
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
            public void Weekly()
            {
                if(w.LiveAccounts)batch=new Batch(this);
                int count=Count;
                List<JObject>[] calls=null;
                for (int n=0;n<count;n++)
                {
                    Runs(n);
                    double room=Room(n),want=-room;
                    if (want>Eps && !Backed(n))
                    {
                        // Domestic calls cannot create new loans. Index once in
                        // ledger order and read balances only when the bank acts.
                        if(calls==null)
                        {
                            calls=new List<JObject>[count];
                            foreach(JObject loan in Loans)
                            {
                                int lender=Scalar.Integer(loan["bank"]);
                                if((uint)lender>=(uint)count || lender<n || Scalar.Integer(loan["cur"])!=lender ||
                                    Scalar.Text(loan["kind"])!="term") continue;
                                (calls[lender]??=new List<JObject>()).Add(loan);
                            }
                        }
                        if(calls[n]!=null) foreach(var l in calls[n])
                        {
                            if (!(want>Eps)) break;
                            double owed=Owed(l);
                            if (!(owed>Eps)) continue;
                            int type=Scalar.Integer(l["bType"]),id=Scalar.Integer(l["bId"]);
                            double free=Math.Max(0,Cash(type,id)-Costs(Borrower(type,id)));
                            want-=Post(n,2,type,id,Math.Min(owed,Math.Min(free,want)),l);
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
