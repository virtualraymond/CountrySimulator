// Dedicated module Web Worker entry: runs the simulation core off the main thread.
// The simulation host can also start this module as an autosave or offer helper.

import { relayOffers } from '../core/trade/legs.js';
import { createHost } from './host.js';

/** Weeks of the JIT warm-up game run at the worker's first INIT (host.js warmWeeks; P10 speed). On the full map it
 *  costs about 0.7 s once at start and takes the first game month from about 450 ms to under 200 ms (Node). */
export const WARM_WEEKS = 8;
/** Throwaway games of WARM_WEEKS each (host.js warmGames; P10 speed-cold): the second one takes the engine's drop of
 *  compiled code at a new game, so months 1-3 of the player's game run on settled code (about +0.4 s once at start). */
export const WARM_GAMES = 2;

const mode = new URL(import.meta.url).searchParams;
if (mode.has('autosave')) {
  let adapter;
  self.onmessageerror = () => self.postMessage({ error: 'save snapshot unreadable' });
  self.onmessage = async ({ data: { snapshot, map } }) => {
    try {
      const { encodeSnapshot } = await import('../saves/envelope.js');
      const { autosave } = await import('../saves/storage.js');
      const { createIdbStorage } = await import('../saves/idb-storage.js');
      adapter ??= createIdbStorage();
      await autosave(adapter, encodeSnapshot(snapshot), { map });
      self.postMessage({ ok: true });
    } catch (err) {
      self.postMessage({ error: err.message });
    }
  };
} else if (mode.has('offers')) {
  self.onmessage = ({ data: { packet, part, parts } }) => {
    const values = relayOffers(packet, part, parts);
    self.postMessage(values, [values.buffer]);
  };
} else {
  // Speed (no game number changes): a worker's nested setTimeout(fn, 0) waits about 4 ms, which at top speed is 7 waits
  // a week. A zero delay goes through a MessageChannel instead (about 0.003 ms). It is still one task per day, so
  // messages from the page (pause, orders, saves) are handled between days as before. Handles: timers > 0, hops < 0.
  const hops = new Map(), channel = new MessageChannel();
  let hopId = 0;
  channel.port1.onmessage = ({ data }) => {
    const fn = hops.get(data);
    if (fn) { hops.delete(data); fn(); }
  };
  const schedule = (fn, ms) => {
    if (ms > 0) return setTimeout(fn, ms);
    hops.set(--hopId, fn);
    channel.port2.postMessage(hopId);
    return hopId;
  };
  const cancel = (h) => { if (h < 0) hops.delete(h); else clearTimeout(h); };
  const host = createHost({
    schedule, cancel,
    post: (msg, transfer) => self.postMessage(msg, transfer || []),
    warmWeeks: WARM_WEEKS, warmGames: WARM_GAMES,
    saveWorker: () => new Worker(new URL('./worker.js?autosave', import.meta.url), { type: 'module' }),
    offerWorker: () => new Worker(new URL('./worker.js?offers', import.meta.url), { type: 'module' }),
    offerThreads: Math.min(4, (self.navigator?.hardwareConcurrency ?? 2) - 1),
  });
  self.onmessage = (e) => host.handle(e.data);
}
