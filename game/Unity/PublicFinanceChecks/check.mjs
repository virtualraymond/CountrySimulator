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

const dll=process.env.LEDGER_FISCAL_DLL??fileURLToPath(new URL('./bin/Release/net8.0/PublicFinanceChecks.dll',import.meta.url));
function compare(a,b,key) {
  if (isDeepStrictEqual(a,b)) return;
  if(a && b && typeof a==='object' && typeof b==='object')
    for (const k of new Set([...Object.keys(a),...Object.keys(b)])) compare(a[k],b[k],key+'.'+k);
  if(key.endsWith(".b64")) {const l=Buffer.from(a,"base64"),r=Buffer.from(b,"base64");for(let i=0;i+8<=l.length;i+=8) if(l.readDoubleLE(i)!==r.readDoubleLE(i)) throw Error(key+" ["+i/8+"] "+l.readDoubleLE(i)+" vs "+r.readDoubleLE(i));}
  throw Error(key+' expected '+String(a).slice(0,80)+' got '+String(b).slice(0,80));
}
const maps=process.argv.includes('--test5')?['test5']:['test5','aurelith'];
for (const map of MAPS.filter(m=>maps.includes(m.id))) {
  const sources=[map.tables,map.map].map(path=>new URL('../../'+path,import.meta.url));
  const {tables,hash}=await loadTables(sources);
  const raw=Object.assign({},...(await Promise.all(sources.map(loadSource))).map(s=>s.raw));
  for (const key in raw) raw[key].rows=tables[key].rows;
  const quick=process.argv.includes("--warmup")||process.argv.includes("--weekly");
  for(const week of quick?[0,2]:process.argv.includes("--close")?[3,51]:[0,2,3,51]) {
    const sim=createSim({tables,tablesHash:hash,seed:'fiscal'});
    const {world:w}=sim;
    w.week=week; if(process.argv.includes("--warmup")) w.fin.on=false;
    if(week===2) {
      w.nations.poorRelief[0]=2;
      w.fiscal.projects=[{nation:w.states.nation[0],state:0,kind:'levee',weeks:1,cost:5,perWeek:5}];
      w.fiscal.worksAutoPause[0]=1;
      w.nations.treasury[0]=0;
    }
    if(week===51 || week===2) {
      w.fiscal.govLoans=[{id:1,lender:1,borrower:0,pending:12,owed:0,orig:0,rate:0,months:36,start:-1,missed:0}];
      const b=w.buildings.find(x=>x.ownerType===3 && !x.closed && !x.plot);
      const nation=w.states.nation[b.state];
      b.acct.revenue=50;
      b.acct.profit=-2;
      b.subsidyOrder=true;
      w.fiscal.nudges=[{kind:"licence",nation,type:b.type,rate:.01,until:52},
        {kind:"guarantee",nation,building:b.id,until:52}];
    }
    if(map.id==='test5' && week===51) {
      const [licence,guarantee]=w.fiscal.nudges;
      w.fiscal.nudges.unshift({...guarantee},{...licence,rate:.02});
      w.fiscal.nudges.push({...guarantee,building:'absent'},{...licence,until:week});
      for(const [id,face,rate] of [[9,10,.06],[7,10,.06],[8,0,.09],[6,20,.02]])
        w.credit.bonds.push({id,issuer:0,holder:0,holderType:'owners',face,rate,start:0,term:0});
      w.nations.debt[0]+=40;
      w.nations.treasury[0]+=10000;
      w.fiscal.auto[0]=0; w.fiscal.pace[0]=.25; w.fiscal.repayOrder[0]=5;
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
