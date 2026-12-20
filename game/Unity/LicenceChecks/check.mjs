import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { gunzipSync } from 'node:zlib';

const dir=resolve(process.argv[2]??resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(dir,name));
const views=new URL('../Tools/views/',import.meta.url);
const hooks=registerHooks({
  resolve(spec,ctx,next) {
    if(ctx.parentURL?.startsWith(views.href)&&spec.startsWith('../core/')) return next('../../'+spec,ctx);
    return next(spec,ctx);
  },
});
const {licences}=await import('../Tools/views/licences.mjs');
const {processOrders,payRoyalties,licencePrice}=await import('../../core/research/licences.js');
const {learn}=await import('../../core/research/research.js');
const {FX_FEE}=await import('../../core/trade/tariffs.js');
const {LINE}=await import('../../core/fiscal/consts.js');
const {decodeValue}=await import('../../saves/codec.js');
hooks.deregister();

const map='aurelith';
const tables=JSON.parse(read(map+'.runtime.json'));
for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
const {state}=JSON.parse(gunzipSync(read(map+'.opening.gz')));
const fields=['dims','research','nations','states','banks','fin','flows','credit','fiscal','continent'];
const opening=decodeValue(Object.fromEntries(fields.map(key=>[key,state[key]])));
const nt=tables.techs.rows.length, nn=opening.dims.nNations;
const tech=id=>tables.techs.index.get(id);
const [a,b,c,d]=['P-01','P-08','P-02','P-23'].map(tech);
const price=licencePrice(tables,a);
function context(world) {
  const events=[];
  const record=info=>events.push([info,world.research.licences.length,Array.from(world.nations.treasury),Array.from(world.research.sunk)]);
  return {world,tables,events,alert:record,reason:record};
}

function fixture(mode) {
  const w=structuredClone(opening), r=w.research, n=w.nations;
  w.week=600;
  w.buildings=[];
  n.tech.fill(0);
  n.treasury.fill(1e6);
  n.ownersCash.fill(0);
  n.par.set([1.25,0.8,1.65,0.59]);
  n.patents=new Uint8Array(nn).fill(1);
  w.banks.gold.fill(1e7);
  w.banks.silver.fill(1e7);
  r.sells=new Uint8Array(nn).fill(1);
  r.prog.fill(1.875);
  r.sunk.fill(3.25);
  r.royaltyMonth.fill(224);
  const owns=(nation,...items)=>{for(const t of items) n.tech[nation*nt+t]=1;};
  const order=(seq,nation,seller,tech,mode='sum')=>r.orders.push({seq,nation,seller,tech,mode});
  const live=(tech,seller,until=601,mode='royalty')=>r.licences.push({tech,seller,buyer:0,mode,week:until-520,until});
  const firm=(owner,method,cash,revenue)=>w.buildings.push({state:w.states.nation.indexOf(owner),method,cash,acct:{revenue}});
  if(mode==='reserves'||mode==='no-fiscal') {
    owns(1,a);
    order(1,0,1,a);
    w.banks.gold[0]=0;
    w.banks.silver[0]=0;
    if(mode==='no-fiscal') {
      delete w.fin; delete w.fiscal;
    }
  }
  if(mode==='late') {
    owns(0,a); owns(1,a);
    live(a,1,599);
    order(3,0,1,a,'royalty');
    order(2,0,1,a);
  }
  if(mode==='rejections') {
    owns(1,a,b,c); owns(2,a); owns(3,a); owns(0,b);
    n.patents[2]=0;
    r.sells[3]=0;
    n.treasury[0]=0;
    order(6,0,1,a); order(4,0,2,a); order(2,0,1,b); order(3,0,1,c);
    order(1,0,4,b); order(5,0,3,a);
  }
  if(mode==='dependencies') {
    owns(1,a,b,c);
    order(6,3,0,a); order(4,0,1,c); order(3,0,1,b); order(2,0,1,a);
    order(5,0,1,a,'royalty'); order(1,0,1,c);
  }
  if(mode==='rebuy'||mode==='short') {
    owns(1,a); owns(2,b);
    n.treasury[0]=price/n.par[0];
    const received=(1-FX_FEE)*(price/n.par[0])*(n.par[0]/n.par[1]);
    n.treasury[1]=licencePrice(tables,b)/n.par[1]-received-(mode==='short'?0.001:0);
    order(20,1,2,b); order(1,0,1,a);
  }
  if(mode==='royalty'||mode==='legacy'||mode==='expired') {
    owns(1,a);
    live(d,2,mode==='expired'?600:601);
    live(a,3,600); live(a,4,800,'sum');
    if(mode!=='expired') order(1,0,1,a,'royalty');
    firm(0,'derrick.cable_tool_well',7.125,100);
    firm(0,'coalmine.steam_pumps+coalmine.explosives.none',12,20.375);
    firm(0,'ironmine.steam_pumps',-0.75,234);
    firm(0,null,90,1000);
    firm(0,'retired',40,250);
    firm(0,'goldmine.steam_pumps',200,-50);
    firm(1,'coalmine.steam_pumps',12,200);
    if(mode==='legacy') {
      delete n.patents; delete r.sells; delete w.fin; delete w.fiscal;
    }
  }
  return w;
}

execFileSync('dotnet',['build','-c','Release','--nologo'],{cwd:import.meta.dirname,stdio:'inherit'});
const worker=spawn('dotnet',['bin/Release/net8.0/LicenceChecks.dll',dir],{cwd:import.meta.dirname,stdio:['pipe','pipe','inherit']});
const closed=once(worker,'close');
const lines=createInterface({input:worker.stdout})[Symbol.asyncIterator]();

async function drive(g,map) {
  let step=g.next();
  while(!step.done) {
    const {packet,phase}=step.value;
    assert.ok(['licences','royalties'].includes(phase));
    worker.stdin.write(JSON.stringify({...packet,map,phase})+'\n');
    step=g.next(JSON.parse((await lines.next()).value));
  }
  return step.value;
}

try {
  for(const mode of ['empty','rejections','dependencies','rebuy','short','royalty','legacy','expired','reserves','no-fiscal','late']) {
    const w=fixture(mode), actual=context(w), expected=context(structuredClone(w));
    const weeks=mode==='legacy'?4:5;
    processOrders(expected);
    payRoyalties(expected,weeks);
    await drive(licences(actual,weeks,learn),map);
    assert.deepEqual(actual.events,expected.events);
    assert.deepEqual(actual.world,expected.world);
    const codes=actual.events.map(([e])=>e.code).filter(Boolean);
    const r=w.research;
    assert.equal(r.orders.length,0);
    if(mode==='rejections') assert.deepEqual(codes,['seller','known','needs','patents','refused','cash']);
    if(mode==='dependencies') {
      assert.deepEqual(codes,['needs','known']);
      assert.deepEqual(r.licences.map(l=>l.tech),[a,b,c,a]);
      assert.equal(r.sunk[0],3.25+3*1.875);
    }
    if(mode==='late') assert.deepEqual(codes,['known','known']);
    if(mode==='reserves') {
      assert.equal(w.credit.loans.length,opening.credit.loans.length+1);
      assert.equal(w.credit.loans.at(-1).kind,'interbank');
    }
    if(mode==='short') assert.deepEqual(codes,['cash']);
    if(mode==='rebuy') {
      assert.equal(r.licences.length,2);
      assert.equal(w.nations.ownersCash[0],FX_FEE*(price/w.nations.par[0]));
      assert.equal(w.flows.spendWeek[LINE.LICENCES],price/w.nations.par[0]);
    }
    if(mode==='royalty'||mode==='legacy') {
      assert.equal(r.licences.at(-1).until,1120);
      assert.equal(w.buildings[0].cash,0);
      assert.equal(r.royaltyMonth[0],7.125+0.01*20.375*weeks);
      assert.equal(w.buildings.at(-1).cash,12);
    } else assert.ok(r.royaltyMonth.every(v=>v===0));
    console.log(mode,actual.events.length,'ordered callbacks, licences, fees and ledgers matched');
  }
} finally {
  worker.stdin.end();
  await closed;
}
