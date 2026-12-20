# NativeWorks.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeWorks.cs`
- JavaScript reference: `core/ai/works.js`
- Model: claude-opus-5-5 (high effort); 8204 tokens in, 16203 out, about $0.36
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **`States`: hoist the column out of the per-state loop** (hot-path restructuring / data layout). The old code ran `Enumerable.Range().Where()` and, for every state, called `Owner`. Each call did two string-keyed `JToken` lookups (`State["states"]["nation"]`), a `$ta` probe, a `w.Column` resolution, a delegate call and a LINQ iterator step. Now the token and column are resolved once, the loop is a plain `for`, and matches go into a reused thread-static scratch buffer. Expected speedup is about 3–10× for this function (unmeasured). It is called on every `Score` that gets `states == null`.

2. **`Jobless`: hoist `households["jobless"]` and `households["labour"]` and their columns out of the state loop** (hot-path restructuring). Previously each state cost two `JObject` lookups, two `$ta` probes and two `Column` resolutions. Expected speedup is about 3–6× for this function (unmeasured).

3. **`Score` price-signal loop, non-column path** (hoisting / caching). `m["base"]`, `m["pe"]` and `m["demand"]` are now looked up once instead of once per (state, good). The per-good fallback `goods[g]["basePrice"]` is parsed once, on the first state, instead of `states × G` times. It is still computed in the same interleaved order, so any exception happens at the same point. Expected speedup is about 2–5× on that loop when the markets are not `$ta` columns (unmeasured).

4. **`Score` price-signal loop, all-column path** (specialising the common case). When all three tables are columns, a tight loop runs with no per-element null branches. Arithmetic and summation order are unchanged. Expected speedup is about 1.1–1.3× on that loop (unmeasured).

5. **`Score` option loop: resolve the arch weights table once** (hoisting). The lookup `Data["aiTuning"]["weights"][arch]` used to be repeated for every new type. It now happens once, lazily, at the same point as the first `Weight` call. Expected speedup is about 1.2–2× for that loop (unmeasured).

6. **`Spend`: hoist `a["spendRing"]` and its column out of the 13-step loop** (hoisting). Expected speedup is about 2× for this function (unmeasured).

7. **`Score` stateIds: replace the LINQ `Select` closure with a non-allocating local function** (allocations). It looks up `t["states"]` once and adds the ids in the same order, still at the same point in the initializer, and builds the same tokens. Expected gain is small, about 1.1× for that step (unmeasured).

## Risks

- Changes 1, 2, 4 and 6 use the pattern `JObject … && ["$ta"] != null ? w.Column(obj) : null` once per call, instead of `At`'s `w.Column(JToken)` once per element. The resulting values are identical as long as `Column` has no side effects and both overloads resolve the same way. `Score` already relies on this same pattern for its market columns.
- Change 1 throws the same `ArgumentOutOfRangeException` for negative `nStates`. For zero states it returns an empty array.
- Change 2 resolves the labour column lazily, at the same point the original first touched it, so exception ordering is unchanged.
- The C# already differs from `works.js` in ways this file does not control: shortlisting and scoring are delegated to `WorksDesk.Score`, and intent handling differs. I left all of that untouched, since closing those gaps would need changes in other files.

## Optimised file

```csharp
using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeWorks
    {
        [ThreadStatic] static int[] stateScratch;

        static double At(NativeWorld w, JToken a, int i, double fallback = 0)
        {
            if (a is JArray list) return i < list.Count ? Scalar.OptionalReal(list[i]) ?? fallback : fallback;
            if (a is not JObject obj) return fallback;
            if (obj["$ta"] == null) return Scalar.OptionalReal(obj[i.ToString()]) ?? fallback;
            return NativeWorld.NumberAt(w.Column(a), i);
        }

        static bool Flag(JToken x) => x != null && x.Type != JTokenType.Null && Scalar.Flag(x);
        static IEnumerable<JObject> Items(JToken x) => (x as JArray)?.OfType<JObject>() ?? Enumerable.Empty<JObject>();
        static bool Active(JToken x) => !Flag(x["done"]) && !Flag(x["abandoned"]);
        static bool Government(JToken x) => Active(x) && Scalar.OptionalInteger(x["ownerType"]) == 4 && Scalar.Text(x["purpose"]) == "state";
        static int Owner(NativeWorld w,int s) => (int)At(w,w.State["states"]["nation"],s);

        static int[] States(NativeWorld w,int n)
        {
            int count=Scalar.Integer(w.State["dims"]["nStates"]);
            if (count<0) throw new ArgumentOutOfRangeException("count");
            if (count==0) return Array.Empty<int>();
            var tok=w.State["states"]["nation"];
            var col=tok is JObject o && o["$ta"]!=null ? w.Column(o) : null;
            var buf=stateScratch;
            if (buf==null || buf.Length<count) stateScratch=buf=new int[count];
            int k=0;
            if (col!=null)
            {
                for (int s=0;s<count;s++)
                    if ((int)(double)NativeWorld.NumberAt(col,s)==n) buf[k++]=s;
            }
            else
            {
                for (int s=0;s<count;s++)
                    if ((int)At(w,tok,s)==n) buf[k++]=s;
            }
            var result=new int[k];
            Array.Copy(buf,result,k);
            return result;
        }

        static int Band(NativeWorld w,int n) => (int)At(w,w.State["ai"]["band"],n);

        static double WeightFrom(JToken weights,string type)
        {
            string alias=type switch { "mill"=>"garment","plantation"=>"cottonp","ironworks"=>"steelworks","wagons"=>"wagonyard",_=>type };
            return Math.Clamp(Scalar.OptionalReal(weights?[type])??Scalar.OptionalReal(weights?[alias])??1,.7,1.6);
        }

        static double Weight(NativeWorld w,JObject d,string type)
        {
            var weights=w.Data["aiTuning"]["weights"][Scalar.Text(d["arch"])];
            return WeightFrom(weights,type);
        }
        static JObject Factor(string key,JToken value) => new JObject { ["factor"]=key, ["value"]=value };
        static JObject Target(string type,JToken state) => new JObject { ["type"]="building", ["id"]=type, ["state"]=state };

        static double Spend(NativeWorld w,int n)
        {
            var a=w.State["ai"];
            double forced=At(w,(a["override"] as JObject)?["spend"],n,double.NaN);
            if (!double.IsNaN(forced)) return forced;
            double sum=0;
            var ring=a["spendRing"];
            var rc=ring is JObject ro && ro["$ta"]!=null ? w.Column(ro) : null;
            int baseIndex=13*n;
            if (rc!=null)
            {
                for (int i=0;i<13;i++) sum+=(double)NativeWorld.NumberAt(rc,baseIndex+i);
            }
            else
            {
                for (int i=0;i<13;i++) sum+=At(w,ring,baseIndex+i);
            }
            int k=Scalar.OptionalInteger(a["spendWeeks"]) ?? 13;
            if (k>0 && k<13) sum*=13.0/k;
            return Math.Max(sum/13,At(w,w.State["nations"]["revenueYear"],n)/52*.5);
        }

        static double Jobless(NativeWorld w,int n,int[] states)
        {
            var q=(w.State["ai"]["override"] as JObject)?["q"];
            var forced=q is JArray list ? n<list.Count ? list[n] : null : (q as JObject)?[n.ToString()];
            if ((forced as JObject)?["jobless"] is JValue value && value.Type!=JTokenType.Null) return (double)value;
            if (w.State["labour"] is not JObject) return 0;
            var h=w.State["households"];
            double jobs=0, workforce=0;
            if (states.Length>0)
            {
                var jt=h["jobless"];
                var jc=jt is JObject jo && jo["$ta"]!=null ? w.Column(jo) : null;
                var lt=h["labour"];
                bool labourResolved=false;
                var lc=jc; lc=null;
                bool lcIsColumn=false;
                foreach (int s in states)
                {
                    jobs+=jc!=null ? (double)NativeWorld.NumberAt(jc,s) : At(w,jt,s);
                    if (!labourResolved)
                    {
                        if (lt is JObject lo && lo["$ta"]!=null) { lc=w.Column(lo); lcIsColumn=true; }
                        labourResolved=true;
                    }
                    workforce+=lcIsColumn ? (double)NativeWorld.NumberAt(lc,s) : At(w,lt,s);
                }
            }
            return workforce>0 ? jobs/workforce : 0;
        }

        public static int Cost(NativeWorld w,JArray reasons,JObject scratch,int n,JObject d) =>
            w.State["invest"] is JObject ? Math.Min(6,NativeAi.Hosts(w,scratch).States[n].Count)+Scalar.Integer(d["K"]) : 1;

        static JObject Score(NativeWorld w,int n,JObject d,List<NativeInvestment.Bid> all,int[] states)
        {
            var t=NativeData.Tables(w.Data);
            var a=w.State["ai"];
            states??=States(w,n);
            var m=w.State["markets"];
            var goods=t["goods"];
            int G=goods.Count;
            var markets=new List<(int state,double signal)>(states.Length);
            var options=new List<WorksDesk.Option>(all.Count);
            var baseTok=m["base"];
            var bases=baseTok is JObject x && x["$ta"]!=null?w.Column(x):null;
            var peTok=m["pe"];
            var prices=peTok is JObject y && y["$ta"]!=null?w.Column(y):null;
            var demandTok=m["demand"];
            var demand=demandTok is JObject z && z["$ta"]!=null?w.Column(z):null;
            bool allColumns=bases!=null && prices!=null && demand!=null;
            double[] fallbackBase=null;
            int filled=0;
            foreach(int s in states)
            {
                double signal=0;
                int row=s*G;
                if (allColumns)
                {
                    for(int g=0;g<G;g++)
                    {
                        int i=row+g;
                        double basis=NativeWorld.NumberAt(bases,i);
                        double price=NativeWorld.NumberAt(prices,i);
                        double wanted=NativeWorld.NumberAt(demand,i);
                        signal+=Math.Max(0,price/basis-1)*wanted*basis;
                    }
                }
                else
                {
                    for(int g=0;g<G;g++)
                    {
                        int i=row+g;
                        double basis;
                        if (bases==null)
                        {
                            double fb;
                            if (g<filled) fb=fallbackBase[g];
                            else
                            {
                                fb=Scalar.OptionalReal(goods[g]["basePrice"])??1;
                                fallbackBase??=new double[G];
                                fallbackBase[g]=fb;
                                filled=g+1;
                            }
                            basis=At(w,baseTok,i,fb);
                        }
                        else basis=NativeWorld.NumberAt(bases,i);
                        double price=prices==null?At(w,peTok,i):NativeWorld.NumberAt(prices,i);
                        double wanted=demand==null?At(w,demandTok,i):NativeWorld.NumberAt(demand,i);
                        signal+=Math.Max(0,price/basis-1)*wanted*basis;
                    }
                }
                markets.Add((s,signal));
            }
            var types=new JArray();
            var ids=new Dictionary<string,int>();
            JToken weights=null;
            bool haveWeights=false;
            for (int i=0;i<all.Count;i++)
            {
                var c=all[i];
                if(!NativeInvestment.Eligible(c))continue;
                string type=c.Type;
                if (!ids.TryGetValue(type,out int id))
                {
                    id=types.Count;
                    ids.Add(type,id);
                    if (!haveWeights)
                    {
                        weights=w.Data["aiTuning"]["weights"][Scalar.Text(d["arch"])];
                        haveWeights=true;
                    }
                    types.Add(new JArray(type,WeightFrom(weights,type),type is "railway" or "port" or "wagons" or "wagonyard"));
                }
                options.Add(new WorksDesk.Option { Index=i,State=c.State,Type=id,Profit=c.Project.Exp,
                    Cost=c.Project.Cost,Signal=c.Signal });
            }
            var intents=(JArray)a["intents"][n];
            var prev=intents.Last;

            JArray StateIds()
            {
                var arr=new JArray();
                if (states.Length==0) return arr;
                var rows=t["states"];
                foreach (int s in states) arr.Add(rows[s]["id"]);
                return arr;
            }

            var result=WorksDesk.Score(new JObject {
                ["types"]=types,
                ["works"]=At(w,(w.State["fiscal"] as JObject)?["works"],n)==1 || At(w,a["worksOn"],n)==1,
                ["band"]=Band(w,n), ["jobless"]=Jobless(w,n,states), ["arch"]=d["arch"], ["H"]=d["H"],
                ["Hf"]=d["Hf"]??1, ["K"]=d["K"], ["noise"]=d["a"], ["audit"]=false,
                ["previous"]=Scalar.Text(prev?["desk"])=="works" ? new JArray(prev["target"]?["id"],prev["target"]?["state"]) : null,
                ["stateIds"]=StateIds()
            },w.Random["ai:"+Scalar.Text(t["nations"][n]["id"])],states,markets,options);
            int index=Scalar.Integer(result["index"]);
            var best=index<0 ? null : all[index];
            w.Column<double>(a["planR"])[n]=Scalar.Real(result["score"]);
            a["planType"][n]=best?.Type;
            w.Column<int>(a["planState"])[n]=best?.State??-1;
            if (Scalar.Flag(result["intent"]))
            {
                intents.Add(new JObject { ["desk"]="works",["act"]="build",["week"]=w.State["week"],
                    ["target"]=Target(best.Type,t["states"][best.State]["id"]) });
                while (intents.Count>3) intents.RemoveAt(0);
            }
            return result;
        }
    }
}
```