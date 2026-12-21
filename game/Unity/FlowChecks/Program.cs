using System;
using System.Globalization;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

if(FlowPlanning.CashScale(100,2*80)!=.625)throw new Exception("Shared cash");
var grain=new Ledger.Simulation.Markets.PriceCurve(13);
var request=new DeliveryMargin {
    Source=new DeliveryMargin.Market { Stock=640,Use=40,Sales=40,Basis=20,Expected=20,Curve=grain },
    Destination=new DeliveryMargin.Market { Stock=54,Inbound=10,Use=103,Sales=30,Basis=20,Expected=35,Curve=grain },
    Cost=new RouteCosts.Breakdown { SrcPrice=20,Landed=26,Before=5,Fx=1,ToTrader=1,Conversion=1 },
    SourceShare=1,DestinationShare=1,Cash=double.MaxValue
};
double threshold=request.Solve();
if(Math.Abs(threshold-159.182691)>1e-5 || !request.Accept(159) || request.Accept(160))
    throw new Exception("Competitive stock threshold");
var rivals=new[] { new FlowPlanning.Route { Current=true,Dst=1 },new FlowPlanning.Route { Current=true,Dst=1 } };
FlowPlanning.Compete(new[]{request,request},new FlowPlanning.Cell[2],rivals,new[]{1,0},2);
if(Math.Abs(rivals[0].Target*2-threshold)>1e-7 || rivals[0].Target!=rivals[1].Target)
    throw new Exception("Shared forecast");
request.Cash=4000;
double funded=Math.Floor(request.Solve());
if(funded!=155 || Math.Min(Math.Min(funded,70),20)!=20 || 103-(54+10+20)!=19)
    throw new Exception("Capital and complementary capacity");
int monopoly=0;
double best=0;
for(int q=1;q<=funded;q++)
{
    double value=q*(request.Value(q)-request.Ask(q)-5);
    if(value>best) { monopoly=q; best=value; }
}
if(monopoly!=86) throw new Exception("Single trader optimum");
double oscillation=9;
for(int week=0;week<104;week++)
{
    oscillation+=2*(10-oscillation);
    if(oscillation!=(week%2==0?11:9)) throw new Exception("Feedback cycle");
}
request.Cash=0;
if(request.Solve()!=0) throw new Exception("Exhausted funding");
request.Cash=4000;
request.Destination.Sales=0;
if(Math.Abs(request.Solve()-39)>1e-7) throw new Exception("New buyers without history");
request.Destination.Use=0;
if(request.Solve()!=0) throw new Exception("No buyers");
request.Destination.Use=103;
request.Destination.Inbound=49;
if(request.Solve()!=0) throw new Exception("Covered new demand");

var catalog=JArray.Parse(File.ReadAllText(Path.Combine(args[0],"catalog.json")));
var tables=new GameTables(File.ReadAllText(Path.Combine(args[0],"aurelith.json")),(string)catalog[0]["hash"]);
string line;
while ((line=Console.ReadLine())!=null)
{
    var packet=GameTables.ReadJson(line);
    var result=FlowPlanning.Plan(packet,tables);
    var checks=new JArray();
    foreach (var v in packet["checks"])
        checks.Add(new JArray(FlowPlanning.TargetFlow((double)v[0],(double)v[1],(double)v[2],(double)v[3]),
            FlowPlanning.StepFlow((double)v[0],(double)v[1],(bool)v[4],(bool)v[5],(bool)v[6]),
            FlowPlanning.CashScale((double)v[0],(double)v[1])));
    result["checks"]=checks;
    using var text=new StringWriter(CultureInfo.InvariantCulture);
    using var writer=new SaveWriter(text);
    result.WriteTo(writer);
    Console.WriteLine(text.ToString());
}
