using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ConstructionViews
    {
        public JObject WorksQueue(NativeWorld w,int n) => QueueView(w,n,true);
        JObject QueueView(NativeWorld w,int n,bool forecast=false)
        {
            var world=w.State; var f=world["fiscal"] as JObject;
            bool empty=At(w,world["nations"]["treasury"],n)<=0;
            bool auto=At(w,f?["worksAutoPause"],n)!=0, manual=At(w,f?["worksPaused"],n)==1, paused=manual||auto&&empty;
            var queue=new JArray();
            double queued=0;
            var mine=Sites(w).Where(a=>Host(w,(int)a["state"])==n).OrderByDescending(a=>Num(a,"front"))
                .ThenByDescending(a=>Yes(a["priority"])).ToArray();
            var eff=Efficiency(w,n);
            int service=NativeServices.ServiceOf(w), ng=(int)world["dims"]["nGoods"];
            // Efficiency also defaults to zero when the construction service is unavailable.
            bool zeroSupply=service>=0 && Yes(world["services"]?["supply"]) &&
                (double?)eff["offered"]==0 && (double?)eff["made"]==0;
            var sites=new JArray();
            JObject Spending() => new JObject {["paid"]=0,["week"]=0,["left"]=0};
            var spend=new JObject {["gov"]=Spending(),["priv"]=Spending()};
            var ahead=new Dictionary<string,double> {["gov"]=0,["priv"]=0};
            foreach (var site in mine)
            {
                bool gov=Public(site), retool=Yes(site["retool"]);
                string side=gov?"gov":"priv";
                int s=(int)site["state"];
                double crew=Num(site,"crewWeeks"),done=Num(site,"workDone"),left=retool?0:Math.Max(0,crew-done);
                double got=Num(site,"cpLast"),post=Num(site,"cpPostLast");
                double remaining=service<0?0:left*NativeServices.CpPrice(w,s);
                if (!retool && site["mat"] is JObject mat)
                    foreach (var p in mat.Properties())
                        if ((int?)w.Data["goods"]["index"][p.Name] is int g)
                            remaining+=Math.Max(0,Need(site,p.Name))*At(w,world["markets"]["price"],s*ng+g);
                var cost=new JObject {["paid"]=Num(site,"paid"),["week"]=Num(site,"payLast"),["left"]=remaining,
                    ["payer"]=gov?"treasury":Yes(site["foreclosed"])?"bank":"owners"};
                foreach (string key in new[]{"paid","left"}) spend[side][key]=Num(spend[side],key)+Num(cost,key);
                var needs=new JArray();
                bool waiting=crew!=0 && done/crew<1 && !retool && got<=0;
                if (waiting && post<=0 && !Yes(site["stall"]) && site["want"] is JObject want)
                    foreach (var p in want.Properties()) if ((double)p.Value>1e-9) needs.Add(p.Name);
                var row=new JObject {["cost"]=cost,["left"]=left,["type"]=site["type"],["state"]=State(w,s),
                    ["size"]=site["size"],["all"]=Num(site,"sizeAll",Num(site,"size")),["public"]=gov,["cancel"]=Cancellation(w,n,site),
                    ["work"]=crew!=0?done/crew:(double?)null,["waiting"]=waiting && post>0 && Yes(eff["dry"]),["needs"]=needs,
                    ["noPoints"]=zeroSupply && waiting && post>0 && !Yes(site["stall"]) && (double?)site["cpLast"]==0,
                    ["cp"]=crew>0?new JObject {["got"]=got,["rate"]=Num(site,"rate",20),["ahead"]=ahead[side],["priority"]=Yes(site["priority"])}:null,
                    ["stalled"]=Yes(site["stall"]),["stuck"]=Num(site,"stuck"),["limit"]=52,["shortages"]=Shortages(w,site),
                    ["got"]=crew>0?got:0,["active"]=crew>0&&got>0?1:0};
                // New sites start at age zero. Settlement advances age and records cpPostLast even for zero demand.
                if(service>=0 && !gov && waiting && crew>0 && (double?)site["age"]==0 && site["cpPostLast"]==null &&
                    (double?)site["workDone"]==0 && (double?)site["cpLast"]==0 && !Yes(site["stall"]) &&
                    needs.Count==0 && !row["shortages"].HasValues)
                    row["firstAllocation"]=true;
                if ((int?)site["leg"]>=0)
                {
                    int leg=(int)site["leg"]; double size=NativeConstruction.LegSize(w,leg);
                    row["levels"]=1; row["track"]=size>0?Num(site,"size")/size:0;
                    row["to"]=OtherEnd(w,leg,(int?)site["end"]??0);
                }
                if (forecast) { row.Merge(Forecast(site)); row["allWeeks"]=row["weeksLeft"]; }
                else if (crew-done>0 && got>0)
                {
                    row["workLeft"]=crew-done;
                    row["weeklyWork"]=new JArray(Samples(site));
                }
                sites.Add(row); ahead[side]+=got; queued+=left;
            }
            foreach (var group in sites.Where(r=>Yes(r["public"]) && r["to"]==null && Num(r,"size")==1 && Num(r,"all")==1)
                .GroupBy(r=>((string)r["type"],(string)r["state"])))
            {
                if (group.Count()>1) foreach (var r in group) if (r["cancel"] is JObject c) c["levels"]=group.Count();
            }
            if (f?["queue"] is JArray orders) foreach (var q in orders.Where(a=>(int)a["nation"]==n))
            {
                string type=(string)q["type"];
                int s=(int)q["state"];
                string why=paused || At(w,f["forced"],n)!=0?"paused":
                    !NativeConstruction.ShareAllows(w,n,type)?"share":
                    (int?)q["ai"]!=1 && !((int?)q["leg"]>=0) && NativeConstruction.WaitingForPrivate(w,s,type)?"private_site":null;
                queue.Add(new JObject {["state"]=State(w,s),["type"]=type,["size"]=q["size"],["leg"]=q["leg"],["week"]=q["week"],["why"]=why});
                if ((int?)w.Data["buildings"]["index"][type] is int i)
                    queued+=Crew(w.Data["buildings"]["rows"][i])*Num(q,"size")*((int?)q["leg"]>=0?NativeConstruction.LegSize(w,(int)q["leg"]):1);
            }
            double made=Num(eff,"made");
            var points=new JObject {["made"]=made,["queued"]=queued,["weeks"]=queued>.05&&made>.05?Math.Ceiling(queued/made):(double?)null};
            var receipts=world["invest"]?["constructionReceipts"] as JArray;
            var goods=Goods(w,n,receipts?.OfType<JObject>().Where(a=>Host(w,(int)a["state"])==n)??mine);
            foreach (var key in new[]{"gov","priv"}) spend[key]["week"]=goods[key]["total"];
            var values=Series("ownersCash",n);
            int last=values.Count-1;
            var pool=new JObject {["cash"]=At(w,world["nations"]["ownersCash"],n),
                ["history"]=values,["change"]=last>0?(double?)values[last]-(double?)values[last-1]:null};
            if((int)world["week"]>0 && world["flows"]?["divPool"] is JToken dividends && dividends.Type!=JTokenType.Null)
                pool["reinvested"]=At(w,dividends,n);
            return new JObject {["week"]=world["week"],["eff"]=eff,["points"]=points,["queue"]=queue,["spend"]=spend,
                ["goods"]=goods,["pool"]=pool,["treasuryEmpty"]=empty,["paused"]=paused,["cashHold"]=!manual&&paused,
                ["autoPause"]=auto,["autoBuild"]=At(w,world["ai"]?["autoBuild"],n)!=0,["privateBan"]=Yes(world["invest"]?["banPrivate"]),["sites"]=sites};
        }

        JObject Goods(NativeWorld w,int n,IEnumerable<JObject> receipts)
        {
            var bill=bills?[n.ToString()] as JObject;
            var parts=bill?["goods"] as JObject??new JObject();
            double per=Num(bill,"wage")+parts.Properties().Sum(p=>(double)p.Value);
            JObject Side(bool government)
            {
                double total=0,wage=0;
                var by=new Dictionary<string,double>();
                void Add(string id,double value) => by[id]=(by.TryGetValue(id,out double x)?x:0)+value;
                foreach (var site in receipts.Where(a=>Public(a)==government && Num(a,"payLast")>0))
                {
                    double paid=Num(site,"payLast"), own=0;
                    total+=paid;
                    if (site["payLastG"] is JObject inputs) foreach (var p in inputs.Properties())
                    {
                        own+=(double)p.Value; Add(p.Name,(double)p.Value);
                    }
                    double pts=Math.Max(0,paid-own);
                    if (pts<=0) continue;
                    if (per<=0) { wage+=pts; continue; }
                    wage+=pts*Num(bill,"wage")/per;
                    foreach (var p in parts.Properties()) Add(p.Name,pts*(double)p.Value/per);
                }
                return new JObject {["total"]=total,["wage"]=wage,["lines"]=new JArray(by.Where(p=>p.Value>.005)
                    .OrderByDescending(p=>p.Value).Select(p=>new JObject {["good"]=p.Key,["value"]=p.Value}))};
            }
            var g=Series("conGov",n); var p=Series("conPriv",n);
            var chart=new JObject {["fromWeek"]=(int)w.State["week"]-g.Count+1,
                ["values"]=new JArray(g.Zip(p,(a,b)=>((double?)a??0)+((double?)b??0)))};
            return new JObject {["gov"]=Side(true),["priv"]=Side(false),["chart"]=chart};
        }
    }

    public static partial class NativeConstruction
    {
        internal static bool WaitingForPrivate(NativeWorld w,int s,string type) =>
            LimitRoom(w,s,type)+1e-9<1 && PrivateLevels(w,s,type)>0;
    }
}
