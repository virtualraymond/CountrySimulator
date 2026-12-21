using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using System;
using System.Linq;

Console.InputEncoding = Console.OutputEncoding = new System.Text.UTF8Encoding(false);
// The cheap sea path has no operator at the receiving port. The road itinerary
// must remain eligible for the same source and buyer in the first search.
var seaRoute=new RouteUnits.Route { Legs=new[]{0,-1,1},Modes=new[]{RouteUnits.Coast,RouteUnits.Sea,RouteUnits.Coast} };
var roadRoute=new RouteUnits.Route { Legs=new[]{0},Modes=new[]{RouteUnits.Road} };
var operators=new[]{true,false};
if(!NativeRoutes.MissingPort(seaRoute,operators) || NativeRoutes.MissingPort(roadRoute,operators))
    throw new Exception("Missing ship operator hid the road fallback");
operators[1]=true;
if(NativeRoutes.MissingPort(seaRoute,operators))throw new Exception("Operating sea link rejected");
for(int count=1;count<=37;count++)
{
    for(int i=0;i<count;i++)
    {
        if(!NativeRoutes.Explore(i,count,0,16))throw new Exception("Truncated small world");
        bool reached=false;
        for(int sweep=0;sweep<(count+2)/3;sweep++)
            reached|=NativeRoutes.Explore(i,count,4*sweep+2,64);
        if(!reached)throw new Exception("Starved source in static frontier");
    }
}
var dormant=new TradeRow { Flow=10,Shipped=0,Guaranteed=-1 };
if(NativeRoutes.Active(dormant))throw new Exception("Desired flow retained a never-filled route");
dormant.Shipped=null;
if(NativeRoutes.Active(dormant))throw new Exception("Old target with no receipt retained");
dormant.Waiting=2;
if(!NativeRoutes.Active(dormant))throw new Exception("Owned waiting cargo lost");
dormant.Waiting=0; dormant.Shipped=1;
if(!NativeRoutes.Active(dormant))throw new Exception("Prior completed shipment lost");
dormant.Shipped=0; dormant.Guaranteed=0;
if(!NativeRoutes.Active(dormant))throw new Exception("Guaranteed route lost");
for(int n=1;n<=64;n++)for(int i=0;i<n;i++)
    if(NativeRoutes.Focus(n,4*i+1)!=i)throw new Exception("Skipped a stocked or overseas alternative");
var input = GameTables.ReadJson(Console.In.ReadToEnd());
var json = input["tables"].ToString(Formatting.None);
var data = (JObject)input["tables"];
data.AddAnnotation(new GameTables(json, GameTables.HashText(json)));
foreach (var table in data.Properties())
{
    var index = new JObject();
    int i = 0;
    foreach (var row in table.Value["rows"]) index[(string)row["id"]] = i++;
    table.Value["index"] = index;
}
if (input["parameters"] is JObject extra)
    foreach (var field in extra.Properties()) data.Add(field.Name,field.Value);
var world = new NativeWorld(new SaveEnvelope((JObject)input["save"]),data);
if((bool?)input["detour"]==true)
{
    world.State["legs"]=new JObject { ["canal"]=world.AddColumn(new byte[]{0,1,1,0,0}) };
    var pricing=NativeRoutes.Book(world);
    Array.Fill(pricing.ServicePrice,1d);
    var sellers=Enumerable.Repeat(true,pricing.Nation.Length).ToArray();
    sellers[3]=false;
    var road=new NativePaths(world,pricing,false,wagonSellers:sellers).Path(1,0,2);
    if(road==null || !road.Legs.SequenceEqual(new[]{0}) || road.Modes[0]!=RouteUnits.Road)
        throw new Exception("Road fallback used a missing wagon seller or valued a road at the canal rate");
    // Exclude the cheap wagon stop. The surface graph still chooses the canal
    // at 4. Its two road legs would cost 20. The direct road costs 5.
    world.State["legs"]["closed"]=world.AddColumn(new byte[]{0,0,0,1,1});
    var canal=new NativePaths(world,pricing,false,surfaceOnly:true).Path(1,0,2);
    var direct=new NativePaths(world,pricing,false,wagonSellers:sellers).Path(1,0,2);
    if(!canal.Legs.SequenceEqual(new[]{1,2}) || !direct.Legs.SequenceEqual(new[]{0}))
        throw new Exception("Road fallback inherited the wrong predecessor chain");
    var graph=RouteUnits.For(NativeData.Tables(world.Data));
    var costs=new RouteCosts(NativeData.Tables(world.Data),graph,pricing);
    double Price(RouteUnits.Route route){var c=costs.Quote(0,0,2,route);return c.Before+c.After;}
    if(Math.Abs(Price(canal)-4)>1e-10 || Math.Abs(Price(direct)-5)>1e-10)
        throw new Exception("Unexpected mode-specific costs");
    Console.Write("road-only");
    return;
}
var quote = new JObject { ["landed"] = 1.0 };
NativeRoutes.StoreCosts(quote,new RouteCosts.Breakdown { Landed = Math.BitIncrement(1) },2);
if ((double)quote["landed"] != Math.BitIncrement(1)) throw new Exception("Lost one ULP");
if (input["player"] != null)
{
    int player = (int)input["player"];
    var view = new JObject();
    var reader = new TradeViews();
    string before = world.Capture().Serialize();
    reader.Record(world,player,new JObject(),(JArray)input["reasons"]);
    reader.Read(world,player,"trade",view);
    var second = new JObject();
    reader.Read(world,player,"trade",second);
    if (view.ToString(Formatting.None) != second.ToString(Formatting.None))
        throw new Exception("Repeat inspection changed Trade output");
    if (before != world.Capture().Serialize()) throw new Exception("Trade inspection changed the save");
    Console.Write(view["trade"].ToString(Formatting.None));
    return;
}
var scratch = new JObject { ["inventory"] = world.State["inventory"] ?? NativeTraders.Inventory(world) };
var reasons = new JArray();
if(input["fallback"]!=null)world.FreightAudit=new NativeFreightAudit("fallback",Array.Empty<string>());
NativeRoutes.Run(world,reasons,scratch);
if(input["fallback"] is JObject fixture)
{
    var audit=world.FreightAudit.Result["search"];
    if((long)audit["inspectedSources"]<(long)audit["selectedSources"] || (long)audit["selectedFallbacks"]<1)
        throw new Exception("Discovery counts missing");
    int dst=(int)fixture["dst"],viable=(int)fixture["viable"];
    var rows=TradeRows.Get(world).Where(r=>r.Dst==dst && r.Good==1).ToList();
    if(rows.Count!=4 || rows[3].Src!=viable)throw new Exception("A price leader consumed the alternate slot");
    if((bool)fixture["reverse"])rows.Reverse();
    var f=new NativeTraders.FreightOrders();
    f.Reset(4,4);
    var plan=new NativeClearing.Bookings();
    plan.Reset(4,4);
    for(int k=0;k<4;k++)
    {
        rows[k].SharedNeed=10;
        plan.Desired[k]=10;
        plan.Grant[k]=rows[k].Src==viable?10:0;
        f.Add(k,k,k*64,1,1);
    }
    NativeClearing.AllocateJourneys(rows,f,plan);
    foreach(var row in rows)
        if(row.Booked!=(row.Src==viable?10:0))throw new Exception("Blocked price leaders starved a funded fallback");
}
Console.Write(new JObject { ["routes"] = world.State["trade"]["routes"], ["reasons"] = reasons }.ToString(Formatting.None));
