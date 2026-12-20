import { execFileSync } from 'node:child_process';
import { deepStrictEqual, equal } from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { sizeCentres } from '../../core/trade/centre.js';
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
console.log('52 weekly desk calendars and 12 trade centre and annual balance cases matched');
