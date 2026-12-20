using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeFinance
    {
        public static JObject LoanById(NativeWorld w,int id) => id<0 ? null :
            w.State["credit"]?["loans"]?.OfType<JObject>().LastOrDefault(l=>(int)l["id"]==id);
        public static double Draw(NativeWorld w,JArray reasons,JObject scratch,int siteId,double amount)
        {
            var site=w.State["sites"][siteId];
            double want=Math.Min(amount,(double)site["credit"]);
            if (!(want>1e-9)) return 0;
            var loan=LoanById(w,(int?)site["loanId"]??-1);
            if (loan==null) return 0;
            double got=BankOp(w,reasons,scratch,(int)loan["bank"],0,6,siteId,want,loan);
            Book.Exact(site,"credit",(double)site["credit"]-got);
            return got;
        }
        public static double ServiceDue(NativeWorld w,JObject loan) => new Book(w,null,null).Due(loan);
        public static double RoomOf(NativeWorld w,int n) => new Book(w,null,null).Room(n);
        sealed partial class Book
        {
            static double Owed(JObject l) => (double)l["principal"]+(double)l["arrears"];
            static double Costs(JToken b) => b?["acct"] is JObject a ? (double)a["wages"]+(double)a["inputs"] : 0;
            double Instal(JObject l,bool inter=false)
            {
                if (!inter && (string)l["kind"]!="term") return 0;
                int n=(int)l["bank"];
                return LoanService.Instalment((double)l["principal"],(int)l["start"],Week,
                    !inter && Bank("conf")[n]<30 && !Backed(n),inter);
            }
            public double Due(JObject l) => !(Owed(l)>Eps) || (int)l["bType"]==8 ? 0 :
                (double)l["rate"]/52*Owed(l)+(double)l["arrears"]+Instal(l);
            public void Service()
            {
                for (int i=0;i<Loans.Count;i++)
                {
                    var l=(JObject)Loans[i];
                    double owed=Owed(l);
                    if (!(owed>Eps)) continue;
                    int n=(int)l["bank"],type=(int)l["bType"],id=(int)l["bId"];
                    double interest=(double)l["rate"]/52*owed;
                    if (type==8) { Interbank(l,id,n,interest); continue; }
                    var br=Borrower(type,id);
                    if ((string)l["kind"]=="site" && type==6 && Cash(type,id)<interest)
                        Draw(w,reasons,scratch,id,interest-Math.Max(0,Cash(type,id)));
                    double cash=Math.Max(0,Cash(type,id)),instal=Instal(l);
                    Exact(l,"weekly",instal);
                    double pi=Math.Min(interest,cash);
                    Post(n,1,type,id,pi,l);
                    cash-=pi;
                    double pa=Math.Min((double)l["arrears"],cash);
                    Post(n,2,type,id,pa,l);
                    cash-=pa;
                    if ((string)l["kind"]=="overdraft")
                        Post(n,2,type,id,Math.Min((double)l["principal"],Math.Max(0,cash-Costs(br))),l);
                    else if (instal>0)
                    {
                        double pp=Math.Min(instal,cash);
                        Post(n,2,type,id,pp,l);
                        double unpaid=instal-pp;
                        if (unpaid>Eps)
                        {
                            Exact(l,"principal",(double)l["principal"]-unpaid);
                            Exact(l,"arrears",(double)l["arrears"]+unpaid);
                        }
                    }
                    if (pi<interest-Eps || (double)l["arrears"]>Eps)
                    {
                        l["arrWeek"]=Week;
                        if (br!=null) br["arrearsWeek"]=Week;
                    }
                }
            }
            void Interbank(JObject l,int n,int m,double interest)
            {
                int cur=(int)l["cur"];
                double kn=Fx(cur,n),km=Fx(cur,m),instal=Instal(l,true);
                double due=Math.Min(interest+(double)l["arrears"]+instal,Math.Max(0,Reserves(n))/kn);
                double paid=due>0?Ship(n,m,due*Par(cur))/Par(cur):0;
                double pi=Math.Min(interest,paid);
                Bank("capital")[n]-=pi*kn;
                Bank("capital")[m]+=pi*km;
                double pr=paid-pi;
                Bank("foreign")[n]+=pr*kn;
                Bank("foreign")[m]-=pr*km;
                double a=Math.Min((double)l["arrears"],pr);
                Exact(l,"arrears",(double)l["arrears"]-a);
                pr-=a;
                Exact(l,"principal",(double)l["principal"]-instal);
                Exact(l,"arrears",(double)l["arrears"]+(instal-Math.Min(instal,pr)));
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
                var rec=JObject.FromObject(new {week=Week,kind,actor=new {type="bank",id=n},act,amount});
                if (factors.Length>0) rec["because"]=JArray.FromObject(factors.Select(f=>new {f.factor,f.value}));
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
                for (int n=0;n<Count;n++)
                {
                    Runs(n);
                    double room=Room(n),want=-room;
                    if (room<0 && !Backed(n))
                    {
                        foreach (JObject l in Loans)
                        {
                            if (!(want>Eps)) break;
                            if ((int)l["bank"]!=n || (int)l["cur"]!=n || (string)l["kind"]!="term" || !(Owed(l)>Eps)) continue;
                            int type=(int)l["bType"],id=(int)l["bId"];
                            double free=Math.Max(0,Cash(type,id)-Costs(Borrower(type,id)));
                            want-=Post(n,2,type,id,Math.Min(Owed(l),Math.Min(free,want)),l);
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
