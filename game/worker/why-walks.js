// Why? walks for prices and buildings (docs/ledger/design/ui.md Why? trail). Read-only on the world.
//
//   walkPrice(env, s, g, out)  why a price is dear, cheap or moved: its route or its makers, then the cause behind them
//   walkService(env, s, id, out), walkBuilding(env, bd, out), runLink(env, bd, out), causeStep(env, bd, out), dearestStaple(env, s)
//   leversFor(env, s, g) -> [lever] for a dear good in a state of the player's nation (the shape worker/famine.js uses)
// out = { links, also, stop }; out._act (non-enumerable) is a thunk for the acts of the deepest cause reached: a deeper
// step replaces a shallower one's. This file must not import worker/why.js or worker/explain/index.js (import cycle).

import { recipeOf, SHORT_FILL, stapleBuilding } from '../core/production.js';
import { listServices, openCap } from '../core/state.js';
import { isRegionEnd } from '../core/trade/traders.js';
import { orderRoom } from '../core/fiscal/statebuild.js';
import { FISCAL } from '../core/fiscal/consts.js';
import { buildPlan } from './build-plan.js';
import { overlay } from './overlays.js';
import { liveRoute, importParts, endLabel } from './explain/prices.js';
import { SIGNIF, FREIGHT_FULL } from './famine.js';

export const MAX_LINKS = 5;
export const PRICE_WEEKS = 4;
const ALSO_SHARE = 0.2;                 // other contributors listed when >= 20% of the effect
const CHANGE_MIN = 0.05;                // a 4-week change under 5% is not a story
const DEAR = 1.15, CHEAP = 0.9;         // the same bounds as changeHint in worker/explain/prices.js
const RAMPING = 0.8;                    // a route under 80% of its target is still stepping up (worker/famine.js A3)
const LOW_USE = 0.9;                    // a maker type under 90% of capacity is the story

const clamp01 = (x) => (x > 1 ? 1 : x > 0 ? x : 0);
const pct = (x) => `${Math.round(100 * x)}%`;
const r1 = (x) => Math.round(x * 10) / 10;
const typeName = (t, type) => t.buildings?.rows?.[t.buildings.index.get(type)]?.name ?? type;
const stateName = (t, s) => t.states.rows[s]?.name ?? t.states.rows[s]?.id;
const bName = (t, bd) => `${typeName(t, bd.type)} in ${stateName(t, bd.state)}`;
const itemId = (t, it) => (it.kind === 'good' ? t.goods.rows[it.idx].id : listServices(t)[it.idx]?.id);
const gIcon = (id) => `g-${id}`;

/** recLink(rec, icon, label) -> a trail link for a reason record. */
export function recLink(rec, icon, label) {
  return { week: rec.week, icon, label, value: rec.amount ?? null, unit: 'qty', ref: rec.i != null ? `reason:${rec.week}:${rec.i}` : null };
}
/** reasonsOf(env, q) -> reason records of the history ring matching q. */
export function reasonsOf(env, q) { return env.hist?.reasons({ limit: 200, ...q }) ?? []; }

/** add(out, link) -> false (and stop 'depth') when the trail already holds the most links. */
function add(out, link) {
  if (out.links.length >= MAX_LINKS) { out.stop = 'depth'; return false; }
  out.links.push(link);
  return true;
}
/** setActs(out, thunk): the acts of the deepest cause reached; resolved by finishActs. */
export function setActs(out, fn) { Object.defineProperty(out, '_act', { value: fn, writable: true, enumerable: false, configurable: true }); }
/** finishActs(out): out.acts = the levers of the deepest cause (always an array); drops the helper fields. */
export function finishActs(out) {
  let acts = [];
  try { acts = typeof out._act === 'function' ? (out._act() ?? []) : []; } catch { acts = []; }
  out.acts = acts.filter(Boolean);
  delete out._act; delete out._seen;
}

// ---------------------------------------------------------------- levers (the shape worker/famine.js uses; cmd is what the UI sends)

const lever = (kind, label, cmd, x = {}) => ({ kind, label, cmd, state: x.state ?? null, good: x.good ?? null, cost: x.cost ?? 'free', time: x.time ?? 'next week', side: x.side ?? '', note: x.note ?? null,
  ...(x.type ? { type: x.type } : {}), ...(x.size ? { size: x.size } : {}) });

const mine = (env, s) => Number.isInteger(env.me) && env.me >= 0 && env.sim.world.states.nation[s] === env.me;


const PLANS = new WeakMap();
const planOf = (env, type) => {
  const week = env.sim.world.week;
  let c = PLANS.get(env);
  if (!c || c.week !== week) { c = { week, plans: new Map() }; PLANS.set(env, c); }
  if (!c.plans.has(type)) c.plans.set(type, buildPlan({ sim: env.sim, me: env.me }, type, { size: 1 }));
  return c.plans.get(type);
};

/** buildLever(env, s, type) -> Build one level of `type` in state s (room permitting), or null. */
function buildLever(env, s, type) {
  const { sim } = env, t = sim.tables;
  if (!type || t.buildings.index.get(type) == null) return null;
  const sid = t.states.rows[s].id;
  const q = planOf(env, type).states.find((x) => x.state === sid && x.reason == null);
  if (!q) return null;
  const room = Math.floor((env.roomOf ? env.roomOf(s, type) : orderRoom({ world: sim.world, tables: t }, s, type)) + 1e-9);
  if (room < 1) return null;
  return lever('build', `Build 1 ${typeName(t, type)} in ${stateName(t, s)}`, { kind: 'state_build', args: { type, state: sid, size: 1 } },
    { state: sid, type, size: 1, cost: `£${Math.round(q.cost ?? 0).toLocaleString('en-GB')} from the Government Construction budget`, time: `about ${q.weeks ?? '?'} weeks to build`,
      side: 'the new levels need workers and inputs, and run costs a week' });
}

/** leversFor(env, s, g) -> [Build, Guarantee, Ban export] for a dear good in a state of the player's nation; [] for any other state. */
export function leversFor(env, s, g) {
  if (!mine(env, s) || !(g >= 0)) return [];
  const { sim } = env, w = sim.world, t = sim.tables, sid = t.states.rows[s].id, gid = t.goods.rows[g].id, nid = t.nations.rows[env.me].id;
  const gName = t.goods.rows[g].name ?? gid, name = stateName(t, s);
  const override = (args) => ({ kind: 'override', args });
  const out = [buildLever(env, s, stapleBuilding(t, g))];
  const overrides = w.trade?.overrides ?? [];
  if (!overrides.some((o) => o.kind === 'guarantee' && o.nation === nid && o.state === sid && o.good === gid)) {
    out.push(lever('guarantee', `Guarantee ${gName} supply in ${name}`, override({ kind: 'guarantee', state: sid, good: gid, weeks: 26 }),
      { state: sid, good: gid, cost: 'the treasury pays the gap between the cost of landed goods and the price here (Food guarantee line)', time: 'a few weeks: the route steps up a quarter a week',
        side: `draws ${gName} from your other states that have a surplus, so it can starve them` }));
  }
  let leaving = 0;
  for (const r of w.trade?.routes ?? []) {
    if (r.src === s && r.good === g && r.flow > 0 && !r.blocked && (isRegionEnd(r.dst) || w.states.nation[r.dst] !== env.me)) leaving += r.flow;
  }
  if (leaving > 0 && !overrides.some((o) => o.kind === 'export_ban' && o.nation === nid && o.state === sid && o.good === gid)) {
    out.push(lever('export_ban', `Ban ${gName} export from ${name} (${r1(leaving)} a week leaves)`, override({ kind: 'export_ban', state: sid, good: gid, weeks: 26 }),
      { state: sid, good: gid, size: leaving, cost: 'free', time: 'next week', side: `${gName} makers' income in ${name} falls` }));
  }
  return out;
}

/**
 * glutLevers(env, s, g) -> the order that acts on a glut (a good cheap because more reaches the shelves than is bought): a standing treasury
 * store order for the surplus (Victoria 3's government buy order), which lifts the price and keeps the makers running; [] for another
 * nation's state, when the order is already in force, or when nothing is in surplus.
 */
export function glutLevers(env, s, g) {
  if (!mine(env, s) || !(g >= 0)) return [];
  const { sim } = env, w = sim.world, t = sim.tables, nG = w.dims.nGoods, i = s * nG + g, sid = t.states.rows[s].id, gid = t.goods.rows[g].id;
  const surplus = Math.floor((w.markets.supply?.[i] ?? 0) - (w.markets.demand?.[i] ?? 0));
  const nid = t.nations.rows[env.me].id, gName = t.goods.rows[g].name ?? gid;
  if (!(surplus >= 1) || (w.nations.storeOrders ?? []).some((o) => o.nation === nid && o.state === sid && o.good === gid)) return [];
  return [lever('store', `Buy the ${gName} surplus into the treasury store in ${stateName(t, s)} (${surplus} a week)`, { kind: 'set_store_order', args: { state: sid, good: gid, qtyWeek: surplus } },
    { state: sid, good: gid, size: surplus, cost: 'the treasury pays the going price for the surplus', time: 'next week', side: 'the treasury holds the stock; it can stop the order any time' })];
}

/** worksLever(env, s) -> the works programme switch when it is off and the state has jobless; null otherwise (the rule of worker/famine.js). */
export function worksLever(env, s) {
  const { sim } = env, w = sim.world, F = w.fiscal, H = w.households;
  if (!mine(env, s) || !F || F.works?.[env.me]) return null;
  const jobless = (H?.jobless?.[s] ?? 0) / Math.max(1e-9, H?.labour?.[s] ?? 0);
  if (!(jobless > FISCAL.WORKS_ON)) return null;
  return lever('works', 'Start the works programme', { kind: 'set_works', args: { on: true } }, { state: sim.tables.states.rows[s].id, cost: 'wages for the jobless come from the Works line of the budget',
    time: 'up to a month: the programme is switched at month end', side: `the treasury pays ${pct(jobless)} of workers' wages`, note: `${pct(jobless)} of workers have no job` });
}

/** lawsLever(env, s, label) -> the lever that opens Laws, for a state of the player's nation. */
export function lawsLever(env, s, label) {
  if (!mine(env, s)) return null;
  return lever('laws', label, null, { state: env.sim.tables.states.rows[s].id, cost: '-', time: 'months: a law change needs a campaign', side: 'changes the law for every state of the nation' });
}

// ---------------------------------------------------------------- shared steps

/** makerParts(t, bd, g) -> { thr, potential, made } of building bd for good g (potential and made in goods a week), or null when it does not make g. */
function makerParts(t, bd, g) {
  const o = recipeOf(t, bd).outputs.find((x) => x.item.kind === 'good' && x.item.idx === g && x.perCap > 0);
  if (!o) return null;
  const thr = clamp01((bd.run ?? 0) * (bd.inFactor ?? 1));
  return { thr, potential: o.perCap * openCap(bd), made: o.perCap * (bd.capacity > 0 ? bd.capacity : 0) * thr };
}

/** typesBy(w, s, pick) -> per building type of state s (open, not plots): { type, thr, loss, worst }; pick(bd) -> { potential, thr } or null to skip. */
function typesBy(w, s, pick) {
  const by = new Map();
  for (const bd of w.buildings) {
    if (bd.state !== s || bd.plot || bd.closed || !(bd.capacity > 0)) continue;
    const m = pick(bd);
    if (!m) continue;
    const k = by.get(bd.type) ?? { type: bd.type, potential: 0, made: 0, loss: 0, worst: null, worstLoss: -1 };
    const loss = m.potential * (1 - m.thr);
    k.potential += m.potential; k.made += m.potential * m.thr; k.loss += loss;
    if (loss > k.worstLoss) { k.worstLoss = loss; k.worst = bd; }
    by.set(bd.type, k);
  }
  return [...by.values()].map((k) => ({ ...k, thr: k.potential > 0 ? k.made / k.potential : 1 }));
}

/**
 * causeStep(env, bd, out): why building bd runs under its capacity. A short input (the lowest delivered share, when it
 * costs more output than staffing): its delivery, then its price (a service: its price page). Else understaffed: the
 * staffed share. Else the walk ends here.
 */
export function causeStep(env, bd, out) {
  const { sim } = env, t = sim.tables, sId = t.states.rows[bd.state].id;
  const r = recipeOf(t, bd);
  let low = -1, lowFill = 1;
  r.inputs.forEach((x, i) => { if (x.perCap > 0) { const f = bd.inFill?.[i] ?? 1; if (f < lowFill) { lowFill = f; low = i; } } });
  const staff = clamp01(bd.run ?? 1), inLoss = 1 - (bd.inFactor ?? 1), staffLoss = 1 - staff;
  if (low >= 0 && lowFill < SHORT_FILL && inLoss >= staffLoss) {
    const it = r.inputs[low].item, id = itemId(t, it), isGood = it.kind === 'good';
    if (!add(out, { week: sim.world.week, icon: isGood ? gIcon(id) : 'crate', label: `${id} delivered: ${pct(lowFill)}`, value: lowFill, unit: 'pct', ref: isGood ? `explain:price:${sId}:${id}` : `explain:sprice:${sId}:${id}` })) return;
    if (isGood) { walkPrice(env, bd.state, it.idx, out); return; }
    out.stop = 'start';
    return;
  }
  if (staff < SHORT_FILL) add(out, { week: sim.world.week, icon: 'worker', label: `Staffed at ${pct(staff)}`, value: staff, unit: 'pct', ref: `explain:bstaff:${bd.id}` });
  out.stop = 'start';
}

/** runLink(env, bd, out, label?) -> pushes "<Type> in <State> run at NN% of capacity" then its cause; false when the trail was full. */
export function runLink(env, bd, out, label = null, cause = true) {
  const t = env.sim.tables, thr = clamp01((bd.run ?? 0) * (bd.inFactor ?? 1));
  if (!add(out, { week: env.sim.world.week, icon: `b-${bd.type}`, label: label ?? `${bName(t, bd)} runs at ${pct(thr)} of capacity`, value: thr, unit: 'pct', ref: `explain:buse:${bd.id}` })) return false;
  if (cause) causeStep(env, bd, out);
  return true;
}

/** dearestStaple(env, s) -> the staple good bought in state s whose price is highest against its base, or -1. */
export function dearestStaple(env, s) {
  const { sim } = env, w = sim.world, t = sim.tables, nG = w.dims.nGoods, base = w.markets?.base;
  let best = -1, bv = -Infinity;
  for (let g = 0; g < nG; g++) {
    if (t.goods.rows[g]?.category !== 'staple') continue;
    const i = s * nG + g, dem = w.markets.demand?.[i];
    if (dem != null && !(dem > 0)) continue;
    const b = base?.[i] ?? t.goods.rows[g].basePrice ?? 1, v = w.markets.price[i] / (b > 0 ? b : 1);
    if (v > bv) { bv = v; best = g; }
  }
  return best;
}

/** changeAlso(env, s, g, out): the 4-week change of demand and supply, in words, when it is at least 5%. */
function changeAlso(env, s, g, out) {
  const w = env.sim.world, i = s * w.dims.nGoods + g, ser = (field) => env.hist?.series({ field, index: i, weeks: PRICE_WEEKS + 1 })?.values[0] ?? [];
  const d = ser('demand'), su = ser('supply');
  const rel = (a) => (a.length >= 2 && a[0] > 0 ? a.at(-1) / a[0] - 1 : 0);
  const dd = rel(d), ds = rel(su);
  if (Math.abs(dd) >= CHANGE_MIN) out.also.push({ week: w.week, icon: 'demand', label: `Buyers want ${pct(Math.abs(dd))} ${dd > 0 ? 'more' : 'less'} than ${PRICE_WEEKS} weeks ago`, value: dd, unit: 'pct', ref: null });
  if (Math.abs(ds) >= CHANGE_MIN) out.also.push({ week: w.week, icon: 'supply', label: `Supply ${pct(Math.abs(ds))} ${ds > 0 ? 'higher' : 'lower'} than ${PRICE_WEEKS} weeks ago`, value: ds, unit: 'pct', ref: null });
}

// ---------------------------------------------------------------- price walk

/** walkService(env, s, id, out): a service price (haulage, ...) has no maker walk: one link to its price page. */
export function walkService(env, s, id, out, isService = true) {
  const t = env.sim.tables, sId = s >= 0 ? t.states.rows[s].id : null;
  add(out, { week: env.sim.world.week, icon: 'coin', label: `${id} price${sId ? ` in ${sId}` : ''}`, value: null, unit: 'word', ref: sId && isService ? `explain:sprice:${sId}:${id}` : null });
  out.stop = 'start';
}

/** walkPrice(env, s, g, out): why good g costs what it does in state s. */
export function walkPrice(env, s, g, out) {
  const { sim, hist } = env, w = sim.world, t = sim.tables;
  if (!(s >= 0) || !(g >= 0) || !w.markets) { add(out, { week: w.week, icon: 'coin', label: 'price', value: null, unit: 'word', ref: null }); out.stop = 'start'; return; }
  if (!out._seen) Object.defineProperty(out, '_seen', { value: new Set(), enumerable: false, configurable: true, writable: true });
  if (out.links.length >= MAX_LINKS) { out.stop = 'depth'; return; }
  const key = `${s}:${g}`;
  if (out._seen.has(key)) { out.stop = 'start'; return; }
  out._seen.add(key);
  const nG = w.dims.nGoods, i = s * nG + g, sId = t.states.rows[s].id, gId = t.goods.rows[g].id, M = w.markets;
  const price = M.price[i], base = M.base?.[i] ?? t.goods.rows[g].basePrice ?? 1, L = base > 0 ? price / base : 1;
  const dear = L > DEAR, cheap = L < CHEAP, empty = M.band?.[i] > 0;
  const off = Math.round(Math.abs(L - 1) * 100);
  add(out, { week: w.week, icon: gIcon(gId), label: `${gId} price in ${sId}${dear ? `: ${off}% above normal` : cheap ? `: ${off}% below normal` : ''}`, value: price, unit: 'money', ref: `explain:price:${sId}:${gId}` });
  setActs(out, null);
  if (empty && !add(out, { week: w.week, icon: 'warning', label: `Shelves empty: ${pct(M.fill?.[i] ?? 0)} of orders filled`, value: M.fill?.[i] ?? null, unit: 'pct', ref: `explain:ration:${sId}:${gId}` })) return;
  if (dear || empty) return walkDear(env, s, g, out);
  if (cheap) return walkCheap(env, s, g, out);
  return walkNear(env, s, g, out, hist);
}

function walkDear(env, s, g, out) {
  const { sim } = env, w = sim.world, t = sim.tables, nG = w.dims.nGoods, i = s * nG + g, M = w.markets;
  const price = M.price[i], sId = t.states.rows[s].id, gId = t.goods.rows[g].id;
  setActs(out, () => leversFor(env, s, g));
  changeAlso(env, s, g, out);
  const into0 = liveRoute(w, g, (r) => r.dst === s), out0 = liveRoute(w, g, (r) => r.src === s);
  const into = into0 && (!out0 || into0.flow >= out0.flow) ? into0 : null;
  if (into && price > 0) {
    const parts = importParts(sim, into, s), signed = (k) => { const l = parts.find((p) => p.key === k); return l ? l.value * l.sign : 0; };
    const sum = parts.reduce((a, p) => a + p.value * p.sign, 0);
    const cand = [['source', signed('source')], ['freight', signed('freight')], ['tariff', signed('tariff')], ['above', price - sum]].filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]);
    const top = cand[0]?.[0];
    const from = endLabel(sim, into.src), share = (v) => pct(v / price);
    if (top === 'source') {
      const src = parts.find((p) => p.key === 'source');
      if (!add(out, { week: w.week, icon: 'trade', label: `Comes from ${from}: the source price is ${share(signed('source'))} of the price`, value: signed('source'), unit: 'money', ref: src?.link ? `explain:${src.link}` : null })) return;
      if (!isRegionEnd(into.src)) {
        const si = into.src * nG + g, sb = M.base?.[si] ?? t.goods.rows[g].basePrice ?? 1;
        if (sb > 0 && M.price[si] / sb > DEAR && out.links.length < MAX_LINKS) { walkPrice(env, into.src, g, out); return; }
      }
      out.stop = 'start';
      return;
    }
    if (top === 'freight') {
      add(out, { week: w.week, icon: 'wagon', label: `Freight from ${from} is ${share(signed('freight'))} of the price`, value: signed('freight'), unit: 'money', ref: `explain:route:${into.key}` });
      out.stop = 'start';
      return;
    }
    if (top === 'tariff') {
      const tf = parts.find((p) => p.key === 'tariff');
      add(out, { week: w.week, icon: 'tax', label: `Tariff is ${share(signed('tariff'))} of the price`, value: signed('tariff'), unit: 'money', ref: tf?.link ? `explain:${tf.link}` : null });
      out.stop = 'decision';
      return;
    }
  }
  if (into && importStep(env, s, g, into, out)) return;
  // local supply
  const mk = typesBy(w, s, (bd) => { const m = makerParts(t, bd, g); return m ? { potential: m.potential, thr: m.thr } : null; });
  const sup = M.supply?.[i] ?? 0;
  let leaving = 0, far = null;
  for (const r of w.trade?.routes ?? []) {
    if (r.src !== s || r.good !== g || !(r.flow > 0) || r.blocked || (!isRegionEnd(r.dst) && out._seen.has(`${r.dst}:${g}`))) continue;
    leaving += r.flow; if (!far || r.flow > far.flow) far = r;
  }
  if (far && leaving >= SIGNIF * Math.max(sup, leaving)) {
    add(out, { week: w.week, icon: 'ship', label: `${r1(leaving)} ${gId} a week leaves ${sId}, most for ${endLabel(sim, far.dst)}`, value: leaving, unit: 'qty', ref: `explain:route:${far.key}` });
    out.stop = 'start';
    return;
  }
  if (!mk.length) {
    add(out, { week: w.week, icon: gIcon(gId), label: into ? `${r1(into.flow)} ${gId} a week arrives from ${endLabel(sim, into.src)}; buyers want ${r1(M.demand?.[i] ?? 0)}` : `Nothing makes ${gId} in ${sId} and no route brings it`, value: into ? into.flow : null, unit: into ? 'qty' : 'word', ref: `explain:price:${sId}:${gId}` });
    out.stop = 'start';
    return;
  }
  const worst = mk.sort((a, b) => b.loss - a.loss)[0];
  if (worst.thr < LOW_USE && worst.worst) { runLink(env, worst.worst, out); return; }
  const want = M.demand?.[i] ?? 0;
  add(out, { week: w.week, icon: 'gear-run', label: `Makers here at full use: ${r1(sup)} a week reaches the shelves, buyers want ${r1(want)}`, value: want - sup, unit: 'qty', ref: `explain:price:${sId}:${gId}` });
  out.stop = 'start';
}

const NECKS = new WeakMap();
/** freightLever(env, ends) -> Build the carrier levels the bottlenecks overlay asks for at one of the route's ends (the lever of worker/famine.js A3b), or null. */
function freightLever(env, ends) {
  const week = env.sim.world.week;
  let c = NECKS.get(env);
  if (!c || c.week !== week) { try { c = { week, states: overlay(env, 'bottlenecks').states ?? [] }; } catch { c = { week, states: [] }; } NECKS.set(env, c); }
  const need = ends.filter((x) => x >= 0 && !isRegionEnd(x)).map((x) => c.states[x]?.needs?.find((n) => n.levels > 0 && n.mine !== false && n.goods >= 0.5)).find(Boolean);
  if (!need) return null;
  return lever('build', `Build ${need.levels} ${need.buildName} in ${need.name}`, { kind: 'state_build', args: { type: need.build, state: need.state, size: need.levels } },
    { state: need.state, type: need.build, size: need.levels, cost: 'Government Construction budget', time: 'months to build', side: 'the carriers need workers; the leg stays crowded until it opens', note: `freight turns ${r1(need.goods)} goods a week away` });
}

/**
 * importStep(env, s, g, into, out) -> true when it found why imports of g do not fill the shelves of s, in the order of
 * worker/famine.js (A3): freight full, no trade cash, a blocked route, routes still stepping up, short at the source too.
 */
function importStep(env, s, g, into, out) {
  const { sim } = env, w = sim.world, t = sim.tables, nG = w.dims.nGoods, M = w.markets, gId = t.goods.rows[g].id;
  const routes = (w.trade?.routes ?? []).filter((r) => r.dst === s && r.good === g);
  const minFill = (r) => Math.min(...(r.fill?.length ? r.fill : [1]));
  const full = routes.filter((r) => r.flow > 0 && minFill(r) < FREIGHT_FULL).sort((a, b) => minFill(a) - minFill(b))[0];
  if (full) {
    add(out, { week: w.week, icon: 'wagon', label: `Freight is full on the way from ${endLabel(sim, full.src)}: ${pct(minFill(full))} of the cargo gets through`, value: minFill(full), unit: 'pct', ref: `explain:route:${full.key}` });
    const fl = freightLever(env, [s, full.src]);
    if (fl && mine(env, s)) setActs(out, () => [fl, ...leversFor(env, s, g)]);
    out.stop = 'start';
    return true;
  }
  if (w.trade?.noCash?.[w.states.nation[s]]) {
    add(out, { week: w.week, icon: 'coin', label: 'Imports are cut for lack of trade cash', value: null, unit: 'word', ref: `explain:route:${into.key}` });
    out.stop = 'start';
    return true;
  }
  const blocked = routes.find((r) => r.blocked);
  if (blocked) {
    add(out, { week: w.week, icon: 'barred-gate', label: `The route from ${endLabel(sim, blocked.src)} is blocked`, value: null, unit: 'word', ref: `explain:route:${blocked.key}` });
    out.stop = 'decision';
    return true;
  }
  const ramp = routes.filter((r) => r.target > 0 && r.flow < RAMPING * r.target);
  if (ramp.length) {
    const got = routes.reduce((a, r) => a + (r.flow ?? 0), 0), want = routes.reduce((a, r) => a + Math.max(r.target ?? 0, r.flow ?? 0), 0);
    add(out, { week: w.week, icon: 'trade', label: `Imports are still rising: ${r1(got)} ${gId} a week arrives, traders aim for ${r1(want)}`, value: got, unit: 'qty', ref: `explain:route:${ramp[0].key}` });
    out.stop = 'start';
    return true;
  }
  if (!isRegionEnd(into.src) && !out._seen.has(`${into.src}:${g}`) && out.links.length < MAX_LINKS) {
    const si = into.src * nG + g, sb = M.base?.[si] ?? t.goods.rows[g].basePrice ?? 1;
    if (M.band?.[si] > 0 || (sb > 0 && M.price[si] / sb > DEAR)) {
      if (!add(out, { week: w.week, icon: 'trade', label: `Short at the source too: ${endLabel(sim, into.src)}`, value: null, unit: 'word', ref: `explain:route:${into.key}` })) return true;
      walkPrice(env, into.src, g, out);
      return true;
    }
  }
  return false;
}

function walkCheap(env, s, g, out) {
  const { sim } = env, w = sim.world, t = sim.tables, nG = w.dims.nGoods, i = s * nG + g, M = w.markets, sId = t.states.rows[s].id, gId = t.goods.rows[g].id;
  setActs(out, () => glutLevers(env, s, g));   // a glut had no order at all: the treasury can buy the surplus
  changeAlso(env, s, g, out);
  const sup = M.supply?.[i] ?? 0, dem = M.demand?.[i] ?? 0;
  if (!add(out, { week: w.week, icon: 'supply', label: `${sup > dem * 1.02 ? 'More reaches the shelves than is bought' : 'Stock on the shelves is above normal'}: supply ${r1(sup)}, demand ${r1(dem)} a week`, value: sup - dem, unit: 'qty', ref: `explain:price:${sId}:${gId}` })) return;
  const by = typesBy(w, s, (bd) => {
    const x = recipeOf(t, bd).inputs.find((q) => q.item.kind === 'good' && q.item.idx === g && q.perCap > 0);
    return x ? { potential: x.perCap * openCap(bd), thr: clamp01((bd.run ?? 0) * (bd.inFactor ?? 1)) } : null;
  }).sort((a, b) => b.potential - a.potential);
  const main = by[0];
  if (main && main.thr < LOW_USE && main.worst) { runLink(env, main.worst, out, `${bName(t, main.worst)}, the main buyer, runs at ${pct(clamp01((main.worst.run ?? 0) * (main.worst.inFactor ?? 1)))}`); return; }
  out.stop = 'start';
}

function walkNear(env, s, g, out, hist) {
  const { sim } = env, w = sim.world, t = sim.tables, nG = w.dims.nGoods, i = s * nG + g, sId = t.states.rows[s].id, gId = t.goods.rows[g].id;
  const ser = (field) => hist?.series({ field, index: i, weeks: PRICE_WEEKS + 1 })?.values[0] ?? [];
  const d = ser('demand'), su = ser('supply'), sin = ser('shippedIn');
  const near = () => { add(out, { week: w.week, icon: 'scales', label: `Near its normal price; little change in ${PRICE_WEEKS} weeks`, value: null, unit: 'word', ref: `explain:price:${sId}:${gId}` }); out.stop = 'start'; };
  if (d.length < 2 || su.length < 2) return near();
  const rel = (a, b) => (a > 0 ? b / a - 1 : 0), ln = (a, b) => (a > 0 && b > 0 ? Math.log(b / a) : 0);
  if (Math.abs(rel(d[0], d.at(-1))) < CHANGE_MIN && Math.abs(rel(su[0], su.at(-1))) < CHANGE_MIN) return near();
  const dDem = ln(d[0], d.at(-1)), dSup = ln(su[0], su.at(-1));
  const tot = Math.abs(dDem) + Math.abs(dSup);
  if (!(tot > 0)) return near();
  const parts = [{ key: 'demand', v: dDem }, { key: 'supply', v: dSup }].sort((a, b) => Math.abs(b.v) - Math.abs(a.v));
  for (const p of parts.slice(1)) {
    if (Math.abs(p.v) / tot >= ALSO_SHARE && Math.abs(p.v) >= CHANGE_MIN) {
      out.also.push({ week: w.week, icon: p.key, label: p.key === 'demand' ? `Buyers want ${p.v > 0 ? 'more' : 'less'}` : `Supply ${p.v > 0 ? 'rose' : 'fell'}`, value: p.v, unit: 'pct', ref: null });
    }
  }
  if (parts[0].key === 'demand') {
    add(out, { week: w.week, icon: 'demand', label: dDem > 0 ? 'Buyers want more' : 'Buyers want less', value: d.at(-1) - d[0], unit: 'qty', ref: `explain:price:${sId}:${gId}` });
    out.stop = 'start';
    return;
  }
  const madeNow = (su.at(-1) ?? 0) - (sin.at(-1) ?? 0), madeThen = (su[0] ?? 0) - (sin[0] ?? 0);
  const dMade = madeNow - madeThen, dIn = (sin.at(-1) ?? 0) - (sin[0] ?? 0);
  if (dSup > 0) {   // supply rose
    const shipped = dIn > 0 && dIn >= dMade;
    add(out, { week: w.week, icon: shipped ? 'trade' : 'gear-run', label: shipped ? 'More shipped in' : 'More made here', value: shipped ? dIn : dMade, unit: 'qty', ref: null });
    out.stop = 'start';
    return;
  }
  const from = w.week - PRICE_WEEKS;
  if (dIn < 0 && (Math.abs(dIn) >= Math.abs(dMade) || dMade >= 0)) {
    const rec = reasonsOf(env, { kinds: ['trade'], from }).find((r) => ['stop', 'cut', 'blocked'].includes(r.act) && r.target?.id === gId && (r.where?.to === sId));
    if (rec) { add(out, recLink(rec, rec.act === 'blocked' ? 'barred-gate' : 'trade', `Imports ${rec.act}`)); out.stop = rec.act === 'blocked' ? 'decision' : 'event'; return; }
    add(out, { week: w.week, icon: 'trade', label: 'Less shipped in', value: dIn, unit: 'qty', ref: null });
    out.stop = 'start';
    return;
  }
  const makes = (b) => { try { return recipeOf(t, b).outputs.some((o) => o.item.kind === 'good' && o.item.idx === g); } catch { return false; } };
  const recsPS = reasonsOf(env, { kinds: ['produce'], from });
  const bd = w.buildings.find((b) => b.state === s && makes(b) && recsPS.some((r) => r.actor?.id === b.id && (r.act === 'cut' || r.act === 'short')));
  if (!bd) { add(out, { week: w.week, icon: 'gear-short', label: 'Less made here', value: dMade < 0 ? dMade : (su.at(-1) ?? 0) - (su[0] ?? 0), unit: 'qty', ref: null }); out.stop = 'start'; return; }
  const rec = recsPS.find((r) => r.actor?.id === bd.id);
  if (!add(out, recLink(rec, 'gear-short', `${bName(t, bd)}: ${rec.act}`))) return;
  const wg = rec.act === 'short' && rec.target?.type === 'good' ? t.goods.index.get(rec.target.id) ?? -1 : -1;
  if (wg >= 0 && wg !== g) { walkPrice(env, s, wg, out); return; }
  out.stop = 'event';
}

// ---------------------------------------------------------------- building walk

/**
 * walkBuilding(env, bd, out): why a building makes the profit it does. Each thing is estimated in money a week against
 * normal prices and full use (a display attribution, not a ledger: the terms need not add up to the profit):
 *   selling below normal  revenue share x (base / price - 1);   a dear input  input cost share x (1 - base / price)
 *   low throughput        (sales - inputs [- wages when understaffed]) x (1 - thr) / thr
 */
export function walkBuilding(env, bd, out) {
  const { sim } = env, w = sim.world, t = sim.tables, nG = w.dims.nGoods, M = w.markets, a = bd.acct ?? {};
  if (!add(out, { week: w.week, icon: `b-${bd.type}`, label: `Profit of ${bName(t, bd)}`, value: a.profit ?? 0, unit: 'money', ref: `explain:bprofit:${bd.id}` })) return;
  setActs(out, null);
  if (bd.plot) { out.stop = 'start'; return; }
  const r = recipeOf(t, bd), s = bd.state, rev = a.revenue ?? 0, inp = a.inputs ?? 0, wages = a.wages ?? 0;
  const baseOf = (g) => M.base?.[s * nG + g] ?? t.goods.rows[g].basePrice ?? 1, priceOf = (g) => M.price[s * nG + g];
  const terms = [];
  const outs = r.outputs.filter((o) => o.item.kind === 'good' && o.perCap > 0);
  const outTot = outs.reduce((x, o) => x + o.perCap * priceOf(o.item.idx), 0);
  for (const o of outs) {
    const p = priceOf(o.item.idx), b = baseOf(o.item.idx);
    if (p > 0 && p < b && outTot > 0) terms.push({ kind: 'sell', g: o.item.idx, v: rev * (o.perCap * p / outTot) * (b / p - 1) });
  }
  const ins = r.inputs.filter((x) => x.item.kind === 'good' && x.perCap > 0);
  const inTot = ins.reduce((x, q) => x + q.perCap * priceOf(q.item.idx), 0);
  for (const q of ins) {
    const p = priceOf(q.item.idx), b = baseOf(q.item.idx);
    if (p > b && p > 0 && inTot > 0) terms.push({ kind: 'input', g: q.item.idx, v: inp * (q.perCap * p / inTot) * (1 - b / p) });
  }
  const thr = clamp01((bd.run ?? 0) * (bd.inFactor ?? 1)), staff = clamp01(bd.run ?? 1);
  if (thr > 0 && thr < SHORT_FILL) {
    const short = (1 - (bd.inFactor ?? 1)) >= (1 - staff);
    const v = (short ? rev - inp : rev - inp - wages) * (1 - thr) / thr;
    if (v > 0) terms.push({ kind: 'thr', v });
  }
  const pos = terms.filter((x) => x.v > 0).sort((x, y) => y.v - x.v), sum = pos.reduce((x, y) => x + y.v, 0);
  if (!pos.length) {
    const costs = [['wages', wages, `explain:bwage:${bd.id}`, 'Wages'], ['inputs', inp, `explain:bprofit:${bd.id}`, 'Inputs']].sort((x, y) => y[1] - x[1]);
    const c = costs[0];
    if (rev > 0 && c[1] > 0) add(out, { week: w.week, icon: c[0] === 'wages' ? 'worker' : 'crate', label: `${c[3]} take ${pct(c[1] / rev)} of sales`, value: -c[1], unit: 'money', ref: c[2] });
    else add(out, { week: w.week, icon: 'gauge', label: 'It sold nothing this week', value: rev, unit: 'money', ref: `explain:buse:${bd.id}` });
    out.stop = 'start';
    return;
  }
  const word = (x) => (x.kind === 'thr' ? `Running at ${pct(thr)} of capacity` : x.kind === 'sell' ? `Selling ${t.goods.rows[x.g].id} below normal` : `Dear input ${t.goods.rows[x.g].id}`);
  for (const x of pos.slice(1)) {
    if (x.v / sum >= ALSO_SHARE) out.also.push({ week: w.week, icon: x.kind === 'thr' ? 'gauge' : gIcon(t.goods.rows[x.g].id), label: word(x), value: -x.v, unit: 'money', ref: x.kind === 'thr' ? `explain:buse:${bd.id}` : `explain:price:${t.states.rows[s].id}:${t.goods.rows[x.g].id}` });
  }
  const top = pos[0];
  if (top.kind === 'thr') { runLink(env, bd, out); return; }
  walkPrice(env, s, top.g, out);
}
