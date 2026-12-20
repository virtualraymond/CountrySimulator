import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { L, NLG } from '../../core/politics/consts.js';

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const view=pathToFileURL(resolve(content,'Runtime/views/bloc-desk.mjs')).href;
const browser=new URL('../../core/ai/blocs.js?desk-test',import.meta.url).href;
await import('../../core/stages/politics.js');
await import(pathToFileURL(resolve(content,'Runtime/core/stages/politics.js')));
// Supply controlled values at the shared player-check boundary. This lets us
// exercise equal scores, conflicting checks and post-command observations.
const shared=String.raw`
  export const blocOf=(d,n)=>d.blocs.find(b=>b.members.includes(n));
  export const blocLed=(d,n)=>d.blocs.find(b=>b.leader===n);
  export const checkForm=ctx=>!ctx.world.form;
  export const checkLeave=ctx=>ctx.world.lock;
  export const checkInvite=(ctx,n,t)=>!ctx.world.invites[t]||ctx.world.closed===t;
  export const checkAsk=(ctx,n,t)=>!ctx.world.leaders[t];
  export const checkImpose=(ctx,n,t)=>ctx.world.blocked===t;
  export const chance=(w,tables,t)=>w.chance[t];
  export const advantage=(w,tables,n,t)=>w.invites[t]?.adv;
  export const inviteScore=(w,tables,n,t)=>({score:t===0?w.leaders[n]?.invite??w.score:w.invites[t].score,
    advantage:advantage(w,tables,n,t),parts:{leverage:-23,bloc:1,own:-5}});
  export const askScore=(w,tables,n,t)=>({score:w.leaders[n].ask});
  export const swapPick=ctx=>ctx.world.swap;
  export const bestPrinciple=ctx=>ctx.world.pick;
`;
const hook=registerHooks({
  resolve(spec,ctx,next) {
    if ([view,browser].includes(ctx.parentURL) && /politics\/(blocs|imposition)\.js$/.test(spec))
      return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(shared)};
    return next(spec,ctx);
  }
});
const {run}=await import(browser);
const {blocDesk}=await import(view);
hook.deregister();
const actualHook=registerHooks({
  resolve(spec,ctx,next) {
    if (spec===view+'?actual') return {shortCircuit:true,url:spec};
    return next(spec,ctx);
  },
  load(url,ctx,next) { return next(url===view+'?actual'?view:url,ctx); }
});
const actual=await import(view+'?actual');
actualHook.deregister();
const reference=await import('../../core/ai/blocs.js');

function dotnet(args,input) {
  const result=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input});
  if (result.error) throw result.error;
  if (result.status) throw Error(result.stdout+result.stderr);
  return result.stdout.trim();
}
function fixture(mode) {
  const count=10, tables={nations:{rows:Array.from({length:count},(_,n)=>({id:'nation'+n}))}};
  if (mode==='unclaimed') tables.nations.rows[0].playable=false;
  const leader={leader:0,members:[0,3,4,5],mandates:1,free:0};
  const world={week:899,dims:{nNations:count},setup:{player:1},politics:{law:new Uint8Array(count*NLG)},
    ai:{isAI:[1,0,1,1,1,1,1,1,0,1],recent:[[]]},diplo:{blocs:[leader]},
    invites:{1:{score:10,adv:200},2:{score:20,adv:400},6:{score:100,adv:400},
      7:{score:9,adv:500},8:{score:90,adv:900},9:{score:21,adv:300}},
    chance:{3:.199,4:.20,5:.90},leaders:{},pick:{group:'research',weight:120}};
  world.politics.law[L.EDUCATION]=2;
  if (mode==='noPolitics') delete world.politics;
  if (mode==='noDiplomacy') delete world.diplo;
  if (mode==='form') { world.diplo.blocs=[]; world.form=true; }
  if (mode==='blocked') world.blocked=4;
  if (mode==='educated') world.politics.law[4*NLG+L.EDUCATION]=1;
  if (mode==='free') { leader.free=1; leader.mandates=0; }
  if (mode==='noPick') leader.mandates=0;
  if (mode.startsWith('swap')) world.swap={group:'trade',into:'health',weight:23,held:9};
  if (mode.startsWith('leave')) {
    world.diplo.blocs=[{leader:1,members:[1,0]}];
    world.score=mode==='leaveZero'?0:-1; world.lock=mode==='leaveLocked';
  }
  if (mode.startsWith('ask')) {
    world.diplo.blocs=[1,2,3,4,8].map(leader=>({leader,members:[leader]}));
    world.leaders={1:{ask:-5,invite:mode==='askHuman'?51:10},2:{ask:10,invite:50},3:{ask:15,invite:50},
      4:{ask:9,invite:100},8:{ask:100,invite:200}};
    if (mode==='askNone') world.leaders={1:{ask:100,invite:9}};
  }
  if (mode.startsWith('real')) {
    world.dims.nStates=0; world.dims.nGoods=0; world.buildings=[];
    world.nations={outputYear:[100,4,4,4,4,4,4,4,4,4]};
    leader.mandates=0; leader.cohesion=mode==='realLeave'?5:90;
    leader.members=mode==='realLeave'?[1,0]:[0];
    leader.joined=[50,50];
    if (mode==='realLeave') leader.leader=1;
    Object.assign(world.diplo,{agree:new Uint8Array(100),declined:[],leverage:new Float64Array(100)});
    if (mode==='realInvite') world.diplo.leverage.set([0,950,970,940,400,2,970,650,800,200]);
  }
  const events=[],handlers=Object.fromEntries(['leaveBloc','formBloc','changePrinciple','adoptPrinciple',
    'inviteToBloc','imposeLaw','askToJoin'].map(k=>[k,true]));
  if (mode==='swapMissing') delete handlers.changePrinciple;
  if (mode==='noImpose') delete handlers.imposeLaw;
  const ctx={tables,world,handlers,reason:r=>events.push(r),issue:cmd=>{
    events.push(cmd);
    if (cmd.kind==='adoptPrinciple' || cmd.kind==='changePrinciple') {
      if (leader.free) leader.free--; else leader.mandates--;
      world.closed=9;
    }
  }};
  if (mode==='noIssue') delete ctx.issue;
  return {ctx,events};
}

dotnet(['build','-c','Release']);
const modes=['realInvite','realLeave','unclaimed','noPolitics','noDiplomacy','form','blocked','educated','free','noPick','swap',
  'swapMissing','leave','leaveZero','leaveLocked','ask','askHuman','askNone','noImpose','noIssue','normal'];
const trials=modes.map(mode=>{
  const f=fixture(mode), expected=fixture(mode), units=(mode.startsWith('real')?reference.run:run)(expected.ctx,0);
  const gen=(mode.startsWith('real')?actual.blocDesk:blocDesk)(f.ctx,0);
  return {mode,f,expected,units,gen,next:gen.next()};
});
let commands=0;
for (let stage=0;stage<2;stage++) {
  const current=trials.filter(t=>!t.next.done);
  const input=current.map(t=>{
    assert.equal(t.next.value.phase,'blocDesk');
    return JSON.stringify(t.next.value.packet);
  }).join('\n');
  const results=dotnet(['bin/Release/net8.0/BlocDeskChecks.dll'],input).split(/\r?\n/);
  assert.equal(results.length,current.length);
  current.forEach((t,i)=>{t.next=t.gen.next(JSON.parse(results[i]));});
}
for (const {mode,f,expected,units,next} of trials) {
  assert.deepEqual(next,{done:true,value:units},mode);
  if (mode.startsWith('real')) assert.ok(expected.events.length>0,mode);
  assert.deepEqual(f.events,expected.events,mode);
  assert.deepEqual(f.ctx.world,expected.ctx.world,mode);
  commands+=f.events.filter(e=>e.src==='ai').length;
}
console.log('BlocDeskChecks:',trials.length,'fixtures,',commands,'ordered commands and reasons matched.');
