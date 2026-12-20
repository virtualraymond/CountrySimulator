# NativeForecastMarkets.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeForecastMarkets.cs`
- JavaScript reference: `core/finance/forecast.js`
- Model: claude-opus-5-5 (high effort); 11802 tokens in, 21581 out, about $0.48
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

The JavaScript reference (`core/finance/forecast.js`: `makeBook`, `queuedOf`, `v3Price`) does not cover anything in this C# file. `MarketViews` builds the market UI views. So the existing C# behaviour is the reference here, and every change keeps it exactly: same values, same summation order, same JSON token types, same insertion order.

## 1. Changes

All estimates are unmeasured. Largest expected gain first.

1. **`Food` / `Terms` column hoisting** (hot-path restructuring / data layout).
   - **Before:** `At(w, col, i)` called `w.Column(col)` and repeated `JObject` lookups (`h["foodFill"]`, `h["fE"]`, `nat[field+"Wk"]` with a string concat) once per population cell or per good.
   - **After:** a lazy `ColumnReader` resolves each column once, on first use. `s["week"]` and the nation id are also read lazily, once.
   - **Estimate:** ~2–10× on these sections if `w.Column` converts per call; ~1.3× if it is cached.
2. **Nation rank** (data layout / allocations).
   - **Before:** one `Dictionary<int,double>` per good, then LINQ `Count` and `Sum` over `.Values`.
   - **After:** owners map once to dense slots in first-appearance order. That is the dictionary's insertion and enumeration order, so the sum order is unchanged.
   - One flat `double[]` is filled in a single state-major pass, which reads `made` sequentially. Count and sum are plain loops over the slots.
   - **Estimate:** ~5–15× for this block.
3. **`markets.weekly`** (algorithmic / allocations).
   - **Before:** each of states×goods `Prices` calls ran `Skip` (linear on a `Queue`) and `Select`, plus an outer `SelectMany`.
   - **After:** the history is snapshotted to an array once and rows are filled directly. The token construction path is the same: `JValue(object)` with a boxed double.
   - **Estimate:** ~3–5×.
4. **`Local`** (allocations / hot path).
   - **Before:** `Array.GetValue` (slow, reflective boxing) per element, through a capturing closure.
   - **After:** a static helper with typed fast paths for `double[]`, `float[]`, `int[]`, `long[]` and `bool[]`. It still calls `new JValue((object)x)`, so token types and stored values are identical. Any other array type, or `null`, falls back to the original code.
   - **Estimate:** ~2–3× per column.
5. **Shortage causes / losses** (allocations / LINQ).
   - **Before:** per lossy cell, `Where().ToArray()`, `FirstOrDefault`, and a fresh empty `List` when there were no routes.
   - **After:** a single manual pass collects the first blocked route and the live routes into one reused list. The no-route case short-cuts to the same "No route" result.
   - The `Sum` calls stay `Enumerable.Sum` on the same elements in the same order. This keeps the numeric semantics identical whatever the field types of `TradeRow` are.
   - **Estimate:** ~2–4×.
6. **`Makers`** (algorithmic).
   - **Before:** `rows[g].FirstOrDefault(type match)` did a linear scan with `JObject` and `Scalar.Text` per probe.
   - **After:** a per-good `Dictionary<string,JObject>` with ordinal keys, the same as `==`. The list order is preserved for the stable `OrderByDescending`.
   - **Estimate:** ~2–5× when there are many methods.
7. **Outliner goods loop and minor items** (hoisting / allocations).
   - `t["goods"]` and `t.Has("services")` are hoisted out of the per-good loop.
   - `states` is built without `Enumerable.Range/Where`.
   - The capturing local functions are replaced by static helpers.
   - **Estimate:** ~1.1–1.5×.

## 2. Risks

These are assumptions the changes rely on, not intended behaviour changes:

1. **`Food` / `Terms` caching:** assumes `w.Column(token)` returns the same contents on repeated calls within one `Read`. Nothing in `Read` mutates world state. The first call still happens at the same point, including when it throws.
2. **Nation rank:** relies on the `Dictionary` enumerating in insertion order when there are no removals, which is what the original `Sum` and `Count` iterated.
   - Each owner's total gets the same additions in the same order, so the values are unchanged.
   - Only the loop order changed. If `made` were too short, an `IndexOutOfRangeException` is still thrown before `marketUI` is written, but at a different good/state.
3. **`Makers`:** relies on `Scalar.Text` of a `JValue` string returning that string, which the original comparison already assumed.

Otherwise none.

## 3. Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class MarketViews
    {
        readonly Queue<float[]> history=new Queue<float[]>();
        // Campaign views consume the same immutable price sample each week.
        // Refill only the slot that has aged out of the 52-week window.
        public float[] LatestPrices { get; private set; }
        public void Record(NativeWorld w,int n,JObject scratch,JArray reasons)
        {
            var source=w.Column<double>(w.State["markets"]["price"]);
            var sample=history.Count==52?history.Dequeue():null;
            if(sample?.Length!=source.Length)sample=new float[source.Length];
            for(int i=0;i<source.Length;i++)sample[i]=(float)source[i];
            history.Enqueue(sample);
            LatestPrices=sample;
        }

        public JArray Prices(int index,int weeks=52) =>
            new JArray(history.Skip(Math.Max(0,history.Count-weeks)).Select(row=>(double)row[index]));

        internal static JObject[] Services(GameTables tables) =>
            (tables.Has("services") ? tables.Rows("services") :
                tables.Rows("goods").Where(x=>Scalar.Text(x["kind"]) is "freight" or "service")).ToArray();

        static bool Blocked(TradeRow r) => !string.IsNullOrEmpty(r.Blocked);

        // Same tokens as new JValue(data.GetValue(i)): JValue(object) with the boxed element.
        static JArray Local(int[] states,Array data,int stride)
        {
            var list=new JArray();
            switch (data)
            {
                case double[] d:
                    foreach (int state in states)
                    {
                        int end=(state+1)*stride;
                        for (int i=state*stride;i<end && i<d.Length;i++) list.Add(new JValue((object)d[i]));
                    }
                    return list;
                case float[] f:
                    foreach (int state in states)
                    {
                        int end=(state+1)*stride;
                        for (int i=state*stride;i<end && i<f.Length;i++) list.Add(new JValue((object)f[i]));
                    }
                    return list;
                case int[] a:
                    foreach (int state in states)
                    {
                        int end=(state+1)*stride;
                        for (int i=state*stride;i<end && i<a.Length;i++) list.Add(new JValue((object)a[i]));
                    }
                    return list;
                case long[] l:
                    foreach (int state in states)
                    {
                        int end=(state+1)*stride;
                        for (int i=state*stride;i<end && i<l.Length;i++) list.Add(new JValue((object)l[i]));
                    }
                    return list;
                case bool[] b:
                    foreach (int state in states)
                    {
                        int end=(state+1)*stride;
                        for (int i=state*stride;i<end && i<b.Length;i++) list.Add(new JValue((object)b[i]));
                    }
                    return list;
                default:
                    foreach (int state in states)
                        for (int i=state*stride;i<(state+1)*stride && i<data.Length;i++) list.Add(new JValue(data.GetValue(i)));
                    return list;
            }
        }

        public void Read(NativeWorld w,int n,string panel,JObject view)
        {
            // Navigate appends a selection separator even when no item is selected.
            if (panel?.StartsWith("ui/",StringComparison.Ordinal)==true) panel=panel.Split('|')[0];
            if (!string.IsNullOrEmpty(panel) && panel is not ("markets" or "ui/olmarket" or "ui/olgoods")) return;
            var t=NativeData.Tables(w.Data);
            var s=w.State;
            var owners=w.Column<int>(s["states"]["nation"]);
            int ownedCount=0;
            for (int i=0;i<owners.Length;i++) if (owners[i]==n) ownedCount++;
            var states=new int[ownedCount];
            for (int i=0,k=0;i<owners.Length;i++) if (owners[i]==n) states[k++]=i;
            int width=t["goods"].Count;
            var m=s["markets"];
            var stocks=s["stocks"];
            var price=w.Column<double>(m["price"]);
            var supply=w.Column<double>(m["supply"]);
            var demand=w.Column<double>(m["demand"]);
            if (panel!="markets")
            {
                var items=new JArray();
                if (string.IsNullOrEmpty(panel))
                {
                    view["outliner"] ??= new JObject();
                    view["outliner"]["goods"]=items;
                }
                else { view["commodities"]=items; view["sites"]=new JArray(); }
                if (states.Length==0) return;
                string capital=Scalar.Text(t["nations"][n]["capital"]);
                int cap=capital==null ? -1 : t["states"].IndexOf(capital);
                if (!states.Contains(cap)) cap=states[0];
                if (!string.IsNullOrEmpty(panel)) view["capital"]=t["states"][cap]["id"];
                var shelf=w.Column<double>(stocks["qty"]);
                var inputs=stocks["inQty"]==null?null:w.Column<double>(stocks["inQty"]);
                var store=w.Column<double>(stocks["store"]);
                var bases=w.Column<double>(m["base"]);
                var goodsTable=t["goods"];
                bool hasServices=t.Has("services");
                for (int g=0;g<width;g++)
                {
                    var good=goodsTable[g];
                    if (!hasServices && Scalar.Text(good["kind"]) is "service" or "freight") continue;
                    int idx=cap*width+g;
                    double sold=0,bought=0,stock=0;
                    foreach (int state in states)
                    {
                        int i=state*width+g;
                        sold+=supply[i]; bought+=demand[i]; stock+=shelf[i]+(inputs?[i]??0)+store[i];
                    }
                    items.Add(new JObject { ["id"]=good["id"], ["name"]=string.IsNullOrEmpty(Scalar.Text(good["name"]))?good["id"]:good["name"],
                        ["price"]=price[idx], ["base"]=bases[idx], ["supply"]=sold, ["demand"]=bought, ["stock"]=stock });
                }
                return;
            }

            var markets=new JObject();
            view["markets"]=markets;
            {
                // Same rows as Prices(state*width+g): the last 52 samples, oldest first.
                var hist=history.ToArray();
                int skip=Math.Max(0,hist.Length-52);
                var weekly=new JArray();
                foreach (int state in states)
                    for (int g=0;g<width;g++)
                    {
                        int index=state*width+g;
                        var row=new JArray();
                        for (int k=skip;k<hist.Length;k++) row.Add(new JValue((object)(double)hist[k][index]));
                        weekly.Add(row);
                    }
                markets["weekly"]=weekly;
            }
            string[] keys={"price","base","supply","demand","fill","band"};
            foreach (var field in keys) markets[field]=Local(states,w.Column(m[field]),width);
            var inventory=new JObject();
            var flows=s["flows"];
            void Stock(string name,JToken token)
            {
                if (token!=null && token.Type!=JTokenType.Null) inventory[name]=Local(states,w.Column(token),width);
            }
            Stock("shelf",stocks["qty"]); Stock("inputs",stocks["inQty"]); Stock("stores",stocks["store"]);
            Stock("spoiled",flows["spoiled"]); Stock("made",flows["made"]); Stock("pipeline",s["invest"]?["pipeline"]);

            var incoming=new Dictionary<int,List<TradeRow>>();
            var imports=new double[price.Length];
            var exports=new double[price.Length];
            foreach (var r in TradeRows.Get(w))
            {
                int src=r.Src, dst=r.Dst, good=r.Good;
                bool from=src>=0 && src<owners.Length && owners[src]==n, to=dst>=0 && dst<owners.Length && owners[dst]==n;
                if (to)
                {
                    int i=dst*width+good;
                    if (!incoming.TryGetValue(i,out var list)) incoming[i]=list=new List<TradeRow>();
                    list.Add(r);
                }
                if (Blocked(r) || !(r.Avg>0) || from==to) continue;
                if (from) exports[src*width+good]+=r.Avg.Value;
                else imports[dst*width+good]+=r.Avg.Value;
            }
            inventory["imports"]=Local(states,imports,width); inventory["exports"]=Local(states,exports,width);
            var losses=new JArray();
            var fill=w.Column<double>(m["fill"]);
            var live=new List<TradeRow>();
            for (int local=0;local<states.Length;local++)
            for (int g=0;g<width;g++)
            {
                int i=states[local]*width+g;
                double lost=demand[i]*Math.Max(0,1-fill[i]);
                if (!(lost>0) || lost<demand[i]*.005) continue;
                string cause;
                TradeRow blocked=null;
                if (!incoming.TryGetValue(i,out var routes) || routes.Count==0)
                {
                    cause="No route";
                }
                else
                {
                    live.Clear();
                    for (int k=0;k<routes.Count;k++)
                    {
                        var r=routes[k];
                        if (Blocked(r)) { if (blocked==null) blocked=r; }
                        else if (r.Flow>.01 || r.Target>.01 || r.Order>.01) live.Add(r);
                    }
                    double flow=live.Sum(r=>r.Flow), target=live.Sum(r=>r.Target), order=live.Sum(r=>r.Order);
                    cause=blocked!=null && flow<.01 ? "Blocked" : live.Count==0 ? "No route" :
                        order>.01 && live.Sum(r=>r.Bought)<order*.95 ? "Supply short" : target>.01 && flow<target*.9 ? "Growing" : "At capacity";
                }
                losses.Add(new JObject { ["state"]=local, ["g"]=g, ["lost"]=lost, ["worth"]=lost*price[i],
                    ["cause"]=cause, ["block"]=cause=="Blocked"?blocked.Blocked:null });
            }
            var output=new double[owners.Length];
            foreach (var b in s["buildings"])
            {
                int state=BuildingMetrics.StateOf(b);
                if (owners[state]==n) output[state]+=(WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Revenue)??0)-(WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Inputs)??0);
            }
            var rows=Services(t);
            var service=new JObject();
            foreach (var key in keys)
                if (s["services"]?[key]!=null) service[key]=Local(states,w.Column(s["services"][key]),rows.Length);
            service["rows"]=new JArray(rows.Select(row=>new JObject { ["id"]=row["id"],
                ["name"]=row["name"]??t.Find("goods",Scalar.Text(row["id"]))?["name"]??row["id"] }));
            var rank=new JArray();
            var made=flows["made"]==null?supply:w.Column<double>(flows["made"]);
            if (width>0)
            {
                // Dense owner slots in first-appearance order (= Dictionary insertion/enumeration order).
                var slotOf=new Dictionary<int,int>();
                var slots=new int[owners.Length];
                for (int state=0;state<owners.Length;state++)
                {
                    int owner=owners[state];
                    if (!slotOf.TryGetValue(owner,out int k)) { k=slotOf.Count; slotOf.Add(owner,k); }
                    slots[state]=k;
                }
                int K=slotOf.Count;
                int mineSlot=slotOf.TryGetValue(n,out int ms)?ms:-1;
                var totals=new double[K*width];
                // Per (good, owner) the additions still happen in ascending state order.
                for (int state=0;state<owners.Length;state++)
                {
                    int slot=slots[state], row=state*width;
                    for (int g=0;g<width;g++) totals[g*K+slot]+=made[row+g];
                }
                for (int g=0;g<width;g++)
                {
                    int off=g*K;
                    double mine=mineSlot>=0?totals[off+mineSlot]:0;
                    if (mine>0)
                    {
                        int above=0; double sum=0;
                        for (int k=0;k<K;k++) { double x=totals[off+k]; if (x>mine) above++; }
                        for (int k=0;k<K;k++) sum+=totals[off+k];
                        rank.Add(new JObject { ["rank"]=1+above,["share"]=mine/sum });
                    }
                    else rank.Add(null);
                }
            }
            view["marketUI"]=new JObject { ["output"]=Local(states,output,1), ["stocks"]=inventory, ["service"]=service, ["rank"]=rank,
                ["losses"]=losses, ["food"]=Food(w,n,states,t), ["terms"]=Terms(w,n,t),
                ["makers"]=Makers(w,n,t,owners) };
        }

        static JArray Makers(NativeWorld w, int n, GameTables t, int[] owners)
        {
            var sites = ((JArray)w.State["buildings"]).Where(b => owners[BuildingMetrics.StateOf(b)] == n)
                .GroupBy(b => BuildingMetrics.KindOf(b)).ToDictionary(g => g.Key, g => g.Count());
            var goods = t["goods"];
            int count = goods.Count;
            var rows = new List<JObject>[count];
            var byType = new Dictionary<string, JObject>[count];
            for (int g = 0; g < count; g++) rows[g] = new List<JObject>();
            bool hasTechs = t.Has("techs");
            foreach (var name in new[] { "methods", "methodsteps" })
            {
                if (!t.Has(name)) continue;
                bool isMethods = name == "methods";
                foreach (var method in t.Rows(name))
                {
                    string type = Scalar.Text(method["building"]);
                    var products = isMethods ? method["outputs"] : (method["delta"] as JObject)?["outputs"];
                    if (string.IsNullOrEmpty(type) || !(products is JArray items)) continue;
                    foreach (var item in items)
                    {
                        int g = goods.IndexOf(Scalar.Text(item["good"]));
                        if (g < 0 || !(Scalar.OptionalReal(item["qty"]) > 0)) continue;
                        var index = byType[g] ??= new Dictionary<string, JObject>(StringComparer.Ordinal);
                        if (!index.TryGetValue(type, out var row))
                        {
                            row = new JObject { ["type"] = type, ["open"] = false, ["sites"] = sites.GetValueOrDefault(type) };
                            rows[g].Add(row);
                            index.Add(type, row);
                        }
                        if (!Scalar.Flag(row["open"])) row["open"] = !hasTechs || NativeMethodGates.StepOpen(w,t,n,method);
                    }
                }
            }
            var result = new JArray();
            for (int g = 0; g < count; g++)
                result.Add(new JArray(rows[g].OrderByDescending(r => Scalar.Integer(r["sites"]))));
            return result;
        }

        static double At(NativeWorld w,JToken col,int i,double fallback=0)
        {
            if (col==null || col.Type==JTokenType.Null) return fallback;
            if (col is JArray list) return Scalar.OptionalReal(list[i])??fallback;
            return NativeWorld.NumberAt(w.Column(col), i);
        }

        // Same semantics as At(w,col,i,fallback), resolving the column once on first use.
        struct ColumnReader
        {
            readonly NativeWorld w;
            readonly JToken col;
            readonly JArray list;
            readonly bool missing;
            Array data;
            bool loaded;

            public ColumnReader(NativeWorld w,JToken col)
            {
                this.w=w;
                this.col=col;
                missing=col==null || col.Type==JTokenType.Null;
                list=missing?null:col as JArray;
                data=null;
                loaded=false;
            }

            public double At(int i,double fallback=0)
            {
                if (missing) return fallback;
                if (list!=null) return Scalar.OptionalReal(list[i])??fallback;
                if (!loaded) { data=w.Column(col); loaded=true; }
                return NativeWorld.NumberAt(data,i);
            }
        }

        static JArray Food(NativeWorld w,int n,int[] states,GameTables t)
        {
            var food=new JArray();
            var s=w.State;
            var h=s["households"];
            if (s["markets"]["hhFill"]==null || h?["heads"]==null) return food;
            int staple=t["goods"].IndexOf("grain");
            foreach (var item in t.Find("needs","staple_food")?["goods"] as JArray ?? new JArray())
            {
                string id=Scalar.Text(item["good"]);
                if (id!="service" && t.Find("services",id)!=null) break;
                int g=t["goods"].IndexOf(id);
                if (g>=0) { staple=g; break; }
            }
            var people=w.Column<double>(h["heads"]);
            int width=people.Length/Scalar.Integer(s["dims"]["nStates"]);
            double law=Math.Max(0,Math.Min(3,At(w,s["nations"]["poorRelief"],n)));
            double size=At(w,s["socsec"]?["size"],n,2);
            double level=size<=0 ? 0 : Math.Max(1,Math.Min(5,size));
            double bonus=At(w,s["health"]?["food"],n)+(law==0 ? 0 : level*(law==3?.03:.02));
            var foodFill=new ColumnReader(w,h["foodFill"]);
            var fEToken=h["fE"];
            bool hasFE=fEToken!=null;
            var fE=new ColumnReader(w,fEToken);
            var hhFill=new ColumnReader(w,s["markets"]["hhFill"]);
            var famine=new ColumnReader(w,s["pop"]?["famState"]);
            int nGoods=t["goods"].Count;
            foreach (int state in states)
            {
                double heads=0, starving=0, fed=0;
                int row=state*width;
                for (int p=0;p<width;p++)
                {
                    int i=row+p;
                    double count=people[i];
                    if (count<=0) continue;
                    heads+=count;
                    fed+=count*foodFill.At(i);
                    if (hasFE && fE.At(i)+bonus<.4) starving+=count;
                }
                double fallback=staple<0?1:hhFill.At(state*nGoods+staple);
                food.Add(new JObject { ["heads"]=heads, ["starving"]=starving, ["famine"]=famine.At(state)!=0,
                    ["fed"]=heads>0 ? fed/heads : fallback });
            }
            return food;
        }

        static JObject Terms(NativeWorld w,int n,GameTables t)
        {
            var terms=new JObject();
            var s=w.State;
            if (s["trade"]==null) return terms;
            var nat=s["nations"];
            int law=(int)At(w,nat["tariffLevel"],n);
            int width=t["goods"].Count;
            bool haveNow=false; int now=0;
            for (int pass=0;pass<2;pass++)
            {
                bool import=pass==0;
                string field=import?"tariffImp":"tariffExp";
                double tax=law==1 ? (import?.5:.2) : law==2 ? .5 : 0;
                double subsidy=law==1 && import ? .2 : .5;
                var levels=new JArray();
                if (width>0)
                {
                    var weeks=new ColumnReader(w,nat[field+"Wk"]);
                    var values=new ColumnReader(w,nat[field]);
                    double levelFallback=tax>0?1:0;
                    int baseIndex=n*width;
                    for (int g=0;g<width;g++)
                    {
                        int i=baseIndex+g;
                        int week=(int)weeks.At(i,-1000000);
                        if (!haveNow) { now=Scalar.Integer(s["week"]); haveNow=true; }
                        int age=now-week;
                        bool recent=week>-1000000 && age<13;
                        levels.Add(new JObject { ["level"]=values.At(i,levelFallback), ["locked"]=recent && age>1,
                            ["until"]=recent ? (int?)(week+13) : null, ["undoUntil"]=recent && age<=1 ? (int?)(week+1) : null });
                    }
                }
                terms[import?"import":"export"]=new JObject { ["levels"]=levels,
                    ["rates"]=new JArray(subsidy,subsidy*.5,subsidy*.25,0,tax*.25,tax*.5,tax) };
            }
            bool haveMe=false; string me=null;
            foreach (var cmd in w.Inbox)
            {
                string from=Scalar.Text(cmd["nation"]);
                if (!haveMe) { me=Scalar.Text(t["nations"][n]["id"]); haveMe=true; }
                if (from!=me || Scalar.Text(cmd["kind"])!="setTariffLevel") continue;
                var a=cmd["args"];
                string dir=Scalar.Text(a?["dir"]), good=Scalar.Text(a?["good"]);
                if (dir==null || good==null) continue;
                int g=t["goods"].IndexOf(good);
                if (g>=0 && terms[dir]!=null) terms[dir]["levels"][g]["pending"]=a["level"];
            }
            return terms;
        }
    }
}
```