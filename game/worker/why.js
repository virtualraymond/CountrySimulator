// Why? trail (P9 U1; specs/P9-screens.md s.7). Read-only on the world; walks the worker history (rings and the
// reason ring) from an effect back to its cause.
//
//   whyTrail(env, ref) -> { links: [{ week, icon, label, value, unit, ref }], also: [...], stop }
//     ref: alert index in history (number or 'alert:<i>'), 'explain:<id>', or 'reason:<week>:<i>'
//     newest first, at most 5 links; stop = 'event' | 'decision' | 'law' | 'start' | 'depth'
//   registerWatch(id, fn): later phases add contributors: fn(env, start) -> { links, also, stop } | null
//     (start = { kind, args, ref, week }); tried before the built-in rules for the same kind.

import { LINE_LABEL } from './explain/budget.js';
import { N_TAX_SLOTS, LINE_IDS, N_LINE } from '../core/fiscal/consts.js';
import { recipeOf } from '../core/production.js';
import { gather as politicsGather } from '../core/politics/inputs.js';
import { targetParts, breadFlags, nationUnrest } from '../core/politics/unrest.js';
import { stateN } from '../core/pop/state.js';
import { BANK, profitSurprise, normalCapital, lendBook } from '../core/finance/banks.js';
import { HOOKS } from '../core/hooks.js';

const MAX_LINKS = 5;
const ALSO_SHARE = 0.2;          // other contributors listed when >= 20% of the effect
const PRICE_WEEKS = 4, MONEY_WEEKS = 13;

const WATCH = new Map();

/** registerWatch(kind, fn): contributors for a start quantity of this kind (P4-P7 register theirs). */
export function registerWatch(kind, fn) {
  if (!WATCH.has(kind)) WATCH.set(kind, []);
  WATCH.get(kind).push(fn);
}

/** Decisions end the walk (s.7). */
const DECISION = new Set(['invest.build', 'invest.hold', 'trade.route', 'trade.blocked', 'crisis.card']);
export function isDecision(rec) {
  if (!rec) return false;
  if (rec.kind === 'central' || rec.kind === 'bond' || rec.kind === 'ai' || rec.kind === 'law' || rec.kind === 'politics') return true;
  return DECISION.has(`${rec.kind}.${rec.act}`);
}

const nationIdx = (t, x) => (typeof x === 'number' ? x : t.nations.index.get(x) ?? -1);
const stateIdx = (t, x) => (typeof x === 'number' ? x : t.states.index.get(x) ?? -1);
const goodIdx = (t, x) => (typeof x === 'number' ? x : t.goods.index.get(x) ?? -1);

function recLink(rec, icon, label) {
  return { week: rec.week, icon, label, value: rec.amount ?? null, unit: 'qty', ref: rec.i != null ? `reason:${rec.week}:${rec.i}` : null };
}

/** Reasons in the ring with their index in their week (for 'reason:<week>:<i>' refs). */
function reasonsOf(env, q) {
  const list = env.hist?.reasons({ limit: 200, ...q }) ?? [];
  return list;
}

/** reasonByRef(env, week, i) -> the i-th record of that week (week order), or null. */
function reasonByRef(env, week, i) {
  if (env.hist?.reasonAt) return env.hist.reasonAt(week, i);
  return (env.hist?.reasons({ from: week, limit: 200 }) ?? []).find((r) => r.week === week && r.i === i) ?? null;
}

/** walkPrice(env, s, g, depth) -> trail from a price change (4 weeks). */
function walkPrice(env, s, g, depth, out) {
  const { sim, hist } = env, w = sim.world, t = sim.tables, nG = w.dims.nGoods, i = s * nG + g;
  const sId = t.states.rows[s].id, gId = t.goods.rows[g].id;
  out.links.push({ week: w.week, icon: `g-${gId}`, label: `${gId} price in ${sId}`, value: w.markets.price[i], unit: 'money', ref: `explain:price:${sId}:${gId}` });
  if (depth >= MAX_LINKS) { out.stop = 'depth'; return; }
  // night 3 (bible s.16 "← grain at the ceiling, 68% filled"): a price held at the ceiling says so, with the share of
  // orders filled; a steady shortage there has no change to walk back to (the trail read "Less shipped in 0.00")
  const atCeil = w.markets.band?.[i] > 0;
  if (atCeil) out.links.push({ week: w.week, icon: 'warning', label: `At the ceiling: ${Math.round((w.markets.fill?.[i] ?? 0) * 100)}% of orders filled`, value: w.markets.fill?.[i] ?? null, unit: 'pct', ref: `explain:ration:${sId}:${gId}` });
  const ser = (field) => hist?.series({ field, index: i, weeks: PRICE_WEEKS + 1 })?.values[0] ?? [];
  const d = ser('demand'), su = ser('supply'), sin = ser('shippedIn');
  if (d.length < 2 || su.length < 2) { out.stop = 'start'; return; }
  const ln = (a, b) => (a > 0 && b > 0 ? Math.log(b / a) : 0);
  const dDem = ln(d[0], d.at(-1)), dSup = -ln(su[0], su.at(-1));
  const tot = Math.abs(dDem) + Math.abs(dSup);
  if (!(tot > 0)) { out.stop = 'start'; return; }
  const parts = [{ key: 'demand', share: dDem / tot }, { key: 'supply', share: dSup / tot }].sort((a, b) => Math.abs(b.share) - Math.abs(a.share));
  for (const p of parts.slice(1)) if (Math.abs(p.share) >= ALSO_SHARE) out.also.push({ week: w.week, icon: p.key, label: `${p.key} (${Math.round(p.share * 100)}%)`, value: p.share, unit: 'pct', ref: null });
  if (parts[0].key === 'demand') {
    out.links.push({ week: w.week, icon: 'demand', label: 'Buyers wanted more', value: d.at(-1) - d[0], unit: 'qty', ref: `explain:price:${sId}:${gId}` });
    out.stop = 'start'; return;
  }
  // supply side: made here (supply − shipped in) or shipped in
  const madeNow = (su.at(-1) ?? 0) - (sin.at(-1) ?? 0), madeThen = (su[0] ?? 0) - (sin[0] ?? 0);
  const dMade = madeNow - madeThen, dIn = (sin.at(-1) ?? 0) - (sin[0] ?? 0);
  const from = w.week - PRICE_WEEKS;
  if (atCeil && dMade + dIn > -0.005) { out.stop = 'start'; return; }      // supply did not fall: a steady shortage
  // night 3: when output here rose (dMade >= 0) the fall in supply is all imports; it read "Less made here 0.14"
  if (dIn < 0 && (Math.abs(dIn) >= Math.abs(dMade) || dMade >= 0)) {
    const rec = reasonsOf(env, { kinds: ['trade'], from }).find((r) => ['stop', 'cut', 'blocked'].includes(r.act)
      && r.target?.id === gId && (r.where?.to === sId));
    if (rec) { out.links.push(recLink(rec, rec.act === 'blocked' ? 'barred-gate' : 'trade', `Imports ${rec.act}`)); out.stop = rec.act === 'blocked' ? 'decision' : 'event'; return; }
    out.links.push({ week: w.week, icon: 'trade', label: 'Less shipped in', value: dIn, unit: 'qty', ref: null });
    out.stop = 'start'; return;
  }
  // night 3: only a building that makes this good (a worn glass house is no cause of dear grain in Kelquinsund)
  const makes = (b) => { try { return recipeOf(t, b).outputs.some((o) => o.item.kind === 'good' && o.item.idx === g); } catch { return false; } };
  const recsPS = reasonsOf(env, { kinds: ['produce', 'decay'], from });
  const bIdx = w.buildings.findIndex((b) => b.state === s && makes(b) && recsPS
    .some((r) => r.actor?.id === b.id && (r.kind === 'decay' || r.act === 'cut' || r.act === 'short')));
  if (bIdx < 0) { out.links.push({ week: w.week, icon: 'gear-short', label: dMade < 0 ? 'Less made here' : 'Supply fell', value: dMade < 0 ? dMade : (su.at(-1) ?? 0) - (su[0] ?? 0), unit: 'qty', ref: null }); out.stop = 'start'; return; }
  const bd = w.buildings[bIdx];
  const rec = reasonsOf(env, { kinds: ['produce', 'decay'], from }).find((r) => r.actor?.id === bd.id);
  out.links.push(recLink(rec, rec.kind === 'decay' ? 'wrench' : 'gear-short', `${bd.id}: ${rec.kind === 'decay' ? 'worn' : rec.act}`));
  if (out.links.length >= MAX_LINKS) { out.stop = 'depth'; return; }
  const worst = rec.target?.id ?? null;
  const wg = worst != null ? goodIdx(t, worst) : -1;
  if (rec.act === 'short' && wg >= 0 && wg !== g) { walkPrice(env, s, wg, out.links.length, out); return; }
  out.stop = 'event';
}

/** walkConf(env, n) -> trail from credit confidence (13 weeks). */
function walkConf(env, n, out) {
  const { sim } = env, w = sim.world, t = sim.tables;
  const nId = t.nations.rows[n].id;
  out.links.push({ week: w.week, icon: 'gauge', label: `Confidence in ${nId}`, value: w.banks?.conf[n] ?? null, unit: 'qty', ref: `explain:conf:${nId}` });
  const recs = reasonsOf(env, { kinds: ['bank'], from: w.week - MONEY_WEEKS }).filter((r) => r.actor?.id === n || r.actor?.id === nId);
  const top = recs.find((r) => ['panic', 'phase', 'contagion', 'fail'].includes(r.act));
  if (top) {
    const bec = (top.because ?? []).slice().sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
    out.links.push(recLink(top, top.act === 'contagion' ? 'broken-bank' : 'bank', `Banks: ${top.act}`));
    const sum = bec.reduce((a, b) => a + Math.abs(b.value), 0);
    for (const b of bec.slice(1)) if (sum > 0 && Math.abs(b.value) / sum >= ALSO_SHARE) out.also.push({ week: top.week, icon: 'info', label: b.factor, value: b.value, unit: 'qty', ref: null });
  }
  const bad = reasonsOf(env, { kinds: ['default'], acts: ['bankrupt'], from: w.week - 52 })
    .filter((r) => r.actor?.id === n || r.actor?.id === nId).sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0))[0];
  if (!bad && !top) {
    // night 3: a strain stopped at "Confidence"; name the largest part of the confidence target (the same parts as
    // explain conf: bank profits against their 3-year trend, bad loans of 12 months, politics), others >= 20% under Also
    try {
      const B = w.banks, nc = normalCapital(B.capital[n], lendBook(B, n));
      const parts = [
        { icon: 'coin', label: `Bank profits against their trend in ${nId}`, value: 100 * profitSurprise(B.profitRing.subarray(n * 36, n * 36 + 36)), ref: `explain:health:${nId}` },
        { icon: 'broken-bank', label: `Bad loans of the last 12 months in ${nId}`, value: -BANK.LOSS_WEIGHT * (B.loss12[n] ?? 0) / Math.max(nc, 1), ref: `explain:health:${nId}` },
        { icon: 'ig', label: `Politics (approvals, turmoil) in ${nId}`, value: HOOKS.confAdd(w, n) || 0, ref: `explain:conf:${nId}` },
      ].filter((p) => Number.isFinite(p.value) && p.value < 0).sort((a, b) => a.value - b.value);
      if (parts.length) {
        out.links.push({ week: w.week, icon: parts[0].icon, label: parts[0].label, value: parts[0].value, unit: 'qty', ref: parts[0].ref });
        const sum = parts.reduce((a, p) => a - p.value, 0);
        for (const p of parts.slice(1)) if (-p.value / sum >= ALSO_SHARE) out.also.push({ week: w.week, icon: p.icon, label: p.label, value: p.value, unit: 'qty', ref: p.ref });
      }
    } catch { /* finance tables of an older save */ }
  }
  if (!bad) { out.stop = top ? 'event' : 'start'; return; }
  out.links.push(recLink(bad, 'broken-bank', `Bankruptcy: ${bad.target?.id ?? '?'}`));
  const bIdx = w.buildings.findIndex((b) => b.id === bad.target?.id);
  if (bIdx < 0 || out.links.length >= MAX_LINKS) { out.stop = out.links.length >= MAX_LINKS ? 'depth' : 'event'; return; }
  const bd = w.buildings[bIdx];
  out.links.push({ week: w.week, icon: `b-${bd.type}`, label: `Profit of ${bd.id}`, value: bd.acct.profit, unit: 'money', ref: `explain:bprofit:${bd.id}` });
  const main = Object.keys(bd.held ?? {})[0];
  const g = main != null ? goodIdx(t, main) : -1;
  if (g >= 0 && out.links.length < MAX_LINKS) walkPrice(env, bd.state, g, out.links.length, out);
  else out.stop = 'event';
}

function walkRecords(env, out, kinds, acts, icon, label, from) {
  const recs = reasonsOf(env, { kinds, acts, from });
  for (const r of recs.slice(0, MAX_LINKS - out.links.length)) out.links.push(recLink(r, icon, label(r)));
  out.stop = recs.length ? 'decision' : 'start';
}

/** bondRecs: this nation's bond records of the last `weeks` (issues, reschedules, default spells) end the walk. Night 3. */
function bondRecs(env, out, n, nId, weeks) {
  const recs = reasonsOf(env, { kinds: ['bond'], from: env.sim.world.week - weeks }).filter((r) => (r.actor?.id === nId || r.actor?.id === n) && r.amount !== 0);
  for (const r of recs.slice(0, MAX_LINKS - out.links.length)) out.links.push(recLink(r, 'scroll', `Bonds: ${String(r.act ?? '').replace(/_/g, ' ')}`));
  out.stop = recs.length ? 'decision' : 'event';
}

/**
 * walkFed(env, s, fed, out) -> true when it walked on. night 3: the famine alert stopped at itself; walk on through the
 * fed share to the dearest staple bought there and that price's own cause (bible s.16: "… ← bread £0.62 (▲ 44%) ← grain at
 * the ceiling …"). Shared by the famine alert and explain:fed:<state> (the alerts bar's standing famine).
 */
function walkFed(env, s, fed, out) {
  const { sim } = env, w = sim.world, t = sim.tables;
  if (s < 0 || !w.markets) return false;
  const sId = t.states.rows[s].id;
  out.links.push({ week: w.week, icon: 'basket', label: `fed share in ${sId}`, value: fed, unit: 'pct', ref: `explain:fed:${sId}` });
  const nG = w.dims.nGoods, base = w.markets.base;
  let best = -1, bv = -Infinity;
  for (let g = 0; g < nG; g++) {
    if (t.goods.rows[g]?.category !== 'staple') continue;
    const i = s * nG + g, dem = w.markets.demand?.[i];
    if (dem != null && !(dem > 0)) continue;
    const b = base?.[i] ?? t.goods.rows[g].basePrice ?? 1, v = w.markets.price[i] / (b > 0 ? b : 1);
    if (v > bv) { bv = v; best = g; }
  }
  if (best < 0) return false;
  walkPrice(env, s, best, 2, out);
  return true;
}

/**
 * walkUnrest(env, n, out) -> true when it walked. night 3: "The regime in … is in danger (unrest 47)" stopped at itself;
 * bible s.16 "Unrest in Jorosum ▲ 0.18 ← living standard ▼ 2.1 ← …". Walks national unrest → the state that adds most
 * (unrest × people) → its largest target term (core/politics/unrest.js targetParts, as explain unrest:<state> lists).
 */
function walkUnrest(env, n, out, sFixed = -1) {
  const { sim } = env, w = sim.world, t = sim.tables, P = w.politics;
  if ((n < 0 && sFixed < 0) || !P?.unrest) return false;
  const pin = politicsGather({ world: w, tables: t });
  // a state alert (strike, bread riot, secession vote) starts at its state
  let best = sFixed;
  if (best < 0) {
    const nId = t.nations.rows[n].id;
    out.links.push({ week: w.week, icon: 'unrest', label: `turmoil in ${nId}`, value: nationUnrest(w, pin, n), unit: 'qty', ref: `explain:unrest:${nId}` });
    let bv = -1;
    for (let s = 0; s < w.dims.nStates; s++) {
      if (w.states.nation[s] !== n) continue;
      const v = P.unrest[s] * stateN(w, s);
      if (v > bv) { bv = v; best = s; }
    }
  }
  if (best < 0) { out.stop = 'start'; return true; }
  const sId = t.states.rows[best].id;
  out.links.push({ week: w.week, icon: 'unrest', label: `turmoil in ${sId}`, value: P.unrest[best], unit: 'qty', ref: `explain:unrest:${sId}` });
  const tp = targetParts(w, t, pin, best, breadFlags(w, t, pin)[best]);
  const terms = [['Real wages below what people expect', 'coin', tp.Wg], ['Unemployment', 'worker', tp.J], ['Bread dear', 'grain', tp.B],
    ['Unhappy interest groups', 'ig', tp.A], ['Events', 'scroll', tp.S]].filter((x) => x[2] > 0).sort((a, b) => b[2] - a[2]);
  const sum = terms.reduce((a, x) => a + x[2], 0);
  if (terms.length) {
    out.links.push({ week: w.week, icon: terms[0][1], label: terms[0][0], value: terms[0][2], unit: 'qty', ref: `explain:unrest:${sId}` });
    for (const x of terms.slice(1)) if (sum > 0 && x[2] / sum >= ALSO_SHARE) out.also.push({ week: w.week, icon: x[1], label: x[0], value: x[2], unit: 'qty', ref: `explain:unrest:${sId}` });
  }
  out.stop = 'start';
  return true;
}

function walkAlert(env, a, out) {
  const { sim } = env, w = sim.world, t = sim.tables;
  // night 3: the alert record rides along so the drawer can say it in words (alerts.js alertInfo), not "Alert: bread-dear"
  const { info: _i, ...rec } = a;
  out.links.push({ week: a.week, icon: 'warning', label: `Alert: ${a.kind}`, value: null, unit: 'word', ref: `alert:${a.index}`, alert: rec });
  const n = a.nation != null ? nationIdx(t, a.nation) : -1;
  switch (a.kind) {
    case 'panic': case 'bank-failure': case 'strain':
      if (n >= 0 && w.banks) return walkConf(env, n, out);
      break;
    case 'tax-crisis':
      return walkRecords(env, out, ['bond'], ['issue'], 'scroll', (r) => `Bond issued (${r.actor?.id ?? ''})`, w.week - 52);
    case 'regime-danger': case 'revolution-brewing': case 'revolution': case 'general-strike':
      if (walkUnrest(env, n, out)) return out;
      break;
    case 'strike': case 'bread-riot': case 'secession-vote': {
      const s = a.state != null ? stateIdx(t, a.state) : -1;
      if (s >= 0 && walkUnrest(env, n, out, s)) return out;
      break;
    }
    case 'unemployment': case 'works-advice': {
      // night 3: these stopped at themselves; the jobless share and the state with the most jobless
      if (n < 0 || !w.households?.jobless) break;
      const nId = t.nations.rows[n].id;
      out.links.push({ week: w.week, icon: 'worker', label: `unemployed in ${nId}`, value: w.labour?.unemp?.[n] ?? a.amount ?? a.avg3 ?? null, unit: 'pct', ref: `explain:jobless:${nId}` });
      let best = -1, bv = 0;
      for (let s = 0; s < w.dims.nStates; s++) if (w.states.nation[s] === n && w.households.jobless[s] > bv) { bv = w.households.jobless[s]; best = s; }
      if (best >= 0) out.links.push({ week: w.week, icon: 'worker', label: `unemployed in ${t.states.rows[best].id}`, value: bv, unit: 'heads', ref: `explain:jobless:${t.states.rows[best].id}` });
      out.stop = 'start'; return out;
    }
    case 'famine': {
      const s = a.state != null ? stateIdx(t, a.state) : -1;
      if (s >= 0 && walkFed(env, s, a.fed ?? null, out)) return out;
      break;
    }
    case 'treasury-overdrawn': case 'forced-budget': {
      // night 3: these stopped at themselves; go on to this week's balance and its biggest spending line
      const fl = w.flows;
      if (n < 0 || !fl?.taxWeek || !fl?.spendWeek) break;
      const nId = t.nations.rows[n].id;
      let tax = 0, spend = 0, big = -1, bv = 0;
      for (let k = 0; k < N_TAX_SLOTS; k++) tax += fl.taxWeek[n * N_TAX_SLOTS + k] ?? 0;
      for (let l = 0; l < N_LINE; l++) { const x = fl.spendWeek[n * N_LINE + l] ?? 0; spend += x; if (x > bv) { bv = x; big = l; } }
      out.links.push({ week: w.week, icon: 'treasury', label: `This week's budget balance`, value: tax - spend, unit: 'money', ref: `explain:balance:${nId}` });
      if (big >= 0) out.links.push({ week: w.week, icon: 'coin', label: `Largest spending: ${LINE_LABEL[LINE_IDS[big]] ?? LINE_IDS[big]}`, value: -bv, unit: 'money', ref: `explain:spend:${nId}:${LINE_IDS[big]}` });
      return bondRecs(env, out, n, nId, 13);
    }
    case 'cholera': {
      // night 3: stopped at itself; on to the disease pressure there (and its parts), the slum share, and where it came from
      const s = a.state != null ? stateIdx(t, a.state) : -1;
      if (s < 0) break;
      const sId = t.states.rows[s].id;
      out.links.push({ week: a.week, icon: 'warning', label: `disease pressure in ${sId}`, value: a.pressure ?? null, unit: 'qty', ref: `explain:disease:${sId}` });
      if (a.slum_share != null) out.links.push({ week: a.week, icon: 'building', label: `city people in slums in ${sId}`, value: a.slum_share, unit: 'pct', ref: `explain:rent:${sId}` });
      if (a.source === 3 && Number.isInteger(a.from) && t.states.rows[a.from]) {
        const fId = t.states.rows[a.from].id;
        out.links.push({ week: a.week, icon: 'migration', label: `spread from ${fId}`, value: null, unit: 'word', ref: `explain:disease:${fId}` });
      }
      out.stop = 'event';
      return;
    }
    case 'plots-full': {
      // night 3: stopped at itself; the plots are full at PLOT_CAP x the state's farm land (core/labour/plots.js absorb),
      // so on to the people on plots against that room, then the jobless left over
      const s = a.state != null ? stateIdx(t, a.state) : -1;
      if (s < 0) break;
      const sId = t.states.rows[s].id;
      out.links.push({ week: w.week, icon: 'plot', label: `On subsistence farming in ${sId}: full`, value: w.households?.onPlotS?.[s] ?? null, unit: 'heads', ref: `explain:plots:${sId}` });
      out.links.push({ week: w.week, icon: 'worker', label: `unemployed in ${sId}`, value: w.households?.jobless?.[s] ?? null, unit: 'heads', ref: `explain:jobless:${sId}` });
      out.stop = 'start';
      return;
    }
    case 'servants-dismissed': {
      // night 3: stopped at itself; households hire servants from their pay, so on to the servants' wage and the jobless there
      const s = a.state != null ? stateIdx(t, a.state) : -1;
      if (s < 0) break;
      const sId = t.states.rows[s].id;
      const pS = t.professions?.rows?.findIndex((r) => r.id === 'servants') ?? -1, nP = t.professions?.rows?.length ?? 0;
      const wg = pS >= 0 ? w.labour?.wage?.[s * nP + pS] : null;
      out.links.push({ week: w.week, icon: 'coin', label: `servants' going wage in ${sId}`, value: wg ?? null, unit: wg != null ? 'money' : 'word', ref: `explain:wage:${sId}:servants` });
      out.links.push({ week: w.week, icon: 'worker', label: `unemployed in ${sId}`, value: w.households?.jobless?.[s] ?? null, unit: 'heads', ref: `explain:jobless:${sId}` });
      out.stop = 'event';
      return;
    }
    case 'debt-nearing': {
      if (n < 0) break;
      const nId = t.nations.rows[n].id;
      const d = w.nations.debt?.[n] ?? 0, oy = w.nations.outputYear?.[n] ?? 0;
      out.links.push({ week: w.week, icon: 'scroll', label: 'Debt against yearly output now', value: oy > 0 ? d / oy : null, unit: 'pct', ref: `explain:debt:${nId}` });
      return bondRecs(env, out, n, nId, 52);
    }
    case 'gold-drain': {
      const routes = (w.trade?.routes ?? []).filter((r) => r.flow > 0 && r.dst >= 0 && w.states.nation[r.dst] === n)
        .sort((x, y) => y.flow * (y.landed ?? 0) - x.flow * (x.landed ?? 0)).slice(0, 3);
      for (const r of routes) out.links.push({ week: w.week, icon: 'trade', label: `Imports of ${t.goods.rows[r.good].id}`, value: r.flow * (r.landed ?? 0), unit: 'money', ref: `explain:price:${t.states.rows[r.dst].id}:${t.goods.rows[r.good].id}` });
      out.stop = 'start'; return;
    }
    default:
      if (a.state != null && a.good != null) {
        const s = stateIdx(t, a.state), g = goodIdx(t, a.good);
        if (s >= 0 && g >= 0) return walkPrice(env, s, g, 1, out);
      }
      // night 3: a nation-wide good alert (bread-dear: "in N of your states") walks the price in the nation's dearest state
      if (a.state == null && a.good != null && n >= 0 && w.markets) {
        const g = goodIdx(t, a.good), nG = w.dims.nGoods, base = w.markets.base;
        let best = -1, bv = -Infinity;
        for (let s = 0; g >= 0 && s < w.dims.nStates; s++) {
          if (w.states.nation[s] !== n) continue;
          const b = base?.[s * nG + g] ?? base?.[g], v = w.markets.price[s * nG + g] / (b > 0 ? b : 1);
          if (v > bv) { bv = v; best = s; }
        }
        if (best >= 0) return walkPrice(env, best, g, 1, out);
      }
  }
  out.stop = 'event';
}

function walkExplain(env, id, out) {
  const { sim } = env, t = sim.tables;
  const [kind, ...args] = String(id).split(':');
  for (const fn of WATCH.get(kind) ?? []) { const r = fn(env, { kind, args, ref: `explain:${id}`, week: sim.world.week }); if (r) return Object.assign(out, r); }
  if (kind === 'price' && args.length >= 2) return walkPrice(env, stateIdx(t, args[0]), goodIdx(t, args[1]), 0, out);
  if (kind === 'conf' && sim.world.banks) return walkConf(env, nationIdx(t, args[0]), out);
  if (kind === 'fed' && args.length >= 1 && walkFed(env, stateIdx(t, args[0]), null, out)) return out;
  if (kind === 'unrest' && args.length >= 1 && t.nations.index?.has?.(args[0]) && walkUnrest(env, t.nations.index.get(args[0]), out)) return out;
  if (kind === 'buse') {
    const bd = sim.world.buildings.find((b) => b.id === args.join(':')) ?? sim.world.buildings[Number(args[0])];
    if (bd) {
      out.links.push({ week: sim.world.week, icon: 'gauge', label: `Use of ${bd.id}`, value: bd.run, unit: 'pct', ref: `explain:buse:${bd.id}` });
      const rec = reasonsOf(env, { kinds: ['produce'], acts: ['short'], from: sim.world.week - PRICE_WEEKS }).find((r) => r.actor?.id === bd.id);
      const g = rec?.target?.id != null ? goodIdx(t, rec.target.id) : -1;
      if (g >= 0) return walkPrice(env, bd.state, g, 1, out);
    }
  }
  out.links.push({ week: sim.world.week, icon: 'info', label: id, value: null, unit: 'word', ref: `explain:${id}` });
  out.stop = 'start';
}

/** whyTrail(env, ref) -> Why trail data (s.7). */
export function whyTrail(env, ref) {
  const out = { links: [], also: [], stop: 'start' };
  const r = typeof ref === 'object' && ref ? ref.ref : ref;
  const text = String(r ?? '');
  if (/^\d+$/.test(text) || text.startsWith('alert:')) {
    const a = env.hist?.alert(Number(text.replace('alert:', '')));
    if (!a) throw new Error(`why: alert ${text} is not held (history keeps the last 500)`);
    walkAlert(env, a, out);
  } else if (text.startsWith('explain:')) {
    walkExplain(env, text.slice(8), out);
  } else if (text.startsWith('reason:')) {
    const [, wk, i] = text.split(':');
    const rec = reasonByRef(env, Number(wk), Number(i));
    if (!rec) throw new Error(`why: reason ${text} is not held`);
    // night 3: the record itself rides along (the drawer names it as the log does: "set the bank rate to 3.5%", not
    // "central rate 0.04") with the named factors it was taken on (its `because`), in place of a bare one-line trail
    const link = recLink({ ...rec, i: Number(i) }, 'info', `${rec.kind} ${rec.act}`);
    link.rec = { week: rec.week, kind: rec.kind, act: rec.act, actor: rec.actor ?? null, target: rec.target ?? null, amount: rec.amount ?? null, where: rec.where ?? null, because: rec.because ?? null };
    out.links.push(link);
    out.because = (rec.because ?? []).filter((b) => b && b.factor != null).slice(0, 6).map((b) => ({ factor: String(b.factor), value: typeof b.value === 'number' ? b.value : null }));
    out.stop = isDecision(rec) ? 'decision' : 'event';
  } else throw new Error(`why: ref "${text}" (use an alert index, explain:<id> or reason:<week>:<i>)`);
  // night 3: the start (the alert or quantity asked about) stays on top; an older alert sorted below its own causes
  { const [head, ...rest] = out.links.slice(0, MAX_LINKS); out.links = head ? [head, ...rest.sort((a, b) => (b.week ?? 0) - (a.week ?? 0))] : []; }
  if (out.links.length >= MAX_LINKS && out.stop === 'start') out.stop = 'depth';
  return out;
}
