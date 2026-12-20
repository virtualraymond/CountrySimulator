# NativeInvestmentAudit.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeInvestmentAudit.cs`
- JavaScript reference: `core/finance/buildAudit.js`
- Model: claude-opus-5-5 (high effort); 6208 tokens in, 14845 out, about $0.32
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Hot-path restructuring / algorithmic (Scan): O(S²) → O(S).** `w.Column<int>(w.State["states"]["nation"])` was evaluated once per state. It is now evaluated once per scan, and only when there is at least one state, as before. `t["states"].Count` and `t["goods"].Count` are hoisted out of the loops. `t["goods"]` is first touched only when an owned state is found, as before. If `Column` materialises or converts the column on each call, this is the dominant cost. Estimated 10–100× on `Scan` for realistic state counts (unmeasured; about 2–3× if `Column` is already cached).

2. **Allocations / data layout (Inspect, called per candidate).** The LINQ pipeline (`Where`/`Select`/`Distinct`/`ToArray`/`Contains`) is replaced by a reused `List<int>` buffer with an order-preserving linear dedupe. Each local good is found with a single `TryGetValue` instead of `ContainsKey` followed by the indexer. The "skip active outputs" flag is hoisted out of the loop. No `JArray` is built when there are no hits. Estimated 3–8× on `Inspect` (unmeasured).

3. **Caching / data layout (Scan, Inspect, Record).** Good ids from `Scalar.Text(t["goods"][g]["id"])` and fallback base prices from `Scalar.OptionalReal(...basePrice)??1` are cached per good on first use. State id tokens and strings are cached per state. This removes repeated JToken string-key lookups and parsing across states and calls. Estimated 1.5–3× on the affected paths (unmeasured).

4. **Data layout (caps).** The `Dictionary<int,Dictionary<int,string>>` keyed by state is replaced by an array indexed by state, with a bounds check that preserves the "not found → return" behaviour. Estimated 1.1–1.3× on `Inspect`'s early exit (unmeasured).

5. **Possible-outputs build (first call per type).** `Concat`/`Distinct` chains are replaced by a `HashSet` plus `List`, keeping first-occurrence order. This removes nested enumerator chains. Estimated 2× on a one-off per type (unmeasured).

6. **Allocations (Record, JObject path).** The key arrays allocated on every call become `static readonly`. `c["perUnit"]` and `c[key]` are each looked up once instead of two to six times. Estimated 1.3–2× on `Record` (unmeasured).

7. **Allocations (Summary.View).** The LINQ `Select` closures are replaced by plain loops. Estimated 1.1–1.3× on view building (unmeasured).

## Risks

- **Hit goods added via `JContainer.Add(object)`.** They are deliberately added through `Add((object)value)` so a null id produces exactly the same `JValue` as the original `new JArray(IEnumerable)` path. No behaviour change.
- **Caches assume static data.** The caches assume `GameTables` contents (good ids, base prices, state ids) do not change during an audit's lifetime. They come from `NativeData.Tables(w.Data)`, which is static data. If tables could be mutated mid-audit, cached values would be stale.
- **Call ordering.** The order of `recipes.ForType`/`recipes.Find` calls relative to reading `recipe.Outputs` differs slightly when building the possible-outputs list. Results are identical as long as those calls are side-effect free, which they appear to be.

```csharp
using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class NativeInvestmentAudit
    {
        // Retain only the values shown in Returns. Never retain the bid
        // itself, whose repricing delegate closes over the planning world.
        internal sealed class Entry
        {
            internal string State,Type,Reason;
            internal string[] Goods;
            internal int? Leg;
            internal double Exp,Cost,Time,Variation,Score;
            internal double? Prior;
            internal bool Selected,Ranked;
            internal double Earnings,Output,Price,Industry,Shortage,Divisor;
            internal PrivateQuotes.Quote Quote;
            internal JObject View()
            {
                var row=new JObject { ["state"]=State,["type"]=Type,["goods"]=new JArray(Goods??Array.Empty<string>()),
                    ["why"]=Reason,["selected"]=Selected };
                row["funding"]=new JObject { ["available"]=Quote.Available,["equity"]=Quote.Equity,["loan"]=Quote.Debt,
                    ["rate"]=Quote.Lender?.Rate,["missing"]=Quote.Missing,["size"]=Quote.Size };
                if(Ranked)row["priority"]=new JObject { ["score"]=Score,["earnings"]=Earnings,["output"]=Output,
                    ["price"]=Price,["industry"]=Industry,["shortage"]=Shortage,["divisor"]=Divisor,["variation"]=Variation };
                if(Leg.HasValue)row["leg"]=Leg.Value;
                row["exp"]=Exp;row["cost"]=Cost;row["ret"]=Quote.Return;row["T"]=Time;row["hurdle"]=Quote.Hurdle;
                if(Prior.HasValue)row["prior"]=Prior.Value;
                return row;
            }
        }

        internal sealed class Summary
        {
            internal int Nation,Week;
            internal string Why;
            internal readonly List<Entry> Ranking=new List<Entry>();
            internal readonly List<(string State,string Type,string Good,string Why)> Excluded=new();
            internal JObject View()
            {
                var rank=new JArray();
                for(int i=0;i<Ranking.Count;i++) rank.Add(Ranking[i].View());
                var excl=new JArray();
                for(int i=0;i<Excluded.Count;i++)
                {
                    var x=Excluded[i];
                    excl.Add(new JObject { ["state"]=x.State,["type"]=x.Type,["good"]=x.Good,["why"]=x.Why });
                }
                var result=new JObject { ["week"]=Week,["ranking"]=rank,["excluded"]=excl };
                if(Why!=null)result["why"]=Why;
                result["nation"]=Nation;
                return result;
            }
        }
        readonly Summary summary;
        internal bool Deferred=>summary!=null;
        readonly NativeWorld w;
        readonly JObject scratch;
        readonly int n;
        readonly bool preview;
        readonly Recipes recipes;
        readonly GameTables t;
        readonly JArray ranking=new JArray(), excluded=new JArray();
        // caps indexed by state; null entry = no capped goods in that state.
        Dictionary<int,string>[] caps=Array.Empty<Dictionary<int,string>>();
        readonly Dictionary<string,int[]> possible=new Dictionary<string,int[]>();
        sealed class Match { public JArray Goods; public double? Prior; }

        // Per-state / per-good caches of immutable table data.
        JToken[] stateIdTok=Array.Empty<JToken>();
        string[] stateIdText=Array.Empty<string>();
        bool[] stateIdTextSet=Array.Empty<bool>();
        string[] goodIds; bool[] goodIdSet;
        double[] goodBase; bool[] goodBaseSet;
        readonly List<int> activeBuf=new List<int>(8);
        static readonly string[] CopyKeys={"funding","priority","leg"};
        static readonly string[] UnitKeys={"exp","cost","ret","T","hurdle"};

        NativeInvestmentAudit(NativeWorld world,JObject buffer,int nation,bool isPreview)
        {
            w=world; scratch=buffer; n=nation; preview=isPreview;
            t=NativeData.Tables(w.Data); recipes=Recipes.Shared(t);
#if !LEDGER_PARITY
            if(!preview && world.LiveAccounts)summary=new Summary { Nation=n,Week=Scalar.Integer(w.State["week"]) };
#endif
            Scan(n);
        }
        public static NativeInvestmentAudit Begin(NativeWorld w,JObject scratch,int n,string source)
        {
            if (source!="preview" && (source!="owners" || Scalar.OptionalInteger(w.State["setup"]?["player"])!=n)) return null;
            var audit=new NativeInvestmentAudit(w,scratch,n,source=="preview");
            scratch.RemoveAnnotations<NativeInvestmentAudit>();
            scratch.AddAnnotation(audit);
            return audit;
        }

        void EnsureStateCaches(int nStates)
        {
            if(caps.Length<nStates) Array.Resize(ref caps,nStates);
            if(stateIdTok.Length<nStates) Array.Resize(ref stateIdTok,nStates);
            if(stateIdText.Length<nStates)
            {
                Array.Resize(ref stateIdText,nStates);
                Array.Resize(ref stateIdTextSet,nStates);
            }
        }
        void EnsureGoodCaches(int nGoods)
        {
            if(goodIds==null || goodIds.Length<nGoods)
            {
                goodIds=new string[nGoods]; goodIdSet=new bool[nGoods];
                goodBase=new double[nGoods]; goodBaseSet=new bool[nGoods];
            }
        }
        string GoodId(int g)
        {
            if(!goodIdSet[g]){ goodIds[g]=Scalar.Text(t["goods"][g]["id"]); goodIdSet[g]=true; }
            return goodIds[g];
        }
        double FallbackBase(int g)
        {
            if(!goodBaseSet[g]){ goodBase[g]=Scalar.OptionalReal(t["goods"][g]["basePrice"])??1; goodBaseSet[g]=true; }
            return goodBase[g];
        }
        JToken StateIdToken(int s)
        {
            if((uint)s<(uint)stateIdTok.Length)
            {
                var v=stateIdTok[s];
                if(v==null) stateIdTok[s]=v=t["states"][s]["id"];
                return v;
            }
            return t["states"][s]["id"];
        }
        string StateIdText(int s)
        {
            if((uint)s<(uint)stateIdText.Length)
            {
                if(!stateIdTextSet[s]){ stateIdText[s]=Scalar.Text(t["states"][s]["id"]); stateIdTextSet[s]=true; }
                return stateIdText[s];
            }
            return Scalar.Text(t["states"][s]["id"]);
        }

        public void Scan(int h)
        {
            var markets=w.State["markets"];
            double[] bases=markets["base"] is JObject?w.Column<double>(markets["base"]):null;
            var prices=w.Column<double>(markets["price"]);
            int nStates=t["states"].Count;
            EnsureStateCaches(nStates);
            if(nStates<=0) return;
            var nation=w.Column<int>(w.State["states"]["nation"]);
            int nGoods=-1;
            for (int s=0;s<nStates;s++)
            {
                if (nation[s]!=h) continue;
                if(nGoods<0){ nGoods=t["goods"].Count; EnsureGoodCaches(nGoods); }
                var ids=caps[s];
                int row=s*nGoods;
                for (int g=0;g<nGoods;g++)
                {
                    int i=row+g;
                    double b=bases!=null?bases[i]:FallbackBase(g);
                    if (!(b>0 && prices[i]>=1.75*b*(1-1e-9))) continue;
                    if (ids==null) caps[s]=ids=new Dictionary<int,string>();
                    ids[g]=GoodId(g);
                }
            }
        }

        static void AppendOutputs(Recipe r,List<int> into,HashSet<int> seen)
        {
            if(r==null) return;
            var outs=r.Outputs;
            if(outs==null) return;
            foreach (var o in outs)
                if(!o.IsService && o.PerCapacity>0 && seen.Add(o.Index)) into.Add(o.Index);
        }
        static bool Has(List<int> list,int v)
        {
            for(int i=0;i<list.Count;i++) if(list[i]==v) return true;
            return false;
        }

        public void Inspect(int s,string type,Recipe recipe,JObject c,string why)=>Inspect(s,type,recipe,c,why,null);

        internal void Inspect(int s,string type,Recipe recipe,JObject c,string why,Entry entry)
        {
            if ((uint)s>=(uint)caps.Length) return;
            var local=caps[s];
            if (local==null) return;
            if (!possible.TryGetValue(type,out var list))
            {
                var acc=new List<int>(); var seen=new HashSet<int>();
                AppendOutputs(recipes.ForType(type),acc,seen);
                foreach (var row in t.Rows("methods"))
                    if(Scalar.Text(row["building"])==type) AppendOutputs(recipes.Find(Scalar.Text(row["id"])),acc,seen);
                possible[type]=list=acc.ToArray();
            }
            var active=activeBuf;
            active.Clear();
            if(recipe!=null)
            {
                var outs=recipe.Outputs;
                if(outs!=null)
                    foreach (var o in outs)
                        if(!o.IsService && o.PerCapacity>0 && !Has(active,o.Index)) active.Add(o.Index);
            }
            if(entry!=null)
            {
                int count=0;
                for(int k=0;k<active.Count;k++) if(local.ContainsKey(active[k])) count++;
                if(count==0) entry.Goods=Array.Empty<string>();
                else
                {
                    var goods=new string[count]; int j=0;
                    for(int k=0;k<active.Count;k++) if(local.TryGetValue(active[k],out var id)) goods[j++]=id;
                    entry.Goods=goods;
                }
            }
            else if(c!=null)
            {
                JArray hits=null;
                for(int k=0;k<active.Count;k++)
                    if(local.TryGetValue(active[k],out var id))
                    {
                        if(hits==null) hits=new JArray();
                        hits.Add((object)id);
                    }
                if(hits!=null) c.AddAnnotation(new Match {Goods=hits});
            }
            bool skipActive=c!=null || entry!=null;
            string reason=why??"different_output_method";
            for (int k=0;k<list.Length;k++)
            {
                int g=list[k];
                if (!local.TryGetValue(g,out var good)) continue;
                if (skipActive && Has(active,g)) continue;
                if(summary!=null)
                {
                    summary.Excluded.Add((StateIdText(s),type,good,reason));
                    continue;
                }
                excluded.Add(new JObject {["state"]=StateIdToken(s),["type"]=type,["good"]=good,
                    ["why"]=reason});
            }
        }
        public void Changed(JObject c,double ret)
        {
            var hit=c.Annotation<Match>();
            if (hit!=null && !hit.Prior.HasValue && ret!=Scalar.Real(c["perUnit"]["ret"])) hit.Prior=ret;
        }
        // Method switches affect the optional disk diagnostic, never the campaign's ranking.
        public void Switch(JObject it,string outcome) { }
        public void Record(JObject c,string reason,JObject details=null,bool started=false)
        {
            var hit=c.Annotation<Match>();
            var row=new JObject {["state"]=StateIdToken(Scalar.Integer(c["state"])),["type"]=c["type"],
                ["goods"]=hit?.Goods??new JArray(),["why"]=reason,["selected"]=started};
            for (int k=0;k<CopyKeys.Length;k++)
            {
                string key=CopyKeys[k];
                var v=c[key];
                if (v!=null) row[key]=v;
            }
            var perUnit=c["perUnit"];
            for (int k=0;k<UnitKeys.Length;k++)
            {
                string key=UnitKeys[k];
                var v=perUnit[key];
                if (v!=null) row[key]=v;
            }
            if (hit?.Prior!=null) row["prior"]=hit.Prior.Value;
            ranking.Add(row);
        }
        internal void Record(NativeInvestment.Bid bid,PrivateQuotes.Quote quote,double variation,double score,string why,bool selected=false)
        {
            if(summary==null){Record(bid.Report,why,null,selected);return;}
            var item=bid.Display;
            item.State=StateIdText(bid.State);
            item.Type=bid.Type;item.Reason=why;item.Selected=selected;item.Leg=bid.Leg;
            item.Quote=quote;item.Variation=variation;item.Score=score;
            item.Exp=bid.Project.Exp;item.Cost=bid.Project.Cost;item.Time=bid.Project.Time;
            summary.Ranking.Add(item);
        }
        public void Finish(string why=null)
        {
            if(summary!=null)
            {
                summary.Why=why;
                scratch.RemoveAnnotations<Summary>();
                scratch.AddAnnotation(summary);
                scratch.RemoveAnnotations<NativeInvestmentAudit>();
                return;
            }
            var result=new JObject {["week"]=w.State["week"],["ranking"]=ranking,["excluded"]=excluded};
            if (why!=null) result["why"]=why;
            if (preview) result["preview"]=true; else result["nation"]=n;
            scratch["ownerPlan"]=result;
            scratch.RemoveAnnotations<NativeInvestmentAudit>();
        }
    }
}
```