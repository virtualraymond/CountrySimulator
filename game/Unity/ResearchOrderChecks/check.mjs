import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';

const dir=resolve(process.argv[2]??resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(dir,name));
const views=new URL('../Tools/views/',import.meta.url);
const hooks=registerHooks({
  resolve(spec,ctx,next) {
    if(ctx.parentURL?.startsWith(views.href)&&spec.startsWith('../core/')) return next('../../'+spec,ctx);
    return next(spec,ctx);
  },
});
const {researchOrders}=await import('../Tools/views/research-orders.mjs');
const {COMMANDS}=await import('../../core/commands/index.js');
hooks.deregister();

function context(world,tables) {
  const events=[], record=e=>events.push(e);
  return {world,tables,events,scratch:{},alert:record,reason:record,date:{year:1841,month:0,monthEnd:true}};
}
execFileSync('dotnet',['build','-c','Release','--nologo'],{cwd:import.meta.dirname,stdio:'inherit'});
const worker=spawn('dotnet',['bin/Release/net8.0/ResearchOrderChecks.dll',dir],{cwd:import.meta.dirname,stdio:['pipe','pipe','inherit']});
const closed=once(worker,'close');
const lines=createInterface({input:worker.stdout})[Symbol.asyncIterator]();

async function drive(g,map) {
  let step=g.next();
  while(!step.done) {
    const {packet,phase}=step.value;
    assert.ok(['researchOrders'].includes(phase));
    worker.stdin.write(JSON.stringify({...packet,map,phase})+'\n');
    step=g.next(JSON.parse((await lines.next()).value));
  }
  return step.value;
}


function fixture(t,active) {
  const n=t.nations.rows.length, T=t.techs?.rows.length??0;
  const w={dims:{nNations:n},nations:{tech:new Uint8Array(n*T),treasury:new Float64Array(n)}};
  if(active) w.research={queue:new Int16Array(n*4).fill(12),idle:new Uint8Array(n).fill(1),
    auto:new Uint8Array(n).fill(1),orders:[{nation:0,tech:4,seller:1,mode:'sum',seq:26}],orderSeq:27};
  if(T) w.nations.tech[T]=1;
  return w;
}

try {
  for(const map of ['aurelith','test5','earth']) {
    const tables=JSON.parse(read(map+'.runtime.json'));
    for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
    const id=tables.nations.rows[1].id, seller=tables.nations.rows[0].id;
    const techs=tables.techs?.rows??[];
    const [known,x,y,z]=techs.filter(r=>r.tier!=='retired').map(r=>r.id);
    const retired=techs.find(r=>r.tier==='retired')?.id;
    let checks=0,rejected=0;
    for(const active of [false,true]) {
      const w=fixture(tables,active);
      const a=context(w,tables),b=context(structuredClone(w),tables);
      async function check(kind,args,nation=id) {
        const cmd={kind,nation,args};
        const before=a.events.length;
        COMMANDS[kind](b,cmd);
        await drive(researchOrders(a,cmd),map);
        assert.deepEqual(a.events,b.events);
        assert.deepEqual(w,b.world);
        checks++;rejected+=a.events.length-before;
      }
      for(const kind of ['researchQueue','setResearchAuto','setAutoMethods','buyLicence']) {
        await check(kind,null,'unknown');
        await check(kind,null,1);
        await check(kind,null);
      }
      if(active) assert.ok(!('autoPM' in w.research));
      for(const ids of [null,42,{},'bad',[x,x,y,z],[x,'missing'],[x,x,x,x,x],[known],[retired],
        [x,42],[true],[null],[{}],[],[x],[x,y,z],[x,x,y,z]]) await check('researchQueue',{ids});
      if(active&&x) {
        assert.equal(w.research.idle[1],0);
        assert.equal(w.research.queue[4],w.research.queue[5]);
      }
      for(const on of [false,null,0,'',true,1,42,'false',[],{},0,undefined]) {
        await check('setResearchAuto',{on});
        await check('setAutoMethods',{on});
      }
      for(const args of [{tech:'missing',seller:id},{tech:retired,seller},{tech:x,seller:id,mode:'invalid'},
        {tech:x,seller:0},{tech:0,seller},{tech:x},{tech:x,seller,mode:'invalid'},
        {tech:x,seller,mode:false},{tech:x,seller,mode:['sum']},{tech:x,seller},
        {tech:known,seller,mode:null},{tech:x,seller,mode:'royalty'},{tech:x,seller,mode:'sum'}])
        await check('buyLicence',args);
      if(active&&x) assert.equal(w.research.orderSeq,31);
    }
    console.log(map,checks,'commands,',rejected,'rejections, exact state and ordered alerts matched');
  }
} finally {
  worker.stdin.end();
  await closed;
}
