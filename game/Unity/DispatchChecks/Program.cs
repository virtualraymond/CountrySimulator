using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

var receiptRow=new TradeRow { Key="receipt" };
NativeDispatch.ValidateReceipt(receiptRow,4,7,1);
NativeDispatch.ValidateReceipt(receiptRow,0,7,0);
foreach(var trial in new[]{(4d,3d,1d),(4d,4d,.99),(double.NaN,4d,1d),(4d,4d,double.NaN)})
{
    bool rejected=false;
    try { NativeDispatch.ValidateReceipt(receiptRow,trial.Item1,trial.Item2,trial.Item3); }
    catch(InvalidOperationException) { rejected=true; }
    if(!rejected)throw new Exception("Invalid dispatch receipt accepted");
}

// Serialization and fork isolation checks use no campaign, map or game clock.
static void RouteStorage()
{
    var pool=new TradeRows.FillBuffers();
    TradeRow retired=null;
    foreach(int length in new[]{0,1,4,16,2,0})
    {
        var path=new RouteUnits.Route { Legs=new int[length],Modes=new int[length],Dir=new int[length] };
        var compact=new TradeRow { Path=path,Fill=new double[length],SecondaryLength=length };
        var explicitRow=new TradeRow { Path=path,Fill=new double[length],
            FillRoad=Enumerable.Repeat(1d,length).ToArray(),FillRail2=Enumerable.Repeat(1d,length).ToArray() };
        void Equal(TradeRow row)
        {
            var json=row.Export(true,null);
            if(!JToken.DeepEquals(json,explicitRow.Export(true,null)) ||
               !JToken.DeepEquals(TradeRow.Read(null,json).Export(true,null),json))
                throw new Exception("Secondary carrier save mismatch");
        }
        Equal(compact);
        var fork=compact.Fork(retired,pool);
        Equal(fork);
        if(fork.FillRoad!=null || fork.FillRail2!=null) throw new Exception("Unexpected vectors");
        if(length>0)
        {
            var before=compact.Export(true,null);
            fork.SetFill(16,1);
            if(fork.FillRoad!=null) throw new Exception("Redundant default write");
            fork.SetFill(16+length-1,.25); explicitRow.FillRoad[length-1]=.25;
            Equal(fork);
            fork.SetFill(32,.75); explicitRow.FillRail2[0]=.75;
            Equal(fork);
            var next=fork.Fork(null,pool);
            Equal(next);
            next.SetFill(32,0);
            Equal(fork);
            if(!JToken.DeepEquals(before,compact.Export(true,null))) throw new Exception("Changed published row");
        }
        retired=fork;
    }
    var absent=new TradeRow { Path=new RouteUnits.Route() }.Fork(retired,pool).Export(true,null);
    if(absent["fillRoad"]!=null || absent["fillRail2"]!=null)throw new Exception("Legacy shape changed");
}
RouteStorage();
DeliveryChecks.CheckAlternativePressure();
if(args.Length==1 && args[0]=="--storage-only")
{
    Console.WriteLine("Route storage checks passed");
    return;
}

static void Journeys(double[] desired, int[][] cells, double[] grants, params double[] expected)
{
    var freight=new NativeTraders.FreightOrders();
    freight.Reset(cells.Length,desired.Length);
    var plan=new NativeClearing.Bookings();
    plan.Reset(cells.Length,desired.Length);
    var rows=desired.Select(q=>new TradeRow { Bottleneck=-1 }).ToList();
    for(int i=0;i<desired.Length;i++) plan.Desired[i]=plan.First[i]=desired[i];
    for(int c=0;c<cells.Length;c++)
    {
        plan.Grant[c]=grants[c];
        var list=cells[c];
        for(int x=0;x<list.Length;x+=4)
        {
            freight.Add(c,list[x],list[x+1],list[x+2],list[x+3]);
            plan.Demand[c]+=desired[list[x]]*list[x+2]*list[x+3];
        }
    }
    NativeClearing.AllocateJourneys(rows,freight,plan);
    for(int i=0;i<desired.Length;i++)
        if(Math.Abs(plan.First[i]+plan.Extra[i]-expected[i])>1e-10) throw new Exception("Unexpected reservation "+i);
}
{
    var f=new NativeTraders.FreightOrders();
    f.Reset(3,2,2);
    f.Add(0,0,0,1,1); f.Add(3,1,64,1,1); f.Add(1,0,1,1,2); f.Add(2,0,2,1,3); f.Add(5,1,65,0,1);
    var b=new NativeClearing.Bookings();
    b.Reset(3,2);
    b.Sellers[0]=new(){(0,4)};
    var rows=new[]{10d,4d}.Select(q=>new TradeRow { Src=0,Order=q,Bottleneck=-1 }).ToList();
    for(int i=0;i<2;i++) b.Desired[i]=b.First[i]=rows[i].Order;
    var held=new double[4];
    NativeClearing.IndexDemand(rows,f,b,new[]{"shipping","haulage","railfreight"},held);
    b.Grant[0]=4;
    NativeClearing.AllocateJourneys(rows,f,b,true);
    if(f.Cells[0].Count!=0 || f.Cells[3].Count!=1 || f.Cells[3][0].Tag!=64)
        throw new Exception("Non-bookable order survived release or changed the live route tag");
    if(!b.Demand.SequenceEqual(new[]{4d,20d,30d}) || held[0]!=10 || held.Sum()!=10 ||
        b.First[0]+b.Extra[0]!=0 || b.First[1]!=4 || rows[0].Bottleneck!=1)
        throw new Exception("Missing services leaked demand or double counted a journey");
}
int[] road={0,0,1,2}, port={0,1,1,1};
foreach(double sea in new double[]{0,4,5,10}) Journeys(new double[]{10},new[]{road,port},new double[]{20,sea},sea);
Journeys(new double[]{100,100},new[]{new[]{0,0,1,1,1,64,1,1},port},new double[]{100,20},20,80);
Journeys(new double[]{90,90,90},new[]{new[]{0,0,1,1,1,64,1,1,2,128,1,1},port,new[]{2,129,1,1}},new double[]{90,0,35},0,55,35);
string id = args[1];
if (args.Length > 2 && args[2] == "--native")
{
    Console.InputEncoding = Console.OutputEncoding = new System.Text.UTF8Encoding(false);
    var data = NativeData.Load(args[0], id);
    using var file = File.OpenRead(Path.Combine(args[0], id + ".opening.gz"));
    using var reader = new StreamReader(new GZipStream(file, CompressionMode.Decompress));
    var opening = GameTables.ReadJson(reader.ReadToEnd());
    if(id=="aurelith") DeliveryChecks.Run(new NativeWorld(new SaveEnvelope(opening),data));
    string request;
    while ((request = Console.ReadLine()) != null)
    {
        var trade = (JObject)opening["state"]["trade"];
        var test = GameTables.ReadJson(request);
        trade["routes"] = test["routes"];
        opening["state"]["banks"]["gold"] = test["gold"];
        trade["lots"] = new JArray();
        var world = new NativeWorld(new SaveEnvelope(opening), data);
        var reasons = new JArray();
        var spent = Enumerable.Repeat(1.27, (int)world.State["dims"]["nNations"]).ToArray();
        var scratch = new JObject { ["tradeSpent"] = world.AddColumn(spent) };
        NativeDispatch.Run(world, reasons, scratch);
        var state = world.Capture().State;
        var result = new JObject { ["spent"] = new JArray(spent), ["log"] = reasons };
        foreach (string key in new[] { "trade", "stocks", "flows", "fin", "banks", "legs", "nations", "continent", "diplo", "fiscal" })
            if (state[key] != null) result[key] = state[key];
        Console.WriteLine(result.ToString(Newtonsoft.Json.Formatting.None));
    }
    return;
}
var catalog = JArray.Parse(File.ReadAllText(Path.Combine(args[0], "catalog.json")));
var tables = new GameTables(File.ReadAllText(Path.Combine(args[0], id + ".json")),
    (string)catalog.First(x => (string)x["id"] == id)["hash"]);
string line;
while ((line = Console.ReadLine()) != null)
{
    var output = Dispatch.Run(GameTables.ReadJson(line), tables);
    Console.WriteLine(output.ToString(Newtonsoft.Json.Formatting.None));
}
