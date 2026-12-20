import {isDeepStrictEqual} from 'node:util';
import {decodeTyped} from '../../saves/codec.js';

// Compare JSON wire values. Do not round floats, sort records, ignore extra
// keys or accept a different byte encoding for a numerically equal column.
export function compare(actual, expected, label) {
  function fail(path, a, b) {
    function show(v) {
      if (Object.is(v, -0)) return '-0';
      if (Array.isArray(v)) return '[array length ' + v.length + ']';
      if (v && typeof v === 'object') return '{' + Object.keys(v).slice(0, 5).join(', ') + '}';
      return String(v).slice(0, 100);
    }
    throw Error(path + ': native ' + show(a) + ', browser ' + show(b));
  }
  function visit(a, b, path) {
    if (Object.is(a, b)) return;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' ||
        Array.isArray(a) !== Array.isArray(b)) fail(path, a, b);
    if (a.$ta && a.$ta === b.$ta && !isDeepStrictEqual(a, b)) {
      const x = decodeTyped(a, path), y = decodeTyped(b, path);
      if (x.length !== y.length) fail(path + '.length', x.length, y.length);
      for (let i = 0; i < x.length; i++)
        if (!Object.is(x[i], y[i])) fail(path + '[' + i + ']', x[i], y[i]);
    }
    for (const key of Object.keys(b)) {
      if (!Object.hasOwn(a, key)) fail(path + '.' + key, undefined, b[key]);
      visit(a[key], b[key], path + '.' + key);
    }
    for (const key of Object.keys(a))
      if (!Object.hasOwn(b, key)) fail(path + '.' + key, a[key], undefined);
  }
  visit(actual, expected, label);
}
