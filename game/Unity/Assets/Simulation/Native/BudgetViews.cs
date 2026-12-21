using System;
using System.Collections.Generic;
using System.Linq;
using System.Globalization;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeCurrency
    {
        internal static JObject PremiumBreakdown(NativeWorld w,int n)
        {
            var fields=new JObject();
            double total=Premium(w,n,0,fields);
            var parts=new JObject();
            foreach(var p in fields.Properties()) parts[p.Name.Substring("premium_".Length)]=p.Value;
            return new JObject {["total"]=total,["parts"]=parts};
        }
    }

    // Per player session. Keep observations outside the saved simulation, across week forks.
    public sealed partial class BudgetViews
    {
        readonly List<Sample> samples=new List<Sample>();
        readonly List<(int week,double confidence,double reserves,double? price)> cycle=new List<(int,double,double,double?)>();
        JArray bondBook;
        JObject[] health;
        static readonly string[] Phases={"recovery","expansion","overheating","panic","depression"};
        static readonly string[] Standards={"Silver","Bimetallic","Gold","Paper"};
        static readonly string[] Health={"failing","rebuilding","weak","stretched","sound"};
        static readonly string[] DebtCommands={"issue_bond","set_repay","repay_now","setBankRate","setLendingLimit",
            "crisisCard","setForeignLimit","capitalControls","suspendGold"};
        static double V(NativeWorld w,JToken a,int i,double fallback=0) =>
            a is JObject?NativeWorld.NumberAt(w.Column(a), i):fallback;
        static int Week(NativeWorld w)=>(int)w.State["week"];
        static GameDate Date(NativeWorld w)=>new GameDate(Week(w),(int?)w.State["startYear"]??1836);
        static int Count(NativeWorld w,string key)=>(int)w.State["dims"][key];
        static double N(NativeWorld w,string key,int n)=>V(w,w.State["nations"][key],n);
        static double B(NativeWorld w,string key,int n)=>V(w,w.State["banks"][key],n);
        static bool Knows(NativeWorld w,int n,string tech)
        {
            var t=w.Data["techs"];
            int? id=(int?)t?["index"]?[tech];
            return id.HasValue && N(w,"tech",n*((JArray)t["rows"]).Count+id.Value)==1;
        }
        static double Reserves(NativeWorld w,int n)=>(B(w,"gold",n)+B(w,"silver",n)*((double?)w.State["continent"]["bullion"]?["silverPrice"]??1/15.5))/N(w,"par",n);
        static double? Price(NativeWorld w,int n)
        {
            var m=w.State["markets"];
            var capital=(string)w.Data["nations"]["rows"][n]["capital"];
            if(capital==null || !(m?["base"] is JObject)) return null;
            int? cs=(int?)w.Data["states"]["index"][capital];
            if(cs==null) return null;
            int goods=Count(w,"nGoods");
            var want=new double[goods];
            for(int i=0;i<Count(w,"nStates");i++)
                if(V(w,w.State["states"]["nation"],i)==n)
                    for(int g=0;g<goods;g++) want[g]+=V(w,m["demand"],i*goods+g);
            double a=0,b=0;
            for(int g=0;g<goods;g++)
            {
                string kind=(string)w.Data["goods"]["rows"][g]["kind"];
                if(want[g]<=0 || (w.Data["services"]==null && (kind=="freight" || kind=="service"))) continue;
                int cell=cs.Value*goods+g;
                double basis=V(w,m["base"],cell),price=V(w,m["price"],cell);
                if(basis<=0 || price<=0) continue;
                a+=price*want[g]; b+=basis*want[g];
            }
            return b>0?a/b:(double?)null;
        }
        static JObject BankHealth(NativeWorld w,int n)
        {
            double capital=B(w,"capital",n),loans=B(w,"loans",n);
            int h=capital<0?0:B(w,"freezeUntil",n)>Week(w)?1:capital<.016*B(w,"deposits",n)?2:
                capital<.08*loans || B(w,"room",n)<0?3:4;
            return JObject.FromObject(new {health=Health[h],cracks=4-h,ratio=loans>0?capital/loans:(double?)null});
        }
        public void Record(NativeWorld w,int n,JObject scratch,JArray reasons)
        {
            int week=Week(w);
            if(samples.Count>0 && samples[samples.Count-1].week==week) return;
            BankEvents(w,reasons);
            samples.Add(new Sample(w,n));
            if(samples.Count>52) samples.RemoveAt(0);
            if(!(w.State["fin"] is JObject) || !(w.State["banks"] is JObject) || !(w.State["credit"] is JObject)) return;
            if(bondBook==null || new GameDate(week-1).MonthEnd)
            {
                bondBook=(JArray)w.State["credit"]["bonds"].DeepClone();
                health=Enumerable.Range(0,Count(w,"nNations")).Select(i=>BankHealth(w,i)).ToArray();
            }
            cycle.Add((week,(float)B(w,"conf",n),(float)Reserves(w,n),(float?)Price(w,n)));
            if(cycle.Count>1000) cycle.RemoveAt(0);
        }
        public void Read(NativeWorld w,int n,string panel,JObject view,bool omitReturns=false)
        {
            if(panel=="debt") view["debt"]=Debt(w,n);
            if(panel?.StartsWith("debt|",StringComparison.Ordinal)==true)
                view["quote"]=Quote(w,n,double.Parse(panel.Substring(5),CultureInfo.InvariantCulture));
            if(panel=="budget") Budget(w,n,view,omitReturns);
        }
        static JObject Info(string key,string label,string icon,double? value,string unit=null)
        {
            var row=JObject.FromObject(new {key,label,icon,value,sign=0});
            if(unit!=null) row["unit"]=unit;
            return row;
        }
        static JObject Quote(NativeWorld w,int n,double amount)
        {
            if(!(amount>=1) || double.IsInfinity(amount)) throw new ArgumentException("Invalid bond amount");
            double debt=N(w,"debt",n),output=N(w,"outputYear",n);
            bool spell=NativeCurrency.InSpell(w,n);
            double sells=Math.Min(amount,spell?0:Math.Max(0,NativeCurrency.LimitOf(w,n)-debt));
            double rate=(NativeFinance.BankRateOf(w,n)+NativeCurrency.PremiumOf(w,n,amount))*NativeCurrency.LoanRateMult(w,n);
            double? before=output>0?debt/output:(double?)null,after=output>0?(debt+amount)/output:(double?)null;
            string label=before<.5 && after>=.5 || before<.8 && after>=.8 ?
                (after>=.8?"Crosses 0.8: tax crisis risk":"Crosses 0.5: bonds get dearer"):"Crosses no mark";
            var cross=Info("cross",label,"warning",null); cross["word"]=true;
            var result=new JObject {["title"]="Bond issue",["icon"]="scroll",["lines"]=new JArray(
                Info("rate","Rate of the new bond","coin",rate,"pct"),
                Info("sells","Can sell (credit limit less debt; buyers permitting)","coin",sells,"money"),
                Info("gauge","Debt ÷ yearly output after","treasury",after,"ratio"),cross)};
            if(spell) result["hint"]="In a default spell: no bond sells until it ends.";
            else if(sells<amount) result["hint"]=$"Over the credit limit: only {Math.Floor(100*sells/amount+.5)}% of it can sell.";
            return result;
        }
        JObject Debt(NativeWorld w,int n,bool omitCapital=false)
        {
            var s=w.State; var c=s["central"] as JObject; var f=s["fiscal"] as JObject; var cr=s["credit"] as JObject;
            if(!(s["fin"] is JObject) || c==null || cr==null || !(s["nations"]["debt"] is JObject)) return null;
            var rows=(JArray)w.Data["nations"]["rows"];
            string Id(int i)=>(string)rows[i]["id"];
            string Name(int i)=>(string)rows[i]["name"]??Id(i);
            string Standard(int i)=>Standards[(int)N(w,"standard",i)];
            double Bank(string k)=>B(w,k,n);
            double Central(string k)=>V(w,c[k],n);
            double Nat(string k)=>N(w,k,n);
            double Timer(int i,string k)=>Math.Max(0,B(w,k,i)-Week(w));
            var banks=new JArray(); var exchange=new JArray(); var bonds=new JArray();
            // Only Capital and standalone Debt display international banking and exchange tables.
            if(!omitCapital) for(int i=0;i<rows.Count;i++)
            {
                if((bool?)rows[i]["playable"]==false) continue;
                var h=health?[i]??BankHealth(w,i);
                double strain=Timer(i,"strainUntil"),freeze=Timer(i,"freezeUntil");
                banks.Add(JObject.FromObject(new {id=Id(i),nation=Name(i),health=h["health"],cracks=h["cracks"],ratio=h["ratio"],
                    deposits=B(w,"deposits",i),loans=B(w,"loans",i),capital=B(w,"capital",i),conf=B(w,"conf",i),
                    phase=Phases[(int)B(w,"phase",i)],failures=B(w,"failures",i),strain,freeze,timers=Math.Max(strain,freeze)}));
                if(i==n) continue;
                var parts=new JArray(Info("par_n",$"Par of {Id(n)} (gold per unit)","gold",Nat("par")),
                    Info("par_m",$"Par of {Id(i)} (gold per unit)","gold",N(w,"par",i)),
                    Info("fee","Exchange fee on each conversion","coin",.005,"pct"));
                exchange.Add(JObject.FromObject(new {nation=Name(i),standard=Standard(i),rate=Nat("par")/N(w,"par",i),
                    parts,id=$"fx:{Id(n)}:{Id(i)}"}));
            }
            double raised=0,diverted=0;
            foreach(var x in bondBook??(JArray)cr["bonds"])
            {
                int issuer=(int)x["issuer"],holder=(int)x["holder"],start=(int)x["start"];
                string holderType=(string)x["holderType"],kind=(string)x["kind"];
                double face=(double)x["face"]; bool own=issuer==n;
                if(face<=0 || !(own || holderType=="bank" && holder==n)) continue;
                if(own && Week(w)-start<52 && (string)x["purpose"]!="start")
                { raised+=face; if(holderType=="owners") diverted+=face; }
                int? term=(int?)x["term"];
                bonds.Add(JObject.FromObject(new {own,id=x["id"],term,holderType,issuer=Name(issuer),
                    holder=holderType=="bank"?"Banks of "+Name(holder):holderType,kind,face,rate=x["rate"],purpose=x["purpose"],start,
                    remaining=kind=="perpetual" || !term.HasValue?(int?)null:Math.Max(0,start+term.Value-Week(w))}));
            }
            int law=(int)Nat("banking"),head=(int)c["ringHead"],manual=(int)Central("manual");
            bool on=law==3,limitTool=on && Knows(w,n,"T-44");
            double? reserveRatio=law==0?(double?)null:law==1?.15:.25;
            double capitalRatio=law==1?.05:.08,conf=Bank("conf"),bank=NativeFinance.BankRateOf(w,n),reserves=Reserves(w,n);
            double loans=Bank("loans")+Bank("foreign")+Bank("bondsHeld")+Bank("foreignBonds");
            double Room(double ratio)=>reserveRatio.HasValue ?
                Math.Min(reserves/reserveRatio.Value-Bank("deposits"),Bank("capital")/ratio-loans)*(.5+.5*Math.Min(100,Math.Max(0,conf))/100):0;
            var rates=Enumerable.Range(0,17).Select(i=>{
                double rate=(4+i)/200d;
                return new {rate,loan=NativeFinance.LoanRate(rate,conf),weeks=(int)Math.Ceiling(Math.Abs(rate-bank)/.005-1e-9)*4};
            });
            var limits=Enumerable.Range(0,21).Select(i=>new {factor=(15+i)/20d,room=Room(capitalRatio*((15+i)/20d))});
            double growth=CentralBank.LendGrowth(V(w,c["loansRing"],13*n+head),V(w,c["loansRing"],13*n+(head+1)%13));
            double service=Nat("serviceYear"),revenue=Nat("revenueYear"),limit=NativeCurrency.LimitOf(w,n);
            var date=Date(w);
            var result=JObject.FromObject(new {
                date=new {week=date.Week,year=date.Year,month=date.Month,weekOfYear=date.WeekOfYear,weekOfMonth=date.WeekOfMonth,monthEnd=date.MonthEnd},
                banks,exchange,cycle=cycle.Skip(Math.Max(0,cycle.Count-52)).Select(x=>x.confidence),
                prices=cycle.Select(x=>x.price),metal=cycle.Skip(Math.Max(0,cycle.Count-14)).Select(x=>x.reserves),
                debt=Nat("debt"),output=Nat("outputYear"),revenue,service,breach=Bonds.MustDefault(service,revenue,true),
                serviceThreshold=.4,spell=NativeCurrency.InSpell(w,n),spellWeek=Nat("spellWeek"),limit=double.IsInfinity(limit)?(double?)null:limit,
                rate=NativeCurrency.BorrowRate(w,n),premium=NativeCurrency.PremiumBreakdown(w,n),raised,diverted,bonds,
                fiscal=f==null?null:new {pace=V(w,f["pace"],n),maximum=.03,kinds=new[]{"10y","20y","perpetual"},keep=V(w,f["keep"],n),
                    repay=V(w,f["repayOrder"],n),issues=f["issueOrders"].Where(x=>(int)x["nation"]==n).Sum(x=>(double)x["face"])},
                credit=new {reserves,deposits=Bank("deposits"),capital=Bank("capital"),loans,reserveRatio,conf,growth,
                    strain=Timer(n,"strainUntil"),continent=s["continent"]["rate"],crises=(int?)(s["continent"]["crisis"] as JObject)?["count"]??0,
                    price=Price(w,n),goldNet=Nat("goldNet"),hoard=Bank("hoard"),claims=Bank("foreign"),
                    room=Room(capitalRatio*(limitTool?Central("limitFactor"):1)),phase=Phases[(int)Bank("phase")],panic=Bank("panic")!=0,
                    rate=bank,loan=NativeFinance.LoanRate(bank,conf),rateTarget=Central("rateTarget"),factor=Central("limitFactor"),
                    gold=Central("gold"),lent=Central("lent"),manualRate=(manual&1)!=0,manualLimit=(manual&2)!=0,
                    policy=new {rate=on,lolr=on && Knows(w,n,"T-38"),limit=limitTool},rates,limits,card=Central("card"),
                    canBail=law>=2,standard=Standard(n),canSuspend=Nat("standard")==2,foreignLimit=V(w,cr["foreignLimit"],n),
                    controls=V(w,cr["controls"],n)!=0,par=Nat("par")},
                pending=w.Inbox.Where(x=>(string)x["nation"]==Id(n) && (string)x["src"]!="ai" && DebtCommands.Contains((string)x["kind"])).Select(x=>x["kind"])
            });
            if(omitCapital)
            {
                result.Remove("banks");
                result.Remove("exchange");
            }
            CreditDetail(w,n,result,reserveRatio??0,omitCapital);
            return result;
        }
    }
}
