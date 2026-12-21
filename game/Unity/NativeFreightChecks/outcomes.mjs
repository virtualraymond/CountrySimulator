import {readFileSync,writeFileSync} from "node:fs";
import {resolve} from "node:path";
import {createRequire} from "node:module";
import assert from "node:assert/strict";
const root=resolve(process.argv[2]),lab=resolve(root,"lab");
const {season}=createRequire(resolve(lab,"clearing.js"))("./clearing");
function read(name){
  const [header,...lines]=readFileSync(resolve(lab,name+".csv"),"utf8").trim().split(/\r?\n/);
  return lines.map(line=>{
    const fields=line.split(",");
    return Object.fromEntries(header.split(",").map((k,i)=>[k,fields[i]!==""&&Number.isFinite(+fields[i])?+fields[i]:fields[i]]));
  });
}
const {simulate}=createRequire(resolve(lab,"networks.js"))("./networks");
function measure(rows){
  const tail=rows.slice(-13);
  const movement=Math.max(...tail.flatMap(r=>["road","rail","ship","pCity","pPort","pOre"].map(k=>Math.abs(r[k]/rows[r.t-2][k]-1))));
  const missed=tail.reduce((sum,r)=>sum+r.miss,0);
  return {movement,missed,pass:movement<.02&&missed===0};
}
const cases=[];
function record(suite,id,pass,cause,evidence){
  cases.push({suite,id,pass:!!pass,cause,evidence});
}
for(const r of read("shock")){
  const key=[r.opening,r.speed,r.ship].join("/");
  record("shock-conditional",key,r.condition,"Stock-adjusted price, service and flow",r);
  record("shock-original",key,r.oldBand,r.oldBand?"Within band":"Production loss changed total inventory by "+r.loss+" units. Restored output covers use but does not replace the lost inventory.",r);
}
for(const r of read("variants")){
  const pass=r.maxStep13<.02 && r.unmetGrain13+r.unmetOre13===0;
  if(!pass && r.variant==="one-step"){
    const control=simulate(r.name,r.speed,false,164,false,false,0);
    const wide=simulate(r.name,r.speed,false,164,true,false,0);
    r.wideProtected=measure(wide);
    r.firstDivergence=control.find((row,i)=>["road","rail","ship","westCity","eastCity","westPort","eastPort","mine"].some(k=>row[k]!==wide[i][k]))?.t;
  }
  record("network-"+r.variant,r.name+"/"+r.speed,pass,pass?"Within final-window gates":
    r.wideProtected?.pass?"The one-step search misses a supporting quote. A wider search restores service with unchanged renewal rights and weekly rate limits.":
    r.variant==="project"?"A one-observation cut loses stability. Holding the larger of two projected loads removes this failure.":
    "Protected one-step quotes do not reach stable service. Projection also changes renewal rights and the forecast, so the individual causal effect is unresolved.",r);
}
for(const r of read("stress-net")){
  const reason={"fee-wall":"Port fees exceed the achievable spread","no-capital":"No opening wallet or inventory to start sales","no-rail":"No rail service for ore"}[r.name];
  record("stress-network",r.name+"/"+r.speed,reason?r.grain+r.ore>0:r.pass,reason??"Final service and destination-price test",r);
  if(r.name==="heavy-mine"){
    const tail=read("stress-tail").filter(x=>x.name===r.name&&x.speed===r.speed);
    assert.equal(tail.length,27);
    const asks=tail.map(x=>13-.5*Math.min(6,x.west));
    const movement=Math.max(...asks.slice(1).map((v,i)=>Math.abs(v/asks[i]-1)));
    record("upstream",r.speed,movement<.02,"Alternating farm dispatches change retained stock and therefore farm asks.",{movement,asks,switches:r.switches});
  }
}
const extended=new Map(read("stress-long").map(r=>[r.i,r]));
const event=t=>t>=50&&t<=58?{baseA:0}:t>=81&&t<=91?{ship:0}:t>=113&&t<=127?{buyer:9}:t>=151&&t<=159?{useB:145}:{};
for(const r of read("stress-routes")){
  const structural={capacity:"Physical work cannot carry 49",cost:"First unit exceeds buyer ceiling at minimum cost",marginal:"The least freight bill supporting 49 exceeds buyer headroom"}[r.category];
  if(structural){record("structural",r.i,r.unmet>0,structural,r);continue}
  if(r.pass){record("flow",r.i,true,"Within final-window gates",r);continue}
  const long=extended.get(r.i);
  const params=Object.fromEntries(Object.entries(r).slice(1,17));
  const rows=season(params,event);
  assert.equal(rows.length,260);
  const tail=rows.slice(-26);
  const first=tail.find(x=>Math.abs(x.q-49)>=.001||x.unmet>0);
  const high=Math.max(...tail.map(x=>x.q)),low=Math.min(...tail.map(x=>x.q));
  assert.ok(Math.abs(Math.max(high-49,49-low)-r.worst)<1e-6);
  const cause=r.unmet>=.001?"Seller stock below the threshold for an affordable 49-unit offer":
    low>=48.999?"Merchant restocking draws down origin stock":high<=49.001?"Destination inventory covers the delivery gap":"Inventory alternates between drawdown and replenishment";
  record("flow",r.i,false,cause,{...r,firstWeek:first?.t,high,low,originChange:rows.at(-1).a-rows.at(-27).a,destinationChange:rows.at(-1).b-rows.at(-27).b,...long});
  if(r.unmet>=.001)record("long-service",r.i,long.u2080<.001,long.u2080<.001?"Recovered":"Origin still below the stock needed to release goods at the highest affordable ask",long);
}
for(const r of read("probe-diff"))if(r.unmetBefore-r.unmetAfter>.001)
  record("precision",r.i,false,"Planning used settlement tolerance. Strict planning reduced missed use. Physical limits still apply.",r);
record("low-hold",1137,false,"Adjacent ship prices straddle the negative gain tolerance. Strict planning restores 49.",read("rounding"));
writeFileSync(resolve(root,"acceptance.json"),JSON.stringify(cases,null,2));
for(const suite of new Set(cases.map(x=>x.suite))){
  const rows=cases.filter(x=>x.suite===suite);
  console.log(suite,rows.filter(x=>x.pass).length,"/",rows.length);
}
