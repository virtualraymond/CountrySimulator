import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const root=process.argv[2]?pathToFileURL(resolve(process.argv[2])+'/'):new URL('../Assets/StreamingAssets/Ledger/',import.meta.url);
const runtime=file=>import(new URL('Runtime/'+file,root));
const {tutorialView}=await runtime('views/tutorial-view.mjs');
const {openEnvelope}=await runtime('saves/envelope.js');
const {hashWorld}=await runtime('core/state.js');
import {readFileSync} from 'node:fs';
import {strict as assert} from 'node:assert';
const read=name=>JSON.parse(readFileSync(new URL(name,root)));
const tables=read('aurelith.runtime.json');
for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
const tablesHash=read('catalog.json').find(m=>m.id==='aurelith').hash;
for(let chapter=1;chapter<=9;chapter++){
 const {sim}=openEnvelope(read('ch'+chapter+'.json'),{tables,tablesHash});
 const before=hashWorld(sim.world);
 const card=(...events)=>tutorialView(sim,tables.nations.index.get('cascoren'),JSON.stringify({chapter,events})).tutorial;
 const first=card();
 assert.equal(first.step,1);assert.ok(first.text.length);
 if(chapter===1){
   assert.equal(card({type:'overlay',payload:{id:'prices',good:'grain'}}).step,2);
   assert.equal(card({type:'tip',payload:{explainId:'price:jorosum:grain'}},{type:'pin',payload:{explainId:'price:jorosum:grain'}}).actions[0].cmd.kind,'nudge');
   assert.equal(card({type:'command',payload:{kind:'nudge',args:{kind:'subsidy',type:'farm'}}},{type:'crumb',payload:{length:2}},{type:'next'}).done,true);
 } else {
   assert.equal(card({type:'skip'}).skip,13);
   assert.equal(card().skips,first.skips-1);
 }
 assert.equal(before,hashWorld(sim.world));
 console.log(chapter,first.title,first.count);
}
