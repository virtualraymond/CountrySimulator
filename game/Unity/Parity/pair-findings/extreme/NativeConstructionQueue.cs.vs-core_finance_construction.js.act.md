# NativeConstructionQueue.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeConstructionQueue.cs`
- JavaScript reference: `core/finance/construction.js`
- Model: claude-opus-5-5 (high effort); 7251 tokens in, 9807 out, about $0.23
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Cached site scan in `ShareAllows` during a queue pass** (algorithmic complexity). Each queue entry for nation *n* used to rescan every site, so a pass cost O(queue × sites). Now the totals are computed once and reused until something that can change sites runs: `StartOrder`, `QueuedCheck` or `Drop`/`Emit`. The totals are all-cost, state-cost and "a private site exists". They are summed in the same site order, so the doubles are bit-identical. Estimated 5–50× on the `ShareAllows` share of `Drain` when many entries wait (unmeasured).
2. **Per-pass memo of `Infra(type)`** (hashing/caching). The site scan used to do a JSON `Row` lookup for every state site. It is now one dictionary hit per type, and building data does not change within a pass. Null types skip the memo. Estimated 2–3× on a cold scan (unmeasured).
3. **Reuse `LimitRoom` for manual orders** (hot-path restructuring). It was computed twice per manual entry. The second use now takes the first value. Only `BuildingOpen` and `At` reads run between the two uses, and `QueuedCheck` never runs for manual entries. Roughly 1.3–2× per manual entry (unmeasured).
4. **Hoist invariant reads in `StartOrder`** (hoisting): `Scalar.Text(q["type"])`, `Scalar.Integer(q["state"])` and the `priority`/`front` checks move out of the per-site loop. The first iteration evaluates them in the same order, so exceptions are unchanged. About 1.1× per order (unmeasured).
5. **Look up the rail route tables once per pass** (hoisting). `NativeData.Tables` and `RouteUnits.For` are now fetched lazily, once per pass instead of once per rail entry. About 1.05× (unmeasured).
6. **No extra allocations for the cache.** It is created only when a scan is actually needed, and the public `ShareAllows` keeps its original uncached behaviour.

Note: the JavaScript you supplied (`construction.js`) does not contain the queue or share logic. I therefore kept the C# file's own behaviour exactly as the reference.

## Risks

- **Change 1:** I assumed `Host`, `LimitRoom`, `PrivateLevels`, `BuildingOpen`, `At`, `Live` and `NativePublicServices.GovernmentGap` only read state and never change `State["sites"]`. If any of them does change sites, the cached totals could be stale. I invalidate conservatively after `QueuedCheck`, `StartOrder` and `Drop`/`Emit`.
- **Change 2:** I assumed `Data["buildings"]` does not change during one `StartQueued` pass.
- **Change 3:** I assumed `BuildingOpen` and `At` do not change the room returned by `LimitRoom` for that state and type.
- **Change 5:** I assumed `NativeData.Tables` and `RouteUnits.For` return the same objects within one pass.
- **Possible further gain, not done:** a global per-nation site aggregate inside `Drain` would need guarantees from other files about `StartSite`, `QueuedCheck` and `Emit`.

```csharp
using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeConstruction
    {
        static bool Public(NativeWorld w,string type)=>type=="construction"||Yes(Row(w,"buildings",type)?["public"]);
        static bool Infra(NativeWorld w,string type)=>Public(w,type)||type is "port" or "railway" or "wagons" or "wagonyard" or "canal" or "levee" or "school" or "harbour";

        // Per-pass cache of the nation's site totals used by ShareAllows. Invalidated whenever
        // a call that may change sites runs (QueuedCheck, StartOrder, Drop/Emit).
        sealed class ShareScan {
            public bool Valid;
            public double All,State;
            public bool Priv;
            public Dictionary<string,bool> InfraMemo;
        }

        static bool InfraMemo(NativeWorld w,string type,ShareScan sc){
            if(sc==null||type==null)return Infra(w,type);
            var memo=sc.InfraMemo??=new Dictionary<string,bool>();
            if(memo.TryGetValue(type,out bool v))return v;
            v=Infra(w,type);
            memo[type]=v;
            return v;
        }

        static void ScanSites(NativeWorld w,int n,ShareScan sc,out double all,out double state,out bool priv){
            all=0;state=0;priv=false;
            foreach(var a in w.State["sites"]){
                if(!Live(a)||Scalar.Integer(a["owner"])!=n)continue;
                double c=Scalar.OptionalReal(a["cost"])??0;
                all+=c;
                if(Scalar.OptionalInteger(a["ownerType"])==4&&Scalar.Text(a["purpose"])=="state"){
                    if(!InfraMemo(w,Scalar.Text(a["type"]),sc))state+=c;
                }else priv=true;
            }
        }

        public static bool ShareAllows(NativeWorld w,int n,string type)=>ShareAllows(w,n,type,null);

        static bool ShareAllows(NativeWorld w,int n,string type,ShareScan sc) {
            double limit=At(w,w.State["lawFx"]?["stateBuild"],n,1);
            if(limit>=1||!(w.State["politics"] is JObject)||InfraMemo(w,type,sc))return true;
            if(Scalar.OptionalInteger(w.State["setup"]?["player"])==n&&At(w,w.State["ai"]?["autoBuild"],n)>0)return true;
            bool priv=At(w,w.State["invest"]?["unfunded"],n)>0;
            double all,state;bool sitePriv;
            if(sc!=null){
                if(!sc.Valid){
                    ScanSites(w,n,sc,out sc.All,out sc.State,out sc.Priv);
                    sc.Valid=true;
                }
                all=sc.All;state=sc.State;sitePriv=sc.Priv;
            }else ScanSites(w,n,null,out all,out state,out sitePriv);
            priv|=sitePriv;
            return !priv||state<limit*all-1e-9||NativePublicServices.GovernmentGap(w,n)>1e-9;
        }
        static JObject OrderReason(NativeWorld w,int n,JObject q,string act) => new JObject{
            ["kind"]="invest",["actor"]=new JObject{["type"]="nation",["id"]=w.Data["nations"]["rows"][n]["id"]},
            ["act"]=act,["target"]=new JObject{["type"]="building",["id"]=q["type"]},
            ["where"]=new JObject{["state"]=q["state"]},["amount"]=q["size"]
        };
        public static int StartOrder(NativeWorld w,JArray reasons,JObject scratch,int n,JObject q,double size) {
            int count=Math.Max(1,(int)Math.Floor(size+.5)),first=-1;
            double each=Scalar.OptionalInteger(q["leg"])>=0?size/count:1,total=0;
            string qType=null;int qState=0;bool prio=false,front=false;
            for(int j=0;j<count;j++){
                if(j==0){qType=Scalar.Text(q["type"]);qState=Scalar.Integer(q["state"]);}
                double cost=NativeInvestment.ProjectCost(w,qType,qState,each);
                if(j==0)prio=Yes(q["priority"]);
                var spec=new JObject{["state"]=q["state"],["type"]=q["type"],["owner"]=n,["ownerType"]=4,["purpose"]="state",
                    ["size"]=each,["cost"]=cost,["priority"]=prio,["leg"]=q["leg"],["end"]=q["end"]};
                int i=StartSite(w,reasons,scratch,spec);
                if(j==0)front=Yes(q["front"]);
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

        static void StartQueued(NativeWorld w,JArray reasons,JObject scratch,int n,bool frontOnly,bool shared) {
            var f=EnsureState(w);
            var queue=(JArray)f["queue"];
            ShareScan sc=null;
            NativeData.TablesView railTables=null;
            object railUnits=null;
            bool railReady=false;
            for(int i=0;i<queue.Count;){
                var q=(JObject)queue[i];
                if(Scalar.Integer(q["nation"])!=n||(frontOnly&&!Yes(q["front"]))){i++;continue;}
                string type=Scalar.Text(q["type"]);
                int s=Scalar.Integer(q["state"]);
                bool ai=Scalar.OptionalInteger(q["ai"])==1,rail=Scalar.OptionalInteger(q["leg"])>=0;
                bool manual=!ai&&!rail;
                void Drop(string factor=null){
                    queue.RemoveAt(i);
                    var reason=OrderReason(w,n,q,"state_build_dropped");
                    if(factor!=null)reason["because"]=new JArray(new JObject{["factor"]=factor,["value"]=1});
                    Emit(w,reasons,reason);
                    if(sc!=null)sc.Valid=false;
                }
                if(Host(w,s)!=n){Drop();continue;}
                sc??=new ShareScan();
                double room=0;
                if(!ShareAllows(w,n,type,sc)||(manual&&(room=LimitRoom(w,s,type))+1e-9<1&&PrivateLevels(w,s,type)>0)){i++;continue;}
                if(!BuildingOpen(w,n,type)){Drop();continue;}
                if(At(w,f["forced"],n)!=0||At(w,f["worksPaused"],n)==1||
                    (At(w,f["worksAutoPause"],n)!=0&&At(w,w.State["nations"]["treasury"],n)<=0)){i++;continue;}
                if(ai&&w.State["invest"] is JObject){
                    if(shared && w.State.Annotation<NativeInvestment.BuildingIndex>()==null)
                        w.State.AddAnnotation(new NativeInvestment.BuildingIndex(w){Planning=true});
                    JObject check;
                    try{check=NativeInvestment.QueuedCheck(w,reasons,scratch,n,q);}
                    finally{sc.Valid=false;}
                    if(Yes(check["wait"])){i++;continue;}
                    if(Scalar.Text(check["drop"])!=null){Drop(Scalar.Text(check["drop"]));continue;}
                    q["size"]=check["size"];
                }
                if(manual){
                    double fit=Math.Floor(room+1e-9);
                    if(fit<1){Drop("no_room");continue;}
                    if(fit<Scalar.Real(q["size"]))q["size"]=fit;
                }
                double size=Scalar.Real(q["size"]);
                if(rail){
                    if(!railReady){
                        railTables=NativeData.Tables(w.Data);
                        railUnits=RouteUnits.For(railTables);
                        railReady=true;
                    }
                    size*=LegSize(w,railTables,(dynamic)railUnits,Scalar.Integer(q["leg"]));
                }
                queue.RemoveAt(i);
                if(size>0){
                    try{StartOrder(w,reasons,scratch,n,q,size);}
                    finally{sc.Valid=false;}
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

**The rail-table hoist does not compile as written.** It uses placeholder types: `NativeData.TablesView` and a `dynamic` cast. The real return types of `NativeData.Tables` and `RouteUnits.For` are not visible in this file. The safe fix is to keep the original per-entry form in the `if(rail)` block:

```csharp
var t=NativeData.Tables(w.Data);
size*=LegSize(w,t,RouteUnits.For(t),Scalar.Integer(q["leg"]));
```

Then delete the `railTables`, `railUnits` and `railReady` locals. If you can name the real types, use `var`-compatible fields of those types instead to keep the hoist. All other changes in the file are self-contained.