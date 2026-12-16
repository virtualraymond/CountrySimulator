// IndexedDB save adapter for browsers and workers. One object store; each record { slot, meta, bytes }.
// Separate database from v1 ('ledger-of-nations-saves'), so v1 and v2 saves never mix.

export const DB_NAME = 'ledger-of-nations-v2-saves';
const STORE = 'slots';

function req(r) {
  return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}

/** createIdbStorage({ name, idb }) -> adapter (see storage.js). idb defaults to globalThis.indexedDB. */
export function createIdbStorage({ name = DB_NAME, idb = globalThis.indexedDB } = {}) {
  if (!idb) throw new Error('IndexedDB is not available here');
  let dbp = null;
  const db = () => dbp ??= new Promise((res, rej) => {
    const open = idb.open(name, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: 'slot' });
    open.onsuccess = () => res(open.result);
    open.onerror = () => { dbp = null; rej(open.error); };
  });
  const tx = async (mode) => (await db()).transaction(STORE, mode).objectStore(STORE);
  const done = (store) => new Promise((res, rej) => {
    store.transaction.oncomplete = () => res();
    store.transaction.onerror = () => rej(store.transaction.error);
    store.transaction.onabort = () => rej(store.transaction.error ?? new Error('save aborted'));
  });

  return {
    async list() {
      const all = await req((await tx('readonly')).getAll());
      return all.map(({ slot, meta }) => ({ slot, meta })).sort((a, b) => a.slot.localeCompare(b.slot));
    },
    async read(slot) {
      const rec = await req((await tx('readonly')).get(slot));
      return rec ? new Uint8Array(rec.bytes) : null;
    },
    async write(slot, bytes, meta) {
      const store = await tx('readwrite');
      store.put({ slot, meta, bytes });
      await done(store);
    },
    async remove(slot) {
      const store = await tx('readwrite');
      store.delete(slot);
      await done(store);
    },
    async close() { if (dbp) (await dbp).close(); dbp = null; },
  };
}
