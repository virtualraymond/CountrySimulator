# ExplanationViewsWalkBuildings.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ExplanationViewsWalkBuildings.cs`
- JavaScript reference: `worker/why-walks.js`
- Model: claude-opus-5-5 (high effort); 19497 tokens in, 14258 out, about $0.36
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked by expected gain, largest first. All speedups are estimates and unmeasured.

1. **`WalkBuilding`: allocations and hot path.**
   - Removed the two capturing local functions (`Price` and `Weigh`), and with them the closure object they forced.
   - Removed the per-call LINQ: `Where`/`ToList` ×2, `Where`/`OrderByDescending`/`ToList`, and `Skip`/`Where` iterators.
   - Removed the `List<(string,int,double)>` and the string kind comparisons.
   - Terms now go into a reused `[ThreadStatic]` struct buffer with a byte kind. A stable insertion sort that keeps only positive values replaces filter + `OrderByDescending`. Ties keep insertion order, same as LINQ's stable sort.
   - Expected about 3–6× for this method (unmeasured).
2. **`WalkBuilding`: hoisted invariant JSON lookups.**
   - `w["markets"]` was re-read on every `Price` and `WalkBase` call.
   - `w["dims"]["nGoods"]` (two dictionary lookups plus an int conversion) was re-read on every `WalkCell`. It is now read once, lazily, at the same point it was first read before.
   - `WalkGood(g)` was called up to 3× per "also" entry and is now called once. `WalkState(s)` is now cached.
   - Expected about 2–3× fewer JToken lookups in the weighting loops (unmeasured).
3. **`DearestStaple`: hoisted invariant lookups.**
   - The loop condition re-evaluated `(int)w["dims"]["nGoods"]` every iteration, and `WalkCell` re-read it twice more.
   - `w["markets"]` was looked up 3× per good. `Row("goods",g)` was looked up twice per good.
   - Each is now read once. Expected about 2–4× for this method (unmeasured).
4. **`CauseStep`: removed eager allocation.**
   - The services `Where((_,i)=>…)` closure and iterator were built on every call, even when the input is not a service. They are now built only inside the service branch.
   - Expected small, about 5–10% for this method (unmeasured).
5. **`WalkAdd`: cached the links array.**
   - `WhyLinks(trail)` was looked up twice per link added and is now looked up once.
   - Expected small (unmeasured).

## Risks

- **Hoisting `markets` and `nGoods`.** This assumes the world is not changed during a walk. The JS reference states the walk is read-only on the world, so results are identical.
- **Shared term buffer.** The `[ThreadStatic]` buffer is fully consumed before the trailing `RunLink`/`WalkPrice` call (the top term is copied into locals first). Re-entrancy and multithreading therefore cannot corrupt it.
- **Existing divergence from the JS, left unchanged.** In `DearestStaple`, a NaN demand is skipped by the JS (`!(dem>0)`) but not by the C# (`<=0`). This is pre-existing and not caused by these changes. I kept the C# behaviour as it was; fixing it is a behaviour change to make separately.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using System.Globalization;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        static string WalkPct(double x) => Math.Floor(100*x+.5).ToString(CultureInfo.InvariantCulture)+"%";
        static string WalkNumber(double x) => (Math.Floor(x*10+.5)/10).ToString(CultureInfo.InvariantCulture);
        static double WalkClamp(double x) => Math.Max(0,Math.Min(1,x));
        static double Throughput(JToken b) => WalkClamp((BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0)*(BuildingMetrics.Read(b,BuildingMetrics.Field.InputFactor)??1));
        static bool WalkFlag(JToken x) => x!=null && x.Type!=JTokenType.Null &&
            (x.Type==JTokenType.String?!string.IsNullOrEmpty((string)x):(bool)x);
        static double WalkOpen(JToken b) => WalkFlag(b["mothballed"])?0:
            Math.Max(0,(double)b["capacity"]-Math.Max(0,(double?)b["moth"]??0));
        string WalkName(JToken b) => WhyName("buildings",(string)b["type"])+" in "+WhyState((int)b["state"]);
        string WalkGood(int g) => (string)Row("goods",g)["id"];
        string WalkState(int s) => (string)Row("states",s)?["id"];
        int WalkCell(int s,int g) => s*(int)w["dims"]["nGoods"]+g;
        double WalkBase(int s,int g) => Get(w["markets"],"base",WalkCell(s,g),(double?)Row("goods",g)["basePrice"]??1);
        int DearestStaple(int s)
        {
            int best=-1;
            double high=double.NegativeInfinity;
            int nG=(int)w["dims"]["nGoods"];
            var m=w["markets"];
            for(int g=0;g<nG;g++)
            {
                int i=s*nG+g;
                var row=Row("goods",g);
                if((string)row["category"]!="staple" || Get(m,"demand",i,1)<=0) continue;
                double basis=Get(m,"base",i,(double?)row["basePrice"]??1),price=Get(m,"price",i)/(basis>0?basis:1);
                if(price>high) { best=g;high=price; }
            }
            return best;
        }

        static bool WalkAdd(JObject trail,JObject link)
        {
            var links=WhyLinks(trail);
            if(links.Count>=5) { trail["stop"]="depth";return false; }
            links.Add(link);
            return true;
        }

        bool StepLink(JObject trail,string icon,string label,JToken value,string unit,string reference) =>
            WalkAdd(trail,WhyLink(WhyWeek,icon,label,value,unit,reference));

        void WalkService(int s,string id,JObject trail,bool known=true)
        {
            string sid=WalkState(s);
            StepLink(trail,"coin",id+" price"+(sid!=null?" in "+sid:""),null,"word",
                sid!=null && known?$"explain:sprice:{sid}:{id}":null);
            trail["stop"]="start";
        }

        void CauseStep(JObject b,JObject trail)
        {
            var tables=NativeData.Tables(t);
            var recipe=Recipes.Shared(tables).ForBuilding(b);
            int s=(int)b["state"],low=-1;
            double fill=1,staff=WalkClamp(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??1);
            var ins=recipe.Inputs;
            for(int i=0;i<ins.Length;i++)
            {
                double x=Get(b,"inFill",i,1);
                if(ins[i].PerCapacity>0 && x<fill) { low=i;fill=x; }
            }
            if(low>=0 && fill<.95 && 1-(BuildingMetrics.Read(b,BuildingMetrics.Field.InputFactor)??1)>=1-staff)
            {
                var it=ins[low];
                string id;
                if(it.IsService)
                {
                    var services=tables.Has("services")?tables.Rows("services"):tables.Rows("goods").Where((_,i)=>MarketOrder.ServiceSlot(tables,i));
                    id=(string)services.ElementAt(it.Index)["id"];
                }
                else id=WalkGood(it.Index);
                if(!StepLink(trail,it.IsService?"crate":"g-"+id,$"{id} delivered: {WalkPct(fill)}",fill,"pct",
                    $"explain:{(it.IsService?"sprice":"price")}:{WalkState(s)}:{id}")) return;
                if(!it.IsService) { WalkPrice(s,it.Index,trail);return; }
            }
            else if(staff<.95) StepLink(trail,"worker","Staffed at "+WalkPct(staff),staff,"pct","explain:bstaff:"+b["id"]);
            trail["stop"]="start";
        }

        bool RunLink(JObject b,JObject trail,string label=null,bool cause=true)
        {
            double use=Throughput(b);
            if(!StepLink(trail,"b-"+b["type"],label??$"{WalkName(b)} runs at {WalkPct(use)} of capacity",
                use,"pct","explain:buse:"+b["id"])) return false;
            if(cause) CauseStep(b,trail);
            return true;
        }

        const byte WalkKindSell=0,WalkKindInput=1,WalkKindThr=2;

        struct WalkTerm
        {
            public byte Kind;
            public int G;
            public double V;
        }

        [ThreadStatic] static WalkTerm[] walkTerms;

        // Keeps only v>0 and orders by v descending; equal values keep insertion order (as a stable OrderByDescending).
        static void WalkInsert(WalkTerm[] a,ref int n,byte kind,int g,double v)
        {
            if(!(v>0)) return;
            int i=n;
            while(i>0 && a[i-1].V<v) { a[i]=a[i-1];i--; }
            a[i].Kind=kind;a[i].G=g;a[i].V=v;
            n++;
        }

        void WalkWeigh(Recipe.Flow[] rows,bool sell,JToken m,int s,double rev,double inputs,ref int nG,WalkTerm[] buf,ref int n)
        {
            double total=0;
            for(int k=0;k<rows.Length;k++)
            {
                var x=rows[k];
                if(x.IsService || !(x.PerCapacity>0)) continue;
                if(nG<0) nG=(int)w["dims"]["nGoods"];
                total+=x.PerCapacity*Get(m,"price",s*nG+x.Index);
            }
            for(int k=0;k<rows.Length;k++)
            {
                var x=rows[k];
                if(x.IsService || !(x.PerCapacity>0)) continue;
                int g=x.Index,i=s*nG+g;
                double p=Get(m,"price",i),basis=Get(m,"base",i,(double?)Row("goods",g)["basePrice"]??1);
                if(!(p>0 && total>0)) continue;
                if(sell) { if(p<basis) WalkInsert(buf,ref n,WalkKindSell,g,rev*(x.PerCapacity*p/total)*(basis/p-1)); }
                else if(p>basis) WalkInsert(buf,ref n,WalkKindInput,g,inputs*(x.PerCapacity*p/total)*(1-basis/p));
            }
        }

        void WalkBuilding(JObject b,JObject trail)
        {
            var a=WeeklyAccount.View(b["acct"])??new JObject();
            if(!StepLink(trail,"b-"+b["type"],"Profit of "+WalkName(b),a["profit"]??0,"money","explain:bprofit:"+b["id"])) return;
            trail["acts"]=new JArray();
            if(WalkFlag(b["plot"])) { trail["stop"]="start";return; }
            var r=Recipes.Shared(NativeData.Tables(t)).ForBuilding(b);
            int s=(int)b["state"];
            double rev=(double?)a["revenue"]??0,inputs=(double?)a["inputs"]??0,wages=(double?)a["wages"]??0;
            var m=w["markets"];
            int nG=-1;
            int need=r.Outputs.Length+r.Inputs.Length+1;
            var pos=walkTerms;
            if(pos==null || pos.Length<need) walkTerms=pos=new WalkTerm[Math.Max(need,16)];
            int n=0;
            WalkWeigh(r.Outputs,true,m,s,rev,inputs,ref nG,pos,ref n);
            WalkWeigh(r.Inputs,false,m,s,rev,inputs,ref nG,pos,ref n);
            double thr=Throughput(b),staff=WalkClamp(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??1);
            if(thr>0 && thr<.95)
            {
                bool shortage=1-(BuildingMetrics.Read(b,BuildingMetrics.Field.InputFactor)??1)>=1-staff;
                WalkInsert(pos,ref n,WalkKindThr,-1,(shortage?rev-inputs:rev-inputs-wages)*(1-thr)/thr);
            }
            if(n==0)
            {
                bool pay=wages>=inputs;
                double cost=Math.Max(inputs,wages);
                if(rev>0 && cost>0) StepLink(trail,pay?"worker":"crate",(pay?"Wages":"Inputs")+" take "+WalkPct(cost/rev)+" of sales",
                    -cost,"money",(pay?"explain:bwage:":"explain:bprofit:")+b["id"]);
                else StepLink(trail,"gauge","It sold nothing this week",rev,"money","explain:buse:"+b["id"]);
                trail["stop"]="start";
                return;
            }
            double sum=0;
            for(int k=0;k<n;k++) sum+=pos[k].V;
            string sid=null;
            bool sidDone=false;
            for(int k=1;k<n;k++)
            {
                var x=pos[k];
                if(!(x.V/sum>=.2)) continue;
                bool use=x.Kind==WalkKindThr;
                string word,icon,reference;
                if(use)
                {
                    word=$"Running at {WalkPct(thr)} of capacity";
                    icon="gauge";
                    reference="explain:buse:"+b["id"];
                }
                else
                {
                    string gid=WalkGood(x.G);
                    word=x.Kind==WalkKindSell?$"Selling {gid} below normal":"Dear input "+gid;
                    icon="g-"+gid;
                    if(!sidDone) { sid=WalkState(s);sidDone=true; }
                    reference=$"explain:price:{sid}:{gid}";
                }
                WhyAlso(trail).Add(WhyLink(WhyWeek,icon,word,-x.V,"money",reference));
            }
            byte topKind=pos[0].Kind;
            int topG=pos[0].G;
            if(topKind==WalkKindThr) RunLink(b,trail);
            else WalkPrice(s,topG,trail);
        }
    }
}
```