# NativePostingSales.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePostingSales.cs`
- JavaScript reference: `core/production.js`
- Model: claude-opus-5-5 (high effort); 33502 tokens in, 17973 out, about $0.49
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Bloc: resolve once per posting call.** Area: algorithmic / caching. `PostSells` and `PostServiceSells` work on a single state `s`, so the nation, the bloc leader and its principles object are the same for every seller. Before, each building walked `State["diplo"]`, read the union column and ran a LINQ scan over the blocs. Now this happens lazily, once per call, in a stack struct (`BlocCache`). Each `Effect(key)` (port / infra / agri / company) is computed at most once per call, instead of walking principles × `politicsConstants` for every building. Estimated 3–10× on `Bloc` and about 1.5–3× on `PostSells` when blocs exist (unmeasured).
2. **Dig: settle the pass-through case once per call.** Area: caching / short-circuit. `i = s*G+g` is fixed for the call. The "no reserves" outcomes (no reserve column and `NoReserves` set, or initial reserve ≤ 0) are now decided at the first building, and later buildings return `planned` at once. For mining cells, `initial`, the `states` token and the `reserve` / `reserveNote` arrays are kept instead of re-resolving `State["states"]` and `Column<>` for each building. Estimated 2–5× on `Dig` for most goods (unmeasured).
3. **No LINQ or enumerator allocations on the hot path.** Area: allocations.
   - `blocs.FirstOrDefault(lambda)` (a capturing closure plus an enumerator), `shares.Any(...)` and `principles.Properties()` are now index or linked-list loops.
   - The order of evaluation and short-circuiting is unchanged.
   - Estimated 1.1–1.3× on `Bloc` calls that are not cached (unmeasured).
4. **Building kind computed once per seller.** Area: hot-path restructuring. `KindOf(bd)` is captured inside the existing null-conditional index (`ClassByType?[kind = KindOf(bd)]`), so it runs exactly when it did before. `Bloc` and `Dig` then reuse it and fall back to `KindOf` only when it was not computed. Estimated 1.05× (unmeasured).
5. **Per-call invariants hoisted lazily.** Area: hoisting.
   - The yield multiplier (`Fertility[s]`, or `T["states"][s]` farmYield/fertility) and `Real(State["week"])` for ramps are computed on first need, then reused.
   - The arithmetic is identical: same operands, same order, same double conversion.
   - Estimated 1.05× (unmeasured).
6. **One-time reserve build trimmed.** Area: allocations. `T["goods"]` and `T["states"]` are hoisted out of the loop, and the `new JArray()` created for states without deposits is removed. The work order is unchanged (`IndexOf` still runs before the reserve test). The gain is negligible, since this runs once per world.

## Risks

- **Changes 1, 2 and 5 assume these values do not change during one `PostSells` / `PostServiceSells` call:**
  - `State["diplo"]`
  - `Data["politicsConstants"]`
  - the `reserve0` column
  - `Fertility`, the state row
  - `State["week"]`

  Nothing in this file mutates them inside the loop. If some callee (e.g. `Inputs.PostingFactor`) did, the results could differ.
- **Change 2 holds the `reserve` and `reserveNote` arrays returned by `Column<>` for the duration of one call.** It assumes `Column<>` returns the live backing array, which the original code already relies on when it writes `remaining[i]`.
- **Change 4 assumes `BuildingMetrics.KindOf` is a pure read.** It is never called in a situation where the original would not have called it.

## Optimised file

```csharp
using System;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePosting
    {
        // Per-posting-call cache of the bloc lookup (s is fixed for one call, so leader/principles are too).
        struct BlocCache
        {
            public byte Mode;           // 0 unresolved, 1 neutral (always 1), 2 principles present
            public JObject Principles;
            public byte Have;           // bit k set = effect slot k computed
            public double Port, Infra, Agri, Company;
        }

        // Per-posting-call cache of the reserve lookup (i = s*G+g is fixed for one call).
        struct DigCache
        {
            public byte Mode;           // 0 unresolved, 1 pass-through (return planned), 2 active cell
            public double Initial;
            public JToken States;
            public double[] Remaining;
            public byte[] Note;
        }

        static double Bloc(Week p,JObject bd,int s)
        {
            var c = default(BlocCache);
            return Bloc(p,bd,s,null,ref c);
        }

        static bool ResolveBloc(Week p,int s,out JObject principles)
        {
            principles = null;
            var dip = p.W.State["diplo"] as JObject;
            if (!(dip?["blocs"] is JArray blocs) || blocs.Count == 0 || p.Nations[s] < 0) return false;
            int leader = p.W.Column<sbyte>(dip["union"])[p.Nations[s]];
            if (leader < 0) return false;
            JToken found = null;
            for (int k = 0, n = blocs.Count; k < n; ++k)
            {
                var x = blocs[k];
                if (Scalar.Integer(x["leader"]) == leader) { found = x; break; }
            }
            principles = found?["principles"] as JObject;
            return principles != null;
        }

        static double ComputeEffect(Week p,JObject principles,string key)
        {
            var rules = p.W.Data["politicsConstants"]["PRINCIPLES"];
            double effect = 0;
            for (var t = principles.First; t != null; t = t.Next)
            {
                var item = (JProperty)t;
                int level = Math.Min(Scalar.Integer(item.Value),Scalar.Integer(rules["TOP"]));
                if (level > 0 && rules["GROUPS"][item.Name]?["levels"] is JArray levels)
                    effect += Scalar.OptionalReal(levels[level-1][key]) ?? 0;
            }
            return 1 + effect;
        }

        static double BlocEffect(Week p,ref BlocCache c,int slot,string key)
        {
            int bit = 1 << slot;
            if ((c.Have & bit) != 0)
            {
                switch (slot)
                {
                    case 0: return c.Port;
                    case 1: return c.Infra;
                    case 2: return c.Agri;
                    default: return c.Company;
                }
            }
            double v = ComputeEffect(p,c.Principles,key);
            switch (slot)
            {
                case 0: c.Port = v; break;
                case 1: c.Infra = v; break;
                case 2: c.Agri = v; break;
                default: c.Company = v; break;
            }
            c.Have |= (byte)bit;
            return v;
        }

        static double Bloc(Week p,JObject bd,int s,string kind,ref BlocCache c)
        {
            if (c.Mode == 0) c.Mode = ResolveBloc(p,s,out c.Principles) ? (byte)2 : (byte)1;
            if (c.Mode == 1) return 1;
            string type = kind ?? BuildingMetrics.KindOf(bd);
            if (type == "port") return BlocEffect(p,ref c,0,"port");
            if (type == "wagonyard" || type == "railway") return BlocEffect(p,ref c,1,"infra");
            var row = p.T.Find("buildings",type);
            string group = Scalar.Text(row?["group"]) ?? "";
            if (group.StartsWith("Land",StringComparison.Ordinal) && type != "timbercamp" && type != "fishery" && type != "rubberp")
                return BlocEffect(p,ref c,2,"agri");
            if (!group.StartsWith("Works",StringComparison.Ordinal) || Scalar.OptionalFlag(bd["closed"]) == true || Scalar.OptionalFlag(row?["public"]) == true)
                return 1;
            bool priv;
            if (bd["shares"] is JArray shares && shares.Count > 1)
            {
                priv = false;
                for (int k = 0, n = shares.Count; k < n; ++k)
                {
                    var x = shares[k];
                    if (Scalar.Integer(x["type"]) != NativeMoney.Treasury && Scalar.OptionalInteger(x["heldBy"]) == null && Scalar.Real(x["lv"]) > 0)
                    { priv = true; break; }
                }
            }
            else priv = Scalar.OptionalInteger(bd["ownerType"]) != NativeMoney.Treasury;
            return priv ? BlocEffect(p,ref c,3,"company") : 1;
        }

        static double Dig(Week p,JObject bd,int s,int g,double planned)
        {
            var c = default(DigCache);
            return Dig(p,bd,s,g,planned,null,ref c);
        }

        static double Dig(Week p,JObject bd,int s,int g,double planned,string kind,ref DigCache c)
        {
            if (c.Mode == 1) return planned;
            int i = s*p.G+g;
            if (c.Mode == 0)
            {
                var states = p.W.State["states"];
                if (!(states["reserve0"] is JObject))
                {
                    if (p.NoReserves) { c.Mode = 1; return planned; }
                    var full = new double[p.Nations.Length * p.G];
                    bool found = false;
                    var goodsTable = p.T["goods"];
                    var statesTable = p.T["states"];
                    for (int t = 0; t < p.Nations.Length; ++t)
                    {
                        if (!(statesTable[t]["deposits"] is JArray deps)) continue;
                        for (int q = 0, n = deps.Count; q < n; ++q)
                        {
                            var d = deps[q];
                            int k = goodsTable.IndexOf(Scalar.Text(d["good"]));
                            if (!(Scalar.OptionalReal(d["reserve"]) > 0)) continue;
                            found = true;
                            if (k >= 0) full[t * p.G + k] += Scalar.Real(d["reserve"]);
                        }
                    }
                    if (!found) { p.NoReserves = true; c.Mode = 1; return planned; }
                    states["reserve0"] = p.W.AddColumn(full);
                    states["reserve"] = p.W.AddColumn((double[])full.Clone());
                    states["reserveNote"] = p.W.AddColumn(new byte[full.Length]);
                }
                double init = p.W.Column<double>(states["reserve0"])[i];
                if (!(init > 0)) { c.Mode = 1; return planned; }
                c.Initial = init;
                c.States = states;
                c.Mode = 2;
            }
            double initial = c.Initial;
            var row = p.T.Find("buildings",kind ?? BuildingMetrics.KindOf(bd));
            if (row == null || ((Scalar.Text(row["limit"]) ?? "").IndexOf("reserve",StringComparison.OrdinalIgnoreCase) < 0 &&
                (p.T.Has("methods") || row["output"]?.Type != JTokenType.String))) return planned;
            var remaining = c.Remaining;
            if (remaining == null) { remaining = p.W.Column<double>(c.States["reserve"]); c.Remaining = remaining; }
            double available = remaining[i];
            if (!(available > 0)) return 0;
            if (!(planned > 0)) return planned;
            double factor = Math.Min(1,2*available/initial);
            double made = Math.Min(planned*factor,available);
            if (available-made < .01*initial) made = available;
            var note = c.Note;
            if (note == null) { note = p.W.Column<byte>(c.States["reserveNote"]); c.Note = note; }
            string good = Scalar.Text(p.T["goods"][g]["id"]);
            void Report(string act,double amount) => new ReportEvent {
                Kind="produce",Actor=((JValue)bd["id"]).Value,Act=act,Target="good",Item=good,
                Amount=amount,A=amount/initial,Block="reserve_share"
            }.Emit(p.Reasons,Scalar.Integer(p.W.State["week"]));
            if (factor < 1 && (note[i] & 1) == 0) { note[i] |= 1; Report("depleting",available); }
            remaining[i] = Math.Max(0,available-made);
            if (remaining[i] == 0 && (note[i] & 2) == 0)
            {
                note[i] |= 2;
                Report("exhausted",0);
                p.Alert(new JObject { ["kind"]="mine-exhausted", ["state"]=p.T["states"][s]["id"], ["good"]=good });
            }
            return made;
        }

        public static void PostSells(NativeWorld w,JArray reasons,JObject scratch,OrderBook book)
        {
            PostSells(Active(w,reasons,scratch),book);
        }

        internal static void PostSells(Week p,OrderBook book)
        {
            var w = p.W;
            int s = book.State, g = book.Item, i = s*p.G+g;
            var sellers = p.Plan.GoodSellers[i];
            if (sellers == null) return;
            string id = p.GoodIds[g];
            var blocCache = default(BlocCache);
            var digCache = default(DigCache);
            bool haveYield = false; double yieldMult = 0;
            bool haveWeek = false; double week = 0;
            foreach (int b in sellers)
            {
                var bd = p.Building(b);
                bool plot = BuildingMetrics.Plot(bd);
                string kind = null;
                int cls = s*4 + (Scalar.OptionalInteger(p.ClassByType?[kind = BuildingMetrics.KindOf(bd)]) ?? 3);
                double made;
                if (plot)
                    made = g == p.Grain ? Math.Max(0,p.Plots.Made(s,bd)) :
                        p.Plots.Cottage(s,p.Plan.Plots[s]).made;
                else
                {
                    var recipe = p.Plan.Methods[b];
                    Recipe.Flow o = null;
                    foreach(var flow in recipe.Outputs)
                        if(!flow.IsService && flow.Index==g) { o=flow; break; }
                    double factor = p.Inputs.PostingFactor(b);
                    ref readonly var producer=ref p.GetProducer(b,bd);
                    made = o.PerCapacity * producer.Capacity * producer.Run * factor *
                        p.Output[i] * producer.Scale;
                    if (recipe.YieldApplies)
                    {
                        if (!haveYield)
                        {
                            if (p.Fertility != null) yieldMult = p.Fertility[s];
                            else
                            {
                                var state = p.T["states"][s];
                                yieldMult = Scalar.OptionalReal(state["farmYield"]) ?? Scalar.OptionalReal(state["fertility"]) ?? 1;
                            }
                            haveYield = true;
                        }
                        made *= yieldMult;
                    }
                    if (p.HasPolitics) made *= p.PoliticalOutput[cls];
                    made *= Bloc(p,bd,s,kind,ref blocCache);
                    if (bd["ramp"] is JObject ramp)
                    {
                        if (!haveWeek) { week = Scalar.Real(w.State["week"]); haveWeek = true; }
                        made *= .5 + .5 * Math.Min(1,Math.Max(0,(week - Scalar.Real(ramp["w0"])) / Math.Max(1,Scalar.Real(ramp["len"]))));
                    }
                    made = Dig(p,bd,s,g,made,kind,ref digCache);
                    if (made > 0) WeeklyAccount.Add(bd["acct"],WeeklyAccount.Field.MadeVal,made*p.Price(s,o));
                    else made = 0;
                }
                if (made > 0)
                {
                    p.Inputs.Stocks.AddHeld(bd,g,made);
                    p.Made[i] += made;
                    WeeklyAccount.Add(bd["acct"],plot && g != p.Grain ? WeeklyAccount.Field.MadeF : WeeklyAccount.Field.Made,made);
                }
                var average = Object(bd,"outAvg");
                double output = NativeWorld.Shelf.Read(average,id) ?? made;
                NativeWorld.Shelf.Write(average,id,output + (made-output)/13);
                double qty = p.Inputs.Stocks.HeldOf(bd,g);
                if (plot && !(qty > 0)) continue;
                var sold = Object(bd,"soldAvg");
                var previous=NativeWorld.Shelf.Read(sold,id);
                double sales=previous??output;
                if (!previous.HasValue) NativeWorld.Shelf.Write(sold,id,sales);
                if (!plot && p.HasPolitics) qty *= p.Offers[cls];
                book.AddSell(Holder.Building,b,qty,-1,sales,plot ? 0 : Scalar.OptionalReal((bd["anchor"] as JObject)?[id]) ?? 0,
                    plot ? 0 : Scalar.OptionalReal((bd["trend"] as JObject)?[id]) ?? 0,output);
            }
        }

        public static void PostServiceSells(NativeWorld w,JArray reasons,JObject scratch,OrderBook book,int s,int k)
        {
            PostServiceSells(Active(w,reasons,scratch),book,s,k);
        }

        internal static void PostServiceSells(Week p,OrderBook book,int s,int k)
        {
            var sellers=p.Plan.ServiceSellers[s*p.K+k];
            if(sellers==null)return;
            var blocCache = default(BlocCache);
            foreach (int b in sellers)
            {
                var bd = p.Building(b);
                Recipe.Flow o = null;
                foreach(var flow in p.Plan.Methods[b].Outputs)
                    if(flow.IsService && flow.Index==k) { o=flow; break; }
                double factor = p.Inputs.PostingFactor(b);
                ref readonly var producer=ref p.GetProducer(b,bd);
                double use = producer.Sector ? p.Inputs.ConstructionUse(s) : 1;
                double q = o.PerCapacity * producer.Capacity * producer.Run * factor *
                    producer.Scale * use * Bloc(p,bd,s,null,ref blocCache);
                if (q > 0) WeeklyAccount.Add(bd["acct"],WeeklyAccount.Field.MadeVal,q * p.Price(s,o));
                book.AddSell(Holder.Building,b,q,-1,q);
            }
        }
    }
}
```