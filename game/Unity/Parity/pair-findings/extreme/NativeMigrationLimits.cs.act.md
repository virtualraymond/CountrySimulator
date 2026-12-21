# NativeMigrationLimits.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeMigrationLimits.cs`
- JavaScript reference: `core/pop/migration.js`
- Model: claude-opus-5-5 (high effort); 11252 tokens in, 5071 out, about $0.15
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

1. **Changes**

Expected gains are modest because most of the cost sits in `MigrationLimits.Calculate`, which lives in another file. All estimates are unmeasured.

1. **Caching / data layout: state and region ids are cached lazily.** `State(i)` used to run `t["states"][i]["id"]` through JToken lookup and `Scalar.Text` on every `Limit` and `Report` call. That is up to two lookups per report, and the region id was also looked up on every emigrate report. Each id is now resolved once per call and only when first needed, so evaluation stays on demand. Estimate: about 2–5× faster per report emission, which matters when many flows change in a month.
2. **Hot-path hoisting: the `states` token is fetched once.** `t["states"]` was resolved once for `S` and again inside every `State(...)` call. It is now held in a local. Estimate: small; it removes one table-indexer call per report.
3. **Hot-path hoisting: the per-state loop resolves its tokens once.** `w.State["states"]["nation"]` and `w.State["households"]["jobless"]` were two string-keyed lookups each, per state, per call. They are now resolved once. The jobless token is fetched lazily at the same point in the first iteration as before, so evaluation order and exceptions are unchanged, including the `S==0` case. Estimate: about 1.5–2× on that loop.
4. **Arithmetic hoisting: `S+R` is computed once.** It is used for the key split in `Report`. Estimate: negligible but free.

Considered and deliberately left out:
- **`Entries(...)` stays lazy.** `Calculate` mutates `ties` (through the setter and through `Transfer`) and `noted` while it may still be enumerating them. Materialising the entries early could change the results.
- **The `new[]{young,workers,old}` array is still allocated per call.** `emigrate` might keep a reference to it, so reusing one buffer is unsafe without changing `Abroad`/`Emigration`.
- **`Freedom` is not cached per nation.** Its purity is unknown from this file.
- **`(double[])...Clone()` is kept.** `Calculate` may write into it.

2. **Risks**

- Id caching assumes `GameTables` rows are not replaced while `Calculate` runs. Tables are static data, so values are identical in practice. If someone did mutate the table during a monthly tick, the old code would see the new id and the cached code would not.
- Token hoisting in the per-state loop assumes `At` and `Freedom` do not replace `w.State["states"]` or `w.State["households"]` mid-loop. Both are read-only lookups, so no change is expected.
- Bigger wins would need changes in other files: an `int[]` nation and `double[]` jobless view on `NativeWorld`, a per-nation `Freedom` cache, and a span or array overload of `Calculate` instead of `IEnumerable<(int,double)>`.

3. **Optimised file**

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
        static void ApplyLimits(NativeWorld w,GameTables t,JArray reasons,Departures exits,double mf,
            Action<int,int,double> across,Func<Emigration.Departure,double[],double> emigrate)
        {
            var statesTab=t["states"];
            int S=statesTab.Count,R=t.Rows("overseas_regions").Count(),P=Scalar.Integer(w.State["pop"]["nP"]);
            int SR=S+R;
            int co=t.Has("professions")?t["professions"].IndexOf("cottagers"):-1;
            var ties=D(w,"pop","ties");
            var noted=D(w,"pop","migNoted");
            var capped=D(w,"pop","outNoted");
            var quota=new double[S];
            var jobless=new double[S];
            if(S>0)
            {
                var nationTok=w.State["states"]["nation"];
                JToken joblessTok=null;
                for(int s=0;s<S;s++)
                {
                    int n=(int)At(w,nationTok,s);
                    quota[s]=Freedom(w,n,out _)>0?.25:0;
                    joblessTok??=w.State["households"]["jobless"];
                    jobless[s]=At(w,joblessTok,s);
                }
            }
            int domestic=exits.Domestic.Count;
            var rows=new MigrationLimits.Exit[domestic+exits.Overseas.Count];
            for(int i=0;i<domestic;i++)
            {
                var e=exits.Domestic[i];
                rows[i]=new MigrationLimits.Exit { Index=i,Source=e.Source,Profession=e.Profession,Group=e.Group,
                    Destination=e.Destination,Target=e.Target,Room=e.Room,Child=e.Child,Work=e.Work,Old=e.Old };
            }
            for(int i=domestic;i<rows.Length;i++)
            {
                var e=exits.Overseas[i-domestic];
                rows[i]=new MigrationLimits.Exit { Index=i,Source=e.Source,Profession=e.Profession,
                    Group=e.Group,Destination=S+e.Region,Target=0,Room=0,Child=e.Take[0],Work=e.Take[1],Old=e.Take[2] };
            }
            static IEnumerable<(int,double)> Entries(double[] values)
            {
                for(int i=0;i<values.Length;i++)if(values[i]!=0)yield return (i,values[i]);
            }
            string[] stateIds=null;
            string State(int i)
            {
                stateIds??=new string[S];
                return stateIds[i]??=Scalar.Text(statesTab[i]["id"]);
            }
            string[] regionIds=null;
            JToken regionsTab=null;
            string Region(int r)
            {
                regionIds??=new string[R];
                if(regionIds[r]!=null)return regionIds[r];
                regionsTab??=t["overseas_regions"];
                return regionIds[r]=Scalar.Text(regionsTab[r]["id"]);
            }
            void Limit(int s,double value,double planned,double cap)
            {
                capped[s]=value;
                new ReportEvent { Kind="migrate",Actor=State(s),Act="cap",Amount=value,
                    A=planned,B=cap }.Emit(reasons);
            }
            Transfers transfers=null;
            void Transfer(int i,double young,double workers,double old,double scale,double expected)
            {
                double moved;
                if(i<domestic)
                {
                    var e=exits.Domestic[i];
                    transfers??=new Transfers(w);
                    moved=transfers.Move(e.Group,e.Destination*P+e.Target,young,workers,old,false,across);
                    ties[e.Source*S+e.Destination]+=moved;
                }
                else moved=emigrate(exits.Overseas[i-domestic],new[]{young,workers,old});
                if(moved!=expected)throw new InvalidDataException("Migration accounting mismatch at exit "+i);
            }
            void Report(int key,int i,double amount)
            {
                int s=key/SR,d=key%SR;
                noted[key]=Math.Max(0,amount);
                bool inner=d<S;
                var row=new ReportEvent { Kind="migrate",Actor=State(s),Act=inner?"move":"emigrate",
                    Target=inner?"state":"region",Item=inner?State(d):Region(d-S),
                    Amount=amount };
                if(i>=0 && i<domestic)
                {
                    var e=exits.Domestic[i];
                    row.A=e.Gap;row.B=e.Home;row.C=e.Pay;row.D=e.Cost;row.E=e.Chain;row.Land=e.Land;
                }
                else if(i>=domestic)
                {
                    var e=exits.Overseas[i-domestic];
                    row.A=e.Gap;row.B=e.Home;row.C=e.Pay;row.D=e.Cost;row.E=e.Chain;row.Land=0;
                }
                row.Emit(reasons);
            }
            MigrationLimits.Calculate(S,SR,P,co,rows,(double[])D(w,"pop","n").Clone(),mf,
                co>=0?Scalar.Real(w.Data["populationMeta"]["pw"][co]):0,quota,jobless,capped,
                Entries(ties),Entries(noted),Limit,(i,value)=>ties[i]=value,Transfer,Report);
        }
    }
}
```