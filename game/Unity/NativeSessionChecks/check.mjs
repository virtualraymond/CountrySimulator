// node Unity/NativeSessionChecks/check.mjs CONTENT [aurelith] [--network] [--quarter-only] [--shutdown | --slots-only]
// --shutdown extracts OnDestroy. Use queue.mjs for navigation and panels.mjs CONTENT early for boundary reads.
// --slots-only exercises the real C# storage layer with browser saves without starting a session.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {gunzipSync} from 'node:zlib';
import {runWeek,runInterimDay} from '../../core/tick.js';
import {openEnvelope,makeEnvelope} from '../../saves/envelope.js';
import {compare} from '../NativeChecks/compare.mjs';

const {values,positionals:[source,map='aurelith']}=parseArgs({allowPositionals:true,options:{
  'shutdown':{type:'boolean'},'slots-only':{type:'boolean'},'quarter-only':{type:'boolean'},network:{type:'boolean'}
}});
assert.match(map,/^[a-z0-9_-]+$/);
const shutdown=values.shutdown;
const slots=values['slots-only'],quarter=values['quarter-only']||shutdown;
assert(!(shutdown&&slots),'--shutdown requires the full player session');
const content=resolve(source);
const parent=join(tmpdir(),process.env.CODEX_THREAD_ID??'ledger-session');
mkdirSync(parent,{recursive:true});
const root=mkdtempSync(join(parent,'quarter-'));
const json=file=>JSON.parse(readFileSync(file,'utf8'));
const write=(name,value)=>writeFileSync(join(root,name+'.json'),JSON.stringify(value));
const read=name=>json(join(root,name+'.json'));
const options={cwd:import.meta.dirname,stdio:'inherit',windowsHide:true};
const tables=json(join(content,map+'.runtime.json'));
for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
const opening=JSON.parse(gunzipSync(readFileSync(join(content,map+'.opening.gz'))));
if(values.network)opening.state.trade.network=true;
opening.nation??=tables.nations.rows.find(n=>n.playable!==false&&n.id!=='unclaimed').id;
const {nation,gameVersion,tablesHash}=opening;
const open=env=>openEnvelope(env,{tables,tablesHash}).sim;
let sim=open(opening);
const capture=()=>JSON.parse(JSON.stringify(makeEnvelope(sim,{gameVersion,nation})));
function settle(){runWeek(sim);sim.world.alerts.splice(0);}
const commands={
  0:{kind:'set_works_pause',nation,args:{paused:true}},
  2:{kind:'set_works_pause',nation,args:{paused:false}},
  6:{kind:'state_build_cancel',nation,args:{index:50000}}
};
const next=()=>sim.inbox.reduce((n,c)=>Number.isSafeInteger(c.seq)?Math.max(n,c.seq+1):n,0);
let seq=next();
function issue(day){
  const cmd=commands[day];
  sim.inbox.push({...cmd,args:{...cmd.args,receiptId:'desktop-'+seq},seq:seq++});
}
try{
  write('commands',commands);
  if(!quarter)write('start',opening);
  for(let week=1;week<=12;week++){
    settle();
    if(!slots&&!quarter)write('expected-week-'+week,capture());
  }
  if(quarter){
    write('start',capture());
    sim=open(read('start'));
    seq=next();
  }
  write('before-interim',capture());
  issue(0);
  sim.openingCount=sim.inbox.length;
  for(let day=1;day<=6;day++){
    runInterimDay(sim);
    if(commands[day])issue(day);
    const snap=capture();
    assert.equal(snap.inbox.length-snap.openingCount,day===1?0:day===6?2:1);
    write('expected-day-'+day,snap);
    if(day===3||day===6){
      sim=open(snap);seq=next();
      write('expected-resume-'+day,capture());
    }
  }
  settle();
  const auto=capture();
  assert.equal(auto.week,13);
  assert.equal(auto.openingCount,undefined);
  assert.deepEqual(auto.inbox.slice(-2).map(c=>c.kind),[commands[2].kind,commands[6].kind]);
  write('expected-week-13',auto);
  settle();
  write('expected-week-14',capture());
  sim=open(auto);
  settle();
  write('expected-replay',capture());

  const bin=join(root,'bin');
  if(!slots)assert.doesNotMatch(readFileSync(join(import.meta.dirname,'../Assets/Player/CampaignSession.cs'),'utf8'),
    /node\.exe|settlement\.mjs/,'Waiting for native CampaignSession');
  const extra=[];
  if(shutdown){
    const desk=readFileSync(join(import.meta.dirname,'../Assets/Player/CampaignDesk.cs'),'utf8');
    const method=desk.match(/^        void OnDestroy\(\)\s*\{[\s\S]*?^        \}/gm);
    assert.equal(method?.length,1,'Expected one CampaignDesk.OnDestroy');
    const file=join(root,'Shutdown.g.cs');
    writeFileSync(file,`using System;
using Ledger.Player;
partial class ShutdownDesk {
${method[0]}
}`);
    extra.push('-p:ShutdownSource='+file);
  }
  execFileSync('dotnet',['build',...extra,'NativeSessionChecks.csproj','-c','Release','-o',bin,
    '-p:IntermediateOutputPath='+join(root,'obj')+'/', '-p:SlotsOnly='+!!slots],options);
  execFileSync('dotnet',[join(bin,'NativeSessionChecks.dll'),root,content,map,shutdown?'shutdown':slots?'slots':'session'],options);
  function check(actual,expected=actual){
    compare(read('actual-'+actual),read('expected-'+expected),map+' '+actual);
  }
  if(shutdown){
    check('shutdown','week-13');
    console.log(map,'shutdown joined settlement, drained autosave, preserved manual save and logged worker failure');
  }else{
  if(!slots&&!quarter)for(let i=1;i<=12;i++)check('week-'+i);
  for(let i=1;i<=6;i++)check('day-'+i);
  check('week-13');
  if(!slots){
    check('resume-3');check('resume-6');check('auto','week-13');check('week-14');check('replay');
    console.log(map,'native daily saves, week-13 autosave, late orders and week-14 replay matched');
  }else console.log(map,'native interim updates, six slot reloads and storage of browser week-13 autosave matched');
  }
  rmSync(root,{recursive:true,force:true});
}catch(error){console.error('Session fixture retained in',root);throw error;}
