// Worker history (P9 U1; specs/P9-screens.md s.3.5). Host memory only, NOT saved (PROV): after a load the rings
// restart and sparklines say "since <date>". Fed from each snapshot's arrays before they are transferred.
//
//   createHistory({ dims, nServices }) -> hist
//   hist.push(snap)                      after every week (arrays still attached)
//   hist.series({ field, axis?, index | indices, weeks <= 52 }) -> { fromWeek, values: number[][] }
//   hist.reasons({ actor?, target?, kinds?, acts?, from?, where?: { from?, to? }, limit <= 200 }) -> records, newest first
//   hist.yearSpread(good) -> [{ year, max, min, median }] (month-end spreads, one slot per year, 64 slots)
//   hist.reasonAt(week, i) -> one record by its Why? ref (any ring), or null
//   hist.alert(i) / hist.alertList({ from }) -> alerts by history index (last 500; the Why? trail's alert refs)
//   hist.info() -> { weeks, fromWeek, fields, reasons, alerts, years }
//
// Building rings (UI rework step 2, docs/ledger/UI-REWORK.md "Costs and risks"): bProfit, bMade (output) and bEmp (staff) per
// building, 52 weeks each, as series({ field: 'bProfit', index: buildingIndex }). One Float32Array(52) per building and field,
// made at the building's first snapshot (weeks before it are null), so a building built mid-game still reads right.
// Good price, supply and demand are the 'price', 'supply', 'demand' rings above (index = state x nGoods + good).

import { TAX_IDS, LINE_IDS } from '../core/fiscal/consts.js';

export const WEEKS = 52;
export const YEARS = 64;
export const REASON_RING = 4000;
export const ALERT_RING = 500;
/**
 * Every reason kind but the loud ones is also kept in a ring of its own: trade alone writes about 4,000 reasons a week
 * and pushes everything else out of the main ring within days, so a one-kind query (bank phase, AI, profession moves,
 * disease, investment) reads its own ring and reaches back months.
 */
export const LOUD_KINDS = Object.freeze(['trade']);
export const KEPT_RING = 1000;
export const ROUTE_LAST = 20000;
/** Per-building weekly fields (snapshot arrays bProfit, bMade, bEmp: profit £/wk, output units/wk, staff). */
export const BUILDING_FIELDS = Object.freeze(['bProfit', 'bMade', 'bEmp']);

/** Weekly fields kept and their axis (C = state x good, SV = state x service, N = nation, S = state). */
export const HISTORY_FIELDS = Object.freeze({
  price: 'C', sPrice: 'SV', supply: 'C', demand: 'C', shippedIn: 'C',
  stockAll: 'C',   // all stocks of a good in a state: shelves and traders, input stocks, state stores (the Good screen's stock chart)
  outputYear: 'N',   // UI rework s.10: the top bar's GDP hover sparkline
  conf: 'N', treasury: 'N', bankRate: 'N', lendGrowth: 'N', debtRatio: 'N',
  ownersCash: 'N',   // Budget Assets: the Investment Pool's weekly change
  conGov: 'N', conPriv: 'N',   // construction paid a week by government and private sites (construction queue)
  // P4-P6 sparklines of the explain entries (p9-explain): absent before their phase -> NaN slots ('since' restarts)
  sOutput: 'S',   // UI rework s.10: state GDP a week (building sales less inputs), the State panel's GDP chart
  jobless: 'S', fed: 'S', unrest: 'S', rpWeek: 'N', standing: 'N', farmShare: 'N',
  // Budget tab "what changed": taxes by kind (5 taxes + tariffs) and spending by line, per nation (index n x width + k)
  taxWeek: 'NT', spendWeek: 'NL',
  // Workforce screen "wage ▲▼ a year" (bible screens s.12): wage a week by state x profession (index s x nProf + p)
  pWage: 'SP',
  pHead: 'SP',            // night 3: the workforce 'trend' column (bible s.12), heads per profession a year
  // Currency tab (bible s.9.5): vault metal ▲▼ this quarter; price level since 1836
  metalValue: 'N', priceLevel: 'N',
  // Interests screen (bible s.11 "clout over time"; the ring holds a year): voice per nation x interest (index n x nIG + g)
  voice: 'NI',
  // Overseas screen (bible s.8.1): each region's bullion purse, for its ▲▼ over a quarter
  osPurse: 'R',
  osPrice: 'RG',          // night 3 (bible s.8 buy/sell price charts per region): region x good, in gold
});

export function createHistory({ dims, nServices = 0, nProf = 0, nIG = 0, nRegions = 0 }) {
  const size = { C: dims.nStates * dims.nGoods, SV: dims.nStates * nServices, N: dims.nNations, S: dims.nStates,
    NT: dims.nNations * (TAX_IDS.length + 1), NL: dims.nNations * LINE_IDS.length, SP: dims.nStates * nProf, NI: dims.nNations * nIG, R: nRegions, RG: nRegions * dims.nGoods };
  const rings = {};
  const bRings = Object.fromEntries(BUILDING_FIELDS.map((f) => [f, []]));   // field -> [Float32Array(WEEKS) per building index]
  for (const [f, ax] of Object.entries(HISTORY_FIELDS)) rings[f] = { ax, w: size[ax], data: new Float32Array(size[ax] * WEEKS), has: false };
  let count = 0, lastWeek = -1;           // weeks pushed; week of the newest slot
  const reasons = new Array(REASON_RING);
  let rHead = 0, rCount = 0;
  const kept = new Map();   // kind -> { ring, head, count } (created at the kind's first reason)
  // night 3: trade fills the main ring in about a week, so each route's newest trade reason is also kept here
  // ('good|from|to' -> record; at most ROUTE_LAST routes, the least recently moved dropped first)
  const routeLast = new Map();
  const alerts = new Array(ALERT_RING);
  let aCount = 0;                         // alerts ever pushed: alert index i lives at slot i % ALERT_RING
  const years = new Map();                // year -> { good: {max, min, median} } (last month end of the year wins)
  const farmYears = new Map();            // year -> farmShare per nation (last month end of the year wins; "Leaving the land")
  const leanYears = new Map();            // year -> lean (nation x profession x interest) (bible s.11 'leaning drift per profession')
  const voiceYears = new Map();           // year -> voice (nation x interest) (bible s.11 "clout over 20 years"; last month end wins)
  const verdictYears = new Map();         // year -> { v: verdict (nation x 6 measures), t: verdictTotal } (bible s.19.1 "▲▼ over 5 years"; scored years only)

  function valuesOf(snap, f) {
    const a = snap.arrays;
    if (f === 'debtRatio') {
      if (!a.debt || !a.outputYear) return null;
      const o = new Float64Array(a.debt.length);
      for (let n = 0; n < o.length; n++) o[n] = a.outputYear[n] > 0 ? a.debt[n] / a.outputYear[n] : NaN;
      return o;
    }
    if (f === 'stockAll') {
      if (!a.stock) return null;
      const o = Float64Array.from(a.stock);
      for (let i = 0; i < o.length; i++) o[i] += (a.inStock?.[i] ?? 0) + (a.store?.[i] ?? 0);
      return o;
    }
    return a[f] ?? null;
  }

  // UI history follows the project itself through queue moves and compaction.
  // Like the price charts it starts afresh on load. Never write to the saved site.
  const projectWork = new WeakMap();
  return {
    projectWork(site) { return projectWork.get(site); },
    push(snap, sites = []) {
      for (const site of sites) {
        if (site.done || site.abandoned || !site.age) continue;
        const recent = projectWork.get(site) ?? [];
        if (recent.length === 4) recent.shift();
        recent.push(site.cpLast ?? 0);
        projectWork.set(site, recent);
      }
      const slot = count % WEEKS;
      for (const [f, r] of Object.entries(rings)) {
        const v = valuesOf(snap, f);
        if (!v || v.length !== r.w) { r.data.fill(NaN, slot * r.w, slot * r.w + r.w); continue; }
        r.data.set(v, slot * r.w); r.has = true;
      }
      for (const f of BUILDING_FIELDS) {
        const v = snap.arrays?.[f], R = bRings[f];
        if (v) while (R.length < v.length) R.push(new Float32Array(WEEKS).fill(NaN));
        for (let i = 0; i < R.length; i++) R[i][slot] = v && i < v.length ? v[i] : NaN;
      }
      count++; lastWeek = snap.week;
      // A live Map iterator skips deleted keys and sees reinsertions at the end.
      // Advance once per eviction instead of rescanning deleted slots from the start.
      const oldestRoute = routeLast.keys();
      (snap.reasons ?? []).forEach((rec, k) => { reasons[rHead] = { ...rec, i: k };   // i = index in its week (why refs reason:<week>:<i>)
        rHead = (rHead + 1) % REASON_RING; if (rCount < REASON_RING) rCount++;
        let K = kept.get(rec.kind);
        if (!K && rec.kind && !LOUD_KINDS.includes(rec.kind)) { K = { ring: new Array(KEPT_RING), head: 0, count: 0 }; kept.set(rec.kind, K); }
        if (K) { K.ring[K.head] = reasons[(rHead - 1 + REASON_RING) % REASON_RING]; K.head = (K.head + 1) % KEPT_RING; if (K.count < KEPT_RING) K.count++; }
        if (rec.kind === 'trade' && rec.where && rec.target) {
          const rk = `${rec.target.id}|${rec.where.from}|${rec.where.to}`;
          routeLast.delete(rk); routeLast.set(rk, reasons[(rHead - 1 + REASON_RING) % REASON_RING]);
          if (routeLast.size > ROUTE_LAST) routeLast.delete(oldestRoute.next().value);
        } });
      for (const a of snap.alerts ?? []) { alerts[aCount % ALERT_RING] = { index: aCount, ...a }; aCount++; }
      if (snap.month && snap.date && snap.arrays?.farmShare) {
        farmYears.set(snap.date.year, Array.from(snap.arrays.farmShare));
        if (farmYears.size > YEARS) farmYears.delete(farmYears.keys().next().value);
      }
      if (snap.month && snap.date && snap.arrays?.voice && nIG > 0) {
        voiceYears.set(snap.date.year, Array.from(snap.arrays.voice));
        if (voiceYears.size > YEARS) voiceYears.delete(voiceYears.keys().next().value);
      }
      if (snap.month && snap.date && snap.arrays?.lean) {
        leanYears.set(snap.date.year, Array.from(snap.arrays.lean));
        if (leanYears.size > YEARS) leanYears.delete(leanYears.keys().next().value);
      }
      if (snap.month && snap.date && snap.arrays?.verdict && (snap.week ?? 0) >= 52) {
        verdictYears.set(snap.date.year, { v: Array.from(snap.arrays.verdict), t: Array.from(snap.arrays.verdictTotal ?? []) });
        if (verdictYears.size > YEARS) verdictYears.delete(verdictYears.keys().next().value);
      }
      if (snap.month?.spread && snap.date) {
        years.set(snap.date.year, snap.month.spread);
        if (years.size > YEARS) years.delete(years.keys().next().value);
      }
    },

    /** series: values[k][j] = value of index k at week fromWeek + j (oldest first). */
    series({ field, index, indices, weeks = WEEKS } = {}) {
      const br = bRings[field];
      const r = br ? { w: br.length } : rings[field];
      if (!r) throw new Error(`series: no history for "${field}" (kept: ${Object.keys(rings).join(', ')})`);
      const want = Math.max(1, Math.min(WEEKS, Math.floor(weeks) || WEEKS));
      const held = Math.min(count, WEEKS, want);
      const list = indices ?? [index ?? 0];
      const values = list.map((k) => {
        if (!(k >= 0 && k < r.w)) throw new Error(`series ${field}: index ${k} outside 0..${r.w - 1}`);
        const out = new Array(held);
        for (let j = 0; j < held; j++) {
          const slot = (count - held + j) % WEEKS;
          const v = br ? br[k][slot] : r.data[slot * r.w + k];
          out[j] = Number.isFinite(v) ? v : null;
        }
        return out;
      });
      return { field, fromWeek: lastWeek - held + 1, values };
    },

    reasons({ actor, target, kinds, acts, from, where, limit = 200 } = {}) {
      if (where?.from != null && where?.to != null && target?.id != null && kinds?.length === 1 && kinds[0] === 'trade') {   // one route: its kept newest record
        const r = routeLast.get(`${target.id}|${where.from}|${where.to}`);
        return r && !(from != null && r.week < from) && !(acts && !acts.includes(r.act)) && !(actor?.id != null && r.actor?.id !== actor.id) ? [r] : [];
      }
      const lim = Math.max(1, Math.min(200, limit | 0 || 200));
      const keep = (rec) => !(kinds && !kinds.includes(rec.kind)) && !(acts && !acts.includes(rec.act))
        && !(actor && !(rec.actor && (actor.type == null || rec.actor.type === actor.type) && (actor.id == null || rec.actor.id === actor.id)))
        && !(target && !(rec.target && (target.type == null || rec.target.type === target.type) && (target.id == null || rec.target.id === target.id)))
        && !(where && !(rec.where && (where.from == null || rec.where.from === where.from) && (where.to == null || rec.where.to === where.to)));
      const scan = (ring, head, n, size, out) => {   // newest first; stops at `from` or at the limit
        for (let i = 0; i < n && out.length < lim; i++) {
          const rec = ring[(head - 1 - i + size) % size];
          if (from != null && rec.week < from) break;
          if (keep(rec)) out.push(rec);
        }
        return out;
      };
      // kinds named and none of them loud: read each kind's own ring (longer reach than the main ring), newest first
      if (kinds?.length && !kinds.some((k) => LOUD_KINDS.includes(k))) {
        const all = [];
        for (const k of kinds) { const K = kept.get(k); if (K) scan(K.ring, K.head, K.count, KEPT_RING, []).forEach((r) => all.push(r)); }
        return all.sort((a, b) => (b.week - a.week) || ((b.i ?? 0) - (a.i ?? 0))).slice(0, lim);
      }
      // no kinds (or a loud one) named: the loud kinds from the main ring, every other kind from its own ring
      const all = scan(reasons, rHead, rCount, REASON_RING, []).filter((r) => LOUD_KINDS.includes(r.kind) || !kept.has(r.kind));
      for (const [k, K] of kept) if (!kinds || kinds.includes(k)) scan(K.ring, K.head, K.count, KEPT_RING, []).forEach((r) => all.push(r));
      return all.sort((a, b) => (b.week - a.week) || ((b.i ?? 0) - (a.i ?? 0))).slice(0, lim);
    },

    /**
     * reasonAt(week, i) -> the record with that week and index from any ring, or null (night 3: a Why? ref looked only
     * at the newest 200 records, so once trade's ~4,000 a week passed it, a record on the Why? page was "not held").
     */
    reasonAt(week, i) {
      const find = (ring, head, n, size) => {
        for (let k = 0; k < n; k++) { const rec = ring[(head - 1 - k + size) % size]; if (rec.week < week) return null; if (rec.week === week && rec.i === i) return rec; }
        return null;
      };
      for (const [, K] of kept) { const r = find(K.ring, K.head, K.count, KEPT_RING); if (r) return r; }
      return find(reasons, rHead, rCount, REASON_RING);
    },

    /** alert(i) -> the alert with history index i (null once it has left the ring). */
    alert(i) {
      if (!(i >= 0 && i < aCount && i >= aCount - ALERT_RING)) return null;
      return alerts[i % ALERT_RING];
    },

    /** alertList({ from? }) -> alerts held, oldest first (each with its history index). */
    alertList({ from = 0 } = {}) {
      const out = [];
      for (let i = Math.max(from, aCount - ALERT_RING, 0); i < aCount; i++) out.push(alerts[i % ALERT_RING]);
      return out;
    },

    /** yearLean(n, size) -> [{ year, v }]: nation n's leanings (size = professions x interests, %) at each year's last month end. */
    yearLean(n, size) {
      const out = [];
      for (const [year, a] of leanYears) if (size > 0 && a.length >= (n + 1) * size) out.push({ year, v: a.slice(n * size, n * size + size) });
      return out;
    },

    /** yearVoice(n) -> [{ year, v: [voice per interest] }]: nation n's Interest voice at each year's last month end (64 years). */
    yearVoice(n) {
      const out = [];
      for (const [year, a] of voiceYears) if (a.length >= (n + 1) * nIG) out.push({ year, v: a.slice(n * nIG, n * nIG + nIG) });
      return out;
    },

    /** yearVerdict(n) -> [{ year, m: [6 measures], total }]: nation n's Verdict at each scored year's last month end. */
    yearVerdict(n) {
      const out = [];
      for (const [year, { v, t }] of verdictYears) if (v.length >= (n + 1) * 6) out.push({ year, m: v.slice(n * 6, n * 6 + 6), total: t[n] ?? null });
      return out;
    },

    /** yearFarm(n) -> [{ year, v }]: nation n's farm-worker share at each year's last month end (64 years). */
    yearFarm(n) {
      const out = [];
      for (const [year, a] of farmYears) if (Number.isFinite(a[n])) out.push({ year, v: a[n] });
      return out;
    },

    yearSpread(good) {
      const out = [];
      for (const [year, sp] of years) if (sp[good]) out.push({ year, ...sp[good] });
      return out;
    },

    info() {
      return { weeks: Math.min(count, WEEKS), fromWeek: count ? lastWeek - Math.min(count, WEEKS) + 1 : null,
        fields: [...Object.keys(rings), ...BUILDING_FIELDS], reasons: rCount, alerts: aCount, years: years.size };
    },
  };
}
