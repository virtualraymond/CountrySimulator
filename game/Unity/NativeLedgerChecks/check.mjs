import {createSim} from '../../core/tick.js';
import {createLedger} from '../../core/ledger.js';
import {PHASE2_CHECKS} from '../../core/trade/checks.js';
import {PHASE3_CHECKS} from '../../core/finance/checks.js';
import {makeEnvelope} from '../../saves/envelope.js';
import {loadTables,loadSource} from '../../data/load.js';
import {canonicalJson} from '../../core/hash.js';
import {GAME_VERSION} from '../../worker/host.js';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';

const sources=['tables','map'].map(s=>new URL('../../tests/fixtures/'+s+'/',import.meta.url));
const {tables,hash}=await loadTables(sources);
const raw=Object.assign({},...(await Promise.all(sources.map(loadSource))).map(s=>s.raw));
for(const key in raw) raw[key].rows=tables[key].rows;
const cases=[canonicalJson(raw)], expected=[];
for(const banking of [false,true]) for(const network of [false,true]) for(const fault of [false,true]){
  const sim=createSim({tables,tablesHash:hash,seed:'7',network});
  const nation=tables.nations.rows[0].id;
  const w=sim.world;
  if(!banking) delete w.fin;
  if(fault && w.fin){
    w.credit.loans.push({bank:0,cur:0,bType:0,bId:0,principal:33,arrears:2});
    w.credit.bonds.push({holderType:"bank",holder:0,issuer:0,face:17});
  }
  cases.push(JSON.stringify(makeEnvelope(sim,{nation,gameVersion:GAME_VERSION})),fault?'fault':'clean');
  const ledger=createLedger(w.fin?PHASE3_CHECKS:PHASE2_CHECKS);
  ledger.begin(w,tables);
  if(fault){
    w.stocks.qty[0]+=13;
    w.stocks.inTransit[0]+=23;
    w.nations.treasury[0]+=1000000;
    w.households.cash[0]=NaN;
  }
  expected.push(ledger.end(w,tables));
}
const cwd=import.meta.dirname;
execFileSync('dotnet',['build','-c','Release'],{cwd,stdio:'inherit',windowsHide:true});
const out=execFileSync('dotnet',['bin/Release/net8.0/NativeLedgerChecks.dll'],{
  cwd,input:cases.join('\n')+'\n',encoding:'utf8',windowsHide:true
});
const normalize=x=>JSON.parse(JSON.stringify(x,(_,v)=>typeof v==='number'&&!Number.isFinite(v)?String(v):v));
const actual=out.trim().split(/\r?\n/).map(s=>JSON.parse(s));
assert.deepEqual(actual,normalize(expected));
console.log('Native ledger matched all cases, ordered break counts',actual.map(a=>a.length));
