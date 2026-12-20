import '../../core/tick.js';
import {applyFx} from '../../core/politics/laws.js';
import {NLG,L} from '../../core/politics/consts.js';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';

const {lawEffects}=await import(pathToFileURL(resolve(process.argv[2],'Runtime/views/law-effects.mjs')));
const opts={cwd:import.meta.dirname,encoding:'utf8',windowsHide:true};
execFileSync('dotnet',['build','-c','Release'],opts);
const count=48,law=new Uint8Array(NLG*count);
for(let n=0;n<count;n++) {
  law[n*NLG+L.ECONOMIC_SYSTEM]=n%4;
  law[n*NLG+L.FACTORY_SMOKE]=Math.floor(n/4)%3;
  law[n*NLG+L.PRESS]=Math.floor(n/12);
}
const mods=[1.12,0.94,0.8].map(mult=>({field:'emigMult',nation:1,mult,until:8}));
mods.push({field:'emigMult',nation:0,mult:4,until:7},{field:'other',nation:3,mult:0,until:20});
const P={law,mods};
const world={week:7,dims:{nNations:count},lawFx:{privateInvest:new Float64Array(1)}};
const expected=structuredClone(world);
for (const week of [7,8]) {
  world.week=expected.week=week;
  const prev=world.lawFx.loanRate;
  applyFx(expected,P);
  const it=lawEffects(world,P);
  const {phase,packet}=it.next().value;
  const reply=execFileSync('dotnet',['bin/Release/net8.0/Parity.dll',phase],{...opts,input:JSON.stringify(packet)+'\n'});
  assert.equal(it.next(JSON.parse(reply)).done,true);
  assert.deepEqual(world,expected);
  if(prev)assert.equal(world.lawFx.loanRate,prev);
}
console.log('48 law combinations matched before and after migration modifiers expired');
