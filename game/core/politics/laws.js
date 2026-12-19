import { syncSecurity } from './security.js';
// Laws (specs/P5-politics.md s.4, Reconcile R8 / R12 / R25): the law table index, start laws, mirrors, gates,
// enactment, the Planned buy-out, land-reform compensation and the law effects this package consumes itself (lawFx).
// Also the small record helpers every politics module uses (memories, timed records).
//
// Mirrors (R8): politics.law[n, lg] is the step in force; nations.{econ, tariffLevel, standard, banking} stay the
// P1-P3 source of truth (syncMirrors copies them back each month end); nations.{hours, combination, poorRelief,
// landReform, immigration, education, press, publicSpending, smoke, franchise, patents, housing} = step
// index, written by initLaws / enact only; nations.pressFree = 1 iff Protected Speech (s.2; P6 reads it as a flag).

import { applyTradeLaw } from '../trade/tariffs.js';
import * as gates from '../research/gates.js';
import { lawMethods } from '../research/automethods.js';
import { hasPrivateShare } from '../finance/shares.js';
import { switchStandard, STANDARD } from '../finance/currency.js';
import { fx as principleFx } from './principles.js';
import { G, NG, NLG, LG_IDS, MIRROR, DEFAULT_STEP, L, LAW, FX, CAMPAIGN, CLS, clamp } from './consts.js';

// ---------------------------------------------------------------- law table index

const infoCache = new WeakMap();

/**
 * lawInfo(tables) -> { nL, rows, ids, lgOf I8 nL, stepOf I8 nL, rowOf[lg][step], nSteps[lg], stance I8 nL x 6,
 * calc[row] = [g] (groups whose stance is a calculated want) } or null without a laws table. Groups follow LG_IDS
 * (= laws groupOrder); steps follow `order`.
 */
export function lawInfo(tables) {
  if (!tables.laws?.rows?.length) return null;
  let c = infoCache.get(tables);
  if (c) return c;
  const rows = tables.laws.rows, nL = rows.length;
  const lgOf = new Int8Array(nL), stepOf = new Int8Array(nL), stance = new Int8Array(nL * NG);
  const rowOf = LG_IDS.map(() => []);
  rows.forEach((r, i) => {
    const lg = LG_IDS.indexOf(r.group);
    if (lg < 0) throw new Error(`politics: law "${r.id}" has unknown group "${r.group}"`);
    lgOf[i] = lg;
    rowOf[lg].push(i);
  });
  for (const list of rowOf) list.sort((a, b) => (rows[a].order ?? 0) - (rows[b].order ?? 0));
  rowOf.forEach((list) => list.forEach((i, k) => { stepOf[i] = k; }));
  rows.forEach((r, i) => { for (let g = 0; g < NG; g++) stance[i * NG + g] = r.stances?.[G[g]] ?? 0; });
  c = { nL, rows, ids: rows.map((r) => r.id), lgOf, stepOf, rowOf, nSteps: rowOf.map((l) => l.length), stance,
    calc: rows.map((r) => (r.calculated ?? []).map((id) => G.indexOf(id)).filter((g) => g >= 0)) };
  infoCache.set(tables, c);
  return c;
}

/** lawRow(info, lg, step) -> laws row index or -1. */
export const lawRow = (info, lg, step) => info.rowOf[lg]?.[step] ?? -1;

/** lawGroupOf(id) -> lg index from a law-group id ('tariff') or a law id ('tariff.moderate_10'), or -1. */
export function lawGroupOf(id) {
  if (typeof id === 'number') return id >= 0 && id < NLG ? id : -1;
  const s = String(id);
  const lg = LG_IDS.indexOf(s);
  return lg >= 0 ? lg : LG_IDS.indexOf(s.split('.')[0]);
}

/** stepOfId(info, lg, id) -> step index of law id (full 'tariff.moderate_10' or short 'moderate_10') in lg, or -1. */
export function stepOfId(info, lg, id) {
  if (typeof id === 'number') return id >= 0 && id < info.nSteps[lg] ? id : -1;
  const full = String(id).includes('.') ? String(id) : `${LG_IDS[lg]}.${id}`;
  return info.rowOf[lg].findIndex((i) => info.ids[i] === full);
}

// ---------------------------------------------------------------- record helpers (timed records; plain data)

/** addMemory(P, n, g, value, weeks, week, code): approval grievance (-) or favour (+), flat until week + weeks. */
export function addMemory(P, n, g, value, weeks, week, code) {
  P.memory.push({ nation: n, group: g, value, until: week + weeks, code });
}
/** addUnrest(P, s, d): a one-off push of |d| / 100 of the state's people toward radical (d > 0) or loyal (core/politics/unrest.js). */
export { addUnrest } from './unrest.js';
/** openWindow(P, n, lg, week, weeks = 52). */
export function openWindow(P, n, lg, week, weeks = LAW.WINDOW_WEEKS) {
  const i = n * NLG + lg;
  P.window[i] = Math.max(P.window[i], week + weeks);
}
export const windowOpen = (P, n, lg, week) => P.window[n * NLG + lg] > week;
/** expire(list, week) -> live records (until > week). */
export const expire = (list, week) => list.filter((r) => r.until > week);

const nid = (tables, n) => tables.nations.rows[n]?.id ?? n;

// ---------------------------------------------------------------- start laws and mirrors

function mirrorArray(world, field) {
  const nN = world.dims.nNations;
  if (!world.nations[field] || world.nations[field].length !== nN) world.nations[field] = new Uint8Array(nN);
  return world.nations[field];
}

/** writeMirror(world, n, lg, step): the nations.<field> mirror of law groups 4..16 (R8). */
export function writeMirror(world, n, lg, step) {
  if (lg < 4) return;
  mirrorArray(world, MIRROR[lg])[n] = step;
  if (lg === L.PRESS) mirrorArray(world, 'pressFree')[n] = step === 3 ? 1 : 0;
}

/** p13Step(world, n, lg) -> the step of law groups 0..3 from the P1-P3 fields (defaults when the field is absent). */
function p13Step(world, n, lg) {
  const nat = world.nations;
  const v = lg === L.ECONOMIC_SYSTEM ? nat.econ?.[n] : lg === L.TARIFF ? nat.tariffLevel?.[n]
    : lg === L.MONETARY_STANDARD ? nat.standard?.[n] : nat.banking?.[n];
  return v === undefined || v < 0 ? DEFAULT_STEP[lg] : v;
}

/** writeP13(world, n, lg, step): the P1-P3 field of law groups 0..3 (only fields that exist; finance off has none). */
function writeP13(world, n, lg, step, opening = false) {
  const nat = world.nations;
  if (lg === L.ECONOMIC_SYSTEM) nat.econ[n] = step;
  else if (lg === L.TARIFF) { if (nat.tariffLevel) applyTradeLaw(world, n, step, opening); }
  else if (lg === L.MONETARY_STANDARD) { if (nat.standard && world.continent?.bullion) switchStandard(world, n, step); }
  else if (lg === L.BANKING) {
    if (nat.banking) nat.banking[n] = step;
    if (world.central?.on) world.central.on[n] = step === 3 ? 1 : 0;
  }
}

/**
 * initLaws(world, tables, P): nations row `laws` { <lawGroup>: <law id> } (P8) first; missing groups take lg 0-3
 * from the P1-P3 fields, the others the test-map defaults (s.4.1). Writes politics.law, since = 0 and every mirror.
 */
export function initLaws(world, tables, P) {
  const info = lawInfo(tables), nN = world.dims.nNations;
  for (let n = 0; n < nN; n++) {
    let given = tables.nations.rows[n].laws ?? {};
    // owner answer W2 (a) of 16 Dec 2026: a frozen start's tariff law (startNations `tariff`, the stage A Treasury desk's) wins
    const st = tables.startNations?.rows?.find((r) => r.id === tables.nations.rows[n].id);
    if (st?.tariff != null) given = { ...given, tariff: st.tariff };
    for (let lg = 0; lg < NLG; lg++) {
      let step = -1;
      const id = given[LG_IDS[lg]];
      if (id !== undefined && info) step = stepOfId(info, lg, id);
      if (step >= 0 && lg < 4) writeP13(world, n, lg, step, true);
      if (step < 0) step = lg < 4 ? p13Step(world, n, lg) : DEFAULT_STEP[lg];
      P.law[n * NLG + lg] = step;
      writeMirror(world, n, lg, step);
    }
  }
}

/** syncMirrors(world, P): law[n, 0..3] = the P1-P3 fields (they stay the source of truth, s.3.2 step 3). */
export function syncMirrors(world, P) {
  for (let n = 0; n < world.dims.nNations; n++) for (let lg = 0; lg < 4; lg++) P.law[n * NLG + lg] = p13Step(world, n, lg);
}

// ---------------------------------------------------------------- gates (s.4.1)

/** natLiteracy(world, n) -> heads-weighted literacy of nation n (people façade). */
export function natLiteracy(world, tables, people, n) {
  const nS = world.dims.nStates, nP = people.nProf(tables);
  let h = 0, l = 0;
  for (let s = 0; s < nS; s++) {
    if (world.states.nation[s] !== n) continue;
    for (let p = 0; p < nP; p++) { const x = people.heads(world, s, p); h += x; l += x * people.literacy(world, s, p); }
  }
  return h > 0 ? l / h : 0;
}

/** reservesOk(world, n): P3 reserve rule for leaving Paper money (vault + central metal >= notes / 3). */
export function reservesOk(world, n) {
  const B = world.banks, C = world.central, nat = world.nations;
  if (!B || !nat.par) return true;
  const sp = world.continent.bullion.silverPrice;
  const metal = B.gold[n] + B.silver[n] * sp + (C?.gold ? C.gold[n] + C.silver[n] * sp : 0);
  const notes = (B.deposits[n] + B.hoard[n]) * nat.par[n];
  return metal >= LAW.RESERVE_RATIO * notes;
}

/** Retry dates are per proposal. Older saves only recorded a group and cannot identify a failed proposal. */
export function lawLocks(world, tables) {
  const P = world.politics, size = world.dims.nNations * lawInfo(tables).nL;
  return P.lockUntil?.length === size ? P.lockUntil : new Int32Array(size);
}

export function retryWeek(world, tables, n, lg, step) {
  const info = lawInfo(tables);
  return lawLocks(world, tables)[n * info.nL + lawRow(info, lg, step)];
}

export function delayRetry(ctx, n, c) {
  if (typeof c.lg !== 'number') return;
  const { world, tables } = ctx, info = lawInfo(tables);
  const locks = world.politics.lockUntil = lawLocks(world, tables);
  locks[n * info.nL + lawRow(info, c.lg, c.target)] = world.week + CAMPAIGN.COOLDOWN;
}

/** Eligibility follows research and binding league principles. */
import { movementOdds } from './movements.js';
import { initializeConfidence, refreshGovernment } from './elections.js';

// The movement requirement governs voluntary enactment. Research, demands,
// revolutionary charters and forced changes have separate eligibility rules.
export function movementRequired(world,tables,n,lg,step) {
  const P=world.politics;
  return !!P?.cabinet?.[n] && P.legitimacy[n]<25 && typeof lg==='number' &&
    !movementOdds(world,tables,n,lg,step).pass.some(x=>x.value>0);
}
export function campaignOpen(ctx,people,n,lg,step) {
  const result=lawOpen(ctx,people,n,lg,step);
  return result.ok && movementRequired(ctx.world,ctx.tables,n,lg,step)
    ? {ok:false,code:'movement_required'} : result;
}

export function lawOpen(ctx, people, n, lg, step) {
  const { world, tables } = ctx, info = lawInfo(tables);
  const row = lawRow(info, lg, step);
  if (row < 0) return { ok: false, code: 'unknown_law' };
  if (!gates.lawOpen(world, tables, n, info.ids[row])) return { ok: false, code: 'gate' };
  if (lg === L.INTERNAL_SECURITY && step === 3 && world.nations.press[n] < 2) return { ok: false, code: 'gate' };
  if (lg === L.EDUCATION && step === 0 && principleFx(world, n, 'noSchools') > 0) return { ok: false, code: 'bloc_schools' };   // Advanced research: V3 country_disallow_law_no_schools_bool
  return { ok: true, code: null };
}

// ---------------------------------------------------------------- enactment (s.4.2)

/**
 * enact(ctx, n, lg, step, how, because = []): law in force, mirrors (Command Economy nationalises through fiscal/nationalize.js),
 * reason 'law' / 'enact', alert law-enacted, promise check (s.6.4). how: 'campaign' | 'decree' | 'charter' |
 * 'regime' | 'event' | 'set' (scenario / debug).
 */
export function enact(ctx, n, lg, step, how, because = []) {
  const { world, tables } = ctx, P = world.politics, info = lawInfo(tables), week = world.week;
  const i = n * NLG + lg, old = P.law[i];
  P.law[i] = step;
  if (lg===L.FRANCHISE && old!==step) {
    initializeConfidence(ctx,n);
    if (!step) {
      P.election[n]=P.freeReform[n]=-1;
      P.campaigning[n]=0;
      for (const key of ['party','votes','elected','momentum']) P[key].fill(key==='party' ? -1 : 0,n*NG,(n+1)*NG);
    }
  }
  refreshGovernment(world,tables,n);
  if (lg < 4) writeP13(world, n, lg, step);
  else writeMirror(world, n, lg, step);
  if (lg === L.POLICING || lg === L.INTERNAL_SECURITY)
    syncSecurity(world,tables,n,lg === L.POLICING ? 'police' : 'home_affairs');
  P.since[i] = week;
  if (old !== step) lawMethods(ctx, n);   // a law that forbids or allows a production method (V3 disallowing_laws)
  const row = lawRow(info, lg, step);
  ctx.reason({ kind: 'law', actor: { type: 'nation', id: nid(tables, n) }, act: 'enact',
    target: { type: 'law', id: info.ids[row] }, amount: step, because: [{ factor: 'how', value: how }, ...because] });
  ctx.alert({ kind: 'law-enacted', nation: nid(tables, n), law: info.ids[row], how });
  // promises on this law group: kept when the promised step is in force; broken when a campaign moves it elsewhere
  const keep = [];
  for (const pr of P.promises) {
    if (pr.nation !== n || pr.lg !== lg) { keep.push(pr); continue; }
    if (pr.step === step) continue;                                               // kept
    if (how === 'campaign' || how === 'decree') { addMemory(P, n, pr.group, CAMPAIGN.BROKEN, CAMPAIGN.BROKEN_WEEKS, week, 'promise_broken'); continue; }
    keep.push(pr);
  }
  P.promises = keep;
}

// ---------------------------------------------------------------- Private buildings and land compensation (s.4.4)

const isPublicRow = (tables, b) => !!tables.buildings?.rows[tables.buildings.index.get(b.type)]?.public;
export const privateOf = (world, tables, b, n) => world.states.nation[b.state] === n && !b.closed
  && hasPrivateShare(b) && !isPublicRow(tables, b);

/**
 * compensate(ctx, n, bookValue): land reform (P4 moves farm levels Gentry -> Cottagers). A P3 bond record held by
 * the owners of n, 20-year, purpose land_reform; no money moves (debt only, as P3 issues). Squires' stance on
 * Common land counts -1 instead of -2 for 5 years (stanceMod +1).
 */
export function compensate(ctx, n, bookValue) {
  const { world, tables } = ctx, P = world.politics, cr = world.credit, info = lawInfo(tables);
  if (cr?.bonds && bookValue > 0) {
    cr.bonds.push({ id: cr.nextId++, issuer: n, kind: '20y', face: bookValue, rate: world.nations.premium?.[n] ?? 0.05,
      start: world.week, term: 1040, holderType: 'owners', holder: n, purpose: 'land_reform' });
    world.nations.debt[n] += bookValue;
  }
  const row = lawRow(info, L.LAND_REFORM, 3);
  if (row >= 0) P.stanceMods.push({ nation: n, group: 1, step: row, add: 1, until: world.week + 52 * LAW.LAND_COMP_YEARS, code: 'land_comp' });
}

// ---------------------------------------------------------------- law effects this package consumes (s.4.3)

/** applyFx(world, P): world.lawFx fields read by this package and its hooks (R8: hook fields for P4 / Part A / P6 are mirrors). */
export function applyFx(world, P) {
  const nN = world.dims.nNations;
  const F = world.lawFx ??= {};
  for (const k of ['privateInvest', 'stateBuild', 'privatize', 'smokeWorks',
    'confSpeed', 'loanRate']) if (!F[k] || F[k].length !== nN) F[k] = new Float64Array(nN);
  if (!F.emigMult || F.emigMult.length !== nN) F.emigMult = new Float64Array(nN).fill(1);
  for (let n = 0; n < nN; n++) {
    const s = (lg) => P.law[n * NLG + lg];
    F.privateInvest[n] = FX.privateInvest[s(L.ECONOMIC_SYSTEM)];
    F.loanRate[n] = FX.loanRate[s(L.ECONOMIC_SYSTEM)];       // government loan interest multiplier (bonds.loanRateMult)
    F.stateBuild[n] = FX.stateBuild[s(L.ECONOMIC_SYSTEM)];   // the state's guaranteed construction share (V3), private first
    F.privatize[n] = FX.privatize[s(L.ECONOMIC_SYSTEM)];     // Laissez-faire: the owners' pool buys state levels first (statebuild.privatize); no nationalisation action exists, so none to ban
    F.smokeWorks[n] = FX.smokeWorks[s(L.FACTORY_SMOKE)];
    F.confSpeed[n] = FX.confSpeed[s(L.PRESS)];
    let em = 1;
    for (const m of P.mods) if (m.nation === n && m.field === 'emigMult' && m.until > world.week) em *= m.mult;
    F.emigMult[n] = em;
  }
}

/** classOf(tables) -> Map building type id -> CLS (s.2: groups Land/Mines/Works; test model farm, plantation / mill, ironworks). */
const clsCache = new WeakMap();
export function classMap(tables) {
  let m = clsCache.get(tables);
  if (m) return m;
  m = new Map();
  for (const r of tables.buildings?.rows ?? []) {
    let c = CLS.OTHER;
    if (typeof r.group === 'string') {
      if (r.group.startsWith('Land')) c = CLS.FARM;
      else if (r.group.startsWith('Mines')) c = CLS.MINE;
      else if (r.group.startsWith('Works')) c = CLS.WORKS;
    } else if (r.id === 'farm' || r.id === 'plantation') c = CLS.FARM;
    else if (r.id === 'mill' || r.id === 'ironworks') c = CLS.WORKS;
    m.set(r.id, c);
  }
  clsCache.set(tables, m);
  return m;
}
export const clsOf = (tables, b) => classMap(tables).get(b.type) ?? CLS.OTHER;

export { STANDARD };
