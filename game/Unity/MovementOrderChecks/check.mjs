import '../../core/stages/politics.js';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { COMMANDS } from '../../core/politics/commands.js';
import { NLG,L } from '../../core/politics/consts.js';
import { neighbours,canTransfer } from '../../core/politics/transfer.js';

const source=readFileSync(new URL('../Tools/views/movement-orders.mjs',import.meta.url),'utf8')
  .replaceAll("from '../core/","from '"+new URL('../../core/',import.meta.url).href);
const {movementOrders}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const cwd=import.meta.dirname;
const dir=resolve(process.argv[2]??resolve(cwd,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(dir,name));
execFileSync('dotnet',['build','-c','Release','--nologo','-p:NuGetAudit=false'],{cwd,stdio:'inherit'});
let count=0,success=0;
const refusals=new Set(),accepted=new Set();
for (const {id} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const w=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
  const cases=[],week=88;
  function check(kind,args,opts={}) {
    const {n=0,politics=true,diplo=true,press=1,active=false,extra=0,nation=tables.nations.rows[n].id}=opts;
    const cmd={kind,args,nation};
    function context() {
      const events=[];
      const law=w.politics.law.slice();
      law[n*NLG+L.PRESS]=press;
      const m={id:4,nation:opts.owner??n,typeId:'liberal',action:active?{kind:'bolster',since:22}:null};
      const P={law,mov:{list:[m,...Array.from({length:extra},(_,i)=>({id:i+5,nation:n,typeId:'m'+i,
        action:{kind:'suppress',since:i}}))]},strikes:[{state:0,until:week+12}],mods:[{state:-1,until:week+1}],
        moodOut:w.politics.moodOut,moodOffer:w.politics.moodOffer,
        outMult:w.politics.outMult.slice().fill(0),offerMult:w.politics.offerMult.slice().fill(.3)};
      const D={};
      if(opts.pending) D.claims=[{claimant:n,state:1,week:60}];
      if(opts.age!=null) D.claimWeek={[n]:week-opts.age};
      const world={dims:w.dims,states:w.states,lawFx:w.lawFx,week,politics:politics?P:null,diplo:diplo?D:null,
        fiscal:opts.seat==null?w.fiscal:{capital:{[w.states.nation[opts.seat]]:opts.seat}}};
      const record=event=>events.push({event,action:structuredClone(m.action),claims:structuredClone(D)});
      return {world,tables,events,alert:record,reason:record};
    }
    const actual=context(),expected=context();
    COMMANDS[kind](expected,cmd);
    const driver=movementOrders(actual,cmd),first=driver.next();
    assert.equal(first.value.phase,'movementOrders');
    cases.push({packet:first.value.packet,verify:reply=>{
      assert.ok(driver.next(reply).done);
      assert.deepStrictEqual(actual.events,expected.events);
      assert.deepStrictEqual(actual.world,expected.world);
      if(expected.events[0]?.event.code) refusals.add(expected.events[0].event.code);
      else {success++;accepted.add(kind);}
      count++;
    }});
  }
  for(const off of [true,false,1,'true',undefined]) check('debug_political_events',{off},{nation:'bad'});
  check('debug_political_events',{off:true},{politics:false});
  for(const kind of ['movement_bolster','movement_suppress','movement_cancel_action']) {
    for(const opts of [{},{active:true},{owner:1},{press:3},{extra:9},{politics:false},{nation:0},
      {active:true,press:3,extra:8},{press:0},{press:2}]) check(kind,{movement:4},opts);
    for(const movement of ['4',-1,undefined,null]) check(kind,{movement});
  }
  for(const state of ['bad',-1,w.dims.nStates,null,0]) check('press_claim',{state});
  for(const opts of [{nation:0},{politics:false},{diplo:false}]) check('press_claim',{state:0},opts);
  let eligible=false;
  for(let s=0;s<Math.min(40,w.dims.nStates);s++) {
    const owner=w.states.nation[s],border=neighbours(w,tables,s);
    if (owner>=0) check('press_claim',{state:s},{n:owner});
    const remote=tables.nations.rows.findIndex((r,n)=>n!==owner&&!border.includes(n));
    if(remote>=0) check('press_claim',{state:s},{n:remote});
    if (!border.length) continue;
    const n=border[0];
    check('press_claim',{state:tables.states.rows[s].id},{n});
    if (eligible || canTransfer(w,tables,s,n)) continue;
    eligible=true;
    for(const opts of [{pending:true},{age:51},{age:52},{age:53},{seat:s},{age:50,pending:true}])
      check('press_claim',{state:s},{n,...opts});
  }
  const input=cases.map(c=>JSON.stringify(c.packet)).join('\n')+'\n';
  const replies=execFileSync('dotnet',['bin/Release/net8.0/MovementOrderChecks.dll',dir,id],{cwd,input,encoding:'utf8'})
    .trim().split(/\r?\n/);
  assert.equal(replies.length,cases.length);
  cases.forEach((c,i)=>c.verify(JSON.parse(replies[i])));
}
assert.equal(accepted.size,5);
assert.ok(refusals.has('pending') && refusals.has('cooldown') && refusals.has('capital'));
console.log({count,success,refusals:[...refusals]});
