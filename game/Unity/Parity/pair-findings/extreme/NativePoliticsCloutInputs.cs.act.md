# NativePoliticsCloutInputs.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePoliticsCloutInputs.cs`
- JavaScript reference: `core/politics/inputs.js`
- Model: claude-opus-5-5 (high effort); 8303 tokens in, 19133 out, about $0.42
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked by expected gain. None of these figures have been measured.

1. **Hot-path restructuring / data layout: resolve fiscal tokens once instead of on every read.** In `Taxes`, every `At(f["on"|"rate"|"band"|"duty"], …)` did a JObject lookup plus `world.Column(t)`. The duty loop does this N×K times, and `spendWeek`/`need` add 16 more per nation. A small `CloutInputColumn` now looks the token up and resolves the column once, on first use, with exactly the semantics of `At` (JArray path, null fallback, bounds check). Because resolution happens on first use, columns are resolved at the same points the original first touched them. Estimated 5–20× on the fiscal/tax part; 1.5–3× overall when K is large (unmeasured).
2. **Hot-path restructuring: `Fix("jobless"/"bread"/"unrest")` resolved once.** Each of these did `p?["fix"] as JObject`, a key lookup and a column resolve, three times per state. They now resolve once each. Estimated 2–4× on the per-state tail (unmeasured).
3. **Data layout: string switches precomputed per profession.** The per-state loop compared `ids[j]` against several strings, P times for town share and P times for `!= "gentry"`. These are now per-profession lookup tables (`townKind`, `notGentry`). Estimated 10–30% of the S×P loop (unmeasured).
4. **Hoisting invariant work.**
   - The tier × stratum `shift` values are now a precomputed table, with identical expressions.
   - `baseLit.At(s,.3)` is computed once per state.
   - The servants share `urbanBeds/beds` is computed once per state; the per-profession sum is unchanged.
   - The `weights.Weight`/`Participation`/`HouseholdSize` getters are read once.
   - Per-state output arrays are taken from the dictionary once instead of 6+ lookups per state.
   
   Estimated 5–15% of the loop (unmeasured).
5. **Allocations: tax tiers and output arrays.**
   - `Taxes` previously allocated a `double[5]`, a cap array, three threshold arrays and LINQ `Count` closures per nation. It now writes straight into `taxRate` using scalar comparisons.
   - Each `new JArray(double[])` went through a non-generic enumerator and object-typed `JValue` construction. Output arrays are now built directly with `new JValue(double)`, which gives the same `Float` token.
   - Static key lists replace `Split`.
   
   Estimated 1.2–1.5× on output building and a small GC reduction (unmeasured).

## Risks

- **Caching resolved columns:** this assumes `world.Column(token)` is deterministic and side-effect-free within one `Inputs` call, which holds because nothing is written to the world before `AddColumn` at the end. The first-use order is kept, so exceptions surface at the same point.
- **Hoisting `weights.Weight`/`Participation`/`HouseholdSize`:** this assumes they are plain getters, which is implied by how they are used.
- Everything else gives bit-identical arithmetic, iteration and dictionary/key order.
- **Kept for other partial files:** the private helpers `Taxes`, `At`, `Get`, `Put` and `Country` keep their signatures. `Taxes` now delegates to the new code.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        public static JObject Gather(NativeWorld w) => new GroupContext(w).Inputs();

        sealed partial class GroupContext
        {
            static readonly string[] ProfessionKeys={"heads","inc","lit","expected","lsr","rw","savings"};
            static readonly string[] StateKeys={"wFarm","city","jobless","famine","yeoman","arable","deathRate","bread","unrestFix"};
            static readonly string[] NationKeys={"stampDuty","spendRatio","worksOn","weekOutput"};

            readonly NativeWorld world;
            readonly JObject state,data,p,c,info;
            readonly int N,S,P,K,week;
            readonly JToken owner;
            readonly NativeWorld.NumericColumn nations;
            public GroupContext(NativeWorld w)
            {
                world=w; state=w.State; data=w.Data; p=(JObject)state["politics"];
                c=(JObject)data["politicsConstants"]; info=data["lawInfo"] as JObject;
                N=Scalar.Integer(state["dims"]["nNations"]); S=Scalar.Integer(state["dims"]["nStates"]);
                P=Math.Max(1,data["professions"]["rows"].Count()); K=Scalar.Integer(state["dims"]["nGoods"]);
                owner=state["states"]["nation"]; nations=new NativeWorld.NumericColumn(w,owner); week=Scalar.Integer(state["week"]);
            }
            double At(JToken t,int i,double fallback=0)
            {
                if(t==null || t.Type==JTokenType.Null || i<0) return fallback;
                if(t is JArray a) return i<a.Count ? Scalar.OptionalReal(a[i])??fallback : fallback;
                var b=world.Column(t);
                return i<b.Length ? NativeWorld.NumberAt(b, i) : fallback;
            }
            double Get(string key,int i,double fallback=0)=>At(p[key],i,fallback);
            void Put(string key,int i,double value)
            {
                var a=world.Column(p[key]);
                // Browser typed arrays truncate and wrap before storing integer writes.
                if(a is sbyte[] signed)signed[i]=unchecked((sbyte)(int)value);
                else if(a is byte[] unsigned)unsigned[i]=unchecked((byte)(int)value);
                else NativeWorld.SetNumber(a, i, value);
            }
            int Country(int s)=>s<0 ? 0 : (int)nations.At(s);

            /// <summary>
            /// Lazily-resolved equivalent of At(parent?[key], i, fallback): the token lookup happens on first use,
            /// the column resolution on first non-negative index, then reads are direct.
            /// </summary>
            sealed class CloutInputColumn
            {
                readonly NativeWorld world; readonly JToken parent; readonly string key;
                int stage; // 0 = unresolved, 1 = token found, 2 = column ready, 3 = absent
                JToken token; JArray arr; Array col;
                public CloutInputColumn(NativeWorld w,JToken parent,string key){world=w;this.parent=parent;this.key=key;}
                public double At(int i,double fallback=0)
                {
                    if(stage==0)
                    {
                        token=parent?[key];
                        stage=token==null || token.Type==JTokenType.Null ? 3 : 1;
                    }
                    if(stage==3 || i<0) return fallback;
                    if(stage==1)
                    {
                        arr=token as JArray;
                        if(arr==null) col=world.Column(token);
                        stage=2;
                    }
                    if(arr!=null) return i<arr.Count ? Scalar.OptionalReal(arr[i])??fallback : fallback;
                    return i<col.Length ? NativeWorld.NumberAt(col,i) : fallback;
                }
            }

            sealed class TaxColumns
            {
                public readonly CloutInputColumn On,Rate,Band,Duty;
                public TaxColumns(NativeWorld w,JToken f)
                {
                    On=new CloutInputColumn(w,f,"on"); Rate=new CloutInputColumn(w,f,"rate");
                    Band=new CloutInputColumn(w,f,"band"); Duty=new CloutInputColumn(w,f,"duty");
                }
            }

            static int CountAtLeast(double v,double a,double b,double c,double d)
                =>(v>=a?1:0)+(v>=b?1:0)+(v>=c?1:0)+(v>=d?1:0);

            double[] Taxes(int n,out byte tier)
            {
                var f=state["fiscal"]; var r=new double[5]; tier=2;
                if(n<0 || f?["on"]==null) return r;
                tier=TaxesInto(n,new TaxColumns(world,f),r,0);
                return r;
            }

            // Writes the five tax rates for nation n (n >= 0, fiscal "on" present) at dst[o..o+4] and returns the tier.
            byte TaxesInto(int n,TaxColumns t,double[] dst,int o)
            {
                int b=n*5;
                double r0=0,r1=0,r2=0,r3=0,r4=0;
                bool on2,on4;
                if(t.On.At(b)!=0) r0=t.Rate.At(b);
                if(t.On.At(b+1)!=0) r1=t.Rate.At(b+1);
                if(on2=t.On.At(b+2)!=0) r2=t.Rate.At(b+2);
                if(t.On.At(b+3)!=0) r3=t.Rate.At(b+3);
                if(on4=t.On.At(b+4)!=0) r4=t.Rate.At(b+4);
                double level=Math.Max(r0/1.5,r1);
                if(on4)
                {
                    level=Math.Max(level,t.Band.At(3*n)/.05);
                    level=Math.Max(level,t.Band.At(3*n+1)/.1);
                    level=Math.Max(level,t.Band.At(3*n+2)/.2);
                    r4=t.Band.At(3*n+2,r4);
                }
                if(on2)
                {
                    double sum=0; int count=0; int baseG=n*K;
                    for(int g=0;g<K;g++) { var d=t.Duty.At(baseG+g); if(d>0){sum+=d;count++;} }
                    r2=count==0?0:sum/count;
                }
                dst[o]=r0; dst[o+1]=r1; dst[o+2]=r2; dst[o+3]=r3; dst[o+4]=r4;
                return (byte)Math.Max(CountAtLeast(level,.475,.625,.775,.925),
                    Math.Max(CountAtLeast(r3,.0375,.075,.125,.175),CountAtLeast(r2,.175,.225,.275,.325)));
            }

            static double FixAt(CloutInputColumn column,int i,double x)
            {
                var v=column.At(i,double.NaN); return double.IsNaN(v)?x:v;
            }
            static double Fixed(NativeWorld.NumericColumn column,int i,double fallback)
            {
                double value=column.At(i,double.NaN);
                return double.IsNaN(value)?fallback:value;
            }
            static double Unit(double v)=>Math.Max(0,Math.Min(1,v));

            static JArray ToJArray(double[] values)
            {
                var arr=new JArray();
                for(int i=0;i<values.Length;i++) arr.Add(new JValue(values[i]));
                return arr;
            }

            public JObject Inputs(bool typed=false)
            {
                var h=state["households"]; var pop=state["pop"]; var f=state["fiscal"]; var flows=state["flows"];
                bool on=pop?["on"]!=null && Scalar.Flag(pop["on"]); var ages=on?pop["n"]:null;
                var lp=data["labourParams"]; var weights=NativeLabour.Weights(lp); var ids=data["professions"]["rows"].Select(r=>Scalar.Text(r["id"])).ToArray();
                var q=new JObject { ["nS"]=S,["nN"]=N,["nP"]=P };
                var a=new Dictionary<string,double[]>();
                foreach(string key in ProfessionKeys) a[key]=new double[S*P];
                foreach(string key in StateKeys) a[key]=new double[S];
                foreach(string key in NationKeys) a[key]=new double[N];
                a["taxRate"]=new double[N*5];
                var tier=new byte[N];

                var taxOut=a["taxRate"]; var worksOut=a["worksOn"]; var spendOut=a["spendRatio"];
                TaxColumns taxCols=null; CloutInputColumn works=null,spendWeek=null,needCol=null;
                bool fiscalOn=false,spendOk=false;
                for(int n=0;n<N;n++)
                {
                    if(n==0)
                    {
                        fiscalOn=f?["on"]!=null;
                        if(fiscalOn) taxCols=new TaxColumns(world,f);
                        works=new CloutInputColumn(world,f,"works");
                    }
                    tier[n]=fiscalOn ? TaxesInto(n,taxCols,taxOut,5*n) : (byte)2;
                    worksOut[n]=works.At(n)!=0?1:0;
                    if(n==0)
                    {
                        spendOk=fiscalOn && flows["spendWeek"]!=null && f["need"]!=null;
                        if(spendOk){ spendWeek=new CloutInputColumn(world,flows,"spendWeek"); needCol=new CloutInputColumn(world,f,"need"); }
                    }
                    double spent=0,need=0;
                    if(spendOk)
                    {
                        int b=n*18;
                        for(int j=0;j<8;j++){spent+=spendWeek.At(b+j);need+=needCol.At(b+j);}
                    }
                    spendOut[n]=need>0?spent/need:1;
                }

                var made=new NativeWorld.NumericColumn(world,flows["made"]);
                var prices=new NativeWorld.NumericColumn(world,state["markets"]["price"]);
                // Bind the immutable inputs once for the state-by-profession pass.
                NativeWorld.NumericColumn Bind(JToken source)=>new NativeWorld.NumericColumn(world,source);
                var overrides=p?["fix"] as JObject;
                var headsIn=Bind(h["heads"]);
                var incomeIn=Bind(h["incomeLast"]);
                var baseLit=Bind(h["lit0"]);
                var literacy=Bind(pop?["lit"]);
                var wealthIn=Bind(h["wl"]);
                var healthIn=Bind(state["health"]?["solAdd"]);
                var ageIn=Bind(ages);
                var startIn=Bind(h["startAges"]);
                var cottages=Bind(state["labour"]?["coOwnS"]);
                var plotIn=Bind(h["onPlot"]);
                var expects=Bind(pop?["E"]);
                var realIn=Bind(h["realSpend"]);
                var forceIn=Bind(h["labour"]);
                var joblessIn=Bind(h["jobless"]);
                var fam=Bind(pop?["famState"]);
                var annual=Bind(state["nations"]["outputYear"]);
                var headsFix=Bind(overrides?["heads"]);
                var incomeFix=Bind(overrides?["income"]);
                var lsrFix=Bind(overrides?["lsr"]);
                var joblessFix=new CloutInputColumn(world,overrides,"jobless");
                var breadFix=new CloutInputColumn(world,overrides,"bread");
                var unrestFixIn=new CloutInputColumn(world,overrides,"unrest");
                var headsOut=a["heads"];
                var incOut=a["inc"];
                var litOut=a["lit"];
                var savingsOut=a["savings"];
                var expectedOut=a["expected"];
                var lsrOut=a["lsr"];
                var rwOut=a["rw"];
                var weekOutputOut=a["weekOutput"];
                var wFarmOut=a["wFarm"];
                var cityOut=a["city"];
                var joblessOut=a["jobless"];
                var famineOut=a["famine"];
                var breadOut=a["bread"];
                var unrestOut=a["unrestFix"];
                int co=Scalar.Integer(lp["co"]);
                var strata=new int[P];
                var bedWeights=new double[P];
                var townKind=new byte[P];
                var notGentry=new bool[P];
                for(int j=0;j<P;j++)
                {
                    strata[j]=Scalar.Text(lp["strata"][j]) switch {"upper"=>3,"middle"=>2,_=>1};
                    bedWeights[j]=ids[j] switch {"merchants"=>.04,"professionals"=>.04,"proprietors"=>1d/6,"gentry"=>.25,_=>0};
                    townKind[j]=ids[j] switch {"cottagers"=>(byte)0,"farmers"=>(byte)0,"gentry"=>(byte)0,"servants"=>(byte)1,_=>(byte)2};
                    notGentry[j]=ids[j]!="gentry";
                }
                // shift by tier (0..4) and profession, identical expressions to the per-element switch.
                var shiftTab=new double[5*P];
                for(int t=0;t<5;t++)
                    for(int j=0;j<P;j++)
                    {
                        int stratum=strata[j];
                        shiftTab[t*P+j]=t switch {0=>-stratum,1=>-.5*stratum,3=>stratum+.5,4=>2*stratum+1,_=>0};
                    }
                var wWeight=weights.Weight;
                var wPart=weights.Participation;
                var hhSize=weights.HouseholdSize;
                double[] persons=new double[P];
                int hands=Array.IndexOf(ids,"hands");
                for(int s=0;s<S;s++)
                {
                    int n=Country(s); double beds=0,urbanBeds=0,total=0;
                    int tr=n<0?2:tier[n]; int shiftBase=tr*P;
                    double lit0=baseLit.At(s,.3);
                    int rowBase=s*P;
                    for(int j=0;j<P;j++)
                    {
                        int i=rowBase+j; var raw=headsIn.At(i);
                        headsOut[i]=Fixed(headsFix,i,raw);
                        double income=raw>0?incomeIn.At(i)/raw:0;
                        if(hands<0 && j==0) wFarmOut[s]=income;
                        double inc=incOut[i]=Fixed(incomeFix,i,income);
                        savingsOut[i]=4*inc;
                        double lit=litOut[i]=on?literacy.At(i,lit0):lit0;
                        double sol=Math.Max(0,Math.Min(99,wealthIn.At(i)+healthIn.At(i)));
                        int i3=i*3;
                        double count=ages!=null?ageIn.At(i3+1)*wWeight[j]:
                            startIn.At(i3)+startIn.At(i3+1)+startIn.At(i3+2)>0?raw*startIn.At(i3+1)*wWeight[j]:
                            raw*wPart[j]/hhSize;
                        double plots=j==co?count-cottages.At(s):plotIn.At(i);
                        int stratum=strata[j];
                        double shift=shiftTab[shiftBase+j];
                        double target=Math.Min(99,5*stratum+5*Unit(lit)*(1-.75*Unit(count>0?plots/count:0)))+shift;
                        var ratio=lsrFix.At(i,double.NaN); var expected=on?expects.At(i):0;
                        expectedOut[i]=ratio>0?sol/ratio:target;
                        bool ratioNaN=double.IsNaN(ratio);
                        lsrOut[i]=ratioNaN?sol/target:ratio;
                        rwOut[i]=ratioNaN?(expected>0?realIn.At(i)/expected:1):ratio;
                        double people=persons[j]=ageIn.At(i3)+ageIn.At(i3+1)+ageIn.At(i3+2);
                        total+=people;
                        double weight=bedWeights[j];
                        beds+=people*weight;if(notGentry[j])urbanBeds+=people*weight;
                    }
                    double servantShare=beds>0?urbanBeds/beds:0;
                    double town=0;
                    for(int j=0;j<P;j++)
                    {
                        byte kind=townKind[j];
                        town+=kind==0?0:kind==1?servantShare*persons[j]:persons[j];
                    }
                    cityOut[s]=total>0?town/total:0;
                    if(hands>=0) wFarmOut[s]=incOut[rowBase+hands];
                    double force=forceIn.At(s);
                    joblessOut[s]=FixAt(joblessFix,s,force>0?joblessIn.At(s)/force:0);
                    famineOut[s]=on&&fam.At(s)>0?1:0;
                    breadOut[s]=FixAt(breadFix,s,-1);
                    unrestOut[s]=FixAt(unrestFixIn,s,double.NaN);
                    if(n>=0 && !(annual.At(n)>0))
                    {
                        int gb=s*K;
                        for(int g=0;g<K;g++) weekOutputOut[n]+=made.At(gb+g)*prices.At(gb+g);
                    }
                }
                for(int n=0;n<N;n++){var y=annual.At(n);if(y>0)weekOutputOut[n]=y/52;}
                foreach(var pair in a)
                    q[pair.Key]=typed && pair.Key is ("heads" or "inc" or "lit" or "expected" or "lsr" or "rw" or "savings")
                        ?world.AddColumn(pair.Value):ToJArray(pair.Value);
                return q;
            }
        }
    }
}
```