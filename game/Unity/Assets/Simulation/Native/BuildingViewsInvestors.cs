using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class BuildingViews
    {
        // Pending public orders share the same slot family as the settled room quote.
        public static string RoomGroup(string type)=>Slot(type)??type;

        static JObject Expansion(GameTables t,JObject detail)
        {
            if(detail==null) return null;
            var at=detail["at"];
            var services=t.Has("services")?t.Rows("services").ToList():
                t.Rows("goods").Where(g=>(string)g["kind"] is "service" or "freight").ToList();
            double people=at["staff"].Sum(j=>(double)j["n"]);
            double? Productivity(JToken v)=>people>0?52*((double)v["rev"]-v["in"].Sum(i=>(double)i["value"]))/people:null;
            JObject Line(JToken item)
            {
                int index=(int)item["item"]["idx"];
                string kind=(string)item["item"]["kind"];
                var row=kind=="good"?t["goods"][index]:services[index];
                return new JObject { ["id"]=row["id"],["name"]=kind=="good"?row["name"]??row["id"]:row["id"],
                    ["kind"]=kind,["qty"]=item["qty"],["value"]=item["value"] };
            }
            string Job(int p)=>t.Has("professions") && p>=0 && p<t["professions"].Count?
                (string)t["professions"][p]["name"]??"Workers":"Workers";
            return new JObject { ["bal"]=at["bal"],["impact"]=at["impact"],["run"]=at["run"],
                ["balNo"]=(detail["no"] as JObject)?["bal"]??at["bal"],["prod"]=Productivity(at),
                ["prodNow"]=Productivity(detail["now"]),["out"]=new JArray(at["out"].Select(Line)),
                ["in"]=new JArray(at["in"].Select(Line)),["jobs"]=new JArray(at["staff"].Select(j=>
                    new JObject { ["prof"]=Job((int)j["prof"]),["n"]=j["n"],["wage"]=j["wage"] })) };
        }

        static JArray Pending(NativeWorld w,int n)
        {
            var t=NativeData.Tables(w.Data);
            var pending=new JArray();
            foreach(var cmd in w.Inbox)
            {
                if((string)cmd["kind"]!="state_build" || (string)cmd["src"]=="ai" ||
                    !(cmd["args"] is JObject args) || Has(args["leg"]) ||
                    (string)cmd["nation"]!=(string)t["nations"][n]["id"]) continue;
                int s=args["state"]?.Type==JTokenType.Integer?(int)args["state"]:t["states"].IndexOf((string)args["state"]??"");
                if(s<0 || NativeConstruction.Check(w,n,args)!=null) continue;
                pending.Add(new JObject { ["state"]=s,["type"]=args["type"],["size"]=args["size"]??1 });
            }
            return pending;
        }

        static JArray Queued(NativeWorld w,int n,string type,int state,JArray pending)
        {
            var t=NativeData.Tables(w.Data);
            var recipes=Recipes.Shared(t);
            IEnumerable<int> Items(string id,int s)
            {
                var b=w.State["buildings"].OfType<JObject>().FirstOrDefault(x=>(string)x["type"]==id &&
                    (int)x["state"]==s && !Flag(x,"closed") && !Flag(x,"plot") && !Has(x["into"]));
                var recipe=b==null?recipes.Find(NativeInvestment.OpeningMethod(w,n,id,s)) ??
                    recipes.All.FirstOrDefault(r=>r.Type==id):recipes.ForBuilding(b);
                if(recipe==null) yield break;
                foreach(var flow in recipe.Outputs.Concat(recipe.Inputs).Concat(recipe.Running))
                    yield return flow.IsService?~flow.Index:flow.Index;
            }
            var keys=Items(type,state).ToHashSet();
            var by=new Dictionary<string,double>();
            var order=new List<string>();
            foreach(var q in (w.State["sites"] as JArray??new JArray())
                .Concat(w.State["fiscal"]?["queue"] as JArray??new JArray()).Concat(pending))
            {
                if(Flag(q,"done") || Flag(q,"abandoned") || Has(q["retool"]) || (int?)q["leg"]>=0 ||
                    Nation(w,(int)q["state"])!=n || !((double?)q["size"]>0)) continue;
                string id=(string)q["type"];
                var row=t.Find("buildings",id);
                if(row==null || row["output"]?.Type==JTokenType.String || id=="railway" ||
                    !Items(id,(int)q["state"]).Any(keys.Contains)) continue;
                if(!by.ContainsKey(id)) { order.Add(id); by[id]=0; }
                by[id]+=(double)q["size"];
            }
            return new JArray(order.OrderByDescending(id=>by[id]).Select(id=>new JObject { ["type"]=id,["levels"]=by[id] }));
        }

        static double? Finite(double value)=>double.IsInfinity(value)||double.IsNaN(value)?null:value;

        internal static JObject Investors(NativeWorld w,int n,string type,JObject row,int? selected=null,bool direct=false,Func<bool> stopped=null)
        {
            if(row==null) return null;
            var pending=Pending(w,n);
            var only=selected.HasValue?new JObject {["type"]=type,["state"]=selected.Value}:null;
            var t=NativeData.Tables(w.Data);
            var all=w.State["invest"]?["profitRing"] is JObject ?
                NativeInvestment.Candidates(w,new JArray(),new JObject { ["pending"]=pending },n,n,only:only,reportType:type,stopped:stopped)
                    .OfType<JObject>().Where(c=>(string)c["type"]==type).ToArray():Array.Empty<JObject>();
            string slot=Slot(type);
            string crop=type switch { "cottonp"=>"cotton","sugarp"=>"sugar","tobaccop"=>"tobacco","teap"=>"tea",
                "coffeep"=>"coffee","silkp"=>"silk","vineyard"=>"vine","stock"=>"pasture",_=>null };
            string mineral=type switch { "rubberp"=>"rubber","coalmine"=>"coal","ironmine"=>"iron","goldmine"=>"gold",
                "silvermine"=>"silver","sulfurpit"=>"sulphur","derrick"=>"oil","coppermine"=>"copper",_=>null };
            string kind=type is "port" or "shipyard"?"harbour":mineral!=null?"deposit":slot!=null?"land":null;
            var states=new JArray();
            var quoteSite=direct?NativeInvestment.PreviewQuotes(w,n):null;
            // Match Population's state total. The staffing estimate below covers one profession.
            var jobless=w.State["households"]?["jobless"] is JObject field?w.Column(field):null;
            for(int s=0;s<t["states"].Count;s++)
            {
                if(stopped?.Invoke()==true)throw new OperationCanceledException();
                if((selected.HasValue && s!=selected.Value) || Nation(w,s)!=n) continue;
                var st=t["states"][s];
                var dep=mineral==null?null:st["deposits"]?.FirstOrDefault(d=>(string)d["good"]==mineral);
                double? cap=null;
                if(row["output"]?.Type!=JTokenType.String)
                {
                    if(kind=="harbour" && !((double?)st["harbour"]>0)) cap=0;
                    if(crop!=null && st["crops"]?.Values<string>().Contains(crop)!=true) cap=0;
                    else if(slot!=null) cap=(double?)st["slots"]?[slot]??0;
                    else if(mineral!=null) cap=(double?)dep?["known"]??0;
                }
                var c=all.FirstOrDefault(j=>(int)j["state"]==s);
                var hold=c==null?null:(direct?quoteSite(c):NativeInvestment.PrivateQuote(w,n,c))["why"];
                var u=c?["perUnit"] as JObject;
                if(direct)
                {
                    var quote=new JObject { ["state"]=st["id"],["hold"]=hold,["cap"]=cap,["room"]=Finite(Room(w,s,type)) };
                    if(!selected.HasValue)
                    {
                        quote["expand"]=Expansion(t,NativeInvestment.Detail(c));
                        quote["bal"]=u?["bal"];
                    }
                    states.Add(quote);
                    continue;
                }
                var p=c?["place"] as JObject;
                var staff=p?["staff"] as JObject;
                int prof=(int?)staff?["prof"]??-1;
                var view=new JObject { ["state"]=st["id"],["candidate"]=c!=null,["hold"]=hold,
                    ["ownRet"]=(p?["own"] as JObject)?["ret"],["newLine"]=Flag(p,"newLine"),
                    ["imports"]=p==null?(bool?)null:Flag(p,"imports"),["buys"]=p?["buys"],["makes"]=p?["makes"],
                    ["staffPool"]=(double?)staff?["pool"]??0,["staffFree"]=Finite((double?)staff?["free"]??double.NaN),
                    ["staffPerUnit"]=staff?["perCap"],["staffProf"]=prof>=0 && t.Has("professions") && prof<t["professions"].Count?
                        t["professions"][prof]["name"]:null,["cap"]=cap,["room"]=Finite(Room(w,s,type)),
                    ["deposit"]=dep==null?null:new JObject { ["good"]=dep["good"],["known"]=(double?)dep["known"]??0,
                        ["potential"]=dep["potential"] }, ["expand"]=Expansion(t,NativeInvestment.Detail(c)) };
                foreach(string key in new[]{"ret","raw","rev","bal","hurdle","signal","coming","exp","cost"}) view[key]=u?[key];
                if(c!=null) view["funding"]=c["funding"];
                if(jobless?.Length==t["states"].Count)view["jobless"]=Finite(NativeWorld.NumberAt(jobless,s));
                states.Add(view);
            }
            if(direct)return new JObject { ["states"]=states };
            return new JObject { ["type"]=type,["public"]=Flag(row,"public"),["fixed"]=Fixed(type),
                ["unlockTechs"]=row["unlockTechs"]??new JArray(),["limitKind"]=kind,["limitOf"]=slot??mineral,
                ["minSize"]=Flag(all.FirstOrDefault(),"whole")?1:.5,["states"]=states,
                ["queued"]=all.Length>0?Queued(w,n,type,(int)all[0]["state"],pending):new JArray() };
        }
    }
}
