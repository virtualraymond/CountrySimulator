using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeMigration
    {
        static double MigrationYear(NativeWorld w)
        {
            var date=new GameDate(Scalar.Integer(w.State["week"]),Scalar.OptionalInteger(w.State["startYear"])??1836);
            return date.Year+date.WeekOfYear/52.0;
        }

        static List<Emigration.Port> SeaRoutes(NativeWorld w,GameTables tables,JToken meta)
        {
            int S=tables["states"].Count;
            var level=new double[S];
            var steam=new bool[S];
            foreach(var b in w.State["buildings"])
            {
                if(Scalar.Text(b["type"])!="port" || Scalar.OptionalFlag(b["closed"])==true || Scalar.OptionalFlag(b["mothballed"])==true) continue;
                double open=Scalar.Real(b["capacity"])-Math.Max(0,Scalar.OptionalReal(b["moth"])??0);
                if(!(open>0)) continue;
                int t=Scalar.Integer(b["state"]);
                level[t]+=open;
                if(b["method"]?.Type==JTokenType.String && (Scalar.Text(b["method"])).IndexOf("sail",StringComparison.OrdinalIgnoreCase)<0)
                    steam[t]=true;
            }
            double scale=tables.Has("methods")?1:(Scalar.OptionalReal(tables.Find("buildings","port")?["outPerJobWeek"])??40)/40;
            var routes=new List<Emigration.Port>();
            for(int t=0;t<S;t++)
            {
                string zone=Scalar.Text(tables["states"][t]["seaZone"]);
                if(!(level[t]>0) || string.IsNullOrEmpty(zone)) continue;
                var sail=new double[meta["regions"].Count()];int i=0;
                foreach(var region in meta["regions"])
                {
                    var weeks=(region["row"]["sailWeeks"] as JObject)?[zone];
                    sail[i++]=weeks?.Type is JTokenType.Integer or JTokenType.Float?Scalar.Real(weeks)*(steam[t]?.5:1):-1;
                }
                routes.Add(new Emigration.Port{State=t,Steam=steam[t],Level=level[t]*scale,Sail=sail});
            }
            return routes;
        }

        static double[] PlanOverseas(NativeWorld w,JArray reasons,JObject scratch,JObject inputs,double mf,byte[] travel,Departures exits,List<Emigration.Port> routes)
        {
            var tables=NativeData.Tables(w.Data);
            var m=w.Data["populationMeta"];
            var pop=w.State["pop"];
            int S=tables["states"].Count,P=Scalar.Integer(m["nP"]),R=Scalar.Integer(m["nR"]),co=Scalar.Integer(m["co"]);
            double hand=Scalar.Real(pop["ref"]["handWage"]);
            bool active=Scalar.Flag(pop["switch"]["overseas"]),plan=active && routes.Count>0 && R>0 && hand>0;
            var memories=active?new[]{"abroad","abroad5","abroad10","arrived"}.Select(k=>D(w,"pop",k)).ToArray():Array.Empty<double[]>();
            Emigration.Decay(memories,mf);
            var berths=Emigration.Berths(routes,S,mf);
            if(plan)
            {
                var home=new double[S*P]; var move=new double[S*P];
                var n=D(w,"pop","n"); var u=w.Column<double>(inputs["u"]); var wage=w.Column<double>(inputs["wage"]);
                var nation=NativeWorld.Numbers(w.Column(w.State["states"]["nation"]));
                var h=w.State["households"]; var plotWage=(w.State["labour"] as JObject)?["plotWage"];
                var pins=pop["pin"] as JObject;
                double Field(string key,int i)=>At(w,inputs[key],i);
                for(int s=0;s<S;s++)
                {
                    int owner=(int)nation[s];
                    double par=At(w,w.State["nations"]["par"],owner,1),tenure=At(w,w.State["nations"]["landReform"],owner,-1);
                    double land=At(w,pop["freeLand"],s)>0 && (tenure==-1 || tenure==3)?Field("plotIncome",s):0;
                    double wfh=Field("wfh",s);
                    for(int j=0;j<P;j++)
                    {
                        int g=s*P+j;
                        if(n[3*g+1]<=0 || (j==co && Reform(w,tables,owner)<1)) continue;
                        string id=Scalar.Text(m["ids"][j]),state=Scalar.Text(tables["states"][s]["id"]);
                        double plot=0;
                        if(j!=co)
                        {
                            var pin=PopulationInputs.Pin(pins,"plotHome",state,id);
                            if(pin.HasValue) plot=pin.Value;
                            else if(h["onPlot"] is JObject && plotWage is JObject)
                            {
                                double workers=n[g*3+1]*Scalar.Real(m["pw"][j]);
                                double share=PopulationInputs.Pin(pins,"plotShare",state,id)??(workers>0?Math.Min(1,At(w,h["onPlot"],g)/workers):0);
                                if(share>0) plot=At(w,plotWage,s)*(52.0/12)*share;
                            }
                        }
                        double rent=m["rentPayers"].Values<string>().Contains(id)?Field("rent",s)*.5/.45:0;
                        double board=j==Scalar.Integer(m["sv"])?.3*wfh:0;
                        double prospect=par*Math.Max((wage[g]+board)*(1-u[g])+plot-rent+.02*wfh*Field("ls",g),land);
                        home[g]=Math.Max(prospect,.1*par*wfh);
                        double mobility=Scalar.Real(m["prof"][j]["m"]),y=Field("yeomanShare",s);
                        move[g]=j==co?(1-y)*mobility+y*(Scalar.OptionalReal(m["prof"][j]["mYeoman"])??mobility):mobility;
                    }
                }
                Emigration.Calculate(S,P,R,Scalar.Integer(m["ha"]),mf,routes,memories[0],berths,
                    n,u,home,move,wage,D(w,"households","cash"),nation,m["wageMult"].ToObject<double[]>(),
                    null,m["regions"].Select(r=>r["prof"]).ToArray(),MigrationYear(w),hand,1e18,exits.Overseas,travel);
            }
            return berths;
        }

        static void RememberDeparture(NativeWorld w,int s,int r,double count)
        {
            D(w,"flows","pop")[s*8+5]+=count;
            int k=s*Scalar.Integer(w.Data["populationMeta"]["nR"])+r;
            foreach(var name in new[]{"abroad","abroad5","abroad10"}) D(w,"pop",name)[k]+=count;
        }

        // Fare recipients include closed and idle capacity, unlike sailing routes.
        sealed class FarePorts : Dictionary<int,(List<JToken> buildings,double total)>
        {
            public FarePorts(NativeWorld w)
            {
                foreach(var b in w.State["buildings"])
                {
                    if(Scalar.Text(b["type"])!="port" || !(Scalar.Real(b["capacity"])>0)) continue;
                    int state=Scalar.Integer(b["state"]);
                    if(!TryGetValue(state,out var row)) row=(new List<JToken>(),0);
                    row.buildings.Add(b);
                    this[state]=(row.buildings,row.total+Scalar.Real(b["capacity"]));
                }
            }
        }

        static double Emigrate(NativeWorld w,JArray reasons,JObject scratch,Emigration.Departure e,double[] take,ref FarePorts fares)
        {
            int g=e.Group,t=e.Port,r=e.Region;
            var cash=D(w,"households","cash");
            double total=Total(D(w,"pop","n"),g),left=Math.Max(0,cash[g]),perHead=total>0?left/total:0;
            double moved=TakeOut(w,g,take[0],take[1],take[2]);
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
                var (ports,cap)=(fares??=new FarePorts(w))[t];
                for(int i=0;i<ports.Count;i++)
                {
                    double amount=i==ports.Count-1?home-paid:home*Scalar.Real(ports[i]["capacity"])/cap;
                    if(!(amount>0)) continue;
                    cash[g]-=amount;
                    NativeWorld.Put(ports[i],"cash",Scalar.Real(ports[i]["cash"])+amount);
                    paid+=amount;
                }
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
            reasons.Add(new JObject {
                ["kind"]="migrate",["act"]=action,["amount"]=amount,
                ["actor"]=new JObject {["type"]="state",["id"]=w.Data["states"]["rows"][s]["id"]},
                ["target"]=new JObject {["type"]="region",["id"]=w.Data["populationMeta"]["regions"][r]["id"]},
                ["because"]=new JArray(factors.Select(f=>new JObject {["factor"]=f.Item1,["value"]=f.Item2}))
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
            for(int s=0;s<S;s++) foreach(int j in jobs)
            {
                if(j<0) continue;
                int g=s*P+j;
                if(n[g*3+1]<=0 || (j==jobs[0] && Reform(w,tables,(int)At(w,w.State["states"]["nation"],s))<1)) continue;
                double sol=At(w,h["wl"],g)+At(w,(w.State["health"] as JObject)?["solAdd"],g);
                var plan=Distress.Plan(weeks[g],Math.Max(0,Math.Min(99,sol)),n[g*3],n[g*3+1],n[g*3+2],cash[g],mf);
                if(plan.Scale>0)departures.Add((g,plan.Scale,plan.Child,plan.Work,plan.Old,plan.Amount));
            }
            foreach(var departure in departures)
            {
                int g=departure.Group,s=g/P,k=s*R+r;
                double scale=departure.Scale;
                double moved=TakeOut(w,g,departure.Child,departure.Work,departure.Old),amount=departure.Amount;
                if(!(moved>0)) continue;
                if(amount>0) NativeTrade.PayAcross(w,reasons,scratch,2,g,7,r,amount);
                RememberDeparture(w,s,r,moved);
                D(w,"pop","distress")[k]+=moved;
                D(w,"pop","distressCash")[k]+=amount;
                MigrationNote(w,reasons,s,r,"distress",moved,("below_subsistence",scale),("weeks_below",weeks[g]));
            }
        }

        static void Inflow(NativeWorld w,JArray reasons,JObject scratch,JObject inputs,double mf,double[] left,List<Emigration.Port> routes)
        {
            DistressMonth(w,reasons,scratch,mf);
            var tables=NativeData.Tables(w.Data);
            var m=w.Data["populationMeta"]; var p=w.State["pop"]; var nat=w.State["nations"];
            int hands=Scalar.Integer(m["ha"]),P=Scalar.Integer(m["nP"]);
            double hand=Scalar.Real(p["ref"]["handWage"]);
            if(Scalar.Integer(m["nR"])==0 || hands<0 || !(hand>0)) return;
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
                        AddIn(w,g,group.Child,group.Adult,group.Old,Scalar.OptionalReal(m["regions"][r]["prof"]["lit"]));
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
                    AddIn(w,g,0.0,back,0.0);
                    D(w,"flows","pop")[s*8+7]+=back;
                    Pay(r,g,item.Payment);
                }
                Pay(r,g,item.Remit);
            }
        }
    }
}
