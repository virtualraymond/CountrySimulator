import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {MAPS} from '../../ui/session.js';
import {loadTables} from '../../data/load.js';
import {createSim,runWeek} from '../../core/tick.js';
import {candidates} from '../../core/finance/investment.js';
import {makeEnvelope} from '../../saves/envelope.js';

function compare(x,y,path) {
  if (x===y) return;
  if (typeof x==='object' && x && y && typeof y==='object') {
    for (const k of new Set([...Object.keys(x),...Object.keys(y)])) compare(x[k],y[k],path+'.'+k);
    return;
  }
  throw Error(path+' browser='+x+' native='+y);
}
for(const {id,tables,map} of MAPS) {
  if(process.argv[5] && process.argv[5]!==id) continue;
  const loaded=await loadTables([tables,map].map(p=>new URL('../../'+p,import.meta.url)));
  const sim=createSim({tables:loaded.tables,tablesHash:loaded.hash,seed:'1'});
  for(let i=0;i<Number(process.argv[4]??0);i++) runWeek(sim);
  const n=0;
  if(process.argv.includes("--retool")) {
    const b=sim.world.buildings.findIndex(x=>!x.plot && sim.world.states.nation[x.state]===n);
    const {state,type,method}=sim.world.buildings[b];
    sim.world.sites.push({state,type,size:1,retool:{b,method}});
  }
  const input=JSON.stringify(makeEnvelope(sim,{gameVersion:'test'}));
  const rows=candidates(sim,n,n,null,true);
  const details=JSON.parse(JSON.stringify(rows.map(c=>c.detail?.()??null)));
  const before=JSON.parse(JSON.stringify(rows));
  const c=rows[0];
  if(c?.reprice){
    c.book.add(c.state,c.type,1);
    for(const x of rows.slice(1)) if(x.reprice && x.book===c.book && [...c.keys].some(k=>x.keys.has(k))) x.reprice();
  }
  const native=JSON.parse(execFileSync('dotnet',[process.argv[3]??join(import.meta.dirname,'bin/Release/net8.0/NativeCandidateChecks.dll'),process.argv[2],id,String(n)],{input,encoding:'utf8',maxBuffer:512*1024*1024}),
    (_,v)=>v==='Infinity'||v==='-Infinity'||v==='NaN'?null:v);
  compare(details,native.details,id+".details");
  compare(before,native.before,id+'.opening');
  compare(JSON.parse(JSON.stringify(rows)),native.after,id+'.queued');
  console.log(id,rows.length,'candidate valuations matched before and after queuing');
}
