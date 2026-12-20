// Worker message protocol (shared by worker/worker.js, the main-thread fallback and ui/).
// Every message is a plain object { type, ... }. Typed arrays in snapshots are sent as transferables.
// Full description: ARCHITECTURE.md s.8 and specs/P9-screens.md s.2 (protocol 2).

export const PROTOCOL_VERSION = 2;

// Opt-in weekly transport for client.js. A large map sends over 100,000 routes.
// Transfer numeric data and mode indices without cloning each record and path.
// Readers get the ordinary array, built once if a screen actually asks for it.
const ROUTE_WIDTH = 16;
export function packRoutes(routes, modeIds) {
  let steps = 0;
  for (const r of routes) {
    // Older saves can omit fields. Preserve undefined instead of converting it to NaN.
    if (typeof r.nation !== 'number' || typeof r.good !== 'number' || typeof r.src !== 'number' ||
        typeof r.dst !== 'number' || typeof r.flow !== 'number' || typeof r.target !== 'number' ||
        typeof r.order !== 'number' || typeof r.bought !== 'number' || typeof r.margin !== 'number' ||
        typeof r.landed !== 'number') return null;
    steps += r.modes?.length ?? 0;
  }
  const values = new Float64Array(routes.length * ROUTE_WIDTH), modes = new Uint8Array(steps);
  const keys = [], blocked = [];
  let j = 0, m = 0;
  for (const r of routes) {
    keys.push(r.key);
    if (r.blocked != null) blocked.push([keys.length - 1, r.blocked]);
    values[j++] = r.nation; values[j++] = r.good; values[j++] = r.src; values[j++] = r.dst;
    values[j++] = r.flow; values[j++] = r.target; values[j++] = r.order; values[j++] = r.bought;
    values[j++] = r.avg ?? 0; values[j++] = r.margin; values[j++] = r.landed; values[j++] = r.freightUnit ?? 0;
    values[j++] = r.tariff > 0 && r.border > 0 ? r.tariff * r.border : 0;
    values[j++] = r.sea ? 1 : 0;
    values[j++] = m;
    for (const mode of r.modes ?? []) modes[m++] = modeIds[mode] == null ? 255 : mode;
    values[j++] = m;
  }
  return { values, modes, keys, modeIds, blocked };
}

export function receiveRoutes(trade) {
  if (!trade?.routes || Array.isArray(trade.routes)) return;
  const { values: v, modes, keys, modeIds, blocked } = trade.routes;
  Object.defineProperty(trade, 'routes', { enumerable: true, configurable: true, get() {
    const rows = keys.map((key, i) => {
      const j = i * ROUTE_WIDTH, path = [];
      for (let k = v[j + 14]; k < v[j + 15]; k++) path.push(modeIds[modes[k]] ?? '?');
      return {
        key, nation: v[j], good: v[j + 1], src: v[j + 2], dst: v[j + 3],
        flow: v[j + 4], target: v[j + 5], order: v[j + 6], bought: v[j + 7], shipped: v[j + 8],
        margin: v[j + 9], landed: v[j + 10], freight: v[j + 11], tariffUnit: v[j + 12],
        modes: path, sea: v[j + 13], blocked: null,
      };
    });
    for (const [i, code] of blocked) rows[i].blocked = code;
    Object.defineProperty(trade, 'routes', { value: rows, writable: true, configurable: true, enumerable: true });
    return rows;
  } });
}

// Main thread -> worker
export const IN = Object.freeze({
  INIT: 'init',       // { seed, startYear, sources: [tablesUrl, mapUrl], nation?, envelope?, checks?, reasons?: 'all' } -> READY
  COMMAND: 'command', // { cmd: { kind, nation, args } }  queued, applied at the start of the next week
  RUN: 'run',         // { speed, daily? }  weeks per second, 0 = paused
  DAY: 'day',         // advance one calendar day and pause
  STEP: 'step',       // { weeks }  run this many weeks now, then pause
  DETAIL: 'detail',   // { what, id, args, reqId }  answered between weeks, in arrival order (at most 20 queued) -> DETAIL
  SAVE: 'save',       // { reqId }  -> SAVED
  LOAD: 'load',       // { envelope }  -> READY or ERROR
});

// Worker -> main thread
export const OUT = Object.freeze({
  READY: 'ready',       // { protocol, tablesHash, dims, week, date, full, me, static, month, history, ids, ... }
  SETTLING: 'settling', // { week, stage, monthEnd } progress only, never a partial snapshot
  DAY: 'day',           // { week, dayOfWeek, sizes } zero-based, no economic snapshot
  SNAPSHOT: 'snapshot', // { week, date, arrays, cont, alerts, reasons, timing, month? (month end), lists? (on change) }
  DETAIL: 'detail',     // { reqId, what, id, data }
  SAVED: 'saved',       // { reqId, envelope }
  ERROR: 'error',       // { message, where, week, reqId?, breaks? }  ledger breaks carry their Break[]
});

/** Detail kinds answered by worker/detail.js (P9 s.4). */
export const DETAIL_KINDS = Object.freeze(['explain', 'why', 'series', 'overlay', 'building', 'state', 'route',
  'preview', 'tech', 'reasons', 'buildPlan', 'worksQueue', 'hhbuy', 'lawpreview', 'socialSecurity', 'agreements', 'savings', 'tradeDesk', 'emigration', 'losses', 'historyCheck', 'overseasPrices', 'overseas', 'claims', 'debtsWith', 'levies', 'schools', 'workplace', 'health', 'police', 'home_affairs', 'bureaucracy', 'campaignOdds', 'depeasant', 'famine', 'foodsec', 'problems', 'orders', 'movements']);

/** Most detail requests held at once; older ones are dropped with an error 'busy'. */
export const DETAIL_QUEUE_MAX = 20;
