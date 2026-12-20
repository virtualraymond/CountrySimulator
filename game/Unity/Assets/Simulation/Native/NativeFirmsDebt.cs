using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeFirms
    {
        static double Owed(JObject loan) => Math.Max(0,D(loan,"principal"))+Math.Max(0,D(loan,"arrears"));
        static JObject[] Debts(NativeWorld w,JObject h) => Loans(h).Select(id=>LoanById(w,id)).Where(l=>Owed(l)>0).ToArray();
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
            double cash=D(Multi(bd)?sh:bd,"cash");
            if (cash>=0) return;
            var l=EnsureOverdraft(w,b,sh);
            if (l==null) return;
            NativeFinance.BankOp(w,reasons,scratch,Scalar.Integer(l["bank"]),0,1,b,-cash,l);
            if (Multi(bd)) sh["cash"]=0;
        }
        public static double HeldSettle(NativeWorld w,JArray reasons,JObject scratch,int b,double avail,double reserve,JObject sh=null)
        {
            var bd=Building(w,b); var shares=NormShares(w,bd);
            var h=sh??(JObject)(shares.FirstOrDefault(s=>Has(s["heldBy"]))??shares[0]);
            var loans=Debts(w,h);
            if (avail<0)
            {
                var l=loans.FirstOrDefault()??EnsureOverdraft(w,b,h);
                if (l!=null)
                {
                    NativeFinance.BankOp(w,reasons,scratch,Scalar.Integer(l["bank"]),0,1,b,-avail,l);
                    if (Multi(bd)) h["cash"]=D(h,"cash")-avail;
                }
                return 0;
            }
            double sweep=avail-reserve;
            foreach (var l in loans)
            {
                if (sweep<=0) break;
                double x=Math.Min(sweep,Owed(l));
                NativeFinance.BankOp(w,reasons,scratch,Scalar.Integer(l["bank"]),2,1,b,x,l);
                sweep-=x;
                if (Multi(bd)) h["cash"]=D(h,"cash")-x;
            }
            return 0;
        }
        static double TakeOver(NativeWorld w,JArray reasons,JObject scratch,int b,bool all,JObject only=null)
        {
            var bd=Building(w,b); var shares=NormShares(w,bd);
            int line=NativePublicFinance.LineOf(w,bd);
            double paid=0;
            foreach (JObject s in shares)
            {
                if (Scalar.Integer(s["type"])!=4 || Has(s["heldBy"]) || (only!=null && only!=s)) continue;
                int n=Scalar.Integer(s["id"]); var mark=Multi(bd)?s:bd; double hole=-D(mark,"cash");
                if (hole>0)
                {
                    NativeMoney.Pay(w,4,n,1,b,hole);
                    if (Multi(bd)) s["cash"]=0;
                    if (Has(w.State["fiscal"]) && line>=0) NativePublicFinance.BookPaid(w,n,line,hole);
                    paid+=hole;
                    if (mark["unpaid"]!=null) mark["unpaid"]=0;
                }
                foreach (var id in Loans(s).ToArray())
                {
                    var l=LoanById(w,id); double x=all?Owed(l):Math.Max(0,D(l,"arrears"));
                    if (x<=0) continue;
                    NativeMoney.Pay(w,4,n,1,b,x);
                    if (Has(w.State["fiscal"]) && line>=0) NativePublicFinance.BookSpend(w,n,line,x,Scalar.Integer(bd["state"]));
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
                double debt=loans.Sum(Owed);
                Note(w,reasons,"bank",Scalar.Integer(loans[0]["bank"]),"bankrupt",bd,debt,new JArray(Factor("missed_months",D(sh,"missedMonths")),
                    Factor("debt",debt),Factor("book",D(sh,"book")),Factor("bank_holds",1)));
                int start=week-new GameDate(week).WeekOfMonth;
                var pick=loans.Where(l=>D(l,"arrears")>0 || Scalar.Text(l["kind"])=="overdraft" || D(l,"arrWeek",-1)>=start).ToArray();
                if (pick.Length==0) pick=loans;
                var financed=pick.Where(l=>Scalar.Text(l["kind"])!="overdraft").ToArray();
                double total=D(sh,"lv"), lv=financed.Length==0?total:Math.Min(total,Math.Max(1,financed.Sum(l=>Math.Min(D(l,"lv",total),total))));
                BuildingMetrics.Put(bd,BuildingMetrics.Field.LossWeeks,0);
                var held=sh;
                if (lv<total)
                {
                    held=NewShare(Scalar.Integer(sh["type"]),Scalar.Integer(sh["id"]),lv);
                    foreach (var k in new[]{"book","cash"}) { held[k]=D(sh,k)*(lv/total); sh[k]=D(sh,k)-D(held,k); }
                    sh["lv"]=total-lv;
                    var ids=pick.Select(l=>Scalar.Long(l["id"])).ToArray();
                    held["loanIds"]=new JArray(ids);
                    sh["loanIds"]=new JArray(Loans(sh).Values<long>().Where(id=>!ids.Contains(id)));
                    foreach (var l in pick) if (Has(l["lv"])) l["lv"]=Math.Min(D(l,"lv"),lv);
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
            foreach (var l in Debts(w,h))
            {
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
            foreach (string k in new[]{"shares","bankHeld","heldBy","heldSince","moth","hold"}) bd.Remove(k);
            bd["closed"]=true; BuildingMetrics.PutCount(bd,BuildingMetrics.Field.Run,0); bd["capacity"]=0; bd["mothballed"]=false;
            OwnerNote(w,reasons,bd,"scrap",lost,new JArray(Factor("capacity",cap),Factor("built",D(bd,"built")),Factor("debt",lost)));
        }
        public static void DownsizeLevel(NativeWorld w,JArray reasons,JObject scratch,int b)
        {
            var bd=Building(w,b); var shares=NormShares(w,bd);
            ReconcileCash(bd);
            double empty=Empty(bd), lv=D(bd,"levels"), lost=0;
            var sh=(JObject)shares.OrderByDescending(s=>D(s,"lv")).First();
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
