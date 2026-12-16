// Save slots, compression, export and import. Works with any adapter (IndexedDB in the browser, files in Node).
// No DOM. Compression uses CompressionStream('gzip') (browsers, workers, Node >= 18); without it, saves are plain JSON.
//
// Adapter interface (see idb-storage.js, file-storage.js):
//   adapter.list()                     -> Promise<[{ slot, meta }]>
//   adapter.read(slot)                 -> Promise<Uint8Array | null>
//   adapter.write(slot, bytes, meta)   -> Promise<void>
//   adapter.remove(slot)               -> Promise<void>
//
// Slots: 'manual-01' .. 'manual-20' and rolling autosaves 'auto-1' .. 'auto-5' (as v1).

import { serialiseSave, parseSave } from './envelope.js';
import { SaveError } from './migrations.js';

export const MANUAL_SLOTS = 20;
export const AUTO_SLOTS = 5;
export const manualSlot = (n) => `manual-${String(n).padStart(2, '0')}`;
export const autoSlot = (n) => `auto-${n}`;
export const EXPORT_EXT = '.lonsave';
export const EXPORT_MIME = 'application/gzip';

const enc = new TextEncoder();
const dec = new TextDecoder();
const canZip = typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';

async function pipe(bytes, stream) {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

const isGzip = (b) => b.length > 2 && b[0] === 0x1f && b[1] === 0x8b;

/** envelope -> bytes (gzip when available). */
export async function packSave(envelope) {
  const raw = enc.encode(serialiseSave(envelope));
  return canZip ? pipe(raw, new CompressionStream('gzip')) : raw;
}

/** bytes | ArrayBuffer | Blob | string -> envelope (header checked). Accepts gzip or plain JSON. */
export async function unpackSave(input) {
  let bytes;
  if (typeof input === 'string') return parseSave(input);
  if (input instanceof Uint8Array) bytes = input;
  else if (input instanceof ArrayBuffer) bytes = new Uint8Array(input);
  else if (typeof Blob !== 'undefined' && input instanceof Blob) bytes = new Uint8Array(await input.arrayBuffer());
  else throw new SaveError('This file is not a Ledger of Nations save.', 'not-a-save');
  if (isGzip(bytes)) {
    if (!canZip) throw new SaveError('This browser cannot open compressed saves.', 'no-gzip');
    try { bytes = await pipe(bytes, new DecompressionStream('gzip')); } catch (e) {
      throw new SaveError(`This save is damaged (${e.message}).`, 'damaged');
    }
  }
  return parseSave(dec.decode(bytes));
}

/** What the slot list shows, without unpacking the save. */
export function metaOf(envelope, slot, { savedAt = Date.now(), bytes = 0 } = {}) {
  return {
    slot, savedAt, bytes,
    saveVersion: envelope.saveVersion, gameVersion: envelope.gameVersion,
    week: envelope.week, date: envelope.date, nation: envelope.nation, seed: envelope.seed,
  };
}

export async function saveToSlot(adapter, slot, envelope, { savedAt, map } = {}) {
  const bytes = await packSave(envelope);
  // P10 final check: `map` (the map folder id, e.g. aurelith) lets a reloaded page open the save with its own tables
  const meta = { ...metaOf(envelope, slot, { savedAt, bytes: bytes.length }), ...(map ? { map } : {}) };
  await adapter.write(slot, bytes, meta);
  return meta;
}

export async function loadFromSlot(adapter, slot) {
  const bytes = await adapter.read(slot);
  if (!bytes) throw new SaveError(`There is no save in slot ${slot}.`, 'empty-slot');
  return unpackSave(bytes);
}

/** Rolling autosave: writes the first empty auto slot, else the oldest. Returns the meta. */
export async function autosave(adapter, envelope, { savedAt = Date.now(), map } = {}) {
  const used = new Map((await adapter.list()).filter((e) => e.slot.startsWith('auto-')).map((e) => [e.slot, e.meta]));
  let slot = null, oldest = Infinity;
  for (let n = 1; n <= AUTO_SLOTS; n++) {
    const s = autoSlot(n);
    if (!used.has(s)) { slot = s; break; }
    const t = used.get(s).savedAt ?? 0;
    if (t < oldest) { oldest = t; slot = s; }
  }
  return saveToSlot(adapter, slot, envelope, { savedAt, map });
}

/** Export: { name, mime, bytes }. The UI hands this to the artifact's downloads capability (or a Blob link). */
export async function exportSave(envelope, { name } = {}) {
  const d = envelope.date ?? {};
  const base = name ?? `ledger-${envelope.nation ?? 'game'}-${d.year ?? 'y'}-w${String(d.weekOfYear ?? envelope.week).padStart(2, '0')}`;
  return { name: base.replace(/[^\w.-]+/g, '_') + EXPORT_EXT, mime: canZip ? EXPORT_MIME : 'application/json', bytes: await packSave(envelope) };
}

/** Import from a File/Blob, bytes or text. Same checks as loading a slot; open it with openEnvelope. */
export const importSave = unpackSave;
