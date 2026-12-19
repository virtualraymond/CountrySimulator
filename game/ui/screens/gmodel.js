// Good page data (UI rework steps 6-7, docs/ledger/UI-REWORK.md s.6-7). Pure: no DOM, Node-testable.
//
//   worldShare(store, me, gid) -> { rank, of, share, own, world }    your rank among nations by output of the good, and your share of the world's
//   goodSentence(name, row)    -> the plain sentence under the balance bar (surplus / shortage / balanced, with the numbers)
//   localRows(store, tables, me, gid) -> [row]   one row per state of yours: made, used, balance, local price, % from the market price, makers' levels
//   producerSites(store, tables, me, gid, role) -> [site]   siteModel() rows (building rows, with process) of your buildings that make ('output') or use ('input') it
//   usesRows(store, tables, me, gid) -> [{ role, method, building, qty, sites, locked, needs }]   methods that make or use it, locked ones with their techs
//   makerType(store, tables, me, gid) -> { type, name, sites, locked } | null   the building type that makes it: most of your buildings, else the first open one
//   sumSeries(values) -> [number|null]   week-by-week sum of several state series
//   goodMarketRow(store, tables, me, gid) -> the Market table's row for the good (marketModel), or null
//   worldOrders(store, gid) -> { supply, demand }   sell and buy orders summed over every state's market, all nations (V3 World Market box)
//   needsOf(tables, gid) -> [{ id, name, from, to }]   the pop needs whose basket holds the good, from the first to the last standard of living that buys it
//   typeRows(store, tables, me, gid, role) -> [{ type, name, levels, sites, locked, needs }]   building types whose method makes ('output') or uses it, with your levels
//   methodRows(store, tables, me, gid) -> { active: [row], idle: [row] }   production methods making it: the ones your buildings run (with counts), then the rest
//   dutyOf(store, me, gid) -> number | null   your consumption tax rate on the good (A.dutyRate), null when the snapshot has none

import { ok } from '../kit/fmt.js';
import { marketModel, ownStates, capitalOf } from './market.js';
import { siteModel, processOf, currentMethod, comingOf } from './bmodel.js';
import { knownFn } from './building.js';
import { composeRow } from '../../core/pm.js';

/** The recipe a building runs: its technique with the steps of the other groups (a secondary can make another good), else the technique row. */
const recipeRow = (tables, type, id) => (typeof id === 'string' && id.includes('+') ? composeRow(tables, id) : null) ?? currentMethod(tables, type, id);

const goodIdx = (store, gid) => (store?.static?.ids?.goods ?? []).indexOf(gid);

export function worldShare(store, me, gid) {
  const A = store?.snap?.arrays ?? {}, sn = store?.static?.stateNation ?? [], g = goodIdx(store, gid), nG = store?.static?.ids?.goods?.length ?? 0;
  const arr = A.made ?? A.supply;
  if (!arr || g < 0 || !nG) return { rank: null, of: 0, share: null, own: null, world: null };
  const by = new Map();
  for (let s = 0; s < sn.length; s++) by.set(sn[s], (by.get(sn[s]) ?? 0) + (arr[s * nG + g] || 0));
  const world = [...by.values()].reduce((a, v) => a + v, 0), own = by.get(me) ?? 0;
  const higher = [...by.values()].filter((v) => v > own).length;
  return { rank: higher + 1, of: [...by.values()].filter((v) => v > 0).length, share: world > 0 ? own / world : null, own, world };
}

export function goodSentence(name, row) {
  const n = (v) => (Math.abs(v) >= 10 ? Math.round(v).toLocaleString('en-GB') : (Math.round(v * 10) / 10).toString());
  if (!row || !ok(row.supply) || !ok(row.demand)) return `${name}: not yet.`;
  const d = row.supply - row.demand, big = Math.max(row.supply, row.demand, 1e-9);
  const vs = ok(row.price) && ok(row.base) && row.base > 0 ? (row.price / row.base - 1) : null;
  const pr = vs == null ? '' : Math.abs(vs) < 0.005 ? ' The price is at its base.' : ` The price is ${Math.round(Math.abs(vs) * 100)}% ${vs > 0 ? 'over' : 'under'} base.`;
  if (Math.abs(d) < 0.02 * big) return `${name} is balanced: makers sell what buyers take.${pr}`;
  return d > 0
    ? `${name} is in surplus. Makers sell ${n(d)} a week more than buyers take.${pr}`
    : `${name} is short. Buyers want ${n(-d)} a week more than makers sell.${pr}`;
}

export function goodMarketRow(store, tables, me, gid) {
  const m = marketModel(store, tables, me);
  return [...m.categories.flatMap((c) => c.rows), ...m.services].find((r) => r.gid === gid) ?? null;
}

export function localRows(store, tables, me, gid) {
  const A = store?.snap?.arrays ?? {}, ids = store?.static?.ids ?? {}, g = goodIdx(store, gid), nG = ids.goods?.length ?? 0;
  if (g < 0) return [];
  const cap = capitalOf(store, me), ref = A.price?.[cap * nG + g];
  const maker = new Map();   // state index -> levels of buildings whose method makes the good
  (store.lists?.buildings ?? []).forEach((b, i) => {
    if (b.plot || b.type === 'plots') return;
    const m = recipeRow(tables, b.type, b.mix ?? b.method);   // mix: the lists' method is the technique alone
    if (!m?.outputs?.some((x) => x.good === gid)) return;
    maker.set(b.state, (maker.get(b.state) ?? 0) + (A.bLevels?.[i] || A.bBuilt?.[i] || 0));
  });
  // queued: levels of a type that can make the good being built or waiting in the construction queue (V3's "33 + 2")
  const makes = new Set((tables?.methods?.rows ?? []).filter((m) => m.outputs?.some((x) => x.good === gid)).map((m) => m.building));
  const queued = new Map();
  for (const c of comingOf(store, me)) if (makes.has(c.type) && c.type !== 'plots') queued.set(c.state, (queued.get(c.state) ?? 0) + (c.size || 0));
  return ownStates(store, me).map((s) => {
    const k = s * nG + g, sid = ids.states?.[s], price = A.price?.[k];
    const made = A.made?.[k] ?? A.supply?.[k], used = A.used?.[k] ?? A.demand?.[k];
    // trade (markets-trade.md): what routes sent here and out of here this week, every route, home states' included
    const imp = A.shippedIn?.[k] ?? 0, exp = A.shippedOut?.[k] ?? 0;
    // balance = sell orders minus buy orders, as the Market goods row (whose figure is these rows added up): `used` is what
    // was bought, so made + imports - used - exports stays near zero however short the state is
    const offered = A.supply?.[k] ?? null, wanted = A.demand?.[k] ?? null;
    const none = !(((A.supply?.[k] ?? 0) + (A.demand?.[k] ?? 0)) > 0) && !(price > 0);
    return { s, sid, name: tables?.states?.rows?.find((r) => r.id === sid)?.name ?? sid, mine: true, made, used, imp, exp, offered, wanted,
      balance: ok(offered) && ok(wanted) ? offered - wanted : null, price: none ? null : price, base: A.goodsLocalBase?.[k] ?? store.static?.goodsBase?.[g] ?? null,
      off: ok(price) && ok(ref) && ref > 0 ? price / ref - 1 : null, levels: maker.get(s) ?? 0, queued: queued.get(s) ?? 0, explain: `price:${sid}:${gid}` };
  });
}

export function producerSites(store, tables, me, gid, role = 'output') {
  const key = role === 'output' ? 'outputs' : 'inputs';
  return siteModel(store, tables, me).filter((s) => {
    const m = recipeRow(tables, s.type, s.methodId);   // the mix, so a secondary's by-product (slag fertilizer) lists its works
    return m?.[key]?.some((x) => x.good === gid && x.qty > 0);
  }).map((s) => ({ ...s, process: processOf(store, tables, s.i) })).sort((a, b) => (b.levels - a.levels) || a.i - b.i);
}

export function usesRows(store, tables, me, gid) {
  const known = knownFn(store, me), sites = siteModel(store, tables, me);
  const out = [];
  for (const m of tables?.methods?.rows ?? []) {
    if (!m.building) continue;
    for (const role of ['output', 'input']) {
      const x = (m[role === 'output' ? 'outputs' : 'inputs'] ?? []).find((q) => q.good === gid && q.qty > 0);
      if (!x) continue;
      const bRow = tables?.buildings?.rows?.find((b) => b.id === m.building);
      const needs = [...new Set([...(m.needs ?? []), ...(bRow?.unlockTechs ?? [])])].filter((t) => known && !known(t));
      out.push({ role, method: m.id, methodName: m.name, building: m.building, buildingName: bRow?.name ?? m.building, qty: x.qty,
        sites: sites.filter((s) => s.type === m.building && s.methodId === m.id).length, locked: needs.length > 0, needs });
    }
  }
  // steps of the other groups that make or use the good (a secondary's by-product, a power step's coal): one row per step
  for (const st of tables?.methodsteps?.rows ?? []) {
    if (st.group === 'alias' || !st.delta || st.building === 'plots') continue;
    const bRow = tables?.buildings?.rows?.find((b) => b.id === st.building);
    for (const role of ['output', 'input']) {
      const x = (st.delta[role === 'output' ? 'outputs' : 'inputs'] ?? []).find((q) => q.good === gid && q.qty > 0);
      if (!x) continue;
      const needs = (st.needs ?? []).filter((t) => known && !known(t));
      out.push({ role, method: st.id, methodName: st.name, group: st.group, building: st.building, buildingName: bRow?.name ?? st.building, qty: x.qty,
        sites: sites.filter((s) => String(s.methodId ?? '').split('+').includes(st.id)).length, locked: needs.length > 0, needs });
    }
  }
  return out.sort((a, b) => (a.role === b.role ? Number(a.locked) - Number(b.locked) || b.sites - a.sites : a.role === 'output' ? -1 : 1));
}

/** makerType(store, tables, me, gid): the building type a right-click on the good opens. Among the types whose method or step makes
 *  the good: the one with most of your buildings on such a method; with none, the first you may build; else the first (locked). */
export function makerType(store, tables, me, gid) {
  const by = new Map();
  for (const r of usesRows(store, tables, me, gid)) {
    if (r.role !== 'output') continue;
    const t = by.get(r.building) ?? { type: r.building, name: r.buildingName, sites: 0, locked: true };
    t.sites += r.sites; t.locked = t.locked && r.locked; by.set(r.building, t);
  }
  const ts = [...by.values()];
  return ts.reduce((a, t) => (t.sites > (a?.sites ?? 0) ? t : a), null) ?? ts.find((t) => !t.locked) ?? ts[0] ?? null;
}

export function sumSeries(values) {
  const n = Math.max(0, ...(values ?? []).map((v) => v?.length ?? 0));
  return Array.from({ length: n }, (_, i) => {
    let t = 0, any = false;
    for (const v of values) if (ok(v?.[i])) { t += v[i]; any = true; }
    return any ? t : null;
  });
}

export function worldOrders(store, gid) {
  const A = store?.snap?.arrays ?? {}, g = goodIdx(store, gid), nG = store?.static?.ids?.goods?.length ?? 0, nS = store?.static?.stateNation?.length ?? 0;
  if (g < 0 || !A.supply || !A.demand) return { supply: null, demand: null };
  let supply = 0, demand = 0;
  for (let s = 0; s < nS; s++) { supply += A.supply[s * nG + g] || 0; demand += A.demand[s * nG + g] || 0; }
  return { supply, demand };
}

const STANDARDS = [['subsistence', 'Subsistence'], ['basic', 'Basic'], ['comfortable', 'Comfortable'], ['prosperous', 'Prosperous']];
export function needsOf(tables, gid) {
  return (tables?.needs?.rows ?? []).filter((n) => n.goods?.some((x) => x.good === gid)).map((n) => {
    const on = STANDARDS.filter(([k]) => n.basket?.[k] > 0).map(([, w]) => w);
    return { id: n.id, name: n.name, from: on[0] ?? null, to: on[on.length - 1] ?? null };
  });
}

export function typeRows(store, tables, me, gid, role = 'output') {
  const lv = new Map();
  for (const s of producerSites(store, tables, me, gid, role)) lv.set(s.type, (lv.get(s.type) ?? 0) + (s.levels || 0));
  const by = new Map();
  for (const u of usesRows(store, tables, me, gid)) {
    if (u.role !== role) continue;
    const t = by.get(u.building) ?? { type: u.building, name: u.buildingName, levels: lv.get(u.building) ?? 0, sites: 0, locked: true, needs: u.needs };
    t.sites += u.sites;
    if (!u.locked) { t.locked = false; t.needs = []; }
    by.set(u.building, t);
  }
  return [...by.values()].sort((a, b) => b.levels - a.levels || Number(a.locked) - Number(b.locked) || a.name.localeCompare(b.name));
}

export function methodRows(store, tables, me, gid) {
  const out = usesRows(store, tables, me, gid).filter((u) => u.role === 'output');
  return { active: out.filter((u) => u.sites > 0).sort((a, b) => b.sites - a.sites), idle: out.filter((u) => !(u.sites > 0)) };
}

export function dutyOf(store, me, gid) {
  const A = store?.snap?.arrays ?? {}, g = goodIdx(store, gid), nG = store?.static?.ids?.goods?.length ?? 0;
  const v = g >= 0 ? A.dutyRate?.[me * nG + g] : undefined;
  return ok(v) ? v : null;
}
