using System;
using System.IO;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeMigration
    {
        static JObject Factor(string key,double value)=>new JObject{["factor"]=key,["value"]=value};
        static void ApplyLimits(NativeWorld w,GameTables t,JArray reasons,Departures exits,double mf,
            Action<int,int,double> across,Func<JObject,double[],double> emigrate)
        {
            int S=t["states"].Count,R=t.Rows("overseas_regions").Count(),P=Scalar.Integer(w.State["pop"]["nP"]);
            int co=t.Has("professions")?t["professions"].IndexOf("cottagers"):-1;
            var ties=D(w,"pop","ties");
            var noted=D(w,"pop","migNoted");
            var capped=D(w,"pop","outNoted");
            var quota=new double[S];
            var jobless=new double[S];
            for(int s=0;s<S;s++)
            {
                int n=(int)At(w,w.State["states"]["nation"],s);
                quota[s]=Freedom(w,n,out _)>0?.25:0;
                jobless[s]=At(w,w.State["households"]["jobless"],s);
            }
            int domestic=exits.Domestic.Count;
            var rows=new MigrationLimits.Exit[domestic+exits.Overseas.Count];
            for(int i=0;i<domestic;i++)
            {
                var e=exits.Domestic[i];
                rows[i]=new MigrationLimits.Exit { Index=i,Source=e.Source,Profession=e.Profession,Group=e.Group,
                    Destination=e.Destination,Target=e.Target,Room=e.Room,Child=e.Child,Work=e.Work,Old=e.Old };
            }
            for(int i=domestic;i<rows.Length;i++)
            {
                var e=exits.Overseas[i-domestic];
                var take=e["take"];
                rows[i]=new MigrationLimits.Exit { Index=i,Source=Scalar.Integer(e["s"]),Profession=Scalar.Integer(e["p"]),
                    Group=Scalar.Integer(e["g"]),Destination=S+Scalar.Integer(e["r"]),Target=Scalar.OptionalInteger(e["q"])??0,
                    Room=Scalar.OptionalReal(e["room"])??0,Child=Scalar.Real(take[0]),Work=Scalar.Real(take[1]),Old=Scalar.Real(take[2]) };
            }
            static IEnumerable<(int,double)> Entries(double[] values)
            {
                for(int i=0;i<values.Length;i++)if(values[i]!=0)yield return (i,values[i]);
            }
            JObject State(int i)=>new JObject{["type"]="state",["id"]=t["states"][i]["id"]};
            void Limit(int s,double value,double planned,double cap)
            {
                capped[s]=value;
                reasons.Add(new JObject{["kind"]="migrate",["actor"]=State(s),["act"]="cap",["amount"]=value,
                    ["because"]=new JArray(Factor("planned",planned),Factor("cap_limit",cap))});
            }
            Transfers transfers=null;
            void Transfer(int i,double young,double workers,double old,double scale,double expected)
            {
                double moved;
                if(i<domestic)
                {
                    var e=exits.Domestic[i];
                    transfers??=new Transfers(w);
                    moved=transfers.Move(e.Group,e.Destination*P+e.Target,young,workers,old,false,across);
                    ties[e.Source*S+e.Destination]+=moved;
                }
                else moved=emigrate(exits.Overseas[i-domestic],new[]{young,workers,old});
                if(moved!=expected)throw new InvalidDataException("Migration accounting mismatch at exit "+i);
            }
            void Report(int key,int i,double amount)
            {
                int s=key/(S+R),d=key%(S+R);
                noted[key]=Math.Max(0,amount);
                var because=new JArray();
                if(i>=0 && i<domestic)
                {
                    var e=exits.Domestic[i];
                    because.Add(Factor("gap",e.Gap));because.Add(Factor("p_home",e.Home));
                    because.Add(Factor("p_dest",e.Pay));because.Add(Factor("cost_weeks",e.Cost));
                    because.Add(Factor("chain",e.Chain));because.Add(Factor("land",e.Land));
                }
                else if(i>=domestic)
                {
                    var e=exits.Overseas[i-domestic];
                    because.Add(Factor("gap",Scalar.Real(e["gap"])));
                    because.Add(Factor("p_home",Scalar.Real(e["pHome"])));
                    because.Add(Factor("p_dest",Scalar.Real(e["pDest"])));
                    because.Add(Factor("cost_weeks",Scalar.Real(e["cost"])));
                    because.Add(Factor("chain",Scalar.Real(e["chain"])));
                    because.Add(Factor("land",Scalar.OptionalReal(e["land"])??0));
                }
                reasons.Add(new JObject{
                    ["kind"]="migrate",["actor"]=State(s),["act"]=d<S?"move":"emigrate",
                    ["target"]=d<S?State(d):new JObject{["type"]="region",["id"]=t["overseas_regions"][d-S]["id"]},
                    ["amount"]=amount,["because"]=because
                });
            }
            MigrationLimits.Calculate(S,S+R,P,co,rows,(double[])D(w,"pop","n").Clone(),mf,
                co>=0?Scalar.Real(w.Data["populationMeta"]["pw"][co]):0,quota,jobless,capped,
                Entries(ties),Entries(noted),Limit,(i,value)=>ties[i]=value,Transfer,Report);
        }
    }
}
