# SaveReaderRemap.cs (act)

- C# file: `Unity/Assets/Simulation/Native/SaveReaderRemap.cs`
- JavaScript reference: `saves/codec.js`
- Model: claude-opus-5-5 (high effort); 8323 tokens in, 19378 out, about $0.42
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Hot path, allocations (`Move`)**: the per-element `Array.GetValue`/`SetValue` (two boxings and a type check per element) is replaced by a generic `T[]` scatter. It dispatches on the actual array type and keeps the boxed path only when the source and target element types differ, so widening and exceptions stay identical. Estimated **10–30× on this loop** (unmeasured).
2. **Algorithmic / hoisting (`Move`)**: the axis lookup `maps[axes[d]][cursor[d]]`, done for every element and every dimension, is replaced by per-axis offset tables precomputed once (`k*stride`, or `-1`). The prefix index is now computed once per row instead of once per element. Estimated **2–4×** on top of change 1 (unmeasured).
3. **Contiguous copy (`Move`)**: when the last axis maps one-to-one (the common `[axis,"*"]` layout, where the free axis is last), each row becomes one `Array.Copy` with the same `idx<b.Length` clipping. Estimated **another 3–10×** for those fields (unmeasured).
4. **Hot path (`RemapTrade` held matrix)**: the triple loop no longer calls a closure for every cell. It hoists the base indices and skips whole unmapped nation/state rows. The original loop is kept as a fallback when `saved` is too short, so the same `IndexOutOfRangeException` is still thrown. Estimated **2–4×** (unmeasured).
5. **Allocations (services wage fill)**: when the column is `double[]` (and wages is `double[]`, or the field is `band`), it writes directly. This removes `Convert.ChangeType`, `Convert.ToDouble` and boxing per element. Other types keep the exact original path. Estimated **10×** on that loop (unmeasured).
6. **Allocations (`legs` copy)**: each typed array is decoded once instead of twice. The array is converted with typed loops instead of `Cast<object>().Select(Convert.ToDouble)`, which boxes every element. The values are the same exact widenings. Estimated **5–10×** on that step (unmeasured).
7. **Caching (buildings)**: `tables["goods"].IndexOf(name)` is memoised in a dictionary for the whole buildings pass, and the per-row field-name array is now a static array. Estimated **2–5× on the buildings pass** if `IndexOf` is a linear scan (unmeasured).
8. **Small cleanup**: the LINQ `Select`/`Aggregate` in `Move` became plain loops. They keep the same evaluation order and the same `checked` overflow. Minor gain.

Kept unchanged on purpose:
- **`RepriceConstruction`**: hoisting `w.Column(sv["band"])` or `basis.Length/ns` could change behaviour. It could throw when `ns==0`, or behave differently depending on how `Column` caches.
- **ID maps**: these still use `tables[axis].IndexOf`, because the table type's semantics are not visible from this file.

## Risks

- **Change 7**: assumes `tables["goods"].IndexOf` is deterministic and that `tables` is not changed during `Remap`. This is very likely, but it is not visible from this file.
- **Change 3**: assumes `Read` returns distinct arrays for `source` and `initial`. It falls back to element-wise copying when both are the same instance, so behaviour is still identical.
- **All other changes**: none. Odd axis lists (a repeated `"*"`) and mixed element types use the original logic.

```csharp
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeSaveReader
    {
        static readonly string[] RemapStockFields={"held","inStock","outAvg","soldAvg"};

        // Older campaigns without finance can move across changed axes. Finance
        // saves deliberately reject that move, apart from the 56 -> 64 upgrade.
        static void Remap(JObject state,JToken ids,JToken now,JObject model,GameTables tables,Action<string,JObject> note)
        {
            var fresh=model["state"];
            var maps=new Dictionary<string,int[]>();
            foreach (string axis in new[]{"goods","states","nations"})
            {
                var before=ids[axis].Values<string>().ToArray();
                var after=now[axis].Values<string>().ToArray();
                var old=new HashSet<string>(before);
                maps[axis]=before.Select(id=>tables[axis].IndexOf(id)).ToArray();
                var removed=new JArray(before.Where((id,i)=>maps[axis][i]<0));
                var added=new JArray(after.Where(id=>!old.Contains(id)));
                if (removed.Count>0) note("ids-removed",new JObject {["table"]=axis,["ids"]=removed});
                if (added.Count>0) note("ids-added",new JObject {["table"]=axis,["ids"]=added});
            }
            JObject Move(JToken source,JToken initial,string[] axes,string path)
            {
                var a=Read(source);
                int free=Array.IndexOf(axes,"*");
                int n=axes.Length;
                int[] src=new int[n];
                for (int d=0;d<n;d++) src[d]=axes[d]=="*"?1:maps[axes[d]].Length;
                int[] dst=new int[n];
                for (int d=0;d<n;d++) dst[d]=axes[d]=="*"?1:tables[axes[d]].Count;
                int oldSize=1;
                for (int d=0;d<n;d++) oldSize=checked(oldSize*src[d]);
                int newSize=1;
                for (int d=0;d<n;d++) newSize=checked(newSize*dst[d]);
                int size=free<0 ? newSize : checked((int)((long)a.Length*newSize/Math.Max(1,oldSize)));
                var b=Typed(initial) ? Read(initial) : Array.CreateInstance(a.GetType().GetElementType(),size);
                string type=(string)(Typed(initial)?initial:source)["$ta"];
                if (a.Length==0) return SaveArrays.Encode(type,b);
                if (oldSize==0 || a.Length%oldSize!=0 || free<0 && a.Length!=oldSize)
                    throw new InvalidDataException("The save is damaged: "+path+" has the wrong length.");
                if (free>=0)
                {
                    if ((long)(a.Length/oldSize)*newSize!=b.Length) return SaveArrays.Encode(type,b);
                    src[free]=dst[free]=a.Length/oldSize;
                }
                bool simple=n>0;
                for (int d=0;d<n && simple;d++) if (d!=free && axes[d]=="*") simple=false;
                if (!simple)
                {
                    RemapMoveSlow(a,b,axes,free,src,dst,maps);
                    return SaveArrays.Encode(type,b);
                }
                var off=new int[n][];
                int stride=1;
                for (int d=n-1;d>=0;d--)
                {
                    var o=new int[src[d]];
                    int[] map=d==free ? null : maps[axes[d]];
                    for (int c=0;c<o.Length;c++)
                    {
                        int k=map==null ? c : map[c];
                        o[c]=k<0 ? -1 : k*stride;
                    }
                    off[d]=o;
                    stride*=dst[d];
                }
                bool same=!ReferenceEquals(a,b);
                switch (a)
                {
                    case double[] x when same && b is double[] y: RemapScatter(x,y,off); break;
                    case float[] x when same && b is float[] y: RemapScatter(x,y,off); break;
                    case int[] x when same && b is int[] y: RemapScatter(x,y,off); break;
                    case uint[] x when same && b is uint[] y: RemapScatter(x,y,off); break;
                    case short[] x when same && b is short[] y: RemapScatter(x,y,off); break;
                    case ushort[] x when same && b is ushort[] y: RemapScatter(x,y,off); break;
                    case sbyte[] x when same && b is sbyte[] y: RemapScatter(x,y,off); break;
                    case byte[] x when same && b is byte[] y: RemapScatter(x,y,off); break;
                    default: RemapScatterBoxed(a,b,off); break;
                }
                return SaveArrays.Encode(type,b);
            }
            foreach (var section in state.Properties().ToArray())
            {
                string name=section.Name;
                if (name=="dims" || name=="trade" || name=="legs" || name=="continent") continue;
                if (section.Value is JArray list)
                {
                    if (list.Count==0 || name=="alerts") continue;
                    if (name!="buildings") throw new InvalidDataException("The tables changed and \""+name+"\" cannot be moved to the new tables yet.");
                    var recipes=new HashSet<string>(model["recipes"].Values<string>());
                    var goodKnown=new Dictionary<string,bool>(StringComparer.Ordinal);
                    var moved=new JArray();
                    foreach (var row in list)
                    {
                        int s=maps["states"][(int)row["state"]];
                        if (s<0) continue;
                        row["state"]=s;
                        foreach (var field in RemapStockFields)
                        {
                            var stock=new JObject();
                            if (row[field] is JObject original)
                                foreach (var p in original.Properties().OrderBy(p=>p.Name,StringComparer.Ordinal))
                                {
                                    if (!goodKnown.TryGetValue(p.Name,out bool known))
                                    {
                                        known=tables["goods"].IndexOf(p.Name)>=0;
                                        goodKnown[p.Name]=known;
                                    }
                                    if (known) stock[p.Name]=p.Value;
                                }
                            row[field]=stock;
                        }
                        if ((string)row["method"]!=null && !recipes.Contains((string)row["method"]))
                        {
                            row["method"]=model["methods"][(string)row["type"]];
                            row["inFill"]=new JArray();
                        }
                        if (!(row["inFill"] is JArray)) row["inFill"]=new JArray();
                        if (!(row["acct"] is JObject)) row["acct"]=new JObject();
                        moved.Add(row);
                    }
                    section.Value=moved;
                    continue;
                }
                if (!(section.Value is JObject obj)) continue;
                if (name=="services") { section.Value=fresh[name]; continue; }
                foreach (var field in obj.Properties().Where(p=>Typed(p.Value)).ToList())
                {
                    var axes=model["axes"][name] as JArray;
                    if (axes==null) throw new InvalidDataException("The tables changed and \""+name+"\" has no known axes.");
                    var baseline=fresh[name]?[field.Name];
                    string path=name+"."+field.Name;
                    if (path=="states.nation" && baseline!=null) { field.Value=baseline; continue; }
                    // Browser uses nullish coalescing: a null key uses the section axes.
                    string[] dims=(model["keys"][path] as JArray ?? axes).Values<string>().ToArray();
                    if (dims.Length==0) continue;
                    if (dims.Length==1) dims=new[]{dims[0],"*"};
                    field.Value=Move(field.Value,baseline,dims,path);
                }
            }
            state["dims"]=fresh["dims"];
            if (state["services"] is JObject services)
            {
                var wages=Read(state["labour"]["wage"]);
                int stride=Math.Max(1,tables.Rows("professions").Count());
                int prof=(int)model["servants"];
                var flags=model["services"].Values<bool>().ToArray();
                foreach (string field in new[]{"base","price","lastPrice","band"})
                {
                    if (field!="base" && Flag(services["frozen"])) continue;
                    var column=Read(services[field]);
                    bool band=field=="band";
                    if (column is double[] dc && (band || wages is double[]))
                    {
                        var wd=wages as double[];
                        for (int i=0;i<dc.Length;i++)
                            if (flags[i%flags.Length])
                                dc[i]=band ? 0.0 : wd[i/flags.Length*stride+prof];
                    }
                    else
                    {
                        for (int i=0;i<column.Length;i++)
                            if (flags[i%flags.Length])
                                column.SetValue(Convert.ChangeType(band?0:Convert.ToDouble(wages.GetValue(i/flags.Length*stride+prof)),column.GetType().GetElementType()),i);
                    }
                    services[field]=SaveArrays.Encode((string)services[field]["$ta"],column);
                }
            }
            RemapTrade(state,fresh,maps,tables);
        }

        // Row-major scatter, same visiting order as the cursor walk; off[d][c] is the
        // destination contribution of coordinate c on axis d, or -1 when it was removed.
        static void RemapScatter<T>(T[] a,T[] b,int[][] off)
        {
            int n=off.Length,last=n-1;
            int[] lastOff=off[last];
            int inner=lastOff.Length;
            bool identity=true;
            for (int c=0;c<inner;c++) if (lastOff[c]!=c) { identity=false; break; }
            int[] cursor=new int[n];
            int i=0,total=a.Length,bl=b.Length;
            while (i<total)
            {
                int baseIdx=0;
                for (int d=0;d<last;d++)
                {
                    int o=off[d][cursor[d]];
                    if (o<0) { baseIdx=-1; break; }
                    baseIdx+=o;
                }
                if (baseIdx<0) i+=inner;
                else if (identity)
                {
                    int cnt=Math.Min(inner,bl-baseIdx);
                    if (cnt>0) Array.Copy(a,i,b,baseIdx,cnt);
                    i+=inner;
                }
                else
                {
                    for (int c=0;c<inner;c++,i++)
                    {
                        int o=lastOff[c];
                        if (o>=0)
                        {
                            int idx=baseIdx+o;
                            if (idx<bl) b[idx]=a[i];
                        }
                    }
                }
                for (int d=last-1;d>=0;d--)
                {
                    if (++cursor[d]<off[d].Length) break;
                    cursor[d]=0;
                }
            }
        }

        static void RemapScatterBoxed(Array a,Array b,int[][] off)
        {
            int n=off.Length,last=n-1;
            int[] lastOff=off[last];
            int inner=lastOff.Length;
            int[] cursor=new int[n];
            int i=0,total=a.Length,bl=b.Length;
            while (i<total)
            {
                int baseIdx=0;
                for (int d=0;d<last;d++)
                {
                    int o=off[d][cursor[d]];
                    if (o<0) { baseIdx=-1; break; }
                    baseIdx+=o;
                }
                if (baseIdx<0) i+=inner;
                else
                {
                    for (int c=0;c<inner;c++,i++)
                    {
                        int o=lastOff[c];
                        if (o>=0)
                        {
                            int idx=baseIdx+o;
                            if (idx<bl) b.SetValue(a.GetValue(i),idx);
                        }
                    }
                }
                for (int d=last-1;d>=0;d--)
                {
                    if (++cursor[d]<off[d].Length) break;
                    cursor[d]=0;
                }
            }
        }

        // Original element walk, kept for unusual axis lists (e.g. a repeated "*").
        static void RemapMoveSlow(Array a,Array b,string[] axes,int free,int[] src,int[] dst,Dictionary<string,int[]> maps)
        {
            int[] cursor=new int[axes.Length];
            for (int i=0;i<a.Length;i++)
            {
                int index=0;
                for (int d=0;d<axes.Length;d++)
                {
                    int k=d==free ? cursor[d] : maps[axes[d]][cursor[d]];
                    if (k<0) { index=-1; break; }
                    index=index*dst[d]+k;
                }
                if (index>=0 && index<b.Length) b.SetValue(a.GetValue(i),index);
                for (int d=axes.Length-1;d>=0;d--)
                {
                    if (++cursor[d]<src[d]) break;
                    cursor[d]=0;
                }
            }
        }

        static double[] RemapToDoubles(Array a)
        {
            var r=new double[a.Length];
            switch (a)
            {
                case double[] x: Array.Copy(x,r,x.Length); break;
                case float[] x: for (int i=0;i<x.Length;i++) r[i]=x[i]; break;
                case int[] x: for (int i=0;i<x.Length;i++) r[i]=x[i]; break;
                case uint[] x: for (int i=0;i<x.Length;i++) r[i]=x[i]; break;
                case short[] x: for (int i=0;i<x.Length;i++) r[i]=x[i]; break;
                case ushort[] x: for (int i=0;i<x.Length;i++) r[i]=x[i]; break;
                case sbyte[] x: for (int i=0;i<x.Length;i++) r[i]=x[i]; break;
                case byte[] x: for (int i=0;i<x.Length;i++) r[i]=x[i]; break;
                default:
                    for (int i=0;i<r.Length;i++) r[i]=Convert.ToDouble(a.GetValue(i));
                    break;
            }
            return r;
        }

        static void RepriceConstruction(NativeWorld w,GameTables tables)
        {
            int k=NativeServices.ServiceOf(w);
            if (k<0 || !(w.State["services"] is JObject sv) || tables.Find("services","construction")?["basePrice"]?.Type is JTokenType.Float or JTokenType.Integer) return;
            var price=w.Column<double>(sv["price"]);
            var last=w.Column<double>(sv["lastPrice"]);
            var basis=w.Column<double>(sv["base"]);
            var local=w.State["markets"]["base"] is JObject m ? w.Column<double>(m) : null;
            int ns=tables["states"].Count, ng=tables["goods"].Count;
            for (int s=0;s<ns;s++)
            {
                int i=s*(basis.Length/ns)+k;
                double cost=0;
                foreach (var (g,q) in NativeServices.PointQty(w,s))
                    cost+=q*(local!=null ? local[s*ng+g] : (double?)tables["goods"][g]["basePrice"]??1);
                basis[i]=cost;
                if (price[i]!=1 || last[i]!=1) continue;
                price[i]=last[i]=cost;
                var band=w.Column(sv["band"]);
                band.SetValue(Convert.ChangeType(0,band.GetType().GetElementType()),i);
                if (sv["pe"] is JObject pe) w.Column<double>(pe)[i]=cost;
            }
        }

        static void RemapTrade(JObject state,JToken fresh,Dictionary<string,int[]> maps,GameTables tables)
        {
            int[] mn=maps["nations"],ms=maps["states"],mg=maps["goods"];
            int ns=tables["states"].Count,ng=tables["goods"].Count,nn=tables["nations"].Count;
            if (state["trade"] is JObject trade)
            {
                var next=(JObject)fresh["trade"].DeepClone();
                foreach (string key in new[]{"cash","noCash"})
                {
                    if (!Typed(trade[key])) continue;
                    var old=Read(trade[key]);
                    var dest=Typed(next[key]) ? Read(next[key]) : Array.CreateInstance(old.GetType().GetElementType(),nn);
                    for (int n=0;n<mn.Length;n++) if (mn[n]>=0) dest.SetValue(old.GetValue(n),mn[n]);
                    next[key]=SaveArrays.Encode((string)(next[key]??trade[key])["$ta"],dest);
                }
                var held=new double[checked(nn*ns*ng)];
                var saved=(double[])Read(trade["held"]);
                void Add(int n,int s,int g,double q)
                {
                    if (n>=0 && s>=0 && g>=0 && q>0) held[(n*ns+s)*ng+g]+=q;
                }
                int on=mn.Length,os=ms.Length,og=mg.Length;
                if ((long)on*os*og<=saved.Length)
                {
                    for (int n=0;n<on;n++)
                    {
                        int tn=mn[n];
                        if (tn<0) continue;
                        for (int s=0;s<os;s++)
                        {
                            int ts=ms[s];
                            if (ts<0) continue;
                            int srcBase=(n*os+s)*og;
                            int dstBase=(tn*ns+ts)*ng;
                            for (int g=0;g<og;g++)
                            {
                                int tg=mg[g];
                                if (tg<0) continue;
                                double q=saved[srcBase+g];
                                if (q>0) held[dstBase+tg]+=q;
                            }
                        }
                    }
                }
                else
                {
                    for (int n=0;n<mn.Length;n++)
                        for (int s=0;s<ms.Length;s++)
                            for (int g=0;g<mg.Length;g++)
                                Add(mn[n],ms[s],mg[g],saved[(n*ms.Length+s)*mg.Length+g]);
                }
                foreach (var r in trade["routes"] as JArray ?? new JArray())
                    if ((double?)r["waiting"]>0 && (int?)r["src"]>=0)
                        Add(mn[(int)r["nation"]],ms[(int)r["src"]],mg[(int)r["good"]],(double)r["waiting"]);
                var stocks=state["stocks"];
                var transit=(double[])Read(stocks["inTransit"]);
                var qty=(double[])Read(stocks["qty"]);
                foreach (var lot in trade["lots"] as JArray ?? new JArray())
                {
                    if (!((int?)lot["dst"]>=0 && (double?)lot["qty"]>0)) continue;
                    int n=mn[(int)lot["nation"]],s=ms[(int)lot["dst"]],g=mg[(int)lot["good"]];
                    if (s<0 || g<0) continue;
                    double amount=(double)lot["qty"];
                    transit[s*ng+g]-=amount;
                    if (n>=0) { qty[s*ng+g]+=amount; Add(n,s,g,amount); }
                }
                next["held"]=SaveArrays.Encode("Float64Array",held);
                stocks["inTransit"]=SaveArrays.Encode("Float64Array",transit);
                stocks["qty"]=SaveArrays.Encode("Float64Array",qty);
                bool Exists(string table,JToken id) => (string)id==null || tables.Find(table,(string)id)!=null;
                bool Valid(JToken o) => Exists("goods",o["good"]) && Exists("nations",o["nation"]);
                next["exceptions"]=new JArray((trade["exceptions"] as JArray ?? new JArray()).Where(Valid));
                next["overrides"]=new JArray((trade["overrides"] as JArray ?? new JArray()).Where(o=>Valid(o) &&
                    Exists("nations",o["target"]) && Exists("states",o["state"]) && Exists("legs",o["leg"])));
                state["trade"]=next;
            }
            if (state["legs"] is JObject legs)
            {
                var next=(JObject)fresh["legs"].DeepClone();
                foreach (string key in new[]{"railOwn","want"})
                {
                    if (Typed(legs[key]) && Typed(next[key]))
                    {
                        var srcArr=Read(legs[key]);
                        if (srcArr.Length==Read(next[key]).Length)
                            next[key]=SaveArrays.Encode("Float64Array",RemapToDoubles(srcArr));
                    }
                }
                if (legs["railOwn"]!=null) next["railVer"]=((int?)next["railVer"]??0)+1;
                var closed=Read(next["closed"]);
                foreach (var o in state["trade"]?["overrides"] as JArray ?? new JArray())
                    if ((string)o["kind"]=="close_leg" && tables.Has("legs"))
                    {
                        int i=tables["legs"].IndexOf((string)o["leg"]??"");
                        if (i>=0) closed.SetValue(Convert.ChangeType(1,closed.GetType().GetElementType()),i);
                    }
                next["closed"]=SaveArrays.Encode((string)next["closed"]["$ta"],closed);
                state["legs"]=next;
            }
            if (state["continent"]?["overseas"] is JObject overseas)
            {
                int regions=Read(overseas["purse"]).Length;
                foreach (var p in overseas.Properties().Where(p=>Typed(p.Value)).ToArray())
                {
                    var a=Read(p.Value);
                    int size=regions*mg.Length;
                    int per=a.Length==size ? 1 : a.Length==size*52 ? 52 : 0;
                    if (per==0) continue;
                    var b=Array.CreateInstance(a.GetType().GetElementType(),checked(regions*ng*per));
                    for (int r=0;r<regions;r++)
                        for (int g=0;g<mg.Length;g++)
                            if (mg[g]>=0) Array.Copy(a,(r*mg.Length+g)*per,b,(r*ng+mg[g])*per,per);
                    p.Value=SaveArrays.Encode((string)p.Value["$ta"],b);
                }
            }
        }
    }
}
```