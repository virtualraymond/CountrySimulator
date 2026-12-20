import {execFileSync} from 'node:child_process';
import {deepStrictEqual,ok} from 'node:assert';
import {resolve,join} from 'node:path';
import {readFileSync} from 'node:fs';
import {routeOrderInputs,applyRouteOrders} from '../Tools/views/route-orders.mjs';

const dir=resolve(process.argv[2] ?? join(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const tables=JSON.parse(readFileSync(join(dir,'aurelith.json'),'utf8'));
const base=new URL('../../core/trade/',import.meta.url);
const browser=readFileSync(new URL('traders.js',base),'utf8');
const first=browser.indexOf('    route.order *= share[idx];');
const fill=browser.indexOf('    // fill: legs with no freight',first);
const notes=browser.indexOf('    // Reasons on change only.',fill);
const end=browser.indexOf('  if (ctx.scratch) {',notes);
ok(first>0 && fill>first && notes>fill && end>notes);
const code=browser.replace(/from '([^']+)'/g,(_,file)=>"from '"+new URL(file,base).href+"'")+
  '\nexport {flowReason,basisOf};\nexport function reference(ctx,routes,share,prevBlocked){const {tables}=ctx;'+
  'for(let idx=0;idx<routes.length;idx++){ const route=routes[idx];\n'+
  browser.slice(first,fill)+browser.slice(notes,end)+'\n}';
const {reference,flowReason,basisOf}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));

const fixtures=[];
for (const count of [0,1,1024,2048]) {
  const routes=[], share=new Float64Array(count), prev=count===1024?null:[];
  for(let i=0;i<count;i++) {
    const blocked=i%3===0?'export_ban':null;
    const flow=[0,1,2.999,3,3.001,4.999,5,5.01][i%8];
    const noted=[4,0,undefined,1,4][Math.floor(i/8)%5];
    const src=i%7===1?-1:1,dst=i%5===0?-2:2;
    routes.push({src,dst,nation:0,good:1,flow,noted,blocked,order:i%3?.25:0,
      seedAnchor:i%7===2?5:i%5?.2:0,waiting:i%4?3.75:0,margin:i/17,target:i/3,
      unpaid:10,seedFlow:12});
    share[i]=[0,1,.25,1/3,.99][i%5];
    if(prev)prev.push(i%7===0?'closed_leg':null);
  }
  const expected=structuredClone(routes), reasons=[];
  reference({tables,reason:r=>reasons.push(r)},expected,share,prev);
  const packet=routeOrderInputs(routes,share,prev);
  packet.basis=expected.map(r=>[r.src<0,r.order,r.waiting,r.unpaid]);
  fixtures.push({packet,routes,expected,share,reasons});
}
const opts={cwd:import.meta.dirname,encoding:'utf8'};
execFileSync('dotnet',['build','-c','Release','--nologo'],{...opts,stdio:'inherit'});
const input=fixtures.map(f=>JSON.stringify(f.packet)).join('\n')+'\n';
const lines=execFileSync('dotnet',['bin/Release/net8.0/OrderChecks.dll'],{...opts,input,maxBuffer:16*1024*1024}).trim().split(/\r?\n/);
const acts=new Set();
for (const [i,{packet,routes,expected,share,reasons}] of fixtures.entries()) {
  const result=JSON.parse(lines[i]);
  for(const helper of [flowReason,undefined]) {
    const actual=structuredClone(routes),records=[];
    applyRouteOrders({tables,reason:r=>records.push(r)},actual,share,result,helper);
    deepStrictEqual(actual,expected,'route orders '+packet.count);
    deepStrictEqual(records,reasons,'reasons '+packet.count);
  }
  deepStrictEqual(result.basis,expected.map(basisOf),'freight basis');
  for(const r of reasons)acts.add(r.act);
  console.log(routes.length,'orders and',reasons.length,'reasons matched');
}
for(const act of ['blocked','raise','cut','start','stop'])ok(acts.has(act),act);
