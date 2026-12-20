// Compare packaged presentation with Chrome using disposable opening and scored fixtures.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gunzipSync} from 'node:zlib';
import {measureStanding, viewOf, MEASURES} from '../../ui/screens/verdict.js';
import {forkState} from '../../ui/screens/paths.js';

const root=process.argv[2]?pathToFileURL(resolve(process.argv[2])+'/'):new URL('../Assets/StreamingAssets/Ledger/',import.meta.url);
const read=f=>readFileSync(new URL(f,root));
const runtime=f=>import(new URL('Runtime/'+f,root));
const {recordVerdict,verdict}=await runtime('views/verdict.mjs');
const {recordJournal}=await runtime('views/interface.mjs');
const {hashWorld}=await runtime('core/state.js');
const {openEnvelope}=await runtime('saves/envelope.js');
const {buildSnapshot}=await runtime('worker/snapshot.js');

for(const {id,hash} of JSON.parse(read('catalog.json'))){
  const tables=JSON.parse(read(id+'.runtime.json'));
  for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const {sim}=openEnvelope(JSON.parse(gunzipSync(read(id+'.opening.gz'))),{tables,tablesHash:hash});
  const ids=tables.nations.rows.map(x=>x.id);
  const me=tables.nations.rows.findIndex(x=>x.id!=='unclaimed'&&x.playable!==false);
  const w=sim.world;
  const before=hashWorld(w);
  recordVerdict(sim);
  recordJournal(sim,[{kind:'none',week:0},{kind:'bank',act:'crisis',week:0,actor:{id:ids[me]},i:19}]);
  const v=verdict(sim,me);
  assert.equal(v.scored,false);
  assert.equal(v.events[0].ref,'reason:0:1');
  // The history reader clamps requests to the 200 most recent matching records.
  recordJournal(sim,Array.from({length:200},(_,i)=>({kind:'bond',week:1,act:'test',i})));
  assert.equal(verdict(sim,me).events.length,0);
  assert.equal(v.pathsRunning,!!w.progress?.archetype);
  assert.equal(hashWorld(w),before);
  if(!v.present)continue;

  // No simulation. Exercise ties, unranked nations and an open fork using synthetic scores.
  w.week=52*(v.from-(w.startYear??1836));
  const scores=w.verdict;
  for(let i=0;i<ids.length;i++){
    scores.rank[i]=i<3?i+1:0;
    MEASURES.forEach(({key},j)=>{scores[key][i]=i===0?j:20+j;});
  }
  recordVerdict(sim);
  const scored=hashWorld(w);
  const snap=buildSnapshot(sim,{me,compactRoutes:true});
  const expected=viewOf(snap,me,ids);
  const report=verdict(sim,me);
  assert.equal(report.scored,expected.has);
  assert.equal(report.open,forkState(expected.year,snap.arrays.fork[me],snap.arrays.archetype[me]).open);
  report.measures.forEach((m,j)=>{
    const standing=measureStanding(expected.all,me,j);
    assert.equal(m.score,expected.me.measures[j]);
    assert.equal(m.rank,standing.rank);
    assert.equal(m.tied,standing.tied);
    assert.equal(report.ranked,standing.of);
  });
  assert.equal(hashWorld(w),scored);
  console.log(id,'Verdict and national paths checked');
}
