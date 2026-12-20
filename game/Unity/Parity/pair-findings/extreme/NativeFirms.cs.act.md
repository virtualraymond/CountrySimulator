# NativeFirms.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeFirms.cs`
- JavaScript reference: `core/finance/firms.js`
- Model: claude-opus-5-5 (high effort); 32293 tokens in, 11453 out, about $0.36
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Per-kind cache of the buildings-table `public` flag in the weekly loss pass** (`RecordLoss`). Area: data layout / hash lookups.
   - Before: every open, loss-making building did `Row` → `w.Data["buildings"]["index"][kind]` → `Scalar.OptionalInteger` → `w.Data["buildings"]["rows"][i]` → `Flag(...,"public")` every week. That is 5+ string-keyed JToken lookups plus an integer parse.
   - After: one `Dictionary<string,bool>` probe per building, and the row is resolved once per kind.
   - Each parallel block has its own dictionary, so there is no locking and no shared mutable state.
   - Estimated speedup: ~1.3–2× on the weekly loss pass (unmeasured).
2. **Per-kind cache of the row, its `public` flag and its "output is a string" test in the month-end auto-downsize loop.** Area: data layout / hash lookups.
   - Before: the loop resolved `Row(...)` for every building and called `BuildingMetrics.KindOf(b)` twice.
   - After: one dictionary probe per building and one `KindOf` call; `levels` is read once instead of twice.
   - Estimated speedup: ~1.3–2× on that loop (unmeasured).
3. **Removed LINQ (`Any`/`Where`) and its closures from the month-end share loop.** Area: allocations.
   - Plain indexed loops now do the same test, in the same order, with the same short-circuit.
   - This avoids 2–3 delegate and enumerator allocations per building per month end.
   - Estimated speedup: ~5–10% on the month-end share loop (unmeasured).
4. **The week is read once per `Run`.** Area: hot-path hoisting.
   - Before: `Week(w)` (a JToken lookup plus parse) ran for `start`, for every `SyncOwner` and inside every `Note`.
   - After: it is read once. `Note` now forwards to a private `NoteAt(week, ...)` overload; `Note`'s own signature and behaviour are unchanged.
   - Estimated speedup: small, ~2–5% at month end (unmeasured).

## Risks

- **Row caching (changes 1 and 2).** This assumes `w.Data["buildings"]` (the static tables) is not changed during `Run`, including by `Bankrupt`, `SellHeld`, `DownsizeLevel` or `Scrap`. It also assumes `BuildingMetrics.KindOf` and `Flag` are pure reads.
  - A `null` kind bypasses the cache and calls `Row` directly, so any exception it raised before still happens.
  - The downsize cache evaluates `Flag(row,"public")` and the output-string test when a kind is first seen, rather than lazily per building. Behaviour only differs if `Flag` could throw.
- **Week hoisting (change 4).** This assumes `w.State["week"]` does not change while `Run` executes.
- **Share loops (change 3).** These assume `NormShares` returns an indexable collection with a `Count` property, such as `JArray` or `List<JObject>`. The original code's `shares.Count` already relies on `Count`; the integer indexer is the new assumption.

```csharp
using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeFirms
    {
        static int Week(NativeWorld w) => Scalar.Integer(w.State["week"]);
        static double Col(NativeWorld w,JToken marker,int n,double fallback=0) =>
            !Has(marker)?fallback:marker is JArray ? Scalar.Real(marker[n]) : NativeWorld.NumberAt(w.Column(marker), n);
        static JObject Row(NativeWorld w,string table,string key) => Scalar.OptionalInteger(w.Data[table]?["index"]?[key]) is int i ?
            (JObject)w.Data[table]["rows"][i] : null;
        static JObject Actor(NativeWorld w,string type,int n) => new JObject {["type"]=type,["id"]=w.Data["nations"]["rows"][n]["id"]};
        static JObject Factor(string name,double value) => new JObject {["factor"]=name,["value"]=value};
        static JObject Note(NativeWorld w,JArray reasons,string actor,int n,string act,JObject target,double amount,JArray why,string kind="building") =>
            NoteAt(w,Week(w),reasons,actor,n,act,target,amount,why,kind);
        static JObject NoteAt(NativeWorld w,int week,JArray reasons,string actor,int n,string act,JObject target,double amount,JArray why,string kind="building")
        {
            var rec=new JObject { ["week"]=week, ["kind"]="default", ["actor"]=Actor(w,actor,n), ["act"]=act,
                ["target"]=new JObject {["type"]=kind,["id"]=target["id"]}, ["amount"]=amount, ["because"]=why };
            reasons.Add(rec);
            return rec;
        }
        static void OwnerNote(NativeWorld w,JArray reasons,JObject b,string act,double amount,JArray why,int? n=null) =>
            Note(w,reasons,Scalar.OptionalInteger(b["ownerType"])==4?"nation":"owners",n??Scalar.OptionalInteger(b["ownerNation"])??Host(w,b),act,b,amount,why);
        static double Level(NativeWorld w,JObject b)
        {
            var row=Row(w,"buildings",BuildingMetrics.KindOf(b));
            if (D(row,"levelSize")>0) return D(row,"levelSize");
            return row?["output"]?.Type==JTokenType.String ? .1*Math.Max(0,D(b,"built",D(b,"capacity"))) : 1;
        }
        static double Moth(JObject b) => Math.Max(0,Flag(b,"mothballed")?D(b,"capacity"):Math.Min(D(b,"moth"),D(b,"capacity")));
        public static double MothballLevel(NativeWorld w,JArray reasons,JObject scratch,int b,JArray because=null)
        {
            var bd=Building(w,b);
            double cap=D(bd,"capacity"), m=Moth(bd), open=cap-m, lv=Math.Min(Level(w,bd),open);
            BuildingMetrics.Put(bd,BuildingMetrics.Field.LossWeeks,0);
            if (lv<=0) return 0;
            bd["moth"]=m+lv;
            if (open-lv<=1e-9*cap) { bd["moth"]=cap; bd["mothballed"]=true; BuildingMetrics.PutCount(bd,BuildingMetrics.Field.Run,0); }
            else BuildingMetrics.Put(bd,BuildingMetrics.Field.Run,Math.Min((BuildingMetrics.Read(bd,BuildingMetrics.Field.Run)??0),(cap-D(bd,"moth"))/cap));
            var why=because==null?new JArray():new JArray(because);
            why.Add(Factor("book",D(bd,"book"))); why.Add(Factor("mothballed",D(bd,"moth"))); why.Add(Factor("capacity",cap));
            OwnerNote(w,reasons,bd,"mothball",lv,why);
            return lv;
        }
        public static double ReopenLevel(NativeWorld w,JArray reasons,JObject scratch,int b,JArray because=null)
        {
            var bd=Building(w,b);
            double m=Moth(bd),cap=D(bd,"capacity");
            if (m<=0 || Flag(bd,"closed")) return 0;
            double lv=Math.Min(Level(w,bd),m), left=m-lv;
            bd["mothballed"]=false;
            if (left>1e-9*cap) bd["moth"]=left; else bd.Remove("moth");
            if (!Flag(bd,"plot") && bd["emp"] is JArray && cap>0 && Has(w.State["labour"]?["wage"]))
            {
                var e=NativeLabour.ExpectedWeek(w,bd,Scalar.OptionalReal(bd["wage"]));
                double share=(cap-Moth(bd))/cap;
                BuildingMetrics.Put(bd,BuildingMetrics.Field.Revenue,D(e,"rev")*share); BuildingMetrics.Put(bd,BuildingMetrics.Field.Cost,D(e,"cost")*share);
                bd["opened"]=Week(w);
            }
            BuildingMetrics.Put(bd,BuildingMetrics.Field.LossWeeks,0);
            var why=because==null?new JArray():new JArray(because);
            why.Add(Factor("mothballed",left>1e-9*cap?left:0));
            OwnerNote(w,reasons,bd,"reopen",lv,why);
            return lv;
        }
        public static void SwitchNow(NativeWorld w,JArray reasons,JObject scratch,int b,string method)
        {
            var bd=Building(w,b);
            bool staffed=Flag(w.State["labour"],"p10") && bd["emp"] is JArray && !Flag(bd,"plot");
            if (staffed && !Has(bd["empP"])) NativeLabour.EnsureStaff(w,bd);
            RecipeSlot.Change(bd,method);
            if (staffed) NativeLabour.EnsureStaff(w,bd,null,true);
            bd["ramp"]=null; bd["retool"]=0; bd["methodWeek"]=Week(w);
            if (scratch!=null) scratch["prod"]=null;
        }
        static double Empty(JObject b) => D(b,"levels")*(1-(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0)*(BuildingMetrics.Read(b,BuildingMetrics.Field.StaffFill)??1));

        /// <summary>Per-kind cached Flag(Row(buildings, kind), "public"). A null kind is never cached (Row's behaviour kept).</summary>
        static bool PublicKind(NativeWorld w,ref Dictionary<string,bool> cache,string kind)
        {
            if (kind==null) return Flag(Row(w,"buildings",null),"public");
            if (cache==null) cache=new Dictionary<string,bool>();
            if (!cache.TryGetValue(kind,out var p)) { p=Flag(Row(w,"buildings",kind),"public"); cache[kind]=p; }
            return p;
        }

        struct KindInfo { public bool Public; public bool OutputString; }

        /// <summary>Per-kind cached row facts for the downsize loop (row resolved once per kind).</summary>
        static KindInfo KindFacts(NativeWorld w,Dictionary<string,KindInfo> cache,string kind)
        {
            if (kind==null)
            {
                var r0=Row(w,"buildings",null);
                return new KindInfo { Public=Flag(r0,"public"), OutputString=r0?["output"]?.Type==JTokenType.String };
            }
            if (!cache.TryGetValue(kind,out var info))
            {
                var row=Row(w,"buildings",kind);
                info=new KindInfo { Public=Flag(row,"public"), OutputString=row?["output"]?.Type==JTokenType.String };
                cache[kind]=info;
            }
            return info;
        }

        public static void Run(NativeWorld w,JArray reasons,JObject scratch)
        {
            var buildings=(JArray)w.State["buildings"];
            int week=Week(w);
            var date=new GameDate(week);
            int blocks=w.LiveAccounts && buildings.Count>=1024 ? Math.Min(6,Math.Max(1,Environment.ProcessorCount/2)) : 1;
            void RecordLoss(int block)
            {
                Dictionary<string,bool> pub=null;   // per block: no sharing across threads
                int end=buildings.Count*(block+1)/blocks;
                for(int i=buildings.Count*block/blocks;i<end;i++)
                {
                    var b=(JObject)buildings[i];
                    if(BuildingMetrics.Plot(b))continue;
                    bool lost=(BuildingMetrics.Read(b,BuildingMetrics.Field.Revenue)??double.NaN)<(BuildingMetrics.Read(b,BuildingMetrics.Field.Cost)??double.NaN) && !Flag(b,"closed") &&
                        !Flag(b,"mothballed") && D(b,"capacity")>0 &&
                        !PublicKind(w,ref pub,BuildingMetrics.KindOf(b));
                    BuildingMetrics.Put(b,BuildingMetrics.Field.LossWeeks,
                        lost?(BuildingMetrics.Read(b,BuildingMetrics.Field.LossWeeks)??0)+1:0);
                }
            }
            if(blocks==1)RecordLoss(0);
            else System.Threading.Tasks.Parallel.For(0,blocks,RecordLoss);
            if (!date.MonthEnd) return;
            int start=week-date.WeekOfMonth;
            for (int i=0;i<buildings.Count;i++)
            {
                var b=(JObject)buildings[i];
                if (Flag(b,"closed") || Flag(b,"plot")) continue;
                if(CloseSoleOwner(w,b,start))continue;
                var shares=NormShares(w,b);
                bool anyHeld=false;
                for (int k=0;k<shares.Count;k++) if (Has(shares[k]["heldBy"])) { anyHeld=true; break; }
                if (anyHeld)
                {
                    for (int k=0;k<shares.Count;k++)
                    {
                        var s=shares[k];
                        if (Has(s["heldBy"])) { s["missedMonths"]=0; s["arrearsWeek"]=-1; }
                    }
                    SyncOwner(b,week); SellHeld(w,reasons,scratch,i);
                    shares=NormShares(w,b);
                }
                List<JObject> defaults=null;
                foreach (JObject s in shares)
                {
                    if (Has(s["heldBy"])) continue;
                    bool missed=D(s,"arrearsWeek",-1)>=start;
                    double debt=0;
                    foreach (var id in Loans(s))
                    {
                        var loan=LoanById(w,id);
                        missed|=D(loan,"arrears")>0 || D(loan,"arrWeek",-1)>=start;
                        debt+=Owed(loan);
                    }
                    double count=missed?D(s,"missedMonths")+1:0;
                    s["missedMonths"]=count;
                    if (missed) NoteAt(w,week,reasons,Scalar.Integer(s["type"])==4?"nation":"owners",Scalar.Integer(s["id"]),"missed",b,count,
                        new JArray(Factor("missed_months",count),Factor("debt",debt-Math.Min(0,D(shares.Count>1?s:b,"cash")))));
                    if (count>=3) (defaults??=new List<JObject>()).Add(s);
                }
                SyncOwner(b,week);
                if(defaults!=null)foreach (var s in defaults) Bankrupt(w,reasons,scratch,i,s);
            }
            var kinds=new Dictionary<string,KindInfo>();
            for (int i=0;i<buildings.Count;i++)
            {
                var b=(JObject)buildings[i];
                var kind=BuildingMetrics.KindOf(b);
                var info=KindFacts(w,kinds,kind);
                if (Flag(b,"closed") || Flag(b,"plot") || Scalar.OptionalInteger(b["ownerType"])==4 || info.Public ||
                    kind=="construction") continue;
                double lv=D(b,"levels");
                if (lv<=0 || info.OutputString) continue;
                double empty=Empty(b);
                double count=empty>=1-1e-9 && empty>=.1*lv-1e-9?D(b,"emptyMonths")+1:0;
                b["emptyMonths"]=count>=6?0:count;
                if (count<6) continue;
                if (lv>=2) DownsizeLevel(w,reasons,scratch,i); else Scrap(w,reasons,scratch,i);
            }
            if (w.State["sites"] is JArray sites) foreach (JObject site in sites)
            {
                if (Flag(site,"done")) continue;
                var loan=LoanById(w,site["loanId"]);
                if (loan==null) continue;
                double count=D(loan,"arrears")>0?D(loan,"missedMonths")+1:0;
                loan["missedMonths"]=count;
                if (count>0) NoteAt(w,week,reasons,"owners",Scalar.Integer(site["owner"]),"missed",site,count,
                    new JArray(Factor("missed_months",count),Factor("debt",Owed(loan))),"site");
            }
        }
    }
}
```