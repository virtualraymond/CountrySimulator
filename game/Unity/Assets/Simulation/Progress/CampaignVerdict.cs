using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class CampaignVerdict
    {


        // Copy only this year's slot. Flow totals remain sums while employment
        // and population enter the record as weekly means.
        static void Record(JObject w,int year,GameTables tables,ColumnAccess columns)
        {
            double[] Values(JToken data,string key) => (double[])columns.Read(data[key]);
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
                columns.Write(v,field,"Float64Array",series);
            }
            foreach(string field in new[]{"va","inc","wkInc","gp","made","svcSold"})Write(field,Values(a,field));
            foreach(string field in new[]{"workers","pop"})Write(field,Values(a,field).Select(x=>x/weeks).ToArray());
            int count=(int)annual["weeks"];
            Write("unemp",Values(annual,"unemp").Select(x=>count>0?x/count:0).ToArray());
            Write("weeks",Enumerable.Repeat((double)weeks,countries).ToArray());
            var prices=Values(a,"stateP");
            var owners=(int[])columns.Read(w["states"]["nation"]);
            var owned=Enumerable.Range(0,owners.Length).Where(s=>owners[s]>=0).ToArray();
            var medians=new double[goods];
            for(int g=0;g<goods;g++)
            {
                var kind=(string)tables["goods"][g]["kind"];
                if(kind!="freight"&&kind!="service")
                    medians[g]=VerdictWindow.Median(owned.Select(s=>prices[s*goods+g]/weeks));
            }
            Write("pmed",medians);
            var rec=(byte[])columns.Read(v["rec"]);
            rec[slot]=1;
            columns.Write(v,"rec","Uint8Array",rec);
        }

        public static JObject Run(JObject packet,GameTables tables)
        {
            var w=(JObject)packet["world"];
            var v=(JObject)w["verdict"];
            var reasons=Calculate(w,(int)packet["year"],(bool)packet["early"],(JObject)packet["goals"],tables,default);
            v.Remove("acc");
            return new JObject { ["values"]=v,["reasons"]=reasons };
        }

        internal static JArray Calculate(JObject w,int year,bool early,JObject goals,GameTables tables,ColumnAccess columns)
        {
            var reasons=new JArray();
            if (!early) Record(w,year,tables,columns);
            if (early || (int)w["progress"]["scored"]==0)
                new VerdictWindow(w,tables,early,columns).Score(new PathGoals(w,tables,goals,columns),reasons);
            return reasons;
        }
    }
}
