# NativeMovementsCharter.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeMovementsCharter.cs`
- JavaScript reference: `core/politics/movements.js`
- Model: claude-opus-5-5 (high effort); 18951 tokens in, 14014 out, about $0.36
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **EndRevolution: compute the removal factor once per profession** (hot-path restructuring / hoisting).
   - `Share(losers)` and `Share(winners)` depend only on `n` and `i`, not on the state `s`.
   - The original re-ran `2×|groups|` `At` lookups for every owned state and profession. Now each factor `Math.Min(1,.5+.25*Share(losers)+.5*Share(winners))` is computed once per profession, during the first owned state, in the original call order. Later states reuse it.
   - Also hoisted out of the loop: `Scalar.Integer(w.State["dims"]["nStates"])` (it was re-parsed on every loop test), `w.State["states"]["nation"]`, `p["lean"]`, `p["headsPrev"]`, the `p["revAcc"]` check and its `Column` fetch.
   - Estimated about 5–20× on this loop (unmeasured; scales with owned states × group count).
2. **MovementStep: stop recomputing `Stance(current)` and stop rebuilding JObjects** (hot-path restructuring / allocations).
   - The original ran `Stance(current)` on every step. Each call does a JSON walk, a `Scalar.Text`, a `Substring` and two keyed lookups.
   - It also re-parsed `best?["gain"]` on every comparison and allocated a new `JObject` for every improvement.
   - Now `Stance(current)` is computed once per law group, in the same position as the first original call, and reused when `step==current`. The best result is tracked in ints, and a single `JObject` with identical content is built at the end.
   - `laws.rows` and `stances[group]` are cached lazily, in original evaluation order. `Substring` is still skipped when the group token is null, as `?.` did before.
   - Estimated about 2× (unmeasured).
3. **Favourites: cache clout values and skip the duplicate score** (hoisting / caching / allocations).
   - `At(w,p["clout"],n*8+g)` is invariant. It is now read once, interleaved with `Stance` exactly as on the first original call, then cached.
   - `Score(best)` was computed twice (as `initial`, and again in the loop at `step==Law`). The loop now reuses `initial`.
   - `rows[step]` is read once per score. The closure is replaced by a static helper.
   - Estimated 1.3–2× (unmeasured; bounded by `NativePolitics.Stance` cost).

## Risks

- **`At` return type:** changes 1 and 3 store `At` results in `double`. This is exact if `At` returns `double`, which the original `/100` arithmetic in `Share` implies. If `At` returned another numeric type, the cached factor or product could differ.
- **Purity assumption:** all changes assume `At`, `NativePolitics.Stance`, `Scalar.*` and the JSON reads are pure. The original code also depends on that, since it recomputes them freely.
- **Column storage:** `w.Column<double>` must return the backing storage, as the original already relies on for `rad`.
- **Evaluation order:** the order of the first evaluation of each lookup, and therefore which exception is thrown on malformed data, is preserved.

```csharp
using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeMovements
    {
        // Score of one law step for Favourites. The first call reads clout interleaved with Stance exactly like the
        // original; later calls reuse the cached clout values (they do not change during the call).
        static double FavouriteScore(NativeWorld w,int n,int[] groups,int[] rows,int step,JToken p,ref double[] clout)
        {
            double score=0;
            if(clout==null)
            {
                var c=new double[groups.Length];
                for(int k=0;k<groups.Length;k++)
                {
                    int g=groups[k];
                    c[k]=At(w,p["clout"],n*8+g);
                    score+=c[k]*NativePolitics.Stance(w,n,g,rows[step]);
                }
                clout=c;
                return score;
            }
            int len=groups.Length;
            if(len==0) return score;
            int row=rows[step];
            for(int k=0;k<len;k++) score+=clout[k]*NativePolitics.Stance(w,n,groups[k],row);
            return score;
        }

        public static JArray Favourites(NativeWorld w,int n,int[] groups)
        {
            var result=new JArray();
            var p=w.State["politics"];
            double[] clout=null;
            for(int lg=0;lg<LawGroups.Length;lg++)
            {
                int[] rows=NativePolitics.Ordered(w,lg);
                int current=Law(w,n,lg);
                int best=current;
                double initial=FavouriteScore(w,n,groups,rows,current,p,ref clout),high=initial;
                for(int step=0;step<rows.Length;step++)
                {
                    double value=step==current?initial:FavouriteScore(w,n,groups,rows,step,p,ref clout);
                    if(value>high+1e-12 && NativePolitics.LawOpen(w,n,lg,step))
                    {
                        high=value;
                        best=step;
                    }
                }
                result.Add(new JObject {["lg"]=lg,["fav"]=best,["gain"]=high-initial});
            }
            return result;
        }

        // Stance of a movement type on a law step; lookups are cached lazily in the original evaluation order.
        static int MovementStance(NativeWorld w,JToken stances,int[] rows,int step,string grp,ref JToken lawRows,ref JToken grpTok,ref bool grpDone)
        {
            if(lawRows==null) lawRows=w.Data["laws"]["rows"];
            string id=Scalar.Text(lawRows[rows[step]]["id"]);
            if(!grpDone)
            {
                grpTok=stances?[grp];
                grpDone=true;
            }
            JToken v=grpTok==null?null:grpTok[id.Substring(grp.Length+1)];
            return Scalar.OptionalInteger(v)??0;
        }

        public static JObject MovementStep(NativeWorld w,int n,JObject mv)
        {
            bool found=false;
            int bestLg=0,bestStep=0,bestGain=0;
            var stances=w.Data["movements"]["rows"][Scalar.Integer(mv["type"])]["stances"];
            JToken lawRows=null;
            for(int lg=0;lg<LawGroups.Length;lg++)
            {
                int[] rows=NativePolitics.Ordered(w,lg);
                int current=Law(w,n,lg);
                if(rows.Length==0) continue;
                string grp=LawGroups[lg];
                JToken grpTok=null;
                bool grpDone=false;
                int curStance=0;
                for(int step=0;step<rows.Length;step++)
                {
                    int st;
                    if(step>0 && step==current) st=curStance;
                    else st=MovementStance(w,stances,rows,step,grp,ref lawRows,ref grpTok,ref grpDone);
                    if(step==0) curStance=current==0?st:MovementStance(w,stances,rows,current,grp,ref lawRows,ref grpTok,ref grpDone);
                    int gain=st-curStance;
                    if(gain>bestGain && NativePolitics.LawOpen(w,n,lg,step))
                    {
                        found=true;
                        bestLg=lg;
                        bestStep=step;
                        bestGain=gain;
                    }
                }
            }
            return found?new JObject {["lg"]=bestLg,["step"]=bestStep,["gain"]=bestGain}:null;
        }

        static double RevolutionShare(NativeWorld w,JToken lean,int[] groups,int n,int np,int i)
        {
            double v=0;
            int baseIdx=(n*np+i)*8;
            for(int k=0;k<groups.Length;k++) v+=At(w,lean,baseIdx+groups[k])/100;
            return Math.Max(0,Math.Min(1,v));
        }

        public static void EndRevolution(NativeWorld w,JArray reasons,int n,int[] rebels,string winner,int? movementId,int[] charter)
        {
            var p=w.State["politics"];
            var m=Ensure(w);
            int week=Scalar.Integer(w.State["week"]),np=w.Data["professions"]["rows"].Count();
            var loyal=Enumerable.Range(0,8).Except(rebels).ToArray();
            int[] losers=Array.Empty<int>();
            if(winner=="rulers") losers=rebels;
            else if(charter!=null)
            {
                int row=NativePolitics.LawRow(w,charter[0],Law(w,n,charter[0]));
                losers=loyal.Where(g=>Relevant(w,n,g) && NativePolitics.Stance(w,n,g,row)>0).ToArray();
            }
            var winners=winner=="rebels"?rebels:loyal;
            var rad=w.Column<double>(p["rad"]);
            int nStates=Scalar.Integer(w.State["dims"]["nStates"]);
            if(nStates>0)
            {
                JToken nationTok=w.State["states"]["nation"];
                JToken leanTok=p["lean"],headsTok=p["headsPrev"];
                bool hasRevAcc=p["revAcc"]!=null;
                double[] revAcc=null;
                double[] factor=null;
                bool factorsReady=false;
                for(int s=0;s<nStates;s++)
                {
                    if(At(w,nationTok,s)!=n) continue;
                    if(factor==null) factor=new double[np];
                    int baseG=s*np;
                    for(int i=0;i<np;i++)
                    {
                        if(!factorsReady)
                            factor[i]=Math.Min(1,.5+.25*RevolutionShare(w,leanTok,losers,n,np,i)+.5*RevolutionShare(w,leanTok,winners,n,np,i));
                        int g=baseG+i;
                        double removed=rad[g]*factor[i];
                        if(hasRevAcc)
                        {
                            if(revAcc==null) revAcc=w.Column<double>(p["revAcc"]);
                            revAcc[s]+=removed*At(w,headsTok,g);
                        }
                        rad[g]-=removed;
                    }
                    factorsReady=true;
                }
            }
            var because=new JArray(Line(winner,1));
            foreach(int g in losers)
            {
                ((JArray)p["orgMult"]).Add(new JObject {["nation"]=n,["group"]=g,["mult"]=-1,["until"]=week+1040,["code"]="civil_war_loser"});
                because.Add(new JObject {["factor"]="loser",["value"]=Groups[g]});
            }
            var mv=m["list"].FirstOrDefault(x=>Scalar.Integer(x["id"])==movementId);
            if(mv!=null)
            {
                mv.Remove();
                ((JArray)m["failed"]).Add(new JObject {["nation"]=n,["type"]=mv["type"],["until"]=week+(winner=="rulers"?1040:52)});
            }
            m["rev"][n]=null;
            w.Column<sbyte>(p["rev"])[n]=0;
            ReasonRev(w,reasons,n,"ended",losers.Length,because);
        }
    }
}
```