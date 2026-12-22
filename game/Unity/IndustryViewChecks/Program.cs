using System.IO;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
var world=new NativeWorld(new SaveEnvelope(File.ReadAllText(args[2])),NativeData.Load(args[0],args[1]));
var output=new JObject(); var industry=new IndustryViews(); industry.Record(world,0,null,new JArray());
foreach (string panel in args[3].Split(';'))
{
    var row=new JObject();
    industry.Read(world,0,panel,row);
    output[panel]=row;
}
if (output["ui/good|grain"] is JObject opening) CheckSelection(opening);
File.WriteAllText(args[4],output.ToString(Newtonsoft.Json.Formatting.None));
if(args.Contains("--opening-only")) return;
foreach (var stage in NativeWeek.Run(world,new JArray())) { }
industry.Record(world,0,null,new JArray());
var settled=new JObject();
industry.Read(world,0,"ui/good|grain",settled);
CheckSelection(settled);
File.WriteAllText(args[4]+".settled",settled.ToString(Newtonsoft.Json.Formatting.None));

void CheckSelection(JToken full)
{
    CheckState("ui/state",(string)full["capital"]);
    var other=(JObject)full["commodities"][0]["local"];
    foreach(var location in other.Properties())
        if(location.Name!=(string)full["capital"]) { CheckState("ui/state|"+location.Name,location.Name); break; }

    void CheckState(string route,string state)
    {
        var expected=new JObject();
        var compact=new JObject();
        industry.Read(world,0,route,expected);
        industry.Read(world,0,route,compact,selectedGoodOnly:true);
        expected["books"]=new JObject { [state]=expected["books"][state] };
        foreach(var item in expected["commodities"])
            item["local"]=new JObject { [state]=item["local"][state] };
        if(!JToken.DeepEquals(expected,compact)) throw new InvalidDataException(route+" state projection");
    }

    var goods=(JArray)full["commodities"];
    string panel="ui/good|"+(string)goods[1]["id"];
    Check(panel,1);
    Check(panel+"|"+(string)full["capital"],1);
    Check("ui/good",0);
    Check("ui/good|missing-good",0);
    var before=world.Capture().Snapshot();
    for(int i=0;i<goods.Count;i++)
        Report(world,goods,i,(string)goods[i]["id"],"",3,false);
    foreach(int tab in new[]{1,2,0,3})
    {
        Report(world,goods,0,"","",tab,false);
        Report(world,goods,1,(string)goods[1]["id"],(string)full["capital"],tab,tab==1);
    }
    Report(world,goods,0,"missing-good","stale",1,true);
    var tables=NativeData.Tables(world.Data);
    foreach(var good in tables.Rows("goods"))
        if(!goods.Any(x=>(string)x["id"]==(string)good["id"]))
            Report(world,goods,0,(string)good["id"],"",1,false);
    CheckQuotes(world.Fork(),(string)goods[0]["id"]);
    foreach(var bad in new[]{new GoodsRequest("missing-good","",1,true),new GoodsRequest((string)goods[1]["id"],"",4,false)})
    {
        var fallback=new JObject();
        industry.Read(world,0,panel,fallback,goodsRequest:bad);
        if(fallback["goodsFallback"]==null || fallback["goodsReport"]!=null ||
            !JToken.DeepEquals(fallback["commodities"][1],goods[1])) throw new InvalidDataException("Goods fallback");
    }
    if(!JToken.DeepEquals(before,world.Capture().Snapshot())) throw new InvalidDataException("Goods changed save");

    void Check(string route,int selected)
    {
        var view=new JObject();
        industry.Read(world,0,route,view,selectedGoodOnly:true);
        var rows=(JArray)view["commodities"];
        if (rows.Count!=goods.Count) throw new InvalidDataException(route+" picker count");
        for (int i=0;i<goods.Count;i++)
        {
            var expected=i==selected ? goods[i] : new JObject { ["id"]=goods[i]["id"],["name"]=goods[i]["name"] };
            if (!JToken.DeepEquals(expected,rows[i]))
                throw new InvalidDataException($"{route} commodity {i} ({goods[i]["id"]})");
        }
    }
}

void CheckQuotes(NativeWorld copy,string id)
{
    var tables=NativeData.Tables(copy.Data);
    int count=tables["goods"].Count, g=tables["goods"].IndexOf(id);
    var owners=copy.Column<int>(copy.State["states"]["nation"]);
    var market=copy.State["markets"];
    foreach(string key in new[]{"price","base","supply","demand"}) market[key]=new JArray();
    var prices=(JArray)market["price"];
    copy.State["flows"]["made"]=new JArray();
    void Compare()
    {
        var full=new JObject();
        industry.Read(copy,0,"ui/good|"+id,full);
        var rows=(JArray)full["commodities"];
        foreach(int tab in new[]{0,1,2}) Report(copy,rows,0,id,(string)full["capital"],tab,tab==1);
    }
    Compare();
    for(int i=0;i<owners.Length*count;i++) prices.Add(10.0);
    Compare();
    ((JArray)market["demand"]).Add(g==0?0.0:1.0);
    if(g==0) ((JArray)market["demand"]).Add(1.0);
    Compare();
    if(tables["nations"].Count>1 && owners.Length>1)
    {
        int capital=tables["states"].IndexOf((string)tables["nations"][0]["capital"]??"");
        int foreign=capital>=0?capital:owners.Length-1;
        for(int i=0;i<owners.Length;i++)
        {
            owners[i]=i==foreign?1:0;
            prices[i*count+g]=i==foreign?5.0:1.0;
        }
        market["demand"]=new JArray();
        prices[(foreign==0?1:0)*count+g]=10.0;
        Compare();
        System.Array.Fill(owners,1);
        var empty=new JObject();
        industry.Read(copy,0,"ui/good|"+id,empty,goodsRequest:new GoodsRequest(id,"",1,true));
        if(empty["commodities"].HasValues || empty["goodsReport"]!=null) throw new InvalidDataException("Unowned Goods");
    }
}

void Report(NativeWorld source,JArray goods,int selected,string id,string state,int tab,bool partners)
{
    string route="ui/good|"+id+(state==""?"":"|"+state);
    var view=new JObject();
    industry.Read(source,0,route,view,goodsRequest:new GoodsRequest(id,state,tab,partners));
    void Equal(string field,JToken actual,JToken expected)
    {
        if(!JToken.DeepEquals(actual,expected)) throw new InvalidDataException($"{route} tab {tab} {field}");
    }
    var full=goods[selected];
    Equal("identity",view["goodsReport"],new JObject { ["good"]=full["id"],["requested"]=id,
        ["state"]=state,["tab"]=tab,["partners"]=partners,["complete"]=true });
    var rows=(JArray)view["commodities"];
    Equal("count",rows.Count,goods.Count);
    for(int i=0;i<goods.Count;i++)
        if(i!=selected) Equal($"picker {i}",rows[i],new JObject { ["id"]=goods[i]["id"],["name"]=goods[i]["name"] });
    var row=rows[selected];
    foreach(string key in new[]{"id","name","maker"}) Equal(key,row[key],full[key]);
    Equal("hasOrders",row["hasOrders"],full["orders"]!=null);
    var outputs=full["uses"].Where(x=>(string)x["side"]=="outputs");
    var action=outputs.GroupBy(x=>(string)x["type"]).OrderByDescending(g=>g.Sum(x=>(int)x["sites"])).FirstOrDefault()?.First();
    Equal("actionType",(string)row["actionType"],(string)action?["type"]);
    Equal("actionSites",row["actionSites"],(int?)action?["sites"]??0);
    Equal("producers",row["producers"],new JArray(outputs.Where(x=>!x["needs"].HasValues).Select(x=>(string)x["type"]).Distinct()));
    foreach(string key in new[]{"history","orders","tariffs","net","duty"})
        Equal(key,row[key],tab==1?full[key]:null);
    foreach(string key in new[]{"sold","bought"}) Equal(key,row[key],tab==3 || (tab==1 && full["orders"]==null)?full[key]:null);
    foreach(string key in new[]{"uses","needs"}) Equal(key,row[key],tab==3?full[key]:null);
    Equal("overseas",row["overseas"],tab==0?full["overseas"]:null);
    if(tab is 1 or 2)
        foreach(string key in new[]{"price","base","supply","demand","stock"}) Equal(key,row[key],full[key]);
    var local=(JObject)full["local"];
    var single=new JObject();
    if(local[state]!=null)
    {
        single[state]=local[state];
        ((JObject)single[state]).Remove("queued");
    }
    Equal("local",row["local"],tab==1?single:tab==2?local:null);
    if(tab==1)
    {
        Equal("host",row["host"],local.Properties().Any(p=>(bool)p.Value["host"]));
        var quotes=local.Properties().Where(p=>(double)p.Value["price"]>0).OrderBy(p=>(double)p.Value["price"]);
        if(single.Count>0 && quotes.Any())
        {
            Equal("low",row["low"],quotes.First().Name);
            Equal("high",row["high"],quotes.Last().Name);
            Equal("lowPrice",row["lowPrice"],quotes.First().Value["price"]);
            Equal("highPrice",row["highPrice"],quotes.Last().Value["price"]);
        }
        else if(row["low"]!=null || row["high"]!=null) throw new InvalidDataException(route+" unexpected range");
    }
    JObject summary=null;
    if(tab is 0 or 1)
    {
        summary=(JObject)full["world"].DeepClone();
        if(tab==1) foreach(string key in new[]{"cheap","dear","median","spread","supply","demand"}) summary.Remove(key);
        if(!partners) { summary.Remove("buy"); summary.Remove("sell"); }
    }
    Equal("world",row["world"],summary);
}
