import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join,resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
const root=resolve(process.argv[2]);
const dll=process.argv[3]??join(import.meta.dirname,'bin/Release/net8.0/IndustrySiteChecks.dll');
const load=name=>import(pathToFileURL(join(root,'Runtime',name)));
const {industry}=await load('views/industry-ui.mjs');
const {openEnvelope,makeEnvelope}=await load('saves/envelope.js');
function diff(a,b,path) {
  if(isDeepStrictEqual(a,b)) return;
  if(a && b && typeof a==='object' && typeof b==='object')
    for(const k of new Set([...Object.keys(a),...Object.keys(b)])) diff(a[k],b[k],path+'.'+k);
  throw Error(path+' expected '+JSON.stringify(a)?.slice(0,150)+' received '+JSON.stringify(b)?.slice(0,150));
}
for(const map of ['test5','mid12','aurelith']) {
  const tables=JSON.parse(readFileSync(join(root,map+'.runtime.json')));
  for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const opening=JSON.parse(gunzipSync(readFileSync(join(root,map+'.opening.gz'))));
  opening.nation??=tables.nations.rows[0].id;
  const {sim}=openEnvelope(opening,{tables,tablesHash:opening.tablesHash});
  const w=sim.world,n=tables.nations.index.get(opening.nation);
  const rows=w.buildings.filter(b=>!b.plot && w.states.nation[b.state]===n);
  const ids=[...new Map(rows.map(b=>[b.type,b.id])).values(),'missing',w.buildings.find(b=>w.states.nation[b.state]!==n)?.id??'absent'];
  for(const [i,b] of w.buildings.entries()) {
    b.acct={...b.acct,revenue:i%8+1,inputs:i%5};
    if(i%3===0 && Array.isArray(b.emp)) b.emp=b.emp.map(v=>v*.25);
  }
  const nP=tables.professions?.rows.length??1;
  const purchases=Array.from({length:w.dims.nNations*nP*w.dims.nGoods},(_,i)=>i%17);
  const input=JSON.stringify({save:makeEnvelope(sim,{nation:opening.nation}),ids,nation:n,purchases});
  const proc=spawnSync('dotnet',[dll,root,map],{input,encoding:'utf8',maxBuffer:256*1024**2});
  if(proc.status!==0) throw Error(proc.stderr||proc.error);
  const actual=JSON.parse(proc.stdout);
  for(const [i,id] of ids.entries()){
    const {record}=industry(sim,n,'site',id,{nP,val:purchases});
    if(record)for(const key of ['history','process'])delete record[key];
    diff(JSON.parse(JSON.stringify(record)),actual[i],map+'.'+id);
  }
  console.log(map,ids.length,'site records matched');
}
