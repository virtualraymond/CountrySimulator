using Ledger.Simulation.Production;
using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePublicServices
    {
        // Heads and state ownership can change after the weekly services pass.
        internal static (double made,double used) OfficeBalance(NativeWorld w,int n,int[] states,double[] heads,IEnumerable<JObject> firms=null)
        {
            var state=w.State;
            var laws=state["nations"];
            var tables=NativeData.Tables(w.Data);
            int nations=tables["nations"].Count;
            var bureau=state["bureau"] as JObject;
            if(bureau?["k"] is not JArray k || k.Count!=heads.Length || bureau["produced"] is not JArray produced || produced.Count!=nations)
            {
                var scale=new JArray();
                for(int s=0;s<heads.Length;s++)
                {
                    double pop=Scalar.OptionalReal(tables["states"][s]["pop"])??0;
                    scale.Add(pop>0 && heads[s]>0 ? pop/heads[s] : 1);
                }
                JArray Values(int v) => new JArray(Enumerable.Repeat(v,nations));
                state["bureau"]=new JObject { ["k"]=scale,["produced"]=Values(100),["used"]=Values(0),["d"]=Values(0),["s"]=Values(0) };
            }
            double made=100+Read(w,state["progress"]?["svc"]?["adminCap"],n), used=0, people=0;
            foreach(int s in states)
            {
                double p=heads[s]*1000*(Scalar.OptionalReal(state["bureau"]?["k"]?[s])??1);
                people+=p;
                used+=10+p*(1.0/25000);
            }
            double cost=Math.Max(10,people*(1.0/100000))*(Read(w,laws["bureaucracy"],n)==3?.85:1);
            void Add(JToken service,double discount=0)
            {
                double level=Read(w,(service as JObject)?["level"],n);
                if(level>0) used+=level*(cost*Math.Max(0,1+discount));
            }
            Add(state["schools"],Discount((int)Read(w,laws["education"]??state["progress"]["eduLaw"],n))+ResearchDiscount(w,n));
            Add(state["workplace"]);
            Add(state["socsec"]);
            Add(state["health"],Discount((int)Read(w,laws["healthSystem"],n)));
            Add(state["security"]?["police"]);
            Add(state["security"]?["home_affairs"]);
            double levels=0;
            foreach(var b in firms ?? state["buildings"].OfType<JObject>())
                if(Read(w,state["states"]["nation"],Scalar.Integer(b["state"]))==n) levels+=TreasuryLevels(b);
            return (made,used+levels);
        }
    }

    public static partial class NativeWorks
    {
        static double Hands(NativeWorld w,int s)
        {
            var h=w.State["households"];
            var labour=w.State["labour"] as JObject;
            var lp=NativeLabour.Parameters(w);
            int p=Scalar.Integer(lp["ha"]), co=Scalar.Integer(lp["co"]), i=s*Scalar.Integer(lp["nP"])+p;
            if (p<0 || h?["employed"]==null || labour==null) return double.PositiveInfinity;
            double plot=At(w,h["onPlot"],i);
            double free=Math.Max(0,NativeLabour.Workers(w,s,p)-At(w,h["employed"],i)-plot)+plot;
            if (co>=0 && Flag(lp["WP"][p])) free+=Math.Max(0,NativeLabour.Workers(w,s,co)
                -At(w,labour["coOwnS"],s)-At(w,labour["crewPeas"],s));
            return free;
        }

        internal sealed class Projects
        {
            internal readonly Dictionary<int,int> Queued=new Dictionary<int,int>(), Public=new Dictionary<int,int>();
            internal readonly HashSet<(int,int,string)> Orders=new HashSet<(int,int,string)>();
            internal readonly HashSet<(int,string)> Sites=new HashSet<(int,string)>();
            internal readonly HashSet<int> Construction=new HashSet<int>();
            internal readonly Dictionary<int,bool> Room=new Dictionary<int,bool>();
            internal int Count(int n)=>Queued.TryGetValue(n,out int count)?count:0;
            internal int Started(int n)=>Public.TryGetValue(n,out int count)?count:0;
            internal Projects(NativeWorld w)
            {
                foreach(var q in Items(w.State["fiscal"]?["queue"]))
                {
                    int n=Scalar.Integer(q["nation"]), state=Scalar.Integer(q["state"]);
                    string type=Scalar.Text(q["type"]);
                    Queued[n]=Count(n)+1;
                    Orders.Add((n,state,type));
                    if(type=="construction") Construction.Add(state);
                }
            }
            bool loaded;
            internal void Observe(NativeWorld w)
            {
                if(loaded) return;
                foreach(var site in Items(w.State["sites"]))
                {
                    if(!Active(site)) continue;
                    int state=Scalar.Integer(site["state"]);
                    string type=Scalar.Text(site["type"]);
                    Sites.Add((state,type));
                    if(type=="construction") Construction.Add(state);
                    if(!Government(site)) continue;
                    int n=Owner(w,state);
                    Public[n]=Started(n)+1;
                }
                loaded=true;
            }
        }

        internal static JObject Need(NativeWorld w,int n,int[] states,Recipes recipes,bool roomOnly,IEnumerable<JObject> firms=null,Projects projects=null)
        {
            var t=NativeData.Tables(w.Data);
            var x=w.State;
            int k=recipes.ServiceIndex("construction");
            var buildings=new JArray();
            if(k>=0) foreach(var b in firms ?? Items(x["buildings"]))
            {
                if(Scalar.Text(b["type"])!="construction" || Flag(b["closed"]) || Owner(w,Scalar.Integer(b["state"]))!=n) continue;
                buildings.Add(new JObject { ["method"]=b["method"],
                    ["open"]=Flag(b["mothballed"])?0:Math.Max(0,Scalar.Real(b["capacity"])-Math.Max(0,Scalar.OptionalReal(b["moth"])??0)),
                    ["run"]=BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??1, ["input"]=BuildingMetrics.Read(b,BuildingMetrics.Field.InputFactor)??1 });
            }
            projects??=new Projects(w);
            projects.Observe(w);
            var packet=new JObject { ["n"]=n,["buildings"]=buildings };
            if(!roomOnly && states.Length>0 && k>=0 && x["services"] is JObject svc)
            {
                int first=states[0], G=t["goods"].Count;
                packet["base"]=At(w,svc["base"],first*recipes.ServiceCount+k);
                packet["pop"]=new JArray(states.Select(s=>At(w,x["households"]?["pop"],s)));
                if(x["markets"]?["base"] is JObject prices)
                    packet["prices"]=new JArray(Enumerable.Range(0,G).Select(g=>At(w,prices,first*G+g)));
                packet["output"]=At(w,x["nations"]["outputYear"],n);
                if(x["invest"]?["poolIn"] is JObject pool) packet["pool"]=At(w,pool,n);
                packet["payout"]=At(w,x["flows"]?["payoutBase"],n);
                packet["dividends"]=At(w,x["flows"]?["divHH"],n);
                packet["ownTax"]=At(w,x["households"]?["ownTax"],n);
                packet["tax"]=At(w,x["fiscal"]?["taxAvg"],n);
            }
            return ConstructionNeed.Run(packet,t,projects.Count(n)+projects.Started(n));
        }

        static double Bloc(NativeWorld w,int n,string type)
        {
            var diplo=w.State["diplo"] as JObject;
            int leader=(int)At(w,diplo?["union"],n,-1);
            if(leader<0) return 1;
            var bloc=Items(diplo["blocs"]).FirstOrDefault(b=>Scalar.Integer(b["leader"])==leader);
            if (bloc?["principles"] is not JObject principles) return 1;
            string key=type=="port"?"port":type is "railway" or "wagonyard"?"infra":null;
            if(key==null) return 1;
            double sum=0;
            var groups=w.Data["politicsConstants"]["PRINCIPLES"]["GROUPS"];
            foreach(var p in principles.Properties())
            {
                int level=Scalar.Integer(p.Value);
                if(level>0 && groups[p.Name]?["levels"] is JArray list)
                    sum+=Scalar.OptionalReal(list[Math.Min(level,list.Count)-1][key])??0;
            }
            return 1+sum;
        }

        internal static JArray Freight(NativeWorld w,JObject scratch,int n,int[] states,Recipes recipes)
        {
            var x=w.State;
            var t=NativeData.Tables(w.Data);
            var input=new ProductionInputs(x,t,recipes,plan:scratch.Annotation<ProductionPlan>(),native:w);
            var services=new[]{"haulage","shipping","railfreight"}.Select(recipes.ServiceIndex).ToArray();
            var firms=new JArray();
            foreach(var b in NativeAi.Hosts(w,scratch).Firms[n])
            {
                int s=Scalar.Integer(b["state"]);
                if(!(Scalar.OptionalReal(b["capacity"])>0) || Owner(w,s)!=n || Scalar.OptionalInteger(b["into"])>=0) continue;
                if(!recipes.ForBuilding(b).Outputs.Any(o=>o.IsService && services.Contains(o.Index))) continue;
                firms.Add(new JObject { ["s"]=s, ["type"]=b["type"], ["method"]=b["method"],
                    ["capacity"]=b["capacity"],["moth"]=Scalar.OptionalReal(b["moth"])??0,
                    ["closed"]=Flag(b["closed"]),["mothballed"]=Flag(b["mothballed"]),["hold"]=Flag(b["hold"]),
                    ["bloc"]=Bloc(w,n,Scalar.Text(b["type"])),["scale"]=input.EconomyOfScale(b) });
            }
            var ports=NativeAi.Hosts(w,scratch).Ports(w);
            var rows=new JArray();
            foreach(int s in states)
            {
                var row=new JArray(s);
                foreach(int k in services) row.Add(k<0?0:At(w,x["services"]["demand"],s*recipes.ServiceCount+k));
                row.Add(ports[s]); row.Add(At(w,x["legs"]["portUsed"],s)); row.Add(At(w,x["legs"]["held"],s*4+3));
                rows.Add(row);
            }
            var review=w.FreightAudit==null ? null : new Dictionary<int,CarrierNeeds.Capacity>();
            var needs=(JArray)CarrierNeeds.Run(new JObject { ["states"]=rows,["firms"]=firms },t,review)["needs"];
            // Only qualified individual demand enters the 1.2 target. Joint
            // opportunities are displayed alongside private returns separately.
            if(w.FreightAudit!=null)
            {
                var log=w.FreightAudit.Result;
                if(log["publicCarrierNeeds"]==null)log["publicCarrierNeeds"]=new JArray();
                if(log["carrierRestoration"]==null)log["carrierRestoration"]=new JArray();
                foreach(var pair in review)
                {
                    int cell=pair.Key;
                    var c=pair.Value;
                    double offered=At(w,x["services"]["supply"],cell);
                    double demand=At(w,x["services"]["demand"],cell);
                    if(!(demand>offered))continue;
                    ((JArray)log["carrierRestoration"]).Add(new JObject {
                        ["nation"]=n,["cell"]=cell,["installed"]=c.Installed,["offered"]=offered,
                        ["closed"]=c.Closed,["reopenable"]=c.Reopenable,["held"]=c.Held,
                        ["openUnservedCapacity"]=Math.Max(0,c.Installed-c.Closed-c.Reopenable-c.Held-offered),
                        ["demandBeyondInstalled"]=Math.Max(0,demand-c.Installed)
                    });
                }
                foreach(var need in needs)
                {
                    int state=(int)need["s"];
                    string type=(string)need["type"];
                    int service=services[type=="wagonyard"?0:type=="port"?1:2];
                    if(service<0)continue;
                    int key=state*recipes.ServiceCount+service;
                    double demand=At(w,x["services"]["demand"],key);
                    double supply=At(w,x["services"]["supply"],key);
                    review.TryGetValue(key,out var installed);
                    var recipe=recipes.ForBuilding(new JObject { ["type"]=type });
                    double expansion=(double)need["size"]*(Array.Find(recipe.Outputs,
                        o=>o.IsService && o.Index==service)?.PerCapacity??0);
                    ((JArray)log["publicCarrierNeeds"]).Add(new JObject {
                        ["nation"]=n,["request"]=need.DeepClone(),["qualified"]=demand,["offered"]=supply,
                        ["additionalService"]=CarrierNeeds.Additional(demand,Math.Max(supply,installed.Installed),expansion),
                        ["labourAvailable"]=Hands(w,state)>0,["access"]=type=="port" && !(ports[state]>0)
                    });
                }
            }
            return needs;
        }

        static bool Paused(NativeWorld w,int n)
        {
            var f=w.State["fiscal"] as JObject;
            return At(w,f?["worksPaused"],n)==1 || At(w,f?["forced"],n)!=0 ||
                (At(w,f?["worksAutoPause"],n)!=0 && At(w,w.State["nations"]["treasury"],n)<=0);
        }

        static void Project(NativeWorld w,JArray reasons,JObject scratch,int n,string mode)
        {
            var x=w.State;
            if(x["fiscal"] is not JObject f || Scalar.Integer(x["week"])<1 || Band(w,n) is -1 or -2) return;
            var t=NativeData.Tables(w.Data);
            var hosts=NativeAi.Hosts(w,scratch);
            var projects=hosts.Projects??=new Projects(w);
            if(projects.Count(n)>=(mode=="construction"?8:4)) return;
            projects.Observe(w);
            bool Busy(int s,string type) => projects.Orders.Contains((n,s,type)) || projects.Sites.Contains((s,type));
            var states=hosts.States[n].ToArray();
            var recipes=w.State.Annotation<NativeInvestment.BuildingIndex>()?.Recipes ?? Recipes.Shared(t);
            JObject need=null;
            if(mode=="construction" || !projects.Room.ContainsKey(n))
            {
                need=Need(w,n,states,recipes,mode!="construction",hosts.Firms[n],projects);
                projects.Room[n]=Scalar.Flag(need["room"]);
            }
            if(!projects.Room[n]) return;
            var rows=new JArray();
            var packet=new JObject { ["mode"]=mode, ["rows"]=rows };
            JArray because=null;
            if(mode=="construction")
            {
                if(need["need"] is not JObject target) return;
                int cap=t["states"].IndexOf(Scalar.Text(t["nations"][n]["capital"])??"");
                if(!states.Contains(cap)) cap=states.FirstOrDefault();
                var has=new HashSet<int>(hosts.Firms[n].Where(b=>!Flag(b["closed"]) && Scalar.OptionalReal(b["capacity"])>0)
                    .Where(b=>Scalar.Text(b["type"])=="construction").Select(b=>Scalar.Integer(b["state"])));
                has.UnionWith(projects.Construction);
                foreach(int s in states) rows.Add(new JObject { ["s"]=s, ["capital"]=s==cap,
                    ["hands"]=Hands(w,s),["has"]=has.Contains(s),["people"]=At(w,x["households"]?["pop"],s)*Scalar.Real(need["person"]) });
                packet["type"]="construction"; packet["want"]=target["want"]; packet["made"]=target["made"];
                packet["staff"]=need["staff"];
                packet["sector"]=new JObject { ["EXCESSIVE"]=1.05,["CRITICAL"]=.75,["PLACE_BASE"]=1000,
                    ["PLACE_CAPITAL"]=250,["PLACE_NO_STAFF"]=.01,["PLACE_FIRST_POP"]=250000,["PLACE_FIRST"]=1.5 };
                because=new JArray(Factor("construction_wanted",target["want"]),Factor("construction_made",target["made"]));
            }
            else if(mode=="bureaucracy")
            {
                const string type="government_offices";
                if(t.Find("buildings",type)==null) return;
                if(hosts.Heads==null)
                {
                    var h=w.Column<double>(x["households"]["heads"]);
                    hosts.Heads=new double[t["states"].Count];
                    int P=h.Length/hosts.Heads.Length;
                    for(int s=0;s<hosts.Heads.Length;s++) for(int p=0;p<P;p++) hosts.Heads[s]+=h[s*P+p];
                }
                var heads=hosts.Heads;
                var (made,used)=NativePublicServices.OfficeBalance(w,n,states,heads,hosts.Firms[n]);
                if(!(made<used)) return;
                foreach(int s in states) if(!Busy(s,type)) rows.Add(new JObject { ["s"]=s,["heads"]=heads[s] });
                packet["type"]=type; packet["balance"]=made-used;
                because=new JArray(Factor("bureaucracy_produced",made),Factor("bureaucracy_used",used),Factor("bureaucracy_short",used-made));
            }
            else
            {
                if(x["legs"]?["held"] is not JObject) return;
                foreach(JObject item in Freight(w,scratch,n,states,recipes))
                {
                    int s=Scalar.Integer(item["s"]); string type=Scalar.Text(item["type"]);
                    if(Busy(s,type)) continue;
                    if(type!="railway") item["room"]=NativeConstruction.LimitRoom(w,s,type)-NativeInvestment.QueuedLevels(w,s,type);
                    rows.Add(item);
                }
                packet["step"]=3; packet["critical"]=.8;
            }
            if(rows.Count==0) return;
            foreach(JObject order in PublicWorks.Run(packet)["orders"])
            {
                var args=new JObject { ["state"]=t["states"][Scalar.Integer(order["s"])]["id"] };
                foreach(var p in order.Properties()) if(p.Name!="s" && p.Name!="ratio") args[p.Name]=p.Value;
                if(NativeConstruction.Check(w,n,args)!=null || !NativeAi.Issue(w,n,"state_build",args)) continue;
                BuildReason(w,reasons,n,args,because??new JArray(Factor("freight_capacity_ratio",order["ratio"]),
                    Factor("priority",Flag(args["priority"])?1:0)));
                return;
            }
        }

        static void BuildReason(NativeWorld w,JArray reasons,int n,JObject args,JArray because) =>
            NativeAi.Reason(w,reasons,n,"works","build",new JObject { ["target"]=Target(Scalar.Text(args["type"]),args["state"]),
                ["amount"]=args["size"], ["because"]=because });

        public static void Auto(NativeWorld w,JArray reasons,JObject scratch,int n,JObject d)
        {
            if(Paused(w,n)) return;
            // Auto-build mode 2 leaves only the regular four-week carrier check enabled.
            if(At(w,w.State["ai"]?["autoBuild"],n)!=2) Project(w,reasons,scratch,n,"construction");
            Project(w,reasons,scratch,n,"freight");
        }
    }
}
