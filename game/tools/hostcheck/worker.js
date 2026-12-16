// Classic worker (no static imports). Also loadable as a module worker.
// Reports what it can do from inside the worker.
self.onmessage = async (e) => {
  const base = e.data && e.data.base;
  const out = { kind: 'worker', loc: String(self.location), importScripts: typeof self.importScripts };
  try { const m = await import(new URL('mod.js', base || self.location).href); out.dynImport = m.add(2, 3) === 5 ? 'ok' : 'bad'; }
  catch (err) { out.dynImport = 'ERR ' + err.message; }
  try { const r = await fetch(new URL('data.json', base || self.location).href); const j = await r.json(); out.fetch = j.check; }
  catch (err) { out.fetch = 'ERR ' + err.message; }
  const buf = new Float64Array(4).fill(7);
  self.postMessage(out);
  self.postMessage({ kind: 'transfer', buf: buf.buffer }, [buf.buffer]);
};
