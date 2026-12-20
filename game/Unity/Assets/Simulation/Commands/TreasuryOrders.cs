using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class TreasuryOrders
    {
        static bool Number(JToken token) => token?.Type is JTokenType.Integer or JTokenType.Float;
        static string Text(JToken token) => token?.Type==JTokenType.String ? (string)token : null;
        static JObject Reject(string code) => new JObject { ["code"]=code };

        public static JObject Run(JObject p,GameTables tables)
        {
            if (!(bool)p["fiscal"]) return Reject("no_fiscal");
            string id=Text(p["nation"]);
            int n=id==null?-1:tables["nations"].IndexOf(id);
            if(n<0)return Reject("unknown_nation");
            var a=p["args"] as JObject ?? new JObject();
            string kind=Text(a["kind"]);
            switch((string)p["kind"])
            {
                case "lend_abroad": return Reject("no_state_loans");
                case "issue_bond":
                    if(kind is not ("10y" or "20y" or "perpetual"))return Reject("kind");
                    if(!Number(a["face"]) || !((double)a["face"]>0))return Reject("range");
                    return new JObject { ["issue"]=new JObject { ["nation"]=n,["face"]=a["face"],["kind"]=kind } };
                case "repay_now":
                    if(!Number(a["amount"]) || !((double)a["amount"]>0))return Reject("range");
                    return new JObject { ["repay"]=(double)p["repay"]+(double)a["amount"] };
            }

            var mine=(JArray)p["nudges"];
            if(a["cancel"]!=null)
                return mine.Any(x=>JToken.DeepEquals(x["id"],a["cancel"])) ? new JObject() : Reject("unknown_nudge");
            var b=p["building"] as JObject;
            string type=Text(a["type"]);
            bool known=type!=null && tables.Has("buildings") && tables["buildings"].IndexOf(type)>=0;
            switch(kind)
            {
                case "privatize":
                    if(a["on"]?.Type!=JTokenType.Boolean)return Reject("range");
                    if(b==null)return Reject("unknown_building");
                    if((int)b["host"]!=n)return Reject("not_own_building");
                    if(!(bool)p["offer"])return Reject("not_for_sale");
                    if((bool)p["forced"] || (bool)p["blocked"])return Reject("law");
                    break;
                case "subsidy":
                    if(a["building"]!=null)
                    {
                        if(b==null)return Reject("unknown_building");
                        if((int)b["host"]!=n)return Reject("not_own_building");
                        if((bool)b["plot"] || (bool)b["closed"] || (string)b["type"]=="construction")return Reject("closed");
                    }
                    else if(!known)return Reject("unknown_type");
                    if(a["on"]!=null && a["on"].Type!=JTokenType.Boolean)return Reject("range");
                    break;
                case "licence":
                    if(!known)return Reject("unknown_type");
                    if(!Number(a["rate"]) || !((double)a["rate"]>0 && (double)a["rate"]<=(double)p["rateMax"]))return Reject("range");
                    if(mine.Any(x=>(string)x["kind"]=="licence" && (string)x["type"]==type))return Reject("duplicate");
                    if(mine.Count(x=>(string)x["kind"]=="licence")>=(int)p["licences"])return Reject("limit");
                    if(mine.Any(x=>(string)x["kind"]=="subsidy" && (string)x["type"]==type))return Reject("duplicate");
                    break;
                case "guarantee":
                    if(b==null)return Reject("unknown_building");
                    if((int)b["host"]!=n || !(bool)b["private"])return Reject("not_own");
                    double held=(double)b["book"];
                    foreach(var item in mine)
                    {
                        if((string)item["kind"]!="guarantee")continue;
                        if(JToken.DeepEquals(item["building"],a["building"]))return Reject("duplicate");
                        held+=(double)item["book"];
                    }
                    if(held>(double)p["years"]*(double)p["revenue"])return Reject("limit");
                    break;
                default: return Reject("unknown_kind");
            }
            return new JObject();
        }
    }
}
