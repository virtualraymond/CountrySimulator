import { industryObserver, directoryFacts } from './views/industry-ui.mjs';
import { contextMenu } from './views/context-menu.mjs';
import { tutorialView } from './views/tutorial-view.mjs';
import { hudDetails } from './views/hud-details.mjs';
import { populationReport } from './views/population.mjs';
import { statusUI } from './views/status-ui.mjs';
import { interfaceView, recordJournal, recordNotes } from './views/interface.mjs';
import { institutionPacket, applyGrowth } from './views/institutions.mjs';
import { methodInputs } from './views/buildings.mjs';
import { diplomacy, recordMoves } from './views/diplomacy.mjs';
import { budgetUI, recordBudget } from './views/budget-ui.mjs';
import { debt, recordBankEvents } from './views/debt.mjs';
import { workforce, recordWorkforce } from './views/workforce.mjs';
import { earthActivity } from './worker/snapshot.js';
import { summariseHouseholds } from './worker/host.js';
import { trade } from './views/trade.mjs';
import { events, presentAlerts, eventStatus, recordEvents } from './views/events.mjs';
import { verdict, recordVerdict } from './views/verdict.mjs';
import * as people from './core/people.js';
import { research } from './views/research.mjs';
import { createForecast } from './worker/forecast.js';
import { construction, recordWork, trends } from './views/construction.mjs';
import { saleOffer } from './core/fiscal/statebuild.js';
import { subsidisedOf } from './core/fiscal/levies.js';
import { offer as natOffer } from './core/fiscal/nationalize.js';
import { marketUI } from './views/market-ui.mjs';
import { buildPlan } from './worker/build-plan.js';
import { laws } from './views/laws.mjs';
// Transitional desktop worker. Private, line-delimited stdio to one Unity player.
import { createInterface } from 'node:readline';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openingKinds } from './views/opening-orders.mjs';
import { prepare, settle, packBuildings, productionInputs } from './week.mjs';
import { restoreRng } from './core/rng.js';
import { ensureEnactEvents } from './core/politics/enactevents.js';
import { decodeValue } from './saves/codec.js';
import { COMMAND_HANDLERS } from './core/tick.js';
import { checkpoint } from './views/checkpoint.mjs';
import { desktopOpenEnvelope } from './saves/envelope.js';
import { capOf } from './core/fiscal/budget.js';
import { lawForbidding, methodOpen, stepOpen, taxOpen } from './core/research/gates.js';
import { liveRetools } from './core/finance/investment.js';

const content = fileURLToPath(new URL('../', import.meta.url));
const scratch = process.argv[2];
const catalog = JSON.parse(await readFile(join(content, 'catalog.json')));
let sim, n, result = '';
let showEarth=false;
const receipts = [];
function receipt(kind,rejection) {
  receipts.push(kind.replaceAll('_',' ') + (rejection ? ' declined · ' + rejection.replaceAll('_',' ') : ' accepted'));
}
let purchases, forecast, warnings, activeWeek, opening;
const handlers = Object.fromEntries(Object.entries(COMMAND_HANDLERS).map(([kind, handler]) => [kind, (ctx, cmd) => {
  if (!cmd.args?.receiptId || cmd.src === 'ai') return handler(ctx, cmd);
  let rejection;
  const value = handler({...ctx, alert(a) {
    if (a.kind === 'command-rejected') rejection = a.code;
    ctx.alert(a);
  }}, cmd);
  receipt(kind,rejection);
  return value;
}]));

let loading;
async function start({map, fresh, nation}) {
  showEarth = map === "earth1836";
  purchases = null;
  forecast = createForecast();
  warnings = [];
  const entry = catalog.find(m => m.id === map);
  if (!entry) throw Error('Unknown map');
  const tables = JSON.parse(await readFile(join(content, map + '.runtime.json'), 'utf8'));
  for (const table of Object.values(tables)) table.index = new Map(table.rows.map((r,i) => [r.id,i]));
  const options = {tables, tablesHash:entry.hash};
  const data=JSON.parse(await readFile(scratch,'utf8'));
  if (fresh) {
    // The player already created the seeded world from the packaged opening.
    // Register event handlers without generating a second world or RNG.
    if(data.tablesHash!==entry.hash || data.week!==0 || data.state.week!==0 || data.state.dayOfWeek)
      throw Error('Unexpected campaign opening');
    ensureEnactEvents(tables);
    sim={...options,rng:restoreRng(data.rng),world:decodeValue(data.state),inbox:decodeValue(data.inbox)};
  } else {
    const iterator=desktopOpenEnvelope(data,options);
    const first=iterator.next();
    if(first.done)throw Error('Missing save upgrade');
    loading={iterator,nation};
    return {migration:JSON.stringify(first.value)};
  }
  return ready(nation);
}

function resumeLoad(reply) {
  if(!loading)throw Error('Unexpected save upgrade');
  const {iterator,nation}=loading;
  if(reply!==undefined) {
    const shape=iterator.next(JSON.parse(reply));
    if(shape.done)throw Error('Missing save validation');
    return shape.value.operation ? {migration:JSON.stringify(shape.value)} : {shape:shape.value};
  }
  loading=null;
  const step=iterator.next();
  if(!step.done)throw Error('Incomplete save upgrade');
  sim=step.value.sim;
  result=step.value.notes.map(note=>note.kind).join(' · ');
  return ready(nation);
}

function ready(nation) {
  n = sim.tables.nations.index.get(nation);
  if (n == null) throw Error('Nation absent from selected map');
  recordJournal(sim,[]); recordVerdict(sim,[]);
  recordWork(sim); recordWorkforce(sim); recordBudget(sim);
  return {...describe(),commands:openingKinds};
}

function describe(panel) {
  const {world:w, tables:t} = sim;
  const nation = t.nations.rows[n].id;
  const states = t.states.rows.map((_,i) => i).filter(i => w.states.nation[i] === n);
  const v = {nation, startYear:w.startYear, week:w.week, states:states.map(i=>t.states.rows[i].id),
    population:states.map(i=>w.households.pop[i]), treasury:w.nations.treasury[n],
    debt:w.nations.debt?.[n] ?? 0, econ:w.nations.econ[n], result,
    ended:w.progress?.over?.kind, alerts:[]};
  if (panel?.startsWith('ui/context/')) return Object.assign(v,contextMenu(sim,n,JSON.parse(panel.slice(11))));
  if (panel?.startsWith('ui/tutorial/')) return Object.assign(v,tutorialView(sim,n,panel.slice(12)));
  if (panel?.startsWith('ui/')) return Object.assign(v, interfaceView(sim,n,panel.slice(3),purchases));
  // Include graphics only with completed campaign views. Map reads never
  // send a command, flush orders, or ask for state during settlement.
  if (showEarth && !panel) {
    const { landscape, atlasRails, atlasPorts } = earthActivity(w);
    const encode = values => Buffer.from(Float32Array.from(values).buffer).toString('base64');
    v.earth = { version: 2, landscape: encode(landscape), rails: encode(atlasRails), ports: encode(atlasPorts) };
  }
  if (panel?.startsWith('plan/')) {
    const type=panel.slice(5);
    const plan=buildPlan({sim,me:n,hist:trends(sim)},type,{size:1});
    const built=new Map();
    plan.builtByType={};
    for(const b of w.buildings){
      if(b.into!=null || w.states.nation[b.state]!==n) continue;
      const state=t.states.rows[b.state].id;
      const levels=b.plot || b.type==='plots' ? b.built : b.levels;
      plan.builtByType[b.type]=(plan.builtByType[b.type]??0)+(levels??0);
      if(b.type!==type)continue;
      built.set(state,(built.get(state)??0)+(levels??0));
    }
    for(const row of plan.states) row.built=built.get(row.state)??0;
    return {plan};
  }
  if (panel === 'markets') {
    v.marketUI=marketUI(sim,n);
    v.markets = {};
    const count = t.goods.rows.length;
    const history = trends(sim);
    v.markets.weekly = states.flatMap(s=>Array.from({length:count},(_,g)=>
      history.series({field:'price',index:s*count+g}).values[0]));
    for (const key of ['price','base','supply','demand','fill','band'])
      v.markets[key] = states.flatMap(s=>Array.from(w.markets[key].subarray(s*count,(s+1)*count)));
  }
  if (panel === 'buildings') {
    v.directory=directoryFacts(w,t,n);
    v.methodInputs = methodInputs(sim,n);
    v.buildings = w.buildings.filter(b=>w.states.nation[b.state]===n)
      .map(b=>({...b,sale:saleOffer(w,t,b,n),subsidised:subsidisedOf(w,n,b),nat:natOffer(w,t,b,n)}));
    v.methodLocks = {};
    for (const m of t.methods?.rows ?? []) if (!methodOpen(w,t,n,m.id)) v.methodLocks[m.id] = m.needsText || 'Requires research';
    for (const r of t.methodsteps?.rows ?? []) if (!stepOpen(w,t,n,r)) v.methodLocks[r.id] = r.needsText || 'Requires research';
    for (const r of t.methodsteps?.rows ?? []) {
      const law = lawForbidding(w,t,n,r);
      if (law) v.methodLocks[r.id] ??= 'Forbidden by ' + law;
    }
    v.retooling = [...liveRetools(w)].map(b=>w.buildings[b].id);
  }
  if (panel === 'budget') {
    v.books = budgetUI(sim,n);
    const f = w.fiscal, slice = (a,len)=>a ? Array.from(a.subarray(n*len,(n+1)*len)) : Array(len).fill(0);
    v.fiscal = {cap:capOf(w,n),open:[0,1,2,3,4].map(k=>taxOpen(w,t,n,k)),autoBudget:w.ai?.autoBudget?.[n]??0,
      taxWeek:slice(w.flows.taxWeek,6), spendWeek:slice(w.flows.spendWeek,18)};
    for (const [k,len] of Object.entries({on:5,rate:5,band:3,duty:t.goods.rows.length,level:18}))
      v.fiscal[k] = slice(f[k],len);
    for (const k of ['works','worksPaused','worksAutoPause','forced','pace']) v.fiscal[k]=f[k]?.[n]??0;
  }
  if (panel === "research") v.research = research(sim,n);
  if (panel === "laws") v.laws = laws(sim,n);
  if (panel === "construction") v.construction = construction(sim,n,true);
  v.eventStatus = eventStatus(sim,n);
  if (!panel) {
    v.institutions = institutionPacket(sim);
    v.statusUI = statusUI(sim,n);
    v.outliner = {
      groups:interfaceView(sim,n,'oligs').society?.groups ?? [],
      goods:interfaceView(sim,n,'olmarket').commodities ?? [],
      ...hudDetails(sim,n)
    };
    v.watch = interfaceView(sim,n,'watch');
    const byBuilding = new Map();
    for (const a of w.alerts.splice(0).concat(warnings)) {
      let s = typeof a.state === 'number' ? a.state : t.states.index.get(a.state);
      if (a.state == null && a.building != null) {
        if (!byBuilding.size) for (const b of w.buildings) byBuilding.set(b.id,b.state);
        s = byBuilding.get(a.building);
      }
      const mine = a.nation != null ? a.nation === nation || a.nation === n :
        s != null && s >= 0 ? w.states.nation[s] === n : null;
      if (mine !== false) v.alerts.push({...a});
    }
    presentAlerts(sim,n,v);
    recordNotes(sim,v.alerts);
  }
  if (panel === 'events') v.events = events(sim,n);
  if (panel === 'history') v.history = Object.fromEntries(['treasury','debt','ownersCash','conGov','conPriv'].map(field=>
    [field,trends(sim).series({field,index:n}).values[0]]));
  if (panel === 'diplomacy') v.diplomacy = diplomacy(sim,n);
  if (panel?.startsWith('debt|')) v.quote = debt(sim,n,Number(panel.slice(5)));
  if (panel === 'debt') v.debt = debt(sim,n);
  if (panel === 'workforce') v.workforce = workforce(sim,n,purchases);
  if (panel === 'trade') v.trade = trade(sim,n);
  if (panel === 'verdict') v.verdict = verdict(sim,n);
  if (panel === 'population' || panel?.startsWith('population|')) {
    v.report = populationReport(sim,n,purchases,panel);
    v.unemployment = people.unemployment(w,n);
    v.households = states.map(s => Array.from({length:people.nProf(t)},(_,p) => {
      const g=people.groupOf(w,s,p), h=w.households;
      return { heads:h.heads[g], employed:h.employed[g], plots:h.onPlot?.[g] ?? 0,
        unemployed:people.joblessGroup(w,s,p), vacancies:w.labour.vacant[g], wage:people.wageWeek(w,t,s,p),
        living:people.solOf(w,g), food:h.foodFill[g], literacy:w.pop?.lit?.[g], cash:h.cash[g] };
    }));
  }
  return v;
}

function advanceOrders(iterator,reply) {
  activeWeek={failed:true};
  const step=iterator.next(reply);
  if(!step.done) {
    activeWeek={orders:iterator,phase:step.value.phase};
    return step.value;
  }
  const {ledger,...pending}=step.value;
  activeWeek=pending;
  activeWeek.ctx.observe=industryObserver(sim,n);
  return {week:sim.world.week,ledger,relay:activeWeek.relay,buildings:packBuildings(sim.world),production:productionInputs(activeWeek.ctx)};
}

async function handle(msg) {
  if(msg.action==='order') {
    if(!activeWeek?.orders || msg.week!==sim.world.week || msg.phase!==activeWeek.phase)
      throw Error('Opening command mismatch');
    return advanceOrders(activeWeek.orders,msg.result);
  }
  if (activeWeek && msg.action!=='settle' && (activeWeek.phase!=='day'||!opening))
    throw Error('Incomplete settlement. Reload the campaign.');
  for(const cmd of msg.orders??[]) {
    if(activeWeek) {
      opening.inbox.push(cmd);
      activeWeek.late.push(cmd);
    } else sim.inbox.push(cmd);
  }
  if (msg.action==='prepare' && msg.allowPause) {
    // Keep the checkpoint free of in-progress transactions. Midweek orders
    // belong after the AI orders at the next opening.
    opening={...sim,world:structuredClone(sim.world),rng:restoreRng(sim.rng.getState()),
      inbox:structuredClone(sim.inbox),openingCount:sim.openingCount??sim.inbox.length};
  }
  if (msg.action === 'start') return start(msg);
  if (msg.action === 'migration') return resumeLoad(msg.reply);
  if (Number.isInteger(msg.day)) {
    const cursor=activeWeek?opening:sim;
    applyGrowth(cursor,msg.day,msg.sizes);
    if ((cursor.world.dayOfWeek ?? 0) !== msg.day) throw Error('Day cursor diverged');
  }
  if (msg.action === 'prepare') {
    if (msg.week !== sim.world.week || msg.day !== 6) throw Error('Incomplete daily settlement');
    if (sim.world.progress?.over) throw Error('This campaign has ended');
    receipts.length = 0;
    return advanceOrders(prepare(sim,handlers,receipt));
  }
  if (msg.action === 'settle') {
    if (!activeWeek || activeWeek.failed || msg.week !== (activeWeek.openingWeek ?? sim.world.week)) throw Error('Unexpected settlement');
    const pending = activeWeek;
    activeWeek = {failed:true};
    const iterator = pending.iterator ?? settle(pending,msg.runs,msg.stages,msg.production,msg.offers,msg.order);
    if (pending.phase !== msg.phase) throw Error('Settlement phase mismatch');
    const part = iterator.next(msg.phase==='decisions'?JSON.parse(msg.result):msg.result);
    if (!part.done) {
      // Final cabinet updates read the new calendar week before this settlement returns.
      // Every continuation still belongs to the week accepted at the first request.
      activeWeek = {iterator,phase:part.value.phase,late:pending.late,openingWeek:msg.week};
      return part.value;
    }
    const {reasons,scratch} = part.value;
    activeWeek = null;
    opening = null;
    purchases = summariseHouseholds(sim,scratch?.hh);
    if (sim.world.setup?.player >= 0) n = sim.world.setup.player;
    recordJournal(sim,reasons,purchases); recordBankEvents(sim,reasons); recordVerdict(sim,reasons);
    recordEvents(sim,n,reasons);
    recordMoves(sim,reasons);
    warnings = forecast.next(sim,trends(sim),n);
    recordWork(sim); recordWorkforce(sim); recordBudget(sim);
    if (receipts.length) result = 'Week ' + sim.world.week + ' · ' + receipts.join(' · ');
  }
  if (msg.action === 'save') {
    await checkpoint(scratch,opening??sim,sim.tables.nations.rows[n].id);
    return {saved:true};
  }
  if (!opening) return describe(msg.panel);
  // Keep weekly history keyed by the session identity. Panel readers must
  // never mutate a checkpoint or the in-flight economy.
  const {world,rng,inbox}=sim;
  try {
    sim.world=structuredClone(opening.world);
    sim.rng=restoreRng(opening.rng.getState());
    sim.inbox=structuredClone(opening.inbox);
    return describe(msg.panel);
  } finally { Object.assign(sim,{world,rng,inbox}); }
}

const timing=process.env.LEDGER_EXCHANGE_TIMING==='1';
for await (const line of createInterface({input:process.stdin, crlfDelay:Infinity})) {
  try {
    const msg=JSON.parse(line);
    const start=timing?performance.now():0;
    const reply=await handle(msg);
    if(timing) reply._workerMs=performance.now()-start;
    process.stdout.write(JSON.stringify(reply)+'\n');
  }
  catch (e) { process.stdout.write(JSON.stringify({error:e.message}) + '\n'); }
}
