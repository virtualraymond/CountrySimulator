# NativeCurrency.Bonds.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeCurrency.Bonds.cs`
- JavaScript reference: `core/finance/bonds.js`
- Model: claude-opus-5-5 (high effort); 23015 tokens in, 24023 out, about $0.57
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked from largest to smallest expected gain. All speedups are estimates and unmeasured.

1. **Foreign-buyer loop in `Issue` caches values that stay the same between sales** (hot-path restructuring + algorithmic). This covers the T‑39 index, the tech row count, the week, the nation count, issuer `n`'s controls and ban flags, and `Par(n)`. The cache is cleared after every `Sell`. The trade-override embargo list is now read incrementally: each override is parsed at most once per issue instead of once per candidate nation. The `?? new JArray()` allocation is gone. The embargo scan drops from O(nations × overrides) to O(nations + overrides). Estimate: **~2–5× on the foreign-buyer loop** (unmeasured).
2. **`Issue` scans the buildings once instead of twice** (caching). `Premium` already computes `Mean` (the reserves scan). `Issue` now passes that value to the limit check instead of having `LimitOf` repeat the scan. The scan only runs while `resWeeks == 0`. The `states.nation` lookup is moved out of the per-building loop, but only fetched once the first building is reached. Estimate: **~2× on that path** (unmeasured).
3. **`RedeemEarly` no longer uses LINQ** (allocations + hot path).
   - Each bond's rate and id are read once into arrays, in the same order LINQ reads them (all rates, then all ids).
   - It then sorts an index array with a total order: rate descending, then id ascending, then original position. This gives the same result as LINQ's stable `OrderByDescending().ThenBy()`, including for NaN.
   - Estimate: **~1.5–3×** (unmeasured).
4. **`Premium` defaults loop does less work per entry** (hoisting). `Date(w).Week - 1560` is computed once, the first time an entry for nation `n` is reached. `kind` is read once and only when fiscal is on. Estimate: **~1.3–2× on that loop** (unmeasured).
5. **Small per-call savings** (allocations / micro):
   - `Explain` builds `because` with a plain loop instead of LINQ.
   - `Reserves` reads each share's `lv` once.
   - `Par` reads the par column once.
   - `PayHolder` reads `holderType` once.
   - `DefaultOn` reads `face` once before the write-off and still re-reads it after, as the original does.
   - `EnsureBook` fills its arrays with loops instead of `Enumerable.Repeat().ToArray()`.
   - Estimate: **~5–20% on those calls** (unmeasured).

Kept unchanged on purpose:
- `Prune` keeps its backward `RemoveAt`. It only runs on full defaults, and rebuilding the `JArray` would change token parenting and event behaviour.
- The original 3‑argument `ForeignRoom`, 4‑argument `Premium`, `Mean` and `LimitOf` keep their signatures, because other partial files may call them.

## Risks

1. The foreign-loop caches assume that `Get`, `Num`, `Date`, `Count` and `NativeFinance.RoomOf` do not change world state. The caches are cleared after every `Sell`, so only the iterations where no bond sold rely on this.
2. Reusing `Mean` in `Issue` assumes that `BankRate` and `LoanRateMult`, which run between `Premium` and the limit check, do not change building cash, shares or reserve columns.

Everything else keeps the same values, evaluation order and errors, including on malformed data: the incremental embargo scan throws at the same entry the original would.

```csharp
using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeCurrency
    {
        static double Num(NativeWorld w,string key,int n,double fallback=0) => Get(w,w.State["nations"][key],n,fallback);
        static double[] Values(NativeWorld w,string key) => w.Column<double>(w.State["nations"][key]);
        static double Par(NativeWorld w,int n) { double v=Num(w,"par",n); return v==0 ? 1 : v; }
        public static bool InSpell(NativeWorld w,int n) => Num(w,"spell",n)==1;
        public static double BorrowRate(NativeWorld w,int n) => (BankRate(w,n)+PremiumOf(w,n))*LoanRateMult(w,n);
        public static double LoanRateMult(NativeWorld w,int n)
        {
            var fx=w.State["lawFx"] as JObject;
            double mult=Get(w,fx?["loanRate"],n);
            return mult==0?1:mult;
        }
        static double Reserves(JToken bd)
        {
            double cash=Scalar.OptionalReal(bd["cash"])??0;
            if(cash<=0 || BuildingMetrics.Plot(bd) || Scalar.OptionalFlag(bd["closed"])==true) return 0;
            if(!(bd["shares"] is JArray shares) || shares.Count<=1) return Scalar.OptionalInteger(bd["ownerType"])==4?0:cash;
            double all=0,treasury=0;
            for(int i=0;i<shares.Count;i++)
            {
                var share=shares[i];
                double lv=Scalar.Real(share["lv"]);
                all+=lv;
                if(Scalar.Integer(share["type"])==4 && Scalar.OptionalInteger(share["heldBy"])==null) treasury+=lv;
            }
            return cash*(1-(all>0?treasury/all:0));
        }
        static double Mean(NativeWorld w,int n)
        {
            int weeks=Scalar.OptionalInteger(w.State["nations"]["resWeeks"])??0;
            if(weeks>0) return Num(w,"resSum",n)/weeks;
            double total=0;
            JToken nationCol=null; bool haveCol=false;
            foreach(var bd in w.State["buildings"])
            {
                if(!haveCol){ nationCol=w.State["states"]["nation"]; haveCol=true; }
                if(Get(w,nationCol,BuildingMetrics.StateOf(bd))==n) total+=Reserves(bd);
            }
            return total;
        }
        public static double LimitOf(NativeWorld w,int n) =>
            !(Scalar.OptionalInteger(w.State["nations"]["ringWeeks"])>0) && Num(w,"avgSet",n)==0 ? double.PositiveInfinity :
            Bonds.CreditLimit(Num(w,"outputYear",n),Mean(w,n));
        static double LimitWith(NativeWorld w,int n,double mean) =>
            !(Scalar.OptionalInteger(w.State["nations"]["ringWeeks"])>0) && Num(w,"avgSet",n)==0 ? double.PositiveInfinity :
            Bonds.CreditLimit(Num(w,"outputYear",n),mean);

        static double Premium(NativeWorld w,int n,double extra,JObject parts) => Premium(w,n,extra,parts,out _);
        static double Premium(NativeWorld w,int n,double extra,JObject parts,out double mean)
        {
            bool fiscal=w.State["fiscal"] is JObject;
            double debt=Num(w,"debt",n)+extra, revenue=fiscal?0:Num(w,"revenueYear",n), output=Num(w,"outputYear",n);
            mean=Mean(w,n);
            double defaults=0, limit=Bonds.CreditLimit(output,mean);
            int since=0; bool haveSince=false;
            foreach(var d in w.State["credit"]["defaults"])
            {
                if(Scalar.Integer(d["nation"])!=n) continue;
                int wk=Scalar.Integer(d["week"]);
                if(!haveSince){ since=Date(w).Week-1560; haveSince=true; }
                if(wk>since)
                {
                    if(fiscal)
                    {
                        string k=Scalar.Text(d["kind"]);
                        defaults+=(k=="partial" || k=="full")?2:1;
                    }
                    else defaults+=1;
                }
            }
            double conf=Get(w,w.State["banks"]?["conf"],n,60), standard=Num(w,"standard",n,2);
            double politics=Get(w,(w.State["politics"] as JObject)?["premiumAdd"],n);
            if(parts!=null)
            {
                parts["premium_base"]=.005;
                parts["premium_debt_level"]=revenue>0?.01*Math.Max(0,debt/revenue-1)/.5:0;
                parts["premium_past_default"]=.03*defaults;
                parts["premium_low_conf"]=conf<30?.02:0;
                parts["premium_standard"]=standard==3?.015:standard==2?-.005:0;
                parts["premium_debt_step"]=output>0 && debt>limit?.01*(debt-limit)/(.1*output):0;
                if(politics!=0) parts["premium_politics"]=politics;
            }
            return Bonds.Premium(debt,revenue,output,limit,defaults,conf,standard,politics);
        }
        public static double PremiumOf(NativeWorld w,int n,double extraDebt=0) => Premium(w,n,extraDebt,null);

        static void Explain(NativeWorld w,JArray reasons,int n,string act,double amount,JObject factors)
        {
            var because=new JArray();
            foreach(var p in factors.Properties()) because.Add(new JObject { ["factor"]=p.Name,["value"]=p.Value });
            Emit(w,reasons,new JObject { ["kind"]="bond", ["actor"]=new JObject { ["type"]="nation", ["id"]=Id(w,n) }, ["act"]=act,
                ["amount"]=amount,
                ["because"]=because });
        }
        static void Ratios(NativeWorld w,int n,JObject factors)
        {
            double output=Num(w,"outputYear",n),rev=Num(w,"revenueYear",n);
            factors["debt_output"]=output>0?Num(w,"debt",n)/output:(double?)null;
            factors["service_revenue"]=rev>0?Num(w,"serviceYear",n)/rev:(double?)null;
        }

        /// <summary>Read-only values ForeignRoom reuses across candidate buyers; reset after every sale.</summary>
        sealed class BondForeignScan
        {
            public bool TechRead; public int? Tech; public int TechRows;
            public bool HaveWeek; public int Week;
            public bool HaveCount; public int Count;
            public int ControlsN=-1, BanN=-1;
            public bool OverridesRead; public JArray Overrides; public int Scanned;
            public readonly List<KeyValuePair<string,string>> Active=new List<KeyValuePair<string,string>>();
            public bool HaveParN; public double ParN;
            public void Reset()
            {
                TechRead=false; Tech=null; TechRows=0; HaveWeek=false; HaveCount=false;
                ControlsN=-1; BanN=-1; OverridesRead=false; Overrides=null; Scanned=0; Active.Clear(); HaveParN=false;
            }
        }
        static int ScanWeek(NativeWorld w,BondForeignScan c)
        {
            if(!c.HaveWeek){ c.Week=Date(w).Week; c.HaveWeek=true; }
            return c.Week;
        }

        static double ForeignRoom(NativeWorld w,int m,int n) => ForeignRoom(w,m,n,new BondForeignScan());
        static double ForeignRoom(NativeWorld w,int m,int n,BondForeignScan c)
        {
            var s=w.State; var cr=s["credit"]; var b=s["banks"];
            if(!c.TechRead)
            {
                var techs=w.Data["techs"];
                int? t=Scalar.OptionalInteger(techs?["index"]?["T-39"]);
                int rows=0;
                if(t.HasValue) rows=((JArray)techs["rows"]).Count;
                c.Tech=t; c.TechRows=rows; c.TechRead=true;
            }
            if(!c.Tech.HasValue || Num(w,"tech",m*c.TechRows+c.Tech.Value)!=1 ||
               Get(w,cr["controls"],m)!=0) return 0;
            if(c.ControlsN<0) c.ControlsN=Get(w,cr["controls"],n)!=0?1:0;
            if(c.ControlsN==1) return 0;
            if(c.BanN<0)
            {
                double ban=Num(w,"bondBanUntil",n);
                c.BanN=ban>ScanWeek(w,c)?1:0;
            }
            if(c.BanN==1) return 0;
            if(s["diplo"] is JObject dip)
            {
                if(!c.HaveCount){ c.Count=Count(w); c.HaveCount=true; }
                if(Get(w,dip["rel"],m*c.Count+n)<-25) return 0;
                string a=Scalar.Text(dip["ids"][m]),z=Scalar.Text(dip["ids"][n]);
                if(!c.OverridesRead){ c.Overrides=s["trade"]?["overrides"] as JArray; c.OverridesRead=true; }
                var act=c.Active;
                for(int i=0;i<act.Count;i++)
                {
                    string from=act[i].Key,to=act[i].Value;
                    if((from==a && to==z)||(from==z && to==a)) return 0;
                }
                var ov=c.Overrides;
                if(ov!=null)
                {
                    while(c.Scanned<ov.Count)
                    {
                        var o=ov[c.Scanned];
                        if(Scalar.Text(o["kind"])!="embargo" || Scalar.Integer(o["until"])<=ScanWeek(w,c)) { c.Scanned++; continue; }
                        string from=Scalar.Text(o["nation"]),to=Scalar.Text(o["target"]);
                        act.Add(new KeyValuePair<string,string>(from,to));
                        c.Scanned++;
                        if((from==a && to==z)||(from==z && to==a)) return 0;
                    }
                }
            }
            double room=NativeFinance.RoomOf(w,m);
            if(room<=0) return 0;
            double lim=Get(w,cr["foreignLimit"],m,.2),abroad=Get(w,b["foreign"],m)+Get(w,b["foreignBonds"],m);
            double total=abroad+Get(w,b["loans"],m)+Get(w,b["bondsHeld"],m);
            return Math.Max(0,Math.Min(room,lim<1?(lim*total-abroad)/(1-lim):double.PositiveInfinity));
        }

        static void EnsureBook(NativeWorld w)
        {
            int count=Count(w); var nat=w.State["nations"];
            if(nat["spell"] is JObject && w.Column(nat["spell"]).Length==count) return;
            nat["spell"]=w.AddColumn(new byte[count]);
            nat["spellWeek"]=w.AddColumn(MinusOnes(count));
            nat["resRing"]=w.AddColumn(new double[count*52]); nat["resSum"]=w.AddColumn(new double[count]); nat["resWeeks"]=0;
            nat["ownBondKey"]=w.AddColumn(MinusOnes(count));
            nat["ownBondBase"]=w.AddColumn(new double[count]); nat["ownBondBought"]=w.AddColumn(new double[count]);
        }
        static int[] MinusOnes(int count)
        {
            var a=new int[count];
            for(int i=0;i<a.Length;i++) a[i]=-1;
            return a;
        }

        public static JArray Issue(NativeWorld w,JArray reasons,JObject scratch,int n,double face,string kind="10y",string purpose="deficit")
        {
            var ids=new JArray();
            int term=kind switch {"10y"=>520,"20y"=>1040,"perpetual"=>0,_=>-1};
            if(!(face>0) || term<0) return ids;
            EnsureBook(w);
            var s=w.State; var nat=s["nations"]; var cr=s["credit"]; var date=Date(w);
            var factors=new JObject {["premium"]=0};
            double premium=Premium(w,n,0,factors,out double mean),rate=(BankRate(w,n)+premium)*LoanRateMult(w,n);
            factors["premium"]=premium;
            double limit=LimitWith(w,n,mean);
            bool spell=InSpell(w,n);
            double barred=Math.Max(0,face-(spell?0:Math.Max(0,limit-Num(w,"debt",n)))),left=face-barred;
            void Sell(double amount,string holderType,int holder)
            {
                int id=Scalar.Integer(cr["nextId"]); cr["nextId"]=id+1;
                var bond=new JObject { ["id"]=id, ["issuer"]=n, ["kind"]=kind, ["face"]=amount, ["rate"]=rate, ["start"]=date.Week,
                    ["term"]=term, ["holderType"]=holderType, ["holder"]=holder, ["purpose"]=purpose };
                ((JArray)cr["bonds"]).Add(bond);
                Values(w,"debt")[n]+=amount;
                if(holderType=="owners")
                {
                    Values(w,"ownersCash")[n]-=amount; Values(w,"treasury")[n]+=amount;
                    Values(w,"ownBondBought")[n]+=amount;
                }
                else
                {
                    if(holderType=="foreign") ShipMetal(w,reasons,scratch,holder,n,amount*Par(w,n));
                    NativeFinance.BankOp(w,reasons,scratch,holder,5,4,n,amount,bond);
                }
                ids.Add(id); left-=amount;
            }
            double room=!(s["fin"] is JObject) || date.Week<Get(w,(s["politics"] as JObject)?["bondRefuseUntil"],n)
                ?0:NativeFinance.RoomOf(w,n);
            if(left>0 && room>0) Sell(Math.Min(left,room),"bank",n);
            double own=Num(w,"ownersCash",n); int key=date.Year*12+date.Month;
            if(Num(w,"ownBondKey",n)!=key)
            {
                Set(w,nat["ownBondKey"],n,key);
                Values(w,"ownBondBase")[n]=Math.Max(0,own); Values(w,"ownBondBought")[n]=0;
            }
            double available=Math.Min(left,Math.Min(own,.15*Num(w,"ownBondBase",n)-Num(w,"ownBondBought",n)));
            if(available>0) Sell(available,"owners",n);
            BondForeignScan scan=null;
            for(int m=0;m<Count(w) && left>0 && s["fin"] is JObject;m++)
            {
                if(m==n) continue;
                if(scan==null) scan=new BondForeignScan();
                double fr=ForeignRoom(w,m,n,scan);
                if(!scan.HaveParN){ scan.ParN=Par(w,n); scan.HaveParN=true; }
                double f=Math.Min(left,fr/(scan.ParN/Par(w,m)));
                if(f>0)
                {
                    Sell(f,"foreign",m);
                    scan.Reset();
                }
            }
            left+=barred;
            factors["rate"]=rate; factors["kind"]=kind; factors["purpose"]=purpose; factors["unsold"]=left;
            factors["credit_limit"]=double.IsInfinity(limit)?(double?)null:limit;
            factors["over_limit"]=barred; factors["in_default"]=spell?1:0;
            Ratios(w,n,factors);
            Explain(w,reasons,n,"issue",face-left,factors);
            return ids;
        }

        static void PayHolder(NativeWorld w,JObject bond,double amount,int op,JArray reasons,JObject scratch)
        {
            if(!(amount>0)) return;
            int n=Scalar.Integer(bond["issuer"]), holder=Scalar.Integer(bond["holder"]);
            string holderType=Scalar.Text(bond["holderType"]);
            if(holderType=="owners")
            {
                Values(w,"treasury")[n]-=amount;
                Values(w,"ownersCash")[holder]+=amount;
                if(op!=7 && w.State["flows"]?["treasuryOut"] is JObject field) w.Column<double>(field)[n]+=amount;
                return;
            }
            if(holderType=="foreign") ShipMetal(w,reasons,scratch,n,holder,amount*Par(w,n));
            else holder=n;
            NativeFinance.BankOp(w,reasons,scratch,holder,op,4,n,amount,bond);
        }
        public static double RedeemBond(NativeWorld w,JObject bond,double amount,JArray reasons,JObject scratch)
        {
            double x=Math.Min(Math.Max(0,amount),Math.Max(0,Scalar.Real(bond["face"])));
            if(!(x>0)) return 0;
            PayHolder(w,bond,x,7,reasons,scratch);
            NativeWorld.Put(bond,"face",Scalar.Real(bond["face"])-x);
            Values(w,"debt")[Scalar.Integer(bond["issuer"])]-=x;
            return x;
        }
        public static double RedeemEarly(NativeWorld w,JArray reasons,JObject scratch,int n,double amount)
        {
            double left=Math.Max(0,amount);
            if(!(left>0)) return 0;
            var bonds=w.State["credit"]?["bonds"] as JArray;
            if(bonds==null || bonds.Count==0) return amount-left;
            var list=new List<JObject>();
            for(int i=0;i<bonds.Count;i++)
                if(bonds[i] is JObject b && Scalar.Integer(b["issuer"])==n && Scalar.Real(b["face"])>0) list.Add(b);
            int count=list.Count;
            if(count==0) return amount-left;
            var rates=new double[count]; var idsKey=new int[count]; var order=new int[count];
            for(int i=0;i<count;i++) rates[i]=Scalar.Real(list[i]["rate"]);
            for(int i=0;i<count;i++) idsKey[i]=Scalar.Integer(list[i]["id"]);
            for(int i=0;i<count;i++) order[i]=i;
            if(count>1)
                Array.Sort(order,(x,y)=>
                {
                    int c=rates[x].CompareTo(rates[y]);
                    if(c!=0) return -c;
                    c=idsKey[x].CompareTo(idsKey[y]);
                    if(c!=0) return c;
                    return x-y;
                });
            for(int k=0;k<count;k++)
            {
                if(!(left>0)) break;
                left-=RedeemBond(w,list[order[k]],left,reasons,scratch);
            }
            return amount-left;
        }

        static void Prune(JArray bonds)
        {
            for(int i=bonds.Count-1;i>=0;i--) if(!(Scalar.Real(bonds[i]["face"])>0)) bonds.RemoveAt(i);
        }
        public static double DefaultOn(NativeWorld w,JArray reasons,JObject scratch,int n,string level)
        {
            double share=level switch {"reschedule"=>.2,"partial"=>.5,"full"=>1,_=>0};
            if(share==0) return 0;
            var nat=w.State["nations"]; var cr=w.State["credit"]; var bonds=(JArray)cr["bonds"]; double lost=0;
            foreach(JObject bond in bonds)
            {
                if(Scalar.Integer(bond["issuer"])!=n) continue;
                double face=Scalar.Real(bond["face"]);
                if(!(face>0)) continue;
                double amount=face*share;
                if(Scalar.Text(bond["holderType"])!="owners") NativeFinance.WriteOff(w,reasons,scratch,bond,amount,"bond_default");
                NativeWorld.Put(bond,"face",Scalar.Real(bond["face"])-amount); lost+=amount;
            }
            Values(w,"debt")[n]-=lost;
            if(share==1) Prune(bonds);
            ((JArray)cr["defaults"]).Add(new JObject { ["nation"]=n, ["week"]=Date(w).Week, ["kind"]=level });
            if(!(nat["serviceBreach"] is JObject)) nat["serviceBreach"]=w.AddColumn(new byte[Count(w)]);
            Set(w,nat["serviceBreach"],n,1);
            if(level=="full") Set(w,nat["bondBanUntil"],n,Date(w).Week+780);
            var factors=new JObject {["premium"]=Num(w,"premium",n)};
            Ratios(w,n,factors);
            Explain(w,reasons,n,level=="full"?"default":level=="partial"?"partial_default":level,lost,factors);
            return lost;
        }

        internal static void BondCard(NativeWorld w,JObject card,JArray reasons,JObject scratch,string choice)
        {
            int n=Scalar.Integer(card["nation"]);
            if(Scalar.Text(card["event"])=="M07")
            {
                if(choice=="B") Issue(w,reasons,scratch,n,.1*Get(w,w.State["banks"]["deposits"],n),"10y","gold");
                return;
            }
            if(!(w.State["fiscal"] is JObject f)) return;
            Set(w,f["forced"],n,0); Set(w,f["defaultOpen"],n,-1);
            DefaultOn(w,reasons,scratch,n,choice=="partial" || choice=="full"?choice:"reschedule");
            if(choice=="partial") Alert(w,new JObject { ["kind"]="relations-hit", ["nation"]=Id(w,n) });
        }
    }
    public static partial class NativeEvents
    {
        static partial void BondChoice(NativeWorld w,JObject card,JArray reasons,JObject scratch,string choice,ref bool applied)
        {
            NativeCurrency.BondCard(w,card,reasons,scratch,choice);
            applied=true;
        }
    }
}
```