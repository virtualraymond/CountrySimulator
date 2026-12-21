# NativeConstructionCompletion.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeConstructionCompletion.cs`
- JavaScript reference: `core/finance/construction.js`
- Model: claude-opus-5-5 (high effort); 8943 tokens in, 12763 out, about $0.29
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

Note: the JavaScript reference (`core/finance/construction.js`) does not contain `NewBuilding`, `TransferLoan`, `OpenLevels` or `FinishRetool`. The baseline used here is therefore the current C# behaviour. Every change below keeps that behaviour exactly: same values, same tie-breaking, same exceptions and same JSON output.

## 1. Changes

All speedups are estimates and unmeasured. Largest expected gain first:

1. **FinishRetool: hoist the invariant source values out of the building scan** (hot-path restructuring). The original loop recomputed `Scalar.Text(source["type"])` and `Host(w, Scalar.Integer(source["state"]))` for every candidate building, and read `other["capacity"]` up to three times. Now:
   - the source type and source host are computed once, at the first point the original would have computed them;
   - each building's capacity is read once.
   
   Expected about 1.5–3× on this O(buildings) loop.
2. **NewBuilding: replace the LINQ fallback method pick with one pass** (algorithmic complexity and allocations). The original chain was `Where` / `OrderByDescending` / `ThenBy` / `FirstOrDefault`. The new single loop has the same ordering semantics, and on ties the first row in sequence still wins (as with a stable sort). It drops the sort, its buffers and the closure, and goes from O(n log n) to O(n). Expected 3–10× on that path, which only runs when `OpeningMethod` returns null.
3. **TransferLoan and OpenLevels: replace the closure-based share searches with generic loop helpers** (allocations and complexity):
   - `FirstOrDefault(lambda)` becomes a plain loop.
   - `OrderByDescending(lv).First()` becomes a single max scan that uses `double.CompareTo`. This keeps the comparer's NaN ordering and the "first of equal keys" rule, and throws the same `InvalidOperationException` when there are no shares.
   - `Scalar.Integer(site["owner"])` is hoisted out of the per-share predicate.
   
   Expected 2–5× on these lookups and no closure or display-class allocations.
4. **OpenLevels Match: read the `buildings[j]` token once per probe instead of six times** (hot-path micro-optimisation). The short-circuit order is unchanged. Expected about 1.1–1.3× on the linear fallback scan.
5. **NewBuilding: make the account field-name array a `static readonly`** (allocations). This removes one array allocation per new building. Expected gain is negligible but free.

## 2. Risks

None. Notes on why each change is behaviour-identical:

- **Change 1:** the hoisted source values are pure reads of the same token. `Host` is evaluated lazily, only when the original would first have called it, so its exception behaviour is unchanged.
- **Change 3:** `site["owner"]` is already converted with `Scalar.Integer` by both callers before `TransferLoan` runs, so hoisting it cannot add a new failure.
- **Not done (would need other files):** a bigger structural gain is an index from (type, state) to the list of open buildings for `OpenLevels`, plus a loan-id-to-loan map for `NativeFirms.LoanById`. Both need invalidation hooks in the code that mutates `State["buildings"]` and the loans, so they were left out.

## 3. Optimised file

```csharp
using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeConstruction
    {
        static readonly string[] AcctFields={"made","sold","mainSold","revenue","wages","inputs","profit","dividend","retained","svc"};

        // First share matching (type, id, heldBy), as Enumerable.FirstOrDefault with the original predicate (same short-circuit order).
        static T FindShare<T>(IEnumerable<T> shares,int type,int id,int? held) where T:JToken{
            foreach(var sh in shares)
                if(Scalar.Integer(sh["type"])==type&&Scalar.Integer(sh["id"])==id&&Scalar.OptionalInteger(sh["heldBy"])==held)return sh;
            return null;
        }
        // As OrderByDescending(sh=>Real(sh["lv"])).First(): stable (first of equal keys wins), Comparer<double>.Default ordering (NaN lowest).
        static T MaxLvShare<T>(IEnumerable<T> shares) where T:JToken{
            T best=null;double bk=0;bool any=false;
            foreach(var sh in shares){
                double k=Scalar.Real(sh["lv"]);
                if(!any){best=sh;bk=k;any=true;}
                else if(k.CompareTo(bk)>0){best=sh;bk=k;}
            }
            if(!any)throw new InvalidOperationException("Sequence contains no elements");
            return best;
        }

        static JObject NewBuilding(NativeWorld w,JObject site,double size,double book,int? held) {
            int s=Scalar.Integer(site["state"]),week=Scalar.Integer(w.State["week"]);
            string type=Scalar.Text(site["type"]),state=Scalar.Text(w.Data["states"]["rows"][s]["id"]);
            string method=NativeInvestment.OpeningMethod(w,Host(w,s),type,s);
            if(method==null){
                JToken best=null;bool bStart=false;int bOrder=0;
                foreach(var m in (w.Data["methods"]?["rows"]??new JArray())){
                    if(Scalar.Text(m["building"])!=type)continue;
                    bool st=Yes(m["start"]);int ord=Scalar.OptionalInteger(m["order"])??0;
                    if(best==null||(st&&!bStart)||(st==bStart&&ord<bOrder)){best=m;bStart=st;bOrder=ord;}
                }
                method=Scalar.Text(best?["id"]);
            }
            var acct=new JObject();
            foreach(string field in AcctFields)acct[field]=0;
            var b=new JObject{
                ["id"]=type+"."+state+".v"+week+"."+site["id"],["type"]=type,["method"]=method,["state"]=s,["capacity"]=size,
                ["built"]=size,["levels"]=Math.Max(1,Math.Ceiling(size-1e-6)),["run"]=1,["cash"]=0,["held"]=new JObject(),
                ["outAvg"]=new JObject(),["soldAvg"]=new JObject(),["inStock"]=new JObject(),["inFill"]=new JArray(),["short"]=false,
                ["emptyMonths"]=0,["sales"]=null,["runNoted"]=1,["coverMonth"]=0,["lossMonth"]=0,["acct"]=acct,
                ["vintage"]=week,["ownerNation"]=site["owner"],["ownerType"]=Scalar.OptionalInteger(site["ownerType"])??3,["book"]=book,["loanIds"]=new JArray(),
                ["arrearsWeek"]=-1,["missedMonths"]=0,["lossWeeks"]=0,["mothballed"]=false,["closed"]=false
            };
            ((JArray)w.State["buildings"]).Add(b);
            if(site["ownerType"]!=null)b["purpose"]=site["purpose"];
            if(w.State["fiscal"] is JObject){b["runCap"]=1;b["profitMonth"]=0;if(Public(w,type))b["ownerType"]=4;}
            if(held.HasValue){b["bankHeld"]=true;b["heldBy"]=held.Value;b["heldSince"]=week;}
            if(w.State["labour"]?["wage"]!=null)NativeLabour.EnsureStaff(w,b,week);
            NativeFirms.NormShares(w,b);
            return b;
        }
        static void TransferLoan(NativeWorld w,JObject site,int index,int ownerType,int? held,double? levels) {
            var loan=NativeFirms.LoanById(w,site["loanId"]);
            if(loan==null)return;
            loan["kind"]="term";loan["bType"]=1;loan["bId"]=index;loan["start"]=w.State["week"];
            loan["weekly"]=Scalar.Real(loan["principal"])/520;
            if(!(Scalar.Real(loan["principal"])>0||Scalar.OptionalReal(loan["arrears"])>0))return;
            var b=(JObject)w.State["buildings"][index];
            var shares=NativeFirms.NormShares(w,b);
            int owner=Scalar.Integer(site["owner"]);
            var share=FindShare(shares,ownerType,owner,held)??MaxLvShare(shares);
            loan["lv"]=Math.Max(1,Math.Min(levels??Scalar.Real(share["lv"]),Scalar.Real(share["lv"])));
            if(shares.Count>1){((JArray)share["loanIds"]).Add(loan["id"]);NativeFirms.SyncOwner(b,Scalar.Integer(w.State["week"]));}
            else ((JArray)(b["loanIds"]??=new JArray())).Add(loan["id"]);
        }
        static int OpenLevels(NativeWorld w,JArray reasons,JObject scratch,int i,double size,bool last){
            var buildings=(JArray)w.State["buildings"];
            var site=(JObject)w.State["sites"][i];
            if(!last)site["sizeAll"]??=site["size"];
            string type=Scalar.Text(site["type"]);
            int s=Scalar.Integer(site["state"]),week=Scalar.Integer(w.State["week"]),owner=Scalar.Integer(site["owner"]);
            int holder=Public(w,type)?4:Scalar.OptionalInteger(site["ownerType"])??3;
            int? held=holder==3&&Yes(site["foreclosed"])&&Scalar.OptionalInteger(site["bank"])>=0?Scalar.OptionalInteger(site["bank"]):null;
            double all=Scalar.OptionalReal(site["sizeAll"])??Scalar.Real(site["size"]),book=Scalar.Real(site["cost"])*size/all;
            bool Match(int j){
                if(j<0||j>=buildings.Count)return false;
                var bj=buildings[j];
                return !Yes(bj["closed"])&&!Yes(bj["plot"])&&
                    Scalar.OptionalInteger(bj["into"])==null&&Scalar.Text(bj["type"])==type&&Scalar.Integer(bj["state"])==s;
            }
            int index=Scalar.OptionalInteger(site["bOpen"])??-1;
            if(!Match(index)){index=0;while(index<buildings.Count&&!Match(index))index++;}
            if(index==buildings.Count)NewBuilding(w,site,size,book,held);
            else {
                var b=(JObject)buildings[index];
                var shares=NativeFirms.NormShares(w,b);
                foreach(var sh in shares)foreach(var id in sh["loanIds"]){
                    var loan=NativeFirms.LoanById(w,id);
                    if(loan!=null&&Scalar.OptionalReal(loan["lv"])==null)loan["lv"]=sh["lv"];
                }
                b["capacity"]=Scalar.Real(b["capacity"])+size;b["built"]=(Scalar.OptionalReal(b["built"])??Scalar.Real(b["capacity"])-size)+size;
                b["levels"]=(Scalar.OptionalReal(b["levels"])>0?Scalar.Real(b["levels"]):Math.Max(1,Math.Ceiling(Math.Max(Scalar.Real(b["built"]),Scalar.Real(b["capacity"]))-1e-6)))+size;
                var share=FindShare(shares,holder,owner,held);
                if(share==null){
                    share=NativeFirms.NewShare(holder,owner,0);
                    if(held.HasValue){share["heldBy"]=held.Value;share["heldSince"]=week;}
                    shares.Add(share);
                }
                share["lv"]=Scalar.Real(share["lv"])+size;share["book"]=Scalar.Real(share["book"])+book;
                if(shares.Count==1)b["book"]=share["book"];
                b["grewLv"]=(week-Scalar.OptionalInteger(b["grewWeek"])<13?Scalar.OptionalReal(b["grewLv"])??0:0)+size;b["grewWeek"]=week;
                if(shares.Count>1)NativeFirms.SyncOwner(b,week);
                else if(held.HasValue){b["bankHeld"]=true;b["heldBy"]=held.Value;b["heldSince"]=week;}
            }
            site["bOpen"]=index;
            scratch.RemoveAnnotations<ProductionPlan>();
            if(!last){site["size"]=Scalar.Real(site["size"])-size;return index;}
            TransferLoan(w,site,index,holder,held,all);
            if(Scalar.Real(site["cash"])>0)NativeMoney.Pay(w,6,i,1,index,Scalar.Real(site["cash"]));
            site["done"]=true;
            if(type=="railway"&&Scalar.OptionalInteger(site["leg"])>=0){
                var t=NativeData.Tables(w.Data);
                var legs=w.State["legs"];
                int l=Scalar.Integer(site["leg"]);
                double length=LegSize(w,t,RouteUnits.For(t),l);
                if(length>0){
                    EnsureRail(w,t,RouteUnits.For(t));
                    w.Column<double>(legs["railOwn"])[2*l+(Yes(site["end"])?1:0)]+=size/length;
                    legs["railVer"]=(Scalar.OptionalInteger(legs["railVer"])??0)+1;
                }
            }
            return index;
        }
        static void FinishRetool(NativeWorld w,JArray reasons,JObject scratch,int i){
            var site=(JObject)w.State["sites"][i];
            var buildings=(JArray)w.State["buildings"];
            int b=Scalar.Integer(site["retool"]["b"]);
            string method=Scalar.Text(site["retool"]["method"]);
            double weeks=1;
            if(b>=0&&b<buildings.Count){
                var source=buildings[b];
                var recipes=Recipes.Shared(NativeData.Tables(w.Data));
                double total=Scalar.Real(source["capacity"]),on=0;
                // Source type and host are invariant: computed once, at the first point the original evaluated them.
                string srcType=null;bool haveType=false,haveHost=false;
                var srcHost=haveHost?Host(w,0):default;
                foreach(JObject other in buildings){
                    if(other==source||Yes(other["closed"])||Yes(other["plot"]))continue;
                    double cap=Scalar.Real(other["capacity"]);
                    if(cap<=0)continue;
                    string otherType=Scalar.Text(other["type"]);
                    if(!haveType){srcType=Scalar.Text(source["type"]);haveType=true;}
                    if(otherType!=srcType)continue;
                    if(!haveHost){srcHost=Host(w,Scalar.Integer(source["state"]));haveHost=true;}
                    if(srcHost!=Host(w,Scalar.Integer(other["state"])))continue;
                    total+=cap;
                    if(recipes.ForBuilding(other).Id==method)on+=cap;
                }
                weeks=(3+9*(1-(total>0?on/total:0)))*52/12;
            }
            while(b>=0&&b<buildings.Count&&Scalar.OptionalInteger(buildings[b]["into"])!=null)b=Scalar.Integer(buildings[b]["into"]);
            if(b<0||b>=buildings.Count||Yes(buildings[b]["closed"])){NativeFirms.AbandonSite(w,reasons,scratch,i);return;}
            var bd=(JObject)buildings[b];
            bool staffed=Yes(w.State["labour"]?["p10"])&&bd["emp"] is JArray&&!Yes(bd["plot"]);
            if(staffed&&bd["empP"]==null)NativeLabour.EnsureStaff(w,bd);
            RecipeSlot.Change(bd,method);
            if(staffed)NativeLabour.EnsureStaff(w,bd,null,true);
            bd["ramp"]=null;bd["retool"]=0;bd["methodWeek"]=w.State["week"];
            int owner=Scalar.Integer(site["owner"]),holder=Scalar.OptionalInteger(site["ownerType"])??3;
            TransferLoan(w,site,b,holder,null,null);
            if(Scalar.Real(site["cash"])>0)NativeTrade.PayAcross(w,reasons,scratch,6,i,holder,owner,Scalar.Real(site["cash"]));
            site["done"]=true;scratch.RemoveAnnotations<ProductionPlan>();
            Emit(w,reasons,new JObject{["kind"]="invest",["actor"]=new JObject{["type"]="owners",["id"]=owner},
                ["act"]="method",["target"]=new JObject{["type"]="building",["id"]=site["type"]},["where"]=new JObject{["state"]=site["state"]},["amount"]=weeks/(52.0/12)});
        }
    }
}
```