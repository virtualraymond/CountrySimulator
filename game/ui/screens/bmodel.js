// Building data for the rework screens (UI rework steps 3-5, docs/ledger/UI-REWORK.md s.2-5). Pure: no DOM, Node-testable.
// Turns the worker snapshot (arrays bProfit, bRevenue, bInputs, bWages, bEmp, bNeed, bReserve, bOwn, ...) and the tables
// into the plain descriptors the kit rows take (ui/kit/buildrow.js), so the Buildings panel, the Registry, the Building page and the
// Construction table all read one model.
//
//   siteModel(store, tables, me, { state?, any? }) -> [site]   every building of the nation (or of one state; any: every nation's), buildingRow() descriptors plus:
//       i (index), sector, statusId, heads (staff), revenue, inputs, wages, buildCost, ratios (ratiosOf), ownerKind
//   typeModel(sites, tables) -> [type]                  typeRow() descriptors plus: sector, items (its sites), buildCost
//   totalsOf(sites, store, me) -> { levels, queued, staff, profit, unfunded }   the stat tiles of the Buildings panel
//   processOf(store, tables, i) -> { inputs, outputs, wages, profit, throughput }   per good, at last week's accounts: qty is
//       what was used and made (recipe x run x input factor, outputs at bMade); value is the money booked, so the lines add up
//   STATUS (id -> label), statusOf(...), sectorOfType(tables, type)
//   pmsOf(tables, type, mix, known, state) -> [pm]   Victoria 3's production-method plates: one per method group the type has
//       (technique; power, labour, secondary where the type has 2+ options), the active option, and `fresh` = the later options
//       of that group a known technology has opened that this building does not use yet (the plate's dot).
//   knownOf(store, me) -> (techId) => known by me | null (no research data)

import { ok } from '../kit/fmt.js';
import { techId, partsOf, groupsOf, groupName, stepsOf, idOf, needsRiver, hasRiver, replacePart, reachParts, ownGateText, gateText, methodRow } from '../../core/pm.js';
import { iconTier } from '../kit/icons.js';
import { ratiosOf, productivityOf } from '../kit/ratios.js';
import { SECTORS, sectorOf } from './building.js';
import { levelsAt } from '../kit/levels.js';
import { buildingCore } from '../kit/bcore.js';
import { typeName, goodName, stateName } from '../kit/pricetip.js';
import { knownOf } from '../kit/known.js';
import { rowOpen, principleText } from '../../core/research/gates.js';

export const STATUS = Object.freeze({
  running: 'running', 'short-inputs': 'short of inputs', 'short-staff': 'short of staff', losing: 'losing money', mothballed: 'mothballed',
  closed: 'closed', strike: 'on strike',
});
export const STATUS_IDS = Object.freeze(['running', 'short-inputs', 'short-staff', 'losing', 'mothballed']);
export const OWNER_KIND = Object.freeze(['private', 'state', 'foreign']);

export const sectorOfType = (tables, type) => sectorOf(tables, type);

/** Victoria 3's building groups, the Buildings panel and Registry tabs: Government (public buildings, railways, ports,
 *  construction), Rural (land and mines), Industrial (factories, town services, wagon yards). */
// Victoria 3's three building groups (common/building_groups/00_building_groups.txt, `category = urban | rural | development`),
// the Building group filter of its Buildings browser: farms, ranches, plantations and extraction are rural; manufacturing, services
// (urban centre) and financial districts urban; infrastructure, government, power and construction development.
export const BGROUPS = Object.freeze([
  { id: 'development', name: 'Development', icon: 'ui-ic-bg-development', tip: 'infrastructure, state and public buildings' },
  { id: 'rural', name: 'Rural', icon: 'ui-ic-bg-rural', tip: 'farms, plantations, ranches, timber, fishing and mines' },
  { id: 'urban', name: 'Urban', icon: 'ui-ic-bg-urban', tip: 'factories, city services and finance' },
]);
const URBAN_TYPES = new Set(['tenements', 'stock_exchange', 'wagonyard']);   // V3 bg_service, bg_financial_districts, manufacturing (urban)
const DEV_TYPES = new Set(['powerstation', 'construction']);         // V3 bg_power, bg_construction (category development)
/** groupOf(tables, type) -> Victoria 3's building group: 'development' | 'rural' | 'urban'. */
export function groupOf(tables, type) {
  if (URBAN_TYPES.has(type)) return 'urban';
  if (DEV_TYPES.has(type)) return 'development';
  const sec = sectorOf(tables, type);
  return sec === 'land' || sec === 'mines' ? 'rural' : sec === 'public' || sec === 'transport' ? 'development' : 'urban';
}
export { SECTORS };

const typeRow = (tables, type) => tables?.buildings?.rows?.find((r) => r.id === type) ?? null;
export { typeName };   // the one helper lives in kit/pricetip.js; bnew, bpage and the Registry import it from here
export const buildCostOf = (tables, type) => typeRow(tables, type)?.build?.cost ?? null;

/** methodRows(tables, type) -> the type's methods in order. */
export const methodRows = (tables, type) => (tables?.methods?.rows ?? []).filter((m) => m.building === type).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

/** methodIconId(m) -> the method's own icon when painted, else its first output good, else a gear. */
export function methodIconId(m) {
  if (iconTier(`pm-${m.id}`) === 'art') return `pm-${m.id}`;
  for (const x of [...(m?.outputs ?? []), ...(m?.inputs ?? [])]) if (iconTier(`g-${x.good}`) !== 'missing') return `g-${x.good}`;
  return 'gear-run';
}

/** currentMethod(tables, type, id) -> the technique row in use (the type's first when none is named): its name and icon. What it makes is core/pm.js methodRow. */
export const currentMethod = (tables, type, id) => { const ms = methodRows(tables, type), tid = techId(tables, id); return ms.find((m) => m.id === tid) ?? ms[0] ?? null; };   // id may be a mix of method groups (core/pm.js): its technique row is the card's face

// one plate per method group the type has (core/pm.js groupsOf), labelled by the group's own name (groupName)
const PM_FALLBACK = Object.freeze({ technique: 'gear-run', power: 'gear-run', labour: 'worker', secondary: 'crate' });
// step ids whose kind has a fitting icon of its own (by the id's last part): muscle and hand power a fist, horse teams a wagon,
// water power a river. Without this, Muscle and Secondary "None" both drew the plain gear and read as the same method.
const STEP_ICON = Object.freeze({ muscle: 'unrest', hand: 'unrest', horse: 'wagon', water: 'river' });

export { knownOf };   // kit/known.js is the one reader of 'does the nation know this tech'

/** stepIconId(row, group) -> a step's painted icon, else the good it adds or its equipment, else the group's icon. */
export function stepIconId(r, group) {
  if (group === 'luxury' && r.step > 0) {
    const painting = `bi-${r.building}_luxury`;
    if (iconTier(painting) === 'art') return painting;
  }
  if (iconTier(`pm-${r.id}`) === 'art') return `pm-${r.id}`;
  const kind = STEP_ICON[String(r.id).split('.').pop()]; if (kind) return kind;
  for (const x of [...(r.delta?.inputs ?? []), ...(r.equipment ?? [])]) if (x.good && iconTier(`g-${x.good}`) !== 'missing') return `g-${x.good}`;
  return PM_FALLBACK[group] ?? 'crate';
}


/** pmOptions(tables, type, group, known, state) -> every option of one method group for the dropdown:
 *  [{ id, name, icon, open, lockText }] (lockText: the technology it needs, or that the state has no river). */
export function pmOptions(tables, type, group, known = null, state = null) {
  const opts = group === 'technique' ? methodRows(tables, type) : stepsOf(tables, type, group);
  const p = partsOf(tables, methodRows(tables, type)[0]?.id) ?? {};
  return opts.map((r) => {
    const noRiver = state != null && tables?.states?.rows && needsRiver(tables, idOf(tables, { ...p, [group]: r.id })) && !hasRiver(tables, state);
    const open = rowOpen(r, known) && !noRiver;
    return { id: r.id, name: r.name, icon: group === 'technique' ? methodIconId(r) : stepIconId(r, group), open,
      lockText: open ? '' : noRiver ? 'needs a river here' : r.principle && !known?.principle?.(r.principle) ? principleText(r.principle) : `needs ${String(r.needsText ?? '').replace(/\b[A-Z]{1,2}-\d+[a-z]?\s*/g, '') || 'a technology'}` };
  });
}

/** pmTarget(tables, mix, id, group, known, state) -> what picking option `id` of `group` does to a building running `mix`:
 *  { mix, with, lockText } (mix: the legal mix to send, with the other groups' steps a gate needs; lockText '' = it may switch). */
export function pmTarget(tables, mix, id, group, known = null, state = null) {
  const p = replacePart(tables, mix, id);
  if (!p) return { mix: null, with: [], lockText: 'unknown method' };
  const river = (r) => !(r.river && state != null && tables?.states?.rows && !hasRiver(tables, state));
  const r = reachParts(tables, p, group, (row) => rowOpen(row, known) && river(row));
  const to = idOf(tables, r.parts), row = group === 'technique' ? methodRows(tables, p.type).find((x) => x.id === r.parts.technique) : stepsOf(tables, p.type, group).find((x) => x.id === r.parts[group]);
  const noRiver = state != null && tables?.states?.rows && needsRiver(tables, to) && !hasRiver(tables, state);
  const lockText = row?.principle && !known?.principle?.(row.principle) ? principleText(row.principle) : !rowOpen(row, known) ? `needs ${String(row?.needsText ?? '').replace(/\b[A-Z]{1,2}-\d+[a-z]?\s*/g, '') || 'a technology'}`
    : r.blocked ? (r.blocked.group === group ? ownGateText(tables, r.blocked) : gateText(tables, r.blocked)) : noRiver ? 'needs a river here' : '';
  return { mix: to, with: r.with, lockText };
}

/** pmEffect(tables, mix, id, group) -> what option `id` of `group` does, per level a week, as Victoria 3 lists on each method:
 *  { inputs: [{ good, qty }], outputs: [{ good, qty }], staff: [{ prof, qty }] } (staff in thousands). A technique lists its own
 *  goods and jobs (every other group at its base option); a step-group option (power, explosives, ...) lists what it adds or removes over
 *  the group's base option (None, Muscle). Amounts as core/production.js compiles them (table qty a month x 12/52 x staffMult). */
export function pmEffect(tables, mix, id, group) {
  const empty = { inputs: [], outputs: [], staff: [] };
  const p = replacePart(tables, mix, id);
  if (!p) return empty;
  const sm = tables?.startMeta?.rows?.[0]?.staffMult, k = typeof sm === 'number' && sm > 0 ? sm : 1, wk = 12 / 52;
  let on = p, base = null;
  if (group === 'technique') { on = { technique: p.technique }; for (const g of Object.keys(p)) if (g !== 'technique' && g !== 'type') { const b = stepsOf(tables, p.type, g)[0]; if (b) on[g] = b.id; } on.type = p.type; }
  else { const b = stepsOf(tables, p.type, group)[0]; if (!b || b.id === id) return empty; base = { ...p, [group]: b.id }; }
  const rowOf = (parts) => methodRow(tables, parts.type, idOf(tables, parts));
  const a = rowOf(on), z = base ? rowOf(base) : null;
  if (!a) return empty;
  const diff = (xs, ys, key, f) => {
    const m = new Map();
    for (const x of xs ?? []) m.set(x[key], (m.get(x[key]) ?? 0) + x.qty * f);
    for (const y of ys ?? []) m.set(y[key], (m.get(y[key]) ?? 0) - y.qty * f);
    return [...m].filter(([, q]) => Math.abs(q) > 0.0005).map(([g, q]) => ({ [key === 'good' ? 'good' : 'prof']: g, qty: q }));
  };
  const bureaucracy = group === 'technique' && p.type === 'government_offices' ? currentMethod(tables,p.type,p.technique)?.bureaucracy : 0;
  return { ...(bureaucracy ? { bureaucracy } : {}), inputs: diff(a.inputs, z?.inputs, 'good', wk * k), outputs: diff(a.outputs, z?.outputs, 'good', wk * k), staff: diff(a.staff, z?.staff, 'profession', k) };
}

/** pmsOf(tables, type, mix, known, state) -> [{ group, label, id, name, icon, none, fresh: [{ id, name, needsText }] }]. */
export function pmsOf(tables, type, mix, known = null, state = null) {
  const techs = methodRows(tables, type);
  if (!techs.length) return [];
  if (!tables.methods?.index) return [];   // bare test tables: the rows fall back to their one-method list
  const p = partsOf(tables, mix) ?? partsOf(tables, techs[0].id);
  if (!p) return [];
  const out = [];
  for (const [gi, g] of groupsOf(tables, type).entries()) {
    const opts = g === 'technique' ? techs : stepsOf(tables, type, g);
    if (!opts.length || (g !== 'technique' && opts.length < 2)) continue;
    const on = opts.find((r) => r.id === p[g]) ?? opts[0], rank = (r) => (g === 'technique' ? r.order ?? 0 : r.step ?? 0);
    // a dot only for what technology opened (not start options) and what could run here (a river step needs a river)
    const fresh = opts.filter((r) => r !== on && !r.start && rank(r) > rank(on) && rowOpen(r, known)
      && !(state != null && tables?.states?.rows && needsRiver(tables, idOf(tables, { ...p, [g]: r.id })) && !hasRiver(tables, state)))
      .map((r) => ({ id: r.id, name: r.name, needsText: r.needsText ?? '' }));
    // `none` (the crossed plate) only where step 0 means nothing added: Muscle is a power method, not an absent one
    out.push({ group: g, order: gi, label: groupName(tables, type, g), id: on.id, name: on.name, icon: g === 'technique' ? methodIconId(on) : stepIconId(on, g),
      none: g !== 'technique' && g !== 'power' && rank(on) === 0, fresh: known ? fresh : [] });
  }
  return out;
}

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
  // the whole mix (technique + power, labour, secondary steps), not the technique row alone: a farm on Horse teams eats grain
  const m = methodRow(tables, b.type, b.method);
  if (!m || !nG) return null;
  const cap = A.bCap?.[i] ?? 0, run = ok(A.bRun?.[i]) ? A.bRun[i] : 1, s = b.state;
  const price = (g) => { const gi = gids.indexOf(g); return gi >= 0 ? (A.price?.[s * nG + gi] ?? 0) : 0; };
  const nameOf = (g) => goodName(tables, g);
  // qty = the goods that went through the process this week: staffed run x input factor x the recipe (production.useInputs),
  // outputs scaled to the building's own made (yield, ramp, reserves, unrest); value = the money booked this week (sales off
  // the shelf, purchases into stock), split by the lines' worth at the state price, so the lines add up to the balance.
  // Never qty = money / price: that is sales and purchases, which the shelves decouple from output and use.
  const f = run * (ok(A.bInFactor?.[i]) ? A.bInFactor[i] : 1);
  const side = (xs, total, units = null) => {
    const raw = (xs ?? []).filter((x) => x.qty > 0).map((x) => ({ good: x.good, name: nameOf(x.good), qty: x.qty * cap * f, price: price(x.good) }));
    const units0 = raw.reduce((a, x) => a + x.qty, 0);
    const q = ok(units) && units0 > 0 ? units / units0 : 1;
    const worth = raw.reduce((a, x) => a + x.qty * q * x.price, 0);
    return raw.map((x) => {
      const qty = x.qty * q, w = qty * x.price;
      const value = !ok(total) ? w : worth > 0 ? total * w / worth : (raw.length ? total / raw.length : 0);
      return { ...x, qty, value };
    });
  };
  const rev = A.bRevenue?.[i], inp = A.bInputs?.[i], wages = A.bWages?.[i] ?? 0;
  const inputs = side(m.inputs, inp), outputs = side(m.outputs, rev, A.bMade?.[i]);
  const profit = (ok(rev) ? rev : 0) - (ok(inp) ? inp : 0) - wages;
  // the building's Balance is bProfit everywhere: it also carries the subsidy the treasury paid it and the licence fee it paid
  // (core/fiscal/levies.js), so `fees` = what bProfit holds beyond revenue - inputs - wages
  const balance = ok(A.bProfit?.[i]) ? A.bProfit[i] : profit, fees = Math.abs(balance - profit) < 0.005 ? 0 : balance - profit;
  return { method: m.id, inputs, outputs, wages, revenue: rev ?? 0, inputCost: inp ?? 0, profit, fees, balance, throughput: f, cap };   // staffed run x input factor, the value of the buse breakdown
}

const pendingSales = new WeakMap();
export function orderSale(ctx, site, on) {
  if (!site.sale || site.sale.blocked || site.sale.forced || site.sale.on === on) return;
  let orders = pendingSales.get(ctx.store);
  if (orders?.week !== ctx.store.week || !orders) {
    orders = { week: ctx.store.week, byId: new Map() };
    pendingSales.set(ctx.store, orders);
  }
  orders.byId.set(site.id, on);
  ctx.send({ kind: 'nudge', args: { kind: 'privatize', building: site.id, buildingName: site.typeName, on } });
}

function shownSale(store, b) {
  const orders = pendingSales.get(store);
  const on = orders?.week === store.week ? orders?.byId.get(b.id) : undefined;
  return on == null || !b.sale ? b.sale : { ...b.sale, on, pending: true };
}

/** siteModel(store, tables, me, { state, owner }) -> [site] (see the header). */
export function siteModel(store, tables, me, { state = null, any = false } = {}) {
  const A = store.snap?.arrays ?? {}, st = store.static ?? {}, list = store.lists?.buildings ?? [];
  const sids = st.ids?.states ?? [];
  const building = new Map();   // "type|state index" -> levels queued or under construction (the weekly snapshot's coming list)
  for (const s of comingOf(store, me)) building.set(`${s.type}|${s.state}`, (building.get(`${s.type}|${s.state}`) ?? 0) + (s.size || 0));
  const out = [], seen = new Set(), avg = productivityAverages(store), known = knownOf(store, me);
  list.forEach((b, i) => {
    if (b.plot || b.type === 'plots' || b.into != null) return;   // an absorbed record is no card (one building per type per state)
    if (!any && st.stateNation?.[b.state] !== me) return;
    if (state != null && b.state !== state) return;
    const c = buildingCore(A, b, i);   // the facts the registry model reads too (kit/bcore.js)
    const { levels, emp, staff, profit, own } = c;
    const heads = ok(emp) ? emp * 1000 : null;
    const rev = A.bRevenue?.[i], inp = A.bInputs?.[i];
    const m = currentMethod(tables, b.type, b.method);
    const key = `${b.type}|${b.state}`, pending = seen.has(key) ? 0 : (building.get(key) ?? 0);
    seen.add(key);
    const buildCost = ok(buildCostOf(tables, b.type)) ? buildCostOf(tables, b.type) * levels : null;
    const statusId = statusOf({ closed: c.closed, mothballed: c.mothballed, strike: c.strike, short: c.short, staff, profit });
    const avgs = { typeAvg: avg.byType.get(b.type)?.avg ?? null, allAvg: avg.all };
    const ratios = ratiosOf({ profitWeek: profit, revenueWeek: rev, inputsWeek: inp, staff: heads, ...avgs });
    out.push({
      buildable: st.stateNation?.[b.state] === me, i, id: b.id, sale: st.stateNation?.[b.state] === me ? shownSale(store, b) : undefined, nat: st.stateNation?.[b.state] === me ? b.nat : undefined, sub: b.sub ? 1 : 0, type: b.type, typeName: typeName(tables, b.type), sector: sectorOf(tables, b.type), group: groupOf(tables, b.type), stateId: sids[b.state], stateIdx: b.state,
      stateName: stateName(tables, sids[b.state]),
      owner: { private: own === 0 ? 1 : 0, state: own === 1 ? 1 : 0, foreign: own === 2 ? 1 : 0 }, ownerKind: OWNER_KIND[own] ?? 'private',
      levels, cap: c.limit, queued: pending, methods: m ? [{ id: m.id, name: m.name, icon: methodIconId(m) }] : [],
      pms: withSwitch(pmsOf(tables, b.type, b.method, known, b.state), b.to ? pmsOf(tables, b.type, b.to, null, b.state) : null, b.got),
      switching: b.to ? { to: b.to, got: b.got ?? 0 } : null,
      staff, cash: clamp01(c.reserve), profitWeek: profit, productivity: ratios.productivity, ratios, heads, revenue: rev, inputs: inp,
      wages: A.bWages?.[i], buildCost, avgs, status: STATUS[statusId], statusId, methodId: b.method ?? null, techniqueId: m?.id ?? null,
    });
  });
  return out;
}

/** withSwitch(pms, toPms, got) -> pms, each plate whose group a pending switch changes marked `to` ({ id, name, icon }) and
 *  `got` (share of the equipment bill delivered; worker/snapshot.js switchesOf). */
function withSwitch(pms, toPms, got) {
  if (!toPms) return pms;
  return pms.map((q) => { const t = toPms.find((x) => x.group === q.group); return t && t.id !== q.id ? { ...q, to: { id: t.id, name: t.name, icon: t.icon }, got: got ?? 0 } : q; });
}

/** typeModel(sites, tables) -> [type] (typeRow descriptors) sorted by levels. */
export function typeModel(sites, tables) {
  const by = new Map();
  for (const s of sites) {
    if (!by.has(s.type)) by.set(s.type, { id: s.type, name: s.typeName, sector: s.sector, group: s.group, items: [] });
    by.get(s.type).items.push(s);
  }
  const out = [];
  for (const t of by.values()) {
    const sum = (f) => t.items.reduce((a, x) => a + (ok(x[f]) ? x[f] : 0), 0);
    const prods = t.items.map((x) => x.productivity).filter(ok);
    const mc = new Map();
    for (const x of t.items) for (const m of x.methods) mc.set(m.id, { ...m, count: (mc.get(m.id)?.count ?? 0) + 1 });
    // Victoria 3's type row: each production method in use, with how many of the type's buildings run it; a dot when any
    // of them has a newly opened option in that group
    const pc = new Map();
    for (const x of t.items) for (const q of x.pms ?? []) {
      const k = `${q.group}|${q.id}`, c = pc.get(k) ?? { ...q, count: 0, fresh: [], to: null, switching: 0 };
      c.count++; for (const f of q.fresh) if (!c.fresh.some((y) => y.id === f.id)) c.fresh.push(f);
      if (q.to) { c.switching++; c.to ??= q.to; }   // buildings on this option with a switch away waiting for equipment
      pc.set(k, c);
    }
    const profit = sum('profitWeek'), heads = t.items.some((x) => ok(x.heads)) ? sum('heads') : null;
    const buildCost = t.items.every((x) => ok(x.buildCost)) ? sum('buildCost') : null;
    out.push({
      ...t, levels: sum('levels'), queued: sum('queued'), sites: t.items.length, methods: [...mc.values()], pms: [...pc.values()].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || b.count - a.count),
      prodLo: prods.length ? Math.min(...prods) : null, prodHi: prods.length ? Math.max(...prods) : null, profitWeek: profit,
      ratios: ratiosOf({ profitWeek: profit, revenueWeek: sum('revenue'), inputsWeek: sum('inputs'), staff: heads, ...(t.items[0]?.avgs ?? {}) }),
      buildCost, buildable: true,
    });
  }
  return out.sort((a, b) => b.levels - a.levels);
}

/** comingOf(store, me) -> [{ type, state, size }] levels queued or under construction: the weekly snapshot's list, else (an old
 *  snapshot) the month's live sites of the nation. */
export const comingOf = (store, me) => store.snap?.coming ?? (store.month?.sites ?? []).filter((s) => s.nation === me);

/** totalsOf(sites, store, me) -> the Buildings panel stat tiles. */
export function totalsOf(sites, store, me) {
  const ps = (store.month?.sites ?? []).filter((s) => s.nation === me);
  return {
    levels: sites.reduce((a, s) => a + (s.levels || 0), 0),
    queued: comingOf(store, me).reduce((a, s) => a + (s.size || 0), 0),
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
