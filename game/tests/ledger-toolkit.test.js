import test from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {existsSync,mkdtempSync,rmSync,writeFileSync,mkdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {game,map,workspace,imports,dependents,graph} from '../tools/ledger/common.mjs';
import {index,lookup,termsFor,summary} from '../tools/context.mjs';
import {intersections} from '../tools/coordinate.mjs';
import {affected,assetIssues,skillIssues,upkeep,exampleIssues} from '../tools/coverage.mjs';
import {compareTests,selectTests} from '../tools/verify.mjs';
import {summarize} from '../tools/economy-audit.mjs';
import {reconcile} from '../tools/money-audit.mjs';
import {network} from '../tools/supply-chain.mjs';
import {tasks} from '../tools/tool-benchmark.mjs';

test('a joint output is reachable downstream without turning a cycle into extra production',()=>{
  const rows=[{inputs:{iron:2},outputs:{tools:1}},{inputs:{tools:1},outputs:{iron:4}},
    {inputs:{tools:2},outputs:{furniture:3,luxury_furniture:1}},{inputs:{coal:1},outputs:{steam:2}}];
  const result=network(rows,'iron');
  assert.deepEqual(result.cycles,[['iron','tools']]);
  assert.deepEqual(result.upstream,['tools']);
  assert.deepEqual(result.downstream,['furniture','luxury_furniture','tools']);
  assert.deepEqual(network(rows,'missing').upstream,[]);
});
test('aggregate by units sold and separate refills, trade, households and industry',()=>{
  const market=(week,want,received)=>({week,markets:[{nation:'A',state:'B',good:'iron',made:1,imports:0,exports:0,buyers:[
    {actor:'household',posted:want,eligible:want,current:want,currentGot:received,refill:0},
    {actor:'toolworks',posted:60,eligible:50,current:30,currentGot:30,refill:20},
    {actor:'trader',eligible:900}]}]});
  const [x]=summarize([market(1,100,100),market(2,1000,500)]).rows;
  assert.equal(x.householdFill,600/1100);
  assert.equal(x.fill,660/1160);
  assert.equal(x.trade,1800);assert.equal(x.refill,40);assert.equal(x.shortWeeks,1);
  assert.throws(()=>summarize([{week:1}]),/No order/);
});
test('currency and gold reconcile independently and fail on missing or altered evidence',()=>{
  const l={ok:true,nations:[{id:'a',start:100,created:4,destroyed:2,crossIn:2,crossOut:3,injected:1,subsist:2,end:104}],
    gold:{start:10,made:0,injected:1,purses:4,end:15}};
  assert.equal(reconcile(l).ok,true);
  l.gold.end++;
  assert.equal(reconcile(l).ok,false);
  assert.throws(()=>reconcile(l,'missing'),/Unknown/);
  assert.throws(()=>reconcile({}),/lacks/);
});
const docs = {skip:(!existsSync(map)||!existsSync(join(workspace,'AGENTS.md'))) && 'External Ledger workspace not installed'};
test('static dependencies handle relative re-exports, dynamic imports and cycles',()=>{
  assert.deepEqual(imports('core/a.js',"export {x} from './b.js'; import('../tools/x.js'); import 'node:fs'"),['core/b.js','tools/x.js']);
  const reverse=new Map([['core/a.js',['core/b.js']],['core/b.js',['core/a.js','tests/c.test.js']]]);
  assert.deepEqual(dependents(reverse,['core/a.js']),['core/a.js','core/b.js','tests/c.test.js']);
  assert.deepEqual(intersections(['core/a.js'],['core/a.js','core/b.js'],{reverse,forward:new Map()}),
    {same:['core/a.js'],related:[['core/a.js','core/b.js']]});
  assert.ok(affected({reverse},['core/finance/investment.js']).review.some(s=>s.includes('forecast')));
});
test('context returns exact rule locations and preserves the detail behind truncation',docs,()=>{
  assert.ok(termsFor('Peasants').includes('cottagers'));
  const db=index();
  for(const [topic,path] of tasks) {
    const data=lookup(db,topic);
    assert.ok(data.code.some(f=>f.startsWith(path)),topic+' no longer finds '+path);
    assert.ok(data.rules.length>0 && data.rules.every(r=>/\.md:\d+$/.test(r.source)));
    assert.ok(summary(data,{limit:1}).join('').length<summary(data,{all:true}).join('').length);
  }
  const exact=lookup(db,'core/market/clearing.js');
  assert.deepEqual(exact.roots,['core/market/clearing.js']);
  assert.ok(exact.impactedTests.length>0);
});
test('test selection includes imports and reports an unmatched topic as empty',()=>{
  const file='tests/a.test.js';
  const db={contents:new Map([[file,'test thing']]),reverse:new Map([['core/z.js',[file]]])};
  assert.deepEqual(selectTests({changed:true,words:[]},db,['core/z.js']),[file]);
  assert.deepEqual(selectTests({topic:'nothing',words:[]},db,[]),[]);
});
test('test evidence distinguishes new, fixed, changed, ambiguous, skipped and absent results',()=>{
  const row=(state,error)=>({file:'tests/a.test.js',name:'same',state,error});
  const pass=row('passed'), fail=row('failed','assert'), skip=row('skipped');
  for(const [a,b,expected] of [[fail,pass,'new'],[pass,fail,'fixed'],[fail,fail,'reproduced'],
    [fail,row('failed','timeout'),'changed failure'],[skip,fail,'unclassified'],[fail,skip,'unclassified']])
    assert.equal(compareTests([a],[b])[0].state,expected);
  assert.equal(compareTests([fail],[])[0].state,'unclassified');
  assert.equal(compareTests([fail,fail],[pass])[0].state,'ambiguous duplicate');
});
test('examples follow the same option definitions as the live commands',()=>{
  assert.deepEqual(exampleIssues('doc','node tools/verify.mjs --changed'),[]);
  assert.deepEqual(exampleIssues('doc','node tools/compare.mjs BASE AFTER --good grain'),[]);
  assert.equal(exampleIssues('doc','node tools/compare.mjs --seed 1').length,1);
  assert.equal(exampleIssues('doc','node tools/verify.mjs --obsolete').length,1);
});
test('a broken skill mirror and missing maintenance instruction are visible',()=>{
  const s='---\nname: ledger-demo\ndescription: example\n---\nRun';
  assert.deepEqual(skillIssues('ledger-demo',s,s.replaceAll('\n','\r\n')),[]);
  assert.ok(skillIssues('ledger-demo',s,s+' something').length);
  assert.ok(skillIssues('ledger-demo',s,'').length);
  assert.ok(skillIssues('ledger-close-out',s,s).length);
});
test('paired assets include nested files in either direction and compare binary content',t=>{
  const root=mkdtempSync(join(tmpdir(),'ledger-pairs-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const dirs=['a','b'].map(x=>join(root,x));
  for(const d of dirs) mkdirSync(join(d,'assets'),{recursive:true});
  const [a,b]=dirs.map(d=>join(d,'assets','icon'));
  writeFileSync(b,Buffer.of(255));
  assert.match(assetIssues('demo',dirs)[0],/Missing/);
  assert.match(assetIssues('demo',[...dirs].reverse())[0],/Missing/);
  writeFileSync(a,Buffer.of(254));
  assert.match(assetIssues('demo',dirs)[0],/differ/);
  writeFileSync(a,Buffer.of(255));
  assert.deepEqual(assetIssues('demo',dirs),[]);
});
test('active command references, paired instructions, source imports and shared map stay current',docs,()=>{
  assert.deepEqual(upkeep(graph()).errors,[]);
});
test('CLI help is safe and an unknown option fails before launching tests',()=>{
  for(const file of ['context','coordinate','verify','coverage','tool-benchmark','supply-chain','money-audit','economy-audit']) {
    const r=spawnSync(process.execPath,['tools/'+file+'.mjs','--help'],{cwd:game,encoding:'utf8'});
    assert.equal(r.status,0,r.stderr);
    assert.ok(r.stdout.includes(file+'.mjs'));
  }
  const r=spawnSync(process.execPath,['tools/verify.mjs','--typo'],{cwd:game,encoding:'utf8'});
  assert.equal(r.status,2);
});
