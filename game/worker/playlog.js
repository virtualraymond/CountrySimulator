import { TAX, N_TAX } from '../core/fiscal/consts.js';
import { stopWatchingBuilds, watchBuilds } from '../core/finance/buildAudit.js';
// Play-data log (docs/ledger/LOGS.md): what Raymond's own games did, written to disk for Claude to read afterwards.
// Runs in the worker beside the history (host.js), read-only on the world (P9 R3: never writes it, never draws sim.rng).
//
//   createPlayLog({ sim, me, send, session, map, game, now }) -> log
//     log.week(res, snap)    after every week, before the snapshot's arrays are transferred away
//     log.command(cmd, r)    a player order and its receipt (accepted / rejected + code)
//     log.error(where, msg)  a tick or ledger failure
//     log.flush()            send what is buffered now (month end, pause, save)
//     log.info()             { session, lines, sent, failed, off }
//   send(batch) -> Promise   batch = { session, files: { meta?, nations?, states?, events? } } (arrays of JSON lines)
//
// Files, one folder per session (lon/v2/logs/<session>/, written by tools/serve.js POST /log):
//   meta.jsonl     one line per game start / load: ids in the order the arrays below use
//   nations.jsonl  one line per nation per month end (t:'nation')
//   states.jsonl   one line per state per month end (t:'state')
//   events.jsonl   notable acts (t:'ev'), player orders (t:'cmd'), errors (t:'err'), monthly counts of the loud
//                  kinds (t:'counts') and monthly sanity checks (t:'check')
// Pure builders (nationRows, stateRows, eventRow, checkRow) are exported for tests and tools/logs.js.

import { partsOf, stepRow, groupsOf, allGroups } from '../core/pm.js';
import { moneyTotal } from '../core/money.js';
import { WAGE_ANCHOR_MONTH } from '../core/households_stub.js';

const MONTH_TO_WEEK = 12 / 52;   // as core/households_stub.js
import { answerDetail } from './detail.js';
import { dateOf as dateOfWeek } from '../core/state.js';

export const LOG_VERSION = 1;
/** Event lines kept a week; the rest are only counted (t:'counts' dropped). */
export const EVENT_CAP_WEEK = 300;
/** Lines buffered before an early send (a month normally sends about 10 nations + 60 states + events). */
export const FLUSH_LINES = 400;
/** Sends failing in a row before the log turns itself off (no dev server: the preview artifact, a static host). */
export const MAX_FAILS = 3;
/** Key goods whose price ÷ base is logged per nation and state (meta.goods order). */
export const KEY_GOODS = Object.freeze(['grain', 'meat', 'fish', 'timber', 'fabric', 'iron', 'coal',
  'steel', 'tools', 'engines', 'clothes', 'sugar', 'liquor', 'arms']);
/**
 * Loud reasons: counted per month only, never written one by one (trade alone writes ~1,000 a week). kind or kind/act.
 * Everything else (investment, method switches, mothballing, banks, laws, budget, AI acts, research, events, harvests,
 * defaults, wars) is written as an event line.
 */
export const QUIET = new Set(['trade', 'ration', 'price', 'profession', 'migrate/move', 'migrate/cap', 'produce',
  'finance/cover', 'finance/reserve_low', 'finance/reserve_full', 'wage', 'plots', 'needs', 'fire/excess', 'fire/quit',
  'hire', 'freight', 'cottagers', 'politics/pleased', 'politics/angry', 'invest/hold', 'lend/loan', 'harvest/quality',
  'unrest', 'disease']);

const isQuiet = (k, kind) => QUIET.has(kind) || QUIET.has(k);

/** r4(x) -> x to 4 significant figures; non-finite numbers become the strings 'NaN' / 'Infinity' (JSON would make null). */
export function r4(x) {
  if (typeof x !== 'number') return x;
  if (!Number.isFinite(x)) return String(x);
  if (x === 0) return 0;
  return Number(x.toPrecision(4));
}
/** clean(o) -> o with every number through r4 (deep, plain objects and arrays). */
export function clean(o) {
  if (typeof o === 'number') return r4(o);
  if (Array.isArray(o) || ArrayBuffer.isView(o)) return Array.from(o, clean);
  if (o && typeof o === 'object') { const out = {}; for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = clean(v); return out; }
  return o;
}

const pad = (x) => String(x).padStart(2, '0');
/** dateText(date) -> 'YYYY-MM-WW' (week of month, 1-based): sortable, greppable. */
export const dateText = (d) => `${d.year}-${pad(d.month + 1)}-${d.weekOfMonth + 1}`;

/** anchorWage(sim, n, p) -> the 1836 wage a week of profession p in nation n (the labour steps' 1.6x / 2.5x / 4x are of this). */
export function anchorWage(sim, n, p) {
  const t = sim.tables, mult = t.professions?.rows[p]?.wageMultiplier;
  if (!(mult > 0)) return NaN;
  const par0 = t.nations.rows[n]?.par0;
  return WAGE_ANCHOR_MONTH * MONTH_TO_WEEK * mult / (typeof par0 === 'number' && par0 > 0 ? par0 : 1);
}

/** metaRow(sim, me, extra) -> the ids every other line indexes into. */
export function metaRow(sim, me, extra = {}) {
  const w = sim.world, t = sim.tables, ids = (tb) => tb?.rows?.map((r) => r.id) ?? [];
  const goods = ids(t.goods);
  return clean({ t: 'meta', v: LOG_VERSION, ...extra, week: w.week, date: dateText(dateOf(w)), startYear: w.startYear,
    me: t.nations.rows[me]?.id ?? me, nations: ids(t.nations), states: ids(t.states),
    stateNation: Array.from(w.states.nation, (n) => t.nations.rows[n]?.id ?? null),
    profs: ids(t.professions), keyGoods: KEY_GOODS.filter((g) => goods.includes(g)), groups: allGroups(t),
    buildings: ids(t.buildings), techs: t.techs?.rows?.length ?? 0 });
}

const dateOf = (w) => dateOfWeek(w.week, w.startYear);

/** keyIdx(sim) -> [[goodId, goodIndex]] of the key goods the tables have. */
const keyIdx = (sim) => KEY_GOODS.map((g) => [g, sim.tables.goods.index.get(g)]).filter(([, i]) => i != null);

/** baseOf(sim, arrays, s, g) -> the good's local base price in state s (markets.base when kept, else the goods row's base ÷ par0). */
function baseOf(sim, arrays, s, g) {
  const nG = sim.world.dims.nGoods, b = arrays.goodsLocalBase?.[s * nG + g];
  if (b > 0) return b;
  const t = sim.tables, row = t.goods.rows[g], par0 = t.nations.rows[sim.world.states.nation[s]]?.par0;
  return (row?.base ?? row?.basePrice ?? NaN) / (par0 > 0 ? par0 : 1);
}

/** methodMix(sim, n) -> { type: { levels, moth, technique: { id: levels }, power|labour|secondary: { step: levels } } } of nation n. */
export function methodMix(sim, n) {
  const w = sim.world, t = sim.tables, out = {};
  for (const b of w.buildings) {
    if (b.closed || b.plot || w.states.nation[b.state] !== n) continue;
    const lv = b.levels ?? 0;
    const o = out[b.type] ??= { levels: 0, moth: 0 };
    o.levels += lv;
    o.moth += b.capacity > 0 ? lv * (b.mothballed ? 1 : Math.min(1, (b.moth ?? 0) / b.capacity)) : 0;
    const p = partsOf(t, b.method);
    if (!p) { (o.technique ??= {})[b.method] = ((o.technique ??= {})[b.method] ?? 0) + lv; continue; }
    for (const g of groupsOf(t, p.type)) {
      const id = p[g];
      if (id == null) continue;
      const key = g === 'technique' ? id : String(stepRow(t, id)?.step ?? id);
      const m = (o[g] ??= {});
      m[key] = (m[key] ?? 0) + lv;
    }
  }
  return out;
}

/**
 * nationRows(sim, arrays, { me, date }) -> one line per nation (month end). arrays = the week's snapshot arrays
 * (worker/snapshot.js), read before they are transferred. Money is in the nation's own currency.
 */
export function nationRows(sim, arrays, { me = 0, date } = {}) {
  const w = sim.world, t = sim.tables, { nStates: nS, nNations: nN, nGoods: nG } = w.dims;
  const nP = t.professions?.rows?.length ?? 0, nat = w.states.nation, L = w.labour;
  const cot = t.professions?.index?.get('cottagers') ?? -1;
  const keys = keyIdx(sim), nT = t.techs?.rows?.length ?? 0;
  const tW = arrays.taxWeek ? arrays.taxWeek.length / nN : 0, sW = arrays.spendWeek ? arrays.spendWeek.length / nN : 0;
  const rows = [];
  for (let n = 0; n < nN; n++) {
    let heads = 0, peas = 0, jobless = 0, supply = 0, onPlot = 0, gdpWk = 0, nStatesN = 0;
    const wSum = new Float64Array(nP), hSum = new Float64Array(nP), px = new Float64Array(keys.length), pxN = new Float64Array(keys.length);
    for (let s = 0; s < nS; s++) {
      if (nat[s] !== n) continue;
      nStatesN++;
      gdpWk += arrays.sOutput?.[s] ?? 0;
      for (let p = 0; p < nP; p++) {
        const i = s * nP + p, h = arrays.pHead?.[i] ?? 0;
        heads += h; if (p === cot) peas += h;
        jobless += arrays.pJobless?.[i] ?? 0; supply += L?.supply?.[i] ?? 0; onPlot += arrays.pOnPlot?.[i] ?? 0;
        const wg = arrays.pWage?.[i];
        if (h > 0 && Number.isFinite(wg)) { wSum[p] += wg * h; hSum[p] += h; }
      }
      keys.forEach(([, g], k) => { const b = baseOf(sim, arrays, s, g), pr = arrays.price?.[s * nG + g]; if (b > 0) { px[k] += pr / b; pxN[k]++; } });
    }
    if (!nStatesN) continue;
    const wages = {}, wIdx = {};
    for (let p = 0; p < nP; p++) {
      if (!(hSum[p] > 0)) continue;
      const id = t.professions.rows[p].id, avg = wSum[p] / hSum[p], a = anchorWage(sim, n, p);
      wages[id] = avg; if (a > 0) wIdx[id] = avg / a;
    }
    const prices = {}; keys.forEach(([id], k) => { if (pxN[k]) prices[id] = px[k] / pxN[k]; });
    let tax = 0, spend = 0;
    for (let k = 0; k < tW; k++) tax += arrays.taxWeek[n * tW + k];
    for (let k = 0; k < sW; k++) spend += arrays.spendWeek[n * sW + k];
    let known = 0; for (let k = 0; k < nT; k++) if (w.nations.tech?.[n * nT + k]) known++;
    const mix = methodMix(sim, n);
    let lv = 0, moth = 0; for (const o of Object.values(mix)) { lv += o.levels; moth += o.moth; }
    const pol = w.politics, nLaw = pol?.law ? pol.law.length / nN : 0;
    rows.push(clean({
      t: 'nation', wk: w.week, date, n: t.nations.rows[n]?.id ?? n, player: n === me || undefined,
      gdp: arrays.outputYear?.[n], gdpWk, revYear: arrays.revenueYear?.[n], treasury: arrays.treasury?.[n], debt: arrays.debt?.[n],
      taxWk: tax, spendWk: spend, balWk: tax - spend, forced: arrays.forcedBudget?.[n] || undefined,
      conf: arrays.conf?.[n], phase: arrays.phase?.[n], panic: arrays.panic?.[n] || undefined, bankRate: arrays.bankRate?.[n],
      priceLevel: arrays.priceLevel?.[n], gdpReal: arrays.gdpReal?.[n],
      pop: heads, jobless: supply > 0 ? jobless / supply : NaN, joblessTop: arrays.joblessRate?.[n],
      peasants: heads > 0 ? peas / heads : NaN, onPlot: supply > 0 ? onPlot / supply : NaN, farmShare: arrays.farmShare?.[n],
      wages, wIdx, prices,
      rp: arrays.rpWeek?.[n], techs: known, studying: arrays.studying?.[n] >= 0 ? t.techs?.rows[arrays.studying[n]]?.id : undefined,
      studyLeft: arrays.studyLeft?.[n],
      levels: lv, moth, mothShare: lv > 0 ? moth / lv : 0,
      laws: nLaw ? Array.from(pol.law.subarray(n * nLaw, (n + 1) * nLaw)) : undefined,
      methods: mix,
    }));
  }
  return rows;
}

/** stateRows(sim, arrays, { date }) -> one line per owned state (month end). Wages in meta.profs order, prices ÷ base in meta.keyGoods order. */
export function stateRows(sim, arrays, { date } = {}) {
  const w = sim.world, t = sim.tables, { nStates: nS, nGoods: nG } = w.dims;
  const nP = t.professions?.rows?.length ?? 0, L = w.labour, cot = t.professions?.index?.get('cottagers') ?? -1, keys = keyIdx(sim);
  const lv = Array.from({ length: nS }, () => ({})), moth = new Float64Array(nS);
  for (const b of w.buildings) {
    if (b.closed || b.plot) continue;
    const l = b.levels ?? 0;
    lv[b.state][b.type] = (lv[b.state][b.type] ?? 0) + l;
    if (b.capacity > 0) moth[b.state] += l * (b.mothballed ? 1 : Math.min(1, (b.moth ?? 0) / b.capacity));
  }
  const rows = [];
  for (let s = 0; s < nS; s++) {
    const n = w.states.nation[s];
    if (!(n >= 0)) continue;
    let heads = 0, peas = 0, jl = 0, sup = 0;
    const wages = new Array(nP);
    for (let p = 0; p < nP; p++) {
      const i = s * nP + p, h = arrays.pHead?.[i] ?? 0;
      heads += h; if (p === cot) peas += h;
      jl += arrays.pJobless?.[i] ?? 0; sup += L?.supply?.[i] ?? 0;
      wages[p] = arrays.pWage?.[i] ?? null;
    }
    rows.push(clean({
      t: 'state', wk: w.week, date, s: t.states.rows[s]?.id ?? s, n: t.nations.rows[n]?.id ?? n,
      pop: heads, jobless: sup > 0 ? jl / sup : NaN, peasants: heads > 0 ? peas / heads : NaN,
      onPlot: sup > 0 ? (arrays.onPlot?.[s] ?? 0) / sup : NaN, city: arrays.cityShare?.[s], fed: arrays.fed?.[s], unrest: arrays.unrest?.[s],
      lit: arrays.literacy?.[s], gdpWk: arrays.sOutput?.[s], rent: arrays.rent?.[s],
      migIn: arrays.migIn?.[s], migOut: arrays.migOut?.[s],
      wages, px: keys.map(([, g]) => { const b = baseOf(sim, arrays, s, g); return b > 0 ? arrays.price[s * nG + g] / b : null; }),
      levels: lv[s], moth: moth[s],
    }));
  }
  return rows;
}

/** checkRow(sim, arrays, { date }) -> monthly sanity: negative stocks, non-finite numbers, negative cash, money total. */
export function checkRow(sim, arrays, { date } = {}) {
  const w = sim.world, t = sim.tables, nG = w.dims.nGoods;
  let negStock = 0, minStock = 0, minAt = null, nonFinite = 0;
  const nf = [];
  for (const [name, a] of Object.entries(arrays)) {
    if (!(a instanceof Float64Array || a instanceof Float32Array)) continue;
    let c = 0;
    for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) {
      // taxUnitYield is defined only for the two weekly taxes.
      if (name === 'taxUnit' && Number.isNaN(a[i]) && i % N_TAX !== TAX.HEAD && i % N_TAX !== TAX.LAND) continue;
      c++;
    }
    // these use NaN as "none" (no staff, no capital for the price level, nothing studied): not counted
    if (c && !/^(bWage|bEmp|bNeed|bMargin|bReserve|farmShare|joblessRate|spendCap|priceLevel|gdpReal|gdpNominal|gdpPrices|studyLeft|pRealWage)$/.test(name)) { nonFinite += c; nf.push(name); }
  }
  const q = w.stocks?.qty;
  if (q) for (let i = 0; i < q.length; i++) if (q[i] < -1e-6) {
    negStock++;
    if (q[i] < minStock) { minStock = q[i]; minAt = `${t.states.rows[Math.floor(i / nG)]?.id}/${t.goods.rows[i % nG]?.id}`; }
  }
  let negCash = 0; for (const b of w.buildings) if (b.cash < -1e-6 && !b.closed) negCash++;
  let money = NaN; try { money = moneyTotal(w); } catch { /* old worlds */ }
  return clean({ t: 'check', wk: w.week, date, negStock, minStock: negStock ? minStock : undefined, minAt: minAt ?? undefined,
    nonFinite, nonFiniteIn: nf.length ? nf : undefined, negCashBuildings: negCash, money });
}

const actorNation = (sim, a) => {
  if (!a) return undefined;
  const t = sim.tables;
  if (['nation', 'owners', 'bank', 'treasury', 'ai', 'state_owner'].includes(a.type)) {
    if (typeof a.id === 'number') return t.nations.rows[a.id]?.id;
    if (typeof a.id === 'string') return a.id;
  }
  if (a.type === 'state') { const s = typeof a.id === 'number' ? a.id : t.states.index.get(a.id); return t.nations.rows[sim.world.states.nation[s]]?.id; }
  return undefined;
};
const stateOf = (sim, r) => {
  const s = r.where?.state ?? (r.actor?.type === 'state' ? r.actor.id : undefined);
  return typeof s === 'number' ? sim.tables.states.rows[s]?.id : s;
};

/** eventRow(sim, r, { date }) -> one event line of a reason record (core/ai/reasons.js shape). */
export function eventRow(sim, r, { date } = {}) {
  const why = {};
  for (const b of r.because ?? []) if (b && b.factor != null) why[b.factor] = b.value;
  const tg = r.target ? `${r.target.type}:${r.target.id}` : undefined;
  let n = actorNation(sim, r.actor), s = stateOf(sim, r);
  if (r.actor?.type === 'building' || (r.target?.type === 'building' && s == null)) {   // a building's own acts (mothball, layoffs): its state and nation
    const id = r.actor?.type === 'building' ? r.actor.id : r.target.id, W = sim.world;
    const bd = typeof id === 'number' ? W.buildings[id] : W.buildings.find((x) => x.id === id);
    if (bd) { s ??= sim.tables.states.rows[bd.state]?.id; n ??= sim.tables.nations.rows[W.states.nation[bd.state]]?.id; }
  }
  return clean({ t: 'ev', wk: sim.world.week, date, k: `${r.kind}/${r.act}`, n,
    s, actor: r.actor && !['nation', 'owners'].includes(r.actor.type) ? `${r.actor.type}:${r.actor.id ?? ''}` : undefined,
    tgt: tg, amt: r.amount, why: Object.keys(why).length ? why : undefined, src: r.src });
}

/**
 * retoolExtra(sim, r) -> { b, from, to, steps, breakEven, unskilled, wIdx } for an 'invest/retool' (owners switch a method) or
 * a player set_method: the building's mix now, the mix ordered, and the break-even of the card ordered at today's local
 * prices (worker/depeasant.js methodExtras, the same figures the building page shows). null when it cannot be read.
 */
export function retoolExtra(env, siteIdx) {
  const w = env.sim.world, t = env.sim.tables, site = w.sites?.[siteIdx], rt = site?.retool;
  if (!rt) return null;
  const bd = w.buildings[rt.b];
  if (!bd) return null;
  const out = { b: rt.b, type: bd.type, from: bd.method, to: rt.method };
  try {
    const p0 = partsOf(t, bd.method), p1 = partsOf(t, rt.method), steps = {};
    if (p0 && p1) for (const g of groupsOf(t, p0.type)) if (p0[g] !== p1[g]) steps[g] = g === 'technique' ? `${p0[g]}>${p1[g]}` : `${stepRow(t, p0[g])?.step ?? '?'}>${stepRow(t, p1[g])?.step ?? '?'}`;
    out.steps = steps;
    const rec = answerDetail(env, { what: 'building', id: rt.b });
    for (const g of rec?.methods?.groups ?? []) {
      const c = g.cards.find((x) => !x.current && x.mix === rt.method);
      if (!c) continue;
      out.group = g.group;
      if (c.breakEven) out.breakEven = c.breakEven;
      if (c.unskilled) {
        out.unskilled = c.unskilled;
        const p = t.professions.index.get(c.unskilled.prof), a = p == null ? NaN : anchorWage(env.sim, w.states.nation[bd.state], p);
        if (a > 0) { out.wIdx = c.unskilled.wageNow / a; out.wStarIdx = c.unskilled.wStar / a; }
      }
      out.wStarDesign = c.wStar ?? undefined;
      break;
    }
  } catch (e) { out.err = String(e?.message ?? e); }
  return clean(out);
}

export function createPlayLog({ sim, me = 0, send, session, map = null, game = null, now = () => Date.now() }) {
  const builds = watchBuilds(sim.world);
  const buf = { meta: [], nations: [], states: [], events: [], builds: [] };
  let lines = 0, sent = 0, failed = 0, fails = 0, off = false, chain = Promise.resolve();
  const counts = new Map();
  let dropped = 0, monthEvents = 0;
  const env = { sim, me, receipts: new Map(), outcomes: new Map(), hist: null, hhBuy: null };
  const push = (file, row) => { if (off) return; buf[file].push(JSON.stringify(row)); lines++; };
  push('meta', metaRow(sim, me, { session, map, game, wall: new Date(now()).toISOString() }));

  function flush() {
    if (off) return chain;
    const files = {};
    let any = false;
    for (const [k, a] of Object.entries(buf)) if (a.length) { files[k] = a.splice(0); any = true; }
    if (!any) return chain;
    const n = Object.values(files).reduce((x, a) => x + a.length, 0);
    chain = chain.then(() => send({ session, files })).then(() => { sent += n; fails = 0; }, (e) => {
      failed += n;
      if (++fails >= MAX_FAILS) { off = true; stopWatchingBuilds(sim.world); builds.length = 0; for (const a of Object.values(buf)) a.length = 0; }
      if (typeof console !== 'undefined') console.warn(`play log: send failed (${fails}/${MAX_FAILS})${off ? ', logging off' : ''}:`, e?.message ?? e);
    });
    return chain;
  }

  function week(res, snap) {
    if (off) { builds.length = 0; return; }
    const date = dateText(res.date);
    for (const row of builds.splice(0)) push('builds', { t: 'build', wk: sim.world.week, date, ...row });
    let kept = 0;
    for (const r of res.reasons ?? []) {
      const k = `${r.kind}/${r.act}`;
      if (isQuiet(k, r.kind)) { counts.set(k, (counts.get(k) ?? 0) + 1); continue; }
      if (kept >= EVENT_CAP_WEEK) { dropped++; continue; }
      const row = eventRow(sim, r, { date });
      if (k === 'invest/retool' && r.site != null) { const x = retoolExtra(env, r.site); if (x) row.retool = x; }
      push('events', row); kept++; monthEvents++;
    }
    if (res.date.monthEnd) {
      const a = snap.arrays;
      for (const row of nationRows(sim, a, { me, date })) push('nations', row);
      for (const row of stateRows(sim, a, { date })) push('states', row);
      push('events', checkRow(sim, a, { date }));
      push('events', clean({ t: 'counts', wk: sim.world.week, date, events: monthEvents, dropped, counts: Object.fromEntries([...counts].sort((x, y) => y[1] - x[1])) }));
      counts.clear(); dropped = 0; monthEvents = 0;
      flush();
    } else if (Object.values(buf).reduce((x, b) => x + b.length, 0) >= FLUSH_LINES) flush();
  }

  /** A player order (host.js handler wrap): kind, args (ids as sent) and the outcome. set_method also gets its break-even. */
  function command(cmd, r) {
    if (off) return;
    const row = clean({ t: 'cmd', wk: sim.world.week, date: dateText(dateOf(sim.world)), k: cmd.kind, n: sim.tables.nations.rows[cmd.nation]?.id ?? cmd.nation,
      ok: r.accepted, why: r.reason ?? undefined, args: argsOf(cmd.args) });
    push('events', row);
  }

  function error(where, message) {
    if (off) return;
    push('events', clean({ t: 'err', wk: sim.world.week, where, msg: String(message).slice(0, 2000) }));
    flush();
  }

  return { week, command, error, flush, info: () => ({ session, lines, sent, failed, off }) };
}

/** argsOf(args) -> the order's args without the receipt id, small values only. */
function argsOf(a) {
  if (!a || typeof a !== 'object') return a;
  const o = {};
  for (const [k, v] of Object.entries(a)) {
    if (k === 'receiptId') continue;
    o[k] = typeof v === 'string' ? v.slice(0, 200) : v;
  }
  return o;
}

/** sessionId(date, nationId, loaded) -> '2026-12-17_213005_<nation>' (+ '_load'): the log folder name. */
export function sessionId(d, nation, loaded = false) {
  const p = (x) => String(x).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  return `${stamp}_${String(nation).replace(/[^\w.-]/g, '')}${loaded ? '_load' : ''}`;
}

/** httpSender(url) -> send(batch) by POST (the worker's own fetch: the page's main thread is not used). */
export function httpSender(url) {
  return async (batch) => {
    // The running pre-audit server accepts only the four original streams. Send build
    // records as events on the wire. New servers separate them into yearly files.
    if (batch.files?.builds) {
      const { builds, ...files } = batch.files;
      batch = { ...batch, files: { ...files, events: [...(files.events ?? []), ...builds] } };
    }
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(batch) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  };
}
