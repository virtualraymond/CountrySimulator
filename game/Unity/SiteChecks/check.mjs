import {execFileSync} from 'node:child_process';
import {deepStrictEqual,ok} from 'node:assert';
import {resolve,join} from 'node:path';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {loadTables} from '../../data/load.js';
import {gunzipSync} from 'node:zlib';
import {decodeValue} from '../../saves/codec.js';
import {progress} from '../../core/finance/investment.js';
import {HOLDER} from '../../core/money.js';
import {labourParams} from '../../core/labour/params.js';
import {listServices} from '../../core/state.js';

const dir=resolve(process.argv[2] ?? join(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {tables}=await loadTables(['tables','aurelith'].map(s=>pathToFileURL(resolve(import.meta.dirname,'../../data',s))));
const data=text=>'data:text/javascript;base64,'+Buffer.from(text).toString('base64');
const source=new URL('../../core/finance/investment.js',import.meta.url);
const browser=readFileSync(source,'utf8').replace(/from '(\.[^']+)'/g,(_,path)=>"from '"+new URL(path,source).href+"'");
const code=readFileSync(new URL('../Tools/views/sites.mjs',import.meta.url),'utf8')
  .replace('../core/finance/investment.js',data(browser+'\nexport {rampWeeks};'))
  .replaceAll("'../core/","'"+new URL('../../core/',import.meta.url).href);
const {siteInputs,applySites}=await import(data(code));
const nGoods=tables.goods.rows.length,nK=listServices(tables).length;
const f=(n,x=0)=>new Float64Array(n).fill(x);
const mat=tables.goods.rows[0].id;
const site=(extra={})=>({type:'mill',state:0,nation:0,ownerType:HOLDER.OWNERS,owner:0,size:1,age:8,crewWeeks:100,
  weeks:13,workDone:31,cost:104.67,cash:4,credit:10,rate:11.4,stuck:0,stall:0,
  mat:{[mat]:14},got:{[mat]:1.21},gotWeek:{[mat]:.13},want:{[mat]:.47},fb:{[mat]:.042},
  cpWk:4.8,cpAsk:6,cpPost:4.8,payWk:3.51,payWkG:{[mat]:.23},...extra});
const fixtures=[];
function context(world){
  const reasons=[];
  return {world,tables,scratch:{prod:{}},reasons,reason:r=>reasons.push(r)};
}
function fixture(label,sites,edit=()=>{}){
  const w={week:18,dims:{nStates:1,nNations:2,nGoods},sites:sites.map((s,id)=>({...s,id})),
    states:{nation:[0]},nations:{ownersCash:Float64Array.of(5000,8000),par:Float64Array.of(.9,1.24),goldNet:f(2)},
    banks:{deposits:f(2,120),loans:f(2,90)},flows:{bankOp:f(2)},credit:{loans:[{id:1,bank:0,cur:0,principal:10,arrears:1}]},
    labour:{wage:f(labourParams(tables).nP,1.08)},markets:{price:f(nGoods,1.23)},services:{price:f(nK,1.66),band:f(nK)},
    invest:{constructionReceipts:[{old:true}]},buildings:[{type:'mill',id:'mill0',state:0,ownerType:HOLDER.OWNERS,
      ownerNation:0,levels:2,built:2,capacity:2,cash:7,book:18,loanIds:[]}]};
  edit(w);
  const actual=context(w),expected=context(structuredClone(w));
  const packet=siteInputs(actual);
  progress(expected);
  fixtures.push({label,packet,actual,expected});
}
fixture('empty',[site({done:true}),site({abandoned:true})]);
fixture('shared funding',[site(),site(),site({owner:1}),site({ownerType:HOLDER.TREASURY})],
  w=>{w.nations.ownersCash[0]=1250;w.bureau={s:[.24]};w.politics={buildMult:[.67]};});
fixture('no CP price',[site({skip:{[mat]:7.34},stall:1,cpAsk:0,cpPost:0,rate:2.23})],w=>w.services.price.fill(0));
fixture('early and final levels',[site({size:4,workDone:49}),site({size:2,sizeAll:4,workDone:99,loanId:1})]);
fixture('opening with loan',[site({crewWeeks:31.5,loanId:1,credit:0,ownerType:HOLDER.TREASURY})]);
fixture('rail and foreclosed',[site({size:5,type:'railway',leg:0}),site({size:6,foreclosed:true,bank:0})]);
const idle={cpWk:0,cpPost:0,stuck:51,gotWeek:{[mat]:0},payWk:0};
fixture('stalls',[site({...idle,cpAsk:0}),site({...idle,cpPost:3}),site({...idle,loanId:1})],
  w=>w.nations.ownersCash.fill(0));
const retool={b:0,method:tables.methods.rows[0].id};
fixture('retool late',[site({...idle,retool,crewWeeks:0,workDone:0,loanId:1}),site({retool,crewWeeks:0,workDone:0,weeks:24})]);
fixture('retool ready',[site({retool,crewWeeks:0,workDone:0,age:12,got:{[mat]:.99*14}})]);
fixture('abandoned switch',[site({retool:{...retool,b:4},crewWeeks:0,workDone:0,age:12,got:{[mat]:14}})]);
fixture('no investment book',[site({cpWk:0,payWk:0,cpAsk:0,cpPost:0})],w=>delete w.invest);
// Isolate one synthetic completion in a copy of the opening queue. This also
// exercises the new-building method and staffing hooks with complete tables.
{
  const w=decodeValue(JSON.parse(gunzipSync(readFileSync(join(dir,'aurelith.opening.gz')))).state);
  const first=w.sites.find(s=>!s.done&&!s.abandoned&&!s.retool&&s.crewWeeks>0&&s.type!=='railway'&&
    !w.buildings.some(b=>b.type===s.type&&b.state===s.state&&!b.closed&&!b.plot));
  if(first) {
    first.cpWk=first.crewWeeks*100;
    const actual=context(w),expected=context(structuredClone(w));
    const packet=siteInputs(actual);
    progress(expected);
    ok(expected.world.buildings.length>actual.world.buildings.length);
    fixtures.push({label:'new building',packet,actual,expected});
  }
}
const opts={cwd:import.meta.dirname,encoding:'utf8'};
execFileSync('dotnet',['build','-c','Release','--nologo'],{...opts,stdio:'inherit'});
const input=fixtures.map(x=>JSON.stringify(x.packet)).join('\n')+'\n';
const lines=execFileSync('dotnet',['bin/Release/net8.0/SiteChecks.dll',dir],{...opts,input,maxBuffer:16*1024*1024}).trim().split(/\r?\n/);
const acts=new Set();
for(const [j,{label,actual,expected}] of fixtures.entries()){
  applySites(actual,JSON.parse(lines[j]));
  deepStrictEqual(actual.world,expected.world,label+' world');
  deepStrictEqual(actual.scratch,expected.scratch,label+' scratch');
  deepStrictEqual(actual.reasons,expected.reasons,label+' reasons');
  for(const r of actual.reasons)acts.add(r.act);
}
for(const act of ['finish','method','stall','resume','foreclose','abandon'])ok(acts.has(act),act);
console.log(fixtures.length,'isolated construction queues matched including receipts, top-ups, foreclosure, retooling and early openings');
