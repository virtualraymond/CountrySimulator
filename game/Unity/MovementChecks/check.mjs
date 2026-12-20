import {COMMAND_HANDLERS as COMMANDS} from '../../core/tick.js';
import {updateRevolution,movementStep,endRevolution} from '../../core/politics/revolution.js';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {openEnvelope,makeEnvelope} from '../../saves/envelope.js';
import {gather} from '../../core/politics/inputs.js';
import {breadFlags,addUnrest,recordMood,updateUnrest,composeOut} from '../../core/politics/unrest.js';
import {runMovements} from '../../core/politics/movements.js';
import {securityEffects} from '../../core/politics/security.js';
import {dateOf,MONTH_WEEKS} from '../../core/state.js';

const root=process.argv[2];
const map=process.argv[3]??'aurelith';
const read=ext=>readFileSync(join(root,map+ext));
const data=JSON.parse(read('.runtime.json'));
const opening=JSON.parse(gunzipSync(read('.opening.gz')));
const tables=structuredClone(data);
for(const [name,t] of Object.entries(tables)) {
  t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  data[name].index=Object.fromEntries(t.index);
}
const {sim}=openEnvelope(opening,{tables,tablesHash:opening.tablesHash});
const {world:w,rng}=sim;
const options={nation:opening.nation,gameVersion:opening.gameVersion};
const p=w.politics;
for(const week of [3,7,12,16]) {
  w.week=week;
  if(p.mov?.list.length) p.mov.list[0].activism=week===16?0:1;
  const reasons=[];
  const ctx={tables,world:w,rng,date:dateOf(week),scratch:{},reason:r=>reasons.push({week,...r}),alert:a=>w.alerts.push({week,...a})};
  const pin=gather(ctx);
  const mv=p.mov?.list[0],nation=tables.nations.rows[mv?.nation??0].id;
  const commands=[{kind:"press_claim",nation,args:{state:"missing"}},{kind:"debug_political_events",nation,args:{off:false}},
    ...["movement_bolster","movement_suppress","movement_cancel_action","movement_cancel_action"].map(kind=>({kind,nation,args:{movement:mv?.id??-1}}))];
  const input=JSON.stringify({save:makeEnvelope(sim,options),data,pin,commands},(_,v)=>ArrayBuffer.isView(v)?Array.from(v):v);
  for(const cmd of commands) COMMANDS[cmd.kind](ctx,cmd);
  recordMood(w,week);
  const bread=breadFlags(w,tables,pin);
  addUnrest(p,0,39);
  addUnrest(p,1,-17);
  runMovements(ctx,pin);
  for(let s=0;s<w.dims.nStates;s++) p.policeRelief[s]=securityEffects(w,w.states.nation[s]).turmoil;
  p.stateTaxMult.fill(1);
  for(const m of p.mods) if(m.field==='stateTaxMult'&&m.until>week&&m.state>=0)p.stateTaxMult[m.state]*=m.mult;
  updateUnrest(ctx,pin,MONTH_WEEKS[ctx.date.month],bread);
  for(let s=0;s<w.dims.nStates;s++)p.stateTaxMult[s]*=p.turmoilTax[s];
  for(let n=0;n<w.dims.nNations;n++) updateRevolution(ctx,pin,n); composeOut(w,tables);
  const current=p.mov.list[0];
  const best=current?movementStep(ctx,current.nation,current):null;
  if(current&&week===16) endRevolution(ctx,current.nation,[1,3],"rulers",current.id,null);
  const expected=makeEnvelope(sim,options);
  const actual=JSON.parse(JSON.stringify(JSON.parse(execFileSync('dotnet',[process.env.LEDGER_MOVEMENT_CHECK_DLL??join(import.meta.dirname,'bin/Release/net8.0/MovementChecks.dll')],{input,maxBuffer:256*1024*1024}))));
  const want=JSON.parse(JSON.stringify({best,diplo:expected.state.diplo,politics:expected.state.politics,alerts:w.alerts,bread:Array.from(bread),reasons,rng:expected.rng}));
  for(const key of Object.keys(want.politics)) assert.deepEqual(actual.politics[key],want.politics[key],key);
  assert.deepEqual(actual,want);
  console.log(map,week,p.mov?.list.length??0,'movements',reasons.length,'reasons');
}
