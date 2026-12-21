using System;
using System.Globalization;
using System.IO;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

// NativeChecks DIR CONTENT earth1836 --pollution LAW WEEKS [reloadWeek]
// DIR/opening.json is the uncompressed, unchanged packaged opening.
internal static class PollutionChecks
{
    static void Check(bool ok,string message)
    {
        if(!ok)throw new InvalidDataException(message);
    }

    internal static void Run(NativeWorld w,string[] args)
    {
        CultureInfo.CurrentCulture=CultureInfo.InvariantCulture;
        byte law=byte.Parse(args[4]);
        int weeks=int.Parse(args[5]);
        void Policy(byte step)
        {
            var laws=w.Column<byte>(w.State["politics"]["law"]);
            var mirror=w.Column<byte>(w.State["nations"]["smoke"]);
            var factors=w.Column<double>(w.State["lawFx"]["smokeWorks"]);
            for(int n=0;n<mirror.Length;n++)
            {
                laws[n*21+12]=mirror[n]=step;
                factors[n]=step==0?1.03:step==1?1:.96;
            }
            NativeMovements.ComposeOut(w);
        }
        var owners=w.Column<int>(w.State["states"]["nation"]);
        int count=owners.Length;
        if(weeks==0)
        {
            int s=Array.FindIndex(owners,x=>x>=0),n=owners[s];
            int groups=w.Column(w.State["households"]["wl"]).Length;
            var systems=w.Column<byte>(w.State["nations"]["healthSystem"]);
            var city=City.For(NativeData.Tables(w.Data));
            double Pressure(double harm,double residents,double traffic=0)
            {
                var people=new double[groups*3];
                people[s*(groups/count)*3]=residents;
                var pins=new JObject {["traffic"]=new JObject {["*"]=traffic},["places"]=new JObject {["*"]=100000}};
                return city.Calculate(count,1,4,people,new double[groups],new double[count],new double[count],
                    new double[count],new double[count],new double[count],true,owners,new int[systems.Length],pins,
                    smoke:Enumerable.Repeat(harm,count).ToArray())["pressure"][s];
            }
            double baseline=Pressure(0,1);
            Check(Pressure(1,0)==Pressure(0,0) && Pressure(1,1,98)==100,"pressure bounds");
            Console.WriteLine("law,E,system,level,harm,solDelta,pressureContribution");
            foreach(double e in new[]{0d,12d,1e100})
            foreach(byte system in new byte[]{0,1,2,3})
            foreach(byte step in new byte[]{0,1,2})
            {
                Policy(step);
                systems[n]=system;
                var sizes=new double[systems.Length];
                sizes[n]=system==0?0:5;
                w.State["health"]=new JObject {["size"]=new JArray(sizes),["solAdd"]=new JArray(new double[groups])};
                var x=new double[count]; x[s]=e;
                NativePosting.ApplySmoke(w,x);
                double h=(double)w.State["smoke"]["harm"][s];
                double sol=(double)w.State["health"]["solAdd"][s*(groups/count)];
                double expected=(e==0?0:e==12?.5:1)*new[]{1.5,1,0}[step]*new[]{1,.5,.5,.25}[system];
                Check(Math.Abs(h-expected)<1e-12 && Math.Abs(sol+3*expected)<1e-12,"exposure");
                double delta=Pressure(h,1)-baseline;
                Check(Math.Abs(delta-10*expected)<1e-10,"city pressure");
                Console.WriteLine($"{step},{e},{system},{sizes[n]},{h},{sol},{delta}");
            }
            return;
        }
        Console.WriteLine("law,week,E,weightedHarm,weightedSol,weightedPressure,population,yearOutput,treasury");
        Transactions Start()
        {
            NativeRoutes.EnableTable(w);
            NativeMigration.EnableOrigins(w);
            w.EnableAccountRows();
            return new Transactions(w, world=>NativeWeek.Run(world,new JArray()),reuseColumns:true);
        }
        var tx=Start();
        try
        {
            for(int week=1;week<=weeks;week++)
            {
                Policy(law);
                bool idle=args.Length>6 && args[6]=="idle";
                if(idle)
                {
                    var mult=w.Column<double>(w.State["politics"]["outMult"]);
                    for(int i=2;i<mult.Length;i+=4)mult[i]=0;
                }
                for(int day=0;day<7;day++)tx.StepDay();
                w=tx.Published;
                Check(tx.Next.Week==week && tx.Next.DayOfWeek==0,"transaction date");
                var state=w.State;
                ((JArray)state["alerts"]).Clear();
                var smoke=state["smoke"];
                var h=new NativeWorld.NumericColumn(w,smoke["harm"]);
                var add=new NativeWorld.NumericColumn(w,state["health"]["solAdd"]);
                var wl=new NativeWorld.NumericColumn(w,state["households"]["wl"]);
                var people=w.Column<double>(state["pop"]["n"]);
                var pressure=w.Column<double>(state["pop"]["pressure"]);
                int types=people.Length/3/count;
                double pop=0,sol=0,disease=0,harm=0;
                for(int g=0;g<people.Length/3;g++)
                {
                    double heads=people[3*g]+people[3*g+1]+people[3*g+2];
                    pop+=heads;
                    sol+=heads*Math.Clamp(wl.At(g)+add.At(g),0,99);
                    disease+=heads*pressure[g/types];
                    harm+=heads*h.At(g/types);
                }
                double Sum(string key)=>w.Column<double>(state["nations"][key]).Sum();
                double e=smoke["output"].Values<double>().Sum();
                Check((idle ? e==0 && harm==0 : e>0 && (law==2?harm==0:harm>0)) && pop>0 && double.IsFinite(sol) && disease>=0 && disease<=100.0000001*pop,"invalid weekly outcomes");
                Console.WriteLine($"{law},{week},{e:R},{harm/pop:R},{sol/pop:R},{disease/pop:R},{pop:R},{Sum("outputYear"):R},{Sum("treasury"):R}");
                if(!idle && args.Length>6 && week==int.Parse(args[6]))
                {
                    var before=smoke.DeepClone();
                    var saved=new SaveEnvelope(tx.Snapshot().Serialize());
                    var data=w.Data;
                    tx.Dispose();
                    var catalog=JArray.Parse(File.ReadAllText(Path.Combine(args[1],"catalog.json")));
                    var setup=new CampaignSetup(args[1],catalog.OfType<JObject>().Single(x=>(string)x["id"]==args[2]));
                    w=new NativeWorld(NativeSaveReader.Open(saved,args[1],setup,data,new JArray()),data);
                    var restored=w.State["smoke"];
                    Check(restored!=null && (int)before["weeks"]==(int)restored["weeks"],"lost exposure weeks");
                    foreach(var key in new[]{"sum","harm","output"})
                        Check(before[key].Values<double>().SequenceEqual(restored[key].Values<double>()),"reload mismatch "+key);
                    tx=Start();
                }
            }
        }
        finally
        {
            tx.Dispose();
        }
    }
}
