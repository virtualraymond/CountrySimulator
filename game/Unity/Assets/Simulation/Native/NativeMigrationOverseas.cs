using System;
using System.IO;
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

        static JArray SeaRoutes(NativeWorld w,GameTables tables,JToken meta)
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
            var routes=new JArray();
            for(int t=0;t<S;t++)
            {
                string zone=Scalar.Text(tables["states"][t]["seaZone"]);
                if(!(level[t]>0) || string.IsNullOrEmpty(zone)) continue;
                var sail=new JArray();
                foreach(var region in meta["regions"])
                {
                    var weeks=(region["row"]["sailWeeks"] as JObject)?[zone];
                    sail.Add(weeks?.Type is JTokenType.Integer or JTokenType.Float?Scalar.Real(weeks)*(steam[t]?.5:1):-1);
                }
                routes.Add(new JObject{["t"]=t,["steam"]=steam[t],["level"]=level[t]*scale,["sail"]=sail});
            }
            return routes;
        }

        static double[] PlanOverseas(NativeWorld w,JArray reasons,JObject scratch,JObject inputs,double mf,byte[] travel,JArray exits)
        {
            var tables=NativeData.Tables(w.Data);
            var m=w.Data["populationMeta"];
            var pop=w.State["pop"];
            int S=tables["states"].Count,P=Scalar.Integer(m["nP"]),R=Scalar.Integer(m["nR"]),co=Scalar.Integer(m["co"]);
            double hand=Scalar.Real(pop["ref"]["handWage"]);
            var routes=SeaRoutes(w,tables,m);
            bool active=Scalar.Flag(pop["switch"]["overseas"]),plan=active && routes.Count>0 && R>0 && hand>0;
            var memories=active?new[]{"abroad","abroad5","abroad10","arrived"}.Select(k=>D(w,"pop",k)).ToArray():Array.Empty<double[]>();
            using var stream=new MemoryStream();
            using var writer=new BinaryWriter(stream);
            void Write(double[] col) { foreach(double x in col) writer.Write(x); }
            foreach(var col in memories) Write(col);
            if(plan)
            {
                var home=new double[S*P]; var move=new double[S*P];
                var n=D(w,"pop","n"); var u=w.Column<double>(inputs["u"]); var wage=w.Column<double>(inputs["wage"]);
                var nation=w.Column(w.State["states"]["nation"]).Cast<object>().Select(Convert.ToDouble).ToArray();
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
                Write(n); Write(u); Write(home); Write(move); Write(wage); Write(D(w,"households","cash")); Write(nation);
                Write(m["wageMult"].ToObject<double[]>());
                foreach(var port in routes) for(int s=0;s<S;s++)
                {
                    byte b=travel[s*S+Scalar.Integer(port["t"])];
                    writer.Write(b==255?1e18:b*.25);
                }
            }
            var result=Emigration.Run(new JObject{
                ["S"]=S,["P"]=P,["R"]=R,["ha"]=m["ha"],["year"]=MigrationYear(w),["mf"]=mf,["plan"]=plan,
                ["hand"]=hand,["limit"]=1e18,["profiles"]=new JArray(m["regions"].Select(r=>r["prof"])),
                ["sizes"]=new JArray(memories.Select(a=>a.Length)),["routes"]=routes,["data"]=stream.ToArray()
            });
            using var reader=new BinaryReader(new MemoryStream((byte[])result["data"]));
            foreach(var a in memories) for(int i=0;i<a.Length;i++) a[i]=reader.ReadDouble();
            foreach(var exit in result["exits"]) exits.Add(exit);
            return Enumerable.Range(0,S).Select(_=>reader.ReadDouble()).ToArray();
        }

        static void RememberDeparture(NativeWorld w,int s,int r,double count)
        {
            D(w,"flows","pop")[s*8+5]+=count;
            int k=s*Scalar.Integer(w.Data["populationMeta"]["nR"])+r;
            foreach(var name in new[]{"abroad","abroad5","abroad10"}) D(w,"pop",name)[k]+=count;
        }

        static double Emigrate(NativeWorld w,JArray reasons,JObject scratch,JObject e,double[] take)
        {
            int g=Scalar.Integer(e["g"]),t=Scalar.Integer(e["t"]),r=Scalar.Integer(e["r"]);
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
            double fare=Math.Min(left,moved*Scalar.Real(e["fare"]));
            if(fare>0)
            {
                double carrier=Scalar.Flag(e["steam"])?0:.5*fare,home=fare-carrier,paid=0;
                var ports=w.State["buildings"].Where(b=>Scalar.Integer(b["state"])==t && Scalar.Text(b["type"])=="port" && Scalar.Real(b["capacity"])>0).ToArray();
                double cap=ports.Sum(b=>Scalar.Real(b["capacity"]));
                for(int i=0;i<ports.Length;i++)
                {
                    double amount=i==ports.Length-1?home-paid:home*Scalar.Real(ports[i]["capacity"])/cap;
                    if(!(amount>0)) continue;
                    cash[g]-=amount;
                    NativeWorld.Put(ports[i],"cash",Scalar.Real(ports[i]["cash"])+amount);
                    paid+=amount;
                }
                Transfer(carrier);
                left-=fare;
            }
            Transfer(Math.Min(left,Math.Max(0,moved*(perHead-Scalar.Real(e["fare"])))));
            RememberDeparture(w,Scalar.Integer(e["s"]),r,moved);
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
            using var stream=new MemoryStream();
            using var writer=new BinaryWriter(stream);
            writer.Write(MigrationYear(w)); writer.Write(hand); writer.Write(mf);
            var n=D(w,"pop","n"); var cash=D(w,"households","cash");
            var weeks=w.Column<byte>(p["subWeeks"]);
            var jobs=new[]{Scalar.Integer(m["co"]),Scalar.Integer(m["ha"]),Scalar.Integer(m["fm"])};
            for(int s=0;s<S;s++) foreach(int j in jobs)
            {
                if(j<0) continue;
                int g=s*P+j;
                if(n[g*3+1]<=0 || (j==jobs[0] && Reform(w,tables,(int)At(w,w.State["states"]["nation"],s))<1)) continue;
                double sol=At(w,h["wl"],g)+At(w,(w.State["health"] as JObject)?["solAdd"],g);
                writer.Write(g); writer.Write(weeks[g]); writer.Write(Math.Max(0,Math.Min(99,sol)));
                writer.Write(n[g*3]); writer.Write(n[g*3+1]); writer.Write(n[g*3+2]); writer.Write(cash[g]);
            }
            var result=Distress.Run(new JObject{
                ["data"]=stream.ToArray(),["profiles"]=new JArray(m["regions"].Select(x=>x["prof"]))
            });
            if(result["data"]?.Type is null or JTokenType.Null || ((byte[])result["data"]).Length==0) return;
            using var reader=new BinaryReader(new MemoryStream((byte[])result["data"]));
            int r=Scalar.Integer(result["region"]);
            while(reader.BaseStream.Position<reader.BaseStream.Length)
            {
                int g=reader.ReadInt32(),s=g/P,k=s*R+r;
                double scale=reader.ReadDouble();
                var take=TakeOut(w,g,new[]{reader.ReadDouble(),reader.ReadDouble(),reader.ReadDouble()});
                double moved=take[0]+take[1]+take[2],amount=reader.ReadDouble();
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
            var owners=w.State["states"]["nation"];
            foreach(var port in routes)
            {
                int t=Scalar.Integer(port["t"]),n=(int)At(w,owners,t),g=t*P+hands;
                foreach(string key in new[]{"wage","u","ls"}) NativeWorld.Put(port,key,At(w,inputs[key],g));
                NativeWorld.Put(port,"rent",At(w,inputs["rent"],t)); NativeWorld.Put(port,"wfh",At(w,inputs["wfh"],t));
                NativeWorld.Put(port,"par",At(w,nat["par"],n,1)); NativeWorld.Put(port,"tenure",At(w,nat["landReform"],n,3));
                NativeWorld.Put(port,"free",At(w,p["freeLand"],t)); NativeWorld.Put(port,"plot",At(w,inputs["plotIncome"],t));
            }
            byte[] Pack(string key)=>Encode(D(w,"pop",key));
            JArray List(JToken marker)=>new JArray(w.Column(marker).Cast<object>());
            var purse=((w.State["continent"] as JObject)?["overseas"] as JObject)?["purse"];
            var result=Immigration.Run(new JObject{
                ["active"]=true,["mf"]=mf,["year"]=MigrationYear(w),["hand"]=hand,["hands"]=hands,["routes"]=routes,
                ["profiles"]=new JArray(m["regions"].Select(x=>x["prof"])),
                ["hungry"]=new JArray(m["regions"].Select(x=>(p["hungry"] as JObject)?[Scalar.Text(x["id"])]??JValue.CreateNull())),
                ["people"]=Pack("n"),["nation"]=List(owners),["relative"]=m["wageMult"],["law"]=List(nat["immigration"]),
                ["left"]=Encode(left),["arrived"]=Pack("arrived"),["noted"]=Pack("immNoted"),["five"]=Pack("abroad5"),
                ["ten"]=Pack("abroad10"),["purse"]=purse is JObject?List(purse):null
            },tables);
            void Pay(int r,int g,double amount)
            {
                if(amount>0) NativeTrade.PayAcross(w,reasons,scratch,7,r,2,g,amount);
            }
            foreach(var entry in result["entries"])
            {
                int t=Scalar.Integer(entry["t"]),r=Scalar.Integer(entry["r"]),k=Scalar.Integer(entry["k"]);
                double amount=Scalar.Real(entry["amount"]);
                if(amount>0)
                {
                    left[t]-=amount;
                    foreach(var group in entry["groups"])
                    {
                        int g=Scalar.Integer(group[0]);
                        AddIn(w,g,new[]{Scalar.Real(group[1]),Scalar.Real(group[2]),Scalar.Real(group[3])},Scalar.OptionalReal(m["regions"][r]["prof"]["lit"]));
                        Pay(r,g,Scalar.Real(group[4]));
                    }
                    D(w,"flows","pop")[t*8+6]+=amount;
                    D(w,"pop","arrived")[k]+=amount;
                }
                if(entry["note"] is JArray note)
                {
                    D(w,"pop","immNoted")[k]=amount>0?amount:0;
                    MigrationNote(w,reasons,t,r,"immigrate",amount,("p_home",Scalar.Real(note[0])),("p_dest",Scalar.Real(note[1])),("push",Scalar.Real(note[2])));
                }
            }
            foreach(var item in result["returns"])
            {
                int s=Scalar.Integer(item[0]),r=Scalar.Integer(item[1]),g=s*P+hands;
                double back=Scalar.Real(item[2]);
                if(back>0)
                {
                    AddIn(w,g,new[]{0.0,back,0.0});
                    D(w,"flows","pop")[s*8+7]+=back;
                    Pay(r,g,Scalar.Real(item[3]));
                }
                Pay(r,g,Scalar.Real(item[4]));
            }
        }
    }
}
