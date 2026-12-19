import { securityEffects } from '../politics/security.js';
// Harvests and weather (P8 events package, INDEX Q7; design: lon/design/drafts/v2/world.md s.5-6; events H01-H03,
// H07-H09 of data/tables/events.json). P8-start, wave 2.
//
// Each April every state draws its harvest quality for the year (April to March):
//   q_s = clamp(1 + continent + zone + state, 0.5, 1.3), sd 6% / 8% / 5% (zone and state sd x the zone's variance)
// in a weather regime (Normal, Wet run, Dry run) that changes once a year. Blights (one crop, every state, -35% for
// 1-3 years) and disasters (flood -40%, drought -30%, frost -20% for the year, odds per risk point) multiply in.
// The yearly multiplier of each (state, farm good) is written into world.mods.output by ratio (mods.output x new / old),
// so scenario shocks and the set_output_mod command compose with it until the next April. Fishing moves a quarter as
// much. April: an outlook (good / fair / poor) per state, right 70% of the time; August: the true number, harvest
// failure cards, and the continent harvest's hit to bank confidence (finance on).
//
// No money or goods move here: output changes through production (the goods ledger sees what is made); cards only
// issue existing commands. Random draws: stream 'harvest' only, in a fixed order (continent, zones, states, blight,
// disasters, outlooks; then August confidence).
//
// World state (saved; created by createWorld on maps whose every states row has a known `climate`, else on = 0):
//   world.harvest = { on, regime (0 normal, 1 wet, 2 dry), runYears, year (last April drawn, -1 none), cont,
//     zone: Int8Array(nS), q: F64 nS, outlook: Int8Array nS (-1 poor, 0 fair, 1 good), disaster: Int8Array nS
//     (0 none, 1 flood, 2 drought, 3 frost), dMult: F64 nS, blightGood (goods index, -1 none), blightUntil (year,
//     exclusive), contQ (continent harvest, pop-weighted), mult: F64 nS x nG (multiplier in force) }

import { registerEvent, openCard, addTimer } from './cards.js';
import { compileRecipes } from '../production.js';
import { HOLDER } from '../money.js';
import * as people from '../people.js';
import { addProject } from '../fiscal/statebuild.js';
import { bookSpend } from '../fiscal/budget.js';
import { LINE } from '../fiscal/consts.js';
import { seedLoans } from '../politics/events.js';
import { eventsOff } from '../stages/politics.js';

/** Starting values (world.md s.5-6). PROV = provisional, tune in build. */
export const HARVEST = Object.freeze({
  SD_CONT: 0.06, SD_ZONE: 0.08, SD_STATE: 0.05,
  MIN: 0.5, MAX: 1.3,
  RUN_SHIFT: -0.10,          // continent shock mean in a wet or dry run
  RUN_ZONE: -0.05,           // PROV: "wet zones hit harder" / "dry zones hit harder": extra zone shock
  STAY: [0.84, 0.60, 0.60],  // chance to stay in the regime next year (Normal: 1 - 8% wet - 8% dry; text says 80%)
  TO_RUN: 0.08,              // from Normal, chance a year of a wet run, and of a dry run
  BLIGHT: 0.04, BLIGHT_MULT: 0.65, BLIGHT_YEARS: 3, // about 1 in 25 a year; -35% for 1-3 years
  FLOOD: 0.02, DROUGHT: 0.025, FROST: 0.02, DRY_RUN_DROUGHT: 3, // odds per risk point per year
  DMULT: [1, 0.6, 0.7, 0.8], // none, flood -40%, drought -30%, frost -20%
  FISH: 0.25,                // PROV: fishing moves a quarter as much as farms ("a little")
  OUTLOOK_RIGHT: 0.7, GOOD_AT: 1.03, POOR_AT: 0.95, // PROV class edges
  APRIL: 3, AUGUST: 7,       // month indices (0 = January)
  FAIL: 0.80,                // H02 harvest failure under this
  CONF_BELOW: 0.88, CONF_HIT: 5, CONF_HIT_SPREAD: 5, CONF_FLOOR: 20, // continent harvest -> confidence -5..-10, floor 20
});

/** Climate zones (world.md s.6): name, variance scale (low 0.75, medium 1, high 1.25, very high 1.5 PROV), wet / dry. */
export const ZONES = Object.freeze([
  { id: 'Cold north', v: 1.25, wet: true, dry: false },
  { id: 'Temperate', v: 0.75, wet: true, dry: false },
  { id: 'Continental steppe', v: 1.5, wet: false, dry: true },
  { id: 'Warm dry', v: 1.25, wet: false, dry: true },
  { id: 'Subtropical humid', v: 1, wet: true, dry: false },
  { id: 'Highland', v: 1, wet: false, dry: false },
]);
const ZONE_INDEX = new Map(ZONES.map((z, i) => [z.id, i]));
export const REGIME = Object.freeze({ NORMAL: 0, WET: 1, DRY: 2 });
const REGIME_IDS = ['normal', 'wet', 'dry'];
const DISASTER_IDS = ['none', 'flood', 'drought', 'frost'];
const KIND = { FARM: 1, FISH: 2 };

const kindCache = new WeakMap();
/** goodKinds(tables) -> Uint8Array(nGoods): 1 farm good (output of an arable / pasture recipe), 2 fish (fishery), 0. */
export function goodKinds(tables) {
  let k = kindCache.get(tables);
  if (k) return k;
  k = new Uint8Array(tables.goods.rows.length);
  for (const r of compileRecipes(tables).list) {
    for (const o of r.outputs) {
      if (o.item.kind !== 'good') continue;
      if (r.yieldApplies) k[o.item.idx] = KIND.FARM;
      else if (r.type === 'fishery' && !k[o.item.idx]) k[o.item.idx] = KIND.FISH;
    }
  }
  kindCache.set(tables, k);
  return k;
}

/** initHarvest(world, tables): world.harvest; on only when every states row names a known climate zone. */
export function initHarvest(world, tables) {
  const nS = world.dims.nStates, nG = world.dims.nGoods;
  const zone = new Int8Array(nS);
  let on = nS > 0 ? 1 : 0;
  tables.states.rows.forEach((r, s) => {
    const z = ZONE_INDEX.get(r.climate);
    if (z === undefined) on = 0; else zone[s] = z;
  });
  world.harvest = {
    on, regime: REGIME.NORMAL, runYears: 0, year: -1, cont: 0, contQ: 1,
    zone, q: new Float64Array(nS).fill(1), outlook: new Int8Array(nS), disaster: new Int8Array(nS),
    dMult: new Float64Array(nS).fill(1), blightGood: -1, blightUntil: 0,
    mult: new Float64Array(nS * nG).fill(1),
  };
}

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** cellMult(H, kind, s, g) -> the year's multiplier of (s, g): farms q x disaster x blight; fish 1 + FISH x (q - 1). */
export function cellMult(H, kind, s, g) {
  if (kind === KIND.FARM) return H.q[s] * H.dMult[s] * (g === H.blightGood ? HARVEST.BLIGHT_MULT : 1);
  if (kind === KIND.FISH) return 1 + HARVEST.FISH * (H.q[s] - 1);
  return 1;
}

/** outlookOf(q) -> 1 good, 0 fair, -1 poor (the true class). */
export const outlookOf = (q) => (q >= HARVEST.GOOD_AT ? 1 : q <= HARVEST.POOR_AT ? -1 : 0);

const nationId = (tables, n) => tables.nations.rows[n].id;
/** card(ctx, event, n, unit, kind): open a card for nation n; none for the unplayable pseudo-nation (P8 s.4.1), and
 *  none in any nation while the debug switch has events off (debug_political_events; the weather itself still runs:
 *  only the card and its choices go). */
function card(ctx, event, n, unit, kind = 'event') {
  if (ctx.tables.nations.rows[n]?.playable === false) return;
  if (ctx.world.politics && eventsOff(ctx.world.politics)) return;
  openCard(ctx, { event, nation: n, unit, kind });
}
const stateId = (tables, s) => tables.states.rows[s].id;

/**
 * drawYear(ctx): the April draw (fixed order). Regime step (not before the first draw), continent shock, zone shocks
 * (dense zone order), state shocks (dense state order) -> q; blight end / start; disasters per state; outlooks;
 * mods.output by ratio. Reasons kind 'harvest' (regime, blight, disaster, outlook poor); cards H01, H03, H07-H09.
 */
export function drawYear(ctx) {
  const { world, tables } = ctx, H = world.harvest, r = ctx.rng.stream('harvest');
  const nS = world.dims.nStates, nG = world.dims.nGoods, year = ctx.date.year;
  // 1. regime
  if (H.year >= 0) {
    const old = H.regime;
    if (!r.chance(HARVEST.STAY[old])) {
      if (old !== REGIME.NORMAL) H.regime = REGIME.NORMAL;
      else H.regime = r.next() < 0.5 ? REGIME.WET : REGIME.DRY;   // the two runs are equally likely (8% each)
    }
    H.runYears = H.regime === old ? H.runYears + 1 : 1;
    if (H.regime !== old) ctx.reason({ kind: 'harvest', actor: { type: 'continent', id: 'aurelith' }, act: 'regime', target: { type: 'regime', id: REGIME_IDS[H.regime] }, amount: H.regime });
  } else H.runYears = 1;
  H.year = year;
  // 2. shocks
  const run = H.regime !== REGIME.NORMAL;
  H.cont = (run ? HARVEST.RUN_SHIFT : 0) + HARVEST.SD_CONT * r.normal();
  const zs = new Float64Array(ZONES.length);
  for (let z = 0; z < ZONES.length; z++) {
    const Z = ZONES[z], hit = (H.regime === REGIME.WET && Z.wet) || (H.regime === REGIME.DRY && Z.dry);
    zs[z] = (hit ? HARVEST.RUN_ZONE : 0) + HARVEST.SD_ZONE * Z.v * r.normal();
  }
  for (let s = 0; s < nS; s++) {
    const z = H.zone[s];
    H.q[s] = clamp(1 + H.cont + zs[z] + HARVEST.SD_STATE * ZONES[z].v * r.normal(), HARVEST.MIN, HARVEST.MAX);
  }
  // 3. blight: one at a time; ends at its year; a new one picks a farm crop that some state makes
  const kinds = goodKinds(tables);
  if (H.blightGood >= 0 && year >= H.blightUntil) H.blightGood = -1;
  if (H.blightGood < 0 && r.chance(HARVEST.BLIGHT)) {
    const crops = [];
    for (let g = 0; g < nG; g++) if (kinds[g] === KIND.FARM) crops.push(g);
    if (crops.length) {
      H.blightGood = r.pick(crops);
      H.blightUntil = year + 1 + r.int(HARVEST.BLIGHT_YEARS);
      ctx.reason({ kind: 'harvest', actor: { type: 'continent', id: 'aurelith' }, act: 'blight', target: { type: 'good', id: tables.goods.rows[H.blightGood].id }, amount: H.blightUntil - year });
      const growers = new Uint8Array(world.dims.nNations);
      for (let s = 0; s < nS; s++) if (world.stocks.qty[s * nG + H.blightGood] > 0 || world.flows.made[s * nG + H.blightGood] > 0) growers[world.states.nation[s]] = 1;
      for (let n = 0; n < growers.length; n++) if (growers[n]) card(ctx, 'H03', n, H.blightGood, 'situation');
    }
  }
  // 4. disasters (one per state a year; the first drawn wins: flood, drought, frost)
  for (let s = 0; s < nS; s++) {
    const risk = tables.states.rows[s].risks ?? {};
    const pF = HARVEST.FLOOD * (risk.flood ?? 0) * (leveeOf(world, s) ? 0 : 1);
    const pD = HARVEST.DROUGHT * (risk.drought ?? 0) * (H.regime === REGIME.DRY ? HARVEST.DRY_RUN_DROUGHT : 1);
    const pR = HARVEST.FROST * (risk.frost ?? 0);
    const uF = r.next(), uD = r.next(), uR = r.next();     // three draws per state, always (the stream never shifts)
    const d = uF < pF ? 1 : uD < pD ? 2 : uR < pR ? 3 : 0;
    H.disaster[s] = d;
    let m = HARVEST.DMULT[d];
    if (d === 1 || d === 2) m += (1-m)*securityEffects(world,world.states.nation[s]).harvest;
    if (d === 2 && irrigationOf(world, s) > 0) m = 1 - (1 - m) / 2;  // irrigation halves a drought
    H.dMult[s] = m;
    if (d) {
      const n = world.states.nation[s];
      ctx.reason({ kind: 'harvest', actor: { type: 'state', id: stateId(tables, s) }, act: DISASTER_IDS[d], amount: m });
      if (d === 1) card(ctx, 'H08', n, s);
      else if (d === 2) card(ctx, 'H09', n, s);
    }
  }
  // 5. outlooks: right OUTLOOK_RIGHT of the time, else one of the other two classes
  const poorNation = new Int32Array(world.dims.nNations).fill(-1);
  for (let s = 0; s < nS; s++) {
    const t = outlookOf(H.q[s]);
    let o = t;
    if (!r.chance(HARVEST.OUTLOOK_RIGHT)) { const others = [-1, 0, 1].filter((x) => x !== t); o = others[r.int(2)]; }
    H.outlook[s] = o;
    if (o < 0) {
      ctx.reason({ kind: 'harvest', actor: { type: 'state', id: stateId(tables, s) }, act: 'outlook', target: { type: 'outlook', id: 'poor' }, amount: -1 });
      const n = world.states.nation[s];
      if (poorNation[n] < 0) poorNation[n] = s;
    }
  }
  for (let n = 0; n < poorNation.length; n++) if (poorNation[n] >= 0) card(ctx, 'H01', n, poorNation[n]);
  // 6. a run in its 2nd year: H07 to every nation (situation)
  if (H.regime !== REGIME.NORMAL && H.runYears === 2) for (let n = 0; n < world.dims.nNations; n++) card(ctx, 'H07', n, H.regime, 'situation');
  applyMult(world, tables);
}

/**
 * harvestRow(world, tables) -> the harvest year in force, for a settled start's startMeta.harvest (tools/warmup.js freeze), or
 * null before the first April. Years are kept relative to the calendar year of the freeze, so the start's own calendar reads
 * them the same way: the year's draw stays in force until the next April, as in the run.
 */
export function harvestRow(world, tables) {
  const H = world.harvest;
  if (!H?.on || !(H.year >= 0)) return null;
  const now = world.startYear + Math.floor(world.week / 52), ids = tables.states.rows.map((r) => r.id), sig = (x) => +x.toPrecision(6);
  const map = (a, dflt) => { const o = {}; a.forEach((v, s) => { if (v !== dflt) o[ids[s]] = sig(v); }); return o; };
  return { regime: H.regime, runYears: H.runYears, yearAgo: now - H.year, cont: sig(H.cont), contQ: sig(H.contQ),
    blight: H.blightGood >= 0 ? tables.goods.rows[H.blightGood].id : null, blightLeft: H.blightGood >= 0 ? H.blightUntil - now : 0,
    q: map(H.q, 1), outlook: map(H.outlook, 0), disaster: map(H.disaster, 0), dMult: map(H.dMult, 1) };
}

/** loadStartHarvest(world, tables): after initHarvest, a settled start's harvest year in force (startMeta.harvest) and its
 *  multipliers into mods.output; nothing without one. */
export function loadStartHarvest(world, tables) {
  const r = tables.startMeta?.rows?.[0]?.harvest, H = world.harvest;
  if (!r || !H?.on) return;
  const now = world.startYear, si = tables.states.index;
  const put = (a, m) => { for (const [id, v] of Object.entries(m ?? {})) { const s = si.get(id); if (s !== undefined) a[s] = v; } };
  Object.assign(H, { regime: r.regime, runYears: r.runYears, year: now - r.yearAgo, cont: r.cont, contQ: r.contQ,
    blightGood: r.blight ? tables.goods.index.get(r.blight) ?? -1 : -1, blightUntil: r.blight ? now + r.blightLeft : 0 });
  put(H.q, r.q); put(H.outlook, r.outlook); put(H.disaster, r.disaster); put(H.dMult, r.dMult);
  applyMult(world, tables);
}

/** applyMult(world, tables): mods.output x new / old for every farm and fish cell; harvest.mult = new. */
export function applyMult(world, tables) {
  const H = world.harvest, kinds = goodKinds(tables), nS = world.dims.nStates, nG = world.dims.nGoods;
  const out = world.mods.output;
  for (let s = 0; s < nS; s++) for (let g = 0; g < nG; g++) {
    if (!kinds[g]) continue;
    const i = s * nG + g, m = cellMult(H, kinds[g], s, g), old = H.mult[i];
    if (m === old) continue;
    out[i] = old > 0 ? out[i] / old * m : m;
    H.mult[i] = m;
  }
}

/** levee / irrigation works in place (P10: fiscal/statebuild.js named works, world.fiscal.levee / irrigation), else none. */
const leveeOf = (world, s) => world.fiscal?.levee?.[s] ?? 0;
const irrigationOf = (world, s) => world.fiscal?.irrigation?.[s] ?? 0;

/**
 * reveal(ctx): August. The true quality per state (reason 'quality' only where it moved the class from the outlook),
 * H02 under FAIL, continent harvest (households.pop-weighted mean of q); below CONF_BELOW with finance on, every
 * nation's bank confidence falls 5-10 points (one draw per nation), never below the floor 20 (a bank already under it
 * is left alone).
 */
export function reveal(ctx) {
  const { world, tables } = ctx, H = world.harvest, nS = world.dims.nStates;
  let w = 0, sum = 0;
  for (let s = 0; s < nS; s++) {
    const p = world.households.pop[s] > 0 ? world.households.pop[s] : 0;
    w += p; sum += p * H.q[s];
    if (outlookOf(H.q[s]) !== H.outlook[s]) ctx.reason({ kind: 'harvest', actor: { type: 'state', id: stateId(tables, s) }, act: 'quality', amount: H.q[s], because: [{ factor: 'outlook', value: H.outlook[s] }] });
    if (H.q[s] < HARVEST.FAIL) card(ctx, 'H02', world.states.nation[s], s);
  }
  H.contQ = w > 0 ? sum / w : 1;
  if (H.contQ < HARVEST.CONF_BELOW && world.fin && world.banks?.conf) {
    const r = ctx.rng.stream('harvest'), B = world.banks;
    for (let n = 0; n < world.dims.nNations; n++) {
      const hit = HARVEST.CONF_HIT + HARVEST.CONF_HIT_SPREAD * r.next();
      const c = B.conf[n], next = Math.max(c - hit, Math.min(c, HARVEST.CONF_FLOOR));
      if (next < c) {
        B.conf[n] = next;
        ctx.reason({ kind: 'harvest', actor: { type: 'nation', id: nationId(tables, n) }, act: 'confidence', amount: next - c, because: [{ factor: 'continent_harvest', value: H.contQ }] });
      }
    }
  }
}

/** harvestWeek(ctx): stage 1 (production), before plan. April week 0: drawYear; August week 0: reveal. */
export function harvestWeek(ctx) {
  const H = ctx.world.harvest;
  if (!H?.on || ctx.date.weekOfMonth !== 0) return;
  if (ctx.date.month === HARVEST.APRIL) drawYear(ctx);
  else if (ctx.date.month === HARVEST.AUGUST && H.year === ctx.date.year) reveal(ctx);
}

// ---- cards (events.json H01-H03, H07-H09). Choice A (nothing) is the default everywhere (AI nations take it).
// H02 B bans grain exports from the state for 26 weeks through the existing override command. Phase 10 (budget and
// works rules now exist, REVIEW-W2 item 8):
//   H02 C seed loans (as L06 C, one state): Cottagers get 2 weeks of income, repaid over 156 weeks; farm output x 1.05
//         there for 52 weeks (politics/events.js seedLoans). Offered with politics on.
//   H07 B granary programme: every state of n with grain demand gets a store order of (13 x weekly demand - store) / 13
//         a week for 13 weeks (set_store_order through the inbox; a timer ends it): three months of grain in store.
//   H08 B relief: TREASURY -> the state's households (basis heads) 0.5 x (1 - flood multiplier) x 13 x the weekly income
//         of its Cottagers, Laborers and Farmers (half the farm people's lost quarter; "living standard hit halved"; PROV);
//         booked on the RELIEF line.
//   H08 C levee at priority, H09 C irrigation level: named state works (fiscal/statebuild.js addProject: crews' wages
//         over 26 / 52 weeks; levee -> no flood draw there; irrigation -> droughts halved). Offered with the budget on.
// Not offered (they need market or method rules that no package owns yet): H01 B buy forward, H01 C release stocks,
// H03 B switch-crop subsidy, H07 C partner priority grain, H09 B cull herds.
const NOTHING = { choices: [{ id: 'A' }], apply() {} };
for (const e of ['H01', 'H03']) registerEvent(e, NOTHING);
const fiscalOn = (ctx) => !!ctx.world.fiscal;
registerEvent('H02', {
  choices: [{ id: 'A' }, { id: 'B' }, { id: 'C', needs: (ctx) => !!ctx.world.politics }],
  apply(ctx, card, choice) {
    const { tables } = ctx;
    if (choice === 'C') { seedLoans(ctx, card.nation, [card.unit], card.unit, 'H02'); return; }
    if (choice !== 'B') return;
    const g = tables.goods.index.get('grain');
    if (g === undefined) return;
    ctx.issue({ kind: 'override', nation: nationId(tables, card.nation), src: 'event',
      args: { kind: 'export_ban', good: 'grain', state: stateId(tables, card.unit), weeks: 26 } });
  },
});
export const GRANARY_WEEKS = 13, RELIEF_WEEKS = 13, RELIEF_SHARE = 0.5;
registerEvent('H07', {
  choices: [{ id: 'A' }, { id: 'B', needs: (ctx) => ctx.tables.goods.index.has('grain') && typeof ctx.issue === 'function' }],
  apply(ctx, card, choice) {
    if (choice !== 'B') return;
    const { world, tables } = ctx, g = tables.goods.index.get('grain'), nG = world.dims.nGoods, n = card.nation;
    if (g === undefined) return;
    for (let s = 0; s < world.dims.nStates; s++) {
      if (world.states.nation[s] !== n) continue;
      const i = s * nG + g, want = GRANARY_WEEKS * Math.max(0, world.markets.demand[i]) - (world.stocks.store?.[i] ?? 0);
      if (!(want > 0)) continue;
      const args = { state: stateId(tables, s), good: 'grain', qtyWeek: want / GRANARY_WEEKS };
      ctx.issue({ kind: 'set_store_order', nation: nationId(tables, n), src: 'event', args });
      addTimer(world, { week: world.week + GRANARY_WEEKS + 1, nation: n, kind: 'set_store_order', args: { ...args, qtyWeek: 0 } });
    }
  },
});
/** farmIncomeWeek(world, tables, s) -> Σ heads x income a week of the state's Cottagers, Laborers and Farmers. */
function farmIncomeWeek(world, tables, s) {
  let t = 0;
  for (const id of ['cottagers', 'hands', 'farmers']) {
    const p = tables.professions?.index?.get(id);
    if (p !== undefined) t += people.heads(world, s, p) * people.incomeWeek(world, s, p);
  }
  return t;
}
registerEvent('H08', {
  choices: [{ id: 'A' }, { id: 'B', needs: fiscalOn }, { id: 'C', needs: fiscalOn }],
  apply(ctx, card, choice) {
    const { world, tables } = ctx, s = card.unit, n = card.nation;
    if (choice === 'C') { addProject(ctx, n, s, 'levee'); return; }
    if (choice !== 'B' || !world.fiscal) return;
    const loss = 1 - (world.harvest?.dMult?.[s] ?? 1);
    const amt = RELIEF_SHARE * loss * RELIEF_WEEKS * farmIncomeWeek(world, tables, s);
    if (!(amt > 0)) return;
    const paid = people.hhPayIn(world, HOLDER.TREASURY, n, s, amt, 'heads');
    bookSpend(world, n, LINE.RELIEF, paid, s);
    ctx.reason({ kind: 'budget', actor: { type: 'nation', id: nationId(tables, n) }, act: 'flood_relief', where: { state: s }, amount: paid,
      because: [{ factor: 'loss', value: loss }, { factor: 'farm_income_week', value: amt / Math.max(1e-12, RELIEF_SHARE * loss * RELIEF_WEEKS) }] });
  },
});
registerEvent('H09', {
  choices: [{ id: 'A' }, { id: 'C', needs: fiscalOn }],
  apply(ctx, card, choice) {
    if (choice === 'C') addProject(ctx, card.nation, card.unit, 'irrigation');
  },
});
