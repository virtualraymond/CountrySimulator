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

        static int Profession(JToken ids,string name)
        {
            int i=0;
            foreach(var id in ids){if((string)id==name)return i;i++;}
            return -1;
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
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.WageGroups, cash.Length);
            var emp = Employment(w, scratch, cash.Length, states);
            var plan=emp.Annotation<NativeLabour.Staffing>();
            // Consume once, before servant affordability can edit the matrix.
            var offsets=plan!=null && plan.OriginCount>0?plan.OriginStart:null;
            if(plan!=null)plan.OriginCount=0;
            var buildings = (JArray)state["buildings"];
            var politics=state["politics"] as JObject;
            var classes=politics?["typeCls"];
            var multiplier=politics==null?null:w.Column<double>(politics["outMult"]);
            var wageBase=state["fiscal"] is JObject && state["flows"]?["wageBase"] is JObject marker
                ? w.Column<double>(marker) : null;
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
                for (int k = 0; k < lines.Length; k++)
                {
                    double amount = Ledger.Simulation.Employment.At(b["emp"],k) * plantWage * lines[k].Ladder;
                    if (!(amount > 0)) continue;
                    int g = s * n + lines[k].Profession;
                    bool allocated = false;
                    if (hired[g] > 0)
                        for(int j=offsets?[g]??0,end=offsets?[g+1]??n;j<end;j++)
                        {
                            int q=offsets==null?j:plan.OriginIndex[j];
                            double workers = from[g * n + q];
                            if (!(workers > 0)) continue;
                            payroll.Transfer(s*n+q, amount * (workers / hired[g]));
                            allocated = true;
                        }
                    if (!allocated) payroll.Transfer(g, amount);
                    total += amount;
                }
                payroll.Finish();
                WeeklyAccount.Put(b["acct"], WeeklyAccount.Field.Wages, WeeklyAccount.Read(b["acct"],WeeklyAccount.Field.Wages) + total);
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
            int sv = Profession(l["profIds"], "servants");
            if (sv < 0) return;
            var want = w.Column<double>(h["svcWant"]);
            var employed = w.Column<double>(h["employed"]);
            var jobless = w.Column<double>(h["jobless"]);
            var wage = w.Column<double>(l["wage"]);
            for (int s = 0; s < states; s++)
            {
                int g = s * n + sv;
                double need = plan?.ServantNeed?[s]??Scalar.Real(emp["svNeed"][s]), fill = need > 0 ? (plan?.ServantGot?[s]??Scalar.Real(emp["svGot"][s])) / need : 1;
                for (int ge = s * n; ge < (s + 1) * n; ge++)
                {
                    if (!(want[ge] > 0)) continue;
                    double workers = fill * want[ge], available = Math.Max(0, cash[ge]);
                    if (workers * wage[g] > available)
                    {
                        double cut = workers - available / wage[g];
                        workers -= cut;
                        employed[g] -= cut;
                        hired[g] -= cut;
                        from[g * n + sv] -= cut;
                        jobless[s] += cut;
                    }
                    svc[ge] = workers;
                    if (!(workers > 0 && wage[g] > 0)) continue;
                    double amount = workers * wage[g];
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
            var ids = (JArray)l["profIds"];
            int sv = Profession(ids, "servants"), cap = Profession(ids, "hands"), n = ids.Count;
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
                all += Scalar.Real(share["lv"]);
                if (Scalar.Integer(share["type"]) == Treasury && (share["heldBy"] == null || share["heldBy"].Type == JTokenType.Null))
                    owned += Scalar.Real(share["lv"]);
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
                        double wages = WeeklyAccount.Read(b["acct"],WeeklyAccount.Field.Wages);
                        va[s] += (WeeklyAccount.Read(b["acct"],WeeklyAccount.Field.Profit) + wages) * fraction;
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
            var ids = (JArray)l["profIds"];
            int sv = Profession(ids, "servants"), months = Scalar.Integer(l["months"]);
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
                double last = previous[s], now = hired[s * ids.Count + sv];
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
