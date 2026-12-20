# NativeProgressColumns.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeProgressColumns.cs`
- JavaScript reference: `core/stages/progress.js`
- Model: claude-opus-5-5 (high effort); 5737 tokens in, 11730 out, about $0.26
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Most of the weekly cost sits in `WeeklyProgress.Run` and in the per-building `JToken` reads inside `Accounts`. Both depend on other files, so the gains available here are modest constant factors. All estimates below are unmeasured.

1. **Hot-path restructuring (`UpdateFeeds`, literacy fallback branch):** `At(h["lit0"],s,.30)` did a JSON property lookup plus a `w.Column` resolve on every one of S iterations. It now resolves once, and only when S>0, so a column that was never touched before is still never touched. Saves about S−1 dictionary and column lookups; roughly 5–20× on that loop, unmeasured.
2. **Allocations (`Accounts`):** the local function captured locals, so a closure object was allocated on every call, plus a new `Action<int>` delegate on every parallel call. The sequential path is now a plain loop with no allocation. The parallel path uses one delegate cached on the instance, with its state kept in fields. Saves 2 allocations per call, about 2× less overhead per call on small sets, unmeasured. Read order, write slots and summation order are unchanged.
3. **Allocations (`UpdateFeeds` / `Accumulate`, LINQ and enumerators):**
   - `Feeds.Select(...).Concat(new[]{...})` and the `IEnumerable` loop in `Install` are replaced by direct loops.
   - `Financial.Select(...).Concat(Annual.Select(...)).ToArray()` is replaced by a reused `List<JToken>`.
   - `new[]{"feed","pin"}` and `new[]{"inc",...}` are now static arrays.
   - Removes about 8–10 allocations per week; about 1.5–3× less overhead in that glue code, unmeasured.
   - Evaluation order is preserved: `p["spendRing"]` and `p["spend13"]` are still read before any `Column` call, `f[k]` is still read just before its own `Column` call, and every `acc[k]`/`year[k]` is still read before any `Values` call.
4. **Hot-path restructuring (`UpdateFeeds`, danger loop):** `result["danger"]` is looked up once instead of N times. This is safe because `result` is a fresh object that nothing inside the loop modifies. About 1.2–2× on that loop, unmeasured.
5. **Hoisting (`UpdateFeeds`, feed/pin loop):** `p[field]` is read once per field instead of once per feed. Small gain, unmeasured.
6. **Short-circuit (`UpdateFeeds`, hungry heads):** when there is no famine column, the array stays at its default zeros and the loop is skipped. When there is one, the loop runs exactly as before. Small gain, unmeasured.

I looked at these and left them out on purpose:
- **Fusing the two passes in `Accounts`:** if a row threw partway through, `income` would already be partly updated, unlike the original.
- **Caching the goods mask across weeks:** `Run` might modify its inputs, and the exception behaviour when the goods rows exceed `nGoods` would change.
- **Lazily caching the `regimeHow`/`unrest` columns:** `Fall` and `Alert` might replace those tokens.
- **Replacing `Enumerable.Repeat`:** the exception type for a negative N would change.
- **Replacing `Values<int>()`:** its conversion semantics differ from a plain `(int)` cast.

## Risks

- **Change 1:** if `w.Column` returned a different array on each call for the same token, the result would differ. It is a column resolver, so it is assumed idempotent, and the token is not modified inside the loop.
- **Change 5:** this assumes `w.Column` never replaces `p["feed"]` or `p["pin"]` themselves. The original code already relied on this, since it reused `f = p["feed"]` later.
- **Everything else:** none.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeProgress
    {
        Array Values(JToken token) => token is JObject ? w.Column(token) : null;
        double At(JToken token, int i, double fallback=0) => Values(token) is Array a ? NativeWorld.NumberAt(a, i) : fallback;
        (int Nation, bool Public, double Value, double Wage)[] accountRows;
        HashSet<string> governmentTypes;

        static readonly string[] FeedAndPinFields = { "feed", "pin" };
        static readonly string[] ScoreFeedFields = { "inc", "wkInc", "workers", "pop", "unemp", "unrest", "famineShare" };

        // Parallel account read state (avoids per-call closure / delegate allocation).
        JArray accountSource;
        int accountBlocks;
        Action<int> accountBlockReader;
        List<JToken> scoreColumns;

        void Accounts(double[] income,double[] wages)
        {
            if(governmentTypes==null)
            {
                governmentTypes=new HashSet<string>(StringComparer.Ordinal);
                var buildings=w.Data["buildings"];
                var types=buildings["rows"];
                foreach(var pair in ((JObject)buildings["index"]).Properties())
                    if(Scalar.OptionalInteger(pair.Value) is int type && Scalar.OptionalFlag(types[type]["public"])==true)
                        governmentTypes.Add(pair.Name);
            }
            var rows=(JArray)state["buildings"];
            int count=rows.Count;
            // Events can change owners between the feed and annual passes.
            // Reuse the buffer, recompute the rows and sum in the original order.
            if(accountRows==null || accountRows.Length<count)
                accountRows=new (int,bool,double,double)[count];
            int blocks=count>=512 ? Math.Min(6,Math.Max(1,Environment.ProcessorCount/2)) : 1;
            if(blocks==1) ReadAccountRows(rows,0,count);
            else
            {
                accountSource=rows;
                accountBlocks=blocks;
                if(accountBlockReader==null) accountBlockReader=ReadAccountBlock;
                try { System.Threading.Tasks.Parallel.For(0,blocks,accountBlockReader); }
                finally { accountSource=null; }
            }
            var buffer=accountRows;
            for(int i=0;i<count;i++)
            {
                ref readonly var row=ref buffer[i];
                if(row.Nation<0)continue;
                if(wages!=null && !row.Public)wages[row.Nation]+=row.Wage;
                income[row.Nation]+=row.Value;
            }
        }

        void ReadAccountBlock(int block)
        {
            var rows=accountSource;
            int count=rows.Count;
            int blocks=accountBlocks;
            ReadAccountRows(rows,count*block/blocks,count*(block+1)/blocks);
        }

        void ReadAccountRows(JArray rows,int start,int end)
        {
            var buffer=accountRows;
            var ownersLocal=owners;
            var government=governmentTypes;
            for(int i=start;i<end;i++)
            {
                var b=rows[i];
                int n=ownersLocal[BuildingMetrics.StateOf(b)];
                if(n<0 || !(b["acct"] is JObject a)) { buffer[i]=(-1,false,0,0); continue; }
                bool isGovernment=government.Contains(BuildingMetrics.KindOf(b));
                double wage=WeeklyAccount.Optional(a,WeeklyAccount.Field.Wages)??double.NaN;
                double value=isGovernment ? wage :
                    (WeeklyAccount.Optional(a,WeeklyAccount.Field.Revenue)??double.NaN)-
                    (WeeklyAccount.Optional(a,WeeklyAccount.Field.Inputs)??double.NaN);
                buffer[i]=(n,isGovernment,value,wage);
            }
        }

        void Install(WeeklyProgress.Columns data,IEnumerable<JToken> targets)
        {
            int i=0;
            foreach(var target in targets)
            {
                var column=w.Column<double>(target);
                var source=data.Output[i++];
                if(!ReferenceEquals(source,column))source.CopyTo(column,0);
            }
        }

        void InstallAt(WeeklyProgress.Columns data,int index,JToken target)
        {
            var column=w.Column<double>(target);
            var source=data.Output[index];
            if(!ReferenceEquals(source,column))source.CopyTo(column,0);
        }

        void UpdateFeeds()
        {
            var h = state["households"];
            var pop = state["pop"] as JObject;
            bool enabled = On(pop?["on"]);
            var lit = enabled ? Values(pop["lit"]) : null;
            var famine = enabled ? Values(pop["famState"]) : null;
            var unrest = Values((state["politics"] as JObject)?["unrest"]);
            var spending = Values(state["flows"]["treasuryOut"]);
            var works = Values((state["fiscal"] as JObject)?["greatWorks"]);
            var defaults = (state["credit"] as JObject)?["defaults"] as JArray;
            var setup = state["setup"] as JObject;
            var f = p["feed"];
            var data = new WeeklyProgress.Columns(Accounts);
            data.Add(owners);
            data.Add(Values(p["lastOwner"]));
            data.Add(heads);
            data.Add(Values(h["labour"]));
            data.Add(Values(h["jobless"]));
            var hungry=new double[S];
            if (famine != null)
            {
                var headsLocal=heads;
                int P_=P;
                for (int s=0; s<S; s++)
                {
                    if (NativeWorld.NumberAt(famine, s) > 0)
                    {
                        double sum=0;
                        int baseIndex=s*P_;
                        for (int j=0; j<P_; j++) sum += Math.Max(0,headsLocal[baseIndex+j]);
                        hungry[s]=sum;
                    }
                }
            }
            data.Add(hungry);
            bool hasLit = lit?.Length == heads.Length;
            if (hasLit) data.Add(lit);
            else
            {
                var initial=new double[S];
                if (S > 0)
                {
                    var lit0=Values(h["lit0"]);
                    if (lit0 != null) for(int s=0;s<S;s++)initial[s]=NativeWorld.NumberAt(lit0,s);
                    else for(int s=0;s<S;s++)initial[s]=.30;
                }
                data.Add(initial);
            }
            if (unrest?.Length != N && unrest?.Length != S) unrest = null;
            data.Add(unrest);
            data.Add(spending);
            data.Add(works);
            data.Add(Values(p["spendRing"]));
            data.Add(Values(state["nations"]["treasury"]));
            foreach (var field in FeedAndPinFields)
            {
                var group=p[field];
                foreach (var k in Feeds) data.Add(Values(group[k]));
            }
            var result = WeeklyProgress.Run(new JObject {
                ["N"]=N, ["S"]=S, ["P"]=P, ["U"]=unrest?.Length ?? 0, ["week"]=date.Week,
                ["weeks"]=p["spendWeeks"], ["hasLit"]=hasLit, ["out"]=spending!=null, ["works"]=works!=null,
                ["defaults"]=defaults?.Count > Scalar.Integer(p["defSeen"]) ? defaults : null, ["seen"]=p["defSeen"],
                ["player"]=Scalar.OptionalInteger(setup?["player"]) ?? -1, ["difficulty"]=Scalar.OptionalInteger(setup?["difficulty"]) ?? 0
            },data);
            {
                // Same evaluation order as Install(data, Feeds.Select(k => f[k]).Concat(new[]{...})):
                // the trailing pair is read eagerly first, feeds lazily one by one.
                var ring=p["spendRing"];
                var spend13=p["spend13"];
                int slot=0;
                foreach (var k in Feeds) InstallAt(data,slot++,f[k]);
                InstallAt(data,slot++,ring);
                InstallAt(data,slot,spend13);
            }
            p["spendWeeks"]=result["weeks"];
            foreach (var d in result["defaults"])
            {
                int n=Scalar.Integer(d["n"]);
                Mark(n,Scalar.Text(d["kind"]));
                if (d["count"] == null) continue;
                int count=Scalar.Integer(d["count"]);
                if (count == 1)
                {
                    w.Column<int>(p["restlessUntil"])[n]=Scalar.Integer(d["until"]);
                    Alert(n,"creditors-restless","weeksLeft",520);
                    continue;
                }
                Loss(n,"receivership",count,Factor("defaults_10y",count));
                if (Scalar.Flag(d["end"])) End(n,"receivership");
                else
                {
                    StartCommission(w,n,Scalar.Integer(d["until"]));
                    Alert(n,"receivership","until",w.Column<int>(p["commissionUntil"])[n]);
                }
            }
            if (defaults != null) p["defSeen"]=defaults.Count;
            var danger=w.Column<byte>(p["danger"]);
            var fallen=w.Column<byte>(f["regimeFell"]);
            var dangerResult=result["danger"];
            for (int n=0; n<N; n++)
            {
                if (fallen[n] != 0)
                {
                    fallen[n]=0;
                    Fall(n,At(f["regimeHow"],n));
                }
                byte current=(byte)dangerResult[n];
                if (current!=0 && danger[n]==0) Alert(n,"regime-danger","unrest",At(f["unrest"],n));
                danger[n]=current;
            }
            var previous=w.Column<int>(p["lastOwner"]);
            foreach (int s in result["changed"].Values<int>())
            {
                Mark(previous[s],"state_lost");
                previous[s]=owners[s];
            }
        }

        void Accumulate()
        {
            var v=state["verdict"];
            var acc=v["acc"];
            var year=p["yearAcc"];
            var data=new WeeklyProgress.Columns(Accounts);
            data.Add(owners);
            data.Add(Values(state["nations"]["par"]) ?? Enumerable.Repeat(1.0,N).ToArray());
            var goods=new double[Scalar.Integer(state["dims"]["nGoods"])];
            int next=0;
            foreach (var row in w.Data["goods"]["rows"])
            {
                string kind=Scalar.Text(row["kind"]);
                goods[next++]=kind=="freight" || kind=="service" ? 0 : 1;
            }
            data.Add(goods);
            data.Add(Values(state["markets"]["price"]));
            data.Add(Values(state["flows"]["made"]));
            data.Add(Values(state["services"]["sold"]));
            var feed=p["feed"];
            foreach (string k in ScoreFeedFields)
                data.Add(Values(feed[k]));
            var columns=scoreColumns ?? (scoreColumns=new List<JToken>());
            columns.Clear();
            foreach (var k in Financial) columns.Add(acc[k]);
            foreach (var k in Annual) columns.Add(year[k]);
            for (int i=0;i<columns.Count;i++) data.Add(Values(columns[i]));
            var result=WeeklyProgress.Run(new JObject {
                ["score"]=true, ["N"]=N, ["S"]=S, ["G"]=state["dims"]["nGoods"], ["K"]=v["nSv"],
                ["weeks"]=acc["weeks"], ["yearWeeks"]=year["weeks"], ["close"]=date.WeekOfYear==51
            },data);
            for (int i=0;i<columns.Count;i++) InstallAt(data,i,columns[i]);
            columns.Clear();
            acc["weeks"]=result["weeks"];
            year["weeks"]=result["yearWeeks"];
            foreach (var mark in result["marks"]) Mark(Scalar.Integer(mark[0]),Scalar.Text(mark[1]));
        }
    }
}
```