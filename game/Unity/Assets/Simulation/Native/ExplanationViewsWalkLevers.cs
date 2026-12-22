#if !UNITY_5_3_OR_NEWER
using System;
using System.Collections.Generic;
using System.Linq;
using System.Globalization;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        static JObject WalkLever(string kind,string label,JObject cmd,string state,string good=null,string cost="free",
            string time="next week",string side="",string note=null,string type=null,double size=0)
        {
            var x=JObject.FromObject(new {kind,label,cmd,state,good,cost,time,side,note});
            if(type!=null) x["type"]=type;
            if(size!=0) x["size"]=size;
            return x;
        }

        bool WalkMine(int s) => me>=0 && Get(w["states"],"nation",s,-1)==me;
        static JObject WalkCommand(string kind,object args) => JObject.FromObject(new {kind,args});
        JObject WorksLever(int s)
        {
            if(!WalkMine(s) || !(w["fiscal"] is JObject f) || Get(f,"works",me)!=0) return null;
            var h=w["households"];
            double jobless=Get(h,"jobless",s)/Math.Max(1e-9,Get(h,"labour",s));
            if(!(jobless>.07)) return null;
            return WalkLever("works","Start the works programme",WalkCommand("set_works",new {on=true}),WalkState(s),
                cost:"wages for the jobless come from the Works line of the budget",
                time:"up to a month: the programme is switched at month end",side:$"the treasury pays {WalkPct(jobless)} of workers' wages",
                note:$"{WalkPct(jobless)} of workers have no job");
        }

        JObject LawsLever(int s,string label) => !WalkMine(s)?null:WalkLever("laws",label,null,WalkState(s),
            cost:"-",time:"months: a law change needs a campaign",side:"changes the law for every state of the nation");

        string WalkMaker(int g)
        {
            var recipes=Recipes.Shared(NativeData.Tables(t));
            string any=null;
            foreach(var row in t["buildings"]["rows"])
            {
                string type=(string)row["id"];
                var outputs=recipes.ForBuilding(new JObject {["type"]=type}).Outputs;
                bool Makes(Recipe.Flow x) => !x.IsService && x.Index==g && x.PerCapacity>0;
                if(outputs.Length>0 && Makes(outputs[0])) return type;
                if(any==null && outputs.Any(Makes)) any=type;
            }
            return any;
        }

        // The fed drawer offers these actions even when no shortage was detected.
        // Suppress choices already shown by the worker's explanation trail.
        partial void FedActions(string state,JObject view)
        {
            int g=DrawerStaple(),s=WhyIndex("states",state);
            var actions=new JArray();
            view["entryActs"]=actions;
            if(g<0 || s<0 || !WalkMine(s)) return;
            var drawn=(view["trail"]?["acts"] as JArray??new JArray()).OfType<JObject>();
            string good=WalkGood(g),name=WhyName("goods",good),place=WhyState(s);
            void Offer(string kind,string label,string tip)
            {
                if(drawn.Any(x=>(string)(x["cmd"] as JObject)?["kind"]=="override" && (string)x["cmd"]["args"]["kind"]==kind &&
                    (string)x["cmd"]["args"]["state"]==state && (string)x["cmd"]["args"]["good"]==good)) return;
                actions.Add(WalkLever(kind,label,WalkCommand("override",new {kind,state,good,weeks=26}),
                    state,good,cost:"",time:"",note:tip));
            }
            Offer("guarantee",$"Guarantee supply of {name} here",$"Guarantee {name} supply in {place} for 26 weeks");
            Offer("export_ban",$"Ban {name} export from {place}",$"Ban {name} exports from {place} for 26 weeks");
            string type=WalkMaker(g);
            if(type==null || drawn.Any(x=>(string)x["kind"]=="build" && (string)x["type"]==type && (string)x["state"]==state)) return;
            string maker=WhyName("buildings",type);
            actions.Add(WalkLever("build","Build "+maker,WalkCommand("state_build",new {type,state,size=1}),
                state,cost:"",time:"",note:$"Build one level of {maker} in {place}",type:type,size:1));
        }

        JObject WalkBuild(int s,int g)
        {
            string type=WalkMaker(g),state=WalkState(s);
            if(type==null) return null;
            var plan=BuildingViews.Plan(world,me,type,1);
            var q=plan["states"]?.FirstOrDefault(x=>(string)x["state"]==state && (string)x["reason"]==null);
            if(q==null || Math.Floor(BuildingViews.Room(world,s,type)+1e-9)<1) return null;
            string price=Math.Floor(((double?)q["cost"]??0)+.5).ToString("N0",CultureInfo.InvariantCulture);
            return WalkLever("build",$"Build 1 {WhyName("buildings",type)} in {WhyState(s)}",WalkCommand("state_build",new {type,state,size=1}),
                state,cost:$"£{price} from the Government Construction budget",time:$"about {(string)q["weeks"]??"?"} weeks to build",
                side:"the new levels need workers and inputs, and run costs a week",type:type,size:1);
        }

        IEnumerable<JObject> WalkRoutes(int s,int g) => (NativeWorld.RouteView(w["trade"]?["routes"],good:g,state:s) as JArray??new JArray()).OfType<JObject>();
        JArray WalkActions(int s,int g,bool glut)
        {
            var acts=new JArray();
            if(!WalkMine(s) || g<0) return acts;
            string state=WalkState(s),good=WalkGood(g),name=WhyName("goods",good),place=WhyState(s);
            bool Match(JToken o) => (string)o["state"]==state && (string)o["good"]==good && (string)o["nation"]==(string)Row("nations",me)["id"];
            if(glut)
            {
                int i=WalkCell(s,g);
                double qtyWeek=Math.Floor(Get(w["markets"],"supply",i)-Get(w["markets"],"demand",i));
                if(qtyWeek>=1 && !(w["nations"]["storeOrders"] as JArray??new JArray()).Any(Match))
                    acts.Add(WalkLever("store",$"Buy the {name} surplus into the treasury store in {place} ({qtyWeek} a week)",
                        WalkCommand("set_store_order",new {state,good,qtyWeek}),state,good,cost:"the treasury pays the going price for the surplus",
                        side:"the treasury holds the stock; it can stop the order any time",size:qtyWeek));
                return acts;
            }
            var build=WalkBuild(s,g);
            if(build!=null) acts.Add(build);
            bool Has(string kind) => (w["trade"]?["overrides"] as JArray??new JArray()).Any(x=>Match(x) && (string)x["kind"]==kind);
            JObject Order(string kind) => WalkCommand("override",new {kind,state,good,weeks=26});
            if(!Has("guarantee"))
                acts.Add(WalkLever("guarantee",$"Guarantee {name} supply in {place}",Order("guarantee"),state,good,
                    "the treasury pays the gap between the cost of landed goods and the price here (Food guarantee line)",
                    "a few weeks: the route steps up a quarter a week",$"draws {name} from your other states that have a surplus, which can reduce their supply"));
            double leaving=0;
            foreach(var r in WalkRoutes(s,g))
                if((int)r["src"]==s && (int)r["good"]==g && (double?)r["flow"]>0 && !WalkFlag(r["blocked"]) && !WalkMine((int)r["dst"]))
                    leaving+=(double)r["flow"];
            if(leaving>0 && !Has("export_ban"))
                acts.Add(WalkLever("export_ban",$"Ban {name} export from {place} ({WalkNumber(leaving)} a week leaves)",
                    Order("export_ban"),state,good,side:$"{name} makers' income in {place} falls",size:leaving));
            return acts;
        }

        JObject WalkFreight(int s,int src)
        {
            var view=new JObject();
            new TransportViews().Read(world,me,"ui/freight",view);
            foreach(int end in new[]{s,src})
            {
                var x=view["needs"].FirstOrDefault(row=>(int)row["s"]==end && (double)row["levels"]>0);
                if(x==null) continue;
                string state=(string)x["state"],type=(string)x["build"];
                double size=(double)x["levels"];
                return WalkLever("build",$"Build {size} {x["buildName"]} in {x["name"]}",WalkCommand("state_build",new {type,state,size}),
                    state,cost:"Government Construction budget",time:"months to build",
                    side:"the carriers need workers; the leg stays crowded until it opens",
                    note:$"freight turns {WalkNumber((double)x["goods"])} goods a week away",type:type,size:size);
            }
            return null;
        }
    }
}
#endif
