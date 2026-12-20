# NativeMigrationOverseas.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeMigrationOverseas.cs`
- JavaScript reference: `core/pop/abroad.js`
- Model: claude-opus-5-5 (high effort); 13599 tokens in, 23932 out, about $0.53
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked from largest to smallest expected gain. All estimates are unmeasured.

1. **`Emigrate` port payout (allocations + hot-path restructuring).**
   - The old code ran a LINQ `Where(...).ToArray()` and `Sum` over every building on every departure, and parsed each port's `capacity` three times.
   - It is now one pass with reusable `[ThreadStatic]` buffers. Each capacity is parsed once and summed sequentially in the same order, so `cap` is bit-identical.
   - Estimated ~2–4× faster for the fare-payment part of each departure, and no garbage per call.
2. **`PlanOverseas` per-group loop over S×P groups (data layout + caching).**
   - `m["rentPayers"].Values<string>().Contains(id)` used to be a linear enumerator scan with allocations for every group. It is now evaluated once per profession and cached.
   - Also cached once per profession, at the point they were first evaluated: `ids[j]`, `pw[j]`, `prof[j].m` and `prof[j].mYeoman`.
   - `sv` is cached once.
   - Cached once per state: the state id, `Field("rent",s)` and `Field("yeomanShare",s)`.
   - The `inputs[...]` tokens, `h["onPlot"]` and the nation tokens are resolved once instead of per group.
   - Estimated ~2–5× faster for this loop, which is usually the dominant cost of `PlanOverseas`.
3. **`SeaRoutes` (hoisting / layout).**
   - Each region's `row.sailWeeks` object used to be re-resolved, and `regions.Count()` recomputed, for every port state. Both are now resolved once, on the first route.
   - `tables["states"]` and the `method` token are hoisted.
   - The steam factor is computed once per port.
   - Estimated ~1.5–3× faster for this function, which is called twice per tick.
4. **`MigrationNote` (allocations).** The LINQ `Select` iterator and closure are replaced with a plain loop into the `JArray`. The JSON produced is the same (same keys, same order). Estimated ~1.2× faster per note.
5. **`RememberDeparture` (allocations).** The per-call `new[]{"abroad","abroad5","abroad10"}` array is replaced by three direct calls in the same order. Estimated ~1.1×.
6. **`DistressMonth` (hoisting).** `h["wl"]`, `health.solAdd` and `states.nation` (resolved lazily) are now looked up once instead of per group. Small gain.
7. **`Inflow` (hoisting).** `regions[r].prof.lit` is cached per region instead of re-read for each arrival group. Small gain.
8. **`PlanOverseas` memory columns and land-weeks loop (allocations).**
   - The memory columns are built with a direct array instead of `Select/ToArray`; `D` is still evaluated in the same order.
   - `routes[k].State` is hoisted out of the land-weeks loop.
   - Small gain.

Not done: caching the per-state port-building lists across `Emigrate` calls. This could give an order-of-magnitude gain when there are many departures and buildings. It is unsafe without knowing that the callers in other files never change buildings between departures (see Risks).

## Risks

- **Purity assumption.** All caching assumes that `Scalar.*`, `At`, `PopulationInputs.Pin`, `Reform` and JToken indexers have no side effects. They read state and the loops never write to it in between.
  - Every cached value is computed at its first original evaluation point. So any exception is thrown at the same place it was before.
  - The empty-buildings guard in `Emigrate` keeps the original `ArgumentNullException` from LINQ.
- **Cross-call port index (not done).** Cross-call caching of port lists in `Emigrate` would need the callers (other partial files) to build the index once per tick and pass it in. That needs a signature change, so it was left out.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeMigration
    {
        [ThreadStatic] static List<JToken> overseasPortScratch;
        [ThreadStatic] static List<double> overseasCapScratch;

        static double MigrationYear(NativeWorld w)
        {
            var date=new GameDate(Scalar.Integer(w.State["week"]),Scalar.OptionalInteger(w.State["startYear"])??1836);
            return date.Year+date.WeekOfYear/52.0;
        }

        static List<Emigration.Port> SeaRoutes(NativeWorld w,GameTables tables,JToken meta)
        {
            var states=tables["states"];
            int S=states.Count;
            var level=new double[S];
            var steam=new bool[S];
            foreach(var b in w.State["buildings"])
            {
                if(Scalar.Text(b["type"])!="port" || Scalar.OptionalFlag(b["closed"])==true || Scalar.OptionalFlag(b["mothballed"])==true) continue;
                double open=Scalar.Real(b["capacity"])-Math.Max(0,Scalar.OptionalReal(b["moth"])??0);
                if(!(open>0)) continue;
                int t=Scalar.Integer(b["state"]);
                level[t]+=open;
                var method=b["method"];
                if(method?.Type==JTokenType.String && (Scalar.Text(method)).IndexOf("sail",StringComparison.OrdinalIgnoreCase)<0)
                    steam[t]=true;
            }
            double scale=tables.Has("methods")?1:(Scalar.OptionalReal(tables.Find("buildings","port")?["outPerJobWeek"])??40)/40;
            var routes=new List<Emigration.Port>();
            JObject[] sailTables=null;
            for(int t=0;t<S;t++)
            {
                string zone=Scalar.Text(states[t]["seaZone"]);
                if(!(level[t]>0) || string.IsNullOrEmpty(zone)) continue;
                if(sailTables==null)
                {
                    var regions=meta["regions"];
                    var list=new JObject[regions.Count()];int idx=0;
                    foreach(var region in regions) list[idx++]=region["row"]["sailWeeks"] as JObject;
                    sailTables=list;
                }
                var sail=new double[sailTables.Length];
                double factor=steam[t]?.5:1;
                for(int i=0;i<sail.Length;i++)
                {
                    var weeks=sailTables[i]?[zone];
                    sail[i]=weeks?.Type is JTokenType.Integer or JTokenType.Float?Scalar.Real(weeks)*factor:-1;
                }
                routes.Add(new Emigration.Port{State=t,Steam=steam[t],Level=level[t]*scale,Sail=sail});
            }
            return routes;
        }

        static double[] PlanOverseas(NativeWorld w,JArray reasons,JObject scratch,JObject inputs,double mf,byte[] travel,Departures exits)
        {
            var tables=NativeData.Tables(w.Data);
            var m=w.Data["populationMeta"];
            var pop=w.State["pop"];
            int S=tables["states"].Count,P=Scalar.Integer(m["nP"]),R=Scalar.Integer(m["nR"]),co=Scalar.Integer(m["co"]);
            double hand=Scalar.Real(pop["ref"]["handWage"]);
            var routes=SeaRoutes(w,tables,m);
            bool active=Scalar.Flag(pop["switch"]["overseas"]),plan=active && routes.Count>0 && R>0 && hand>0;
            var memories=active?new[]{D(w,"pop","abroad"),D(w,"pop","abroad5"),D(w,"pop","abroad10"),D(w,"pop","arrived")}:Array.Empty<double[]>();
            Emigration.Decay(memories,mf);
            var berths=Emigration.Berths(routes,S,mf);
            if(plan)
            {
                var home=new double[S*P]; var move=new double[S*P];
                var n=D(w,"pop","n"); var u=w.Column<double>(inputs["u"]); var wage=w.Column<double>(inputs["wage"]);
                var nation=NativeWorld.Numbers(w.Column(w.State["states"]["nation"]));
                var h=w.State["households"]; var plotWage=(w.State["labour"] as JObject)?["plotWage"];
                var pins=pop["pin"] as JObject;
                // Input tokens resolved once (inputs is a non-null JObject here; indexer has no side effects).
                JToken fPlot=inputs["plotIncome"],fWfh=inputs["wfh"],fRent=inputs["rent"],fLs=inputs["ls"],fYeo=inputs["yeomanShare"];
                var freeLand=pop["freeLand"];
                var statesTable=tables["states"];

                // Lazy per-profession caches (computed at their first original evaluation point).
                int PP=Math.Max(0,P);
                var ids=new string[PP]; var idDone=new bool[PP];
                var payer=new bool[PP]; var payerDone=new bool[PP];
                var pw=new double[PP]; var pwDone=new bool[PP];
                var mob=new double[PP]; var mobDone=new bool[PP];
                var mYeo=new double?[PP]; var mYeoDone=new bool[PP];
                int sv=0; bool svDone=false;
                JToken onPlotTok=null; bool onPlotLoaded=false;
                JToken parTok=null,tenureTok=null; bool natLoaded=false;

                for(int s=0;s<S;s++)
                {
                    int owner=(int)nation[s];
                    if(!natLoaded){var nats=w.State["nations"];parTok=nats["par"];tenureTok=nats["landReform"];natLoaded=true;}
                    double par=At(w,parTok,owner,1),tenure=At(w,tenureTok,owner,-1);
                    double land=At(w,freeLand,s)>0 && (tenure==-1 || tenure==3)?At(w,fPlot,s):0;
                    double wfh=At(w,fWfh,s);
                    string state=null; bool stateDone=false;
                    double rentS=0,yS=0; bool rentDone=false,yDone=false;
                    for(int j=0;j<P;j++)
                    {
                        int g=s*P+j;
                        if(n[3*g+1]<=0 || (j==co && Reform(w,tables,owner)<1)) continue;
                        string id;
                        if(idDone[j]) id=ids[j]; else { id=Scalar.Text(m["ids"][j]); ids[j]=id; idDone[j]=true; }
                        if(!stateDone){ state=Scalar.Text(statesTable[s]["id"]); stateDone=true; }
                        double plot=0;
                        if(j!=co)
                        {
                            var pin=PopulationInputs.Pin(pins,"plotHome",state,id);
                            if(pin.HasValue) plot=pin.Value;
                            else
                            {
                                if(!onPlotLoaded){ onPlotTok=h["onPlot"]; onPlotLoaded=true; }
                                if(onPlotTok is JObject && plotWage is JObject)
                                {
                                    if(!pwDone[j]){ pw[j]=Scalar.Real(m["pw"][j]); pwDone[j]=true; }
                                    double workers=n[g*3+1]*pw[j];
                                    double share=PopulationInputs.Pin(pins,"plotShare",state,id)??(workers>0?Math.Min(1,At(w,onPlotTok,g)/workers):0);
                                    if(share>0) plot=At(w,plotWage,s)*(52.0/12)*share;
                                }
                            }
                        }
                        if(!payerDone[j]){ payer[j]=m["rentPayers"].Values<string>().Contains(id); payerDone[j]=true; }
                        double rent;
                        if(payer[j])
                        {
                            if(!rentDone){ rentS=At(w,fRent,s); rentDone=true; }
                            rent=rentS*.5/.45;
                        }
                        else rent=0;
                        if(!svDone){ sv=Scalar.Integer(m["sv"]); svDone=true; }
                        double board=j==sv?.3*wfh:0;
                        double prospect=par*Math.Max((wage[g]+board)*(1-u[g])+plot-rent+.02*wfh*At(w,fLs,g),land);
                        home[g]=Math.Max(prospect,.1*par*wfh);
                        if(!mobDone[j]){ mob[j]=Scalar.Real(m["prof"][j]["m"]); mobDone[j]=true; }
                        double mobility=mob[j];
                        if(!yDone){ yS=At(w,fYeo,s); yDone=true; }
                        double y=yS;
                        if(j==co)
                        {
                            if(!mYeoDone[j]){ mYeo[j]=Scalar.OptionalReal(m["prof"][j]["mYeoman"]); mYeoDone[j]=true; }
                            move[g]=(1-y)*mobility+y*(mYeo[j]??mobility);
                        }
                        else move[g]=mobility;
                    }
                }
                var landWeeks=new double[routes.Count*S];
                for(int k=0;k<routes.Count;k++)
                {
                    int portState=routes[k].State,row=k*S;
                    for(int s=0;s<S;s++)
                    {
                        byte b=travel[s*S+portState];
                        landWeeks[row+s]=b==255?1e18:b*.25;
                    }
                }
                Emigration.Calculate(S,P,R,Scalar.Integer(m["ha"]),mf,routes,memories[0],berths,
                    n,u,home,move,wage,D(w,"households","cash"),nation,m["wageMult"].ToObject<double[]>(),
                    landWeeks,m["regions"].Select(r=>r["prof"]).ToArray(),MigrationYear(w),hand,1e18,exits.Overseas);
            }
            return berths;
        }

        static void RememberDeparture(NativeWorld w,int s,int r,double count)
        {
            D(w,"flows","pop")[s*8+5]+=count;
            int k=s*Scalar.Integer(w.Data["populationMeta"]["nR"])+r;
            D(w,"pop","abroad")[k]+=count;
            D(w,"pop","abroad5")[k]+=count;
            D(w,"pop","abroad10")[k]+=count;
        }

        static double Emigrate(NativeWorld w,JArray reasons,JObject scratch,Emigration.Departure e,double[] take)
        {
            int g=e.Group,t=e.Port,r=e.Region;
            var cash=D(w,"households","cash");
            double total=Total(D(w,"pop","n"),g),left=Math.Max(0,cash[g]),perHead=total>0?left/total:0;
            var removed=TakeOut(w,g,take);
            double moved=removed[0]+removed[1]+removed[2];
            if(!(moved>0)) return 0;
            void Transfer(double amount)
            {
                if(amount>0 && (w.State["continent"] as JObject)?["overseas"] is JObject)
                    NativeTrade.PayAcross(w,reasons,scratch,2,g,7,r,amount);
            }
            double fare=Math.Min(left,moved*e.Fare);
            if(fare>0)
            {
                double carrier=e.Steam?0:.5*fare,home=fare-carrier,paid=0;
                var buildings=w.State["buildings"];
                if(buildings==null) throw new ArgumentNullException("source");
                var ports=overseasPortScratch??=new List<JToken>();
                var caps=overseasCapScratch??=new List<double>();
                ports.Clear(); caps.Clear();
                double cap=0;
                foreach(var b in buildings)
                {
                    if(Scalar.Integer(b["state"])!=t || Scalar.Text(b["type"])!="port") continue;
                    double c=Scalar.Real(b["capacity"]);
                    if(!(c>0)) continue;
                    ports.Add(b); caps.Add(c);
                    cap+=c;
                }
                int count=ports.Count,last=count-1;
                for(int i=0;i<count;i++)
                {
                    double amount=i==last?home-paid:home*caps[i]/cap;
                    if(!(amount>0)) continue;
                    cash[g]-=amount;
                    var port=ports[i];
                    NativeWorld.Put(port,"cash",Scalar.Real(port["cash"])+amount);
                    paid+=amount;
                }
                ports.Clear(); caps.Clear();
                Transfer(carrier);
                left-=fare;
            }
            Transfer(Math.Min(left,Math.Max(0,moved*(perHead-e.Fare))));
            RememberDeparture(w,e.Source,r,moved);
            if(scratch["popBerthUsed"] is JObject used) w.Column<double>(used)[t]+=moved;
            return moved;
        }

        static void MigrationNote(NativeWorld w,JArray reasons,int s,int r,string action,double amount,params (string,double)[] factors)
        {
            var because=new JArray();
            for(int i=0;i<factors.Length;i++)
                because.Add(new JObject {["factor"]=factors[i].Item1,["value"]=factors[i].Item2});
            reasons.Add(new JObject {
                ["kind"]="migrate",["act"]=action,["amount"]=amount,
                ["actor"]=new JObject {["type"]="state",["id"]=w.Data["states"]["rows"][s]["id"]},
                ["target"]=new JObject {["type"]="region",["id"]=w.Data["populationMeta"]["regions"][r]["id"]},
                ["because"]=because
            });
        }

        static void DistressMonth(NativeWorld w,JArray reasons,JObject scratch,double mf)
        {
            var p=w.State["pop"]; var h=w.State["households"]; var m=w.Data["populationMeta"];
            if(!(h["wl"] is JObject) || !((w.State["continent"] as JObject)?["overseas"] is JObject)) return;
            var tables=NativeData.Tables(w.Data);
            int S=tables["states"].Count,P=Scalar.Integer(m["nP"]),R=Scalar.Integer(m["nR"]);
            if(!(p["subWeeks"] is JObject sub) || w.Column(sub).Length!=S*P) p["subWeeks"]=w.AddColumn(new byte[S*P]);
            if(!(p["distress"] is JObject counter) || w.Column(counter).Length!=S*R)
            {
                p["distress"]=w.AddColumn(new double[S*R]);
                p["distressCash"]=w.AddColumn(new double[S*R]);
            }
            double hand=Scalar.OptionalReal(p["ref"]?["handWage"])??0;
            if(R==0 || Scalar.Integer(m["ha"])<0 || !(hand>0)) return;
            int r=Distress.Destination(m["regions"].Select(x=>x["prof"]).ToArray(),MigrationYear(w),hand);
            if(r<0)return;
            var departures=new List<(int Group,double Scale,double Child,double Work,double Old,double Amount)>();
            var n=D(w,"pop","n"); var cash=D(w,"households","cash");
            var weeks=w.Column<byte>(p["subWeeks"]);
            var jobs=new[]{Scalar.Integer(m["co"]),Scalar.Integer(m["ha"]),Scalar.Integer(m["fm"])};
            var wl=h["wl"];
            var solAdd=(w.State["health"] as JObject)?["solAdd"];
            JToken nationTok=null; bool nationLoaded=false;
            int co=jobs[0];
            for(int s=0;s<S;s++) for(int ji=0;ji<jobs.Length;ji++)
            {
                int j=jobs[ji];
                if(j<0) continue;
                int g=s*P+j;
                if(n[g*3+1]<=0) continue;
                if(j==co)
                {
                    if(!nationLoaded){ nationTok=w.State["states"]["nation"]; nationLoaded=true; }
                    if(Reform(w,tables,(int)At(w,nationTok,s))<1) continue;
                }
                double sol=At(w,wl,g)+At(w,solAdd,g);
                var plan=Distress.Plan(weeks[g],Math.Max(0,Math.Min(99,sol)),n[g*3],n[g*3+1],n[g*3+2],cash[g],mf);
                if(plan.Scale>0)departures.Add((g,plan.Scale,plan.Child,plan.Work,plan.Old,plan.Amount));
            }
            for(int di=0;di<departures.Count;di++)
            {
                var departure=departures[di];
                int g=departure.Group,s=g/P,k=s*R+r;
                double scale=departure.Scale;
                var take=TakeOut(w,g,new[]{departure.Child,departure.Work,departure.Old});
                double moved=take[0]+take[1]+take[2],amount=departure.Amount;
                if(!(moved>0)) continue;
                if(amount>0) NativeTrade.PayAcross(w,reasons,scratch,2,g,7,r,amount);
                RememberDeparture(w,s,r,moved);
                D(w,"pop","distress")[k]+=moved;
                D(w,"pop","distressCash")[k]+=amount;
                MigrationNote(w,reasons,s,r,"distress",moved,("below_subsistence",scale),("weeks_below",weeks[g]));
            }
        }

        static void Inflow(NativeWorld w,JArray reasons,JObject scratch,JObject inputs,double mf,double[] left)
        {
            DistressMonth(w,reasons,scratch,mf);
            var tables=NativeData.Tables(w.Data);
            var m=w.Data["populationMeta"]; var p=w.State["pop"]; var nat=w.State["nations"];
            int hands=Scalar.Integer(m["ha"]),P=Scalar.Integer(m["nP"]);
            double hand=Scalar.Real(p["ref"]["handWage"]);
            if(Scalar.Integer(m["nR"])==0 || hands<0 || !(hand>0)) return;
            var routes=SeaRoutes(w,tables,m);
            var owners=w.Column<int>(w.State["states"]["nation"]);
            var ports=new (int state,double value,double[] sail)[routes.Count];
            for(int i=0;i<routes.Count;i++)
            {
                var port=routes[i];
                int t=port.State,n=owners[t],g=t*P+hands;
                double land=At(w,p["freeLand"],t)>0 && (int)At(w,nat["landReform"],n,3)==3?At(w,inputs["plotIncome"],t):0;
                double wage=At(w,inputs["wage"],g)*(1-At(w,inputs["u"],g));
                double rent=At(w,inputs["rent"],t)*.5/.45;
                double living=.02*At(w,inputs["wfh"],t)*At(w,inputs["ls"],g);
                ports[i]=(t,At(w,nat["par"],n,1)*Math.Max(wage-rent+living,land),port.Sail);
            }
            var purse=((w.State["continent"] as JObject)?["overseas"] as JObject)?["purse"];
            var policy=w.Column(nat["immigration"]);
            var laws=new int[policy.Length];
            for(int i=0;i<laws.Length;i++)laws[i]=NativeWorld.IntegerAt(policy,i);
            // Planning reserves berths and cash before any actual transfers.
            var result=Immigration.Calculate(tables,mf,MigrationYear(w),hand,hands,
                m["regions"].Select(x=>x["prof"]).ToArray(),
                m["regions"].Select(x=>(p["hungry"] as JObject)?[Scalar.Text(x["id"])]).ToArray(),
                owners,m["wageMult"].ToObject<double[]>(),laws,D(w,"pop","n"),(double[])left.Clone(),
                D(w,"pop","arrived"),D(w,"pop","immNoted"),D(w,"pop","abroad5"),D(w,"pop","abroad10"),ports,
                purse is JObject?(double[])NativeWorld.Numbers(w.Column(purse)).Clone():null);
            void Pay(int r,int g,double amount)
            {
                if(amount>0) NativeTrade.PayAcross(w,reasons,scratch,7,r,2,g,amount);
            }
            int litRegion=0; bool litLoaded=false; double? lit=null;
            foreach(var entry in result.Entries)
            {
                int t=entry.State,r=entry.Region,k=entry.Key;
                double amount=entry.Amount;
                if(amount>0)
                {
                    left[t]-=amount;
                    foreach(var group in entry.Groups)
                    {
                        int g=group.Group;
                        if(!litLoaded || litRegion!=r)
                        {
                            lit=Scalar.OptionalReal(m["regions"][r]["prof"]["lit"]);
                            litRegion=r; litLoaded=true;
                        }
                        AddIn(w,g,new[]{group.Child,group.Adult,group.Old},lit);
                        Pay(r,g,group.Gold);
                    }
                    D(w,"flows","pop")[t*8+6]+=amount;
                    D(w,"pop","arrived")[k]+=amount;
                }
                if(entry.Note is double[] note)
                {
                    D(w,"pop","immNoted")[k]=amount>0?amount:0;
                    MigrationNote(w,reasons,t,r,"immigrate",amount,("p_home",note[0]),("p_dest",note[1]),("push",note[2]));
                }
            }
            foreach(var item in result.Returns)
            {
                int s=item.State,r=item.Region,g=s*P+hands;
                double back=item.Back;
                if(back>0)
                {
                    AddIn(w,g,new[]{0.0,back,0.0});
                    D(w,"flows","pop")[s*8+7]+=back;
                    Pay(r,g,item.Payment);
                }
                Pay(r,g,item.Remit);
            }
        }
    }
}
```