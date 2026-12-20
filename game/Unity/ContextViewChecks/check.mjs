import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {decodeValue,encodeValue} from '../../saves/codec.js';
import '../../core/tick.js';

const root=resolve(process.argv[2]);
const reader=new URL('../Tools/views/context-menu.mjs',import.meta.url);
const source=(existsSync(reader)?readFileSync(reader,'utf8'):
  execFileSync('git',['show','7778c1a0:game/Unity/Tools/views/context-menu.mjs'],{cwd:import.meta.dirname,encoding:'utf8'}))
  .replace("import {menuFor,LEVEL_STEPS,LEVELS,rateOf} from '../ui/kit/context-reader.js';",
    "import {menuFor} from '../ui/kit/ctxmenu.js'; import {LEVEL_STEPS,LEVELS,rateOf} from '../ui/screens/trade.js';")
  .replaceAll("from '../","from '"+new URL('../../',import.meta.url).href);
const {contextMenu}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const dll=join(import.meta.dirname,'bin/Release/net8.0/ContextViewChecks.dll');
for(const map of ['test5','aurelith','mid12','earth','earth1836']) {
  const read=ext=>readFileSync(join(root,map+ext));
  const tables=JSON.parse(read('.runtime.json'));
  for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const world=decodeValue(JSON.parse(gunzipSync(read('.opening.gz'))).state);
  const sim={world,tables},me=0;
  const hits=[{}, {why:'cost',inPanel:true,canBack:true},{explain:'balance:'+tables.nations.rows[me].id},
    {open:'market'},{open:'map'},{open:'works'},{open:'setup'},{open:'laws',args:{group:'franchise'}}];
  for(const r of tables.states.rows.slice(0,3)) hits.push({open:'state',args:{state:r.id},inPanel:true});
  for(const b of world.buildings.slice(0,4)) {
    hits.push({open:'building',args:{building:b.id},explain:'bprofit:'+b.id},{explain:'bprofit:'+b.id},
      {open:'planner',args:{type:b.type,state:tables.states.rows[b.state].id}});
  }
  const state=tables.states.rows[0].id;
  for(const r of tables.nations.rows.slice(0,4)) hits.push({open:'diplomacy',args:{nation:r.id}});
  for(const r of tables.techs?.rows.slice(0,2)??[]) hits.push({open:'techtree',args:{tech:r.id}});
  for(const r of tables.professions.rows.slice(0,2)) hits.push({open:'workforce',args:{state,prof:r.id}});
  for(const {id:good} of tables.goods.rows.slice(0,map==='aurelith'?100:4)) {
    hits.push({open:'good',args:{good,state},explain:'price:'+state+':'+good,inPanel:true},
      {explain:'price:'+state+':'+good,pins:[{route:'good',id:good}]});
  }
  for(const changed of map==='aurelith'?[false,true]:[false]) {
    const changes={};
    if(changed) {
      world.week=changes.week=4;
      for(const key of ['tariffImpWk','tariffExpWk','dutyImp','dutyExp']) {
        const a=world.nations[key];if(!a)continue;
        a.fill(key.endsWith('Wk')?(key.includes('Imp')?3:0):key==='dutyImp'?12.5:-1.125);
        changes['nations.'+key]=encodeValue(a);
      }
      world.diplo.rel.fill(75);
      changes['diplo.rel']=encodeValue(world.diplo.rel);
    }
    const actual=JSON.parse(execFileSync('dotnet',[dll,root,map],{input:JSON.stringify({me,hits,changes}),maxBuffer:64*1024*1024}));
    for(const [i,hit] of hits.entries()) {
      const expected=JSON.parse(JSON.stringify(contextMenu(sim,me,hit)));
      try { assert.deepEqual(actual[i],expected); }
      catch(e) { console.error(map,changed,hit); throw e; }
    }
    console.log(map,changed,hits.length,'menu comparisons');
  }
}
