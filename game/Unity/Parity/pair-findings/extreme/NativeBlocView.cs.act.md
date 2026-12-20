# NativeBlocView.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeBlocView.cs`
- JavaScript reference: `worker/blocview.js`
- Model: claude-opus-5-5 (high effort); 6939 tokens in, 5627 out, about $0.14
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

1. **Changes**

All gains below are unmeasured estimates, ranked largest first. This file builds one view per card and has no loops over nations. The real cost is almost certainly in `Invite`, `Ask`, `Advantage`, `NativeImposition.Chance` and `CanEnact`, which live in other files. So the gains here are only constant factors on this file's own work.

1. **Hot-path restructuring / allocations (law-row lookup in `DemandView`).** The LINQ `First` with a closure is replaced by a linked-sibling walk over the container (`First`/`Next`). This removes the closure, delegate and enumerator allocations. When no row matches it still throws `InvalidOperationException` with the same message. If `rows` is null or not a container, the code falls back to the original LINQ call, so the same exception is thrown. Estimate: about 1.5–2× on this lookup.
2. **Allocations (impose-record search in `DemandView`).** The `FirstOrDefault` with a capturing lambda becomes a plain indexed loop over the `JArray`, with no closure or enumerator. Estimate: about 1.5–2× on this search.
3. **Allocations (`parts` projection in `CardView`).** `parts.Properties().Select(...)` plus `new JObject(IEnumerable)` becomes a direct `First`/`Next` walk that calls `Add` on a pre-made `JObject`. This avoids the LINQ iterator, the delegate and the `Properties()` enumerator. The rounded values are inserted in the same order. Estimate: about 1.3–2× on the projection.
4. **Allocations (`CardView` invite path).** The empty `parts` `JObject` was created and then thrown away on the invite path. It is now only created on the ask path. The order of calls (`Invite`, then `offer["score"]`, then the `parts` cast) is unchanged. Saves one allocation per invite card.
5. **Hoisting (`DemandView`).** These values are now looked up once instead of repeatedly:
   - `Scalar.Text(x["stage"])` was computed twice and is now computed once.
   - `campaign["lg"]` was looked up twice and is now looked up once.
   - `row["id"]` was looked up twice and is now looked up once.

   Evaluation order in the result initializer is unchanged: `Id`, `Id`, law, `CanEnact`, busy, `Chance`. Estimate: a few percent.
6. **Micro (`Hundredth`).** Two classification calls are replaced by a single `value-value==0` finiteness test. It is true exactly for finite doubles, so `NaN` and `±Inf` still return 0. The rounding arithmetic is unchanged. Estimate: negligible to small.

**Left out:** caching the law row per `step`. `w.Data` is never mutated, but this file cannot guarantee that, so it would need a cache tied to the table lifetime elsewhere.

2. **Risks**

None. Every change keeps the same values, property order, call order and exception types and messages. Paths that are not containers fall back to the original LINQ calls.

A larger possible change, which needs other files: precompute a `(group, order) → row` index in the table-loading code, and pass typed structs instead of `JObject` from `Invite` and `Ask`. That would remove most of the `JToken` access cost here.

3. **Optimised file**

```csharp
using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeBlocs
    {
        static double Hundredth(double value)
        {
            // value-value==0 is true exactly for finite doubles (NaN and ±Inf yield NaN)
            if(!(value-value==0)) return 0;
            double x=value*100,floor=Math.Floor(x);
            return (x-floor>=.5?floor+1:floor)/100;
        }
        public static JObject CardView(NativeWorld w,JObject card)
        {
            string id=Scalar.Text(card["event"]);
            if(id=="BLOC_IMPOSE") return DemandView(w,Scalar.Integer(card["nation"]));
            if(id!="BLOC_INVITE"&&id!="BLOC_ASK") return null;
            bool invite=id=="BLOC_INVITE";
            int from=Scalar.Integer(card["unit"]["from"]),n=Scalar.Integer(card["nation"]),l=invite?from:n,t=invite?n:from;
            if(Led(w,l)==null) return null;
            var offer=Invite(w,l,t);
            JObject parts;
            double score;
            if(invite)
            {
                score=Scalar.Real(offer["score"]);
                parts=(JObject)offer["parts"];
            }
            else
            {
                parts=new JObject();
                score=Ask(w,l,t,parts);
            }
            var view=new JObject{["kind"]=invite?"invite":"ask",["from"]=Id(w,from),["score"]=Hundredth(score),["accept"]=10,
                ["advantage"]=Hundredth(invite?Scalar.Real(offer["adv"]):Advantage(w,l,t))};
            if(!invite) view["mine"]=Hundredth(Scalar.Real(offer["score"]));
            var rounded=new JObject();
            for(JToken p=parts.First;p!=null;p=p.Next)
            {
                var prop=(JProperty)p;
                rounded.Add(new JProperty(prop.Name,Hundredth(Scalar.Real(prop.Value))));
            }
            view["parts"]=rounded;
            return view;
        }
        static JToken FindLawRow(JToken rows,int order)
        {
            if(rows is JContainer c)
            {
                for(JToken r=c.First;r!=null;r=r.Next)
                    if(Scalar.Text(r["group"])=="education"&&Scalar.Integer(r["order"])==order) return r;
                throw new InvalidOperationException("Sequence contains no matching element");
            }
            return rows.First(r=>Scalar.Text(r["group"])=="education"&&Scalar.Integer(r["order"])==order);
        }
        static JObject DemandView(NativeWorld w,int n)
        {
            var arr=w.State["diplo"]?["impose"] as JArray;
            if(arr==null) return null;
            JToken x=null;
            for(int i=0,c=arr.Count;i<c;i++)
            {
                var r=arr[i];
                if(Scalar.Integer(r["target"])==n){x=r;break;}
            }
            if(x==null) return null;
            int leader=Scalar.Integer(x["leader"]),step=Scalar.Integer(x["step"]),lg=Scalar.Integer(x["lg"]);
            var row=FindLawRow(w.Data["laws"]["rows"],step+1);
            string stage=Scalar.Text(x["stage"]);
            bool ask=stage=="ask";
            var campaign=w.State["politics"]["campaign"][n] as JObject;
            var lines=new JArray();
            if(Effect(Led(w,leader),"imposeEdu")>0) lines.Add("Trade League principle: Advanced research yes");
            var rowId=row["id"];
            bool busy;
            if(campaign==null) busy=false;
            else
            {
                var clg=campaign["lg"];
                busy=!(clg?.Type==JTokenType.Integer&&Scalar.Integer(clg)==lg&&Scalar.Integer(campaign["target"])==step);
            }
            return new JObject{["kind"]="impose",["target"]=Id(w,n),["from"]=Id(w,leader),["law"]=rowId,["lawName"]=row["name"]??rowId,
                ["stage"]=x["stage"],["enacted"]=x["enacted"],["start"]=x["start"],["enact"]=NativeImposition.CanEnact(w,n,step),
                ["busy"]=busy,
                ["chance"]=Hundredth(NativeImposition.Chance(w,n,lg,step)),["success"]=.1,
                ["refuse"]=new JObject{["rel"]=ask?-30:-50,["coh"]=ask?-5:-10},["done"]=20,
                ["interference"]=stage!="open"?null:Scalar.Flag(x["enacted"])?"cancel":"start",["principle"]=lines};
        }
    }
}
```

**Notes on equivalence**

- **`busy` before `Id`/`CanEnact`.** `busy` is now evaluated before `Id(w,n)` and `CanEnact`, whereas the original evaluated it inside the initializer. It only reads `campaign` (already fetched before `Id` in the original) using pure `JToken` accessors and `Scalar.Integer`, so the result is unchanged.
- **`rowId` reuse.** The original fetched `row["id"]` twice. Both fetches return the same token instance, which Newtonsoft clones on insertion, so reusing it is equivalent.