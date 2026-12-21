#if !UNITY_5_3_OR_NEWER
using System;
using System.Collections.Generic;
using System.Linq;
using System.Globalization;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        double[] WalkSeries(string field,int i) =>
            (Series(field,i,5)?["values"]?[0] as JArray??new JArray()).Select(x=>(double?)x??0).ToArray();
        static double WalkRelative(double[] a) => a.Length>=2 && a[0]>0?a[a.Length-1]/a[0]-1:0;
        static double WalkLog(double[] a) => a.Length>=2 && a[0]>0 && a[a.Length-1]>0?Math.Log(a[a.Length-1]/a[0]):0;

        void WalkChanges(int i,JObject trail)
        {
            double dd=WalkRelative(WalkSeries("demand",i)),ds=WalkRelative(WalkSeries("supply",i));
            if(Math.Abs(dd)>=.05) WhyAlso(trail).Add(WhyLink(WhyWeek,"demand",
                $"Buyers want {WalkPct(Math.Abs(dd))} {(dd>0?"more":"less")} than 4 weeks ago",dd,"pct",null));
            if(Math.Abs(ds)>=.05) WhyAlso(trail).Add(WhyLink(WhyWeek,"supply",
                $"Supply {WalkPct(Math.Abs(ds))} {(ds>0?"higher":"lower")} than 4 weeks ago",ds,"pct",null));
        }

        void WalkNear(int s,int g,JObject trail)
        {
            int i=WalkCell(s,g);
            string sid=WalkState(s),gid=WalkGood(g),reference=$"explain:price:{sid}:{gid}";
            var d=WalkSeries("demand",i);
            var supply=WalkSeries("supply",i);
            var imports=WalkSeries("shippedIn",i);
            double dd=WalkLog(d),ds=WalkLog(supply),total=Math.Abs(dd)+Math.Abs(ds);
            trail["stop"]="start";
            if(d.Length<2 || supply.Length<2 || (Math.Abs(WalkRelative(d))<.05 && Math.Abs(WalkRelative(supply))<.05) || !(total>0))
            {
                StepLink(trail,"scales","Near its normal price; little change in 4 weeks",null,"word",reference);
                trail["stop"]="start";
                return;
            }
            bool demand=Math.Abs(dd)>=Math.Abs(ds);
            string dLabel=dd>0?"Buyers want more":"Buyers want less",sLabel=ds>0?"Supply rose":"Supply fell";
            double second=demand?ds:dd;
            if(Math.Abs(second)/total>=.2 && Math.Abs(second)>=.05)
                WhyAlso(trail).Add(WhyLink(WhyWeek,demand?"supply":"demand",demand?sLabel:dLabel,second,"pct",null));
            if(demand)
            {
                StepLink(trail,"demand",dLabel,d.Last()-d.First(),"qty",reference);
                trail["stop"]="start";
                return;
            }
            double made=(supply.Last()-imports.LastOrDefault())-(supply.First()-imports.FirstOrDefault());
            double shipped=imports.LastOrDefault()-imports.FirstOrDefault();
            if(ds>0)
            {
                bool trade=shipped>0 && shipped>=made;
                StepLink(trail,trade?"trade":"gear-run",trade?"More shipped in":"More made here",trade?shipped:made,"qty",null);
                trail["stop"]="start";
                return;
            }
            JArray Records(string kind) => Journal?.Reasons(new[]{kind},WhyWeek-4,200)??new JArray();
            if(shipped<0 && (Math.Abs(shipped)>=Math.Abs(made) || made>=0))
            {
                var rec=Records("trade").OfType<JObject>().FirstOrDefault(r=>
                    (string)r["act"] is "stop" or "cut" or "blocked" && (string)r["target"]?["id"]==gid && (string)r["where"]?["to"]==sid);
                if(rec!=null)
                {
                    bool blocked=(string)rec["act"]=="blocked";
                    WalkAdd(trail,WhyRec(rec,blocked?"barred-gate":"trade","Imports "+rec["act"]));
                    trail["stop"]=blocked?"decision":"event";
                }
                else
                {
                    StepLink(trail,"trade","Less shipped in",shipped,"qty",null);
                    trail["stop"]="start";
                }
                return;
            }
            var records=Records("produce").OfType<JObject>().ToList();
            var recipes=Recipes.Shared(NativeData.Tables(t));
            var b=w["buildings"].OfType<JObject>().FirstOrDefault(x=>(int)x["state"]==s &&
                recipes.ForBuilding(x).Outputs.Any(o=>!o.IsService && o.Index==g) &&
                records.Any(r=>(string)r["actor"]?["id"]==(string)x["id"] && (string)r["act"] is "cut" or "short"));
            if(b==null)
            {
                StepLink(trail,"gear-short","Less made here",made<0?made:supply.Last()-supply.First(),"qty",null);
                trail["stop"]="start";
                return;
            }
            var cause=records.First(r=>(string)r["actor"]?["id"]==(string)b["id"]);
            if(!WalkAdd(trail,WhyRec(cause,"gear-short",WalkName(b)+": "+cause["act"]))) return;
            int input=(string)cause["act"]=="short" && (string)cause["target"]?["type"]=="good"?
                WhyIndex("goods",cause["target"]["id"]):-1;
            if(input>=0 && input!=g) WalkPrice(s,input,trail);
            else trail["stop"]="event";
        }
    }
}
#endif
