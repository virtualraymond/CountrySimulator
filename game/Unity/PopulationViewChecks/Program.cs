using System.IO;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
var w=new NativeWorld(new SaveEnvelope(File.ReadAllText(args[2])),NativeData.Load(args[0],args[1]));
int n=int.Parse(args[3]);
var reader=new PopulationViews();
var result=new JObject();
var opening=w.Capture().Serialize();
reader.Record(w,n,null,new JArray());
reader.ReadCore(w,n,null,result);
reader.ReadCore(w,n,"population",result);
reader.ReadCore(w,n,"workforce",result);
var compact=new JObject();
reader.Read(w,n,"population",compact,omitHouseholds:true);
var expectedPopulation=new JObject { ["report"]=result["report"],["unemployment"]=result["unemployment"] };
if(!JToken.DeepEquals(compact,expectedPopulation) ||
    compact["report"]["rows"].SelectMany(r=>r["profs"]).Any(p=>p.Annotation<PopulationViews.CensusPurchases>()!=null))
    throw new InvalidDataException("Population summary differs from core or includes Census cells");
var censusOpening=new JObject();
reader.Read(w,n,"population",censusOpening);
if(!JToken.DeepEquals(censusOpening["households"],result["households"]) || censusOpening["households"]==null)
    throw new InvalidDataException("Opening Census lost households after Population");
var refreshed=new JObject();
reader.Read(w,n,"population",refreshed,omitHouseholds:true);
if(!JToken.DeepEquals(refreshed,expectedPopulation))
    throw new InvalidDataException("Refreshing Population after Census changed the report");
if(opening!=w.Capture().Serialize()) throw new InvalidDataException("Inspection mutated the opening");
if(args.Contains("--opening-only"))
{
    File.WriteAllText(args[4],result.ToString(Newtonsoft.Json.Formatting.None));
    return;
}
int groups=w.Column(w.State["households"]["heads"]).Length;
int cells=groups*(int)w.State["dims"]["nGoods"];
var hh=new JObject();
foreach(var key in new[]{"got","qG","stapleNeed","stapleGot","stapleQ","eatG"})
{
    int count=key=="got"||key=="qG"?cells:groups;
    hh[key]=w.AddColumn(Enumerable.Range(0,count).Select(i=>key=="got" ? i%5*.125 : i%7*.25).ToArray());
}
w.State["week"]=4;
w.Column<double>(w.State["labour"]["wage"])[0]*=1.5;
reader.Record(w,n,new JObject{["hh"]=hh},new JArray());
var later=new JObject();
reader.ReadCore(w,n,"workforce",later);
result["later"]=later["workforce"];
result["purchases"]=JObject.FromObject(reader.Purchases);

// Keep the historical output unchanged. Exercise both forms of the native clout scratch separately.
if(result["report"]["byStrength"]!=null||result["report"]["strengthRows"]!=null)
    throw new InvalidDataException("Opening report invented political strength");
int nations=(int)w.State["dims"]["nNations"],jobs=result["report"]["profList"].Count();
foreach(bool live in new[]{false,true})
{
    var check=new PopulationViews();
    var weights=new double[nations*jobs*8];
    var expected=new double[jobs];
    for(int p=0;p<jobs;p++)for(int g=0;g<8;g++)
    {
        double value=p==0?0:p*10+g;
        weights[(n*jobs+p)*8+g]=value;
        expected[p]+=value;
    }
    if(nations>1)weights[((n+1)%nations)*jobs*8]=99999;
    JObject Sample(int week,int nation,double[] input=null)
    {
        w.State["week"]=week;
        var scratch=new JObject{["hh"]=new JObject()};
        if(input!=null)scratch["politicsWPG"]=live?w.AddColumn(input):new JArray(input);
        var before=w.Capture().Serialize();
        check.Record(w,nation,scratch,new JArray());
        var output=new JObject();
        check.ReadCore(w,nation,"population",output,true);
        if(w.Capture().Serialize()!=before)throw new InvalidDataException("Strength reporting changed world state");
        return (JObject)output["report"];
    }
    var first=Sample(5,n,weights);
    var full=(JArray)first["strengthRows"];
    if(full.Count!=jobs-1||full.Any(r=>(int)r["p"]==0||(double)r["value"]!=expected[(int)r["p"]]||
        (string)r["id"]!=(string)first["profList"][(int)r["p"]]["id"]||r["label"]==null)||
        first["byStrength"].Sum(r=>(double)r["value"])!=expected.Sum())
        throw new InvalidDataException("Incorrect political strength grouping");
    System.Array.Clear(weights,0,weights.Length);
    if(!JToken.DeepEquals(full,Sample(6,n)["strengthRows"]))throw new InvalidDataException("Lost published strength");
    var zero=Sample(7,n,weights);
    if(zero["strengthRows"].Any()||zero["byStrength"].Any())throw new InvalidDataException("Expected measured zero");
    if(Sample(3,n)["strengthRows"]!=null)throw new InvalidDataException("Rewind retained strength");
    if(nations>1)
    {
        Sample(5,n,weights);
        if(Sample(6,(n+1)%nations)["strengthRows"]!=null)throw new InvalidDataException("Nation retained previous strength");
    }
    Sample(7,n,weights);
    check.Record(w,n,null,new JArray());
    var reopened=new JObject();
    check.ReadCore(w,n,"population",reopened,true);
    if(reopened["report"]["strengthRows"]!=null)throw new InvalidDataException("Opening retained strength");
}
// Census-only cells must come from the matching state, never from the national chart.
if(result["report"]["rows"].SelectMany(r=>r["profs"]).Any(p=>p["radicals"]!=null||p["strength"]!=null))
    throw new InvalidDataException("Census details leaked into the historical core report");
foreach(bool live in new[]{false,true})
{
    var census=new PopulationViews();
    var source=new double[groups*8];
    var expected=new double[groups];
    for(int k=0;k<groups;k++)for(int g=0;g<8;g++)
    {
        double weight=k%jobs==0?0:k+g;
        source[k*8+g]=weight;expected[k]+=weight;
    }
    void Inspect(int week,int nation,double[] input,bool available,bool openingRead=false)
    {
        w.State["week"]=week;
        var scratch=openingRead?null:new JObject{["hh"]=new JObject()};
        if(input!=null)scratch["politicsWSPG"]=live?w.AddColumn(input):new JArray(input);
        var before=w.Capture().Serialize();
        census.Record(w,nation,scratch,new JArray());
        var output=new JObject();
        census.Read(w,nation,"population",output);
        if(output["report"]["food"]!=null || output["report"]["rows"].Any(row=>row["famine"]!=null))
            throw new InvalidDataException("Retired emergency report is still published");
        if(before!=w.Capture().Serialize())throw new InvalidDataException("Census changed world state");
        foreach(var row in output["report"]["rows"])
        {
            int s=(int)row["s"];
            double living=0;
            foreach(var job in row["profs"])
            {
                int k=s*jobs+(int)job["p"];
                double h=(double)job["heads"];
                if((double?)job["strength"]!=(available?(double?)expected[k]:null))
                    throw new InvalidDataException("Wrong Census strength or missing value");
                if(w.State["politics"]?["rad"] is JObject&&w.State["politics"]?["loy"] is JObject&&
                    ((double?)job["radicals"]!=h*CampaignFields.PVal(w,"rad",k)||
                     (double?)job["loyalists"]!=h*CampaignFields.PVal(w,"loy",k)))
                    throw new InvalidDataException("Wrong Census allegiance");
                living+=h*(double)job["living"];
            }
            if((double)row["people"]>0&&System.Math.Abs(living/(double)row["people"]-(double)row["living"])>1e-9)
                throw new InvalidDataException("Census living standard disagrees with state report");
        }
    }
    Inspect(8,n,source,true);
    System.Array.Clear(source,0,source.Length);
    Inspect(9,n,null,true);
    Inspect(5,n,null,false);
    System.Array.Clear(expected,0,expected.Length);
    Inspect(10,n,source,true);
    if(nations>1)Inspect(11,(n+1)%nations,null,false);
    Inspect(12,n,source,true);
    Inspect(12,n,null,false,true);
    Inspect(13,n,new double[1],false);
}
// Census uses actual weekly household payments, independent of national estimated purchases.
{
    var fixture=new NativeWorld(new SaveEnvelope(File.ReadAllText(args[2])),w.Data);
    var owners=fixture.Column<int>(fixture.State["states"]["nation"]);
    if(owners.Length>1)owners[0]=owners[1]=n;
    var census=new PopulationViews();
    var tables=NativeData.Tables(fixture.Data);
    int width=tables["goods"].Count;
    int good=Enumerable.Range(0,width).First(g=>!MarketOrder.ServiceSlot(tables,g));
    var costs=new double[cells];
    var households=(JObject)fixture.State["households"];
    households["buyG"]=fixture.AddColumn(costs);
    var quotes=new double[owners.Length*width];
    var bases=new double[quotes.Length];
    fixture.State["markets"]["price"]=fixture.AddColumn(quotes);
    fixture.State["markets"]["base"]=fixture.AddColumn(bases);
    JToken[] Rows()
    {
        var before=fixture.Capture().Serialize();
        var view=new JObject();
        census.Read(fixture,n,"population",view,false);
        census.Read(fixture,n,"workforce",view);
        if(before!=fixture.Capture().Serialize())throw new InvalidDataException("Census purchases mutated the world");
        var states=view["report"]["rows"].ToDictionary(row=>(int)row["s"]);
        int checkedCells=0;
        foreach(var row in view["workforce"]["rows"])foreach(var state in row["byState"])
        {
            int s=(int)state["s"],p=(int)row["p"];
            var expected=states[s]["profs"].Single(job=>(int)job["p"]==p).Annotation<PopulationViews.CensusPurchases>();
            var observed=state.Annotation<PopulationViews.CensusPurchases>();
            if(observed?.Total!=expected?.Total||observed?.Count!=expected?.Count||observed?.Week!=expected?.Week)
                throw new InvalidDataException("Workforce and Census disagree on state purchases");
            checkedCells++;
            if(observed==null)continue;
            for(int i=0;i<observed.Count;i++)
            {
                var item=observed[i];
                var quote=state.Annotation<PopulationViews.WorkforcePrices>().For(item);
                int k=s*width+tables["goods"].IndexOf(item.Good);
                if(item.Good!=expected[i].Good||item.Value!=expected[i].Value||
                    quote.Price!=(quotes[k]>0?(double?)quotes[k]:null)||quote.BasePrice!=(bases[k]>0?(double?)bases[k]:null))
                    throw new InvalidDataException("Wrong local Workforce price or spending");
            }
        }
        if(checkedCells!=states.Count*jobs)throw new InvalidDataException("Incomplete Workforce purchase coverage");
        return states.Values.ToArray();
    }
    var initial=Rows();
    var same=initial.SelectMany(r=>r["profs"].Select(j=>(s:(int)r["s"],p:(int)j["p"])))
        .GroupBy(x=>x.p).OrderByDescending(g=>g.Count()).First().Take(2).ToArray();
    for(int i=0;i<same.Length;i++)
    {
        costs[(same[i].s*jobs+same[i].p)*width+good]=i+1.25;
        quotes[same[i].s*width+good]=2+i;
        bases[same[i].s*width+good]=2.5;
    }
    PopulationViews.CensusPurchases snapshot=null;
    double sum=0;
    foreach(var row in Rows())foreach(var job in row["profs"])
    {
        var purchases=job.Annotation<PopulationViews.CensusPurchases>();
        double expected=costs[((int)row["s"]*jobs+(int)job["p"])*width+good];
        if(purchases==null||purchases.Week!=(int)fixture.State["week"]||purchases.Total!=expected||
           purchases.Count!=(expected==0?0:1)||expected>0&&(purchases[0].Value!=expected||purchases[0].Good!=(string)tables["goods"][good]["id"]))
            throw new InvalidDataException("Incorrect state and profession goods spending");
        sum+=purchases.Total;
        if(expected>0)snapshot=purchases;
    }
    if(sum!=costs.Sum()||snapshot==null)throw new InvalidDataException("Census goods payments do not reconcile");
    System.Array.Clear(bases,0,bases.Length);
    Rows(); // A missing local base must not erase paid amounts or imply a price difference.
    System.Array.Clear(costs,0,costs.Length);
    if(snapshot[0].Value==0||Rows().SelectMany(r=>r["profs"]).Any(j=>j.Annotation<PopulationViews.CensusPurchases>()?.Count!=0))
        throw new InvalidDataException("Census retained old purchases or exposed live storage");
    households.Remove("buyG");
    if(Rows().SelectMany(r=>r["profs"]).Any(j=>j.Annotation<PopulationViews.CensusPurchases>()!=null))
        throw new InvalidDataException("Census invented goods payments for an unavailable week");
}
File.WriteAllText(args[4],result.ToString(Newtonsoft.Json.Formatting.None));
