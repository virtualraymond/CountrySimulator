// Module worker with a static import.
import { add, MOD_ID } from './mod.js';
self.onmessage = async () => {
  let fetchRes;
  try { fetchRes = (await (await fetch(new URL('data.json', import.meta.url))).json()).check; } catch (err) { fetchRes = 'ERR ' + err.message; }
  self.postMessage({ kind: 'wmod', staticImport: MOD_ID + ':' + add(1, 1), fetch: fetchRes, meta: import.meta.url });
};
