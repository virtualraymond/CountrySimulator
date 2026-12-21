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
                // Budget summed positive faces in book order. Government loan interest
                // posts separately and does not change the coupon requirement.
                var need=D(f,"need");
                var interest=new double[nn];
                for(int n=0;n<nn;n++) BookSpend(w,n,9,interest[n]=need[n*18+9]);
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
                    var worksSites=new NativePublicServices.WorksSites();
                    for(int n=0;n<nn;n++)
                    {
                        NativePublicServices.Works(w,reasons,scratch,n,(date.Month+1)%12,districts[n],worksSites);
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
                foreach(var p in f["projects"].ToArray())
                {
                    int n=Scalar.Integer(p["nation"]),s=Scalar.Integer(p["state"]);
                    if(Nation(s)!=n) { p.Remove(); continue; }
                    if(Paused(n)) continue;
                    double cash=treasury[n],perWeek=Scalar.Real(p["perWeek"]),weeks=Scalar.Real(p["weeks"]);
                    double speed=V(pol,"buildMult",s,1)*(1+NativeBlocs.Fx(w,n,"buildSpeed"))*(1+.10*V(state["bureau"],"s",n));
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
                    if(Scalar.Text(p["kind"])=="levee") levee[s]=1;
                    else irrigation[s]=(byte)Math.Min(255,irrigation[s]+1);
                    Notice(n,Scalar.Text(p["kind"])+"_done",Scalar.Real(p["cost"]))["where"]=new JObject{["state"]=s};
                    p.Remove();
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
                foreach(var loan in loans.ToArray())
                {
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
                    if(owed<=1e-9) loan.Remove();
                }
            }
        }
    }
}
