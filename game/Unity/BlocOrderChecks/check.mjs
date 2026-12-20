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
import {gunzipSync} from 'node:zlib';
const {decodeValue}=await import('../../saves/codec.js');
const {COMMANDS}=await import('../../core/commands/index.js');
const {blocOrders}=await import('../Tools/views/bloc-orders.mjs');
const {NLG,L}=await import('../../core/politics/consts.js');
const {syncUnion}=await import('../../core/politics/blocs.js');
const {lawInfo,lawRow}=await import('../../core/politics/laws.js');
const {createRng}=await import('../../core/rng.js');
hooks.deregister();

function context(world,tables) {
  const events=[], record=e=>events.push(e);
  return {world,tables,events,rng:createRng(334),scratch:{},alert:record,reason:record,date:{year:1841,month:0,monthEnd:true}};
}
execFileSync('dotnet',['build','-c','Release','--nologo'],{cwd:import.meta.dirname,stdio:'inherit'});
const worker=spawn('dotnet',['bin/Release/net8.0/BlocOrderChecks.dll',dir],{cwd:import.meta.dirname,stdio:['pipe','pipe','inherit']});
const closed=once(worker,'close');
const lines=createInterface({input:worker.stdout})[Symbol.asyncIterator]();

async function drive(g,map) {
  let step=g.next();
  while(!step.done) {
    const {packet,phase}=step.value;
    assert.ok(['blocOrders'].includes(phase));
    worker.stdin.write(JSON.stringify({...packet,map,phase})+'\n');
    step=g.next(JSON.parse((await lines.next()).value));
  }
  return step.value;
}


try {
  const map='aurelith';
  const tables=JSON.parse(read(map+'.runtime.json'));
  for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const base=decodeValue(JSON.parse(gunzipSync(read(map+'.opening.gz'))).state);
  const N=base.dims.nNations, ids=base.diplo.ids;
  base.week=208; base.households.pop.fill(1);
  base.nations.par.fill(1);base.nations.outputYear.fill(100);base.nations.outputYear[0]=1000;
  base.nations.tech.fill(1);
  const d=base.diplo,p=base.politics;
  d.rank=new Int8Array(N).fill(4);d.rank[0]=6;
  d.blocCooldown.fill(104);d.leverage.fill(0);
  d.leverage[1]=1000;d.leverage[2]=1000;
  d.impose=[];d.imposeCool=[];
  p.law[L.IMMIGRATION]=1;p.law[L.EDUCATION]=1;p.law[NLG+L.EDUCATION]=0;
  const bloc={leader:0,members:[0,1],joined:{0:0,1:0},mandates:2,cohesion:75,principleWeek:195,
    principles:{advanced_research:1,transport:2},groupWeek:{transport:195},free:0,mandateProgress:0,formed:0};
  const demand={leader:0,target:1,lg:L.EDUCATION,step:1,start:180,stage:'open',enacted:0};
  const errors=new Set(),success=new Set(),acts=new Set();
  let checks=0;
  const a=context(structuredClone(base),tables), e=context(structuredClone(base),tables);
  async function check(kind,n,args={},opt={}) {
    for(const ctx of [a,e]) {
      const w=ctx.world;
      w.nations.outputYear.set(base.nations.outputYear);
      w.diplo=structuredClone(d);w.politics=structuredClone(p);w.events=structuredClone(base.events);
      w.setup.player=opt.player??1;
      w.diplo.blocs=opt.empty?[]:[structuredClone(bloc)];
      opt.pre?.(w,w.diplo,w.diplo.blocs[0],w.politics);
      syncUnion(w.diplo);
      ctx.scratch={prod:true};
    }
    const cmd={kind,nation:ids[n]??'missing',args},start=a.events.length;
    COMMANDS[kind](e,cmd);
    await drive(blocOrders(a,cmd),map);
    assert.deepEqual(a.events,e.events);
    assert.deepEqual(a.scratch,e.scratch);
    assert.deepEqual(a.rng.getState(),e.rng.getState());
    assert.deepEqual(a.world.diplo,e.world.diplo);
    assert.deepEqual(a.world.politics,e.world.politics);
    assert.deepEqual(a.world.events,e.world.events);
    const events=a.events.slice(start), code=events.find(x=>x.kind==='command-rejected')?.code;
    if(code) errors.add(code);else success.add(kind);
    if(opt.ok) assert.equal(code,undefined,kind+' '+JSON.stringify(args));
    for(const ev of events) acts.add(ev.act??ev.event);
    checks++;
  }
  const kinds=['formBloc','inviteToBloc','askToJoin','leaveBloc','adoptPrinciple','changePrinciple','imposeLaw','imposeAnswer'];
  for(const kind of kinds) {
    await check(kind,-1);
    await check(kind,0,{}, {pre:w=>{delete w.politics;}});
    await check(kind,0);
  }
  await check('formBloc',0,{}, {empty:true,ok:true});
  await check('formBloc',2);
  await check('formBloc',N-1);
  await check('formBloc',0,{}, {empty:true,pre:(w,D)=>D.blocCooldown[0]++});
  for(const kind of ['inviteToBloc','askToJoin']) {
    const send=(l,m,opt)=>kind==='inviteToBloc'?check(kind,l,{target:ids[m]},opt):check(kind,m,{leader:ids[l]},opt);
    await send(0,0);
    await send(0,1);
    await send(0,N-1);
    await send(1,2);
    await send(0,2,{pre:(w,D)=>D.leverage[2]=0});
    await send(0,2,{pre:(w,D)=>D.declined.push({leader:0,target:2,week:105})});
    await send(0,2,{ok:true,player:kind==='inviteToBloc'?2:0});
    await send(0,2,{ok:true,pre:(w,D,b)=>b.cohesion=5});
    await send(0,2,{ok:true,pre:(w,D,b)=>b.cohesion=95});
    await send(0,2,{pre:(w,D)=>{D.blocs.push({leader:3,members:[3]});D.leverage[3*N+2]=801;}});
    await send(0,2,{pre:w=>w.nations.outputYear[2]=2000});
  }
  await check('leaveBloc',2);
  await check('leaveBloc',1,{}, {pre:(w,D,b)=>b.joined[1]=183});
  await check('leaveBloc',1);
  await check('leaveBloc',1,{}, {ok:true,pre:(w,D)=>D.leverage[1]=0});
  const adopt=(group,pre,ok)=>check('adoptPrinciple',0,{group},{pre,ok});
  await adopt('bogus');
  await adopt('market_unification');
  await adopt('transport',(w,D,b)=>b.principles.transport=3);
  await adopt('transport',null,true);
  await adopt('construction',(w,D,b)=>Object.assign(b.principles,{food_standardization:1,external_trade:1}));
  await adopt('construction',(w,D,b)=>b.principleWeek++);
  await adopt('construction',(w,D,b)=>b.mandates=0);
  await adopt('construction',(w,D,b)=>Object.assign(b,{free:1,mandates:0,principleWeek:207}),true);
  await adopt('freedom_of_movement',(w,D,b,P)=>P.law[L.IMMIGRATION]=0);
  const swap=(group,into,pre,ok)=>check('changePrinciple',0,{group,into},{pre,ok});
  await swap('transport',1);
  await swap('transport','bad');
  await swap('construction',null);
  await swap('transport','advanced_research');
  await swap('transport','construction',(w,D,b)=>b.groupWeek.transport++);
  await swap('transport','market_unification');
  await swap('transport','freedom_of_movement',(w,D,b,P)=>P.law[L.IMMIGRATION]=0);
  await swap('transport',null,(w,D,b)=>b.mandates=0);
  await swap('transport',null,null,true);
  await swap('transport','construction',null,true);
  const impose=(pre,player=1,ok)=>check('imposeLaw',0,{target:ids[1]},{pre,player,ok});
  await check('imposeLaw',0,{target:ids[0]});
  await check('imposeLaw',0,{target:ids[2]});
  await impose((w,D,b)=>delete b.principles.advanced_research);
  await impose((w,D,b,P)=>P.law[NLG+L.EDUCATION]=1);
  await impose((w,D)=>D.impose.push({...demand}));
  await impose((w,D)=>D.imposeCool.push({nation:1,until:209}));
  await impose((w,D,b,P)=>{P.law[L.EDUCATION]=0;P.law[NLG+L.EDUCATION]=1;});
  await impose(null,1,true);
  await impose(null,2,true);
  const respond=(choice,pre,ok)=>check('imposeAnswer',1,{choice},{pre:(w,D,b,P)=>{
    D.impose.push({...demand});pre?.(w,D,b,P);
  },ok});
  await respond('bad');
  await respond('refuse',(w,D)=>D.impose[0].stage='ask');
  await respond('enact',(w,D,b,P)=>P.campaign[1]={lg:L.EDUCATION,target:1});
  await respond('enact',(w,D,b,P)=>{const info=lawInfo(tables);P.lockUntil[info.nL+lawRow(info,L.EDUCATION,1)]=209;});
  await respond('enact',(w,D,b,P)=>P.campaign[1]={lg:'tax:income',target:1,checks:0},true);
  await respond('enact',null,true);
  await respond('refuse',null,true);
  assert.deepEqual(a.world,e.world);
  assert.equal(success.size,kinds.length);
  for(const act of ['bloc_disband','bloc_leave','bloc_form','BLOC_INVITE','BLOC_ASK','BLOC_IMPOSE','bloc_joined',
    'bloc_invite_declined','bloc_joined_invited','bloc_ask_declined','bloc_principle_upgraded','bloc_principle_added',
    'bloc_principle_removed','bloc_principle_swapped','impose_enact','impose_refused']) assert.ok(acts.has(act),act);
  for(const code of ['unknown_nation','politics','bad_args','in_bloc','minor','cooldown','declined','leverage','not_leader',
    'decentralized','member','gdp','self','not_member','unknown','identity','maxed','too_many','closed_borders','mandates',
    'not_held','held','principle','same_law','pending','gate','none','enacting','locked']) assert.ok(errors.has(code),code);
  console.log(checks,'orders,',success.size,'successful command kinds,',errors.size,'rejection codes, exact state and ordered callbacks matched');
} finally {
  worker.stdin.end();
  await closed;
}
