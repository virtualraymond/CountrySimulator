import {execFileSync,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import {MAPS} from '../../ui/session.js';
import {loadTables} from '../../data/load.js';
import {createSim} from '../../core/tick.js';
import {makeEnvelope} from '../../saves/envelope.js';
import {nativeParameters,orderedValue} from '../Tools/native-data.mjs';

const dll=fileURLToPath(new URL('./bin/Release/net8.0/DiplomacyViewChecks.dll',import.meta.url));
// Before the presentation branch lands, compare against the negotiated UI handoff.
let source=await readFile(new URL('../Tools/views/diplomacy.mjs',import.meta.url),'utf8');
if(!source.includes('countryActions'))source=execFileSync('git',['show','65207349:game/Unity/Tools/views/diplomacy.mjs'],
  {cwd:fileURLToPath(new URL('.',import.meta.url)),encoding:'utf8'});
const root=new URL('../../',import.meta.url).href;
const {diplomacy,recordMoves}=await import('data:text/javascript;base64,'+
  Buffer.from(source.replaceAll("from '../","from '"+root)).toString('base64'));
function compare(a,b,path=''){
  if(a===b)return;
  if(a==null||b==null||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))
    throw Error(path+' actual '+JSON.stringify(a)?.slice(0,300)+' expected '+JSON.stringify(b)?.slice(0,300));
  for(const k of new Set([...Object.keys(a),...Object.keys(b)])) compare(a[k],b[k],path+'.'+k);
}
for(const map of MAPS.filter(m=>process.argv.length===2||process.argv.slice(2).includes(m.id))){
  const {tables,hash}=await loadTables([map.tables,map.map].map(p=>new URL('../../'+p,import.meta.url)));
  const data=Object.fromEntries(Object.entries(tables).map(([table,t])=>[table,{table,schemaVersion:1,rows:t.rows,index:Object.fromEntries(t.index)}]));
  for(const changed of [false,true]){
    const sim=createSim({tables,tablesHash:hash,seed:'diplomacy-view'});
    const w=sim.world,d=w.diplo,N=w.dims.nNations;
    const [a,b]=tables.nations.rows.map(x=>x.id);
    const reasons=[];
    if(changed){
      w.week=20;
      for(let i=1;i<N;i++) d.rel[i]=d.rel[i*N]=[60,-45,25.5,35.2][i%4];
      d.agree[1]=d.agree[N]=1;
    if(map.id==='mid12'||map.id==='aurelith'){
      d.blocs=[{leader:0,members:[0,1],cohesion:65,mandateProgress:1,mandates:1,formed:1,joined:{0:1,1:2},
        principles:{advanced_research:3},free:0,principleWeek:-1e9}];
      d.union[0]=d.union[1]=0;
      d.leverage[2]=500;
    }
      d.wars.push({a:0,b:1,good:0,since:1,rounds:2});
      d.memory.push({a:0,b:1,value:-10,start:10,fade:104,code:'war_round'});
      w.trade.overrides.push({kind:'embargo',nation:a,target:b,until:25});
      w.trade.book.year[w.dims.nGoods]=500;
    const src=w.states.nation.indexOf(0),dst=w.states.nation.indexOf(1);
    if(src>=0&&dst>=0)w.trade.routes.push({src,dst,avg:100,good:0,blocked:'embargo'},
      {src,dst,avg:10,good:0},{src:dst,dst:src,avg:15,good:1});
      sim.inbox.push({nation:a,kind:'truce',args:{with:b}});
      for(let i=0;i<30;i++) reasons.push({kind:'diplo',act:'sign',week:i,actor:{id:i%2?0:a,type:'nation'},target:{type:'nation',id:b},amount:2});
    }
    const input=JSON.stringify({save:makeEnvelope(sim),data,parameters:nativeParameters(tables),reasons},orderedValue);
    const result=spawnSync('dotnet',[dll],{input,encoding:'utf8',maxBuffer:200*1024*1024});
    if(result.status!==0)throw Error(result.stderr||String(result.error));
    recordMoves(sim,reasons);
    const reference=JSON.parse(JSON.stringify(diplomacy(sim,0)));
    compare(JSON.parse(result.stdout),reference,map.id+'/'+changed);
    console.log(map.id,changed?'modified':'opening',reference.countries.length,'diplomatic partners matched');
  }
}
