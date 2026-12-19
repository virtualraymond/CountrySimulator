// Stage 9, politics (specs/P5-politics.md s.3.2; month end, after the trade book roll and P6 research: tick.js
// runPoliticsSlot). initPolitics (createSim, after research.init) creates world.politics, world.diplo, the law
// mirrors (R8) and lawFx; the hooks of INDEX s.3 are registered here at import.

import { refreshGovernment } from '../politics/elections.js';
import { MONTH_WEEKS } from '../state.js';
import { registerHooks } from '../hooks.js';
import * as people from '../people.js';
import { NG, NLG, L, CLS, NCLS, LEADER, FX, PHASE, PARTS, WAGE_TARGET } from '../politics/consts.js';
import { securityEffects } from '../politics/security.js';
import { schoolState } from '../progress/schools.js';
import { gather, profInfo } from '../politics/inputs.js';
import { lawInfo, initLaws, syncMirrors, applyFx, addMemory, openWindow, expire, classMap, privateOf } from '../politics/laws.js';
import { computeClout, computeApproval, updateMoods, moodOutputs, topDemands, drawLeaders, temperament,
  calcWants } from '../politics/groups.js';
import { runCampaigns, checkPromises, budgetAct } from '../politics/campaigns.js';
import { runImpositions } from '../politics/imposition.js';
import { breadFlags, updateUnrest, composeOut, ensureTurmoil, addUnrest } from '../politics/unrest.js';
import { runEvents, payQueue, defiant, rwLeague } from '../politics/events.js';
import { updateRevolution, pushLaws } from '../politics/revolution.js';
import { runMovements } from '../politics/movements.js';
import { initDiplo, monthEnd as diploMonthEnd, lendOpen, tariffFactor, tariffMonth } from '../politics/diplomacy.js';
import { monthEnd as blocsMonthEnd } from '../politics/blocs.js';
import { fx as principleFx } from '../politics/principles.js';
import { updateRanks } from '../politics/rank.js';
import { COMMANDS as POLITICS_COMMANDS } from '../politics/commands.js';
import { lawMethods, principleMethods } from '../research/automethods.js';
import { minWageMult } from '../politics/workplace.js';
import { ssLevel } from '../fiscal/socialSecurity.js';
import { CARD } from '../finance/consts.js';

export const COMMANDS = POLITICS_COMMANDS;

const LEAGUE_PROFS = ['hands', 'operatives', 'mechanics'];

// ---------------------------------------------------------------- init

/**
 * initPolitics(world, tables): world.politics (s.2), world.diplo, the law mirrors and lawFx. Leanings and clout are
 * computed once at init (week-0 commands see them); leaders are drawn and the ruling group set at the first month
 * end (politics rng stream). Without a laws table only the mirrors (test-map defaults) and diplo are made.
 */
/** Political events switch (debug_political_events; Raymond, 18 Dec 2026: "turn off all political events in the mean
    time, we need better control" while prices are triaged). world.politics.eventsOff: 1 = no political events
    (runEvents), defiant actions or revolution; 0 = on; not set (every new game and older saves) = EVENTS_OFF_START.
    Unrest, moods, laws and campaigns still run. */
export const EVENTS_OFF_START = 1;
export const eventsOff = (P) => (P?.eventsOff ?? EVENTS_OFF_START) === 1;

export function initPolitics(world, tables) {
  const nN = world.dims.nNations, nS = world.dims.nStates;
  initDiplo(world, tables);
  const info = lawInfo(tables);
  if (!info) {
    world.politics = null;
    initLaws(world, tables, { law: new Uint8Array(nN * NLG) });
    return;
  }
  const nP = profInfo(tables).nP, nL = info.nL;
  const f64 = (k, v = 0) => new Float64Array(k).fill(v);
  const P = world.politics = {
    law: new Uint8Array(nN * NLG), since: new Int32Array(nN * NLG), lockUntil: new Int32Array(nN * info.nL), window: new Int32Array(nN * NLG),
    clout: f64(nN * NG), weightS: f64(nS * NG), approval: f64(nN * NG), parts: f64(nN * NG * PARTS.length), mood: new Int8Array(nN * NG),
    lean: f64(nN * nP * NG), calc: new Int8Array(nN * NG * nL).fill(127), demand: new Int16Array(nN * NG).fill(-1),
    demandSince: new Int32Array(nN * NG), leader: new Uint8Array(nN * NG).fill(LEADER.UNSET), retire: new Int32Array(nN * NG).fill(-1),
    lead: new Int8Array(nN).fill(-1), leadSince: new Int32Array(nN), ruling: new Int8Array(nN).fill(-1), rulingSince: new Int32Array(nN),
    temper: new Int8Array(nN).fill(-1),
    unrest: f64(nS), outMult: f64(nS * NCLS, 1), offerMult: f64(nS * NCLS, 1),
    investMult: f64(nN, 1), confAdd: f64(nN), confSpeed: f64(nN, 1), premiumAdd: f64(nN), farmTaxMult: f64(nN, 1),
    researchMult: f64(nN, 1), campaignCostMult: f64(nN, 1), stateTaxMult: f64(nS, 1), policeRelief: f64(nS), bondRefuseUntil: new Int32Array(nN),
    moodOut: f64(nN * 4, 1), moodOffer: f64(nN * 4, 1), weekOutput: f64(nN), spent: f64(nN),
    campaign: Array(nN).fill(null), promises: [], memory: [], stanceMods: [], orgMods: [], orgMult: [], enactFired: [], mods: [], unrestAdds: [], priceCap: [],
    cool: [], strikes: [], queue: [], buy: Array(nN).fill(null), lawLayout: 6, igLayout: 3, eduLayout: 1,   // saves/migrations.js remapLaws19Dec (restrideHealth, restrideGovernment), remapGroups19Dec, addPrivateSchools
    rev: new Int8Array(nN), revCool: new Int32Array(nN), boycott: new Uint8Array(nN), defiantCool: new Int32Array(nN * NG),
    grainRing: f64(nS * 60), grainPos: 0, grainYear: f64(nN * 4), grainN: 0, rwYear: f64(nN * nP * 4), rwN: 0,
    rwHist: f64(nS * 4, 1), profRing: f64(nN * 24), worksRing: f64(nN * 12), months: 0,
    prevPhase: new Int8Array(nN).fill(-1), endedPhase: new Int8Array(nN).fill(-1), phaseEnd: new Int32Array(nN),
    prevPanic: new Uint8Array(nN), prevCard: new Int8Array(nN), prevCrisisWeek: -1,
    lit0: f64(nS * nP), city0: f64(nS),
    trig: { L01: new Uint8Array(nS), L02: new Uint8Array(nN), H05: new Uint8Array(nS), L06: new Uint8Array(nN),
      L07: new Uint8Array(nN * NG), L10: new Uint8Array(nS) },
    typeCls: Object.fromEntries(classMap(tables)),
    lawRows: { central: info.rowOf[L.BANKING][3] ?? -1, free: info.rowOf[L.BANKING][1] ?? -1 },
    started: 0, syncWeek: -1, fix: null,
  };
  ensureTurmoil(P, nS, nP);
  initLaws(world, tables, P);
  const gi = tables.goods.index.get('grain');
  if (gi !== undefined) P.grainRing.fill(tables.goods.rows[gi].basePrice ?? 1);
  applyFx(world, P);
}

// Count once after the population is loaded. State averages can hide eligible literate minorities.
export function openingClout(world, tables) {
  const P = world.politics, nN = world.dims.nNations;
  if (!P) return;
  schoolState(world,tables);
  const ctx = { world, tables, scratch: {} };
  const pin = gather(ctx);
  P.lit0.set(pin.lit); P.city0.set(pin.city);
  if (world.banks?.phase) for (let n = 0; n < nN; n++) P.prevPhase[n] = world.banks.phase[n];
  if (world.continent?.crisis) P.prevCrisisWeek = world.continent.crisis.lastWeek;
  for (let n = 0; n < nN; n++) { P.weekOutput[n] = pin.weekOutput[n]; }
  computeClout(ctx, pin);
  composeOut(world, tables);
}

// ---------------------------------------------------------------- month end

/** edges(ctx, pin): P3 state edges (s.5.7, s.6.3): panic entry, continent crisis, crisis cards, phase changes, famine. */
function edges(ctx, pin) {
  const { world, tables } = ctx, P = world.politics, week = world.week, nN = world.dims.nNations;
  const B = world.banks, C = world.central, PI = profInfo(tables);
  const crisis = world.continent?.crisis?.lastWeek;
  if (crisis !== undefined && crisis !== P.prevCrisisWeek) {
    P.prevCrisisWeek = crisis;
    for (let n = 0; n < nN; n++) { openWindow(P, n, L.BANKING, week); openWindow(P, n, L.MONETARY_STANDARD, week); }
  }
  for (let n = 0; n < nN; n++) {
    if (B?.panic) {
      if (B.panic[n] === 1 && P.prevPanic[n] === 0) { openWindow(P, n, L.BANKING, week); openWindow(P, n, L.MONETARY_STANDARD, week); }
      P.prevPanic[n] = B.panic[n];
    }
    if (B?.phase && B.phase[n] !== P.prevPhase[n]) {
      if (P.prevPhase[n] >= 0) { P.endedPhase[n] = P.prevPhase[n]; P.phaseEnd[n] = week; }
      P.prevPhase[n] = B.phase[n];
      const add = B.phase[n] === PHASE.OVERHEATING ? 0.05 : B.phase[n] === PHASE.DEPRESSION && P.law[n * NLG + L.COMBINATION] >= 1 ? 0.1 : 0;
      if (add) for (const id of LEAGUE_PROFS) {
        const p = PI.ids.indexOf(id);
        if (p >= 0) P.orgMods.push({ nation: n, prof: p, add, since: week, decay: true, until: week + 52 * 40, code: 'phase' });
      }
    }
    if (C?.card) {
      const c = C.card[n];
      if (c !== P.prevCard[n] && c !== 0) {
        const mem = c === CARD.LEND ? [[2, 1]] : c === CARD.BAILOUT ? [[2, 2], [5, -2], [3, -1]] : c === CARD.FAIL ? [[2, -3]]
          : c === CARD.SUSPEND_GOLD ? [[2, -4], [4, 2]] : [];
        for (const [g, v] of mem) addMemory(P, n, g, v, 104, week, 'crisis_card');
      }
      P.prevCard[n] = c;
    }
    let fam = false;
    for (let s = 0; s < pin.nS; s++) if (world.states.nation[s] === n && pin.famine[s]) fam = true;
    if (fam) { openWindow(P, n, L.POOR_RELIEF, week); openWindow(P, n, L.LAND_REFORM, week); }
  }
}

/** yearly(ctx, pin): grainYear, rwYear (newest first), leanings, calculated wants, leader retirements (s.3.2 step 5). */
function yearly(ctx, pin) {
  const { world } = ctx, P = world.politics, nN = world.dims.nNations, nS = world.dims.nStates, nP = pin.nP;
  for (let n = 0; n < nN; n++) {
    let a = 0, w = 0;
    for (let s = 0; s < nS; s++) {
      if (world.states.nation[s] !== n) continue;
      let hs = 0; for (let p = 0; p < nP; p++) hs += pin.heads[s * nP + p];
      hs = hs || 1;
      let m = 0; for (let k = 0; k < 12; k++) m += P.grainRing[s * 60 + ((P.grainPos - 1 - k + 600) % 60)];
      a += hs * m / 12; w += hs;
    }
    for (let k = 3; k > 0; k--) P.grainYear[n * 4 + k] = P.grainYear[n * 4 + k - 1];
    P.grainYear[n * 4] = w > 0 ? a / w : 0;
    for (let p = 0; p < nP; p++) {
      let r = 0, h = 0;
      for (let s = 0; s < nS; s++) if (world.states.nation[s] === n) { const x = pin.heads[s * nP + p]; r += x * pin.rw[s * nP + p]; h += x; }
      const o = (n * nP + p) * 4;
      for (let k = 3; k > 0; k--) P.rwYear[o + k] = P.rwYear[o + k - 1];
      P.rwYear[o] = h > 0 ? r / h : 1;
    }
  }
  P.grainN = Math.min(4, P.grainN + 1);
  P.rwN = Math.min(4, P.rwN + 1);
  for (let n = 0; n < nN; n++) { calcWants(ctx, pin, n); drawLeaders(ctx, pin, n, false); }
}

/** pushRings(ctx, pin, w): month-end rings (grain price, League real wage, nation profit, works profit). */
function pushRings(ctx, pin, w) {
  const { world, tables } = ctx, P = world.politics, nS = world.dims.nStates, nN = world.dims.nNations, nG = world.dims.nGoods;
  const gi = tables.goods.index.get('grain'), PI = profInfo(tables);
  for (let s = 0; s < nS; s++) {
    if (gi !== undefined) P.grainRing[s * 60 + P.grainPos] = world.markets.price[s * nG + gi];
    P.rwHist[s * 4 + (P.months % 4)] = rwLeague(pin, PI, s);
  }
  P.grainPos = (P.grainPos + 1) % 60;
  const prof = new Float64Array(nN), works = new Float64Array(nN);
  for (const b of world.buildings) {
    const n = world.states.nation[b.state];
    if (n < 0 || !b.acct) continue;
    const pr = (b.acct.revenue - b.acct.inputs - b.acct.wages) * w;   // this week x w (N)
    prof[n] += pr;
    if ((P.typeCls[b.type] ?? CLS.OTHER) === CLS.WORKS) works[n] += pr;
  }
  for (let n = 0; n < nN; n++) { P.profRing[n * 24 + (P.months % 24)] = prof[n]; P.worksRing[n * 12 + (P.months % 12)] = works[n]; }
  P.months += 1;
}

/** runPolitics(ctx): s.3.2 steps 1-12, nations in index order. */
export function runPolitics(ctx) {
  const { world, tables, date } = ctx, P = world.politics;
  if (!P) return;
  const w = MONTH_WEEKS[date.month], week = world.week, nN = world.dims.nNations;
  // 1. inputs
  const pin = gather(ctx);
  ctx.scratch.politicsPin = pin;
  for (let n = 0; n < nN; n++) P.weekOutput[n] = pin.weekOutput[n];
  // 2. diplomacy
  diploMonthEnd(ctx, w);
  blocsMonthEnd(ctx, w);                   // Power Blocs: leverage, cohesion and mandates drift w weeks (politics/blocs.js)
  updateRanks(ctx.world, ctx.tables);       // country rank (politics/rank.js), read by Power Blocs and foreign investment
  // 3. mirrors; 4. clout (the first run recomputes leanings: a scenario's start block may have changed buildings)
  syncMirrors(world, P);
  P.syncWeek = week;
  if (!P.started) {               // refresh literacy and city share after scenario setup
    P.lit0.set(pin.lit); P.city0.set(pin.city);
  }
  P.leanNow = 0;
  if (!P.started) { for (let n = 0; n < nN; n++) drawLeaders(ctx, pin, n, true); P.started = 1; }
  computeClout(ctx, pin);
  if (!P.lawPM) { for (let n = 0; n < nN; n++) lawMethods(ctx, n); P.lawPM = 1; }   // the start laws' method gates (V3 disallowing_laws); older saves once
  principleMethods(ctx);   // Trade League principle methods take the place of the ones they replace while held, and give way when not (V3 replacement_if_valid)
  // 5. year end
  if (date.month === 11) {
    yearly(ctx,pin);
    for (let n=0;n<nN;n++) refreshGovernment(world,tables,n);
  }
  // 6. edges, approval, moods, defiant actions, mood outputs, demands
  const bread = breadFlags(world, tables, pin);
  ctx.scratch.politicsBread = bread;
  edges(ctx, pin);
  for (let n = 0; n < nN; n++) {
    computeApproval(ctx, pin, n);
    for (const g of updateMoods(ctx, n)) if (!eventsOff(P)) defiant(ctx, pin, n, g);
    moodOutputs(ctx, pin, n);
    topDemands(ctx, people, pin, n);
  }
  // 7. temperament
  for (let n = 0; n < nN; n++) temperament(ctx, n);
  // 7b. political movements (support, activism, radicalising supporters): before unrest, which reads the radical shares
  runMovements(ctx, pin);
  // 8. unrest (law multipliers and stateTaxMult first)
  applyFx(world, P);
  // Charge and display the same police relief for all three monthly penalties.
  for (let s=0;s<world.dims.nStates;s++) P.policeRelief[s] = securityEffects(world,world.states.nation[s]).turmoil;
  P.stateTaxMult.fill(1);
  for (const m of P.mods) if (m.field === 'stateTaxMult' && m.until > week && m.state >= 0) P.stateTaxMult[m.state] *= m.mult;
  updateUnrest(ctx, pin, w, bread);
  for (let s = 0; s < world.dims.nStates; s++) P.stateTaxMult[s] *= P.turmoilTax[s];   // state_turmoil: tax waste 25 / 50 / 75%
  // 9. queued payments, events
  payQueue(ctx, pin, w);
  if (!eventsOff(P)) runEvents(ctx, pin, bread);
  // 10. revolution
  if (!eventsOff(P)) for (let n = 0; n < nN; n++) updateRevolution(ctx, pin, n);
  // 11. campaigns, promises (Command Economy nationalises through the AI desk / the player's command)
  runCampaigns(ctx, pin, w);
  runImpositions(ctx);                                     // Power Bloc law imposition: law in force, lost rights, AI buttons
  checkPromises(world);
  // 12. effects, outputs, expiry, rings
  applyFx(world, P);
  composeOut(world, tables);
  for (const k of ['memory', 'stanceMods', 'orgMods', 'orgMult', 'mods', 'unrestAdds', 'priceCap', 'cool', 'strikes']) P[k] = expire(P[k] ?? [], week);
  pushRings(ctx, pin, w);
}

// ---------------------------------------------------------------- hooks (INDEX s.3; registered at import)

const NO = (world) => !world.politics;
const clsAt = (world, s, b) => s * NCLS + (world.politics.typeCls[world.buildings[b]?.type] ?? CLS.OTHER);

// Power Bloc principles (consts.js PRINCIPLES): which output effect a building type takes. Land: farms, ranches and plantations (V3 bg_agriculture; timber, fishing
// and rubber are other V3 groups); Transport: a port's shipping, a wagon yard's and a railway's freight; Works: the output of privately owned works.
const NOT_AGRI = new Set(['timbercamp', 'fishery', 'rubberp']);
const blocKind = new WeakMap();
function kindOf(tables, type) {
  let m = blocKind.get(tables);
  if (!m) { m = new Map(); blocKind.set(tables, m); }
  let k = m.get(type);
  if (k === undefined) {
    const g = tables.buildings?.rows?.[tables.buildings.index.get(type)]?.group ?? '';
    k = type === 'port' ? 'port' : type === 'wagonyard' || type === 'railway' ? 'infra' : g.startsWith('Land') && !NOT_AGRI.has(type) ? 'agri' : g.startsWith('Works') ? 'company' : null;
    m.set(type, k);
  }
  return k;
}
/** blocOutKey(world, tables, bd) -> the principle effect on building bd's output (agri, port, infra, company), or null (no bloc, none, or a works not privately owned). */
export function blocOutKey(world, tables, bd) {
  if (!world.diplo?.blocs?.length) return null;
  const k = kindOf(tables, bd.type), n = world.states.nation[bd.state];
  if (k === null || !(n >= 0)) return null;
  return k === 'company' && !privateOf(world, tables, bd, n) ? null : k;
}
function blocOut(world, tables, bd) {
  const k = blocOutKey(world, tables, bd);
  return k === null ? 1 : 1 + principleFx(world, world.states.nation[bd.state], k);
}

registerHooks({
  blocOut,
  outMult: (world, s, b) => (NO(world) ? 1 : world.politics.outMult[clsAt(world, s, b)]),
  offerMult: (world, s, b) => (NO(world) ? 1 : world.politics.offerMult[clsAt(world, s, b)]),
  priceCap(world, s, g) {
    if (NO(world)) return Infinity;
    let cap = Infinity;
    for (const r of world.politics.priceCap) if (r.state === s && r.good === g && r.until > world.week) cap = Math.min(cap, r.price);
    return cap;
  },
  tariffFactor, tariffMonth, lendOpen,
  confAdd: (world, n) => (NO(world) ? 0 : world.politics.confAdd[n]),
  confSpeed: (world, n) => (NO(world) ? 1 : FX.confSpeed[world.politics.law[n * NLG + L.PRESS]]),
  /** noteFailure: memories -min(3, cut / 0.05) for 260 weeks, unrest +10 for 26, stance mods, Banking window (s.5.7). */
  noteFailure(world, n, cut) {
    const P = world.politics;
    if (!P) return;
    const week = world.week, v = -Math.min(3, cut / 0.05);
    if (v < 0) for (let g = 0; g < NG; g++) addMemory(P, n, g, v, 260, week, 'bank_failure');
    for (let s = 0; s < world.dims.nStates; s++) if (world.states.nation[s] === n) addUnrest(P, s, 10);
    const cb = P.lawRows.central, fb = P.lawRows.free;
    if (cb >= 0) {
      P.stanceMods.push({ nation: n, group: 0, step: cb, add: 1, until: week + 520, code: 'bank_failure' });
      P.stanceMods.push({ nation: n, group: 3, step: cb, add: 1, until: week + 260, code: 'bank_failure' });
      P.stanceMods.push({ nation: n, group: 5, step: cb, add: 1, until: week + 260, code: 'bank_failure' });
    }
    if (fb >= 0) P.stanceMods.push({ nation: n, group: 4, step: fb, add: 1, until: week + 260, code: 'bank_failure' });
    openWindow(P, n, L.BANKING, week);
  },
  premiumAdd: (world, n) => (NO(world) ? 0 : world.politics.premiumAdd[n]),
  bondRefuse: (world, n) => (NO(world) ? false : world.week < world.politics.bondRefuseUntil[n]),
  investMult: (world, n) => (NO(world) ? 1 : world.politics.investMult[n]),
  privateInvest: (world, n) => (NO(world) ? 1 : FX.privateInvest[world.politics.law[n * NLG + L.ECONOMIC_SYSTEM]]),
  /** lawWageFloor(world, s, p): the Basic basket per worker at last week's prices (households.basicCost[s]) x (1 + each
   *  institution's level x its law's wage target) (V3 building_minimum_wage_mult): Labor Rights at the Workplace Safety
   *  institution's level (politics/workplace.js minWageMult), Welfare at the Social Security
   *  institution's level (fiscal/socialSecurity.js ssLevel). Servants and
   *  Cottagers are not covered. Per worker's pay (labour floorOf divides by the line's LADDER). */
  lawWageFloor(world, s, p) {
    const P = world.politics;
    if (!P) return 0;
    const n = world.states.nation[s];
    if (n < 0) return 0;
    const id = p === undefined ? null : world.labour?.profIds?.[p];
    if (id === 'servants' || id === 'cottagers') return 0;
    const t = minWageMult(world, n) + ssLevel(world, n) * (WAGE_TARGET.RELIEF[P.law[n * NLG + L.POOR_RELIEF]] ?? 0);
    return t > 0 ? (1 + t) * (world.households.basicCost?.[s] ?? 0) : 0;
  },
  budgetAct: (ctx, n, tax) => budgetAct(ctx, n, tax),
  pushLaws: (ctx, n, k) => pushLaws(ctx, n, k),
});
