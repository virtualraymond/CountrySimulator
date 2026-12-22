import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { month, workMortality } from '../../core/pop/vital.js';
import { meta } from '../../core/pop/state.js';
import { NCOL_FLOW } from '../../core/pop/params.js';
import { L, NLG } from '../../core/politics/consts.js';

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {vitalInputs,applyVital}=await import(pathToFileURL(resolve(content,'Runtime/views/vital.mjs')));
const read=name=>JSON.parse(readFileSync(resolve(content,name)));
function dotnet(args,input) {
  const result=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:32*1024*1024});
  if (result.error) throw result.error;
  if (result.status) throw Error(result.stdout+result.stderr);
  return result.stdout.trim();
}

function fixture(tables,mode) {
  const m=meta(tables), ns=tables.states.rows.length, nn=tables.nations.rows.length;
  const groups=ns*m.nP;
  const col=(length,f)=>Float64Array.from({length},(_,i)=>f(i));
  const n=col(groups*3,i=>Math.floor(i/3)%19===0 || i%31===2 ? 0 : (i%23)/7);
  const size=g=>n[3*g]+n[3*g+1]+n[3*g+2];
  const pop={nP:m.nP,n,lit:col(groups,g=>g%17/16),slum:col(groups,g=>size(g)*(g%5)/5),
    dRate:col(groups,()=>88),freeLand:col(ns,s=>s%7/13)};
  const households={wl:col(groups,g=>[0,1,5,9,10,14,15,19,25,99][g%10]),
    fE:col(groups,g=>[0,.1,.19,.2,.21,.399,.4,.41,1][g%9])};
  const world={dims:{nStates:ns,nNations:nn},pop,households,buildings:[],
    states:{nation:Int32Array.from({length:ns},(_,s)=>s%nn)},
    nations:{housing:col(nn,i=>i%3),policing:col(nn,i=>i%4),poorRelief:col(nn,i=>i%4)},
    politics:{headsPrev:col(groups,size),rad:col(groups,g=>g/13),loy:col(groups,g=>g/23),
      fired:col(groups,g=>g/37),unrest:col(ns,s=>s%7),law:new Int8Array(nn*NLG)},
    flows:{pop:col(ns*NCOL_FLOW,i=>i%5/37)}};
  const C={cityShare:col(ns,s=>s%9/9),svCity:col(ns,s=>s%5/4)};
  if (mode==='legacy') {
    delete households.wl;
    delete households.fE;
    delete world.politics;
  }
  if (mode==='pins') pop.pin={sol:{'*':1,['*:'+m.ids[0]]:25},fed:{'*':.09},cityShare:{'*':.72}};
  if (mode==='health') {
    world.health={solAdd:col(groups,g=>g%5+.13),food:col(nn,i=>i%3/19),
      mort:col(nn,i=>i%5===1 ? -1.1 : -.23),mortW:col(nn,i=>-(i%6)/71)};
    world.diplo={union:new Int32Array(nn),blocs:[{leader:0,principles:{food_standardization:2}}]};
  }
  if (mode==='work') {
    world.workplace={size:col(nn,i=>i%6)};
    for (let i=0;i<nn;i++) world.politics.law[i*NLG+L.WORKING_HOURS]=i%3;
    for (const method of tables.methods?.rows??[]) {
      const state=world.buildings.length%ns;
      world.buildings.push({state,type:method.building,method:method.id,emp:[.21,.39,1.7,7,1,0]});
    }
    for (const b of world.buildings.slice(0,2)) world.buildings.push({...b,closed:true},{...b,plot:true});
  }
  return {world,tables,C,mf:(mode==='health'?5:4)*12/52};
}

dotnet(['build','-c','Release']);
let cases=0, groups=0, risk=0;
for (const {id} of read('catalog.json')) {
  const tables=read(id+'.runtime.json');
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const modes=['mixed','legacy','pins','health','work'];
  const fixtures=modes.map(mode=>fixture(tables,mode));
  const coverage=[0,.19,.20,.39,.40,1];
  const controls=coverage.map(fill=>{
    const ctx=fixture(tables,'mixed');
    ctx.world.households.fE.fill(fill);
    return JSON.stringify(vitalInputs(ctx,{},ctx.C,ctx.mf));
  });
  const outputs=dotnet(['bin/Release/net8.0/VitalChecks.dll'],controls.join('\n')).split(/\r?\n/);
  assert.equal(outputs.length,coverage.length);
  for(const [i,line] of outputs.entries())
    assert.ok(line===outputs.at(-1),id+' direct demographic penalty at '+coverage[i]);
  const input=fixtures.map(ctx=>JSON.stringify(vitalInputs(ctx,{},ctx.C,ctx.mf))).join('\n');
  const results=dotnet(['bin/Release/net8.0/VitalChecks.dll'],input).split(/\r?\n/);
  assert.equal(results.length,modes.length);
  fixtures.forEach((ctx,i)=>{
    const expected=fixture(tables,modes[i]), label=id+' '+modes[i];
    if (modes[i]==='work') risk+=workMortality(expected.world,tables,meta(tables)).filter(x=>x>0).length;
    // The historical reference applies extra penalties. Give it full staple
    // coverage for the demographic calculation only, preserving all other inputs.
    const oldFill=expected.world.households.fE, oldPins=expected.world.pop.pin;
    expected.world.pop.pin={...oldPins,fed:{'*':1}};
    month(expected,{},expected.C,expected.mf);
    if(oldPins) expected.world.pop.pin=oldPins; else delete expected.world.pop.pin;
    assert.equal(expected.world.households.fE,oldFill);
    applyVital(ctx,JSON.parse(results[i]));
    for (const key of ['pop','politics','households','flows']) {
      const actual=ctx.world[key], target=expected.world[key];
      if (!target) { assert.equal(actual,target); continue; }
      for (const field of Object.keys(target)) {
        const a=actual[field], b=target[field], path=label+' '+key+'.'+field;
        if (ArrayBuffer.isView(b)) {
          assert.equal(a.length,b.length,path);
          for (let j=0;j<b.length;j++) if (!Object.is(a[j],b[j])) assert.equal(a[j],b[j],path+'['+j+']');
        } else assert.deepEqual(a,b,path);
      }
    }
    cases++; groups+=ctx.world.pop.dRate.length;
  });
}
assert.ok(risk>0);
console.log(`VitalChecks: ${cases} fixtures, ${groups} groups, ${risk} workplace risk groups, exact population, mood and flow parity.`);
