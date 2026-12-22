import { ensureTurmoil, SRC_R, SRC_L } from '../core/politics/unrest.js';
import { computeLean } from '../core/politics/groups.js';
import { gather } from '../core/politics/inputs.js';
import { NG } from '../core/politics/consts.js';
import { initHead, refreshGovernment } from '../core/politics/elections.js';
import { pressure } from '../core/politics/loyalty.js';
// The save envelope (ARCHITECTURE.md section 9, build_plan 6.4). No DOM, no Node APIs.
//
//   makeEnvelope(sim, { gameVersion, nation })    -> envelope (plain JSON-ready object, typed arrays encoded)
//   serialiseSave(envelope)                       -> string
//   parseSave(text)                               -> envelope (header checked, still encoded)  throws SaveError
//   openEnvelope(envelope, { tables, tablesHash }) -> { sim, notes }                      throws SaveError
//
// A save never half-loads: every check and every migration runs on a copy before a sim is returned.

import { createWorld, dateOf, STATE_SHAPE_VERSION, upgradeLevels } from '../core/state.js';
import { NCOL_FLOW, NCOL_MONTH } from '../core/pop/params.js';
import { remapBuildings } from '../core/production.js';
import { upgradeShares } from '../core/finance/firms.js';
import { ensureCentres } from '../core/trade/centre.js';
import { repaceSites } from '../core/finance/investment.js';
import { initBases } from '../core/services.js';
import { restoreRng } from '../core/rng.js';
import { createSim } from '../core/tick.js';
import { ensureServiceBreach } from '../core/finance/bonds.js';
import { applyTradeLaw, migrateTariffExceptions } from '../core/trade/tariffs.js';
import { upgradeP10, upgradeWl99 } from '../core/labour/init.js';
import { TAX, N_TAX } from '../core/fiscal/consts.js';
import { encodeValue, decodeValue } from './codec.js';
import { SAVE_VERSION, MIGRATIONS, SaveError, migrate, fillMissing, newGameFlags } from './migrations.js';

export { SAVE_VERSION, SaveError };
export const SAVE_FORMAT = 'lon-save';
const ID_TABLES = ['goods', 'states', 'nations']; // the tables whose row order is a world-state axis

function needSlots(tables) {
  return (tables.needs?.rows ?? []).filter(n=>n.id!=='services').flatMap(n=>n.goods.map(g=>n.id+'/'+g.good));
}

function idsOf(tables) {
  const ids = {};
  for (const t of ID_TABLES) ids[t] = tables[t].rows.map((r) => r.id);
  return ids;
}

/** Snapshot of a running sim. Copies everything, so the sim can keep running afterwards. */
export function makeEnvelope(sim, options) {
  return encodeSnapshot(saveSnapshot(sim, options));
}

// The two live references (inbox and state) must be copied immediately by
// structuredClone or encodeSnapshot. Do not keep this across a workday.
export function saveSnapshot(sim, { gameVersion = '0.0.0', nation = null } = {}) {
  const { world } = sim;
  if (world.shapeVersion !== STATE_SHAPE_VERSION) {
    throw new SaveError(`world shape ${world.shapeVersion} does not match STATE_SHAPE_VERSION ${STATE_SHAPE_VERSION}`, 'bad-shape');
  }
  const rng = sim.rng.getState();
  return {
    format: SAVE_FORMAT,
    saveVersion: SAVE_VERSION,
    gameVersion: String(gameVersion),
    tablesHash: sim.tablesHash ?? null,
    seed: rng.seed,
    rng,
    week: world.week,
    date: world.dayOfWeek ? { ...dateOf(world.week, world.startYear), dayOfWeek: world.dayOfWeek }
      : dateOf(world.week, world.startYear),
    nation,
    ids: idsOf(sim.tables),
    needSlots: needSlots(sim.tables),
    ...(sim.openingCount == null ? {} : { openingCount: sim.openingCount }),
    inbox: sim.inbox,
    state: world,
  };
}

export function encodeSnapshot(snapshot) {
  return {
    ...snapshot,
    inbox: encodeValue(snapshot.inbox, 'inbox'),
    state: encodeValue(snapshot.state, 'state'),
  };
}

export function serialiseSave(envelope) {
  return JSON.stringify(envelope);
}

/** Parse and check the outer shape. Recognises v1 saves and refuses them with the agreed message. */
export function parseSave(text) {
  let obj;
  try { obj = typeof text === 'string' ? JSON.parse(text) : text; } catch (e) {
    throw new SaveError(`This file is not a readable save (${e.message}).`, 'not-json');
  }
  checkHeader(obj);
  return obj;
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isU32x4 = (a) => Array.isArray(a) && a.length === 4 && a.every((x) => Number.isInteger(x) && x >= 0 && x <= 0xffffffff);

const bad = (what) => { throw new SaveError(`This save is damaged: ${what}.`, 'damaged'); };

/** Format and version only: what must hold before migrations run (older versions may lack later fields). */
export function checkHeader(env, maxVersion = SAVE_VERSION) {
  if (!isObj(env)) throw new SaveError('This file is not a Ledger of Nations save.', 'not-a-save');
  if (env.format !== SAVE_FORMAT) {
    if ('fv' in env || ('N' in env && 'S' in env)) {
      throw new SaveError('This save was made with version 1; start a new game.', 'v1');
    }
    throw new SaveError('This file is not a Ledger of Nations save.', 'not-a-save');
  }
  if (!Number.isInteger(env.saveVersion) || env.saveVersion < 0) bad('save version missing');
  if (env.saveVersion > maxVersion) {
    throw new SaveError(`This save was made with a newer version of the game (save version ${env.saveVersion}, this game reads up to ${maxVersion}).`, 'too-new');
  }
}

/** Full check of a current-version envelope (encoded or decoded state). */
export function checkEnvelope(env, maxVersion = SAVE_VERSION) {
  checkHeader(env, maxVersion);
  if (env.saveVersion !== maxVersion) bad(`save version ${env.saveVersion} was not migrated to ${maxVersion}`);
  if (typeof env.gameVersion !== 'string') bad('game version missing');
  if (env.tablesHash !== null && typeof env.tablesHash !== 'string') bad('tables hash missing');
  if (typeof env.seed !== 'string') bad('seed missing');
  if (!isObj(env.rng) || env.rng.seed !== env.seed || !isObj(env.rng.streams)) bad('random streams missing');
  for (const [name, words] of Object.entries(env.rng.streams)) if (!isU32x4(words)) bad(`random stream "${name}"`);
  if (!Number.isInteger(env.week) || env.week < 0) bad('week missing');
  if (!isObj(env.ids)) bad('id lists missing');
  for (const t of ID_TABLES) {
    if (!Array.isArray(env.ids[t]) || !env.ids[t].every((x) => typeof x === 'string')) bad(`id list "${t}"`);
  }
  if (!Array.isArray(env.inbox)) bad('command queue missing');
  if (!isObj(env.state)) bad('world state missing');
  if (env.state.week !== env.week) bad('week does not match the world state');
  const day = env.state.dayOfWeek;
  if (env.openingCount !== undefined && (!day || !Number.isSafeInteger(env.openingCount)
    || env.openingCount < 0 || env.openingCount > env.inbox.length)) bad('invalid opening command count');
  if (env.state.institutionDays !== undefined && env.state.institutionDays !== day) bad('institution clock mismatch');
  if (day !== undefined && (!Number.isInteger(day) || day < 0 || day > 6)) bad('invalid day of week');
  const d = env.state.dims;
  if (!isObj(d) || d.nGoods !== env.ids.goods.length || d.nStates !== env.ids.states.length || d.nNations !== env.ids.nations.length) {
    bad('world sizes do not match the id lists');
  }
}

/**
 * openEnvelope(envelope, { tables, tablesHash, migrations, target }) -> { sim, notes }
 * notes are alert-strip items: { kind: 'save-migrated' | 'tables-changed' | 'ids-removed' | 'ids-added' | 'save-filled', ... }
 * ('save-filled': sections or fields the save did not have, filled with a new game's values; paths lists them).
 * migrations/target are for tests; the game uses the defaults.
 */
export function openEnvelope(envelope, { tables, tablesHash = null, migrations = MIGRATIONS, target = SAVE_VERSION } = {}) {
  if (!tables) throw new Error('openEnvelope: tables are required');
  const raw = typeof envelope === 'string' ? parseSave(envelope) : envelope;
  checkHeader(raw, target);
  // Decode into a fresh copy: the caller's envelope is never changed.
  let env;
  try { env = decodeValue(raw, 'save'); } catch (e) { bad(`unreadable data (${e.message})`); }

  const { env: cur, notes } = migrate(env, tables, { migrations, target });
  checkEnvelope(cur, target);
  removeLegacyDisease(cur);

  let world = cur.state;
  if (tablesHash && cur.tablesHash && tablesHash !== cur.tablesHash) {
    notes.push({ kind: 'tables-changed', from: cur.tablesHash, to: tablesHash });
  }
  // 18 Dec 2026: Farm Laborers merged into Laborers, Farmers and Bureaucrats added. Every per-profession array of an older save
  // has the old column count, and the ids of professions are not kept in a save: refuse it clearly (checkShape would say "damaged").
  const nProfNow = Math.max(1, tables.professions?.rows?.length ?? 0), nStatesSaved = world?.dims?.nStates;
  if (nStatesSaved > 0 && world.households?.cash && world.households.cash.length !== nStatesSaved * nProfNow) {
    throw new SaveError('This save was made with an older list of professions (Farm Laborers are now Laborers; Farmers, Bureaucrats, Clergymen and Officers are new); start a new game.', 'professions-changed');
  }
  const nowIds = idsOf(tables);
  // The 15-need release only appends goods and building types. Existing indices,
  // contracts, routes and owners remain valid. Preserve the generic remapper for reordering.
  const expanding = cur.ids.goods.length===56 && nowIds.goods.length===64 &&
    cur.ids.goods.every((g,i)=>nowIds.goods[i]===g) && ['states','nations'].every(t=>sameList(cur.ids[t],nowIds[t]));
  if (!expanding && ID_TABLES.some((t) => !sameList(cur.ids[t], nowIds[t]))) {
    world = remapWorld(world, cur.ids, tables, notes);
  }

  // Sections and fields added after this save was made: a new game's values on these tables (REVIEW-W2 item 6).
  // The new game uses its own random streams (from the save's seed); the loaded sim keeps the saved streams.
  if (!isObj(world)) bad('world state missing');
  const fresh = createSim({ tables, tablesHash, seed: cur.seed, startYear: world.startYear, ...newGameFlags(world) }).world;
  if (expanding) {
    expandPackageGoods(world,fresh);
    notes.push({kind:'ids-added', table:'goods',ids:nowIds.goods.slice(cur.ids.goods.length)});
  }
  const preP10 = isObj(world.labour) && !world.labour.p10;           // P10 s.12: per-building staff and wealth levels
  // Recover the saved debt episode before generic defaults can mark every nation as recovered.
  const nat = world.nations;
  if (nat?.lastDefault && nat.debt && nat.serviceYear && nat.revenueYear) {
    ensureServiceBreach(nat);
    delete nat.lastDefault;
  }
  // Pre-history saves hold 7 radical and 4 loyalist causes per state.
  // Keep their last report, actual allegiance and pre-move living standards.
  const P = world.politics;
  if (P?.rad && !P.moodHistory && world.dims) {
    const {nStates:ns,nNations:nn} = world.dims;
    for (const [key,width,keys] of [['gainR',7,SRC_R],['gainL',4,SRC_L]]) {
      const old=P[key];
      if (old?.length !== width*ns) continue;
      P[key]=new Float64Array(keys.length*ns);
      for (let s=0;s<ns;s++) P[key].set(old.slice(s*width,(s+1)*width),s*keys.length);
    }
    ensureTurmoil(P,ns,nProfNow);
    for (let g=0;g<P.headsPrev.length;g++) P.monthHeads[Math.floor(g/nProfNow)] += P.headsPrev[g];
    P.taxPressure=Uint8Array.from({length:nn},(_,n)=>pressure(world,n));
  }
  const legacyGovernment=P?.ruling && !P.rulers;
  if (legacyGovernment) initHead(P,tables);
  // The existing save owns its households. Rebuild the state-level membership
  // from those households after upgrades, never from the new game's holdings.
  const rebuildMembership=P?.ruling && fresh.politics?.memberShares && !P.memberShares;
  if (rebuildMembership) P.memberShares=new Float64Array(nStatesSaved*nProfNow*NG);
  // Older saves never tracked this weekly loss. It has no historical balance to reconstruct.
  if (world.flows && world.dims) world.flows.treasuryDepositLoss ??= new Float64Array(world.dims.nNations);
  const filled = fillMissing(world, fresh);
  if (filled.length) notes.push({ kind: 'save-filled', count: filled.length, paths: filled });
  if (filled.includes('fiscal.landPerWorker')) {
    // Carry the old five positions (5–25%) to £0.40–£1 per worker. Preserve zero.
    for (let n = 0; n < world.dims.nNations; n++) {
      const i = n * N_TAX + TAX.LAND, rate = world.fiscal.rate[i];
      if (rate > 0) world.fiscal.rate[i] = Math.round((0.25 + 3 * rate) * 1e6) / 1e6;
      // Historical rent and head-tax yields no longer forecast the new bases.
      if (world.ai?.taxBaseOk) for (const t of [TAX.HEAD, TAX.LAND, TAX.PROFIT]) world.ai.taxBaseOk[n * N_TAX + t] = 0;
    }
  }
  if (filled.includes('nations.tariffImp')) migrateTariffExceptions(world, tables);   // protect -> import +2, subsidise -> export -1
  world.nations.tariffLevel?.forEach((step, n) => applyTradeLaw(world, n, step));
  if (filled.includes('trade.soldAvg')) world.trade.soldAvg.fill(-1);   // no sales record: each starts at its normal inflow
  const slots = needSlots(tables);
  if (world.households?.mix && fresh.households?.mix && (world.households.mix.length !== fresh.households.mix.length ||
      (cur.needSlots && !sameList(cur.needSlots,slots)))) {
    const prev = cur.needSlots ?? oldNeedSlots;
    const prior = world.households.mix, next = fresh.households.mix.slice();
    if (prior.length === world.dims.nStates*prev.length && next.length===world.dims.nStates*slots.length) {
      for (let i=0;i<slots.length;i++) {
        const j=prev.indexOf(slots[i]);
        if (j<0) continue;
        for (let s=0;s<world.dims.nStates;s++) next[s*slots.length+i]=prior[s*prev.length+j];
      }
    }
    world.households.mix = next;
    delete world.households.needSpend;
    notes.push({kind:'save-needs-changed'});
  }
  mergeTradePurse(world);
  upgradeLevels(world);                                              // V3WAY s.5: whole levels on saves made before them
  if (preP10) upgradeP10(world, tables);
  else upgradeWl99(world);                                           // P10 saves with wl 0..40 -> 0..99, same λ

  const merged = upgradeShares(world, tables);                       // Raymond, 18 Dec 2026: one building per type per state, owned in shares
  if (merged) notes.push({ kind: 'save-merged-buildings', count: merged });
  const centres = ensureCentres(world, tables);                      // one trade centre per state, the owners' (markets-trade.md)
  if (centres) notes.push({ kind: 'save-trade-centres', count: centres });
  repaceSites(world, tables);                                                // sites under way take the current build pace (buildings-construction.md)

  checkShape(world, tables);
  if (rebuildMembership) {
    const ctx={world,tables,scratch:{localSupport:P.memberShares}}, pin=gather(ctx);
    P.supporters.fill(0);
    for (let n=0;n<pin.nN;n++) {
      computeLean(ctx,pin,n);
      let heads=0;
      for (let s=0;s<pin.nS;s++) if (world.states.nation[s]===n)
        for (let p=0;p<pin.nP;p++) {
          const i=s*pin.nP+p, count=pin.heads[i];
          heads+=count;
          for (let g=0;g<NG;g++) P.supporters[n*NG+g]+=count*P.memberShares[i*NG+g];
        }
      if (heads) for (let g=0;g<NG;g++) P.supporters[n*NG+g]/=heads;
    }
  }
  if (P?.cabinet && P.legitimacy && P.rulers) for (let n=0;n<P.cabinet.length;n++)
    refreshGovernment(world,tables,n,!!legacyGovernment);

  const rng = restoreRng(cur.rng);
  const sim = { tables, tablesHash: tablesHash ?? cur.tablesHash, world, rng, inbox: cur.inbox.slice() };
  if (cur.openingCount != null) sim.openingCount = cur.openingCount;
  return { sim, notes: notes.map((n) => ({ week: world.week, ...n })) };
}

// Strip retired state before remapping. Column 2 stays reserved so migration columns never move.
function removeLegacyDisease(save) {
  const { pop, nations, flows, alerts } = save.state;
  if (isObj(pop)) {
    for (const key of ['pressure', 'trafficAcc', 'portAcc', 'cholera', 'immune', 'cholSrc', 'cholDead', 'pressHigh', 'regionChol']) delete pop[key];
    delete pop.switch?.epidemics;
    delete pop.pin?.traffic;
    delete pop.pin?.pressure;
  }
  delete nations?.quarantine;
  for (const [values, stride] of [[pop?.month, NCOL_MONTH], [pop?.year, NCOL_FLOW], [pop?.lastYear, NCOL_FLOW], [flows?.pop, NCOL_FLOW]]) {
    if (ArrayBuffer.isView(values)) for (let i = 2; i < values.length; i += stride) values[i] = 0;
  }
  if (Array.isArray(alerts)) save.state.alerts = alerts.filter(a => a?.kind !== 'cholera' && a?.kind !== 'disease-pressure');
  const opening = save.openingCount;
  save.inbox = save.inbox.filter((cmd, i) => {
    if (cmd?.kind !== 'quarantine') return true;
    if (opening != null && i < opening) save.openingCount--;
    return false;
  });
}

// Every typed array a new game has must be there, of the same kind and length (a short or missing
// array would otherwise load and be read as NaN or crash later in the run).
function checkShape(world, tables) {
  const fresh = createWorld(tables, { startYear: world.startYear });
  for (const [section, value] of Object.entries(fresh)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    for (const [k, arr] of Object.entries(value)) {
      if (!ArrayBuffer.isView(arr)) continue;
      const got = world[section]?.[k];
      if (!ArrayBuffer.isView(got) || got.constructor !== arr.constructor || got.length !== arr.length) {
        bad(`${section}.${k} is missing or has the wrong size`);
      }
    }
  }
}

const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// ---- Tables changed under a save: move every per-state / per-nation / per-state x good value to the new row order.
// Rows that no longer exist are dropped (with a note); new rows take the value a new game would give them.
// SECTION_AXES lists each world section whose typed arrays follow a table axis. Owners adding a section
// with typed arrays add it here. Arrays in FROM_TABLES hold table indices and are rebuilt from the tables.
export const SECTION_AXES = {
  states: ['states'],
  nations: ['nations'],
  markets: ['states', 'goods'],
  stocks: ['states', 'goods'],
  flows: ['states', 'goods'],
  mods: ['states', 'goods'],
  events: ['nations'],           // card store (wave 0: cardsYear per nation; P6-paths adds its own arrays)
  households: ['states'],        // per state, or per state x profession (cash, budget: state-major blocks; wave 0)
  // wave 1 (seam-1): leading axis, then a free block ('*' implied) unless KEY_AXES says otherwise
  labour: ['states'],
  pop: ['states'],
  diplo: ['nations'],
  politics: ['nations'],
  lawFx: ['nations'],
  progress: ['nations'],
  verdict: ['*', 'nations'],     // year-major history: year x nation (x goods)
  ai: ['nations'],
  harvest: ['states'],           // P8 events (core/events/harvest.js): per state; mult per state x good
};
// Typed arrays whose axis differs from their section's (wave 0: flows.treasuryOut is per nation; [] = per profession or
// other non-table axis: kept as saved).
// null = restart from a new game's values when the tables change.
export const KEY_AXES = {
  'flows.treasuryDepositLoss': ['nations'], 'flows.treasuryOut': ['nations'], 'flows.ownersOut': ['nations'], 'flows.subsist': ['nations'], 'flows.pop': ['states'], 'households.share': [], 'households.incMult': [],
  'households.avail': ['states', 'goods'],
  'events.hold': [], 'events.last': [], 'events.stage': [], 'events.endHold': [], // per event card
  'invest.unfunded': ['nations'], 'invest.unfundedCost': ['nations'], 'invest.poolIn': ['nations'],   // DEPEASANTING s.8: the unfunded queue per nation
  'labour.wp': [], 'labour.unemp': ['nations'], 'labour.emancWeek': ['nations'], 'labour.lrPrev': ['nations'],
  'pop.ties': ['states', 'states'], 'pop.arrived': ['nations'], 'pop.immNoted': ['nations'],
  'diplo.rel': ['nations', 'nations'], 'diplo.relTarget': ['nations', 'nations'], 'diplo.agree': ['nations', 'nations'],
  'diplo.pact': ['nations', 'nations'], 'diplo.ally': ['nations', 'nations'], 'diplo.leverage': ['nations', 'nations'], 'diplo.blocCooldown': ['nations'],
  'diplo.lendPrev': ['nations', 'nations'], 'diplo.strained': ['nations', 'nations'],
  'diplo.embassy': ['nations', 'nations'], 'diplo.embassyStall': ['nations', 'nations'], 'diplo.embassyFrom': ['nations', 'nations'], 'diplo.goodwill': ['nations', 'nations'],
  'politics.weightS': ['states'], 'politics.unrest': ['states'], 'politics.loyal': ['states'], 'politics.rad': ['states'], 'politics.loy': ['states'],
  'politics.solPrev': ['states'], 'politics.headsPrev': ['states'], 'politics.fired': ['states'], 'politics.gainR': ['states'],
  'politics.gainL': ['states'], 'politics.evAcc': ['states'], 'politics.turmoilTax': ['states'], 'politics.buildMult': ['states'],
  'politics.eventsByHead': ['states'], 'politics.movementAcc': ['states'], 'politics.revAcc': ['states'],
  'politics.monthHeads': ['states'], 'politics.previousMood': ['states'], 'politics.moodHistory': ['states'],
  'politics.expected': ['states'], 'politics.pullMult': ['states'],
  'politics.stateTaxMult': ['states'], 'politics.grainRing': ['states'], 'politics.lit0': ['states'],
  'politics.city0': ['states'], 'politics.outMult': ['states'], 'politics.offerMult': ['states'], 'politics.rwHist': ['states'],
  'progress.lastOwner': ['states'],
  'verdict.rec': [], 'verdict.gp': ['*', 'nations', 'goods'], 'verdict.made': ['*', 'nations', 'goods'],
  'verdict.pmed': ['*', 'goods'], 'verdict.svcSold': null, 'verdict.goal': ['nations'],
  'ai.qIn': [], 'ai.cache': null,
  'harvest.mult': ['states', 'goods'],
  'states.reserve': ['states', 'goods'], 'states.reserve0': ['states', 'goods'], 'states.reserveNote': ['states', 'goods'],
  'nations.par0': null,
  'nations.tariffImp': ['nations', 'goods'], 'nations.tariffExp': ['nations', 'goods'], 'nations.tariffImpWk': ['nations', 'goods'],
  'nations.tariffExpWk': ['nations', 'goods'], 'nations.dutyImp': ['nations', 'goods'], 'nations.dutyExp': ['nations', 'goods'],
};
// Sections without saved ids for their axis (Phase 1: services, per state x service): when the tables change
// they restart from a new game's values (prices at base). TODO(saves): add services ids to envelope.ids.
export const RESET_ON_REMAP = new Set(['services']);
export const FROM_TABLES = new Set(['states.nation']);
// Lists of records that hold table indices (firms, buildings, banks) need their own remapper from Phase 1:
// REMAP_LISTS[section] = (records, maps, tables) => records. Empty lists need none.
export const REMAP_LISTS = { buildings: remapBuildings }; // buildings: core/production.js (package B)
// Phase 2 sections remapped after the rest (they need the remapped stocks): trade (cash per nation, held per
// nation x state x good; routes are re-found at the next search, goods waiting or in transit land as trader held
// stock at their state), legs (restart from a new game; closed legs re-synced from the overrides), continent
// (overseas region x good arrays follow the goods axis).
export const LATE_SECTIONS = new Set(['trade', 'legs', 'continent']);

function indexMap(oldIds, newIds) {
  const pos = new Map(newIds.map((id, i) => [id, i]));
  return oldIds.map((id) => pos.get(id) ?? -1);
}

const oldNeedSlots = ["staple_food/grain", "staple_food/fish", "staple_food/meat", "staple_food/groceries", "clothing/fabric", "clothing/clothes", "heat_and_light/timber", "heat_and_light/coal", "heat_and_light/oil", "heat_and_light/electricity", "lodging/lodging", "household_goods/furniture", "household_goods/glass", "household_goods/paper", "stimulants/sugar", "stimulants/tea", "stimulants/coffee", "stimulants/tobacco", "intoxicants/liquor", "intoxicants/tobacco", "intoxicants/wine", "luxury_drinks/tea", "luxury_drinks/coffee", "luxury_drinks/wine", "luxury_food/meat", "luxury_food/groceries", "luxury_food/sugar", "fine_goods/silk", "fine_goods/porcelain", "fine_goods/luxury_furniture", "fine_goods/wine", "fine_goods/gold", "fine_goods/silver", "modern_goods/telephones", "modern_goods/autos"];

// Grow only axes whose old and new dimensions match the two table layouts.
// The 52-week overseas ring and 36-month investment ring have time innermost.
function expandPackageGoods(world,fresh) {
  const nS = world.dims.nStates, before=world.dims.nGoods, after=fresh.dims.nGoods;
  function expand(old,initial,path) {
    for (const [k,a] of Object.entries(old)) {
      const b=initial?.[k], key=path+'.'+k;
      if (!ArrayBuffer.isView(a)) {
        if (a && b && typeof a==='object' && !Array.isArray(a)) expand(a,b,key);
        continue;
      }
      if (key==='.households.mix') continue;
      if (!b && path==='.markets' && a.length===nS*before) {
        const dest=new a.constructor(nS*after);
        for(let s=0;s<nS;s++) dest.set(a.subarray(s*before,(s+1)*before),s*after);
        old[k]=dest;
        continue;
      }
      if (!ArrayBuffer.isView(b) || a.length===b.length) continue;
      const ring = path==='.continent.overseas' && ['shipped','bought'].includes(k) ? 52 : 1;
      let src=before*ring, dst=after*ring, tail=0;
      if (path==='.invest' && ['profitCell','profitRing','capLast'].includes(k)) {
        src=a.length/nS; dst=b.length/nS;
      } else if (path==='.invest' && ['buyAcc','buyLast','makeAcc','makeLast'].includes(k)) {
        tail=a.length/nS-before; src+=tail; dst+=tail;
      }
      if (a.length%src || a.length/src!==b.length/dst) continue;
      const out=b.slice();
      for(let i=0,j=0;i<a.length;i+=src,j+=dst) {
        out.set(a.subarray(i,i+src-tail),j);
        if (tail) out.set(a.subarray(i+src-tail,i+src),j+dst-tail);
      }
      old[k]=out;
    }
  }
  expand(world,fresh,'');
  world.dims=fresh.dims;
}

function remapWorld(old, oldIds, tables, notes) {
  const nowIds = idsOf(tables);
  const maps = {};
  for (const t of ID_TABLES) {
    maps[t] = indexMap(oldIds[t], nowIds[t]);
    const removed = oldIds[t].filter((_, i) => maps[t][i] < 0);
    const kept = new Set(oldIds[t]);
    const added = nowIds[t].filter((id) => !kept.has(id));
    if (removed.length) notes.push({ kind: 'ids-removed', table: t, ids: removed });
    if (added.length) notes.push({ kind: 'ids-added', table: t, ids: added });
  }
  // Phase 3 finance (banks, credit, sites, invest: per nation x op / month rings, records with table indices) has no
  // remapper yet: refuse cleanly rather than half-load. TODO(saves): remap finance sections when the tables change.
  if (old.fin) throw new SaveError('The tables changed and the finance sections (banks, credit, sites) cannot be moved to the new tables yet.', 'cannot-remap');
  const fresh = createWorld(tables, { startYear: old.startYear });
  const out = { ...old, dims: fresh.dims };
  const oldGoods = old.dims.nGoods, newGoods = fresh.dims.nGoods;

  for (const [section, value] of Object.entries(old)) {
    if (!value || typeof value !== 'object' || section === 'dims' || LATE_SECTIONS.has(section)) continue;
    if (Array.isArray(value)) {
      if (value.length && REMAP_LISTS[section]) out[section] = REMAP_LISTS[section](value, maps, tables);
      else if (value.length && section !== 'alerts') {
        throw new SaveError(`The tables changed and "${section}" cannot be moved to the new tables yet.`, 'cannot-remap');
      }
      continue;
    }
    if (RESET_ON_REMAP.has(section)) { out[section] = fresh[section]; continue; }
    const axes = SECTION_AXES[section];
    const typedKeys = Object.keys(value).filter((k) => ArrayBuffer.isView(value[k]));
    if (!typedKeys.length) continue;
    if (!axes) throw new SaveError(`The tables changed and "${section}" has no known axes.`, 'cannot-remap');
    const next = { ...value };
    for (const k of typedKeys) {
      const path = `${section}.${k}`;
      const base = fresh[section]?.[k];
      if (FROM_TABLES.has(path) && base) { next[k] = base; continue; }
      const src = value[k];
      const ax = KEY_AXES[path] ?? axes;
      if (ax === null) { next[k] = base ?? src; continue; }                 // restarts from a new game's values
      if (!ax.length) { next[k] = src; continue; }
      const dst = remapArray(src, base, ax.length === 1 ? [ax[0], '*'] : ax, maps, fresh.dims, path);
      next[k] = dst;
    }
    out[section] = next;
  }
  // A reset services section starts every base at 1: re-price the null-base services (priced from wages).
  if (RESET_ON_REMAP.has('services') && out.services) initBases(out, tables);
  remapPhase2(old, out, fresh, maps, tables);
  return out;
}

/**
 * remapArray(src, base, axes, maps, newDims, path) -> dst (a copy of base, or zeros): src copied cell by cell. axes lists the array's axes, outer
 * first: table names (states, nations, goods; may repeat) and at most one '*' (a free block whose size is inferred
 * from the length; a changed block size keeps the new-game values). Removed ids are dropped.
 */
function remapArray(src, base, axes, maps, newDims, path) {
  const free = axes.indexOf('*');
  const oldN = axes.map((t) => (t === '*' ? 1 : maps[t].length)), newN = axes.map((t) => (t === '*' ? 1 : newDims[dimKey(t)]));
  const oProd = oldN.reduce((a, b) => a * b, 1), nProd = newN.reduce((a, b) => a * b, 1);
  // no new-game section (created by a stage init, not createWorld): the free block keeps its saved size, cells start at 0
  const dst = base ? base.slice() : new src.constructor(free >= 0 ? (src.length / Math.max(1, oProd)) * nProd : nProd);
  if (src.length === 0) return dst;
  if (free >= 0) {
    const fo = src.length / oProd, fn = dst.length / Math.max(1, nProd);
    if (!Number.isInteger(fo) || fo < 1) throw new SaveError(`The save is damaged: ${path} has the wrong length.`, 'damaged');
    if (fo !== fn) return dst;
    oldN[free] = fo; newN[free] = fn;
  } else if (src.length !== oProd) throw new SaveError(`The save is damaged: ${path} has the wrong length.`, 'damaged');
  const D = axes.length, idx = new Array(D).fill(0);
  for (let o = 0; o < src.length; o++) {
    let to = 0, ok = true;
    for (let d = 0; d < D; d++) {
      const i = axes[d] === '*' ? idx[d] : maps[axes[d]][idx[d]];
      if (i < 0) { ok = false; break; }
      to = to * newN[d] + i;
    }
    if (ok) dst[to] = src[o];
    for (let d = D - 1; d >= 0; d--) { if (++idx[d] < oldN[d]) break; idx[d] = 0; }
  }
  return dst;
}

/** Phase 2 sections (LATE_SECTIONS) after the stocks moved to the new axes. */
function remapPhase2(old, out, fresh, maps, tables) {
  const nG = fresh.dims.nGoods, nS = fresh.dims.nStates, oG = old.dims.nGoods, oS = old.dims.nStates;
  const mg = maps.goods, ms = maps.states, mn = maps.nations;
  if (old.trade) {
    const t = old.trade, f = fresh.trade, nt = { ...f, exceptions: [], overrides: [] };
    for (const k of ['cash', 'noCash']) {   // cash: an old save's trade purse, moved into the owners' cash after the remap
      if (!t[k]) continue;
      nt[k] = f[k] ? f[k].slice() : new t[k].constructor(fresh.dims.nNations);
      for (let n = 0; n < mn.length; n++) if (mn[n] >= 0) nt[k][mn[n]] = t[k][n];
    }
    nt.held = new Float64Array(fresh.dims.nNations * nS * nG);
    const addHeld = (n, s, g, q) => { if (n >= 0 && s >= 0 && g >= 0 && q > 0) nt.held[(n * nS + s) * nG + g] += q; };
    for (let n = 0; n < mn.length; n++) for (let s = 0; s < oS; s++) for (let g = 0; g < oG; g++) {
      addHeld(mn[n], ms[s], mg[g], t.held[(n * oS + s) * oG + g]);
    }
    for (const r of t.routes ?? []) if (r.waiting > 0 && r.src >= 0) addHeld(mn[r.nation], ms[r.src], mg[r.good], r.waiting);
    for (const lot of t.lots ?? []) {
      if (!(lot.dst >= 0) || !(lot.qty > 0)) continue;
      const n = mn[lot.nation], s = ms[lot.dst], g = mg[lot.good];
      if (s < 0 || g < 0) continue;
      const i = s * nG + g;
      out.stocks.inTransit[i] -= lot.qty;
      if (n >= 0) { out.stocks.qty[i] += lot.qty; addHeld(n, s, g, lot.qty); }
    }
    const goodOk = (id) => id == null || tables.goods.index.has(id);
    const natOk = (id) => id == null || tables.nations.index.has(id);
    nt.exceptions = (t.exceptions ?? []).filter((e) => goodOk(e.good) && natOk(e.nation));
    nt.overrides = (t.overrides ?? []).filter((o) => goodOk(o.good) && natOk(o.nation) && natOk(o.target)
      && (o.state == null || tables.states.index.has(o.state)) && (o.leg == null || tables.legs?.index?.has(o.leg)));
    out.trade = nt;
  }
  if (old.legs) {
    out.legs = fresh.legs;
    // P10 rail lines: track owned on legs and the traffic average survive when the leg list keeps its length
    for (const k of ['railOwn', 'want']) {
      if (old.legs[k] && out.legs[k] && old.legs[k].length === out.legs[k].length) out.legs[k] = Float64Array.from(old.legs[k]);
    }
    if (old.legs.railOwn) out.legs.railVer = (out.legs.railVer ?? 0) + 1;
    const closed = out.legs.closed;
    for (const o of out.trade?.overrides ?? []) {
      const l = o.kind === 'close_leg' ? tables.legs?.index?.get(o.leg) : undefined;
      if (l !== undefined) closed[l] = 1;
    }
  }
  if (old.continent) {
    const c = { ...old.continent }, o = c.overseas;
    if (o) {
      const nR = o.purse.length, R = 52, no = { ...o };
      for (const [k, a] of Object.entries(o)) {
        if (!ArrayBuffer.isView(a)) continue;
        const per = a.length === nR * oG ? 1 : a.length === nR * oG * R ? R : 0;
        if (!per) continue;
        const b = new a.constructor(nR * nG * per);
        for (let r = 0; r < nR; r++) for (let g = 0; g < oG; g++) {
          if (mg[g] < 0) continue;
          for (let w = 0; w < per; w++) b[((r * nG) + mg[g]) * per + w] = a[((r * oG) + g) * per + w];
        }
        no[k] = b;
      }
      c.overseas = no;
    }
    out.continent = c;
  }
}

const dimKey = (t) => ({ states: 'nStates', nations: 'nNations', goods: 'nGoods' })[t];

/**
 * mergeTradePurse(world): a save made before the merge (Raymond 18 Dec 2026, markets-trade.md: merchants pay from the
 * owners' cash) still has trade.cash; each nation's purse moves into its owners' cash (moved, not created) and the
 * purse's fields go.
 */
export function mergeTradePurse(world) {
  const tr = world.trade;
  if (!tr) return;
  if (tr.cash) for (let n = 0; n < tr.cash.length && n < world.nations.ownersCash.length; n++) world.nations.ownersCash[n] += tr.cash[n];
  delete tr.cash; delete tr.startCash; delete tr.boughtWeek;
}
