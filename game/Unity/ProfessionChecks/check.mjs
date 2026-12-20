import {execFileSync} from 'node:child_process';
import {deepStrictEqual,ok} from 'node:assert';
import {resolve,join} from 'node:path';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';
import {loadTables} from '../../data/load.js';
import {decodeValue} from '../../saves/codec.js';
import {meta} from '../../core/pop/state.js';
import {month,MAX_SLOTS} from '../../core/pop/professions.js';
import {read} from '../../core/pop/inputs.js';
import {NLG,L} from '../../core/politics/consts.js';
import {HOLDER} from '../../core/money.js';

const dir=resolve(process.argv[2] ?? join(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {tables}=await loadTables(['tables','aurelith'].map(s=>pathToFileURL(resolve(import.meta.dirname,'../../data',s))));
const code=readFileSync(new URL('../Tools/views/professions.mjs',import.meta.url),'utf8')
  .replaceAll("'../core/","'"+new URL('../../core/',import.meta.url).href);
const {professionInputs,applyProfessions}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const fixtures=[];
const field=(n,f)=>Float64Array.from({length:n},(_,i)=>f(i));
function fixture(label,w,t,I,mf,scratch={},raw=null){
  function context(world) {
    const reasons=[];
    return {world,tables:t,scratch,reasons,reason:r=>reasons.push(r)};
  }
  const actual=context(w),expected=context(structuredClone(w));
  const packet=professionInputs(actual,I,mf);
  if(raw)packet.fixture=JSON.stringify(raw);
  const moved=month(expected,I,mf);
  fixtures.push({label,actual,expected,packet,moved});
}
const opening=decodeValue(JSON.parse(gunzipSync(readFileSync(join(dir,'aurelith.opening.gz')))).state);
fixture('opening',opening,tables,read({world:opening,tables,scratch:{}}),48/52);
for(const mode of ['full','legacy','absent']){
  let t=tables,raw;
  if(mode!=='full'){
    raw=JSON.parse(readFileSync(join(dir,'aurelith.json'),'utf8'));
    for(const key of Object.keys(raw)) if(!['states','nations','goods','professions'].includes(key)) delete raw[key];
    if(mode==='absent')delete raw.professions;
    t=Object.fromEntries(Object.entries(raw).map(([k,v])=>[k,{...v,index:new Map(v.rows.map((r,i)=>[r.id,i]))}]));
  }
  const m=meta(t),P=m.nP,S=4,G=S*P;
  for(let j=0;j<6;j++){
    const g=f=>field(G,f);
    const n=field(G*3,i=>j===0?0:1.45+(i%13)*.071);
    const pop={on:true,nP:P,n,lit:g(i=>(i%6)/5),E:g(i=>i*.12),freeLand:Float64Array.of(0,.012,100,0),
      poorMonths:Int16Array.from({length:G},(_,i)=>[11,23,32000,0][Math.floor(i/P)]),
      profNoted:field(S*MAX_SLOTS,i=>j===0||i%4===0 ? .044 : 0)};
    if(j===2)pop.capitalistQualifications=g(i=>i*.071);
    if(j>2)pop.qualifications=field(G*P,i=>j===5?2:i%5*.415);
    const households={heads:g(i=>n[3*i]+n[3*i+1]+n[3*i+2]),cash:g(i=>i%7===0?-1:140+i*.43),
      incE:g(i=>i*.45),fE:g(i=>i*.001),wl:Uint8Array.from({length:G},(_,i)=>(i*13)%45)};
    const buildings=[{type:'university',state:0,levels:3,method:'university.analytical_philosophy_department',staffFill:.48},
      {type:'university',state:1,capacity:7},{type:'university',state:1,mothballed:true,levels:4}];
    for(const [s,type] of ['farm','stock','timbercamp','fishery'].entries()){
      const lv=j===5?800:149;
      buildings.push({type,state:s,levels:lv,foundingLevels:j*2,
        shares:[{type:HOLDER.OWNERS,id:s%2,lv:lv*.84},{type:HOLDER.OWNERS,id:s%2,lv:lv*.16,heldBy:1}]});
    }
    const w={dims:{nStates:S,nNations:2},states:{nation:[0,1,0,1]},pop,households,buildings,
      nations:{landReform:[0,3],econ:[0,1]},politics:{law:new Int8Array(2*NLG)}};
    w.politics.law[NLG+L.CHURCH_AND_STATE]=2;
    if(j===1)delete w.nations.landReform;
    const I={level:g(i=>j===5?2.99:i%5),u:g(i=>i%4*.25),wage:g(i=>i%5*.47),
      wfh:field(S,i=>i+.043),plotIncome:field(S,i=>i*.17),spendWeek:g(i=>i%4),
      openings:g(i=>j===3?0:.003*(i%9))};
    const scratch=m.ha>=0?{lowerJobs:[{s:0,p:m.me,q:m.ha,workers:.154},{s:0,p:m.me,q:m.ha,workers:.29}]}:{};
    fixture(mode+' '+j,w,t,I,j%2?60/52:48/52,scratch,raw);
  }
}

const opts={cwd:import.meta.dirname,encoding:'utf8'};
execFileSync('dotnet',['build','-c','Release','--nologo'],{...opts,stdio:'inherit'});
const input=fixtures.map(x=>JSON.stringify(x.packet)).join('\n')+'\n';
const lines=execFileSync('dotnet',['bin/Release/net8.0/ProfessionChecks.dll',dir],{...opts,input,maxBuffer:32*1024*1024}).trim().split(/\r?\n/);
const rules=new Set();
for(const [j,{label,actual,expected,moved}] of fixtures.entries()){
  const total=applyProfessions(actual,JSON.parse(lines[j]));
  deepStrictEqual(total,moved,label+' moved');
  deepStrictEqual(actual.reasons,expected.reasons,label+' reasons');
  deepStrictEqual(actual.world,expected.world,label+' state');
  for(const r of actual.reasons)if(r.amount>0)rules.add(r.because[2].value);
}
for(const rule of ['D1','D2','D3','D4','P1','P2','P3','P4','P5','P6','P7','P9','P11','P12'])ok(rules.has(rule),rule);
console.log(fixtures.length,'isolated profession updates matched including qualifications, money, family moves and reason order',Array.from(rules));
