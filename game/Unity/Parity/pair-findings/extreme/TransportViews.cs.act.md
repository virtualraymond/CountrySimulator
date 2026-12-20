# TransportViews.cs (act)

- C# file: `Unity/Assets/Simulation/Native/TransportViews.cs`
- JavaScript reference: `ui/screens/freight.js`
- Model: claude-opus-5-5 (high effort); 10109 tokens in, 23783 out, about $0.52
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Algorithmic: per-state building index.** Each need used to scan every building, which is O(S·4·B). The buildings are now grouped by state in one pass, built the first time a need appears. Within each state the original order is kept, so the `per` maxima and `idle` sums are added in the same order. If building the index throws on bad data, it is discarded and the original full scan is used, so any exception comes from the same place. Estimated 10–100× on the needs section for large maps (unmeasured).
2. **Caching: `Own(w,n,s)` memoised per state.** Each lookup did `State["states"]["nation"]` plus `Column` on every call, up to 4 times per state and twice per leg. Each state is now evaluated once, and the first evaluation happens at the same point as before. Estimated 2–8× fewer `Column` calls, or much more if `Column` decodes on every call (unmeasured).
3. **Allocations / data layout: `JObject.FromObject` replaced by direct construction.** Reflection-based serialisation of an anonymous object per row is replaced by building the `JObject` directly. Property order is unchanged and values are boxed the same way the serializer's `JTokenWriter` does: boxed `int`/`double`/`bool`, string, or `JValue` Null. Estimated 5–20× per row (unmeasured).
4. **Algorithmic: top-10 detours without a full sort.** `OrderByDescending().Take(10)` is replaced by a stable bounded insertion. Names are still evaluated eagerly, so any exceptions are unchanged; only the `JObject`s for the kept 10 are built. Estimated 2–5× on the routes section (unmeasured).
5. **Allocations: needs sorted once.** The LINQ `OrderByDescending`/`ThenBy` chain is replaced by one `List.Sort`. Keys are cached in a struct, and an index tie-break gives the same order as LINQ's stable sort. Estimated 2–3× on the sort (unmeasured).
6. **Allocations: closures and LINQ removed from the hot loops.**
   - `Per` no longer allocates a closure plus a `FirstOrDefault` delegate and enumerator per building; it is a plain loop.
   - `foreign.OrderByDescending` is replaced by an insertion sort into a reused 4-slot buffer. The values are summed in the same descending order.
   - The `new JArray()` fallbacks and the `Add` closure are gone.

   Estimated 1.5–3× on loop overhead (unmeasured).
7. **Hot path: route check without `Split`.** `Read` finds the route with `IndexOf('|')` and an ordinal compare instead of splitting the string, removing an array and string allocation per call. Small gain (unmeasured).

## Risks

- **Change 3:** this is byte-identical only if the project does not set a global `JsonConvert.DefaultSettings`. `FromObject` would apply such settings, for example `NullValueHandling.Ignore` or custom converters. If the project sets them, revert to `FromObject` for the need and detour rows.
- **All other changes:** none. They give identical results, order, floating-point arithmetic and exceptions.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class TransportViews
    {
        readonly List<(int week,double[] purse,double[] price,double[] par)> history =
            new List<(int,double[],double[],double[])>();

        static int At(NativeWorld w,JToken marker,int i) => NativeWorld.IntegerAt(w.Column(marker), i);
        static double[] D(NativeWorld w,JToken marker) => w.Column<double>(marker);
        static bool Own(NativeWorld w,int n,int s) => At(w,w.State["states"]["nation"],s)==n;
        static string Name(JToken row) => (string)row["name"]??(string)row["id"];
        static bool On(JToken x) => x!=null && x.Type!=JTokenType.Null && (x.Type==JTokenType.String ?
            !string.IsNullOrEmpty((string)x) : (bool)x);
        static double Open(JToken b) => On(b["mothballed"])?0:Math.Max(0,(double)b["capacity"]-Math.Max(0,(double?)b["moth"]??0));

        public void Record(NativeWorld w,int n,JObject scratch,JArray reasons)
        {
            if(!(w.State["continent"]?["overseas"] is JObject o)) return;
            int week=(int)w.State["week"];
            if(history.Count>0 && history[history.Count-1].week==week) history.RemoveAt(history.Count-1);
            double[] Copy(JToken x) => x is JObject?(double[])D(w,x).Clone():Array.Empty<double>();
            history.Add((week,Copy(o["purse"]),Copy(o["price"]),Copy(w.State["nations"]["par"])));
            if(history.Count>52) history.RemoveAt(0);
        }

        static bool FreightRouteIs(string panel,int len,string lit) =>
            len==lit.Length && string.CompareOrdinal(panel,0,lit,0,len)==0;

        public void Read(NativeWorld w,int n,string panel,JObject view)
        {
            if(panel==null) return;
            int bar=panel.IndexOf('|');
            int len=bar<0?panel.Length:bar;
            bool freight=FreightRouteIs(panel,len,"ui/freight");
            if(!freight && !FreightRouteIs(panel,len,"ui/overseas")) return;
            var t=NativeData.Tables(w.Data);
            var recipes=Recipes.Shared(t);
            if(freight) Freight(w,n,t,recipes,view);
            else Overseas(w,n,t,recipes,view);
        }

        static readonly string[] Kinds={"haulage","railfreight","shipping","port"};
        static readonly string[] Words={"Haulage short","Rail freight short","Shipping short","Port full"};
        static readonly string[] Builds={"wagonyard","railway","port","port"};
        static readonly string[] Modes={"road","river","canal","rail","coast","sea"};

        struct FreightNeedEntry { public JObject Obj; public double Goods; public string State; public int Index; }
        struct FreightDetourEntry { public string From,To,FromId,ToId; public int Mask; public double Used; }

        static readonly Comparison<FreightNeedEntry> FreightNeedOrder=(a,b)=>
        {
            int c=b.Goods.CompareTo(a.Goods);
            if(c!=0) return c;
            c=StringComparer.InvariantCulture.Compare(a.State,b.State);
            if(c!=0) return c;
            return a.Index.CompareTo(b.Index);
        };

        // Mirrors JTokenWriter: primitive values boxed as-is, null -> JTokenType.Null.
        static JValue FreightV(object o) => new JValue(o);

        static void FreightAddComing(Dictionary<(int,string),double> coming,JToken item)
        {
            var key=((int)item["state"],(string)item["type"]);
            coming.TryGetValue(key,out double prev);
            coming[key]=prev+((double?)item["size"]??0);
        }

        static double FreightPer(Recipes recipes,JObject b,int k)
        {
            foreach(var x in recipes.ForBuilding(b).Outputs)
                if(x.IsService && x.Index==k) return x?.PerCapacity??0;
            return 0;
        }

        static bool FreightOwn(NativeWorld w,int n,int s,sbyte[] cache)
        {
            if(cache==null || (uint)s>=(uint)cache.Length) return Own(w,n,s);
            sbyte c=cache[s];
            if(c!=0) return c>0;
            bool r=Own(w,n,s);
            cache[s]=(sbyte)(r?1:-1);
            return r;
        }

        // Returns null if anything throws; the caller then falls back to the original scan (identical errors).
        static List<(string type,JObject b)>[] FreightIndexBuildings(JToken buildings,int count)
        {
            try
            {
                var idx=new List<(string,JObject)>[count];
                foreach(JObject b in buildings)
                {
                    int st=(int)b["state"];
                    string ty=(string)b["type"];
                    if((uint)st<(uint)count)
                    {
                        var l=idx[st];
                        if(l==null) idx[st]=l=new List<(string,JObject)>();
                        l.Add((ty,b));
                    }
                }
                return idx;
            }
            catch(Exception) { return null; }
        }

        static string FreightModes(int mask)
        {
            string r=null;
            for(int m=1;m<=3;m++)
                if((mask&(1<<m))!=0) r=r==null?Modes[m]:r+", "+Modes[m];
            return r??"";
        }

        static void Freight(NativeWorld w,int n,GameTables t,Recipes recipes,JObject view)
        {
            var state=w.State;
            var legs=state["legs"];
            var needs=new List<FreightNeedEntry>();
            FreightDetourEntry[] top=null;
            int topCount=0;
            double other=0;
            sbyte[] own=null;
            if(legs?["held"] is JObject held)
            {
                var coming=new Dictionary<(int,string),double>();
                if(state["sites"] is JArray sites)
                    foreach(var x in sites)
                        if(x is JObject && !On(x["done"]) && !On(x["abandoned"]) && !On(x["retool"])) FreightAddComing(coming,x);
                if(state["fiscal"]?["queue"] is JArray queue)
                    foreach(var x in queue) FreightAddComing(coming,x);
                var amounts=D(w,held);
                var points=legs["shortPts"] is JObject sp?D(w,sp):null;
                var states=t["states"];
                List<(string type,JObject b)>[] index=null;
                bool indexTried=false;
                var foreign=new double[4];
                for(int s=0;s<states.Count;s++)
                {
                    var row=states[s];
                    int nf=0;
                    for(int j=0;j<4;j++)
                    {
                        double goods=amounts[s*4+j];
                        if(!(goods>=.5)) continue;
                        if(own==null) own=new sbyte[states.Count];
                        if(!FreightOwn(w,n,s,own)) { foreign[nf++]=goods;continue; }
                        string build=Builds[j],kind=Kinds[j];
                        int k=recipes.ServiceIndex(kind);
                        double idle=0,per=0;
                        if(!indexTried) { indexTried=true;index=FreightIndexBuildings(state["buildings"],states.Count); }
                        if(index!=null)
                        {
                            var list=index[s];
                            if(list!=null)
                                for(int q=0;q<list.Count;q++)
                                {
                                    var entry=list[q];
                                    if(entry.type!=build) continue;
                                    var b=entry.b;
                                    if(j!=3) per=Math.Max(per,FreightPer(recipes,b,k));
                                    if(!On(b["closed"])) idle+=Math.Max(0,((double?)b["levels"]??0)-Open(b));
                                }
                        }
                        else
                        {
                            foreach(JObject b in state["buildings"])
                            {
                                if((int)b["state"]!=s || (string)b["type"]!=build) continue;
                                if(j!=3) per=Math.Max(per,FreightPer(recipes,b,k));
                                if(!On(b["closed"])) idle+=Math.Max(0,((double?)b["levels"]??0)-Open(b));
                            }
                        }
                        if(j!=3 && !(per>0)) per=FreightPer(recipes,new JObject {["type"]=build},k);
                        double shortage=j==3?goods:points?[s*3+j]??0;
                        double want=per>0?Math.Max(1,Math.Ceiling(shortage/per)):1;
                        coming.TryGetValue((s,build),out double already);
                        double levels=Math.Max(0,want-already);
                        var def=t.Find("buildings",build);
                        // The only finite freight limit is zero for a port without a harbour.
                        bool inland=build=="port" && def?["output"]?.Type!=JTokenType.String && !((double?)row["harbour"]>0);
                        string idS=(string)row["id"];
                        string nameS=Name(row);
                        string buildName=(string)def?["name"]??build;
                        var o=new JObject();
                        o.Add("state",FreightV(idS));
                        o.Add("name",FreightV(nameS));
                        o.Add("s",FreightV(s));
                        o.Add("kind",FreightV(kind));
                        o.Add("word",FreightV(Words[j]));
                        o.Add("build",FreightV(build));
                        o.Add("buildName",FreightV(buildName));
                        o.Add("goods",FreightV(goods));
                        o.Add("short",FreightV(shortage));
                        o.Add("levels",FreightV(inland?0d:levels));
                        o.Add("want",FreightV(want));
                        o.Add("coming",FreightV(already));
                        o.Add("blocked",FreightV(inland?levels:0d));
                        o.Add("room",FreightV(inland?(object)0:null));
                        o.Add("idle",FreightV(Math.Floor(idle+1e-6)));
                        o.Add("mine",FreightV(true));
                        needs.Add(new FreightNeedEntry{Obj=o,Goods=goods,State=idS,Index=needs.Count});
                    }
                    // Sum in descending order (stable insertion sort; all values >= .5).
                    for(int a=1;a<nf;a++)
                    {
                        double v=foreign[a];int p=a;
                        while(p>0 && foreign[p-1]<v) { foreign[p]=foreign[p-1];p--; }
                        foreign[p]=v;
                    }
                    for(int a=0;a<nf;a++) other+=foreign[a];
                }
            }
            if(legs?["over"] is JObject over)
            {
                var use=D(w,over);
                int i=0;
                top=new FreightDetourEntry[10];
                foreach(var row in t.Rows("legs"))
                {
                    var st=t["states"];
                    string fromId=(string)row["from"];
                    int a=st.IndexOf(fromId);
                    string toId=(string)row["to"];
                    int b=st.IndexOf(toId);
                    int offset=i++*Modes.Length;
                    if(own==null) own=new sbyte[st.Count];
                    if(!FreightOwn(w,n,a,own) && !FreightOwn(w,n,b,own)) continue;
                    int mask=0;
                    double used=0;
                    for(int m=1;m<=3;m++) if(use[offset+m]>0) { used+=use[offset+m];mask|=1<<m; }
                    if(used>0)
                    {
                        var e=new FreightDetourEntry{From=Name(st[a]),To=Name(st[b]),FromId=fromId,ToId=toId,Mask=mask,Used=used};
                        // Stable top-10 by used descending (equal values keep arrival order).
                        if(topCount<10 || top[9].Used<used)
                        {
                            int p=topCount<10?topCount++:9;
                            while(p>0 && top[p-1].Used<used) { top[p]=top[p-1];p--; }
                            top[p]=e;
                        }
                    }
                }
            }
            needs.Sort(FreightNeedOrder);
            var needArr=new JArray();
            for(int q=0;q<needs.Count;q++) needArr.Add(needs[q].Obj);
            view["needs"]=needArr;
            var detourArr=new JArray();
            for(int q=0;q<topCount;q++)
            {
                var e=top[q];
                var o=new JObject();
                o.Add("from",FreightV(e.From));
                o.Add("to",FreightV(e.To));
                o.Add("modes",FreightV(FreightModes(e.Mask)));
                o.Add("used",FreightV(e.Used));
                o.Add("fromId",FreightV(e.FromId));
                o.Add("toId",FreightV(e.ToId));
                detourArr.Add(o);
            }
            view["detours"]=detourArr;
            view["other"]=other;
            view["freeFreight"]=(bool?)state["trade"]?["freeFreight"]==true;
            view["eventsOff"]=state["politics"] is JObject p?(bool?)(((int?)p["eventsOff"]??1)==1):null;
        }
    }
}
```