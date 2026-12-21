using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;
using static Ledger.Simulation.NativePolitics;

namespace Ledger.Simulation
{
    public sealed partial class LawViews
    {
        // Projections are built on demand from published state, including
        // changes made by orders between opening and the first settlement.
        public void Record(NativeWorld w, int n, JObject scratch, JArray reasons) { }

        public void Read(NativeWorld w, int n, string panel, JObject view)
        {
            if (panel != "laws") return;
            if (!(w.State["politics"] is JObject) || w.Data["lawInfo"] is not JObject)
            {
                view["laws"] = null;
                return;
            }
            view["laws"] = new Projection(w,n).Build();
        }

        static JArray Seats(JToken groups)
        {
            var order = groups.Where(g => (double)g["clout"] > 0).OrderByDescending(g => (double)g["clout"]).ToArray();
            double total = order.Sum(g => (double)g["clout"]);
            if (!(total > 0)) return new JArray();
            var quotas = order.Select(g => (double)g["clout"] / total * 100).ToArray();
            var counts = quotas.Select(q => (int)Math.Floor(q)).ToArray();
            foreach (int i in Enumerable.Range(0,counts.Length).OrderByDescending(i => quotas[i] - counts[i]).Take(100 - counts.Sum()))
                counts[i]++;
            return new JArray(order.Select((g,i) => new JObject { ["id"]=g["id"], ["name"]=g["name"], ["seats"]=counts[i] }));
        }

        sealed partial class Projection
        {
            readonly NativeWorld w;
            readonly int n, week;
            readonly JObject state, ui, constants;
            readonly JToken p, nat;
            readonly JObject campaign;
            readonly GameTables tables;
            readonly string foreign;
            readonly int[] mine;
            readonly List<JObject> domesticBuildings = new List<JObject>();
            readonly JObject[] restrictedMethods;
            readonly double cost;
            readonly int[][] order;
            readonly string[] names;

            public Projection(NativeWorld world,int player)
            {
                w=world; n=player;
                state=w.State;
                p=state["politics"];
                nat=state["nations"];
                tables=NativeData.Tables(w.Data);
                ui=(JObject)w.Data["lawDisplay"];
                constants=(JObject)w.Data["politicsConstants"];
                campaign=p["campaign"][n] as JObject;
                week=(int)state["week"];
                foreign=Interference(w,n);
                order=Enumerable.Range(0,LawKeys.Length).Select(lg=>Ordered(w,lg)).ToArray();
                names=GroupKeys.Select(id=>(string)tables.Find("interest_groups",id)?["name"]??id).ToArray();
                mine=Enumerable.Range(0,(int)state["dims"]["nStates"]).Where(s=>At(state["states"]["nation"],s)==n).ToArray();
                // Share only this projection's rows. Preserve world order for sums and method names.
                var domestic=new bool[(int)state["dims"]["nStates"]];
                foreach(int s in mine)domestic[s]=true;
                foreach(JObject building in state["buildings"])
                    if(domestic[(int)building["state"]])domesticBuildings.Add(building);
                restrictedMethods=tables.Rows("methodsteps").Where(r=>r["forbiddenBy"] is JArray a&&a.HasValues).ToArray();
                double year=At(nat["outputYear"],n);
                double output=0;
                if(year>0) output=year/52;
                else
                {
                    int goods=(int)state["dims"]["nGoods"];
                    foreach(int s in mine) for(int g=0;g<goods;g++)
                    {
                        int i=s*goods+g;
                        output+=At(state["flows"]["made"],i)*At(state["markets"]["price"],i);
                    }
                }
                cost=(double)constants["CAMPAIGN"]["COST"]*output*At(p["campaignCostMult"],n);
            }

            double At(JToken column,int i,double fallback=0) => column is JArray a
                ? (double?)a[i]??fallback : CampaignFields.Read(w,column,i,fallback);
            int Current(int lg)=>(int)At(p["law"],n*LawKeys.Length+lg);
            JObject Row(int lg,int k)=>tables["laws"][order[lg][k]];

            JObject Forecast(JObject o)
            {
                var result=new JObject();
                foreach(string key in new[]{"pass","adv","stall","debate","win","S","interval"}) result[key]=o[key];
                double weeks=(double)o["W"];
                result["weeks"]=double.IsInfinity(weeks)?JValue.CreateNull():new JValue(weeks);
                result["support"]=new JArray(names.Where((_,g)=>(double)o["st"][g]>0));
                result["opposition"]=new JArray(names.Where((_,g)=>(double)o["st"][g]<0));
                return result;
            }

            JArray Blockers(int lg,int step,JObject row)
            {
                var list=new JArray();
                if(campaign!=null) list.Add("Finish or abandon the current enactment first.");
                if(foreign=="start") list.Add("Respond to the foreign demand before proposing another law.");
                int wait=RetryWeek(w,n,lg,step)-week;
                if(wait>0) list.Add($"Retry in {wait} weeks.");
                string code=CampaignOpen(w,n,lg,step);
                if(code==null) return list;
                var needs=(row["needs"] as JArray??new JArray()).Values<string>()
                    .Select(id=>tables.Find("techs",id)).Where(t=>t!=null&&
                        At(nat["tech"],n*tables["techs"].Count+tables["techs"].IndexOf((string)t["id"]))!=1)
                    .Select(t=>(string)(t["name"]??t["id"])).ToArray();
                if(needs.Length>0) list.Add("Research "+string.Join(", ",needs)+".");
                if(lg==20&&step==3&&At(nat["press"],n)<2)list.Add("Adopt Right of Assembly or Protected Speech.");
                else if(code=="movement_required")list.Add("Below 25 legitimacy, an active movement must support this law.");
                else if(code=="bloc_schools")list.Add("Your Trade League requires schools.");
                else if(needs.Length==0)list.Add("This law is currently unavailable.");
                return list;
            }

            JObject Step(int lg,int k)
            {
                var row=Row(lg,k);
                bool active=k==Current(lg);
                bool running=campaign?["lg"]?.Type==JTokenType.Integer&&(int)campaign["lg"]==lg&&(int)campaign["target"]==k;
                var effects=ui["effects"][order[lg][k]];
                var votes=active?null:StanceGains(w,n,lg,k);
                int mask=(int)At(p["cabinet"],n);
                var sides=GroupKeys.Select((id,g)=>new { id,g,stance=votes?[g]??(double?)row["stances"]?[id]??0,
                    voice=At(p["clout"],n*GroupKeys.Length+g) }).Where(s=>(mask&(1<<s.g))!=0)
                    .OrderByDescending(s=>s.voice).ThenByDescending(s=>Math.Abs(s.stance))
                    .Select(s=>new {s.id,s.stance,s.voice});
                var odds=active?null:Odds(w,n,lg,k);
                var result=new JObject { ["id"]=row["id"],["name"]=row["name"],["active"]=active,["running"]=running,
                    ["stances"]=row["stances"]??new JObject(),["votes"]=votes==null?null:new JArray(votes),
                    ["needsTech"]=!NativePolitics.LawOpen(w,n,(string)row["id"])||lg==20&&k==3&&At(nat["press"],n)<2,
                    ["effects"]=effects["effects"],["effectCount"]=effects["effectCount"],["sides"]=JArray.FromObject(sides),
                    ["blocked"]=active||running?new JArray():Blockers(lg,k,row),
                    ["forecast"]=active||running?null:Forecast(odds) };
                if(!active)result["preview"]=Preview(lg,k,odds,votes);
                return result;
            }

            JObject Campaign()
            {
                var c=campaign;
                var rule=constants["CAMPAIGN"];
                var lg=c["lg"];
                int k=(int)c["target"];
                var odds=Odds(w,n,lg,k,c);
                var opponents=new JArray();
                for(int g=0;g<names.Length;g++)
                {
                    if((double)odds["st"][g]>=0)continue;
                    string promise=null;
                    int best=0;
                    for(int j=0;j<order.Length;j++)
                    {
                        if(lg.Type==JTokenType.Integer&&(int)lg==j||order[j].Length==0)continue;
                        int current=Stance(w,n,g,order[j][Current(j)]);
                        foreach(int row in order[j])
                        {
                            int gain=Stance(w,n,g,row)-current;
                            if(gain<=best)continue;
                            best=gain;
                            promise=(string)tables["laws"][row]["id"];
                        }
                    }
                    opponents.Add(JObject.FromObject(new {id=GroupKeys[g],name=names[g],promise,
                        patron=c["patron"].Values<int>().Contains(g),conceded=c["conceded"].Values<int>().Contains(g)}));
                }
                var output=new JObject {
                    ["name"]=lg.Type==JTokenType.Integer?(string)Row((int)lg,k)["name"]:((string)lg).Substring(4)+" tax",
                    ["forecast"]=Forecast(odds),["opponents"]=opponents,["canCancel"]=foreign!="cancel",
                    ["phase"]=c["phase"]??0,["phases"]=rule["PHASES"],["setbacks"]=c["setbacks"]??0,
                    ["limit"]=rule["SETBACKS"],["checks"]=c["checks"]??0,["next"]=c["next"]?.Type==JTokenType.Integer?c["next"]:odds["interval"],
                    ["spent"]=c["spent"]??0,["stalled"]=(bool?)c["stalled"]??false,["cooldown"]=rule["COOLDOWN"],
                    ["needsMovement"]=(bool?)c["imposed"]!=true&&MovementRequired(w,n,lg,k),
                    ["modifiers"]=c["mods"]??new JArray(),["conceded"]=c["conceded"].HasValues,
                    ["promiseWeeks"]=rule["PROMISE_WEEKS"],
                    ["patronCost"]=(double)rule["PATRON_MULT"]*(double)rule["COST"]*At(p["weekOutput"],n)*At(p["campaignCostMult"],n),
                    ["reform"]=rule["PATRON_REF"],["reformWeeks"]=rule["PATRON_WEEKS"],
                    ["unrest"]=Current(10)==2?(double)rule["PATRON_UNREST"]:0
                };
                if(c["last"]!=null)output["last"]=c["last"];
                return output;
            }

            void Government(JObject government,JToken allegiance)
            {
                var groups=(JArray)government["groups"];
                for(int g=0;g<groups.Count;g++)
                {
                    var group=groups[g];
                    int k=n*GroupKeys.Length+g;
                    int mask=SocietyViews.BlocMask(w,n,g);
                    group["bloc"]=mask;
                    if(p["rank"]!=null)group["rank"]=At(p["rank"],k);
                    group["moodCode"]=At(p["mood"],k);
                    var row=tables.Find("interest_groups",(string)group["id"]);
                    if(row?["story"]!=null)group["story"]=row["story"];
                    group["blocked"]=(mask&~(int)At(p["cabinet"],n)&(int)At(p["insurrection"],n))!=0;
                    if(p["momentum"]!=null)group["momentum"]=At(p["momentum"],k);
                    if(allegiance is not JObject||allegiance["professions"] is not JArray professions)continue;
                    var members=new List<JObject>();
                    foreach(var prof in professions)
                    {
                        string id=(string)prof["id"];
                        int i=tables["professions"].IndexOf(id);
                        double lean=At(p["lean"],(n*tables["professions"].Count+i)*GroupKeys.Length+g,(double?)row?["leanings"]?[id]??0);
                        if(lean>.05)members.Add(new JObject { ["id"]=id,["name"]=prof["name"],["lean"]=lean,["people"]=(double)prof["people"]*lean/100 });
                    }
                    group["members"]=new JArray(members.OrderByDescending(x=>(double)x["people"]).ThenByDescending(x=>(double)x["lean"]));
                }
                foreach(var option in new[]{government["current"]}.Concat(government["options"]))
                {
                    var full=SocietyViews.LegitimacyBreakdown(w,n,(int)option["mask"]);
                    var detail=new JObject();
                    foreach(string key in new[]{"level","total","head","power","votes","allowed","bonus","gain","next","conflicts","entities"})
                        if(full[key]!=null)detail[key]=full[key];
                    option["detail"]=detail;
                }
            }

            public JObject Build()
            {
                var groups=new JArray();
                for(int lg=0;lg<order.Length;lg++)
                {
                    if(order[lg].Length==0)continue;
                    var first=Row(lg,0);
                    groups.Add(new JObject { ["id"]=first["group"],["name"]=first["groupName"]??first["group"],
                        ["current"]=Row(lg,Current(lg))["name"],
                        ["steps"]=new JArray(Enumerable.Range(0,order[lg].Length).Select(k=>Step(lg,k))) });
                }
                var society=new SocietyViews();
                JToken Society(string panel)
                {
                    var view=new JObject();
                    society.Read(w,n,panel,view);
                    return view["society"];
                }
                var government=Society("interests");
                var allegiance=Society("radicals");
                if(government is JObject gov)Government(gov,allegiance);
                var output=new JObject { ["cost"]=cost,["groups"]=groups,["columns"]=ui["columns"],
                    ["seats"]=government is JObject?Seats(government["groups"]):new JArray(),["government"]=government,["allegiance"]=allegiance,
                    ["services"]=LawDetails.Services(w,n),["movements"]=LawDetails.Movements(w,n),
                    ["franchise"]=Current(13),["levels"]=ui["levels"] };
                foreach(string key in new[]{"legitimacy","headGroup","governance","campaigning","confidence"})
                    if(p[key]!=null)output[key=="headGroup"?"head":key]=At(p[key],n);
                if(p["rulers"] is JArray rulers)output["ruler"]=rulers[n];
                if(campaign!=null)output["campaign"]=Campaign();
                var x=NativeImposition.Pending(w,n);
                if((string)x?["stage"]=="open")
                {
                    int lg=(int)x["lg"], step=(int)x["step"];
                    var rule=constants["IMPOSE"];
                    string block=campaign?["lg"]?.Type==JTokenType.Integer&&(int)campaign["lg"]==lg&&(int)campaign["target"]==step
                        ?"enacting":RetryWeek(w,n,lg,step)>week?"locked":CampaignGate(w,n,lg,step)!=null?"gate":null;
                    output["demand"]=new JObject { ["from"]=tables["nations"][(int)x["leader"]]["name"],
                        ["law"]=Row(lg,step)["name"],["block"]=block,["bonus"]=rule["SUCCESS"],
                        ["done"]=rule["DONE_REL"],["relations"]=rule["LATER_REL"],["cohesion"]=rule["LATER_COH"],
                        ["enacted"]=(bool?)x["enacted"]??false };
                }
                return output;
            }
        }
    }
}
