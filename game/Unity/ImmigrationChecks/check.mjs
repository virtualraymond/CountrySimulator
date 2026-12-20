import {execFileSync} from 'node:child_process';
import {deepStrictEqual,ok} from 'node:assert';
import {resolve,join} from 'node:path';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';
import {loadTables} from '../../data/load.js';
import {decodeValue} from '../../saves/codec.js';
import {meta} from '../../core/pop/state.js';
import {inflow} from '../../core/pop/abroad.js';
import {PORT_TYPE} from '../../core/trade/legs.js';
import {NCOL_FLOW,COL} from '../../core/pop/params.js';

const dir=resolve(process.argv[2] ?? join(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {tables}=await loadTables(['tables','aurelith'].map(s=>pathToFileURL(resolve(import.meta.dirname,'../../data',s))));
const code=readFileSync(new URL('../Tools/views/immigration.mjs',import.meta.url),'utf8')
  .replaceAll("'../core/","'"+new URL('../../core/',import.meta.url).href);
const {immigrationInputs,applyImmigration}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const opening=decodeValue(JSON.parse(gunzipSync(readFileSync(join(dir,'aurelith.opening.gz')))).state);
const fixtures=[],M=meta(tables),S=opening.dims.nStates,P=M.nP,G=S*P,R=M.nR,N=opening.dims.nNations;
const field=(n,f)=>Float64Array.from({length:n},(_,i)=>f(i));
const ports=tables.states.rows.map((row,t)=>row.seaZone?t:-1).filter(t=>t>=0);
function context(world){
  const reasons=[];
  return {world,tables,reasons,reason:r=>reasons.push(r)};
}
function fixture(label,year,edit=()=>{}){
  const w=structuredClone({dims:opening.dims,week:31,fin:true,
    states:{nation:opening.states.nation},nations:{ownersCash:opening.nations.ownersCash,par:opening.nations.par,
      immigration:opening.nations.immigration,landReform:opening.nations.landReform,goldNet:new Float64Array(N)},
    banks:{gold:opening.banks.gold,deposits:opening.banks.deposits},
    continent:{bullion:{silverPrice:1/15.5},overseas:{purse:field(R,()=>1e5)}},
    flows:{pop:new Float64Array(S*NCOL_FLOW),bankCross:new Float64Array(2*N)},
    buildings:ports.map((state,i)=>({state,type:PORT_TYPE,capacity:4,method:i%2?'steam':'sail'})),
    households:{cash:opening.households.cash,heads:opening.households.heads},
    politics:{headsPrev:opening.households.heads.slice(),rad:field(G,()=>.2),loy:field(G,()=>.3),fired:field(G,()=>.125)},
    pop:{nP:P,n:opening.pop.n,lit:opening.pop.lit,ref:{handWage:1.34},hungry:opening.pop.hungry,
      freeLand:field(S,i=>i%3),immNoted:field(N*R,i=>i%3===0?1:0),arrived:field(N*R,i=>i%5*.132),
      abroad5:field(S*R,i=>i%7*.034),abroad10:field(S*R,i=>i%13*.049)}});
  for(let n=0;n<N;n++){w.nations.par[n]=.87+.0431*n;w.nations.immigration[n]=n%3;}
  const I={wage:field(G,i=>9.3+i%11),u:field(G,i=>i%7*.081),wfh:field(S,i=>i*.14),
    rent:field(S,i=>i%5*.147),plotIncome:field(S,i=>i%9*3.43),ls:field(G,i=>i%3*.27)};
  const left=field(S,i=>i%4*.057);
  const mf=(year%2?60:48)/52,date={year,weekOfYear:year%2?17:0};
  edit(w,I,left);
  const actual=context(w),expected=context(structuredClone(w)),expectedLeft=left.slice();
  const packet=immigrationInputs(actual,I,mf,date,left);
  inflow(expected,I,mf,date,expectedLeft);
  fixtures.push({label,actual,expected,left,expectedLeft,packet});
}
for(const year of [1836,1848,1850,1864,1865,1896,1900])fixture('timeline '+year,year,(_,I,left)=>left.fill(200));
fixture('limited berths',1863);
fixture('closed ports',1863,w=>w.buildings=[]);
fixture('no purses',1853,w=>delete w.continent.overseas);
fixture('dry purses',1859,w=>w.continent.overseas.purse.set([.001,-1,.142,.008]));
fixture('returns only',1855,(w,I,left)=>{left.fill(0);w.continent.overseas.purse.fill(.032);});
fixture('no reference',1861,w=>w.pop.ref.handWage=0);
fixture('no finance',1870,w=>w.fin=false);
fixture('tied ports',1861,(w,I,left)=>{I.wage.fill(30);I.u.fill(0);I.rent.fill(0);I.ls.fill(0);left.fill(300);});
const opts={cwd:import.meta.dirname,encoding:'utf8'};
execFileSync('dotnet',['build','-c','Release','--nologo'],{...opts,stdio:'inherit'});
const input=fixtures.map(x=>JSON.stringify(x.packet)).join('\n')+'\n';
const lines=execFileSync('dotnet',['bin/Release/net8.0/ImmigrationChecks.dll',dir],{...opts,input,maxBuffer:32*1024*1024}).trim().split(/\r?\n/);
for(const [j,{label,actual,expected,left,expectedLeft}] of fixtures.entries()){
  applyImmigration(actual,left,JSON.parse(lines[j]));
  deepStrictEqual(left,expectedLeft,label+' berths');
  deepStrictEqual(actual.reasons,expected.reasons,label+' reasons');
  deepStrictEqual(actual.world,expected.world,label+' state');
}
const first=fixtures[0].actual.world;
ok(first.flows.pop.some((x,i)=>i%NCOL_FLOW===COL.IMMIG&&x>0));
ok(first.flows.pop.some((x,i)=>i%NCOL_FLOW===COL.RET&&x>0));
ok(first.flows.bankCross.some(x=>x>0));
console.log(fixtures.length,'isolated immigration updates matched including port choice, pushes, returns and remittance ledgers');
