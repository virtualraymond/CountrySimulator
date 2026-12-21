using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePublicFinance
    {
        static double At(NativeWorld w,string group,string key,int i,double missing=0)=>
            w.State[group]?[key] switch
            {
                JArray list when i>=0 && i<list.Count => Scalar.OptionalReal(list[i])??missing,
                JObject column => NativeWorld.NumberAt(w.Column(column), i),
                _ => missing
            };
        public static bool Capped(NativeWorld w,int n)=>
            Scalar.OptionalFlag(w.Data["nations"]["rows"][n]["playable"])==false ||
            At(w,"nations","spell",n)==1 || At(w,"nations","carry",n)==1;
        public static double WasteOf(NativeWorld w,int n)=>At(w,"bureau","d",n);
        public static double LevelOf(NativeWorld w,int n,int line)=>At(w,"fiscal","level",n*18+line);
        public static double Unemp(NativeWorld w,int s)
        {
            double value=At(w,"fiscal","uOverride",s,-1);
            if(value>=0) return value;
            double total=At(w,"households","labour",s);
            return total>0?Math.Min(1,Math.Max(0,At(w,"households","jobless",s)/total)):0;
        }
        public static double AvgU(NativeWorld w,int n,int k)
        {
            int c=(int)At(w,"fiscal","uCount",n),m=Math.Min(Math.Min(k,c),12);
            double total=0;
            for(int j=1;j<=m;j++) total+=At(w,"fiscal","uRing",n*12+(c-j)%12);
            return m>0?total/m:0;
        }
        static double TaxWeek(NativeWorld w,int n)
        {
            double t=At(w,"flows","levyWeek",n);
            for(int i=0;i<6;i++) t+=At(w,"flows","taxWeek",n*6+i);
            return t;
        }
        public static double InterestWeek(NativeWorld w,int n)
        {
            double t=0;
            foreach(var b in w.State["credit"]?["bonds"] as JArray??new JArray())
                if(Scalar.Integer(b["issuer"])==n && Scalar.Real(b["face"])>0) t+=Scalar.Real(b["rate"])/52*Scalar.Real(b["face"]);
            return t;
        }
        static double Month(NativeWorld w,int n,int weeks,string key,double current,int start)
        {
            int week=Scalar.Integer(w.State["week"]);
            for(int j=start;j<weeks;j++) current+=At(w,"fiscal",key,n*52+(week-j+52)%52);
            return current;
        }
        public static double MonthTax(NativeWorld w,int n,int monthWeeks)=>Month(w,n,monthWeeks,"taxRing",TaxWeek(w,n),1);
        public static double MonthInterest(NativeWorld w,int n,int monthWeeks)=>Month(w,n,monthWeeks,"intRing",InterestWeek(w,n),1);

        sealed partial class Week
        {
            static readonly int[] obligations={4,11,12,13,14,15,16,17};
            void Obligations()
            {
                var ring=D(f,"obl4",32*nn);
                for(int n=0;n<nn;n++) for(int k=0;k<8;k++)
                {
                    int b=n*32+k*4,i=n*18+obligations[k];
                    ring[b+GameDate.Slot(week, 4)]=V(fl,"spendWeek",i);
                    D(f,"need")[i]=(ring[b]+ring[b+1]+ring[b+2]+ring[b+3])/4;
                }
            }
            void Unemployment(System.Collections.Generic.List<int>[] districts)
            {
                var count=w.Column<int>(f["uCount"]);
                for(int n=0;n<nn;n++)
                {
                    double weight=0,total=0;
                    foreach(int s in districts[n])
                    {
                        double force=Math.Max(0,V(h,"labour",s));
                        weight+=force;
                        total+=force*Unemp(w,s);
                    }
                    D(f,"uRing")[n*12+count[n]%12]=weight>0?total/weight:0;
                    count[n]++;
                }
            }
            JObject Reason(int n,string act,double amount,params (string name,double? value)[] factors)
            {
                var because=new JArray();
                foreach(var a in factors) because.Add(new JObject{["factor"]=a.name,["value"]=a.value});
                var r=new JObject{["week"]=week,["kind"]="budget",["actor"]=new JObject{["type"]="nation",["id"]=tables["nations"][n]["id"]},
                    ["act"]=act,["amount"]=amount,["because"]=because};
                reasons.Add(r);
                return r;
            }
            double Buffer(int n)=>V(f,"keep",n)*V(f,"spendMonth",n)/(date.WeekOfMonth+1);
            void Repay(int n)
            {
                double Room()=>Math.Max(0,V(nat,"treasury",n)-Buffer(n));
                double debt=V(nat,"debt",n),pace=V(f,"pace",n),amount=0;
                if(V(f,"forced",n)==0 && debt>0)
                {
                    if(V(f,"auto",n)!=0)
                    {
                        double avg=AvgU(w,n,12);
                        if(avg<.05 && V(f,"works",n)==0) amount=Math.Min(pace*debt,Room());
                        byte on=(byte)(amount>0?1:0);
                        if(V(f,"repaying",n)!=on)
                        {
                            w.Column<byte>(f["repaying"])[n]=on;
                            double output=V(nat,"outputYear",n);
                            Reason(n,on>0?"repay_start":"repay_stop",amount,
                                ("debt_output",output>0?debt/output:(double?)null),("unemployment_avg12",avg),("pace",pace));
                        }
                    }
                    else if(pace>0) amount=Math.Min(pace*debt,Room());
                }
                // Only face changes during these adjacent payments. Keep the stable
                // ordering local and let RedeemBond read the current face each time.
                double order=V(f,"repayOrder",n);
                var ordered=amount>0 && order>0 && V(f,"forced",n)==0
                    ? NativeCurrency.RepaymentOrder(w,n).ToArray() : null;
                void Pay(double value)
                {
                    if(value>0) BookSpend(w,n,10,ordered==null
                        ? NativeCurrency.RedeemEarly(w,reasons,scratch,n,value)
                        : NativeCurrency.RedeemOrdered(w,reasons,scratch,value,ordered));
                }
                Pay(amount);
                D(f,"repayOrder")[n]=0;
                if(order>0 && V(f,"forced",n)==0 && V(nat,"debt",n)>0)
                    Pay(Math.Min(order,Math.Min(Room(),V(nat,"debt",n))));
            }
            void RevenueLimit(int n,bool partialDefault)
            {
                int weeks=date.WeekOfMonth+1;
                double r=Month(w,n,weeks,"taxRing",0,0);
                double s=V(f,"spendMonth",n),p=Math.Max(0,V(f,"lineMonth",n)-V(f,"siteMonth",n)),q=Math.Max(0,s-p);
                if(partialDefault)
                {
                    double from=V(nat,"spellWeek",n,-1),debt=V(nat,"debt",n);
                    if(V(nat,"spell",n)!=1 || debt<=0 || from<0 || from>week-weeks+1 || !(q>r+1e-9)) return;
                    if((state["credit"]?["defaults"] as JArray)?.Any(d=>Scalar.Integer(d["nation"])==n && Scalar.Text(d["kind"])=="partial" && Scalar.Integer(d["week"])>=from)==true) return;
                    Reason(n,"spell_over_revenue",q-r,("revenue",r),("paid_first",q),("debt",debt));
                    NativeCurrency.DefaultOn(w,reasons,scratch,n,"partial");
                    return;
                }
                if(!Capped(w,n)) return;
                bool nb=Scalar.OptionalFlag(tables["nations"][n]["playable"])==false;
                double t=V(nat,"treasury",n),low=nb && t>0?V(state["ai"],"bandLo",n,Buffer(n)):0;
                double available=r+(t<0?t:nb?Math.Max(0,t-low):0);
                if(s<=available || s<=0 || p<=0) return;
                double k=Math.Min(1,Math.Max(0,available-q)/p);
                for(int l=0;l<=7;l++) if(l!=6) D(f,"level")[n*18+l]*=k;
                Reason(n,"revenue_cap",k,("revenue",r),("spending",s),("lines_0_7",p),("paid_first",q),("treasury",t));
            }
            void Annual(int n,string prefix,string year,double value)
            {
                var set=w.Column<byte>(f[prefix+"Set"]);
                var avg=D(f,prefix+"Avg");
                var total=D(f,year);
                D(f,prefix+"Ring")[n*52+GameDate.Slot(week, 52)]=value;
                if(set[n]!=0) avg[n]+=(value-avg[n])/13;
                else { avg[n]=total[n]>0?total[n]/52:value; set[n]=1; }
                total[n]=52*avg[n];
            }
            void Close(double[] interest)
            {
                for(int n=0;n<nn;n++)
                {
                    Annual(n,"tax","taxYear",TaxWeek(w,n));
                    Annual(n,"int","interestYear",interest[n]);
                }
                if(date.MonthEnd)
                {
                    EnsureMonth(w);
                    for(int n=0;n<nn;n++) RevenueLimit(n,true);
                    for(int n=0;n<nn;n++) RevenueLimit(n,false);
                    foreach(string key in new[]{"spendMonth","lineMonth","siteMonth"}) Array.Clear(D(f,key),0,nn);
                }
                if(date.WeekOfYear==51)
                {
                    Array.Copy(D(f,"interestYear"),D(f,"interestPrev"),nn);
                    Array.Copy(D(f,"taxYear"),D(f,"taxPrev"),nn);
                }
            }
        }
    }
}
