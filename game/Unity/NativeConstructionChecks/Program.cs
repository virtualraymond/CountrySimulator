using System;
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
Console.WriteLine("13 construction checks passed");
