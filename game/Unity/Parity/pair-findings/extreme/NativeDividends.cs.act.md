# NativeDividends.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeDividends.cs`
- JavaScript reference: `core/finance/dividends.js`
- Model: claude-opus-5-5 (high effort); 14010 tokens in, 14797 out, about $0.35
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

Ranked from largest to smallest expected gain. All estimates are unmeasured.

1. **Cache each worker's contribution rate** (caching / data layout).
   - Before: `DividendWeights` did four `JToken` lookups plus `Scalar.Text` and a string switch on the profession id for every worker row, on every dividend.
   - After: `Recipients.Rate` fills a per-profession `double[]` lazily. Rows that are already cached cost one array read.
   - The first lookup for each profession still uses the original expression, so the first-time exception behaviour is unchanged.
   - Expected gain: about 3–10× on that loop, roughly 20–40% of `DividendWeights` time for buildings with worker shares.
2. **Remove duplicate state and nation reads in `Cover`** (hot-path restructuring).
   - Before: when `ownerNation` was absent, `OwnerOf` computed `StateOf(bd)` and the `states.nation` column lookup, then `Cover` computed both again.
   - After: they are computed once. The first-evaluation order is kept: owner type, then owner nation, then state, then home nation.
   - Expected gain: about 10–20% of `Cover` in that case.
3. **Classify the building group once, as a small enum, and read gentry shares from a table** (data layout / hot path).
   - Before: `OwnerWeights` ran the 14-way string switch `Group(type)` twice, and `GentryShare` ran two more string switches on the group name.
   - After: one type→enum switch, and gentry shares come from precomputed tables indexed by `[econ == 0][group]`.
   - The tables are built with the exact same expression (`g / (g + c)`, with `c *= .5`), so the doubles are bit-identical.
   - Expected gain: about 1.5–2× on the ownership-weights prologue.
4. **Hoist `Math.Min(Employment.Count(emp), professions.Count)` out of the loop condition** (hoisting).
   - It was evaluated on every iteration; it is now evaluated once.
   - Expected gain: small, about 5–10% of the worker-staff loop.
5. **Use indexed `for` loops instead of `foreach` over the `List` part and worker buffers in `PayDividend` and `DividendWeights`** (micro).
   - This avoids enumerator version checks.
   - Expected gain: about 1–3%.

The following were left out because they could change results if a column array were replaced in the middle of a settlement:
- caching the economy column;
- reusing `Recipients.Nations` inside `FoundingShare`;
- de-duplicating `NativePublicFinance.LineOf`.

## 2. Risks

- **Hoisting `Employment.Count`**: this assumes `Employment.Count` is a pure read of the `emp` array. That is how it is used everywhere else, but it is the only assumption made here.
- **All other changes** keep results identical: the same values, the same floating-point operations, the same first exception, and the same saved output.

## 3. Optimised file

```csharp
using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;
using static Ledger.Simulation.NativeMoney;

namespace Ledger.Simulation
{
    public static class NativeDividends
    {
        static int Nation(NativeWorld w, int s) => w.Column<int>(w.State["states"]["nation"])[s];
        static int Economy(NativeWorld w, int n) => w.State["nations"]["econ"] is JObject a
            ? NativeWorld.IntegerAt(w.Column(a), n) : 1;
        static int Nations(NativeWorld w) => Scalar.Integer(w.State["dims"]["nNations"]);
        static bool Free(JToken share) => share["heldBy"] == null || share["heldBy"].Type == JTokenType.Null;

        public static (int type, int id) OwnerOf(NativeWorld w, JObject bd) =>
            (Scalar.OptionalInteger(bd["ownerType"]) ?? Owners, Scalar.OptionalInteger(bd["ownerNation"]) ?? Nation(w, BuildingMetrics.StateOf(bd)));

        public static double Cover(NativeWorld w, JArray reasons, JObject scratch, int b, double amount, JObject share = null)
        {
            if (!(amount > 0)) return 0;
            var bd = (JObject)w.State["buildings"][b];
            var sub = bd["shares"] is JArray shares && shares.Count > 1 ? share : null;
            var mark = sub ?? bd;
            (int type, int id) own;
            int s, home;
            if (sub == null)
            {
                int ownerType = Scalar.OptionalInteger(bd["ownerType"]) ?? Owners;
                int? ownerNation = Scalar.OptionalInteger(bd["ownerNation"]);
                s = BuildingMetrics.StateOf(bd);
                home = Nation(w, s);
                own = (ownerType, ownerNation ?? home);
            }
            else
            {
                own = (Scalar.Integer(sub["type"]), Scalar.Integer(sub["id"]));
                s = BuildingMetrics.StateOf(bd);
                home = Nation(w, s);
            }
            int week = Scalar.Integer(w.State["week"]);
            bool abroad = own.type == Owners && own.id != home;
            double k = abroad ? NativeTrade.Convert(w, 1, own.id, home) * (1 - Tariffs.ExchangeFee) : 1;
            double paid = amount;
            var nations = w.State["nations"];
            if (own.type == Owners)
                paid = Math.Min(amount, Math.Max(0, w.Column<double>(nations["ownersCash"])[own.id]) * k);
            bool government = own.type == Treasury && w.State["fiscal"] is JObject;
            bool capped = government && NativePublicFinance.Capped(w, own.id);
            if (capped) paid = Math.Min(amount, Math.Max(0, w.Column<double>(nations["treasury"])[own.id]));
            if (paid > 0)
            {
                if (abroad) NativeTrade.PayAcross(w, reasons, scratch, own.type, own.id, Building, b, paid / k);
                else Pay(w, own.type, own.id, Building, b, paid);
                if (sub != null) NativeWorld.Put(sub, "cash", Scalar.Real(sub["cash"]) + paid);
                if (government) NativePublicFinance.BookSpend(w, own.id, NativePublicFinance.LineOf(w, bd), paid, s);
            }
            if (capped)
            {
                // The whole unpaid balance recurs each week. Charge only growth since the last consecutive claim.
                double unpaid = amount - paid, prior = Scalar.OptionalInteger(mark["unpaidWk"]) >= week - 1 ? Scalar.OptionalReal(mark["unpaid"]) ?? 0 : 0;
                if (unpaid > prior) NativePublicFinance.BookUnpaid(w, own.id, NativePublicFinance.LineOf(w, bd), unpaid - prior);
                NativeWorld.Put(mark, "unpaid", unpaid);
                mark["unpaidWk"] = week;
                if (Scalar.OptionalFlag(NativeData.Tables(w.Data).Find("buildings", BuildingMetrics.KindOf(bd))?["public"]) == true) return paid;
            }
            if (paid < amount && Scalar.OptionalFlag(bd["plot"]) != true && Scalar.OptionalFlag(bd["closed"]) != true && Scalar.OptionalFlag(bd["mothballed"]) != true)
                bd["coverShortWk"] = week;
            return paid;
        }

        enum Grp : byte { None = 0, Agriculture = 1, Ranching = 2, Plantations = 3, Rubber = 4, Logging = 5, Fishing = 6 }
        const int GroupCount = 7;

        static Grp GroupOf(string type) => type switch
        {
            "farm" => Grp.Agriculture, "stock" => Grp.Ranching, "rubberp" => Grp.Rubber,
            "timbercamp" => Grp.Logging, "fishery" => Grp.Fishing,
            "opiump" or "orchard" or "cottonp" or "sugarp" or "tobaccop" or "teap" or "coffeep" or "silkp" or "vineyard" => Grp.Plantations,
            _ => Grp.None
        };

        static double ComputeGentryShare(Grp group, bool traditional)
        {
            double g = group switch { Grp.Agriculture or Grp.Ranching or Grp.Plantations => 1, Grp.Fishing => .25, Grp.Logging or Grp.Rubber => .1, _ => 0 };
            if (g == 0) return 0;
            double c = group switch { Grp.Agriculture or Grp.Ranching => .5, Grp.Plantations => .75, _ => 1 };
            if (traditional && group != Grp.Agriculture) c *= .5;
            return g / (g + c);
        }

        static double[] BuildGentry(bool traditional)
        {
            var table = new double[GroupCount];
            for (int i = 0; i < GroupCount; i++) table[i] = ComputeGentryShare((Grp)i, traditional);
            return table;
        }

        static readonly double[] GentryTraditional = BuildGentry(true);
        static readonly double[] GentryOther = BuildGentry(false);

        static double GentryShare(Grp group, int econ) => (econ == 0 ? GentryTraditional : GentryOther)[(int)group];

        public static double GentryShare(string type, int econ) => GentryShare(GroupOf(type), econ);

        public static double FoundingShare(NativeWorld w, JObject bd, int n)
        {
            double founding = Scalar.OptionalReal(bd?["foundingLevels"]) ?? 0;
            if (founding == 0 || Nation(w, BuildingMetrics.StateOf(bd)) != n) return 0;
            double levels = 0;
            if (bd["shares"] is JArray shares && shares.Count > 1)
            {
                foreach (var sh in shares)
                    if (Scalar.Integer(sh["type"]) == Owners && Scalar.Integer(sh["id"]) == n && Free(sh)) levels += Scalar.Real(sh["lv"]);
            }
            else levels = Scalar.OptionalReal(bd["levels"]) ?? 0;
            return levels != 0 ? Math.Min(1, founding / levels) : 0;
        }

        public static JObject Ownership(NativeWorld w, JObject bd, int n, string type, int econ)
        {
            var owners=OwnerWeights(w,bd,n,type,econ);
            var result=new JObject { ["capital"]=owners.Capital, ["land"]=owners.Land };
            if (owners.Workers!=null)
            {
                var rows=new JArray();
                foreach (var worker in owners.Workers) rows.Add(new JArray(worker.Id,worker.Share));
                result["workers"]=rows;
                result["vacant"]=owners.Vacant;
            }
            return result;
        }

        static (double Capital,double Land,double Vacant,List<(int Id,double Share)> Workers)
            OwnerWeights(NativeWorld w,JObject bd,int n,string type,int econ,Recipients recipients=null)
        {
            double old = FoundingShare(w, bd, n);
            var grp = GroupOf(type);
            double g = GentryShare(grp, econ);
            double capital=(1-old)*(1-g), land=(1-old)*g;
            if (old == 0 || grp is Grp.Agriculture or Grp.Ranching or Grp.Plantations or Grp.Rubber)
                return (capital,land+old,0,null);
            var order=recipients?.Order??new List<int>();
            var counts=recipients?.Counts??new Dictionary<int,double>();
            order.Clear();
            counts.Clear();
            double total = 0;
            if (bd["emp"] is JArray emp && bd["empP"] is JArray professions)
            {
                int m = Math.Min(Employment.Count(emp), professions.Count);
                for (int i = 0; i < m; i++)
                {
                    double x = Employment.At(emp,i);
                    int p = Scalar.OptionalInteger(professions[i]) ?? -1;
                    if (!(x > 0) || p < 0) continue;
                    if (!counts.TryGetValue(p, out double count)) order.Add(p);
                    counts[p] = count + x;
                    total += x;
                }
            }
            var rows=recipients?.Workers??new List<(int,double)>(order.Count);
            rows.Clear();
            for (int i = 0; i < order.Count; i++)
            {
                int p = order[i];
                rows.Add((p,old*counts[p]/total));
            }
            return (capital,land,total==0?old:0,rows);
        }

        public static JObject Split(NativeWorld w, string type, int s, int n, JObject bd = null)
        {
            var split=DividendWeights(w,type,s,n,bd);
            var parts=new JArray();
            foreach (var part in split.Parts) parts.Add(new JArray(part.Group,part.Share));
            return new JObject { ["pool"]=split.Pool, ["lost"]=split.Lost, ["made"]=split.Made, ["parts"]=parts };
        }

        static double ProfessionRate(NativeWorld w, int p) => Scalar.Text(w.Data["professions"]["rows"][p]["id"]) switch
        {
            "operatives" or "farmers" => .1, "mechanics" or "bureaucrats" => .15,
            "merchants" or "clergymen" => .2, _ => 0
        };

        // Employment is stable while the settlement loop pays dividends. Build
        // remote owner lists only for nation/profession pairs that need one.
        internal sealed class Recipients
        {
            internal readonly int[] Nations,Professions;
            internal readonly int Count;
            internal readonly double[] Heads;
            internal readonly List<double> Spare=new List<double>(2);
            internal readonly List<(int Group,double Share)> Parts=new List<(int,double)>(4);
            internal readonly List<int> Order=new List<int>();
            internal readonly Dictionary<int,double> Counts=new Dictionary<int,double>();
            internal readonly List<(int,double)> Workers=new List<(int,double)>();
            internal double[] Income,Pool,Group,Cash,Earned;
            internal int Width;
            double[] rates;
            internal void BindFlows(NativeWorld w)
            {
                if(Group!=null)return;
                Cash=w.Column<double>(w.State["households"]["cash"]);
                Earned=w.State["households"]["incomeAcc"] is JObject field?w.Column<double>(field):null;
                int groups=Cash.Length;
                Width=groups/Scalar.Integer(w.State["dims"]["nStates"]);
                Income=Flow(w,"divHH",NativeDividends.Nations(w));
                Pool=Flow(w,"divPool",NativeDividends.Nations(w));
                Group=Flow(w,"divG",groups);
            }
            readonly Dictionary<(int,int),List<(int Group,double Fraction)>> remote=new Dictionary<(int,int),List<(int,double)>>();
            internal Recipients(NativeWorld w)
            {
                Nations=w.Column<int>(w.State["states"]["nation"]);
                Heads=w.Column<double>(w.State["households"]["heads"]);
                var lp=w.Data["labourParams"];
                Count=Scalar.Integer(lp["nP"]);
                Professions=new[]{Scalar.Integer(lp["pr"]),Scalar.Integer(lp["ge"])};
            }

            // Worker contribution rate per profession; the first lookup of each profession uses the original
            // table path (same values and same errors), later ones read the cache.
            internal double Rate(NativeWorld w,int p)
            {
                var r=rates;
                if(r!=null && (uint)p<(uint)r.Length)
                {
                    double v=r[p];
                    if(!double.IsNaN(v))return v;
                }
                double rate=ProfessionRate(w,p);
                if(r==null)
                {
                    r=new double[w.Data["professions"]["rows"] is JArray rows?rows.Count:0];
                    for(int i=0;i<r.Length;i++)r[i]=double.NaN;
                    rates=r;
                }
                if((uint)p<(uint)r.Length)r[p]=rate;
                return rate;
            }

            internal List<(int Group,double Fraction)> Remote(int nation,int profession)
            {
                var key=(nation,profession);
                if(remote.TryGetValue(key,out var rows))return rows;
                rows=new List<(int,double)>();
                double total=0;
                for(int g=profession;g<Heads.Length;g+=Count)
                    if(Nations[g/Count]==nation && Heads[g]>0)
                    {
                        rows.Add((g,Heads[g]));
                        total+=Heads[g];
                    }
                for(int i=0;i<rows.Count;i++)rows[i]=(rows[i].Group,rows[i].Fraction/total);
                remote.Add(key,rows);
                return rows;
            }
        }

        static (double Pool,double Lost,double Made,List<(int Group,double Share)> Parts)
            DividendWeights(NativeWorld w,string type,int s,int n,JObject bd,Recipients recipients=null)
        {
            recipients??=new Recipients(w);
            var nations=recipients.Nations;
            int nP=recipients.Count,econ=Economy(w,n);
            var owners=OwnerWeights(w,bd,n,type,econ,recipients);
            var heads=recipients.Heads;
            var professions=recipients.Professions;
            var spare=recipients.Spare;
            var parts=recipients.Parts;
            spare.Clear();
            parts.Clear();
            double pool = owners.Vacant, lost = 0, made = 0;
            var workers = owners.Workers;
            if (workers!=null)
                for (int wi = 0; wi < workers.Count; wi++)
                {
                    var row = workers[wi];
                    int p = row.Id;
                    double f = row.Share;
                    double rate = recipients.Rate(w, p);
                    pool += f * rate;
                    parts.Add((s * nP + p, f * (1 - rate)));
                }

            bool Distribute(int p, double amount)
            {
                if (p < 0) return false;
                if (nations[s] == n && heads[s * nP + p] > 0)
                {
                    parts.Add((s * nP + p, amount));
                    return true;
                }
                var groups=recipients.Remote(n,p);
                for (int gi = 0; gi < groups.Count; gi++)
                {
                    var row = groups[gi];
                    parts.Add((row.Group,amount*row.Fraction));
                }
                return groups.Count > 0;
            }
            bool any = false;
            for (int i = 0; i < 2; i++)
            {
                double share = i==0 ? owners.Capital : owners.Land;
                if (professions[i] < 0 || !(share > 0)) continue;
                any = true;
                double rate = i == 0 ? .30 : .20;
                double efficiency = econ == 0 ? -.5 : econ == 1 && i == 0 ? .25 : 0;
                double r = rate * Math.Max(0, 1 + efficiency), l = rate * Math.Min(1, Math.Max(0, -efficiency));
                double c = rate * Math.Max(0, efficiency), keep = 1 - r - l + c;
                pool += share * (r - c);
                lost += share * l;
                made += share * c;
                if (!Distribute(professions[i], share * keep)) spare.Add(share * keep);
            }
            for (int si = 0; si < spare.Count; si++)
            {
                double x = spare[si];
                if (!Distribute(professions[0], x) && !Distribute(professions[1], x)) pool += x;
            }
            if (!any && owners.Workers == null) pool = 1;
            return (pool,lost,made,parts);
        }

        static double[] Flow(NativeWorld w, string name, int size)
        {
            var flows = w.State["flows"];
            if (flows[name] is JObject marker && w.Column(marker).Length == size) return w.Column<double>(marker);
            var values = new double[size];
            flows[name] = w.AddColumn(values);
            return values;
        }

        static double Adjust(NativeWorld w, JArray reasons, JObject scratch, int from, int id, int n, double amount, bool mint = false)
        {
            if (!(amount > 0) || !(w.State["fin"] is JObject) || !(w.State["banks"]?["deposits"] is JObject)) return 0;
            NativeFinance.BankOp(w, reasons, scratch, n, mint ? 15 : 14, from, id, amount);
            Flow(w, mint ? "divMade" : "divLost", Nations(w))[n] += amount;
            return amount;
        }

        public static double PayDividend(NativeWorld w, JArray reasons, JObject scratch, int b, int n, double div)
            => PayDividend(w,reasons,scratch,b,n,div,null);

        internal static double PayDividend(NativeWorld w, JArray reasons, JObject scratch, int b, int n, double div,Recipients recipients)
        {
            if (!(div > 0)) return 0;
            var bd = (JObject)w.State["buildings"][b];
            recipients??=new Recipients(w);
            recipients.BindFlows(w);
            int s=BuildingMetrics.StateOf(bd),nP=recipients.Width;
            var income=recipients.Income;
            var pool=recipients.Pool;
            var group=recipients.Group;
            var split = DividendWeights(w, BuildingMetrics.KindOf(bd), s, n, bd, recipients);
            int from = Building, id = b;
            if (recipients.Nations[s] != n)
            {
                div = NativeTrade.PayAcross(w, reasons, scratch, Building, b, Owners, n, div);
                from = Owners;
                id = n;
            }
            var payroll=new NativeMoney.Payroll(w,bd,b,recipients.Cash,recipients.Earned);
            bool direct = from==Building && recipients.Earned!=null;
            double hh = 0;
            var parts = split.Parts;
            for (int i = 0; i < parts.Count; i++)
            {
                var part = parts[i];
                int g = part.Group;
                double amount = div * part.Share;
                if (!(amount > 0)) continue;
                if(direct)payroll.Transfer(g,amount);
                else PayToGroup(w, from, id, g / nP, g % nP, amount);
                group[g] += amount;
                hh += amount;
            }
            payroll.Finish();
            double gone = Adjust(w, reasons, scratch, from, id, n, div * split.Lost);
            double toPool = div - hh - gone;
            if (toPool > 0 && from == Building) Pay(w, Building, b, Owners, n, toPool);
            double minted = Adjust(w, reasons, scratch, Owners, n, n, div * split.Made, true);
            income[n] += hh;
            pool[n] += toPool + minted;
            return div;
        }

        public static double PayGovDividend(NativeWorld w, JArray reasons, JObject scratch, int b, int n, double div)
        {
            if (!(div > 0)) return 0;
            double wasted = Adjust(w, reasons, scratch, Building, b, n, div * NativePublicFinance.WasteOf(w, n));
            div -= wasted;
            if (!(div > 0)) return wasted;
            int econ = Economy(w, n);
            double reinvest = econ switch { 0 => .25, 1 => 1, 2 => .5, _ => 0 };
            double efficiency = econ switch { 2 => .5, 3 => .65, _ => .25 };
            var flows = w.State["flows"];
            if (!(flows["govPool"] is JObject marker) || w.Column(marker).Length != Nations(w))
            {
                flows["govPool"] = w.AddColumn(new double[Nations(w)]);
                flows["govTreasury"] = w.AddColumn(new double[Nations(w)]);
            }
            double pool = div * reinvest;
            double gone = Adjust(w, reasons, scratch, Building, b, n, div * ((1 - reinvest) * (1 - efficiency)));
            if (pool > 0) Pay(w, Building, b, Owners, n, pool);
            double tr = div - pool - gone;
            if (tr > 0) Pay(w, Building, b, Treasury, n, tr);
            w.Column<double>(flows["govPool"])[n] += pool;
            w.Column<double>(flows["govTreasury"])[n] += tr;
            return div + wasted;
        }
    }
}
```