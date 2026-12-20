// Dedicated module Web Worker entry: runs the simulation core off the main thread.
// Started by worker/client.js as new Worker(url, { type: 'module' }). All logic lives in host.js.

import { relayOffers } from '../core/trade/legs.js';
import { createHost } from './host.js';

/** Weeks of the JIT warm-up game run at the worker's first INIT (host.js warmWeeks; P10 speed). On the full map it
 *  costs about 0.7 s once at start and takes the first game month from about 450 ms to under 200 ms (Node). */
export const WARM_WEEKS = 8;
/** Throwaway games of WARM_WEEKS each (host.js warmGames; P10 speed-cold): the second one takes the engine's drop of
 *  compiled code at a new game, so months 1-3 of the player's game run on settled code (about +0.4 s once at start). */
export const WARM_GAMES = 2;

if (new URL(import.meta.url).searchParams.has('offers')) {
  self.onmessage = ({ data: { packet, part, parts } }) => {
    const values = relayOffers(packet, part, parts);
    self.postMessage(values, [values.buffer]);
  };
} else {
  const host = createHost({
    post: (msg, transfer) => self.postMessage(msg, transfer || []),
    warmWeeks: WARM_WEEKS, warmGames: WARM_GAMES,
    offerWorker: () => new Worker(new URL('./worker.js?offers', import.meta.url), { type: 'module' }),
    offerThreads: Math.min(4, (self.navigator?.hardwareConcurrency ?? 2) - 1),
  });
  self.onmessage = (e) => host.handle(e.data);
}
