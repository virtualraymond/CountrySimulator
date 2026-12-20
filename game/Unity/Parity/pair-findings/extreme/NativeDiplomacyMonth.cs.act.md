# NativeDiplomacyMonth.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeDiplomacyMonth.cs`
- JavaScript reference: `core/politics/diplomacy.js`
- Model: claude-opus-5-5 (high effort); 23826 tokens in, 18059 out, about $0.46
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked from largest to smallest expected gain. All speedups are estimates and unmeasured.

1. **`Borders`: memoise `states.IndexOf` per distinct state id** (algorithmic complexity). Each leg called `IndexOf` twice. If that call is a linear scan, the cost is O(legs × states). The new per-call `Dictionary<string,int>` (ordinal keys) cuts this to one `IndexOf` per distinct id. `t["states"]` is now looked up once, not per leg. Null ids still go straight to `IndexOf`. Estimate: **5–50× on `Borders`** if `IndexOf` scans; about 1× if it is already hashed.
2. **`Missions` payment loop: hoist invariant work out of the k/p loops** (hot-path restructuring and allocations). The original redid the following on every payment and every profession: `w.Column<double>` lookups (treasury, cash, incomeAcc, treasuryOut, spendWeek, spendTotal, spendMonth), the `state["flows"]` / `state["fiscal"]` token lookups, `Scalar.Integer(order["payments"])`, the `new double[np]` allocation, the `Read(heads)` calls and the LINQ `Sum`. Now:
   - The weights and their sum are computed once per order.
   - The sum uses a sequential loop starting at 0, the same order as `Enumerable.Sum`.
   - All of this only runs when the original loop would run at all.
   - The per-profession write order (treasury, then cash, then incomeAcc, then treasuryOut) and the per-payment fiscal writes are unchanged.
   
   Estimate: **3–10× on the payment section**.
3. **`Capital` fallback loop: hoist `Scalar.Integer(state["dims"]["nStates"])` and `state["states"]["nation"]`** (hot-path hoisting). These were evaluated on every iteration. They are now read once, and only when the loop body would run. Estimate: **2–4× on that loop**.
4. **Remove LINQ, lambdas and enumerator chains in `Month` and `Missions`** (allocations). Affected spots:
   - `Skip/Select` for pending defaults.
   - The `Select` calls for wars, warPts, memory and commissions.
   - `Enumerable.Range` for sender heads.
   - The keep-filter `Select` over `Values<int>()`.
   
   All become plain loops with the same evaluation order. The same JArray add path is used, so parented tokens are still cloned and nulls still become null JValues. Estimate: **1.2–2× on packet building**.
5. **`Borders` road/rail check: replace the `modes.Any(lambda)` closure with an indexed loop** (allocations). `Scalar.Text` is now called once per mode instead of up to twice. Estimate: **about 1.5× on the per-leg filter**.
6. **Tariff-war alerts: replace `foreach(int n in new[]{a,b})` with two direct calls** (allocations). Arguments and their order are the same. Removes one array allocation per war start. The gain is negligible.

## Risks

None of the changes above should alter results. They rely on three assumptions:
- `IndexOf`, `Scalar.Text` and `Read` are pure.
- `w.Column<double>` returns the same backing array within one order. The original's in-place writes already depend on this.
- No aliasing hazard: the interleaved write order is preserved anyway.

Larger changes left out because they need other files:
- **Cache `Borders` across months** and invalidate it on state transfer, as the JS `WeakMap` and `onTransfer` do. This needs a hook in the transfer code.
- **Scan the `embassy` column once per row**, using its known element type instead of calling `D("embassy", i)` N² times. This needs the column type and `D` semantics from the other partial file.
- **Precompute a hashed id→index table** in `Tables`.
- **Make `Embargo(a,b)` a precomputed pair set.** It is defined in another file.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeDiplomacy
    {
        static readonly string[] KeepKeys={"commissions","memory"};

        public static void Run(NativeWorld w,JArray reasons,JObject scratch,int weeks)
            => new NativeDiplomacy(w,reasons,scratch).Month(weeks);

        static byte[] Pack(Array values)
        {
            var bytes=new byte[Buffer.ByteLength(values)];
            Buffer.BlockCopy(values,0,bytes,0,bytes.Length);
            return bytes;
        }
        byte[] Enc(string key) => d[key] is JObject m?Pack(w.Column(m)):null;
        JArray Values(JToken marker) => marker is JObject ? NativeWorld.NumericRows(w.Column(marker)) :
            marker as JArray ?? new JArray();
        void Apply(string key,JToken bytes)
        {
            var source=(byte[])bytes;
            Buffer.BlockCopy(source,0,w.Column(d[key]),0,source.Length);
        }
        static bool LandMode(JArray modes)
        {
            for(int k=0;k<modes.Count;k++)
            {
                string m=Scalar.Text(modes[k]);
                if(m=="road" || m=="rail") return true;
            }
            return false;
        }
        public static byte[] Borders(NativeWorld w)
        {
            var t=Tables(w);
            var states=t["states"];
            int n=t["nations"].Count;
            var borders=new byte[n*n];
            var owner=w.Column(w.State["states"]["nation"]);
            var cache=new Dictionary<string,int>(StringComparer.Ordinal);
            int Index(string id)
            {
                if(id==null) return states.IndexOf(id);
                if(!cache.TryGetValue(id,out int k)){k=states.IndexOf(id);cache[id]=k;}
                return k;
            }
            foreach(var leg in t.Rows("legs"))
            {
                if(!(leg["modes"] is JArray modes) || !LandMode(modes)) continue;
                int s=Index(Scalar.Text(leg["from"])),u=Index(Scalar.Text(leg["to"]));
                if(s<0 || u<0) continue;
                int a=NativeWorld.IntegerAt(owner, s),b=NativeWorld.IntegerAt(owner, u);
                if(a>=0 && b>=0 && a!=b) borders[a*n+b]=borders[b*n+a]=1;
            }
            return borders;
        }
        int Capital(int n)
        {
            string id=Scalar.Text(tables["nations"][n]["capital"]);
            int cap=id==null?-1:tables["states"].IndexOf(id);
            if(cap>=0) return cap;
            int nStates=Scalar.Integer(state["dims"]["nStates"]);
            if(nStates>0)
            {
                var owner=state["states"]["nation"];
                for(int s=0;s<nStates;s++) if(Read(owner,s)==n) return s;
            }
            return -1;
        }
        void Missions(int weeks)
        {
            if(!(d["embassy"] is JObject)) return;
            var senders=new JArray(); var missions=new JArray();
            var h=state["households"];
            int np=w.Column(h["cash"]).Length/Scalar.Integer(state["dims"]["nStates"]);
            int prof=Array.IndexOf(state["labour"]?["profIds"]?.Values<string>().ToArray() ?? Array.Empty<string>(),"professionals");
            var headsTok=h["heads"];
            for(int a=0;a<N;a++)
            {
                bool sent=false;
                for(int b=0;b<N;b++)
                {
                    int i=a*N+b;
                    if(D("embassy",i)==0) continue;
                    if(!sent)
                    {
                        int cap=Capital(a);
                        var sender=new JObject{["a"]=a,["cap"]=cap,["cash"]=Read(nations["treasury"],a),
                            ["output"]=Read(politics["weekOutput"],a)};
                        if(cap>=0 && (prof<0 || prof>=np))
                        {
                            var heads=new JArray();
                            for(int p=0;p<np;p++) heads.Add(Read(headsTok,cap*np+p));
                            sender["heads"]=heads;
                        }
                        senders.Add(sender); sent=true;
                    }
                    missions.Add(new JObject{["a"]=a,["b"]=b,["from"]=D("embassyFrom",i),["rel"]=D("rel",i),
                        ["stall"]=D("embassyStall",i),["earned"]=D("goodwill",i),["reverse"]=D("goodwill",b*N+a),
                        ["embargo"]=Embargo(a,b)});
                }
            }
            var wars=new JArray();
            foreach(var x in d["wars"]) wars.Add(new JArray(x["a"],x["b"]));
            var packet=new JObject{["weeks"]=weeks,["week"]=week,["senders"]=senders,["missions"]=missions,
                ["wars"]=wars};
            foreach(var order in Embassies.Run(packet,tables)["orders"])
            {
                int a=Scalar.Integer(order["a"]),b=Scalar.Integer(order["b"]),cap=Scalar.Integer(order["cap"]),i=a*N+b;
                double cost=Scalar.Real(order["cost"]);
                int payments=Scalar.Integer(order["payments"]);
                if(payments>0 && cost>0)
                {
                    var weights=new double[np];
                    if(prof>=0 && prof<np) weights[prof]=1;
                    else for(int p=0;p<np;p++) weights[p]=Math.Max(0,Read(headsTok,cap*np+p));
                    double sum=0;
                    for(int p=0;p<np;p++) sum+=weights[p];
                    if(sum<=0) weights[0]=sum=1;
                    var treasury=w.Column<double>(nations["treasury"]);
                    var cash=w.Column<double>(h["cash"]);
                    var income=w.Column<double>(h["incomeAcc"]);
                    double[] outgoing=state["flows"]?["treasuryOut"] is JObject outTok?w.Column<double>(outTok):null;
                    double[] spendWeek=null,spendTotal=null,spendMonth=null;
                    bool fiscal=false;
                    if(state["fiscal"] is JObject f)
                    {
                        fiscal=true;
                        spendWeek=w.Column<double>(state["flows"]["spendWeek"]);
                        spendTotal=w.Column<double>(f["spendTotal"]);
                        spendMonth=w.Column<double>(f["spendMonth"]);
                    }
                    int line=a*18+17;
                    for(int k=0;k<payments;k++)
                    {
                        for(int p=0;p<np;p++) if(weights[p]>0)
                        {
                            int j=cap*np+p;
                            double amt=cost*(weights[p]/sum);
                            treasury[a]-=amt;
                            cash[j]+=amt;
                            income[j]+=amt;
                            if(outgoing!=null) outgoing[a]+=amt;
                        }
                        if(fiscal)
                        {
                            spendWeek[line]+=cost;
                            spendTotal[line]+=cost;
                            spendMonth[a]+=cost;
                        }
                    }
                }
                Set("goodwill",i,Scalar.Real(order["earned"]));
                if(order["rel"]!=null){Set("rel",i,Scalar.Real(order["rel"]));Set("rel",b*N+a,Scalar.Real(order["rel"]));}
                Set("embassyStall",i,Scalar.Integer(order["stall"]));
                if(Scalar.Flag(order["notify"])) Reason(a,"embassy_stall",b,cost);
                if(!string.IsNullOrEmpty(Scalar.Text(order["why"]))){Set("embassyStall",i,0);EndEmbassy(a,b,Scalar.Text(order["why"]));}
            }
        }
        void Month(int weeks)
        {
            var first=DiplomaticMonth.Run(new JObject{["stage"]="hegemon",["output"]=Values(nations["outputYear"]),
                ["par"]=Values(nations["par"])},tables);
            d["hegemon"]=first["hegemon"];
            Missions(weeks);
            var embargoes=new JArray();
            foreach(var o in state["trade"]?["overrides"] as JArray ?? new JArray())
                if(Scalar.Text(o["kind"])=="embargo" && Scalar.Integer(o["until"])>week)
                {
                    int a=tables["nations"].IndexOf(Scalar.Text(o["nation"])),b=tables["nations"].IndexOf(Scalar.Text(o["target"]));
                    if(a>=0 && b>=0) embargoes.Add(new JArray(a,b));
                }
            var credit=state["credit"];
            var defaults=credit?["defaults"] as JArray ?? new JArray();
            var pending=new JArray();
            for(int k=Math.Max(0,Scalar.Integer(d["defaultsSeen"]));k<defaults.Count;k++) pending.Add(defaults[k]["nation"]);
            var bonds=new JArray(); var loans=new JArray();
            foreach(var b in credit?["bonds"] as JArray ?? new JArray())
                if(Scalar.Text(b["holderType"])=="bank" && Scalar.Integer(b["holder"])!=Scalar.Integer(b["issuer"]))
                    bonds.Add(new JArray(b["holder"],b["issuer"],Scalar.Real(b["face"])>0));
            if(pending.Count>0) foreach(var l in credit["loans"] as JArray ?? new JArray())
                if(Scalar.Integer(l["bType"])==4 && Scalar.Integer(l["bank"])!=Scalar.Integer(l["bId"])) loans.Add(new JArray(l["bank"],l["bId"]));
            var hits=new JArray();
            foreach(var x in d["warPts"]) hits.Add(new JArray(x["importer"],x["exporter"]));
            var input=new JObject{["stage"]="relations",["weeks"]=weeks,["week"]=week,["player"]=player,
                ["hegemon"]=d["hegemon"],["rel"]=Enc("rel"),["target"]=Enc("relTarget"),["ally"]=Enc("ally"),
                ["agree"]=Enc("agree"),["strained"]=Enc("strained"),["border"]=Pack(Borders(w)),["goodwill"]=Enc("goodwill"),
                ["controls"]=Values(state["banks"]?["controls"]),["bonds"]=bonds,["loans"]=loans,["pending"]=pending,
                ["embargoes"]=embargoes,["memory"]=d["memory"],["commissions"]=d["commissions"],["wars"]=d["wars"],
                ["hits"]=hits,
                ["tariff"]=Values(nations["tariffLevel"]),
                ["levels"]=nations["tariffImp"] is JObject imp?Pack(w.Column(imp)):null,
                ["prevTariff"]=Values(d["prevTariff"]),["prevProtect"]=d["prevProtect"]};
            var r=DiplomaticMonth.Relations(input,tables,year);
            Apply("rel",r["rel"]); Apply("relTarget",r["target"]);
            foreach(var x in r["lapses"])
            {
                int a=Scalar.Integer(x[0]),b=Scalar.Integer(x[1]); string kind=Scalar.Text(x[2]),act=Scalar.Text(x[3]);
                if(act=="lapse") Agreement(a,b,kind,act);
                else
                {
                    if(act=="alert") Alert(new JObject{["kind"]="agreement-strained",["nation"]=Id(a),["with"]=Id(b),["agreement"]=kind});
                    Set("strained",a*N+b,act=="clear"?0:1);
                }
            }
            foreach(var p in r["policy"])
            {
                int a=Scalar.Integer(p["a"]);
                Set("prevTariff",a,Scalar.Integer(p["level"])); d["prevProtect"][a]=p["protect"];
                foreach(var x in p["starts"])
                {
                    int b=Scalar.Integer(x[0]);
                    ((JArray)d["wars"]).Add(new JObject{["a"]=a,["b"]=b,["good"]=x[1],["since"]=week,
                        ["rounds"]=0,["lastMove"]=week,["lastA"]=-999,["lastB"]=-999});
                    Alert(new JObject{["kind"]="tariff-war",["nation"]=Id(a),["with"]=Id(b)});
                    Alert(new JObject{["kind"]="tariff-war",["nation"]=Id(b),["with"]=Id(b==a?b:a)});
                    Reason(a,"war_start",b,Scalar.Real(x[2]),Factor("trade_share",x[2]));
                    if(player==b && (politics==null || Scalar.OptionalInteger(politics["eventsOff"])==0))
                        Card("T03",b,new JObject{["with"]=a},"situation");
                }
            }
            foreach(var x in r["moves"]) Retaliate(Scalar.Integer(x[0]),Scalar.Integer(x[1]),Scalar.Integer(x[2]));
            foreach(var x in r["defaults"])
            {
                Memory(Scalar.Integer(x[0]),Scalar.Integer(x[1]),-30,520,"default");
                Card("P5_DEFAULT",Scalar.Integer(x[0]),new JObject{["debtor"]=x[1]});
            }
            if(credit?["defaults"]!=null) d["defaultsSeen"]=defaults.Count;
            Claims();
            var memoryRows=new JArray();
            foreach(var m in d["memory"]) memoryRows.Add(new JArray(m["start"],m["fade"]));
            var commissionRows=new JArray();
            foreach(var c in d["commissions"]) commissionRows.Add(c["until"]);
            var close=DiplomaticMonth.Run(new JObject{["stage"]="close",["week"]=week,["rel"]=Enc("rel"),
                ["prev"]=Enc("lendPrev"),["embargoes"]=embargoes,
                ["memory"]=memoryRows,
                ["commissions"]=commissionRows},tables);
            foreach(string key in KeepKeys)
            {
                var old=d[key];
                var kept=new JArray();
                foreach(int i in close[key].Values<int>()) kept.Add(old[i]);
                d[key]=kept;
            }
            foreach(var x in close["flips"])
            {
                int a=Scalar.Integer(x[0]),b=Scalar.Integer(x[1]),open=Scalar.Integer(x[2]),i=a*N+b;
                Set("lendPrev",i,open);
                Reason(a,open!=0?"lend_open":"lend_closed",b,D("rel",i),Factor("relations",D("rel",i)));
            }
            Array.Clear(w.Column(d["tariffMonth"]),0,N);
        }
    }
}
```