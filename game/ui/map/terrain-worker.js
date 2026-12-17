// Runs ui/map/terrain.js off the main thread: posts { W, H, hg, mo } back (buffers transferred).
import { computeTerrain } from './terrain.js';

self.onmessage = () => {
  const t = computeTerrain();
  self.postMessage(t, [t.hg.buffer, t.mo.buffer]);
};
