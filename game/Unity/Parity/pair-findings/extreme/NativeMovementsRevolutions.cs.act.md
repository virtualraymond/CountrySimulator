# NativeMovementsRevolutions.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeMovementsRevolutions.cs`
- JavaScript reference: `core/politics/revolution.js`
- Model: claude-opus-5-5 (high effort); 11486 tokens in, 8381 out, about $0.21
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

1. **Algorithmic complexity, `Rise` leg filter.** `states.Contains(a)&&states.Contains(b)` did a linear search over the nation's states for every leg, so the loop cost legs × states. It is now an O(1) check per leg: `(uint)a<owners.Length && owners[a]==n`. This is exactly equivalent, because `states` is by definition every `s` with `owners[s]==n`. Both index lookups for each leg are still evaluated in the original order, so malformed data raises the same exceptions. Estimated 10–100× for that loop (unmeasured).

2. **Hot-path hoisting, `Rise` value packing.** `p["lean"]`, `p["weightS"]`, `p["revAcc"]`, `p["rad"]` and `p["headsPrev"]` were looked up by string key for every element. They are now looked up once, and the `revAcc!=null` test is a hoisted bool. The `At` calls still run in the same order. Estimated 1.3–2× for the packing loop (unmeasured).

3. **Allocations, `Rise`.**
   - `values` is pre-sized to its exact final length (`np*8 + states*(9+2np)`), which removes repeated list growth.
   - The `states` array is built with two plain loops instead of `Enumerable.Range/Where/ToArray`, which removes the closure, iterator and growth buffer.
   - Estimated 1.1–1.3× for setup (unmeasured).

4. **Hot-path hoisting, `Rise` write-back.** `w.Column<double>(p["revAcc"])` and `w.Column<double>(p["rad"])` were resolved once per state. They are now resolved once, and only when there is at least one state and (for `revAcc`) the column exists, matching when the original would have called them. Estimated 1.1–1.5× for the write-back (unmeasured).

5. **Hot-path hoisting and allocations, `Revolutions` marshalling.**
   - `dims.nNations`, `m["rev"]` and `p["revCool"]` are read once instead of every iteration.
   - The LINQ `ToDictionary` and `Select` are replaced with plain loops in the same positions. A null list still throws `ArgumentNullException`, and a duplicate id still throws `ArgumentException` via `Dictionary.Add`.
   - `rise["states"].Count()` uses the `JArray.Count` fast path.
   - Estimated 1.05–1.2× per call (unmeasured; this path runs once per tick).

**Not done:** caching the resolved leg `(from,to)` state-index pairs per data table, in the way the JS `linkCache` does. `Rise` only runs when a revolution fires, so the gain is small. It would also need a guarantee from the code that owns `w.Data` that the tables are never mutated.

## 2. Risks

- **Change 4:** it assumes `w.Column<T>` returns the same backing array for the same column token during one `Rise` call. The original code writes into the returned arrays, which already relies on this. The column is not re-fetched across `Ledger.Simulation.Revolutions.Rise`, because it is fetched after that call, as before.
- **Change 5:** it assumes `At` and `Security` do not modify `dims.nNations`, `m["rev"]` or `p["revCool"]`; these are read-only lookups. The per-row `m["rev"]`, `w.Column<sbyte>(p["rev"])` and the `nations/rows` lookup in the result loop are deliberately left per-row, because `NativeEvents.Open` runs between rows.

## 3. Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeMovements
    {
        static void ReasonRev(NativeWorld w,JArray reasons,int n,string act,JToken amount,JArray because)=>
            Record(w,reasons,new JObject {["kind"]="event",["actor"]=new JObject {["type"]="nation",["id"]=w.Data["nations"]["rows"][n]["id"]},
                ["act"]=act,["target"]=new JObject {["type"]="event",["id"]="L11"},["amount"]=amount,["because"]=because});

        public static void Revolutions(NativeWorld w,JArray reasons,JObject scratch)
        {
            var p=w.State["politics"];
            if(!(p is JObject)) return;
            var m=Ensure(w);
            if(!(w.Data["movements"]?["rows"] is JArray types) || types.Count==0) return;
            var list=m["list"];
            if(list==null) throw new ArgumentNullException("source");
            var byId=new Dictionary<int,JToken>();
            foreach(var x in list) byId.Add(Scalar.Integer(x["id"]),x);
            var nations=new JArray();
            int nNations=Scalar.Integer(w.State["dims"]["nNations"]);
            var revAll=m["rev"];
            var revCoolTok=p["revCool"];
            for(int i=0;i<nNations;i++)
            {
                var rev=revAll[i] as JObject;
                nations.Add(new JArray(rev?["id"]??JValue.CreateNull(),rev?["last"]??0,rev?["progress"]??0,
                    At(w,revCoolTok,i),Security(w,i)["revolution"]));
            }
            var week=w.State["week"];
            var movements=new JArray();
            foreach(var x in list) movements.Add(new JArray(x["nation"],x["id"],x["activism"]));
            var result=Ledger.Simulation.Revolutions.Run(new JObject {["week"]=week,["nations"]=nations,
                ["movements"]=movements});
            foreach(var row in result["rows"])
            {
                int n=Scalar.Integer(row["n"]);
                var nation=w.Data["nations"]["rows"][n]["id"];
                var rev=m["rev"];
                var percent=w.Column<sbyte>(p["rev"]);
                if(Scalar.Flag(row["stop"]))
                {
                    var prior=rev[n];
                    byId.TryGetValue(Scalar.Integer(prior["id"]),out var old);
                    ReasonRev(w,reasons,n,"organising_stopped",prior["progress"],new JArray(
                        old==null?Line("disbanded",1):Line("activism",Scalar.Real(old["activism"]))));
                    rev[n]=null;percent[n]=0;
                }
                if(row["id"]==null) continue;
                var x=byId[Scalar.Integer(row["id"])];
                void Alert(string kind)=>Record(w,(JArray)w.State["alerts"],new JObject {["kind"]=kind,["nation"]=nation,["movement"]=x["typeId"]});
                JArray Terms()=>new JArray(Line("activism",Scalar.Real(x["activism"])),Line("support",Scalar.Real(x["support"])));
                if(Scalar.Flag(row["start"]))
                {
                    rev[n]=new JObject {["id"]=x["id"],["typeId"]=x["typeId"],["progress"]=0,["last"]=week};
                    Alert("revolution-brewing");
                    ReasonRev(w,reasons,n,"brewing",x["activism"],Terms());
                }
                rev[n]["last"]=row["last"];
                NativeWorld.Put(rev[n],"progress",Scalar.Real(row["progress"]));
                percent[n]=(sbyte)Scalar.Integer(row["percent"]);
                if(!Scalar.Flag(row["trigger"])) continue;
                var rise=Rise(w,n,x);
                m["uprising"]??=new JArray();
                Set(m["uprising"],n,new JObject {["movement"]=x["typeId"],["states"]=rise["states"],["week"]=week});
                Alert("revolution");
                var terms=Terms();
                var riseStates=rise["states"];
                terms.Add(Line("states",riseStates is JArray rsa?rsa.Count:riseStates.Count()));
                ReasonRev(w,reasons,n,"revolution",x["support"],terms);
                NativeEvents.Open(w,reasons,scratch,new JObject {["event"]="L11",["nation"]=n,["kind"]="situation",
                    ["unit"]=new JObject {["rebels"]=rise["rebels"],["movement"]=x["id"],["typeId"]=x["typeId"],["states"]=rise["states"]}});
                rev[n]=null;percent[n]=0;
            }
        }
        static JObject Rise(NativeWorld w,int n,JToken x)
        {
            var p=w.State["politics"];
            int np=w.Data["professions"]["rows"].Count();
            var owners=Numbers(w,w.State["states"]["nation"]);
            int ownerLen=owners.Length;
            int count=0;
            for(int s=0;s<ownerLen;s++) if(owners[s]==n) count++;
            var states=new int[count];
            for(int s=0,k=0;s<ownerLen;s++) if(owners[s]==n) states[k++]=s;
            var edges=new JArray();
            var index=w.Data["states"]["index"];
            foreach(var leg in w.Data["legs"]?["rows"]??new JArray())
            {
                int a=Scalar.OptionalInteger(index[Scalar.Text(leg["from"])])??-1,b=Scalar.OptionalInteger(index[Scalar.Text(leg["to"])])??-1;
                if((uint)a<(uint)ownerLen&&owners[a]==n&&(uint)b<(uint)ownerLen&&owners[b]==n) edges.Add(new JArray(a,b));
            }
            var lean=p["lean"];
            var weightS=p["weightS"];
            var revAccTok=p["revAcc"];
            bool hasRevAcc=revAccTok!=null;
            var radTok=p["rad"];
            var headsPrev=p["headsPrev"];
            var values=new List<double>(np*8+states.Length*(9+2*np));
            int leanBase=n*np*8;
            for(int j=0;j<np*8;j++) values.Add(At(w,lean,leanBase+j));
            foreach(int s in states)
            {
                int wb=s*8;
                for(int g=0;g<8;g++) values.Add(At(w,weightS,wb+g));
                values.Add(At(w,revAccTok,s));
                int end=(s+1)*np;
                for(int j=s*np;j<end;j++)
                {
                    values.Add(At(w,radTok,j));
                    values.Add(hasRevAcc?At(w,headsPrev,j):0);
                }
            }
            var result=Ledger.Simulation.Revolutions.Rise(new JObject {["states"]=new JArray(states),["edges"]=edges,
                ["P"]=np,["NG"]=8,["support"]=x["support"],["influences"]=x["influences"],["supports"]=x["supports"],
                ["igSupport"]=new JArray(Numbers(w,x["igSupport"]))},values,out var data);
            w.Column<int>(p["revCool"])[n]=Scalar.Integer(w.State["week"])+Scalar.Integer(result["cooldown"]);
            if(states.Length>0)
            {
                double[] revAccCol=hasRevAcc?w.Column<double>(p["revAcc"]):null;
                double[] radCol=w.Column<double>(p["rad"]);
                int i=0;
                foreach(int s in states)
                {
                    if(hasRevAcc) revAccCol[s]=data[i];
                    Array.Copy(data,++i,radCol,s*np,np);
                    i+=np;
                }
            }
            return result;
        }
    }
}
```