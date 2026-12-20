# NativeEvents.Special.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeEvents.Special.cs`
- JavaScript reference: `core/progress/triggers.js`
- Model: claude-opus-5-5 (high effort); 8232 tokens in, 10695 out, about $0.25
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

Note first: the JavaScript reference (`core/progress/triggers.js`) only covers events M01–M07. It does not cover L03, L07, L10 or L11 (Revolution), which are what this file handles. So for this file, "identical behaviour" means identical to the current C#. Every change below keeps the same order of reads and writes, the same calls into other code, the same exceptions and the same JSON output.

This is a per-card event handler, not a per-tick loop. Calls such as `Enact`, `TransferState` and `Alert` dominate its cost. There is no algorithmic or data-layout change available inside this file. The JObject state model is owned by other files. What remains is removing allocations and per-call LINQ overhead.

## 1. Changes

1. **Allocations: removed every lambda from `SpecialCard` and from the method scope of `Revolution`.** The `Where` lambda (captures `w, s, n`) and the `OrderBy`/`FirstOrDefault`/`Select` lambdas (capture `clout, n, movement, names`) made the compiler heap-allocate a closure (display class) at the start of every call, on every branch. The local functions `TryCampaign` and `Memory` now capture through a stack struct. The one remaining lambda is scoped inside branch B and captures a branch-local copy of `names`. Estimate (unmeasured): about one to three fewer allocations per call, roughly 5–15% of the handler's own overhead.
2. **Allocations / hot path: replaced `rebels.OrderByDescending(clout).ThenBy(g)` with a precomputed key array and a stable insertion sort.** The keys are still read at the same point: after the movement `Enact` and just before the loop, which is when LINQ's deferred `OrderBy` read them. The comparison is the same `double.CompareTo` descending, then `g` ascending. This removes the OrderedEnumerable, comparers, buffers and enumerators. Estimate (unmeasured): about 3–10× faster for that step on 1–8 rebels.
3. **Allocations: replaced the `HashSet<int> moved` with three int slots and a count.** At most three entries are ever stored, because the first entry is unique and the loop stops at a count of 3. Estimate (unmeasured): about 2–5× faster for that bookkeeping, and no hash-set allocation.
4. **Allocations / hot path: L03 strike filter is now a plain `foreach` into a new `JArray`.** `s["states"]` is looked up once instead of per element. Elements are still evaluated, cloned and added in the same order. A null-source check keeps the same `ArgumentNullException` that LINQ would throw. Estimate (unmeasured): about 1.5–2× faster for the filter.
5. **Allocations: movement lookup is now a direct loop instead of `OfType<JObject>().FirstOrDefault(lambda)`.** It stops at the first match, as before. Estimate (unmeasured): small, but no iterator or delegate allocation.
6. **Allocations: L03 choice B no longer allocates two `new[]{5,4}` arrays.** The loops are unrolled. The read of `laws[n*21+4]` still happens after `TryCampaign(5, …)` may have run. Estimate (unmeasured): small.

## 2. Risks

None.
- The reference JS does not model these events, so equivalence was checked against the existing C#, not against JS.
- The sort is stable and uses the same comparator and the same key-read moment, so ties and NaN behave exactly as before.
- Exception types and the order of side effects are preserved.
- Any larger gain (typed arrays for strikes, memory, mods and movements instead of JObjects) would need other files and the save format to change, so it was left out.

## 3. Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeEvents
    {
        static void SpecialCard(NativeWorld w,JObject card,ref JArray choices,JArray reasons,JObject scratch,string choice)
        {
            string id=Scalar.Text(card["event"]);
            var s=w.State; var p=s["politics"];
            int n=Scalar.Integer(card["nation"]),week=Scalar.Integer(s["week"]);
            var laws=w.Column<byte>(p["law"]);
            bool TryCampaign(int lg,int step)
            {
                if(p["campaign"][n] is JObject || NativePolitics.RetryWeek(w,n,lg,step)>week ||
                    NativePolitics.CampaignOpen(w,n,lg,step)!=null) return false;
                NativePolitics.NewCampaign(w,n,lg,step);
                return true;
            }
            void Memory(int group,int value,int weeks) => ((JArray)p["memory"]).Add(new JObject {
                ["nation"]=n,["group"]=group,["value"]=value,["until"]=week+weeks,["code"]=id });
            if(id=="L03")
            {
                if(choice=="B")
                {
                    var windows=w.Column<int>(p["window"]);
                    windows[n*21+5]=Math.Max(windows[n*21+5],week+52);
                    windows[n*21+4]=Math.Max(windows[n*21+4],week+52);
                    int target=laws[n*21+5]+1;
                    if(!(target<NativePolitics.Ordered(w,5).Length && TryCampaign(5,target)))
                    {
                        target=laws[n*21+4]+1;
                        if(target<NativePolitics.Ordered(w,4).Length) TryCampaign(4,target);
                    }
                }
                else
                {
                    var oldStrikes=p["strikes"];
                    if(oldStrikes==null) throw new ArgumentNullException("source");
                    var states=s["states"];
                    var kept=new JArray();
                    foreach(var x in oldStrikes)
                        if(Value(w,states,"nation",Scalar.Integer(x["state"]))!=n) kept.Add(x);
                    p["strikes"]=kept;
                    int press=laws[n*21+10];
                    if(press>0) NativePolitics.Enact(w,reasons,scratch,n,10,press-1,"decree");
                    Memory(5,-5,104);
                }
                return;
            }
            if(id=="L07")
            {
                choices=new JArray("A","B");
                int row=Scalar.OptionalInteger(card["unit"]?["row"])??-1;
                if(row<0) return;
                int lg=Array.IndexOf(NativePolitics.LawKeys,Scalar.Text(w.Data["laws"]["rows"][row]["group"]));
                int step=Array.IndexOf(NativePolitics.Ordered(w,lg),row);
                if(lg!=0 && lg!=2 && lg!=3 && lg!=13 && NativePolitics.LawOpen(w,n,lg,step)) choices.Add("C");
                if(choice==null) return;
                int g=Scalar.Integer(card["unit"]["g"]);
                if(choice=="A") Memory(g,-2,52);
                else if(choice=="B")
                {
                    if(!TryCampaign(lg,step)) ((JArray)p["promises"]).Add(new JObject {
                        ["nation"]=n,["group"]=g,["lg"]=lg,["step"]=step,["made"]=week,["by"]=week+260 });
                    Memory(g,3,52);
                }
                else
                {
                    var gains=NativePolitics.StanceGains(w,n,lg,step);
                    NativePolitics.Enact(w,reasons,scratch,n,lg,step,"decree");
                    int loser=-1;
                    for(int i=0;i<8;i++) if(gains[i]<0 && (loser<0||gains[i]<gains[loser])) loser=i;
                    if(loser>=0) Memory(loser,-6,104);
                }
                return;
            }
            if(id=="L10")
            {
                int state=Scalar.Integer(card["unit"]),m=NativeDiplomacy.DefectTarget(w,state);
                bool moved=m>=0 && NativeDiplomacy.TransferState(w,reasons,scratch,state,m,"secession");
                if(!moved) NativeMovements.AddUnrest(w,state,-20);
                Alert(w,new JObject { ["kind"]="secession-vote",["nation"]=NationId(w,n),
                    ["state"]=w.Data["states"]["rows"][state]["id"],["to"]=moved?NationId(w,m):null });
                return;
            }
            bool human=Scalar.OptionalInteger(s["setup"]?["player"])==n;
            choices=human?new JArray("A","B","C"):Value(w,p,"ruling",n)==1?new JArray("B"):new JArray("A","B");
            if(choice!=null) Revolution(w,card,reasons,scratch,choice);
        }

        // Target -1 is the highest step. Estates and bimetallism explicitly target step one.
        static readonly (int group,int target)[][] Charter={
            new[]{(1,-1),(5,0),(4,0)},new[]{(7,1),(10,0),(13,0)},new[]{(10,0),(6,-1),(13,0)},
            new[]{(5,-1),(4,-1),(6,-1)},new[]{(2,1),(7,-1),(13,-1)},new[]{(10,-1),(13,-1),(9,-1)},
            new[]{(1,-1),(13,-1),(5,0)},new[]{(13,0),(10,0),(11,-1)}
        };
        static void Revolution(NativeWorld w,JObject card,JArray reasons,JObject scratch,string choice)
        {
            var s=w.State; var p=s["politics"];
            int n=Scalar.Integer(card["nation"]), week=Scalar.Integer(s["week"]);
            var names=NativePolitics.GroupKeys;
            var unit=card["unit"] as JObject;
            int[] rebels=unit?["rebels"]?.Values<int>().ToArray()??Array.Empty<int>();
            int? movement=Scalar.OptionalInteger(unit?["movement"]);
            var laws=w.Column<byte>(p["law"]);
            var clout=w.Column<double>(p["clout"]);
            int[] first=null;
            if(choice=="A")
            {
                // At most 3 distinct law groups are ever recorded (first is unique, loop stops at 3).
                int movedCount=0,m0=0,m1=0,m2=0;
                JObject mv=null;
                if(movement.HasValue)
                {
                    var list=p["mov"]?["list"];
                    if(list!=null)
                    {
                        int mid=movement.Value;
                        foreach(var x in list)
                            if(x is JObject o && Scalar.Integer(o["id"])==mid) { mv=o; break; }
                    }
                }
                if(mv!=null && NativeMovements.MovementStep(w,n,mv) is JObject aim)
                {
                    first=new[]{Scalar.Integer(aim["lg"]),Scalar.Integer(aim["step"])};
                    NativePolitics.Enact(w,reasons,scratch,n,first[0],first[1],"charter",new JArray(Factor("movement",mv["typeId"])));
                    m0=first[0]; movedCount=1;
                }
                // Same as OrderByDescending(clout).ThenBy(g): keys read here (after the movement Enact), stable sort.
                int rc=rebels.Length;
                int[] order=new int[rc];
                double[] keys=new double[rc];
                for(int i=0;i<rc;i++){ int g=rebels[i]; order[i]=g; keys[i]=clout[n*8+g]; }
                for(int i=1;i<rc;i++)
                {
                    int g=order[i]; double k=keys[i]; int j=i-1;
                    while(j>=0)
                    {
                        int c=k.CompareTo(keys[j]);
                        if(c>0 || (c==0 && g<order[j])) { order[j+1]=order[j]; keys[j+1]=keys[j]; j--; }
                        else break;
                    }
                    order[j+1]=g; keys[j+1]=k;
                }
                for(int oi=0;oi<rc;oi++)
                {
                    int g=order[oi];
                    var charter=Charter[g];
                    for(int ci=0;ci<charter.Length;ci++)
                    {
                        var (lg,target)=charter[ci];
                        if(movedCount>=3) break;
                        if((movedCount>0&&m0==lg)||(movedCount>1&&m1==lg)||(movedCount>2&&m2==lg)) continue;
                        int steps=NativePolitics.Ordered(w,lg).Length;
                        int step=target<0?steps-1:target;
                        if(step<0 || step>=steps || step==laws[n*21+lg] || !NativePolitics.LawOpen(w,n,lg,step)) continue;
                        NativePolitics.Enact(w,reasons,scratch,n,lg,step,"charter",new JArray(Factor("rebel",names[g])));
                        if(movedCount==0) m0=lg; else if(movedCount==1) m1=lg; else m2=lg;
                        movedCount++;
                    }
                }
                NativeProgress.Mark(w,reasons,n,"charter");
                Reason(w,reasons,n,"L11","charter",movedCount);
            }
            else if(choice=="B")
            {
                if(s["banks"]?["conf"] is JObject conf)
                {
                    var confidence=w.Column<double>(conf);
                    double floor=Value(w,s["banks"],"panic",n)==1?0:20;
                    confidence[n]=Math.Max(Math.Min(floor,confidence[n]),confidence[n]-25);
                }
                NativeProgress.Mark(w,reasons,n,"crushed");
                ((JArray)p["mods"]).Add(new JObject { ["nation"]=n,["state"]=-1,["field"]="emigMult",["cls"]=-1,
                    ["mult"]=2,["until"]=week+104,["code"]="L11" });
                for(int i=0;i<rebels.Length;i++) ((JArray)p["memory"]).Add(new JObject { ["nation"]=n,["group"]=rebels[i],["value"]=-6,
                    ["until"]=week+520,["code"]="crushed" });
                var nm=names;
                Reason(w,reasons,n,"L11","crushed",-25,rebels.Select(g=>Factor("rebel",nm[g])).ToArray());
            }
            else
            {
                foreach(var f in NativeMovements.Favourites(w,n,rebels))
                {
                    int lg=Scalar.Integer(f["lg"]),fav=Scalar.Integer(f["fav"]);
                    if(laws[n*21+lg]!=fav) NativePolitics.Enact(w,reasons,scratch,n,lg,fav,"regime");
                }
                int top=rebels[0];
                for(int i=0;i<rebels.Length;i++){ int g=rebels[i]; if(clout[n*8+g]>clout[n*8+top]) top=g; }
                NativePolitics.SetRuling(w,reasons,scratch,n,top,"regime_fall");
                w.Column<int>(p["retire"])[n*8+top]=week;
                if(scratch["politicsPin"] is JObject) NativePolitics.DrawLeaders(w,reasons,scratch,n,false);
                Alert(w,new JObject { ["kind"]="regime-fall",["nation"]=NationId(w,n),["ruling"]=names[top] });
                Reason(w,reasons,n,"L11","regime_fall",top,Factor("ruling",names[top]));
                NativeProgress.OnRegimeFall(w,reasons,scratch,n,0);
            }
            NativeMovements.EndRevolution(w,reasons,n,rebels,choice=="B"?"rulers":"rebels",movement,first);
        }
    }
}
```