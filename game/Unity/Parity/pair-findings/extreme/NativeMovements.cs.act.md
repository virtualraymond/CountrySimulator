# NativeMovements.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeMovements.cs`
- JavaScript reference: `core/politics/movements.js`
- Model: claude-opus-5-5 (high effort); 20148 tokens in, 21409 out, about $0.51
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

**Note:** the JavaScript reference (`movements.js`) covers only part of this file, mainly `PRESS_FACTOR`. `ComposeOut`, `Bread`, `Mood` and `Capacity` have no counterpart there. For those, the existing C# behaviour is treated as the reference. That includes evaluation order, lazy evaluation and when exceptions are thrown.

## 1. Changes

1. **`ComposeOut` mod filter** (algorithmic + data layout). The original re-parses every mod's `until`, `nation`, `state`, `cls`, `field` and `mult` from JTokens for every (state, class) cell. That is about S×4×M string-keyed lookups and conversions.
   - Mods are now materialised once into a struct array and indexed by nation after the first cell.
   - Each field is converted lazily the first time the original would have read it, so short-circuiting and exception points are unchanged.
   - Est. **10–100×** on `ComposeOut` when there are many mods or states (unmeasured).
2. **`ComposeOut` column access** (hot-path hoisting). `w.State["lawFx"]?["smokeWorks"]`, `p["moodOut"]` and `p["moodOffer"]` were looked up per cell, with a `w.Column(t)` call per read.
   - Each is now resolved once, lazily at first use (same order as before), into an accessor that reads the live backing array.
   - Owner cast hoisted out of the class loop.
   - Strike state is parsed once per strike.
   - Est. **2–5×** on the per-cell base cost (unmeasured).
3. **`Capacity`/`Press`** (allocations + hoisting). Static lookup tables replace the `new[]{…}` allocated on each call. The law token is resolved once per `Capacity` call, keeping the same order relative to `Governance`. Est. **1.5–2×** for those calls (unmeasured).
4. **`Mood`** (allocations + hoisting).
   - Static key arrays.
   - `Enumerable.Repeat(...).ToArray()` replaced by a direct fill, which still throws `ArgumentOutOfRangeException` for a negative count.
   - `result["stride"]` is parsed once, at the same moment it was first parsed before (after the first pair).
   - Est. **1.2–2×** on Mood's own overhead (unmeasured).
5. **`Security`** (redundant work). The turmoil value reuses the already computed policing level and police size instead of re-reading both through `PoliceRelief`. The arithmetic is identical. Est. **~1.3×** (unmeasured).
6. **`Numbers` JArray path** (allocations). The result array is preallocated to `a.Count`, since `Values<double>()` yields exactly one item per child. This avoids `ToArray` growth copies. Est. **1.2–1.5×** on that path (unmeasured).
7. **`Bread`** (hoisting). `dims.nGoods` is parsed once, lazily at its first original use, instead of once per state. Est. **~1.2×** (unmeasured).

## 2. Risks

- **Change 1:** assumes `Scalar.Integer`, `Scalar.Text` and `Scalar.Real` are pure, so a cached conversion equals a repeated one. This is already implied by the original calling them twice on the same token. Results and exception order are otherwise preserved.
- **Change 2:** assumes `w.Column(t)` returns the same data on every call within one `ComposeOut` (nothing in the loop mutates `politics`/`lawFx` tokens). Reads still go through the live array reference.
- **Other files (not done here):** caching typed columns inside `NativeWorld` and storing mods/strikes as typed structs instead of JTokens would give further gains. Both need changes outside this file and to the save layout.

## 3. Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeMovements
    {
        static readonly double[] PressTable={.5,.4,.3,0};
        static readonly int[] Cap13={200,100,0};
        static readonly int[] Cap10={200,100,50,0};
        static readonly int[] Cap18={200,100,0,200};
        static readonly string[] MoodKeys={"rad","loy","headsPrev","solPrev"};
        static readonly string[] PrevKeys={"headsPrev","solPrev"};
        static readonly int[] NoIndex=new int[0];

        internal static double[] Numbers(NativeWorld w,JToken t)
        {
            if(t is JArray a)
            {
                // Values<double>() yields exactly one item per child.
                var r=new double[a.Count];
                int i=0;
                foreach(var v in a.Values<double>()) r[i++]=v;
                return r;
            }
            if(!(t is JObject)) return Array.Empty<double>();
            var values=w.Column(t);
            return NativeWorld.Numbers(values);
        }
        static double At(NativeWorld w,JToken t,int i,double fallback=0)
        {
            // Social security and health are plain lists in campaign saves.
            if(t is JArray list) return i>=0 && i<list.Count ? Scalar.OptionalReal(list[i])??fallback : fallback;
            if(!(t is JObject)) return fallback;
            var a=w.Column(t);
            return i>=0 && i<a.Length ? NativeWorld.NumberAt(a, i) : fallback;
        }
        /// Same semantics as At, with the token resolved once (reads stay live on the backing array).
        static Func<int,double,double> Reader(NativeWorld w,JToken t)
        {
            if(t is JArray list) return (i,fb)=> i>=0 && i<list.Count ? Scalar.OptionalReal(list[i])??fb : fb;
            if(!(t is JObject)) return (i,fb)=>fb;
            var a=w.Column(t);
            return (i,fb)=> i>=0 && i<a.Length ? NativeWorld.NumberAt(a, i) : fb;
        }
        static int Law(NativeWorld w,int n,int lg)=>(int)At(w,w.State["politics"]["law"],21*n+lg);
        static int Law(NativeWorld w,JToken law,int n,int lg)=>(int)At(w,law,21*n+lg);
        static string Governance(NativeWorld w,int n)=>Scalar.Text(w.Data["nations"]["rows"][n]["governance"])??"monarchy";
        public static double Press(NativeWorld w,int n)=>PressTable[Law(w,n,10)];
        public static double Capacity(NativeWorld w,int n)
        {
            string gov=Governance(w,n);
            int add=100+(gov=="monarchy"?200:gov=="presidential_republic"?100:0);
            var law=w.State["politics"]["law"];
            add+=Cap13[Law(w,law,n,13)]+Cap10[Law(w,law,n,10)]+Cap18[Law(w,law,n,18)];
            return add*(Law(w,law,n,0)==3?1.25:1);
        }
        internal static void Record(NativeWorld w,JArray dest,JObject data)
        {
            var row=new JObject {["week"]=w.State["week"]};
            foreach(var item in data.Properties()) row[item.Name]=item.Value;
            dest.Add(row);
        }
        static double PoliceRelief(NativeWorld w,int n)
        {
            double police=At(w,w.State["nations"]["policing"],n);
            if(police==0)return 0;
            return Math.Max(1,At(w,w.State["security"]?["police"]?["size"],n))*(police==1?.15:.10);
        }

        static JObject Security(NativeWorld w,int n)
        {
            var nations=w.State["nations"];
            double police=At(w,nations["policing"],n),home=At(w,nations["internalSecurity"],n);
            double Size(string key)=>Math.Max(1,At(w,w.State["security"]?[key]?["size"],n));
            double p=police==0?0:Size("police"),h=home==0?0:Size("home_affairs");
            // Identical to PoliceRelief(w,n): same policing level and police size, same arithmetic.
            double turmoil=police==0?0:p*(police==1?.15:.10);
            return new JObject {["turmoil"]=turmoil,["revolution"]=h*.10,
                ["activism"]=h*(home==1?.03:home==2?.05:0),
                ["radicals"]=.05*((police>=2?p:0)+(home==3?h:0)),["loyalists"]=home==3?.05*h:0};
        }

        /// Politics mods, converted lazily in exactly the order the per-cell scan would read them,
        /// then indexed by nation (relative order of matching mods preserved).
        sealed class ModSet
        {
            struct Mod { public JToken T; public int Nation,State,Cls; public double Mult; public byte Field,Known; }
            const byte KState=1,KCls=2,KField=4,KMult=8;
            readonly Mod[] mods;
            readonly int week;
            Dictionary<int,int[]> byNation;
            bool haveLast;
            int lastN;
            int[] lastIdx;

            public ModSet(JToken source,int week)
            {
                var list=new List<JToken>();
                foreach(var m in source) list.Add(m);
                mods=new Mod[list.Count];
                for(int i=0;i<mods.Length;i++) mods[i].T=list[i];
                this.week=week;
            }

            public void Apply(int n,int s,int c,ref double o,ref double f)
            {
                if(byNation==null) { Prime(n,s,c,ref o,ref f); return; }
                if(!haveLast || n!=lastN)
                {
                    lastN=n; haveLast=true;
                    if(!byNation.TryGetValue(n,out lastIdx)) lastIdx=NoIndex;
                }
                var idx=lastIdx;
                for(int k=0;k<idx.Length;k++) Match(ref mods[idx[k]],s,c,ref o,ref f);
            }

            void Prime(int n,int s,int c,ref double o,ref double f)
            {
                var alive=new bool[mods.Length];
                for(int i=0;i<mods.Length;i++)
                {
                    ref Mod m=ref mods[i];
                    if(Scalar.Integer(m.T["until"])<=week) continue;
                    alive[i]=true;
                    m.Nation=Scalar.Integer(m.T["nation"]);
                    if(m.Nation!=n) continue;
                    Match(ref m,s,c,ref o,ref f);
                }
                var groups=new Dictionary<int,List<int>>();
                for(int i=0;i<mods.Length;i++)
                {
                    if(!alive[i]) continue;
                    if(!groups.TryGetValue(mods[i].Nation,out var g)) groups[mods[i].Nation]=g=new List<int>();
                    g.Add(i);
                }
                var map=new Dictionary<int,int[]>(groups.Count);
                foreach(var kv in groups) map[kv.Key]=kv.Value.ToArray();
                byNation=map;
            }

            static void Match(ref Mod m,int s,int c,ref double o,ref double f)
            {
                if((m.Known&KState)==0) { m.State=Scalar.Integer(m.T["state"]); m.Known|=KState; }
                if(m.State!=-1 && m.State!=s) return;
                if((m.Known&KCls)==0) { m.Cls=Scalar.Integer(m.T["cls"]); m.Known|=KCls; }
                if(m.Cls!=-1 && m.Cls!=c) return;
                if((m.Known&KField)==0)
                {
                    string t=Scalar.Text(m.T["field"]);
                    m.Field=(byte)(t=="outMult"?1:t=="offerMult"?2:0);
                    m.Known|=KField;
                }
                if(m.Field==0) return;
                if((m.Known&KMult)==0) { m.Mult=Scalar.Real(m.T["mult"]); m.Known|=KMult; }
                if(m.Field==1) o*=m.Mult;
                else f*=m.Mult;
            }
        }

        public static void ComposeOut(NativeWorld w)
        {
            var p=w.State["politics"];
            var owners=Numbers(w,w.State["states"]["nation"]);
            var output=w.Column<double>(p["outMult"]);
            var offers=w.Column<double>(p["offerMult"]);
            int week=Scalar.Integer(w.State["week"]);
            Func<int,double,double> smoke=null,moodOut=null,moodOffer=null;
            ModSet mods=null;
            for(int s=0;s<owners.Length;s++)
            {
                int n=(int)owners[s];
                for(int c=0;c<4;c++)
                {
                    double o=1,f=1;
                    if(n>=0)
                    {
                        if(c==2)
                        {
                            if(smoke==null) smoke=Reader(w,w.State["lawFx"]?["smokeWorks"]);
                            o*=smoke(n,1);
                        }
                        if(moodOut==null) moodOut=Reader(w,p["moodOut"]);
                        o*=moodOut(n*4+c,0);
                        if(moodOffer==null) moodOffer=Reader(w,p["moodOffer"]);
                        f*=moodOffer(n*4+c,0);
                    }
                    if(mods==null) mods=new ModSet(p["mods"],week);
                    mods.Apply(n,s,c,ref o,ref f);
                    output[s*4+c]=Math.Max(0,Math.Min(1.2,o));
                    offers[s*4+c]=Math.Max(0,Math.Min(1.2,f));
                }
            }
            foreach(var strike in p["strikes"])
                if(Scalar.Integer(strike["until"])>week)
                {
                    int k=Scalar.Integer(strike["state"])*4;
                    output[k+2]=output[k+1]=0;
                }
        }
        public static void Bread(NativeWorld w,JArray reasons,JObject scratch)
        {
            int gi=Scalar.OptionalInteger(w.Data["goods"]["index"]["grain"])??-1;
            var ring=Numbers(w,w.State["politics"]["grainRing"]);
            var price=Numbers(w,w.State["markets"]["price"]);
            var flags=new JArray();
            int s=0;
            int nGoods=0;
            bool haveGoods=false;
            foreach(var x in scratch["politicsPin"]["bread"])
            {
                double sum=0;
                if(Scalar.Real(x)>=0) flags.Add(Scalar.Integer(x));
                else if(gi<0) flags.Add(0);
                else
                {
                    int b=s*60;
                    for(int k=0;k<60;k++) sum+=ring[b+k];
                    if(!haveGoods) { nGoods=Scalar.Integer(w.State["dims"]["nGoods"]); haveGoods=true; }
                    flags.Add(price[s*nGoods+gi]>1.4*(sum/60)?1:0);
                }
                s++;
            }
            scratch["bread"]=flags;
        }

        static double[] Filled(double value,int count)
        {
            if(count<0) throw new ArgumentOutOfRangeException("count");
            var r=new double[count];
            for(int i=0;i<r.Length;i++) r[i]=value;
            return r;
        }

        public static void Mood(NativeWorld w,int week)
        {
            var p=w.State["politics"] as JObject;
            var h=w.State["households"];
            if(!(p?["rad"] is JObject) || !(h?["heads"] is JObject)) return;
            var packet=new JObject {["week"]=week,["states"]=w.State["dims"]["nStates"],["historyStart"]=p["historyStart"],
                ["radWidth"]=11,["loyWidth"]=7,["max"]=99};
            var columns=new Dictionary<string,double[]>(8);
            columns["heads"]=Numbers(w,h["heads"]);
            foreach (string key in MoodKeys)
                if (p[key]!=null) columns[key]=Numbers(w,p[key]);
            columns["wl"]=Numbers(w,h["wl"]);
            columns["solAdd"]=Numbers(w,w.State["health"]?["solAdd"]);
            if(!(p["moodHistory"] is JObject))
            {
                var shape=new JObject();
                foreach(var x in p.Properties())
                    if(x.Value is JObject a && Scalar.Text(a["$ta"])=="Float64Array") shape[x.Name]=w.Column(a).Length;
                packet["shape"]=shape;
            }
            var result=WeeklyMood.Run(packet,columns);
            foreach(var x in ((JObject)result["allocate"]).Properties())
            {
                double value=Scalar.Real(x.Value[1]);
                int count=Scalar.Integer(x.Value[0]);
                p[x.Name]=w.AddColumn(Filled(value,count));
            }
            var pairs=columns["pairs"];
            if(result["historyStart"]!=null)
            {
                p["historyStart"]=result["historyStart"];
                foreach(string key in PrevKeys) columns[key].CopyTo(w.Column(p[key]),0);
                pairs.CopyTo(w.Column(p["previousMood"]),0);
            }
            var history=w.Column<double>(p["moodHistory"]);
            int stride=0;
            bool haveStride=false;
            for(int i=0,j=Scalar.Integer(result["offset"]);i<pairs.Length;)
            {
                history[j]=pairs[i];
                history[j+1]=pairs[i+1];
                i+=2;
                if(!haveStride) { stride=Scalar.Integer(result["stride"]); haveStride=true; }
                j+=stride;
            }
        }
    }
}
```