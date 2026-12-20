import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {recordMood,ensureTurmoil} from '../../core/politics/unrest.js';
import {encodeValue} from '../../saves/codec.js';

const source=readFileSync(new URL('../Tools/views/weekly-mood.mjs',import.meta.url),'utf8')
  .replaceAll("from '../","from '"+new URL('../../',import.meta.url).href);
const {moodInputs,applyMood}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));

const tests=[];
let skipped=0;
const seq=(n,scale=1)=>Float64Array.from({length:n},(_,i)=>(i+1)*scale);
function makeWorld() {
  return {
    dims:{nStates:3},
    households:{heads:seq(12,.71),wl:Uint8Array.of(12,4,99,0,34,65,72,100,5,12,98,1)},
    politics:{rad:seq(12,.02),loy:seq(12,.037),unrelated:42},
    health:{solAdd:[-3,-7,5,1.4,2,1.3,0,-.5,null,1,2,0]}
  };
}
function prepared(w,p) {
  ensureTurmoil(p,3,4);
  p.headsPrev.set([0,.8,0,2,0,4,-1,0,0,0,0,NaN]);
  p.solPrev.fill(55);
  p.previousMood.fill(27);
  p.moodHistory.set(seq(p.moodHistory.length));
}
function add(label,week,change) {
  const world=makeWorld();
  change(world,world.politics,world.households);
  const expected=structuredClone(world);
  const refs={...world.politics},before={...expected.politics};
  recordMood(expected,week);
  const packet=moodInputs(world,week);
  if (!packet) {
    assert.deepEqual(encodeValue(world),encodeValue(expected),label);
    skipped++;
  } else {
    if (world.politics.historyStart!=null) assert.equal(packet.headsPrev,undefined);
    assert.equal(packet.moodHistory,undefined);
    tests.push({label,world,expected,refs,before,packet});
  }
}
add('no politics',0,w=>{delete w.politics;});
add('no rad',0,(_,p)=>{delete p.rad;});
add('no heads',0,(_,p,h)=>{delete h.heads;});
add('new',0,()=>{});
add('no wealth or health',1,(w,p,h)=>{delete h.wl;delete w.health;});
add('missing loyalists',4,(_,p)=>{delete p.loy;});
add('first with saved heads',52,prepared);
add('null start',53,(w,p,h)=>{prepared(w,p);p.historyStart=null;h.heads[0]=0;});
add('malformed columns before setup',106,(w,p)=>{
  prepared(w,p);
  delete p.moodHistory;
  p.rad=new Float32Array(12).fill(.3);
  p.loy=seq(7);
  p.previousMood=seq(5);
  p.turmoilTax=seq(3);
  p.pullMult=[3,3,3];
  p.buildMult=seq(2);
  p.gainR=seq(21);
  p.gainL=seq(12);
  p.solPrev=new Int8Array(12).fill(5);
  p.headsPrev=seq(12);
});
add('missing history with prior start',55,(w,p)=>{p.historyStart=0;});
add('empty state list',0,(w,p,h)=>{w.dims.nStates=0;h.heads=seq(0);});
for(const week of [0,1,51,52,53,54,105,106,10999])add('close '+week,week,(w,p,h)=>{
  prepared(w,p);
  p.historyStart=0;
  h.heads[3]=0;
  h.heads[6]=1e15;
  h.heads[7]=1e-20;
});
const lines=execFileSync('dotnet',['bin/Release/net8.0/Parity.dll','weeklyMood'],{
  cwd:import.meta.dirname,encoding:'utf8',windowsHide:true,
  input:tests.map(t=>JSON.stringify(t.packet)).join('\n')+'\n'
}).trim().split(/\r?\n/);
assert.equal(lines.length,tests.length);
for (const [i,t] of tests.entries()) {
  applyMood(t.world,JSON.parse(lines[i]));
  assert.deepEqual(encodeValue(t.world),encodeValue(t.expected),t.label);
  for (const [key,value] of Object.entries(t.before)) if (ArrayBuffer.isView(value))
    assert.equal(t.refs[key]===t.world.politics[key],value===t.expected.politics[key],t.label+' reference '+key);
}
console.log(tests.length,'mood records and',skipped,'skipped calls matched browser fields and array references');
