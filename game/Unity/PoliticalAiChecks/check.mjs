import '../../core/fiscal/events.js';
import '../../core/progress/triggers.js';
import { ensureEnactEvents } from '../../core/politics/enactevents.js';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { gunzipSync } from 'node:zlib';
import { crisis, crisisCost, year, yearCost } from '../../core/ai/cabinet.js';
import * as blocs from '../../core/ai/blocs.js';
import * as movements from '../../core/ai/movements.js';
import * as nationalize from '../../core/ai/nationalize.js';
import { decodeValue, encodeValue } from '../../saves/codec.js';
import { dateOf } from '../../core/state.js';

const dir = resolve(process.argv[2]);
const read = name => readFileSync(resolve(dir,name));
const tables = JSON.parse(read('aurelith.runtime.json'));
for (const t of Object.values(tables)) t.index = new Map(t.rows.map((r,i) => [r.id,i]));
const opening = JSON.parse(gunzipSync(read('aurelith.opening.gz')));
const dials = {arch:'granary_crown',C:.15,crisis:'lend_then_suspend',H:156,Hf:1,pacts:2};
ensureEnactEvents(tables);
const cases = [
  ['campaign decisions','crisis',w=>{
    const c={lg:0,target:1,start:0,mods:[],phase:1,setbacks:0};
    w.politics.campaign[0]=c;
    for (const event of ['EE_coalition_clause','EE_cunning_ballot_game'])
      w.events.cards.push({id:w.events.cards.length+1,nation:0,choice:-1,event,kind:'enactment',unit:{...c,roles:{A:0,B:1}}});
    w.events.cards.push({id:3,nation:0,choice:-1,event:'EE_coalition_clause',kind:'enactment',unit:{...c,start:1}});
  }],
  ['campaign concession','cabinet',w=>{
    w.politics.campaign[0]={lg:0,target:1,start:0,mods:[],phase:1,setbacks:0};
  }],
  ['gold drain and creditor answers','crisis',w=>{
    w.events.cards.push({id:1,nation:0,choice:-1,event:'M07'},
      {id:2,nation:0,choice:-1,event:'P5_DEFAULT',unit:{debtor:1},week:1000});
    w.credit.defaults=[{nation:1,kind:'partial',week:550},{nation:1,kind:'full',week:920}];
    w.nations.banking[0]=2;
  }],
  ['cabinet','cabinet',()=>{}],
  ['blocs','blocs',()=>{}],
  ['M09 default','crisis',w=>{
    w.events.cards.push({id:1,nation:0,choice:-1,event:'M09',stage:'default'});
    w.ai.band[0]=-2; w.nations.debt[0]=1e9; w.nations.outputYear[0]=1000;
  }],
  ['cancel suppression','movements',w=>{
    w.politics.mov={list:[{type:0,id:1,nation:0,typeId:tables.movements.rows[0].id,
      action:{kind:'suppress'},activism:.1,support:.3}]};
  }],
  ['compare movements','movements',w=>{
    w.politics.mov={list:tables.movements.rows.map((r,i)=>({type:i,id:i+1,nation:0,typeId:r.id,
      action:null,activism:.65,support:.3}))};
    w.politics.ruling[0]=1;
  }],
  ['command economy','nationalize',w=>{
    w.nations.econ[0]=3; w.politics.rad.fill(0);
  }],
  ['idle','crisis',w=>{ w.ai.cardDone[0]=1; w.banks.panic[0]=0; }],
  ['panic','crisis',w=>{ w.banks.panic[0]=1; }],
  ['answered','crisis',w=>{ w.banks.panic[0]=1; w.ai.cardDone[0]=1; }],
  ['pending','crisis',w=>{ w.banks.panic[0]=1; w.central.card[0]=1; }],
  ['panic and drain','crisis',w=>{
    w.banks.panic[0]=1; w.nations.banking[0]=3; w.nations.standard[0]=2;
    w.nations.tech[tables.techs.index.get('T-38')]=1; w.ai.goldRing.fill(1000);
    w.banks.gold[0]=500; w.central.gold[0]=50; w.banks.loss12[0]=60; w.banks.capital[0]=-50;
  }],
  ['empty movements','movements',w=>{ w.politics.mov={list:[]}; }],
  ['market','nationalize',w=>{ w.nations.econ[0]=1; }],
  ['absent politics','cabinet',w=>{ delete w.diplo; delete w.politics; }],
  ['absent command government','nationalize',w=>{ w.nations.econ[0]=3; delete w.politics; }],
];
const desks = {blocs,crisis:{run:crisis,cost:crisisCost},cabinet:{run:year,cost:yearCost},movements,nationalize};
const root = import.meta.dirname;
if (!process.argv[3]) execFileSync('dotnet',['build',root,'-c','Release'],{stdio:'inherit'});
const child = spawn('dotnet',[process.argv[3]??resolve(root,'bin/Release/net8.0/PoliticalAiChecks.dll'),dir],{stdio:['pipe','pipe','inherit']});
const output = createInterface({input:child.stdout})[Symbol.asyncIterator]();
const exited = once(child,'exit');
try {
  for (const [name,desk,mutate] of cases) {
    const world=decodeValue(opening.state);
    world.events.cards=[];
    mutate(world);
    const save={...opening,state:encodeValue(world),inbox:[]};
    const reasons=[], commands=[], handlers=new Proxy({},{get:()=>true});
    const ctx={tables,world,date:dateOf(world.week),handlers,
      issue:c=>commands.push(c),reason:r=>reasons.push({week:world.week,...r})};
    const cost=desks[desk].cost(ctx,0,dials);
    const units=desks[desk].run(ctx,0,dials);
    child.stdin.write(JSON.stringify({save,dials,desk})+'\n');
    const row=await output.next();
    assert.equal(row.done,false,name);
    assert.deepEqual(JSON.parse(row.value),{cost,units,commands,reasons,recent:world.ai.recent[0],cardDone:world.ai.cardDone[0]},name);
  }
} finally { child.stdin.end(); }
assert.equal((await exited)[0],0);
console.log(cases.length+' native political AI world comparisons passed');
