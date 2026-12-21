import { readFileSync as read, writeFileSync as write, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import assert from 'node:assert/strict';
import { openEnvelope, makeEnvelope } from '../../saves/envelope.js';
import { openFreightRates } from '../../core/services.js';
import { arrive, spoilTransit, planFlows, findRoutes } from '../../core/trade/traders.js';
const root=resolve(process.argv[2]);
const runner=process.argv[3]??join(import.meta.dirname,'bin/Release/net8.0/Check.dll');
const dir=mkdtempSync(join(tmpdir(),process.env.CODEX_THREAD_ID,'freight-'));
const input=join(dir,'input.json'), output=join(dir,'result.json');
function compare(a,b,path='') {
  if(a===b)return;
  if(a===null || b===null || typeof a!=='object' || typeof b!=='object')assert.equal(a,b,path);
  assert.deepEqual(Object.keys(a).sort(),Object.keys(b).sort(),path);
  for(const k of Object.keys(a))compare(a[k],b[k],path+'.'+k);
}
for(const [map,stress] of [['test5'],['mid12'],['aurelith'],['aurelith',true]]) {
  const tables=JSON.parse(read(join(root,map+'.runtime.json')));
  for(const t of Object.values(tables))t.index=new Map(t.rows.map((row,i)=>[row.id,i]));
  const opening=JSON.parse(gunzipSync(read(join(root,map+'.opening.gz'))));
  const nation=opening.nation=tables.nations.rows[0].id;
  const {sim}=openEnvelope(opening,{tables,tablesHash:opening.tablesHash});
  const reasons=[],scratch={},world=sim.world;
  const ctx={world,tables,scratch,reason:r=>reasons.push(r)};
  findRoutes(ctx);
  reasons.length=0;
  const routes=world.trade.routes;
  const target=routes.find(r=>r.dst>=0);
  if(target) {
    const {nation,src,dst,good,key}=target;
    for(const arrive of [0,1]) {
      world.trade.lots.push({nation,src,dst,good,route:key,qty:7,arrive});
      world.stocks.inTransit[dst*world.dims.nGoods+good]+=7;
    }
  }
  if(stress) {
    world.nations.ownersCash.fill(0);
    world.legs.closed.fill(1);
    for(const r of routes) if(r.src>=0 && r.legs.length) {
      r.waiting=3;
      r.kept=true;
    }
  }
  const envelope=()=>makeEnvelope(sim,{nation,gameVersion:opening.gameVersion});
  write(input,JSON.stringify(envelope()));
  spoilTransit(ctx); arrive(ctx); openFreightRates(ctx); planFlows(ctx);
  execFileSync('dotnet',[runner,root,map,input,output],{stdio:'inherit'});
  const actual=JSON.parse(read(output));
  const expected=JSON.parse(JSON.stringify({state:envelope().state,reasons,
    freight:Object.fromEntries(Object.entries(scratch.routeIndex.freight).filter(([,v])=>v))}));
  compare(actual,expected);
  console.log(map,world.trade.routes.length,'routes',reasons.length,'reasons');
}
