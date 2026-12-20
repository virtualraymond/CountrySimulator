# NativePopulationProfessions.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePopulationProfessions.cs`
- JavaScript reference: `core/pop/professions.js`
- Model: claude-opus-5-5 (high effort); 9028 tokens in, 15084 out, about $0.34
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Algorithmic, `Owners`: capital lookup memoised per nation.** `t["states"].IndexOf(Scalar.Text(t["nations"][id]["capital"]))` used to run once for every foreign-owned share. That call is a linear scan of the states table plus a JSON text read. It now runs at most once per distinct owner nation per call, and the result is cached in a `Dictionary<int,int>`. Estimated speedup is about 3–20× on `Owners`, depending on the share of foreign holdings and the number of states (unmeasured).

2. **Algorithmic, allocations and data layout, `Owners`: per-building share sums.** Before, each owner share re-scanned all shares with LINQ, which is O(k²) per building and allocates a closure and enumerators per share. Each share is also re-parsed every time (`type`, `heldBy`, `id`, `lv`). Now:
   - parse results are cached per share in reusable arrays;
   - the sum for each owner id is computed once per building and memoised;
   - evaluation order and summation order are the same as the original, so the same doubles and the same exceptions result.
   
   Estimated speedup is 2–10× on buildings with several shares, and the per-share allocations are gone (unmeasured).

3. **Hoisting and allocations, `Owners`: per-building invariants read once.** `bd["type"]` text and `foundingLevels` are now read lazily, once per building, instead of once per share. Estimated 1.1–1.3× on `Owners` (unmeasured).

4. **Hot path, `Run` moves loop: slot fields cached.** Each slot's `from`, `to` and `litOne` are parsed once per slot instead of once per move. Moves can number up to states × 64. `data.Width` is read once. Estimated 1.2–2× on the move loop, excluding reason building (unmeasured).

5. **Allocations, `Run`: `pw` read directly.** `meta["pw"].ToObject<double[]>()` builds a `JsonSerializer` on every call. It is replaced by a direct read when every element is a plain `long` or `double` `JValue`. Anything else falls back to `ToObject`, so results are identical. Small constant gain per call (unmeasured).

6. **Allocations, `Run`: LINQ and dummy objects removed.** `slots.Select(...).ToArray()` becomes a sized loop when `slots` is a `JArray`. The `new JArray()` fallback allocation for `lowerJobs` is removed. Minor gain (unmeasured).

## Risks
none. All caches are filled lazily, in the original evaluation order, and from pure `Scalar`/JSON reads. Summation still starts at 0.0 and adds in share order. Error and exception order on malformed data is preserved. Not done, because it would need other files to change: replacing the JToken building and share access with precomputed typed columns in `NativeWorld` or `NativeFirms`. That would be a further order-of-magnitude gain for `Owners`.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeProfessions
    {
        static double Gentry(string type,bool traditional)
        {
            double scale=traditional ? .5 : 1;
            return type switch {
                "farm"=>1/1.5, "stock"=>1/(1+.5*scale),
                "opiump" or "orchard" or "cottonp" or "sugarp" or "tobaccop" or "teap" or "coffeep" or "silkp" or "vineyard"=>1/(1+.75*scale),
                "rubberp" or "timbercamp"=>.1/(.1+scale), "fishery"=>.25/(.25+scale), _=>0
            };
        }

        /// <summary>Per-building lazy parse cache for share rows (reused across buildings within one Owners call).</summary>
        sealed class ShareScratch
        {
            JArray shares;
            sbyte[] owner=new sbyte[8];      // 0 unknown, 1 not owner, 2 owner
            int[] id=new int[8];
            bool[] idKnown=new bool[8];
            double[] lv=new double[8];
            bool[] lvKnown=new bool[8];
            readonly Dictionary<int,double> sums=new Dictionary<int,double>();

            public void Reset(JArray s)
            {
                shares=s;
                int count=s.Count;
                if(owner.Length<count)
                {
                    int c=Math.Max(count,owner.Length*2);
                    owner=new sbyte[c]; id=new int[c]; idKnown=new bool[c]; lv=new double[c]; lvKnown=new bool[c];
                }
                else
                {
                    Array.Clear(owner,0,count); Array.Clear(idKnown,0,count); Array.Clear(lvKnown,0,count);
                }
                sums.Clear();
            }

            public bool IsOwner(int j)
            {
                sbyte st=owner[j];
                if(st!=0)return st==2;
                var h=shares[j];
                bool r=Scalar.Integer(h["type"])==3 && (h["heldBy"]==null || h["heldBy"].Type==JTokenType.Null);
                owner[j]=(sbyte)(r?2:1);
                return r;
            }

            public int Id(int j)
            {
                if(idKnown[j])return id[j];
                int v=Scalar.Integer(shares[j]["id"]);
                id[j]=v; idKnown[j]=true;
                return v;
            }

            public double Lv(int j)
            {
                if(lvKnown[j])return lv[j];
                double v=Scalar.Real(shares[j]["lv"]);
                lv[j]=v; lvKnown[j]=true;
                return v;
            }

            /// <summary>Same order and arithmetic as shares.Where(x=>Owner(x) && id(x)==n).Sum(x=>lv(x)).</summary>
            public double SumFor(int n)
            {
                if(sums.TryGetValue(n,out double cached))return cached;
                double sum=0;
                int count=shares.Count;
                for(int x=0;x<count;x++)
                    if(IsOwner(x) && Id(x)==n) sum+=Lv(x);
                sums[n]=sum;
                return sum;
            }
        }

        static void Owners(NativeWorld w,GameTables t,Professions.Inputs data)
        {
            var nation=Values(w,w.State["states"]["nation"]);
            var econ=Values(w,w.State["nations"]["econ"]);
            Dictionary<int,int> capitals=null;
            ShareScratch scratch=null;
            foreach (var bd in w.State["buildings"])
            {
                if (Scalar.OptionalFlag(bd["plot"])==true || Scalar.OptionalFlag(bd["closed"])==true || Scalar.OptionalFlag(bd["bankHeld"])==true ||
                    !(Scalar.OptionalReal(bd["levels"])>0) || bd["shares"] is not JArray shares) continue;
                int state=Scalar.Integer(bd["state"]), home=(int)nation[state];
                if(shares.Count==1 && shares[0].Annotation<NativeFirms.SoleOwner>() is NativeFirms.SoleOwner owner)
                {
                    if(owner.Type!=3)continue;
                    int id=owner.Id;
                    int location=home==id?state:Capital(t,ref capitals,id);
                    if(location<0)continue;
                    double founding=id==home?Math.Min(1,(Scalar.OptionalReal(bd["foundingLevels"])??0)/Scalar.Real(bd["levels"])):0;
                    data.Owner(location,owner.Levels,founding,Gentry(BuildingMetrics.KindOf(bd),econ[id]==0));
                    continue;
                }
                int count=shares.Count;
                scratch ??= new ShareScratch();
                scratch.Reset(shares);
                bool foundingRead=false; double foundingLevels=0;
                string type=null; bool typeRead=false;
                for (int j=0;j<count;j++)
                {
                    if(!scratch.IsOwner(j))continue;
                    int n=scratch.Id(j);
                    int s=home==n ? state : Capital(t,ref capitals,n);
                    if (s<0) continue;
                    double levels=count>1 ? scratch.SumFor(n) : Scalar.Real(bd["levels"]);
                    double old=0;
                    if(n==home && levels>0)
                    {
                        if(!foundingRead){ foundingLevels=Scalar.OptionalReal(bd["foundingLevels"])??0; foundingRead=true; }
                        old=Math.Min(1,foundingLevels/levels);
                    }
                    // With count>1 the share's own lv was parsed in SumFor (it matches its own id).
                    double lv=count>1 ? scratch.Lv(j) : Scalar.Real(shares[j]["lv"]);
                    if(!typeRead){ type=Scalar.Text(bd["type"]); typeRead=true; }
                    data.Owner(s,lv,old,Gentry(type,econ[n]==0));
                }
            }
        }

        static int Capital(GameTables t,ref Dictionary<int,int> capitals,int id)
        {
            capitals ??= new Dictionary<int,int>();
            if(capitals.TryGetValue(id,out int idx))return idx;
            idx=t["states"].IndexOf(Scalar.Text(t["nations"][id]["capital"]));
            capitals[id]=idx;
            return idx;
        }

        static double[] ReadDoubles(JToken token)
        {
            if(token is JArray a)
            {
                var r=new double[a.Count];
                for(int i=0;i<r.Length;i++)
                {
                    if(a[i] is JValue v)
                    {
                        if(v.Type==JTokenType.Float && v.Value is double d){ r[i]=d; continue; }
                        if(v.Type==JTokenType.Integer && v.Value is long l){ r[i]=l; continue; }
                    }
                    return token.ToObject<double[]>();
                }
                return r;
            }
            return token.ToObject<double[]>();
        }

        public static void Run(NativeWorld w,JArray reasons,JObject scratch,JObject inputs,double mf)
        {
            var t=NativeData.Tables(w.Data);
            var meta=w.Data["populationMeta"];
            var ids=meta["ids"];
            var slots=w.Data["popSlots"];
            var pw=ReadDoubles(meta["pw"]);
            int P=pw.Length;
            var p=w.State["pop"];
            var data=Prepare(w,t,mf);
            if(slots is JArray slotArray)
            {
                var built=new Professions.Slot[slotArray.Count];
                for(int i=0;i<built.Length;i++)built[i]=new Professions.Slot(slotArray[i]);
                data.Slots=built;
            }
            else data.Slots=slots.Select(r=>new Professions.Slot(r)).ToArray();
            data.Weights=pw;
            data.Cash=Values(w,w.State["households"]["cash"]);
            data.Poor=w.Column<short>(p["poorMonths"]);
            data.Land=w.Column<double>(p["freeLand"]);
            data.Prior=w.Column<double>(p["profNoted"]);
            data.Wage=Values(w,inputs["wage"]);
            data.FarmWage=Values(w,inputs["wfh"]);
            data.Plot=Values(w,inputs["plotIncome"]);
            data.Spend=Values(w,inputs["spendWeek"]);
            data.Jobless=Values(w,inputs["u"]);
            data.Openings=Values(w,inputs["openings"]);
            data.Level=Values(w,inputs["level"]);
            if(Scalar.Integer(meta["pr"])>=0 || Scalar.Integer(meta["ge"])>=0)Owners(w,t,data);
            // All requests must see pre-transfer age and qualification columns.
            var moves=new List<Professions.Transfer>();
            Store(w,Professions.Calculate(data,t,moves.Add));
            var transfers=new NativeMigration.Transfers(w);
            if(moves.Count>0)
            {
                int width=data.Width;
                int[] fromOf=null,toOf=null;
                bool[] known=null;
                sbyte[] litState=null; // 0 unknown, 1 false, 2 true
                foreach(var move in moves)
                {
                    int k=move.Key,s=k/width;
                    int si=k%width;
                    var slot=slots[si];
                    if(fromOf==null)
                    {
                        fromOf=new int[width]; toOf=new int[width]; known=new bool[width]; litState=new sbyte[width];
                    }
                    int from,to;
                    if(known[si]){ from=fromOf[si]; to=toOf[si]; }
                    else
                    {
                        from=Scalar.Integer(slot["from"]); to=Scalar.Integer(slot["to"]);
                        fromOf[si]=from; toOf[si]=to; known[si]=true;
                    }
                    if(move.Move)
                    {
                        int g0=s*P+from,g1=s*P+to;
                        double young=move.Young,workers=move.Workers,oldPeople=move.Old;
                        bool litOne;
                        sbyte ls=litState[si];
                        if(ls==0){ litOne=Scalar.OptionalFlag(slot["litOne"])==true; litState[si]=(sbyte)(litOne?2:1); }
                        else litOne=ls==2;
                        transfers.Move(g0,g1,young,workers,oldPeople,litOne);
                    }
                    if(!move.Note)continue;
                    double amount=move.Amount,gap=move.Gap,open=move.Open;
                    data.Prior[k]=amount>0?amount:0;
                    reasons.Add(new JObject { ["week"]=w.State["week"],["kind"]="profession",
                        ["actor"]=new JObject { ["type"]="state",["id"]=t["states"][s]["id"] },["act"]=slot["act"],
                        ["target"]=new JObject { ["type"]="profession",["id"]=ids[to] },["amount"]=amount,
                        ["because"]=new JArray(Factor("wage_gap",gap),Factor("openings",open),Factor("rule",slot["rule"]),Factor("from",ids[from])) });
                }
            }
            if (scratch["lowerJobs"] is JArray lowerJobs)
            {
                foreach (var job in lowerJobs)
                {
                    int s=Scalar.Integer(job["s"]), q=Scalar.Integer(job["p"]), g=s*P+q;
                    transfers.Family(g,s*P+Scalar.Integer(job["q"]),Scalar.Real(job["workers"])/pw[q]);
                }
            }
        }

        static JObject Factor(string key,JToken value) => new JObject { ["factor"]=key, ["value"]=value };
    }
}
```