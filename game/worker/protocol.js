// Worker message protocol (shared by worker/worker.js, the main-thread fallback and ui/).
// Every message is a plain object { type, ... }. Typed arrays in snapshots are sent as transferables.
// Full description: ARCHITECTURE.md s.8 and specs/P9-screens.md s.2 (protocol 2).

export const PROTOCOL_VERSION = 2;

// Main thread -> worker
export const IN = Object.freeze({
  INIT: 'init',       // { seed, startYear, sources: [tablesUrl, mapUrl], nation?, envelope?, checks?, reasons?: 'all' } -> READY
  COMMAND: 'command', // { cmd: { kind, nation, args } }  queued, applied at the start of the next week
  RUN: 'run',         // { speed }  weeks per second, 0 = paused
  STEP: 'step',       // { weeks }  run this many weeks now, then pause
  DETAIL: 'detail',   // { what, id, args, reqId }  answered between weeks, in arrival order (at most 20 queued) -> DETAIL
  SAVE: 'save',       // { reqId }  -> SAVED
  LOAD: 'load',       // { envelope }  -> READY or ERROR
});

// Worker -> main thread
export const OUT = Object.freeze({
  READY: 'ready',       // { protocol, tablesHash, dims, week, date, full, me, static, month, history, ids, ... }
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
