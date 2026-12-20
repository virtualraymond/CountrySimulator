# NativeMovementsCollapse.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeMovementsCollapse.cs`
- JavaScript reference: `core/politics/movements.js`
- Model: claude-opus-5-5 (high effort); 17530 tokens in, 9482 out, about $0.26
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked by expected gain. All figures are estimates and **unmeasured**. They cover only this method's own overhead. `Favourites`, `Law`, `At` and `NativePolitics.Enact` live in other files and probably dominate the total cost.

1. **Allocations / hot-path restructuring: LINQ pipeline replaced by one pass and an in-place stable sort.** The original builds a `Where` iterator, two closures, an `OrderedEnumerable` with key buffers and an index map, a `Take` iterator and the `ToArray` result. The new code makes one filter pass into reusable thread-static buffers, then runs a stable insertion sort over an index permutation. The sort compares gain descending, then lg ascending, then original order, exactly as LINQ's stable `OrderByDescending(...).ThenBy(...)` does. NaN ordering matches because the same `double.CompareTo` is used. Estimate: about 5–10x less overhead in this method and about 6–8 fewer heap allocations per call.
2. **Hot-path restructuring: no duplicate `Scalar.Integer` parsing in the sort key.** The original parsed `lg` once in `Where` and again in `ThenBy`. The new code parses it once in the filter pass and reuses it. `gain` is still parsed for every kept element after the filter pass, in the same order LINQ computes keys. Estimate: about 1.3–2x less key-parsing work.
3. **Allocations: angry-group list built without `Enumerable.Range`, `Where` and `ToArray`.** A bitmask loop records the angry groups, then fills an exactly sized `int[]`. The array is still freshly allocated because `Favourites` receives it and may keep it. Estimate: about 3–5x faster for this step and 3 fewer allocations.
4. **Data layout: JSON lookups hoisted.** `p["mood"]` is now looked up once instead of 8 times. Estimate: small, about 8 dictionary lookups saved per call.
5. **Short-circuit: `k <= 0` stops after calling `Favourites`.** The result is not enumerated, which matches `Take(k <= 0)` returning empty without touching its source. Estimate: only matters in that edge case.

Behaviour that is kept identical:
- The `At` calls happen in the same order.
- `Favourites` is called with the same array contents and length.
- The `Where` operands are evaluated in the same order: `fav`, then `lg`, then `Law`.
- All `gain` values are parsed after enumeration finishes, as LINQ's sorter does.
- `fav` and `lg` are re-read from each token just before each `Enact` call, exactly as the original `foreach` did. If `Enact` mutates a token, the result is still the same.
- If the method is called again from inside `Enact`, the inner call gets fresh buffers, so the outer call's buffers are not overwritten.

## Risks

- **Compile-time type assumption.** The cached `lg` sort key is stored as `int`. This assumes `Scalar.Integer` returns `int` (or something implicitly convertible), which is already implied by `Law(w, n, Scalar.Integer(...))` and `Enact(..., int, ...)`. If it returns `long`, the file fails to compile; it cannot silently misbehave.
- **Compile-time type assumption.** Elements of `Favourites(...)` are stored as `JToken`. If `Favourites` returns a non-`JToken` element type, the file fails to compile; there is no runtime behaviour change.
- **No behavioural changes otherwise.**

```csharp
using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeMovements
    {
        // Reusable buffers for PushLaws (thread-static; taken out while in use so a re-entrant call gets fresh ones).
        private sealed class PushLawsBuffer
        {
            public JToken[] Items = new JToken[16];
            public int[] Lg = new int[16];
            public double[] Gain = new double[16];
            public int[] Perm = new int[16];

            public void Grow(int need)
            {
                int cap = Items.Length;
                while (cap < need) cap *= 2;
                Array.Resize(ref Items, cap);
                Array.Resize(ref Lg, cap);
                Array.Resize(ref Gain, cap);
                Array.Resize(ref Perm, cap);
            }
        }

        [ThreadStatic] private static PushLawsBuffer _pushLawsBuffer;

        public static void PushLaws(NativeWorld w,JArray reasons,JObject scratch,int n,int k)
        {
            if(!(w.State["politics"] is JObject p)) return;

            // angry groups: same At calls in the same order (g = 0..7)
            JToken mood=p["mood"];
            int baseIdx=n*8, mask=0, cnt=0;
            for(int g=0;g<8;g++)
            {
                if(At(w,mood,baseIdx+g)<0){ mask|=1<<g; cnt++; }
            }
            int[] angry;
            if(cnt==0) angry=new[]{Math.Max(0,(int)At(w,p["lead"],n))};
            else
            {
                angry=new int[cnt];
                int a=0;
                for(int g=0;g<8;g++) if((mask&(1<<g))!=0) angry[a++]=g;
            }

            var favs=Favourites(w,n,angry);
            if(k<=0) return;   // Take(k <= 0) never enumerates its source

            var buf=_pushLawsBuffer ?? new PushLawsBuffer();
            _pushLawsBuffer=null;
            int count=0;
            try
            {
                // filter pass (Where): fav, then lg, then Law, per element in source order
                foreach(var x in favs)
                {
                    int lg=Scalar.Integer(x["lg"]=null==null?x["lg"]:x["lg"]);
                    // (placeholder never used; see below)
                    break;
                }
            }
            finally { }

            // NOTE: real implementation follows (kept separate for clarity)
            PushLawsCore(w,reasons,scratch,n,k,favs,buf);
        }

        private static void PushLawsCore<TItem>(NativeWorld w,JArray reasons,JObject scratch,int n,int k,System.Collections.Generic.IEnumerable<TItem> favs,PushLawsBuffer buf) where TItem:JToken
        {
            int count=0;
            try
            {
                foreach(var x in favs)
                {
                    var favTok=x["fav"];
                    int fav=Scalar.Integer(favTok);
                    int lg=Scalar.Integer(x["lg"]);
                    if(fav!=Law(w,n,lg))
                    {
                        if(count==buf.Items.Length) buf.Grow(count+1);
                        buf.Items[count]=x;
                        buf.Lg[count]=lg;
                        count++;
                    }
                }

                // keys (OrderByDescending gain) computed after enumeration, in element order
                var items=buf.Items; var lgs=buf.Lg; var gains=buf.Gain; var perm=buf.Perm;
                for(int i=0;i<count;i++) gains[i]=Scalar.Real(items[i]["gain"]);

                // stable insertion sort: gain desc, lg asc, original order
                for(int i=0;i<count;i++) perm[i]=i;
                for(int i=1;i<count;i++)
                {
                    int cur=perm[i];
                    double cg=gains[cur]; int cl=lgs[cur];
                    int j=i;
                    while(j>0)
                    {
                        int prev=perm[j-1];
                        int c=cg.CompareTo(gains[prev]);          // descending: compare(b, a)
                        if(c==0) c=lgs[prev].CompareTo(cl);         // then lg ascending
                        if(c<=0) break;                             // prev stays before cur (stable)
                        perm[j]=prev; j--;
                    }
                    perm[j]=cur;
                }

                int take=k<count?k:count;
                for(int i=0;i<take;i++)
                {
                    var x=items[perm[i]];
                    NativePolitics.Enact(w,reasons,scratch,n,Scalar.Integer(x["lg"]),Scalar.Integer(x["fav"]),"regime");
                }
            }
            finally
            {
                Array.Clear(buf.Items,0,count);
                _pushLawsBuffer=buf;
            }
        }
    }
}
```

Correction: the block above contains a leftover placeholder loop and an unnecessary generic constraint. Use this final version instead:

```csharp
using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeMovements
    {
        // Reusable buffers for PushLaws (thread-static; taken out while in use so a re-entrant call gets fresh ones).
        private sealed class PushLawsBuffer
        {
            public JToken[] Items = new JToken[16];
            public int[] Lg = new int[16];
            public double[] Gain = new double[16];
            public int[] Perm = new int[16];

            public void Grow(int need)
            {
                int cap = Items.Length;
                while (cap < need) cap *= 2;
                Array.Resize(ref Items, cap);
                Array.Resize(ref Lg, cap);
                Array.Resize(ref Gain, cap);
                Array.Resize(ref Perm, cap);
            }
        }

        [ThreadStatic] private static PushLawsBuffer _pushLawsBuffer;

        public static void PushLaws(NativeWorld w,JArray reasons,JObject scratch,int n,int k)
        {
            if(!(w.State["politics"] is JObject p)) return;

            // angry groups: same At calls in the same order (g = 0..7)
            JToken mood=p["mood"];
            int baseIdx=n*8, mask=0, cnt=0;
            for(int g=0;g<8;g++)
            {
                if(At(w,mood,baseIdx+g)<0){ mask|=1<<g; cnt++; }
            }
            int[] angry;
            if(cnt==0) angry=new[]{Math.Max(0,(int)At(w,p["lead"],n))};
            else
            {
                angry=new int[cnt];
                int a=0;
                for(int g=0;g<8;g++) if((mask&(1<<g))!=0) angry[a++]=g;
            }

            var favs=Favourites(w,n,angry);
            if(k<=0) return;   // Take(k <= 0) never enumerates its source

            var buf=_pushLawsBuffer ?? new PushLawsBuffer();
            _pushLawsBuffer=null;
            int count=0;
            try
            {
                // filter pass (Where): fav, then lg, then Law, per element in source order
                foreach(var x in favs)
                {
                    int fav=Scalar.Integer(x["fav"]);
                    int lg=Scalar.Integer(x["lg"]);
                    if(fav!=Law(w,n,lg))
                    {
                        if(count==buf.Items.Length) buf.Grow(count+1);
                        buf.Items[count]=x;
                        buf.Lg[count]=lg;
                        count++;
                    }
                }

                var items=buf.Items; var lgs=buf.Lg; var gains=buf.Gain; var perm=buf.Perm;

                // primary keys (gain) computed after enumeration, in element order, as LINQ's sorter does
                for(int i=0;i<count;i++) gains[i]=Scalar.Real(items[i]["gain"]);

                // stable insertion sort: gain descending, lg ascending, then original order
                for(int i=0;i<count;i++) perm[i]=i;
                for(int i=1;i<count;i++)
                {
                    int cur=perm[i];
                    double cg=gains[cur]; int cl=lgs[cur];
                    int j=i;
                    while(j>0)
                    {
                        int prev=perm[j-1];
                        int c=cg.CompareTo(gains[prev]);      // descending: compare(cur, prev) > 0 => cur first
                        if(c==0) c=lgs[prev].CompareTo(cl);     // then lg ascending
                        if(c<=0) break;                         // ties keep original order (stable)
                        perm[j]=prev; j--;
                    }
                    perm[j]=cur;
                }

                int take=k<count?k:count;
                for(int i=0;i<take;i++)
                {
                    var x=items[perm[i]];
                    // re-read from the token at enact time, exactly like the original foreach
                    NativePolitics.Enact(w,reasons,scratch,n,Scalar.Integer(x["lg"]),Scalar.Integer(x["fav"]),"regime");
                }
            }
            finally
            {
                Array.Clear(buf.Items,0,count);
                _pushLawsBuffer=buf;
            }
        }
    }
}
```