import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {MAPS} from '../../ui/session.js';
import {loadTables} from '../../data/load.js';
import {createSim} from '../../core/tick.js';
import {makeEnvelope} from '../../saves/envelope.js';
const root=process.argv[2];
const {recordWork,construction}=await import(pathToFileURL(join(root,'Runtime/views/construction.mjs')));
function compare(a,b,path) {
  if (a===b) return;
  if(a && b && typeof a==='object' && typeof b==='object') {
    for(const key of new Set([...Object.keys(a),...Object.keys(b)])) compare(a[key],b[key],path+'.'+key);
    return;
  }
  throw Error(path+' browser='+a+' native='+b);
}
for(const {id,tables,map} of MAPS.filter(x=>!process.argv[3]||x.id===process.argv[3])) {
  const loaded=await loadTables([tables,map].map(p=>new URL('../../'+p,import.meta.url)));
  const sim=createSim({tables:loaded.tables,tablesHash:loaded.hash,seed:'construction-check'});
  const w=sim.world;
  const state=w.states.nation.indexOf(0);
  w.sites=[0,1].map(i=>({id:i,state,ownerType:4,owner:0,purpose:'state',type:'construction',age:1,
    cash:100,crewWeeks:30,workDone:5,size:1,mat:{},got:{},payLast:15,cpLast:i===0?1:0}));
  const input=JSON.stringify(makeEnvelope(sim,{gameVersion:'test'}));
  for(let i=0;i<6;i++) {
    w.week=i;w.sites[0].age=i+1;w.sites[0].cpLast=i+1;
    recordWork(sim);
  }
  const expected=JSON.parse(JSON.stringify(construction(sim,0,true)));
  const actual=JSON.parse(execFileSync('dotnet',[join(import.meta.dirname,'bin/Release/net8.0/ConstructionViewChecks.dll'),root,id],
    {input,encoding:'utf8',maxBuffer:200*1024*1024}));
  compare(expected,actual,id);
  console.log(id,expected.states.length,'states matched, including project history and private returns');
}
