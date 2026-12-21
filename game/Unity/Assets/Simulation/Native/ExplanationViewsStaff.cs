#if !UNITY_5_3_OR_NEWER
using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeLabour
    {
        // Inspect one employer without writing next week's wage or staff to the campaign.
        internal static JObject StaffForecast(NativeWorld w,int index,JArray need,JArray employed)
        {
            var b=(JObject)w.State["buildings"][index];
            if(!(Employment.View(b["emp"]) is JArray staff) || staff.Count!=need.Count || b["wage"]==null)
            {
                w=w.Fork();
                b=(JObject)w.State["buildings"][index];
                b["emp"]=employed;
                b["wage"]??=0;
            }
            var row=new JObject { ["b"]=index,["need"]=need,["emp"]=employed };
            Signals(w,new JArray(row));
            row["tau"]=Pin(w,b)?["tau"];
            return row;
        }
    }

    public sealed partial class ExplanationViews
    {
        static (string word,string icon,string brief) StaffWords(string outlook) => outlook switch {
            "idle"=>("idle: no staff","gear-idle","idle"),
            "plot"=>("subsistence farming","plot",""),
            "public"=>("public: pays the state's going wage, hires to need","treasury","hiring"),
            "unpaid"=>("laying off: its owners could not pay last week","layoff","laying off"),
            "layoff"=>("laying off: the expected margin keeps fewer staff","layoff","laying off"),
            "raise"=>("hiring, and raising wages to fill its vacancies","hire","hiring"),
            "hiring"=>("hiring","hire","hiring"),
            "paused"=>("hiring paused","timer","hiring paused"),
            "staffed"=>("fully staffed","check",""),
            _=>("holding: the expected margin keeps no more staff","gauge","not hiring")
        };
        string StaffProf(int p) => (string)Row("professions",p)?["name"]??p.ToString();
        static JObject StaffFact(string key,string label,string icon,JToken value,string unit,string link=null)
        {
            var extra=StaffUnit(unit);
            if(link!=null) extra["link"]=link;
            return Info(key,label,icon,value,extra);
        }

        partial void Staff(string kind,string[] args,string id,ref JObject entry)
        {
            if(kind=="plots") { entry=StaffPlots(args[0],id);return; }
            if(kind=="typeret") { entry=StaffReturn(args,id);return; }
            if(kind!="bstaff" && kind!="bwage" && kind!="bmargin" && kind!="breserve") return;
            int index=Building(args);
            var b=(JObject)w["buildings"][index]; var a=WeeklyAccount.View(b["acct"]);
            string bid=(string)b["id"], name=StaffName(b);
            bool plot=StaffYes(b["plot"]), active=NativeLabour.IsActive(b);
            string note=plot?"Subsistence farming has no wage, margin or reserve: families eat what they grow.":null;
            double Num(string field,double fallback=0) => (double?)b[field]??fallback;
            JArray Links(params string[] keys) => plot?new JArray():new JArray(keys.Select(x=>x+":"+bid));
            var lines=new JArray();
            var jobs=plot ? new JArray() : NativeLabour.Lines(world,b);
            double cap=Math.Max(0,Num("capacity")),run=BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0;
            if(Num("moth")>0 && active)
            {
                double k=cap; cap=Math.Max(0,cap-Num("moth"));
                run=cap>0 ? Math.Min(1,run*k/cap) : 0;
            }
            var staff=Employment.View(b["emp"]) as JArray;
            double employed=0,need=0,full=0,publicReq=0;
            var needs=new JArray();var emps=new JArray();var max=new double[jobs.Count];
            for(int l=0;l<jobs.Count;l++)
            {
                double f=max[l]=(double)jobs[l]["perCap"]*cap;
                double e=staff?.Count==jobs.Count ? (double?)staff[l]??0 : 0;
                double target=active?f*Math.Max(run,.35):0;
                full+=f;employed+=e;need+=target;
                needs.Add(target);emps.Add(e);
                publicReq+=Math.Max(0,Math.Min(target-e,.1*f));
            }
            bool pub=(int?)b["ownerType"]==4 || StaffYes(StaffTables.Find("buildings",(string)b["type"])?["public"]);
            var sig=plot || (kind=="bstaff" && (!active || pub)) ? null : NativeLabour.StaffForecast(world,index,needs,emps);
            if(kind=="bwage")
            {
                if(!plot)
                {
                    foreach(var line in jobs.Where(j=>(double)j["lad"]>0).GroupBy(j=>(int)j["p"]).Select(g=>g.First()))
                    {
                        int p=(int)line["p"]; double ladder=(double)line["lad"];
                        lines.Add(StaffFact("p_"+p,$"{StaffProf(p)}: wage × pay ladder {StaffNum(ladder)}","worker",Num("wage")*ladder,"money"));
                    }
                    lines.Add(StaffFact("floor","Floor (half the start Laborer wage, welfare, wage laws)","lock",sig["floor"],"money"));
                    if((int?)b["wageWk"]!=null) lines.Add(StaffFact("changed","Last changed in week","calendar",b["wageWk"],"qty"));
                }
                entry=StaffEntry(id,"Wage: "+name,"coin","money",plot?null:b["wage"],lines,Links("bstaff","bmargin"),
                    note??"One wage per building, per Laborer-equivalent staff unit a week; it moves at most 10% at a time, then waits 4 weeks.");
                return;
            }
            if(kind=="bmargin")
            {
                if(!plot) lines=new JArray {
                    StaffFact("rev","Sales, smoothed (about 4 weeks)","coin",(BuildingMetrics.Read(b,BuildingMetrics.Field.Revenue)??0),"money"),
                    StaffFact("cost","Costs, smoothed: wages and inputs","wrench",(BuildingMetrics.Read(b,BuildingMetrics.Field.Cost)??0),"money"),
                    StaffFact("rev_week","Sales this week","coin",(double?)a?["revenue"]??0,"money"),
                    StaffFact("cost_week","Costs this week","wrench",((double?)a?["wages"]??0)+((double?)a?["inputs"]??0),"money"),
                    Info("bands","Bands: losing at 10% or less, hires at 15%, raises wages at 20%","scales",null,StaffWord())
                };
                entry=StaffEntry(id,"Margin: "+name,"margin","pct",sig?["m"],lines,Links("bprofit","bstaff"),note??"Before loan service and taxes.");
                return;
            }
            if(kind=="breserve")
            {
                if(!plot) lines=new JArray {
                    StaffFact("cash","Cash held (the reserve)","coin",Num("cash"),"money"),
                    StaffFact("full","Full reserve: 4 weeks of costs","reserve",4*Math.Max(0,(BuildingMetrics.Read(b,BuildingMetrics.Field.Cost)??0)),"money"),
                    StaffFact("dividend","Paid to its owners this week (negative: they paid in)","ig",(double?)a?["dividend"]??0,"money"),
                    StaffFact("retained","Kept from profit this week (negative: drawn)","reserve",(double?)a?["retained"]??0,"money"),
                    Info("rules","Above 50% a losing building rides out; above 75% it hires while under half staffed","info",null,StaffWord())
                };
                entry=StaffEntry(id,"Reserve: "+name,"reserve","pct",sig?["res"],lines,Links("bmargin","bstaff"),
                    note??"With no reserve left, its owners cover the loss.");
                return;
            }
            lines.Add(StaffFact("employed","Employed (thousands of workers)","worker",employed,"qty"));
            lines.Add(StaffFact("need","Needed at the planned run","hard-hat",need,"qty"));
            lines.Add(StaffFact("full","Full staff at capacity","gear-run",full,"qty"));
            string outlook=plot?"plot":!active?"idle":publicReq>1e-9?"public":"staffed";
            int delay=0; bool fall=false;
            if(sig!=null)
            {
                int week=(int)w["week"],age=week-((int?)b["opened"]??-52);
                int cool=Math.Max(0,(int)Num("cool")-1),wait=Math.Max(0,(int)Num("hireWait")-1);
                bool sub=StaffYes(b["subsidised"]),pm=(bool)sig["pm"],unpaid=(int?)b["coverShortWk"]==week-1 && !sub;
                double m=(double)sig["dm"]["m"];
                if(sub) m=Math.Max(.15,m);
                double rev=(double)sig["rev"],cost=(double)sig["cost"],rho=(double)sig["rho"];
                double mt=pm?m:sub?1:rev>0?(rev-cost)/rev:-1;
                double sold=pm || (bool)sig["dm"]["under"]?1:(double)sig["sold"];
                double grew=Num("grewLv");
                double newShare=week-Num("grewWeek",-1e9)<13 && grew>0?Math.Min(1,grew/Math.Max(Num("capacity"),grew)):0;
                double req=0,cut=0,target=0;
                var tau=sig["tau"];
                for(int l=0;l<jobs.Count;l++)
                {
                    double e=(double)emps[l],f=max[l];
                    double goal=(string)tau=="hold"?e:tau.Type is JTokenType.Integer or JTokenType.Float?(double)tau*f:
                        Math.Min(f*Math.Min(1,Math.Max(0,mt/.25)),sold*f);
                    goal=Math.Max(goal,newShare*f);
                    target+=goal;
                    double d=unpaid?-.03*e:Math.Min(Math.Max(.25*(goal-e),-.03*e),.05*e+.005*f);
                    if(d<0) cut-=d;
                    else if(wait==0) req+=Math.Max(0,Math.Min(d,f-e));
                }
                bool raise=false,failed=Num("hireFail")==1;
                if(!unpaid && age>=2)
                {
                    bool test=StaffYes(NativeLabour.Parameters(world)["test"]);
                    double floor=(double)sig["floor"],bw=Num("wage")<floor-1e-12?floor:Num("wage");
                    if(m<=.10 && (double)sig["res"]<.5 && age>=13 && cool==0)
                        fall=rho>=1.2 && bw*.9>=floor-1e-12 && (test || need<=0 || employed/need>=.95);
                    else if(m>.10)
                    {
                        double share=full>0?employed/full:1;
                        bool vacancy=test?rho<=.90 || (failed && share<.5):(BuildingMetrics.Read(b,BuildingMetrics.Field.Vacancies)??0)>=4 && share<.5;
                        raise=m>=.2 && m-.1*(double)sig["dm"]["wageShare"]>=.15 && cool==0 && vacancy;
                    }
                }
                if(unpaid) { outlook="unpaid";delay=4; }
                else if(cut>1e-9 && cut>=req) outlook="layoff";
                else if(req>1e-9) outlook=raise?"raise":"hiring";
                else if(wait>0 && target>employed+1e-9) {outlook="paused";delay=wait;}
                else outlook=employed<need-1e-9?"holding":"staffed";
                lines.Add(StaffFact("target","Staff target: none at an expected margin of 0% or less, full staff from 25% (a full week at expected prices and this wage)","hard-hat",target,"qty"));
                lines.Add(StaffFact("expected","Expected margin of a full week","margin",mt,"pct"));
                lines.Add(StaffFact("margin","Margin of its sales (wages cut at 10% or less once 95% staffed; raised at 20% if 15% is left after it, for vacancies open 4 weeks while under half staffed)","margin",m,"pct","bmargin:"+bid));
                lines.Add(StaffFact("reserve","Reserve (rides out a loss above 50%)","reserve",sig["res"],"pct","breserve:"+bid));
                lines.Add(StaffFact("rho","Wealth a worker family affords on this pay ÷ target (cut wages at 1.2 or more, lay off at 0.66 or less, raise at 0.9 or less)","basket",rho,"ratio"));
                lines.Add(StaffFact("hire_rate","Hiring rate a week (share of full staff)","hire",BuildingMetrics.Read(b,BuildingMetrics.Field.HireRate),"pct"));
                lines.Add(StaffFact("cool","Weeks before the next wage change or lay-off","timer",cool,"weeks"));
                lines.Add(StaffFact("wait","Weeks before hiring may resume","timer",wait,"weeks"));
                lines.Add(Info("failed",failed?"Last hiring request filled under half":"Last hiring request filled",failed?"warning":"check",null,StaffWord()));
            }
            var (word,icon,brief)=StaffWords(outlook);
            if(fall) word+="; cutting wages";
            string hint=note??(delay>0?$"{word}; next step in {delay} week{(delay==1?"":"s")}.":char.ToUpperInvariant(word[0])+word.Substring(1)+".");
            entry=StaffEntry(id,"Staff: "+name,icon,"word",word,lines,Links("bwage","bmargin","breserve"),hint);
            entry["outlook"]=outlook;entry["short"]=brief;entry["wait"]=delay;
        }
    }
}
#endif
