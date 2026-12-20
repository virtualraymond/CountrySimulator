import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { deepStrictEqual, equal } from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { sizeCentres } from '../../core/trade/centre.js';
import { moodOutputs, temperament } from '../../core/politics/groups.js';
import { roll } from '../../core/trade/book.js';

const dir=resolve(process.argv[2]);
const load=file=>import(pathToFileURL(resolve(dir,'Runtime',file)));
const {tradeMonth}=await load('views/trade-month.mjs');
const {DESKS,U_MAX}=await load('core/ai/index.js');
const opts={cwd:import.meta.dirname,encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024};
execFileSync('dotnet',['build','-c','Release'],opts);
const run=(name,packets)=>execFileSync('dotnet',['bin/Release/net8.0/Parity.dll',name],
  {...opts,input:packets.map(p=>JSON.stringify(p)).join('\n')+'\n'}).trim().split(/\r?\n/).map(x=>JSON.parse(x));

const calendars=Array.from({length:52},(_,week)=>({
  week,ai:[1,0,1,0,0,1,1,1,1,1,1,1,1,1],unclaimed:Array.from({length:14},(_,n)=>n===3),
  budget:Array(14).fill(1),build:Array(14).fill(1)
}));
run('deskCalendar',calendars).forEach(({jobs,unclaimed,budgets,works,limit},week)=>{
  const expected=[];
  calendars[week].ai.forEach((active,n)=>{
    if(active) for(const desk of DESKS) if(desk.due(week,n,{})) expected.push({n,desk:desk.id});
  });
  deepStrictEqual(jobs,expected);
  deepStrictEqual(unclaimed,[3]);
  deepStrictEqual(budgets,[1,4]);
  deepStrictEqual(works,[1,4].filter(n=>(n+week)%4===0));
  equal(limit,U_MAX);
});
const fixtures=[];
for(let month=0;month<12;month++) {
  const tables={buildings:{index:new Map([['trade_centre',0]])}};
  const values=n=>Float64Array.from({length:n},(_,i)=>i%3===1?0:(month+1)/(1+i));
  const book={month:values(37),ring:values(12*37),year:values(37)};
  const world={dims:{nStates:4},states:{nation:[0,0,1,1]},
    buildings:[0,1,2,3].map(state=>({state,type:'trade_centre',closed:state===3,capacity:1,built:1,levels:1})),
    trade:{routes:[{src:-1,dst:0,avg:5000},{src:0,dst:1,flow:4500},{src:2,dst:-1,avg:0,flow:2100}],
      book:month===2?undefined:book}};
  const ref=structuredClone(world);
  sizeCentres({world:ref,tables});
  roll(ref,month);
  const gen=tradeMonth({world,tables,date:{month}});
  fixtures.push({world,ref,gen,packet:gen.next().value.packet});
}
run('tradeMonth',fixtures.map(f=>f.packet)).forEach((result,i)=>{
  const {gen,world,ref}=fixtures[i];
  equal(gen.next(result).done,true);
  deepStrictEqual(world,ref);
});
const {politicalEffects}=await load('views/political-effects.mjs');
const politics=[];
for(let mode=0;mode<12;mode++) {
  const tables={nations:{rows:[{id:'a'},{id:'b'},{id:'c'}]}};
  const pin={nS:4,nP:2,heads:[0,0,10,50,20,5,0,0]};
  const col=f=>Array.from({length:24},(_,i)=>f(i));
  const p={clout:col(i=>(i+mode)%5),rank:col(i=>(i+mode)%3),mood:col(i=>(i+mode)%4-2),
    leader:col(i=>(i+mode)%2),unrest:[0,mode*10,85,99],boycott:[1,0,0],lead:[0,3,4],leadSince:[1,2,3],
    ruling:[-1,3,1],rulingSince:[2,3,1],temper:[-1,2,3],moodOut:new Float64Array(12),moodOffer:new Float64Array(12),
    mods:[{nation:1,field:'premiumAdd',add:.018,until:8},{nation:0,field:'investMult',mult:0,until:3}]};
  for(const key of ['investMult','confAdd','premiumAdd','farmTaxMult','researchMult','campaignCostMult']) p[key]=new Float64Array(3);
  function context() {
    const events=[];
    return {world:{politics:structuredClone(p),states:{nation:[0,0,1,-1]},week:mode},tables,events,
      reason:r=>events.push(r),alert:a=>events.push(a)};
  }
  const actual=context(), ref=context();
  for(let n=0;n<3;n++) moodOutputs(ref,pin,n);
  for(let n=0;n<3;n++) temperament(ref,n);
  const gen=politicalEffects(actual,pin);
  politics.push({gen,actual,ref,packet:gen.next().value.packet});
}
run('politicalEffects',politics.map(t=>t.packet)).forEach((result,i)=>{
  const {gen,actual,ref}=politics[i];
  equal(gen.next(result).done,true);
  deepStrictEqual(actual.world,ref.world);
  deepStrictEqual(actual.events,ref.events);
});
console.log('12 political effect fixtures matched');
const {politicalHistory}=await load('views/political-history.mjs');
const file=new URL('../../core/stages/politics.js',import.meta.url);
const stage=readFileSync(file,'utf8').replace(/from '([.][^']+)'/g,(_,path)=>"from '"+new URL(path,file).href+"'")
  .replace('calcWants(ctx, pin, n); drawLeaders(ctx, pin, n, false);','')+'\nexport {yearly,pushRings};';
const {yearly,pushRings}=await import('data:text/javascript;base64,'+Buffer.from(stage).toString('base64'));
const history=[];
for(let mode=0;mode<8;mode++) {
  const row=(size)=>Float64Array.from({length:size},(_,i)=>i/17);
  const tables={professions:{rows:[{id:'operatives'},{id:'hands'}]},goods:{index:new Map([['grain',0]])}};
  const pin={nS:4,nP:2,heads:[0,0,10,50,20,5,0,0],rw:row(8)};
  const p={grainYear:row(12),grainRing:row(240),grainPos:mode*8,grainN:mode,rwN:mode,rwYear:row(24),
    months:mode*11,rwHist:row(16),typeCls:{loom:2},profRing:row(72),worksRing:row(36)};
  const world={politics:p,states:{nation:[0,0,1,-1]},dims:{nStates:4,nNations:3,nGoods:1},markets:{price:row(4)},
    buildings:[{state:1,type:'loom',acct:{revenue:20,inputs:8,wages:6}},{state:1,type:'bank',acct:{revenue:1,inputs:4,wages:3}}]};
  const ref=structuredClone(world), weeks=mode%2?undefined:4;
  if(weeks) pushRings({world:ref,tables},pin,weeks);
  else yearly({world:ref,tables},pin);
  const gen=politicalHistory({world,tables},pin,weeks);
  history.push({world,ref,gen,packet:gen.next().value.packet});
}
run('politicalHistory',history.map(t=>t.packet)).forEach((result,i)=>{
  const {world,ref,gen}=history[i];
  equal(gen.next(result).done,true);
  deepStrictEqual(world,ref);
});
console.log('Eight year-end wage and monthly earnings histories matched');
console.log('52 weekly desk calendars and 12 trade centre and annual balance cases matched');
