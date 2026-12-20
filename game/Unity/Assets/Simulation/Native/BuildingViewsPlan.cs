using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class BuildingViews
    {
        readonly ConstructionViews history;
        readonly bool local;
        public BuildingViews(ConstructionViews construction=null)
        {
            history=construction??new ConstructionViews();
            local=construction==null;
        }

        public void Record(NativeWorld w,int n,JObject scratch,JArray reasons)
        {
            if(local) history.Record(w,n,scratch,reasons);
        }

        static JArray Projects(NativeWorld w,int n,int s,string type,ConstructionViews history,out double building)
        {
            bool rail=type=="railway" && NativeConstruction.LinesOn(w);
            var projects=new JArray();
            building=0;
            foreach(JObject site in w.State["sites"] as JArray ?? new JArray())
            {
                if((int)site["state"]!=s || (string)site["type"]!=type || Flag(site,"done") || Flag(site,"abandoned")) continue;
                bool gov=(int?)site["ownerType"]==4 && (string)site["purpose"]=="state";
                bool priority=Flag(site,"priority");
                int leg=(int?)site["leg"]??-1;
                double size=(double)site["size"];
                bool group=gov && !Has(site["retool"]) && leg<0 && size==1 && !((double?)site["sizeAll"]>1);
                var cancel=ConstructionViews.Cancellation(w,n,site);
                building+=size/(rail && leg>=0?NativeConstruction.LegSize(w,leg):1);
                var lead=group?projects.FirstOrDefault(p=>p["levels"]!=null && (bool)p["priority"]==priority):null;
                if(lead!=null)
                {
                    lead["levels"]=(int)lead["levels"]+1;
                    if(cancel!=null) { cancel["levels"]=lead["levels"]; lead["cancel"]=cancel; }
                    continue;
                }
                var project=history.Forecast(site);
                if(group) { project["levels"]=1; project["priority"]=priority; }
                project["cancel"]=cancel;
                project["shortages"]=ConstructionViews.Shortages(w,site);
                project["public"]=gov;
                project["stalled"]=Flag(site,"stall");
                if(site["stuck"]!=null) project["stuck"]=site["stuck"];
                project["limit"]=52;
                double weeks=(double?)site["crewWeeks"]??0;
                project["work"]=weeks>0?(double?)site["workDone"]/weeks:null;
                project["cp"]=weeks>0?new JObject { ["bought"]=(double?)site["cpLast"]??0,["own"]=(double?)site["ownLast"]??0 }:null;
                project["materials"]=new JArray((site["mat"] as JObject ?? new JObject()).Properties().Select(p=>
                    new JObject { ["good"]=p.Name,["total"]=p.Value,["got"]=(double?)site["got"]?[p.Name]??0 }));
                projects.Add(project);
            }
            return projects;
        }

        static void CompletePlan(NativeWorld world,int n,string type,int size,JObject plan,BuildingViews reader)
        {
            // Rail checks can upgrade a legacy rail cache. Keep inspection isolated.
            var w=NativeInvestment.ReportFork(world);
            var t=NativeData.Tables(w.Data);
            var row=t.Find("buildings",type);
            var history=reader?.history??new ConstructionViews();
            var states=new JArray();
            var f=w.State["fiscal"] as JObject;
            for(int s=0;s<t["states"].Count;s++) if(Nation(w,s)==n)
            {
                var id=t["states"][s]["id"];
                var q=row==null?new JObject { ["reason"]=f==null?"no_fiscal":"unknown_type",["cost"]=null,
                    ["weeks"]=null,["leg"]=null,["end"]=null,["materials"]=new JArray() }:ConstructionViews.Choice(w,n,s,row);
                q.Remove("room"); q.Remove("type");
                q["state"]=id;
                double crew=(double?)(row?["build"] as JObject)?["crewWeeks"]??(double?)row?["buildLabourWeeks"]??0;
                if(crew<=0 || size<=0) { q["cost"]=null; q["materials"]=new JArray(); }
                if(crew<=0) q["weeks"]=null;
                if(size!=1 && row!=null)
                {
                    q["reason"]=f==null?"no_fiscal":NativeConstruction.Check(w,n,new JObject { ["type"]=type,["state"]=id,["size"]=size });
                    if(Has(q["cost"]))
                    {
                        double scale=Has(q["leg"])?NativeConstruction.LegSize(w,(int)q["leg"]):1;
                        q["cost"]=NativeInvestment.ProjectCost(w,type,s,size*scale);
                        foreach(var m in q["materials"]) m["qty"]=(double)m["qty"]*size;
                    }
                }
                q["queued"]=plan["queue"].Where(a=>(string)a["type"]==type && (string)a["state"]==(string)id).Sum(a=>(double)a["size"]);
                q["projects"]=Projects(w,n,s,type,history,out double building);
                q["building"]=building;
                q["outcome"]=null;
                states.Add(q);
            }
            var eligible=w.State["buildings"].Where(b=>(string)b["type"]==type && !Flag(b,"closed") && Nation(w,(int)b["state"])==n).ToList();
            var active=new JArray((f?["nudges"] as JArray??new JArray()).Where(x=>(int)x["nation"]==n && (string)x["kind"]=="licence"));
            if(f!=null && Subsidies(w,n).Values<string>().Contains(type)) active.Add(new JObject { ["kind"]="subsidy",["type"]=type });
            plan["states"]=states;
            plan["week"]=w.State["week"];
            plan["type"]=type;
            plan["size"]=size;
            var effects=new JArray();
            string key=type=="port"?"portCost":type is "wagonyard" or "railway"?"carrierCost":null;
            if(key!=null) foreach(var e in Effects(w,n,key)) effects.Add(e.text);
            foreach(var e in Effects(w,n,"buildSpeed")) effects.Add(e.text);
            plan["principles"]=effects;
            plan["subsidy"]=new JObject { ["reason"]=f==null?"no_fiscal":row==null?"unknown_type":null,["active"]=active,
                ["eligible"]=eligible.Count,["weekly"]=eligible.Sum(b=>-Math.Min(0,WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Profit)??0)) };
            plan["receipt"]=null;
            plan["investors"]=Investors(w,n,type,row);
            if(reader==null) return;
            var byType=new JObject();
            var built=new JObject();
            foreach(var b in w.State["buildings"])
            {
                int s=(int)b["state"];
                if(Has(b["into"]) || Nation(w,s)!=n) continue;
                string kind=(string)b["type"],id=(string)t["states"][s]["id"];
                double levels=(double?)b[Flag(b,"plot") || kind=="plots"?"built":"levels"]??0;
                byType[kind]=((double?)byType[kind]??0)+levels;
                if(kind==type) built[id]=((double?)built[id]??0)+levels;
            }
            plan["builtByType"]=byType;
            foreach(var state in states) state["built"]=(double?)built[(string)state["state"]]??0;
        }
    }
}
