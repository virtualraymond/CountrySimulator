# NativeOrderTally.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeOrderTally.cs`
- JavaScript reference: `worker/snapshot.js`
- Model: claude-opus-5-5 (high effort); 31570 tokens in, 20620 out, about $0.54
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes (largest expected gain first; all speedups are unmeasured estimates)

1. **Record keys (data layout, allocations, hot path).** The `(Tag,int,int,string)` tuple dictionary is replaced by one entry array per side, kept in insertion order, plus a separate index for each kind of tag:
   - population groups use a dense array indexed by profession, with no hashing;
   - store and freight each use a single slot;
   - routes, holders and out-of-range population groups use a `long`-keyed dictionary;
   - imports use a `long`-keyed dictionary on (state, trader);
   - buildings and sites use a `string`-keyed dictionary.

   An existing key is now updated with one lookup instead of two (`TryGetValue` followed by the indexer set), and there is no tuple or string hashing for keys that carry no type. This is the per-book hot path in clearing. Estimate: about 2–4x on tally cost.

2. **Import attribution in `Rows` (algorithmic complexity).** Each import entry used to run `orders.Where(...).ToList()` over every trade row, which is O(entries × routes) and allocates each time. The new code makes one lazy pass that indexes the rows with `Good==g && Flow>0` by (Dst, Nation), keeping the original row order. Estimate: 5–50x on the import section when there are many routes; about 1.5–3x on `Rows` overall.

3. **Building and site type lookups in `Record` (hoisting and caching).** `w.State["buildings"]` and `w.State["sites"]` are now looked up once per book, lazily, instead of once per buyer or seller. The last id → type string is also reused within the book. This is safe because nothing writes to state during a `Record` call. Estimate: 1.2–2x on building and site lines.

4. **`Rows` dispatch (hot-path restructuring and allocations).**
   - A `switch` on the tag replaces chained string comparisons on the label.
   - `id.ToString()` is only computed for population entries, the only place it is used.
   - Rows for pops, sites, exports and imports are only built when their key is new.
   - The `new[]{Buy,Sell}` array and its enumerator are gone.
   - Each `Into` call does one map lookup instead of two before writing.

   Estimate: 1.1–1.3x.

## 2. Risks

None that change results:
- Insertion order of entries, the floating-point accumulation order (`old+q`), the import row order and the summation order are all preserved.
- `Type(...)` is still evaluated before the `quantity>0` check, so any exception thrown by malformed state still happens at the same point.
- The import index uses `Enumerable.Sum` over the same rows in the same order, so its return type and rounding are unchanged.

Compile-time assumption, not a behaviour change: the import index assumes the `TradeRows` rows' `Dst` and `Nation` are `int`, which is what the original comparisons with `int` imply. If they are another integral type, the `(long)` / `(uint)` packing casts need adjusting.

## 3. Optimised file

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

        struct Entry
        {
            internal Tag Kind;
            internal int Id, Trader;
            internal string Type;
            internal double Value;
        }

        // Entries are kept in first-insertion order (the order the former Dictionary enumerated in).
        // Each key family has its own index so the common keys need no tuple or string hashing.
        sealed class Side
        {
            internal Entry[] Entries=new Entry[8];
            internal int Count;
            readonly int[] pop;               // slot+1 per profession, 0 = none
            int store=-1, freight=-1;
            Dictionary<long,int> ints;        // Pop (out of range), Route, Holder
            Dictionary<long,int> imports;     // (state, trader)
            Dictionary<string,int> buildings, sites;

            internal Side(int professions) { pop=new int[Math.Max(1,professions)]; }

            int Add(Tag kind,int id,int trader,string type,double q)
            {
                if (Count==Entries.Length) Array.Resize(ref Entries,Count*2);
                ref var x=ref Entries[Count];
                x.Kind=kind; x.Id=id; x.Trader=trader; x.Type=type; x.Value=q;   // 0+q == q for q>0
                return Count++;
            }

            internal void Pop(int p,double q)
            {
                if(!(q>0))return;
                if ((uint)p<(uint)pop.Length)
                {
                    int s=pop[p]-1;
                    if (s>=0) Entries[s].Value+=q;
                    else pop[p]=Add(Tag.Pop,p,0,null,q)+1;
                }
                else Int(Tag.Pop,p,q);
            }

            internal void Int(Tag kind,int id,double q)
            {
                if(!(q>0))return;
                long key=((long)kind<<32)|(uint)id;
                if (ints==null) ints=new Dictionary<long,int>();
                if (ints.TryGetValue(key,out int s)) Entries[s].Value+=q;
                else ints.Add(key,Add(kind,id,0,null,q));
            }

            internal void Store(double q) => Single(ref store,Tag.Store,q);
            internal void Freight(double q) => Single(ref freight,Tag.Freight,q);

            void Single(ref int slot,Tag kind,double q)
            {
                if(!(q>0))return;
                if (slot>=0) Entries[slot].Value+=q;
                else slot=Add(kind,0,0,null,q);
            }

            internal void Building(string type,double q) => Text(ref buildings,Tag.Building,type,q);
            internal void Site(string type,double q) => Text(ref sites,Tag.Site,type,q);

            void Text(ref Dictionary<string,int> map,Tag kind,string type,double q)
            {
                if(!(q>0))return;
                if (map==null) map=new Dictionary<string,int>();
                if (map.TryGetValue(type,out int s)) Entries[s].Value+=q;
                else map.Add(type,Add(kind,0,0,type,q));
            }

            internal void Import(int state,int trader,double q)
            {
                if(!(q>0))return;
                long key=((long)state<<32)|(uint)trader;
                if (imports==null) imports=new Dictionary<long,int>();
                if (imports.TryGetValue(key,out int s)) Entries[s].Value+=q;
                else imports.Add(key,Add(Tag.Import,state,trader,null,q));
            }
        }
        sealed class Item
        {
            internal readonly Side Buy, Sell;
            internal double Normal;
            internal Item(int professions) { Buy=new Side(professions); Sell=new Side(professions); }
        }
        sealed class Week
        {
            internal int Number=-1, Nation=-1;
            internal readonly Dictionary<int,Item> Items=new Dictionary<int,Item>();
        }
        static readonly ConditionalWeakTable<NativeWorld,Week> Books=new ConditionalWeakTable<NativeWorld,Week>();

        // Per-book lookup of building / site types. Nothing writes the state during one Record call,
        // so the table lookup is hoisted and the last id's text is reused.
        struct TypeCache
        {
            readonly NativeWorld w;
            bool haveB, haveS;
            JArray b, s;
            int lastB, lastS;
            string typeB, typeS;

            internal TypeCache(NativeWorld w)
            {
                this.w=w; haveB=false; haveS=false; b=null; s=null; lastB=-1; lastS=-1; typeB=null; typeS=null;
            }

            internal string Building(int id)
            {
                if (!haveB) { b=w.State["buildings"] as JArray; haveB=true; }
                if (b!=null && (uint)id<b.Count)
                {
                    if (id==lastB) return typeB;
                    typeB=Scalar.Text(b[id]["type"])??"undefined"; lastB=id;
                    return typeB;
                }
                return "undefined";
            }

            internal string Site(int id)
            {
                if (!haveS) { s=w.State["sites"] as JArray; haveS=true; }
                if (s!=null && (uint)id<s.Count)
                {
                    if (id==lastS) return typeS;
                    typeS=Scalar.Text(s[id]["type"])??"undefined"; lastS=id;
                    return typeS;
                }
                return "undefined";
            }
        }

        // The clearing loops already filter on the player and state owner.
        // Bind once per pass. Rows can be read after the pass without retaining the world.
        internal static Action<OrderBook> ForPlayer(NativeWorld w,int nation)
        {
            var tables=NativeData.Tables(w.Data);
            int now=Scalar.Integer(w.State["week"]);
            int professions=tables.Has("professions")?Math.Max(1,tables["professions"].Count):1;
            var week=Books.GetValue(w,_=>new Week());
            return book=>{
                if (now!=week.Number || nation!=week.Nation)
                {
                    week.Items.Clear(); week.Number=now; week.Nation=nation;
                }
                Record(w,week,book,professions);
            };
        }

        static void Record(NativeWorld w,Week week,OrderBook book,int professions)
        {
            int g=book.IsService ? ~book.Item : book.Item;
            if (!week.Items.TryGetValue(g,out var e)) week.Items[g]=e=new Item(professions);
            e.Normal+=book.NormalTotal;
            var types=new TypeCache(w);
            var buy=e.Buy;
            bool service=book.IsService;
            foreach (ref readonly var b in book.Buyers)
            {
                switch(b.Type)
                {
                    case Holder.Households:buy.Pop(b.Id%professions,b.Quantity);break;
                    case Holder.Building:{ double q=b.Quantity; buy.Building(types.Building(b.Id),q); break; }
                    case Holder.Site:{ double q=b.Quantity; buy.Site(types.Site(b.Id),q); break; }
                    case Holder.Treasury:buy.Store(b.Quantity);break;
                    case Holder.Trader:
                        if(service)buy.Freight(b.Quantity);
                        else buy.Int(Tag.Route,b.Tag,b.Quantity);
                        break;
                    default:buy.Int(Tag.Holder,(int)b.Type,b.Quantity);break;
                }
            }
            var sell=e.Sell;
            foreach (ref readonly var s in book.Sellers)
            {
                switch(s.Type)
                {
                    case Holder.Building:{ double q=s.Offered; sell.Building(types.Building(s.Id),q); break; }
                    case Holder.Trader:sell.Import(book.State,s.Id,s.Offered);break;
                    default:sell.Int(Tag.Holder,(int)s.Type,s.Offered);break;
                }
            }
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
            var buy=new List<JObject>(); var sell=new List<JObject>();
            void Bump(JToken r,double qty)
            {
                NativeWorld.Put(r,"amount",(Scalar.OptionalReal(r["amount"])??0)+qty);
            }
            // Import attribution index: trade rows of this good with Flow>0, by (Dst, Nation), in row order.
            Dictionary<long,List<int>> land=null;
            for (int si=0;si<2;si++)
            {
                var side=si==0?e.Buy:e.Sell;
                var target=si==0?buy:sell;
                var entries=side.Entries;
                int count=side.Count;
                for (int i=0;i<count;i++)
                {
                    var en=entries[i];
                    int id=en.Id;
                    double q=en.Value;
                    switch(en.Kind)
                    {
                        case Tag.Pop:
                        {
                            string a=en.Type??id.ToString();
                            var r=pops[a];
                            if (r==null) { pops[a]=new JObject { ["prof"]=Id("professions",id,a) }; r=pops[a]; }
                            Bump(r,q);
                            break;
                        }
                        case Tag.Site:
                        {
                            string a=en.Type??id.ToString();
                            var r=sites[a];
                            if (r==null) { sites[a]=new JObject { ["type"]=a }; r=sites[a]; }
                            Bump(r,q);
                            break;
                        }
                        case Tag.Route:
                        {
                            int k=id;
                            int? dst=(uint)k<orders.Count?(int?)orders[k].Dst:null;
                            string key=dst?.ToString()??"undefined";
                            var r=exports[key];
                            if (r==null) { exports[key]=dst.HasValue?Place(dst.Value):new JObject { ["state"]=null }; r=exports[key]; }
                            Bump(r,q);
                            break;
                        }
                        case Tag.Import:
                        {
                            if (land==null)
                            {
                                land=new Dictionary<long,List<int>>();
                                for (int j=0;j<orders.Count;j++)
                                {
                                    var o=orders[j];
                                    if (o.Good==g && o.Flow>0)
                                    {
                                        long lk=((long)o.Dst<<32)|(uint)o.Nation;
                                        if (!land.TryGetValue(lk,out var lst)) land[lk]=lst=new List<int>();
                                        lst.Add(j);
                                    }
                                }
                            }
                            land.TryGetValue(((long)id<<32)|(uint)en.Trader,out var rows);
                            if (rows==null || !(rows.Sum(j=>orders[j].Flow)>0))
                            {
                                var r=imports["none"];
                                if (r==null) { imports["none"]=new JObject { ["state"]=null }; r=imports["none"]; }
                                Bump(r,q);
                            }
                            else
                            {
                                var total=rows.Sum(j=>orders[j].Flow);
                                foreach (int j in rows)
                                {
                                    var o=orders[j];
                                    string key=o.Src.ToString();
                                    var r=imports[key];
                                    if (r==null) { imports[key]=Place(o.Src); r=imports[key]; }
                                    Bump(r,q*o.Flow/total);
                                }
                            }
                            break;
                        }
                        default:
                        {
                            var tag=en.Kind;
                            var row=new JObject { ["kind"]=tag==Tag.Holder?"other":Labels[(int)tag],["amount"]=q };
                            if (tag==Tag.Holder) row["holder"]=id;
                            if (tag==Tag.Building) row["type"]=en.Type??id.ToString();
                            target.Add(row);
                            break;
                        }
                    }
                }
            }
            void Group(List<JObject> rows,string kind,JObject map)
            {
                if (!map.HasValues) return;
                var parts=new JArray(map.Properties().Select(p=>p.Value).OrderByDescending(x=>Scalar.Real(x["amount"])));
                rows.Add(new JObject { ["kind"]=kind,["amount"]=parts.Sum(x=>Scalar.Real(x["amount"])),["parts"]=parts });
            }
            Group(buy,"pops",pops); Group(buy,"sites",sites); Group(buy,"exports",exports); Group(sell,"imports",imports);
            void Write(string name,List<JObject> rows)
            {
                var sorted=new JArray(rows.OrderByDescending(x=>Scalar.Real(x["amount"])));
                result[name]=sorted; result[name+"Total"]=sorted.Sum(x=>Scalar.Real(x["amount"]));
            }
            Write("buy",buy); Write("sell",sell);
            return result;
        }
    }
}
```