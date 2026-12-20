// The player owns the schedule and production plan. Keep the outstanding
// weekly context private until all stages and the books have closed.
import { householdOutcomeInputs, applyHouseholdOutcome } from './views/household-outcome.mjs';
import { householdMix } from './views/household-mix.mjs';
import { labourRecordInputs, applyLabourRecords } from './views/labour-records.mjs';
import { weeklyPop } from './views/weekly-pop.mjs';
import { servantInputs, applyServants } from './views/servants.mjs';
import { tradeMonth } from './views/trade-month.mjs';
import { desktopRunResearch } from './core/stages/research.js';
import { desktopRunPolitics } from './core/stages/politics.js';
import { desks } from './views/desks.mjs';
import { prepareInvestment } from './core/finance/investment.js';
import { movementStates } from './core/politics/movements.js';
import { researchSources } from './core/research/research.js';
import { investmentDays } from './views/investment.mjs';
import { population } from './views/monthly-population.mjs';
import { finance } from './views/finance.mjs';
import { clearMarkets } from './views/clearing.mjs';
import { staffingInputs, applyStaffing } from './views/staffing.mjs';
import { encodeDecisions, decodeDecisions } from './views/decisions.mjs';
import { separationInputs, applySeparation } from './views/separation.mjs';
import { wageInputs, applyWages } from './views/wages.mjs';
import { plotInputs, applyPlots } from './views/plots.mjs';
import { matchingInputs, applyMatching } from './views/matching.mjs';
import { groupInputs, applyGroups } from './views/groups.mjs';
import { paymentInputs, applyPayments } from './views/payments.mjs';
import { expectationInputs, applyExpectations } from './views/expectations.mjs';
import { signalInputs, applySignals } from './views/signals.mjs';
import { STAGES } from './core/tick.js';
import { dateOf } from './core/state.js';
import { recordMood } from './core/politics/unrest.js';
import { governmentRefresh } from './views/government-refresh.mjs';
import { tariffInputs, applyTariffs } from './views/tariffs.mjs';
import { overseasInputs, applyOverseas } from './views/overseas.mjs';
import { transitInputs, applyTransit } from './views/transit.mjs';
import { inventoryInputs, readInventory } from './views/inventory.mjs';
import { floorInputs, applyFloors } from './views/floors.mjs';
import { pinPorts } from './core/trade/legs.js';
import { desktopRoutes, markSeller } from './core/trade/traders.js';
import { offerInputs } from './views/offers.mjs';
import { readOffers } from './views/relay.mjs';
import { ledgerOpening, ledgerClosing } from './views/weekly-ledger.mjs';
import { LedgerError } from './core/ledger.js';
import { encodeValue, decodeValue } from './saves/codec.js';
import { beginWeek } from './core/production.js';
import { HOOKS } from './core/hooks.js';

export function packBuildings(world) {
  const rows = world.buildings, buf = Buffer.allocUnsafe(4 + 33*rows.length);
  let p = buf.writeInt32LE(rows.length);
  for (let i=0; i<rows.length; i++) {
    const b = rows[i], cap = HOOKS.runCap(world,i), noted = b.runNoted ?? 1;
    const bits = (b.closed || b.mothballed ? 1 : 0) | (b.plot ? 2 : 0) |
      (b.plot || b.moth > 0 ? 4 : 0) | (cap !== 1 ? 8 : 0) | (b.moth > 0 ? 16 : 0) | (noted !== 1 ? 32 : 0);
    buf[p++] = bits;
    if (bits & 4) p = buf.writeDoubleLE(b.capacity,p);
    if (bits & 8) p = buf.writeDoubleLE(cap,p);
    if (bits & 16) p = buf.writeDoubleLE(b.moth,p);
    if (bits & 32) p = buf.writeDoubleLE(noted,p);
  }
  return buf.toString('base64',0,p);
}

export function applyPlan(ctx,runs) {
  const buf = Buffer.from(runs,'base64'), rows = ctx.world.buildings;
  let p = 0;
  for (let i=0;i<rows.length;i++) {
    const b=rows[i], code=buf.readUInt8(p++), type=code&3;
    const run = type===0 ? 1 : type===1 ? 0 : buf.readDoubleLE(p);
    if (type===2) p+=8;
    if (code&12) {
      const main=ctx.scratch.prod.recipes[i].outputs.find(o=>o.item.kind==='good');
      const id=main && ctx.tables.goods.rows[main.item.idx].id;
      const held=main ? b.held[id] ?? 0 : 0;
      const value=held > 0 ? b.sales > 0 ? held/b.sales : 1e9 : 0;
      const rec={kind:'produce',actor:{type:'building',id:b.id},act:code&4?'cut':'raise',amount:run,
        because:[{factor:'held_weeks',value}]};
      if (main) rec.target={type:'good',id};
      ctx.reason(rec);
      b.runNoted=run;
    }
    b.run=run;
  }
  if (p!==buf.length) throw Error('Production plan size mismatch');
}

import {dispatchOpening} from './views/opening-orders.mjs';

export function* prepare(sim,handlers,receipt) {
  const {world,tables,rng}=sim;
  if (world.dayOfWeek!==6 || world.institutionDays!==6) throw Error('Unfinished interim days');
  if (world.politics?.historyStart == null) recordMood(world,world.week);
  const date=dateOf(world.week,world.startYear), reasons=[], scratch={};
  const relay=offerInputs(sim);
  const ctx={world,tables,rng,date,handlers,scratch,observe:null,
    *dispatchTimer(command) {
      const dispatch=dispatchOpening(ctx,command,receipt);
      let step=dispatch.next();
      while(!step.done) {
        const reply=yield {phase:'timedOrder',packet:step.value};
        step=dispatch.next(reply);
      }
    },
    reason(rec){ reasons.push({week:world.week,...rec}); },
    alert(a){ world.alerts.push({week:world.week,...a}); },
    issue(cmd){ sim.inbox.push({...cmd,src:cmd.src ?? 'ai'}); }};
  const commands=sim.inbox.splice(0,sim.openingCount??sim.inbox.length);
  const late=sim.inbox.splice(0);
  delete sim.openingCount;
  for (const cmd of commands) yield* dispatchOpening(ctx,cmd,receipt);
  for (const arr of Object.values(world.flows)) if (ArrayBuffer.isView(arr)) arr.fill(0);
  return {ctx,reasons,relay,late,sim,ledger:ledgerOpening(world)};
}

export function productionInputs({world:w,date,rng}) {
  const state={week:w.week,startYear:w.startYear,dims:w.dims};
  if (!w.week) {
    const {base,price,lastPrice,pe,band,frozen}=w.services;
    Object.assign(state,{services:{base,price,lastPrice,pe,band,frozen},
      labour:{wage:w.labour.wage},markets:{base:w.markets.base},
      buildings:w.buildings.filter(b=>b.type==='construction').map(({type,built,state,method})=>({type,built,state,method}))});
  } else if (w.harvest?.on && date.weekOfMonth===0 &&
      (date.month===3 || (date.month===7 && w.harvest.year===date.year))) {
    const {seed,streams}=rng.getState();
    const {cardsYear,capYear,nextId}=w.events;
    Object.assign(state,{harvest:w.harvest,states:{nation:w.states.nation},alerts:[],
      events:{cards:[],cardsYear,capYear,nextId},setup:{player:w.setup?.player},
      ai:w.ai?{}:undefined,politics:w.politics?{eventsOff:w.politics.eventsOff}:undefined,
      rng:{seed,streams:streams.harvest?{harvest:streams.harvest}:{}}});
    if (date.month===3) Object.assign(state,{mods:{output:w.mods.output},stocks:{qty:w.stocks.qty},
      flows:{made:w.flows.made},fiscal:w.fiscal?{levee:w.fiscal.levee,irrigation:w.fiscal.irrigation}:undefined,
      nations:{internalSecurity:w.nations.internalSecurity},security:{home_affairs:w.security?.home_affairs}});
    else Object.assign(state,{households:{pop:w.households.pop},fin:w.fin?{}:undefined,
      banks:w.banks?{conf:w.banks.conf}:undefined});
  } else return null;
  return JSON.stringify(encodeValue(state));
}

export function installProduction(ctx,text) {
  if (text==null) return;
  const {world:w,rng}=ctx, state=decodeValue(JSON.parse(text));
  if (state.services) {
    for (const [k,v] of Object.entries(state.services)) if (ArrayBuffer.isView(v)) w.services[k].set(v);
  } else {
    Object.assign(w.harvest,state.harvest);
    if (state.output) w.mods.output.set(state.output);
    if (state.conf) w.banks.conf.set(state.conf);
    const {cards,...properties}=state.events;
    Object.assign(w.events,properties);
    for (const card of cards) w.events.cards.push(card);
    w.alerts.push(...state.alerts);
    if (state.streams.harvest) rng._set('harvest',state.streams.harvest);
    for (const r of state.reasons) ctx.reason(r);
  }
}

// A suspended settlement has a single owner. A command, save or inspection
// cannot interleave between production and the final accounting checks.
export function* settle({ctx,reasons,relay,late,sim},runs,stages,production,offers,order) {
  if (relay) ctx.scratch.offers=[readOffers(offers)];
  const {world,tables,date,scratch}=ctx;
  const expected=STAGES.slice(1).filter(s=>s.cadence!=='monthly'||date.monthEnd);
  if (stages[0]!=='labour'||stages[1]!=='freight'||stages[2]!=='clearing'||stages[3]!=='households'||stages[4]!=='finance'||stages.length!==expected.length||expected.some((s,i)=>s.id!==stages[i]))
    throw Error('Unity and browser stage schedules differ');
  installProduction(ctx,production);
  beginWeek(ctx);
  applyPlan(ctx,runs);
  applyStaffing(ctx,yield {phase:'staffing',packet:staffingInputs(ctx)});
  applySignals(ctx,yield {phase:'signals',packet:signalInputs(ctx)});
  applyExpectations(ctx,yield {phase:'expectations',packet:expectationInputs(ctx)});
  decodeDecisions(ctx,yield {phase:'decisions',packet:encodeDecisions(ctx)});
  applySeparation(ctx,yield {phase:'separation',packet:separationInputs(ctx)});
  applyMatching(ctx,yield {phase:'matching',packet:matchingInputs(ctx)});
  applyPlots(ctx,yield {phase:'plots',packet:plotInputs(ctx)});
  applyGroups(ctx,yield {phase:'groups',packet:groupInputs(ctx)});
  applyPayments(ctx,yield {phase:'payments',packet:paymentInputs(ctx)});
  applyWages(ctx,yield {phase:'wages',packet:wageInputs(ctx)});
  pinPorts(world,tables,true);
  try {
    if (world.trade?.overrides?.length)
      applyTariffs(ctx,yield {phase:'tariffs',packet:tariffInputs(ctx)});
    if (world.continent?.overseas!=null)
      applyOverseas(ctx,yield {phase:'overseas',packet:overseasInputs(ctx)});
    applyTransit(ctx,yield {phase:'transit',packet:transitInputs(ctx)},markSeller);
    ctx.inventory=readInventory(yield {phase:'inventory',packet:inventoryInputs(ctx)});
    try { yield* desktopRoutes(ctx); }
    finally { delete ctx.inventory; }
    if (date.monthEnd) applyFloors(ctx,yield {phase:'floors',packet:floorInputs(ctx)});
  } finally {
    pinPorts(world,tables,false);
  }
  yield {phase:'day',label:'freight'};
  yield* clearMarkets(ctx,order);
  if (!date.monthEnd) {
    prepareInvestment(world,tables,date.weekOfMonth);
    if(date.weekOfMonth===2) {
      if(world.politics) movementStates(world);
      if(world.research) researchSources(world,tables);
    }
    yield {phase:'day',label:'clearing'};
  }
  applyHouseholdOutcome(ctx,yield {phase:'householdOutcome',packet:householdOutcomeInputs(ctx,true)});
  yield* householdMix(ctx);
  applyLabourRecords(ctx,yield {phase:'labourRecords',packet:labourRecordInputs(ctx)});
  yield* weeklyPop(ctx);
  applyServants(ctx,yield {phase:'servants',packet:servantInputs(ctx)});
  yield* finance(ctx);
  yield* investmentDays(ctx);
  for (let i=6;i<stages.length;i++) {
    if (stages[i]==='population') {
      yield* population(ctx);
      yield {phase:'day',label:'population'};
    } else if(stages[i]==='politics') {
      yield* tradeMonth(ctx);
      yield* desktopRunResearch(ctx);
      yield* desktopRunPolitics(ctx);
    } else if(stages[i]==='ai') yield* desks(ctx);
    else throw Error('Unexpected settlement stage '+stages[i]);
  }
  for (const cmd of late) sim.inbox.push(cmd);
  const breaks=yield {phase:'ledgerClose',packet:ledgerClosing(world)};
  if (breaks.length) throw new LedgerError(breaks);
  delete world.dayOfWeek;
  delete world.institutionDays;
  world.week++;
  if (world.politics?.cabinet)
    yield* governmentRefresh(ctx,false);
  recordMood(world,world.week);
  return {reasons,scratch};
}
