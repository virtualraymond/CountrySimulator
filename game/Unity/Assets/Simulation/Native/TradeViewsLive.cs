using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class TradeViews
    {
        sealed partial class Report
        {
            string EndId(int s) => s<0 ? (string)t["overseas_regions"][~s]["id"] : (string)t["states"][s]["id"];
            JObject Live(string key,in Shipment r,double fee,bool sea,bool mine)
            {
                double landed=r.Landed;
                return new JObject { ["key"]=key,["g"]=r.Good,["from"]=End(r.Src),["to"]=End(r.Dst),["src"]=EndId(r.Src),
                    ["dst"]=EndId(r.Dst),["fromSea"]=r.Src<0,["toSea"]=r.Dst<0,["mine"]=mine,
                    ["nation"]=t["nations"][r.Nation]["id"],["shipped"]=r.Bought,["asked"]=r.Order,
                    ["landed"]=landed,["value"]=r.Bought*landed,["freight"]=fee,
                    ["tariff"]=r.Tariff>0 && r.Border>0 ? r.Tariff*r.Border : 0,["modes"]=sea?"sea":"land" };
            }

            void Catalogue(Dictionary<string,JObject>[] perGood,JArray live)
            {
                var sites=w.State["buildings"].Where(b=>Own((int)b["state"])).GroupBy(b=>(string)b["type"])
                    .ToDictionary(group=>group.Key,group=>group.Count());
                var catalogue=new Dictionary<string,List<string>>();
                foreach(var row in t.Rows("methods").Concat(t.Rows("methodsteps")))
                {
                    string type=(string)row["building"];
                    if(type==null || !((row["delta"]?["outputs"]??row["outputs"]) is JArray outputs)) continue;
                    foreach(var output in outputs)
                    {
                        string id=(string)output["good"];
                        if(id==null || Num(output,"qty")<=0) continue;
                        if(!catalogue.TryGetValue(id,out var list)) catalogue[id]=list=new List<string>();
                        if(list.Count<4 && !list.Contains(type)) list.Add(type);
                    }
                }
                for(int g=0;g<width;g++)
                {
                    var row=goods[g];
                    if(t["goods"][g]["category"]!=null) row["category"]=t["goods"][g]["category"];
                    row["partners"]=new JArray(perGood[g].Values.OrderByDescending(p=>Num(p,"value")).Take(6));
                    row["makers"]=catalogue.TryGetValue((string)row["good"],out var list)?new JArray(list.Select(type=>
                        new JObject {["type"]=type,["count"]=sites.TryGetValue(type,out var count)?count:0})):new JArray();
                }
                var ranked=live.OrderByDescending(r=>Num(r,"asked")*Num(r,"landed")).ToList();
                foreach(var r in ranked.Take(20).Union(ranked.Where(q=>(bool)q["mine"]).Take(20)))
                {
                    var last=records.latest.Find(goods[(int)r["g"]]["good"],r["src"],r["dst"]);
                    if(last!=null) r["last"]=ProgressText.Format(w,last.Resolve())["text"];
                }
            }
        }
    }
}
