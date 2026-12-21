using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class StatusViews
    {
        sealed partial class Reader
        {
            static bool Active(JToken x) => x != null && x.Type != JTokenType.Null &&
                (x is JContainer || (x.Type == JTokenType.String ? (string)x != "" : (bool)x));

            public void Outliner(JObject o, JObject works,bool compact)
            {
                var prices = compact ? null : new JObject();
                var profits = compact ? null : new JObject();
                var sites = compact ? new Dictionary<string,double?>() : null;
                var rows = compact ? new Dictionary<string,double[]>() : null;
                var goods = compact ? new Dictionary<string,int>() : null;
                if(compact)
                    for(int i=0;i<t["goods"].Count;i++) goods[(string)t["goods"][i]["id"]]=i;
                int vacancies = 0, shortages = 0, losses = 0, quota = 0;
                double[] cells = world.Column<double>(state["markets"]["price"]);
                int[] owner = world.Column<int>(state["states"]["nation"]);
                foreach (int s in own)
                {
                    if (At("labour","quotaHit",s) > 0) quota++;
                    if(compact)
                    {
                        int width=t["goods"].Count;
                        var samples=new double[width];
                        Array.Copy(cells,s*width,samples,0,width);
                        rows[(string)t["states"][s]["id"]]=samples;
                        continue;
                    }
                    var row = new JObject();
                    for (int i=0; i<t["goods"].Count; i++)
                        row[(string)t["goods"][i]["id"]] = cells[s*t["goods"].Count+i];
                    prices[(string)t["states"][s]["id"]] = row;
                }
                foreach (var b in state["buildings"])
                {
                    if (owner[(int)b["state"]] != n) continue;
                    var account = b["acct"] as JObject;
                    var profit=WeeklyAccount.Optional(account,WeeklyAccount.Field.Profit);
                    if(compact) sites[(string)b["id"]]=profit;
                    else profits[(string)b["id"]]=profit;
                    if (Active(b["plot"]) || Active(b["closed"])) continue;
                    if ((BuildingMetrics.Read(b,BuildingMetrics.Field.Vacancies)??0) >= 4) vacancies++;
                    if (Active(b["short"])) shortages++;
                    else if (WeeklyAccount.Optional(account,WeeklyAccount.Field.Profit) < 0 && WeeklyAccount.Optional(account,WeeklyAccount.Field.Revenue) > 0) losses++;
                }
                double unfunded = At("invest","unfunded",n) ?? 0;
                if(compact)
                {
                    o.AddAnnotation(rows);
                    o.AddAnnotation(goods);
                    o.AddAnnotation(sites);
                }
                else
                {
                    o["statePrices"] = prices;
                    o["profits"] = profits;
                }
                o["confidence"] = At("banks","conf",n);
                o["binding"] = JObject.FromObject(new {
                    kind = unfunded > 0 ? "capital" : vacancies > 0 ? "labour" : "resources",
                    capital = new { count = unfunded, cost = At("invest","unfundedCost",n) ?? 0 },
                    labour = new { count = vacancies, quotaStates = quota },
                    resources = new { @short = shortages, loss = losses }
                });
                if ((state["politics"] as JObject)?["campaign"]?[n] is JObject campaign)
                    o["enactment"] = Enactment(campaign);
                else o.Remove("enactment");
                o["paused"] = Active(works["paused"]) && !Active(works["cashHold"]);
                o["cashHold"] = works["cashHold"];
                var fields = new[] { "type","state","size","public","work","weeksLeft","stalled","shortages" };
                var projects = new JArray();
                foreach (var item in works["sites"])
                {
                    var project = new JObject();
                    foreach (var key in fields) if (item[key] != null) project[key] = item[key];
                    projects.Add(project);
                }
                o["projects"] = projects;
                o["waiting"] = new JArray(works["queue"].Select(x=>new JObject {
                    ["type"]=x["type"],["state"]=x["state"],["size"]=x["size"],["queued"]=true
                }));
            }

            JObject Enactment(JObject c)
            {
                var lg = c["lg"];
                int step = (int)c["target"];
                var odds = NativePolitics.Odds(world,n,lg,step,c);
                var votes = NativePolitics.CabinetVotes(world,n,lg,step);
                int open = Enumerable.Range(0,8).Count(i=>votes[i]<0 &&
                    !c["conceded"].Values<int>().Contains(i) && !c["patron"].Values<int>().Contains(i));
                JObject law = null;
                if (lg.Type == JTokenType.Integer && t.Has("laws"))
                {
                    int i = NativePolitics.LawRow(world,(int)lg,step);
                    if (i >= 0) law = t["laws"][i];
                }
                string key = lg.ToString();
                var enactment = new JObject {
                    ["name"]=(string)law?["name"] ?? key.Substring(Math.Min(key.Length,4))+" tax",
                    ["phase"]=(int?)c["phase"]??0,["phases"]=3,["setbacks"]=(int?)c["setbacks"]??0,["max"]=3,
                    ["success"]=(double)odds["pass"]+(double)odds["adv"],["next"]=(double?)c["next"]??(double)odds["interval"],
                    ["halted"]=Active(c["stalled"]),["mods"]=c["mods"] as JArray ?? new JArray(),["open"]=open
                };
                if (law != null) { enactment["group"]=law["group"]; enactment["law"]=law["id"]; }
                foreach (var field in new[]{"pass","adv","debate","stall","win","interval"}) enactment[field]=odds[field];
                return enactment;
            }
        }
    }
}
