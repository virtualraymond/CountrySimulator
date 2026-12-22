using System;
using System.IO;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
#if !SLOTS_ONLY
using Ledger.Player;
#endif

#if !SLOTS_ONLY
if(args.Length==3 && args[2]=="repayment"){PanelChecks.Repayment(args[0],args[1]); return;}
if(args.Length==3 && args[2]=="panels"){PanelChecks.Run(args[0],args[1]); return;}
if(args.Length>=3 && args[2]=="early"){EarlyReportChecks.Run(args); return;}
#if QUEUE_CHECK
if(args.Length>=3 && args[2]=="queue"){NavigationDesk.Run(args[0],args[1],args.Contains("--measure")); return;}
#endif
#endif

string root=args[0],content=args[1],map=args[2];
string FileAt(string name)=>Path.Combine(root,name+".json");
SaveEnvelope ReadEnvelope(string name)=>new SaveEnvelope(File.ReadAllText(FileAt(name)));
void Output(string name,SaveEnvelope save)=>File.WriteAllText(FileAt("actual-"+name),save.Serialize());
void Require(bool ok,string message){if(!ok)throw new InvalidDataException(message);}
var schedule=JObject.Parse(File.ReadAllText(FileAt("commands")));
long instant=100;
var slots=new SaveSlots(Path.Combine(root,"slots"),()=>++instant);
SaveEnvelope Manual(int day,SaveEnvelope save){
    var meta=slots.SaveManual(20,save,map);
    Require(meta.Slot=="manual-20" && meta.Map==map && meta.Week==12 && !meta.Automatic,"manual metadata");
    var loaded=slots.Load(meta.Slot,null);
    var imported=slots.Import(slots.Export(meta.Slot),null);
    Require(loaded.Serialize()==imported.Serialize(),"manual compressed export/import");
    Output("day-"+day,loaded);
    return imported;
}
void CheckRing(int week){
    var autos=slots.List().Where(s=>s.Automatic).ToArray();
    Require(autos.Length==(week<13?0:1),"unexpected autosave count at "+week);
    if(autos.Length>0)Require(autos[0].Slot=="auto-1"&&autos[0].Map==map&&autos[0].Week==13,"autosave metadata");
}
#if SLOTS_ONLY
Require(args[3]=="slots","Incorrect binary");
var data=NativeData.Load(content,map);
var world=new NativeWorld(ReadEnvelope("before-interim"),data);
double sequence=CommandInbox.NextSequence(world.Inbox);
void Enqueue(int day)=>world.Inbox.Add(CommandInbox.Label((JObject)schedule[day.ToString()],sequence++,true));
Enqueue(0);
world.OpeningCount=world.Inbox.Count;
for(int day=1;day<=6;day++){
    Transactions.AdvanceInterim(world);
    if(day==2||day==6)Enqueue(day);
    var loaded=Manual(day,world.Capture());
    world=new NativeWorld(loaded,data);
    sequence=CommandInbox.NextSequence(world.Inbox);
}
for(int week=1;week<=14;week++){
    if(SaveSlots.AutosaveDue(week))slots.Autosave(ReadEnvelope("expected-week-"+week),map);
    CheckRing(week);
}
Output("week-13",slots.Load("auto-1",null));
if(map=="aurelith"){
    var manual=slots.Export("manual-20");
    for(int i=2;i<=6;i++){
        var m=slots.Autosave(ReadEnvelope("expected-week-13"),map);
        Require(m.Slot=="auto-"+((i-1)%5+1),"oldest autosave replacement");
    }
    Require(slots.List().Count(x=>x.Automatic)==5,"five-slot ring");
    Require(manual.SequenceEqual(slots.Export("manual-20")),"ring affected manual slot");
}
#else
#if SHUTDOWN_CHECK
Require(args[3]=="shutdown","Incorrect binary");
#else
Require(args[3]=="session","Incorrect binary");
#endif
var catalog=JArray.Parse(File.ReadAllText(Path.Combine(content,"catalog.json")));
var setup=new CampaignSetup(content,catalog.OfType<JObject>().Single(e=>(string)e["id"]==map));

#if SHUTDOWN_CHECK
ShutdownDesk.Run(root,content,setup,slots,ReadEnvelope("expected-day-6"),Output);
#else
CampaignSession Open(SaveEnvelope save){
    var opened=new CampaignSession(content,root,slots,setup,save,false);
    Require(!opened.AutosaveEnabled,"autosave must start off even after reload");
    return opened;
}
var priorDate = new GameDate(-1, 1840);
Require(priorDate.Year==1839 && priorDate.WeekOfYear==51 && priorDate.MonthEnd,"preparation calendar");
var opening = SaveEnvelope.NewGame(content,setup,ReadEnvelope("start").Nation,"1","standard",false);
int initialWeeks=(int)opening.State["nations"]["ringWeeks"];
using(var fresh=new CampaignSession(content,root,slots,setup,opening,true,consumeOpeningRows:true)){
    var prepared=fresh.Snapshot();
    var budget=fresh.Inspect("budget");
    var market=fresh.Inspect("markets");
    Require((int)budget["books"]["week"]==0 &&
        !fresh.View["alerts"].Any(x=>(int?)x["week"]<0),"visible preparation date");
    Require(budget["fiscal"]["spendWeek"].Values<double>().Any(v=>v>0) &&
        market["markets"]["supply"].Values<double>().Any(v=>v>0),"empty opening weekly figures");
    Require((int?)prepared.State["politics"]?["historyStart"]==0,"preparation leaked into mood history");
    Require(fresh.Inspect("laws")["laws"]!=null,"opening laws panel unavailable");
    Require(fresh.Clock.Next.Index==0 && fresh.DisplayDay.Index==0,"hidden preparation date");
    Require((int)prepared.State["nations"]["ringWeeks"]==initialWeeks+1,"exactly one opening settlement");
    Require((int)prepared.State["setup"]["player"]==setup.Tables["nations"].IndexOf(opening.Nation),
        "player setup before opening");
    Require(!prepared.Inbox.Any(x=>(string)x["kind"]=="progress_setup"),"setup still pending");
    using var resumed=Open(new SaveEnvelope(prepared.Serialize()));
    var restored=resumed.Snapshot();
    Require(resumed.Clock.Next.Index==0 && JToken.DeepEquals(prepared.State["flows"],restored.State["flows"])
        && (int)restored.State["nations"]["ringWeeks"]==initialWeeks+1,"reload repeated preparation");
    resumed.Clock.FinishCurrentWeek();
    Require(resumed.Clock.Next.Index==7 && (int)resumed.Snapshot().State["nations"]["ringWeeks"]==initialWeeks+2,
        "first playable settlement");
}
var session=Open(ReadEnvelope("start"));
void Issue(int day){
    var cmd=(JObject)schedule[day.ToString()];
    var before=cmd.ToString();
    int version=session.OrderVersion;
    session.Issue(cmd);
    Require(session.OrderVersion==version+1,"order did not invalidate the displayed report");
    Require((string)session.PendingOrders.Last()["kind"]==(string)cmd["kind"],"order not visible before acceptance");
    Require(before==cmd.ToString(),"mutated caller command");
}
void Cursor(int week,int day){
    Require(session.Clock.Next.Index==week*7+day,"cursor at "+week+"/"+day);
    Require(session.Warning==null,session.Warning);
    CheckRing(week);
}
try{
    while(session.Clock.Next.Week<12){
        int next=session.Clock.Next.Week+1;
        var prior=session.View;
        var step=session.StartStep(false,14,()=>false);
        await step;
        Require(session.View==prior && session.DisplayDay.Week==next-1,"worker published before UI acceptance");
        session.AcceptStep();
        Require(session.View!=prior && session.DisplayDay.Week==next,"missing weekly publication");
        Cursor(next,0);
        Output("week-"+next,session.Snapshot());
    }
    Issue(0);
    for(int day=1;day<=6;day++){
        int calls=0;
        var step=session.StartStep(false,7,()=>++calls>1);
        if(day==2||day==6)Issue(day);
        await step;
        Require(session.DisplayDay.DayOfWeek==day-1,"partial day leaked into UI");
        session.AcceptStep();
        Cursor(12,day);
        session.PlayDays(7, () => true);
        Cursor(12,day);
        var manual=Manual(day,session.Snapshot());
        if(day==3||day==6){
            session.Dispose();
            if(day==6){
                using(var off=Open(slots.Load("manual-20",null))){
                    off.Advance(true);
                    Require(off.Clock.Next.Week==13,"default-off check missed quarter");
                }
                CheckRing(12);
            }
            session=Open(manual);
            session.AutosaveEnabled=true;
            Cursor(12,day);
            Output("resume-"+day,session.Snapshot());
        }
    }
    Require(session.PendingOrders.Count==3,"saved orders missing after reload");
    await session.StartStep(false,1,()=>false);
    Require(session.PendingOrders.Count==3,"worker changed the visible order list");
    session.AcceptStep();
    Require(session.PendingOrders.Count==2 && (bool)session.PendingOrders[0]["args"]["paused"]==false,
        "settlement lost or replaced the later construction choice");
    Cursor(13,0);
    Output("week-13",session.Snapshot());
    var auto=slots.Export("auto-1");
    Output("auto",slots.Import(auto,null));
    session.Advance(true);
    Cursor(14,0);
    Require(session.PendingOrders.Count==0,"settled orders still visible");
    Output("week-14",session.Snapshot());
    Require(auto.SequenceEqual(slots.Export("auto-1")),"changed autosave after next settlement");
    session.Dispose();
    session=Open(slots.Load("auto-1",null));
    Cursor(13,0);
    session.Advance(true);
    Cursor(14,0);
    Output("replay",session.Snapshot());
}
finally{session.Dispose();}
#endif
#endif
