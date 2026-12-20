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
const {institutionOrders}=await import('../Tools/views/institution-orders.mjs');
const {COMMANDS}=await import('../../core/commands/index.js');
const {L,NLG}=await import('../../core/politics/consts.js');
hooks.deregister();

function context(world,tables) {
  const events=[], record=e=>events.push(e);
  return {world,tables,events,scratch:{},alert:record,reason:record,date:{year:1841,month:0,monthEnd:true}};
}
execFileSync('dotnet',['build','-c','Release','--nologo'],{cwd:import.meta.dirname,stdio:'inherit'});
const worker=spawn('dotnet',['bin/Release/net8.0/InstitutionOrderChecks.dll',dir],{cwd:import.meta.dirname,stdio:['pipe','pipe','inherit']});
const closed=once(worker,'close');
const lines=createInterface({input:worker.stdout})[Symbol.asyncIterator]();

async function drive(g,map) {
  let step=g.next();
  while(!step.done) {
    const {packet,phase}=step.value;
    assert.ok(['institutionOrders'].includes(phase));
    worker.stdin.write(JSON.stringify({...packet,map,phase})+'\n');
    step=g.next(JSON.parse((await lines.next()).value));
  }
  return step.value;
}


const kinds=['set_schools','set_workplace_safety','set_health','set_social_security','set_police','set_home_affairs'];
const mirror=['education',null,'healthSystem','poorRelief','policing','internalSecurity'];
const keys=['schools','workplace','health','socsec','police','home_affairs'];

function fixture(t,mode,i) {
  const n=t.nations.rows.length;
  const w={dims:{nNations:n},nations:{},politics:{law:new Int8Array(n*NLG)},progress:{eduLaw:new Int8Array(n).fill(1)}};
  for(const key of mirror) if(key) w.nations[key]=new Int8Array(n).fill(1);
  w.politics.law[L.WORKING_HOURS]=1;
  for(const key of mirror) if(key) w.nations[key][1]=0;
  if(mode==='legacy') delete w.nations.education;
  if(mode==='disabled') {
    for(const key of mirror) if(key) w.nations[key][0]=0;
    w.politics.law[L.WORKING_HOURS]=0;
  }
  if(mode==='all') w.nations.policing[0]=2;
  if(t.techs&&mode!=='legacy') {
    const T=t.techs.rows.length;
    w.nations.tech=new Uint8Array(n*T);
    if(mode!=='minimum') w.nations.tech.fill(1);
    if(mode==='limited') for(const id of ['S-HE4','S-HE6','S-PT4','S-ID7','S-SEC2','S-ST6','S-AD7']) {
      const idx=t.techs.index.get(id);
      assert.notEqual(idx,undefined,id);
      w.nations.tech[idx]=0;
    }
  }
  if(['old','disabled','limited','malformed'].includes(mode)) {
    const s={level:Array(n).fill(9),size:Array(n).fill(3.14159),effects:[9,4]};
    if(mode==='malformed'&&i<4) s.level.pop();
    if(i<4) w[keys[i]]=s;
    else w.security={[keys[i]]:s};
  }
  return w;
}

try {
  for(const map of ['aurelith','test5','earth']) {
    const tables=JSON.parse(read(map+'.runtime.json'));
    for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
    let checks=0,alerts=0;
    for(let i=0;i<kinds.length;i++) for(const mode of ['all','limited','minimum','disabled','old','legacy','malformed']) {
      const w=fixture(tables,mode,i);
      const a=context(w,tables), b=context(structuredClone(w),tables);
      const id=tables.nations.rows[0].id;
      const cases=[['missing',1],[0,1],[null,2],[id,1.5],[id,'2'],[id,null],[id,false],
        [id,undefined],[id,{}],[id,[1]],[id,-1],[id,6],[id,0],[id,1],[id,2],[id,3],[id,4],[id,5]];
      for(const [nation,level] of cases) {
        const cmd={kind:kinds[i],nation,args:level===undefined?null:{level}};
        const prev=a.events.length;
        COMMANDS[cmd.kind](b,cmd);
        await drive(institutionOrders(a,cmd),map);
        assert.deepEqual(a.events,b.events);
        assert.deepEqual(a.world,b.world);
        if(nation!==id) assert.equal(a.events.at(-1).code,'unknown_nation');
        if(mode==='all'&&level===5&&nation===id) assert.equal(a.events.length,prev);
        checks++;alerts+=a.events.length-prev;
      }
    }
    console.log(map,checks,'orders matched,',alerts,'ordered alerts matched');
  }
} finally {
  worker.stdin.end();
  await closed;
}
