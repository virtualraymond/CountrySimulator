# NativeConstruction.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeConstruction.cs`
- JavaScript reference: `core/finance/construction.js`
- Model: claude-opus-5-5 (high effort); 8085 tokens in, 13697 out, about $0.31
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

The JS reference (`construction.js`) covers different functions from this partial C# file (`BuildingOpen`, `LimitRoom`, `OrderRoom`, `Placement` and so on). So the current C# behaviour is kept exactly as the reference here: same predicates, same short-circuit order, same left-to-right summation and the same `Scalar.*` calls on null tokens. The changes are listed from largest to smallest expected gain. All estimates are unmeasured.

1. **`LimitRoom` (no placement), `QueuedLevels` and `PrivateLevels`** (allocations, hot-path restructuring, hoisting): these called `Key(type)` twice per scanned building, site or queue item, which allocates a `"type:"+type` string each time. They also used LINQ `Where`/`Sum` with closures and allocated `new JArray()` fallbacks. Now the target's slot id and normalised type are computed once. Each row is compared with an allocation-free `SameKey` (int slot id plus ordinal string compare), which gives the same equivalence classes as `Key(a)==Key(b)`. The loops are plain `for`/`foreach`, and `Scalar.Real(capacity)` is read once instead of twice. Estimated 2–4× on these scans (unmeasured).
2. **`Placement`** (data layout, allocations): the dictionary key was `(int,string)` built with a `"type:"+type` concatenation per building and site. It is now `(int state, int slotId, string type)` with no string building, and the building capacity already read by the filter is reused. Estimated 1.5–2× on construction, fewer GC allocations (unmeasured).
3. **`BuildingOpen`** (allocations, hoisting):
   - `.All(Known)` allocated a delegate and `new JArray()` per method row; it is now an inline loop that stops at the first false, as `All` does.
   - The tech column token and tech row count were re-resolved through four JObject lookups on every `Known` call. They are now resolved lazily once per call, in the original evaluation order.
   - The local function no longer allocates a closure object.
   - Estimated 1.3–2× (unmeasured).
4. **`Level`** (allocations): `FirstOrDefault` with a capturing lambda is replaced by a loop that stops at the first match. `Scalar.OptionalInteger` still receives null when nothing matches. Estimated 1.1–1.3× (unmeasured).
5. **`LimitRoom` crop and deposit lookups** (allocations): `Any` and `FirstOrDefault` with capturing lambdas are replaced by early-exit loops. Small gain, a few percent (unmeasured).

## Risks

- None of the applied changes alter results. Summation order, predicate order and the values passed to `Scalar.*` are identical. `null` and `""` types still map to the same key, as `"type:"+null == "type:"` did.
- **Not applied, larger gain (5–50×, unmeasured): caching an index of `methods.rows` grouped by building, and of `buildings`/`techs` rows.** This would turn `BuildingOpen` from O(methods) into O(methods of that building). It is only safe if `w.Data` tables are never mutated after load. That guarantee would have to come from `NativeWorld` or the loaders, for example an invalidation hook.
- **Not applied: building `Placement` once per tick and updating it incrementally when a site starts or ends.** This needs changes in the callers in `NativeInvestment`.

## Optimised file

```csharp
using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeConstruction
    {
        static bool Yes(JToken v) => v != null && v.Type != JTokenType.Null && (v is JContainer || Scalar.Flag(v));
        static bool Live(JToken a) => !Yes(a["done"]) && !Yes(a["abandoned"]);
        static int Id(NativeWorld w,string table,string id) => id == null ? -1 : Scalar.OptionalInteger(w.Data[table]?["index"]?[id]) ?? -1;
        static JToken Row(NativeWorld w,string table,string id) {
            int i=Id(w,table,id);
            return i<0 ? null : w.Data[table]["rows"][i];
        }
        static double At(NativeWorld w,JToken col,int i,double fallback=0) =>
            col==null || col.Type==JTokenType.Null ? fallback :
            col is JArray ? Scalar.OptionalReal(col[i]) ?? fallback : NativeWorld.NumberAt(w.Column(col), i);
        static int Host(NativeWorld w,int s) => (int)At(w,w.State["states"]["nation"],s);
        static int Level(NativeWorld w,int n,string group) {
            var d=w.State["diplo"];
            int leader=(int)At(w,d?["union"],n,-1);
            if(leader<0) return 0;
            var blocs=d["blocs"];
            JToken hit=null;
            if(blocs!=null){
                if(blocs is JArray ba){
                    for(int k=0;k<ba.Count;k++){ var b=ba[k]; if(Scalar.Integer(b["leader"])==leader){hit=b;break;} }
                } else {
                    foreach(var b in blocs) if(Scalar.Integer(b["leader"])==leader){hit=b;break;}
                }
            }
            return Scalar.OptionalInteger(hit?["principles"]?[group]) ?? 0;
        }
        public static double BuildMult(NativeWorld w,string type,int s) => type switch {
            "port" when Level(w,Host(w,s),"internal_trade")>=3 => .75,
            "wagonyard" or "railway" when Level(w,Host(w,s),"construction")>=1 => .75,
            _ => 1
        };
        public static bool BuildingOpen(NativeWorld w,int n,string type) {
            var r=Row(w,"buildings",type);
            if(r==null||Yes(r["retired"])) return false;
            var techs=w.Data["techs"];
            if(techs==null || !(r["unlockTechs"] is JArray tech)){
                var fy=r["fromYear"];
                return fy?.Type==JTokenType.Null || fy==null ||
                    Scalar.Integer(w.State["startYear"])+Scalar.Integer(w.State["week"])/52 >= Scalar.Integer(fy);
            }
            JToken techCol=null; int techCount=-1;
            bool Known(JToken t) {
                int i=t.Type==JTokenType.String?Id(w,"techs",Scalar.Text(t)):Scalar.Integer(t);
                if(i<0) return false;
                if(techCount<0){
                    // Same evaluation order as before: column first, then the row count.
                    var col=w.State["nations"]["tech"];
                    int cnt=((JArray)techs["rows"]).Count;
                    techCol=col; techCount=cnt;
                }
                return At(w,techCol,n*techCount+i)==1;
            }
            if(!Yes(r["start"]) && (tech.Count==0||!Known(tech[0])))return false;
            bool any=false;
            var methods=w.Data["methods"]?["rows"];
            if(methods!=null){
                foreach(var m in methods){
                    if(Scalar.Text(m["building"])!=type)continue;
                    any=true;
                    if(Yes(m["openTech"]))continue;
                    if(m["principle"] is JObject pr && Level(w,n,Scalar.Text(pr["group"]))<Scalar.Integer(pr["level"]))continue;
                    if(Yes(m["start"]))return true;
                    var needs=m["needs"] as JArray;
                    bool all=true;
                    if(needs!=null)
                        for(int k=0;k<needs.Count;k++)
                            if(!Known(needs[k])){all=false;break;}
                    if(all)return true;
                }
            }
            return !any;
        }
        static string Slot(string type) => type switch {
            "farm" or "opiump" or "orchard" or "cottonp" or "sugarp" or "tobaccop" or "teap" or "coffeep" or "silkp" or "vineyard" or "stock"=>"arable",
            "timbercamp"=>"forest","fishery"=>"fish",_=>null
        };
        // 0: no slot (keyed by type), 1: arable, 2: forest, 3: fish. Mirrors Slot().
        static int SlotId(string type) => type switch {
            "farm" or "opiump" or "orchard" or "cottonp" or "sugarp" or "tobaccop" or "teap" or "coffeep" or "silkp" or "vineyard" or "stock"=>1,
            "timbercamp"=>2,"fishery"=>3,_=>0
        };
        static string Key(string type) => Slot(type)??"type:"+type;
        // Equivalent to Key(other)==Key(type) where slot=SlotId(type), norm=type??"" (no allocation).
        static bool SameKey(string other,int slot,string norm) {
            int o=SlotId(other);
            return slot!=0 ? o==slot : o==0 && (other??"")==norm;
        }
        // Snapshot only for a single valuation. The next owner sees newly started
        // sites. Sum buildings before sites, in their original order, as in LimitRoom.
        internal sealed class Placement
        {
            readonly Dictionary<(int,int,string),double> used=new Dictionary<(int,int,string),double>();
            static (int,int,string) KeyOf(int state,string type) {
                int slot=SlotId(type);
                return slot!=0 ? (state,slot,"") : (state,0,type??"");
            }
            void Add(int state,string type,double value)
            {
                var key=KeyOf(state,type);
                used.TryGetValue(key,out double prior);
                used[key]=prior+value;
            }
            public Placement(NativeWorld w,IEnumerable<int> states,int[] offset)
            {
                foreach(int s in states)
                    foreach(var b in NativeInvestment.LocalBuildings(w,s))
                    {
                        if(Scalar.Integer(b["state"])!=s || Yes(b["plot"]) || Yes(b["closed"]))continue;
                        double cap=Scalar.Real(b["capacity"]);
                        if(cap>0) Add(s,Scalar.Text(b["type"]),cap);
                    }
                var sites=w.State["sites"];
                if(sites!=null)
                    foreach(var site in sites)
                    {
                        int state=Scalar.Integer(site["state"]);
                        if(offset[state]>=0 && Live(site) && !Yes(site["retool"]))
                        {
                            string t=Scalar.Text(site["type"]);
                            Add(state,t,Scalar.Real(site["size"]));
                        }
                    }
            }
            public double Used(int s,string type) => used.TryGetValue(KeyOf(s,type),out double value)?value:0;
        }

        public static double LimitRoom(NativeWorld w,int s,string type) => LimitRoom(w,s,type,null);
        internal static double LimitRoom(NativeWorld w,int s,string type,Placement placement) {
            if(Row(w,"buildings",type)?["output"]?.Type==JTokenType.String)return double.PositiveInfinity;
            var row=w.Data["states"]["rows"][s];
            if(type=="port"||type=="shipyard")return Scalar.OptionalReal(row["harbour"])>0?double.PositiveInfinity:0;
            string crop=type switch {
                "cottonp"=>"cotton","sugarp"=>"sugar","tobaccop"=>"tobacco","teap"=>"tea","coffeep"=>"coffee",
                "silkp"=>"silk","vineyard"=>"vine","stock"=>"pasture",_=>null
            };
            if(crop!=null){
                var crops=row["crops"];
                bool has=false;
                if(crops!=null)
                    foreach(var x in crops)
                        if(Scalar.Text(x)==crop){has=true;break;}
                if(!has)return 0;
            }
            string deposit=type switch {
                "rubberp"=>"rubber","coalmine"=>"coal","ironmine"=>"iron","goldmine"=>"gold",
                "silvermine"=>"silver","sulfurpit"=>"sulphur","derrick"=>"oil","coppermine"=>"copper",_=>null
            };
            string slot=Slot(type);
            if(slot==null&&deposit==null)return double.PositiveInfinity;
            double limit;
            if(slot!=null) limit=Scalar.OptionalReal(row["slots"]?[slot])??0;
            else {
                var deps=row["deposits"];
                JToken hit=null;
                if(deps!=null)
                    foreach(var d in deps)
                        if(Scalar.Text(d["good"])==deposit){hit=d;break;}
                limit=Scalar.OptionalReal(hit?["known"])??0;
            }
            if(placement!=null)return Math.Max(0,limit-placement.Used(s,type));
            int slotId=SlotId(type); string norm=type??"";
            double used=0;
            foreach(var b in NativeInvestment.LocalBuildings(w,s))
            {
                if(Scalar.Integer(b["state"])!=s||Yes(b["plot"])||Yes(b["closed"]))continue;
                double cap=Scalar.Real(b["capacity"]);
                if(cap>0&&SameKey(Scalar.Text(b["type"]),slotId,norm))
                    used+=cap;
            }
            var sites=w.State["sites"];
            if(sites!=null)
                foreach(var a in sites)
                    if(Scalar.Integer(a["state"])==s&&Live(a)&&!Yes(a["retool"])&&SameKey(Scalar.Text(a["type"]),slotId,norm))used+=Scalar.Real(a["size"]);
            return Math.Max(0,limit-used);
        }
        public static double OrderRoom(NativeWorld w,int s,string type) =>
            LimitRoom(w,s,type)+PrivateLevels(w,s,type)-QueuedLevels(w,s,type);
        static double QueuedLevels(NativeWorld w,int s,string type) {
            var queue=(w.State["fiscal"] as JObject)?["queue"] as JArray;
            double sum=0;
            if(queue==null)return sum;
            int slotId=SlotId(type); string norm=type??"";
            for(int k=0;k<queue.Count;k++){
                var q=queue[k];
                if(Scalar.Integer(q["state"])==s&&!(Scalar.OptionalInteger(q["leg"])>=0)&&SameKey(Scalar.Text(q["type"]),slotId,norm))
                    sum+=Scalar.Real(q["size"]);
            }
            return sum;
        }
        static double PrivateLevels(NativeWorld w,int s,string type) {
            var sites=w.State["sites"];
            double sum=0;
            if(sites==null)return sum;
            int slotId=SlotId(type); string norm=type??"";
            foreach(var a in sites)
                if(Live(a)&&Scalar.Integer(a["state"])==s&&Scalar.Text(a["purpose"])!="state"&&SameKey(Scalar.Text(a["type"]),slotId,norm))
                    sum+=Scalar.OptionalReal(a["size"])??0;
            return sum;
        }
        public static JObject EnsureState(NativeWorld w) {
            var f=(JObject)w.State["fiscal"];
            int n=Scalar.Integer(w.State["dims"]["nNations"]),s=Scalar.Integer(w.State["dims"]["nStates"]);
            if(!(f["queue"] is JArray))f["queue"]=new JArray();
            if(!(f["projects"] is JArray))f["projects"]=new JArray();
            void Init<T>(string key,int len){
                if(!(f[key] is JObject m)||w.Column(m).Length!=len)f[key]=w.AddColumn(new T[len]);
            }
            Init<double>("statePaid",n); Init<int>("stateStarted",n);
            Init<byte>("levee",s); Init<byte>("irrigation",s); Init<byte>("worksPaused",n); Init<byte>("worksAutoPause",n);
            return f;
        }
        static void Emit(NativeWorld w,JArray dest,JObject item) {
            item.AddFirst(new JProperty("week",w.State["week"]));
            dest.Add(item);
        }
    }
}
```