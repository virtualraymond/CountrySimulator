import { readFileSync as read, writeFileSync as write, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import {runWeek} from '../../core/tick.js';
import assert from 'node:assert/strict';
import { openEnvelope, makeEnvelope } from '../../saves/envelope.js';
import { pathToFileURL } from 'node:url';
const root=resolve(process.argv[2]);
const runner=process.argv[3]??join(import.meta.dirname,'bin/Release/net8.0/Check.dll');
const dir=mkdtempSync(join(tmpdir(),process.env.CODEX_THREAD_ID,'industry-'));
const input=join(dir,'input.json'), output=join(dir,'result.json');
function compare(a,b,path='') {
  if(a===b)return;
  if(a===null || b===null || typeof a!=='object' || typeof b!=='object')assert.equal(a,b,path);
  assert.deepEqual(Object.keys(a).sort(),Object.keys(b).sort(),path);
  for(const k of Object.keys(a))compare(a[k],b[k],path+'.'+k);
}
const load=file=>import(pathToFileURL(join(root,'Runtime/views',file)));
const {populationReport}=await load('population.mjs');
const {industry,recordIndustry,industryObserver}=await load('industry-ui.mjs');
const {recordWork}=await load('construction.mjs');
for(const map of (process.argv.slice(4).length ? process.argv.slice(4) : ['test5','mid12','aurelith','earth','earth1836'])) {
  const tables=JSON.parse(read(join(root,map+'.runtime.json')));
  for(const t of Object.values(tables))t.index=new Map(t.rows.map((row,i)=>[row.id,i]));
  const opening=JSON.parse(gunzipSync(read(join(root,map+'.opening.gz'))));
  const nation=opening.nation=tables.nations.rows[0].id;
  const {sim}=openEnvelope(opening,{tables,tablesHash:opening.tablesHash});
  const panels=['population','population|all','population|1','population|all|'+tables.states.rows[0].id];
  const expected={};
  for(const panel of panels) {
    const food=populationReport(sim,0,null,panel).food;
    
    expected[panel]=food;
  }
  recordIndustry(sim);recordWork(sim);
  const own=sim.world.buildings.find(b=>sim.world.states.nation[b.state]===0&&!b.plot);
  for(const panel of ['ui/registry','ui/site|'+own?.id,'ui/state|'+tables.states.rows[0].id,'ui/state|'+tables.states.rows.at(-1).id,'ui/good|grain']){
    const [route,id]=panel.slice(3).split('|');
    expected[panel]=industry(sim,0,route,id);
    panels.push(panel);
  }
  write(input,JSON.stringify(makeEnvelope(sim,{nation,gameVersion:opening.gameVersion})));
  execFileSync('dotnet',[runner,root,map,input,panels.join(';'),output],{stdio:'inherit'});
  compare(JSON.parse(read(output)),JSON.parse(JSON.stringify(expected)));
  runWeek(sim,{observe:industryObserver(sim,0)});
  recordWork(sim);recordIndustry(sim);
  const settled=industry(sim,0,'good','grain');
  compare(JSON.parse(read(output+'.settled')),JSON.parse(JSON.stringify(settled)));
  console.log(map,panels.length,'opening views and settled goods');
}
