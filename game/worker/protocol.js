// Worker message protocol (shared by worker/sim.worker.js, the main-thread fallback and ui/).
// Every message is a plain object { type, ... }. Typed arrays in snapshots are sent as transferables.
// Full description: ARCHITECTURE.md, "Worker message protocol".

export const PROTOCOL_VERSION = 1;

// Main thread -> worker
export const IN = Object.freeze({
  INIT: 'init',       // { seed, startYear, sources: [tablesUrl, mapUrl] }      -> READY
  COMMAND: 'command', // { cmd: { kind, nation, args } }  queued, applied at the start of the next week
  RUN: 'run',         // { speed }  weeks per second, 0 = paused
  STEP: 'step',       // { weeks }  run this many weeks now, then pause
  DETAIL: 'detail',   // { what, id, reqId }  full detail for one screen (Why? trail, building page) -> DETAIL
  SAVE: 'save',       // { reqId }  -> SAVED
  LOAD: 'load',       // { envelope }  -> READY or ERROR
});

// Worker -> main thread
export const OUT = Object.freeze({
  READY: 'ready',       // { protocol, tablesHash, dims, week, date, full }  full = first full snapshot
  SNAPSHOT: 'snapshot', // { week, date, arrays: { price, stock, ... }, alerts, reasons, timing: { msWeek } }
  DETAIL: 'detail',     // { reqId, what, id, data }
  SAVED: 'saved',       // { reqId, envelope }
  ERROR: 'error',       // { message, where, week, breaks? }  ledger breaks carry their Break[]
});
