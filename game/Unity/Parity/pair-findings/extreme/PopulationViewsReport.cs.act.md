# PopulationViewsReport.cs (act)

- C# file: `Unity/Assets/Simulation/Native/PopulationViewsReport.cs`
- JavaScript reference: `ui/screens/population.js`
- Model: claude-opus-5-5 (high effort); 29500 tokens in, 38736 out, about $0.89
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked from largest to smallest expected gain. All speedups are estimates and have not been measured.

1. **Allocations / data layout: the `JObject.FromObject` calls are gone.** `Row`, `nat` and `totals` used to go through the JSON serializer on anonymous types. Each call set up a serializer, walked the type by reflection, boxed values and deep-copied `profs`. They are now built by hand: same property order, same token types (`s` is stored as a boxed `int`, nulls as `JValue.CreateNull()`). Estimated 5–20× on building each row and the national object.
2. **Data layout / algorithmic: `Report` aggregates from typed per-row stats.** It used to make about 15 LINQ passes over `rows`, each doing string-keyed `JToken` lookups and conversions (`Sum("births")` and `Sum("deaths")` twice each, `Mean("literacy")` twice, and so on). Each figure is now computed once from plain doubles in the same row order and summation order. Estimated 10–30× on the aggregation part of `Report`.
3. **Hot-path hoisting: per-report invariants are computed once.** This covers:
   - `FoodBonus()` (several `Num` lookups);
   - `Pop["on"]`, `hasAges` and the `hhFill` presence check;
   - the 6 `Column(...)` validity checks, which may allocate;
   - `ServiceIndex("lodging")`;
   - the profession id string-switches (urban flag, bed factor, servants);
   - the `tables["professions"][p]` tokens.

   The context is built lazily on the first row, so a nation with no states makes no extra calls. Estimated 1.5–3× per row.
4. **Loop fusion: the second `population` loop is merged into the first.** It re-read `Num(Pop,"n",…)` 3·np times. The result is bit-identical: `0+x0+x1+x2` differs from `x0+x1+x2` only in the sign of zero, and the running total is never −0. This removes about 20% of the `Num` calls per row.
5. **Algorithmic: `byProfession` is grouped with a single dictionary pass.** It replaces `SelectMany`/`Where`/`GroupBy`/`First`/`Sum` plus repeated `JToken` reads. Group order and per-group summation order are unchanged (first-encounter order, sequential sums). Estimated 3–5× on that step.
6. **Allocations: `Composition` works on precomputed values.**
   - The main list uses an index sort with an index tiebreak, which gives the same order as the stable `OrderByDescending`.
   - The top-6 re-sort is a stable insertion sort.
   - `Worst` no longer allocates `Skip`/`Take` arrays. Its Max/Min reproduce LINQ's NaN semantics, and each step's `Worst(j)` is carried forward instead of recomputed.

   Estimated 3–5× on `Composition`, which is a small share of total time.
7. **Caching: `Num(H,"lit0",s,.3)` is read once per row**, on first need, instead of once per profession with people. This is a small gain.
8. **Minor loops:** `town.Sum()`, the profession-list `Range`/`Select` and the `Mean` closures are replaced with plain loops. This is a small gain.

## Risks

- **Fewer calls to helpers defined in other files.** `Num`, `Column`, `FoodBonus`, `recipes.ServiceIndex`, `Pop`/`H` and the `tables` lookups are now called fewer times or in a different order. This is only identical if they are pure, which their use as readers implies.
- **`JsonConvert.DefaultSettings`.** The old `FromObject` honoured it. If the project sets global settings (for example `NullValueHandling.Ignore`), the old output would have dropped `ages`/`slum`/`fed` nulls, and the manual construction keeps them. With default settings the output is identical.
- **`StateName(s)` is assumed to return `string`.** If it returns another type the file will not compile, and that line should be adapted.
- **`profs` inside each row is no longer a deep copy.** It is the original array; nothing else references it, and the content and token types are the same.
- **Bigger win that needs other files (not done):** `Num`/`Column` look columns up by string key on every call. Resolving `H`/`Pop` columns to `double[]` once per report would likely give another 3–10× on `Row`. That needs `Num`'s default, NaN and length rules from the other partial file, so it was left out.

## Optimised file

```csharp
using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class PopulationViews
    {
        static readonly string[] Palette={"#c9a27a","#a8d27a","#8fae5a","#8fb0cc","#6fb6de","#c8735a","#d8b45a",
            "#b994e0","#e08fa6","#b3ab9a","#e2c27c","#d9d2b0","#c7b6e8","#a9524a"};
        static readonly string[] Colors={"#6fa8d6","#e0b25a","#8fc477","#c97f6a","#a68fd0","#5fb7a8"};
        static string Standard(double? x) => x==null?"—":x>=60?"Opulent":x>=50?"Lavish":x>=40?"Wealthy":x>=30?"Affluent":
            x>=25?"Prosperous":x>=20?"Secure":x>=15?"Middling":x>=10?"Impoverished":x>=5?"Struggling":"Destitute";

        /// <summary>Per-report invariants of Row (computed once, lazily on the first row).</summary>
        sealed class ReportRowContext
        {
            public double Bonus;
            public bool Active, HasAges, HhFill, FJobless, FOnPlot, FUnrest, FHousing, FDisease, Month;
            public int Lodging;
            public JToken[] IdTok, NameTok;
            public bool[] Urban, Servant;
            public double[] Bed;
        }

        /// <summary>Typed copy of the figures a row exposes to Report (same values as stored in the row JObject).</summary>
        sealed class ReportRowStats
        {
            public readonly double[] Heads;
            public readonly JObject[] Prof;
            public double People, Literacy, Fed, City, Jobless, Slum, Births, Deaths, MigIn, MigOut;
            public bool HasFed, HasCity, HasJobless, HasSlum, HasBirths;
            public double[] Ages;
            public ReportRowStats(int n) { Heads=new double[n]; Prof=new JObject[n]; }
        }

        static JToken ReportStr(string v) => v==null ? JValue.CreateNull() : new JValue(v);
        static JToken ReportOpt(double? v) => v.HasValue ? new JValue(v.Value) : JValue.CreateNull();
        static JArray ReportDoubles(double[] a)
        {
            var j=new JArray();
            for(int q=0;q<a.Length;q++) j.Add(new JValue(a[q]));
            return j;
        }
        static double ReportRate(double x,double people)=>x*12/people*1000;

        JObject Profession(int p)
        {
            var r=tables["professions"][p];
            return new JObject{["id"]=r["id"],["p"]=p,["name"]=r["name"]??r["id"]};
        }

        double FoodBonus()
        {
            int step=Math.Min(3,Math.Max(0,(int)Num(world.State["nations"],"poorRelief",me)));
            double size=Num(world.State["socsec"],"size",me,2);
            return Num(world.State["health"],"food",me)+(step==0 || size<=0 ? 0 : Math.Max(1,Math.Min(5,size))*(step==3?.03:.02));
        }

        ReportRowContext ReportContext()
        {
            var c=new ReportRowContext();
            c.Bonus=FoodBonus();
            c.Active=(bool?)Pop?["on"]==true;
            c.IdTok=new JToken[np]; c.NameTok=new JToken[np];
            c.Urban=new bool[np]; c.Servant=new bool[np]; c.Bed=new double[np];
            for(int p=0;p<np;p++)
            {
                var r=tables["professions"][p];
                c.IdTok[p]=r["id"];
                c.NameTok[p]=r["name"]??r["id"];
                string id=(string)c.IdTok[p];
                c.Urban[p]=id is "hands" or "operatives" or "bookkeepers" or "bureaucrats" or "clergymen" or "merchants" or "mechanics" or "officers" or "professionals" or "proprietors";
                c.Bed[p]=id switch {"merchants" or "professionals"=>.04,"proprietors"=>1d/6,"gentry"=>.25,_=>0};
                c.Servant[p]=id=="servants";
            }
            c.HasAges=Pop?["n"]!=null && Pop["slum"]!=null && np>0;
            c.HhFill=world.State["markets"]["hhFill"]!=null;
            bool FieldOk(JToken src,string key) => src is JObject && src[key]!=null && Column(src[key]).Length==ns;
            c.FJobless=FieldOk(H,"jobless");
            c.FOnPlot=FieldOk(H,"onPlotS");
            c.FUnrest=FieldOk(world.State["politics"],"unrest");
            c.FHousing=FieldOk(Pop,"places");
            c.FDisease=FieldOk(Pop,"cholera");
            c.Lodging=recipes.ServiceIndex("lodging");
            c.Month=c.Active && Column(Pop["month"])?.Length==ns*9;
            return c;
        }

        JObject Row(int s) => RowCore(s,ReportContext(),new ReportRowStats(np));

        JObject RowCore(int s,ReportRowContext c,ReportRowStats st)
        {
            var profs=new JArray();
            double people=0,fed=0,lit=0,living=0,starve=0,severe=0,slum=0,beds=0,urbanBeds=0,population=0;
            var ages=new double[3];
            double bonus=c.Bonus;
            var town=new double[np]; int sv=-1;
            bool active=c.Active;
            bool haveLit0=false; double lit0=0;
            for(int p=0;p<np;p++)
            {
                int i=s*np+p;
                var prof=new JObject{["id"]=c.IdTok[p],["p"]=p,["name"]=c.NameTok[p]};
                double heads=Num(H,"heads",i);
                prof["heads"]=heads;profs.Add(prof);people+=heads;
                st.Heads[p]=heads;st.Prof[p]=prof;
                if(heads>0)
                {
                    fed+=heads*Num(H,"foodFill",i);
                    living+=heads*Living(i);
                    if(!haveLit0){lit0=Num(H,"lit0",s,.3);haveLit0=true;}
                    lit+=heads*(active?Num(Pop,"lit",i,lit0):lit0);
                    double security=Num(H,"fE",i,1)+bonus;
                    if(security<.4) starve+=heads;
                    if(security<.2) severe+=heads;
                }
                slum+=Num(Pop,"slum",i);
                double total=0;
                for(int a=0;a<3;a++)
                {
                    double x=Num(Pop,"n",i*3+a);
                    ages[a]+=x;total+=x;
                }
                population+=total;
                double b=total*c.Bed[p];
                beds+=b;
                if(c.Urban[p]) {urbanBeds+=b;town[p]=total;}
                if(c.Servant[p]) {sv=p;town[p]=total;}
            }
            if(sv>=0) town[sv]*=beds>0 ? urbanBeds/beds : 0;
            bool hasAges=c.HasAges;

            var r=new JObject();
            r.Add("s",new JValue((object)s));
            r.Add("id",ReportStr((string)tables["states"][s]["id"]));
            r.Add("name",ReportStr(StateName(s)));
            r.Add("people",new JValue(people));
            r.Add("profs",profs);
            bool famine=Num(Pop,"famState",s)>0;
            r.Add("famine",new JObject{
                {"famine",new JValue(famine)},
                {"share",new JValue(people>0?starve/people:0)},
                {"severe",new JValue(people>0?severe/people:0)}});
            double literacy=people>0?lit/people:active?Num(Pop,"lit",s*np,.30):Num(H,"lit0",s,.30);
            r.Add("literacy",new JValue(literacy));
            r.Add("outCapped",new JValue(Num(Pop,"outNoted",s,1)<1));
            r.Add("ages",hasAges?ReportDoubles(ages):JValue.CreateNull());
            st.People=people; st.Literacy=literacy; st.Ages=hasAges?ages:null;

            if(people>0) r["living"]=living/people;
            if(c.HhFill)
            {
                double f=people>0?fed/people:Num(world.State["markets"],"hhFill",s*ng+((int?)H["staple"]??0),1);
                r["fed"]=f; st.HasFed=true; st.Fed=f;
            }
            if(Pop!=null)
            {
                double city;
                if(active && population>0)
                {
                    double ts=0;
                    for(int p=0;p<town.Length;p++) ts+=town[p];
                    city=ts/population;
                }
                else city=0;
                r["city"]=city; st.HasCity=true; st.City=city;
            }
            if(hasAges) {r["slum"]=slum; st.HasSlum=true; st.Slum=slum;}
            if(c.FJobless) {double v=Num(H,"jobless",s); r["jobless"]=v; st.HasJobless=true; st.Jobless=v;}
            if(c.FOnPlot) r["onPlot"]=Num(H,"onPlotS",s);
            if(c.FUnrest) r["unrest"]=Num(world.State["politics"],"unrest",s);
            if(c.FHousing) r["housing"]=Num(Pop,"places",s);
            if(c.FDisease) r["disease"]=Num(Pop,"cholera",s);
            int k=c.Lodging;
            if(Pop!=null && k>=0) r["rent"]=Num(world.State["services"],"price",s*recipes.ServiceCount+k);
            if(c.Month)
            {
                double M(int j)=>Num(Pop,"month",s*9+j);
                double births=M(0),deaths=M(1)+M(2),migIn=M(3)+M(6)+M(7),migOut=M(4)+M(5);
                r["births"]=births;r["deaths"]=deaths;
                r["migIn"]=migIn;r["migOut"]=migOut;
                st.HasBirths=true; st.Births=births; st.Deaths=deaths; st.MigIn=migIn; st.MigOut=migOut;
            }
            return r;
        }

        static bool ReportHas(ReportRowStats st,int key) => key==0?st.HasFed:key==1||st.HasCity;
        static double ReportVal(ReportRowStats st,int key) => key==0?st.Fed:key==1?st.Literacy:st.City;

        /// <summary>People-weighted mean of fed (0), literacy (1) or city (2) over rows with the value and people.</summary>
        static double? ReportMean(List<ReportRowStats> stats,int key)
        {
            double weight=0;
            for(int q=0;q<stats.Count;q++)
            {
                var st=stats[q];
                if(ReportHas(st,key) && st.People>0) weight+=st.People;
            }
            if(!(weight>0)) return null;
            double t=0;
            for(int q=0;q<stats.Count;q++)
            {
                var st=stats[q];
                if(ReportHas(st,key) && st.People>0) t+=st.People*ReportVal(st,key);
            }
            return t/weight;
        }

        JObject Report(string panel)
        {
            var rows=new JArray();
            var stats=new List<ReportRowStats>();
            ReportRowContext ctx=null;
            foreach(int s in own)
            {
                if(ctx==null) ctx=ReportContext();
                var st=new ReportRowStats(np);
                rows.Add(RowCore(s,ctx,st));
                stats.Add(st);
            }
            var strata=Strata();
            var profs=new JArray();
            for(int p=0;p<np;p++) profs.Add(Profession(p));
            int staple=HouseholdBudget.PricesFor(tables).StapleGood;

            int n=stats.Count;
            double people=0,city=0,jobless=0;
            bool anyBirths=false,anySlum=false;
            for(int q=0;q<n;q++)
            {
                var st=stats[q];
                people+=st.People;
                city+=(st.HasCity?st.City:0)*st.People;
                jobless+=st.HasJobless?st.Jobless:0;
                anyBirths|=st.HasBirths;
                anySlum|=st.HasSlum;
            }
            JObject nat=null;
            if(people>0 && anyBirths)
            {
                double births=0,deaths=0,migIn=0,migOut=0,slumSum=0;
                var ages=new double[3];
                for(int q=0;q<n;q++)
                {
                    var st=stats[q];
                    births+=st.HasBirths?st.Births:0;
                    deaths+=st.HasBirths?st.Deaths:0;
                    migIn+=st.HasBirths?st.MigIn:0;
                    migOut+=st.HasBirths?st.MigOut:0;
                    slumSum+=st.HasSlum?st.Slum:0;
                }
                for(int a=0;a<3;a++)
                    for(int q=0;q<n;q++) ages[a]+=stats[q].Ages!=null?stats[q].Ages[a]:0;
                double total=0;
                for(int a=0;a<3;a++) total+=ages[a];
                JToken agesTok;
                if(total>0)
                {
                    var sh=new double[3];
                    for(int a=0;a<3;a++) sh[a]=ages[a]/total;
                    agesTok=ReportDoubles(sh);
                }
                else agesTok=JValue.CreateNull();
                nat=new JObject{
                    {"people",new JValue(people)},
                    {"births",new JValue(ReportRate(births,people))},
                    {"deaths",new JValue(ReportRate(deaths,people))},
                    {"natural",new JValue(ReportRate(births-deaths,people))},
                    {"net",new JValue(ReportRate(migIn-migOut,people))},
                    {"city",new JValue(city/people)},
                    {"ages",agesTok},
                    {"slum",ReportOpt(anySlum?(city>0?slumSum/city:0):(double?)null)}};
            }
            double? meanLit=ReportMean(stats,1);
            var totals=new JObject{
                {"people",new JValue(people)},
                {"jobless",new JValue(jobless)},
                {"fed",ReportOpt(ReportMean(stats,0))},
                {"lit",ReportOpt(meanLit)},
                {"city",ReportOpt(ReportMean(stats,2))}};
            var live=strata.Where(x=>x["living"]!=null && (double)x["people"]>0).ToArray();
            double? living=live.Length>0?live.Sum(x=>(double)x["people"]*(double)x["living"])/live.Sum(x=>(double)x["people"]):(double?)null;

            // byProfession: group prof entries with heads > 0 by id, in first-encounter order, sums in encounter order
            var groupIndex=new Dictionary<string,int>();
            int nullGroup=-1;
            var gKey=new List<string>(); var gFirst=new List<JObject>(); var gSum=new List<double>();
            for(int q=0;q<n;q++)
            {
                var st=stats[q];
                for(int p=0;p<st.Heads.Length;p++)
                {
                    double hd=st.Heads[p];
                    if(!(hd>0)) continue;
                    var prof=st.Prof[p];
                    string id=(string)prof["id"];
                    int g;
                    if(id==null)
                    {
                        if(nullGroup<0){nullGroup=gKey.Count;gKey.Add(null);gFirst.Add(prof);gSum.Add(0);}
                        g=nullGroup;
                    }
                    else if(!groupIndex.TryGetValue(id,out g))
                    {
                        g=gKey.Count;groupIndex.Add(id,g);gKey.Add(id);gFirst.Add(prof);gSum.Add(0);
                    }
                    gSum[g]+=hd;
                }
            }
            var byProf=new List<JObject>(gKey.Count);
            for(int g=0;g<gKey.Count;g++)
                byProf.Add(new JObject{["id"]=gKey[g],["label"]=gFirst[g]["name"],["p"]=gFirst[g]["p"],["value"]=gSum[g]});
            var byState=new List<JObject>(rows.Count);
            foreach(var x in rows) byState.Add(new JObject{["id"]=x["id"],["label"]=x["name"],["value"]=x["people"]});

            return new JObject{["rows"]=rows,["strata"]=strata,["profList"]=profs,["staple"]=staple<0?null:tables["goods"][staple]["id"],
                ["watched"]=Pop!=null,["nat"]=nat,["nid"]=tables["nations"][me]["id"],["lit"]=meanLit,["totals"]=totals,
                ["living"]=living,["standard"]=Standard(living),["palette"]=new JArray(Palette),["byProfession"]=Composition(byProf),
                ["byState"]=Composition(byState)};
        }

        /// <summary>Squarified-treemap Worst(i..end) with Enumerable.Max / Min NaN semantics.</summary>
        static double ReportWorst(double[] area,int i,int end,double side)
        {
            double sum=0;
            for(int q=i;q<end;q++) sum+=area[q];
            double max=area[i]; int k=i+1;
            while(double.IsNaN(max) && k<end) {max=area[k];k++;}
            for(;k<end;k++) if(area[k]>max) max=area[k];
            double min=area[i];
            if(!double.IsNaN(min))
            {
                for(int q=i+1;q<end;q++)
                {
                    double x=area[q];
                    if(x<min) min=x;
                    else if(double.IsNaN(x)) {min=x;break;}
                }
            }
            return Math.Max(side*side*max/(sum*sum),sum*sum/(side*side*min));
        }

        static JArray Composition(IEnumerable<JObject> items)
        {
            var all=new List<JObject>(); var vals=new List<double>();
            foreach(var x in items)
            {
                double v=(double)x["value"];
                if(v>0) {all.Add(x);vals.Add(v);}
            }
            int n=all.Count;
            var order=new int[n];
            for(int q=0;q<n;q++) order[q]=q;
            if(n>1) Array.Sort(order,(a,b)=>{int cmp=vals[b].CompareTo(vals[a]);return cmp!=0?cmp:a.CompareTo(b);});
            int cnt=Math.Min(5,n);
            var top=new List<JObject>(6); var tv=new List<double>(6);
            for(int i=0;i<cnt;i++) {top.Add(all[order[i]]);tv.Add(vals[order[i]]);}
            for(int i=0;i<top.Count;i++) top[i]["color"]=(int?)top[i]["p"] is int p && p<Palette.Length ? Palette[p] : Colors[i];
            if(n>5)
            {
                double rest=0;
                for(int q=5;q<n;q++) rest+=vals[order[q]];
                top.Add(new JObject{["label"]="+"+(n-5)+" more",["color"]="#7b8087",["value"]=rest});
                tv.Add(rest);
            }
            // stable descending re-sort (same order as OrderByDescending)
            for(int i=1;i<top.Count;i++)
            {
                var o=top[i]; double v=tv[i]; int j=i;
                while(j>0 && v.CompareTo(tv[j-1])>0) {top[j]=top[j-1];tv[j]=tv[j-1];j--;}
                top[j]=o;tv[j]=v;
            }
            int m=top.Count;
            double total=0,x0=0,y0=0,w=400,h=170;
            for(int q=0;q<m;q++) total+=tv[q];
            var area=new double[m];
            for(int q=0;q<m;q++) area[q]=tv[q]/total*68000;
            for(int i=0;i<m;)
            {
                double side=Math.Min(w,h);
                int j=i+1;
                if(j<m)
                {
                    double cur=ReportWorst(area,i,j,side);
                    while(j<m)
                    {
                        double next=ReportWorst(area,i,j+1,side);
                        if(next<=cur) {j++;cur=next;} else break;
                    }
                }
                bool column=w>=h;
                double width;
                if(j==m) width=column?w:h;
                else
                {
                    double sum=0;
                    for(int q=i;q<j;q++) sum+=area[q];
                    width=sum/side;
                }
                double cursor=column?y0:x0;
                for(int a=i;a<j;a++)
                {
                    double size=a==j-1?(column?y0+h:x0+w)-cursor:area[a]/width;
                    top[a]["x"]=column?x0:cursor;top[a]["y"]=column?cursor:y0;
                    top[a]["w"]=column?width:size;top[a]["h"]=column?size:width;
                    cursor+=size;
                }
                if(column) {x0+=width;w-=width;} else {y0+=width;h-=width;}
                i=j;
            }
            return new JArray(top);
        }
    }
}
```