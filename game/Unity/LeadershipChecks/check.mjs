import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { syncSetup } from '../../core/ai/index.js';
import { blendLead, dialsOf } from '../../core/ai/personality.js';

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {leadershipInputs,applySetup,applyLeadership}=await import(pathToFileURL(resolve(content,'Runtime/views/leadership.mjs')));
const read=name=>JSON.parse(readFileSync(resolve(content,name)));
function dotnet(args,input) {
  const result=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:32*1024*1024});
  if (result.error) throw result.error;
  if (result.status) throw Error(result.stdout+result.stderr);
  return result.stdout.trim();
}

function fixture(tables,mode) {
  const length=tables.nations.rows.length;
  const ai={isAI:new Uint8Array(length).fill(1),difficulty:2,
    arch:Uint8Array.from({length},(_,i)=>i%10),
    lead:Int8Array.from({length},(_,i)=>i%7-1),leadPrev:new Int8Array(length).fill(-1),
    leadSince:new Int32Array(length).fill(31)};
  const world={ai,week:321,setup:{player:0,difficulty:mode},
    politics:{ruling:Int8Array.from({length},(_,i)=>i%8-2)}};
  if (mode==='legacy') { delete world.setup; delete world.politics; }
  if (mode==='fixed') ai.override={nations:[0,0,1,2,length-1,-1,length],difficulty:3,lead:{0:2,1:-1,2:99}};
  if (mode==='inactive') ai.override={nations:[],difficulty:0};
  if (mode==='defaults') ai.override={difficulty:.5,lead:[1,'missing',null,255]};
  const alerts=[];
  return {world,tables,alerts,alert:event=>alerts.push(event)};
}

dotnet(['build','-c','Release']);
let cases=0,nations=0,alerts=0;
for (const {id,hash} of read('catalog.json')) {
  const tables=read(id+'.runtime.json');
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const modes=[-1,0,1,2,3,'legacy','fixed','inactive','defaults'];
  const input=modes.map(mode=>JSON.stringify(leadershipInputs(fixture(tables,mode)))).join('\n');
  const results=dotnet(['bin/Release/net8.0/LeadershipChecks.dll',content,id,hash],input).split(/\r?\n/);
  assert.equal(results.length,modes.length);
  modes.forEach((mode,i)=>{
    const expected=fixture(tables,mode), ctx=fixture(tables,mode), label=id+' '+mode;
    const result=JSON.parse(results[i]);
    syncSetup(expected.world,tables);
    applySetup(ctx,result);
    assert.deepEqual(ctx.world,expected.world,label+' setup');
    expected.world.ai.isAI.forEach((active,n)=>{if (active) blendLead(expected,n);});
    const dials=applyLeadership(ctx,result);
    assert.deepEqual(ctx.world,expected.world,label+' leadership');
    assert.deepEqual(ctx.alerts,expected.alerts,label+' alerts');
    alerts+=ctx.alerts.length;
    const values=new Set();
    ctx.world.ai.isAI.forEach((_,n)=>{
      assert.deepEqual(dials(n),dialsOf(expected.world,tables,n),label+' dials '+n);
      assert.equal(dials(n),dials(n));
      values.add(dials(n));
      nations++;
    });
    assert.equal(values.size,ctx.world.ai.isAI.length);
    cases++;
  });
}
console.log('LeadershipChecks:',cases,'fixtures,',nations,'nation dials and',alerts,'ordered alerts matched.');
