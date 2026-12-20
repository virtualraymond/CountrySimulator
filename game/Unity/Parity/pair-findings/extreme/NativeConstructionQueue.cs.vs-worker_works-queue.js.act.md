# NativeConstructionQueue.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeConstructionQueue.cs`
- JavaScript reference: `worker/works-queue.js`
- Model: claude-opus-5-5 (high effort); 10409 tokens in, 11132 out, about $0.26
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

The JavaScript file (`worker/works-queue.js`) is a read-only queue view and does not model the start/drain logic in this file. So the existing C# behaviour is treated as the reference: same evaluation order, same arithmetic, same mutations, same emitted reasons.

## 1. Changes

1. **Cached site-share scan in `StartQueued` (algorithmic complexity / caching).** `ShareAllows` re-walked every site in the world, with several string-keyed JToken lookups per site, for every queue item of the nation. That is O(queue × sites) per nation. The three scan results (total cost, non-infrastructure state cost, whether any private site exists) do not depend on the queried type. They are now cached per nation and recomputed only after something that can change sites: `StartOrder` or `NativeInvestment.QueuedCheck`. This makes the work roughly O((starts+1) × sites). The summation order is unchanged, so the doubles are bit-identical. Estimated 5–50× on the drain pass with large site lists (unmeasured).
2. **`LimitRoom` computed once per player item (redundant work removal).** For non-AI, non-rail items, `LimitRoom(w,s,type)` was always evaluated in the hold check and then again for `fit`. The first value is now reused, with the same `Math.Floor(room+1e-9)` arithmetic. Estimated up to ~2× on the limit-room cost of player items (unmeasured).
3. **Indexed JArray walk in the scan (allocations / data access).** Sites are now iterated with an indexed `for` over the backing list instead of the `JToken` enumerator. This avoids enumerator allocation and interface dispatch. A non-array value falls back to the original `foreach`. Estimated 1.2–1.5× on the scan itself (unmeasured).
4. **`Infra` memo for runs of the same site type (hot-path caching).** Consecutive state sites of the same type reuse the previous `Infra` result instead of repeating `Row` and the string compares. Estimated 1.1–1.3× on the scan (unmeasured).
5. **Loop-invariant reads hoisted in `StartOrder` (hoisting).** `Text(type)`, `Integer(state)`, `Yes(priority)` and `Yes(front)` are now read once rather than once per level. `q` is never modified in the loop, because assigned tokens are cloned into `spec`. Small gain, around 1.05× per order (unmeasured).
6. **Rail tables and route units resolved once per call (hoisting).** `NativeData.Tables` and `RouteUnits.For` are now resolved lazily the first time a rail item needs them, not once per rail item. Small gain (unmeasured).
7. **`Drop` local function turned into a static helper (allocation hygiene).** This removes the captured-variable display struct and gives clearer codegen. Negligible gain.

## 2. Risks

- **Change 1:** This assumes `Host`, `LimitRoom`, `PrivateLevels`, `BuildingOpen`, `At`, `Emit` and `GovernmentGap` do not add, remove or edit entries of `State["sites"]`. That fits their read/report role. `StartOrder` and `QueuedCheck`, the only calls that plausibly do, invalidate the cache. The public `ShareAllows(w,n,type)` still scans fresh on every call.
- **Change 2:** This assumes `BuildingOpen` and the `At(...)` checks between the two former `LimitRoom` calls do not change placement limits. No site start or `QueuedCheck` happens on that path, since it only runs for non-AI items.
- **Change 4:** This assumes `Row(w,"buildings",type)` returns the same result for the same type string within one scan.
- **Not done:** bucketing the queue per nation once in `Drain`, which would remove O(nations × queue) item checks. It was left out because `StartSite`/`QueuedCheck` could append queue items for later nations, and safely tracking that needs changes in other files.

## 3. Optimised file

```csharp
using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeConstruction
    {
        static bool Public(NativeWorld w,string type)=>type=="construction"||Yes(Row(w,"buildings",type)?["public"]);
        static bool Infra(NativeWorld w,string type)=>Public(w,type)||type is "port" or "railway" or "wagons" or "wagonyard" or "canal" or "levee" or "school" or "harbour";

        // Per-nation result of the site walk in ShareAllows. Independent of the queried type;
        // valid until something that can change State["sites"] runs.
        struct ShareScan
        {
            public bool Valid;
            public double All, State;
            public bool AnyPrivate;
        }

        static void ScanSites(NativeWorld w,int n,ref ShareScan scan){
            double all=0,state=0;
            bool any=false;
            string lastType=null;
            bool hasLast=false,lastInfra=false;
            var sites=w.State["sites"];
            if(sites is JArray arr){
                for(int k=0;k<arr.Count;k++){
                    var a=arr[k];
                    if(!Live(a)||Scalar.Integer(a["owner"])!=n)continue;
                    double c=Scalar.OptionalReal(a["cost"])??0;
                    all+=c;
                    if(Scalar.OptionalInteger(a["ownerType"])==4&&Scalar.Text(a["purpose"])=="state"){
                        string t=Scalar.Text(a["type"]);
                        bool inf;
                        if(hasLast&&t==lastType)inf=lastInfra;
                        else{inf=Infra(w,t);lastType=t;lastInfra=inf;hasLast=true;}
                        if(!inf)state+=c;
                    }else any=true;
                }
            }else{
                foreach(var a in sites){
                    if(!Live(a)||Scalar.Integer(a["owner"])!=n)continue;
                    double c=Scalar.OptionalReal(a["cost"])??0;
                    all+=c;
                    if(Scalar.OptionalInteger(a["ownerType"])==4&&Scalar.Text(a["purpose"])=="state"){
                        string t=Scalar.Text(a["type"]);
                        bool inf;
                        if(hasLast&&t==lastType)inf=lastInfra;
                        else{inf=Infra(w,t);lastType=t;lastInfra=inf;hasLast=true;}
                        if(!inf)state+=c;
                    }else any=true;
                }
            }
            scan.All=all;scan.State=state;scan.AnyPrivate=any;scan.Valid=true;
        }

        public static bool ShareAllows(NativeWorld w,int n,string type) {
            var scan=default(ShareScan);
            return ShareAllows(w,n,type,ref scan);
        }

        static bool ShareAllows(NativeWorld w,int n,string type,ref ShareScan scan) {
            double limit=At(w,w.State["lawFx"]?["stateBuild"],n,1);
            if(limit>=1||!(w.State["politics"] is JObject)||Infra(w,type))return true;
            if(Scalar.OptionalInteger(w.State["setup"]?["player"])==n&&At(w,w.State["ai"]?["autoBuild"],n)>0)return true;
            bool priv=At(w,w.State["invest"]?["unfunded"],n)>0;
            if(!scan.Valid)ScanSites(w,n,ref scan);
            if(scan.AnyPrivate)priv=true;
            return !priv||scan.State<limit*scan.All-1e-9||NativePublicServices.GovernmentGap(w,n)>1e-9;
        }

        static JObject OrderReason(NativeWorld w,int n,JObject q,string act) => new JObject{
            ["kind"]="invest",["actor"]=new JObject{["type"]="nation",["id"]=w.Data["nations"]["rows"][n]["id"]},
            ["act"]=act,["target"]=new JObject{["type"]="building",["id"]=q["type"]},
            ["where"]=new JObject{["state"]=q["state"]},["amount"]=q["size"]
        };

        public static int StartOrder(NativeWorld w,JArray reasons,JObject scratch,int n,JObject q,double size) {
            int count=Math.Max(1,(int)Math.Floor(size+.5)),first=-1;
            double each=Scalar.OptionalInteger(q["leg"])>=0?size/count:1,total=0;
            string type=Scalar.Text(q["type"]);
            int state=Scalar.Integer(q["state"]);
            bool priority=Yes(q["priority"]);
            bool front=Yes(q["front"]);
            for(int j=0;j<count;j++){
                double cost=NativeInvestment.ProjectCost(w,type,state,each);
                var spec=new JObject{["state"]=q["state"],["type"]=q["type"],["owner"]=n,["ownerType"]=4,["purpose"]="state",
                    ["size"]=each,["cost"]=cost,["priority"]=priority,["leg"]=q["leg"],["end"]=q["end"]};
                int i=StartSite(w,reasons,scratch,spec);
                if(front)w.State["sites"][i]["front"]=q["front"];
                if(first<0)first=i;
                total+=cost;
            }
            w.Column<int>(w.State["fiscal"]["stateStarted"])[n]++;
            var r=OrderReason(w,n,q,"state_build");
            r["site"]=first;r["because"]=new JArray(new JObject{["factor"]="cost",["value"]=total});
            Emit(w,reasons,r);
            return first;
        }

        public static void StartQueued(NativeWorld w,JArray reasons,JObject scratch,int n,bool frontOnly=false) =>
            StartQueued(w,reasons,scratch,n,frontOnly,false);

        static void DropAt(NativeWorld w,JArray reasons,JArray queue,int i,int n,JObject q,string factor){
            queue.RemoveAt(i);
            var reason=OrderReason(w,n,q,"state_build_dropped");
            if(factor!=null)reason["because"]=new JArray(new JObject{["factor"]=factor,["value"]=1});
            Emit(w,reasons,reason);
        }

        static void StartQueued(NativeWorld w,JArray reasons,JObject scratch,int n,bool frontOnly,bool shared) {
            var f=EnsureState(w);
            var queue=(JArray)f["queue"];
            var scan=default(ShareScan);
            NativeData.TableSet tables=null;
            bool haveRoute=false;
            RouteUnits units=default;
            for(int i=0;i<queue.Count;){
                var q=(JObject)queue[i];
                if(Scalar.Integer(q["nation"])!=n||(frontOnly&&!Yes(q["front"]))){i++;continue;}
                string type=Scalar.Text(q["type"]);
                int s=Scalar.Integer(q["state"]);
                bool ai=Scalar.OptionalInteger(q["ai"])==1,rail=Scalar.OptionalInteger(q["leg"])>=0;
                if(Host(w,s)!=n){DropAt(w,reasons,queue,i,n,q,null);continue;}
                if(!ShareAllows(w,n,type,ref scan)){i++;continue;}
                double room=0;
                if(!ai&&!rail){
                    room=LimitRoom(w,s,type);
                    if(room+1e-9<1&&PrivateLevels(w,s,type)>0){i++;continue;}
                }
                if(!BuildingOpen(w,n,type)){DropAt(w,reasons,queue,i,n,q,null);continue;}
                if(At(w,f["forced"],n)!=0||At(w,f["worksPaused"],n)==1||
                    (At(w,f["worksAutoPause"],n)!=0&&At(w,w.State["nations"]["treasury"],n)<=0)){i++;continue;}
                if(ai&&w.State["invest"] is JObject){
                    if(shared && w.State.Annotation<NativeInvestment.BuildingIndex>()==null)
                        w.State.AddAnnotation(new NativeInvestment.BuildingIndex(w){Planning=true});
                    var check=NativeInvestment.QueuedCheck(w,reasons,scratch,n,q);
                    scan.Valid=false;
                    if(Yes(check["wait"])){i++;continue;}
                    if(Scalar.Text(check["drop"])!=null){DropAt(w,reasons,queue,i,n,q,Scalar.Text(check["drop"]));continue;}
                    q["size"]=check["size"];
                }
                if(!ai&&!rail){
                    double fit=Math.Floor(room+1e-9);
                    if(fit<1){DropAt(w,reasons,queue,i,n,q,"no_room");continue;}
                    if(fit<Scalar.Real(q["size"]))q["size"]=fit;
                }
                double size=Scalar.Real(q["size"]);
                if(rail){
                    if(!haveRoute){
                        tables=NativeData.Tables(w.Data);
                        units=RouteUnits.For(tables);
                        haveRoute=true;
                    }
                    size*=LegSize(w,tables,units,Scalar.Integer(q["leg"]));
                }
                queue.RemoveAt(i);
                if(size>0){
                    StartOrder(w,reasons,scratch,n,q,size);
                    scan.Valid=false;
                }
            }
        }

        public static void StartFront(NativeWorld w,JArray reasons,JObject scratch) => Drain(w,reasons,scratch,true);
        static void Drain(NativeWorld w,JArray reasons,JObject scratch,bool front){
            if(!(w.State["fiscal"]?["queue"] is JArray queue) || queue.Count==0)return;
            // Starting sites changes the queue and placement limits, but leaves
            // buildings, prices and producing methods fixed for this pass.
            bool scoped=w.State.Annotation<NativeInvestment.BuildingIndex>()==null;
            try
            {
                int nations=Scalar.Integer(w.State["dims"]["nNations"]);
                for(int n=0;n<nations;n++)StartQueued(w,reasons,scratch,n,front,scoped);
            }
            finally
            {
                if(scoped)w.State.RemoveAnnotations<NativeInvestment.BuildingIndex>();
            }
        }
    }
}
```

**Before compiling, check the rail cache types.** The return type of `NativeData.Tables` (written here as `NativeData.TableSet`) and of `RouteUnits.For` (written as `RouteUnits`) are guesses, because this file never names them. If those names are wrong, replace both declarations with the actual types. Declaring them as `var` inside the `if(rail)` block and caching them in two fields of matching type does the same job. The logic does not change either way.