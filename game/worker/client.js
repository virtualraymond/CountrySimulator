// Main-thread client for the simulation. Starts worker/worker.js as a module Web Worker; if a
// worker cannot start (no Worker, constructor throws, or the script fails to load), it runs the
// same host (worker/host.js) on the main thread with the same API: the "main-thread fallback".
//
//   const sim = await startSim({ seed, startYear, sources, mode })
//     sources : [tablesUrl, mapUrl], absolute or relative to `base` (default: the page URL)
//     mode    : 'auto' (default) | 'worker' (no fallback) | 'main' (force fallback)
//   sim.mode          'worker' | 'main'
//   sim.fallbackWhy   why the fallback was used (null in worker mode)
//   sim.ready         the READY message
//   sim.on(type, fn)  subscribe to OUT messages ('snapshot', 'error', ...); returns an unsubscribe
//   sim.step(weeks)   run N weeks now, then pause
//   sim.run(speed, daily)  weeks per second. The game opts into seven calendar ticks per week.
//   sim.stepDay()     advance one day and pause. Day seven settles the week.
//   sim.pause()
//   sim.command(cmd)  queue a command { kind, nation, args }
//   sim.detail(what, id, args) -> Promise<data>  (P9 s.4; rejects with the worker's error message)
//   sim.me            the player's nation index (ready.me)
//   sim.terminate()

import { IN, OUT, receiveRoutes } from './protocol.js';

const WORKER_URL = new URL('./worker.js', import.meta.url);

/**
 * logFlag() -> the play log is on (docs/ledger/LOGS.md): ?log=1 turns it on and remembers it in localStorage ('lon.log'),
 * ?log=0 turns it off. Added to every INIT and LOAD as { log: true }; the worker then POSTs to /log on the dev server.
 */
export function logFlag() {
  try {
    const q = new URLSearchParams(location.search).get('log');
    if (q === '1' || q === '0') localStorage.setItem('lon.log', q);
    return localStorage.getItem('lon.log') === '1';
  } catch { return false; }
}
const withLog = (msg) => ((msg?.type === IN.INIT || msg?.type === IN.LOAD) && msg.log == null && logFlag() ? { ...msg, log: true } : msg);

function defaultBase() {
  if (typeof location !== 'undefined') return location.href;
  return import.meta.url;
}

/** Port that runs the host on this thread; messages are delivered asynchronously like a worker's. */
async function createMainPort(onMessage) {
  const { createHost } = await import('./host.js');
  const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null;
  // Fallback pacing: at top speed one week per animation frame so the page keeps drawing.
  const schedule = (fn, ms) => (ms <= 0 && raf ? { raf: raf(fn) } : { t: setTimeout(fn, ms) });
  const cancel = (h) => (h.raf !== undefined ? cancelAnimationFrame(h.raf) : clearTimeout(h.t));
  let closed = false;
  const host = createHost({
    post: (msg) => { if (!closed) queueMicrotask(() => !closed && onMessage(msg)); },
    schedule, cancel,
  });
  return {
    postMessage: (msg) => setTimeout(() => !closed && host.handle(msg), 0),
    terminate: () => { closed = true; host.handle({ type: IN.RUN, speed: 0 }); },
  };
}

/** Try to start the module worker. Resolves { port } once it answers, or { error } if it cannot start. */
function tryWorker(onMessage, initMsg) {
  return new Promise((resolve) => {
    if (typeof Worker !== 'function') { resolve({ error: 'Worker is not available here' }); return; }
    let w;
    try {
      w = new Worker(WORKER_URL, { type: 'module' });
    } catch (e) {
      resolve({ error: `Worker could not start: ${e.message}` });
      return;
    }
    let heard = false;
    w.onmessage = (e) => {
      if (!heard) { heard = true; resolve({ port: w }); }
      onMessage(e.data);
    };
    w.onerror = (e) => {
      if (heard) { onMessage({ type: OUT.ERROR, where: 'worker', message: e.message || 'worker error' }); return; }
      e.preventDefault?.();
      w.terminate();
      resolve({ error: `Worker script failed: ${e.message || 'load error'}` });
    };
    w.postMessage(initMsg);
  });
}

export async function startSim({ network = false, seed = '1', startYear, sources, base = defaultBase(), mode = 'auto', checks = true, nation = null, envelope = null, reasons = null } = {}) {
  if (!Array.isArray(sources) || !sources.length) throw new Error('startSim: sources missing');
  const abs = sources.map((s) => new URL(s, base).href);
  const initMsg = withLog({ type: IN.INIT, network, compactRoutes: true, seed, startYear, sources: abs, checks, ...(reasons ? { reasons } : {}), ...(nation != null ? { nation } : {}), ...(envelope ? { envelope } : {}) });

  const listeners = new Map();
  let readyResolve, readyReject;
  const readyP = new Promise((res, rej) => { readyResolve = res; readyReject = rej; });
  let gotReady = false;
  const pending = new Map();   // detail reqId -> { resolve, reject }
  let nextReq = 1;
  const onMessage = (msg) => {
    if (msg.type === OUT.SNAPSHOT) receiveRoutes(msg.trade);
    if (msg.reqId != null && pending.has(msg.reqId) && (msg.type === OUT.DETAIL || msg.type === OUT.ERROR)) {
      const p = pending.get(msg.reqId); pending.delete(msg.reqId);
      if (msg.type === OUT.DETAIL) p.resolve(msg.data); else p.reject(Object.assign(new Error(msg.message), msg));
      return;
    }
    if (msg.type === OUT.READY) { gotReady = true; readyResolve(msg); }
    else if (msg.type === OUT.ERROR && !gotReady) readyReject(Object.assign(new Error(msg.message), msg));
    for (const fn of listeners.get(msg.type) || []) fn(msg);
    for (const fn of listeners.get('*') || []) fn(msg);
  };

  let port = null;
  let used = 'worker';
  let fallbackWhy = null;
  if (mode !== 'main') {
    const r = await tryWorker(onMessage, initMsg);
    if (r.port) port = r.port;
    else if (mode === 'worker') throw new Error(r.error);
    else fallbackWhy = r.error;
  } else {
    fallbackWhy = 'main thread requested';
  }
  if (!port) {
    used = 'main';
    port = await createMainPort(onMessage);
    port.postMessage(initMsg);
  }

  const ready = await readyP;
  const send = (msg) => port.postMessage(withLog(msg.type === IN.INIT ? { ...msg, compactRoutes: true } : msg));   // INIT / LOAD carry the play-log flag
  return {
    mode: used,
    fallbackWhy,
    ready,
    on(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
      return () => listeners.get(type).delete(fn);
    },
    step: (weeks = 1) => send({ type: IN.STEP, weeks }),
    stepDay: () => send({ type: IN.DAY }),
    run: (speed, daily = false) => send({ type: IN.RUN, speed, daily }),
    pause: () => send({ type: IN.RUN, speed: 0 }),
    command: (cmd) => send({ type: IN.COMMAND, cmd }),
    me: ready.me ?? 0,
    detail(what, id = null, args = null) {
      const reqId = nextReq++;
      return new Promise((resolve, reject) => {
        pending.set(reqId, { resolve, reject });
        send({ type: IN.DETAIL, what, id, args, reqId });
      });
    },
    send,
    terminate: () => port.terminate(),
  };
}
