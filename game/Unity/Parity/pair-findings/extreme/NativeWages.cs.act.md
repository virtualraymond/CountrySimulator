# NativeWages.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeWages.cs`
- JavaScript reference: `core/labour/market.js`
- Model: claude-opus-5-5 (high effort); 42783 tokens in, 16786 out, about $0.51
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

# NativeWages.cs: optimised against core/labour/market.js

## Changes

Ranked by expected gain. All speedups are estimates and unmeasured.

1. **Donor-share cache in `Pay`** (algorithmic / hot path). The original scans all `n` professions of `labour.from` for every staff line of every building. That is O(buildings × lines × n). Now each group's donor list `(q, workers / hired[g])` is built once per `Pay` call, on first use, and later lines replay only the non-zero donors.
   - Transfer order is unchanged (ascending q).
   - The amount is computed as `amount * (workers / hired[g])`, the same arithmetic as before.
   - The buffers are reused through `[ThreadStatic]` fields, so nothing is allocated per week once they are warm.
   - Estimate: about 3–8× on the building payroll loop when typical n is 10–20 and each group has 1–3 donors.
2. **Direct `profIds` scan** in `Pay`, `Update` and `Records` (allocation / reflection). `ToObject<string[]>()` runs the JsonSerializer and allocates an array on every call. It is replaced by one pass over the `JArray` that finds "servants" and "hands" and returns the count.
   - It falls back to the original `ToObject` path if any element is not a plain string, number, boolean or null value.
   - Estimate: about 20–100× for that operation; small overall, three calls per week.
3. **Hoisted JSON lookups** in the payroll line loop (hot-path hoisting). `b["emp"]` was looked up once per line; it is now looked up once per building. `b["acct"]` is looked up once instead of twice.
   - Estimate: about 5–15% of the per-line cost.
4. **Single `share["lv"]` read in `PrivateFraction`** (hot-path hoisting). The token lookup and parse ran twice per Treasury share; now it runs once and the value is reused. `b["acct"]` is also read once in `Records`.
   - Estimate: about 5–10% on `Records`.
5. **Servant loop locals** (micro). The state's servant wage `wage[g]` is held in a local because the JIT cannot hoist it past the money calls. Estimate: under 5%.

## Risks

- **Change 1:** this assumes `NativeMoney.Payroll.Transfer`, `Payroll.Finish` and `NativeMoney.NoteIncome` never write `labour.hired` or `labour.from` during the building loop. The JS reference has the same structure (pay only moves cash and income), but these helpers are in other files and I could not check them.
- **Change 1:** on malformed data, where `from` is shorter than `hired.Length × n`, the `IndexOutOfRangeException` is thrown before the faulting line's first transfer instead of part-way through it. The exception type is the same. Valid data behaves identically.
- **Change 3:** this assumes `Payroll` does not replace the `b["emp"]` token while it is running.
- **Change 2:** results should be identical, because "servants" and "hands" can only match string tokens.
  - Arrays with other token types use the original `ToObject` path, so their errors and behaviour are unchanged.
  - A `null` or non-array `profIds` also goes through `ToObject`, so its errors are unchanged.

## Optimised file

```csharp
using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Labour payments after matching, followed by the private wage index and monthly records.
    public static class NativeWages
    {
        const int Treasury = 4;
        static bool Active(JObject b) => !BuildingMetrics.Plot(b) && Scalar.OptionalFlag(b["mothballed"]) != true &&
            Scalar.OptionalFlag(b["closed"]) != true && Scalar.Real(b["capacity"]) > 0;

        // Reused donor-share buffers for Pay (one group's donors are contiguous).
        [ThreadStatic] static int[] t_donorFirst;
        [ThreadStatic] static int[] t_donorCount;
        [ThreadStatic] static int[] t_donorQ;
        [ThreadStatic] static double[] t_donorShare;

        // Same result as ids.ToObject<string[]>() followed by Array.IndexOf for "servants" / "hands".
        static void Professions(JToken ids, out int count, out int servants, out int hands)
        {
            if (ids is JArray arr)
            {
                int sv = -1, ha = -1, c = arr.Count;
                bool simple = true;
                for (int i = 0; i < c; i++)
                {
                    var t = arr[i];
                    var type = t.Type;
                    if (type == JTokenType.String)
                    {
                        var str = ((JValue)t).Value as string;
                        if (sv < 0 && str == "servants") sv = i;
                        if (ha < 0 && str == "hands") ha = i;
                    }
                    else if (!(t is JValue) || (type != JTokenType.Integer && type != JTokenType.Float &&
                        type != JTokenType.Boolean && type != JTokenType.Null))
                    {
                        simple = false;
                        break;
                    }
                }
                if (simple)
                {
                    count = c; servants = sv; hands = ha;
                    return;
                }
            }
            var a = ids.ToObject<string[]>();
            count = a.Length;
            servants = Array.IndexOf(a, "servants");
            hands = Array.IndexOf(a, "hands");
        }

        public static bool Stopped(NativeWorld w, int building)
        {
            if (!(w.State["politics"] is JObject politics)) return false;
            var b = w.State["buildings"][building];
            int cls = Scalar.OptionalInteger(politics["typeCls"][BuildingMetrics.KindOf(b)]) ?? 3;
            return w.Column<double>(politics["outMult"])[4 * BuildingMetrics.StateOf(b) + cls] == 0;
        }

        static JObject Employment(NativeWorld w, JObject scratch, int groups, int states)
        {
            int buildings = ((JArray)w.State["buildings"]).Count;
            if (scratch["emp"] is JObject emp && Scalar.OptionalInteger(emp["nB"]) == buildings &&
                (emp.Annotation<NativeLabour.Staffing>()?.Jobs?.Length ?? (emp["J"] as JArray)?.Count) == groups) return emp;
            var fresh = new JObject { ["nB"] = buildings, ["J"] = new JArray(new double[groups]) };
            foreach (string key in new[] { "svNeed", "svGot", "crewNeed", "crewGot" })
                fresh[key] = new JArray(new double[states]);
            foreach (string key in new[] { "need", "full", "req", "got", "cut" })
                fresh[key] = new JArray(new object[buildings]);
            fresh["lay"] = new JArray(new int[buildings]);
            scratch["emp"] = fresh;
            return fresh;
        }

        public static void Pay(NativeWorld w, JArray reasons, JObject scratch)
        {
            var state = w.State;
            var l = state["labour"];
            var h = state["households"];
            var cash = w.Column<double>(h["cash"]);
            var income = w.Column<double>(h["incomeAcc"]);
            var hired = w.Column<double>(l["hired"]);
            var from = w.Column<double>(l["from"]);
            int states = Scalar.Integer(state["dims"]["nStates"]), n = cash.Length / states;
            var emp = Employment(w, scratch, cash.Length, states);
            var plan=emp.Annotation<NativeLabour.Staffing>();
            var buildings = (JArray)state["buildings"];
            var politics=state["politics"] as JObject;
            var classes=politics?["typeCls"];
            var multiplier=politics==null?null:w.Column<double>(politics["outMult"]);
            var wageBase=state["fiscal"] is JObject && state["flows"]?["wageBase"] is JObject marker
                ? w.Column<double>(marker) : null;

            // Donor shares per group, built lazily (labour.hired / labour.from do not change during payroll).
            int slots = hired.Length;
            var donorFirst = t_donorFirst;
            var donorCount = t_donorCount;
            if (donorFirst == null || donorFirst.Length < slots)
            {
                t_donorFirst = donorFirst = new int[slots];
                t_donorCount = donorCount = new int[slots];
            }
            for (int i = 0; i < donorFirst.Length; i++) donorFirst[i] = -1;
            var donorQ = t_donorQ ?? (t_donorQ = new int[64]);
            var donorShare = t_donorShare ?? (t_donorShare = new double[64]);
            int used = 0;

            for (int i = 0; i < buildings.Count; i++)
            {
                var b = (JObject)buildings[i];
                if (!(plan?.Flags?[i].Active??Active(b))) continue;
                int s = BuildingMetrics.StateOf(b);
                if(multiplier!=null && multiplier[4*s+(Scalar.OptionalInteger(classes[BuildingMetrics.KindOf(b)])??3)]==0)continue;
                var lines = plan?.Lines[i] ?? NativeLabour.Staff(w,b);
                double total = 0;
                var payroll=new NativeMoney.Payroll(w,b,i,cash,income);
                double plantWage=lines.Length==0?0:Scalar.Real(b["wage"]);
                var staffing = lines.Length == 0 ? null : b["emp"];
                int rowBase = s * n;
                for (int k = 0; k < lines.Length; k++)
                {
                    double amount = Ledger.Simulation.Employment.At(staffing,k) * plantWage * lines[k].Ladder;
                    if (!(amount > 0)) continue;
                    int g = rowBase + lines[k].Profession;
                    int first = donorFirst[g];
                    if (first < 0)
                    {
                        first = used;
                        double hg = hired[g];
                        if (hg > 0)
                        {
                            if (donorQ.Length < used + n)
                            {
                                int size = Math.Max(donorQ.Length * 2, used + n);
                                Array.Resize(ref donorQ, size);
                                Array.Resize(ref donorShare, size);
                                t_donorQ = donorQ;
                                t_donorShare = donorShare;
                            }
                            int row = g * n;
                            for (int q = 0; q < n; q++)
                            {
                                double workers = from[row + q];
                                if (!(workers > 0)) continue;
                                donorQ[used] = q;
                                donorShare[used] = workers / hg;
                                used++;
                            }
                        }
                        donorFirst[g] = first;
                        donorCount[g] = used - first;
                    }
                    int count = donorCount[g];
                    if (count == 0) payroll.Transfer(g, amount);
                    else
                        for (int j = first, end = first + count; j < end; j++)
                            payroll.Transfer(rowBase + donorQ[j], amount * donorShare[j]);
                    total += amount;
                }
                payroll.Finish();
                var acct = b["acct"];
                WeeklyAccount.Put(acct, WeeklyAccount.Field.Wages, WeeklyAccount.Read(acct,WeeklyAccount.Field.Wages) + total);
                if(wageBase!=null && total>0)wageBase[s]+=total;
                else NativeMoney.NoteIncome(w, 0, s, total);
            }

            var svc = w.Column<double>(h["svcHired"]);
            Array.Clear(svc, 0, svc.Length);
            // Both household budget passes consume the same service payments.
            // Keep the standalone stage's JSON output for fixtures.
            double[] servicePay=null;
            JArray paid=null;
            if(w.LiveAccounts)
            {
                if(!(scratch["lab"] is JObject))
                    scratch["lab"]=new JObject { ["coOwn"]=w.AddColumn(new double[states]) };
                servicePay=new double[cash.Length];
                scratch["lab"]["svcPaid"]=w.AddColumn(servicePay);
            }
            else
            {
                if (!(scratch["lab"] is JObject lab) || !(lab["svcPaid"] is JArray old) || old.Count != cash.Length)
                    scratch["lab"] = new JObject { ["coOwn"] = new JArray(new double[states]) };
                paid=new JArray(new double[cash.Length]);
                scratch["lab"]["svcPaid"]=paid;
            }
            Professions(l["profIds"], out _, out int sv, out _);
            if (sv < 0) return;
            var want = w.Column<double>(h["svcWant"]);
            var employed = w.Column<double>(h["employed"]);
            var jobless = w.Column<double>(h["jobless"]);
            var wage = w.Column<double>(l["wage"]);
            for (int s = 0; s < states; s++)
            {
                int g = s * n + sv;
                double need = plan?.ServantNeed?[s]??Scalar.Real(emp["svNeed"][s]), fill = need > 0 ? (plan?.ServantGot?[s]??Scalar.Real(emp["svGot"][s])) / need : 1;
                double wg = wage[g];
                for (int ge = s * n; ge < (s + 1) * n; ge++)
                {
                    if (!(want[ge] > 0)) continue;
                    double workers = fill * want[ge], available = Math.Max(0, cash[ge]);
                    if (workers * wg > available)
                    {
                        double cut = workers - available / wg;
                        workers -= cut;
                        employed[g] -= cut;
                        hired[g] -= cut;
                        from[g * n + sv] -= cut;
                        jobless[s] += cut;
                    }
                    svc[ge] = workers;
                    if (!(workers > 0 && wg > 0)) continue;
                    double amount = workers * wg;
                    NativeMoney.Pay(w, NativeMoney.Households, ge, NativeMoney.Households, g, amount);
                    income[g] += amount;
                    if(servicePay!=null)servicePay[ge]=amount;else NativeWorld.Put(paid,ge,amount);
                    NativeMoney.NoteIncome(w, 0, s, amount);
                }
            }
        }

        public static void Update(NativeWorld w, JArray reasons, JObject scratch)
        {
            var l = w.State["labour"];
            Professions(l["profIds"], out int n, out int sv, out int cap);
            var wage = w.Column<double>(l["wage"]);
            var wp = NativeLabour.Parameters(w)["WP"];
            var num = new double[wage.Length];
            var den = new double[wage.Length];
            var types = w.Data["buildings"];
            // Strikes suspend pay but leave the employer in the private wage index.
            var plan=scratch?["emp"]?.Annotation<NativeLabour.Staffing>();
            var buildings=(JArray)w.State["buildings"];
            if(plan!=null && plan.Lines.Length!=buildings.Count)plan=null;
            var paid=new bool[n];
            for(int p=0;p<n;p++)paid[p]=p!=sv && Scalar.Integer(wp[p])!=0;
            for(int i=0;i<buildings.Count;i++)
            {
                var b=(JObject)buildings[i];
                if(plan?.Flags!=null)
                {
                    if(!plan.Flags[i].Active || plan.Flags[i].Public)continue;
                }
                else
                {
                    if (!Active(b) || Scalar.OptionalInteger(b["ownerType"]) == Treasury) continue;
                    int? index = Scalar.OptionalInteger(types?["index"]?[BuildingMetrics.KindOf(b)]);
                    if (index.HasValue && Scalar.OptionalFlag(types["rows"][index.Value]["public"]) == true) continue;
                }
                var lines = plan?.Lines[i] ?? NativeLabour.Staff(w,b);
                var employment=b["emp"];
                int start=BuildingMetrics.StateOf(b)*n;
                double baseWage=Scalar.Real(b["wage"]);
                for (int k = 0; k < lines.Length; k++)
                {
                    int p = lines[k].Profession;
                    double staff = Ledger.Simulation.Employment.At(employment,k);
                    if (!(staff > 0) || !paid[p]) continue;
                    int g = start+p;
                    num[g] += staff * baseWage * lines[k].Ladder;
                    den[g] += staff;
                }
            }
            for (int g = 0; g < wage.Length; g++)
                if (den[g] > 0) wage[g] = num[g] / den[g];
            if (sv < 0) return;
            var emp = Employment(w, scratch, wage.Length, wage.Length / n);
            var month = w.Column<double>(l["wageMonth"]);
            var noted = w.Column<double>(l["noted"]);
            var supply = new NativeLabour.WorkerSupply(w);
            for (int s = 0; s < wage.Length / n; s++)
            {
                int g = s * n + sv;
                double old = wage[g], need = plan?.ServantNeed?[s]??Scalar.Real(emp["svNeed"][s]), workers = supply.At(s,sv);
                double target = LabourWages.TargetWage(old, need, workers);
                double value = target > old ? old + .25 * (target - old) : target;
                if (cap >= 0 && wage[s * n + cap] > 0) value = Math.Min(value, Math.Max(1.5 * wage[s * n + cap], old));
                wage[g] = value = Math.Max(value, .99 * month[g]);
                if (noted[g] > 0 ? Math.Abs(value / noted[g] - 1) >= .05 : value > 0)
                {
                    new ReportEvent { Kind="wage", Actor=((JValue)w.Data["states"]["rows"][s]["id"]).Value,
                        Act=value>=noted[g]?"rise":"fall", Target="profession", Item="servants", Amount=value,
                        A=need, B=workers }.Emit(reasons,Scalar.Integer(w.State["week"]));
                    noted[g] = value;
                }
            }
        }

        static double PrivateFraction(JObject b)
        {
            if (!(b["shares"] is JArray shares) || shares.Count <= 1) return Scalar.OptionalInteger(b["ownerType"]) == Treasury ? 0 : 1;
            double owned = 0, all = 0;
            foreach (var share in shares)
            {
                double lv = Scalar.Real(share["lv"]);
                all += lv;
                if (Scalar.Integer(share["type"]) == Treasury)
                {
                    var holder = share["heldBy"];
                    if (holder == null || holder.Type == JTokenType.Null) owned += lv;
                }
            }
            return 1 - (all > 0 ? owned / all : 0);
        }

        public static void Records(NativeWorld w, JArray reasons, JObject scratch, bool monthEnd)
        {
            var state = w.State;
            var l = state["labour"];
            int week=Scalar.Integer(state["week"]);
            var va = w.Column<double>(l["vaMonth"]);
            var wb = w.Column<double>(l["wbMonth"]);
            foreach (JObject b in state["buildings"])
            {
                if (BuildingMetrics.Plot(b)) continue;
                if (Scalar.OptionalFlag(b["closed"]) != true)
                {
                    double fraction = PrivateFraction(b);
                    if (fraction > 0)
                    {
                        int s = BuildingMetrics.StateOf(b);
                        var acct = b["acct"];
                        double wages = WeeklyAccount.Read(acct,WeeklyAccount.Field.Wages);
                        va[s] += (WeeklyAccount.Read(acct,WeeklyAccount.Field.Profit) + wages) * fraction;
                        wb[s] += wages * fraction;
                    }
                }
                if (!monthEnd || !(b["emp"] is JArray staff)) continue;
                double employed = Ledger.Simulation.Employment.Sum(staff);
                double excess=BuildingMetrics.Read(b,BuildingMetrics.Field.Excess)??0;
                double quit=BuildingMetrics.Read(b,BuildingMetrics.Field.Quit)??0;
                if(excess>1e-9)
                    new ReportEvent { Kind="fire",Actor=((JValue)b["id"]).Value,Act="excess",Amount=excess,A=employed }.Emit(reasons,week);
                if(quit>1e-9)
                    new ReportEvent { Kind="fire",Actor=((JValue)b["id"]).Value,Act="quit",Amount=quit,A=employed }.Emit(reasons,week);
                double poached=BuildingMetrics.Read(b,BuildingMetrics.Field.Poached)??0;
                if(poached>1e-9)
                    new ReportEvent { Kind="poach",Actor=((JValue)b["id"]).Value,Act="poach",Amount=poached,
                        A=Scalar.Real(b["wage"]),B=BuildingMetrics.Read(b,BuildingMetrics.Field.From)??0 }.Emit(reasons,week);
                for(int slot=0;slot<5;slot++)BuildingMetrics.Put(b,(BuildingMetrics.Field)slot,0);
            }
            if (!monthEnd) return;
            var jobless = w.Column<double>(state["households"]["jobless"]);
            var states = w.Data["states"]["rows"];
            if (l["plotIn"] is JObject)
            {
                var enter = w.Column<double>(l["plotIn"]);
                var leave = w.Column<double>(l["plotOut"]);
                var quit = w.Column<double>(l["plotQuit"]);
                var wage = w.Column<double>(l["plotWage"]);
                for (int s = 0; s < va.Length; s++)
                {
                    if (enter[s] > 1e-9) new ReportEvent { Kind="plots",Actor=((JValue)states[s]["id"]).Value,
                        Act="absorb",Amount=enter[s],A=jobless[s],B=wage[s],C=quit[s] }.Emit(reasons,week);
                    if (leave[s] > 1e-9) new ReportEvent { Kind="plots",Actor=((JValue)states[s]["id"]).Value,
                        Act="leave",Amount=leave[s],A=jobless[s],B=wage[s] }.Emit(reasons,week);
                    enter[s] = leave[s] = quit[s] = 0;
                }
            }
            Professions(l["profIds"], out int nProf, out int sv, out _);
            int months = Scalar.Integer(l["months"]);
            var va12 = w.Column<double>(l["va12"]);
            var wb12 = w.Column<double>(l["wb12"]);
            var hired = w.Column<double>(l["hired"]);
            var previous = sv >= 0 ? w.Column<double>(l["svLast"]) : null;
            var alerts = (JArray)state["alerts"];
            for (int s = 0; s < va.Length; s++)
            {
                va12[s] = months == 0 ? va[s] : va12[s] + (va[s] - va12[s]) / 12;
                wb12[s] = months == 0 ? wb[s] : wb12[s] + (wb[s] - wb12[s]) / 12;
                va[s] = wb[s] = 0;
                if (sv < 0) continue;
                double last = previous[s], now = hired[s * nProf + sv];
                if (last > 0 && now <= .9 * last)
                {
                    new ReportEvent { Kind="fire",Actor=((JValue)states[s]["id"]).Value,Act="dismiss",
                        Target="profession",Item="servants",Amount=last-now,A=last }.Emit(reasons,week);
                    if (now <= .75 * last && last - now >= .05) alerts.Add(new JObject
                        { ["week"] = state["week"], ["kind"] = "servants-dismissed", ["state"] = states[s]["id"], ["amount"] = last - now });
                }
                previous[s] = now;
            }
            NativeAllocation.Settle(w, reasons, scratch);
            l["months"] = months + 1;
            var labour = w.Column<double>(state["households"]["labour"]);
            var nation = w.Column<int>(state["states"]["nation"]);
            var unemployment = w.Column<double>(l["unemp"]);
            var jobs = new double[unemployment.Length];
            var workers = new double[unemployment.Length];
            for (int s = 0; s < nation.Length; s++)
            {
                int owner = nation[s];
                if ((uint)owner >= (uint)unemployment.Length) continue;
                jobs[owner] += jobless[s];
                workers[owner] += labour[s];
            }
            for (int n = 0; n < unemployment.Length; n++)
            {
                double rate = workers[n] > 0 ? jobs[n] / workers[n] : 0;
                if (rate >= .10 && unemployment[n] < .10) alerts.Add(new JObject
                    { ["week"] = state["week"], ["kind"] = "unemployment", ["nation"] = w.Data["nations"]["rows"][n]["id"], ["amount"] = rate });
                unemployment[n] = rate;
            }
        }
    }
}
```