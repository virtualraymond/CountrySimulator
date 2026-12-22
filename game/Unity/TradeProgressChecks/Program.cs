using System.Linq;
using System;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var data=NativeData.Load(args[0],args[1]);
var input=JObject.Parse(Console.ReadLine());
var w=new NativeWorld(new SaveEnvelope((JObject)input["save"]),data);
var before=w.Capture().Serialize();
var list=ShipmentList.Get(w);
foreach(var s in input["shipments"])
    list.Add(new Shipment {Src=(int)s["src"],Dst=(int)s["dst"],Good=0,Nation=0,Guarantor=-1,Bought=(double)s["bought"],
        Tariff=.03,Border=50,SrcPrice=1,Conv=1,Fixed=999});
var views=new ExplanationViews();
views.Record(w,0,new JObject(),new JArray());
foreach(string id in input["ids"].Values<string>())
{
    var row=views.Explain(id);
    Console.WriteLine(row.ToString(Formatting.None));
}
foreach(JObject preview in input["previews"])
    Console.WriteLine(views.PreviewTariffException(preview).ToString(Formatting.None));
if(before!=w.Capture().Serialize())throw new InvalidOperationException("Inspection changed the campaign");

// Exercise both save rows and native rows without advancing the fixture.
if(w.State["trade"] is JObject trade)
{
    var tables=NativeData.Tables(data);
    int width=tables["goods"].Count;
    var owners=w.Column<int>(w.State["states"]["nation"]);
    int nation=owners.First(n=>n>=0 && Array.IndexOf(owners,n)!=Array.LastIndexOf(owners,n));
    int home=Array.IndexOf(owners,nation), other=Array.LastIndexOf(owners,nation);
    int foreign=Array.FindIndex(owners,n=>n>=0 && n!=nation);
    int abroad=Array.FindIndex(owners,n=>n>=0 && n!=nation && n!=owners[foreign]);
    list.Clear(owners.Length*width);
    void Route(int src,int dst,int good,int avg,bool blocked=false)
    {
        list.Add(new Shipment {Src=src,Dst=dst,Good=good,Nation=owners[src],Guarantor=-1,Bought=blocked?0:avg,
            Order=blocked?0:avg,Conv=1,Fixed=3});
    }
    Route(foreign,home,0,2);
    Route(foreign,home,0,3);
    Route(home,foreign,0,7);
    Route(abroad,other,1,11);
    Route(home,other,0,13);
    Route(abroad,foreign,0,17);
    Route(home,foreign,0,19,true);
    var supply=w.Column<double>(w.State["markets"]["supply"]);
    var demand=w.Column<double>(w.State["markets"]["demand"]);
    var prices=w.Column<double>(w.State["markets"]["price"]);
    prices[home*width]=2;
    prices[other*width]=3.25;
    var local=Enumerable.Range(0,width).Where(g=>TradeMap.BulkClassOf((JObject)tables["goods"][g])==TradeMap.Local).ToArray();
    if(local.Length==0)throw new Exception("Missing nontransportable good fixture");
    foreach(int g in local)
    {
        supply[other*width+g]=0;
        demand[other*width+g]=11;
    }
    for(int state=0;state<owners.Length;state++)
    {
        supply[state*width]=state==home?17:state==other?3:state==foreign?100:0;
        demand[state*width]=state==home?5:state==other?10:state==foreign?40:0;
    }
    trade["lots"]=new JArray(
        new JObject {["src"]=home,["dst"]=other,["good"]=0,["qty"]=4},
        new JObject {["src"]=foreign,["dst"]=other,["good"]=0,["qty"]=30});
    w.Dispatched=new System.Collections.Generic.List<ShipmentLedger.Shipment> {
        new ShipmentLedger.Shipment {Source=home,Destination=other,Good=0,Quantity=5},
        new ShipmentLedger.Shipment {Source=home,Destination=foreign,Good=0,Quantity=20}
    };
    var reader=new TradeViews();
    JObject Read(string panel)
    {
        var view=new JObject();
        reader.Read(w,nation,panel,view);
        return (JObject)view["trade"];
    }
    void Equal(double expected,JToken actual,string label)
    {
        if((double?)actual!=expected)throw new Exception($"Trade summary {label} expected {expected}, got {actual}");
    }
    JObject Check(int imports)
    {
        string saved=w.Capture().Serialize();
        var full=Read("trade");
        var summary=Read("trade-summary");
        if(saved!=w.Capture().Serialize())throw new Exception("Trade reports changed the campaign");
        foreach(string field in new[]{"pending","income","subsidy"})Equal((double)full[field],summary[field],field);
        Equal((int)w.State["week"],summary["week"],"week");
        var goods=summary["goods"];
        Equal(imports,goods[0]["imports"],"foreign imports");
        Equal(7,goods[0]["exports"],"foreign exports");
        Equal(7-imports,(double)goods[0]["exports"]-(double)goods[0]["imports"],"signed net units");
        Equal(2*(7-imports),(double)goods[0]["exportValue"]-(double)goods[0]["importValue"],"signed net value");
        Equal(13,full["goods"][0]["internal"],"internal fixture");
        if(goods.Count()!=width || summary["partners"].Count()!=2)throw new Exception("Trade summary coverage");
        JToken Partner(JToken list,JToken expected)=>list.Single(p=>(string)p["id"]==(string)expected["id"] &&
            (string)p["panel"]==(string)expected["panel"]);
        for(int g=0;g<width;g++)
        {
            var expected=full["goods"][g];
            var row=goods[g];
            if((string)row["good"]!=(string)expected["good"] || row["partners"].Count()!=expected["partners"].Count())
                throw new Exception($"Trade summary good {g} or partner count");
            foreach(string field in new[]{"imports","exports","importValue","exportValue"})
                Equal((double)expected[field],row[field],$"good {g} {field}");
            foreach(string dir in new[]{"import","export"})
                Equal((double)expected[dir]["level"],row[dir]["level"],$"good {g} {dir} level");
            foreach(var link in expected["partners"])
            {
                var partner=Partner(row["partners"],link);
                // Each traded good in this fixture has exactly one foreign partner.
                foreach(string field in new[]{"imports","exports","importValue","exportValue"})
                    Equal((double)expected[field],partner[field],$"good {g} partner {field}");
            }
        }
        foreach(var expected in full["partners"])
        {
            var partner=Partner(summary["partners"],expected);
            foreach(string field in new[]{"importValue","exportValue"})
                Equal((double)expected[field],partner[field],"country "+field);
        }
        string good=(string)tables["goods"][0]["id"];
        var shortfall=summary["domestic"].Single(row=>(string)row["good"]==good);
        if((string)shortfall["state"]!=(string)tables["states"][other]["id"] ||
            (string)shortfall["source"]!=(string)tables["states"][home]["id"])
            throw new Exception("Domestic shortfall or surplus source outside home market");
        var total=summary["domesticGoods"].Single(r=>(string)r["good"]==good);
        Equal(15,total["demand"],"national demand including satisfied states and excluding foreign demand");
        Equal(10,shortfall["demand"],"destination demand");
        Equal(3,shortfall["available"],"destination supply");
        Equal(3.25,shortfall["price"],"destination price");
        Equal(7,shortfall["shortfall"],"domestic shortfall");
        Equal(7.0/15,(double)shortfall["shortfall"]/(double)total["demand"],"national shortage share");
        Equal(7*3.25,shortfall["shortfallValue"],"shortfall at destination price");
        foreach(int g in local)
        {
            string id=(string)tables["goods"][g]["id"];
            if(summary["domestic"].Concat(summary["domesticGoods"]).Any(r=>(string)r["good"]==id))
                throw new Exception("Nontransportable good listed in domestic trade: "+id);
        }
        Equal(12,shortfall["surplus"],"domestic surplus");
        foreach(var row in new[]{shortfall,total})
        {
            Equal(13,row["sent"],"weekly dispatch");
            Equal(9,row["transit"],"saved plus live domestic cargo");
        }
        return summary;
    }
    var first=Check(5);
    w.Inbox.Add(new JObject {["kind"]="setTariffLevel",["nation"]=tables["nations"][nation]["id"],
        ["args"]=new JObject {["good"]=tables["goods"][0]["id"],["dir"]="import",["level"]=2}});
    list.Rows[0].Bought=23;
    var changed=Check(26);
    Equal((int)first["pending"]+1,changed["pending"],"pending count");
    Equal(2,changed["goods"][0]["import"]["pending"],"pending tariff");
    Equal(5,first["goods"][0]["imports"],"previous report");
    // Reload the shipments from their saved columns.
    list.Save(w);
    w.Shipments=null;
    if(ShipmentList.Get(w).Count!=7)throw new Exception("Saved shipment fixture missing");
    Check(26);

    supply[other*width]=10;
    var satisfied=Read("trade-summary");
    Equal(15,satisfied["domesticGoods"][0]["demand"],"demand without shortfalls");
    if(satisfied["domestic"].Any(r=>(string)r["good"]==(string)tables["goods"][0]["id"]))
        throw new Exception("Satisfied state reported a shortage");

    // Missing columns are distinct from observed zero demand.
    w.State["markets"]["supply"]=null;
    var noSupply=Read("trade-summary");
    Equal(15,noSupply["domesticGoods"][0]["demand"],"demand without supply");
    demand[home*width]=demand[other*width]=0;
    Equal(0,Read("trade-summary")["domesticGoods"][0]["demand"],"zero domestic demand");
    w.State["markets"]["demand"]=null;
    var noDemand=Read("trade-summary");
    if(noDemand["domestic"].Any() || noDemand["domesticGoods"].Any(r=>r["demand"]?.Type!=JTokenType.Null))
        throw new Exception("Missing market demand should remain unknown");
}
