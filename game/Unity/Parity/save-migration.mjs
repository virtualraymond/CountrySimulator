// Compare all affected columns and fill paths, including rejected base fields.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gunzipSync} from 'node:zlib';
import assert from 'node:assert/strict';
import {BASE_SECTIONS,BASE_FIELDS,fillMissing} from '../../saves/migrations.js';
import {decodeValue,encodeValue} from '../../saves/codec.js';

const root=resolve(process.argv[2]);
const {migrationInputs,applyMigration}=await import(pathToFileURL(resolve(root,'Runtime/views/save-migration.mjs')));
const seq=(Type,n)=>Type.from({length:n},(_,i)=>i%117+1);
const base=decodeValue(JSON.parse(gunzipSync(readFileSync(resolve(root,'aurelith.opening.gz')))).state);
// Keep the original columns under test and trim unrelated grids.
for(const k of ['buildings','sites','legs','trade','continent','households','banks','firms','services','pop'])
  if(k in base)base[k]=Array.isArray(base[k])?[]:{};
for(const key of ['markets','stocks','flows','states'])
  for(const k of Object.keys(base[key]))
    if(!BASE_FIELDS.includes(key+'.'+k)&&!['spendWeek','treasuryDepositLoss'].includes(k))delete base[key][k];
for(const k of ['memberShares','moodHistory','rwHist','grainRing'])delete base.politics[k];
const {nNations:N,nStates:S}=base.dims;
const tests=[];
function add(label,change) {
  const world=structuredClone(base);
  change(world);
  const candidate=structuredClone(world), fresh=structuredClone(base);
  const packet=JSON.stringify(migrationInputs(candidate,fresh));
  let filled;
  try {filled=fillMissing(world,structuredClone(base));}
  catch(e) {if(e.code!=='damaged')throw e;filled=e.message;}
  tests.push({label,world,candidate,packet,fresh,filled});
}
add('current',()=>{});
for(const key of [...BASE_SECTIONS,...BASE_FIELDS])add('required '+key,w=>{
  const [s,f]=key.split('.');
  if(f)delete w[s][f];else delete w[s];
});
add('whole sections and nested records',w=>{
  delete w.research;delete w.diplo;delete w.flows.treasuryDepositLoss;
  w.politics.trig={savedOnly:13};w.nations.savedOnly=null;
});
add('research',w=>{
  w.nations.tech=seq(Uint8Array,N*3);
  for(const k of ['prog','exp','cost','spread'])w.research[k]=seq(Float64Array,N*3);
  for(const k of ['first','firstWeek'])w.research[k]=seq(Int32Array,3);
});
add('customs union',w=>{
  delete w.diplo.blocs;
  w.diplo.agree=Uint8Array.of(3,0,2,3);
  w.diplo.union=Int32Array.of(0,1);
  w.diplo.sway=seq(Float64Array,N*N);
});
for(const width of [11,13,15,18,19])add('budget '+width,w=>{
  if(width===18)delete w.diplo.embassy;
  for(const k of ['level','spendTotal','need'])w.fiscal[k]=seq(Float64Array,N*width);
  w.flows.spendWeek=seq(Float64Array,N*width);
  w.fiscal.obl4=seq(Float64Array,N*(width===18?9:10)*4);
});
function oldLaw(w,layout,groups=8) {
  const p=w.politics;
  const stride=layout===5?19:layout===4?17:16;
  const rows=layout===5?67:layout===4?59:layout===3?55:56;
  if(layout)p.lawLayout=layout;else delete p.lawLayout;
  delete p.eduLayout;
  p.law=new Uint8Array(N*stride).fill(3);
  p.law[6]=2;p.law[10]=1;
  p.since=seq(Int32Array,N*stride);p.window=seq(Int16Array,N*stride);
  p.calc=seq(Int8Array,N*groups*rows);p.lockUntil=seq(Int32Array,N*rows);
  p.demand=Int16Array.from({length:N*groups},(_,i)=>[55,23,32,37,36,-1][i%6]);
  p.stanceMods=[{step:55},{step:32},{step:39}];
  p.campaign=[null,{lg:10,target:2},{lg:15,target:3},{lg:9,target:2}];
  p.promises=[{lg:6,step:2},{lg:8,step:3},{lg:9,step:3}];
  for(const k of ['housing','immigration','poorRelief','press','education'])
    w.nations[k]=Uint8Array.from({length:N},(_,i)=>i%2?2:3);
}
for(const layout of [0,2,3,4,5])add('law '+layout,w=>oldLaw(w,layout));
for(const count of [6,9])add('combined groups '+count,w=>{
  oldLaw(w,0,count);
  const p=w.politics;
  p.clout=Float64Array.from({length:N*count},(_,i)=>i/100);
  p.leader=seq(Uint8Array,N*count);p.weightS=seq(Float64Array,S*count);
  p.lean=seq(Float64Array,N*3*count);p.trig={L07:seq(Uint8Array,N*count)};
  p.ruling=Int8Array.of(2,8);p.memory=[{group:2},{group:8}];
  p.campaign[1].patron=[0,2,8];p.campaign[1].conceded=[8,2];
  p.mov={ig:[2],list:[{igSupport:seq(Float64Array,count),supports:[2,0,8],influences:[8,2,8]}]};
  w.events.cards=[{unit:{rebels:[0,2,3,8],roles:{lead:2,other:8}}}];
  w.ai.override={lead:Int16Array.of(2,8)};
});
const options={cwd:import.meta.dirname,windowsHide:true,maxBuffer:128*1024*1024};
execFileSync('dotnet',['build','-c','Release'],{...options,stdio:'inherit'});
const lines=execFileSync('dotnet',['bin/Release/net8.0/Parity.dll','migration'],
  {...options,input:tests.map(x=>x.packet).join('\n')+'\n'}).toString().trim().split(/\r?\n/);
assert.equal(lines.length,tests.length);
for(const [i,t] of tests.entries()) {
  const reply=JSON.parse(lines[i]);
  if(typeof t.filled==='string')assert.equal(reply,t.filled,t.label);
  else {
    assert.deepEqual(applyMigration(t.candidate,t.fresh,reply),t.filled,t.label+' changes');
    for(const key of new Set([...Object.keys(t.candidate),...Object.keys(t.world)]))
      assert.deepEqual(encodeValue(t.candidate[key]),encodeValue(t.world[key]),t.label+' '+key);
  }
}
console.log(tests.length,'migration fixtures matched field values, typed columns, notes and damage diagnostics');
