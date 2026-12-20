import {execFileSync} from 'node:child_process';
import {deepStrictEqual,ok} from 'node:assert';
import {resolve,join} from 'node:path';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';
import {loadTables} from '../../data/load.js';
import {decodeValue} from '../../saves/codec.js';
import {meta} from '../../core/pop/state.js';
import {update} from '../../core/pop/city.js';

const dir=resolve(process.argv[2] ?? join(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {tables}=await loadTables(['tables','aurelith'].map(s=>pathToFileURL(resolve(import.meta.dirname,'../../data',s))));
const code=readFileSync(new URL('../Tools/views/city.mjs',import.meta.url),'utf8')
  .replaceAll("'../core/","'"+new URL('../../core/',import.meta.url).href);
const {cityInputs,applyCity}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const fixtures=[];
const field=(n,f)=>Float64Array.from({length:n},(_,i)=>f(i));
function fixture(label,world,t,first,mf,raw){
  const actual={world,tables:t},expected={world:structuredClone(world),tables:t};
  const I={first,fed:field(world.pop.city.length,i=>.74+(i%9)*.0421)};
  const packet=cityInputs(actual,I,mf);
  if(raw)packet.fixture=JSON.stringify(raw);
  const C=update(expected,I,mf);
  fixtures.push({label,packet,actual,expected,C});
}
const opening=decodeValue(JSON.parse(gunzipSync(readFileSync(join(dir,'aurelith.opening.gz')))).state);
fixture('opening housing',opening,tables,true,48/52);
for(const mode of ['full','no lodging','no professions']){
  let raw,t=tables;
  if(mode!=='full'){
    raw=JSON.parse(readFileSync(join(dir,'aurelith.json'),'utf8'));
    for(const key of Object.keys(raw)) if(!['states','nations','goods','professions'].includes(key)) delete raw[key];
    if(mode==='no professions')delete raw.professions;
    t=Object.fromEntries(Object.entries(raw).map(([k,v])=>[k,{...v,index:new Map(v.rows.map((r,i)=>[r.id,i]))}]));
  }
  const m=meta(t),states=5,groups=states*m.nP;
  for(let j=0;j<5;j++){
    const pop={on:true,weeksAcc:j,city:field(groups,()=>8),slum:field(groups,()=>9),
      n:field(groups*3,i=>i<3*m.nP?0:(i%17)*1.14),trafficAcc:field(states,i=>j===0?0:i**3),
      lodgAcc:field(states,i=>i*.7512),rentAvg:field(states,i=>i*2.1)};
    for(const k of ['crowd','pressure','places','rentCap','cov']) pop[k]=field(states,i=>i+.85);
    if(j>=2)pop.pin={places:{'*':12,[t.states.rows[2].id]:0},housed:{[t.states.rows[2].id]:324,'*':j===3?1e4:-1},
      pressure:{[t.states.rows[1].id]:106},rent:{'*':3.7},traffic:{[t.states.rows[3].id]:0}};
    const world={pop,dims:{nStates:states},states:{nation:[0,1,0,1,0]},nations:{housing:[2,1]},
      services:{price:field(states*m.nK,i=>.45+i*.25)},buildings:mode==='full'?[
        {state:2,type:'tenements',method:'tenements.timber_rows',capacity:3.819},
        {state:2,type:'tenements',method:'tenements.brick_terraces',capacity:0},
        {state:2,type:'tenements',method:'tenements.model_dwellings',capacity:6.137,closed:true},
        {state:4,type:'tenements',capacity:2.22}]:[]};
    fixture(mode+' '+j,world,t,j===0,(j%2?60:48)/52,raw);
  }
}
const opts={cwd:import.meta.dirname,encoding:'utf8'};
execFileSync('dotnet',['build','-c','Release','--nologo'],{...opts,stdio:'inherit'});
const input=fixtures.map(x=>JSON.stringify(x.packet)).join('\n')+'\n';
const lines=execFileSync('dotnet',['bin/Release/net8.0/CityChecks.dll',dir],{...opts,input,maxBuffer:16*1024*1024}).trim().split(/\r?\n/);
for(const [j,{label,actual,expected,C}] of fixtures.entries()){
  const result=applyCity(actual,JSON.parse(lines[j]));
  deepStrictEqual(result,C,label+' return');
  deepStrictEqual(actual.world,expected.world,label+' state');
}
ok(fixtures[1].expected.world.pop.places[2]>0);
ok(fixtures[1].C.Pc[2]>fixtures[1].C.Pr[2]);
console.log(fixtures.length,'isolated city updates matched including lodging, servant shares, slums, pressure, rent controls and pins');
