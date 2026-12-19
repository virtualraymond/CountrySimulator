import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSim,runWeek } from '../core/tick.js';
import { loadTables } from '../data/load.js';
import { hashWorld } from '../core/state.js';
import { makeEnvelope,serialiseSave } from '../saves/envelope.js';
import { HOLDER } from '../core/money.js';
import { observer, order } from '../tools/diagnostics/observe.mjs';
import { dataset,writeWeek,schema } from '../tools/diagnostics/io.mjs';
import { mkdtempSync,writeFileSync,rmSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';

test('the current-use amount published by the market takes precedence over reconstruction',()=>{
  const bid={bType:[HOLDER.BUILDING],bQty:[20],bBid:[4],bGot:[9],bUse:[10],bId:[0],bTag:[0],pStar:4};
  const x=order({world:{buildings:[{type:'mill'}]}},bid,0);
  assert.equal(x.current,10);assert.equal(x.refill,10);
});

test('full audit preserves first settlement, random streams and serialized save',async t=>{
  const {tables,hash}=await loadTables(['tables','aurelith'].map(x=>new URL('../data/'+x+'/',import.meta.url)));
  const create=()=>createSim({tables,tablesHash:hash,seed:'1',startYear:1836});
  const a=create(),b=create(),dir=mkdtempSync(join(tmpdir(),'lon-'+(process.env.CODEX_THREAD_ID??process.pid)+'-observe-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const meta={schema,weeks:[],duration:1};
  const hooks=observer('full',{},frame=>meta.weeks.push(writeWeek(dir,frame)),meta);
  hooks.onStart({sim:b});
  runWeek(a);
  const out=runWeek(b,{observe:{book:hooks.onBook}});
  hooks.onWeek({sim:b},out);
  hooks.close();
  writeFileSync(join(dir,'index.json'),JSON.stringify(meta));
  const [f]=dataset(dir).read();
  assert.ok(f.markets.length&&f.groups.length&&f.buildings.length&&f.routes.length);
  assert.ok(f.markets.some(m=>m.buyers.some(x=>x.refill>0)));
  assert.ok(f.groups.every(g=>g.labourForce||g.jobless===0));
  assert.ok(f.groups.some(g=>Number.isFinite(g.literacy)));
  assert.equal(meta.runtime,process.version);
  assert.equal(f.needSpend.length,meta.axes.states.length*meta.axes.needs.length);
  assert.ok(f.needSpend.some(x=>x>0));
  assert.equal(f.groups[0].wealth,b.world.households.wl[0]);
  assert.equal(f.groups[0].level,b.world.households.level[0]);
  assert.notEqual(f.groups[0].level,f.groups[0].wealth);
  assert.equal(hashWorld(a.world),hashWorld(b.world));
  const save=sim=>serialiseSave(makeEnvelope(sim,{gameVersion:'test',nation:'cascoren'}));
  assert.equal(save(a)===save(b),true);
  // Exercise actual entry points on the same settlement. No second scenario.
  const read=(tool,...args)=>{
    const r=spawnSync(process.execPath,['tools/'+tool+'.mjs',...args,'--json'],{
      cwd:new URL('../',import.meta.url),encoding:'utf8'});
    assert.equal(r.status,0,r.stderr||r.stdout);
    return JSON.parse(r.stdout);
  };
  meta.commit='test';meta.pass=true;meta.breaks=[];
  writeFileSync(join(dir,'index.json'),JSON.stringify(meta));
  assert.equal(read('compare',dir,dir).totalRows,0);
  assert.equal(read('invariants',dir).totalRows,0);
  const iron=read('explain','shortage','iron','--dataset',dir);
  assert.ok(iron.sums.current>0);
  assert.ok(Math.abs(iron.sums.want-iron.sums.current-iron.sums.refill)<1e-6);
  assert.ok(read('explain','unemployment','--dataset',dir).rows.every(x=>x.profession!=='cottagers'));
  assert.equal(read('convergence',dir,'--metric','jobless','--target','0').rows[0].classification,'insufficient evidence');
  assert.equal(read('forecast-audit',dir).standalone.count,0);
  writeFileSync(join(dir,'1.json.gz'),'corrupt');
  assert.throws(()=>[...dataset(dir).read()],/Damaged/);
});
