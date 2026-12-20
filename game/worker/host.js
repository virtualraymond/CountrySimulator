// Simulation host: answers the worker protocol (worker/protocol.js, protocol 2) for one game.
// No DOM and no worker-only API: the same code runs inside worker/worker.js, on the main thread
// (fallback, via worker/client.js) and in Node tests.
//
// createHost({ post, schedule, now }) -> { handle(msg), state(), flush(), sim, history }
//   post(msg, transfer)  : send a message out (worker: self.postMessage; fallback: in-page port)
//   schedule(fn, ms)     : run fn later (default setTimeout); returns a handle for cancel(handle)
//   cancel(handle)       : default clearTimeout
//   now()                : ms clock for the speed probe (default performance.now)
//   warmWeeks            : weeks of a throwaway game run once, at the first INIT, before the real game is made
//                          (default 0; worker.js: WARM_WEEKS). Speed only: the JavaScript engine compiles the weekly
//                          code there, so the player's first months do not run on cold code (P10 speed: months 1-3
//                          took up to ~350 ms, steady ~105-130). The throwaway game is a separate sim (own world, own
//                          rng); nothing of it is kept, so the real game is the same with or without it.
//   warmGames            : how many such throwaway games, one after the other (default 1; worker.js: WARM_GAMES). P10
//                          speed-cold: the engine drops part of its compiled code when a new game's world is made; a
//                          second throwaway game takes that hit, so the player's game starts on settled code (months
//                          1-3 about 166 / 135 / 159 ms with one game of 8 weeks, about 126 / 133 / 126 with two; Node).
//
// The host only reads the world between weeks (P9 R3): snapshots (worker/snapshot.js), history (worker/history.js,
// not saved) and detail replies (worker/detail.js) never write it, never draw from sim.rng. The one exception is
// the alert drain (ARCHITECTURE s.3): alerts are outside hashWorld.

import { PROTOCOL_VERSION, IN, OUT, DETAIL_QUEUE_MAX } from './protocol.js';
import { loadTables } from '../data/load.js';
import { offerPacket, splitOffers } from '../core/trade/traders.js';
import { createSim, runInterimDay, runWeek, runWeekDays, COMMAND_HANDLERS } from '../core/tick.js';
import { restoreRng } from '../core/rng.js';
import { ordersTally } from './orders.js';
import { createLedger } from '../core/ledger.js';
import { PHASE2_CHECKS } from '../core/trade/checks.js';
import { PHASE3_CHECKS } from '../core/finance/checks.js';
import { listServices } from '../core/state.js';
import { openEnvelope, makeEnvelope, saveSnapshot, encodeSnapshot } from '../saves/envelope.js';
import { buildSnapshot, staticOf, monthOf, createListWatch } from './snapshot.js';
import { pageReasons } from './page-reasons.js';
import { createHistory } from './history.js';
import { createForecast } from './forecast.js';
import { answerDetail } from './detail.js';
import { createPlayLog, sessionId, httpSender } from './playlog.js';

export { buildSnapshot, tradeSnapshot, financeSnapshot } from './snapshot.js';

const transferOf = (snap) => Object.values(snap.arrays).map((a) => a.buffer);
/** detach(snap): move the snapshot's buffers away, as a transfer by postMessage does (warm-up only; P10 speed-cold). */
const detach = (snap) => {
  if (typeof structuredClone !== 'function') return;
  for (const b of transferOf(snap)) structuredClone(b, { transfer: [b] });
};

/** Game version written into save envelopes (P9 U13). */
export const GAME_VERSION = '2.0.0-dev';
/** Rolling autosave every this many weeks (P9 U13; saves/storage.js autosave, 5 rolling slots). */
export const AUTOSAVE_WEEKS = 13;

/** mapOf(sources) -> the map folder id of the last source (.../data/aurelith/ -> aurelith; .../maps/test5/ -> test5), for
 * the autosave's meta (P10 final check: without it an autosave reloaded in a fresh page opened with the default map). */
const mapOf = (sources) => {
  try { return new URL(sources.at(-1)).pathname.split('/').filter(Boolean).pop() ?? null; } catch { return null; }
};

/** autosaver() -> async (envelope) => meta, or null where there is no IndexedDB (Node tests, old browsers). */
async function autosaver() {
  if (!globalThis.indexedDB) return null;
  const [{ autosave }, { createIdbStorage }] = await Promise.all([import('../saves/storage.js'), import('../saves/idb-storage.js')]);
  const adapter = createIdbStorage();
  return (env, map) => autosave(adapter, env, { map });
}

export function createHost({
  post,
  schedule = (fn, ms) => setTimeout(fn, ms),
  cancel = (h) => clearTimeout(h),
  now = () => performance.now(),
  warmWeeks = 0,
  warmGames = 1,
  offerWorker = null, offerThreads = 1,
  saveWorker = null, writeAuto = null,
  logSend = null,         // play log sender (tests); default: POST to /log on the page's server (worker/playlog.js)
} = {}) {
  let warmed = false;     // the warm-up runs once per host (the compiled code stays for later games)
  let sim = null;
  let forecast = null;   // forecast alerts (worker/forecast.js), new per game
  let ledger = null;
  let speed = 0;          // weeks per second; 0 = paused; Infinity = as fast as possible
  let timer = null;
  let daily = false;
  let seq = 0;
  let monthMs = 0;        // tick time summed over the current game month
  let lastMonthMs = null; // last finished game month
  let maxMonthMs = 0;
  let me = 0;             // the player's nation index
  let hist = null;
  let lists = null;
  const queue = [];       // detail requests waiting for the gap between weeks (P9 s.2)
  let drainTimer = null;
  let lastInit = null;    // the INIT message (LOAD re-uses its sources)
  let autoOn = false;     // rolling autosave (INIT autosave !== false and IndexedDB present; off for tutorials)
  let autoFn = writeAuto, autoChain = Promise.resolve();
  let allReasons = false; // INIT reasons: 'all' (debug page): the snapshot carries every reason record, not only the page's (page-reasons.js)
  let plog = null;        // play log (INIT log: true; docs/ledger/LOGS.md), null when off
  const logTry = (fn) => { if (plog) try { fn(plog); } catch (e) { console.warn('play log:', e?.message ?? e); } };

  const fail = (where, err) => {
    stop();
    logTry((l) => l.error(where, String(err && err.message || err)));
    post({ type: OUT.ERROR, where, message: String(err && err.message || err),
      week: sim ? sim.world.week : null, breaks: err && err.breaks });
  };

  let generation = 0, workers = [];
  function stop() {
    generation++;
    for (const w of workers) { w.abort?.(); w.terminate(); }
    workers = [];
    speed = 0;
    if (timer !== null) { cancel(timer); timer = null; }
  }

  // Receipts live only in this worker session. Observe the actual handler, including
  // rejected commands, so two orders of the same kind in a week remain distinguishable.
  // Every player order carries a receiptId (ui/app.js ctx.send); this week's receipts ride on the snapshot (snap.receipts)
  // so the UI can tell submitted from accepted / rejected.
  const receipts = new Map();
  const outcomes = new Map();
  let hhBuy = null;   // priority 5: last week's household purchases by nation x profession x good (detail 'hhbuy')
  let weekReceipts = [];
  const handlers = { ...COMMAND_HANDLERS };
  for (const kind of Object.keys(handlers)) {
    const handle = handlers[kind];
    if (typeof handle !== 'function') continue;
    handlers[kind] = (ctx, cmd) => {
      const id = cmd.args?.receiptId;
      if (!id || cmd.src === 'ai') return handle(ctx, cmd);
      let reason = null;
      const out = handle({ ...ctx, alert(a) {
        if (a.kind === 'command-rejected') reason = a.code;
        ctx.alert(a);
      } }, cmd);
      const r = { id, kind, week: ctx.world.week + 1, accepted: !reason, reason };
      receipts.set(id, r);
      weekReceipts.push(r);
      if (receipts.size > 100) receipts.delete(receipts.keys().next().value);
      logTry((l) => l.command(cmd, r));
      return out;
    };
  }
  /** syncMe(): the player's nation follows world.setup.player (a "take over" sends progress_setup { player }, which only
   *  writes the world). Without it overlays (Freight bottlenecks' own states), snapshots and forecasts stayed on the old nation. */
  function syncMe() {
    const p = sim?.world?.setup?.player;
    if (Number.isInteger(p) && p >= 0 && p < sim.world.dims.nNations && p !== me) me = p;
    return me;
  }
  const orders = ordersTally(() => me);   // who placed each order in the player's market this week (detail 'orders')
  const env = () => ({ sim, hist, me: syncMe(), receipts, outcomes, hhBuy, orders });

  /** Answer every queued detail request, in arrival order (between weeks). */
  function drain() {
    if (drainTimer !== null) { cancel(drainTimer); drainTimer = null; }
    if (work && speed > 0) return;
    while (queue.length) {
      const msg = queue.shift();
      try {
        const view = work ? { sim: opening(), hist, me, receipts, outcomes, hhBuy, orders } : env();
        // A player opening the construction or trade desk cannot prime
        // this week's economic caches before orders and prices change.
        const data = answerDetail({ ...view, sim: { ...view.sim, world: { ...view.sim.world } } }, msg);
        post({ type: OUT.DETAIL, reqId: msg.reqId, what: msg.what, id: msg.id ?? null, data });
      } catch (e) {
        post({ type: OUT.ERROR, where: 'detail', reqId: msg.reqId, message: String(e && e.message || e), week: sim ? sim.world.week : null });
      }
    }
  }

  // Avoid copying the entire world every week. Reconstruct the opening
  // only for paused inspection or saving, replaying from the last checkpoint.
  let work = null, anchor = null, journal = [];
  function opening() {
    if (work.open) return work.open;
    const { tables, tablesHash } = sim;
    // A local checkpoint is already in live format. Clone before replay so
    // repeated pauses can always return to the same opening.
    const base = anchor?.snapshot
      ? { tables, tablesHash, world: structuredClone(anchor.snapshot.state), rng: restoreRng(anchor.snapshot.rng) }
      : anchor ? openEnvelope(anchor.envelope, { tables, tablesHash }).sim
      : createSim({ tables, tablesHash, seed: lastInit.seed ?? '1', startYear: lastInit.startYear,
        network: lastInit.network === true });
    for (const row of journal) {
      base.inbox = structuredClone(row.commands);
      base.openingCount = row.count;
      runWeek(base);
    }
    base.inbox = structuredClone(work.commands);
    base.openingCount = work.count;
    return work.open = base;
  }

  // Each next() does one workday. A whole-week request drains the same
  // iterator, including a partially completed week.
  function oneWeek(offers = null, started = null, singleDay = false) {
    const t0 = started ?? now();
    let res, elapsed;
    try {
      if (!work) {
        syncMe();
        drain();
        const w = sim.world, sizes = [];
        const publicSites = (w.sites ?? []).filter(s => s.purpose === 'state' && s.owner === me && !s.done && !s.abandoned);
        const days = runWeekDays(sim, { ledger, handlers, observe: orders.observe, offers,
          onDay(day) { sizes[day] = serviceSizes(w); },
          onStage(stage, monthEnd) {
            if (daily && speed > 0) post({ type: OUT.SETTLING, week: w.week, stage, monthEnd });
          } });
        work = { days, publicSites, sizes, day: w.dayOfWeek ?? 0, elapsed: 0,
          commands: structuredClone(sim.inbox), count: sim.openingCount ?? sim.inbox.length, late: [] };
        // Rebuild temporary work buffers without repeating calendar events.
        for (let i = 0; i < work.day; i++) days.next();
      }
      // Inside a stage the economy reads six prepared service increments.
      // Between calls the public cursor points at the next workday.
      if (work.day) sim.world.dayOfWeek = 6;
      let step = work.days.next();
      if (singleDay && !step.done) {
        const day = ++work.day;
        sim.world.dayOfWeek = day;
        work.elapsed += now() - t0;
        post({ type: OUT.DAY, week: sim.world.week, dayOfWeek: day, sizes: work.sizes[day] });
        return true;
      }
      while (!step.done) step = work.days.next();
      res = step.value;
      const { publicSites, commands, count } = work;
      sim.inbox.push(...work.late);
      journal.push({ commands, count });
      elapsed = work.elapsed;
      work = null;
      for (const s of publicSites) if (s.done || s.abandoned) {
        outcomes.set(s.type + '/' + s.state, { week: sim.world.week, abandoned: !!s.abandoned, cancelled: !!s.cancelled, stuck: s.stuck });
      }
    } catch (e) {
      fail('tick', e);
      return false;
    }
    try { hhBuy = summariseHouseholds(sim, res.scratch?.hh); } catch (e) { hhBuy = null; }
    const msWeek = elapsed + now() - t0;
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
    const b0 = now();
    syncMe();   // an order applied this week may have been the take-over
    const snap = buildSnapshot(sim, { reasons: res.reasons, timing, me, compactRoutes: lastInit?.compactRoutes });
    if (weekReceipts.length) { snap.receipts = weekReceipts; weekReceipts = []; }
    if (res.date.monthEnd) snap.month = monthOf(sim, me);
    if (forecast) { const fa = forecast.next(sim, hist, me); if (fa.length) snap.alerts.push(...fa); }   // bible s.17 forecast alerts
    const changed = lists.next(sim);
    if (changed) snap.lists = changed;
    hist.push(snap, sim.world.sites);                       // before the arrays are transferred away
    logTry((l) => l.week(res, snap));      // the play log reads them too (month end: nation / state lines)
    if (!allReasons) snap.reasons = pageReasons(snap.reasons);   // history and play log keep every record; the page reads only these
    timing.msBuild = now() - b0;
    const transfer = transferOf(snap);
    const routes = snap.trade?.routes;
    if (routes && !Array.isArray(routes)) transfer.push(routes.values.buffer, routes.modes.buffer);
    post(snap, transfer);
    drain();
    if (autoOn && sim.world.week % AUTOSAVE_WEEKS === 0) autoSave();
    return true;
  }

  /** envelopeNow() -> the save envelope of the running game (read-only on the world: P9 R3). */
  function envelopeNow() {
    const opts = { gameVersion: GAME_VERSION, nation: sim.tables.nations.rows[me]?.id ?? null };
    if (!work) {
      const env = makeEnvelope(sim, opts);
      anchor = { envelope: env };
      journal = [];
      return env;
    }
    const base = opening();
    while ((base.world.dayOfWeek ?? 0) < work.day) runInterimDay(base);
    return makeEnvelope({ ...base, inbox: [...base.inbox, ...work.late] }, opts);
  }

  let packer = null;
  function backgroundSave(snapshot, map) {
    return new Promise((resolve, reject) => {
      packer ??= saveWorker();
      packer.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve();
      packer.onerror = e => {
        e.preventDefault?.();
        reject(new Error(e.message || 'save worker failed'));
      };
      packer.onmessageerror = () => reject(new Error('save worker reply unreadable'));
      packer.postMessage({ snapshot, map });
    });
  }

  function autoSave() {
    const map = mapOf(lastInit?.sources);
    let snapshot, env;
    try {
      if (saveWorker) {
        // Capture the exact week now, even when an earlier write is pending.
        // The same immutable copy bounds paused replay while the helper saves.
        snapshot = structuredClone(saveSnapshot(sim, {
          gameVersion: GAME_VERSION, nation: sim.tables.nations.rows[me]?.id ?? null,
        }));
        anchor = { snapshot };
        journal = [];
      } else env = envelopeNow();
    } catch (e) { console.warn('autosave:', e.message); return; }
    // Slot selection and writes are serialized across games and fallbacks.
    autoChain = autoChain.then(async () => {
      if (snapshot && saveWorker) {
        try { await backgroundSave(snapshot, map); return; }
        catch (e) {
          console.warn('autosave helper unavailable, retrying locally:', e.message);
          packer?.terminate();
          packer = saveWorker = null;
        }
      }
      autoFn ??= await autosaver();
      if (autoFn) await autoFn(env ?? encodeSnapshot(snapshot), map);
    }).catch(e => console.warn('autosave:', e.message));
  }

  // Helpers receive only last week's public offers. They cannot mutate the
  // economy. Pause, load and speed changes invalidate unfinished batches.
  async function parallelOffers(packet) {
    const batches = splitOffers(packet, offerThreads);
    const jobs = [];
    for (let part = 0; part < batches.length; part++) {
      const w = workers[part] ??= offerWorker();
      jobs.push(new Promise((resolve, reject) => {
        const finish = (ok, value) => {
          clearTimeout(timeout);
          w.abort = w.onerror = w.onmessageerror = w.onmessage = null;
          ok ? resolve(value) : reject(value);
        };
        const timeout = setTimeout(() => finish(false, Error('offer timeout')), 5000);
        w.abort = () => finish(true, null);
        w.onerror = w.onmessageerror = e => { e.preventDefault?.(); finish(false, e); };
        w.onmessage = e => finish(true, e.data);
        try { w.postMessage({ packet: batches[part].packet }, batches[part].transfer); } catch (e) { finish(false, e); }
      }));
    }
    return Promise.all(jobs);
  }

  // Quotes depend on the opening world, before queued orders. Start them
  // while the calendar is advancing. Pause and load discard unfinished work.
  async function prepareOffers(id) {
    try {
      const packet = offerPacket(sim);
      return packet ? await parallelOffers(packet) : null;
    } catch (e) {
      if (generation !== id) return null;
      for (const w of workers) { w.abort?.(); w.terminate(); }
      workers = [];
      offerWorker = null;
      console.warn('Trade workers unavailable', e);
      return null; // runWeek repeats the same search synchronously
    }
  }

  function serviceSizes(w) {
    const sizes = {};
    for (const [key, service] of Object.entries({ schools: w.schools, health: w.health,
      workplace: w.workplace, socialSecurity: w.socsec, police: w.security?.police, home_affairs: w.security?.home_affairs })) {
      if (service) sizes[key] = service.size[me];
    }
    return sizes;
  }

  async function loop() {
    timer = null;
    if (!sim || speed <= 0) return;
    const start = now(), id = generation;
    let offers = null;
    if (!work && sim.world.trade?.network && offerWorker && offerThreads > 1) {
      offers = await prepareOffers(id);
      if (generation !== id) return;
    }
    if (!oneWeek(offers, start, daily) || generation !== id) return;
    // A slow day must not force the following six to race to catch up.
    const interval = 1000 / speed / (daily ? 7 : 1);
    timer = schedule(loop, Math.max(0, start + interval - now()));
  }

  /** warmUp(tables, hash, seed, startYear) -> { weeks, games, ms }: run warmWeeks weeks of a throwaway game from the
   *  start (with the weekly checks, as the game runs them), warmGames times, then drop them. Made before the real game
   *  (createSim last), so the real game's set-up is the last one done. A failure here only ends the warm-up.
   *  P10 speed-cold: each warm week also builds its snapshot (with the list watch and history, as oneWeek does) and
   *  detaches the snapshot's buffers, as posting them to the page does. In the browser the first detached buffers of a
   *  worker slowed the next weeks of the player's game (months 1-3 about 175 / 115 / 130 ms; with this, about 110 / 105
   *  / 105). Nothing of the throwaway games reaches the page or the real game. */
  function warmUp(tables, hash, seed, startYear) {
    const t0 = now();
    let weeks = 0, games = 0;
    try {
      for (; games < warmGames; games++) {
        const w = createSim({ tables, tablesHash: hash, seed, startYear });
        const led = createLedger(w.world.fin ? PHASE3_CHECKS : PHASE2_CHECKS);
        const wh = createHistory({ dims: w.world.dims, nServices: listServices(tables).length, nProf: tables.professions?.rows?.length ?? 0, nIG: tables.interest_groups?.rows?.length ?? 0, nRegions: tables.overseas_regions?.rows?.length ?? 0 }), wl = createListWatch();
        const f0 = buildSnapshot(w, { me: 0 });
        f0.month = monthOf(w, 0); f0.lists = wl.next(w); wh.push(f0); detach(f0);
        for (let k = 0; k < warmWeeks; k++, weeks++) {
          const res = runWeek(w, { ledger: led });
          const snap = buildSnapshot(w, { reasons: res.reasons, timing: { msWeek: 0, lastMonthMs: null, maxMonthMs: 0 }, me: 0 });
          if (res.date.monthEnd) snap.month = monthOf(w, 0);
          const ch = wl.next(w);
          if (ch) snap.lists = ch;
          wh.push(snap);
          detach(snap);
        }
      }
    } catch { /* the real game reports its own errors */ }
    return { weeks, games, ms: now() - t0 };
  }

  async function init(msg) {
    stop();
    work?.days.return();
    work = null;
    anchor = msg.envelope ? { envelope: msg.envelope } : null;
    journal = [];
    queue.length = 0;
    const { seed = '1', startYear, sources, checks = true, nation = null, envelope = null, autosave: auto = true } = msg;
    lastInit = { ...msg, envelope: null };
    autoOn = auto !== false && !!(writeAuto || globalThis.indexedDB);
    allReasons = msg.reasons === 'all';
    if (!Array.isArray(sources) || sources.length === 0) throw new Error('init: sources missing');
    const { tables, hash } = await loadTables(sources.map((s) => new URL(s)));
    let warm = null;        // READY.warm: { weeks, games, ms } when this INIT ran the warm-up
    // World-scale scenarios cannot afford sixteen throwaway weeks before first paint.
    if (!warmed && warmWeeks > 0 && !tables.states.rows[0]?.rings) { warmed = true; warm = warmUp(tables, hash, seed, startYear); }
    let notes = [];
    if (envelope) {
      const opened = openEnvelope(envelope, { tables, tablesHash: hash });
      sim = opened.sim; notes = opened.notes;
    } else {
      sim = createSim({ tables, tablesHash: hash, seed, startYear, network: msg.network === true });
    }
    const pick = nation ?? envelope?.nation ?? null;
    me = pick == null ? 0 : typeof pick === 'number' ? pick : tables.nations.index.get(pick) ?? -1;
    if (!(me >= 0 && me < sim.world.dims.nNations)) throw new Error(`init: unknown nation "${pick}"`);
    // the real stages: goods (+ transit), finite, stock owners, overseas; money: fixed (Phase 2) or bank money (Phase 3)
    ledger = checks ? createLedger(sim.world.fin ? PHASE3_CHECKS : PHASE2_CHECKS) : null;
    receipts.clear(); outcomes.clear(); weekReceipts = [];
    // Loaded saves can contain both opening orders and next-week orders.
    seq = sim.inbox.reduce((next, cmd) => Number.isSafeInteger(cmd.seq) ? Math.max(next, cmd.seq + 1) : next, 0);
    monthMs = 0; lastMonthMs = null; maxMonthMs = 0;
    hist = createHistory({ dims: sim.world.dims, nServices: listServices(tables).length, nProf: tables.professions?.rows?.length ?? 0, nIG: tables.interest_groups?.rows?.length ?? 0, nRegions: tables.overseas_regions?.rows?.length ?? 0 });
    forecast = createForecast();
    lists = createListWatch();
    const full = buildSnapshot(sim, { me });
    if (sim.world.dayOfWeek) full.date.dayOfWeek = sim.world.dayOfWeek;
    full.month = monthOf(sim, me);
    full.lists = lists.next(sim);
    if (notes.length) full.alerts.push(...notes);
    hist.push(full, sim.world.sites);
    plog = null;
    if (msg.log) {
      try {
        const url = typeof msg.log === 'string' ? msg.log : new URL('/log', sources[0]).href;
        plog = createPlayLog({ sim, me, send: logSend ?? httpSender(url), session: sessionId(new Date(), tables.nations.rows[me]?.id ?? me, !!envelope),
          map: mapOf(sources), game: GAME_VERSION });
      } catch (e) { console.warn('play log:', e?.message ?? e); plog = null; }
    }
    const stat = staticOf(sim);
    post({
      type: OUT.READY, protocol: PROTOCOL_VERSION, tablesHash: hash, dims: sim.world.dims,
      week: sim.world.week, date: full.date, full, me, static: stat, month: full.month, history: hist.info(),
      warm,   // { weeks, ms } of the JIT warm-up (first INIT of a worker only), else null
      // protocol 1 fields kept for the debug page (debug.html, ui/panels.js)
      ids: { states: stat.ids.states, nations: stat.ids.nations, goods: stat.ids.goods, services: stat.ids.services },
      goodsBase: stat.goodsBase,
      stateNation: stat.stateNation,
      buildings: full.lists.buildings,
      legs: stat.legs,
      regions: stat.regions,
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
          (work ? work.late : sim.inbox).push({ ...msg.cmd, seq: seq++ });
          return;
        case IN.RUN: {
          if (!sim) throw new Error('run before init');
          const s = msg.speed === 'max' ? Infinity : Number(msg.speed) || 0;
          stop();
          daily = msg.daily === true;
          speed = Math.max(0, s);
          if (speed > 0) timer = schedule(loop, 0);
          else { drain(); logTry((l) => l.flush()); }   // paused: what the log holds goes to disk now
          return;
        }
        case IN.DAY: {
          if (!sim) throw new Error('day before init');
          stop();
          oneWeek(null, null, true);
          return;
        }
        case IN.STEP: {
          if (!sim) throw new Error('step before init');
          stop();
          const n = Math.max(1, Math.floor(Number(msg.weeks) || 1));
          for (let i = 0; i < n; i++) if (!oneWeek()) return;
          drain();
          return;
        }
        case IN.DETAIL: {
          if (!sim) throw new Error('detail before init');
          queue.push({ what: msg.what, id: msg.id, args: msg.args, reqId: msg.reqId });
          while (queue.length > DETAIL_QUEUE_MAX) {
            const old = queue.shift();
            post({ type: OUT.ERROR, where: 'detail', reqId: old.reqId, message: 'busy', week: sim.world.week });
          }
          if (drainTimer === null) drainTimer = schedule(drain, 0);
          return;
        }
        case IN.SAVE: {   // P9 U13: the envelope of the running game (the page stores it: saves/storage.js)
          if (!sim) throw new Error('save before init');   // handled between weeks (one thread): a whole week
          post({ type: OUT.SAVED, reqId: msg.reqId ?? null, envelope: envelopeNow() });
          logTry((l) => l.flush());
          return;
        }
        case IN.LOAD:     // P9 U13: { envelope, sources?, nation?, autosave? } -> READY (same as INIT from a save)
          if (!msg.envelope) throw new Error('load: envelope missing');
          if (!lastInit && !msg.sources) throw new Error('load before init');
          await init({ ...lastInit, ...msg, type: IN.INIT, nation: msg.nation ?? null });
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
    /** For tests and the fallback: current speed, week and player nation. */
    state: () => ({ speed, running: speed > 0, week: sim ? sim.world.week : null, me, queued: queue.length }),
    /** Answer queued detail requests now (tests; the host does it between weeks by itself). */
    flush: () => drain(),
    get sim() { return sim; },
    get history() { return hist; },
    /** The play log ({ week, command, error, flush, info }) or null when INIT did not ask for one. */
    get playlog() { return plog; },
  };
}

/**
 * summariseHouseholds(sim, sc) -> { week, nP, nG, qty, val } | null: this week's household purchases (scratch.hh.got,
 * per group g = s x nP + p and good) summed per nation x profession x good, and their value at the state's price.
 * Priority 5 (consumption links): read by the 'hhbuy' detail. Read-only on the world.
 */
export function summariseHouseholds(sim, sc) {
  if (!sc?.got) return null;
  const w = sim.world, nS = w.dims.nStates, nG = w.dims.nGoods, nN = w.dims.nNations;
  const nP = Math.round(sc.got.length / (nS * nG));
  if (!(nP > 0) || nP * nS * nG !== sc.got.length) return null;
  const qty = new Float64Array(nN * nP * nG), val = new Float64Array(nN * nP * nG), want = new Float64Array(nN * nP * nG);
  // famine triage (17 Dec 2026): the core's own unmet staple per state from scratch.hh, in goods a week:
  //   stapleShort[s] = Σ groups max(0, max(stapleQ+eatG, stapleNeed) − (stapleGot+eatG)); stapleNeed, stapleGot, stapleOrd (= Σ stapleQ+eatG), plotEat (= Σ eatG);
  //   stapleShortG[s*nP+p] = the same per group (who is short)
  const stapleShort = new Float64Array(nS), stapleNeed = new Float64Array(nS), stapleGot = new Float64Array(nS), stapleOrd = new Float64Array(nS), plotEat = new Float64Array(nS);
  const stapleShortG = new Float64Array(nS * nP);
  const qtyS = new Float64Array(nS * nG);   // households' purchases this week per state x good (Food Security tab: what the staple need was bought as)
  if (sc.stapleNeed && sc.stapleQ && sc.stapleGot) {
    for (let s = 0; s < nS; s++) for (let p = 0; p < nP; p++) {
      const k = s * nP + p, eat = sc.eatG?.[k] ?? 0, q = sc.stapleQ[k] + eat, need = sc.stapleNeed[k], got = sc.stapleGot[k];
      const sh = Math.max(0, Math.max(q, need) - (got + eat));
      stapleShortG[k] = sh; stapleShort[s] += sh; stapleNeed[s] += need; stapleGot[s] += got; stapleOrd[s] += q; plotEat[s] += eat;
    }
  }
  for (let s = 0; s < nS; s++) {
    const n = w.states.nation[s];
    if (!(n >= 0)) continue;
    for (let p = 0; p < nP; p++) {
      const o = (s * nP + p) * nG, t = (n * nP + p) * nG;
      for (let g = 0; g < nG; g++) {
        const q = sc.got[o + g];
        if (q > 0) { qty[t + g] += q; val[t + g] += q * w.markets.price[s * nG + g]; qtyS[s * nG + g] += q; }
        const wq = sc.qG?.[o + g];
        if (wq > 0) want[t + g] += wq;
      }
    }
  }
  return { week: w.week, nP, nG, qty, qtyS, val, want, stapleShort, stapleNeed, stapleGot, stapleOrd, plotEat, stapleShortG };
}
