# NativeWorksProjects.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeWorksProjects.cs`
- JavaScript reference: `core/ai/works.js`
- Model: claude-opus-5-5 (high effort); 11005 tokens in, 28255 out, about $0.61
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Project → `Busy` index** (algorithmic complexity). `Busy(s,type)` used to scan `own.Concat(live)` with LINQ for every candidate row, which is O(rows × (queue+sites)). On first use it now builds a `HashSet<(int,string)>` of (state, type) once, and each later check is a hash lookup. Est. 5–50× on the bureaucracy and freight candidate filters (unmeasured).
2. **Freight → `Bloc` cached per type class** (caching). `Bloc` used to re-scan `diplo.blocs` and sum over every principle once per firm, yet its result depends only on `n` and the key class (port / infra / other). It is now computed lazily once per class per call. Est. 3–20× on the firm loop (unmeasured).
3. **Project (construction) → `Hands` inlined with hoisted invariants** (hot-path hoisting). `NativeLabour.Parameters`, the `ha`/`co`/`nP` parsing, the households/labour lookups, the `WP` flag, `need["person"]` and the households `pop` token were re-read for every state. Each is now read once, at the same point it was first read before. Est. 1.5–3× on row building (unmeasured).
4. **OfficeBalance token hoisting** (hot-path hoisting). `state["bureau"]["k"]` and `state["states"]["nation"]` were looked up again on every state and every building. They are now looked up once (the second lazily, so exception timing is the same). Est. 1.2–2× on those loops (unmeasured).
5. **LINQ / closure removal** (allocations). This covers:
   - `Outputs.Any(...services.Contains)` in Freight;
   - the `has` set built from three chained `Concat` sequences;
   - the `Select`/`Where`/`Range` arrays in `Need`;
   - `states.Contains` and `FirstOrDefault`;
   - the `services` array built with `Select`.
   
   All are now plain loops. Elements are still added through the same `JContainer.Add(object)` path, so JValue internals (for example a boxed `int` versus a `long`) are unchanged. Est. 1.1–1.5×, with fewer GC allocations (unmeasured).
6. **Freight rows** (hoisting). `x["services"]["demand"]`, `x["legs"]["portUsed"]` and `x["legs"]["held"]` are each looked up once, lazily at their first original use. The `k<0` branch still writes `0.0` (a double) to match the original ternary. Est. 1.1× (unmeasured).

## Risks

- **`Busy` index:** the original stopped at the first match and only read `Scalar.Text(type)` when the state matched. The index reads `Scalar.Integer`/`Scalar.Text` on every queue and site item once. Results are identical unless those helpers throw on malformed items.
- **Hands hoisting:** `NativeLabour.Parameters(w)` is now called once per construction pass instead of once per state. This assumes it is deterministic and has no side effects, as it is used today.
- **Bloc cache:** this assumes `Bloc` is pure for a given nation within one `Freight` call. Nothing in the loop writes to diplomacy data.
- **Not done (would need other files to change):** caching `NativeAi.Hosts` across `Freight` and `Project`; precomputing a state→owner array to replace `Read`/`Owner`; replacing the JSON packets sent to `ConstructionNeed`, `CarrierNeeds` and `PublicWorks` with typed structs. Each of these would change other files or the serialized formats.

```csharp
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
            // state["bureau"] is a JObject here (either validated or just replaced) and is not modified below.
            var kTok=state["bureau"]?["k"];
            for(int si=0;si<states.Length;si++)
            {
                int s=states[si];
                double p=heads[s]*1000*(Scalar.OptionalReal(kTok?[s])??1);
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
            JToken nationTok=null; bool nationInit=false;
            foreach(var b in firms ?? state["buildings"].OfType<JObject>())
            {
                if(!nationInit){ nationTok=state["states"]["nation"]; nationInit=true; }
                if(Read(w,nationTok,Scalar.Integer(b["state"]))==n) levels+=TreasuryLevels(b);
            }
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

        internal static JObject Need(NativeWorld w,int n,int[] states,Recipes recipes,bool roomOnly,IEnumerable<JObject> firms=null)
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
            var queue=new JArray();
            foreach(var q in Items(x["fiscal"]?["queue"])) queue.Add(q["nation"]);
            var sites=new JArray();
            foreach(var site in Items(x["sites"]))
                if(Government(site)) sites.Add((object)Owner(w,Scalar.Integer(site["state"])));
            var packet=new JObject { ["n"]=n,["buildings"]=buildings,["queue"]=queue,["sites"]=sites };
            if(!roomOnly && states.Length>0 && k>=0 && x["services"] is JObject svc)
            {
                int first=states[0], G=t["goods"].Count;
                packet["base"]=At(w,svc["base"],first*recipes.ServiceCount+k);
                var popTok=x["households"]?["pop"];
                var pops=new JArray();
                for(int i=0;i<states.Length;i++) pops.Add((object)At(w,popTok,states[i]));
                packet["pop"]=pops;
                if(x["markets"]?["base"] is JObject prices)
                {
                    var pa=new JArray();
                    int off=first*G;
                    for(int g=0;g<G;g++) pa.Add((object)At(w,prices,off+g));
                    packet["prices"]=pa;
                }
                packet["output"]=At(w,x["nations"]["outputYear"],n);
                if(x["invest"]?["poolIn"] is JObject pool) packet["pool"]=At(w,pool,n);
                packet["payout"]=At(w,x["flows"]?["payoutBase"],n);
                packet["dividends"]=At(w,x["flows"]?["divHH"],n);
                packet["ownTax"]=At(w,x["households"]?["ownTax"],n);
                packet["tax"]=At(w,x["fiscal"]?["taxAvg"],n);
            }
            return ConstructionNeed.Run(packet,t);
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

        // Bloc depends only on (n, key class); cache one value per class within a call.
        struct BlocCache
        {
            public double Port, Infra, Other;
            public bool HasPort, HasInfra, HasOther;
        }

        static double CachedBloc(NativeWorld w,int n,string type,ref BlocCache c)
        {
            if(type=="port")
            {
                if(!c.HasPort){ c.Port=Bloc(w,n,type); c.HasPort=true; }
                return c.Port;
            }
            if(type is "railway" or "wagonyard")
            {
                if(!c.HasInfra){ c.Infra=Bloc(w,n,type); c.HasInfra=true; }
                return c.Infra;
            }
            if(!c.HasOther){ c.Other=Bloc(w,n,type); c.HasOther=true; }
            return c.Other;
        }

        internal static JArray Freight(NativeWorld w,JObject scratch,int n,int[] states,Recipes recipes)
        {
            var x=w.State;
            var t=NativeData.Tables(w.Data);
            var input=new ProductionInputs(x,t,recipes,plan:scratch.Annotation<ProductionPlan>(),native:w);
            int sv0=recipes.ServiceIndex("haulage"), sv1=recipes.ServiceIndex("shipping"), sv2=recipes.ServiceIndex("railfreight");
            var services=new int[]{sv0,sv1,sv2};
            var firms=new JArray();
            var blocCache=new BlocCache();
            foreach(var b in NativeAi.Hosts(w,scratch).Firms[n])
            {
                int s=Scalar.Integer(b["state"]);
                if(Flag(b["closed"]) || !(Scalar.OptionalReal(b["capacity"])>0) || Owner(w,s)!=n) continue;
                bool carries=false;
                foreach(var o in recipes.ForBuilding(b).Outputs)
                {
                    if(o.IsService && (o.Index==sv0 || o.Index==sv1 || o.Index==sv2)) { carries=true; break; }
                }
                if(!carries) continue;
                firms.Add(new JObject { ["s"]=s, ["type"]=b["type"], ["method"]=b["method"],
                    ["capacity"]=b["capacity"],["moth"]=Scalar.OptionalReal(b["moth"])??0,
                    ["bloc"]=CachedBloc(w,n,Scalar.Text(b["type"]),ref blocCache),["scale"]=input.EconomyOfScale(b) });
            }
            var ports=NativeAi.Hosts(w,scratch).Ports(w);
            var rows=new JArray();
            JToken demand=null; bool demandInit=false;
            JToken portUsed=null, held=null; bool legsInit=false;
            for(int si=0;si<states.Length;si++)
            {
                int s=states[si];
                var row=new JArray(s);
                for(int j=0;j<services.Length;j++)
                {
                    int k=services[j];
                    if(k<0) { row.Add(0.0); continue; }
                    if(!demandInit){ demand=x["services"]["demand"]; demandInit=true; }
                    row.Add(At(w,demand,s*recipes.ServiceCount+k));
                }
                row.Add(ports[s]);
                if(!legsInit){ var legs=x["legs"]; portUsed=legs["portUsed"]; held=legs["held"]; legsInit=true; }
                row.Add(At(w,portUsed,s)); row.Add(At(w,held,s*4+3));
                rows.Add(row);
            }
            return (JArray)CarrierNeeds.Run(new JObject { ["states"]=rows,["firms"]=firms },t)["needs"];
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
            var own=Items(f["queue"]).Where(q=>Scalar.Integer(q["nation"])==n).ToList();
            if(own.Count>=(mode=="construction"?8:4)) return;
            var live=Items(x["sites"]).Where(Active).ToList();
            HashSet<(int,string)> busy=null;
            bool Busy(int s,string type)
            {
                if(busy==null)
                {
                    busy=new HashSet<(int,string)>();
                    foreach(var q in own) busy.Add((Scalar.Integer(q["state"]),Scalar.Text(q["type"])));
                    foreach(var q in live) busy.Add((Scalar.Integer(q["state"]),Scalar.Text(q["type"])));
                }
                return busy.Contains((s,type));
            }
            var hosts=NativeAi.Hosts(w,scratch);
            var states=hosts.States[n].ToArray();
            var recipes=w.State.Annotation<NativeInvestment.BuildingIndex>()?.Recipes ?? Recipes.Shared(t);
            var need=Need(w,n,states,recipes,mode!="construction",hosts.Firms[n]);
            if(!Scalar.Flag(need["room"])) return;
            var rows=new JArray();
            var packet=new JObject { ["mode"]=mode, ["rows"]=rows };
            JArray because=null;
            if(mode=="construction")
            {
                if(need["need"] is not JObject target) return;
                int cap=t["states"].IndexOf(Scalar.Text(t["nations"][n]["capital"])??"");
                if(Array.IndexOf(states,cap)<0) cap=states.Length>0?states[0]:0;
                var has=new HashSet<int>();
                foreach(var b in hosts.Firms[n])
                    if(!Flag(b["closed"]) && Scalar.OptionalReal(b["capacity"])>0 && Scalar.Text(b["type"])=="construction")
                        has.Add(Scalar.Integer(b["state"]));
                foreach(var b in Items(f["queue"]))
                    if(Scalar.Text(b["type"])=="construction") has.Add(Scalar.Integer(b["state"]));
                foreach(var b in live)
                    if(Scalar.Text(b["type"])=="construction") has.Add(Scalar.Integer(b["state"]));

                // Hands() invariants, read once at the point of the first call.
                var lp=states.Length>0 ? NativeLabour.Parameters(w) : default;
                bool hReady=false, hSkip=false; bool? wp=null;
                JToken onPlot=null, employed=null; JObject labour=null;
                int hp=0, hco=0, hnP=0;
                JToken popTok=null; bool popInit=false; double? person=null;
                for(int si=0;si<states.Length;si++)
                {
                    int s=states[si];
                    bool capital=s==cap;
                    if(!hReady)
                    {
                        var hh=x["households"];
                        labour=x["labour"] as JObject;
                        hp=Scalar.Integer(lp["ha"]); hco=Scalar.Integer(lp["co"]); hnP=Scalar.Integer(lp["nP"]);
                        hSkip=hp<0 || hh?["employed"]==null || labour==null;
                        if(!hSkip){ onPlot=hh["onPlot"]; employed=hh["employed"]; }
                        hReady=true;
                    }
                    double hands;
                    if(hSkip) hands=double.PositiveInfinity;
                    else
                    {
                        int i=s*hnP+hp;
                        double plot=At(w,onPlot,i);
                        double free=Math.Max(0,NativeLabour.Workers(w,s,hp)-At(w,employed,i)-plot)+plot;
                        if(hco>=0 && (wp??=Flag(lp["WP"][hp]))) free+=Math.Max(0,NativeLabour.Workers(w,s,hco)
                            -At(w,labour["coOwnS"],s)-At(w,labour["crewPeas"],s));
                        hands=free;
                    }
                    bool hasS=has.Contains(s);
                    if(!popInit){ popTok=x["households"]?["pop"]; popInit=true; }
                    double people=At(w,popTok,s)*(person??=Scalar.Real(need["person"]));
                    rows.Add(new JObject { ["s"]=s, ["capital"]=capital,
                        ["hands"]=hands,["has"]=hasS,["people"]=people });
                }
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
                var h=w.Column<double>(x["households"]["heads"]);
                var heads=new double[t["states"].Count];
                int P=h.Length/heads.Length;
                for(int s=0;s<heads.Length;s++) for(int p=0;p<P;p++) heads[s]+=h[s*P+p];
                var (made,used)=NativePublicServices.OfficeBalance(w,n,states,heads,hosts.Firms[n]);
                if(!(made<used)) return;
                for(int si=0;si<states.Length;si++)
                {
                    int s=states[si];
                    if(!Busy(s,type)) rows.Add(new JObject { ["s"]=s,["heads"]=heads[s] });
                }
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
            Project(w,reasons,scratch,n,"construction");
            Project(w,reasons,scratch,n,"freight");
        }
    }
}
```