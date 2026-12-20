# NativeDiplomacyRanks.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeDiplomacyRanks.cs`
- JavaScript reference: `core/politics/rank.js`
- Model: claude-opus-5-5 (high effort); 5524 tokens in, 6693 out, about $0.16
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Hot-path restructuring / loop fusion (UpdateRanks).** The original did a lot of repeated work per nation. `Field()` evaluated `Organized` and `GdpGold` for every nation. The rank loop then evaluated `Organized` again. It also called `GdpGold` once more through `Earned(i,field)` and a third time through `Earned(i,field,.9)` on the hold path. Now one pass computes the organised flags and prestige values into arrays and the rank loop only reads them. Expected speedup is about 2–3× for `UpdateRanks` (unmeasured). The cost is dominated by the `JToken`-based `Organized` lookups and the `fxRate` work inside `GdpGold`, which now run once per nation.

2. **Data layout / hoisting (Organized in the precompute pass).** `tables["nations"]` is resolved once per pass instead of once per nation. The original evaluation order is kept: the `playable` flag is checked first, then `Id`. The lookup happens only when N > 0, so the original's "never touched when N == 0" behaviour is unchanged. Expected speedup is about 1.1–1.3× on the precompute pass (unmeasured).

3. **Hot-path restructuring (RankOf).** The field average and top are computed in one pass that also captures the target nation's prestige. This drops the extra `GdpGold(n)` call that `Earned` used to make. Expected speedup is about 1.05× per call, or a small constant gain (unmeasured).

4. **Allocations (rank column init and Earned).** `Enumerable.Repeat(-1,n).ToArray()` is replaced by a plain array fill loop, which removes the LINQ iterator. `Earned` logic now goes through a static non-capturing helper that takes the prestige directly. These are micro gains, mostly allocation and GC (unmeasured).

All floating-point expressions keep their exact form and order:
- prestige is `3*g/1e6`;
- the sum is accumulated in index order;
- the top uses `Math.Max`, so NaN behaviour is unchanged;
- the bar tests are `p >= k*avg*F.avg` and `p >= k*top*F.top`.

`Field()`, `Earned()` and `Organized()` stay in the file unchanged, because other partial files may call them.

## Risks

- **No change to results is intended.** This assumes `GdpGold` and `Id` are pure reads, which matches the JS reference. They are now called fewer times per update.
- **The hold check is still `Earned(p, .9) >= rank`.** It is not rewritten as the JS form `meets(rankRow(cur), .9)`. The two agree for all valid rank values, because the bars are monotonic. For invalid stored values the JS would throw, so the existing C# behaviour is kept.
- **Not done: caching organised flags or field statistics across calls.** This would turn `investHosts`-style loops of `RankOf` from O(N²) into O(N). It needs an invalidation hook from code that mutates `tables` or `world` (output, fx), and that lives in other files.

```csharp
using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeDiplomacy
    {
        bool Organized(int n)=>n>=0 && n<N && Scalar.OptionalFlag(tables["nations"][n]["playable"])!=false && Id(n)!="unclaimed";
        (double avg,double top) Field()
        {
            double sum=0,top=0;
            int count=0;
            for(int n=0;n<N;n++) if(Organized(n))
            {
                double p=3*GdpGold(w,n)/1e6;
                sum+=p;top=Math.Max(top,p);count++;
            }
            return (count>0?sum/count:0,top);
        }
        int Earned(int n,(double avg,double top) field,double k=1)
        {
            double p=3*GdpGold(w,n)/1e6;
            return EarnedP(p,field.avg,field.top,k);
        }

        // Same arithmetic as Earned's Meets: p >= k*avg*F.avg || p >= k*top*F.top, highest rank first.
        static int EarnedP(double p,double fa,double ft,double k)
        {
            if(fa>0 && p>=k*5*fa || ft>0 && p>=k*.75*ft) return 7;
            if(fa>0 && p>=k*2.5*fa || ft>0 && p>=k*.5*ft) return 6;
            if(fa>0 && p>=k*.6*fa || ft>0 && p>=k*.15*ft) return 4;
            return 2;
        }

        // One pass: organised flags and prestige per nation, plus the field average/top (same order of evaluation and summation as Field()).
        (double avg,double top) RankField(int nN,bool[] org,double[] pr)
        {
            double sum=0,top=0;
            int count=0;
            if(nN>0)
            {
                var rows=tables["nations"];
                for(int n=0;n<nN;n++)
                {
                    bool o=Scalar.OptionalFlag(rows[n]["playable"])!=false && Id(n)!="unclaimed";
                    org[n]=o;
                    if(o)
                    {
                        double p=3*GdpGold(w,n)/1e6;
                        pr[n]=p;
                        sum+=p;top=Math.Max(top,p);count++;
                    }
                }
            }
            return (count>0?sum/count:0,top);
        }

        // Field() that also captures the prestige of nation t (t is organised).
        (double avg,double top) FieldWith(int t,out double pt)
        {
            double sum=0,top=0;
            int count=0;
            pt=0;
            int nN=N;
            if(nN>0)
            {
                var rows=tables["nations"];
                for(int n=0;n<nN;n++)
                {
                    if(Scalar.OptionalFlag(rows[n]["playable"])!=false && Id(n)!="unclaimed")
                    {
                        double p=3*GdpGold(w,n)/1e6;
                        if(n==t) pt=p;
                        sum+=p;top=Math.Max(top,p);count++;
                    }
                }
            }
            return (count>0?sum/count:0,top);
        }

        public static int RankOf(NativeWorld w,int n)
        {
            var ctx=new NativeDiplomacy(w);
            if(!ctx.Organized(n)) return 0;
            int rank=(int)ctx.Read(ctx.d?["rank"],n);
            if(rank>0) return rank;
            var field=ctx.FieldWith(n,out double p);
            return EarnedP(p,field.avg,field.top,1);
        }
        public static void UpdateRanks(NativeWorld w)
        {
            if(!(w.State["diplo"] is JObject d)) return;
            var ctx=new NativeDiplomacy(w);
            int n=ctx.N;
            if(!(d["rank"] is JObject r) || w.Column(r).Length!=n)
            {
                d["rank"]=w.AddColumn(new sbyte[n]);
                var lowInit=new int[n];
                for(int i=0;i<n;i++) lowInit[i]=-1;
                d["rankLow"]=w.AddColumn(lowInit);
            }
            var ranks=w.Column<sbyte>(d["rank"]);
            var low=w.Column<int>(d["rankLow"]);
            var org=new bool[n];
            var pr=new double[n];
            var field=ctx.RankField(n,org,pr);
            double fa=field.avg,ft=field.top;
            int week=ctx.week;
            for(int i=0;i<n;i++)
            {
                if(!org[i]){ranks[i]=0;low[i]=-1;continue;}
                double p=pr[i];
                int e=EarnedP(p,fa,ft,1);
                int cur=ranks[i];
                if(e>=cur){ranks[i]=(sbyte)e;low[i]=-1;continue;}
                if(EarnedP(p,fa,ft,.9)>=cur){low[i]=-1;continue;}
                if(low[i]<0) low[i]=week;
                if(week-low[i]>=26){ranks[i]=(sbyte)e;low[i]=-1;}
            }
        }
    }
}
```