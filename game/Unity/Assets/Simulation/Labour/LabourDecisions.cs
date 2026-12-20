using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class LabourDecisions
    {
        const double Eps = 1e-12;
        const double FullMargin = .25, FireCap = .03, WageStep = .10, HireMargin = .15;
        const int Cool = 4, NoHire = 4, NewAge = 13;

        public static double StaffTarget(double margin, double full) =>
            full * Math.Min(1, Math.Max(0, margin / FullMargin));

        public static double StaffStep(double staff, double target, double full) =>
            Math.Min(Math.Max(.25 * (target - staff), -FireCap * staff), .05 * staff + .005 * full);

        // Only active buildings appear in packet.rows, in dense building order.
        // The first construction sector snapshots national wages once, including
        // every preceding private wage adjustment. The callback sees those patches.
        public static JObject Decide(JObject packet, Func<JArray,double[]> nationMean = null)
        {
            int week = (int)packet["week"];
            bool test = (bool)packet["test"];
            double[] means = null;
            var patches = new JArray();
            var reasons = new JArray();
            double maxStep = 0;
            int coolBreaks = 0;
            foreach (JObject row in packet["rows"])
            {
                int cool = Math.Max(0, ((int?)row["cool"] ?? 0) - 1);
                int wait = Math.Max(0, ((int?)row["hireWait"] ?? 0) - 1);
                var fields = new JObject { ["cool"] = cool, ["hireWait"] = wait };
                var patch = new JObject { ["b"] = row["b"], ["fields"] = fields, ["cut"] = null };
                var emp = (JArray)row["emp"];
                var need = (JArray)row["need"];
                var full = (JArray)row["full"];
                var req = new double[full.Count];
                if (row["ladder"] != null)
                {
                    double ladder = (double)row["ladder"], pay = (double)row["stateWage"];
                    if (row["meanIndex"] != null)
                    {
                        int index = (int)row["meanIndex"];
                        if (nationMean != null)
                        {
                            means ??= nationMean(patches);
                            if (means[index] > 0) pay = means[index];
                        }
                        else if ((bool?)packet["native"] == true)
                            throw new InvalidOperationException("Construction wages require national means");
                        else patch["reference"] = JObject.FromObject(new { index, ladder });
                    }
                    if (pay > 0 && ladder > 0) fields["wage"] = pay / ladder;
                    fields["floorWk"] = null;
                    for (int i = 0; i < full.Count; i++)
                        req[i] = Math.Max(0, Math.Min((double)need[i] - (double)emp[i], .1 * (double)full[i]));
                    patch["req"] = new JArray(req);
                    patches.Add(patch);
                    continue;
                }

                double total = 0, capacity = 0, required = 0;
                for (int i = 0; i < full.Count; i++)
                {
                    total += (double)emp[i];
                    capacity += (double)full[i];
                    required += (double)need[i];
                }
                var actor = new JObject { ["type"]="building", ["id"]=row["id"] };
                double fill = required > 0 ? total / required : 1;
                double wage = (double)row["wage"], floor = (double)row["floor"];
                double m = (double)row["m"], reserve = (double)row["res"], rho = (double)row["rho"];
                int failed = (int?)row["hireFail"] ?? 0;
                void SetWage(double next, string act)
                {
                    if (act != "floor")
                    {
                        if (wage > 0) maxStep = Math.Max(maxStep,Math.Abs(next/wage - 1));
                        if (week - ((int?)row["wageWk"] ?? -1000000000) < Cool) coolBreaks++;
                        fields["wageWk"] = week;
                    }
                    fields["wage"] = wage = next;
                    reasons.Add(new JObject { ["kind"]="wage", ["actor"]=actor, ["act"]=act, ["amount"]=next,
                        ["because"]=new JArray(Factor("margin",m),Factor("reserve_share",reserve),Factor("rho",rho),
                            Factor("fill",fill),Factor("hire_failed",failed)) });
                }
                fields["floorWk"] = floor;
                if (wage < floor - Eps) SetWage(floor,"floor");
                var dm = row["dm"];
                m = (double)dm["m"];
                if ((bool)dm["under"])
                {
                    fields["revE"] = .05 * (double)dm["rev"];
                    fields["costE"] = .05 * (double)dm["cost"];
                }
                bool subsidy = (bool)row["subsidised"];
                if (subsidy) m = Math.Max(m,HireMargin);
                double rev = (double)row["rev"], cost = (double)row["cost"];
                double margin = (bool)row["pm"] ? m : subsidy ? 1 : rev > 0 ? (rev-cost)/rev : -1;
                bool unpaid = (int?)row["coverShortWk"] == week-1 && !subsidy;
                double sold = (double)row["sold"];
                fields["idleSales"] = Math.Max(0,StaffTarget(margin,1)-sold);
                double levels = (double?)row["grewLv"] ?? 0;
                double newShare = week - (int?)row["grewWeek"] < NewAge && levels > 0
                    ? Math.Min(1,levels/Math.Max((double)row["capacity"],levels)) : 0;
                var pin = row["tau"];
                bool hold = pin?.Type == JTokenType.String && (string)pin == "hold";
                bool numeric = pin?.Type == JTokenType.Integer || pin?.Type == JTokenType.Float;
                var cuts = new double[full.Count];
                double released = 0;
                for (int i = 0; i < full.Count; i++)
                {
                    double current = (double)emp[i], max = (double)full[i];
                    double target = hold ? current : numeric ? (double)pin * max : Math.Min(StaffTarget(margin,max),sold*max);
                    double delta = unpaid ? -FireCap*current : StaffStep(current,Math.Max(target,newShare*max),max);
                    if (delta < 0) { cuts[i] = -delta; released += -delta; }
                    else if (wait == 0) req[i] = Math.Max(0,Math.Min(delta,max-current));
                }
                if (released > Eps)
                {
                    patch["cut"] = new JArray(cuts);
                    bool sales = sold < 1 && sold * FullMargin < margin;
                    reasons.Add(new JObject { ["kind"]="fire", ["actor"]=actor, ["act"]="layoff", ["amount"]=released,
                        ["because"]=new JArray(unpaid ? Factor("unpaid_cover",1) : sales ? Factor("sales",sold) : Factor("expected_margin",margin),
                            Factor("reserve_share",reserve),Factor("margin",m)) });
                }
                patch["req"] = new JArray(req);
                patches.Add(patch);
                if (unpaid)
                {
                    fields["hireWait"] = NoHire;
                    fields["cool"] = Cool;
                    continue;
                }
                int age = week - ((int?)row["opened"] ?? -52);
                if (age < 2 || cool != 0) continue;
                if (m <= .10)
                {
                    if (reserve < .5 && age >= NewAge && rho >= 1.2 &&
                        wage*(1-WageStep) >= floor-Eps && (test || fill >= .95))
                    {
                        SetWage(wage*(1-WageStep),"fall");
                        fields["cool"] = Cool;
                    }
                    continue;
                }
                double employed = capacity > 0 ? total/capacity : 1;
                bool vacancy = test ? rho <= .90 || (failed == 1 && employed < .5)
                    : ((int?)row["vacWk"] ?? 0) >= 4 && employed < .5;
                if (m >= .20 && m - WageStep * (double)dm["wageShare"] >= HireMargin && vacancy)
                {
                    SetWage(wage*(1+WageStep),"rise");
                    fields["cool"] = Cool;
                    fields["hireWait"] = 0;
                    fields["vacWk"] = 0;
                }
            }
            return new JObject { ["rows"]=patches, ["reasons"]=reasons,
                ["wk"]=JObject.FromObject(new { maxStep, coolBreaks, overCap=0, splitErr=0 }) };
        }

        static JObject Factor(string factor, double value) => new JObject { ["factor"]=factor, ["value"]=value };
    }
}
