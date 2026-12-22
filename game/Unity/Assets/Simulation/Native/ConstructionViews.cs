using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ConstructionViews
    {
        readonly Dictionary<string,Queue<double>> recent=new Dictionary<string,Queue<double>>();
        readonly Queue<Dictionary<string,float[]>> history=new Queue<Dictionary<string,float[]>>();
        JObject bills;
        static double Num(JToken t,string k,double d=0) => (double?)t?[k]??d;
        static bool Yes(JToken t) => t!=null && t.Type!=JTokenType.Null && (t is JContainer || (t.Type==JTokenType.String?(string)t!="":(bool)t));
        static double At(NativeWorld w,JToken t,int i) => t is JObject ? NativeWorld.NumberAt(w.Column(t), i) : (double?)t?[i]??0;
        static int Host(NativeWorld w,int s) => (int)At(w,w.State["states"]["nation"],s);
        static string State(NativeWorld w,int s) => (string)w.Data["states"]["rows"][s]["id"];
        static bool Public(JToken a) => (int?)a["ownerType"]==4 && (string)a["purpose"]=="state";
        static bool Live(JToken a) => !Yes(a["done"]) && !Yes(a["abandoned"]);
        static string Key(JToken site) => $"{site["id"]}/{site["state"]}/{site["type"]}";
        internal static double Crew(JToken row) => row?["output"]?.Type==JTokenType.String?Num(row,"buildLabourWeeks"):Num(row?["build"],"crewWeeks");
        static IEnumerable<JObject> Sites(NativeWorld w) => (w.State["sites"] as JArray??new JArray()).OfType<JObject>().Where(Live);

        public void Record(NativeWorld w,int n,JObject scratch,JArray reasons)
        {
            int size=(int)w.State["dims"]["nNations"];
            var gov=new float[size]; var priv=new float[size];
            var receipts=w.State["invest"]?["constructionReceipts"] as JArray;
            foreach (var site in receipts??w.State["sites"] as JArray??new JArray())
            {
                int host=Host(w,(int)site["state"]);
                if (host<0 || !Live(site) || Num(site,"payLast")<=0) continue;
                var a=Public(site)?gov:priv;
                a[host]=(float)(a[host]+Num(site,"payLast"));
            }
            float[] Copy(JToken t)
            {
                if(!(t is JObject))return Array.Empty<float>();
                var source=w.Column(t);
                var result=new float[source.Length];
                if(source is double[] values)
                    for(int i=0;i<values.Length;i++)result[i]=(float)values[i];
                else for(int i=0;i<source.Length;i++)result[i]=(float)NativeWorld.NumberAt(source,i);
                return result;
            }
            var nations=w.State["nations"];
            history.Enqueue(new Dictionary<string,float[]> {["conGov"]=gov,["conPriv"]=priv,["price"]=Copy(w.State["markets"]["price"]),
                ["ownersCash"]=Copy(nations["ownersCash"]),["treasury"]=Copy(nations["treasury"]),["debt"]=Copy(nations["debt"])});
            if (history.Count>52) history.Dequeue();
            if(scratch?.Annotation<NativeInvestmentAudit.Summary>() is NativeInvestmentAudit.Summary current && current.Nation==n)
            {
                summary=current;
                plan=null;
            }
            else if(scratch?["ownerPlan"] is JObject p && (int?)p["nation"]==n)
            {
                summary=null;
                plan=p;
            }
            bills=scratch?["cpBill"] as JObject;
            var live=new HashSet<string>();
            foreach (var site in Sites(w))
            {
                if (Num(site,"age")==0) continue;
                string key=Key(site); live.Add(key);
                if (!recent.TryGetValue(key,out var samples) || Num(site,"age")==1) recent[key]=samples=new Queue<double>();
                samples.Enqueue(Num(site,"cpLast"));
                if (samples.Count>4) samples.Dequeue();
            }
            foreach (string key in recent.Keys.Where(k=>!live.Contains(k)).ToArray()) recent.Remove(key);
        }

        public JArray Series(string field,int index,int weeks=52)
        {
            var values=new JArray();
            foreach (var sample in history.Skip(Math.Max(0,history.Count-weeks)))
                values.Add(sample.TryGetValue(field,out var row) && index>=0 && index<row.Length?(double?)row[index]:null);
            return values;
        }

        double[] Samples(JObject site) => recent.TryGetValue(Key(site),out var list)?list.ToArray():new[]{Num(site,"cpLast")};
        public JObject Forecast(JObject site)
        {
            double left=Num(site,"crewWeeks")-Num(site,"workDone");
            if (left<=0 || Num(site,"cpLast")<=0) return new JObject {["weeksLeft"]=null};
            var samples=Samples(site);
            double pace=samples.Sum()/samples.Length;
            return new JObject {["weeksLeft"]=Math.Ceiling(left/pace),["pace"]=pace,["paceWeeks"]=samples.Length};
        }
        public static JObject Cancellation(NativeWorld w,int n,JObject site)
        {
            int s=(int)site["state"];
            if (!Live(site) || !Public(site) || (int?)site["owner"]!=n || Host(w,s)!=n) return null;
            var c=new JObject {["site"]=site["id"],["started"]=(int)w.State["week"]-Num(site,"age"),["state"]=State(w,s),
                ["type"]=site["type"],["size"]=site["size"]};
            if (site["cash"]!=null) c["cash"]=site["cash"];
            return c;
        }
        static bool Short(NativeWorld w,int s,int g) => At(w,w.State["markets"]["band"],s*(int)w.State["dims"]["nGoods"]+g)==1;
        static double Need(JToken a,string id) => Num(a["mat"],id)-Num(a["got"],id)-Num(a["skip"],id);
        public static JArray Shortages(NativeWorld w,JObject site)
        {
            var result=new JArray();
            if (site["mat"] is JObject mat)
                foreach (var p in mat.Properties())
                    if (Need(site,p.Name)>1e-9 && (int?)w.Data["goods"]["index"][p.Name] is int g && Short(w,(int)site["state"],g)) result.Add(p.Name);
            return result;
        }
        static string OtherEnd(NativeWorld w,int leg,int end)
        {
            var link=new RouteUnits(NativeData.Tables(w.Data)).GetLeg(leg);
            return State(w,end==1?link.From:link.To);
        }
        // Government sectors have no investor ranking. Only rail orders can initialize
        // rail columns during Check, so this sector-only query can read the published world.
        public static JArray SectorChoices(NativeWorld w,int n,string state)
        {
            var choices=new JArray();
            var states=NativeData.Tables(w.Data)["states"];
            int first=state==null?0:states.IndexOf(state);
            if(first<0)return choices;
            int end=state==null?states.Count:first+1;
            for(int s=first;s<end;s++)
            {
                if(Host(w,s)!=n)continue;
                string id=State(w,s);
                var args=new JObject {["type"]="construction",["size"]=1,["state"]=id};
                string reason=w.State["fiscal"] is JObject?NativeConstruction.Check(w,n,args):"no_fiscal";
                var choice=new JObject {["state"]=id,["reason"]=reason};
                if(reason==null && !double.IsPositiveInfinity(NativeConstruction.LimitRoom(w,s,"construction")))
                    choice["room"]=NativeConstruction.OrderRoom(w,s,"construction");
                choices.Add(choice);
            }
            return choices;
        }

        public static JObject Choice(NativeWorld w,int n,int s,JObject row)
        {
            string type=(string)row["id"];
            var args=new JObject {["type"]=type,["size"]=1,["state"]=State(w,s)};
            string reason=w.State["fiscal"] is JObject?NativeConstruction.Check(w,n,args):"no_fiscal";
            bool rail=type=="railway" && NativeConstruction.LinesOn(w);
            var link=rail?NativeConstruction.LegsAt(w,NativeData.Tables(w.Data),s).OrderByDescending(x=>Num(x,"gap"))
                .ThenByDescending(x=>Num(x,"want")).ThenBy(x=>(int)x["leg"]).FirstOrDefault():null;
            double size=Num(link,"size",1), scale=NativeConstruction.BuildMult(w,type,s);
            double? cost=rail && link==null?(double?)null:NativeInvestment.ProjectCost(w,type,s,size);
            double room=rail?double.PositiveInfinity:NativeConstruction.OrderRoom(w,s,type);
            var materials=new JArray();
            void Include(string id,double q)
            {
                if (cost.HasValue && q>0 && (int?)w.Data["goods"]["index"][id] is int g)
                    materials.Add(new JObject {["good"]=id,["qty"]=q*size*scale,["shortage"]=Short(w,s,g)});
            }
            if (row["output"]?.Type==JTokenType.String) Include("iron",Num(row,"buildIron"));
            else if (row["build"]?["materials"] is JArray mats) foreach (var m in mats) Include((string)m["good"],Num(m,"qty"));
            return new JObject {["type"]=type,["reason"]=reason,["leg"]=link?["leg"],
                ["end"]=link==null?null:OtherEnd(w,(int)link["leg"],(int)link["end"]),["cost"]=cost,
                ["weeks"]=Math.Max(1,Math.Ceiling(Crew(row)*scale/NativeServices.ProjectRate(w,s))),
                ["room"]=double.IsInfinity(room)||double.IsNaN(room)?(double?)null:room,["materials"]=materials};
        }

        public void Read(NativeWorld w,int n,string panel,JObject view)
        {
            bool planner=panel is "construction" or "construction-planner";
            bool returns=panel is "construction" or "construction-returns";
            if(!planner && !returns && panel!="construction-queue")return;
            // The published queue is already read directly by WorksQueue.
            using var inspection=returns ? new NativeInvestment.Inspection(w) : (NativeInvestment.Inspection?)null;
            var snapshot=inspection?.World??w;
            var q=QueueView(snapshot,n);
            if(planner)AddPlanner(w,snapshot,n,q,panel=="construction");
            if(returns)q["returns"]=Returns(snapshot,n);
            FiscalContext(w,n,q);
            view["construction"]=q;
        }

        static void AddPlanner(NativeWorld w,NativeWorld snapshot,int n,JObject q,bool full)
        {
            var states=new JArray();
            var rows=w.Data["buildings"]["rows"].OfType<JObject>().Where(b=>(string)b["id"]!="trade_centre" &&
                (string)b["id"]!="school" && Crew(b)>0).ToArray();
            for (int s=0;s<(int)w.State["dims"]["nStates"];s++)
            {
                if(Host(w,s)!=n)continue;
                var state=new JObject {["state"]=State(w,s)};
                // Only the full report includes local quotes.

                if(full)state["choices"]=new JArray(rows.Select(b=>Choice(snapshot,n,s,b)));
                states.Add(state);
            }
            q["states"]=states;
            if(!full)
            {
                var types=new JArray();
                var locked=new JArray();
                foreach(var row in rows)
                {
                    string type=(string)row["id"];
                    types.Add(type);
                    if(!NativeConstruction.BuildingOpen(w,n,type))locked.Add(type);
                }
                q["types"]=types;
                q["lockedTypes"]=locked;
            }
            Details(w,n,q,rows);
        }

        static void FiscalContext(NativeWorld w,int n,JObject q)
        {
            var f=w.State["fiscal"] as JObject;
            bool forced=At(w,f?["forced"],n)!=0;
            double step=At(w,w.State["nations"]["publicSpending"],n);
            double cap=step==2?1.5:step==1?1.25:1;
            int weeks=new GameDate((int)w.State["week"]).Month%3==2?5:4;
            q["cap"]=f==null?0:forced ? .8 : cap;
            q["budgetRoom"]=f==null?0:At(w,w.State["nations"]["treasury"],n)-At(w,f["keep"],n)*At(w,f["spendMonth"],n)/weeks;
            q["forced"]=forced;
        }
    }
}
