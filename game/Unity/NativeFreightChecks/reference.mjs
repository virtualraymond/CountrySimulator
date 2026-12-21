import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {resolve} from "node:path";
import {readFileSync} from "node:fs";
const lab=resolve(process.argv[2]);
const requireLab=createRequire(resolve(lab,"networks.js"));
const {simulate}=requireLab("./networks");
const {solve}=requireLab("./oracle");
const csv=name=>{
  const [header,...rows]=readFileSync(resolve(lab,name+".csv"),"utf8").trim().split(/\r?\n/);
  const fields=header.split(",");
  return rows.map(row=>{
    const values=row.split(",");
    assert.equal(values.length,fields.length);
    return Object.fromEntries(fields.map((k,i)=>[k,values[i]]));
  });
};

// Every constraint, including wallets across different goods, connects trips.
function components(paths){
  const groups=new Map(),index=new Map();
  for(const r of paths.slice().sort((a,b)=>a.id.localeCompare(b.id))){
    const keys=["s:"+r.from,"d:"+r.to,"w:"+r.owner,...Object.keys(r.uses).map(k=>"c:"+k),
      ...Object.keys(r.edges??{}).map(k=>"e:"+k),...(r.guarantees??[]).map(k=>"g:"+k)];
    const group=new Set([r]);
    for(const key of keys)for(const other of index.get(key)??[])group.add(other);
    for(const other of group){
      for(const member of groups.get(other)??[])group.add(member);
      groups.set(other,group);
    }
    for(const key of keys)index.set(key,group);
  }
  return [...new Set(groups.values())].map(set=>[...set].sort((a,b)=>a.id.localeCompare(b.id)));
}
function inspect(t,book,cur){
  if(t!==1)return;
  const groups=components(book.paths);
  assert.equal(groups.length,1);
  for(const paths of groups){
    assert.ok(paths.reduce((n,r)=>n*(1+r.limit),1)<=2e6);
    const result=solve({...book,paths});
    assert.deepEqual(result.x,cur.x);
    const renewal=solve({...book,paths},{future:true,preserve:result.x,speed:.1});
    for(const r of paths)assert.ok(renewal.x[r.id]>=cur.x[r.id]);
  }
}
const results=[];
for(const [variant,forward,project,memory] of [["one-step",false,false,0],["project",true,true,1],["candidate",true,true,2]]){
  let passed=0;
  for(const name of ["steady","surge","blockade","upgrade"])for(const speed of [.05,.1,.2]){
    const run=reverse=>simulate(name,speed,reverse,164,forward,project,memory,{inspect});
    const rows=run(false);
    assert.deepEqual(run(true),rows);
    assert.equal(rows.length,164);
    rows.forEach((r,i)=>assert.equal(r.t,i+1));
    const tail=rows.slice(-13);
    const movement=Math.max(...tail.flatMap(r=>["road","rail","ship","pCity","pPort","pOre"].map(k=>Math.abs(r[k]/rows[r.t-2][k]-1))));
    const missed=tail.reduce((s,r)=>s+r.miss,0);
    const pass=missed===0 && movement<.02;
    if(pass)passed++;
    results.push({variant,name,speed,missed,movement,pass});
  }
  assert.equal(passed,{"one-step":4,project:9,candidate:12}[variant]);
}
const rounding=csv("rounding");
for(const variant of ["current","candidate"]){
  const rows=rounding.filter(r=>r.variant===variant);
  assert.equal(rows.length,26);
  rows.forEach((r,i)=>{
    assert.equal(+r.week,495+i);
    assert.ok(Math.abs(+r.delivered-(variant==="candidate"?49:i%2?59.02598578046273:0))<1e-7);
  });
}
const bits=x=>new BigUint64Array(new Float64Array([JSON.parse(JSON.stringify(x))]).buffer)[0];
assert.equal(bits(+rounding[0].ship)-bits(+rounding[1].ship),1n);
assert.ok(+rounding[0].gain < -1e-10 && +rounding[1].gain >= -1e-10 && +rounding[1].gain<0);
const long=csv("stress-long"),s=long.find(r=>r.i==="1058");
const minimum=(base,slots)=>base*Math.max(.7,Math.min(1.75,(.2/(1-49/slots))**.25));
const ask=(19-1-4-minimum(3,50)-minimum(2,150))/.7;
const inventory=520*(20/ask)**4;
assert.ok(Math.abs(inventory-7137.3810518)<.001 && +s.origin<inventory && +s.lowAskMiss===0);
assert.equal(long.length,185);
assert.equal(long.filter(r=>+r.u2080>=.001).length,13);
const diffs=csv("probe-diff");
assert.equal(diffs.length,1200);
assert.equal(diffs.filter(r=>r.unmetBefore-r.unmetAfter>.001).length,6);
assert.equal(diffs.filter(r=>r.unmetAfter-r.unmetBefore>.001).length,0);
console.log(JSON.stringify({results,ask,inventory,stock:+s.origin},null,2));
