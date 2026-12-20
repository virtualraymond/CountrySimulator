using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class CampaignVerdict
    {
        static double[] Values(JToken data,string key) => (double[])SaveArrays.Decode((JObject)data[key]);

        // Copy only this year's slot. Flow totals remain sums while employment
        // and population enter the record as weekly means.
        static void Record(JObject w,int year,GameTables tables)
        {
            var v=w["verdict"];
            var a=v["acc"];
            var annual=w["progress"]["yearAcc"];
            int slot=year-(int)w["startYear"], weeks=(int)a["weeks"];
            if(slot<0||slot>=(int)v["years"]||weeks<=0)return;
            int countries=(int)w["dims"]["nNations"],goods=(int)w["dims"]["nGoods"];
            void Write(string field,double[] row)
            {
                var series=Values(v,field);
                row.CopyTo(series,slot*row.Length);
                v[field]=SaveArrays.Encode("Float64Array",series);
            }
            foreach(string field in new[]{"va","inc","wkInc","gp","made","svcSold"})Write(field,Values(a,field));
            foreach(string field in new[]{"workers","pop"})Write(field,Values(a,field).Select(x=>x/weeks).ToArray());
            int count=(int)annual["weeks"];
            Write("unemp",Values(annual,"unemp").Select(x=>count>0?x/count:0).ToArray());
            Write("weeks",Enumerable.Repeat((double)weeks,countries).ToArray());
            var prices=Values(a,"stateP");
            var owners=(int[])SaveArrays.Decode((JObject)w["states"]["nation"]);
            var owned=Enumerable.Range(0,owners.Length).Where(s=>owners[s]>=0).ToArray();
            var medians=new double[goods];
            for(int g=0;g<goods;g++)
            {
                var kind=(string)tables["goods"][g]["kind"];
                if(kind!="freight"&&kind!="service")
                    medians[g]=VerdictWindow.Median(owned.Select(s=>prices[s*goods+g]/weeks));
            }
            Write("pmed",medians);
            var rec=(byte[])SaveArrays.Decode((JObject)v["rec"]);
            rec[slot]=1;
            v["rec"]=SaveArrays.Encode("Uint8Array",rec);
        }

        public static JObject Run(JObject packet,GameTables tables)
        {
            var w=(JObject)packet["world"];
            var v=(JObject)w["verdict"];
            var reasons=new JArray();
            bool early=(bool)packet["early"];
            if(!early)Record(w,(int)packet["year"],tables);
            if(early||(int)w["progress"]["scored"]==0)
                new VerdictWindow(w,tables,early).Score(new PathGoals(w,tables,(JObject)packet["goals"]),reasons);
            v.Remove("acc");
            return new JObject { ["values"]=v,["reasons"]=reasons };
        }
    }
}
