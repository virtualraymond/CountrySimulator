// Worker history (P9 U1; specs/P9-screens.md s.3.5). Host memory only, NOT saved (PROV): after a load the rings
// restart and sparklines say "since <date>". Fed from each snapshot's arrays before they are transferred.
//
//   createHistory({ dims, nServices }) -> hist
//   hist.push(snap)                      after every week (arrays still attached)
//   hist.series({ field, axis?, index | indices, weeks <= 52 }) -> { fromWeek, values: number[][] }
//   hist.reasons({ actor?, target?, kinds?, acts?, from?, limit <= 200 }) -> records, newest first
//   hist.yearSpread(good) -> [{ year, max, min, median }] (month-end spreads, one slot per year, 64 slots)
//   hist.alert(i) / hist.alertList({ from }) -> alerts by history index (last 500; the Why? trail's alert refs)
//   hist.info() -> { weeks, fromWeek, fields, reasons, alerts, years }

export const WEEKS = 52;
export const YEARS = 64;
export const REASON_RING = 4000;
export const ALERT_RING = 500;

/** Weekly fields kept and their axis (C = state x good, SV = state x service, N = nation, S = state). */
export const HISTORY_FIELDS = Object.freeze({
  price: 'C', sPrice: 'SV', supply: 'C', demand: 'C', shippedIn: 'C',
  conf: 'N', treasury: 'N', bankRate: 'N', lendGrowth: 'N', debtRatio: 'N',
  // P4-P6 sparklines of the explain entries (p9-explain): absent before their phase -> NaN slots ('since' restarts)
  jobless: 'S', fed: 'S', unrest: 'S', rpWeek: 'N', standing: 'N',
});

export function createHistory({ dims, nServices = 0 }) {
  const size = { C: dims.nStates * dims.nGoods, SV: dims.nStates * nServices, N: dims.nNations, S: dims.nStates };
  const rings = {};
  for (const [f, ax] of Object.entries(HISTORY_FIELDS)) rings[f] = { ax, w: size[ax], data: new Float32Array(size[ax] * WEEKS), has: false };
  let count = 0, lastWeek = -1;           // weeks pushed; week of the newest slot
  const reasons = new Array(REASON_RING);
  let rHead = 0, rCount = 0;
  const alerts = new Array(ALERT_RING);
  let aCount = 0;                         // alerts ever pushed: alert index i lives at slot i % ALERT_RING
  const years = new Map();                // year -> { good: {max, min, median} } (last month end of the year wins)

  function valuesOf(snap, f) {
    const a = snap.arrays;
    if (f === 'debtRatio') {
      if (!a.debt || !a.outputYear) return null;
      const o = new Float64Array(a.debt.length);
      for (let n = 0; n < o.length; n++) o[n] = a.outputYear[n] > 0 ? a.debt[n] / a.outputYear[n] : NaN;
      return o;
    }
    return a[f] ?? null;
  }

  return {
    push(snap) {
      const slot = count % WEEKS;
      for (const [f, r] of Object.entries(rings)) {
        const v = valuesOf(snap, f);
        if (!v || v.length !== r.w) { r.data.fill(NaN, slot * r.w, slot * r.w + r.w); continue; }
        r.data.set(v, slot * r.w); r.has = true;
      }
      count++; lastWeek = snap.week;
      (snap.reasons ?? []).forEach((rec, k) => { reasons[rHead] = { ...rec, i: k };   // i = index in its week (why refs reason:<week>:<i>)
        rHead = (rHead + 1) % REASON_RING; if (rCount < REASON_RING) rCount++; });
      for (const a of snap.alerts ?? []) { alerts[aCount % ALERT_RING] = { index: aCount, ...a }; aCount++; }
      if (snap.month?.spread && snap.date) {
        years.set(snap.date.year, snap.month.spread);
        if (years.size > YEARS) years.delete(years.keys().next().value);
      }
    },

    /** series: values[k][j] = value of index k at week fromWeek + j (oldest first). */
    series({ field, index, indices, weeks = WEEKS } = {}) {
      const r = rings[field];
      if (!r) throw new Error(`series: no history for "${field}" (kept: ${Object.keys(rings).join(', ')})`);
      const want = Math.max(1, Math.min(WEEKS, Math.floor(weeks) || WEEKS));
      const held = Math.min(count, WEEKS, want);
      const list = indices ?? [index ?? 0];
      const values = list.map((k) => {
        if (!(k >= 0 && k < r.w)) throw new Error(`series ${field}: index ${k} outside 0..${r.w - 1}`);
        const out = new Array(held);
        for (let j = 0; j < held; j++) {
          const slot = (count - held + j) % WEEKS;
          const v = r.data[slot * r.w + k];
          out[j] = Number.isFinite(v) ? v : null;
        }
        return out;
      });
      return { field, fromWeek: lastWeek - held + 1, values };
    },

    reasons({ actor, target, kinds, acts, from, limit = 200 } = {}) {
      const lim = Math.max(1, Math.min(200, limit | 0 || 200));
      const out = [];
      for (let i = 0; i < rCount && out.length < lim; i++) {
        const rec = reasons[(rHead - 1 - i + REASON_RING) % REASON_RING];
        if (from != null && rec.week < from) break;
        if (kinds && !kinds.includes(rec.kind)) continue;
        if (acts && !acts.includes(rec.act)) continue;
        if (actor && !(rec.actor && (actor.type == null || rec.actor.type === actor.type) && (actor.id == null || rec.actor.id === actor.id))) continue;
        if (target && !(rec.target && (target.type == null || rec.target.type === target.type) && (target.id == null || rec.target.id === target.id))) continue;
        out.push(rec);
      }
      return out;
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

    yearSpread(good) {
      const out = [];
      for (const [year, sp] of years) if (sp[good]) out.push({ year, ...sp[good] });
      return out;
    },

    info() {
      return { weeks: Math.min(count, WEEKS), fromWeek: count ? lastWeek - Math.min(count, WEEKS) + 1 : null,
        fields: Object.keys(rings), reasons: rCount, alerts: aCount, years: years.size };
    },
  };
}
