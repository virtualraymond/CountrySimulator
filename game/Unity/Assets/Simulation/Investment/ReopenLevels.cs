using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class ReopenLevels
    {
        public static JObject Run(JObject packet)
        {
            var first=new Dictionary<(int,string),int>();
            int index=0;
            foreach(var row in (JArray)packet["candidates"])
            {
                var key=((int)row[0],(string)row[1]);
                if (!first.ContainsKey(key)) first.Add(key,index);
                index++;
            }
            var actions=new JArray();
            foreach (var row in (JArray)packet["buildings"])
            {
                if ((bool)row["closed"] || (bool)row["plot"] || (bool)row["hold"] ||
                    (int)row["host"]!=(int)packet["nation"]) continue;
                double capacity=(double)row["capacity"];
                double moth=(bool)row["all"] ? capacity : Math.Min(capacity,(double)row["moth"]);
                if (!(moth>0)) continue;
                double level=Math.Min(moth,(double)row["level"]),left=moth-level;
                if (!(left>1e-9*capacity)) left=0;
                int candidate=first.TryGetValue(((int)row["state"],(string)row["type"]),out int c)?c:-1;
                actions.Add(new JArray((int)row["id"],candidate,level,left,(capacity-left)/capacity));
            }
            return new JObject {["actions"]=actions};
        }
    }
}
