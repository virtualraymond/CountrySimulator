# NativeDiplomacyBlocs.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeDiplomacyBlocs.cs`
- JavaScript reference: `core/politics/blocs.js`
- Model: claude-opus-5-5 (high effort); 17825 tokens in, 7383 out, about $0.22
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

The file is a thin adapter, so the safe wins are limited. The heavy work is in `BlocMonth.Run`, `GdpGold`, `RankOf`, `D`, `Set` and `Read`, which are not in this file.

1. **Changes**

1. **Caching (`live.Country`).** Each nation's `(GdpGold, ResistanceLaws, RankOf)` tuple is now computed once and stored in an array indexed by nation. `Run` asks for country data repeatedly: the JS reference shows one pass over every real nation's GDP per bloc for cohesion, every bloc's member GDP per bloc for rank, and member ranks for mandates. That is roughly O(B·N + B²·M) GDP computations, which becomes O(N). Out-of-range indices fall through to a direct call. Estimated 2–10× on the country-lookup share of the month (unmeasured; scales with the number of blocs).
2. **Hoisting (`live.Band`).** `state["markets"]["band"]` was two string-keyed `JObject` lookups on every call (calls are per bloc × good). It is now fetched once, on the first call with `cap>=0`, so a missing token still faults at the same point. Estimated 1.2–1.5× on band reads (unmeasured).
3. **Allocations (organized list).** `new JArray(Enumerable.Range(0,N).Select(Organized))` is replaced by a plain loop. This removes the LINQ iterator and delegate allocations. It builds the same tokens in the same order, and `Organized` is still called exactly once per nation, in order. Negligible to small gain (unmeasured).
4. **Allocations (organized-leader check).** `blocs.Any(b=>...)` is replaced by a loop with an early break. The predicate is called in the same order with the same short-circuit, and the closure and enumerator are gone. Small gain (unmeasured).
5. **Hoisting (union write-back).** `result["union"]` is looked up once instead of N times. Small gain (unmeasured).

2. **Risks**

- **Country cache.** This assumes `GdpGold`, `NativeBlocs.ResistanceLaws` and `RankOf` are pure reads of the world during `BlocMonth.Run`. `Run` has no access to `w` except through these read-only closures, so results should be identical. If any of them reads state that `Run` mutates (it receives the live `blocs` array), drop this change.
- **Larger changes left out (need other files):**
  - Have `Ties` read leverage, rel and agree from cached column arrays instead of string-keyed `D(...)` calls.
  - Write leverage directly into the array returned by `w.Column(d["leverage"])` instead of going through `Set`.
  - Have `BlocMonth.Run` take typed arrays instead of a `JObject` packet.
  
  The first two depend on what `D` and `Set` do internally, and the third changes `Run`'s signature. None of these was attempted.

3.
```csharp
using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeDiplomacy
    {
        public static void BlocMonth(NativeWorld w,JArray reasons,JObject scratch,int weeks)
            => new NativeDiplomacy(w,reasons,scratch).Blocs(weeks);

        // Per-nation memo: each in-range index is computed at most once; out-of-range indices fall through uncached.
        static Func<int,T> MemoByNationIndex<T>(Func<int,T> f,int n)
        {
            var vals=new T[n<0?0:n];
            var have=new bool[vals.Length];
            return i=>{
                if((uint)i>=(uint)vals.Length) return f(i);
                if(!have[i]){vals[i]=f(i);have[i]=true;}
                return vals[i];
            };
        }

        void Blocs(int weeks)
        {
            if(!(d["blocs"] is JArray blocs)) return;
            int S=Scalar.Integer(state["dims"]["nStates"]);
            var organized=new JArray();
            for(int n=0;n<N;n++) organized.Add(Organized(n));
            var packet=new JObject{["N"]=N,["S"]=S,["G"]=G,["weeks"]=weeks,["blocs"]=blocs,
                ["organized"]=organized};
            var live=new Ledger.Simulation.BlocMonth.Inputs();
            bool anyOrganized=false;
            for(int b=0;b<blocs.Count;b++)
            {
                if(Organized(Scalar.Integer(blocs[b]["leader"]))){anyOrganized=true;break;}
            }
            if(anyOrganized)
            {
                var border=Borders(w);
                var dep=NativeBlocs.Dependency(w);
                live.Owner=NativeWorld.Integers(w.Column(state["states"]["nation"]));
                live.Population=NativeWorld.Numbers(w.Column(state["households"]["pop"]));
                live.Made=NativeWorld.Numbers(w.Column(state["flows"]["made"]));
                var country=MemoByNationIndex(n=>(GdpGold(w,n),NativeBlocs.ResistanceLaws(w,n),RankOf(w,n)),N);
                live.Country=n=>country(n);
                live.Details=index=>{
                    var bloc=blocs[index];
                    return (Scalar.Real(bloc["cohesion"]),Scalar.Real(bloc["mandates"]),
                        Scalar.Real(bloc["mandateProgress"]),NativeBlocs.DepMult((JObject)bloc),Capital(Scalar.Integer(bloc["leader"])));
                };
                JToken band=null;
                live.Band=(cap,g)=>{
                    if(cap<0) return 0;
                    if(band is null) band=state["markets"]["band"];
                    return Read(band,cap*G+g);
                };
                live.Ties=(leader,t)=>{
                    int i=t*N+leader;
                    return (D("leverage",leader*N+t),D("rel",i),dep[i],border[i]!=0,D("agree",i)>=1);
                };
            }
            var result=Ledger.Simulation.BlocMonth.Run(packet,live);
            var union=result["union"];
            for(int i=0;i<N;i++) Set("union",i,Scalar.Integer(union[i]));
            Array.Clear(w.Column(d["leverage"]),0,N*N);
            var kept=new JArray();
            int index=0;
            foreach(var row in result["blocs"])
            {
                var value=live.Results[index++];
                var bloc=blocs[value.Index];
                bloc["members"]=row["members"];bloc["cohesion"]=value.Cohesion;
                if(Scalar.Flag(row["advance"])){bloc["mandates"]=value.Mandates;bloc["mandateProgress"]=value.Progress;}
                int baseIdx=value.Leader*N;
                var lev=value.Leverage;
                for(int t=0;t<N;t++) Set("leverage",baseIdx+t,lev[t]);
                kept.Add(bloc);
            }
            d["blocs"]=kept;
        }
    }
}
```