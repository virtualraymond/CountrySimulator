# IndustryViews.cs (act)

- C# file: `Unity/Assets/Simulation/Native/IndustryViews.cs`
- JavaScript reference: `ui/screens/building.js`
- Model: claude-opus-5-5 (high effort); 38016 tokens in, 20402 out, about $0.56
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Default-method table in the `Projection` constructor** (algorithmic complexity and allocations). This runs on every `Read`. The old code did a LINQ `OrderBy` over every method row, plus two dictionary probes per row. The new code buffers the rows, evaluates the keys in the same order `OrderBy` does, and keeps the minimal-key row per building in one linear pass. Ties go to the earliest row, using the same `Comparer<double>.Default`, so NaN sorts the same way. It then sorts only the winners, one per building type, to rebuild the original dictionary insertion order. Estimated 2–5× on constructor cost for large method tables (unmeasured).
2. **Strike check on the "state" route** (hot-path restructuring, algorithmic). The old code ran `politics.strikes.Any(closure)` once per building in the selected state, which is O(sites × strikes) plus a closure and enumerator each time. Inside that branch `i == selected`, so the answer is the same for every building. It is now computed lazily, once, at the first selected building, so the same thing throws at the same moment. `NativeWages.Stopped` is still only called when it is true. Estimated 5–50× on that part when there are many sites or strikes (unmeasured).
3. **Building group lookup** (caching). `t.Find("buildings", type)["group"]` was called for every selected site. It is now cached per type for the lifetime of the projection. Null types still take the uncached path. Estimated 2–10× on that lookup (unmeasured).
4. **`Process`/`Lines`** (data layout and allocations). Quantities and prices are kept in local `double[]`s. The old code read them back from the `JObject`s it had just built, three times per row, through LINQ `Sum`. The doubles round-trip exactly through `JValue`, and the sums are still sequential from 0 in the same operand order. `m["price"]` and `(int)b["state"]` are hoisted; the building already passed `(int)…["state"]` in the site lookup. `D(b,"capacity")` is computed lazily at its first use, so nothing is evaluated earlier than before. The empty fallback `JArray` is no longer allocated. Estimated 2–4× for `Process` (unmeasured).
5. **`Copy` calls** (allocations). Each call allocated a `params string[]`; static arrays are now passed instead. `Copy` also looks each field up once rather than twice, with the same token instance and the same clone-on-reparent behaviour. `b["acct"]` is hoisted and kept typed `JToken`, so overload resolution is unchanged. Estimated 1.2–1.5× on the per-site loop (unmeasured).
6. **`State(i)` id cache** (caching and data layout). The old code did three indexer lookups per call, once per listed site. Ids are now cached lazily per index. Out-of-range indices and ids that fail to cast still go through the original expression, so they throw identically. Estimated 1.1–1.3× on the site loop (unmeasured).
7. **LINQ removal and hoisting** (allocations). The owned-state list, the foreign `states`/`population` arrays and the site `history` array are now built with plain loops. `h["pop"]` and `w.Column(...)` are evaluated once per population array instead of once per element, at the same point in time. `Flag(labour,"p10")` is evaluated once, lazily. Small gains, about 1.1–1.5× on those pieces (unmeasured).
8. **`Record` staff sum** (micro). The staff total accumulates in a local `float` with the same per-step `(float)(acc + x)` rounding, instead of re-indexing the array on every step. About 1.05× (unmeasured).

Left out deliberately:
- **Tracking the last recorded week in a field.** This would replace `history.Last()`, an O(52) walk. It is unsafe if other partial files enqueue into `history` directly, and the gain is negligible.

## Risks

- **Default-method table:** results and dictionary order are identical. The one difference is malformed data. If the methods table has both a null `building` and a non-string `building`, the exception message could come from a different row, because rows are now scanned in original order rather than sorted order. The exception is still an `ArgumentException` or a subclass of it.
- **Population array:** `w.Column(col)` is now called once per array instead of once per element. This assumes `Column` is a pure read.
- **`State(i)` and group caches:** these assume the game tables are not modified during a single `Read`/`Fill` call.
- **Not done, needs other files:** caching `defaults` across calls per `GameTables` (for example in a `ConditionalWeakTable`) would remove the constructor cost entirely. It is only safe if the tables are guaranteed immutable after load. Similarly, giving `Projection` direct typed-array access to building accounts would need changes in `WeeklyAccount`, `BuildingMetrics` and `NativeWorld`.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class IndustryViews
    {
        readonly Queue<(int week,double[] output,float[] sites)> history=new Queue<(int,double[],float[])>();
        readonly MarketViews prices;
        readonly bool shared;
        public IndustryViews() { prices=new MarketViews(); }
        public IndustryViews(MarketViews market) { prices=market; shared=true; }
        public double[] LatestOutput { get; private set; }
        public PopulationViews Population { get; set; }

        static readonly string[] SiteFields={"id","type","method","levels","capacity"};
        static readonly string[] RevenueField={"revenue"};

        public void Record(NativeWorld w,int n,JObject scratch,JArray reasons)
        {
            int week=(int)w.State["week"];
            if (history.Count>0 && history.Last().week==week) return;
            if(!shared)prices.Record(w,n,scratch,reasons);

            var output=new double[(int)w.State["dims"]["nStates"]];
            var buildings=(JArray)w.State["buildings"];
            int count=buildings.Count;
            var sites=new float[count*3];
            for (int i=0;i<count;i++)
            {
                var b=buildings[i]; var a=b["acct"] as JObject;
                output[BuildingMetrics.StateOf(b)]+=WeeklyAccount.Read(a,WeeklyAccount.Field.Revenue)-WeeklyAccount.Read(a,WeeklyAccount.Field.Inputs);
                sites[i*3]=(float)WeeklyAccount.Read(a,WeeklyAccount.Field.Profit); sites[i*3+1]=(float)WeeklyAccount.Read(a,WeeklyAccount.Field.Made);
                var staff=b["emp"];
                float acc=0f;
                for(int j=0,slots=Employment.Count(staff);j<slots;j++)acc=(float)(acc+Employment.At(staff,j));
                sites[i*3+2]=acc;
            }
            LatestOutput=output;
            history.Enqueue((week,output,sites));
            if (history.Count>52) history.Dequeue();
        }

        public void Read(NativeWorld w,int n,string panel,JObject view)
        {
            if (panel==null || !panel.StartsWith("ui/",StringComparison.Ordinal)) return;
            var parts=panel.Substring(3).Split(new[]{'|'},2);
            string route=parts[0], id=parts.Length==2?parts[1]:"";
            if (route=="registry") { IndustryDirectory.Read(w,n,view); return; }
            if (route is not ("state" or "good" or "site")) return;
            new Projection(this,w,n).Fill(view,route,id);
        }

        static double D(JToken row,string key,double fallback=0) => (double?)row?[key]??fallback;
        static bool Flag(JToken row,string key) => (bool?)row?[key]==true;
        static void Copy(JObject dest,JToken source,params string[] fields)
        {
            if (source==null) return;
            for (int k=0;k<fields.Length;k++)
            {
                var name=fields[k];
                var v=source[name];
                if (v is not null) dest[name]=v;
            }
        }

        sealed partial class Projection
        {
            readonly IndustryViews owner;
            readonly NativeWorld w;
            readonly int n,G,P;
            readonly GameTables t;
            readonly JObject s;
            readonly JToken h,m,flows,labour;
            readonly JArray buildings;
            readonly ProductionMethods methods;
            readonly List<int> states;
            readonly HashSet<int> own;
            readonly int[] nations;
            readonly Dictionary<string,JObject> defaults=new Dictionary<string,JObject>();
            readonly Dictionary<string,JObject> recipes=new Dictionary<string,JObject>();
            readonly Dictionary<string,string> groups=new Dictionary<string,string>();
            string[] stateIds;
            bool[] stateIdSet;

            public Projection(IndustryViews owner,NativeWorld w,int n)
            {
                this.owner=owner; this.w=w; this.n=n;
                t=NativeData.Tables(w.Data); methods=ProductionMethods.Shared(t);
                s=w.State; h=s["households"]; m=s["markets"]; flows=s["flows"]; labour=s["labour"];
                G=t["goods"].Count; P=t.Has("professions")?t["professions"].Count:0;
                buildings=(JArray)s["buildings"];
                nations=w.Column<int>(s["states"]["nation"]);
                states=new List<int>();
                for (int i=0;i<nations.Length;i++) if (nations[i]==n) states.Add(i);
                own=new HashSet<int>(states);
                BuildDefaults();
            }

            // Same result (and same dictionary insertion order) as:
            //   foreach (row in Rows("methods").OrderBy(order)) if (!defaults.ContainsKey(building)) defaults.Add(building,row);
            void BuildDefaults()
            {
                var rows=new List<JObject>();
                foreach (JObject row in t.Rows("methods")) rows.Add(row);
                int count=rows.Count;
                if (count==0) return;
                var keys=new double[count];
                for (int k=0;k<count;k++) keys[k]=D(rows[k],"order");
                var cmp=Comparer<double>.Default;
                var names=new string[count];
                var winner=new Dictionary<string,int>();
                for (int k=0;k<count;k++)
                {
                    string bt=(string)rows[k]["building"];
                    names[k]=bt;
                    if (winner.TryGetValue(bt,out var cur))
                    {
                        if (cmp.Compare(keys[k],keys[cur])<0) winner[bt]=k;
                    }
                    else winner.Add(bt,k);
                }
                var win=new int[winner.Count];
                int c=0;
                foreach (var kv in winner) win[c++]=kv.Value;
                Array.Sort(win,(x,y)=>{ int r=cmp.Compare(keys[x],keys[y]); return r!=0?r:x.CompareTo(y); });
                for (int k=0;k<win.Length;k++) defaults.Add(names[win[k]],rows[win[k]]);
            }

            double At(JToken col,int i,double fallback=0)
            {
                if (col is JArray list) return (uint)i<list.Count ? (double?)list[i]??fallback : fallback;
                if (!(col is JObject)) return fallback;
                var a=w.Column(col);
                return (uint)i<a.Length ? NativeWorld.NumberAt(a, i) : fallback;
            }
            string State(int i)
            {
                var cache=stateIds;
                if (cache==null)
                {
                    int c=t["states"].Count;
                    stateIds=cache=new string[c];
                    stateIdSet=new bool[c];
                }
                if ((uint)i<(uint)cache.Length)
                {
                    if (!stateIdSet[i]) { cache[i]=(string)t["states"][i]["id"]; stateIdSet[i]=true; }
                    return cache[i];
                }
                return (string)t["states"][i]["id"];
            }
            string GroupOf(string type)
            {
                if (type==null) return (string)t.Find("buildings",type)?["group"]??"";
                if (!groups.TryGetValue(type,out var g)) groups[type]=g=(string)t.Find("buildings",type)?["group"]??"";
                return g;
            }
            JObject Method(JToken b)
            {
                string id=(string)b["method"];
                if (id!=null)
                {
                    if (!recipes.TryGetValue(id,out var row)) recipes[id]=row=methods.Compose(id)??t.Find("methods",id);
                    if (row!=null) return row;
                }
                return defaults.TryGetValue((string)b["type"],out var def)?def:null;
            }

            public void Fill(JObject view,string route,string id)
            {
                if (route=="site")
                {
                    int i=0, count=buildings.Count;
                    while (i<count && ((string)buildings[i]["id"]!=id || !own.Contains((int)buildings[i]["state"]))) i++;
                    if (i==count) { view["record"]=null; return; }
                    var record=IndustrySite.Read(w,n,id,owner.Population?.Purchases?["val"]);
                    view["record"]=record;
                    if (record==null) return;
                    var hist=new JArray();
                    int off=3*i;
                    foreach (var x in owner.history)
                    {
                        if (x.sites.Length<=off) continue;
                        hist.Add(new JObject {
                            ["week"]=x.week,["profit"]=(double)x.sites[off],["made"]=(double)x.sites[off+1],["staff"]=(double)x.sites[off+2] });
                    }
                    record["history"]=hist;
                    record["process"]=Process(buildings[i]);
                    return;
                }
                int target=route=="state"?t["states"].IndexOf(id):-1;
                if (target>=0 && !own.Contains(target))
                {
                    states.Add(target);
                    int foreign=nations[target];
                    view["foreign"]=(uint)foreign<t["nations"].Count ? (string)t["nations"][foreign]["id"] : "unclaimed";
                    var stateList=new JArray();
                    for (int k=0;k<states.Count;k++) stateList.Add(State(states[k]));
                    view["states"]=stateList;
                    var popArr=new JArray();
                    var popCol=h["pop"];
                    if (popCol is JArray list)
                    {
                        for (int k=0;k<states.Count;k++) { int i=states[k]; popArr.Add((uint)i<list.Count ? (double?)list[i]??0 : 0); }
                    }
                    else if (popCol is JObject)
                    {
                        var a=w.Column(popCol);
                        for (int k=0;k<states.Count;k++) { int i=states[k]; popArr.Add((uint)i<a.Length ? NativeWorld.NumberAt(a,i) : 0); }
                    }
                    else
                    {
                        for (int k=0;k<states.Count;k++) popArr.Add(0d);
                    }
                    view["population"]=popArr;
                }
                var sites=new JArray();
                view["sites"]=sites; view["commodities"]=new JArray();
                if (states.Count==0) return;
                int cap=t["states"].IndexOf((string)t["nations"][n]["capital"]??"");
                if (!own.Contains(cap)) cap=states[0];
                view["capital"]=State(cap);
                if (route=="state")
                {
                    int selected=target<0?cap:target;
                    var directory=new IndustryDirectory(w,n);
                    bool? strikeHere=null, p10=null;
                    for(int index=0, count=buildings.Count; index<count; index++)
                    {
                        var b=(JObject)buildings[index];
                        int i=(int)b["state"];
                        if ((!own.Contains(i) && i!=target) || Flag(b,"plot") || b["into"]?.Type is not (null or JTokenType.Null)) continue;
                        var site=new JObject { ["state"]=State(i),["closed"]=Flag(b,"closed"),["short"]=Flag(b,"short") };
                        Copy(site,b,SiteFields);
                        BuildingMetrics.Project(b,site,BuildingMetrics.Field.StaffFill);
                        BuildingMetrics.Project(b,site,BuildingMetrics.Field.Run);
                        JToken acct=b["acct"];
                        Copy(site,WeeklyAccount.View(acct),RevenueField);
                        if(i==selected)
                        {
                            string type=(string)b["type"],group=GroupOf(type);
                            var (staff,need)=directory.Staff(b);
                            if (p10==null) p10=Flag(labour,"p10");
                            bool staffed=p10.Value && b["emp"] is JArray;
                            double profit=WeeklyAccount.Read(acct,WeeklyAccount.Field.Profit);
                            site["staff"]=staffed?staff:(double?)null;
                            site["need"]=staffed?need:(double?)null;
                            site["profit"]=profit;
                            site["perWorker"]=staffed && staff>0 ? profit/(staff*1000) : (double?)null;
                            site["costs"]=WeeklyAccount.Read(acct,WeeklyAccount.Field.Wages)+WeeklyAccount.Read(acct,WeeklyAccount.Field.Inputs);
                            site["idle"]=Flag(b,"mothballed");
                            if (strikeHere==null)
                            {
                                bool any=false;
                                if (s["politics"]?["strikes"] is JArray strikes)
                                    foreach (var x in strikes)
                                        if ((int)x["state"]==selected&&(int)x["until"]>(int)s["week"]) { any=true; break; }
                                strikeHere=any;
                            }
                            site["strike"]=strikeHere.Value && NativeWages.Stopped(w,index);
                            site["town"]=group.StartsWith("Town",StringComparison.Ordinal);
                            site["category"]=Farms.Contains(type)?"Agriculture":group.StartsWith("Land")||group.StartsWith("Mines")?"Resource":
                                group.StartsWith("Transport")||group.StartsWith("Public")?"Development":"Urban Buildings";
                        }
                        sites.Add(site);
                    }
                    StateDetails(view,selected);
                    view["books"]=Books();
                    view["land"]=Land(target<0?cap:target);
                    view["mood"]=Mood(target<0?cap:target);
                }
                view["commodities"]=Commodities(cap,route=="good",target<0?cap:target);
            }

            JObject Process(JToken b)
            {
                var method=Method(b);
                if (method==null) return null;
                double throughput=(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??1)*(BuildingMetrics.Read(b,BuildingMetrics.Field.InputFactor)??1);
                var goods=t["goods"];
                int baseIndex=(int)b["state"]*G;
                JToken priceCol=null; bool priceColSet=false;
                double capacity=0; bool capacitySet=false;
                JArray Lines(string side,double total,double? made=null)
                {
                    var rows=new JArray();
                    var parts=method[side] as JArray;
                    if (parts==null || parts.Count==0) return rows;
                    var qtys=new double[parts.Count];
                    var pricesArr=new double[parts.Count];
                    int k=0;
                    foreach (var part in parts)
                    {
                        if (D(part,"qty")<=0) continue;
                        int g=goods.IndexOf((string)part["good"]);
                        var goodTok=part["good"];
                        double price;
                        if (g<0) price=0;
                        else
                        {
                            if (!priceColSet) { priceCol=m["price"]; priceColSet=true; }
                            price=At(priceCol,baseIndex+g);
                        }
                        if (!capacitySet) { capacity=D(b,"capacity"); capacitySet=true; }
                        double qty=D(part,"qty")*capacity*throughput;
                        rows.Add(new JObject { ["good"]=goodTok,["price"]=price,["qty"]=qty });
                        qtys[k]=qty; pricesArr[k]=price; k++;
                    }
                    double units=0;
                    for (int r=0;r<k;r++) units+=qtys[r];
                    double scale=made.HasValue && units>0 ? made.Value/units : 1;
                    double worth=0;
                    for (int r=0;r<k;r++) worth+=qtys[r]*scale*pricesArr[r];
                    for (int r=0;r<k;r++)
                    {
                        var row=(JObject)rows[r];
                        row["value"]=worth>0 ? total*qtys[r]*scale*pricesArr[r]/worth : total/k;
                        NativeWorld.Put(row,"qty",qtys[r]*scale);
                    }
                    return rows;
                }
                var a=b["acct"] as JObject;
                return new JObject { ["throughput"]=throughput,["inputs"]=Lines("inputs",WeeklyAccount.Read(a,WeeklyAccount.Field.Inputs)),
                    ["outputs"]=Lines("outputs",WeeklyAccount.Read(a,WeeklyAccount.Field.Revenue),WeeklyAccount.Read(a,WeeklyAccount.Field.Made)) };
            }
        }
    }
}
```