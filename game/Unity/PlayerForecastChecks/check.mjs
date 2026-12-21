import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync,writeFileSync,mkdirSync,mkdtempSync,rmSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { gunzipSync } from 'node:zlib';
import { createForecast } from '../../worker/forecast.js';
import { decodeValue,encodeValue } from '../../saves/codec.js';

const [root,map='aurelith']=process.argv.slice(2);
const reader=key=>import(pathToFileURL(join(root,'Runtime/views/'+key+'.mjs')));
const {marketUI}=await reader('market-ui');
const {recordWork,trends}=await reader('construction');
const {industry}=await reader('industry-ui');
const tables=JSON.parse(readFileSync(join(root,map+'.runtime.json')));
for(const t of Object.values(tables)) t.index=new Map(t.rows.map((x,i)=>[x.id,i]));
const opening=JSON.parse(gunzipSync(readFileSync(join(root,map+'.opening.gz'))));
const w=decodeValue(opening.state),m=w.markets,width=w.dims.nGoods;
const nation=tables.nations.rows.find(x=>x.playable!==false && x.id!=='unclaimed').id;
opening.nation=nation;
const n=tables.nations.index.get(nation);
const states=tables.states.rows.flatMap((_,s)=>w.states.nation[s]===n?[s]:[]);
const foreign=w.states.nation.findIndex(x=>x!==n);
const building=w.buildings.find(b=>w.states.nation[b.state]===n);
const sim={world:w,tables,inbox:[{kind:'setTariffLevel',nation,args:{good:tables.goods.rows[0].id,dir:'import',level:-1}}]};
const forecast=createForecast();
w.alerts=[{kind:'global'},{kind:'own',nation},{kind:'mine',state:states[0]},{kind:'building',building:building.id},
  {kind:'foreign',state:foreign},{kind:'other',nation:'foreign'}];
if(w.trade) {
  w.trade.routes=Array.from({length:4},(_,g)=>({src:foreign,dst:states[0],good:g,avg:10,blocked:g===0?'law':null,
    flow:g===2?1:10,target:10,order:10,bought:g===1?3:10}));
  w.trade.routes.push({src:states[0],dst:foreign,good:2,avg:3});
}
for(let g=0;g<5;g++){
  const i=states[0]*width+g;
  m.price[i]=m.base[i];m.demand[i]=20;m.fill[i]=.5;
}
opening.state=encodeValue(w);
opening.inbox=sim.inbox;
const parent=join(tmpdir(),process.env.CODEX_THREAD_ID??'native-forecast');
mkdirSync(parent,{recursive:true});
const dir=mkdtempSync(join(parent,'forecast-'));
const file=x=>join(dir,x+'.json');
try {
  writeFileSync(file('opening'),JSON.stringify(opening));
  recordWork(sim);
  const expected=[],patches=[];
  for(let week=1;week<=55;week++){
    const updates=[],inspect=week===5||week===55;
    const set=(name,key,i,x)=>{
      if(!w[name]?.[key]) return;
      updates.push([name,key,i,x]);
      w[name][key][i]=x;
    };
    w.week=week;
    for(const state of states) for(let g=0;g<width;g++) {
      const i=state*width+g;
      if(g<5 || g===w.households.staple) set('markets','price',i,m.base[i]*(1+.075*(week%13)));
    }
    set('nations','debt',n,week%3?70:90);
    set('nations','outputYear',n,100);
    set('nations','serviceYear',n,week%3?35:50);
    set('nations','revenueYear',n,100);
    set('banks','loansRing',n*13,100);
    set('banks','loansRing',n*13+11,110);
    set('banks','loansRing',n*13+12,week%3?112:130);
    set('banks','phase',n,0);
    set('banks','panic',n,0);
    set('nations','tariffImpWk',n*width,3);
    set('nations','tariffExpWk',n*width,4);
    const warnings=forecast.next(sim,trends(sim),n);
    recordWork(sim);
    const row={warnings};
    if(inspect){
      const markets={weekly:states.flatMap(s=>Array.from({length:width},(_,g)=>trends(sim).series({field:'price',index:s*width+g}).values[0]))};
      for(const key of ['price','base','supply','demand','fill','band'])
        markets[key]=states.flatMap(s=>Array.from(m[key].subarray(s*width,(s+1)*width)));
      row.view={markets,marketUI:marketUI(sim,n),outliner:{goods:industry(sim,n,'olmarket').commodities}};
      row.alerts=w.alerts.splice(0).concat(warnings).map(a=>{
        const state=a.state==null&&a.building!=null?w.buildings.find(b=>b.id===a.building)?.state:
          typeof a.state==='number'?a.state:tables.states.index.get(a.state);
        const mine=a.nation!=null?a.nation===nation||a.nation===n:
          state!=null&&state>=0?w.states.nation[state]===n:null;
        return {...a,mine};
      });
    }
    expected.push(row);
    patches.push({week,updates,inspect});
  }
  writeFileSync(file('patches'),JSON.stringify(patches));
  execFileSync('dotnet',[resolve(import.meta.dirname,'bin/Release/net8.0/PlayerForecastChecks.dll'),root,map,file('opening'),file('patches'),file('actual')]);
  const actual=JSON.parse(readFileSync(file('actual')));
  for(let i=0;i<expected.length;i++){
    assert.deepEqual(actual[i].warnings,expected[i].warnings);
    if(expected[i].view) {
      assert.deepEqual(actual[i].alerts,expected[i].alerts);
      for(const key of Object.keys(expected[i].view)) assert.deepEqual(actual[i].view[key],expected[i].view[key]);
    }
  }
  console.log(map,actual.length,'weeks',actual.flatMap(r=>r.warnings).length,'alerts and two market inspections matched');
} finally {rmSync(dir,{recursive:true,force:true});}
