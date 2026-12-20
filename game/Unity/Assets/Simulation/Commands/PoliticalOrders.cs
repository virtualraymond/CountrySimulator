using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class PoliticalOrders
    {
        static JObject Reject(string code)=>new JObject { ["code"]=code };
        static JObject Cabinet(JObject p)
        {
            if ((bool)p["confirm"]) return Reject("confirm_illegitimate");
            int mask=(int?)p["mask"]??0, old=(int)p["old"], rebels=(int)p["rebels"];
            var groups=(JArray)p["groups"];
            if(mask<=0 || mask>=(1<<groups.Count) || mask==old || (mask & ~old & rebels)!=0)
                return Reject("invalid_coalition");
            int leader=-1;
            double exposed=0;
            bool charge=(bool)p["charge"] && (old & ~mask)!=0;
            for(int i=0;i<groups.Count;i++)
            {
                var group=groups[i];
                if((mask & (1<<i))!=0)
                {
                    int bloc=(int)group[0];
                    if((mask & bloc)!=bloc || !(bool)group[1])return Reject("invalid_coalition");
                    if(leader<0 || (double)group[2]>(double)groups[leader][2])leader=i;
                }
                else if(charge && (old & (1<<i))!=0)exposed+=(double)group[3]*.25;
            }
            var result=new JObject { ["leader"]=leader,["exposed"]=exposed };
            if(charge)
            {
                var states=new JArray();
                foreach(JArray state in p["shares"])
                {
                    var totals=new JArray();
                    foreach(JArray shares in state)
                    {
                        double sum=0;
                        for(int g=0;g<groups.Count;g++) if((old & ~mask & (1<<g))!=0)sum+=(double)shares[g];
                        totals.Add(sum);
                    }
                    states.Add(totals);
                }
                result["states"]=states;
            }
            return result;
        }

        public static JObject Run(JObject p,GameTables tables)
        {
            string kind=(string)p["kind"];
            if(kind=="decree")return Reject("no_card");
            int n=p["nation"]?.Type==JTokenType.String?tables["nations"].IndexOf((string)p["nation"]):-1;
            if(n<0)return Reject("unknown_nation");
            if(kind=="event_choose")
            {
                if(p["available"]!=null)return (bool)p["available"]?new JObject():Reject("unavailable");
                foreach(var card in p["cards"])
                    if((int)card["nation"]==n && JToken.DeepEquals(card["key"],p["key"]))
                        return new JObject { ["index"]=card["index"] };
                return Reject("no_card");
            }
            if(!(bool)p["politics"])return Reject("politics");
            if(kind=="reform_government")return Cabinet(p);
            bool active=(bool)p["active"];
            if(kind=="cancelCampaign")
            {
                if(!active)return Reject("none");
                if((string)p["interference"]=="cancel")return Reject("foreign_interference");
                return new JObject { ["delay"]=(int)p["checks"]>0 };
            }
            if(kind=="concede" || kind=="patronage")
            {
                if(!active)return Reject("no_campaign");
                if(kind=="concede" && (bool)p["used"])return Reject("used");
                if(!(bool)p["opponent"])return Reject("not_opponent");
                if(kind=="patronage")
                {
                    double cost=(double)p["cost"]*(double)p["output"]*(double)p["multiplier"];
                    return new JObject { ["queue"]=new JObject {
                        ["kind"]="patron",["nation"]=n,["amount"]=(double)p["patronMult"]*cost,["weeks"]=1
                    }, ["unrest"]=(int)p["press"]==2 };
                }
            }
            int lg=(int)p["lg"], step=(int)p["step"];
            if(lg<0 || step<0)return Reject("unknown_law");
            if(kind=="set_law")return new JObject();
            int week=(int)p["week"];
            if(kind=="concede")return new JObject { ["promise"]=new JObject {
                ["nation"]=n,["group"]=p["group"],["lg"]=lg,["step"]=step,
                ["made"]=week,["by"]=week+(int)p["promiseWeeks"]
            }};
            if(kind!="startCampaign")throw new ArgumentException("Unknown political order");
            if(active)return Reject("busy");
            if((string)p["interference"]=="start")return Reject("foreign_interference");
            if(p["retry"]==null)return new JObject { ["observe"]="retry" };
            if((int)p["retry"]>week)return Reject("locked");
            if((int)p["current"]==step)return Reject("already_active");
            if(p["eligible"]==null)return new JObject { ["observe"]="eligibility" };
            if(!(bool)p["eligible"])return Reject((string)p["why"]=="movement_required"?"movement_required":"gate");
            return new JObject { ["campaign"]=new JObject { ["lg"]=lg, ["target"]=step, ["progress"]=0, ["start"]=week,
                ["paidWeeks"]=0, ["unpaid"]=0, ["half"]=0, ["conceded"]=new JArray(), ["patron"]=new JArray(), ["hist"]="",
                ["spent"]=0, ["stalled"]=0, ["held"]=0, ["phase"]=0, ["setbacks"]=0, ["checks"]=0, ["next"]=null, ["last"]=null,
                ["mods"]=new JArray(), ["fired"]=new JArray() }};
        }
    }
}
