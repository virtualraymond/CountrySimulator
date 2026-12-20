# NativeMigrationPlans.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeMigrationPlans.cs`
- JavaScript reference: `core/pop/migration.js`
- Model: claude-opus-5-5 (high effort); 12022 tokens in, 19638 out, about $0.44
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked by expected gain. All estimates are unmeasured.

1. **Column resolution cached per marker** (data layout / hoisting). A new `ColumnReader` resolves `w.Column(marker)` once, on first use, and then reads that array directly.
   - In the original, `Edges` called `Column` 4–5 times per leg (`railOwn`×2, `railLevels`, `closed`, `canal`).
   - The nation loop in `Plans` called it 5 times per nation (`union`, `par`, `landReform`×2, `immigration`).
   - Short-circuit order is kept. `railLevels` and `canal` are only resolved when the original would evaluate them.
   - A failing `Column` call is retried on each access, as before.
   - Estimate: about 2× if `Column` is a dictionary lookup, 10–50× on these loops if it decodes or copies typed data.
2. **`landReform` read once per nation** (repeated work). In the original, `Tenure` and `Reform` each called `At` (and therefore `Column`) on the same marker. Both now use the same value cast with the same `(int)` cast. `w.State["politics"] is JObject` is also checked once, outside the loop. Estimate: about 1.3× on nation setup.
3. **Bloc lookup by leader** (algorithmic). `FirstOrDefault` (a LINQ scan plus a lambda) per nation is replaced by an incremental first-occurrence index, making it O(N+B) instead of O(N·B). The index only scans the array as far as the original would have, so the same `Scalar.Integer` calls happen and any exception fires at the same element. Estimate: 1.2–3×, depending on bloc count.
4. **Law id tail parsed without `Split('.').Last()`** (allocations). Uses `LastIndexOf` plus an ordinal span compare: no array, no substring, no LINQ enumerator, same ordinal string matching. Estimate: small, about 1.1× on the nation loop.
5. **Invariant JToken lookups hoisted** (hot-path hoisting). This covers `meta["ids"]`, `meta["prof"]`, `meta["pw"]`, `t["nations"]`, `w.State["diplo"]` and the `legs` markers.
   - They were looked up per iteration and are now looked up once.
   - Only lookups that cannot throw at that point are hoisted: JObject lookups, or tokens whose parent was already indexed.
   - `nat[...]` is resolved lazily inside the reader, because `nat` may not be a JObject.
   - Estimate: about 1.05–1.1×.
6. **Empty member set built directly** (allocations). When a nation has no bloc, the empty `JArray` and its `Values<int>()` enumeration are skipped. Each nation still gets its own `HashSet<int>`. Estimate: negligible to small.

The public and private signatures (`At`, `Reform`, `Freedom`, `Edges`, `Plans`) are unchanged, because other parts of the partial class may call them.

## Risks

- **Column caching:** this assumes `w.Column(marker)` returns the same contents for the same marker within one call to `Edges`/`Plans`. No world state is mutated inside these loops. If `Column` has observable side effects per call (for example per-call counters), they now happen once instead of on every access.
- **Bloc index (compile-time assumption only):** this assumes `Scalar.Integer` returns `int` or `long`. The key is stored as `long`, so the comparison is identical. If it returned a floating type, the index would need a `double` key.
- **No other behavioural differences:** values, operation order, exceptions and outputs are unchanged.

```csharp
using System;
using System.IO;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeMigration
    {
        static double At(NativeWorld w,JToken marker,int i,double fallback=0)
        {
            if(marker==null || marker.Type==JTokenType.Null) return fallback;
            if (marker is JArray values)
                return i >= 0 && i < values.Count ? Scalar.OptionalReal(values[i]) ?? fallback : fallback;
            var a=w.Column(marker);
            return i<a.Length?NativeWorld.NumberAt(a, i):fallback;
        }

        /// <summary>
        /// Same reads as At(w, marker, i, fallback), but the marker is resolved (and w.Column called) once, on first use.
        /// With a parent/key the marker token itself is looked up lazily too, so lookups happen no earlier than before.
        /// </summary>
        sealed class ColumnReader
        {
            readonly NativeWorld w;
            readonly JToken parent;
            readonly string key;
            readonly JToken marker;
            JArray values;
            Func<int,double,double> read;
            int state; // 0 unresolved, 1 absent, 2 inline array, 3 column

            internal ColumnReader(NativeWorld w,JToken marker){this.w=w;this.marker=marker;}
            internal ColumnReader(NativeWorld w,JToken parent,string key){this.w=w;this.parent=parent;this.key=key;}

            internal double At(int i,double fallback=0)
            {
                if(state==0) Resolve();
                switch(state)
                {
                    case 1: return fallback;
                    case 2: return i >= 0 && i < values.Count ? Scalar.OptionalReal(values[i]) ?? fallback : fallback;
                    default: return read(i,fallback);
                }
            }

            void Resolve()
            {
                var m=key!=null?parent[key]:marker;
                if(m==null || m.Type==JTokenType.Null){state=1;return;}
                if(m is JArray v){values=v;state=2;return;}
                var a=w.Column(m);
                read=(i,fb)=>i<a.Length?NativeWorld.NumberAt(a,i):fb;
                state=3;
            }
        }

        /// <summary>First bloc per leader, scanned incrementally (same evaluation order as FirstOrDefault).</summary>
        sealed class BlocIndex
        {
            readonly JArray blocs;
            int scanned;
            readonly Dictionary<long,JToken> first=new Dictionary<long,JToken>();

            internal BlocIndex(JArray blocs){this.blocs=blocs;}

            internal JToken Find(int leader)
            {
                if(blocs==null) return null;
                if(first.TryGetValue(leader,out var hit)) return hit;
                int c=blocs.Count;
                while(scanned<c)
                {
                    var b=blocs[scanned];
                    long k=Scalar.Integer(b["leader"]);
                    scanned++;
                    if(!first.ContainsKey(k)) first.Add(k,b);
                    if(k==leader) return b;
                }
                return null;
            }
        }

        static bool Tail(string id,int start,string v)=>
            id.Length-start==v.Length && string.CompareOrdinal(id,start,v,0,v.Length)==0;

        static int LawReform(JObject laws)
        {
            string id=Scalar.Text((laws?["land_reform"]??laws?["land_tenure"]));
            if(id==null) return 2;
            int s=id.LastIndexOf('.')+1;
            if(Tail(id,s,"serfdom") || Tail(id,s,"bonded_tenancy")) return 0;
            if(Tail(id,s,"tenant_farmers") || Tail(id,s,"estates_enclosure") || Tail(id,s,"common_land")) return 1;
            if(Tail(id,s,"homesteading") || Tail(id,s,"settlers_grants")) return 3;
            return 2;
        }

        static int Reform(NativeWorld w,GameTables tables,int n)
        {
            int step=(int)At(w,w.State["nations"]["landReform"],n,-1);
            if(w.State["politics"] is JObject && step>=0) return step;
            return LawReform(tables["nations"][n]["laws"] as JObject);
        }

        static int Freedom(NativeWorld w,int n,out JArray members)
        {
            var d=w.State["diplo"] as JObject;
            int leader=(int)At(w,d?["union"],n,-1);
            var bloc=leader<0?null:(d?["blocs"] as JArray)?.FirstOrDefault(b=>Scalar.Integer(b["leader"])==leader);
            members=bloc?["members"] as JArray??new JArray();
            return Scalar.OptionalInteger((bloc?["principles"] as JObject)?["freedom_of_movement"])??0;
        }

        static (int,int,int)[] Edges(NativeWorld w,GameTables t)
        {
            var edges=new List<(int,int,int)>();
            var l=w.State["legs"] as JObject;
            var railOwn=new ColumnReader(w,l?["railOwn"]);
            var railLevels=new ColumnReader(w,l?["railLevels"]);
            var closed=new ColumnReader(w,l?["closed"]);
            var canal=new ColumnReader(w,l?["canal"]);
            int i=0;
            foreach(var row in t.Rows("legs"))
            {
                int a=t["states"].IndexOf(Scalar.Text(row["from"])),b=t["states"].IndexOf(Scalar.Text(row["to"]));
                if(a<0 || b<0) throw new InvalidDataException("Unknown migration route state");
                string terrain=Scalar.Text(row["terrain"])??"";
                var modes=row["modes"] as JArray;
                bool river=modes!=null?modes.Values<string>().Contains("river"):
                    Scalar.OptionalFlag(row["navigable"])??((Scalar.Text(row["river"])??"").IndexOf("(navigable)",StringComparison.OrdinalIgnoreCase)>=0);
                bool terrainAllowsRail=row["roadFactor"]?.Type is JTokenType.Integer or JTokenType.Float
                    ? row["railFactor"]?.Type is JTokenType.Float or JTokenType.Integer &&
                      !(terrain.IndexOf("mountain",StringComparison.OrdinalIgnoreCase)>=0 && Scalar.OptionalFlag(row["pass"])==false)
                    : terrain!="MountainNoPass";
                bool tracks=railOwn.At(2*i)+railOwn.At(2*i+1)>0 || railLevels.At(i)>0;
                bool rail=terrainAllowsRail && tracks && (modes==null || modes.Values<string>().Contains("rail"));
                edges.Add((a,b,(closed.At(i)!=0?1:0)|(rail?2:0)|(river||canal.At(i)!=0?4:0)));
                i++;
            }
            return edges.ToArray();
        }

        sealed class Departures
        {
            internal readonly List<MigrationPlans.Move> Domestic=new List<MigrationPlans.Move>();
            internal readonly List<Emigration.Departure> Overseas=new List<Emigration.Departure>();
        }

        static byte[] Plans(NativeWorld w,GameTables t,JObject inputs,double mf,Departures exits)
        {
            int count=t["states"].Count;
            var travel=MigrationPlans.LandWeeks(count,Edges(w,t));
            var p=w.State["pop"];
            if(!Scalar.Flag(p["switch"]["migration"]))return travel;
            var nationRows=t["nations"];
            var nations=new MigrationPlans.Nation[nationRows.Count];
            var nat=w.State["nations"];
            var par=new ColumnReader(w,nat,"par");
            var landReform=new ColumnReader(w,nat,"landReform");
            var immigration=new ColumnReader(w,nat,"immigration");
            var diplo=w.State["diplo"] as JObject;
            var union=new ColumnReader(w,diplo?["union"]);
            var blocs=new BlocIndex(diplo?["blocs"] as JArray);
            bool politics=w.State["politics"] is JObject;
            for(int i=0;i<nations.Length;i++)
            {
                int leader=(int)union.At(i,-1);
                var bloc=leader<0?null:blocs.Find(leader);
                var members=bloc?["members"] as JArray;
                int level=Scalar.OptionalInteger((bloc?["principles"] as JObject)?["freedom_of_movement"])??0;
                double parV=par.At(i,1);
                int tenure=(int)landReform.At(i,-1);
                int reform=politics && tenure>=0?tenure:LawReform(nationRows[i]["laws"] as JObject);
                int imm=(int)immigration.At(i,-1);
                nations[i]=new MigrationPlans.Nation {
                    Par=parV,Tenure=tenure,Reform=reform,
                    Immigration=imm,Wide=level>=3,Attract=level>=2?.5:0,
                    Members=members!=null?new HashSet<int>(members.Values<int>()):new HashSet<int>()
                };
            }
            var meta=w.Data["populationMeta"];
            var prof=new MigrationPlans.Profession[Scalar.Integer(meta["nP"])];
            var renters=new HashSet<string>(meta["rentPayers"].Values<string>());
            var ids=meta["ids"];
            var rules=meta["prof"];
            var pws=meta["pw"];
            for(int j=0;j<prof.Length;j++)
            {
                string id=Scalar.Text(ids[j]);
                var rule=rules[j];
                prof[j]=new MigrationPlans.Profession {
                    Pw=Scalar.Real(pws[j]),Mobility=Scalar.Real(rule["m"]),Yeoman=Scalar.Real(rule["mYeoman"]??rule["m"]),
                    Low=id is "cottagers" or "farmers" or "servants" or "hands" or "operatives",Rent=renters.Contains(id)
                };
            }
            double[] Read(JToken marker)=>marker==null || marker.Type==JTokenType.Null?null:NativeWorld.Numbers(w.Column(marker));
            MigrationPlans.Calculate(t,count,travel,nations,prof,p["pin"] as JObject,mf,Read(w.State["states"]["nation"]),
                Read(p["n"]),Read(p["freeLand"]),Read(inputs["wage"]),Read(inputs["u"]),Read(inputs["ls"]),
                Read(inputs["wfh"]),Read(inputs["plotIncome"]),Read(inputs["yeomanShare"]),Read(inputs["rent"]),
                Read(inputs["plotRoom"]),Read((w.State["politics"] as JObject)?["pullMult"]),Read(w.State["households"]["onPlot"]),
                Read((w.State["labour"] as JObject)?["plotWage"]),D(w,"pop","ties"),exits.Domestic.Add);
            return travel;
        }
    }
}
```