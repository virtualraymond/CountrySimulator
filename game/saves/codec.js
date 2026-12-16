// World state <-> plain JSON. No DOM, no Node APIs (btoa/atob exist in browsers, workers and Node >= 16).
// Typed arrays become { "$ta": "<Float64Array|Int32Array|...>", "b64": "<little-endian bytes>" }
// so every number (NaN, -0, Infinity, the last bit of a double) comes back exactly.
// Everything else must already be plain JSON (objects, arrays, strings, finite numbers, booleans, null).

const TYPED = {
  Float64Array, Float32Array, Int32Array, Uint32Array, Int16Array, Uint16Array, Int8Array, Uint8Array,
  Uint8ClampedArray,
};
const LE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

function bytesToB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function b64ToBytes(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// Byte order: saves are always little-endian. On a big-endian machine (none in practice) swap per element.
function swapped(bytes, width) {
  if (LE || width === 1) return bytes;
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i += width) for (let j = 0; j < width; j++) out[i + j] = bytes[i + width - 1 - j];
  return out;
}

export function encodeTyped(arr) {
  const name = arr.constructor.name;
  if (!TYPED[name]) throw new Error(`save: cannot encode ${name}`);
  const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
  return { $ta: name, b64: bytesToB64(swapped(bytes, arr.BYTES_PER_ELEMENT)) };
}

export function decodeTyped(obj, where = '') {
  const Ctor = TYPED[obj.$ta];
  if (!Ctor) throw new Error(`save: unknown typed array "${obj.$ta}" at ${where || 'root'}`);
  if (typeof obj.b64 !== 'string') throw new Error(`save: typed array at ${where} has no data`);
  const bytes = swapped(b64ToBytes(obj.b64), Ctor.BYTES_PER_ELEMENT);
  if (bytes.length % Ctor.BYTES_PER_ELEMENT) throw new Error(`save: typed array at ${where} has a broken length`);
  return new Ctor(bytes.buffer, 0, bytes.length / Ctor.BYTES_PER_ELEMENT);
}

/** Deep copy of value with typed arrays encoded. Throws on functions, Maps, non-finite plain numbers. */
export function encodeValue(v, where = '') {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error(`save: ${where || 'root'} is ${v}; plain numbers must be finite (use a typed array)`);
    return v;
  }
  if (ArrayBuffer.isView(v)) return encodeTyped(v);
  if (Array.isArray(v)) return v.map((x, i) => encodeValue(x, `${where}[${i}]`));
  if (typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
    const out = {};
    for (const k of Object.keys(v)) {
      if (v[k] === undefined) continue;
      out[k] = encodeValue(v[k], where ? `${where}.${k}` : k);
    }
    return out;
  }
  throw new Error(`save: ${where || 'root'} is a ${typeof v === 'object' ? v.constructor?.name : typeof v}, which a save cannot hold`);
}

/** Inverse of encodeValue. */
export function decodeValue(v, where = '') {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((x, i) => decodeValue(x, `${where}[${i}]`));
  if (typeof v.$ta === 'string') return decodeTyped(v, where);
  const out = {};
  for (const k of Object.keys(v)) out[k] = decodeValue(v[k], where ? `${where}.${k}` : k);
  return out;
}
