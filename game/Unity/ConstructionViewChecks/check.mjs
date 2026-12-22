import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {MAPS} from '../../ui/session.js';
import {loadTables} from '../../data/load.js';
import {createSim} from '../../core/tick.js';
import {loanRate} from '../../core/finance/banks.js';
import {serviceOf} from '../../core/finance/construction.js';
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
  const balances=[];
  for(let i=0;i<6;i++) {
    w.week=i;w.sites[0].age=i+1;w.sites[0].cpLast=i+1;
    // Construction records the weekly national columns at single precision.
    balances.push(w.nations.ownersCash[0]==null?null:Math.fround(w.nations.ownersCash[0]));
    recordWork(sim);
  }
  // The reference ranks candidates before quoting them. Zero lending room alone
  // still discounts long projects at the bank rate during that first sort.
  // Offset the domestic spread for the reader only, after saving the native input.
  w.banks?.room?.fill(0);
  const rate=-loanRate(0,w.banks?.conf?.[0]??60);
  w.central={...w.central,on:{...w.central?.on,0:1},rate:{...w.central?.rate,0:rate}};
  const expected=JSON.parse(JSON.stringify(construction(sim,0,true)));
  for(const row of expected.returns.ranking)if(row.funding)row.funding.loan=0;
  expected.pool.history=balances.slice(-52);
  if(w.week>0 && w.flows?.divPool!=null) expected.pool.reinvested=w.flows.divPool[0];
  // Both fixture sites are cancellable government projects. Resolve IDs after queue sorting.
  const noSupply=serviceOf(sim.tables)>=0 && w.services?.supply!=null &&
    expected.eff.offered===0 && expected.eff.made===0;
  for(const row of expected.sites) {
    const site=w.sites.find(s=>s.id===row.cancel.site);
    row.noPoints=noSupply && site.crewWeeks>0 && site.workDone<site.crewWeeks &&
      !site.retool && !site.stall && site.cpLast===0 && site.cpPostLast>0;
  }
  const actual=JSON.parse(execFileSync('dotnet',[join(import.meta.dirname,'bin/Release/net8.0/ConstructionViewChecks.dll'),root,id],
    {input,encoding:'utf8',maxBuffer:200*1024*1024}));
  compare(expected,actual,id);
  console.log(id,expected.states.length,'states matched, including project history and private returns');
}
