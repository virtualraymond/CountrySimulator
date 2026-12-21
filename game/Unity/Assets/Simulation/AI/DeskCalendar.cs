using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class DeskCalendar
    {
        // Keep annual reviews offset by four weeks per nation. A queued
        // review is considered before the normal calendar, even if due again.
        internal sealed class Plan
        {
            internal readonly List<(int Nation,string Desk)> Jobs=new List<(int,string)>();
            internal readonly List<int> Unclaimed=new List<int>(),Budgets=new List<int>(),Works=new List<int>();
            internal const int Limit=400;
        }

        internal static Plan Build(int week,int count,Func<int,bool> active,Func<int,bool> unclaimed,
            Func<int,bool> budget,Func<int,bool> build)
        {
            var plan=new Plan();
            for(int n=0;n<count;n++)
            {
                int slot=GameDate.Slot((week+n), 4);
                if(active(n))
                {
                    void Add(string desk)=>plan.Jobs.Add((n,desk));
                    Add("treasury");
                    if(slot==0) Add("central");
                    Add("trade_watch");
                    if((week+n)%13==0) Add("trade_review");
                    if(slot==0) Add("works");
                    Add("crisis");
                    if((week+4*n)%52==0) Add("cabinet");
                    if(slot==1) Add("blocs");
                    if(slot==2) Add("movements");
                    if(slot==3) Add("nationalize");
                }
                else if(unclaimed(n))plan.Unclaimed.Add(n);
                else
                {
                    if(budget(n))plan.Budgets.Add(n);
                    if(slot==0 && build(n))plan.Works.Add(n);
                }
            }
            return plan;
        }

        public static JObject Run(JObject packet)
        {
            var ai=(JArray)packet["ai"];
            int week=(int)packet["week"];
            var plan=Build(week,ai.Count,n=>(int)ai[n]!=0,n=>(bool)packet["unclaimed"][n],
                n=>(int)packet["budget"][n]!=0,n=>(int)packet["build"][n]!=0);
            var jobs=new JArray();
            foreach(var job in plan.Jobs)jobs.Add(new JObject { ["n"]=job.Nation, ["desk"]=job.Desk });
            return new JObject { ["jobs"]=jobs, ["unclaimed"]=new JArray(plan.Unclaimed), ["budgets"]=new JArray(plan.Budgets),
                ["works"]=new JArray(plan.Works), ["limit"]=Plan.Limit };
        }
    }
}
