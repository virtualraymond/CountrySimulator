using System;
using System.Collections.Generic;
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

        // One command needs eligibility, capacity and (for automatic placement)
        // earnings. Leave project cards, materials and subsidy details to the planner.
        public static JObject DirectPlan(NativeWorld world,int n,string type,string selected)
        {
            using var inspection=new NativeInvestment.Inspection(world);
            var w=inspection.World;
            var index=w.State.Annotation<NativeInvestment.BuildingIndex>();
            var prior=index.Sites;
            try
            {
                index.Sites??=new NativeInvestment.SiteRows(w);
                return DirectQuote(w,n,type,selected);
            }
            finally { index.Sites=prior; }
        }

        static JObject DirectQuote(NativeWorld w,int n,string type,string selected)
        {
            var t=NativeData.Tables(w.Data);
            var row=t.Find("buildings",type);
            var plan=Funding(w,n);
            int? target=selected==null?(int?)null:t["states"].IndexOf(selected);
            var states=new JArray();
            plan["states"]=states;
            if(target<0 || row==null)return plan;
            plan["investors"]=Investors(w,n,type,row,target,true);
            var built=new Dictionary<int,double>();
            var building=new Dictionary<int,double>();
            if(!target.HasValue)
            {
                foreach(var b in w.State["buildings"])
                {
                    if((string)b["type"]!=type || Has(b["into"]))continue;
                    int s=(int)b["state"];
                    built.TryGetValue(s,out var prior);
                    built[s]=prior+((double?)b[Flag(b,"plot") || type=="plots"?"built":"levels"]??0);
                }
                bool rail=type=="railway" && NativeConstruction.LinesOn(w);
                foreach(var site in w.State["sites"] as JArray??new JArray())
                {
                    if((string)site["type"]!=type || Flag(site,"done") || Flag(site,"abandoned"))continue;
                    int s=(int)site["state"],leg=(int?)site["leg"]??-1;
                    building.TryGetValue(s,out var prior);
                    building[s]=prior+(double)site["size"]/(rail && leg>=0?NativeConstruction.LegSize(w,leg):1);
                }
            }
            int end=target.HasValue?target.Value+1:t["states"].Count;
            for(int s=target??0;s<end;s++)
            {
                if(Nation(w,s)!=n)continue;
                string id=(string)t["states"][s]["id"];
                var args=new JObject {["type"]=type,["size"]=1,["state"]=id};
                var quote=type=="railway"?ConstructionViews.Choice(w,n,s,row):
                    new JObject {["reason"]=w.State["fiscal"] is JObject?NativeConstruction.Check(w,n,args):"no_fiscal"};
                quote.Remove("room");
                quote["state"]=id;
                if(!target.HasValue)
                {
                    built.TryGetValue(s,out var levels);
                    building.TryGetValue(s,out var inProgress);
                    quote["built"]=levels;
                    quote["building"]=inProgress;
                    quote["queued"]=plan["queue"].Where(a=>(string)a["type"]==type && (string)a["state"]==id).Sum(a=>(double)a["size"]);
                }
                states.Add(quote);
            }
            return plan;
        }

        public JObject PlannerForecast(NativeWorld world,int n,string type,Func<bool> stopped)
        {
            var plan=Funding(world,n);
            CompletePlan(world,n,type,1,plan,this,true,stopped);
            return plan;
        }

        static void CompletePlan(NativeWorld world,int n,string type,int size,JObject plan,BuildingViews reader,
            bool planner=false,Func<bool> stopped=null)
        {
            using var inspection=new NativeInvestment.Inspection(world);
            var w=inspection.World;
            var t=NativeData.Tables(w.Data);
            var row=t.Find("buildings",type);
            var history=reader?.history??new ConstructionViews();
            var states=new JArray();
            var f=w.State["fiscal"] as JObject;
            for(int s=0;s<t["states"].Count;s++) if(Nation(w,s)==n)
            {
                if(stopped?.Invoke()==true)throw new OperationCanceledException();
                var id=t["states"][s]["id"];
                var q=row==null?new JObject { ["reason"]=f==null?"no_fiscal":"unknown_type",["cost"]=null,
                    ["weeks"]=null,["leg"]=null,["end"]=null,["materials"]=new JArray() }:ConstructionViews.Choice(w,n,s,row);
                if(!planner){q.Remove("room"); q.Remove("type");}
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
            if(stopped?.Invoke()==true)throw new OperationCanceledException();
            plan["investors"]=Investors(w,n,type,row,stopped:stopped);
            if(stopped?.Invoke()==true)throw new OperationCanceledException();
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
