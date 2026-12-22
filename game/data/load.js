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
 * foldFarmhands(name, rows) -> rows: the 18 Dec 2026 profession change (Farm Laborers merged into Laborers) read from an
 * older table: startHouseholds rows "state:farmhands" fold into "state:hands" (heads and money add up, the per-head values
 * are heads-weighted), and a "people" map (states rows) adds its farmhands into hands. Anything else passes unchanged.
 */
function foldFarmhands(name, rows) {
  if (name === 'startHouseholds') {
    if (!rows.some((r) => typeof r.id === 'string' && r.id.endsWith(':farmhands'))) return rows;
    const SUM = ['heads', 'cash', 'incE'], AVG = ['wage', 'spendRef', 'wlNorm', 'onPlot', 'lit', 'wl'];
    const byId = new Map(rows.map((r) => [r.id, r]));
    const out = [];
    for (const r of rows) {
      if (!r.id.endsWith(':farmhands')) {
        const f = byId.get(r.id.replace(/:hands$/, ':farmhands'));
        if (!r.id.endsWith(':hands') || !f) { out.push(r); continue; }
        const a = r.heads ?? 0, b = f.heads ?? 0, t = a + b, m = { ...r };
        for (const k of SUM) if (k in r || k in f) m[k] = (r[k] ?? 0) + (f[k] ?? 0);
        for (const k of AVG) if (k in r || k in f) m[k] = t > 0 ? ((r[k] ?? 0) * a + (f[k] ?? 0) * b) / t : (r[k] ?? f[k]);
        if (r.wl !== undefined || f.wl !== undefined) m.wl = Math.round(m.wl);
        if (r.ages && f.ages && t > 0) m.ages = Object.fromEntries(Object.keys(r.ages).map((k) => [k, (r.ages[k] * a + (f.ages[k] ?? 0) * b) / t]));
        out.push(m);
      } else if (!byId.has(r.id.replace(/:farmhands$/, ':hands'))) out.push({ ...r, id: r.id.replace(/:farmhands$/, ':hands') });
    }
    return out;
  }
  if (!rows.some((r) => r.people && 'farmhands' in r.people)) return rows;
  return rows.map((r) => {
    if (!r.people || !('farmhands' in r.people)) return r;
    const { farmhands, ...rest } = r.people;
    return { ...r, people: { ...rest, hands: (rest.hands ?? 0) + farmhands } };
  });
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
      json.rows = foldFarmhands(name, json.rows);
      const index = new Map();
      json.rows.forEach((row, i) => {
        if (typeof row.id !== 'string' || !row.id) throw new Error(`load: ${name} row ${i} has no string id`);
        if (index.has(row.id)) throw new Error(`load: ${name} has duplicate id "${row.id}"`);
        index.set(row.id, i);
      });
      tables[name] = { table: name, schemaVersion: json.schemaVersion, rows: deepFreeze(json.rows), index };
      // Keep map provenance on the runtime table, outside the hashed raw data.
      if (name === 'nations' && toDirUrl(src).href === new URL('./earth1836/', import.meta.url).href)
        tables[name].mapId = 'earth1836';
      else if (name === 'nations' && toDirUrl(src).href === new URL('./americas/', import.meta.url).href)
        tables[name].mapId = 'americas';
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
