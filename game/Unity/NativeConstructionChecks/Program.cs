using System;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

var data = new JObject();
void Table(string key,string json){
    var rows=JArray.Parse(json);
    var index=new JObject();
    for(int i=0;i<rows.Count;i++)index[(string)rows[i]["id"]]=i;
    data[key]=new JObject{["table"]=key,["schemaVersion"]=1,["rows"]=rows,["index"]=index};
}
Table("nations","[{id:'ONE'},{id:'TWO'}]");
Table("states","[{id:'home',slots:{arable:4},crops:['cotton']},{id:'away'}]");
Table("buildings","[{id:'farm',build:{crewWeeks:30}},{id:'cottonp',build:{crewWeeks:30}},{id:'sugarp',build:{crewWeeks:30}}]");
var text=data.ToString();
var tables=new GameTables(text,GameTables.HashText(text));
data.AddAnnotation(tables);
var save=new SaveEnvelope(JObject.Parse(@"{
  format:'lon-save',saveVersion:1,nation:'ONE',gameVersion:'test',tablesHash:null,
  seed:'native',rng:{seed:'native',streams:{}},inbox:[],
  week:8,state:{week:8,dayOfWeek:0,institutionDays:0,alerts:[],startYear:1836,
    dims:{nGoods:0,nStates:2,nNations:2},states:{},nations:{},
    buildings:[{type:'farm',state:0,capacity:1}],fiscal:{queue:[]},
    sites:[{state:0,type:'farm',size:1,owner:0,ownerType:3,purpose:'private'},
           {state:0,type:'farm',size:1,owner:0,ownerType:4,purpose:'state',cash:13.25,age:3}]},
  ids:{goods:[],states:['home','away'],nations:['ONE','TWO']}
}").ToString());
var w=new NativeWorld(save,data);
w.State["states"]["nation"]=w.AddColumn(new int[]{0,1});
w.State["nations"]["treasury"]=w.AddColumn(new double[]{2,3});
var reasons=new JArray();
var queue=(JArray)w.State["fiscal"]["queue"];
var alerts=(JArray)w.State["alerts"];
void Order(string kind,string args){
    NativeOrders.Construction(w,new JObject{["kind"]=kind,["nation"]="ONE",["args"]=JObject.Parse(args)},reasons,new JObject(),tables);
}
void Check(bool ok,string test){if(!ok)throw new Exception(test);}
Check(NativeConstruction.LimitRoom(w,0,"cottonp")==1,"shared land");
Check(NativeConstruction.LimitRoom(w,0,"sugarp")==0,"crop eligibility");
var before=w.Capture().Serialize();
Check(NativeConstruction.Check(w,0,JObject.Parse("{state:0,type:'cottonp'}"))==null && before==w.Capture().Serialize(),"read-only check on legacy fiscal state");
Order("state_build","{state:'home',type:'cottonp'}");
queue.Add(JObject.Parse("{nation:1,type:'farm',state:1,size:1}"));
Order("state_build","{state:0,type:'farm'}");
Check(queue.Count==3&&alerts.Count==0,"private land can wait");
Order("state_build","{state:0,type:'farm'}");
Check((string)alerts[0]["code"]=="no_room","queued commitments");
Order("state_build_move","{index:1,dir:'up'}");
Check((string)queue[0]["type"]=="farm"&&(int)queue[1]["nation"]==1&&(string)queue[2]["type"]=="cottonp","interleaved move");
Order("state_build_cancel","{index:1,state:0,type:'cottonp'}");
Check(queue.Count==2&&(int)queue[1]["nation"]==1,"interleaved cancel");
Order("state_site_cancel","{site:1,state:0,type:'farm',started:4}");
Check((string)alerts[1]["code"]=="stale","reject stale");
Order("state_site_cancel","{site:1,state:0,type:'farm',started:5,all:true}");
Check(w.Column<double>(w.State["nations"]["treasury"])[0]==15.25&&(double)w.State["sites"][1]["cash"]==0,"refund");
Check(w.State["sites"][0]["done"]==null&&(bool)w.State["sites"][1]["cancelled"],"owner filter");
Check((double)reasons.Last["refund"]==13.25&&(int)reasons.Last["week"]==8,"receipt");
Check(NativeConstruction.Check(w,0,JObject.Parse("{state:0,type:'sugarp'}"))=="no_room","check crops");
Check(NativeConstruction.Check(w,0,JObject.Parse("{state:0,type:'farm'}"))==null&&queue.Count==2,"check has no order effect");

// Stage-local membership must follow appended sites and detached orders.
var sites=(JArray)w.State["sites"];
sites.Add(JObject.Parse("{state:1,owner:0,type:'railway',leg:9,size:0.1}"));
sites.Add(JObject.Parse("{state:1,owner:1,type:'railway',leg:9,size:12,done:true}"));
sites.Add(JObject.Parse("{state:0,owner:1,type:'railway',leg:9,size:5,abandoned:true}"));
sites.Add(JObject.Parse("{state:1,owner:0,type:'farm',retool:{b:33}}"));
var rows=new NativeInvestment.SiteRows(w);
rows.Update(w);
Check(rows.Rows(1).SequenceEqual(sites.Where(a=>(int)a["state"]==1)),"host order");
Check(rows.Local(0,true).SequenceEqual(sites.Where(a=>(int)a["owner"]==0)),"owner order");
Check(rows.Busy.SetEquals(new[]{33}),"live retools");
Check(rows.Queue(1).Single()==queue[1],"queued before validation");
queue.RemoveAt(1);
Check(!rows.Queue(1).Any(),"removed before next validation");
double projection=.1/3*7;
Check(rows.Rail.Project(9,3,7)==projection && rows.Rail.Project(8,3,7)==0,"rail filtering");
sites.Add(JObject.Parse("{state:0,owner:1,type:'railway',leg:9,size:0.2}"));
rows.Update(w);
projection+=.2/3*7;
Check(rows.Rail.Project(9,3,7)==projection && rows.Rail.Project(9,3,7)==projection,"rail append and second endpoint");
Check(rows.Rail.Project(9,3.5,2)==.1/3.5*2+.2/3.5*2,"rail conversion invalidation");

var keys=new NativeInvestment.Dependencies();
int[] goods={0,31,32,63,64,95,96,127,128,151};
foreach(int g in goods){keys.Add(g);keys.Add(g);}
Check(keys.Ids().OrderBy(x=>x).SequenceEqual(goods),"combined dependencies include overflow exactly once");

var stock=new Sites.Material[4];
stock[0].Want=stock[3].Want=99;
stock[1]=new Sites.Material {Id="iron",Required=4,Price=5};
stock[2]=new Sites.Material {Id="wood",Required=6,Price=3};
var result=Sites.Progress(new Sites.Input {Materials=new ArraySegment<Sites.Material>(stock,1,2),
    Total=10,Rate=5,Fill=1,Size=1,All=1,Weeks=2},1);
Check(result.Bill==38*1.05 && stock[0].Want==99 && stock[3].Want==99,"material slice bounds");
Check(stock[1].Want==2 && stock[2].Want==3,"material wants");

var project=new PrivateQuotes.Project {Cost=100,Scale=100,Time=1,Exp=20,Employment=1};
var empty=PrivateQuotes.Calculate(project,0,1);
Check(empty.Missing && empty.Why=="owners_cash" && empty.Equity==0,"no pool cash");
var fractional=PrivateQuotes.Calculate(project,75,1);
Check(fractional.Size==.75 && fractional.Cost==75 && fractional.Equity==75 && !fractional.Missing &&
    fractional.Why==null && fractional.Hurdle==0,"fractional rail fits pool");
Check(PrivateQuotes.Calculate(project,49,1).Why=="owners_cash","below half-level minimum");
project.Whole=true;
Check(PrivateQuotes.Calculate(project,99,1).Why=="owners_cash","whole level cannot borrow");
var abroad=PrivateQuotes.Calculate(project,50,2);
Check(abroad.Size==1 && abroad.Available==100 && abroad.Equity==100 && abroad.Why==null,"host-currency pool");
Check(PrivateQuotes.Calculate(project,49,2).Why=="owners_cash","foreign site cannot borrow");
var priorSiteCount=sites.Count;
bool refused=false;
try
{
    NativeConstruction.StartSite(w,reasons,new JObject(),
        JObject.Parse("{type:'farm',state:0,owner:0,ownerType:3,size:1,cost:100,equity:0,loan:100,bank:0}"));
}
catch(InvalidOperationException){refused=true;}
Check(refused && sites.Count==priorSiteCount,"reject private debt before opening a site");

sites.Clear();
for(int i=0;i<13;i++)sites.Add(new JObject {["id"]=i,["ownerType"]=i==4?3:4,["owner"]=0,["state"]=0,
    ["purpose"]=i==4?"private":"state",["age"]=3,["type"]="farm",["workDone"]=i,["cash"]=9,["priority"]=i==0});
void MoveSite(int id,string direction,int started=5) =>
    Order("state_build_move",$"{{site:{id},state:'home',type:'farm',started:{started},dir:'{direction}'}}");
int[] ProjectOrder()=>sites.Where(x=>(int)x["ownerType"]==4).OrderByDescending(x=>(double?)x["front"]??0)
    .ThenByDescending(x=>(bool)x["priority"]).Select(x=>(int)x["id"]).ToArray();
var original=ProjectOrder();
MoveSite(10,"down");
Check(ProjectOrder().SequenceEqual(new[]{0,1,2,3,5,6,7,8,9,11,10,12}),"step across page boundary");
MoveSite(10,"up");
Check(ProjectOrder().SequenceEqual(original),"return across page boundary");
MoveSite(12,"top");
Check(ProjectOrder().SequenceEqual(new[]{12}.Concat(original.Take(11))),"first ahead of priority project");
MoveSite(12,"bottom");
Check(ProjectOrder().SequenceEqual(original),"last across pages");
MoveSite(4,"top");
MoveSite(10,"top",4);
Check(ProjectOrder().SequenceEqual(original) && sites[4]["front"]==null && (string)alerts.Last["code"]=="stale",
    "private and stale moves denied");
Check(sites.Select((x,i)=>(int)x["id"]==i && (int)x["workDone"]==i && (int)x["cash"]==9).All(x=>x),
    "move retains identity, work and funding");
sites.Clear();
for(int i=0;i<6;i++)sites.Add(new JObject {["id"]=i,["done"]=i%2==0,["cash"]=i==4?1:0});
var kept=sites[3];
w.State["credit"]=JObject.Parse("{loans:[{bType:6,bId:2},{bType:6,bId:5}]}");
var scratch=new JObject {["invLoans"]=new JArray()};
NativeInvestment.CompactSites(w,scratch);
Check(sites.Count==5 && sites[2]==kept && (int)kept["id"]==2,"stable retained site identity");
Check((int)w.State["credit"]["loans"][0]["bId"]==1 && (int)w.State["credit"]["loans"][1]["bId"]==4 &&
    scratch["invLoans"]==null,"debt remap");
Console.WriteLine("Construction orders, site membership, rail, materials, lending and compaction passed");
