using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ConstructionViews
    {
        static JObject Efficiency(NativeWorld w,int n)
        {
            var sectors=new List<JObject>();
            var result=new JObject {["full"]=0,["made"]=0,["run"]=1,["input"]=1,["shorts"]=new JArray(),
                ["used"]=0,["offered"]=0,["dry"]=false,["levels"]=0,["sectors"]=new JArray()};
            int k=NativeServices.ServiceOf(w);
            if (k<0) return result;
            var recipes=Recipes.Shared(NativeData.Tables(w.Data));
            var fill=new Dictionary<string,(double delivered,double demand)>();
            var switches=new Dictionary<int,JObject>();
            foreach (var a in Sites(w)) if (a["retool"] is JObject retool)
            {
                double need=0,got=0;
                if (a["mat"] is JObject mat) foreach (var p in mat.Properties())
                {
                    double qty=(double)p.Value;
                    need+=qty; got+=Math.Min(qty,Num(a["got"],p.Name));
                }
                switches[(int)retool["b"]]=new JObject {["to"]=retool["method"],["got"]=need>0?Math.Floor(got/need*20)/20:1};
            }
            double total=0,ran=0,made=0,levels=0;
            var buildings=(JArray)w.State["buildings"];
            JObject Gap(string id,double d) => new JObject {["good"]=id,["fill"]=d};
            for (int i=0;i<buildings.Count;i++)
            {
                var b=(JObject)buildings[i];
                int s=(int)b["state"];
                if ((string)b["type"]!="construction" || Host(w,s)!=n || Num(b,"built")<=0) continue;
                var r=recipes.ForBuilding(b);
                var output=r.Outputs.FirstOrDefault(o=>o.IsService && o.Index==k);
                if (output==null) continue;
                double full=output.PerCapacity*Num(b,"built");
                double open=output.PerCapacity*Math.Max(0,Num(b,"capacity"))*(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??1), actual=open*(BuildingMetrics.Read(b,BuildingMetrics.Field.InputFactor)??1);
                levels+=Num(b,"built"); total+=full; ran+=open; made+=actual;
                var shorts=new JArray();
                switches.TryGetValue(i,out var change);
                var sector=new JObject {["id"]=b["id"],["state"]=State(w,s),["levels"]=b["built"],["full"]=full,
                    ["made"]=actual,["to"]=change?["to"],["got"]=Num(change,"got"),["shorts"]=shorts};
                if (b["method"]!=null) sector["method"]=b["method"];
                sectors.Add(sector);
                for (int j=0;j<r.Inputs.Length;j++)
                {
                    var input=r.Inputs[j];
                    if (input.IsService || input.PerCapacity<=0) continue;
                    string id=(string)w.Data["goods"]["rows"][input.Index]["id"];
                    double d=InputFills.Read(b["inFill"] as JArray,j);
                    fill.TryGetValue(id,out var pair);
                    fill[id]=(pair.delivered+open*d,pair.demand+open);
                    if (d<.95) shorts.Add(Gap(id,d));
                }
            }
            result["levels"]=levels; result["full"]=total; result["made"]=made;
            result["run"]=total>0?ran/total:1; result["input"]=ran>0?made/ran:1;
            result["shorts"]=new JArray(fill.Where(p=>p.Value.demand>0 && p.Value.delivered/p.Value.demand<.95)
                .Select(p=>Gap(p.Key,p.Value.delivered/p.Value.demand)).OrderBy(g=>Num(g,"fill")));
            result["sectors"]=new JArray(sectors.OrderByDescending(a=>Num(a,"made")));
            int count=(int)w.State["dims"]["nStates"];
            for (int s=0;s<count;s++) if (Host(w,s)==n)
            {
                var services=w.State["services"];
                int i=s*(w.Column(services["band"]).Length/count)+k;
                double used=At(w,services["sold"],i),offered=At(w,services["supply"],i);
                result["used"]=used; result["offered"]=offered; result["dry"]=offered>.05 && used>=offered-.05;
                break;
            }
            return result;
        }

        JObject plan;
        NativeInvestmentAudit.Summary summary;
        JObject Returns(NativeWorld w,int n)
        {
            var source=plan??summary?.View();
            if (source==null)
            {
                var scratch=new JObject();
                var audit=NativeInvestmentAudit.Begin(w,scratch,n,"preview");
                if ((w.State["invest"] as JObject)?["profitRing"] is JObject)
                    foreach (JObject c in NativeInvestment.Candidates(w,new JArray(),scratch,n,n,true))
                    {
                        if (c["place"] is JObject place && place["room"]!=null && c["leg"]==null)
                            place["room"]=Math.Max(0,Num(place,"room")-NativeInvestment.QueuedLevels(w,(int)c["state"],(string)c["type"]));
                        audit.Record(c,(string)NativeInvestment.PrivateQuote(w,n,c)["why"]??"forecast");
                    }
                audit.Finish(Yes(w.State["invest"]?["banPrivate"])?"private_disabled":null);
                source=(JObject)scratch["ownerPlan"];
                if (source["why"]==null) source["why"]=null;
            }
            bool Fits(JToken row)
            {
                if ((int?)row["leg"]!=null) return true;
                int s=(int)w.Data["states"]["index"][(string)row["state"]]; string type=(string)row["type"];
                return NativeConstruction.LimitRoom(w,s,type)-NativeInvestment.QueuedLevels(w,s,type)>=1;
            }
            var result=(JObject)source.DeepClone(); var ranking=new JArray();
            foreach (var row in source["ranking"])
            {
                if ((string)row["why"]!="limit" && Fits(row)) ranking.Add(row);
                else if (Yes(row["selected"])) { var copy=(JObject)row.DeepClone(); copy["full"]=true; ranking.Add(copy); }
            }
            result["ranking"]=ranking;
            result["excluded"]=new JArray(source["excluded"].Where(Fits));
            if(w.State["services"]?["freightOpportunities"] is JArray groups && groups.Count>0)
            {
                var names=NativeServices.Names(NativeData.Tables(w.Data));
                var evidence=CarrierNeeds.Opportunities(groups,names.Length*(int)w.State["dims"]["nStates"],names);
                foreach(var row in ranking.Concat(result["excluded"]))
                {
                    string service=(string)row["type"] switch {
                        "wagonyard"=>"haulage","port"=>"shipping","railway"=>"railfreight",_=>null
                    };
                    if(service==null || w.Data["states"]["index"][(string)row["state"]] is not JValue state)continue;
                    int k=Array.IndexOf(names,service);
                    if(k>=0 && evidence.TryGetValue((int)state*names.Length+k,out var opportunity))
                        row["freight"]=opportunity.DeepClone();
                }
            }
            var date=new GameDate((int)source["week"],(int?)w.State["startYear"]??1836);
            result["date"]=JObject.FromObject(new {week=date.Week,year=date.Year,month=date.Month,weekOfYear=date.WeekOfYear,
                weekOfMonth=date.WeekOfMonth,monthEnd=date.MonthEnd});
            return result;
        }
        static void Details(NativeWorld w,int n,JObject q,JObject[] rows)
        {
            var output=new double[(int)w.State["dims"]["nStates"]];
            var built=new JObject();
            foreach (var b in w.State["buildings"])
            {
                int s=(int)b["state"]; string type=(string)b["type"];
                var acct=b["acct"] as JObject;
                output[s]+=WeeklyAccount.Read(acct,WeeklyAccount.Field.Revenue)-WeeklyAccount.Read(acct,WeeklyAccount.Field.Inputs);
                if (Host(w,s)==n) built[type]=Num(built,type)+Num(b,Yes(b["plot"])?"built":"levels");
            }
            var later=new JObject(); var sold=new JArray(); var missing=new JObject();
            int count=(w.Data["techs"]?["rows"] as JArray)?.Count??0;
            bool Unknown(JToken id) => count>0 && w.State["nations"]["tech"] is JObject column &&
                (!((int?)w.Data["techs"]["index"][(string)id] is int i) || At(w,column,n*count+i)!=1);
            foreach (var b in rows)
            {
                string type=(string)b["id"];
                missing[type]=new JArray((b["unlockTechs"] as JArray??new JArray()).Where(Unknown));
                if (At(w,w.State["nations"]["econ"],n)==1 && !NativeConstruction.IsInfrastructure(w,type)) sold.Add(type);
            }
            if (w.Data["methods"]?["rows"] is JArray methods)
                foreach (var m in methods) if (m["needs"] is JArray needs) foreach (var id in needs.Where(Unknown))
                {
                    string type=(string)m["building"];
                    if (later[type]==null) later[type]=new JArray();
                    if (!later[type].Values<string>().Contains((string)id)) ((JArray)later[type]).Add(id);
                }
            int jobs=(w.Data["professions"]?["rows"] as JArray)?.Count??0;
            var heads=w.State["households"]?["heads"];
            foreach (var row in q["states"])
            {
                int s=(int)w.Data["states"]["index"][(string)row["state"]];
                row["gdp"]=output[s]*52;
                row["population"]=jobs>0 && heads is JObject && w.Column(heads).Length>=(s+1)*jobs?
                    Enumerable.Range(0,jobs).Sum(i=>At(w,heads,s*jobs+i)):(double?)null;
            }
            q["later"]=later; q["sold"]=sold; q["missing"]=missing; q["builtByType"]=built;
        }
    }

    public static partial class NativeConstruction
    {
        internal static bool IsInfrastructure(NativeWorld w,string type) => Infra(w,type);
    }
}
