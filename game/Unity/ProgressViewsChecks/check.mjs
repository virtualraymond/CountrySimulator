import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gunzipSync} from 'node:zlib';
import {encodeValue,decodeValue} from '../../saves/codec.js';

// Pass simulation content generated with the refreshed journal and event UI readers.
const root=process.argv[2], map=process.argv[3]??'aurelith';
const load=name=>import(pathToFileURL(join(root,'Runtime/views',name+'.mjs')));
const {events,eventStatus,recordEvents}=await load('events');
const {offeredChoices}=await import(pathToFileURL(join(root,'Runtime/core/events/cards.js')));
await import(pathToFileURL(join(root,'Runtime/core/tick.js')));
const {verdict,recordVerdict}=await load('verdict');
const {trends,recordWork}=await load('construction');
const {interfaceView,recordJournal}=await load('interface');
const tables=JSON.parse(readFileSync(join(root,map+'.runtime.json')));
for(const table of Object.values(tables)) table.index=new Map(table.rows.map((r,i)=>[r.id,i]));
const opening=JSON.parse(gunzipSync(readFileSync(join(root,map+'.opening.gz'))));
const sim={tables,world:decodeValue(opening.state),inbox:[]},w=sim.world,n=0,nation=tables.nations.rows[n].id;
const panels=['events','verdict','history','ui/log','ui/log|bond','ui/gazette'];
const inputs=[],expected=[];
for(const week of [0,1,52,780]){
  w.week=week;
  const reasons=[];
  if(week===1){
    const actor={type:'nation',id:nation};
    reasons.push({week,actor,kind:'bond',act:'reschedule',amount:27,because:[{factor:'debt',value:215}]});
    w.alerts.push({week:0,nation,kind:'tech',tech:'T-38'});
    const card={nation:n,event:'M01',id:7,due:5,choice:-1};
    card.offered=offeredChoices(sim,card)??[];
    w.events.cards.push(card);
    reasons.push({week,actor,kind:'event',act:'choose',target:{type:'event',id:'M01'},because:[{factor:'choice',value:'A'}]});
    w.banks.panic[n]=1;w.central.card[n]=0;
    w.banks.capital[n]=-500;
  }
  if(week===52){
    sim.inbox.push({kind:'crisisCard',nation,args:{card:'fail'}});
    sim.inbox.push({kind:'event_choose',nation,args:{card:7,choice:'A'}});
    w.verdict.rank[n]=1;
    w.verdict.total[n]=35;
  }
  if(week===780) w.verdict.total[n]=65;
  inputs.push(JSON.stringify({save:{...opening,state:encodeValue(w),inbox:sim.inbox,week},n,panels,reasons}));
  recordWork(sim); recordJournal(sim,reasons); recordEvents(sim,n,reasons); recordVerdict(sim,reasons);
  const history=Object.fromEntries(['treasury','debt','ownersCash','conGov','conPriv'].map(field=>[field,trends(sim).series({field,index:n}).values[0]]));
  const status=eventStatus(sim,n);
  const output={events:{events:events(sim,n),eventStatus:status},verdict:{verdict:verdict(sim,n),eventStatus:status},history:{history,eventStatus:status}};
  for(const panel of panels.slice(3)) output[panel]=interfaceView(sim,n,panel.slice(3));
  expected.push(JSON.parse(JSON.stringify(output)));
}
const results=execFileSync('dotnet',[join(import.meta.dirname,'bin/Release/net8.0/ProgressViewsChecks.dll'),root,map],
  {input:inputs.join('\n')+'\n',encoding:'utf8',maxBuffer:128*1024*1024}).trim().split(/\r?\n/).map(x=>JSON.parse(x));
assert.equal(results.length,expected.length);
for(const [i,views] of expected.entries()) for(const panel of panels) assert.deepEqual(results[i][panel],views[panel]);
console.log(map,expected.length*panels.length,'native progress panels matched');
