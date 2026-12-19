// The table checker: refuses bad tables before a 64-year run does.
//
//   checkTables(tables, { partial }) -> { errors: string[], warnings: string[] }
//   check(tables)                     -> string[]  (errors only; pass as loadTables(..., { check }))
//
// `tables` is either the loader's shape (tables[name] = { rows, index }) or plain arrays (tables[name] = rows).
// Errors are things the game cannot run with (missing ids, dangling references, a method with no building,
// a tech that unlocks nothing, a leg with no terrain, bad numbers). Warnings are design inconsistencies worth a look.
// partial: true skips "table missing" errors and does not resolve references into tables that are not present
// (used for small test fixtures that hold only a few tables).

import { SCHEMAS } from './schemas/index.js';
import { checkRow } from './schema.js';
import { mapChecks } from './map-checks.js';

const EXPECTED_COUNTS = { professions: 11, techs: 129, interest_groups: 9, difficulty: 3 };
const EXPECTED_LAW_GROUPS = 19;

function rowsOf(t) {
  if (!t) return null;
  if (Array.isArray(t)) return t;
  if (Array.isArray(t.rows)) return t.rows;
  return null;
}

function labelOf(table, row, i) {
  const id = row && typeof row.id === 'string' && row.id ? row.id : `#${i}`;
  return `${table}[${id}]${row && row.source ? ` (${row.source})` : ''}`;
}

export function checkTables(tables, { partial = false, schemas = SCHEMAS } = {}) {
  const errors = [];
  const warnings = [];
  const rows = {};
  const ids = {};
  for (const name of Object.keys(tables)) {
    const r = rowsOf(tables[name]);
    if (!r) { errors.push(`${name}: has no rows list`); continue; }
    rows[name] = r;
  }

  // 1. Tables present, ids present and unique.
  for (const [name, schema] of Object.entries(schemas)) {
    if (!rows[name] && schema.required && !partial) errors.push(`${name}: table is missing`);
  }
  for (const [name, list] of Object.entries(rows)) {
    const seen = new Map();
    list.forEach((row, i) => {
      if (!row || typeof row.id !== 'string' || !row.id) { errors.push(`${labelOf(name, row, i)}: row ${i} has no id`); return; }
      if (seen.has(row.id)) errors.push(`${labelOf(name, row, i)}: duplicate id "${row.id}" (first at row ${seen.get(row.id)})`);
      else seen.set(row.id, i);
    });
    ids[name] = seen;
  }
  const ctx = { has: (t) => !!ids[t], hasId: (t, id) => !!ids[t] && ids[t].has(id) };

  // 2. Each row against its schema.
  for (const [name, list] of Object.entries(rows)) {
    const schema = schemas[name];
    if (!schema) { warnings.push(`${name}: no schema for this table (not checked)`); continue; }
    list.forEach((row, i) => {
      const label = labelOf(name, row, i);
      errors.push(...checkRow(row, schema, label, ctx));
      for (const rule of schema.rowRules || []) for (const m of rule(row, ctx)) errors.push(`${label}: ${m}`);
    });
  }

  // 3. Rules across tables.
  const R = (n) => rows[n] || [];
  const byId = (n) => new Map(R(n).map((r) => [r.id, r]));
  const L = (n, r) => labelOf(n, r, R(n).indexOf(r));

  // Buildings and methods.
  if (rows.buildings && rows.methods) {
    const buildings = byId('buildings');
    const methodsOf = new Map();
    for (const m of R('methods')) {
      if (!m.building) { errors.push(`${L('methods', m)}: method has no building`); continue; }
      const b = buildings.get(m.building);
      if (!b) { errors.push(`${L('methods', m)}: method has no building ("${m.building}" does not exist)`); continue; }
      // a public building's methods (V3 government_administration, university) set its staff and goods; what it makes (Bureaucracy, research) is not a good
      if (b.public && (m.outputs || []).length) errors.push(`${L('methods', m)}: public building "${b.id}" cannot make goods`);
      if (!b.public && !(m.outputs || []).length) errors.push(`${L('methods', m)}.outputs: the list is empty`);
      if (!methodsOf.has(b.id)) methodsOf.set(b.id, []);
      methodsOf.get(b.id).push(m);
      if (m.start && m.needs && m.needs.length) warnings.push(`${L('methods', m)}: marked "start" but also needs ${m.needs.join(', ')}`);
    }
    for (const b of R('buildings')) {
      if (!b.public && !methodsOf.has(b.id)) errors.push(`${L('buildings', b)}: building has no production methods`);
      const ms = methodsOf.get(b.id) || [];
      const startTechs = new Set(R('techs').filter((t) => t.startPool).map((t) => t.id));
      const openAt1836 = ms.some((m) => m.start || ((m.needs || []).length && m.needs.every((n) => startTechs.has(n))));
      if (!b.public && ms.length && !openAt1836 && b.start) warnings.push(`${L('buildings', b)}: unlocked at start but every method needs a tech outside the 1836 start pool`);
    }
  }

  // Techs: prerequisites, cycles, and "unlocks nothing".
  if (rows.techs) {
    const techs = byId('techs');
    const buildingsById = byId('buildings');
    const usedBy = new Map(R('techs').map((t) => [t.id, []]));
    const use = (techId, what) => { if (usedBy.has(techId)) usedBy.get(techId).push(what); };
    for (const m of R('methods')) for (const t of m.needs || []) use(t, `method ${m.id}`);
    for (const m of R('methodsteps')) for (const t of m.needs || []) use(t, `step ${m.id}`);
    for (const t of R('techs')) for (const g of t.grants || []) use(t.id, `${g.kind} ${g.id}`);   // instruments, projects and orders the tables cannot name
    for (const b of R('buildings')) for (const t of b.unlockTechs || []) use(t, `building ${b.id}`);
    for (const l of R('laws')) for (const t of l.needs || []) use(t, `law ${l.id}`);
    for (const g of [...R('goods'), ...R('services')]) for (const t of g.eraTechs || []) use(t, `good ${g.id}`);

    for (const t of R('techs')) {
      if (t.tier === 'retired') continue;   // kept only so saves load: never researched
      const text = (t.unlocks || '').trim();
      const emptyText = !text || /^[—–-]+$/.test(text);
      if (emptyText && usedBy.get(t.id).length === 0) errors.push(`${L('techs', t)}: tech unlocks nothing (no unlock text and no method, building, law or good needs it)`);
      else if (usedBy.get(t.id).length === 0 && !(t.unlockIds || []).length) warnings.push(`${L('techs', t)}: unlocks only effects in text; no method, building, law or good in the tables names it`);
      for (const n of t.needs || []) {
        const p = techs.get(n);
        if (p && p.decade > t.decade) warnings.push(`${L('techs', t)}: needs ${n} from a later decade (${p.decade} > ${t.decade})`);
      }
      if (t.unlockIds !== undefined && !Array.isArray(t.unlockIds)) { errors.push(`${L('techs', t)}.unlockIds: should be a list of ids`); continue; }
      // A tech that names a building in its unlock text should be needed by that building or one of its methods.
      for (const u of t.unlockIds || []) {
        const b = buildingsById.get(u);
        if (!b) {
          if (!['goods', 'services', 'methods'].some((n) => ctx.hasId(n, u)) && rows.buildings) warnings.push(`${L('techs', t)}: unlock text names \`${u}\`, which is not a building, good, service or method id (a field name, or a missing row?)`);
          continue;
        }
        const linked = (b.unlockTechs || []).includes(t.id) || [...R('methods'), ...R('methodsteps')].some((m) => m.building === u && (m.needs || []).includes(t.id));
        if (!linked) warnings.push(`${L('techs', t)}: unlock text names \`${u}\` but neither that building nor any of its methods needs ${t.id}`);
      }
    }
    // Cycles in prerequisites.
    const state = new Map();
    const visit = (id, path) => {
      if (state.get(id) === 2) return;
      if (state.get(id) === 1) { errors.push(`techs: prerequisite cycle ${[...path.slice(path.indexOf(id)), id].join(' -> ')}`); return; }
      state.set(id, 1);
      for (const n of (techs.get(id) || {}).needs || []) if (techs.has(n)) visit(n, [...path, id]);
      state.set(id, 2);
    };
    for (const id of techs.keys()) visit(id, []);
  }

  // Legs: terrain, duplicates.
  if (rows.legs) {
    const pairs = new Map();
    for (const g of R('legs')) {
      if (!g.terrain || !String(g.terrain).trim()) errors.push(`${L('legs', g)}: leg has no terrain`);
      const key = [g.from, g.to].sort().join('|');
      if (pairs.has(key)) errors.push(`${L('legs', g)}: same two states as leg ${pairs.get(key)}`);
      else pairs.set(key, g.id);
    }
    if (rows.states) {
      const linked = new Set(R('legs').flatMap((g) => [g.from, g.to]));
      for (const s of R('states')) if (!linked.has(s.id)) warnings.push(`${L('states', s)}: no land leg touches this state`);
    }
  }

  // States and nations.
  if (rows.states && rows.nations) {
    const states = byId('states');
    for (const n of R('nations')) {
      const cap = states.get(n.capital);
      if (cap && cap.nation !== n.id) errors.push(`${L('nations', n)}: capital "${n.capital}" belongs to ${cap.nation ?? 'no nation'}`);
      if (cap && !cap.capital) warnings.push(`${L('nations', n)}: capital "${n.capital}" is not marked ★ in the state list`);
      const count = R('states').filter((s) => s.nation === n.id).length;
      if (n.stateCount !== undefined && count !== n.stateCount) warnings.push(`${L('nations', n)}: says ${n.stateCount} states, the state list has ${count}`);
    }
  }

  // Full map checks C1-C12 (specs/P8-map-start.md s.4.6; only with the sea_zones table, i.e. data/aurelith).
  if (rows.sea_zones) {
    const m = mapChecks(R);
    errors.push(...m.errors);
    warnings.push(...m.warnings);
  }

  // Interest groups: leanings per profession add to 100.
  if (rows.interest_groups && rows.professions) {
    for (const p of R('professions')) {
      const raw = R('interest_groups').map((g) => (g.leanings || {})[p.id]);
      if (raw.some((v) => v === null) || raw.every((v) => v === undefined)) continue; // null = set by holdings (owners)
      const vals = raw.filter((v) => typeof v === 'number');
      const sum = vals.reduce((a, b) => a + b, 0);
      if (Math.abs(sum - 100) > 1) warnings.push(`interest_groups: leanings of ${p.id} add to ${sum}, not 100`);
    }
  }

  // Laws: steps in order, every group scored.
  if (rows.laws) {
    const groups = new Map();
    for (const l of R('laws')) {
      if (!groups.has(l.group)) groups.set(l.group, []);
      groups.get(l.group).push(l);
      if (rows.interest_groups) {
        const missing = R('interest_groups').map((g) => g.id).filter((g) => !(g in (l.stances || {})));
        if (missing.length) errors.push(`${L('laws', l)}: no stance for ${missing.join(', ')}`);
      }
    }
    for (const [g, steps] of groups) {
      const orders = steps.map((s) => s.order).sort((a, b) => a - b);
      if (orders.some((o, i) => o !== i + 1)) errors.push(`laws: group "${g}" step order is ${orders.join(',')}, expected 1..${steps.length}`);
    }
    if (groups.size !== EXPECTED_LAW_GROUPS) warnings.push(`laws: ${groups.size} law groups, the design says ${EXPECTED_LAW_GROUPS}`);
  }

  // Professions: codes unique.
  if (rows.professions) {
    const codes = new Map();
    for (const p of R('professions')) {
      if (codes.has(p.code)) errors.push(`${L('professions', p)}: code "${p.code}" also used by ${codes.get(p.code)}`);
      else codes.set(p.code, p.id);
    }
  }

  // Goods and services share one id space (methods name both).
  if (rows.goods && rows.services) {
    for (const s of R('services')) if (ids.goods.has(s.id)) errors.push(`${L('services', s)}: id "${s.id}" is also a goods id`);
  }

  for (const [name, n] of Object.entries(EXPECTED_COUNTS)) {
    if (rows[name] && rows[name].length !== n) warnings.push(`${name}: ${rows[name].length} rows, the design says ${n}`);
  }
  return { errors, warnings };
}

/** Loader hook: loadTables(sources, { check }) throws when this returns any error. */
export function check(tables) {
  return checkTables(tables).errors;
}

/** Same, for a source set that holds only some tables (test fixtures). */
export function checkPartial(tables) {
  return checkTables(tables, { partial: true }).errors;
}
