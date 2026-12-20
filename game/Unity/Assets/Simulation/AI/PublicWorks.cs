using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Resolve ties by state index, then keep the original carrier order within a state.
    // The caller tries these in order using the same eligibility checks as the player.
    public static class PublicWorks
    {
        public static JObject Run(JObject p)
        {
            var orders=new JArray();
            var result=new JObject { ["orders"]=orders };
            string mode=(string)p["mode"];
            var rows=(JArray)p["rows"];
            if(mode=="construction")
            {
                var tuning=(JObject)p["sector"];
                double made=(double)p["made"], want=(double)p["want"];
                if(!(made<(double)tuning["EXCESSIVE"]*want)) return result;
                bool priority=made<(double)tuning["CRITICAL"]*want;
                double Score(JToken row)
                {
                    double score=(double)tuning["PLACE_BASE"];
                    if((bool)row["capital"]) score+=(double)tuning["PLACE_CAPITAL"];
                    if((double?)row["hands"]<(double)p["staff"]) score*=(double)tuning["PLACE_NO_STAFF"];
                    if(!(bool)row["has"] && (double)row["people"]>(double)tuning["PLACE_FIRST_POP"])
                        score*=(double)tuning["PLACE_FIRST"];
                    return score;
                }
                foreach(var r in rows.OrderByDescending(Score).ThenBy(x=>(int)x["s"]))
                    orders.Add(new JObject { ["s"]=r["s"],["type"]=p["type"],["size"]=1,["priority"]=priority });
            }
            else if(mode=="bureaucracy")
            {
                if((double)p["balance"]<0)
                    foreach(var r in rows.OrderByDescending(x=>(double)x["heads"]).ThenBy(x=>(int)x["s"]))
                        orders.Add(new JObject { ["s"]=r["s"],["type"]=p["type"],["size"]=1 });
            }
            else if(mode=="freight")
            {
                foreach(var r in rows.OrderBy(x=>(double)x["ratio"]).ThenBy(x=>(int)x["s"]))
                {
                    double ratio=(double)r["ratio"];
                    double size=Math.Max(1,Math.Min((double)r["size"],(double)p["step"]));
                    if((double?)r["room"] is double room) size=Math.Min(size,Math.Floor(room+1e-9));
                    if(size<1) continue;
                    orders.Add(new JObject { ["s"]=r["s"],["type"]=r["type"],["size"]=size,
                        ["priority"]=ratio<(double)p["critical"],["freight"]=true,["ratio"]=ratio });
                }
            }
            else throw new ArgumentException("Unknown public works review "+mode);
            return result;
        }
    }
}
