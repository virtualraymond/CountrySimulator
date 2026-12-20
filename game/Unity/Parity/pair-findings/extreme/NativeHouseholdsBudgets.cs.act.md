# NativeHouseholdsBudgets.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeHouseholdsBudgets.cs`
- JavaScript reference: `core/households.js`
- Model: claude-opus-5-5 (high effort); 26740 tokens in, 14268 out, about $0.39
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Pin lookup: `O(ns·np·pins)` with string building → one hash lookup per group** (algorithmic complexity + allocations). The original scanned every pin for every group (state × profession) and built `rowId+":"+profId` once per pin. The new code groups the pins by `group` text in a dictionary, built once and only on first use, keeping file order inside each group. It builds the key once per group, reads `state["week"]` once, and reads `l["pins"]` once instead of once per profession. Estimated 10–100× on this phase when pins are active (unmeasured).

2. **`Principles`: per-nation `FirstOrDefault` scan of blocs → incremental leader index** (algorithmic complexity + LINQ/closure removal). A lazily filled `Dictionary<int,JToken>` maps each leader to its first bloc. The blocs array is scanned forward only as far as needed, so the same bloc tokens are read as in the original. The `nNations` lookup is hoisted out of the loop condition. Estimated 5–50× for this function with many nations and blocs (unmeasured).

3. **LINQ projections → plain loops** (allocations). This covers `adults`, `startAdult`/`startTotal` (fused into one pass), `mask`, `owners`, `Tech` and the `plots` initialisation. It removes the enumerator, closure and buffer-growing allocations. Estimated 2–5× on those blocks (unmeasured).

4. **Hoisted loop invariants in the per-state loop** (hot-path restructuring). Hoisted values: `state["fin"] is JObject`, the `t["states"]` lookup, the `lit?.Length == count` test, and the `n?.Length == heads.Length*3` test in the pay-packages loop. Estimated 1.2–2× on the state loop excluding the external calls (unmeasured).

5. **Static readonly key arrays and an unrolled two-market loop** (allocations). This removes the per-call `new[]{...}` string arrays. Small constant gain (unmeasured).

Considered and left out: caching the `Legacy` `ToObject<double[][]>()` conversion across weeks. It could be a large win, but whether `HouseholdBudget.Run` mutates those arrays is not visible from this file.

## Risks

- **Pin index:** results are identical. Only on malformed data could the exception surface earlier or differently: the `group` text of all pins is read when the index is built rather than interleaved with the row-id and week reads.
- **`Principles`:** results are identical, and a missing or non-array `blocs` falls back to the original LINQ path, so its exception is unchanged. Bloc entries are read in the same order and never beyond the prefix the original would reach.
- **Fused `startAdult`/`startTotal` loop:** with a too-short `ages` array both versions throw `IndexOutOfRangeException` before either column is assigned. Normal output is unchanged.
- **Bigger change needing other files:** caching the converted `Legacy` arrays would require `HouseholdBudget.Run` to guarantee they are read-only.

```csharp
using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeHouseholds
    {
        static readonly string[] HouseholdKeys = {"heads","cash","incomeAcc","incomeLast","employed","svcHired","onPlot","tier","wl","incE","lvlNote","mix"};
        static readonly string[] ResultKeys = {"qSlot","qG","qK","C","stapleQ","homeValue","eatG","stapleNeed","ds","plotPrice","dues"};
        static readonly string[] CopyKeys = {"budget","spendPlan","basicCost","cpi","incomeLast","tier","wl","incE","lvlNote","payC"};
        static readonly string[] PayKeys = {"payS","payB","rho","wlE"};

        static int Pressure(NativeWorld w,int n,int ng)
        {
            if (!(w.State["fiscal"] is JObject f) || f["on"] == null || n < 0) return 2;
            var on=w.Column<byte>(f["on"]);
            return GovernmentRefresh.FiscalTier(n,ng,on,Values(w,f["rate"]),
                on[5*n+4]==0?null:Values(w,f["band"]),on[5*n+2]==0?null:Values(w,f["duty"]));
        }

        static IEnumerable<JObject> ActiveTypes(NativeWorld w)
        {
            var seen=new HashSet<(string,string)>();
            foreach(JObject b in w.State["buildings"])
                if(Scalar.OptionalReal(b["capacity"])>0 && seen.Add((Scalar.Text(b["type"]),Scalar.Text(b["method"]))))
                    yield return b;
        }

        static readonly Lazy<double[]> PackageValues=new Lazy<double[]>(()=>Package.ToObject<double[]>());

        static JArray Principles(NativeWorld w)
        {
            var d = w.State["diplo"] as JObject;
            var union = Values(w,d?["union"]);
            var result = new JArray();
            int nNations = Scalar.Integer(w.State["dims"]["nNations"]);
            JToken blocs = null;
            bool blocsRead = false;
            Dictionary<int,JToken> byLeader = null;
            int scanned = 0;
            for (int n=0;n<nNations;n++)
            {
                int leader = (int)(union?[n] ?? -1);
                JToken bloc = null;
                if (leader >= 0)
                {
                    if (!blocsRead) { blocs = d["blocs"]; blocsRead = true; }
                    if (blocs is JArray arr)
                    {
                        byLeader ??= new Dictionary<int,JToken>();
                        if (!byLeader.TryGetValue(leader,out bloc))
                        {
                            bloc = null;
                            while (scanned < arr.Count)
                            {
                                var b = arr[scanned++];
                                int key = Scalar.Integer(b["leader"]);
                                if (!byLeader.ContainsKey(key)) byLeader[key] = b;
                                if (key == leader) { bloc = b; break; }
                            }
                        }
                    }
                    else
                    {
                        int lead = leader;
                        bloc = blocs.FirstOrDefault(b => Scalar.Integer(b["leader"]) == lead);
                    }
                }
                result.Add(bloc?["principles"] ?? JValue.CreateNull());
            }
            return result;
        }

        static byte[] Tech(NativeWorld w)
        {
            var v = Values(w,w.State["nations"]["tech"]);
            if (v == null) return Array.Empty<byte>();
            var r = new byte[v.Length];
            for (int i=0;i<v.Length;i++) r[i] = (byte)v[i];
            return r;
        }

        static byte[] Flags(IEnumerable<bool> src)
        {
            if (src is bool[] a)
            {
                var r = new byte[a.Length];
                for (int i=0;i<a.Length;i++) r[i] = (byte)(a[i] ? 1 : 0);
                return r;
            }
            if (src is IReadOnlyList<bool> l)
            {
                var r = new byte[l.Count];
                for (int i=0;i<r.Length;i++) r[i] = (byte)(l[i] ? 1 : 0);
                return r;
            }
            var list = new List<byte>();
            foreach (var x in src) list.Add((byte)(x ? 1 : 0));
            return list.ToArray();
        }

        public static byte[] Makeable(NativeWorld w,GameTables t,HouseholdPrices needs) =>
            needs.Makeable(Tech(w),Principles(w),ActiveTypes(w).Select(Recipes.Shared(t).ForBuilding));

        // Owner decisions can switch a method between two country reviews.
        // Keep the technology floor fixed and count the live producers separately.
        internal sealed class PlanningSupply
        {
            public readonly HouseholdPrices Prices;
            readonly byte[] unlocked;
            readonly int[] producers;
            byte[] snapshot;

            public PlanningSupply(NativeWorld w,GameTables t,Recipes recipes)
            {
                Prices=new HouseholdPrices(t,recipes);
                unlocked=Prices.Makeable(Tech(w),Principles(w),null);
                producers=new int[unlocked.Length];
                foreach(JObject b in w.State["buildings"])
                    if(Scalar.OptionalReal(b["capacity"])>0) Change(recipes.ForBuilding(b),1);
            }

            public void Change(Recipe recipe,int delta)
            {
                foreach(var output in recipe.Outputs)
                {
                    if(output.IsService) continue;
                    int g=output.Index;
                    bool present=producers[g]>0;
                    producers[g]+=delta;
                    if(unlocked[g]==0 && present!=(producers[g]>0)) snapshot=null;
                }
            }

            public byte[] Available()
            {
                if(snapshot!=null) return snapshot;
                snapshot=(byte[])unlocked.Clone();
                for(int g=0;g<producers.Length;g++) if(producers[g]>0) snapshot[g]=1;
                return snapshot;
            }
        }

        public static void SetBudgets(NativeWorld w,JArray reasons,JObject scratch)
        {
            var t = NativeData.Tables(w.Data);
            var needs = HouseholdBudget.PricesFor(t);
            var groups = GroupsFor(t);
            var state = w.State;
            var h = state["households"];
            var l = state["labour"];
            var pop = state["pop"] as JObject;
            if (Scalar.OptionalFlag(pop?["on"]) != true) pop = null;
            var stateRows = t["states"];
            int ns = stateRows.Count, ng = t["goods"].Count, np = needs.NP, count = ns*np;
            var heads = Values(w,h["heads"]);
            var ages = Values(w,h["startAges"]);
            var n = Values(w,pop?["n"]);
            var city = Values(w,pop?["city"]);
            var lit = Values(w,pop?["lit"]);
            var initial = Values(w,h["lit0"]);
            var owners = w.Column<int>(state["states"]["nation"]);
            var phases = Values(w,(state["banks"] as JObject)?["phase"]);
            var revenue = Values(w,l["plotRev"]);
            var fertility = Values(w,state["states"]["fertility"]);
            var yields = Values(w,l["plotYield"]);
            var output = Values(w,state["mods"]["output"]);
            var plots = new int[ns];
            for (int s=0;s<ns;s++) plots[s] = -1;
            var buildings = (JArray)state["buildings"];
            for (int i=0;i<buildings.Count;i++)
            {
                var b = buildings[i];
                if (Scalar.OptionalFlag(b["plot"]) == true && plots[Scalar.Integer(b["state"])] < 0) plots[Scalar.Integer(b["state"])] = i;
            }
            var pressure=new int?[t["nations"].Count];
            var plotInputs=needs.Co<0?null:new PlotInputs(w);
            var dues = new double[ns]; var tax = new double[ns]; var fear = new double[ns];
            var sold = new double[ns]; var subsist = new double[ns]; var cottage = new double[ns];
            var grain = new double[ns]; var literacy = new double[count]; var pins = new JObject();
            bool finOn = state["fin"] is JObject;
            bool litFull = lit?.Length == count;
            var activePins = l["pins"] as JArray;
            bool hasPins = activePins != null && activePins.Count > 0;
            Dictionary<string,List<JToken>> pinIndex = null;
            int? week = null;
            var profIds = groups.Ids;
            for (int s=0;s<ns;s++)
            {
                int nation = owners[s];
                var row = stateRows[s];
                tax[s]=nation<0?2:(pressure[nation]??=Pressure(w,nation,ng));
                fear[s] = finOn && (phases?[nation] == 3 || phases?[nation] == 4) ? 1.5 : 1;
                sold[s] = plots[s] >= 0 && Scalar.Real(buildings[plots[s]]["capacity"]) > 0 && revenue?[s] >= 0 ? revenue[s] : -1;
                if (needs.Co >= 0)
                {
                    dues[s] = Dues(w,s);
                    subsist[s] = SubsistOf(w,s);
                    cottage[s] = plotInputs.Cottage(s,plots[s]).cash;
                    if (needs.StapleGood >= 0) grain[s] = yields[s] * (fertility?[s] ?? Scalar.OptionalReal(row["farmYield"]) ??
                        Scalar.OptionalReal(row["fertility"]) ?? 1) * output[s*ng+needs.StapleGood];
                }
                string rowId = null;
                for (int p=0;p<np;p++)
                {
                    int g = s*np+p;
                    literacy[g] = litFull ? lit[g] : initial?[s] ?? .30;
                    if (!hasPins) continue;
                    if (rowId == null) rowId = Scalar.Text(row["id"]) + ":";
                    if (pinIndex == null)
                    {
                        pinIndex = new Dictionary<string,List<JToken>>();
                        foreach (var pin in activePins)
                        {
                            var key = Scalar.Text(pin["group"]);
                            if (key == null) continue;
                            if (!pinIndex.TryGetValue(key,out var bucket)) pinIndex[key] = bucket = new List<JToken>();
                            bucket.Add(pin);
                        }
                    }
                    if (!pinIndex.TryGetValue(rowId+profIds[p],out var list)) continue;
                    for (int k=0;k<list.Count;k++)
                    {
                        var pin = list[k];
                        int elapsed = (week ??= Scalar.Integer(state["week"])) - (Scalar.OptionalInteger(pin["from"]) ?? 0);
                        if (elapsed >= 0 && !(elapsed >= Scalar.OptionalInteger(pin["weeks"]))) { pins[g.ToString()] = pin; break; }
                    }
                }
            }
            var dv = (state["warm"] as JObject)?["dissave"];
            var lab = scratch["lab"] as JObject;
            var buffers=w.BudgetBuffers??new HouseholdBudget.Workspace();
            if(w.LiveAccounts)w.BudgetBuffers=buffers;
            var inputs=new HouseholdBudget.Inputs {
                Buffers=buffers,
                Tech=Tech(w), Types=ActiveTypes(w), Pins=pins, Principles=Principles(w),
                Package=PackageValues.Value, Rate=dv?.Type==JTokenType.Boolean && !Scalar.Flag(dv) ? 0 : Scalar.OptionalReal((dv as JObject)?["rate"])??.05,
                Weeks=Scalar.OptionalReal((dv as JObject)?["weeks"])??8,
                Legacy=needs.Packages==null ? needs.List.Select(x=>(Legacy[x.Id]??new JArray()).ToObject<double[][]>()).ToArray() : null
            };
            var columns=inputs.Columns;
            columns["svcPaid"]=Values(w,lab?["svcPaid"])??new double[count];
            columns["coOwn"]=Values(w,lab?["coOwn"])??new double[ns];
            // Detach only mutated inputs and the accumulator reset before incomeLast is posted.
            columns["wages"]=(double[])Values(w,l["wage"]).Clone();
            columns["pAvg"]=(double[])Values(w,l["pAvg"])?.Clone();
            columns["dues"]=dues; columns["pressure"]=tax; columns["fear"]=fear; columns["literacy"]=literacy;
            columns["sold"]=sold; columns["subsist"]=subsist; columns["cottage"]=cottage; columns["yield"]=grain;
            if (city?.Length == count) columns["city"] = city;
            if (n?.Length == 3*count)
            {
                var adults = new double[count];
                for (int i=0;i<count;i++) adults[i] = n[3*i+1];
                columns["adults"] = adults;
            }
            else if (ages != null)
            {
                var startAdult = new double[count];
                var startTotal = new double[count];
                for (int i=0;i<count;i++)
                {
                    startAdult[i] = ages[3*i+1];
                    startTotal[i] = ages[3*i]+ages[3*i+1]+ages[3*i+2];
                }
                columns["startAdult"] = startAdult;
                columns["startTotal"] = startTotal;
            }
            {
                var m = state["markets"];
                columns["goods"] = Values(w,m["pe"] ?? m["price"]);
                columns["goodsBase"] = Values(w,m["base"]);
                m = state["services"];
                columns["services"] = Values(w,m["pe"] ?? m["price"]);
                columns["servicesBase"] = Values(w,m["base"]);
            }
            foreach (var key in HouseholdKeys)
            {
                var values=Values(w,h[key]);
                columns[key]=key is "incomeAcc" or "tier" or "wl" or "incE" or "lvlNote" ? (double[])values?.Clone() : values;
            }
            var result = HouseholdBudget.Run(inputs,t,reasons,(id,up,level,income,basket) =>
                new ReportEvent { Kind="needs", Actor=id, Act=up?"up":"down", Amount=level,
                    A=income, B=basket }.Emit(reasons),out var can);
            var hh = new JObject {
                ["can"]=w.AddColumn(can),
                ["owners"]=w.AddColumn(Flags(groups.Owner)),
                ["spent"]=w.AddColumn(new double[count]), ["got"]=w.AddColumn(HouseholdBudget.Workspace.Reset(ref buffers.Filled,count*ng)),
                ["stapleGot"]=w.AddColumn(new double[count]), ["services"]=false
            };
            scratch["hh"] = hh;
            foreach (var key in ResultKeys)
                hh[key] = w.AddColumn(result[key]);
            void Reset(string key,int size)
            {
                if (h[key] == null) h[key] = w.AddColumn(new double[size]);
                else Array.Clear(w.Column(h[key]),0,size);
            }
            Reset("needSpend",ns*needs.NN); Reset("buyG",count*ng); Reset("buyK",count*needs.NK); Reset("incomeAcc",count);
            foreach (var key in CopyKeys)
                Copy(w,h[key],result[key]);
            Copy(w,l["wage"],result["wages"]);
            Copy(w,l["pAvg"],result["pAvg"]);
            if (needs.Co >= 0) Copy(w,l["plotWage"],result["plotWage"]);
            foreach (var key in PayKeys)
            {
                if (h[key] == null || (h["payC"] == null && (key == "payS" || key == "payB"))) continue;
                var dest = w.Column<double>(h[key]);
                var values = result[key];
                for (int g=0;g<count;g++) if (heads[g]>0) dest[g] = values[g];
            }
            if (needs.Packages != null)
            {
                hh["curves"] = w.AddColumn(result["curves"]);
                var mask = new byte[heads.Length];
                for (int i=0;i<heads.Length;i++) mask[i] = (byte)(heads[i]>0 ? 1 : 0);
                hh["mask"] = w.AddColumn(mask);
                h["payPackages"] ??= w.AddColumn(new double[count*100]);
                var pay = result["payPackages"];
                var dest = w.Column<double>(h["payPackages"]);
                if (h["payC"] != null)
                {
                    bool nAdults = n?.Length==heads.Length*3;
                    for (int i=0;i<count;i++)
                    {
                        if(!(heads[i]>0))continue;
                        double workers=groups.Workers(i%np,heads[i],nAdults?n[3*i+1]:(double?)null,
                            ages?[3*i+1]??0,ages==null?0:ages[3*i]+ages[3*i+1]+ages[3*i+2]);
                        if(workers>0)Array.Copy(pay,100*i+1,dest,100*i+1,99);
                    }
                }
            }
        }
    }
}
```