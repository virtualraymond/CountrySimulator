import '../../core/stages/politics.js';
import assert from 'node:assert/strict';
import { execFileSync,spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { lawMethods,principleMethods } from '../../core/research/automethods.js';
import { L,NLG } from '../../core/politics/consts.js';

const source=readFileSync(new URL('../Tools/views/method-gates.mjs',import.meta.url),'utf8')
  .replaceAll("from '../core/","from '"+new URL('../../core/',import.meta.url).href);
const {methodGates}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const cwd=import.meta.dirname;
const dir=resolve(process.argv[2]??resolve(cwd,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(dir,name));
execFileSync('dotnet',['build','-c','Release','--nologo','-p:NuGetAudit=false'],{cwd,stdio:'inherit'});
const proc=spawn('dotnet',['bin/Release/net8.0/MethodGateChecks.dll'],{cwd,stdio:['pipe','pipe','inherit']});
const closed=once(proc,'close');
const reader=createInterface({input:proc.stdout})[Symbol.asyncIterator]();
let cases=0,offers=0;
const counts={};
try {
  for (const {id} of JSON.parse(read('catalog.json'))) {
    const tables=JSON.parse(read(id+'.runtime.json'));
    for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
    const w=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
    const N=w.dims.nNations;
    async function check(world,fixture=tables) {
      function context() {
        const events=[];
        const copy={...world,politics:{...world.politics},buildings:structuredClone(world.buildings),
          labour:structuredClone(world.labour)};
        return {world:copy,tables:fixture,events,scratch:{prod:{}},reason:r=>events.push(r),alert:a=>events.push(a)};
      }
      const a=context(),b=context();
      if (!b.world.politics.lawPM) {
        for(let n=0;n<N;n++) lawMethods(b,n);
        b.world.politics.lawPM=1;
      }
      principleMethods(b);
      const gen=methodGates(a);
      let request=gen.next();
      while (!request.done) {
        assert.equal(request.value.phase,'methodGates');
        proc.stdin.write(JSON.stringify(request.value.packet)+'\n');
        const line=await reader.next();
        assert(!line.done);
        const response=JSON.parse(line.value);
        offers+=response.actions.filter(x=>x.ids).length;
        request=gen.next(response);
      }
      assert.deepStrictEqual(a.events,b.events);
      assert.deepStrictEqual(a.scratch,b.scratch);
      assert.deepStrictEqual(a.world.politics,b.world.politics);
      assert.deepStrictEqual(a.world.buildings,b.world.buildings);
      assert.deepStrictEqual(a.world.labour,b.world.labour);
      for(const event of a.events) {
        const key=event.because?.[0].factor??event.kind;
        counts[key]=(counts[key]??0)+1;
      }
      cases++;
      return a;
    }
    await check(w);
    if (!tables.methods || !tables.methodsteps || !w.diplo || !w.politics) continue;
    const states=[0,1].map(n=>w.states.nation.indexOf(n));
    if (states.includes(-1)) continue;
    w.week=99;
    w.politics.lawPM=0;
    w.nations.tech.fill(1);
    w.diplo.union.fill(0);
    w.diplo.blocs=[{leader:0,members:[0,1],principles:{transport:3,food_standardization:3}}];
    for (let n=0;n<2;n++) {
      w.politics.law[n*NLG+L.CHURCH_AND_STATE]=2;
      w.politics.law[n*NLG+L.BUREAUCRACY]=0;
      w.politics.law[n*NLG+L.WORKING_HOURS]=n?1:0;
    }
    w.buildings=[];
    function add(n,method,extra={}) {
      w.buildings.push({state:states[n],type:method.split('.')[0],method,capacity:1,...extra});
    }
    for (const n of [1,0]) {
      add(n,'railway.steel_rails',{playerMethod:true});
      add(n,'university.scholastic_education',{playerMethod:true});
      add(n,'government_offices.simple_organization',{bankHeld:true});
      add(n,'cannery.bakery+cannery.secondary.vacuum_canning');
      add(n,'cottonp.hand_picked_rows+cottonp.secondary.worker_exploitation');
      add(n,'cottonp.hand_picked_rows');
    }
    for (const flags of [{closed:true},{plot:true},{}]) add(1,'railway.steel_rails',flags);
    w.sites=[{retool:{b:w.buildings.length-1}}];
    const promoted=await check(w);
    assert.equal(promoted.world.buildings.at(-1).method,'railway.steel_rails');
    w.diplo.union.fill(-1);
    const demoted=await check(promoted.world);
    assert.equal(demoted.world.buildings[0].method,'railway.steel_rails');
    w.diplo.union.fill(0);
    w.nations.tech.fill(0);
    await check(w);
    w.politics.lawPM=1;
    await check(w);
    // In-memory fixture for a principle without a direct replacement.
    // The top remaining alternative is locked, so the next lower open step wins.
    const alt={...tables,methodsteps:structuredClone(tables.methodsteps)};
    const steps=alt.methodsteps.rows;
    const benefit=steps.find(r=>r.id==='cannery.canning.efficient_canning_practices');
    if (benefit) {
      delete benefit.replaces;
      const vacuum=steps.find(r=>r.id==='cannery.secondary.vacuum_canning');
      vacuum.openTech=true;
      w.diplo.union.fill(-1);
      w.nations.tech.fill(1);
      w.buildings=[];
      add(0,'cannery.bakery+'+benefit.id);
      const fallback=await check(w,alt);
      assert.equal(fallback.world.buildings[0].method,'cannery.bakery+cannery.secondary.cannery_fish');
      const blocked={...alt,methodsteps:structuredClone(alt.methodsteps)};
      blocked.methodsteps.rows.find(r=>r.id==='cannery.secondary.cannery_fish').gates=[{group:'distillery',min:1}];
      const noSwitch=await check(w,blocked);
      assert.equal(noSwitch.events.length,0);
    }
  }
  assert.ok(counts.law_forbids && counts.principle && counts['methods-law'] && offers);
  console.log({cases,offers,counts});
} finally {
  proc.stdin.end();
  await closed;
}
