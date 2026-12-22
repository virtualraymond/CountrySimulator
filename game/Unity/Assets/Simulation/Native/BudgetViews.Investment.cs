using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class BudgetViews
    {
        static readonly string[] SiteFields={"id","type","state","nation","size","weeks","age","stall"};
        static readonly string[] ReturnFields={"ret","hurdle","exp","cost","raw","signal","coming"};
        static JArray Coming(NativeWorld w,int n)
        {
            var rows=new List<JObject>();
            if(!((w.State["invest"] as JObject)?["pipeline"] is JObject pipeline)) return new JArray();
            int goods=Count(w,"nGoods");
            var pipe=new double[goods]; var made=new double[goods];
            int states=Count(w,"nStates");
            var owners=w.State["states"]["nation"] is JObject marker?w.Column(marker):null;
            Array planned=null,produced=null;
            for(int s=0;s<states;s++)
            {
                if((owners==null?0:NativeWorld.NumberAt(owners,s))!=n) continue;
                if(planned==null)
                {
                    planned=w.Column(pipeline);
                    if(w.State["flows"]["made"] is JObject field) produced=w.Column(field);
                }
                for(int g=0;g<goods;g++)
                {
                    pipe[g]+=NativeWorld.NumberAt(planned,s*goods+g);
                    if(produced!=null) made[g]+=NativeWorld.NumberAt(produced,s*goods+g);
                }
            }
            for(int g=0;g<goods;g++)
            {
                double value=made[g]>0?pipe[g]/made[g]:pipe[g]>0?-1:0;
                if(value!=0) rows.Add(new JObject {["id"]=w.Data["goods"]["rows"][g]["id"],["value"]=value});
            }
            return new JArray(rows.OrderByDescending(r=>(double)r["value"]==-1?1e9:(double)r["value"]));
        }
        static JArray Sites(NativeWorld w,int n)
        {
            var rows=new List<JObject>(); var labour=w.State["labour"] as JObject;
            foreach(var s in w.State["sites"] as JArray??new JArray())
            {
                if((int)s["nation"]!=n || (bool?)s["done"]==true || (bool?)s["abandoned"]==true) continue;
                var row=new JObject();
                foreach(string key in SiteFields)
                    if(s[key]!=null) row[key]=s[key];
                row["frac"]=(double?)s["crewWeeks"]>0?(double)s["workDone"]/(double)s["crewWeeks"]:1;
                row["stuck"]=(int?)s["stuck"]??0; row["priority"]=s["priority"]??0;
                row["want"]=s["want"] as JObject??new JObject();
                row["cp"]=new JObject {["bought"]=(double?)s["cpLast"]??0,["own"]=(double?)s["ownLast"]??0};
                row["pub"]=(int?)s["ownerType"]==4 && (string)s["purpose"]=="state"?1:0;
                int state=(int)s["state"];
                double crew=V(w,labour?["crewFill"],state,1);
                if(labour!=null && !(labour["crewFill"] is JObject) && (int?)w.Data["professions"]?["index"]?["hands"] is int hands)
                    crew=V(w,labour["fillProd"],state*w.Column(labour["wp"]).Length+hands,1);
                row["crew"]=crew;
                rows.Add(row);
            }
            return new JArray(rows.OrderByDescending(r=>(double)r["frac"]).ThenBy(r=>(int)r["id"]));
        }
        static string Hold(string key)=>key switch {
            "owners_cash"=>"insufficient pool cash and bank credit","minimum_size"=>"below the minimum project size",
            "below_hurdle"=>"return is below what investors need","no_imports"=>"new line: buyers here order no more than the state already makes",
            "state_return"=>"it does not pay in this state","mothballed"=>"idle levels reopen first",
            "limit"=>"no room left (land, deposits or harbour)","no_staff"=>"too few local workers for a new level",
            "low_employment"=>"its levels here are under 80% employed and stopped hiring: they fill before new ones are built",
            "site_limit"=>"as many sites open as construction allows (1 + 5% of construction points a week): more construction levels let more start",
            _=>key
        };
        static JArray Returns(NativeWorld w,int n)
        {
            var result=new JArray();
            if(!((w.State["invest"] as JObject)?["profitRing"] is JObject)) return result;
            var active=new HashSet<string>();
            foreach(var b in w.State["buildings"])
                if((bool?)b["closed"]!=true && (bool?)b["mothballed"]!=true &&
                    V(w,w.State["states"]["nation"],(int)b["state"])==n && (double)b["capacity"]>Math.Max(0,(double?)b["moth"]??0))
                    active.Add((string)b["type"]);
            var by=new Dictionary<string,JObject>();
            // Forecast calculations create temporary caches. Release them before returning.
            using var inspection=new NativeInvestment.Inspection(w);
            var preview=inspection.World;
            foreach(JObject c in NativeInvestment.Candidates(preview,new JArray(),new JObject(),n,n))
            {
                string hold=(string)NativeInvestment.PrivateQuote(preview,n,c)["why"],type=(string)c["type"];
                var u=c["perUnit"];
                double gap=(double)u["ret"]-(double)u["hurdle"];
                if(!by.TryGetValue(type,out var row))
                {
                    row=new JObject {["type"]=type,["places"]=0,["has"]=active.Contains(type)};
                    by[type]=row;
                    result.Add(row);
                }
                if(string.IsNullOrEmpty(hold)) row["places"]=(int)row["places"]+1;
                if(row["gap"]!=null && gap<=(double)row["gap"]) continue;
                row["state"]=c["state"]; row["hold"]=hold; row["reason"]=Hold(hold);
                NativeWorld.Put(row,"gap",gap);
                foreach(string key in ReturnFields)
                    if(u[key]!=null) { row.Remove(key); row[key]=u[key]; }
            }
            return result;
        }
    }
}
