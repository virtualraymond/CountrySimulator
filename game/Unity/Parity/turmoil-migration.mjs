// Run after building Parity in Release. No live world or clock is required.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {encodeValue} from '../../saves/codec.js';
import {ensureTurmoil,SRC_R,SRC_L} from '../../core/politics/unrest.js';
import {pressure} from '../../core/politics/loyalty.js';
import {TAX,N_TAX,RATE} from '../../core/fiscal/consts.js';

// Bind the adapter's packaged relative imports directly to the reference tree.
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const adapter=read('../Tools/views/turmoil-migration.mjs').replaceAll("from '../","from '"+new URL('../../',import.meta.url).href);
const {turmoilInputs,applyTurmoil}=await import('data:text/javascript;base64,'+Buffer.from(adapter).toString('base64'));
const source=read('../../saves/envelope.js');
const start=source.indexOf('const P = world.politics;',source.indexOf('// Pre-history saves'));
const end=source.indexOf('const legacyGovernment',start);
assert.ok(start>=0 && end>start);
const reference=new Function('world','nProfNow','ensureTurmoil','SRC_R','SRC_L','pressure',source.slice(start,end));

const seq=(n,T=Float64Array)=>T.from({length:n},(_,i)=>i/4+1);
const fixtures=[];
let skipped=0;
function add(label,edit,np=3) {
  const world={
    dims:{nStates:2,nNations:5,nGoods:4},
    politics:{rad:seq(2*np),loy:seq(2*np),solPrev:seq(2*np),headsPrev:seq(2*np),
      gainR:seq(14),gainL:seq(8),unrelated:123}
  };
  edit(world,world.politics);
  const expected=structuredClone(world);
  reference(expected,np,ensureTurmoil,SRC_R,SRC_L,pressure);
  const packet=turmoilInputs(world,np);
  if (!packet) {
    assert.deepEqual(encodeValue(world),encodeValue(expected),label);
    skipped++;
  } else fixtures.push({label,world,expected,packet,np});
}

add('old report',()=>{});
add('single profession',()=>{},1);
add('current',(_,p)=>{p.moodHistory=new Float64Array(212);});
add('no politics',w=>{delete w.politics;});
add('no rad',(_,p)=>{delete p.rad;});
add('no dimensions',w=>{delete w.dims;});
add('partially upgraded',(_,p)=>{
  ensureTurmoil(p,2,3);
  delete p.moodHistory;
  p.monthHeads=Float64Array.of(13,61);
  p.taxPressure=Uint8Array.of(4);
  p.gainR=seq(2*SRC_R.length);
  p.gainL=seq(2*SRC_L.length);
  p.pullMult=Float64Array.of(.75,.5);
  p.previousMood=seq(4);
  p.eventsByHead=seq(8);
});
add('wrong types and lengths',(_,p)=>{
  p.rad=seq(6,Float32Array);
  p.loy=seq(8);
  p.solPrev=[1,2,3,4,5,6];
  p.monthHeads=seq(2,Int32Array);
  p.headsPrev=seq(2);
  p.gainR=seq(13);
  p.gainL=seq(8,Float32Array);
  p.buildMult=seq(2,Float32Array);
  p.turmoilTax=seq(6);
  p.pullMult=null;
});
add('missing reports',(_,p)=>{delete p.gainR;delete p.gainL;p.moodHistory=null;});
add('plain report',(_,p)=>{p.gainR=[...seq(14)];p.gainL=[...seq(8)];});
for(const mode of ['HEAD','LAND','PROFIT','INCOME','DUTY','disabled','all'])add('tax '+mode,w=>{
  const n=5, slots=N_TAX*n;
  const f=w.fiscal={on:new Uint8Array(slots),rate:new Float64Array(slots),band:new Float64Array(3*n),duty:new Float64Array(4*n)};
  for(let i=0;i<n;i++) {
    for(const [key,id] of Object.entries(TAX)) f.on[i*N_TAX+id]=+(mode===key || mode==='all');
    const level=[.474,.475,.625,.775,.925][i];
    f.rate[i*N_TAX+TAX.HEAD]=level*RATE.MAX[TAX.HEAD];
    f.rate[i*N_TAX+TAX.LAND]=level;
    f.rate[i*N_TAX+TAX.PROFIT]=[.01,.0375,.075,.125,.175][i];
    f.band[i*3+i%3]=level*RATE.BAND_MAX[i%3];
    const d=[0,.175,.225,.275,.325][i];
    f.duty.set([-1,d,0,d],4*i);
  }
});
const lines=execFileSync('dotnet',['bin/Release/net8.0/Parity.dll','turmoilMigration'],{
  cwd:import.meta.dirname,windowsHide:true,encoding:'utf8',
  input:fixtures.map(t=>JSON.stringify(t.packet)).join('\n')+'\n'
}).trim().split(/\r?\n/);
assert.equal(lines.length,fixtures.length);
for(const [i,t] of fixtures.entries()) {
  applyTurmoil(t.world,JSON.parse(lines[i]));
  assert.deepEqual(encodeValue(t.world),encodeValue(t.expected),t.label);
  assert.equal(turmoilInputs(t.world,t.np),null,t.label+' repeat');
}
console.log(fixtures.length,'turmoil migrations and',skipped,'skipped saves matched browser fields and typed values');
