using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class BuildingMigration
    {
        // The adapter selects only buildings without a numeric level count,
        // preserving plots and existing levels even when capacity has changed.
        public static JObject Run(JObject packet)
        {
            var result=new JObject { ["trade"]=packet["trade"] };
            if (packet["cash"] is JObject cash)
            {
                var purse=(double[])SaveArrays.Decode(cash);
                var owners=(double[])SaveArrays.Decode((JObject)packet["owners"]);
                int end=Math.Min(owners.Length,purse.Length);
                for (int n=0;n<end;n++) owners[n]+=purse[n];
                result["owners"]=SaveArrays.Encode("Float64Array",owners);
            }

            var levels=new JArray();
            foreach (var row in packet["rows"])
            {
                double size=Math.Max((double?)row[1]??0,(double?)row[2]??0);
                levels.Add(new JArray(row[0],Math.Max(1,Math.Ceiling(size-1e-6))));
            }
            result["levels"]=levels;
            return result;
        }
    }
}
