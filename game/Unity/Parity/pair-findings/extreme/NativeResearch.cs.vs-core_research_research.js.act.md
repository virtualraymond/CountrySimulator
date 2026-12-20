# NativeResearch.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeResearch.cs`
- JavaScript reference: `core/research/research.js`
- Model: claude-opus-5-5 (high effort); 19708 tokens in, 21880 out, about $0.52
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

The heavy numeric work is in `Innovation`, `ResearchCosts`, `ResearchPoints` and `Licences`, which live in other files. Inside this file, the cost is mostly repeated JToken and string-keyed access in per-building and per-nation loops. All speedups below are estimates and unmeasured.

1. **`Method(id)` memoised per instance (caching / allocations).** It runs for every building in `ExperienceAndSources` and in the royalty pass, and for every university in `Sources`. Each call did `tables.Has`, `tables.Find`, `id.Split('+')` (a new array) and `IndexOf`. Now it is one dictionary hit per distinct method. Estimated 3–6x on those building loops.
2. **`Ahead` uses precomputed era and lazy branch arrays (data layout / hoisting).** Before, each learn did about 2·nt JToken reads plus string switches, and re-read `Branch(t)` inside the loop. Now it is a plain int array scan. Estimated 10–30x per learned tech.
3. **`Value(section,key,i)` replaced by lazy `Reader` objects in the per-nation loops (hoisting).** This affects `Sources`, `ReviewCosts` and the licence packet. The `state[section]`, `obj[key]` and `w.Column(marker)` lookups now happen once per loop instead of once per nation per field. Estimated 2–4x on those loops.
4. **Building-kind index and `tables.Find("buildings", …)` cached (caching).** `ExperienceAndSources` keeps a string→index dictionary. `Sources` keeps two cached flags for university and laboratory. Estimated 1.5–3x on building loops.
5. **Royalty pass caches the needed tech indexes per method index (caching).** This removes the per-building LINQ `Select`/`Where` and the `IndexOf` on text. A fresh `JArray` is still built per building, so the output is identical. Estimated 2–5x on that loop.
6. **Trade matrix accumulation uses a local accumulator over contiguous row spans (hot path / cache).** There are fewer array stores and bounds checks. The addition order is identical, and the accumulator starts at 0.0 exactly like the array did. Estimated 1.3–2x on the nn²·ng loop.
7. **Bloc lookup in the constructor uses an incremental first-match index (algorithmic).** It goes from O(nn·blocs) to O(nn+blocs). Each bloc's leader is evaluated in the same order and at most once, so the first match and any exception happen at the same point. Estimated 5–50x on that part, which is small in absolute terms.
8. **`Month` learned-tech scan rewritten without `Enumerable.Range`/`Where`/`Select` (allocations).** It allocates only for nations that actually learned something. Estimated 2–4x on that loop.
9. **`Nation(n)` and `Tech(t)` ids cached lazily per index (caching).** These are used by every reason and alert. Estimated 2–3x per call.
10. **Pact codes block-copied when the column is already a `byte[]` (data layout).** Other column types keep the original per-element loop. Estimated 5–10x on that copy.
11. **Smaller allocation fixes.** The learn-factor sort is a stable descending insertion sort using `double.CompareTo`, which matches `OrderByDescending` exactly, including NaN handling. `ResetPoints` no longer allocates a key array. Estimated under 5% overall.

## Risks

- **`Reader` (change 3):** it assumes the non-generic `w.Column(JToken)` returns `System.Array`. That is consistent with existing uses such as `.Length` and `Encode(Array)`; if it returns another type, the field type needs adjusting. It also assumes the column is not replaced mid-loop, which nothing in these loops does. Values are unchanged.
- **Pact block copy (change 10):** it assumes `NativeWorld.IntegerAt(byte[], i)` returns the element unchanged. The fallback path is the original code.
- **Everything else:** none. Resolution order and the position of the first possible exception are preserved.
- **Larger gains out of scope:** bigger wins need changes in `Innovation.Calculate`, `ResearchCosts.Calculate`/`Links` and `ResearchPoints.Spend` in other files. Examples are the JS-style per-(branch, era) ahead-penalty memo and the known-holder lists. Those are not attempted here.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeResearch
    {
        readonly NativeWorld w;
        readonly GameTables tables;
        readonly JObject state, r, scratch;
        readonly JArray reasons;
        readonly int nn, nt, ns;
        readonly GameDate date;
        readonly byte[] known;
        readonly int[] owners;
        readonly short[] queue;
        readonly JObject[] principles;
        readonly int[] advanced;
        int Week => date.Week;

        // Per-run caches (tables are immutable during a run).
        Dictionary<string, int> methodCache;
        Dictionary<string, int> kindCache;
        Dictionary<int, int[]> needsCache;
        int[] eraOf;
        sbyte[] branchOf;
        string[] techIds, nationIds;
        bool[] techDone, nationDone;
        sbyte uniKnown, labKnown; // 0 unknown, 1 found, 2 missing

        NativeResearch(NativeWorld world, JArray log, JObject work)
        {
            w = world; state = w.State; r = (JObject)state["research"];
            reasons = log; scratch = work;
            tables = NativeData.Tables(w.Data);
            date = new GameDate(Scalar.Integer(state["week"]));
            nn = tables["nations"].Count; nt = tables["techs"].Count; ns = tables["states"].Count;
            known = w.Column<byte>(state["nations"]["tech"]);
            queue = w.Column<short>(r["queue"]);
            owners = NativeWorld.Integers(w.Column(state["states"]["nation"]));
            principles = new JObject[nn]; advanced = new int[nn];
            if (state["diplo"] is JObject d && d["blocs"] is JArray blocs && d["union"] is JObject union)
            {
                var leaders = w.Column(union);
                // Incremental first-match index: each bloc's leader is read at most once, in order.
                var firstOf = new Dictionary<int, int>();
                int scanned = 0, count = blocs.Count;
                for (int n = 0; n < nn; n++)
                {
                    int leader = NativeWorld.IntegerAt(leaders, n);
                    if (leader < 0) continue;
                    if (!firstOf.TryGetValue(leader, out int k))
                    {
                        k = -1;
                        while (scanned < count)
                        {
                            int idx = scanned++;
                            int l = Scalar.Integer(blocs[idx]["leader"]);
                            if (!firstOf.ContainsKey(l)) firstOf[l] = idx;
                            if (l == leader) { k = idx; break; }
                        }
                    }
                    principles[n] = k >= 0 ? (JObject)blocs[k]["principles"] : null;
                    advanced[n] = Scalar.OptionalInteger(principles[n]?["advanced_research"]) ?? 0;
                }
            }
        }

        sealed class Reader
        {
            readonly NativeResearch o;
            readonly string section, key;
            bool resolved;
            Array column;
            JArray list;
            public Reader(NativeResearch owner, string section, string key) { o = owner; this.section = section; this.key = key; }
            public double At(int i, double other = 0)
            {
                if (!resolved)
                {
                    resolved = true;
                    if (o.state[section] is JObject obj)
                    {
                        var token = obj[key];
                        if (token is JObject marker) column = o.w.Column(marker);
                        else if (token is JArray l) list = l;
                    }
                }
                if (column != null) return NativeWorld.NumberAt(column, i);
                if (list != null) return i < list.Count ? Scalar.OptionalReal(list[i]) ?? other : other;
                return other;
            }
        }

        double[] D(string key) => w.Column<double>(r[key]);
        double Value(string section, string key, int i, double other = 0)
        {
            if (!(state[section] is JObject obj)) return other;
            if (obj[key] is JObject marker) return NativeWorld.NumberAt(w.Column(marker), i);
            return obj[key] is JArray list && i<list.Count ? Scalar.OptionalReal(list[i]) ?? other : other;
        }
        static byte[] Encode(Array values)
        {
            var bytes = new byte[Buffer.ByteLength(values)];
            Buffer.BlockCopy(values, 0, bytes, 0, bytes.Length);
            return bytes;
        }
        int Method(string id)
        {
            if (id == null) return -1;
            if (methodCache != null && methodCache.TryGetValue(id, out int cached)) return cached;
            int v = MethodUncached(id);
            (methodCache ??= new Dictionary<string, int>(StringComparer.Ordinal))[id] = v;
            return v;
        }
        int MethodUncached(string id)
        {
            if (!tables.Has("methods")) return -1;
            var alias = tables.Find("methodsteps", id);
            return tables["methods"].IndexOf(Scalar.Text(alias?["group"]) == "alias" ? Scalar.Text(alias["parts"][0]) : id.Split('+')[0]);
        }
        bool FacilityKnown(bool uni)
        {
            ref sbyte flag = ref uni ? ref uniKnown : ref labKnown;
            if (flag == 0) flag = tables.Find("buildings", uni ? "university" : "research_laboratory") == null ? (sbyte)2 : (sbyte)1;
            return flag == 1;
        }
        public static void Weekly(NativeWorld w, JArray reasons, JObject scratch)
        {
            if (w.State["research"] is JObject && !new GameDate(Scalar.Integer(w.State["week"])).MonthEnd)
                new NativeResearch(w, reasons, scratch).Sources(false);
        }
        public static void Run(NativeWorld w, JArray reasons, JObject scratch)
        {
            if (w.State["research"] is JObject) new NativeResearch(w, reasons, scratch).Month();
        }
        void Sources(bool monthly)
        {
            var countries=new Innovation.Nation[nn];
            int weeks=Math.Min(date.WeekOfMonth+1,Math.Max(0,Week-(Scalar.OptionalInteger(r["statWeek"])??-1)));
            var funds=D("fund");var extras=D("extraUni");var pool=D("pool");
            var costs=D("cost");var progress=D("prog");var lit=D("lit");
            var patents=new Reader(this,"nations","patents");
            var schools=new Reader(this,"schools","size");
            for(int n=0;n<nn;n++)
            {
                int tech=queue[n*4],i=n*nt+tech;
                countries[n].Set(funds[n],extras[n],patents.At(n,1),advanced[n]==3?5:0,
                    schools.At(n),tech,pool[n],tech>=0?costs[i]:0,tech>=0?progress[i]:0);
            }
            var population=new NativeWorld.NumericColumn(w,state["households"]?["pop"]);
            for(int s=0;s<ns;s++)
            {
                int n=owners[s];
                if((uint)n>=(uint)nn)continue;
                double people=population.At(s)*1000;
                countries[n].Literate+=people*lit[s];
                countries[n].People+=people;
            }
            foreach(var bd in state["buildings"])
            {
                string type=BuildingMetrics.KindOf(bd);
                bool uni=type=="university";
                if((!uni && type!="research_laboratory") || !FacilityKnown(uni))continue;
                int n=owners[BuildingMetrics.StateOf(bd)];
                if((uint)n>=(uint)nn)continue;
                double minimum=NativePublicServices.Minimum(w,bd["inFill"],1);
                minimum=NativePublicServices.Minimum(w,bd["runFill"],minimum);
                countries[n].Facility(tables,uni?Method(Scalar.Text(bd["method"])):-2,
                    Scalar.Real(bd["capacity"])*(BuildingMetrics.Read(bd,BuildingMetrics.Field.StaffFill)??1),minimum);
            }
            Innovation.Calculate(tables,known,countries,weeks,monthly);
            if(!monthly)ResetPoints();
            var rates=D("rate");var src=D("src");var added=monthly?null:D("added");
            for(int n=0;n<nn;n++)
            {
                ref var a=ref countries[n];
                int j=n*5;
                rates[n]=a.Rate;
                src[j]=50;src[j+1]=a.Uni;src[j+2]=a.Lab;src[j+3]=a.Premium;src[j+4]=a.Adjustment;
                if(monthly)continue;
                added[n]=a.Earned;pool[n]=a.Pool;
                if(a.Project>=0)progress[n*nt+a.Project]=a.Progress;
            }
        }
        void ResetPoints()
        {
            r["statWeek"] = Week;
            Array.Clear(D("added"),0,nn);
            Array.Clear(D("paid"),0,nn);
            Array.Clear(D("sunk"),0,nn);
        }
        void ExperienceAndSources()
        {
            var rules=Experience.For(tables);
            if(state["pop"] is JObject pop && Scalar.OptionalFlag(pop["on"])==true)
            {
                var h=state["households"];
                var heads=w.Column<double>(h["heads"]);
                var group=pop["lit"] is JObject lit && w.Column(lit).Length==heads.Length?w.Column<double>(lit):null;
                var initial=group==null && h["lit0"] is JObject lit0?w.Column<double>(lit0):null;
                rules.Literacy(ns,w.Column(h["cash"]).Length/ns,D("lit"),heads,group,initial);
            }
            var plants=new List<Experience.Plant>(((JArray)state["buildings"]).Count);
            var buildingTable=tables["buildings"];
            kindCache ??= new Dictionary<string,int>(StringComparer.Ordinal);
            foreach(var bd in state["buildings"])
            {
                string kind=BuildingMetrics.KindOf(bd);
                int type;
                if(kind==null) type=buildingTable.IndexOf(kind);
                else if(!kindCache.TryGetValue(kind,out type)){ type=buildingTable.IndexOf(kind); kindCache[kind]=type; }
                if(type<0)continue;
                string method=Scalar.Text(bd["method"]);
                plants.Add(new Experience.Plant { State=BuildingMetrics.StateOf(bd),Type=type,Method=Method(method),
                    Size=Scalar.Real(bd["capacity"]),Powered=method?.Contains("steam")==true });
            }
            var loans=state["fin"] is JObject && state["banks"]?["loans"] is JObject marker?w.Column<double>(marker):null;
            Sources(true);
            rules.Update(ns,nn,owners,known,loans,principles,plants,D("exp"));
        }
        void ReviewCosts(int credit)
        {
            var trade = new double[nn*(nn-1)/2];
            if (state["trade"] is JObject tr && tr["book"] is JObject book)
            {
                var year = w.Column<double>(book["year"]);
                int ng = Scalar.Integer(state["dims"]["nGoods"]);
                for (int n=0; n<nn; n++)
                {
                    int rowBase = n*(n-1)/2;
                    for (int m=0; m<n; m++)
                    {
                        var ab = new ReadOnlySpan<double>(year, (n*nn+m)*ng, ng);
                        var ba = new ReadOnlySpan<double>(year, (m*nn+n)*ng, ng);
                        double acc = 0;
                        for (int g=0; g<ab.Length; g++) acc += ab[g] + ba[g];
                        trade[rowBase+m] = acc;
                    }
                }
            }
            var policy=new ResearchCosts.Policy[nn];
            var src=D("src");
            var patents=new Reader(this,"nations","patents");
            var law=new Reader(this,"politics","law");
            var schools=new Reader(this,"schools","size");
            for(int n=0;n<nn;n++)policy[n]=new ResearchCosts.Policy(
                Convert.ToInt32(patents.At(n,1)),Convert.ToInt32(law.At(n*21+10,-1)),
                schools.At(n),advanced[n]>0?.05:0,advanced[n]>=2?-.05:0,src[n*5+4]);
            byte[] codes=null;
            if(state["diplo"] is JObject d && d["pact"] is JObject pact)
            {
                var source=w.Column(pact);
                if(source is byte[] raw) codes=(byte[])raw.Clone();
                else
                {
                    codes=new byte[source.Length];
                    for(int i=0;i<codes.Length;i++)codes[i]=unchecked((byte)NativeWorld.IntegerAt(source,i));
                }
            }
            var calculator=ResearchCosts.For(tables);
            var links=calculator.Links(trade,codes);
            var literacy=calculator.Literacy(w.Column<double>(state["households"]["pop"]),D("lit"),owners);
            // Spending can change discoveries, but never trade links or literacy.
            void Reprice()=>calculator.Calculate(Week,links,D("exp"),w.Column<short>(r["first"]),
                w.Column<int>(r["firstWeek"]),known,literacy,policy,D("cost"),D("spread"));
            Reprice();
            Spend(credit);
            Reprice();
        }

        string Nation(int n)
        {
            if (nationDone == null) { nationDone = new bool[nn]; nationIds = new string[nn]; }
            if ((uint)n < (uint)nn && nationDone[n]) return nationIds[n];
            var s = Scalar.Text(tables["nations"][n]["id"]);
            if ((uint)n < (uint)nn) { nationIds[n] = s; nationDone[n] = true; }
            return s;
        }
        string Tech(int t)
        {
            if (techDone == null) { techDone = new bool[nt]; techIds = new string[nt]; }
            if ((uint)t < (uint)nt && techDone[t]) return techIds[t];
            var s = Scalar.Text(tables["techs"][t]["id"]);
            if ((uint)t < (uint)nt) { techIds[t] = s; techDone[t] = true; }
            return s;
        }
        void Alert(JObject a)
        {
            var row = new JObject { ["week"]=Week }; row.Merge(a);
            ((JArray)state["alerts"]).Add(row);
        }
        void Learn(int n, int t, string how)
        {
            known[n*nt+t] = 1;
            var first = w.Column<short>(r["first"]);
            if (how == "research" && first[t] < 0)
            {
                first[t] = (short)n; w.Column<int>(r["firstWeek"])[t] = Week;
            }
            Alert(new JObject { ["kind"]="tech", ["nation"]=Nation(n), ["tech"]=Tech(t), ["how"]=how });
        }
        void Reason(int n, int t, string act, double? amount = null, JArray because = null)
        {
            var row = new JObject { ["week"]=Week, ["kind"]="research", ["actor"]=new JObject { ["type"]="nation",
                ["id"]=Nation(n) }, ["act"]=act, ["target"]=new JObject { ["type"]="tech", ["id"]=Tech(t) } };
            if (amount.HasValue) row["amount"]=amount.Value;
            if (because != null) row["because"]=because;
            reasons.Add(row);
        }
        static int Era(JToken row) => Scalar.Text(row["tier"]) switch {
            "I" or "II" or "III" => 2, "IV" or "V" => 3, "VI" => 4, _ => 0 };
        void EnsureEras()
        {
            if (eraOf != null) return;
            var techs = tables["techs"];
            var eras = new int[nt];
            for (int u = 0; u < nt; u++) eras[u] = Era(techs[u]);
            var branches = new sbyte[nt];
            for (int u = 0; u < nt; u++) branches[u] = -1;
            branchOf = branches;
            eraOf = eras;
        }
        int BranchOf(int i)
        {
            int b = branchOf[i];
            if (b >= 0) return b;
            b = Scalar.Text(tables["techs"][i]["branch"]) switch { "T"=>1, "S"=>2, _=>0 };
            branchOf[i] = (sbyte)b;
            return b;
        }
        double Ahead(int n, int t)
        {
            EnsureEras();
            var eras = eraOf;
            int e = eras[t], sum = 0, row = n*nt;
            for (int u=0; u<nt; u++)
            {
                int era = eras[u];
                if (era > 0 && era < e && BranchOf(u)==BranchOf(t) && known[row+u]!=1) sum += e-era;
            }
            double size = Value("schools","size",n);
            return .25*sum*(1+(advanced[n]>=2 && size>0 ? -.05*Math.Max(1,Math.Min(5,size)) : 0));
        }
        void Spend(int credit)
        {
            var idle=w.Column<byte>(r["idle"]);
            var added=D("added");var pool=D("pool");var progress=D("prog");var cost=D("cost");
            ResearchPoints.Spend(tables["techs"],4,credit,known,w.Column<byte>(r["auto"]),queue,
                cost,progress,pool,D("rate"),added,D("paid"),(n,op,t,value)=>
            {
                if(op==ResearchPoints.Edit.Added){added[n]=value;pool[n]=0;return;}
                if(op==ResearchPoints.Edit.Idle || op==ResearchPoints.Edit.Pool)
                {
                    pool[n]=value;
                    if(op==ResearchPoints.Edit.Idle && idle[n]==0)
                    {
                        idle[n]=1;
                        Alert(new JObject { ["kind"]="research-idle", ["nation"]=Nation(n) });
                    }
                    return;
                }
                int i=n*nt+t;
                if(op==ResearchPoints.Edit.Pick)
                {
                    queue[n*4]=(short)t;
                    Reason(n,t,"pick",cost[i]);
                    return;
                }
                idle[n]=0;
                if(op==ResearchPoints.Edit.Progress){progress[i]=value;return;}
                if(op==ResearchPoints.Edit.Learn)
                {
                    Learn(n,t,"research");
                    var names = new[] { "experience", "spread", "ahead of time" };
                    var values = new[] { .35*D("exp")[i], D("spread")[i], Ahead(n,t) };
                    // Stable descending order, identical to OrderByDescending with the default comparer.
                    for (int k=1; k<3; k++)
                    {
                        string nk=names[k]; double vk=values[k]; int j=k-1;
                        while (j>=0 && values[j].CompareTo(vk)<0) { names[j+1]=names[j]; values[j+1]=values[j]; j--; }
                        names[j+1]=nk; values[j+1]=vk;
                    }
                    var because = new JArray();
                    for (int k=0; k<3; k++) because.Add(new JObject { ["factor"]=names[k],["value"]=values[k] });
                    Reason(n,t,"learn",cost[i],because);
                }
                else Reason(n,t,"drop",null,new JArray(new JObject {
                    ["factor"]=op==ResearchPoints.Edit.DropKnown?"known":"needs",["value"]=1 }));
            });
        }

        void SettleLicences()
        {
            var orders = (JArray)r["orders"]; var licences = (JArray)r["licences"];
            if (orders.Count > 0)
            {
                r["orders"]=new JArray();
                var packet = new JObject { ["week"]=Week, ["orders"]=orders, ["tech"]=Encode(known),
                    ["base"]=new JArray(tables.Rows("techs").Select(row=>Era(row) switch { 2=>10000, 3=>12500, 4=>15000, _=>0 })) };
                foreach (string key in new[]{"treasury","par","patents","sells"})
                {
                    var reader = new Reader(this, key=="sells"?"research":"nations", key);
                    var values = new JArray();
                    for (int n=0; n<nn; n++) values.Add(reader.At(n,1));
                    packet[key=="treasury"?"cash":key]=values;
                }
                foreach (var decision in Licences.Orders(packet,tables)["decisions"])
                {
                    var order = orders[Scalar.Integer(decision["i"])];
                    int n=Scalar.Integer(order["nation"]), m=Scalar.Integer(order["seller"]), t=Scalar.Integer(order["tech"]);
                    string mode = Scalar.Text(order["mode"]);
                    if (decision["error"] != null)
                    {
                        Alert(new JObject { ["kind"]="command-rejected", ["command"]="buyLicence", ["nation"]=Nation(n),
                            ["code"]=Scalar.Text(decision["error"]) });
                        continue;
                    }
                    double amount=Scalar.Real(decision["amount"]);
                    if (mode=="sum")
                    {
                        NativeTrade.PayAcross(w,reasons,scratch,4,n,4,m,amount);
                        if (state["fiscal"] is JObject fiscal && amount>0)
                        {
                            int line=n*18+16;
                            w.Column<double>(state["flows"]["spendWeek"])[line]+=amount;
                            w.Column<double>(fiscal["spendTotal"])[line]+=amount;
                            w.Column<double>(fiscal["spendMonth"])[n]+=amount;
                        }
                    }
                    D("sunk")[n]+=D("prog")[n*nt+t]; D("prog")[n*nt+t]=0;
                    Learn(n,t,"licence");
                    licences.Add(new JObject { ["tech"]=t, ["buyer"]=n, ["seller"]=m, ["mode"]=mode, ["week"]=Week,
                        ["until"]=Scalar.Integer(decision["until"]) });
                    Reason(n,t,"licence",amount,new JArray(new JObject { ["factor"]="seller",
                        ["value"]=m },new JObject { ["factor"]="mode", ["value"]=mode }));
                }
            }
            Array.Clear(D("royaltyMonth"),0,nn);
            if (!tables.Has("methods") || !licences.Any(l=>Scalar.Text(l["mode"])=="royalty" && Scalar.Integer(l["until"])>Week)) return;
            var buildings = new JArray();
            int b = -1;
            needsCache ??= new Dictionary<int,int[]>();
            foreach (var bd in state["buildings"])
            {
                b++;
                int index = Method(Scalar.Text(bd["method"]));
                if (index < 0) continue;
                if (!needsCache.TryGetValue(index, out var techIdx))
                {
                    if (tables["methods"][index]["needs"] is JArray needs)
                    {
                        var techs = tables["techs"];
                        var list = new List<int>(needs.Count);
                        foreach (var id in needs) { int ti = techs.IndexOf(Scalar.Text(id)); if (ti >= 0) list.Add(ti); }
                        techIdx = list.ToArray();
                    }
                    else techIdx = null;
                    needsCache[index] = techIdx;
                }
                if (techIdx == null) continue;
                if (techIdx.Length > 0)
                {
                    var ids = new JArray();
                    for (int k=0; k<techIdx.Length; k++) ids.Add(techIdx[k]);
                    buildings.Add(new JArray(b,owners[BuildingMetrics.StateOf(bd)],WeeklyAccount.Read(bd["acct"],WeeklyAccount.Field.Revenue),bd["cash"],ids));
                }
            }
            var royalties = Licences.Royalties(new JObject { ["weeks"]=date.Month%3==2 ? 5 : 4,
                ["week"]=Week, ["licences"]=licences, ["buildings"]=buildings });
            foreach (var p in royalties["payments"])
            {
                NativeTrade.PayAcross(w,reasons,scratch,1,Scalar.Integer(p[0]),4,Scalar.Integer(p[2]),Scalar.Real(p[3]));
                D("royaltyMonth")[Scalar.Integer(p[1])]+=Scalar.Real(p[3]);
            }
        }
        void Month()
        {
            var old = (byte[])known.Clone();
            int credit = Scalar.Integer(ResearchPoints.Begin(new JObject { ["week"]=Week, ["statWeek"]=r["statWeek"],
                ["weekOfMonth"]=date.WeekOfMonth })["credit"]);
            ResetPoints();
            SettleLicences();
            ExperienceAndSources();
            ReviewCosts(credit);
            if (!tables.Has("methods")) return;
            List<string> learned = null;
            for (int n=0; n<nn; n++)
            {
                learned?.Clear();
                int row = n*nt;
                for (int t=0; t<nt; t++)
                    if (old[row+t]==0 && known[row+t]==1) (learned ??= new List<string>()).Add(Tech(t));
                if (learned != null && learned.Count>0) Upgrade(n,learned.ToArray());
            }
        }
    }
}
```