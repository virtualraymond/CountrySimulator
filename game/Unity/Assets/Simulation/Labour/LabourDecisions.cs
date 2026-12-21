using System;
using System.Collections.Generic;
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
            return Decide(week,test,(bool?)packet["native"]==true,Inputs((JArray)packet["rows"]),nationMean);
        }

        internal sealed class Input
        {
            internal int Index;
            internal JObject Building;
            internal JArray PreviewEmployment;
            internal double[] Full, Need, Request, Cut, Employed;
            internal int? MeanIndex;
            internal double? Ladder;
            internal double StateWage,Margin,Reserve,Rho,Floor,Revenue,Cost,Sold;
            internal bool Pinned,Subsidised,Under;
            internal double DecisionMargin,DecisionRevenue,DecisionCost,WageShare;
            internal JToken Tau;

            internal void Release()
            {
                Index=0; Building=null; PreviewEmployment=null; Tau=null;
                Full=Need=Request=Cut=Employed=null;
                MeanIndex=null; Ladder=null;
                StateWage=Margin=Reserve=Rho=Floor=Revenue=Cost=Sold=0;
                Pinned=Subsidised=Under=false;
                DecisionMargin=DecisionRevenue=DecisionCost=WageShare=0;
            }
        }

        static IEnumerable<Input> Inputs(JArray rows)
        {
            foreach (JObject r in rows)
            {
                var x=new Input {
                    Index=(int)r["b"], Building=r, Full=r["full"].ToObject<double[]>(), Need=r["need"].ToObject<double[]>(),
                    Ladder=(double?)r["ladder"], StateWage=(double?)r["stateWage"]??0, MeanIndex=(int?)r["meanIndex"]
                };
                if (!x.Ladder.HasValue)
                {
                    x.Floor=(double)r["floor"]; x.Margin=(double)r["m"]; x.Reserve=(double)r["res"];
                    x.Rho=(double)r["rho"]; x.Pinned=(bool)r["pm"]; x.Subsidised=(bool)r["subsidised"];
                    x.Revenue=(double)r["rev"]; x.Cost=(double)r["cost"]; x.Sold=(double)r["sold"]; x.Tau=r["tau"];
                    var dm=r["dm"];
                    x.DecisionMargin=(double)dm["m"]; x.Under=(bool)dm["under"];
                    x.DecisionRevenue=(double?)dm["rev"]??0; x.DecisionCost=(double?)dm["cost"]??0;
                    x.WageShare=(double?)dm["wageShare"]??0;
                }
                yield return x;
            }
        }

        internal static JObject Decide(int week,bool test,bool native,IEnumerable<Input> rows,Func<JArray,double[]> nationMean,bool apply=false,JArray live=null)
        {
            double[] means = null;
            var patches = new JArray();
            var reasons = new JArray();
            double maxStep = 0;
            int coolBreaks = 0;
            foreach (var row in rows)
            {
                var priorCool=row.Building["cool"];
                var priorWait=row.Building["hireWait"];
                int oldCool=(int?)priorCool??0,oldWait=(int?)priorWait??0;
                int cool=Math.Max(0,oldCool-1),wait=Math.Max(0,oldWait-1);
                var fields = apply ? row.Building : new JObject();
                // Newtonsoft already skips equivalent integer replacements.
                // Avoid allocating replacement tokens for settled counters.
                if(!apply || priorCool?.Type!=JTokenType.Integer || oldCool!=cool)fields["cool"]=cool;
                if(!apply || priorWait?.Type!=JTokenType.Integer || oldWait!=wait)fields["hireWait"]=wait;
                var patch = apply ? null : new JObject { ["b"] = row.Index, ["fields"] = fields, ["cut"] = null };
                void Number(string key,double value)
                {
                    if (apply && key=="revE") BuildingMetrics.Put(fields,BuildingMetrics.Field.Revenue,value);
                    else if (apply && key=="idleSales") BuildingMetrics.Put(fields,BuildingMetrics.Field.IdleSales,value);
                    else if (apply && key=="costE") BuildingMetrics.Put(fields,BuildingMetrics.Field.Cost,value);
                    else NativeWorld.Put(fields,key,value);
                }
                var emp = (JArray)row.Building["emp"];
                double Workers(int i)=>row.Employed!=null?row.Employed[i]:(double)emp[i];
                var need = row.Need;
                var full = row.Full;
                var req = row.Request ?? new double[full.Length];
                if (row.Ladder != null)
                {
                    double ladder = (double)row.Ladder, pay = (double)row.StateWage;
                    if (row.MeanIndex != null)
                    {
                        int index = (int)row.MeanIndex;
                        if (nationMean != null)
                        {
                            means ??= nationMean(patches);
                            if (means[index] > 0) pay = means[index];
                        }
                        else if (native)
                            throw new InvalidOperationException("Construction wages require national means");
                        else patch["reference"] = new JObject { ["index"]=index, ["ladder"]=ladder };
                    }
                    if (pay > 0 && ladder > 0) Number("wage",pay / ladder);
                    if(apply)BuildingMetrics.ClearFloor(fields);
                    else fields["floorWk"] = null;
                    for (int i = 0; i < full.Length; i++)
                        req[i] = Math.Max(0, Math.Min((double)need[i] - Workers(i), .1 * (double)full[i]));
                    if (apply) row.Request=req;
                    else { patch["req"]=new JArray(req); patches.Add(patch); }
                    continue;
                }

                double total = 0, capacity = 0, required = 0;
                for (int i = 0; i < full.Length; i++)
                {
                    total += Workers(i);
                    capacity += (double)full[i];
                    required += (double)need[i];
                }
                JObject Actor() => new JObject { ["type"]="building", ["id"]=row.Building["id"] };
                double fill = required > 0 ? total / required : 1;
                double wage = (double)row.Building["wage"], floor = (double)row.Floor;
                double m = (double)row.Margin, reserve = (double)row.Reserve, rho = (double)row.Rho;
                int failed = (int?)row.Building["hireFail"] ?? 0;
                void SetWage(double next, string act)
                {
                    if (act != "floor")
                    {
                        if (wage > 0) maxStep = Math.Max(maxStep,Math.Abs(next/wage - 1));
                        if (week - ((int?)row.Building["wageWk"] ?? -1000000000) < Cool) coolBreaks++;
                        fields["wageWk"] = week;
                    }
                    Number("wage",wage = next);
                    if(live!=null)
                        new ReportEvent { Kind="wage",Actor=(row.Building["id"] as JValue)?.Value,Act=act,Amount=next,
                            A=m,B=reserve,C=rho,D=fill,E=failed }.Emit(live,week);
                    else reasons.Add(new JObject { ["kind"]="wage", ["actor"]=Actor(), ["act"]=act, ["amount"]=next,
                        ["because"]=new JArray(Factor("margin",m),Factor("reserve_share",reserve),Factor("rho",rho),
                            Factor("fill",fill),Factor("hire_failed",failed)) });
                }
                if(apply)BuildingMetrics.Put(fields,BuildingMetrics.Field.Floor,floor);
                else Number("floorWk",floor);
                if (wage < floor - Eps) SetWage(floor,"floor");
                m = (double)row.DecisionMargin;
                if ((bool)row.Under)
                {
                    Number("revE",.05 * (double)row.DecisionRevenue);
                    Number("costE",.05 * (double)row.DecisionCost);
                }
                bool subsidy = (bool)row.Subsidised;
                if (subsidy) m = Math.Max(m,HireMargin);
                double rev = (double)row.Revenue, cost = (double)row.Cost;
                double margin = (bool)row.Pinned ? m : subsidy ? 1 : rev > 0 ? (rev-cost)/rev : -1;
                bool unpaid = (int?)row.Building["coverShortWk"] == week-1 && !subsidy;
                double sold = (double)row.Sold;
                Number("idleSales",Math.Max(0,StaffTarget(margin,1)-sold));
                double levels = (double?)row.Building["grewLv"] ?? 0;
                double newShare = week - (int?)row.Building["grewWeek"] < NewAge && levels > 0
                    ? Math.Min(1,levels/Math.Max((double)row.Building["capacity"],levels)) : 0;
                var pin = row.Tau;
                bool hold = pin?.Type == JTokenType.String && (string)pin == "hold";
                bool numeric = pin?.Type == JTokenType.Integer || pin?.Type == JTokenType.Float;
                double[] cuts = null;
                double released = 0;
                for (int i = 0; i < full.Length; i++)
                {
                    double current = Workers(i), max = (double)full[i];
                    double target = hold ? current : numeric ? (double)pin * max : Math.Min(StaffTarget(margin,max),sold*max);
                    double delta = unpaid ? -FireCap*current : StaffStep(current,Math.Max(target,newShare*max),max);
                    if (delta < 0) { (cuts ??= new double[full.Length])[i] = -delta; released += -delta; }
                    else if (wait == 0) req[i] = Math.Max(0,Math.Min(delta,max-current));
                }
                if (released > Eps)
                {
                    if (apply) row.Cut=cuts; else patch["cut"] = new JArray(cuts);
                    bool sales = sold < 1 && sold * FullMargin < margin;
                    if(live!=null)
                        new ReportEvent { Kind="fire",Actor=(row.Building["id"] as JValue)?.Value,Act="layoff",Amount=released,
                            Block=unpaid?"unpaid_cover":sales?"sales":"expected_margin",A=unpaid?1:sales?sold:margin,
                            B=reserve,C=m }.Emit(live,week);
                    else reasons.Add(new JObject { ["kind"]="fire", ["actor"]=Actor(), ["act"]="layoff", ["amount"]=released,
                        ["because"]=new JArray(unpaid ? Factor("unpaid_cover",1) : sales ? Factor("sales",sold) : Factor("expected_margin",margin),
                            Factor("reserve_share",reserve),Factor("margin",m)) });
                }
                if (apply) row.Request=req;
                else { patch["req"]=new JArray(req); patches.Add(patch); }
                if (unpaid)
                {
                    fields["hireWait"] = NoHire;
                    fields["cool"] = Cool;
                    continue;
                }
                int age = week - ((int?)row.Building["opened"] ?? -52);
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
                    : (BuildingMetrics.Read(row.Building,BuildingMetrics.Field.Vacancies) ?? 0) >= 4 && employed < .5;
                if (m >= .20 && m - WageStep * (double)row.WageShare >= HireMargin && vacancy)
                {
                    SetWage(wage*(1+WageStep),"rise");
                    fields["cool"] = Cool;
                    fields["hireWait"] = 0;
                    BuildingMetrics.PutCount(fields,BuildingMetrics.Field.Vacancies,0);
                }
            }
            return new JObject { ["rows"]=patches, ["reasons"]=reasons,
                ["wk"]=new JObject { ["maxStep"]=maxStep, ["coolBreaks"]=coolBreaks, ["overCap"]=0, ["splitErr"]=0 } };
        }

        static JObject Factor(string factor, double value) => new JObject { ["factor"]=factor, ["value"]=value };
    }
}
