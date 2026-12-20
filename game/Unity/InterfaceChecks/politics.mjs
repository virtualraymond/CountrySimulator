// Run after content.mjs. Compare the packaged Politics reader against Chrome without settling a week.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {membersOf} from '../../ui/screens/interests.js';
import {lawModel, supportOf} from '../../ui/screens/laws.js';
import {openEnvelope} from '../Assets/StreamingAssets/Ledger/Runtime/saves/envelope.js';
import {buildSnapshot, staticOf} from '../Assets/StreamingAssets/Ledger/Runtime/worker/snapshot.js';
import {laws} from '../Assets/StreamingAssets/Ledger/Runtime/views/laws.mjs';
import {hashWorld} from '../Assets/StreamingAssets/Ledger/Runtime/core/state.js';
import {answerDetail} from '../../worker/detail.js';

const read=file=>readFileSync(new URL('../Assets/StreamingAssets/Ledger/'+file,import.meta.url));
for(const {id,hash} of JSON.parse(read('catalog.json'))){
  const tables=JSON.parse(read(id+'.runtime.json'));
  for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const {sim}=openEnvelope(JSON.parse(gunzipSync(read(id+'.opening.gz'))),{tables,tablesHash:hash});
  const n=tables.nations.rows.findIndex(x=>x.id!=='unclaimed'&&x.playable!==false);
  const snap=buildSnapshot(sim,{me:n,compactRoutes:true}), expected=lawModel(tables,snap,n);
  const before=hashWorld(sim.world), got=laws(sim,n);
  assert.equal(before,hashWorld(sim.world),id+' changed on inspection');
  assert.equal(got.groups.length,expected.groups.length);
  const stat=staticOf(sim);
  for(const group of got.government.groups){
    const original=tables.interest_groups.rows[tables.interest_groups.index.get(group.id)];
    const members=membersOf(tables,snap,stat,n,original);
    assert.equal(group.members.length,members.length);
    group.members.forEach((row,i)=>{
      assert.equal(row.id,members[i].id);
      assert.equal(row.lean,members[i].lean);
      assert.ok(Math.abs(row.people-members[i].members)<1e-6);
    });
  }
  let count=0;
  for(const g of got.groups){
    const source=expected.groups.find(o=>o.id===g.id);
    assert.equal(g.steps.length,source.steps.length);
    for(const [i,step] of g.steps.entries()){
      const s=source.steps[i];
      assert.equal(step.id,s.id);
      assert.equal(step.active,i===source.cur);
      assert.deepEqual(step.stances,s.stances);
      const shares=supportOf(s,tables.interest_groups.rows,expected.voice);
      for(const [direction,key] of [[1,'for'],[0,'indiff'],[-1,'against']]){
        const actual=step.sides.filter(x=>Math.sign(x.stance)===direction).reduce((n,x)=>n+x.voice,0);
        assert.ok(Math.abs(actual-shares[key])<.00001,id+' '+step.id+' '+key);
      }
      if(!step.active){
        const preview=answerDetail({sim,me:n},{what:'lawpreview',args:{group:g.id,step:i}});
        assert.deepEqual(step.preview,preview,id+' '+step.id+' preview');
      }
      count++;
    }
  }
  console.log(id,count,'laws, cabinet shares, previews and profession leanings matched Chrome');
}
