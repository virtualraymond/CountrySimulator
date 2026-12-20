import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeValue, encodeValue } from '../../saves/codec.js';
import { L, NLG } from '../../core/politics/consts.js';

const file = new URL('../../core/stages/politics.js',import.meta.url);
const stage = readFileSync(file,'utf8').replace(/from '([.][^']+)'/g,(_,path)=>"from '"+new URL(path,file).href+"'")
  .replace('calcWants(ctx, pin, n); drawLeaders(ctx, pin, n, false);','')+'\nexport {yearly,pushRings,edges};';
const { yearly, pushRings, edges } = await import('data:text/javascript;base64,'+Buffer.from(stage).toString('base64'));
const dir = resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const tables = JSON.parse(readFileSync(resolve(dir,'aurelith.runtime.json')));
for (const t of Object.values(tables)) t.index = new Map(t.rows.map((r,i)=>[r.id,i]));
const opening = JSON.parse(gunzipSync(readFileSync(resolve(dir,'aurelith.opening.gz'))));
const input = [], expected = [];
for (const mode of ['crisis','partial','normal','steady']) {
  const save = structuredClone(opening);
  const world = decodeValue(save.state), p = world.politics;
  const { nStates:nS,nNations:nN } = world.dims, nP = tables.professions.rows.length;
  const values = (length,f)=>Array.from({length},(_,i)=>f(i));
  const pin = {nS,nP,heads:values(nS*nP,i=>i%11),rw:values(nS*nP,i=>i/17),famine:values(nS,i=>+(i%3===0))};
  save.week = world.week = mode==='normal' ? 3 : 51;
  p.months = 47;
  p.grainPos = 59;
  p.grainN = 4;
  p.rwN = 2;
  p.grainRing.set(values(nS*60,i=>i/29));
  p.rwYear.set(values(nN*nP*4,i=>i/3));
  for (const [i,b] of world.buildings.entries()) b.acct = {revenue:10+i%5,inputs:3,wages:2+i%11};
  for (let n=0;n<nN;n++) {
    world.banks.phase[n]=(n+2)%5;
    world.banks.panic[n]=n%2;
    world.central.card[n]=(n+2)%5;
    p.law[n*NLG+L.COMBINATION]=n%2;
    p.prevPhase[n]=n%4-1;
  }
  if(mode==='crisis') world.continent.crisis={lastWeek:41};
  if(mode==='partial') { delete world.banks.phase; delete world.central; delete world.continent; }
  if(mode==='steady') {
    p.prevCard.set(world.central.card); p.prevPanic.set(world.banks.panic);
    p.prevPhase.set(world.banks.phase); pin.famine.fill(0);
  }
  save.state = encodeValue(world);
  input.push(JSON.stringify({save,pin}));
  yearly({world,tables},pin);
  edges({world,tables},pin);
  pushRings({world,tables},pin,world.week===3?4:5);
  expected.push(p);
}
const opts={cwd:import.meta.dirname,encoding:'utf8',maxBuffer:128*1024*1024};
execFileSync('dotnet',['build','-c','Release','-p:NuGetAudit=false'],{...opts,stdio:'inherit'});
const output = execFileSync('dotnet',['bin/Release/net8.0/NativeHistoryChecks.dll',dir],{...opts,input:input.join('\n')+'\n'});
const rows = output.trim().split(/\r?\n/);
assert.equal(rows.length,expected.length);
for (let i=0;i<rows.length;i++) {
  const actual = decodeValue(JSON.parse(rows[i]));
  for(const key of Object.keys(expected[i])) assert.deepEqual(actual[key],expected[i][key],i+' '+key);
}
console.log('Native yearly, crisis and monthly histories matched in',rows.length,'Aurelith cases.');
