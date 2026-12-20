import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { computeApproval, updateMoods } from '../../core/politics/groups.js';
import { NG, NLG, PARTS } from '../../core/politics/consts.js';
import { lawInfo } from '../../core/politics/laws.js';

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {approvalNative}=await import(pathToFileURL(resolve(content,'Runtime/views/approval.mjs')));
const read=name=>JSON.parse(readFileSync(resolve(content,name)));
function dotnet(args,input) {
  const result=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:128*1024*1024});
  if (result.error) throw result.error;
  if (result.status) throw Error(result.stdout+result.stderr);
  return result.stdout.trim();
}

function fixture(tables,mode) {
  const n=tables.nations.rows.length, s=tables.states.rows.length, p=tables.professions.rows.length;
  const info=lawInfo(tables), size=n*NG;
  const col=(length,f)=>Float64Array.from({length},(_,i)=>f(i));
  const pin={nS:s,nP:p,heads:col(s*p,i=>Math.floor(i/p)%7?i%19/7:0),lsr:col(s*p,i=>.86+(i%23)/81),
    jobless:col(s,i=>.03+(i%7)/59),worksOn:col(n,i=>i%3!==0?1:0),taxRate:col(n*5,i=>i%7/18),
    spendRatio:col(n,i=>.4+i%11/9)};
  const P={months:47,grainPos:11,grainRing:col(s*60,i=>i%60<11?(Math.floor(i/60)%2?5:.03):1),
    profRing:col(n*24,i=>(i%24>10&&i%24!==23)?Math.floor(i/24)%3:1),
    law:col(n*NLG,i=>Math.floor(i/NLG)%info.nSteps[i%NLG]||0),
    calc:Int8Array.from({length:size*info.nL},(_,i)=>i%4?127:i%5-2),
    leader:col(size,i=>[0,1,255][i%3]),legitimacy:col(n,i=>i*19%101),
    cabinet:col(n,i=>i%256),rank:col(size,i=>i%3),clout:col(size,i=>[.15,.1,.25][i%3]),
    endedPhase:col(n,i=>i%6-1),phaseEnd:col(n,i=>100-i%31),
    approval:col(size,i=>-4),parts:col(size*PARTS.length,i=>.125),
    mood:Int8Array.from({length:size},(_,i)=>i%4-2),rad:col(s*p,i=>i%11/14),loy:col(s*p,i=>i%7/10),
    memory:[{nation:0,group:1,value:-3,until:101},{nation:0,group:1,value:5,until:100},
      {nation:0,group:1,value:-.2,until:105}],
    stanceMods:[{nation:0,group:1,step:info.rowOf[0][0],add:-1,until:101}]};
  const world={week:100,dims:{nNations:n,nStates:s},politics:P,states:{nation:col(s,i=>i%13===12?-1:i%n)},
    banks:{phase:col(n,i=>i%5)},central:{lent:col(n,i=>i%2)},
    diplo:{union:col(n,i=>i%3===1?0:i%3===2?i:-1)},
    nations:{debt:col(n,i=>i%9/10),outputYear:col(n,i=>i%7?1:0)}};
  const scratch={politicsWPG:col(n*p*NG,i=>i%7/71),politicsWSPG:col(s*p*NG,i=>i%17/37),
    politicsBread:col(s,i=>i%3?1:0)};
  if (mode==='legacy') {
    P.parts=new Float64Array(0); P.months=0;
    delete world.banks; delete world.central; world.nations={};
    delete scratch.politicsBread; delete scratch.politicsWPG; delete scratch.politicsWSPG;
  }
  if (mode==='fixed') {
    P.fix={approval:col(size,i=>[-10,-5,5,0,-25,25,NaN,-11][i%NG])};
    P.mood.fill(0); P.rad=new Float64Array(0); P.grainRing.fill(0);
  }
  const events=[];
  function observe(event) {
    const nation=event.actor?.nation??event.nation;
    const i=typeof nation==='number'?nation:tables.nations.index.get(nation);
    events.push([event,Array.from(P.mood.slice(i*NG,(i+1)*NG)),P.approval[i*NG+NG-1],P.approval[(i+1)*NG]]);
  }
  return {world,tables,pin,scratch,events,reason:observe,alert:observe};
}

dotnet(['build','-c','Release']);
let cases=0,groups=0,defiant=0;
for (const {id} of read('catalog.json')) {
  const tables=read(id+'.runtime.json');
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  if (!lawInfo(tables)) continue;
  for (const mode of ['full','legacy','fixed']) {
    const ctx=fixture(tables,mode), expected=fixture(tables,mode);
    const gen=approvalNative(ctx,ctx.pin);
    const {phase,packet}=gen.next().value;
    assert.equal(phase,'approval');
    const result=dotnet(['bin/Release/net8.0/ApprovalChecks.dll'],JSON.stringify(packet));
    const moods=gen.next(JSON.parse(result)).value;
    const P=ctx.world.politics, E=expected.world.politics;
    for (let n=0;n<ctx.world.dims.nNations;n++) {
      computeApproval(expected,expected.pin,n);
      const entering=updateMoods(expected,n), actual=moods(n);
      assert.deepEqual(actual,entering,id+' '+mode+' defiant '+n);
      for (const g of entering) {
        expected.reason({kind:'defiant',nation:n,g});
        ctx.reason({kind:'defiant',nation:n,g});
        defiant++;
      }
      groups+=NG;
    }
    for (const key of ['parts','approval','mood']) assert.deepEqual(P[key],E[key],id+' '+mode+' '+key);
    assert.deepEqual(ctx.events,expected.events,id+' '+mode+' callback order');
    cases++;
  }
}
assert.ok(cases && defiant);
console.log('ApprovalChecks:',cases,'fixtures,',groups,'group calculations,',defiant,'defiant entries matched.');
