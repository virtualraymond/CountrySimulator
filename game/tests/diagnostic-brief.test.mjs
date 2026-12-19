import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {search} from '../tools/diagnostics/references.mjs';
import {classify} from '../tools/verify.mjs';
import {briefing} from '../tools/context.mjs';
import {snapshot,summarize,changes} from '../tools/diagnostics/snapshot.mjs';
import {writeWeek,schema} from '../tools/diagnostics/io.mjs';
import {encodeValue} from '../saves/codec.js';
import {SAVE_VERSION} from '../saves/envelope.js';
import {readFileSync} from 'node:fs';

function temp(t){
  const dir=mkdtempSync(join(tmpdir(),'ledger-brief-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
}
test('brief includes decisions, dependencies and safe diagnostic entry points',()=>{
  const b=briefing({rules:[{line:'- decision'}],tools:['tools/random.mjs','tools/explain.mjs'],
    tests:['unit'],impactedTests:['integration'],roots:['source'],imports:['a'],consumers:['b'],claims:[]});
  assert.equal(b.rules[0].line,'- decision');
  assert.deepEqual(b.tests,['unit','integration']);
  assert.equal(b.diagnostics[0],'node tools/explain.mjs --help');
  assert.deepEqual(b.consumers,['b']);
});
test('reference interleaves exact keys and citations, retains late conditions and list references',t=>{
  const dir=temp(t);
  writeFileSync(join(dir,'a.txt'),'alpha = {\n n = 2\n limit = { wealth > 10 }\n}\nbeta = 3\nlist = { alpha }\n# alpha\n');
  const {hits}=search(dir,['alpha','beta']);
  assert.deepEqual(hits.slice(0,3).map(h=>h.line),[1,5,6]);
  assert.match(hits[0].source,/^1 alpha.*\n2 n = 2/);
  assert.match(hits[0].conditions[0],/wealth > 10/);
  assert.equal(hits[2].kind,'reference');
  assert.equal(search(dir,'alpha/n').hits[0].value,'2');
});
test('only matching evidence is known and only a pass resolves a failure',()=>{
  const r={file:'a',name:'b',state:'failed',error:'x'};
  const known=[{...r,digest:createHash('sha256').update('x').digest('hex')}];
  for(const [change,expected] of [[{},'reproduced'],[{error:'y'},'changed failure'],[{name:'new'},'new'],
    [{state:'skipped'},'unclassified'],[{state:'passed'},'fixed']])
    assert.equal(classify([{...r,...change}],known)[0].state,expected);
  assert.deepEqual(classify([],known),[]);
});
test('compressed typed saves retain national axes, filters, wages, owners and active sites',async t=>{
  const dir=temp(t),path=join(dir,'sample.lonsave');
  const n=JSON.parse(readFileSync(new URL('../data/tables/professions.json',import.meta.url))).rows.length;
  const vector=x=>Float64Array.from({length:n},(_,i)=>i?0:x);
  const state={week:12,dims:{nGoods:0,nStates:1,nNations:2},states:{nation:[1]},
    households:{heads:vector(100),employed:vector(4),onPlot:vector(1),foodFill:vector(.8)},
    labour:{wage:vector(7)},politics:{rad:vector(.25),loy:vector(.5)},fiscal:{rate:[0,0,0,0,0,1,2,3,4,5]},
    buildings:[{type:'iron',state:0,levels:3,ownerType:4,ownerNation:0,shares:[{type:3,id:0,lv:1}],emp:[3,1],wage:4}],
    sites:[{type:'iron',state:0,workDone:2,crewWeeks:3},{done:true,state:0}]};
  const e={format:'lon-save',saveVersion:SAVE_VERSION,gameVersion:'fixture',tablesHash:null,seed:'s',week:12,
    rng:{seed:'s',streams:{}},ids:{goods:[],states:['s'],nations:['a','b']},inbox:[],state:encodeValue(state)};
  writeFileSync(path,gzipSync(JSON.stringify(e)));
  const s=await snapshot(path);
  const one=(report,o={})=>summarize(s,{report,nation:'b',...o})[0];
  assert.equal(one('radicals',{population:'cottagers',state:'s'}).radicals,25);
  assert.equal(one('employment').plot,1);
  assert.equal(one('needs',{population:'cottagers'}).foodFill,.8);
  assert.equal(one('wages').wage,7);
  assert.equal(one('wages',{building:'iron'}).wage,4);
  assert.equal(one('ownership')['treasury/a'],3);
  assert.equal(one('taxes').head,1);
  assert.equal(one('construction').sites,1);
  assert.throws(()=>one('taxes',{state:'s'}),/incompatible/);
  assert.equal(one('radicals',{state:'unknown'}),undefined);
});
test('observation week selection, damaged frames and ranked signed changes',async t=>{
  const dir=temp(t);
  const weeks=[1,2].map(week=>writeWeek(dir,{week,groups:[{state:'s',profession:'p',nation:'a',heads:40,radicals:week,loyalists:0}]}));
  writeFileSync(join(dir,'index.json'),JSON.stringify({schema,pass:true,duration:2,weeks,axes:{states:['s'],professions:['p']}}));
  const read=async w=>summarize(await snapshot(dir,w),{report:'radicals'});
  const a=await read(1),b=await read(2);
  const rows=changes([...a,{nation:'b',radicals:10},{nation:'c',radicals:1}],[...b,{nation:'b',radicals:2}],'radicals');
  assert.deepEqual(rows.map(r=>r.delta.radicals),[-8,1,null]);
  assert.throws(()=>summarize({frame:{},axes:{}},{report:'ownership'}),/unavailable/);
  writeFileSync(join(dir,'1.json.gz'),'damaged');
  await assert.rejects(read(1),/Damaged/);
});
