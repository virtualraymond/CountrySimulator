import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { worksStateBuild, worksNudge } from '../../core/ai/gaps.js';
import { legGraph } from '../../core/trade/legs.js';

const source=readFileSync(new URL('../Tools/views/works-orders.mjs',import.meta.url),'utf8')
  .replaceAll("from '../core/","from '"+new URL('../../core/',import.meta.url).href);
const {orders}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const cwd=import.meta.dirname;
const dir=resolve(process.argv[2]??resolve(cwd,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(dir,name));
execFileSync('dotnet',['build','-c','Release','--nologo','-p:NuGetAudit=false'],{cwd,stdio:'inherit'});
const actions=new Set(),denials=new Set();
for (const {id} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const w=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
  const S=w.dims.nStates,N=w.dims.nNations,G=w.dims.nGoods, cases=[];
  const s=Array.from(w.states.nation).findIndex(n=>n>=0),n=w.states.nation[s];
  function check(mode,opts,{band=0,sites=[],queue=[],nudges=[],full=[],enabled=true,buildings=[],weeks=26}={}) {
    const context=()=>{
      const ai={...w.ai,band:new Int8Array(N).fill(band),recent:Array.from({length:N},()=>[]),
        tw:{floor:new Int32Array(N*G).fill(weeks)}};
      const world={...w,ai,sites,buildings,flows:{...w.flows},
        fiscal:{...w.fiscal,queue,nudges,fullSubsidy:{[n]:full}}};
      const events=[];
      return {tables,world,scratch:{},events,handlers:enabled?{nudge:true,state_build:true}:{},
        issue:x=>events.push(['issue',x]),reason:x=>events.push(['reason',x])};
    };
    const a=context(),b=context(),audit={},reference={};
    const expected=mode==='build'?worksStateBuild(b,n,opts.best,opts.bar,reference)
      :worksNudge(b,n,opts.d,opts.all,opts.spend);
    if(expected)actions.add(b.events[0][1].args.kind??'build');
    if(reference.orderHold)denials.add(reference.orderHold);
    const gen=orders(a,n,mode,{...opts,audit}),stage=gen.next();
    function verify(answer) {
      assert.deepStrictEqual(answer,{done:true,value:expected});
      assert.deepStrictEqual(audit,reference);
      assert.deepStrictEqual(a.events,b.events);
      assert.deepStrictEqual(a.world.ai.recent,b.world.ai.recent);
    }
    if(stage.done)verify(stage);
    else {
      assert.equal(stage.value.phase,'worksOrders');
      cases.push({packet:stage.value.packet,verify:r=>verify(gen.next(r))});
    }
  }
  const c={state:s,type:'farm',scale:33,perUnit:{ret:.15,hurdle:.05,cost:30},place:{room:Infinity}};
  const build=(change={},context={},R=1.3)=>check('build',{best:{R,c:{...c,...change}},bar:1.2},context);
  check('build',{best:null,bar:1.2});
  build({}, {},1.199999);build({}, {},1.2);build({}, {enabled:false});
  build({}, {band:-2});build({}, {band:-1});build({}, {queue:[{nation:n}]});
  build({}, {sites:[{purpose:'state',ownerType:4,state:s}]});
  build({whole:true,place:{room:.9}});
  build({whole:true,place:{room:1,staff:{prof:0,perCap:3,free:2}}});
  build({whole:true,place:{room:1,staff:{prof:0,perCap:3,free:3}}});
  build({maxSize:.45});build({maxSize:.52});build({place:{room:1,staff:{prof:0,perCap:4,free:2.25}}});
  build({perUnit:{ret:.05,hurdle:.05,cost:30}});
  build({type:'missing'});
  if(tables.legs?.rows.length){
    const graph=legGraph(tables);
    const leg=Array.from(graph.from).findIndex((x,i)=>x===s||graph.to[i]===s);
    if(leg>=0)for(const maxSize of [.01,.6,10])build({type:'railway',leg,maxSize});
  }
  const candidate=(type,ret=.09,signal=.2)=>({type,perUnit:{ret,hurdle:.1,signal}});
  const options={d:{arch:'granary_crown'},all:[candidate('farm'),candidate('timbercamp'),candidate('ironworks',.095,0)],spend:10};
  const sites=['mill','farm','mill','ironworks'].map(type=>({owner:n,type}));
  const buildings=[{state:s,type:'farm',acct:{revenue:10}},{state:s,type:'farm',acct:{revenue:-3}},
    {state:s,type:'farm',ownerType:4,acct:{revenue:100}},{state:s,type:'farm',closed:true,acct:{revenue:100}}];
  const nudge=(extra={},args={})=>check('nudge',{...options,...args},{sites,buildings,...extra});
  for(const band of [-2,-1,0,1,2]) {
    nudge({band});nudge({band},{spend:9.9999});nudge({band,weeks:25},{all:[]});
  }
  nudge({enabled:false});
  nudge({full:['farm']});
  nudge({nudges:[{type:'farm',nation:n,kind:'licence'}]});
  nudge({},{all:[candidate('farm',.07),candidate('farm',.1)]});
  nudge({},{d:{arch:'forge_kingdom'},all:[candidate('machineworks')]});
  nudge({sites:[{type:'farm',owner:n,done:true},{type:'mill',owner:n,retool:true}]},{all:[]});
  const lines=execFileSync('dotnet',['bin/Release/net8.0/WorksOrderChecks.dll'],
    {cwd,input:cases.map(c=>JSON.stringify(c.packet)).join('\n'),encoding:'utf8',maxBuffer:32*1024*1024}).trim().split(/\r?\n/);
  assert.equal(lines.length,cases.length);
  cases.forEach((c,i)=>c.verify(JSON.parse(lines[i])));
  console.log(id,cases.length,'order comparisons');
}
for(const action of ['build','subsidy','licence'])assert(actions.has(action),action);
for(const why of ['budget_band','waiting_queue','government_capacity','minimum_size','order_rejected'])assert(denials.has(why),why);
