import test from 'node:test';
import assert from 'node:assert/strict';
import {applyResources} from '../resources.mjs';
import {validatePatch,validateProfile,comparePopulations} from '../constraints.mjs';
import {seedFreight} from '../freight.mjs';
import {verifiedEarth} from '../release.mjs';
const table=rows=>({rows,index:new Map(rows.map((r,i)=>[r.id,i]))});
const state={id:'port',nation:'north',pop:50,slots:{arable:3},crops:['cotton'],deposits:[{good:'coal',known:1,total:3}]};
const t={states:table([state,{...state,id:'second'}]),buildings:table([]),goods:table([{id:'grain'}]),nations:table([{id:'north'}])};
test('each state keeps its own population, nation and order',()=>{
  comparePopulations(t,structuredClone(t.states.rows));
  for(const changes of [{pop:51},{nation:'west'},{id:'second'}])
    assert.throws(()=>comparePopulations(t,[{...state,...changes},t.states.rows[1]]));
});
test('manual locks and storage limits are enforced on verification',()=>{
  const e={state:'port',kind:'stock',good:'grain',weekly:2,qty:4};
  validatePatch([{...e,locked:true}],[e],t,{});
  assert.throws(()=>validatePatch([{...e,locked:true,qty:3}],[e],t,{}));
  assert.throws(()=>validatePatch([e],[],t,{maxWeeks:1}));
  assert.throws(()=>validateProfile({targets:{local:2}},t));
});
test('new production reserves shared farmland and checks the crop list',()=>{
  const changed={state:'port',type:'cottonp',kind:'level',qty:2};
  const sites=[{...changed,levels:2},{state:'port',type:'farm',levels:2}];
  assert.throws(()=>applyResources([changed],structuredClone(t.states.rows),t,sites));
  const cap={state:'port',type:'slot:arable',kind:'resource',qty:4};
  applyResources([cap,changed],structuredClone(t.states.rows),t,sites);
  const rows=structuredClone(t.states.rows);rows[0].crops=[];
  assert.throws(()=>applyResources([cap,changed],rows,t,sites));
});
test('deposit discovery never exceeds geological potential',()=>{
  const resource={state:'port',kind:'resource',type:'dep:coal',qty:3};
  applyResources([resource],structuredClone(t.states.rows),t,[]);
  for(const changes of [{qty:4},{type:'dep:iron'}])
    assert.throws(()=>applyResources([{...resource,...changes}],structuredClone(t.states.rows),t,[]));
});
test('cargo cannot exceed prior surplus, ownership or travel constraints',()=>{
  const route={from:'port',state:'second',good:'grain',lag:3,capacity:6,priorSurplus:4};
  const shipment={...route,nation:'north',qty:2,unitCost:1,weeksLeft:1};
  for(const changes of [{qty:5},{nation:'other'},{weeksLeft:0},{weeksLeft:3},{qty:7}]){
    assert.throws(()=>seedFreight(()=>[],t,[{...shipment,...changes}],[route]),/Invalid|exceeded/);
  }
});
test('production refuses a missing historical manifest',()=>{
  assert.throws(()=>verifiedEarth(import.meta.dirname),/Missing required historical/);
});
