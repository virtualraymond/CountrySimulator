// Unlock gates (P6-research s.6; written by the lead in wave 0 from s.6 as it stands, plus R25; owned by P6-research
// afterwards). Tables stay read-only: every gate reads nations.tech (U8 nN x nT, banks.initFinance; P6-research keeps
// it) against the tables. Arguments: dense indices or ids.
//
// R25, test model and maps without a techs table: methods and laws are open, buildings open by their `fromYear`,
// taxes follow fiscal.testTech (P5-budget: head, land, duty open; profit, income closed until a scenario opens them),
// the central-bank tools stay closed (centralbank.hasTech, P3 unchanged).

import { partsOf, stepGroupsOf, stepRow, gateFailures, gateText, techniqueRow, needsRiver, hasRiver } from '../pm.js';
import { LG_IDS, NLG, PRINCIPLES } from '../politics/consts.js';
import { blocOfActive, levelOf } from '../politics/principles.js';

export const TAX_IDS = Object.freeze(['head', 'land', 'duty', 'profit', 'income']);
/** Tech each tax needs (P6-research s.6 / tech_tree S-AD1, T-28, T-36, T-42); drawback rides with duty. */
export const TAX_TECH = Object.freeze({ head: 'S-AD1', land: 'S-AD1', duty: 'T-28', drawback: 'T-28', profit: 'T-36', income: 'T-42' });
/** Test-model tax gates when world.fiscal.testTech is absent (P5-budget s.3: head, land, duty 1; profit, income 0). */
export const TEST_TAX_OPEN = Object.freeze([1, 1, 1, 0, 0]);
/** Share levels (joint-stock rules): 1 T-31, 2 T-33, 3 T-37, 4 T-45. */
export const SHARE_TECHS = Object.freeze(['T-31', 'T-33', 'T-37', 'T-45']);

const idx = (table, x) => (typeof x === 'number' ? x : table?.index?.get(x) ?? -1);
const yearOf = (world) => world.startYear + Math.floor(world.week / 52);

/** knows(world, tables, n, t) -> nation n knows tech t (id or index); false without a techs table. */
export function knows(world, tables, n, t) {
  const T = tables.techs;
  if (!T || !world.nations.tech) return false;
  const i = idx(T, t);
  if (i < 0 || i >= T.rows.length) return false;
  return world.nations.tech[n * T.rows.length + i] === 1;
}

/** rowOpen(row, known) -> a methods or methodsteps row is open: not openTech, its Trade League principle held (row.principle { group, level }: known.principle(pr);
 *  V3 unlocking_principles, is_hidden_when_unavailable), and (start, or every needs known). known: (techId) => bool, or null when there is no research data (then no
 *  tech is gated; a principle row stays shut). The one rule of methodOpen, stepOpen and the screens. */
export const rowOpen = (r, known) => !!r && !r.openTech && (!r.principle || !!known?.principle?.(r.principle))
  && (r.start || !known || (r.needs ?? []).every((t) => known(t)));

/** principleHeld(world, n, pr) -> nation n's active Trade League holds principle group pr.group at pr.level or higher (true for no pr). */
export const principleHeld = (world, n, pr) => !pr || levelOf(blocOfActive(world, n), pr.group) >= pr.level;
/** principleText(pr) -> "needs the Trade League principle Transport 3". */
export const principleText = (pr) => `needs the Trade League principle ${PRINCIPLES.GROUPS[pr.group]?.name ?? pr.group} ${pr.level}`;

/** knowsFn(world, tables, n) -> the known function of rowOpen for nation n (techs, and .principle from its bloc). */
function knowsFn(world, tables, n) {
  const k = tables.techs ? (t) => knows(world, tables, n, t) : null;
  if (k) k.principle = (pr) => principleHeld(world, n, pr);
  return k;
}

/** methodOpen(world, tables, n, m) -> !openTech && (start || every needs known). No techs or no methods table: open. */
export function methodOpen(world, tables, n, m) {
  if (!tables.methods) return true;
  const row = tables.methods.rows[idx(tables.methods, m)];
  if (!row) return false;
  if (!tables.techs) return principleHeld(world, n, row.principle);
  return rowOpen(row, knowsFn(world, tables, n));
}

/** stepOpen(world, tables, n, step) -> a methodsteps row is open: not openTech, and (start, or every needs known). */
export function stepOpen(world, tables, n, step) {
  if (!tables.techs) return principleHeld(world, n, step?.principle);
  return rowOpen(step, knowsFn(world, tables, n));
}

/** lawSteps(tables) -> Map law id -> { lg, step, name } (law steps are the rows of a group in `order`, from 0). */
const lawStepCache = new WeakMap();
function lawSteps(tables) {
  let m = lawStepCache.get(tables);
  if (m) return m;
  m = new Map();
  for (const r of tables.laws?.rows ?? []) m.set(r.id, { lg: LG_IDS.indexOf(r.group), step: r.order - 1, name: r.name });
  lawStepCache.set(tables, m);
  return m;
}

/**
 * lawForbidding(world, tables, n, row) -> the name of the law in force in nation n that forbids method step `row`
 * (row.forbiddenBy: law ids, Victoria 3's disallowing_laws), or null. No politics (test model): nothing is forbidden.
 */
export function lawForbidding(world, tables, n, row) {
  const P = world.politics;
  if (!row?.forbiddenBy?.length || !P || n < 0) return null;
  const L = lawSteps(tables);
  for (const id of row.forbiddenBy) {
    const x = L.get(id);
    if (x && x.lg >= 0 && P.law[n * NLG + x.lg] === x.step) return x.name;
  }
  return null;
}

/**
 * mixLock(world, tables, n, id) -> null when nation n may run the method mix `id` (a technique id, a mix id, or an old id
 * with an alias), else { code, text, group }: 'unknown', 'tech' (a technique or step not yet known: text names it) or 'gate'
 * (a group must reach a higher step first: "needs Steam engine here"; core/pm.js) or 'river' (a water wheel or turbine in a
 * state with no river; only when `state`, the building's dense state index, is given) or 'law' (a law in force forbids a
 * step: Victoria 3's disallowing_laws, e.g. Regulatory Bodies and Worker exploitation). One rule for every chooser: owners,
 * the set_method command, the AI and the building page's lock reason.
 */
export function mixLock(world, tables, n, id, state) {
  const p = partsOf(tables, id);
  if (!p) return { code: 'unknown', text: 'unknown method', group: null };
  const tr = techniqueRow(tables, p.technique);
  if (tr?.principle && !principleHeld(world, n, tr.principle)) return { code: 'principle', text: principleText(tr.principle), group: 'technique' };
  for (const g of stepGroupsOf(tables, p.type)) {
    const r = p[g] ? stepRow(tables, p[g]) : null;
    if (r?.principle && !principleHeld(world, n, r.principle)) return { code: 'principle', text: principleText(r.principle), group: g };
  }
  if (!methodOpen(world, tables, n, p.technique)) return { code: 'tech', text: `needs ${techniqueRow(tables, p.technique)?.needsText ?? 'a technology'}`, group: 'technique' };
  for (const g of stepGroupsOf(tables, p.type)) {
    const r = p[g] ? stepRow(tables, p[g]) : null;
    if (r && !stepOpen(world, tables, n, r)) return { code: 'tech', text: `needs ${r.needsText ?? 'a technology'}`, group: g };
  }
  for (const g of stepGroupsOf(tables, p.type)) {
    const law = p[g] ? lawForbidding(world, tables, n, stepRow(tables, p[g])) : null;
    if (law) return { code: 'law', text: `forbidden by ${law}`, group: g };
  }
  const bad = gateFailures(tables, p);
  if (bad.length) return { code: 'gate', text: gateText(tables, bad[0]), group: bad[0].group };
  if (state != null && needsRiver(tables, id) && !hasRiver(tables, state)) return { code: 'river', text: 'needs a river in the state', group: 'technique' };
  return null;
}

/** bestMethod(world, tables, n, type) -> methods index of the open method of building type `type` with the highest order, or -1. */
export function bestMethod(world, tables, n, type) {
  const M = tables.methods;
  if (!M) return -1;
  const tid = typeof type === 'number' ? tables.buildings.rows[type]?.id : type;
  let best = -1, order = -Infinity;
  M.rows.forEach((m, i) => {
    if (m.building !== tid || !methodOpen(world, tables, n, i)) return;
    if (m.order > order) { order = m.order; best = i; }
  });
  return best;
}

/**
 * buildingOpen(world, tables, n, type) -> (row.start || knows(unlockTechs[0])) && (no methods || some methodOpen).
 * unlockTechs[1..] of public buildings are public-method upgrades (D11). Test-model rows (no unlockTechs) and maps
 * without techs: open from `fromYear` (null = always).
 */
export function buildingOpen(world, tables, n, type) {
  const row = tables.buildings?.rows[idx(tables.buildings, type)];
  if (!row || row.retired) return false;                        // retired rows (hospital, sanitation works: core/progress/health.js) never open
  if (!tables.techs || !Array.isArray(row.unlockTechs)) return row.fromYear == null || yearOf(world) >= row.fromYear;
  if (!(row.start || (row.unlockTechs.length && knows(world, tables, n, row.unlockTechs[0])))) return false;
  const ms = tables.methods ? tables.methods.rows.map((m, i) => [m, i]).filter(([m]) => m.building === row.id) : [];
  return !ms.length || ms.some(([, i]) => methodOpen(world, tables, n, i));
}

/** lawOpen(world, tables, n, law) -> every tech in laws.needs known (non-tech conditions are P5-politics'). No techs: open. */
export function lawOpen(world, tables, n, law) {
  if (!tables.techs) return true;
  const row = tables.laws?.rows[idx(tables.laws, law)];
  if (!row) return false;
  return (row.needs ?? []).every((t) => !tables.techs.index.has(t) || knows(world, tables, n, t));
}

/** taxOpen(world, tables, n, tax) -> the tax may be levied (tax: TAX index 0..4 or id). No techs: fiscal.testTech (R25). */
export function taxOpen(world, tables, n, tax) {
  const id = typeof tax === 'number' ? TAX_IDS[tax] : tax;
  if (!tables.techs) {
    const k = TAX_IDS.indexOf(id === 'drawback' ? 'duty' : id);
    if (k < 0) return false;
    const tt = world.fiscal?.testTech;
    return tt ? tt[n * TAX_IDS.length + k] === 1 : TEST_TAX_OPEN[k] === 1;
  }
  const t = TAX_TECH[id];
  return t !== undefined && knows(world, tables, n, t);
}

/** shareLevel(world, tables, n) -> 0..4: the highest joint-stock step whose tech n knows (T-31, T-33, T-37, T-45). */
export function shareLevel(world, tables, n) {
  let lv = 0;
  SHARE_TECHS.forEach((t, i) => { if (knows(world, tables, n, t)) lv = i + 1; });
  return lv;
}
