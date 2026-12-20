import { execFileSync } from 'node:child_process';
import { deepStrictEqual, ok } from 'node:assert';
import { resolve, join } from 'node:path';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadTables } from '../../data/load.js';
import { encodeValue, decodeValue } from '../../saves/codec.js';
import { dateOf } from '../../core/state.js';
import { createRng, restoreRng } from '../../core/rng.js';
import { initCards } from '../../core/events/cards.js';
import { goodKinds, initHarvest, harvestWeek } from '../../core/events/harvest.js';

const dir = resolve(process.argv[2] ?? join(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {tables} = await loadTables(['tables','aurelith'].map(s => pathToFileURL(resolve(import.meta.dirname, '../../data',s))));
const {ids, format, gameVersion, saveVersion, tablesHash} = JSON.parse(readFileSync(join(dir,'ch1.json'),'utf8'));
const S=ids.states.length, G=ids.goods.length, N=ids.nations.length;
const crop=goodKinds(tables).indexOf(1);
const make=(n,f)=>Float64Array.from({length:n},(_,i)=>f(i));
const {productionInputs,installProduction}=await import(pathToFileURL(join(dir,'Runtime/week.mjs')));
const fixtures=[], expected=[], acts=new Set(), cards=new Set();
function check(seed,week,edit=()=>{}) {
  const rng=createRng(seed);
  rng.stream('other').next();
  if (seed.endsWith('1')) rng.stream('harvest').next();
  const world={week,startYear:1836,dims:{nStates:S,nGoods:G,nNations:N},alerts:[],setup:{player:0},
    politics:{eventsOff:0},ai:{},fin:{},banks:{conf:make(N,i=>i===0?17:i===1?22:90)},
    states:{nation:Int32Array.from({length:S},(_,i)=>i%N)},
    nations:{internalSecurity:new Uint8Array(N).fill(1)},
    security:{home_affairs:{size:Array.from({length:N},(_,n)=>n/3)}},
    households:{pop:make(S,i=>i-2)},stocks:{qty:make(S*G,i=>Math.floor(i/G)%3===0?1:0)},
    flows:{made:make(S*G,i=>Math.floor(i/G)%3===1?1:0)},mods:{output:make(S*G,i=>.75+i%5/10)},
    fiscal:{levee:Uint8Array.from({length:S},(_,s)=>s%3===0),irrigation:new Uint8Array(S).fill(1)}};
  initCards(world);
  initHarvest(world,tables);
  const h=world.harvest;
  h.mult.fill(.95);
  h.mult[crop]=0;
  edit(world,h);
  const saved=rng.getState();
  fixtures.push(JSON.stringify({ids,format,gameVersion,saveVersion,tablesHash,week,seed,rng:saved,state:encodeValue(world),inbox:[]}));
  const reasons=[], resumed=restoreRng(saved);
  harvestWeek({world,tables,rng:resumed,date:dateOf(week,world.startYear),
    reason:r=>reasons.push({week,...r}),alert:a=>world.alerts.push({week,...a})});
  reasons.forEach(r=>acts.add(r.act));
  world.events.cards.forEach(c=>cards.add(c.event));
  expected.push({world:encodeValue(world),reasons,streams:resumed.getState().streams});
}

check('off',13,(_,h)=>h.on=0);
check('empty',13,w=>delete w.harvest);
check('other',14);
check('january',0);
check('stale',30);
check('first',13);
check('silent',13,w=>w.politics={});
check('active',13,(w,h)=>{h.blightGood=crop; h.blightUntil=1840;delete w.security;delete w.fiscal;});
check('expired',13,(w,h)=>{h.blightGood=crop;h.blightUntil=1836;delete w.politics;delete w.ai;});
for(let i=0;i<24;i++)check('draw'+i,65,(w,h)=>{
  h.year=1836;h.regime=i%3;h.runYears=1;
  w.events.cardsYear.fill(6);
  if(i%2) w.events.capYear=1837;
});
for(let i=0;i<1000 && !cards.has('H03');i++) {
  const r=createRng('blight'+i).stream('harvest');
  if (String(i).endsWith('1')) r.next();
  for(let j=0;j<7+S;j++) r.normal();
  if(r.chance(.04)) check('blight'+i,13);
}
for(const mode of ['confidence','capped','auto','no-pop','no-finance','healthy','disabled']) check(mode,30,(w,h)=>{
  h.year=1836;h.q.fill(.73);h.q[0]=.8;h.q[1]=.95;h.q[2]=1.03;
  if(mode==='capped') w.events.cardsYear.fill(6);
  if(mode==='auto') delete w.ai;
  if(mode==='no-pop') w.households.pop.fill(0);
  if(mode==='no-finance') delete w.fin;
  if(mode==='healthy') h.q.fill(.96);
  if(mode==='disabled') w.politics.eventsOff=1;
});
for(const id of ['H01','H02','H03','H07','H08','H09']) ok(cards.has(id),id);
for(const act of ['regime','blight','flood','drought','frost','auto','quality','outlook','confidence']) ok(acts.has(act),act);
const opts={cwd:import.meta.dirname,encoding:'utf8'};
execFileSync('dotnet',['build','-c','Release','--nologo'],{...opts,stdio:'inherit'});
const lines=execFileSync('dotnet',['bin/Release/net8.0/HarvestChecks.dll',dir],
  {...opts,input:fixtures.join('\n')+'\n',maxBuffer:64*1024*1024}).trim().split(/\r?\n/);
deepStrictEqual(lines.length,expected.length);
for(const [i,line] of lines.entries()){
  const actual=JSON.parse(line), ref=expected[i];
  deepStrictEqual(actual.streams,ref.streams,'streams '+i);
  deepStrictEqual(actual.reasons,ref.reasons,'reasons '+i);
  deepStrictEqual(actual.world,ref.world,'save '+i);
}
console.log(lines.length,'isolated harvest fixtures matched encoded state, cards, alerts, reasons and RNG streams');
const packets=[];
for (const [i,line] of fixtures.entries()) {
  const {state,rng,week}=JSON.parse(line);
  if (week===0) continue;
  const world=decodeValue(state), reasons=[];
  const ctx={world,tables,rng:restoreRng(rng),date:dateOf(week,world.startYear),reason:r=>reasons.push(r)};
  const text=productionInputs(ctx);
  if (text) packets.push({i,ctx,text,reasons});
  else deepStrictEqual(state,expected[i].world);
}
const result=execFileSync('dotnet',['bin/Release/net8.0/HarvestChecks.dll',dir,'packet'],
  {...opts,input:packets.map(p=>p.text).join('\n')+'\n',maxBuffer:64*1024*1024}).trim().split(/\r?\n/);
deepStrictEqual(result.length,packets.length);
for(const [index,{i,ctx,reasons}] of packets.entries()) {
  installProduction(ctx,result[index]);
  deepStrictEqual(reasons,expected[i].reasons,'packet reasons '+i);
  deepStrictEqual(ctx.rng.getState().streams,expected[i].streams,'packet streams '+i);
  deepStrictEqual(encodeValue(ctx.world),expected[i].world,'packet world '+i);
}
console.log(result.length,'seasonal transfers matched the complete reference worlds');
