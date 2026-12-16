// Dedicated module Web Worker entry: runs the simulation core off the main thread.
// Started by worker/client.js as new Worker(url, { type: 'module' }). All logic lives in host.js.

import { createHost } from './host.js';

const host = createHost({ post: (msg, transfer) => self.postMessage(msg, transfer || []) });
self.onmessage = (e) => host.handle(e.data);
