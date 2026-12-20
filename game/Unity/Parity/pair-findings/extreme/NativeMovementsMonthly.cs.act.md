# NativeMovementsMonthly.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeMovementsMonthly.cs`
- JavaScript reference: `core/politics/movements.js`
- Model: claude-opus-5-5 (high effort); 22892 tokens in, 25625 out, about $0.60
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

**Changes** (largest expected gain first; all estimates are unmeasured)

1. **Caching, data layout.** The grouped/sorted `laws` table, the stance-compiled `types` template and the `techs` list are now built once per movements-rows table and law-rows table. They are kept in a `ConditionalWeakTable`, the same idea as the JS `movTable` WeakMap cache. Each run gets a `DeepClone` of the cached tables, so the kernel can still mutate its copy. This removes, every month, 21 filter-and-sort passes over the law rows, the stance compilation (types × 21 × laws lookups plus `Substring` allocations) and a full `Descendants()` walk of the movements table. Expected: about 3–10× on this setup phase.
2. **Allocations, hot-path hoisting (tech knowledge per nation × tech).** The `Known` closure and `Where` delegate are no longer allocated per nation. The `n+":"+id` string is only built when `techFix` actually has entries or is not an object. The tech index lookup (`Data.techs.index[id]`) is cached per tech, filled lazily the first time it is needed. `Data.techs.rows.Count()` is computed once, also lazily. `State.nations.tech` is fetched once per nation, lazily. Expected: about 3–5× on the `known` loop.
3. **Algorithmic complexity, allocations.** `seen.Skip(n*21).Take(21)` was replaced with a direct indexed slice. On Mono, `Skip` over an array can walk from index 0, which makes the whole nation loop O(nNations²). Elements are still boxed `sbyte`, so the resulting JSON is identical. Expected: removes a quadratic term, large when there are many nations.
4. **Hot-path hoisting (relevance).** `Relevant` re-read `w.State["politics"]` and five properties for each of the 8 groups. A fast overload now takes those tokens, fetched once per nation at the same point in the evaluation order. Short-circuit order is unchanged. The original `Relevant` is kept for other partial files. Expected: about 2× on that part.
5. **Hot-path hoisting (unrest).** `p["unrest"]` is fetched once per nation instead of once per state. Expected: about 1.3× on the unrest loop.
6. **Allocations.** Removed per-nation `new[]{…}` arrays and the LINQ `ElementAtOrDefault` / `Enumerable.Range` / `Select` / `Where` pipelines. Elements are added as boxed values through `JContainer.Add(object)`, so the `JValue` payload types (boxed `int`, `sbyte`, `string`) match what the original LINQ path produced. Expected: small, about 1.1–1.3×.
7. **Hoisting in `Apply`.** `w.Column<sbyte>(m["lawSeen"])` is resolved once per batch instead of 21 times. The `{"support","popular","strength"}` array is now static. Expected: small.

**Risks**

- **Change 1:** this assumes `w.Data["movements"]["rows"]` and `w.Data["laws"]["rows"]` are not mutated in place between months. Replacing either table with a new object is detected and triggers a rebuild. The JS reference makes the same assumption with its `WeakMap(tables)` cache. Malformed data still throws every run, because nothing is cached when a build fails.
- **Change 2:** this assumes `w.Data["techs"]` (its index and row count) is not mutated during a single `Run`.
- **Changes 4 and 5:** these assume `At`, `Law` and the record helpers do not replace `politics.cabinet/ruling/party/clout/rank/unrest` while a single nation is being processed. These tokens are fetched per nation, at or before the point the original first read them.
- **Nothing else changed:** values, floating-point order, RNG draws and the output JSON are otherwise identical.

```csharp
using System;
using System.Linq;
using System.Collections.Generic;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeMovements
    {
        static readonly string[] LawGroups="economic_system tariff monetary_standard banking working_hours combination poor_relief land_reform immigration education press public_spending factory_smoke franchise patents housing health_system bureaucracy church_and_state policing internal_security".Split(' ');
        static readonly string[] Groups="millmasters squires devout leagues grange reform_clubs petty_bourgeoisie armed_forces".Split(' ');
        static readonly double[] MonthlyTierRadical={-.2,-.1,0,.5,1};
        static readonly double[] MonthlyCombinationRadical={.25,.1,-.1};
        static readonly string[] MonthlySupportKeys={"support","popular","strength"};

        sealed class MonthlyTableCache
        {
            internal JToken LawRows;
            internal JArray Laws,Types;
            internal string[] Techs;
        }
        static readonly ConditionalWeakTable<JArray,MonthlyTableCache> monthlyTables=new ConditionalWeakTable<JArray,MonthlyTableCache>();

        static double[] Decode(JToken t)
        {
            var bytes=(byte[])t;
            var a=new double[bytes.Length/8];
            Buffer.BlockCopy(bytes,0,a,0,bytes.Length);
            return a;
        }
        static JArray Empty(int count)=>new JArray(Enumerable.Range(0,count).Select(_=>JValue.CreateNull()));
        static void Set(JToken a,int i,JToken value)
        {
            while(a.Count()<=i) ((JArray)a).Add(JValue.CreateNull());
            a[i]=value;
        }
        static JObject Ensure(NativeWorld w)
        {
            int nn=Scalar.Integer(w.State["dims"]["nNations"]);
            var p=w.State["politics"];
            if(!(p["mov"] is JObject)) p["mov"]=new JObject {["list"]=new JArray(),["nextId"]=1};
            var m=(JObject)p["mov"];
            if(!(m["lawSeen"] is JObject marker) || !(w.Column(marker) is sbyte[] a) || a.Length!=nn*21)
                m["lawSeen"]=w.AddColumn(Enumerable.Repeat((sbyte)-1,nn*21).ToArray());
            m["campSeen"]??=Empty(nn);
            m["rev"]??=Empty(nn);
            m["failed"]??=new JArray();
            m["recent"]??=new JArray();
            m["techFix"]??=new JObject();
            return m;
        }
        static JObject Profession(string id)
        {
            string type=id switch {
                "cottagers"=>"peasants","servants"=>"laborers","hands"=>"laborers","operatives"=>"machinists",
                "mechanics"=>"engineers","bookkeepers"=>"clerks","merchants"=>"shopkeepers","professionals"=>"academics",
                "proprietors"=>"capitalists","gentry"=>"aristocrats",_=>id};
            string stratum=type switch {
                "officers" or "aristocrats" or "capitalists"=>"upper",
                "laborers" or "machinists" or "clerks" or "peasants" or "soldiers"=>"lower",_=>"middle"};
            return new JObject {["type"]=type,["stratum"]=stratum,["rural"]=id=="farmers"||id=="cottagers"};
        }
        readonly struct LivingStandards
        {
            readonly NativeWorld.NumericColumn wealth,health;
            internal LivingStandards(NativeWorld w)
            {
                wealth=new NativeWorld.NumericColumn(w,w.State["households"]["wl"]);
                health=new NativeWorld.NumericColumn(w,w.State["health"]?["solAdd"]);
            }
            internal double At(int g)=>Math.Max(0,Math.Min(99,wealth.At(g)+health.At(g)));
        }

        static bool Relevant(NativeWorld w,int n,int g)
        {
            var p=w.State["politics"]; int k=n*8+g;
            return ((int)At(w,p["cabinet"],n)&(1<<g))!=0 || At(w,p["ruling"],n,-1)==g ||
                At(w,p["party"],k,-1)>=0 || At(w,p["clout"],k)>=(At(w,p["rank"],k)!=0?.04:.05);
        }
        static bool RelevantFast(NativeWorld w,int n,int g,JToken cabinet,JToken ruling,JToken party,JToken clout,JToken rank)
        {
            int k=n*8+g;
            return ((int)At(w,cabinet,n)&(1<<g))!=0 || At(w,ruling,n,-1)==g ||
                At(w,party,k,-1)>=0 || At(w,clout,k)>=(At(w,rank,k)!=0?.04:.05);
        }

        static MonthlyTableCache MonthlyTables(NativeWorld w,JArray rows)
        {
            var lawRows=w.Data["laws"]["rows"];
            if(lawRows!=null && monthlyTables.TryGetValue(rows,out var cached) && ReferenceEquals(cached.LawRows,lawRows)) return cached;
            var laws=new JArray();
            foreach(var group in LawGroups)
                laws.Add(new JArray(lawRows.Where(x=>Scalar.Text(x["group"])==group).OrderBy(x=>Scalar.OptionalInteger(x["order"])??0).Select(x=>x["id"])));
            var types=(JArray)rows.DeepClone();
            foreach(var type in types)
            {
                var stances=new JArray();
                for(int i=0;i<21;i++)
                    stances.Add(new JArray(laws[i].Select(id=>Scalar.OptionalInteger(type["stances"]?[LawGroups[i]]?[(Scalar.Text(id)).Substring(LawGroups[i].Length+1)])??0)));
                type["stances"]=stances;
            }
            var techs=rows.Descendants().OfType<JProperty>().Where(x=>x.Name=="tech" && x.Value.Type==JTokenType.String).Select(x=>Scalar.Text(x.Value)).Distinct().ToArray();
            var c=new MonthlyTableCache {LawRows=lawRows,Laws=laws,Types=types,Techs=techs};
            monthlyTables.Remove(rows);
            monthlyTables.Add(rows,c);
            return c;
        }

        public static void Run(NativeWorld w,JArray reasons,JObject scratch)
        {
            var p=w.State["politics"];
            if(!(p is JObject) || !(w.Data["movements"]?["rows"] is JArray rows) || rows.Count==0 || w.Data["laws"]==null) return;
            var m=Ensure(w);
            var pin=scratch["politicsPin"];
            var heads=Numbers(w,pin["heads"]);
            var owner=Numbers(w,w.State["states"]["nation"]);
            var seen=w.Column<sbyte>(m["lawSeen"]);
            var professions=w.Data["professions"]["rows"].Select(x=>Scalar.Text(x["id"])).ToArray();
            int np=professions.Length,week=Scalar.Integer(w.State["week"]),months=Scalar.OptionalInteger(p["months"])??0;
            var tables=MonthlyTables(w,rows);
            var laws=(JArray)tables.Laws.DeepClone();
            var types=(JArray)tables.Types.DeepClone();
            var techs=tables.Techs;
            int countN=Scalar.Integer(w.State["dims"]["nNations"]);
            var live=new PoliticalMovements.LiveInputs {
                States=new List<int>[countN],Records=new List<JToken>[countN]
            };
            for(int s=0;s<owner.Length;s++)
            {
                int n=(int)owner[s];
                if((uint)n<(uint)countN && owner[s]==n)(live.States[n]??=new List<int>()).Add(s);
            }
            // The kernel reads the originals until Apply. Its mutable shares remain separate.
            foreach(var row in m["list"])
            {
                int n=Scalar.Integer(row["nation"]);
                if((uint)n<(uint)countN)(live.Records[n]??=new List<JToken>()).Add(row);
            }
            // Lazily filled per-run tech caches (same lookups as before, computed at first need).
            var techIndex=new int[techs.Length];
            for(int i=0;i<techIndex.Length;i++) techIndex[i]=int.MinValue;
            int techRowCount=-1;
            var nations=new JArray();
            for(int n=0;n<countN;n++)
            {
                var states=live.States[n];
                if(states==null)continue;
                double u=0,h=0;
                var unrestTok=p["unrest"];
                foreach(int s in states)
                {
                    double hs=0;
                    int b=s*np;
                    for(int i=0;i<np;i++) hs+=heads[b+i];
                    h+=hs;u+=hs*At(w,unrestTok,s);
                }
                foreach(var x in live.Records[n]??=new List<JToken>())
                {
                    var share=w.TradeValues(x["share"]);
                    var entries=new Dictionary<int,double>();
                    if(share.Length==heads.Length)
                        foreach(int index in share.Positions())
                            if(share[index]!=0)entries[index]=share[index];
                    live.Prior[Scalar.Integer(x["id"])]=entries;
                }
                var igAll=m["ig"] as JArray;
                var ig=new JArray();
                for(int k=n*8;k<n*8+8;k++) ig.Add(igAll!=null && k<igAll.Count && igAll[k] is JArray v?v:new JArray());
                double points=At(w,p["legitimacy"],n,50);
                int tier=(int)At(w,p["taxPressure"],n,-1);
                int combo=Law(w,n,5);
                double radical=1+(points<25?.5:points<50?.25:0)+(tier>=0&&tier<5?MonthlyTierRadical[tier]:0)
                    +(combo>=0&&combo<3?MonthlyCombinationRadical[combo]:0);
                var camp=p["campaign"][n] as JObject;

                var lawArr=new JArray();
                for(int i=0;i<21;i++) lawArr.Add((object)Law(w,n,i));
                var seenArr=new JArray();
                int s0=n*21,s1=Math.Min(s0+21,seen.Length);
                for(int i=s0;i<s1;i++) seenArr.Add((object)seen[i]);
                JArray campaign=camp?["lg"]!=null?
                    new JArray(camp["lg"],camp["target"],camp["lg"]+":"+camp["target"]+":"+camp["start"]):null;
                var previous=m["campSeen"][n];
                var capacity=Capacity(w,n);
                var press=Press(w,n);
                var governance=Governance(w,n);
                var franchise=Law(w,n,13);
                var security=Security(w,n);
                double loyal=points>=90?1.33:points>=75?1.25:1;
                double unrestValue=h>0?u/h:0;

                var cabinet=p["cabinet"];var ruling=p["ruling"];var party=p["party"];var clout=p["clout"];var rank=p["rank"];
                var relevantArr=new JArray();
                for(int g=0;g<Groups.Length;g++)
                    if(RelevantFast(w,n,g,cabinet,ruling,party,clout,rank)) relevantArr.Add((object)Groups[g]);

                var techFix=m["techFix"];
                bool fixesPossible=!(techFix is JObject tfo) || tfo.Count>0;
                JToken nationTech=null; bool nationTechFetched=false;
                var knownArr=new JArray();
                for(int ti=0;ti<techs.Length;ti++)
                {
                    string id=techs[ti];
                    bool known;
                    if(fixesPossible && techFix[n+":"+id] is JToken fix) known=Scalar.Flag(fix);
                    else
                    {
                        int t=techIndex[ti];
                        if(t==int.MinValue) techIndex[ti]=t=Scalar.OptionalInteger(w.Data["techs"]?["index"]?[id])??-1;
                        if(t>=0)
                        {
                            if(!nationTechFetched){nationTech=w.State["nations"]["tech"];nationTechFetched=true;}
                            if(techRowCount<0) techRowCount=w.Data["techs"]["rows"].Count();
                            known=At(w,nationTech,n*techRowCount+t)==1;
                        }
                        else known=false;
                    }
                    if(known) knownArr.Add((object)id);
                }

                nations.Add(new JObject {["n"]=n,["law"]=lawArr,["seen"]=seenArr,["campaign"]=campaign,
                    ["previous"]=previous,["capacity"]=capacity,["press"]=press,["governance"]=governance,
                    ["franchise"]=franchise,["security"]=security,["loyal"]=loyal,
                    ["radical"]=radical,["unrest"]=unrestValue,["relevant"]=relevantArr,
                    ["known"]=knownArr,["ig"]=ig});
            }
            var sol=new double[heads.Length];
            var standards=new LivingStandards(w);
            for(int g=0;g<sol.Length;g++)sol[g]=standards.At(g);
            var acc=p["movementAcc"];
            live.Columns=new[] {heads,(double[])Numbers(w,p["rad"]).Clone(),(double[])Numbers(w,p["loy"]).Clone(),
                Numbers(w,pin["lit"]),Numbers(w,pin["expected"]),Numbers(w,pin["city"]),Numbers(w,pin["jobless"]),sol,
                scratch["politicsWSPG"]==null?null:Numbers(w,scratch["politicsWSPG"]),
                acc==null?null:(double[])Numbers(w,acc).Clone()};
            var kernel=new PoliticalMovements { Live=live };
            var r=kernel.Run(new JObject {["nations"]=nations,["professions"]=new JArray(professions.Select(Profession)),
                ["cottager"]=Array.IndexOf(professions,"cottagers"),["week"]=week,["months"]=months,
                ["weeks"]=new GameDate(week).Month%3==2?5:4,["nextId"]=m["nextId"],["recent"]=m["recent"],["failed"]=m["failed"],
                ["cost"]=200,["laws"]=laws,["types"]=types});
            while(r["draw"]!=null) r=kernel.Run(new JObject {["roll"]=w.Random["movements"].Next()});
            Apply(w,reasons,r,m,heads.Length,months,live);
        }
        static JObject Line(string factor,double amount)=>new JObject {["factor"]=factor,["value"]=amount};
        static void Apply(NativeWorld w,JArray reasons,JObject r,JObject m,int count,int months,PoliticalMovements.LiveInputs live)
        {
            var p=w.State["politics"];
            var all=(JArray)m["list"];
            var byId=all.ToDictionary(x=>Scalar.Integer(x["id"]));
            foreach(var batch in r["batches"])
            {
                int n=Scalar.Integer(batch["n"]);
                var nation=w.Data["nations"]["rows"][n]["id"];
                void Reason(JToken x,string act,JToken amount,JToken because)=>Record(w,reasons,new JObject {
                    ["kind"]="politics",["actor"]=new JObject {["type"]="nation",["id"]=nation},["act"]=act,
                    ["target"]=new JObject {["type"]="movement",["id"]=x["typeId"]},["amount"]=amount,["because"]=because});
                foreach(var c in batch["changes"])
                {
                    var x=byId[Scalar.Integer(c[0])];
                    NativeWorld.Put(x,"activism",Scalar.Real(c[1]));
                    if(w.TradeValues(x["share"]).Length!=count) x["share"]=w.SparseDoubles(count);
                }
                var lawSeen=w.Column<sbyte>(m["lawSeen"]);
                for(int i=0;i<21;i++) lawSeen[n*21+i]=(sbyte)Law(w,n,i);
                m["campSeen"][n]=batch["campaign"];
                foreach(var c in batch["cuts"])
                {
                    var x=byId[Scalar.Integer(c[0])];
                    Reason(x,x["action"]["kind"]+"_cancelled",200,c[1]);
                    x["action"]=null;
                }
                foreach(var c in batch["created"])
                {
                    int id=Scalar.Integer(c[0]);
                    var x=new JObject {["id"]=id,["nation"]=n,["type"]=c[1],["typeId"]=w.Data["movements"]["rows"][Scalar.Integer(c[1])]["id"],
                        ["born"]=w.State["week"],["bornMonth"]=months,["share"]=w.SparseDoubles(count),["support"]=0,["popular"]=0,
                        ["strength"]=0,["activism"]=0,["target"]=0,["targetLines"]=new JArray(),["action"]=null,
                        ["igSupport"]=w.AddColumn(new double[8]),["influences"]=new JArray(),["supports"]=new JArray(),["revProgress"]=0};
                    m["nextId"]=id+1;
                    all.Add(x);byId[id]=x;
                    Reason(x,"movement_formed",c[2],new JArray(Line("popular_support",Scalar.Real(c[3])),Line("political_strength",Scalar.Real(c[4]))));
                    Record(w,(JArray)w.State["alerts"],new JObject {["kind"]="movement-formed",["nation"]=nation,["movement"]=x["typeId"]});
                }
                _=w.Random["movements"];
                foreach(var u in batch["updated"])
                {
                    int uid=Scalar.Integer(u["id"]);
                    var x=byId[uid];
                    var share=w.TradeValues(x["share"]);
                    share.Clear();
                    foreach(var pair in live.Updated[uid])share[pair.Key]=pair.Value;
                    NativeWorld.Put(x,"prevSupport",Scalar.Real(x["support"]));
                    foreach(string key in MonthlySupportKeys) NativeWorld.Put(x,key,Scalar.Real(u[key]));
                    if(u["gone"]!=null)
                    {
                        Reason(x,"movement_disbanded",u["support"],new JArray(Line(Scalar.Text(u["gone"]),1),Line("support",Scalar.Real(u["support"]))));
                        x.Remove();
                    }
                    if(u["detail"] is JObject detail)
                    {
                        foreach(var field in detail.Properties())
                        {
                            if(field.Value.Type==JTokenType.Float) NativeWorld.Put(x,field.Name,Scalar.Real(field.Value));
                            else x[field.Name]=field.Value;
                        }
                        live.Influence[uid].CopyTo(w.Column(x["igSupport"]),0);
                    }
                }
                m["ig"]??=new JArray();
                for(int k=0;k<8;k++) Set(m["ig"],n*8+k,batch["ig"][k]);
            }
            m["failed"]=r["failed"];m["recent"]=r["recent"];
            live.Columns[1].CopyTo(w.Column(p["rad"]),0);
            live.Columns[2].CopyTo(w.Column(p["loy"]),0);
            if(r["acc"]?.Type==JTokenType.String) p["movementAcc"]=w.AddColumn(Decode(r["acc"]));
        }
    }
}
```