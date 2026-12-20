using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class CurrencyOrders
    {
        const int Silver=0, Gold=2, Paper=3;
        static readonly string[] Names={"silver","bimetal","gold","paper"};

        static int Standard(JToken raw, JArray ids)
        {
            if (raw?.Type==JTokenType.Float || raw?.Type==JTokenType.Integer)
            {
                double v=(double)raw;
                return v>=0 && v<=3 ? (int)v : -1;
            }
            if (raw?.Type!=JTokenType.String) return -1;
            string name=(string)raw;
            for(int i=0;i<ids.Count;i++) if(name==(string)ids[i]) return i;
            for(int i=0;i<Names.Length;i++) if(name.StartsWith(Names[i],StringComparison.OrdinalIgnoreCase)) return i;
            return -1;
        }

        public static JObject Run(JObject p)
        {
            JObject Reject(string code)=>new JObject { ["code"]=code };
            if (!(bool)p["valid"]) return Reject("unknown_nation");
            int current=(int?)p["current"]??-1;
            int target;
            if ((bool)p["suspend"])
            {
                if(current!=Gold)return Reject("not_gold");
                target=Paper;
            }
            else
            {
                target=Standard(p["requested"],(JArray)p["ids"]);
                if(target<0)return Reject("unknown_standard");
                if(target==current)return new JObject();
                if(target==Paper && !(bool)p["paper"])return Reject("tech");
                if(current==Paper)
                {
                    double silver=(double)p["silverPrice"];
                    double metal=(double)p["gold"]+(double)p["silver"]*silver+
                        ((double)p["centralGold"]+(double)p["centralSilver"]*silver);
                    double notes=((double)p["deposits"]+(double)p["hoard"])*(double)p["par"];
                    if(metal < (1.0/3)*notes)return Reject("reserves");
                }
            }
            double par=(double)p["par"];
            var result=new JObject { ["standard"]=target,["noted"]=par };
            if(target!=Paper)result["peg"]=target==Silver ? par/(double)p["silverPrice"] : par;
            return result;
        }
    }
}
