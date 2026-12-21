import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {dateOf} from '../../core/state.js';
import {decodeValue,encodeValue} from '../../saves/codec.js';
import {weeklyInnovation,researchable} from '../../core/research/research.js';
import {runResearch} from '../../core/stages/research.js';

const dir=resolve(process.argv[2]);
const root=mkdtempSync(join(tmpdir(),'research-'));
const file=name=>join(root,name);
const dll=join(import.meta.dirname,'bin/Release/net8.0/NativeResearchChecks.dll');
try {
for (const id of process.argv.slice(3).length?process.argv.slice(3):['aurelith','earth1836']) {
  const tables=JSON.parse(readFileSync(join(dir,id+'.runtime.json')));
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const opening=JSON.parse(gunzipSync(readFileSync(join(dir,id+'.opening.gz'))));
  opening.nation??=tables.nations.rows[0].id;
  for (const week of [0,3,12]) {
    const world=decodeValue(opening.state), reasons=[];
    world.week=opening.week=week;
    const r=world.research;
    if (r && id==='aurelith') {
      world.diplo.union[0]=0;
      world.diplo.blocs=[{leader:0,principles:{advanced_research:3}}];
      world.schools.size[0]=2.5;
      r.extraUni[0]=120;
    }
    if (r && week===12) {
      r.pool[0]=65000;
      r.auto[0]=1;
      r.auto[1]=0;
      r.orders.push({nation:0,seller:1,tech:0,mode:'sum',seq:r.orderSeq++});
      for (const b of world.buildings) b.playerMethod=true;
      const t=tables.techs.rows.findIndex((_,t)=>researchable(world,tables,0,t));
      if (id==='aurelith' && t>=0) {
        world.nations.tech[t+tables.techs.rows.length]=1;
        world.nations.patents[1]=1;
        world.nations.treasury[0]+=100000;
        r.prog[t]=123;
        const b=world.buildings.find(b=>world.states.nation[b.state]===0 && !b.plot);
        const method=tables.methods.rows.find(m=>m.needs?.some(id=>tables.techs.index.has(id)));
        if (b && method) {
          b.method=method.id;
          b.acct.revenue=150;
          b.cash=15000;
          r.licences.push({tech:tables.techs.index.get(method.needs.find(id=>tables.techs.index.has(id))),buyer:0,seller:1,mode:'royalty',week:0,until:520});
        }
        world.banks.gold[0]+=100000;
        r.orders.push({nation:0,seller:1,tech:t,mode:'sum',seq:r.orderSeq++});
      }
    }
    writeFileSync(file('input'),JSON.stringify({...opening,state:encodeValue(world)}));
    // Retire legacy contracts before running the historical JS reference.
    if (r) {
      r.orders.length=r.licences.length=0;
      r.royaltyMonth.fill(0);
    }
    const ctx={world,tables,date:dateOf(week),scratch:{},alert(a){world.alerts.push({week,...a});},reason(r){reasons.push({week,...r});}};
    if (ctx.date.monthEnd) runResearch(ctx); else weeklyInnovation(ctx);
    if (week===12 && r && id==='aurelith') {
      assert.ok(!reasons.some(x=>x.act==='licence'));
      assert.equal(r.royaltyMonth[0],0);
    }
    execFileSync('dotnet',[dll,dir,id,file('input'),file('output'),file('log')]);
    const actual=decodeValue(JSON.parse(readFileSync(file('output'))).state);
    assert.deepEqual(JSON.parse(readFileSync(file('log'))),reasons);
    for (const key of Object.keys(world)) assert.deepEqual(actual[key],world[key],id+' week '+week+' '+key);
    assert.deepEqual(actual,world);
    console.log(id,week,reasons.length,'reasons',world.alerts.length,'alerts');
  }
}
} finally {rmSync(root,{recursive:true,force:true});}
