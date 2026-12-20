import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { run as movementRun } from '../../core/ai/movements.js';
import { run as nationalRun } from '../../core/ai/nationalize.js';
import { L,NLG,NG } from '../../core/politics/consts.js';
import { basePrice } from '../../core/fiscal/nationalize.js';
import { movTable } from '../../core/politics/movements.js';

const source=readFileSync(new URL('../Tools/views/civic-desk.mjs',import.meta.url),'utf8')
  .replaceAll("from '../core/","from '"+new URL('../../core/',import.meta.url).href);
const {civicDesk}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const cwd=import.meta.dirname;
const dir=resolve(process.argv[2]??resolve(cwd,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(dir,name));
execFileSync('dotnet',['build','-c','Release','--nologo','-p:NuGetAudit=false'],{cwd,stdio:'inherit'});
const acts=new Set();
for (const {id} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const w=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
  const S=w.dims.nStates,N=w.dims.nNations, cases=[];
  const handlers={movement_cancel_action:true,movement_bolster:true,movement_suppress:true,nationalize:true};
  function check(world,n,desk,enabled=handlers) {
    // Each generator reads its own movement snapshot again after the native reply.
    if(desk==="movements" && world.politics?.mov?.list?.length)
      world={...world,politics:{...world.politics,mov:{list:structuredClone(world.politics.mov.list)}}};
    function ctx() {
      const events=[],recent=Array.from({length:N},()=>[]);
      return {tables,world:{...world,ai:{recent}},handlers:enabled,events,recent,
        issue:cmd=>events.push(['issue',cmd]),reason:r=>events.push(['reason',r])};
    }
    const a=ctx(),b=ctx();
    const expected=(desk==='movements'?movementRun:nationalRun)(b,n);
    for(const [event,r] of b.events)if(event==='reason')acts.add(r.act);
    const gen=civicDesk(a,n,desk);
    const stage=gen.next();
    function finish(result) {
      assert.deepStrictEqual(result,{done:true,value:expected});
      assert.deepStrictEqual(a.events,b.events);
      assert.deepStrictEqual(a.recent,b.recent);
    }
    if(stage.done)finish(stage);
    else {
      assert.equal(stage.value.phase,'civicDesk');
      cases.push({packet:stage.value.packet,verify:r=>finish(gen.next(r))});
    }
  }
  for(let n=0;n<N;n++) {
    check(w,n,'movements');
    check(w,n,'nationalize');
  }
  const s=Array.from(w.states.nation).findIndex(n=>n>=0);
  const n=w.states.nation[s],p=w.politics;
  const types=movTable(tables).rows;
  if(types.length) {
    const list=types.flatMap((row,type)=>[.49999,.5,.9,.9].map((activism,i)=>({
      id:10000-type*4-i,type,typeId:row.id,activism,nation:n,support:.05*type,action:null
    })));
    const law=p.law.slice();
    for(const k of [L.FRANCHISE,L.PRESS,L.CHURCH_AND_STATE])law[n*NLG+k]=0;
    const sample={...w,politics:{...p,law,ruling:p.ruling.slice(),mov:{...p.mov,list}}};
    for(let g=0;g<NG;g++) {
      sample.politics.ruling[n]=g;
      check(sample,n,'movements');
      check(sample,n,'movements',{movement_bolster:true});
    }
    list[0].action={kind:'suppress',since:0};
    list[0].activism=.24999;
    check(sample,n,'movements');
    check(sample,n,'movements',{...handlers,movement_cancel_action:false});
    list[0].activism=.25;
    law[n*NLG+L.PRESS]=3;
    check(sample,n,'movements');
    law[n*NLG+L.PRESS]=0;
    for(let i=1;i<Math.min(7,list.length);i++)list[i].action={kind:'bolster',since:i};
    check(sample,n,'movements');
    sample.politics.ruling[n]=-1;
    check(sample,n,'movements');
  }
  const type=tables.buildings.rows.find(r=>!r.public && !['trade_centre','school'].includes(r.id) &&
    (r.build?.crewWeeks||r.buildLabourWeeks))?.id??tables.buildings.rows[0].id;
  const b={id:100,state:s,type,capacity:8,levels:8,ownerType:3,ownerNation:n};
  const price=basePrice(w,tables,b);
  const share=(owner,lv,loanIds=[])=>({type:3,id:owner,lv,loanIds});
  const other=(n+1)%N, outsider=N>2?(n+2)%N:other;
  const buildings=[b,{...b,id:101,shares:[share(n,3,[1]),share(other,2),share(outsider,2,[2])]},
    {...b,id:102,shares:[share(n,2,[1]),share(outsider,2,[2])]},
    {...b,id:103,bankHeld:true,heldBy:1},{...b,id:104,plot:true},{...b,id:105,closed:true},
    {...b,id:106,type:'school'},{...b,id:107,into:10},{...b,id:108,levels:1,capacity:1},
    ...Array.from({length:22},(_,i)=>({...b,id:200+i}))];
  const nations={...w.nations,econ:w.nations.econ.slice(),treasury:w.nations.treasury.slice()};
  nations.econ[n]=3;
  const sample={...w,buildings,nations,politics:{...p,rad:new Float64Array(S)},households:{...w.households,heads:new Float64Array(S)},
    credit:{loans:[{id:1,principal:price*.6,arrears:price*.3},{id:2,principal:0,arrears:.05}]},
    diplo:{union:new Int32Array(N).fill(n),blocs:[{leader:n,members:[n,other],principles:{foreign_investment:3}}]}};
  sample.households.heads[s]=1;
  for (const rad of [0,.099999999,.1,.29999999,.3,.9])for(const funds of [0,1,3,5,7,14,1000]) {
    sample.politics.rad[s]=rad;
    nations.treasury[n]=price*funds;
    check(sample,n,'nationalize');
  }
  check({...sample,politics:null},n,'nationalize');
  sample.politics.rad=null;
  check(sample,n,'nationalize',{});
  const lines=execFileSync('dotnet',['bin/Release/net8.0/CivicDeskChecks.dll'],
    {cwd,input:cases.map(c=>JSON.stringify(c.packet)).join('\n'),encoding:'utf8',maxBuffer:64*1024*1024}).trim().split(/\r?\n/);
  assert.equal(lines.length,cases.length);
  cases.forEach((c,i)=>c.verify(JSON.parse(lines[i])));
  console.log(id,cases.length,'native packets and',N*2,'opening desk calls');
}
for(const act of ['cancel_suppress','suppress','bolster','nationalize','nationalize_unpaid'])assert(acts.has(act),act);
