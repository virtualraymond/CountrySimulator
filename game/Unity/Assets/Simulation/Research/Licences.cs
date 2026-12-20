using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class Licences
    {
        // Resolve in issue order. A seller can spend a receipt, and a licence
        // purchased earlier in this batch can satisfy a later prerequisite.
        public static JObject Orders(JObject packet,GameTables tables)
        {
            var rows=tables["techs"];
            var tech=Convert.FromBase64String((string)packet["tech"]);
            var cash=packet["cash"].ToObject<double[]>();
            var par=packet["par"].ToObject<double[]>();
            var decisions=new JArray();
            foreach(var item in packet["orders"].Select((o,i)=>new{Order=o,Index=i}).OrderBy(x=>(long)x.Order["seq"]))
            {
                var o=item.Order;
                int n=(int)o["nation"], m=(int)o["seller"], t=(int)o["tech"];
                var decision=new JObject { ["i"]=item.Index };
                decisions.Add(decision);
                if(tech[m*rows.Count+t]!=1) decision["error"]="seller";
                else if(tech[n*rows.Count+t]==1) decision["error"]="known";
                else if(!Innovation.Researchable(rows,tech,n,t)) decision["error"]="needs";
                else if((int)packet["patents"][m]==0) decision["error"]="patents";
                else if((int)packet["sells"][m]==0) decision["error"]="refused";
                else
                {
                    bool sum=(string)o["mode"]=="sum";
                    double amount=sum ? .4*(double)packet["base"][t]*3/par[n] : 0;
                    if(sum && cash[n]<amount) { decision["error"]="cash"; continue; }
                    if(sum)
                    {
                        cash[n]-=amount;
                        cash[m]+=(1-Tariffs.ExchangeFee)*amount*Tariffs.FxRate(par,n,m);
                    }
                    tech[n*rows.Count+t]=1;
                    decision["amount"]=amount;
                    decision["until"]=(int)packet["week"]+((string)o["mode"]=="royalty"?520:0);
                }
            }
            return new JObject { ["decisions"]=decisions };
        }

        public static JObject Royalties(JObject packet)
        {
            int weeks=(int)packet["weeks"];
            var buildings=(JArray)packet["buildings"];
            var cash=buildings.Select(row=>(double)row[3]).ToArray();
            var payments=new JArray();
            foreach(var licence in packet["licences"])
            {
                if((string)licence["mode"]!="royalty" || (int)packet["week"]>=(int)licence["until"]) continue;
                int buyer=(int)licence["buyer"], tech=(int)licence["tech"];
                for(int i=0;i<buildings.Count;i++)
                {
                    var b=buildings[i];
                    if((int)b[1]!=buyer || !b[4].Values<int>().Contains(tech)) continue;
                    double due=.01*(double)b[2]*weeks;
                    double amount=Math.Min(due,Math.Max(0,cash[i]));
                    if(!(amount>0)) continue;
                    cash[i]-=amount;
                    payments.Add(new JArray((int)b[0],buyer,(int)licence["seller"],amount));
                }
            }
            return new JObject { ["payments"]=payments };
        }
    }
}
