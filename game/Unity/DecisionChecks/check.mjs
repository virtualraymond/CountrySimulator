import { execFileSync } from 'node:child_process';
import { deepStrictEqual, ok } from 'node:assert';
import { resolve, join } from 'node:path';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { loadTables } from '../../data/load.js';
import { decodeValue } from '../../saves/codec.js';
import { decide, needs, nationMean, linesOf } from '../../core/labour/market.js';
import { labourParams } from '../../core/labour/params.js';
import { HOLDER } from '../../core/money.js';
import { MAPS } from '../../ui/session.js';

const dir=resolve(process.argv[2] ?? join(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const source=readFileSync(new URL('../Tools/views/decisions.mjs',import.meta.url),'utf8')
  .replaceAll("'../core/", "'"+new URL('../../core/',import.meta.url).href);
const {decisionInputs,applyDecisions}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const staffingCode=readFileSync(new URL('../Tools/views/staffing.mjs',import.meta.url),'utf8')
  .replaceAll("'../core/", "'"+new URL('../../core/',import.meta.url).href);
const {staffingInputs}=await import('data:text/javascript;base64,'+Buffer.from(staffingCode).toString('base64'));
const samples=[], triggers=new Set();
function ctx(world,tables) {
  const reasons=[];
  return {world,tables,scratch:{},reasons,reason:r=>reasons.push({week:world.week,...r})};
}
for(const map of MAPS.filter(m=>['aurelith','test5'].includes(m.id))) {
  const {tables}=await loadTables([map.tables,map.map].map(x=>pathToFileURL(resolve(import.meta.dirname,'../..',x))));
  const seed=JSON.parse(gunzipSync(readFileSync(join(dir,map.id+'.opening.gz'))));
  const lp=labourParams(tables);
  for(const [synthetic,native] of [[false,true],[true,true],[true,false]]) {
    const world=decodeValue(structuredClone(seed.state));
    world.week=50;
    if(synthetic) {
      const template=world.buildings.find(b=>!b.plot && b.ownerType!==HOLDER.TREASURY &&
        !tables.buildings.rows[tables.buildings.index.get(b.type)]?.public && linesOf(tables,lp,b).length>0);
      const publicRow=world.buildings.find(b=>b.type==='construction');
      world.buildings=Array.from({length:36},(_,i)=>({...structuredClone(template),id:'plant'+i,capacity:4,
        opened:0,cool:0,hireWait:0,revE:10000,costE:4000,wage:10,run:1,closed:false,mothballed:false,moth:0}));
      if(publicRow) world.buildings.splice(18,0,structuredClone(publicRow));
      world.labour.pins=[];
    }
    const actual=ctx(world,tables);
    needs(actual);
    if(synthetic) {
      for(const [b,bd] of world.buildings.entries()) {
        if(bd.type==='construction')continue;
        const pin={building:bd.id,margin:.3,reserve:0,rho:.6};
        world.labour.pins.push(pin);
        const fill=b%2 ? 1 : .2;
        bd.emp=Array.from(actual.scratch.emp.full[b],x=>x*fill);
        bd.vacWk=4;
        switch (b) {
          case 0: bd.wageWk=49; break;
          case 1: pin.margin=.05; pin.rho=2; break;
          case 2: bd.wage=0;break;
          case 3: bd.coverShortWk=49;break;
          case 4: bd.coverShortWk=49;bd.subsidised=true;break;
          case 5: pin.tau='hold';break;
          case 6: pin.tau=.12;break;
          case 7: pin.margin=-1;bd.grewWeek=49;bd.grewLv=4;break;
          case 8: bd.opened=49; break;
          case 9: bd.emp.fill(0);delete pin.margin;bd.wage=0;break;
          case 10: bd.hireWait=2;bd.cool=2;break;
          case 11: pin.margin=0;pin.reserve=.7;pin.rho=2;break;
          case 12: pin.margin=.2;bd.revE=.01;break;
          case 13: bd.ownerType=HOLDER.TREASURY;break;
          case 14: bd.vacWk=3;pin.rho=1;bd.hireFail=1;break;
          case 15: bd.closed=true;break;
          case 16: bd.mothballed=true;break;
          case 17: bd.soldAvg=Object.fromEntries(tables.goods.rows.map(r=>[r.id,0]));bd.subsidised=true;delete pin.margin;break;
          case 20: bd.wage=0;pin.margin=.09;pin.rho=1.5;break;
          case 21: bd.capacity=0;break;
          case 22: bd.subsidised=true;pin.margin=-1;break;
          case 23: pin.margin=0;bd.opened=40;pin.rho=2;break;
          case 24: pin.margin=0;pin.rho=2;break;
          case 25: bd.emp.fill(0);break;
        }
      }
    }
    const expected=ctx(structuredClone(world),tables);
    expected.scratch=structuredClone(actual.scratch);
    decide(expected);
    for(const r of expected.reasons) triggers.add(r.kind==='fire'?r.because[0].factor:r.act);
    const packet=decisionInputs(actual,native,native);
    const first=packet.rows.findIndex(r=>r.meanIndex!=null);
    packet.first=first;
    packet.calls=first>=0 && native ? 1 : 0;
    if(native) {
      packet.staffing=staffingInputs(actual);
      if(first>=0) {
        const snapshot=structuredClone(world);
        for(const {b} of packet.rows.slice(0,first)) snapshot.buildings[b].wage=expected.world.buildings[b].wage;
        packet.means=Array.from(nationMean(snapshot,tables,lp));
      }
    }
    samples.push({packet,actual,expected,id:map.id+(synthetic?' synthetic':' opening')+(native?' native':' fallback')});
  }
}

const opts={cwd:import.meta.dirname,encoding:'utf8'};
execFileSync('dotnet',['build','-c','Release','--nologo'],{...opts,stdio:'inherit'});
const input=samples.map(s=>JSON.stringify(s.packet,(key,x)=>{
  if(typeof x==='number') ok(Number.isFinite(x),'non-finite '+key);return x;
})).join('\n')+'\n';
const lines=execFileSync('dotnet',['bin/Release/net8.0/DecisionChecks.dll'],{...opts,input,maxBuffer:32*1024*1024}).trim().split(/\r?\n/);
for(const [i,{actual,expected,id}] of samples.entries()) {
  applyDecisions(actual,JSON.parse(lines[i]));
  deepStrictEqual(actual.world.labour.wk,expected.world.labour.wk,id+' diagnostics');
  for(const [b,bd] of expected.world.buildings.entries()) {
    deepStrictEqual(actual.world.buildings[b],bd,id+' building '+b);
    for(const k of ['req','cut','got','lay']) deepStrictEqual(actual.scratch.emp[k][b],expected.scratch.emp[k][b],id+' '+k+' '+b);
  }
  deepStrictEqual(actual.reasons,expected.reasons,id+' reasons');
  console.log(id,actual.world.buildings.length,'buildings',actual.reasons.length,'reasons');
}
for(const key of ['floor','rise','fall','expected_margin','unpaid_cover','sales'])ok(triggers.has(key),key);
console.log('All decision patches, hiring requests, cuts, diagnostics and reasons matched.');
