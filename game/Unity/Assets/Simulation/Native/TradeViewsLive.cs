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
            static readonly string[] Modes={"road","river","canal","rail","coast","sea"};
            JObject Live(JObject r,bool mine)
            {
                int src=(int)r["src"],dst=(int)r["dst"],g=(int)r["good"];
                double landed=(double?)r["landed"]??(dst<0?0:price[dst*width+g]);
                var modes=NativeRoutes.Path(w,r).Modes.Select(m=>(uint)m<Modes.Length?Modes[m]:"?");
                string description=string.Join(" / ",modes);
                var item=new JObject { ["key"]=r["key"],["g"]=g,["from"]=End(src),["to"]=End(dst),["src"]=NativeRoutes.End(t,src),
                    ["dst"]=NativeRoutes.End(t,dst),["fromSea"]=src<0,["toSea"]=dst<0,["mine"]=mine,
                    ["nation"]=t["nations"][(int)r["nation"]]["id"],["shipped"]=Num(r,"avg"),["asked"]=r["flow"],
                    ["landed"]=landed,["value"]=Num(r,"avg")*landed,["freight"]=Num(r,"freightUnit"),
                    ["tariff"]=Num(r,"tariff")>0 && Num(r,"border")>0 ? Num(r,"tariff")*Num(r,"border") : 0,
                    ["modes"]=description.Length==0 && r["sea"] is JObject?"sea":description };
                if(r["margin"]!=null) item["margin"]=r["margin"];
                return item;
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
                    string key=goods[(int)r["g"]]["good"]+"|"+r["src"]+"|"+r["dst"];
                    if(records.latest.TryGetValue(key,out var node)) r["last"]=ProgressText.Format(w,ReportEvent.Resolve(node.Value.Reason))["text"];
                }
            }
        }
    }
}
