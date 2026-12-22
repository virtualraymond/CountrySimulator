import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {decodeValue} from '../../saves/codec.js';
import {saleOffer} from '../../core/fiscal/statebuild.js';
import {offer} from '../../core/fiscal/nationalize.js';
import {subsidisedOf} from '../../core/fiscal/levies.js';
import {methodOpen,stepOpen,lawForbidding} from '../../core/research/gates.js';
import {liveRetools} from '../../core/finance/investment.js';
import {buildPlan} from '../../worker/build-plan.js';

const root=resolve(process.argv[2]);
const {methodInputs}=await import(new URL('file:///'+join(root,'Runtime/views/buildings.mjs').replaceAll('\\','/')));
execFileSync('dotnet',['build',import.meta.dirname,'-c','Release'],{stdio:'inherit'});
for(const [map,queued] of [['aurelith'],['aurelith',true]]) {
  const tables=JSON.parse(readFileSync(join(root,map+'.runtime.json')));
  for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const opening=JSON.parse(gunzipSync(readFileSync(join(root,map+'.opening.gz'))));
  const w=decodeValue(opening.state),sim={world:w,tables,inbox:[]},n=0;
  const extra={};
  if(queued) {
    const state=w.states.nation.indexOf(n),type="farm";
    extra.queue=w.fiscal.queue=[{nation:n,state,type,size:1,week:0}];
    extra.sites=w.sites=[1,2].map(id=>({id,state,type,size:1,ownerType:4,owner:n,purpose:"state",nation:n,
      cash:12,mat:{iron:2},got:{iron:1},age:3,workDone:6,crewWeeks:16,cpLast:2,ownLast:1,stuck:0}));
    extra.inbox=sim.inbox=[{kind:"state_build",nation:tables.nations.rows[n].id,args:{state:tables.states.rows[state].id,type,size:1}}];
  }
  const actual=JSON.parse(execFileSync('dotnet',[join(import.meta.dirname,'bin/Release/net8.0/BuildingViewChecks.dll'),root,map],{input:JSON.stringify(extra),maxBuffer:128*1024*1024}));
  // Recreate the pool-only reference without changing the native input.
  w.banks.room.fill(0);
  const expected={funding:buildPlan({sim,me:n},null),methodInputs:methodInputs(sim,n),methodLocks:{},
    buildings:w.buildings.filter(b=>w.states.nation[b.state]===n).map(b=>({...b,sale:saleOffer(w,tables,b,n),subsidised:subsidisedOf(w,n,b),nat:offer(w,tables,b,n)})),
    retooling:[...liveRetools(w)].map(b=>w.buildings[b].id)};
  for(const m of tables.methods?.rows??[]) if(!methodOpen(w,tables,n,m.id)) expected.methodLocks[m.id]=m.needsText||'Requires research';
  for(const r of tables.methodsteps?.rows??[]) {
    if(!stepOpen(w,tables,n,r)) expected.methodLocks[r.id]=r.needsText||'Requires research';
    const law=lawForbidding(w,tables,n,r);
    if(law) expected.methodLocks[r.id]??='Forbidden by '+law;
  }
  for(const type of ['farm','railway','port','school','coalmine','garment','mill'])
    if(tables.buildings.index.has(type) && (!queued || type==="farm")) {
      const plan=expected[type]=buildPlan({sim,me:n},type);
      // Population reports the household total across professions, independently of hiring estimates.
      const jobless=w.households?.jobless;
      if(jobless?.length===tables.states.rows.length) {
        for(const row of plan.investors.states) {
          const count=jobless[tables.states.index.get(row.state)];
          row.jobless=Number.isFinite(count)?count:null;
        }
      }
      const built=new Map();
      plan.builtByType={};
      for(const b of w.buildings) {
        if(b.into!=null || w.states.nation[b.state]!==n) continue;
        const state=tables.states.rows[b.state].id;
        const levels=(b.plot || b.type==="plots" ? b.built : b.levels)??0;
        plan.builtByType[b.type]=(plan.builtByType[b.type]??0)+levels;
        if(b.type===type) built.set(state,(built.get(state)??0)+levels);
      }
      for(const row of plan.investors.states)if(row.funding){
        row.funding.loan=0;
        const observed=actual[type].investors.states.find(x=>x.state===row.state);
        assert.equal(observed.funding.loan,0);
        assert.equal(observed.funding.rate,null);
        if(!observed.hold)assert.ok(observed.funding.equity<=observed.funding.available);
      }
      for(const row of plan.states) row.built=built.get(row.state)??0;
    }
  for(const [key,value] of Object.entries(expected)) assert.deepEqual(actual[key],JSON.parse(JSON.stringify(value)));
  console.log(map,queued?"active":"opening",actual.buildings.length,'building rows and funding matched');
}
