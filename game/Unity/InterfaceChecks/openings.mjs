// Point at a packaged test directory or default to the local Unity content.
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const root=process.argv[2]?pathToFileURL(resolve(process.argv[2])+'/'):new URL('../Assets/StreamingAssets/Ledger/',import.meta.url);
const runtime=file=>import(new URL('Runtime/'+file,root));
const {populationReport}=await runtime('views/population.mjs');
const {workforce}=await runtime('views/workforce.mjs');
const {budgetUI}=await runtime('views/budget-ui.mjs');
const {laws}=await runtime('views/laws.mjs');
import {modelOf} from '../../ui/screens/money/index.js';
import {stateBooks,collectionText} from '../../ui/screens/money/states.js';
import {balanceOf} from '../../ui/screens/money/budget.js';
import {workforceModel} from '../../ui/screens/workforce.js';
import {foodSecModel} from '../../ui/screens/foodsec.js';
import {populationModel} from '../../ui/screens/population.js';
const {staticOf,buildSnapshot}=await runtime('worker/snapshot.js');
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
const {openEnvelope}=await runtime('saves/envelope.js');
const {hashWorld}=await runtime('core/state.js');
const {recordWork}=await runtime('views/construction.mjs');
const {interfaceView,recordJournal}=await runtime('views/interface.mjs');
const {mixLock}=await runtime('core/research/gates.js');
const {COMMAND_HANDLERS}=await runtime('core/tick.js');

const read = file => readFileSync(new URL(file,root));
for (const {id,hash} of JSON.parse(read('catalog.json'))) {
  const tables = JSON.parse(read(id+'.runtime.json'));
  for (const t of Object.values(tables)) t.index = new Map(t.rows.map((row,i)=>[row.id,i]));
  const {sim} = openEnvelope(JSON.parse(gunzipSync(read(id+'.opening.gz'))),{tables,tablesHash:hash});
  const before = hashWorld(sim.world);
  const n = tables.nations.rows.findIndex(x=>x.id!=='unclaimed' && x.playable!==false);
  const report=populationReport(sim,n);
  const snapshot=buildSnapshot(sim,{me:n,compactRoutes:true});
  const expected=populationModel(tables,snapshot,staticOf(sim),n);
  {
    const budget=budgetUI(sim,n);
    const money=modelOf({snap:snapshot,stat:staticOf(sim),me:n,tables});
    const books=stateBooks(money);
    for(const row of books?.rows??[])row.note=collectionText(row);
    assert.deepEqual(budget.states,books);
    const sum=list=>list.reduce((x,y)=>x+y,0);
    assert.equal(sum(money.row('taxWeek',n,6))+budget.levy+budget.mint-sum(money.row('spendWeek',n,18)),balanceOf(money).bal);
  }
  const politics=laws(sim,n);
  if(politics?.government){
    assert.equal(politics.legitimacy,snapshot.arrays.legitimacy[n]);
    assert.equal(politics.government.current.mask,snapshot.arrays.cabinet[n]);
    assert.equal(politics.seats.reduce((a,g)=>a+g.seats,0),100);
    assert.equal(politics.head,snapshot.arrays.headGroup[n]);
    assert.equal(politics.governance,snapshot.arrays.governance[n]);
    assert.ok(politics.groups.every(g=>politics.columns.some(c=>c.groups.includes(g.id))));
    assert.ok(politics.levels.every(x=>x.name));
    for(const group of politics.groups){
      assert.equal(group.steps.filter(x=>x.active).length,1);
      assert.ok(group.steps.every(step=>step.effectCount&&Array.isArray(step.effects)));
    }
    for(const expected of snapshot.government?.allegiance??[]){
      const actual=politics.allegiance.groups.find(x=>x.id===expected.id);
      for(const key of ['people','rad','loy'])assert.equal(actual[key],expected[key]);
    }
  }
  const jobs=workforce(sim,n);
  const chrome=workforceModel(tables,snapshot,staticOf(sim),n);
  assert.equal(jobs.farmShare,snapshot.arrays.farmShare[n]);
  assert.equal(jobs.states[jobs.initial].s,chrome.at);
  assert.equal(jobs.rows.length,chrome.rows.length);
  for(const row of jobs.rows){
    const ref=chrome.rows[row.p];
    for(const key of ['id','heads','open','jobless','onPlot'])assert.equal(row[key],ref[key],id+' '+row.id+' '+key);
    for(const [i,local] of row.byState.entries()){
      for(const key of ['s','heads','open','jobless','wage','living','literacy','fed','real'])
        assert.equal(local[key],ref.byState[i][key],id+' '+row.id+' '+i+' '+key);
    }
  }
  assert.deepEqual(report.rows,expected.rows);
  assert.deepEqual(report.nat,expected.nat);
  const {strata}=expected;
  assert.deepEqual(report.strata?.map(({standard,...row})=>row),strata??undefined);
  const food=foodSecModel({tables,snap:buildSnapshot(sim,{me:n,compactRoutes:true}),statik:staticOf(sim),me:n});
  assert.deepEqual(report.food.rows,food.rows);
  assert.deepEqual(report.food.donut,food.donut);
  for(const chart of [report.byProfession,report.byState]) {
    if(!chart.length)continue;
    assert.ok(Math.abs(chart.reduce((s,r)=>s+r.w*r.h,0)-400*170)<.001);
    assert.ok(chart.length<=6);
  }
  assert.equal(report.food.pool.length,report.rows.filter(s=>s.people>0).length);
  const tree=JSON.parse(read(id+'.trees.json'));
  const cards=Object.values(tree).flatMap(b=>b.nodes.map(node=>node.id));
  assert.deepEqual(cards.sort(),(tables.techs?.rows??[]).filter(r=>r.tier!=='retired').map(r=>r.id).sort());
  const view = route=>JSON.parse(JSON.stringify(interfaceView(sim,n,route)));
  recordWork(sim);
  recordJournal(sim,[]);
  for (const route of ['state','registry','good','olmarket','olgoods','freight','overseas','interests',
      'radicals','oligs','watch','log','gazette','why','drawer']) {
    const payload = view(route);
    assert.ok(Object.keys(payload).length, id+' '+route);
  }
  const registry=view('registry');
  for(const b of registry.sites) {
    const original=sim.world.buildings.find(x=>x.id===b.id);
    assert.equal(original.type,b.type);
    if(b.sale?.forced && !b.sale.blocked) assert.equal(b.sale.on,true);
    for(const choice of b.options){
      assert.notEqual(choice.method,b.method);
      assert.equal(mixLock(sim.world,tables,n,choice.method,original.state),null);
    }
  }
  const watch = view('watch');
  const good = view('good').commodities[0];
  assert.equal(watch.prices[good.id],good.price);
  assert.equal(good.history.at(-1),Math.fround(good.price));
  const books = view('state').books;
  assert.ok(Number.isFinite(books[watch.stateId].output));
  assert.ok(Math.abs(books[watch.stateId].history[0]*52-books[watch.stateId].output)<1e-6);
  assert.ok(books[watch.stateId].professions.every(row=>row.heads>0));
  for(const [sid,book] of Object.entries(books)){
    const profs=tables.professions?.rows??[], state=tables.states.index.get(sid);
    assert.deepEqual(book.workforce.map(row=>row.id),profs.map(p=>p.id));
    assert.deepEqual(book.professions,book.workforce.filter(row=>row.heads>0));
    for(const [p,prof] of profs.entries()){
      const i=state*profs.length+p;
      if(snapshot.arrays.pHead?.[i]===0 && snapshot.arrays.pWage?.[i]>0){
        const row=book.workforce[p];
        assert.equal(row.heads,0,sid+' '+prof.id);
        assert.equal(Math.fround(row.wage),Math.fround(snapshot.arrays.pWage[i]),sid+' '+prof.id);
      }
    }
  }
  assert.equal(view('drawer|price:'+watch.stateId+':'+good.id).entry.value,good.price);
  assert.equal(view('log').records.length,0);
  recordJournal(sim,[{week:0,kind:'invest',act:'finish',actor:{type:'nation',id:n},because:[]}]);
  assert.equal(view('log|invest').records.length,1);
  assert.equal(view('log|trade').records.length,0);
  assert.ok(view('gazette|1836').paper.sections.some(s=>s.items.length));
  assert.equal(hashWorld(sim.world),before);
  console.log(id,'15 screens, price trail, news and read-only world passed');
}
for(const kind of ['set_store_order','override','setTariffLevel','state_build','reform_government','nudge','set_method'])
  assert.equal(typeof COMMAND_HANDLERS[kind],'function',kind);
