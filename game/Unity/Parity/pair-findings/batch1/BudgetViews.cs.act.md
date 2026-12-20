# BudgetViews.cs (act)

- C# file: `Unity/Assets/Simulation/Native/BudgetViews.cs`
- JavaScript reference: `ui/screens/money/budget.js`
- Model: claude-opus-5-5 (high effort); 37497 tokens in, 24333 out, about $0.64
- Prompt: first version (performance, allocation-light)
- Result: candidate not applied and not parity-checked.

---

## Changes

- **`Price`, state loop limit:** `Count(w,"nStates")` was re-read on every loop pass. It is now read once, at the same point where it was first read before.
- **`Price`, token lookups:** `w.State["states"]["nation"]`, `markets["demand"]`, `markets["base"]`, `markets["price"]`, `Data["goods"]["rows"]` and `Data["services"]` were looked up again for every state and every good. Each is now looked up once.
  - Lookups that the original only reached under a condition are still made only at that point, the first time it is reached.
- **`Price`, columns:** `w.Column(...)` is now called once per column instead of once per element.
  - Each column is still first loaded at the exact point the original first loaded it.
  - Values still pass through `(double)` before use, as they did when they came back through `V`.
- **`Record`, bank health:** `Enumerable.Range(...).Select(...).ToArray()` is replaced by a plain loop into a pre-sized array.
  - It is assigned to `health` only after it is complete, as before.
  - A negative count throws the same `ArgumentOutOfRangeException("count")`.
- **`Debt`, week:** `Week(w)` was read for every bank's timers and every bond. It is now cached on first use.
- **`Debt`, own values:** `Nat("par")`, `Id(n)`, `Bank("deposits")` and `Bank("capital")` were recomputed per row, per inbox item or per `Room` call. Each is now cached on first use, so the first evaluation still happens at the original point.
- **`Debt`, `Room` scale:** the confidence factor in `Room` is computed once. It is the same expression on constant inputs, so the result is identical.
- **`Debt`, issue total:** the `issueOrders` `Where(...).Sum(...)` is replaced by a static loop helper.
  - It is called in the same position inside the anonymous object, so evaluation order is unchanged.
  - Elements are filtered and summed in the same order.
  - A missing array still throws `ArgumentNullException("source")`.
- **`Debt`, pending commands:** `DebtCommands.Contains` (LINQ) is replaced by `Array.IndexOf`, which is the same default string comparison the LINQ call ends up using.

**Left unchanged on purpose:**
- `JObject.FromObject` with anonymous types, and the lazy `Skip`/`Select`/`Where` sequences inside the serialised object. Changing them could change the JSON, through global `JsonConvert.DefaultSettings`, `$type` handling, or boxing of int vs long. It could also change when those sequences are evaluated.
- `List.RemoveAt(0)` on `samples` and `cycle`. Those fields belong to a partial class whose other parts may depend on their type.

## Risks

- **Column caching in `Price`:** this assumes `NativeWorld.Column` is a pure lookup, with no side effects and the same result within one call. Nothing is mutated during `Price`, so the values are identical under that assumption.
- **All other changes:** none.

```csharp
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
            int nStates=Count(w,"nStates");
            if(nStates>0)
            {
                JToken nationTok=w.State["states"]["nation"];
                bool nationIs=nationTok is JObject;
                var nationCol=nationIs?w.Column(nationTok):default;
                var demandCol=nationCol;   // same column type; overwritten before any use
                bool demandReady=false,demandIs=false;
                for(int i=0;i<nStates;i++)
                {
                    double nat=nationIs?(double)NativeWorld.NumberAt(nationCol,i):0;
                    if(nat!=n) continue;
                    if(goods>0 && !demandReady)
                    {
                        JToken demandTok=m["demand"];
                        demandIs=demandTok is JObject;
                        if(demandIs) demandCol=w.Column(demandTok);
                        demandReady=true;
                    }
                    int row=i*goods;
                    for(int g=0;g<goods;g++) want[g]+=demandIs?(double)NativeWorld.NumberAt(demandCol,row+g):0;
                }
            }
            double a=0,b=0;
            if(goods>0)
            {
                JToken goodRows=w.Data["goods"]["rows"];
                bool noServices=w.Data["services"]==null;
                JToken baseTok=m["base"];
                var baseCol=false?w.Column(baseTok):default;   // typed placeholder; Column is not called here
                var priceCol=baseCol;
                bool baseReady=false,priceReady=false,priceIs=false;
                int cellBase=cs.Value*goods;
                for(int g=0;g<goods;g++)
                {
                    string kind=(string)goodRows[g]["kind"];
                    if(want[g]<=0 || (noServices && (kind=="freight" || kind=="service"))) continue;
                    int cell=cellBase+g;
                    if(!baseReady){ baseCol=w.Column(baseTok); baseReady=true; }
                    double basis=(double)NativeWorld.NumberAt(baseCol,cell);
                    if(!priceReady)
                    {
                        JToken priceTok=m["price"];
                        priceIs=priceTok is JObject;
                        if(priceIs) priceCol=w.Column(priceTok);
                        priceReady=true;
                    }
                    double price=priceIs?(double)NativeWorld.NumberAt(priceCol,cell):0;
                    if(basis<=0 || price<=0) continue;
                    a+=price*want[g]; b+=basis*want[g];
                }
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
                int nations=Count(w,"nNations");
                if(nations<0) throw new ArgumentOutOfRangeException("count");
                var hs=new JObject[nations];
                for(int i=0;i<nations;i++) hs[i]=BankHealth(w,i);
                health=hs;
            }
            cycle.Add((week,(float)B(w,"conf",n),(float)Reserves(w,n),(float?)Price(w,n)));
            if(cycle.Count>1000) cycle.RemoveAt(0);
        }
        public void Read(NativeWorld w,int n,string panel,JObject view)
        {
            if(panel=="debt") view["debt"]=Debt(w,n);
            if(panel?.StartsWith("debt|",StringComparison.Ordinal)==true)
                view["quote"]=Quote(w,n,double.Parse(panel.Substring(5),CultureInfo.InvariantCulture));
            if(panel=="budget") Budget(w,n,view);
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
        // Same filter and summation order as issueOrders.Where(nation==n).Sum(face); null source throws as LINQ does.
        static double IssueTotal(JToken orders,int n)
        {
            if(orders==null) throw new ArgumentNullException("source");
            double sum=0;
            foreach(var x in orders)
                if((int)x["nation"]==n) sum+=(double)x["face"];
            return sum;
        }
        JObject Debt(NativeWorld w,int n)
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
            // Values read on first use (same point as before), then reused.
            int weekCache=0; bool weekSet=false;
            int Wk(){ if(!weekSet){ weekCache=Week(w); weekSet=true; } return weekCache; }
            double parCache=0; bool parSet=false;
            double ParN(){ if(!parSet){ parCache=Nat("par"); parSet=true; } return parCache; }
            string myId=null; bool myIdSet=false;
            string MyId(){ if(!myIdSet){ myId=Id(n); myIdSet=true; } return myId; }
            double Timer(int i,string k)=>Math.Max(0,B(w,k,i)-Wk());
            var banks=new JArray(); var exchange=new JArray(); var bonds=new JArray();
            for(int i=0;i<rows.Count;i++)
            {
                if((bool?)rows[i]["playable"]==false) continue;
                var h=health?[i]??BankHealth(w,i);
                double strain=Timer(i,"strainUntil"),freeze=Timer(i,"freezeUntil");
                banks.Add(JObject.FromObject(new {id=Id(i),nation=Name(i),health=h["health"],cracks=h["cracks"],ratio=h["ratio"],
                    deposits=B(w,"deposits",i),loans=B(w,"loans",i),capital=B(w,"capital",i),conf=B(w,"conf",i),
                    phase=Phases[(int)B(w,"phase",i)],failures=B(w,"failures",i),strain,freeze,timers=Math.Max(strain,freeze)}));
                if(i==n) continue;
                var parts=new JArray(Info("par_n",$"Par of {MyId()} (gold per unit)","gold",ParN()),
                    Info("par_m",$"Par of {Id(i)} (gold per unit)","gold",N(w,"par",i)),
                    Info("fee","Exchange fee on each conversion","coin",.005,"pct"));
                exchange.Add(JObject.FromObject(new {nation=Name(i),standard=Standard(i),rate=ParN()/N(w,"par",i),
                    parts,id=$"fx:{MyId()}:{Id(i)}"}));
            }
            double raised=0,diverted=0;
            foreach(var x in bondBook??(JArray)cr["bonds"])
            {
                int issuer=(int)x["issuer"],holder=(int)x["holder"],start=(int)x["start"];
                string holderType=(string)x["holderType"],kind=(string)x["kind"];
                double face=(double)x["face"]; bool own=issuer==n;
                if(face<=0 || !(own || holderType=="bank" && holder==n)) continue;
                if(own && Wk()-start<52 && (string)x["purpose"]!="start")
                { raised+=face; if(holderType=="owners") diverted+=face; }
                int? term=(int?)x["term"];
                bonds.Add(JObject.FromObject(new {own,id=x["id"],term,holderType,issuer=Name(issuer),
                    holder=holderType=="bank"?"Banks of "+Name(holder):holderType,kind,face,rate=x["rate"],purpose=x["purpose"],start,
                    remaining=kind=="perpetual" || !term.HasValue?(int?)null:Math.Max(0,start+term.Value-Wk())}));
            }
            int law=(int)Nat("banking"),head=(int)c["ringHead"],manual=(int)Central("manual");
            bool on=law==3,limitTool=on && Knows(w,n,"T-44");
            double? reserveRatio=law==0?(double?)null:law==1?.15:.25;
            double capitalRatio=law==1?.05:.08,conf=Bank("conf"),bank=NativeFinance.BankRateOf(w,n),reserves=Reserves(w,n);
            double loans=Bank("loans")+Bank("foreign")+Bank("bondsHeld")+Bank("foreignBonds");
            double depCache=0; bool depSet=false;
            double Dep(){ if(!depSet){ depCache=Bank("deposits"); depSet=true; } return depCache; }
            double capCache=0; bool capSet=false;
            double Cap(){ if(!capSet){ capCache=Bank("capital"); capSet=true; } return capCache; }
            double roomScale=.5+.5*Math.Min(100,Math.Max(0,conf))/100;
            double Room(double ratio)=>reserveRatio.HasValue ?
                Math.Min(reserves/reserveRatio.Value-Dep(),Cap()/ratio-loans)*roomScale:0;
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
                    repay=V(w,f["repayOrder"],n),issues=IssueTotal(f["issueOrders"],n)},
                credit=new {reserves,deposits=Dep(),capital=Cap(),loans,reserveRatio,conf,growth,
                    strain=Timer(n,"strainUntil"),continent=s["continent"]["rate"],crises=(int?)(s["continent"]["crisis"] as JObject)?["count"]??0,
                    price=Price(w,n),goldNet=Nat("goldNet"),hoard=Bank("hoard"),claims=Bank("foreign"),
                    room=Room(capitalRatio*(limitTool?Central("limitFactor"):1)),phase=Phases[(int)Bank("phase")],panic=Bank("panic")!=0,
                    rate=bank,loan=NativeFinance.LoanRate(bank,conf),rateTarget=Central("rateTarget"),factor=Central("limitFactor"),
                    gold=Central("gold"),lent=Central("lent"),manualRate=(manual&1)!=0,manualLimit=(manual&2)!=0,
                    policy=new {rate=on,lolr=on && Knows(w,n,"T-38"),limit=limitTool},rates,limits,card=Central("card"),
                    canBail=law>=2,standard=Standard(n),canSuspend=Nat("standard")==2,foreignLimit=V(w,cr["foreignLimit"],n),
                    controls=V(w,cr["controls"],n)!=0,par=ParN()},
                pending=w.Inbox.Where(x=>(string)x["nation"]==MyId() && (string)x["src"]!="ai" && Array.IndexOf(DebtCommands,(string)x["kind"])>=0).Select(x=>x["kind"])
            });
            CreditDetail(w,n,result,reserveRatio??0);
            return result;
        }
    }
}
```