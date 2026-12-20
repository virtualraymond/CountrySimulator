import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { weekly } from '../../core/finance/centralbank.js';
import { decodeValue } from '../../saves/codec.js';

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {centralBankInputs,applyCentralBank}=await import(pathToFileURL(resolve(content,'Runtime/views/central-bank.mjs')));
const read=name=>readFileSync(resolve(content,name));
function dotnet(args,input) {
  const result=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:32*1024*1024});
  if (result.error) throw result.error;
  if (result.status) throw Error(result.stdout+result.stderr);
  return result.stdout.trim();
}

function fixture(tables,base,mode) {
  const world=structuredClone(base), c=world.central, b=world.banks;
  const reasons=[], ctx={tables,world,date:{monthEnd:mode!=='mid'},reasons,reason:r=>reasons.push(r)};
  if (mode==='opening') return ctx;
  if (mode==='off') { delete world.central; return ctx; }
  world.week=mode==='mid' ? 11 : 16;
  world.continent.bullion={silverPrice:mode==='worthless' ? 0 : 1/14.32};
  world.nations.banking.fill(mode==='no law' ? 2 : 3);
  world.nations.tech.fill(mode==='no tech' ? 0 : 1);
  c.ringHead=mode==='repay' ? 4 : 12;
  for (let i=0;i<world.dims.nNations;i++) {
    world.nations.par[i]=i%4===0 ? 0 : 1.72;
    c.loansRing[i*13+c.ringHead]=i%3===0 ? 110 : 99;
    c.loansRing[i*13+(c.ringHead+1)%13]=i%7 ? 85 : 0;
    c.gold[i]=i%3 ? 2 : 0;
    c.silver[i]=i%5 ? 173 : 1;
    c.rate[i]=[.02,.03,.05,.077,.1][i%5];
    c.rateTarget[i]=i%2 ? .14 : .001;
    c.manual[i]=i%4;
    c.limitFactor[i]=[1.74,.76,1.1,.99][i%4];
    c.card[i]=i%5;
    c.lent[i]=i%3 ? 11.23 : 1e-10;
    b.conf[i]=mode==='repay' ? 43 : [22,30,60,40,29.99][i%5];
    b.panic[i]=mode==='repay' ? 0 : i%2;
    b.gold[i]=i%4 ? .01 : 0;
    b.silver[i]=i%6 ? 8.7 : .01;
    b.deposits[i]=i%3 ? 57.31 : 0;
    b.capital[i]=i%7===4 ? -3 : 2.33;
    b.cbDebt[i]=-2.53;
    b.loans[i]=.021*i;
  }
  const h=world.households;
  for (let s=0;s<world.dims.nStates;s++) {
    const n=world.states.nation[s];
    h.labour[s]=n%5===0 ? 0 : (s+1)/13;
    h.jobless[s]=h.labour[s]*[.02,.055,.07,.085,.16][n%5];
  }
  if (mode==='no labour') delete world.labour;
  if (mode==='no banks') delete world.banks;
  return ctx;
}

dotnet(['build','-c','Release']);
let count=0, events=0;
const acts=new Set();
for (const {id,hash} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const {state:w}=JSON.parse(gunzipSync(read(id+'.opening.gz')));
  const base=decodeValue({dims:w.dims,week:w.week,central:w.central,banks:w.banks,
    nations:{banking:w.nations.banking,tech:w.nations.tech,par:w.nations.par},
    continent:{rate:w.continent.rate,bullion:{silverPrice:w.continent.bullion.silverPrice}},
    labour:{},states:{nation:w.states.nation},households:{jobless:w.households.jobless,labour:w.households.labour}});
  const modes=['opening','off','mid','month','repay','no law','no tech','no labour','no banks','worthless'];
  const cases=modes.map(mode=>fixture(tables,base,mode));
  const input=cases.map(ctx=>JSON.stringify(centralBankInputs(ctx))).join('\n');
  const results=dotnet(['bin/Release/net8.0/CentralBankChecks.dll',content,id,hash],input).split(/\r?\n/);
  assert.equal(results.length,cases.length);
  cases.forEach((actual,i)=>{
    const expected=fixture(tables,base,modes[i]);
    weekly(expected);
    applyCentralBank(actual,JSON.parse(results[i]));
    const label=id+' '+modes[i];
    for (const key of ['central','banks','continent']) {
      const a=actual.world[key], b=expected.world[key];
      if (!b) { assert.equal(a,b); continue; }
      for (const field of Object.keys(b)) assert.deepEqual(a[field],b[field],label+' '+key+'.'+field);
    }
    assert.equal(actual.reasons.length,expected.reasons.length,label);
    expected.reasons.forEach((r,j)=>{
      assert.deepEqual(actual.reasons[j],r,label+' reason '+j);
      acts.add(r.act);
      events++;
    });
    count++;
  });
}
assert.deepEqual([...acts].sort(),['limit','lolr','lolr_repaid','rate']);
console.log(`CentralBankChecks: ${count} fixtures, ${events} ordered reasons, all reserve and policy fields matched.`);
