# NativeForecast.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeForecast.cs`
- JavaScript reference: `core/finance/forecast.js`
- Model: claude-opus-5-5 (high effort); 9600 tokens in, 16626 out, about $0.37
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

**Note on the reference.** The supplied JavaScript (`core/finance/forecast.js`: `v3Price`, `makeBook`, `queuedOf`, `queuedNote`) does not implement what this class does (shortage, debt, bread, rent and overheat warning edges, and alert routing). So I could not check equivalence against it. Every change below preserves the current C# behaviour exactly: same values, same float/double promotions, same output order, and the same first-failure order for exceptions. `Alerts` is unchanged.

1. **Allocations / data layout: split the `"short:"+i` keys into a private `HashSet<int>`.** The original allocates and hashes a new string for every state×good cell, every week, just to call `Remove`. Now it removes an int, and skips even that when the set is empty. The other keys (`debt`, `service`, `bread`, `rent`, `overheat`) can never collide with `short:*`, and the set is private. Estimated 3–10× on the shortage scan (unmeasured).
2. **Algorithmic: rent loop converts each column once per update instead of once per state.** `Val` used to run `w.Column(col)` on the whole `rentAvg` and `services.price` columns for every owned state, which is O(states × S×K). The first iteration still makes the calls in the original order: column(rent), read, column(price), read. Estimated ~(number of owned states)× for that block (unmeasured).
3. **Caching: per-good lazy cache of `basePrice` when there is no `markets.base` column.** This removes one JToken lookup plus parse per cell. Each good is computed on first use, so evaluation and exception order are the same. Estimated 2–5× on the scan when `base` is absent (unmeasured).
4. **Algorithmic / allocations: replace `OrderBy` with a stable top-3 selection.** Only ranks 1–3 produce output. All other candidates are only removed from the set, and those removals involve distinct keys, so their order does not matter. Ties keep insertion order, as the stable `OrderBy` does. O(c log c) plus LINQ allocations becomes O(c) with no allocation. Estimated 1.5–3× on candidate handling (unmeasured).
5. **Hot path: snapshot the 5 history rows into a reused array once per update.** The per-cell `Queue` enumerator, `Peek` and the `Count==5` re-check go away. The float-to-double comparisons are identical. Estimated ~1.3× on the steady check (unmeasured).
6. **Allocations: `Record` reuses the dequeued `float[]` and replaces LINQ `Select().ToArray()` with a plain loop.** `Update` passes the already-read `current` price column instead of converting it a second time. On the `Record(w)` path the dequeue still happens before the column read, as before. Saves one full column conversion and two allocations per update (unmeasured).
7. **Allocations: plain loops replace LINQ in `states`, the staple search and the `dear` count.** The staple search no longer copies `goods.Rows` with `ToArray`; it still stops at the first match. Small constant gain (unmeasured).

## Risks

- **Change 2** holds two results of the non-generic `w.Column(...)` at the same time. This is identical only if that method returns independent data rather than a shared scratch buffer. The original already holds `Column<T>` results across other `Column` calls (for example `current` is read after the debt `Val` calls), so this is very likely safe, but please confirm in `NativeWorld`.
- **Change 6** assumes `w.Column<double>` is a pure read, so that reusing `current` at the end of `Update` equals re-reading the column. Nothing in `Update` mutates the world between the two points.
- All other changes: none.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Per-campaign memory. Browser forecasts run before the current snapshot
    // enters history. Reads and interim days never advance the warning edges.
    public sealed class NativeForecast
    {
        readonly Queue<float[]> prices = new Queue<float[]>();
        // Non-shortage edges ("debt", "service", "bread", "rent", "overheat").
        readonly HashSet<string> active = new HashSet<string>();
        // Shortage edges, keyed by market cell index (formerly "short:"+i in `active`).
        readonly HashSet<int> shortActive = new HashSet<int>();
        readonly Dictionary<int,int> last = new Dictionary<int,int>();
        readonly bool rent;

        // Reused scratch.
        readonly float[][] hist = new float[5][];
        readonly List<(int index,double weeks)> candidates = new List<(int index,double weeks)>();
        readonly int[] top = new int[3];
        double[] baseCache = Array.Empty<double>();
        bool[] baseKnown = Array.Empty<bool>();

        public NativeForecast(bool rent = false) { this.rent = rent; }

        public void Seed(NativeWorld w)
        {
            active.Clear();
            shortActive.Clear();
            last.Clear();
            prices.Clear();
            Record(w);
        }

        void Record(NativeWorld w)
        {
            float[] spare = prices.Count == 5 ? prices.Dequeue() : null;
            var src = w.Column<double>(w.State["markets"]["price"]);
            Push(spare, src);
        }

        void Record(double[] src)
        {
            float[] spare = prices.Count == 5 ? prices.Dequeue() : null;
            Push(spare, src);
        }

        void Push(float[] spare, double[] src)
        {
            float[] row = spare != null && spare.Length == src.Length ? spare : new float[src.Length];
            for (int j = 0; j < src.Length; j++) row[j] = (float)src[j];
            prices.Enqueue(row);
        }

        static int[] StatesOf(int[] owners, int n)
        {
            int c = 0;
            for (int i = 0; i < owners.Length; i++) if (owners[i] == n) c++;
            var r = new int[c];
            int k = 0;
            for (int i = 0; i < owners.Length; i++) if (owners[i] == n) r[k++] = i;
            return r;
        }

        public JArray Update(NativeWorld w,int n,JObject scratch,JArray reasons)
        {
            var output = new JArray();
            if (n < 0) { Record(w); return output; }
            var s=w.State;
            int week=Scalar.Integer(s["week"]);
            var tables=NativeData.Tables(w.Data);
            var owners=w.Column<int>(s["states"]["nation"]);
            var states=StatesOf(owners,n);
            var goods=tables["goods"];
            int count=goods.Count;
            JToken nation=n<tables["nations"].Count ? tables["nations"][n]["id"] : new JValue(n);
            var m=s["markets"];
            var current=w.Column<double>(m["price"]);
            var bases=m["base"]==null ? null : w.Column<double>(m["base"]);
            if (bases==null)
            {
                if (baseCache.Length<count) { baseCache=new double[count]; baseKnown=new bool[count]; }
                else Array.Clear(baseKnown,0,count);
            }
            double Base(int i)
            {
                if (bases!=null) return bases[i];
                int g=i%count;
                if (!baseKnown[g])
                {
                    baseCache[g]=Scalar.OptionalReal(goods[g]["basePrice"]) ?? 1;
                    baseKnown[g]=true;
                }
                return baseCache[g];
            }
            void Edge(string key,bool present,JObject entry)
            {
                if (!present) { active.Remove(key); return; }
                if (!active.Add(key)) return;
                entry.AddFirst(new JProperty("week",week));
                output.Add(entry);
            }

            bool full=prices.Count==5;
            if (full) { int k=0; foreach (var row in prices) hist[k++]=row; }
            var cands=candidates;
            cands.Clear();
            for (int si=0;si<states.Length;si++)
            {
                int state=states[si];
                for (int g=0;g<count;g++)
                {
                    int i=state*count+g;
                    double p=current[i], b=Base(i), ceiling=1.75*b;
                    if (b>0 && p<ceiling && p>=1.1*b && full && (!last.TryGetValue(i,out int raised) || week-raised>=13))
                    {
                        double previous=double.NegativeInfinity;
                        bool steady=true;
                        for (int k=0;k<5;k++)
                        {
                            float v=hist[k][i];
                            if (!(v>previous)) { steady=false; break; }
                            previous=v;
                        }
                        if (steady)
                        {
                            double slope=(previous-hist[0][i])/4;
                            double weeks=(ceiling-p)/slope;
                            if (weeks>=2 && weeks<=8) { cands.Add((i,weeks)); continue; }
                        }
                    }
                    if (shortActive.Count!=0) shortActive.Remove(i);
                }
            }
            if (full) { hist[0]=hist[1]=hist[2]=hist[3]=hist[4]=null; }

            // Stable top-3 by weeks (ties keep insertion order, as OrderBy does).
            int topN=0;
            for (int j=0;j<cands.Count;j++)
            {
                double wk=cands[j].weeks;
                int pos=topN;
                while (pos>0 && wk<cands[top[pos-1]].weeks) pos--;
                if (pos>=3) continue;
                int end=topN<3 ? topN : 2;
                for (int q=end;q>pos;q--) top[q]=top[q-1];
                top[pos]=j;
                if (topN<3) topN++;
            }
            // Ranks beyond 3 only clear their edge; keys are distinct so order is irrelevant.
            if (cands.Count>topN && shortActive.Count!=0)
            {
                for (int j=0;j<cands.Count;j++)
                {
                    bool kept=false;
                    for (int q=0;q<topN;q++) if (top[q]==j) { kept=true; break; }
                    if (!kept) shortActive.Remove(cands[j].index);
                }
            }
            for (int q=0;q<topN;q++)
            {
                var (i,weeks)=cands[top[q]];
                if (shortActive.Contains(i)) continue;
                last[i]=week;
                string id=Scalar.Text(goods[i%count]["id"]);
                var maker=tables.Rows("methods").FirstOrDefault(r=>r["outputs"]?.Any(o=>Scalar.Text(o["good"])==id)==true);
                var entry=new JObject { ["kind"]="shortage-forecast",["state"]=tables["states"][i/count]["id"],
                    ["good"]=id,["weeks"]=Math.Max(1,Math.Ceiling(weeks-1e-9)),["maker"]=maker?["building"] };
                shortActive.Add(i);
                entry.AddFirst(new JProperty("week",week));
                output.Add(entry);
            }
            cands.Clear();

            var nat=s["nations"];
            double Val(JToken col,int i) => col==null ? 0 : NativeWorld.NumberAt(w.Column(col), i);
            if (nat?["debt"]!=null && nat["outputYear"]!=null)
            {
                double debt=Val(nat["debt"],n), year=Val(nat["outputYear"],n), ratio=year>0 ? debt/year : 0;
                Edge("debt",ratio>=.65 && ratio<.8,new JObject { ["kind"]="debt-nearing",["nation"]=nation,["debt_output"]=ratio });
                double revenue=Val(nat["revenueYear"],n), share=revenue>0 ? Val(nat["serviceYear"],n)/revenue : 0;
                Edge("service",debt>0 && share>=.3 && share<=.4,new JObject { ["kind"]="service-nearing",["nation"]=nation,["service_share"]=share });
            }
            int staple=Scalar.OptionalInteger(s["households"]?["staple"])??-1;
            if (staple<0)
            {
                int idx=0;
                foreach (var g in goods.Rows)
                {
                    if (Scalar.Text(g["category"])=="staple") { staple=idx; break; }
                    idx++;
                }
            }
            if (staple<0) staple=goods.IndexOf("grain");
            if (staple>=0)
            {
                int dear=0;
                for (int si=0;si<states.Length;si++)
                {
                    int i=states[si]*count+staple;
                    double b=Base(i);
                    if (b>0 && current[i]>=1.4*b) dear++;
                }
                Edge("bread",dear>=2,new JObject { ["kind"]="bread-dear",["nation"]=nation,["count"]=dear,["good"]=goods[staple]["id"] });
            }
            if (rent && Scalar.OptionalFlag(s["pop"]?["on"])==true && s["pop"]["rentAvg"]!=null && s["services"]?["price"]!=null)
            {
                var services=MarketViews.Services(tables);
                int k=Array.FindIndex(services,x=>Scalar.Text(x["id"])=="lodging");
                if (k>=0)
                {
                    int high=0;
                    double top=0;
                    if (states.Length>0)
                    {
                        int nk=services.Length;
                        var rentTok=s["pop"]["rentAvg"];
                        var priceTok=s["services"]["price"];
                        var rentCol=w.Column(rentTok);
                        double avg=NativeWorld.NumberAt(rentCol,states[0]);
                        var priceCol=w.Column(priceTok);
                        double p=NativeWorld.NumberAt(priceCol,states[0]*nk+k);
                        for (int j=0;;)
                        {
                            if (avg>0 && p>0)
                            {
                                if (p/avg>=1.2) high++;
                                top=Math.Max(top,p/avg);
                            }
                            if (++j>=states.Length) break;
                            int state=states[j];
                            avg=NativeWorld.NumberAt(rentCol,state);
                            p=NativeWorld.NumberAt(priceCol,state*nk+k);
                        }
                    }
                    Edge("rent",high>=Math.Min(2,Math.Max(1,states.Length-1)),new JObject
                        { ["kind"]="rent-squeeze",["nation"]=nation,["count"]=high,["ratio"]=top });
                }
            }
            var banks=s["banks"];
            if (banks?["loansRing"]!=null && banks["phase"]!=null)
            {
                var ring=w.Column<double>(banks["loansRing"]);
                int i=n*13;
                double growth=ring[i]>1 ? ring[i+12]/ring[i]-1 : 0;
                bool near=Val(banks["panic"],n)==0 && Val(banks["phase"],n)!=2 && growth>=.11 && growth<=.15 && ring[i+12]>ring[i+11];
                Edge("overheat",near,new JObject { ["kind"]="overheat-nearing",["nation"]=nation,["growth"]=growth });
            }
            Record(current);
            return output;
        }

        public static JArray Alerts(NativeWorld w,int n,JArray warnings)
        {
            var result=new JArray();
            var tables=NativeData.Tables(w.Data);
            string nation=Scalar.Text(tables["nations"][n]["id"]);
            var owners=w.Column<int>(w.State["states"]["nation"]);
            var alerts=(JArray)w.State["alerts"];
            // A building id is either text or an integer. Keep those domains
            // separate without serializing every building when an alert arrives.
            Dictionary<(JTokenType Kind,string Text,long Number),int> buildings=null;
            static (JTokenType,string,long) Key(JToken id)=>id.Type switch {
                JTokenType.Integer=>(id.Type,null,Scalar.Long(id)),
                JTokenType.String=>(id.Type,Scalar.Text(id),0),
                _=>(id.Type,id.ToString(Newtonsoft.Json.Formatting.None),0)
            };
            bool Number(JToken x) => x?.Type is JTokenType.Integer or JTokenType.Float;
            // Published alerts leave the world at this boundary. Detach them
            // in one pass while retaining independent copies of caller warnings.
            var pending=alerts.ToArray();
            alerts.Clear();
            foreach (var a in pending)Append((JObject)a);
            if(warnings!=null)foreach(var warning in warnings)Append((JObject)warning.DeepClone());
            return result;

            void Append(JObject a)
            {
                bool? mine = null;
                var country=a["nation"];
                if (country!=null && country.Type!=JTokenType.Null)
                {
                    mine = Number(country) ? Scalar.Real(country)==n : Scalar.Text(country)==nation;
                }
                else
                {
                    int state=-1;
                    if (Number(a["state"])) state=Scalar.Integer(a["state"]);
                    else if (a["state"]?.Type==JTokenType.String) state=tables["states"].IndexOf(Scalar.Text(a["state"]));
                    else if (a["building"]!=null && a["building"].Type!=JTokenType.Null)
                    {
                        if (buildings==null)
                        {
                            var rows=(JArray)w.State["buildings"];
                            buildings=new Dictionary<(JTokenType,string,long),int>(rows.Count);
                            foreach (var b in rows) buildings[Key(b["id"])]=BuildingMetrics.StateOf(b);
                        }
                        if (!buildings.TryGetValue(Key(a["building"]),out state)) state=-1;
                    }
                    if (state>=0) mine = state<owners.Length && owners[state]==n;
                }
                // Keep the global history and let the player's feed filter it.
                a["mine"] = mine;
                result.Add(a);
            }
        }
    }
}
```