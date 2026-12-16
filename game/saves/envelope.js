// The save envelope (ARCHITECTURE.md section 9, build_plan 6.4). No DOM, no Node APIs.
//
//   makeEnvelope(sim, { gameVersion, nation })    -> envelope (plain JSON-ready object, typed arrays encoded)
//   serialiseSave(envelope)                       -> string
//   parseSave(text)                               -> envelope (header checked, still encoded)  throws SaveError
//   openEnvelope(envelope, { tables, tablesHash }) -> { sim, notes }                      throws SaveError
//
// A save never half-loads: every check and every migration runs on a copy before a sim is returned.

import { createWorld, dateOf, STATE_SHAPE_VERSION } from '../core/state.js';
import { remapBuildings } from '../core/production.js';
import { initBases } from '../core/services.js';
import { restoreRng } from '../core/rng.js';
import { encodeValue, decodeValue } from './codec.js';
import { SAVE_VERSION, MIGRATIONS, SaveError, migrate } from './migrations.js';

export { SAVE_VERSION, SaveError };
export const SAVE_FORMAT = 'lon-save';
const ID_TABLES = ['goods', 'states', 'nations']; // the tables whose row order is a world-state axis

function idsOf(tables) {
  const ids = {};
  for (const t of ID_TABLES) ids[t] = tables[t].rows.map((r) => r.id);
  return ids;
}

/** Snapshot of a running sim. Copies everything, so the sim can keep running afterwards. */
export function makeEnvelope(sim, { gameVersion = '0.0.0', nation = null } = {}) {
  const { world } = sim;
  if (world.shapeVersion !== STATE_SHAPE_VERSION) {
    throw new SaveError(`world shape ${world.shapeVersion} does not match STATE_SHAPE_VERSION ${STATE_SHAPE_VERSION}`, 'bad-shape');
  }
  const rng = sim.rng.getState();
  return {
    format: SAVE_FORMAT,
    saveVersion: SAVE_VERSION,
    gameVersion: String(gameVersion),
    tablesHash: sim.tablesHash ?? null,
    seed: rng.seed,
    rng,
    week: world.week,
    date: dateOf(world.week, world.startYear),
    nation,
    ids: idsOf(sim.tables),
    inbox: encodeValue(sim.inbox, 'inbox'),
    state: encodeValue(world, 'state'),
  };
}

export function serialiseSave(envelope) {
  return JSON.stringify(envelope);
}

/** Parse and check the outer shape. Recognises v1 saves and refuses them with the agreed message. */
export function parseSave(text) {
  let obj;
  try { obj = typeof text === 'string' ? JSON.parse(text) : text; } catch (e) {
    throw new SaveError(`This file is not a readable save (${e.message}).`, 'not-json');
  }
  checkHeader(obj);
  return obj;
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isU32x4 = (a) => Array.isArray(a) && a.length === 4 && a.every((x) => Number.isInteger(x) && x >= 0 && x <= 0xffffffff);

const bad = (what) => { throw new SaveError(`This save is damaged: ${what}.`, 'damaged'); };

/** Format and version only: what must hold before migrations run (older versions may lack later fields). */
export function checkHeader(env, maxVersion = SAVE_VERSION) {
  if (!isObj(env)) throw new SaveError('This file is not a Ledger of Nations save.', 'not-a-save');
  if (env.format !== SAVE_FORMAT) {
    if ('fv' in env || ('N' in env && 'S' in env)) {
      throw new SaveError('This save was made with version 1; start a new game.', 'v1');
    }
    throw new SaveError('This file is not a Ledger of Nations save.', 'not-a-save');
  }
  if (!Number.isInteger(env.saveVersion) || env.saveVersion < 0) bad('save version missing');
  if (env.saveVersion > maxVersion) {
    throw new SaveError(`This save was made with a newer version of the game (save version ${env.saveVersion}, this game reads up to ${maxVersion}).`, 'too-new');
  }
}

/** Full check of a current-version envelope (encoded or decoded state). */
export function checkEnvelope(env, maxVersion = SAVE_VERSION) {
  checkHeader(env, maxVersion);
  if (env.saveVersion !== maxVersion) bad(`save version ${env.saveVersion} was not migrated to ${maxVersion}`);
  if (typeof env.gameVersion !== 'string') bad('game version missing');
  if (env.tablesHash !== null && typeof env.tablesHash !== 'string') bad('tables hash missing');
  if (typeof env.seed !== 'string') bad('seed missing');
  if (!isObj(env.rng) || env.rng.seed !== env.seed || !isObj(env.rng.streams)) bad('random streams missing');
  for (const [name, words] of Object.entries(env.rng.streams)) if (!isU32x4(words)) bad(`random stream "${name}"`);
  if (!Number.isInteger(env.week) || env.week < 0) bad('week missing');
  if (!isObj(env.ids)) bad('id lists missing');
  for (const t of ID_TABLES) {
    if (!Array.isArray(env.ids[t]) || !env.ids[t].every((x) => typeof x === 'string')) bad(`id list "${t}"`);
  }
  if (!Array.isArray(env.inbox)) bad('command queue missing');
  if (!isObj(env.state)) bad('world state missing');
  if (env.state.week !== env.week) bad('week does not match the world state');
  const d = env.state.dims;
  if (!isObj(d) || d.nGoods !== env.ids.goods.length || d.nStates !== env.ids.states.length || d.nNations !== env.ids.nations.length) {
    bad('world sizes do not match the id lists');
  }
}

/**
 * openEnvelope(envelope, { tables, tablesHash, migrations, target }) -> { sim, notes }
 * notes are alert-strip items: { kind: 'save-migrated' | 'tables-changed' | 'ids-removed' | 'ids-added', ... }.
 * migrations/target are for tests; the game uses the defaults.
 */
export function openEnvelope(envelope, { tables, tablesHash = null, migrations = MIGRATIONS, target = SAVE_VERSION } = {}) {
  if (!tables) throw new Error('openEnvelope: tables are required');
  const raw = typeof envelope === 'string' ? parseSave(envelope) : envelope;
  checkHeader(raw, target);
  // Decode into a fresh copy: the caller's envelope is never changed.
  let env;
  try { env = decodeValue(raw, 'save'); } catch (e) { bad(`unreadable data (${e.message})`); }

  const { env: cur, notes } = migrate(env, tables, { migrations, target });
  checkEnvelope(cur, target);

  let world = cur.state;
  if (tablesHash && cur.tablesHash && tablesHash !== cur.tablesHash) {
    notes.push({ kind: 'tables-changed', from: cur.tablesHash, to: tablesHash });
  }
  const nowIds = idsOf(tables);
  if (ID_TABLES.some((t) => !sameList(cur.ids[t], nowIds[t]))) {
    world = remapWorld(world, cur.ids, tables, notes);
  }

  checkShape(world, tables);

  const rng = restoreRng(cur.rng);
  const sim = { tables, tablesHash: tablesHash ?? cur.tablesHash, world, rng, inbox: cur.inbox };
  return { sim, notes: notes.map((n) => ({ week: world.week, ...n })) };
}

// Every typed array a new game has must be there, of the same kind and length (a short or missing
// array would otherwise load and be read as NaN or crash later in the run).
function checkShape(world, tables) {
  const fresh = createWorld(tables, { startYear: world.startYear });
  for (const [section, value] of Object.entries(fresh)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    for (const [k, arr] of Object.entries(value)) {
      if (!ArrayBuffer.isView(arr)) continue;
      const got = world[section]?.[k];
      if (!ArrayBuffer.isView(got) || got.constructor !== arr.constructor || got.length !== arr.length) {
        bad(`${section}.${k} is missing or has the wrong size`);
      }
    }
  }
}

const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// ---- Tables changed under a save: move every per-state / per-nation / per-state x good value to the new row order.
// Rows that no longer exist are dropped (with a note); new rows take the value a new game would give them.
// SECTION_AXES lists each world section whose typed arrays follow a table axis. Owners adding a section
// with typed arrays add it here. Arrays in FROM_TABLES hold table indices and are rebuilt from the tables.
export const SECTION_AXES = {
  states: ['states'],
  nations: ['nations'],
  markets: ['states', 'goods'],
  stocks: ['states', 'goods'],
  flows: ['states', 'goods'],
  mods: ['states', 'goods'],
  households: ['states'],
};
// Sections without saved ids for their axis (Phase 1: services, per state x service): when the tables change
// they restart from a new game's values (prices at base). TODO(saves): add services ids to envelope.ids.
export const RESET_ON_REMAP = new Set(['services']);
export const FROM_TABLES = new Set(['states.nation']);
// Lists of records that hold table indices (firms, buildings, banks) need their own remapper from Phase 1:
// REMAP_LISTS[section] = (records, maps, tables) => records. Empty lists need none.
export const REMAP_LISTS = { buildings: remapBuildings }; // buildings: core/production.js (package B)
// Phase 2 sections remapped after the rest (they need the remapped stocks): trade (cash per nation, held per
// nation x state x good; routes are re-found at the next search, goods waiting or in transit land as trader held
// stock at their state), legs (restart from a new game; closed legs re-synced from the overrides), continent
// (overseas region x good arrays follow the goods axis).
export const LATE_SECTIONS = new Set(['trade', 'legs', 'continent']);

function indexMap(oldIds, newIds) {
  const pos = new Map(newIds.map((id, i) => [id, i]));
  return oldIds.map((id) => pos.get(id) ?? -1);
}

function remapWorld(old, oldIds, tables, notes) {
  const nowIds = idsOf(tables);
  const maps = {};
  for (const t of ID_TABLES) {
    maps[t] = indexMap(oldIds[t], nowIds[t]);
    const removed = oldIds[t].filter((_, i) => maps[t][i] < 0);
    const kept = new Set(oldIds[t]);
    const added = nowIds[t].filter((id) => !kept.has(id));
    if (removed.length) notes.push({ kind: 'ids-removed', table: t, ids: removed });
    if (added.length) notes.push({ kind: 'ids-added', table: t, ids: added });
  }
  // Phase 3 finance (banks, credit, sites, invest: per nation x op / month rings, records with table indices) has no
  // remapper yet: refuse cleanly rather than half-load. TODO(saves): remap finance sections when the tables change.
  if (old.fin) throw new SaveError('The tables changed and the finance sections (banks, credit, sites) cannot be moved to the new tables yet.', 'cannot-remap');
  const fresh = createWorld(tables, { startYear: old.startYear });
  const out = { ...old, dims: fresh.dims };
  const oldGoods = old.dims.nGoods, newGoods = fresh.dims.nGoods;

  for (const [section, value] of Object.entries(old)) {
    if (!value || typeof value !== 'object' || section === 'dims' || LATE_SECTIONS.has(section)) continue;
    if (Array.isArray(value)) {
      if (value.length && REMAP_LISTS[section]) out[section] = REMAP_LISTS[section](value, maps, tables);
      else if (value.length && section !== 'alerts') {
        throw new SaveError(`The tables changed and "${section}" cannot be moved to the new tables yet.`, 'cannot-remap');
      }
      continue;
    }
    if (RESET_ON_REMAP.has(section)) { out[section] = fresh[section]; continue; }
    const axes = SECTION_AXES[section];
    const typedKeys = Object.keys(value).filter((k) => ArrayBuffer.isView(value[k]));
    if (!typedKeys.length) continue;
    if (!axes) throw new SaveError(`The tables changed and "${section}" has no known axes.`, 'cannot-remap');
    const next = { ...value };
    for (const k of typedKeys) {
      const path = `${section}.${k}`;
      const base = fresh[section]?.[k];
      if (FROM_TABLES.has(path) && base) { next[k] = base; continue; }
      const src = value[k];
      const dst = base ? base.slice() : new src.constructor(axes.reduce((n, t) => n * fresh.dims[dimKey(t)], 1));
      if (axes.length === 1) {
        const m = maps[axes[0]];
        if (src.length !== m.length) throw new SaveError(`The save is damaged: ${path} has the wrong length.`, 'damaged');
        for (let i = 0; i < m.length; i++) if (m[i] >= 0) dst[m[i]] = src[i];
      } else {
        const ms = maps.states, mg = maps.goods;
        if (src.length !== ms.length * mg.length) throw new SaveError(`The save is damaged: ${path} has the wrong length.`, 'damaged');
        for (let s = 0; s < ms.length; s++) {
          if (ms[s] < 0) continue;
          for (let g = 0; g < mg.length; g++) if (mg[g] >= 0) dst[ms[s] * newGoods + mg[g]] = src[s * oldGoods + g];
        }
      }
      next[k] = dst;
    }
    out[section] = next;
  }
  // A reset services section starts every base at 1: re-price the null-base services (priced from wages).
  if (RESET_ON_REMAP.has('services') && out.services) initBases(out, tables);
  remapPhase2(old, out, fresh, maps, tables);
  return out;
}

/** Phase 2 sections (LATE_SECTIONS) after the stocks moved to the new axes. */
function remapPhase2(old, out, fresh, maps, tables) {
  const nG = fresh.dims.nGoods, nS = fresh.dims.nStates, oG = old.dims.nGoods, oS = old.dims.nStates;
  const mg = maps.goods, ms = maps.states, mn = maps.nations;
  if (old.trade) {
    const t = old.trade, f = fresh.trade, nt = { ...f, exceptions: [], overrides: [] };
    for (const k of ['cash', 'startCash', 'boughtWeek', 'noCash']) {
      if (!t[k]) continue;
      nt[k] = f[k].slice();
      for (let n = 0; n < mn.length; n++) if (mn[n] >= 0) nt[k][mn[n]] = t[k][n];
    }
    nt.held = new Float64Array(fresh.dims.nNations * nS * nG);
    const addHeld = (n, s, g, q) => { if (n >= 0 && s >= 0 && g >= 0 && q > 0) nt.held[(n * nS + s) * nG + g] += q; };
    for (let n = 0; n < mn.length; n++) for (let s = 0; s < oS; s++) for (let g = 0; g < oG; g++) {
      addHeld(mn[n], ms[s], mg[g], t.held[(n * oS + s) * oG + g]);
    }
    for (const r of t.routes ?? []) if (r.waiting > 0 && r.src >= 0) addHeld(mn[r.nation], ms[r.src], mg[r.good], r.waiting);
    for (const lot of t.lots ?? []) {
      if (!(lot.dst >= 0) || !(lot.qty > 0)) continue;
      const n = mn[lot.nation], s = ms[lot.dst], g = mg[lot.good];
      if (s < 0 || g < 0) continue;
      const i = s * nG + g;
      out.stocks.inTransit[i] -= lot.qty;
      if (n >= 0) { out.stocks.qty[i] += lot.qty; addHeld(n, s, g, lot.qty); }
    }
    const goodOk = (id) => id == null || tables.goods.index.has(id);
    const natOk = (id) => id == null || tables.nations.index.has(id);
    nt.exceptions = (t.exceptions ?? []).filter((e) => goodOk(e.good) && natOk(e.nation));
    nt.overrides = (t.overrides ?? []).filter((o) => goodOk(o.good) && natOk(o.nation) && natOk(o.target)
      && (o.state == null || tables.states.index.has(o.state)) && (o.leg == null || tables.legs?.index?.has(o.leg)));
    out.trade = nt;
  }
  if (old.legs) {
    out.legs = fresh.legs;
    const closed = out.legs.closed;
    for (const o of out.trade?.overrides ?? []) {
      const l = o.kind === 'close_leg' ? tables.legs?.index?.get(o.leg) : undefined;
      if (l !== undefined) closed[l] = 1;
    }
  }
  if (old.continent) {
    const c = { ...old.continent }, o = c.overseas;
    if (o) {
      const nR = o.purse.length, R = 52, no = { ...o };
      for (const [k, a] of Object.entries(o)) {
        if (!ArrayBuffer.isView(a)) continue;
        const per = a.length === nR * oG ? 1 : a.length === nR * oG * R ? R : 0;
        if (!per) continue;
        const b = new a.constructor(nR * nG * per);
        for (let r = 0; r < nR; r++) for (let g = 0; g < oG; g++) {
          if (mg[g] < 0) continue;
          for (let w = 0; w < per; w++) b[((r * nG) + mg[g]) * per + w] = a[((r * oG) + g) * per + w];
        }
        no[k] = b;
      }
      c.overseas = no;
    }
    out.continent = c;
  }
}

const dimKey = (t) => ({ states: 'nStates', nations: 'nNations', goods: 'nGoods' })[t];
