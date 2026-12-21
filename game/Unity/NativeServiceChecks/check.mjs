import { readFileSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { deepStrictEqual } from 'node:assert';
import { decodeValue } from '../../saves/codec.js';
import { monthEnd } from '../../core/trade/legs.js';
import { sitePlan } from '../../core/finance/investment.js';
import { Book } from '../../core/market/clearing.js';

// Run the browser service stage with just the cross-stage posters and cash
// transfers replaced. Each producer offers the same fixed quantity as in C#.
const url = new URL('../../core/services.js',import.meta.url);
const source = readFileSync(url,'utf8')
  .replace("import * as production from './production.js';",
    'const production={postServiceSells(ctx,b,s){if(s%3!==1)b.addSell({type:1,id:0,qty:3+s%4})},postBuys(ctx,b,s,k){if(listServices(ctx.tables)[k].id!=="construction"&&s%3!==2)b.addBuy({type:1,id:0,qty:.5,bid:s%3===0?100000:0,cls:3})}};')
  .replace("import * as households from './households.js';",'const households={postServiceBuys(){}};')
  .replace("import * as traders from './trade/traders.js';",'const traders={postFreightBuys(){}};')
  .replaceAll('clearing.settleBook(ctx, book,','settle(ctx, book,')
  .replaceAll(/from '(.+?)'/g,(_,path)=>"from '"+new URL(path,url)+"'")+
  '\nfunction settle(ctx,b){for(let i=0;i<b.nBuy;i++)if(b.bType[i]===6&&b.bGot[i]>0)investment.noteSiteService(ctx,b.bId[i],b.bGot[i]);}';
const {clearServices}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const dir=resolve(process.argv[2]);
const read=name=>readFileSync(join(dir,name));
const maps=JSON.parse(read('catalog.json')).map(m=>m.id);
const fixtures=maps.map(id=>{
  const tables=JSON.parse(read(id+'.runtime.json'));
  for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const world=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
  const s=world.states.nation.findIndex(n=>n>=0);
  const sites=Array.from({length:4},(_,i)=>({state:s,owner:world.states.nation[s],ownerType:i%2?4:3,
    purpose:i%2?'state':'private',priority:i===1,front:i===2?2:0,crewWeeks:125,workDone:i===2?121:0,
    matFill:i===1?.1:1,cash:1e8,credit:0}));
  world.sites=sites;
  // A neighboring double must be replaced even when JSON equality treats it as unchanged.
  for(const site of sites) site.cpAsk=sitePlan(world,tables,site)*(1+Number.EPSILON);
  const input=JSON.stringify(sites);
  const reasons=[];
  const ctx={world,tables,reason:r=>reasons.push(r.kind==='ration'?{week:world.week,...r}:r)};
  monthEnd(ctx);
  clearServices(ctx,new Book());
  const result={sites,reasons};
  for(const field of ['price','base','pe','lastPrice','band','floor','sellOrd','demand','supply','sold','fill'])
    result[field]=Array.from(world.services[field]);
  return {input,result};
});
execFileSync('dotnet',['build','-c','Release'],{cwd:import.meta.dirname,windowsHide:true,stdio:'inherit'});
const output=execFileSync('dotnet',['bin/Release/net8.0/NativeServiceChecks.dll',dir,...maps],
  {cwd:import.meta.dirname,windowsHide:true,input:fixtures.map(f=>f.input).join('\n')+'\n',
   maxBuffer:128*1024*1024,encoding:'utf8'}).trim().split(/\r?\n/);
for(const [i,map] of maps.entries()){
  const actual=JSON.parse(output[i]);
  for(const [key,value] of Object.entries(fixtures[i].result))
    deepStrictEqual(actual[key],value,map+' '+key);
  console.log(map,actual.price.length,'cells',actual.reasons.length,'reasons');
}
