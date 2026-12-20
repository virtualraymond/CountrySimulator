using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // The same law table is evaluated before unrest and again after campaigns.
    public static class LawEffects
    {
        public static JObject Run(JObject packet)
        {
            int count=(int)packet["count"], stride=(int)packet["stride"], week=(int)packet["week"];
            int[] laws=packet["laws"].ToObject<int[]>();
            var result=new JObject();
            foreach (var column in (JArray)packet["columns"])
            {
                var values=column[2].ToObject<double[]>();
                int group=(int)column[1];
                var row=new double[count];
                for (int n=0;n<count;n++) row[n]=values[laws[n*stride+group]];
                result[(string)column[0]]=JArray.FromObject(row);
            }
            var emigration=new double[count];
            Array.Fill(emigration,1.0);
            foreach (var mod in (JArray)packet["mods"])
            {
                if ((string)mod["field"]!="emigMult" || (int)mod["until"]<=week) continue;
                int n=(int?)mod["nation"]??-1;
                if (n>=0 && n<count) emigration[n]*=(double)mod["mult"];
            }
            result["emigMult"]=JArray.FromObject(emigration);
            return result;
        }
    }
}
