import {readFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {execFileSync} from 'node:child_process';
import {deepStrictEqual} from 'node:assert';
import {decodeValue,encodeValue} from '../../saves/codec.js';
import {COMMAND_HANDLERS} from '../../core/tick.js';
import {run} from '../../core/progress/events.js';
import {restoreRng} from '../../core/rng.js';
import {dateOf} from '../../core/state.js';
import {ensureEnactEvents} from '../../core/politics/enactevents.js';

const dir=resolve(process.argv[2]),map=process.argv[3]??'aurelith',cwd=import.meta.dirname;
const tables=JSON.parse(readFileSync(join(dir,map+'.runtime.json')));
for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
ensureEnactEvents(tables);
const opening=JSON.parse(gunzipSync(readFileSync(join(dir,map+'.opening.gz'))));
opening.nation=tables.nations.rows[0].id;
const state=opening.state.states.nation;
const unit=decodeValue(state).findIndex(n=>n===0);
const row=tables.laws.rows.findIndex(r=>r.group==='combination');
const batches=[
 [['M01','B'],['M03','A'],['M04','C'],['M06','B'],['M06','C'],['M07','C']],
 [['H01','A'],['H02','B'],['H02','C'],['H07','B'],['H08','B'],['H08','C'],['H09','C']],
 [['L01','A'],['L01','B'],['L01','C'],['L02','A'],['L02','B'],['L02','C'],['H05','C']],
 [['L06','A'],['L06','B'],['L06','C'],['L10','B'],['P5_PETITION','B']],
 [['L03','B'],['L07','B']], [['L03','C']], [['L07','C']], [['L10','C']],
 [['L11','A']], [['L11','B']], [['L11','C']], [['M07','B']]
];
execFileSync('dotnet',['build','-c','Release','-v:q'],{cwd});
for(const batch of batches){
  const world=decodeValue(opening.state),reasons=[],inbox=[],rng=restoreRng(opening.rng);
  world.setup.player=0;
  world.events.timers=[{kind:'unknown',week:0,nation:0,args:{}},{kind:'setBankRate',week:0,nation:0,args:{auto:true}}];
  world.events.cards=batch.map(([event,choice],i)=>({id:i+1,event,nation:0,kind:'event',week:0,due:0,stage:1,choice,
    unit:event==='L07'?{g:3,row}:event==='L11'?{rebels:[3,5]}:unit}));
  world.events.nextId=batch.length+1;
  world.harvest.dMult[unit]=.6;
  world.households.incomeLast.fill(1.25);
  const save={...opening,state:encodeValue(world),inbox:[]};
  const input=JSON.stringify(save)+'\n';
  run({world,tables,rng,date:dateOf(0,world.startYear),handlers:COMMAND_HANDLERS,scratch:{},
    reason:r=>reasons.push({week:0,...r}),alert:a=>world.alerts.push({week:0,...a}),issue:c=>inbox.push(c)});
  const actual=JSON.parse(execFileSync('dotnet',['bin/Release/net8.0/NativeEventChecks.dll',dir,map],
    {cwd,input,maxBuffer:128*1024*1024,encoding:'utf8'}));
  deepStrictEqual(actual.reasons,reasons);
  deepStrictEqual(actual.inbox,inbox);
  deepStrictEqual(actual.rng,rng.getState());
  const expected=encodeValue(world);
  for(const key of new Set([...Object.keys(actual.state),...Object.keys(expected)]))
    deepStrictEqual(actual.state[key],expected[key],key+' differs for '+JSON.stringify(batch));
  console.log(map,JSON.stringify(batch),'matched');
}
