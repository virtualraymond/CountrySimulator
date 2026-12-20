using System;
using System.Linq;
using System.Globalization;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ContextViews
    {
        sealed partial class Menu
        {
            void Good(string good,string sid)
            {
                int g=t["goods"].IndexOf(good);
                string name=Name("goods",good),home=(string)t["nations"][me]["name"];
                title=home==null?name:name+" in the "+home+" market";
                icon="g-"+good;
                var args=Action("good",good);
                if(!string.IsNullOrEmpty(sid)) args["state"]=sid;
                items.Add(Item("Information"+(string.IsNullOrEmpty(sid)?"":" in "+Name("states",sid)),"info",Open("good",args)));
                int cap=t["states"].IndexOf((string)t["nations"][me]["capital"]??"");
                if(cap<0) cap=Array.IndexOf(owners,me);
                string at=sid??(cap>=0?(string)t["states"][cap]["id"]:null);
                if(!string.IsNullOrEmpty(at))
                {
                    bool pinned=hit["pins"]?.Any(x=>(string)x["route"]=="good"&&(string)x["id"]==good&&
                        (string.IsNullOrEmpty((string)x["state"])||(string)x["state"]==at))??false;
                    items.Add(Item(pinned?"Unpin from Outliner":"Pin to Outliner","pin",Action(pinned?"unwatch":"watch",
                        new JObject {["kind"]="price",["state"]=at,["good"]=good})));
                }
                items.Add(Duty(good,g,name));
                items.Add(Item("Routes carrying it","wagon",Open("trade",new JObject {["tab"]="routes",["good"]=good})));
                items.Add(Item("Guarantee supply or ban exports","shield",Open("trade",new JObject {["tab"]="overrides",["good"]=good})));
                bool service=t.Has("services")?t["services"].IndexOf(good)>=0:(string)t.Find("goods",good)?["kind"] is "service" or "freight";
                if(g>=0 && !service && state["nations"]["tariffImp"] is JObject)
                {
                    items.Add(Rule("Tariffs"));
                    items.Add(Tariff(good,g,true));items.Add(Tariff(good,g,false));
                }
                AddTypes(good,"output"); AddTypes(good,"input");
            }
            sealed class TypeInfo
            {
                public string Id,Name;
                public string[] Needs;
                public int Levels,Coming;
                public bool Locked=>Needs.Length>0;
            }
            static bool Present(JToken value)=>value!=null && value.Type!=JTokenType.Null;
            void AddTypes(string good,string role)
            {
                var types=new Dictionary<string,TypeInfo>();
                var via=new HashSet<string>();
                foreach(string table in new[]{"methods","methodsteps"})
                foreach(var row in t.Rows(table))
                {
                    string id=(string)row["building"];
                    bool step=table=="methodsteps";
                    if(string.IsNullOrEmpty(id)||step&&((string)row["group"]=="alias"||id=="plots")) continue;
                    var recipe=step?row["delta"] as JObject:row;
                    if(recipe?[role+"s"]?.Any(x=>(string)x["good"]==good&&(double?)x["qty"]>0)!=true) continue;
                    via.Add((string)row["id"]);
                    var needs=(row["needs"] as JArray??new JArray()).Values<string>();
                    if(!step) needs=needs.Concat((t.Find("buildings",id)?["unlockTechs"] as JArray??new JArray()).Values<string>()).Distinct();
                    var missing=needs.Where(key=>!Known(key)).ToArray();
                    if(!types.TryGetValue(id,out var type))
                    {
                        string name=id=="plots"?"Subsistence Farming":(string)t.Find("buildings",id)?["name"]??id;
                        types[id]=new TypeInfo {Id=id,Name=name,Needs=missing};
                    }
                    else if(missing.Length==0) type.Needs=missing;
                }
                if(types.Count==0) return;
                var coming=new Dictionary<(string,int),int>();
                void Queue(JToken q)
                {
                    if((int?)q["nation"]!=me || !((int?)q["size"]>0)) return;
                    var key=((string)q["type"],(int)q["state"]);
                    coming.TryGetValue(key,out int current);
                    coming[key]=current+(int)q["size"];
                }
                foreach(var s in state["sites"]??new JArray())
                    if(!Flag(s["done"])&&!Flag(s["abandoned"])&&!Flag(s["retool"])) Queue(s);
                foreach(var q in state["fiscal"]?["queue"]??new JArray())
                    if(!((int?)q["leg"]>=0)) Queue(q);
                foreach(var b in state["buildings"])
                {
                    string id=(string)b["type"];
                    int s=(int)b["state"];
                    if(Flag(b["plot"])||id=="plots"||Present(b["into"])||owners[s]!=me||!types.TryGetValue(id,out var type)) continue;
                    coming.TryGetValue((id,s),out int pending);
                    coming.Remove((id,s));
                    if(!((string)b["method"]??"").Split('+').Any(via.Contains)) continue;
                    type.Levels+=(int?)b["levels"]??0;
                    type.Coming+=pending;
                }
                items.Add(Rule(role=="output"?"Produced in":"Consumed in"));
                foreach(var type in types.Values.OrderBy(x=>x.Locked).ThenByDescending(x=>x.Levels+x.Coming)
                    .ThenBy(x=>x.Name,StringComparer.Create(CultureInfo.GetCultureInfo("en-US"),false)))
                {
                    string name=type.Name;
                    bool built=type.Levels+type.Coming>0;
                    var item=Item("Expand "+name,"crane",Open("planner",new JObject {["type"]=type.Id,["good"]=good,["role"]=role}),
                        type.Locked?"needs "+string.Join(", ",type.Needs.Select(id=>Name("techs",id))):null);
                    item["type"]=type.Id;item["name"]=name;
                    item["count"]=type.Levels+(type.Coming!=0?"+"+type.Coming:"");
                    item["dim"]=!type.Locked&&!built;
                    item["countAct"]=Open(built?"building":"planner",Action("type",type.Id));
                    item["countTip"]=built?"Your "+name+": "+type.Levels+" levels"+(type.Coming!=0?", "+type.Coming+" queued or under construction":"")+". Open them":
                        "You have no "+name+": open Construction";
                    items.Add(item);
                }
            }
        }
    }
}
