using System;
using System.IO;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeMigration
    {
        static void ApplyLimits(NativeWorld w,GameTables t,JArray reasons,Departures exits,double mf,
            Action<int,int,double> across,Func<Emigration.Departure,double[],double> emigrate)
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
            var storage=w.Demography??new NativePopulation.MonthBuffers();
            int count=domestic+exits.Overseas.Count;
            if(storage.Exits==null || storage.Exits.Length<count) storage.Exits=new MigrationLimits.Exit[count];
            var rows=storage.Exits;
            var ages=D(w,"pop","n");
            var shadow=NativePopulation.MonthBuffers.Size(ref storage.Shadow,ages.Length);
            ages.CopyTo(shadow,0);
            for(int i=0;i<domestic;i++)
            {
                var e=exits.Domestic[i];
                rows[i]=new MigrationLimits.Exit { Index=i,Source=e.Source,Profession=e.Profession,Group=e.Group,
                    Destination=e.Destination,Target=e.Target,Room=e.Room,Child=e.Child,Work=e.Work,Old=e.Old };
            }
            for(int i=domestic;i<count;i++)
            {
                var e=exits.Overseas[i-domestic];
                rows[i]=new MigrationLimits.Exit { Index=i,Source=e.Source,Profession=e.Profession,
                    Group=e.Group,Destination=S+e.Region,Target=0,Room=0,Child=e.Take[0],Work=e.Take[1],Old=e.Take[2] };
            }
            static IEnumerable<(int,double)> Entries(double[] values)
            {
                for(int i=0;i<values.Length;i++)if(values[i]!=0)yield return (i,values[i]);
            }
            string State(int i)=>Scalar.Text(t["states"][i]["id"]);
            void Limit(int s,double value,double planned,double cap)
            {
                capped[s]=value;
                new ReportEvent { Kind="migrate",Actor=State(s),Act="cap",Amount=value,
                    A=planned,B=cap }.Emit(reasons);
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
                var row=new ReportEvent { Kind="migrate",Actor=State(s),Act=d<S?"move":"emigrate",
                    Target=d<S?"state":"region",Item=d<S?State(d):Scalar.Text(t["overseas_regions"][d-S]["id"]),
                    Amount=amount };
                if(i>=0 && i<domestic)
                {
                    var e=exits.Domestic[i];
                    row.A=e.Gap;row.B=e.Home;row.C=e.Pay;row.D=e.Cost;row.E=e.Chain;row.Land=e.Land;
                }
                else if(i>=domestic)
                {
                    var e=exits.Overseas[i-domestic];
                    row.A=e.Gap;row.B=e.Home;row.C=e.Pay;row.D=e.Cost;row.E=e.Chain;row.Land=0;
                }
                row.Emit(reasons);
            }
            MigrationLimits.Calculate(S,S+R,P,co,new ArraySegment<MigrationLimits.Exit>(rows,0,count),shadow,mf,
                co>=0?Scalar.Real(w.Data["populationMeta"]["pw"][co]):0,quota,jobless,capped,
                Entries(ties),Entries(noted),Limit,(i,value)=>ties[i]=value,Transfer,Report);
        }
    }
}
