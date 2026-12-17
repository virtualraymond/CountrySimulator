// Building data for the rework screens (UI rework steps 3-5, docs/ledger/UI-REWORK.md s.2-5). Pure: no DOM, Node-testable.
// Turns the worker snapshot (arrays bProfit, bRevenue, bInputs, bWages, bUpkeep, bEmp, bNeed, bReserve, bOwn, ...) and the tables
// into the plain descriptors the kit rows take (ui/kit/buildrow.js), so the Buildings panel, the Registry, the Building page and the
// Construction table all read one model.
//
//   siteModel(store, tables, me, { state?, any? }) -> [site]   every building of the nation (or of one state; any: every nation's), buildingRow() descriptors plus:
//       i (index), sector, statusId, heads (staff), revenue, inputs, wages, upkeep, buildCost, ratios (ratiosOf), ownerKind
//   typeModel(sites, tables) -> [type]                  typeRow() descriptors plus: sector, items (its sites), buildCost
//   totalsOf(sites, store, me) -> { levels, building, staff, profit, unfunded }   the stat tiles of the Buildings panel
//   processOf(store, tables, i) -> { inputs, outputs, wages, upkeep, profit, throughput }   per good, at last week's accounts: the
//       method's recipe gives the mix, the building's own accounts (revenue, inputs, wages, upkeep) give the totals, so the lines add up
//   STATUS (id -> label), statusOf(...), sectorOfType(tables, type)

import { ok } from '../kit/fmt.js';
import { techId } from '../../core/pm.js';
import { iconTier } from '../kit/icons.js';
import { ratiosOf, productivityOf } from '../kit/ratios.js';
import { SECTORS, sectorOf } from './building.js';

export const STATUS = Object.freeze({
  running: 'running', 'short-inputs': 'short of inputs', 'short-staff': 'short of staff', losing: 'losing money', mothballed: 'mothballed',
  closed: 'closed', strike: 'on strike',
});
export const STATUS_IDS = Object.freeze(['running', 'short-inputs', 'short-staff', 'losing', 'mothballed']);
export const OWNER_KIND = Object.freeze(['private', 'state', 'foreign']);

export const sectorOfType = (tables, type) => sectorOf(tables, type);
export { SECTORS };

const typeRow = (tables, type) => tables?.buildings?.rows?.find((r) => r.id === type) ?? null;
export const typeName = (tables, type) => typeRow(tables, type)?.name ?? (type === 'plots' ? 'Subsistence Farming' : type);
export const buildCostOf = (tables, type) => typeRow(tables, type)?.build?.cost ?? null;

/** methodRows(tables, type) -> the type's methods in order. */
export const methodRows = (tables, type) => (tables?.methods?.rows ?? []).filter((m) => m.building === type).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

/** methodIconId(m) -> the method's own icon when painted, else its first output good, else a gear. */
export function methodIconId(m) {
  if (iconTier(`pm-${m.id}`) === 'art') return `pm-${m.id}`;
  for (const x of [...(m?.outputs ?? []), ...(m?.inputs ?? [])]) if (iconTier(`g-${x.good}`) !== 'missing') return `g-${x.good}`;
  return 'gear-run';
}

/** currentMethod(tables, type, id) -> the method row in use (the type's first when none is named, as production.js recipeOf). */
export const currentMethod = (tables, type, id) => { const ms = methodRows(tables, type), tid = techId(tables, id); return ms.find((m) => m.id === tid) ?? ms[0] ?? null; };   // id may be a mix of method groups (core/pm.js): its technique row is the card's face

export function statusOf({ closed, mothballed, strike, short, staff, profit }) {
  if (closed) return 'closed';
  if (mothballed) return 'mothballed';
  if (strike) return 'strike';
  if (short) return 'short-inputs';
  if (ok(staff) && staff < 0.9) return 'short-staff';
  if (ok(profit) && profit < 0) return 'losing';
  return 'running';
}

const clamp01 = (v) => (ok(v) ? Math.max(0, Math.min(1, v)) : null);

/** processOf(store, tables, i) -> per good lines in £ a week (see the header). null for plots or a missing building. */
export function processOf(store, tables, i) {
  const A = store.snap?.arrays ?? {}, b = store.lists?.buildings?.[i];
  if (!b || b.plot || b.type === 'plots') return null;
  const nG = store.static?.ids?.goods?.length ?? 0, gids = store.static?.ids?.goods ?? [];
  const m = currentMethod(tables, b.type, b.method);
  if (!m || !nG) return null;
  const cap = A.bCap?.[i] ?? 0, run = ok(A.bRun?.[i]) ? A.bRun[i] : 1, s = b.state;
  const price = (g) => { const gi = gids.indexOf(g); return gi >= 0 ? (A.price?.[s * nG + gi] ?? 0) : 0; };
  const nameOf = (g) => tables?.goods?.rows?.find((r) => r.id === g)?.name ?? g;
  const side = (xs, total) => {
    const raw = (xs ?? []).filter((x) => x.qty > 0).map((x) => ({ good: x.good, name: nameOf(x.good), qty: x.qty * cap * run, price: price(x.good), value: x.qty * cap * run * price(x.good) }));
    const sum = raw.reduce((a, x) => a + x.value, 0);
    const k = sum > 0 && ok(total) ? total / sum : (raw.length && ok(total) && total === 0 ? 0 : 1);
    return raw.map((x) => ({ ...x, qty: x.qty * k, value: x.value * k }));
  };
  const rev = A.bRevenue?.[i], inp = A.bInputs?.[i], wages = A.bWages?.[i] ?? 0, upkeep = A.bUpkeep?.[i] ?? 0;
  const inputs = side(m.inputs, inp), outputs = side(m.outputs, rev);
  const profit = (ok(rev) ? rev : 0) - (ok(inp) ? inp : 0) - wages - upkeep;
  return { method: m.id, inputs, outputs, wages, upkeep, revenue: rev ?? 0, inputCost: inp ?? 0, profit, throughput: run, cap };
}

/** siteModel(store, tables, me, { state, owner }) -> [site] (see the header). */
export function siteModel(store, tables, me, { state = null, any = false } = {}) {
  const A = store.snap?.arrays ?? {}, st = store.static ?? {}, list = store.lists?.buildings ?? [];
  const sids = st.ids?.states ?? [];
  const sites = store.month?.sites ?? [];
  const building = new Map();   // "type|state index" -> levels under construction (private and state projects of the nation)
  for (const s of sites) if (s.nation === me) building.set(`${s.type}|${s.state}`, (building.get(`${s.type}|${s.state}`) ?? 0) + (s.size || 0));
  const out = [], seen = new Set(), avg = productivityAverages(store);
  list.forEach((b, i) => {
    if (b.plot || b.type === 'plots') return;
    if (!any && st.stateNation?.[b.state] !== me) return;
    if (state != null && b.state !== state) return;
    const levels = A.bLevels?.[i] || A.bBuilt?.[i] || 0;
    const emp = A.bEmp?.[i], need = A.bNeed?.[i];
    const heads = ok(emp) ? emp * 1000 : null;
    const staff = ok(emp) && ok(need) && need > 0 ? clamp01(emp / need) : null;
    const profit = A.bProfit?.[i], rev = A.bRevenue?.[i], inp = A.bInputs?.[i];
    const m = currentMethod(tables, b.type, b.method);
    const own = A.bOwn?.[i] ?? 0;
    const key = `${b.type}|${b.state}`, pending = seen.has(key) ? 0 : (building.get(key) ?? 0);
    seen.add(key);
    const buildCost = ok(buildCostOf(tables, b.type)) ? buildCostOf(tables, b.type) * levels : null;
    const statusId = statusOf({ closed: A.bClosed?.[i], mothballed: A.bMothballed?.[i], strike: A.bStrike?.[i], short: A.bShort?.[i], staff, profit });
    const avgs = { typeAvg: avg.byType.get(b.type)?.avg ?? null, allAvg: avg.all };
    const ratios = ratiosOf({ profitWeek: profit, revenueWeek: rev, inputsWeek: inp, staff: heads, ...avgs });
    out.push({
      buildable: st.stateNation?.[b.state] === me, i, id: b.id, type: b.type, typeName: typeName(tables, b.type), sector: sectorOf(tables, b.type), stateId: sids[b.state], stateIdx: b.state,
      stateName: tables?.states?.rows?.find((r) => r.id === sids[b.state])?.name ?? sids[b.state],
      owner: { private: own === 0 ? 1 : 0, state: own === 1 ? 1 : 0, foreign: own === 2 ? 1 : 0 }, ownerKind: OWNER_KIND[own] ?? 'private',
      levels, building: pending, methods: m ? [{ id: m.id, name: m.name, icon: methodIconId(m) }] : [],
      staff, cash: clamp01(A.bReserve?.[i]), profitWeek: profit, productivity: ratios.productivity, ratios, heads, revenue: rev, inputs: inp,
      wages: A.bWages?.[i], upkeep: A.bUpkeep?.[i], buildCost, avgs, status: STATUS[statusId], statusId, methodId: m?.id ?? null,
    });
  });
  return out;
}

/** typeModel(sites, tables) -> [type] (typeRow descriptors) sorted by levels. */
export function typeModel(sites, tables) {
  const by = new Map();
  for (const s of sites) {
    if (!by.has(s.type)) by.set(s.type, { id: s.type, name: s.typeName, sector: s.sector, items: [] });
    by.get(s.type).items.push(s);
  }
  const out = [];
  for (const t of by.values()) {
    const sum = (f) => t.items.reduce((a, x) => a + (ok(x[f]) ? x[f] : 0), 0);
    const prods = t.items.map((x) => x.productivity).filter(ok);
    const mc = new Map();
    for (const x of t.items) for (const m of x.methods) mc.set(m.id, { ...m, count: (mc.get(m.id)?.count ?? 0) + 1 });
    const profit = sum('profitWeek'), heads = t.items.some((x) => ok(x.heads)) ? sum('heads') : null;
    const buildCost = t.items.every((x) => ok(x.buildCost)) ? sum('buildCost') : null;
    out.push({
      ...t, levels: sum('levels'), building: sum('building'), sites: t.items.length, methods: [...mc.values()],
      prodLo: prods.length ? Math.min(...prods) : null, prodHi: prods.length ? Math.max(...prods) : null, profitWeek: profit,
      ratios: ratiosOf({ profitWeek: profit, revenueWeek: sum('revenue'), inputsWeek: sum('inputs'), staff: heads, ...(t.items[0]?.avgs ?? {}) }),
      buildCost, buildable: true,
    });
  }
  return out.sort((a, b) => b.levels - a.levels);
}

/** totalsOf(sites, store, me) -> the Buildings panel stat tiles. */
export function totalsOf(sites, store, me) {
  const ps = (store.month?.sites ?? []).filter((s) => s.nation === me);
  return {
    levels: sites.reduce((a, s) => a + (s.levels || 0), 0),
    building: ps.reduce((a, s) => a + (s.size || 0), 0),
    staff: sites.reduce((a, s) => a + (ok(s.heads) ? s.heads : 0), 0),
    profit: sites.reduce((a, s) => a + (ok(s.profitWeek) ? s.profitWeek : 0), 0),
    unfunded: ps.filter((s) => s.stall).length,
  };
}

/** v3Productivity(rev, inputs, heads) -> Victoria 3's Productivity: (revenue − inputs) ÷ employees × 52, in £ a year per 1,000 workers
 *  (the game's wage unit: bWage is £ a week per 1,000 workers). */
export const v3Productivity = productivityOf;

/** productivityAverages(store) -> { all, byType: Map(type -> avg), rankAll: Map(building id -> rank) }: worker-weighted Productivity of
 *  every building in the world (all nations; family plots left out), the averages V3's Profitability compares a building with. */
export function productivityAverages(store) {
  const A = store.snap?.arrays ?? {}, list = store.lists?.buildings ?? [], acc = new Map(), each = [];
  let va = 0, hd = 0;
  list.forEach((b, i) => {
    if (b.plot || b.type === 'plots') return;
    const rev = A.bRevenue?.[i], inp = A.bInputs?.[i], heads = ok(A.bEmp?.[i]) ? A.bEmp[i] * 1000 : null;
    if (!ok(rev) || !ok(inp) || !(heads > 0)) return;
    const v = (rev - inp) * 52 * 1000, t = acc.get(b.type) ?? { v: 0, h: 0, list: [] };
    t.v += v; t.h += heads; t.list.push({ id: b.id, p: v / heads }); acc.set(b.type, t);
    va += v; hd += heads; each.push({ id: b.id, p: v / heads });
  });
  const rank = (xs) => new Map(xs.sort((a, b) => b.p - a.p).map((x, k) => [x.id, k + 1]));
  return { all: hd > 0 ? va / hd : null, count: each.length, rankAll: rank(each),
    byType: new Map([...acc].map(([k, t]) => [k, { avg: t.h > 0 ? t.v / t.h : null, count: t.list.length, rank: rank(t.list) }])) };
}

/** rankOf(sites, site) -> { rank, of } of this site among the nation's sites of its type, by profit a week. */
export function rankOf(sites, site) {
  const same = sites.filter((s) => s.type === site.type).sort((a, b) => (b.profitWeek ?? -Infinity) - (a.profitWeek ?? -Infinity));
  return { rank: same.findIndex((s) => s.id === site.id) + 1, of: same.length };
}
