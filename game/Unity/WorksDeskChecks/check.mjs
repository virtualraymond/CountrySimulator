import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { run } from '../../core/ai/works.js';
import { watchBuilds } from '../../core/finance/buildAudit.js';
import { dialsOf } from '../../core/ai/personality.js';
import { createRng } from '../../core/rng.js';

const cwd=import.meta.dirname;
const dir=resolve(process.argv[2]??resolve(cwd,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(dir,name));
const root=new URL('../../core/',import.meta.url).href;
const native=readFileSync(new URL('../Tools/views/works-desk.mjs',import.meta.url),'utf8').replaceAll("from '../core/","from '"+root);
const browser=readFileSync(new URL('../../core/ai/works.js',import.meta.url),'utf8').replaceAll("from '../","from '"+root).replaceAll("from './","from '"+root+'ai/');
const load=source=>import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const {worksDesk}=await load(native);
execFileSync('dotnet',['build','-c','Release','--nologo','-p:NuGetAudit=false'],{cwd,stdio:'inherit'});
function compare(cases,label) {
  const active=cases.filter(c=>!c.stage.done);
  const lines=execFileSync('dotnet',['bin/Release/net8.0/WorksDeskChecks.dll'],
    {cwd,input:active.map(c=>JSON.stringify(c.stage.value.packet)).join('\n'),encoding:'utf8',maxBuffer:64*1024*1024}).trim().split(/\r?\n/);
  assert.equal(lines.length,active.length);
  let j=0;
  for(const {stage,gen,a,b,n,units} of cases) {
    if(!stage.done)assert.equal(stage.value.phase,'worksDesk');
    const answer=stage.done?stage:gen.next(JSON.parse(lines[j++]));
    assert.deepStrictEqual(answer,{done:true,value:units});
    for(const key of ['planR','planType','planState','intents','recent'])
      assert.deepStrictEqual(a.world.ai[key]?.[n],b.world.ai[key]?.[n],key);
    assert.deepStrictEqual(a.rng.getState(),b.rng.getState());
    assert.deepStrictEqual(a.calls,b.calls);
    assert.deepStrictEqual(a.audit,b.audit);
  }
  console.log(label,cases.length,'desk comparisons',active.length,'native packets');
}
function fixture(cases,a,b,n,d,reference=run,desk=worksDesk,opts={}) {
  const units=reference(b,n,d,opts);
  const gen=desk(a,n,d,opts),stage=gen.next();
  cases.push({a,b,n,gen,stage,units});
}
for (const {id} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const opening=JSON.parse(gunzipSync(read(id+'.opening.gz'))).state;
  const context=()=>{
    const world=decodeValue(opening),calls=[];
    return {world,tables,scratch:{},rng:createRng('works-'+id),audit:watchBuilds(world),calls,
      issue:x=>calls.push(['issue',x]),reason:x=>calls.push(['reason',x]),handlers:{state_build:1,nudge:1}};
  };
  const a=context(),b=context(),cases=[];
  const counts=new Map();
  for (const n of a.world.states.nation) if (n>=0) counts.set(n,(counts.get(n)??0)+1);
  const n=[...counts.keys()].sort((i,j)=>counts.get(j)-counts.get(i))[0];
  fixture(cases,a,b,n,dialsOf(a.world,tables,n));
  compare(cases,id);
}

// Isolate the desk from the investment forecaster and downstream command
// handlers to exercise ties, caps, audit entries and callback order.
function isolated(source) {
  return source.replace('buildAudit(ctx, n, \'ai\')','ctx.recorder').replace("buildAudit(ctx,n,'ai')",'ctx.recorder')
    .replace(/candidates\(ctx,\s*n,\s*n,\s*audit\)/g,'ctx.options')
    .replace(/(worksConstruction|worksStateBuild|worksBureaucracy|worksFreight|worksNudge)\(ctx,\s*n\b/g,'ctx.$1(ctx,n');
}
const {run:reference}=await load(isolated(browser));
const {worksDesk:desk}=await load(isolated(native));
const types=['port','railway','wagonyard','farm','furniture','ironmine','coalmine','garment','hospital','university','fishery','port'];
const S=10,G=4,cases=[];
const tables={states:{rows:Array.from({length:S},(_,s)=>({id:'state'+s}))},nations:{rows:[{id:'test'}]},
  goods:{rows:Array.from({length:G},()=>({basePrice:1}))}};
for(let k=0;k<36;k++) {
  const options=[];
  for(let s=0;s<S;s++)for(const type of types) {
    const j=options.length;
    const cost=k%5===0?100:j%11===0?0:20+j%6;
    const exp=k%5===0?10:k%7===0?-1:j%15;
    const ret=k===1||j%17===2?0:.15;
    options.push({state:s,type,perUnit:{cost,exp,ret,hurdle:.03,signal:k%5===0?0:(j%11-3)/6},place:{room:2}});
  }
  function ctx() {
    const calls=[],audit=[],rng=createRng('works-'+k);
    const ai={planR:[3],planType:['test'],planState:[0],intents:[k%3===0?[{desk:'works',target:{id:'port',state:'state0'}}]:[]],
      band:[k%5-2],worksOn:[+(k%4===0)],override:{q:[{jobless:.125}],spend:[15]}};
    const world={dims:{nStates:S,nGoods:G},states:{nation:new Int32Array(S)},markets:{
      pe:Float64Array.from({length:S*G},(_,i)=>k%3===0?1:1+i/100),demand:new Float64Array(S*G).fill(2)},
      invest:k===2?null:{},ai};
    const recorder={record:(c,why,extra,selected)=>audit.push([options.indexOf(c),why,extra,selected]),finish:()=>calls.push('finish')};
    return {world,tables,calls,audit,rng,options,recorder,
      worksConstruction:()=>calls.push('construction'),
      worksStateBuild:(_,n,best,bar,audit)=>{calls.push(['order',best,bar]);audit.orderHold='denied';return k%2===0;},
      worksBureaucracy:()=>calls.push('bureaucracy'),worksFreight:()=>calls.push('freight'),
      worksNudge:(_,n,d,all,spend)=>calls.push(['nudge',all.length,spend])};
  }
  const d={arch:['frontier_union','bullion_state','lyceum_realm'][k%3],K:[4,8,12][k%3],
    H:10,Hf:[.7,1,1.3][k%3],a:k%5===0?0:.2};
  function* projects(context,n,kind) {
    assert.equal(n,0);
    context.calls.push(kind);
  }
  fixture(cases,ctx(),ctx(),0,d,reference,desk,{nudge:k%4!==0,projects:k%2===0?projects:null});
}
compare(cases,'synthetic');
