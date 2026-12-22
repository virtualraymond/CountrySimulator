using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

// Replays only the weekly route step on one frozen world. No game time passes.
// CONTENT SAVE|new ROUNDS still|move|first [nohash]
static class Replay
{
    static readonly FieldInfo[] RowFields=typeof(TradeRow).GetFields(BindingFlags.Instance|BindingFlags.NonPublic|BindingFlags.Public)
        .Where(f=>f.FieldType.IsPrimitive || Nullable.GetUnderlyingType(f.FieldType)!=null).OrderBy(f=>f.Name,StringComparer.Ordinal).ToArray();
    static string Hash(NativeWorld w,JArray reasons,NativeFreight.Planner plan)
    {
        using var sha=IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        using var m=new MemoryStream(); using var b=new BinaryWriter(m);
        void D(double x)=>b.Write(BitConverter.DoubleToInt64Bits(x));
        void N(double? x){b.Write(x.HasValue);D(x??0);}
        void I(int[] x){b.Write(x==null?-1:x.Length);if(x!=null)foreach(int v in x)b.Write(v);}
        void A(double[] x){b.Write(x==null?-1:x.Length);if(x!=null)foreach(var v in x)D(v);}
        foreach(var r in TradeRows.Get(w))
        {
            b.Write(r.Key??"");b.Write(r.Blocked??"");b.Write(r.Nation);b.Write(r.Good);b.Write(r.Src);b.Write(r.Dst);b.Write(r.Kept);b.Write(r.Guaranteed);b.Write(r.Age);
            foreach(var x in new[]{r.Landed,r.Margin,r.Flow,r.Order,r.Bought,r.Waiting,r.Unpaid,r.CostUnit,r.CostN,r.Border,r.SrcPrice,r.Tariff,r.Subsidy,r.ExpTariff,r.ImpSub,r.SeaUnits,r.FreightUnit,r.Conv,r.FreightWait})D(x);
            N(r.Avg);N(r.Avg52);N(r.Shipped);N(r.Noted);
            I(r.Path.Legs);I(r.Path.Modes);I(r.Path.Dir);I(r.Path.LegMode);A(r.Path.LegShare);A(r.Fill);
            b.Write(r.Path.Good);b.Write(r.Path.Sea?.Port??-9);b.Write(r.Path.Sea?.Region??-9);D(r.Path.Sea?.SailWeeks??-1);b.Write(r.Path.Sea?.Steam??false);
            var u=r.Path.Cached; b.Write(u!=null);
            if(u!=null){I(u.Land);for(int i=0;i<u.Count;i++){D(u.Plan[i]);D(u.Road[i]);b.Write(u.Start[i]);}}
            if(m.Length>1<<20){sha.AppendData(m.GetBuffer(),0,(int)m.Length);m.SetLength(0);}
        }
        foreach(string name in new[]{"landed","margin","basis"})
        {
            var a=(double[])typeof(NativeFreight.Planner).GetField(name,BindingFlags.Instance|BindingFlags.NonPublic).GetValue(plan);
            int n=(int)typeof(NativeFreight.Planner).GetField("activeCount",BindingFlags.Instance|BindingFlags.NonPublic).GetValue(plan);
            for(int i=0;i<n;i++)D(a[i]);
        }
        b.Flush();sha.AppendData(m.GetBuffer(),0,(int)m.Length);
        sha.AppendData(Encoding.UTF8.GetBytes(reasons.ToString(Newtonsoft.Json.Formatting.None)));
        return Convert.ToHexString(sha.GetHashAndReset()).Substring(0,16);
    }

    static int Main(string[] args)
    {
        string content=args[0],from=args[1]; int rounds=int.Parse(args[2]); bool first=args[3]=="first",move=first || args[3]=="move";
        var catalog=JArray.Parse(File.ReadAllText(Path.Combine(content,"catalog.json")));
        var setup=new CampaignSetup(content,catalog.OfType<JObject>().Single(x=>(string)x["id"]=="earth1836"));
        SaveEnvelope save;
        if(from=="new")save=SaveEnvelope.NewGame(content,setup,"usa","1","standard",false);
        else { using var z=new StreamReader(new GZipStream(File.OpenRead(from),CompressionMode.Decompress)); save=new SaveEnvelope(z.ReadToEnd()); }
        var world=new NativeWorld(save,NativeData.Load(content,setup));
        NativeRoutes.EnableTable(world); NativeMigration.EnableOrigins(world); world.EnableAccountRows();
        world.RouteBuffers=new NativePaths.RouteStorage(); world.ForecastBuffers=new NativePaths.RouteStorage();
        int start=(int)world.State["week"];
        double[] C(string a,string b)=>world.Column<double>(world.State[a][b]);
        var pe=C("markets","pe"); var service=C("services","price"); var par=C("nations","par");
        var rng=new Random(7); var reports=new ReportEvent.Buffer(32768); double[] pe0=(double[])pe.Clone(),service0=(double[])service.Clone(),par0=(double[])par.Clone();
        var total=new double[4]; var all=new StringBuilder();
        for(int k=0;k<rounds;k++)
        {
            world.State["week"]=first ? 0 : start+k;
            if(first)
            {
                // A campaign's first search: no routes, all four quarters, cold tables.
                TradeRows.Get(world).Clear();
                world.RouteBuffers=new NativePaths.RouteStorage();
            }
            if(move && (first || k>0))
            {
                // New prices, exchange rates and flows every round.
                for(int i=0;i<pe.Length;i++)pe[i]=pe0[i]*(.93+.14*rng.NextDouble());
                for(int i=0;i<service.Length;i++)service[i]=service0[i]*(.85+.3*rng.NextDouble());
                if(k%3==0)for(int i=0;i<par.Length;i++)par[i]=par0[i]*(.98+.04*rng.NextDouble());
                foreach(var r in TradeRows.Get(world)){int q=rng.Next(5);r.Flow=q==0?rng.NextDouble()*5:0;r.Waiting=q==1?rng.NextDouble():0;}
                if(k%4==2)
                {
                    // Open a railway leg and turn a port to steam or back.
                    var own=world.Column<double>(world.State["legs"]["railOwn"]);
                    for(int j=0;j<40;j++)own[rng.Next(own.Length)]+=1;
                    foreach(JObject b in world.State["buildings"])
                        if(BuildingMetrics.KindOf(b)=="port" && rng.Next(3)==0)b["method"]=((string)b["method"]??"").Contains("sail")?"port.industrial_port":"port.sailing_quays";
                }
                if(k%5==4){var law=world.Column<sbyte>(world.State["nations"]["tariffImp"]);for(int j=0;j<300;j++)law[rng.Next(law.Length)]=(sbyte)rng.Next(-1,4);}
            }
            var scratch=new JObject(); var reasons=new JArray(); reports.Clear(); reasons.AddAnnotation(reports);
            GC.Collect();
            long alloc=GC.GetTotalAllocatedBytes();
            int gc=GC.CollectionCount(0);
            long t0=Stopwatch.GetTimestamp();
            scratch["inventory"]=NativeTraders.Inventory(world,true);
            var book=NativeRoutes.Book(world);
            long t1=Stopwatch.GetTimestamp();
            NativeRoutes.Run(world,reasons,scratch,book);
            long t2=Stopwatch.GetTimestamp();
            var p=new NativeFreight.Planner(world,reasons,scratch,book,searched:true);
            long t3=Stopwatch.GetTimestamp();int gcp=GC.CollectionCount(0);
            p.Prepare();
            long t4=Stopwatch.GetTimestamp();
            double Ms(long a,long b)=>(b-a)*1000.0/Stopwatch.Frequency;
            alloc=GC.GetTotalAllocatedBytes()-alloc;int gce=GC.CollectionCount(0);
            if(!(args.Length>4 && args[4]=="nohash"))reports.Flush(reasons,start+k);
            string hash=args.Length>4 && args[4]=="nohash" ? "" : Hash(world,reasons,p);
            Console.WriteLine($"{k} week {start+k} rows {TradeRows.Get(world).Count} inventory {Ms(t0,t1):0.0} routes {Ms(t1,t2):0.00} plan {Ms(t2,t3):0.00} prepare {Ms(t3,t4):0.00} alloc {alloc/1e6:0.0} gc {gcp-gc}+{gce-gcp} {hash}");
        }
        return 0;
    }
}
