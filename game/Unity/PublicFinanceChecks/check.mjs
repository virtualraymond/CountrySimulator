import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { MAPS } from '../../ui/session.js';
import { loadTables, loadSource } from '../../data/load.js';
import { nativeParameters, orderedValue } from '../Tools/native-data.mjs';
import { createSim } from '../../core/tick.js';
import { dateOf } from '../../core/state.js';
import { fiscalWeekly } from '../../core/fiscal/index.js';
import { makeEnvelope } from '../../saves/envelope.js';

const dll=process.argv[2]??fileURLToPath(new URL('./bin/Release/net8.0/PublicFinanceChecks.dll',import.meta.url));
function compare(a,b,key) {
  if (isDeepStrictEqual(a,b)) return;
  if(a && b && typeof a==='object' && typeof b==='object')
    for (const k of new Set([...Object.keys(a),...Object.keys(b)])) compare(a[k],b[k],key+'.'+k);
  if(key.endsWith(".b64")) {const l=Buffer.from(a,"base64"),r=Buffer.from(b,"base64");for(let i=0;i+8<=l.length;i+=8) if(l.readDoubleLE(i)!==r.readDoubleLE(i)) throw Error(key+" ["+i/8+"] "+l.readDoubleLE(i)+" vs "+r.readDoubleLE(i));}
  throw Error(key+' expected '+String(a).slice(0,80)+' got '+String(b).slice(0,80));
}
for (const map of MAPS.filter(m=>['test5','aurelith'].includes(m.id))) {
  const sources=[map.tables,map.map].map(path=>new URL('../../'+path,import.meta.url));
  const {tables,hash}=await loadTables(sources);
  const raw=Object.assign({},...(await Promise.all(sources.map(loadSource))).map(s=>s.raw));
  for (const key in raw) raw[key].rows=tables[key].rows;
  for(const week of process.argv.includes("--warmup")?[0,2]:[0,2,3,51]) {
    const sim=createSim({tables,tablesHash:hash,seed:'fiscal'});
    const {world:w}=sim;
    w.week=week; if(process.argv.includes("--warmup")) w.fin.on=false;
    if(week===2) {
      w.nations.poorRelief[0]=2;
      w.fiscal.projects=[{nation:w.states.nation[0],state:0,kind:'levee',weeks:1,cost:5,perWeek:5}];
      w.fiscal.worksAutoPause[0]=1;
      w.nations.treasury[0]=0;
    }
    const input=JSON.stringify(raw)+'\n'+JSON.stringify(nativeParameters(tables),orderedValue)+'\n'+JSON.stringify(makeEnvelope(sim))+'\n';
    const effects=[];
    fiscalWeekly({...sim,date:dateOf(week,w.startYear),scratch:{},reason:r=>effects.push({week,...r}),alert:r=>w.alerts.push({week,...r})});
    const result=spawnSync('dotnet',[dll],{input,encoding:'utf8',maxBuffer:256*1024*1024,windowsHide:true});
    if(result.status!==0) throw Error(result.stderr||String(result.error));
    const [state,reasons]=result.stdout.trim().split(/\r?\n/).map(s=>JSON.parse(s));
    compare(JSON.parse(JSON.stringify(makeEnvelope(sim))).state,state.state,'world');
    compare(effects,reasons,'reasons');
    console.log(map.id,week,'fiscal state and reasons match');
  }
}
