// File save adapter for Node (tests, harness, golden saves). Not for the browser build.
// Each slot is <dir>/<slot>.lonsave (packed bytes) plus <dir>/<slot>.meta.json.

import { mkdir, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packSave, unpackSave } from './storage.js';

const safe = (slot) => {
  if (!/^[\w-]+$/.test(slot)) throw new Error(`bad slot name "${slot}"`);
  return slot;
};

/** createFileStorage(dir) -> adapter (see storage.js). dir is a plain path or file: URL. */
export function createFileStorage(where) {
  const dir = where instanceof URL ? fileURLToPath(where) : String(where);
  const ready = mkdir(dir, { recursive: true });
  const p = (slot, ext) => join(dir, safe(slot) + ext);
  return {
    async list() {
      await ready;
      const names = (await readdir(dir)).filter((f) => f.endsWith('.meta.json'));
      const out = [];
      for (const f of names.sort()) out.push({ slot: f.slice(0, -10), meta: JSON.parse(await readFile(join(dir, f), 'utf8')) });
      return out;
    },
    async read(slot) {
      await ready;
      try { return new Uint8Array(await readFile(p(slot, '.lonsave'))); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    },
    async write(slot, bytes, meta) {
      await ready;
      await writeFile(p(slot, '.lonsave'), bytes);
      await writeFile(p(slot, '.meta.json'), JSON.stringify(meta));
    },
    async remove(slot) {
      await ready;
      await rm(p(slot, '.lonsave'), { force: true });
      await rm(p(slot, '.meta.json'), { force: true });
    },
  };
}

/** Export a save to a file path; import one back (gzip or plain JSON). */
export async function exportToFile(path, envelope) {
  await writeFile(path, await packSave(envelope));
}
export async function importFromFile(path) {
  return unpackSave(new Uint8Array(await readFile(path)));
}
