# NativeOrderTally.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeOrderTally.cs`
- JavaScript reference: `core/market/clearing.js`
- Model: claude-opus-5-5 (high effort); 20096 tokens in, 26164 out, about $0.60
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Data layout / allocations in `Record`, the hot path called for every book.** Replaced `Dictionary<(Tag,int,int,string),double>` with a purpose-built hash map. It uses struct-of-arrays keys `(Tag,id,trader,typeIndex)`, chained buckets and a mixed integer hash. Type strings are interned once per week to `int` ids, so no string is hashed or compared per entry, and `ValueTuple`/`EqualityComparer` dispatch is gone. Entries are still stored and enumerated in first-insertion order, and each key still accumulates `old+q` in the same order. Estimated 3–6× per recorded entry (unmeasured).

2. **Caching / hoisting in `Record`.** Building and site types now come from a per-book cache: an array indexed by id and validated by a stamp. The `w.State["buildings"|"sites"]` lookup happens once per book instead of once per entry. Previously every building or site entry did a JObject lookup, a JArray index, a `["type"]` lookup and `Scalar.Text`; now that work happens once per distinct id per book. The lookup still runs before the `quantity>0` test, so exceptions happen at the same entry. Estimated 2–5× on building-heavy books (unmeasured).

3. **Algorithmic complexity in `Rows` imports.** Each import entry used to scan all trade rows (`orders.Where(...).ToList()`), which is O(imports × trade rows). Now one pass builds a `(Dst,Nation)` index of rows with `Good==g && Flow>0`, keeping the original row order, so the cost is O(trade rows + imports). The `Sum(r=>r.Flow)` overload and the order of the parts are unchanged. Estimated 10–100× for `Rows` on large trade networks (unmeasured).

4. **Allocations in `Rows`.** The `Into` helper built a fresh row object, including `Place()`, its JObjects and table lookups, for every contribution even when the key already existed. Rows are now created only when the key is new; row construction is pure, so the output is identical. Estimated 1.5–3× fewer allocations in `Rows` (unmeasured).

5. **LINQ removal in `Rows` sorting and totals.** `OrderByDescending` and `Sum` are replaced by keys computed once and an index sort with an index tie-break. This gives exactly the same stable descending order, including NaN and ±0 handling via `double.CompareTo`. Totals are summed sequentially in sorted order, as before, and `JArray` construction is kept so parented values are still cloned. Small gain, about 1.2–2× for that step (unmeasured).

6. **Hot-path restructuring: kind dispatch.** The string comparisons on `Labels` in `Rows` are replaced by a switch on the tag enum, and `id.ToString()` is only called where it is used. A static callback replaces the per-call lambda in `ForPlayer`. Trivial gain (unmeasured).

## Risks

- **Compile-time assumption, no behaviour change:** the import index assumes trade rows expose `int`-compatible `Dst`/`Nation` fields and that `TradeRows.Get` returns a single `IEnumerable<T>`. The original code already treats them this way (`orders[k].Dst` is cast to `int?`, `r.Nation==trader`).
- **Left out deliberately:** caching building and site types across books within a pass would be faster. It would only be safe if a row's `type` can never change during clearing, which this file cannot guarantee, so the cache stays per book.
- Otherwise none.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.CompilerServices;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // The worker observes bids and offers at the clearing price, before
    // rationing and sales. These observations are never written into a save.
    public static class NativeOrderTally
    {
        enum Tag : byte { Pop, Building, Site, Store, Route, Freight, Import, Holder }
        static readonly string[] Labels={"pop","building","site","store","route","freight","import","holder"};

        // Insertion-ordered accumulator keyed by (kind, id, trader, interned type; -1 = no type).
        sealed class Side
        {
            internal Tag[] Kinds; internal int[] Ids, Traders, Types; internal double[] Values;
            int[] buckets, next;
            internal int Count;

            internal Side()
            {
                const int c=8;
                Kinds=new Tag[c]; Ids=new int[c]; Traders=new int[c]; Types=new int[c]; Values=new double[c];
                next=new int[c]; buckets=new int[c*2];
            }

            [MethodImpl(MethodImplOptions.AggressiveInlining)]
            static int Hash(Tag kind,int id,int trader,int type)
            {
                uint h=(uint)id*0x9E3779B1u;
                h^=(uint)trader*0x85EBCA77u;
                h^=(uint)type*0xC2B2AE3Du;
                h^=(uint)kind*0x27D4EB2Fu;
                h^=h>>15; h*=0x2C1B3C6Du; h^=h>>12;
                return (int)h;
            }

            internal void Record(double quantity,Tag kind,int id,int trader,int type)
            {
                if(!(quantity>0))return;
                int h=Hash(kind,id,trader,type);
                int mask=buckets.Length-1;
                for(int i=buckets[h&mask]-1;i>=0;i=next[i])
                {
                    if(Ids[i]==id && Types[i]==type && Traders[i]==trader && Kinds[i]==kind)
                    {
                        Values[i]=Values[i]+quantity;
                        return;
                    }
                }
                if(Count==Ids.Length){ Grow(); mask=buckets.Length-1; }
                int n=Count++;
                Kinds[n]=kind; Ids[n]=id; Traders[n]=trader; Types[n]=type; Values[n]=quantity; // 0+quantity
                int bk=h&mask; next[n]=buckets[bk]-1; buckets[bk]=n+1;
            }

            void Grow()
            {
                int c=Ids.Length*2;
                Array.Resize(ref Kinds,c); Array.Resize(ref Ids,c); Array.Resize(ref Traders,c);
                Array.Resize(ref Types,c); Array.Resize(ref Values,c);
                next=new int[c]; buckets=new int[c*2];
                int mask=buckets.Length-1;
                for(int i=0;i<Count;i++)
                {
                    int bk=Hash(Kinds[i],Ids[i],Traders[i],Types[i])&mask;
                    next[i]=buckets[bk]-1; buckets[bk]=i+1;
                }
            }
        }

        sealed class Item
        {
            internal readonly Side Buy=new Side(), Sell=new Side();
            internal double Normal;
        }

        // Per-book cache of a state table's row types (valid only for the book whose stamp it carries).
        sealed class TypeCache
        {
            readonly string table;
            int[] stamps=new int[0], types=new int[0];
            JArray rows; int fetched;
            internal TypeCache(string table){ this.table=table; }
            internal void Forget(){ Array.Clear(stamps,0,stamps.Length); fetched=0; rows=null; }
            internal int Get(Week week,NativeWorld w,int id,int stamp)
            {
                if(fetched!=stamp)
                {
                    fetched=stamp;
                    rows=w.State[table] as JArray;
                    if(rows!=null && stamps.Length<rows.Count)
                    {
                        int c=Math.Max(rows.Count,stamps.Length*2);
                        stamps=new int[c]; types=new int[c];
                    }
                }
                if(rows==null || (uint)id>=(uint)rows.Count) return week.Undefined;
                if(stamps[id]==stamp) return types[id];
                int t=week.Intern(Scalar.Text(rows[id]["type"])??"undefined");
                stamps[id]=stamp; types[id]=t;
                return t;
            }
        }

        sealed class Week
        {
            internal int Number=-1, Nation=-1;
            internal readonly Dictionary<int,Item> Items=new Dictionary<int,Item>();
            readonly List<string> names=new List<string>();
            readonly Dictionary<string,int> index=new Dictionary<string,int>(StringComparer.Ordinal);
            internal int Undefined;
            int stamp;
            internal readonly TypeCache Buildings=new TypeCache("buildings"), Sites=new TypeCache("sites");

            internal Week(){ Undefined=Intern("undefined"); }

            internal void Reset(int number,int nation)
            {
                Items.Clear();
                names.Clear(); index.Clear();
                Undefined=Intern("undefined");
                Number=number; Nation=nation;
            }

            internal int Intern(string s)
            {
                if(!index.TryGetValue(s,out int i)){ i=names.Count; names.Add(s); index.Add(s,i); }
                return i;
            }

            internal string Name(int i)=>i<0?null:names[i];

            internal int NextStamp()
            {
                if(stamp==int.MaxValue){ stamp=0; Buildings.Forget(); Sites.Forget(); }
                return ++stamp;
            }
        }

        static readonly ConditionalWeakTable<NativeWorld,Week> Books=new ConditionalWeakTable<NativeWorld,Week>();
        static readonly ConditionalWeakTable<NativeWorld,Week>.CreateValueCallback NewWeek=_=>new Week();

        // The clearing loops already filter on the player and state owner.
        // Bind once per pass. Rows can be read after the pass without retaining the world.
        internal static Action<OrderBook> ForPlayer(NativeWorld w,int nation)
        {
            var tables=NativeData.Tables(w.Data);
            int now=Scalar.Integer(w.State["week"]);
            int professions=tables.Has("professions")?Math.Max(1,tables["professions"].Count):1;
            var week=Books.GetValue(w,NewWeek);
            return book=>{
                if (now!=week.Number || nation!=week.Nation) week.Reset(now,nation);
                Record(w,week,book,professions);
            };
        }

        static void Record(NativeWorld w,Week week,OrderBook book,int professions)
        {
            bool service=book.IsService;
            int g=service ? ~book.Item : book.Item;
            if (!week.Items.TryGetValue(g,out var e)) week.Items[g]=e=new Item();
            e.Normal+=book.NormalTotal;
            int stamp=week.NextStamp();
            var buildings=week.Buildings; var sites=week.Sites;
            var buySide=e.Buy;
            foreach (ref readonly var b in book.Buyers)
            {
                switch(b.Type)
                {
                    case Holder.Households:buySide.Record(b.Quantity,Tag.Pop,b.Id%professions,0,-1);break;
                    case Holder.Building:
                    {
                        double q=b.Quantity;
                        int t=buildings.Get(week,w,b.Id,stamp);
                        buySide.Record(q,Tag.Building,0,0,t);
                        break;
                    }
                    case Holder.Site:
                    {
                        double q=b.Quantity;
                        int t=sites.Get(week,w,b.Id,stamp);
                        buySide.Record(q,Tag.Site,0,0,t);
                        break;
                    }
                    case Holder.Treasury:buySide.Record(b.Quantity,Tag.Store,0,0,-1);break;
                    case Holder.Trader:
                        if(service)buySide.Record(b.Quantity,Tag.Freight,0,0,-1);
                        else buySide.Record(b.Quantity,Tag.Route,b.Tag,0,-1);
                        break;
                    default:buySide.Record(b.Quantity,Tag.Holder,(int)b.Type,0,-1);break;
                }
            }
            var sellSide=e.Sell;
            int state=book.State;
            foreach (ref readonly var s in book.Sellers)
            {
                switch(s.Type)
                {
                    case Holder.Building:
                    {
                        double q=s.Offered;
                        int t=buildings.Get(week,w,s.Id,stamp);
                        sellSide.Record(q,Tag.Building,0,0,t);
                        break;
                    }
                    case Holder.Trader:sellSide.Record(s.Offered,Tag.Import,state,s.Id,-1);break;
                    default:sellSide.Record(s.Offered,Tag.Holder,(int)s.Type,0,-1);break;
                }
            }
        }

        static class Empty<T> { internal static readonly List<T> List=new List<T>(); }

        static long Pair(int a,int b)=>((long)a<<32)|(uint)b;

        static Dictionary<long,List<T>> IndexLanded<T>(IEnumerable<T> rows,Func<T,bool> keep,Func<T,long> key)
        {
            var d=new Dictionary<long,List<T>>();
            foreach (var r in rows)
            {
                if (!keep(r)) continue;
                long k=key(r);
                if (!d.TryGetValue(k,out var l)) d[k]=l=new List<T>();
                l.Add(r);
            }
            return d;
        }

        static List<T> Lookup<T>(Dictionary<long,List<T>> d,long k)=>d.TryGetValue(k,out var l)?l:Empty<T>.List;

        static void AddAmount(JToken r,double qty)
        {
            NativeWorld.Put(r,"amount",(Scalar.OptionalReal(r["amount"])??0)+qty);
        }

        // Stable descending sort by Scalar.Real(x["amount"]) (as OrderByDescending); returns the sequential sum in sorted order.
        static double SortDescending(JToken[] items)
        {
            int n=items.Length;
            var keys=new double[n];
            for (int i=0;i<n;i++) keys[i]=Scalar.Real(items[i]["amount"]);
            var order=new int[n];
            for (int i=0;i<n;i++) order[i]=i;
            if (n>1)
                Array.Sort(order,(x,y)=>{ int c=keys[y].CompareTo(keys[x]); return c!=0?c:x.CompareTo(y); });
            var sorted=new JToken[n];
            double total=0;
            for (int k=0;k<n;k++){ int i=order[k]; sorted[k]=items[i]; total+=keys[i]; }
            Array.Copy(sorted,items,n);
            return total;
        }

        public static JObject Rows(NativeWorld w,int n,int g)
        {
            var result=new JObject { ["week"]=null,["buy"]=new JArray(),["sell"]=new JArray(),["buyTotal"]=0,["sellTotal"]=0 };
            if (!Books.TryGetValue(w,out var week) || week.Number!=Scalar.Integer(w.State["week"])-1 || week.Nation!=n) return result;
            result["week"]=week.Number;
            week.Items.TryGetValue(g,out var e);
            result["normalTotal"]=e?.Normal??0;
            if (e==null) return result;
            var tables=NativeData.Tables(w.Data);
            var orders=TradeRows.Get(w);
            var owners=w.Column(w.State["states"]["nation"]);
            string Id(string table,int i,string fallback=null) => tables.Has(table) && i>=0 && i<tables[table].Count ?
                Scalar.Text(tables[table][i]["id"]) : fallback;
            JObject Place(int x)
            {
                if (x<0) return new JObject { ["region"]=Id("overseas_regions",~x,(~x).ToString()),["nation"]=null,["own"]=false };
                int owner=x<owners.Length?NativeWorld.IntegerAt(owners, x):-1;
                return new JObject { ["state"]=Id("states",x,x.ToString()),["nation"]=Id("nations",owner),["own"]=owner==n };
            }
            var pops=new JObject(); var sites=new JObject(); var exports=new JObject(); var imports=new JObject();
            var buy=new List<JToken>(); var sell=new List<JToken>();

            bool anyImport=false;
            for (int i=0;i<e.Buy.Count && !anyImport;i++) if (e.Buy.Kinds[i]==Tag.Import) anyImport=true;
            for (int i=0;i<e.Sell.Count && !anyImport;i++) if (e.Sell.Kinds[i]==Tag.Import) anyImport=true;
            var landed=anyImport ? IndexLanded(orders,r=>r.Good==g && r.Flow>0,r=>Pair(r.Dst,r.Nation)) : null;

            for (int sideIx=0;sideIx<2;sideIx++)
            {
                var side=sideIx==0?e.Buy:e.Sell;
                var rows=sideIx==0?buy:sell;
                for (int i=0;i<side.Count;i++)
                {
                    Tag tag=side.Kinds[i];
                    int id=side.Ids[i];
                    string type=week.Name(side.Types[i]);
                    double q=side.Values[i];
                    switch (tag)
                    {
                        case Tag.Pop:
                        {
                            string a=type??id.ToString();
                            var r=pops[a];
                            if (r==null) pops[a]=r=new JObject { ["prof"]=Id("professions",id,a) };
                            AddAmount(r,q);
                            break;
                        }
                        case Tag.Site:
                        {
                            string a=type??id.ToString();
                            var r=sites[a];
                            if (r==null) sites[a]=r=new JObject { ["type"]=a };
                            AddAmount(r,q);
                            break;
                        }
                        case Tag.Route:
                        {
                            int k=id;
                            int? dst=(uint)k<orders.Count?(int?)orders[k].Dst:null;
                            string key=dst?.ToString()??"undefined";
                            var r=exports[key];
                            if (r==null) exports[key]=r=(dst.HasValue?Place(dst.Value):new JObject { ["state"]=null });
                            AddAmount(r,q);
                            break;
                        }
                        case Tag.Import:
                        {
                            int s=id, trader=side.Traders[i];
                            var land=Lookup(landed,Pair(s,trader));
                            double total=land.Sum(r=>r.Flow);
                            if (total<=0)
                            {
                                var r=imports["none"];
                                if (r==null) imports["none"]=r=new JObject { ["state"]=null };
                                AddAmount(r,q);
                            }
                            else foreach (var lr in land)
                            {
                                string key=lr.Src.ToString();
                                var r=imports[key];
                                if (r==null) imports[key]=r=Place(lr.Src);
                                AddAmount(r,q*lr.Flow/total);
                            }
                            break;
                        }
                        default:
                        {
                            var row=new JObject { ["kind"]=tag==Tag.Holder?"other":Labels[(int)tag],["amount"]=q };
                            if (tag==Tag.Holder) row["holder"]=id;
                            if (tag==Tag.Building) row["type"]=type??id.ToString();
                            rows.Add(row);
                            break;
                        }
                    }
                }
            }
            void Group(List<JToken> rows,string kind,JObject map)
            {
                if (!map.HasValues) return;
                var vals=new JToken[map.Count];
                int c=0;
                foreach (var p in map.Properties()) vals[c++]=p.Value;
                double total=SortDescending(vals);
                var parts=new JArray(vals);
                rows.Add(new JObject { ["kind"]=kind,["amount"]=total,["parts"]=parts });
            }
            Group(buy,"pops",pops); Group(buy,"sites",sites); Group(buy,"exports",exports); Group(sell,"imports",imports);
            void Write(string name,List<JToken> rows)
            {
                var arr=rows.ToArray();
                double total=SortDescending(arr);
                var sorted=new JArray(arr);
                result[name]=sorted; result[name+"Total"]=total;
            }
            Write("buy",buy); Write("sell",sell);
            return result;
        }
    }
}
```