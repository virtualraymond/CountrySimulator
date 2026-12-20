using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Interoperability only. The native AI calls WorksOrders directly.
    public static class WorksOrderWire
    {
        public static string Respond(string line) =>
            Run(JObject.Parse(line)).ToString(Newtonsoft.Json.Formatting.None);

        public static JObject Run(JObject packet)
        {
            var bytes=Convert.FromBase64String((string)packet["data"]);
            var a=new double[bytes.Length/8];
            Buffer.BlockCopy(bytes,0,a,0,bytes.Length);
            int band=(int)packet["band"];
            if((string)packet["mode"]=="build")
            {
                var result=WorksOrders.Build(band,(bool)packet["queued"],(int)packet["sites"],(double)packet["cp"],
                    (bool)packet["rail"],(bool)packet["whole"],(bool)packet["capped"],(bool)packet["staffed"],
                    a[0],a[1],a[2],a[3],a[4],a[5],a[6],a[7],a[8],a[9]);
                if(result.Size.HasValue) return new JObject { ["size"]=result.Size.Value };
                return result.Why==null ? new JObject() : new JObject { ["why"]=result.Why };
            }
            if((string)packet["mode"]!="nudge") throw new InvalidDataException("Unknown works order");
            var rows=(JArray)packet["types"];
            var types=new WorksOrders.Industry[rows.Count];
            for(int i=0;i<types.Length;i++)
            {
                var t=rows[i];
                types[i]=new WorksOrders.Industry { Name=(string)t[0],Weight=(double)t[1],Active=(bool)t[2],Full=(bool)t[3] };
            }
            var candidates=new WorksOrders.Candidate[(int)packet["count"]];
            for(int i=0;i<candidates.Length;i++)
                candidates[i]=new WorksOrders.Candidate { Type=(int)a[i*4],Hurdle=a[i*4+1],Return=a[i*4+2],Signal=a[i*4+3] };
            for(int j=4*candidates.Length;j<a.Length;j+=2) types[(int)a[j]].Revenue+=Math.Max(0,a[j+1]);
            var sites=new List<(int,double)>();
            foreach(var x in packet["licences"]) sites.Add(((int)x[0],(double)x[1]));
            var proposals=new JArray();
            foreach(var p in WorksOrders.Nudge(band,(double)packet["spend"],types,candidates,sites))
                proposals.Add(new JObject { ["args"]=Arguments(p),["amount"]=p.Subsidy ? .05:-.05,["because"]=Factors(p) });
            return new JObject { ["proposals"]=proposals };
        }

        public static JObject Arguments(WorksOrders.Proposal p) => p.Subsidy
            ? new JObject { ["kind"]="subsidy",["type"]=p.Type,["on"]=true }
            : new JObject { ["kind"]="licence",["type"]=p.Type,["rate"]=.05,["weeks"]=52 };

        static JObject Factor(string name,double value) => new JObject { ["factor"]=name,["value"]=value };
        public static JArray Factors(WorksOrders.Proposal p) => p.Subsidy
            ? new JArray(Factor("below_hurdle",p.Gap),Factor("shortage",p.Signal),Factor("cost_week",p.Cost))
            : new JArray(Factor("floor_weeks",p.Weeks));
    }
}
