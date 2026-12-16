// Why? trail (P9 U1; specs/P9-screens.md s.7). Read-only on the world; walks the worker history (rings and the
// reason ring) from an effect back to its cause.
//
//   whyTrail(env, ref) -> { links: [{ week, icon, label, value, unit, ref }], also: [...], stop }
//     ref: alert index in history (number or 'alert:<i>'), 'explain:<id>', or 'reason:<week>:<i>'
//     newest first, at most 5 links; stop = 'event' | 'decision' | 'law' | 'start' | 'depth'
//   registerWatch(id, fn): later phases add contributors: fn(env, start) -> { links, also, stop } | null
//     (start = { kind, args, ref, week }); tried before the built-in rules for the same kind.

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
  return (env.hist?.reasons({ from: week, limit: 200 }) ?? []).find((r) => r.week === week && r.i === i) ?? null;
}

/** walkPrice(env, s, g, depth) -> trail from a price change (4 weeks). */
function walkPrice(env, s, g, depth, out) {
  const { sim, hist } = env, w = sim.world, t = sim.tables, nG = w.dims.nGoods, i = s * nG + g;
  const sId = t.states.rows[s].id, gId = t.goods.rows[g].id;
  out.links.push({ week: w.week, icon: `g-${gId}`, label: `${gId} price in ${sId}`, value: w.markets.price[i], unit: 'money', ref: `explain:price:${sId}:${gId}` });
  if (depth >= MAX_LINKS) { out.stop = 'depth'; return; }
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
  if (dIn < 0 && Math.abs(dIn) >= Math.abs(dMade)) {
    const rec = reasonsOf(env, { kinds: ['trade'], from }).find((r) => ['stop', 'cut', 'blocked'].includes(r.act)
      && r.target?.id === gId && (r.where?.to === sId));
    if (rec) { out.links.push(recLink(rec, rec.act === 'blocked' ? 'barred-gate' : 'trade', `Imports ${rec.act}`)); out.stop = rec.act === 'blocked' ? 'decision' : 'event'; return; }
    out.links.push({ week: w.week, icon: 'trade', label: 'Less shipped in', value: dIn, unit: 'qty', ref: null });
    out.stop = 'start'; return;
  }
  const bIdx = w.buildings.findIndex((b) => b.state === s && reasonsOf(env, { kinds: ['produce', 'decay'], from })
    .some((r) => r.actor?.id === b.id && (r.kind === 'decay' || r.act === 'cut' || r.act === 'short')));
  if (bIdx < 0) { out.links.push({ week: w.week, icon: 'gear-short', label: 'Less made here', value: dMade, unit: 'qty', ref: null }); out.stop = 'start'; return; }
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

function walkAlert(env, a, out) {
  const { sim } = env, w = sim.world, t = sim.tables;
  out.links.push({ week: a.week, icon: 'warning', label: `Alert: ${a.kind}`, value: null, unit: 'word', ref: `alert:${a.index}` });
  const n = a.nation != null ? nationIdx(t, a.nation) : -1;
  switch (a.kind) {
    case 'panic': case 'bank-failure': case 'strain':
      if (n >= 0 && w.banks) return walkConf(env, n, out);
      break;
    case 'tax-crisis':
      return walkRecords(env, out, ['bond'], ['issue'], 'scroll', (r) => `Bond issued (${r.actor?.id ?? ''})`, w.week - 52);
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
  }
  out.stop = 'event';
}

function walkExplain(env, id, out) {
  const { sim } = env, t = sim.tables;
  const [kind, ...args] = String(id).split(':');
  for (const fn of WATCH.get(kind) ?? []) { const r = fn(env, { kind, args, ref: `explain:${id}`, week: sim.world.week }); if (r) return Object.assign(out, r); }
  if (kind === 'price' && args.length >= 2) return walkPrice(env, stateIdx(t, args[0]), goodIdx(t, args[1]), 0, out);
  if (kind === 'conf' && sim.world.banks) return walkConf(env, nationIdx(t, args[0]), out);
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
    out.links.push(recLink({ ...rec, i: Number(i) }, 'info', `${rec.kind} ${rec.act}`));
    out.stop = isDecision(rec) ? 'decision' : 'event';
  } else throw new Error(`why: ref "${text}" (use an alert index, explain:<id> or reason:<week>:<i>)`);
  out.links = out.links.slice(0, MAX_LINKS).sort((a, b) => (b.week ?? 0) - (a.week ?? 0));
  if (out.links.length >= MAX_LINKS && out.stop === 'start') out.stop = 'depth';
  return out;
}
