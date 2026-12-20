// Same seed, fixture and 4/4/5 calendar as the browser clock regression in worker-shell.test.js.
import {arrayShape} from '../Tools/views/array-shape.mjs';
import {createWorld} from '../../core/state.js';
import { createSim, runWeek } from '../../core/tick.js';
import { makeEnvelope } from '../../saves/envelope.js';
import { loadTables, loadSource } from '../../data/load.js';
import { canonicalJson } from '../../core/hash.js';
import { GAME_VERSION } from '../../worker/host.js';
import { cp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
const dir=resolve(process.argv[2]), root=join(dir,'clock-fixture');
await mkdir(root,{recursive:true});
await cp(join(dir,'Runtime'),join(root,'Runtime'),{recursive:true});
const sources=['tables','map'].map(s=>new URL('../../tests/fixtures/'+s+'/',import.meta.url));
const {tables,hash}=await loadTables(sources);
const raw=Object.assign({},...(await Promise.all(sources.map(loadSource))).map(s=>s.raw));
for(const key in raw) raw[key].rows=tables[key].rows;
for (const network of [false,true]) {
  const sim=createSim({tables,tablesHash:hash,seed:'7',network});
  const nation=tables.nations.rows[0].id;
  const snapshot=()=>JSON.stringify(makeEnvelope(sim,{nation,gameVersion:GAME_VERSION}));
  for(const [file,text] of Object.entries({'catalog.json':JSON.stringify([{id:'clock',hash,saveShape:arrayShape(createWorld(tables))}]),
    'clock.json':canonicalJson(raw),'clock.runtime.json':JSON.stringify(raw),'initial.json':snapshot()}))
    await writeFile(join(root,file),text);
  execFileSync('dotnet',['run','-c','Release','--',root,'weekly'],{cwd:import.meta.dirname,stdio:'inherit',windowsHide:true});
  function compare(a,b,path) {
    if(isDeepStrictEqual(a,b))return;
    if(a&&b&&typeof a==='object'&&typeof b==='object')
      for(const k of new Set([...Object.keys(a),...Object.keys(b)]))compare(a[k],b[k],path+'.'+k);
    throw Error(path+' differs: '+String(a).slice(0,48)+' vs '+String(b).slice(0,48));
  }
  for(let week=0;week<13;week++) {
    runWeek(sim);
    sim.world.alerts.splice(0);
    compare(JSON.parse(await readFile(join(root,'week-'+week+'.json'))),JSON.parse(snapshot()),'week '+(week+1));
  }
  console.log(network?'Network':'Standard','browser clock fixture matched 13 complete saves including weekly orders, RNG streams and three month ends');
}
