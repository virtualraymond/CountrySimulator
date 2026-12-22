import {readFileSync,writeFileSync,mkdirSync,copyFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {coverOf} from '../../core/market/curve.js';
import {neverStored} from '../../core/market/stocks.js';
import {applyResources} from './resources.mjs';
import {seedFreight} from './freight.mjs';
export const read=file=>JSON.parse(readFileSync(file,'utf8'));
export const write=(file,data)=>writeFileSync(file,JSON.stringify(data));
export function materialize(base,out,patch,tables,adapter,profile={}){
  const manifest=read(join(base,'manifest.json'));
  mkdirSync(out);
  for(const name of manifest.tables)copyFileSync(join(base,name+'.json'),join(out,name+'.json'));
  const loaded=new Map();
  function table(name){
    if(!loaded.has(name)){
      if(manifest.tables.includes(name))loaded.set(name,read(join(base,name+'.json')));
      else{manifest.tables.push(name);loaded.set(name,{table:name,schemaVersion:1,rows:[]});}
    }
    return loaded.get(name).rows;
  }
  const buildings=table('startBuildings'), byId=new Map(buildings.map(b=>[b.id,b]));
  const markets=table('startMarkets'), market=new Map(markets.map(m=>[m.id,m]));
  const cover=coverOf(tables), never=neverStored(tables);
  for(const change of patch){
    const {kind,state,good,qty,type,method}=change;
    if(kind==="resource"||kind==="freight")continue;
    const s=tables.states.index.get(state), row=tables.states.rows[s];
    assert(row&&Number.isFinite(qty)&&qty>0,JSON.stringify(change));
    if(kind==='stock'){
      const g=tables.goods.index.get(good);
      assert(g!==undefined&&!never[g]&&!tables.goods.rows[g].local&&qty<=cover[g]*change.weekly+1e-8);
      const id=state+':'+good;
      if(!market.has(id)){
        const entry={id,price:tables.goods.rows[g].basePrice};
        market.set(id,entry);markets.push(entry);
      }
      const m=market.get(id);m.traderHeld??={};
      assert(tables.nations.index.has(row.nation));
      m.traderHeld[row.nation]=Math.max(qty,m.traderHeld[row.nation]??0);
    }else if(kind==='level'){
      assert(Number.isSafeInteger(qty));
      const id=state+':'+type;
      const site=byId.get(id)??{id,state,type,method};
      site.method??=method;
      assert(tables.buildings.index.has(type)&&tables.methods.index.has(site.method)&&site.method.startsWith(type+'.'));

      adapter.setLevels(site,qty);
      if(!byId.has(id)){buildings.push(site);byId.set(id,site);}
    }else throw Error('Unknown edit '+kind);
  }
  applyResources(patch,table("states"),tables,buildings);
  seedFreight(table,tables,patch.filter(e=>e.kind==="freight"),profile.routes);
  for(const [name,data] of loaded)write(join(out,name+'.json'),data);
  write(join(out,'manifest.json'),manifest);
}
