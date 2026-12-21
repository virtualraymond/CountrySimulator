import {readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {loadTables} from '../../data/load.js';
import {methodRow} from '../../core/pm.js';

const [content,run]=process.argv.slice(2);
const read=file=>JSON.parse(readFileSync(join(run,file)));
const before=JSON.parse(gunzipSync(readFileSync(join(content,'earth1836.opening.gz'))));
const after=read('day0.json'),hh=read('households.json');
const {tables}=await loadTables([pathToFileURL(resolve('data/tables'))]);
const {states,goods}=before.ids,ng=goods.length,ns=states.length;
const np=hh.qG.length/ns/ng;
assert(Number.isInteger(np)&&np>0);
assert.equal(hh.qG.length,hh.got.length);
const loaded=read('loaded.json');
assert.equal(after.week,0);
assert.equal(loaded.week,0);
assert.deepEqual(loaded.rng,after.rng);
assert.deepEqual(loaded.state.buildings,after.state.buildings);
assert.deepEqual(loaded.state.households.pop,after.state.households.pop);
assert.equal(after.tablesHash,before.tablesHash);
function column(marker){
  if(Array.isArray(marker))return marker;
  const bytes=Buffer.from(marker.b64,'base64');
  return new globalThis[marker.$ta](bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));
}
const sum=a=>a.reduce((x,y)=>x+y,0);
function staffing(envelope){
  const s=envelope.state;
  const population=column(s.households.pop),adults=column(s.households.adults);
  const out=states.map((state,i)=>({state,population:population[i],adults:adults[i],
    dependents:population[i]-adults[i],levels:0,jobs:0,employed:0,vacancies:0,sites:[]}));
  for(const site of s.buildings){
    if(!site.method&&['plots','trade_centre'].includes(site.type))continue;
    const row=out[site.state];
    const method=methodRow(tables,site.type,site.method);
    assert(method,site.id);
    const jobs=sum(method.staff.map(r=>r.qty))*site.capacity;
    const employed=sum(site.emp??[]);
    const vacancies=Math.max(0,jobs-employed);
    row.sites.push({id:site.id,method:site.method,levels:site.capacity,jobs,employed,vacancies});
    row.levels+=site.capacity;
    row.jobs+=jobs;
    row.employed+=employed;
    row.vacancies+=vacancies;
  }
  return out;
}
const generated=staffing(before),day0=staffing(after);
const m=after.state.markets;
const columns={price:column(m.price),offered:column(m.supply),orders:column(m.demand),
  fill:column(m.fill),held:column(after.state.stocks.qty),made:column(after.state.flows.made)};
const totals=goods.map(good=>({good,held:0,offered:0,orders:0,planned:0,received:0,made:0,sites:0}));
for(const site of after.state.buildings){
  for(const output of methodRow(tables,site.type,site.method)?.outputs??[]){
    const i=goods.indexOf(output.good);
    if(i>=0&&output.qty>0)totals[i].sites++;
  }
}
for(let s=0;s<ns;s++){
  day0[s].markets=goods.map((good,g)=>{
    const row={good,planned:0,received:0};
    for(const [name,col] of Object.entries(columns))row[name]=col[s*ng+g];
    for(let p=0;p<np;p++){
      const i=(s*np+p)*ng+g;
      row.planned+=hh.qG[i];
      row.received+=hh.got[i];
    }
    for(const key of ['planned','received','made','offered','held','orders']){
      assert(Number.isFinite(row[key]),key);
      totals[g][key]+=row[key];
    }
    return row;
  });
}
const aggregate=rows=>Object.fromEntries(['population','adults','dependents','levels','jobs','employed','vacancies']
  .map(k=>[k,sum(rows.map(s=>s[k]))]));
const summary={hash:after.tablesHash,generated:aggregate(generated),day0:aggregate(day0),
  noSites:totals.filter(t=>t.orders>0&&t.sites===0).map(t=>t.good),
  noOutput:totals.filter(t=>t.orders>0&&t.made===0).map(t=>t.good),
  coffee:totals.find(t=>t.good==='coffee')};
writeFileSync(join(run,'report.json'),JSON.stringify({summary,totals,generated,day0}));
console.log(summary);
