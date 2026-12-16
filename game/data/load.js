// Table loading. Works in Node (file: URLs) and in a browser or worker (http(s) URLs via fetch).
// A table source is a folder holding manifest.json plus one <name>.json per table:
//   manifest.json : { "schemaVersion": 1, "tables": ["goods", "professions", ...] }
//   <name>.json   : { "table": "<name>", "schemaVersion": 1, "rows": [ { "id": "...", ... }, ... ] }
// Row order in the file is the dense index the core uses for typed arrays. Ids never change.

import { hashValue } from '../core/hash.js';

export const DEFAULT_TABLES_URL = new URL('./tables/', import.meta.url); // data/tables/, written by tools/md2json.js

async function readText(url) {
  if (url.protocol === 'file:') {
    const { readFile } = await import('node:fs/promises');
    return readFile(url, 'utf8');
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`load: ${url} -> HTTP ${res.status}`);
  return res.text();
}

async function readJson(url) {
  const text = await readText(url);
  try { return JSON.parse(text); } catch (e) { throw new Error(`load: ${url} is not valid JSON: ${e.message}`); }
}

function toDirUrl(base) {
  const u = new URL(base instanceof URL ? base.href : String(base), DEFAULT_TABLES_URL);
  if (!u.pathname.endsWith('/')) u.pathname += '/';
  return u;
}

function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

/** Load one source folder. Returns { names, raw: {name: json}, hash }. */
export async function loadSource(base) {
  const dir = toDirUrl(base);
  const manifest = await readJson(new URL('manifest.json', dir));
  if (!Array.isArray(manifest.tables)) throw new Error(`load: ${dir}manifest.json has no "tables" list`);
  const raw = {};
  for (const name of manifest.tables) {
    const json = await readJson(new URL(`${name}.json`, dir));
    if (json.table !== name) throw new Error(`load: ${name}.json says table "${json.table}"`);
    if (!Number.isInteger(json.schemaVersion)) throw new Error(`load: ${name}.json has no integer schemaVersion`);
    if (!Array.isArray(json.rows)) throw new Error(`load: ${name}.json has no rows array`);
    raw[name] = json;
  }
  return { names: [...manifest.tables], raw, hash: hashValue(raw) };
}

/**
 * loadTables(sources, { check }) -> { tables, hash, sources: [{ url, names, hash }] }
 *   sources : array of folder URLs/paths, e.g. [tablesUrl, mapUrl]. Table names must not repeat.
 *   check   : optional (tables) => string[] of errors (the table checker, tables/check.js). Errors throw.
 *   tables[name] = { table, schemaVersion, rows (frozen), index: Map id -> row position }
 *   hash    : 16 hex chars over every loaded table (sorted keys), the "tables hash" written into saves.
 */
export async function loadTables(sources = [DEFAULT_TABLES_URL], { check } = {}) {
  const tables = {};
  const allRaw = {};
  const info = [];
  for (const src of sources) {
    const s = await loadSource(src);
    for (const name of s.names) {
      if (tables[name]) throw new Error(`load: table "${name}" appears in more than one source`);
      const json = s.raw[name];
      const index = new Map();
      json.rows.forEach((row, i) => {
        if (typeof row.id !== 'string' || !row.id) throw new Error(`load: ${name} row ${i} has no string id`);
        if (index.has(row.id)) throw new Error(`load: ${name} has duplicate id "${row.id}"`);
        index.set(row.id, i);
      });
      tables[name] = { table: name, schemaVersion: json.schemaVersion, rows: deepFreeze(json.rows), index };
      allRaw[name] = json;
    }
    info.push({ url: toDirUrl(src).href, names: s.names, hash: s.hash });
  }
  if (check) {
    const errors = check(tables);
    if (errors && errors.length) throw new Error(`table check failed:\n  ${errors.join('\n  ')}`);
  }
  return { tables: Object.freeze(tables), hash: hashValue(allRaw), sources: info };
}
