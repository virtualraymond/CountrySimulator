# NativeResearch.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeResearch.cs`
- JavaScript reference: `core/stages/research.js`
- Model: claude-opus-5-5 (high effort); 9759 tokens in, 16520 out, about $0.37
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked from largest to smallest expected gain. All estimates are unmeasured.

1. **Hot-path restructuring + caching (`Method` memoised per id).**
   - `Method(id)` used to do `tables.Find`, `IndexOf` and allocate a `string.Split` array on every call.
   - It is called per building in `Sources`, in `ExperienceAndSources`, and in the royalty pass of `SettleLicences`.
   - It now does one dictionary lookup per distinct method id.
   - Expected: about 3–10× faster on those building loops (unmeasured).
2. **Hot-path restructuring (`Value` column resolution hoisted out of per-nation loops).**
   - `Value` re-resolved `state[section][key]` and called `w.Column(marker)` for every nation.
   - This happened for `patents` and `size` in `Sources`, for `patents`, `law` and `size` in `ReviewCosts`, and for the four packet columns in `SettleLicences`.
   - The column is now resolved once per loop, and the per-index read is unchanged.
   - Expected: about 2–20× faster on those loops, depending on what `w.Column` costs (unmeasured).
3. **Algorithmic / data layout (`Ahead` uses precomputed `era[]` and `branch[]`).**
   - Each learn event used to run up to 2×nt `JToken` lookups plus string switches.
   - Tech era and branch are now decoded once per run into int arrays.
   - The inner loop is now plain integer compares.
   - Expected: about 10–30× faster per `Ahead` call (unmeasured).
4. **Allocations / LINQ (`Month` learned-tech scan).**
   - `Enumerable.Range.Where.Select.ToArray` built an enumerator chain for every nation.
   - It is replaced by an index loop with one reused `List<string>`, and an array is allocated only when something was learned.
   - Expected: about 3–5× faster on that scan (unmeasured).
5. **Hot-path restructuring (`ReviewCosts` trade triple loop).**
   - Index arithmetic is hoisted out of the inner loop, and the sum is accumulated in a local.
   - Additions happen in exactly the same order.
   - Expected: about 1.5–2× faster (unmeasured).
6. **Caching (royalty needs).**
   - The tech-id list for each method's `needs` is now resolved once per method instead of once per building.
   - Only a fresh `JArray` is built per building, as before.
   - Expected: about 2–4× faster on the royalty building pass (unmeasured).
7. **Algorithmic (bloc lookup in the constructor).**
   - `FirstOrDefault` re-scanned all blocs for every nation.
   - It is replaced by an incremental first-match cache.
   - The cache evaluates exactly the same set of blocs, in the same order, as the original scans.
   - Expected: O(nn·blocs) becomes O(nn+blocs) (unmeasured, small).
8. **Caching (building-table checks in `Sources`).**
   - `tables.Find("buildings", type)` is now evaluated once per type, not once per building.
   - Expected: small (unmeasured).
9. **Allocations (fewer repeated lookups and LINQ in `Spend`, `Learn` and `SettleLicences`).**
   - Repeated `D(...)` and `w.Column(...)` lookups are hoisted out of the per-event code.
   - The anonymous-type array plus `OrderByDescending` is replaced by a stable 3-element insertion sort with the same comparer and the same tie order.
   - The `new[]{...}` key arrays are removed.
   - Expected: about 1.2–2× faster on those paths (unmeasured).

## Risks

- **Changes 1, 3, 6 and 8 assume the tables do not change during a run.** `GameTables` content is assumed immutable while a `NativeResearch` instance exists. The instance is created fresh for each call, and nothing in this file changes the tables.
- **Changes 2 and 9 assume stable column arrays.** They require `w.Column(...)` to return a stable array for a given marker, at least while no other code writes to that column. The original code already depends on this, because it writes into `D("prog")`, `D("spread")` and similar arrays and expects the writes to persist. Hoisting happens only around regions that do not write those columns.
- **Otherwise none.** No public signature, serialized field or output order changes.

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
        Dictionary<string, int> _nrMethodCache;
        int[] _nrEra, _nrBranch;
        int[][] _nrNeedIds;
        sbyte _nrUniTable = -1, _nrLabTable = -1;
        short[] _nrFirst;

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
                // Incremental first-match cache: evaluates exactly the blocs the original FirstOrDefault scans would.
                var firstByLeader = new Dictionary<int, JToken>();
                int scanned = 0, blocCount = blocs.Count;
                for (int n = 0; n < nn; n++)
                {
                    int leader = NativeWorld.IntegerAt(leaders, n);
                    if (leader < 0) continue;
                    if (!firstByLeader.TryGetValue(leader, out var bloc))
                    {
                        bloc = null;
                        while (scanned < blocCount)
                        {
                            var b = blocs[scanned++];
                            int l = Scalar.Integer(b["leader"]);
                            if (!firstByLeader.ContainsKey(l)) firstByLeader[l] = b;
                            if (l == leader) { bloc = b; break; }
                        }
                    }
                    principles[n] = (JObject)bloc?["principles"];
                    advanced[n] = Scalar.OptionalInteger(principles[n]?["advanced_research"]) ?? 0;
                }
            }
        }

        double[] D(string key) => w.Column<double>(r[key]);
        double Value(string section, string key, int i, double other = 0)
        {
            if (!(state[section] is JObject obj)) return other;
            if (obj[key] is JObject marker) return NativeWorld.NumberAt(w.Column(marker), i);
            return obj[key] is JArray list && i<list.Count ? Scalar.OptionalReal(list[i]) ?? other : other;
        }
        /// Resolves the column behind Value(section,key,...) once; reads are identical to Value.
        Func<int, double, double> Reader(string section, string key)
        {
            if (!(state[section] is JObject obj)) return (i, other) => other;
            if (obj[key] is JObject marker)
            {
                var col = w.Column(marker);
                return (i, other) => NativeWorld.NumberAt(col, i);
            }
            if (obj[key] is JArray list)
                return (i, other) => i < list.Count ? Scalar.OptionalReal(list[i]) ?? other : other;
            return (i, other) => other;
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
            var cache = _nrMethodCache ??= new Dictionary<string, int>();
            if (cache.TryGetValue(id, out int found)) return found;
            int result;
            if (!tables.Has("methods")) result = -1;
            else
            {
                var alias = tables.Find("methodsteps", id);
                result = tables["methods"].IndexOf(Scalar.Text(alias?["group"]) == "alias" ? Scalar.Text(alias["parts"][0]) : id.Split('+')[0]);
            }
            cache[id] = result;
            return result;
        }
        bool BuildingKnown(ref sbyte cache, string type)
        {
            if (cache < 0) cache = (sbyte)(tables.Find("buildings", type) == null ? 0 : 1);
            return cache == 1;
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
            var patents=Reader("nations","patents");var size=Reader("schools","size");
            for(int n=0;n<nn;n++)
            {
                int tech=queue[n*4],i=n*nt+tech;
                countries[n].Set(funds[n],extras[n],patents(n,1),advanced[n]==3?5:0,
                    size(n,0),tech,pool[n],tech>=0?costs[i]:0,tech>=0?progress[i]:0);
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
                if(!uni && type!="research_laboratory")continue;
                if(uni ? !BuildingKnown(ref _nrUniTable,type) : !BuildingKnown(ref _nrLabTable,type))continue;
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
            foreach(var bd in state["buildings"])
            {
                int type=buildingTable.IndexOf(BuildingMetrics.KindOf(bd));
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
                    int tri = n*(n-1)/2, rowN = n*nn;
                    for (int m=0; m<n; m++)
                    {
                        int a = (rowN+m)*ng, b = (m*nn+n)*ng;
                        double acc = trade[tri+m];
                        for (int g=0; g<ng; g++) acc += year[a+g] + year[b+g];
                        trade[tri+m] = acc;
                    }
                }
            }
            var policy=new ResearchCosts.Policy[nn];
            var src=D("src");
            var patents=Reader("nations","patents");var law=Reader("politics","law");var size=Reader("schools","size");
            for(int n=0;n<nn;n++)policy[n]=new ResearchCosts.Policy(
                Convert.ToInt32(patents(n,1)),Convert.ToInt32(law(n*21+10,-1)),
                size(n,0),advanced[n]>0?.05:0,advanced[n]>=2?-.05:0,src[n*5+4]);
            byte[] codes=null;
            if(state["diplo"] is JObject d && d["pact"] is JObject pact)
            {
                var source=w.Column(pact);
                codes=new byte[source.Length];
                for(int i=0;i<codes.Length;i++)codes[i]=unchecked((byte)NativeWorld.IntegerAt(source,i));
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

        string Nation(int n) => Scalar.Text(tables["nations"][n]["id"]);
        string Tech(int t) => Scalar.Text(tables["techs"][t]["id"]);
        void Alert(JObject a)
        {
            var row = new JObject { ["week"]=Week }; row.Merge(a);
            ((JArray)state["alerts"]).Add(row);
        }
        void Learn(int n, int t, string how)
        {
            known[n*nt+t] = 1;
            var first = _nrFirst ??= w.Column<short>(r["first"]);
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
        void EnsureTechMeta()
        {
            if (_nrEra != null) return;
            var techs = tables["techs"];
            var era = new int[nt]; var branch = new int[nt];
            for (int u = 0; u < nt; u++)
            {
                var row = techs[u];
                era[u] = Era(row);
                branch[u] = Scalar.Text(row["branch"]) switch { "T"=>1, "S"=>2, _=>0 };
            }
            _nrBranch = branch; _nrEra = era;
        }
        double Ahead(int n, int t)
        {
            EnsureTechMeta();
            var eras = _nrEra; var branches = _nrBranch;
            int e = eras[t], bt = branches[t], sum = 0, row = n*nt;
            for (int u=0; u<nt; u++)
            {
                int era = eras[u];
                if (era > 0 && era < e && branches[u]==bt && known[row+u]!=1) sum += e-era;
            }
            double size = Value("schools","size",n);
            return .25*sum*(1+(advanced[n]>=2 && size>0 ? -.05*Math.Max(1,Math.Min(5,size)) : 0));
        }
        void Spend(int credit)
        {
            var idle=w.Column<byte>(r["idle"]);
            var added=D("added");var pool=D("pool");var progress=D("prog");var cost=D("cost");
            double[] exp=null, spread=null;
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
                    exp ??= D("exp"); spread ??= D("spread");
                    string f0="experience", f1="spread", f2="ahead of time";
                    double v0=.35*exp[i], v1=spread[i], v2=Ahead(n,t);
                    // Stable descending sort (same comparer semantics as OrderByDescending on double).
                    if (v1.CompareTo(v0) > 0) { (f0,f1)=(f1,f0); (v0,v1)=(v1,v0); }
                    if (v2.CompareTo(v1) > 0)
                    {
                        (f1,f2)=(f2,f1); (v1,v2)=(v2,v1);
                        if (v1.CompareTo(v0) > 0) { (f0,f1)=(f1,f0); (v0,v1)=(v1,v0); }
                    }
                    Reason(n,t,"learn",cost[i],new JArray(
                        new JObject { ["factor"]=f0,["value"]=v0 },
                        new JObject { ["factor"]=f1,["value"]=v1 },
                        new JObject { ["factor"]=f2,["value"]=v2 }));
                }
                else Reason(n,t,"drop",null,new JArray(new JObject {
                    ["factor"]=op==ResearchPoints.Edit.DropKnown?"known":"needs",["value"]=1 }));
            });
        }

        int[] NeedIds(int methodIndex)
        {
            var cache = _nrNeedIds ??= new int[tables["methods"].Count][];
            var ids = cache[methodIndex];
            if (ids != null) return ids;
            if (tables["methods"][methodIndex]["needs"] is JArray needs)
            {
                var techTable = tables["techs"];
                var list = new List<int>(needs.Count);
                foreach (var id in needs)
                {
                    int t = techTable.IndexOf(Scalar.Text(id));
                    if (t >= 0) list.Add(t);
                }
                ids = list.ToArray();
            }
            else ids = Array.Empty<int>();
            cache[methodIndex] = ids;
            return ids;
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
                    var read = Reader(key=="sells"?"research":"nations", key);
                    var column = new JArray();
                    for (int n = 0; n < nn; n++) column.Add(read(n, 1));
                    packet[key=="treasury"?"cash":key]=column;
                }
                double[] sunk=null, prog=null;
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
                    sunk ??= D("sunk"); prog ??= D("prog");
                    int pi = n*nt+t;
                    sunk[n]+=prog[pi]; prog[pi]=0;
                    Learn(n,t,"licence");
                    licences.Add(new JObject { ["tech"]=t, ["buyer"]=n, ["seller"]=m, ["mode"]=mode, ["week"]=Week,
                        ["until"]=Scalar.Integer(decision["until"]) });
                    Reason(n,t,"licence",amount,new JArray(new JObject { ["factor"]="seller",
                        ["value"]=m },new JObject { ["factor"]="mode", ["value"]=mode }));
                }
            }
            var royaltyMonth = D("royaltyMonth");
            Array.Clear(royaltyMonth,0,nn);
            if (!tables.Has("methods")) return;
            bool anyRoyalty = false;
            foreach (var l in licences)
                if (Scalar.Text(l["mode"])=="royalty" && Scalar.Integer(l["until"])>Week) { anyRoyalty = true; break; }
            if (!anyRoyalty) return;
            var buildings = new JArray();
            int b = -1;
            foreach (var bd in state["buildings"])
            {
                b++;
                int index = Method(Scalar.Text(bd["method"]));
                if (index < 0) continue;
                var need = NeedIds(index);
                if (need.Length == 0) continue;
                var ids = new JArray();
                for (int k = 0; k < need.Length; k++) ids.Add(need[k]);
                buildings.Add(new JArray(b,owners[BuildingMetrics.StateOf(bd)],WeeklyAccount.Read(bd["acct"],WeeklyAccount.Field.Revenue),bd["cash"],ids));
            }
            var royalties = Licences.Royalties(new JObject { ["weeks"]=date.Month%3==2 ? 5 : 4,
                ["week"]=Week, ["licences"]=licences, ["buildings"]=buildings });
            foreach (var p in royalties["payments"])
            {
                NativeTrade.PayAcross(w,reasons,scratch,1,Scalar.Integer(p[0]),4,Scalar.Integer(p[2]),Scalar.Real(p[3]));
                royaltyMonth[Scalar.Integer(p[1])]+=Scalar.Real(p[3]);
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
            var learned = new List<string>();
            for (int n=0; n<nn; n++)
            {
                learned.Clear();
                int row = n*nt;
                for (int t=0; t<nt; t++)
                    if (old[row+t]==0 && known[row+t]==1) learned.Add(Tech(t));
                if (learned.Count>0) Upgrade(n,learned.ToArray());
            }
        }
    }
}
```