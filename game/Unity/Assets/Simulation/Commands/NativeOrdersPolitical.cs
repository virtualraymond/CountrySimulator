using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using static Ledger.Simulation.NativePolitics;

namespace Ledger.Simulation
{
    public static partial class NativeOrders
    {
        public static void Political(NativeWorld w,JObject cmd,JArray reasons,JObject scratch,GameTables tables)
        {
            string kind=Scalar.Text(cmd["kind"]),nation=Scalar.Text(cmd["nation"]);
            var args=cmd["args"] as JObject??new JObject();int week=Scalar.Integer(w.State["week"]);
            var p=w.State["politics"] as JObject;
            int n=nation==null?-1:tables["nations"].IndexOf(nation);
            void RejectOrder(string code)=>((JArray)w.State["alerts"]).Add(new JObject { ["week"]=week,
                ["kind"]="command-rejected", ["command"]=kind, ["code"]=code });
            if(kind=="decree"){RejectOrder("no_card");return;}
            if(n<0){RejectOrder("unknown_nation");return;}
            if(kind=="event_choose")
            {
                var cards=(w.State["events"] as JObject)?["cards"] as JArray;
                bool byId=args["card"]!=null && args["card"].Type!=JTokenType.Null;
                var card=cards?.OfType<JObject>().FirstOrDefault(c=>Scalar.OptionalInteger(c["nation"])==n&&
                    JToken.DeepEquals(c[byId?"id":"event"],args[byId?"card":"event"]));
                if(card==null){RejectOrder("no_card");return;}
                if(NativeEvents.OfferedChoices(w,card)?.Any(x=>JToken.DeepEquals(x,args["choice"]))!=true)
                {RejectOrder("unavailable");return;}
                card["choice"]=args["choice"];return;
            }
            if(p==null){RejectOrder("politics");return;}
            var c=p["campaign"][n] as JObject;
            if(kind=="reform_government")
            {
                double raw=args["mask"]?.Type==JTokenType.Integer || args["mask"]?.Type==JTokenType.Float?Scalar.Real(args["mask"]):0;
                int mask=(int)(Math.Truncate(raw)%256);
                int old=w.Column<byte>(p["cabinet"])[n];
                if(raw!=0&&Scalar.OptionalFlag(args["confirmed"])!=true && CabinetScore(w,n,GovernmentPacket(w,false,n)["nations"][0],mask,out _)<25)
                {RejectOrder("confirm_illegitimate");return;}
                if(raw!=mask||mask<=0||mask==old||(mask&~old&w.Column<byte>(p["insurrection"])[n])!=0||
                    Enumerable.Range(0,8).Any(g=>(mask&(1<<g))!=0&&((Coalition(w,n,g)&~mask)!=0||!RelevantGroup(w,n,g))))
                {RejectOrder("invalid_coalition");return;}
                Reform(w,reasons,n,mask);return;
            }
            var packet=new JObject{["nation"]=nation,["kind"]=kind,["week"]=week,["politics"]=true,["active"]=c!=null};
            if(kind=="cancelCampaign"||kind=="startCampaign")
            {
                packet["interference"]=Interference(w,n);packet["checks"]=c?["checks"]??0;
            }
            int lg=-1,step=-1;
            if(kind=="concede"||kind=="startCampaign"||kind=="set_law")
            {
                var target=args["step"];var key=args["lawGroup"]?.Type==JTokenType.Null?target:args["lawGroup"]??target;
                lg=key?.Type==JTokenType.Integer?Scalar.Integer(key):Array.IndexOf(LawKeys,(Scalar.Text(key)??"").Split('.')[0]);
                if(lg<0||lg>=LawKeys.Length)lg=-1;
                else
                {
                    var sorted=Ordered(w,lg);
                    if(target?.Type==JTokenType.Integer)
                    {
                        if(Scalar.Integer(target)>=0&&Scalar.Integer(target)<sorted.Length)step=Scalar.Integer(target);
                    }
                    else
                    {
                        string id=Scalar.Text(target)??"";if(!id.Contains("."))id=LawKeys[lg]+"."+id;
                        step=Array.IndexOf(sorted,tables["laws"].IndexOf(id));
                    }
                    packet["current"]=w.Column<byte>(p["law"])[n*21+lg];
                }
                packet["lg"]=lg;packet["step"]=step;
            }
            int group=-1;
            if(c!=null&&(kind=="concede"||kind=="patronage"))
            {
                group=args["group"]?.Type==JTokenType.Integer?Scalar.Integer(args["group"]):Array.IndexOf(GroupKeys,Scalar.Text(args["group"]));
                packet["group"]=group;packet["used"]=c["conceded"].HasValues;
                packet["opponent"]=group>=0&&group<8&&CabinetVotes(w,n,c["lg"],Scalar.Integer(c["target"]))[group]<0;
                packet["promiseWeeks"]=520;packet["output"]=w.Column<double>(p["weekOutput"])[n];
                packet["multiplier"]=w.Column<double>(p["campaignCostMult"])[n];packet["press"]=w.Column<byte>(p["law"])[n*21+10];
                packet["cost"]=.006;packet["patronMult"]=10;
            }
            var r=PoliticalOrders.Run(packet,tables);
            if(Scalar.Text(r["observe"])=="retry"){packet["retry"]=RetryWeek(w,n,lg,step);r=PoliticalOrders.Run(packet,tables);}
            if(Scalar.Text(r["observe"])=="eligibility")
            {
                string code=CampaignOpen(w,n,lg,step);packet["eligible"]=code==null;packet["why"]=code;r=PoliticalOrders.Run(packet,tables);
            }
            if(r["code"]!=null){RejectOrder(Scalar.Text(r["code"]));return;}
            switch(kind)
            {
                case "set_law":Enact(w,reasons,scratch,n,lg,step,"set");break;
                case "cancelCampaign":
                    if(Scalar.Flag(r["delay"]))CampaignRetry(w,n,c);
                    p["campaign"][n]=null;break;
                case "concede":
                    ((JArray)c["conceded"]).Add(group);((JArray)p["promises"]).Add(r["promise"]);
                    if(group==1)w.Column<byte>(p["boycott"])[n]=0;break;
                case "patronage":
                    ((JArray)c["patron"]).Add(group);((JArray)p["queue"]).Add(r["queue"]);
                    ((JArray)p["memory"]).Add(new JObject { ["nation"]=n, ["group"]=5, ["value"]=-2, ["until"]=week+104,
                        ["code"]="patronage" });
                    if(Scalar.Flag(r["unrest"]))
                    {
                        var owner=w.Column(w.State["states"]["nation"]);
                        for(int s=0;s<owner.Length;s++)if(Convert.ToInt32(owner.GetValue(s))==n)NativeMovements.AddUnrest(w,s,2);
                    }
                    break;
                case "startCampaign":
                    p["campaign"][n]=r["campaign"];
                    var odds=Odds(w,n,lg,step,(JObject)r["campaign"]);
                    var factors=new JArray();
                    foreach(string k in new[]{"S","pass","stall","win"})factors.Add(new JObject{["factor"]=k=="S"?"support":k,["value"]=odds[k]});
                    reasons.Add(new JObject { ["week"]=week, ["kind"]="law", ["actor"]=new JObject { ["type"]="nation",
                        ["id"]=nation }, ["act"]="campaign", ["target"]=new JObject { ["type"]="law",
                        ["id"]=Scalar.Text(tables["laws"][LawRow(w,lg,step)]["id"]) }, ["amount"]=Scalar.Real(odds["W"]),
                        ["because"]=factors });
                    break;
            }
        }
    }
}
