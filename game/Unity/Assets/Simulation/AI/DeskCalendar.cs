using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class DeskCalendar
    {
        // Keep annual reviews offset by four weeks per nation. A queued
        // review is considered before the normal calendar, even if due again.
        public static JObject Run(JObject packet)
        {
            var ai=(JArray)packet["ai"];
            int week=(int)packet["week"];
            var jobs=new JArray();
            var unclaimed=new JArray();
            var budgets=new JArray();
            var works=new JArray();
            for(int n=0;n<ai.Count;n++)
            {
                int slot=(week+n)%4;
                if((int)ai[n]!=0)
                {
                    void Add(string desk)=>jobs.Add(new JObject { ["n"]=n, ["desk"]=desk });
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
                else if((bool)packet["unclaimed"][n]) unclaimed.Add(n);
                else
                {
                    if((int)packet["budget"][n]!=0) budgets.Add(n);
                    if(slot==0 && (int)packet["build"][n]!=0) works.Add(n);
                }
            }
            return new JObject { ["jobs"]=jobs, ["unclaimed"]=unclaimed, ["budgets"]=budgets, ["works"]=works, ["limit"]=400 };
        }
    }
}
