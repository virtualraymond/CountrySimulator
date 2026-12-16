// Simulation host: answers the worker protocol (worker/protocol.js) for one game.
// No DOM and no worker-only API: the same code runs inside worker/worker.js, on the main thread
// (fallback, via worker/client.js) and in Node tests.
//
// createHost({ post, schedule, now }) -> { handle(msg), state() }
//   post(msg, transfer)  : send a message out (worker: self.postMessage; fallback: in-page port)
//   schedule(fn, ms)     : run fn later (default setTimeout); returns a handle for cancel(handle)
//   cancel(handle)       : default clearTimeout
//   now()                : ms clock for the speed probe (default performance.now)

import { PROTOCOL_VERSION, IN, OUT } from './protocol.js';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { createLedger } from '../core/ledger.js';
import { dateOf } from '../core/state.js';

/** Snapshot of the world for the screens. Arrays are fresh copies so they can be transferred. */
export function buildSnapshot(sim, { reasons = [], timing = {} } = {}) {
  const w = sim.world;
  const price = Float64Array.from(w.markets.price);
  const stock = Float64Array.from(w.stocks.qty);
  const alerts = w.alerts.splice(0);
  return {
    type: OUT.SNAPSHOT,
    week: w.week,
    date: dateOf(w.week, w.startYear),
    arrays: { price, stock },
    alerts,
    reasons,
    timing,
  };
}

const transferOf = (snap) => [snap.arrays.price.buffer, snap.arrays.stock.buffer];

export function createHost({
  post,
  schedule = (fn, ms) => setTimeout(fn, ms),
  cancel = (h) => clearTimeout(h),
  now = () => performance.now(),
} = {}) {
  let sim = null;
  let ledger = null;
  let speed = 0;          // weeks per second; 0 = paused; Infinity = as fast as possible
  let timer = null;
  let seq = 0;
  let monthMs = 0;        // tick time summed over the current game month
  let lastMonthMs = null; // last finished game month
  let maxMonthMs = 0;

  const fail = (where, err) => {
    stop();
    post({ type: OUT.ERROR, where, message: String(err && err.message || err),
      week: sim ? sim.world.week : null, breaks: err && err.breaks });
  };

  function stop() {
    speed = 0;
    if (timer !== null) { cancel(timer); timer = null; }
  }

  /** Run one week, post its snapshot. Returns false on error. */
  function oneWeek() {
    let res;
    const t0 = now();
    try {
      res = runWeek(sim, { ledger });
    } catch (e) {
      fail('tick', e);
      return false;
    }
    const msWeek = now() - t0;
    monthMs += msWeek;
    const timing = { msWeek };
    if (res.date.monthEnd) {
      lastMonthMs = monthMs;
      maxMonthMs = Math.max(maxMonthMs, monthMs);
      monthMs = 0;
      timing.msMonth = lastMonthMs;
    }
    timing.lastMonthMs = lastMonthMs;
    timing.maxMonthMs = maxMonthMs;
    const snap = buildSnapshot(sim, { reasons: res.reasons, timing });
    post(snap, transferOf(snap));
    return true;
  }

  function loop() {
    timer = null;
    if (!sim || speed <= 0) return;
    if (!oneWeek()) return;
    const delay = Number.isFinite(speed) ? 1000 / speed : 0;
    timer = schedule(loop, delay);
  }

  async function init(msg) {
    stop();
    const { seed = '1', startYear, sources, checks = true } = msg;
    if (!Array.isArray(sources) || sources.length === 0) throw new Error('init: sources missing');
    const { tables, hash } = await loadTables(sources.map((s) => new URL(s)));
    sim = createSim({ tables, tablesHash: hash, seed, startYear });
    ledger = checks ? createLedger() : null;
    seq = 0; monthMs = 0; lastMonthMs = null; maxMonthMs = 0;
    const full = buildSnapshot(sim);
    post({
      type: OUT.READY, protocol: PROTOCOL_VERSION, tablesHash: hash, dims: sim.world.dims,
      week: sim.world.week, date: full.date, full,
      ids: {
        states: tables.states.rows.map((r) => r.id),
        nations: tables.nations.rows.map((r) => r.id),
        goods: tables.goods.rows.map((r) => r.id),
      },
    }, transferOf(full));
  }

  async function handle(msg) {
    try {
      switch (msg && msg.type) {
        case IN.INIT:
          await init(msg);
          return;
        case IN.COMMAND:
          if (!sim) throw new Error('command before init');
          sim.inbox.push({ ...msg.cmd, seq: seq++ });
          return;
        case IN.RUN: {
          if (!sim) throw new Error('run before init');
          const s = msg.speed === 'max' ? Infinity : Number(msg.speed) || 0;
          stop();
          speed = Math.max(0, s);
          if (speed > 0) timer = schedule(loop, 0);
          return;
        }
        case IN.STEP: {
          if (!sim) throw new Error('step before init');
          stop();
          const n = Math.max(1, Math.floor(Number(msg.weeks) || 1));
          for (let i = 0; i < n; i++) if (!oneWeek()) return;
          return;
        }
        case IN.DETAIL:
        case IN.SAVE:
        case IN.LOAD:
          // Phase 0: save envelope (saves/envelope.js) and detail screens are not written yet.
          post({ type: OUT.ERROR, where: msg.type, reqId: msg.reqId, message: `${msg.type}: not available yet`,
            week: sim ? sim.world.week : null });
          return;
        default:
          throw new Error(`unknown message type "${msg && msg.type}"`);
      }
    } catch (e) {
      fail(msg && msg.type || 'message', e);
    }
  }

  return {
    handle,
    /** For tests and the fallback: current speed and week. */
    state: () => ({ speed, running: speed > 0, week: sim ? sim.world.week : null }),
    get sim() { return sim; },
  };
}
