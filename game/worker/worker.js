// Dedicated module Web Worker entry: runs the simulation core off the main thread.
// Started by worker/client.js as new Worker(url, { type: 'module' }). All logic lives in host.js.

import { createHost } from './host.js';

/** Weeks of the JIT warm-up game run at the worker's first INIT (host.js warmWeeks; P10 speed). On the full map it
 *  costs about 0.7 s once at start and takes the first game month from about 450 ms to under 200 ms (Node). */
export const WARM_WEEKS = 8;

const host = createHost({ post: (msg, transfer) => self.postMessage(msg, transfer || []), warmWeeks: WARM_WEEKS });
self.onmessage = (e) => host.handle(e.data);
