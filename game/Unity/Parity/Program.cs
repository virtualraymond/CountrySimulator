using System;
using Ledger.Simulation;

if ((args.Length == 2 && (args[0] == "ledger" || args[0] == "politicalOrders" || args[0] == "treasuryOrders" || args[0] == "constructionNeed")) ||
    args.Length == 1 && (args[0] == "currency" || args[0] == "bankRuns" || args[0] == "populationTotals" || args[0] == "emigration" || args[0] == "deskCalendar" || args[0] == "currencyOrders" || args[0] == "reopenLevels" || args[0] == "lawEffects" || args[0] == "politicalEffects" || args[0] == "politicalHistory" || args[0] == "lawCampaigns" || args[0] == "groupLeaders" || args[0] == "privateQuotes" || args[0] == "ownerPlanning" || args[0] == "hostCapacity" || args[0] == "siteCapacity" || args[0] == "placementLimits" || args[0] == "budgetDesk" || args[0] == "publicWorks" || args[0] == "treasuryDesk"))
{
    GameTables projectTables=null;
    if(args.Length==2)
    {
        var maps=Newtonsoft.Json.Linq.JArray.Parse(System.IO.File.ReadAllText(System.IO.Path.Combine(args[1],"catalog.json")));
        var map=System.Linq.Enumerable.First(maps,row=>(string)row["id"]=="aurelith");
        projectTables=new CampaignSetup(args[1],(Newtonsoft.Json.Linq.JObject)map).Tables;
    }
    string line;
    while ((line = Console.ReadLine()) != null)
    {
        using var writer = new SaveWriter(Console.Out) { CloseOutput = false };
        var packet = GameTables.ReadJson(line);
        if(args[0]=="ledger")
        {
            var ledger=new WeeklyLedger(packet["opening"],projectTables,(int)packet["opening"]["week"]);
            ledger.Report(packet["closing"]).WriteTo(writer);
            writer.Flush();
            Console.WriteLine();
            continue;
        }
        var result = args[0] switch
        {
            "currency" => Currency.Close(packet),
            "politicalOrders" => PoliticalOrders.Run(packet,projectTables),
            "treasuryOrders" => TreasuryOrders.Run(packet,projectTables),
            "currencyOrders" => CurrencyOrders.Run(packet),
            "reopenLevels" => ReopenLevels.Run(packet),
            "lawEffects" => LawEffects.Run(packet),
            "politicalEffects" => PoliticalEffects.Run(packet),
            "politicalHistory" => PoliticalHistory.Run(packet),
            "lawCampaigns" => LawCampaigns.Run(packet),
            "groupLeaders" => GroupLeaders.Run(packet),
            "privateQuotes" => PrivateQuotes.Run(packet),
            "ownerPlanning" => OwnerPlanning.Run(packet),
            "hostCapacity" => HostCapacity.Run(packet),
            "siteCapacity" => SiteCapacity.Run(packet),
            "placementLimits" => PlacementLimits.Run(packet),
            "budgetDesk" => BudgetDesk.Run(packet),
            "constructionNeed" => ConstructionNeed.Run(packet,projectTables),
            
            "publicWorks" => PublicWorks.Run(packet),
            "treasuryDesk" => TreasuryDesk.Run(packet),
            "deskCalendar" => DeskCalendar.Run(packet),
            "populationTotals" => PopulationTotals.Run(packet),
            "emigration" => Emigration.Run(packet),
            _ => BankRuns.Run(packet)
        };
        result.WriteTo(writer);
        writer.Flush();
        Console.WriteLine();
    }
    return;
}
if(args.Length==1 && args[0]=="staffMigration")
{
    string line;
    while((line=Console.ReadLine())!=null) Console.WriteLine(SaveMigration.Answer(line));
    return;
}
if (args.Length == 1 && (args[0]=="weeklyBuildings" || args[0]=="weeklyMood" || args[0]=="buildingMigration" || args[0]=="householdMigration" || args[0]=="turmoilMigration" || args[0]=="tradeMigration" || args[0]=="wealthMigration" || args[0]=="siteMigration"))
{
    string line;
    while((line=Console.ReadLine())!=null)
    {
        using var writer=new SaveWriter(Console.Out){CloseOutput=false};
        var packet=GameTables.ReadJson(line);
        var reply=args[0] switch {
            "weeklyBuildings"=>packet["plan"]!=null ? new Newtonsoft.Json.Linq.JObject { ["runs"]=WeeklySettlement.Plan((string)packet["plan"]) } : WeeklyBuildings.Run(packet),
            "weeklyMood"=>WeeklyMood.Run(packet),"buildingMigration"=>BuildingMigration.Run(packet),"turmoilMigration"=>TurmoilMigration.Run(packet),"tradeMigration"=>TradeMigration.Run(packet),"wealthMigration"=>WealthMigration.Run(packet),"siteMigration"=>SiteMigration.Run(packet),_=>HouseholdMigration.Run(packet) };
        reply.WriteTo(writer);
        writer.Flush();
        Console.WriteLine();
    }
    return;
}
if (args.Length == 1 && args[0] == "migration")
{
    string line;
    while((line=Console.ReadLine())!=null)
    {
        using var writer=new SaveWriter(Console.Out){CloseOutput=false};
        try { SaveMigration.Run(GameTables.ReadJson(line)).WriteTo(writer); }
        catch(System.IO.InvalidDataException e) { writer.WriteValue(e.Message); }
        writer.Flush();
        Console.WriteLine();
    }
    return;
}
if (args.Length == 1 && args[0] == "arrayCodec")
{
    string line;
    while((line=Console.ReadLine())!=null)
    {
        var packet=GameTables.ReadJson(line);
        var encoded=SaveArrays.Encode((string)packet["$ta"],SaveArrays.Decode(packet));
        Console.WriteLine(encoded.ToString(Newtonsoft.Json.Formatting.None));
    }
    return;
}
if (args.Length == 2 && (args[1] == "floors" || args[1] == "tradeRoll"))
{
    var worlds = new System.Collections.Generic.Dictionary<string,NativeWorld>();
    string line;
    while ((line = Console.ReadLine()) != null)
    {
        var packet = GameTables.ReadJson(line);
        string map = (string)packet["id"];
        if (!worlds.TryGetValue(map, out var world) || args[1] == "floors")
        {
            using var file = System.IO.File.OpenRead(System.IO.Path.Combine(args[0], map + ".opening.gz"));
            using var zip = new System.IO.Compression.GZipStream(file, System.IO.Compression.CompressionMode.Decompress);
            using var reader = new System.IO.StreamReader(zip);
            worlds[map] = world = new NativeWorld(new SaveEnvelope(reader.ReadToEnd()), NativeData.Load(args[0], map));
        }
        if (args[1] == "floors")
        {
            var services = world.State["services"];
            if ((int)packet["variant"] != 0)
            {
                var basis = world.Column<double>(services["base"]);
                for (int i = 0; i < basis.Length; i++) basis[i] *= new[] { 0, .001, 100, 1.1 }[i % 4];
                int index = 0;
                foreach (Newtonsoft.Json.Linq.JObject b in world.State["buildings"])
                {
                    b["closed"] = true;
                    if (index++ % 5 == 0) b["capacity"] = 0;
                }
            }
            NativeServices.MonthEnd(world, new Newtonsoft.Json.Linq.JArray(), new Newtonsoft.Json.Linq.JObject());
            Console.WriteLine(Newtonsoft.Json.Linq.JArray.FromObject(world.Column<double>(services["floor"]))
                .ToString(Newtonsoft.Json.Formatting.None));
        }
        else
        {
            var book = new Newtonsoft.Json.Linq.JObject();
            foreach (string field in new[] { "month", "ring", "year" })
                book[field] = world.AddColumn(packet[field].ToObject<double[]>());
            world.State["week"] = packet["week"];
            world.State["trade"]["book"] = book;
            NativeTrade.Month(world, new Newtonsoft.Json.Linq.JArray(), new Newtonsoft.Json.Linq.JObject());
            var reply = new Newtonsoft.Json.Linq.JObject();
            foreach (string field in new[] { "month", "ring", "year" })
                reply[field] = Newtonsoft.Json.Linq.JArray.FromObject(world.Column<double>(book[field]));
            Console.WriteLine(reply.ToString(Newtonsoft.Json.Formatting.None));
        }
    }
    return;
}
if (args.Length == 1 && args[0] == "demand")
{
    string line;
    while ((line = Console.ReadLine()) != null)
    {
        var demand = new LabourDemand(GameTables.ReadJson(line));
        var output = demand.Result;
        output["means"] = new Newtonsoft.Json.Linq.JArray(demand.NationMean(new Newtonsoft.Json.Linq.JArray()));
        using var writer = new SaveWriter(Console.Out) { CloseOutput = false };
        output.WriteTo(writer);
        writer.Flush();
        Console.WriteLine();
    }
    return;
}
if (args.Length >= 2 && args[1] == "campaign-week")
{
    if (args.Length > 4 || (args.Length == 4 && args[3] != "reload" && args[3] != "fault")) throw new ArgumentException("Unexpected campaign mode");
    CampaignWeekChecks.Run(args[0],args.Length >= 3 ? int.Parse(args[2]) : 4,args.Length == 4 && args[3]=="reload",args.Length == 4 && args[3]=="fault");
    return;
}
if (args.Length == 2 && args[1] == "weekly") { WeeklyChecks.Run(args[0]); return; }
if (args.Length == 2 && args[1] == "production") { ProductionChecks.Run(args[0]); return; }
if (args.Length > 0) { ContentChecks.Run(args[0]); return; }

static void Emit(double n)
{
    Console.WriteLine(double.IsNaN(n) ? "NaN" : BitConverter.DoubleToUInt64Bits(n).ToString("x16"));
}

for (int i = 0; i < 65 * 52; i++)
{
    var date = new GameDate(i);
    Console.WriteLine($"{date.Year}/{date.Month}/{date.WeekOfYear}/{date.WeekOfMonth}/{(date.MonthEnd ? 1 : 0)}");
}

foreach (double x in new[] { double.Epsilon, double.MaxValue, 1.0 / (1UL << 63) / 2,
    18446744073709551616.0, -745.1332191019412, -694, -693, 0, 693, 694, 709.782712893384 })
{
    Emit(DMath.Log(x));
    Emit(DMath.Exp(x));
}

foreach (string seed in new[] { "1", "1836", "ë🌍" })
{
    var rng = new RandomStreams(seed);
    for (int i = 0; i < 1024; i++)
    {
        if (i == 512) rng = new RandomStreams(seed, rng.Capture());
        var stream = rng[i % 2 == 0 ? "events" : "ai"];
        Console.WriteLine(stream.NextU32());
        Emit(stream.Normal());
        double x = stream.Range(-746, 710);
        Emit(DMath.Log(Math.Abs(x)));
        Emit(DMath.Exp(x));
        Emit(DMath.Cos(x));
        Emit(DMath.Sin(x));
        Emit(DMath.Pow(x, i % 129 - 64));
        Emit(DMath.Pow(Math.Abs(x), 0.3));
    }
}
