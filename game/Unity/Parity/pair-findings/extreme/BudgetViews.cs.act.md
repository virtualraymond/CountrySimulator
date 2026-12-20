# BudgetViews.cs (act)

- C# file: `Unity/Assets/Simulation/Native/BudgetViews.cs`
- JavaScript reference: `ui/screens/money/budget.js`
- Model: claude-opus-5-5 (high effort); 37811 tokens in, 51381 out, about $1.18
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

Ranked by expected gain. All speedups are estimates and have not been measured.

1. **Build the panel JSON directly instead of with `JObject.FromObject`** (allocations / data layout). `Debt`, `Info` and `BankHealth` built every bank row, exchange row, bond row, info line, rate row, limit row and the whole result tree with reflection-based serialization. Each call created a serializer and walked contracts, and every lazy LINQ sequence ran through a writer. They now build `JObject`/`JValue` directly, with the same property order and value kinds:
   - C# ints are stored as boxed ints.
   - Doubles are Float values.
   - `null` becomes a Null-type value.
   - JTokens that already have a parent are deep-cloned on add, which is what serializer `WriteTo` did.
   - Est. **3–10×** on a "debt" panel read, more with many bonds. Also benefits `Quote` and month-end `Record`.
2. **`Price`: resolve each column once, hoist invariants** (hot path / algorithmic constant).
   - Before: each state iteration re-evaluated `Count(nStates)` and `State["states"]["nation"]`. Every demand, base and price read redid `m[...]` plus `w.Column(...)`, and `Data["goods"]["rows"]` was looked up per good.
   - After: each column is resolved once, at exactly the point the original first touched it, then read by index.
   - Est. **2–5×**, and up to orders of magnitude if `Column` decodes on every call. Runs every week in `Record` and on every debt read.
3. **Remove LINQ, closures and enumerators** (allocations).
   - The `rates`/`limits` lambdas forced a heap display class for every local in `Debt`; those are now plain loops.
   - The `cycle`/`prices`/`metal` slices, `issues` sum, `pending` filter and `Record`'s health array are now loops.
   - `DebtCommands.Contains` is now a static ordinal `HashSet`.
   - Est. **1.1–1.3×** on top of change 1.
4. **Hoist small invariants** (hot-path hoisting).
   - `Week(w)` is read once, lazily, instead of about three times per nation and once per bond.
   - The 22 `Room` calls reuse the deposits and capital already read for `credit`, removing 44 column reads, and compute the confidence factor once.
   - Est. **1.05×**.

## 2. Risks

- **Change 1: default serializer settings assumed.** The output is identical only under default `JsonSerializer` settings. If the project sets a global `JsonConvert.DefaultSettings` that changes serialization (null-value handling, converters, contract resolver), the old `FromObject` output would have followed it and the new code does not.
  - The small `date` sub-object still uses `FromObject`, because `GameDate`'s member types are defined in another file.
- **Change 1: integer storage type.** The integers' underlying .NET type inside `JValue` follows my reading of `JTokenWriter` (boxed `int`). The JSON text, explicit casts and `DeepEquals` are identical either way.
- **Changes 2 and 4: reads assumed side-effect free.** These assume `NativeWorld.Column`, `NumberAt` and `B` are side-effect-free reads (a resolved column is reused instead of re-resolved). The evaluation order, short-circuits, first-touch points and exceptions of the original are otherwise preserved.
- **Not done, would need other files:**
  - Caching the bank-table columns in the `Debt` nation loop needs the return type of `NativeWorld.Column`.
  - Making `cycle`/`samples` ring buffers needs the other `BudgetViews` partials, which may index these lists.
  - These were left out.

## 3. Optimised file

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
        static readonly HashSet<string> DebtCommandSet=new HashSet<string>(DebtCommands,StringComparer.Ordinal);

        // JSON values exactly as JObject.FromObject (default settings) wrote them.
        static JValue JStr(string v)=>v==null?JValue.CreateNull():new JValue(v);
        static JValue JNum(double v)=>new JValue(v);
        static JValue JNum(double? v)=>v.HasValue?new JValue(v.Value):JValue.CreateNull();
        static JValue JInt(int v)=>new JValue((object)v);
        static JValue JInt(int? v)=>v.HasValue?new JValue((object)v.Value):JValue.CreateNull();
        static JValue JBool(bool v)=>new JValue(v);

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
                // the nation column, resolved where the first V call resolved it
                var natTok=w.State["states"]["nation"];
                bool natObj=natTok is JObject;
                var nat=natObj?w.Column(natTok):default;
                int i=0;
                while(i<nStates && (natObj?NativeWorld.NumberAt(nat,i):0d)!=n) i++;
                if(i<nStates && goods>0)
                {
                    // first state of the nation: where the demand column was first read
                    var demTok=m["demand"];
                    bool demObj=demTok is JObject;
                    var dem=demObj?w.Column(demTok):default;
                    while(true)
                    {
                        int row=i*goods;
                        for(int g=0;g<goods;g++) want[g]+=demObj?NativeWorld.NumberAt(dem,row+g):0d;
                        for(i++;i<nStates && (natObj?NativeWorld.NumberAt(nat,i):0d)!=n;i++) {}
                        if(i>=nStates) break;
                    }
                }
                else if(natObj)
                    for(i++;i<nStates;i++) NativeWorld.NumberAt(nat,i);   // the remaining nation reads, as before
            }
            double a=0,b=0;
            if(goods>0)
            {
                var goodRows=w.Data["goods"]["rows"];
                var services=w.Data["services"];
                bool Skip(int g)
                {
                    string kind=(string)goodRows[g]["kind"];
                    return want[g]<=0 || (services==null && (kind=="freight" || kind=="service"));
                }
                int gi=0;
                while(gi<goods && Skip(gi)) gi++;
                if(gi<goods)
                {
                    int baseCell=cs.Value*goods;
                    var bc=w.Column(m["base"]);
                    double basis=NativeWorld.NumberAt(bc,baseCell+gi);
                    var priceTok=m["price"];
                    bool priceObj=priceTok is JObject;
                    var pc=priceObj?w.Column(priceTok):default;
                    while(true)
                    {
                        double price=priceObj?NativeWorld.NumberAt(pc,baseCell+gi):0d;
                        if(!(basis<=0 || price<=0)) { a+=price*want[gi]; b+=basis*want[gi]; }
                        for(gi++;gi<goods && Skip(gi);gi++) {}
                        if(gi>=goods) break;
                        basis=NativeWorld.NumberAt(bc,baseCell+gi);
                    }
                }
            }
            return b>0?a/b:(double?)null;
        }
        static JObject BankHealth(NativeWorld w,int n)
        {
            double capital=B(w,"capital",n),loans=B(w,"loans",n);
            int h=capital<0?0:B(w,"freezeUntil",n)>Week(w)?1:capital<.016*B(w,"deposits",n)?2:
                capital<.08*loans || B(w,"room",n)<0?3:4;
            return new JObject{{"health",JStr(Health[h])},{"cracks",JInt(4-h)},{"ratio",JNum(loans>0?capital/loans:(double?)null)}};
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
            var row=new JObject{{"key",JStr(key)},{"label",JStr(label)},{"icon",JStr(icon)},{"value",JNum(value)},{"sign",JInt(0)}};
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
        JObject Debt(NativeWorld w,int n)
        {
            var s=w.State; var c=s["central"] as JObject; var f=s["fiscal"] as JObject; var cr=s["credit"] as JObject;
            if(!(s["fin"] is JObject) || c==null || cr==null || !(s["nations"]["debt"] is JObject)) return null;
            var rows=(JArray)w.Data["nations"]["rows"];
            int weekNow=0; bool weekRead=false;
            int Now(){ if(!weekRead){ weekNow=Week(w); weekRead=true; } return weekNow; }
            string Id(int i)=>(string)rows[i]["id"];
            string Name(int i)=>(string)rows[i]["name"]??Id(i);
            string Standard(int i)=>Standards[(int)N(w,"standard",i)];
            double Bank(string k)=>B(w,k,n);
            double Central(string k)=>V(w,c[k],n);
            double Nat(string k)=>N(w,k,n);
            double Timer(int i,string k)=>Math.Max(0,B(w,k,i)-Now());
            var banks=new JArray(); var exchange=new JArray(); var bonds=new JArray();
            for(int i=0;i<rows.Count;i++)
            {
                if((bool?)rows[i]["playable"]==false) continue;
                var h=health?[i]??BankHealth(w,i);
                double strain=Timer(i,"strainUntil"),freeze=Timer(i,"freezeUntil");
                banks.Add(new JObject{
                    {"id",JStr(Id(i))},{"nation",JStr(Name(i))},{"health",h["health"]},{"cracks",h["cracks"]},{"ratio",h["ratio"]},
                    {"deposits",JNum(B(w,"deposits",i))},{"loans",JNum(B(w,"loans",i))},{"capital",JNum(B(w,"capital",i))},{"conf",JNum(B(w,"conf",i))},
                    {"phase",JStr(Phases[(int)B(w,"phase",i)])},{"failures",JNum(B(w,"failures",i))},
                    {"strain",JNum(strain)},{"freeze",JNum(freeze)},{"timers",JNum(Math.Max(strain,freeze))}});
                if(i==n) continue;
                var parts=new JArray(Info("par_n",$"Par of {Id(n)} (gold per unit)","gold",Nat("par")),
                    Info("par_m",$"Par of {Id(i)} (gold per unit)","gold",N(w,"par",i)),
                    Info("fee","Exchange fee on each conversion","coin",.005,"pct"));
                exchange.Add(new JObject{
                    {"nation",JStr(Name(i))},{"standard",JStr(Standard(i))},{"rate",JNum(Nat("par")/N(w,"par",i))},
                    {"parts",parts},{"id",JStr($"fx:{Id(n)}:{Id(i)}")}});
            }
            double raised=0,diverted=0;
            foreach(var x in bondBook??(JArray)cr["bonds"])
            {
                int issuer=(int)x["issuer"],holder=(int)x["holder"],start=(int)x["start"];
                string holderType=(string)x["holderType"],kind=(string)x["kind"];
                double face=(double)x["face"]; bool own=issuer==n;
                if(face<=0 || !(own || holderType=="bank" && holder==n)) continue;
                if(own && Now()-start<52 && (string)x["purpose"]!="start")
                { raised+=face; if(holderType=="owners") diverted+=face; }
                int? term=(int?)x["term"];
                bonds.Add(new JObject{
                    {"own",JBool(own)},{"id",x["id"]},{"term",JInt(term)},{"holderType",JStr(holderType)},{"issuer",JStr(Name(issuer))},
                    {"holder",JStr(holderType=="bank"?"Banks of "+Name(holder):holderType)},{"kind",JStr(kind)},{"face",JNum(face)},
                    {"rate",x["rate"]},{"purpose",x["purpose"]},{"start",JInt(start)},
                    {"remaining",JInt(kind=="perpetual" || !term.HasValue?(int?)null:Math.Max(0,start+term.Value-Now()))}});
            }
            int law=(int)Nat("banking"),head=(int)c["ringHead"],manual=(int)Central("manual");
            bool on=law==3,limitTool=on && Knows(w,n,"T-44");
            double? reserveRatio=law==0?(double?)null:law==1?.15:.25;
            double capitalRatio=law==1?.05:.08,conf=Bank("conf"),bank=NativeFinance.BankRateOf(w,n),reserves=Reserves(w,n);
            double loans=Bank("loans")+Bank("foreign")+Bank("bondsHeld")+Bank("foreignBonds");
            double growth=CentralBank.LendGrowth(V(w,c["loansRing"],13*n+head),V(w,c["loansRing"],13*n+(head+1)%13));
            double service=Nat("serviceYear"),revenue=Nat("revenueYear"),limit=NativeCurrency.LimitOf(w,n);
            var date=Date(w);
            var dateObj=JObject.FromObject(new {week=date.Week,year=date.Year,month=date.Month,weekOfYear=date.WeekOfYear,weekOfMonth=date.WeekOfMonth,monthEnd=date.MonthEnd});
            // eager members, in the order the anonymous object evaluated them
            int cycleFrom=Math.Max(0,cycle.Count-52),metalFrom=Math.Max(0,cycle.Count-14);
            double debtNow=Nat("debt"),outputNow=Nat("outputYear");
            var breach=Bonds.MustDefault(service,revenue,true);
            bool spell=NativeCurrency.InSpell(w,n);
            double spellWeek=Nat("spellWeek");
            double? limitOut=double.IsInfinity(limit)?(double?)null:limit;
            var borrow=NativeCurrency.BorrowRate(w,n);
            var premium=NativeCurrency.PremiumBreakdown(w,n);
            JObject fiscal=null;
            if(f!=null)
            {
                double pace=V(w,f["pace"],n);
                var kinds=new JArray("10y","20y","perpetual");
                double keep=V(w,f["keep"],n),repay=V(w,f["repayOrder"],n);
                var orders=f["issueOrders"];
                if(orders==null) throw new ArgumentNullException("source");
                double issues=0;
                foreach(var x in orders) if((int)x["nation"]==n) issues+=(double)x["face"];
                fiscal=new JObject{{"pace",JNum(pace)},{"maximum",JNum(.03)},{"kinds",kinds},{"keep",JNum(keep)},{"repay",JNum(repay)},{"issues",JNum(issues)}};
            }
            double deposits=Bank("deposits"),capitalNow=Bank("capital");
            double strainN=Timer(n,"strainUntil");
            var continent=s["continent"]["rate"];
            int crises=(int?)(s["continent"]["crisis"] as JObject)?["count"]??0;
            double? price=Price(w,n);
            double goldNet=Nat("goldNet"),hoard=Bank("hoard"),claims=Bank("foreign");
            // Room read deposits and capital itself; they are the values read just above
            double confFactor=.5+.5*Math.Min(100,Math.Max(0,conf))/100;
            double Room(double ratio)=>reserveRatio.HasValue ?
                Math.Min(reserves/reserveRatio.Value-deposits,capitalNow/ratio-loans)*confFactor:0;
            double room=Room(capitalRatio*(limitTool?Central("limitFactor"):1));
            string phase=Phases[(int)Bank("phase")];
            bool panic=Bank("panic")!=0;
            var loanNow=NativeFinance.LoanRate(bank,conf);
            double rateTarget=Central("rateTarget"),factor=Central("limitFactor"),gold=Central("gold"),lent=Central("lent");
            bool manualRate=(manual&1)!=0,manualLimit=(manual&2)!=0;
            bool lolr=on && Knows(w,n,"T-38");
            double card=Central("card");
            bool canBail=law>=2;
            string standard=Standard(n);
            bool canSuspend=Nat("standard")==2;
            double foreignLimit=V(w,cr["foreignLimit"],n);
            bool controls=V(w,cr["controls"],n)!=0;
            double par=Nat("par");
            var inbox=w.Inbox;
            if(inbox==null) throw new ArgumentNullException("source");
            // lazy members, in the order serialization enumerated them
            var confArr=new JArray();
            for(int i=cycleFrom;i<cycle.Count;i++) confArr.Add(JNum(cycle[i].confidence));
            var priceArr=new JArray();
            for(int i=0;i<cycle.Count;i++) priceArr.Add(JNum(cycle[i].price));
            var metalArr=new JArray();
            for(int i=metalFrom;i<cycle.Count;i++) metalArr.Add(JNum(cycle[i].reserves));
            var rates=new JArray();
            for(int i=0;i<17;i++)
            {
                double rate=(4+i)/200d;
                var loan=NativeFinance.LoanRate(rate,conf);
                int weeks=(int)Math.Ceiling(Math.Abs(rate-bank)/.005-1e-9)*4;
                rates.Add(new JObject{{"rate",JNum(rate)},{"loan",JNum(loan)},{"weeks",JInt(weeks)}});
            }
            var limits=new JArray();
            for(int i=0;i<21;i++)
            {
                double fac=(15+i)/20d;
                double r=Room(capitalRatio*((15+i)/20d));
                limits.Add(new JObject{{"factor",JNum(fac)},{"room",JNum(r)}});
            }
            var pending=new JArray();
            string me=null; bool meRead=false;
            foreach(var x in inbox)
            {
                if((string)x["nation"]!=(meRead?me:(me=Id(n),meRead=true).Item1)) continue;
                if((string)x["src"]=="ai" || !DebtCommandSet.Contains((string)x["kind"])) continue;
                pending.Add(x["kind"]);
            }
            var credit=new JObject{
                {"reserves",JNum(reserves)},{"deposits",JNum(deposits)},{"capital",JNum(capitalNow)},{"loans",JNum(loans)},
                {"reserveRatio",JNum(reserveRatio)},{"conf",JNum(conf)},{"growth",JNum(growth)},{"strain",JNum(strainN)},
                {"continent",continent},{"crises",JInt(crises)},{"price",JNum(price)},{"goldNet",JNum(goldNet)},{"hoard",JNum(hoard)},
                {"claims",JNum(claims)},{"room",JNum(room)},{"phase",JStr(phase)},{"panic",JBool(panic)},{"rate",JNum(bank)},
                {"loan",JNum(loanNow)},{"rateTarget",JNum(rateTarget)},{"factor",JNum(factor)},{"gold",JNum(gold)},{"lent",JNum(lent)},
                {"manualRate",JBool(manualRate)},{"manualLimit",JBool(manualLimit)},
                {"policy",new JObject{{"rate",JBool(on)},{"lolr",JBool(lolr)},{"limit",JBool(limitTool)}}},
                {"rates",rates},{"limits",limits},{"card",JNum(card)},{"canBail",JBool(canBail)},{"standard",JStr(standard)},
                {"canSuspend",JBool(canSuspend)},{"foreignLimit",JNum(foreignLimit)},{"controls",JBool(controls)},{"par",JNum(par)}};
            var result=new JObject{
                {"date",dateObj},{"banks",banks},{"exchange",exchange},{"cycle",confArr},{"prices",priceArr},{"metal",metalArr},
                {"debt",JNum(debtNow)},{"output",JNum(outputNow)},{"revenue",JNum(revenue)},{"service",JNum(service)},
                {"breach",new JValue(breach)},{"serviceThreshold",JNum(.4)},{"spell",JBool(spell)},{"spellWeek",JNum(spellWeek)},
                {"limit",JNum(limitOut)},{"rate",JNum(borrow)},{"premium",premium},{"raised",JNum(raised)},{"diverted",JNum(diverted)},
                {"bonds",bonds},{"fiscal",fiscal},{"credit",credit},{"pending",pending}};
            CreditDetail(w,n,result,reserveRatio??0);
            return result;
        }
    }
}
```

**Correction to the pending loop.** The line `(meRead?me:(me=Id(n),meRead=true).Item1)` in the block above does not compile: the tuple expression `(me=Id(n),meRead=true)` has no `.Item1` on an assignment expression. Replace the whole pending loop with this lazy form. It still evaluates `Id(n)` once, at the point where the original first did, after the nation cast of the first inbox item:

```csharp
            foreach(var x in inbox)
            {
                string nation=(string)x["nation"];
                if(!meRead){ me=Id(n); meRead=true; }
                if(nation!=me) continue;
                if((string)x["src"]=="ai" || !DebtCommandSet.Contains((string)x["kind"])) continue;
                pending.Add(x["kind"]);
            }
```