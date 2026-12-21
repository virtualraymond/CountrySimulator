#!/usr/bin/env node
// Scenario tool: run ONE precisely set-up scenario (default 1 year, 1 seed) and print a compact table.
//   node tools/scenario.js scenarios/grain_shock.json [--seed N] [--years Y] [--quiet]
//   node tools/scenario.js grain_shock            (looks in scenarios/<name>.json, then .js)
// File format: ARCHITECTURE.md s.11 and the ledger-scenario skill. Exit 0 = every expectation PASS and the ledger
// held, 1 = a FAIL or a ledger break, 2 = bad file or a crash.
//
// Reuses the harness internals: resolveSources (tables + map), loadTables, the Phase 1 ledger checks, the Phase 1
// measures (lib/phase1.js, "measure" key -> metric.* values). Starting overrides and events are applied BETWEEN
// weeks (before the ledger's begin), so the weekly ledger checks still see every week whole; the tool keeps its
// own "injected" totals so the year's ledger summary balances too. Stock is only ever set through the stock
// helpers (an owner holds every unit), money through plain cells (counted as injected).

import { readFile } from 'node:fs/promises';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { loadTables } from '../data/load.js';
import { createSim, runWeek, STAGES, COMMAND_HANDLERS } from '../core/tick.js';
import { stageAInit, stageAStages } from './stagea.js';
import { createLedger, LedgerError, PHASE1_CHECKS, DEFAULT_CHECKS } from '../core/ledger.js';
import { PHASE2_CHECKS } from '../core/trade/checks.js';
import { isRegionEnd, regionOf, takeTraderHeld } from '../core/trade/traders.js';
import { dateOf, makeBuilding, listServices } from '../core/state.js';
import { moneyTotal, pay, HOLDER } from '../core/money.js';
import { addHeld, takeHeld, addStore, takeStore, heldOf } from '../core/market/stocks.js';
import { recipeOf } from '../core/production.js';
import * as production from '../core/production.js';
import * as services from '../core/services.js';
import { resolveSources, checkScenario } from '../harness/lib/scenario.js';
import { createPhase1 } from '../harness/lib/phase1.js';
import { PHASE3_CHECKS } from '../core/finance/checks.js';
import * as banks from '../core/finance/banks.js';
import * as currency from '../core/finance/currency.js';
import * as bonds from '../core/finance/bonds.js';
import { GATE, CB, MANUAL } from '../core/finance/centralbank.js';
import { nationCash, cashCell } from '../core/money.js';
// Plug-ins (specs/INDEX.md s.3, R27): each package's change-block keys, pseudo paths, ledger checks and axes live in its
// own file tools/scenario-keys/<pkg>.js (registry.js documents the shape). One import line per package, pre-wired.
import { PLUGINS, pluginKeys } from './scenario-keys/registry.js';
import './scenario-keys/lead.js';
import './scenario-keys/p4labour.js';
import './scenario-keys/p4pop.js';
import './scenario-keys/p5budget.js';
import './scenario-keys/p5politics.js';
import './scenario-keys/p6research.js';
import './scenario-keys/p6paths.js';
import './scenario-keys/p7.js';
import './scenario-keys/p8.js';
import './scenario-keys/p9.js';
import './scenario-keys/p10.js';
import './scenario-keys/p10rail.js';

// Fixed axes of later phases (specs/INDEX.md s.3): ids in the order of the typed arrays that use them.
export const AGE_IDS = Object.freeze(['child', 'work', 'old']);                                   // P4-population
export const TAX_IDS = Object.freeze(['head', 'land', 'duty', 'profit', 'income']);              // P5-budget TAX
export const BAND_IDS = Object.freeze(['lower', 'middle', 'upper']);                            // P5-budget BAND
export const LINE_IDS = Object.freeze(['admin', 'education', 'health', 'police', 'subsidies', 'infra', 'state_works',
  'relief', 'works', 'interest', 'repay', 'food_guarantee', 'export_subsidy', 'politics', 'buyout', 'bank_rescue', 'licences', 'embassies']);                        // P5-budget LINE

export const GAME_DIR = new URL('../', import.meta.url);
export const SCENARIOS_DIR = new URL('scenarios/', GAME_DIR);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// ---------------------------------------------------------------- paths: "markets.price[state=t5_a0][good=grain]"

/** Axes a bracket key can name, from the loaded tables (dense row order = typed-array order). */
function axesOf(tables) {
  const ax = {};
  const add = (name, ids) => { ax[name] = { ids, index: new Map(ids.map((id, i) => [id, i])) }; };
  add('state', tables.states.rows.map((r) => r.id));
  add('nation', tables.nations.rows.map((r) => r.id));
  add('good', tables.goods.rows.map((r) => r.id));
  add('service', listServices(tables).map((r) => r.id));
  for (const t of ['professions', 'legs']) if (tables[t]) add(t.slice(0, -1), tables[t].rows.map((r) => r.id));
  if (tables.overseas_regions) add('region', tables.overseas_regions.rows.map((r) => r.id));
  // later phases' axes (wave 0): age, tax, band, line fixed; tech, group, lawGroup from the tables
  add('age', [...AGE_IDS]);
  add('tax', [...TAX_IDS]);
  add('band', [...BAND_IDS]);
  add('line', [...LINE_IDS]);
  if (tables.techs) add('tech', tables.techs.rows.map((r) => r.id));
  if (tables.interest_groups) add('group', tables.interest_groups.rows.map((r) => r.id));
  if (tables.laws) {
    const groups = [];
    for (const r of [...tables.laws.rows].sort((a, b) => (a.groupOrder ?? 0) - (b.groupOrder ?? 0))) if (!groups.includes(r.group)) groups.push(r.group);
    add('lawGroup', groups);
  }
  for (const p of PLUGINS) if (p.axes) for (const [name, ids] of Object.entries(p.axes(tables))) if (!ax[name]) add(name, ids);
  return ax;
}

/** parsePath("a.b[x][y=z].c@7") -> { segs: [{name}|{keys:[...]}], at: 7|null, text } */
export function parsePath(text) {
  const m = /^(.*?)(?:@(-?\d+))?$/.exec(text.trim());
  const body = m[1], at = m[2] === undefined ? null : Number(m[2]);
  const segs = [];
  const re = /\.?([A-Za-z_$][\w$]*)|(\[[^\]]*\])+/g;
  let pos = 0, r;
  while ((r = re.exec(body))) {
    if (r.index !== pos) throw new Error(`bad path "${text}" near "${body.slice(pos)}"`);
    if (r[1] !== undefined) segs.push({ name: r[1] });
    else segs.push({ keys: [...r[0].matchAll(/\[([^\]]*)\]/g)].map((k) => k[1].trim()) });
    pos = re.lastIndex;
  }
  if (pos !== body.length || !segs.length) throw new Error(`bad path "${text}"`);
  return { segs, at, text: body };
}

/** Dense index of keys on a flat array of `len` cells. Keys: "id", "axis=id", a whole number, or "*" (expand only). */
function denseIndex(ax, keys, len, path) {
  const cand = (k) => {
    if (/^-?\d+$/.test(k)) return [{ axis: null, i: Number(k) }];
    const eq = k.indexOf('=');
    if (eq > 0) {
      const a = k.slice(0, eq).trim(), id = k.slice(eq + 1).trim();
      if (!ax[a]) throw new Error(`${path}: unknown axis "${a}" (known: ${Object.keys(ax).join(', ')})`);
      const i = ax[a].index.get(id);
      if (i === undefined) throw new Error(`${path}: no ${a} "${id}"`);
      return [{ axis: a, i }];
    }
    const out = Object.entries(ax).filter(([, v]) => v.index.has(k)).map(([a, v]) => ({ axis: a, i: v.index.get(k) }));
    if (!out.length) throw new Error(`${path}: "${k}" is not a state, nation, good or service id`);
    return out;
  };
  const size = (c) => (c.axis ? ax[c.axis].ids.length : null);
  if (keys.length === 1) {
    const cs = cand(keys[0]);
    const ok = cs.filter((c) => c.axis === null || size(c) === len);
    if (ok.length !== 1) throw new Error(`${path}: cannot tell which axis "${keys[0]}" is for an array of ${len} (write axis=id)`);
    return ok[0].i;
  }
  if (keys.length === 2) {
    const ok = [];
    for (const a of cand(keys[0])) for (const b of cand(keys[1])) {
      const sa = size(a), sb = size(b);
      if (sa !== null && sb !== null && sa * sb === len) ok.push([a, b]);
      else if (sa !== null && sb === null && len % sa === 0) ok.push([a, { ...b, n: len / sa }]);
    }
    if (ok.length !== 1) throw new Error(`${path}: cannot tell the axes of [${keys.join('][')}] for an array of ${len} (write axis=id)`);
    const [a, b] = ok[0];
    return a.i * (len / ax[a.axis].ids.length) + b.i;
  }
  throw new Error(`${path}: at most 2 keys per array`);
}

/**
 * resolve(sim, ax, parsed) -> { holder, key, get(), set(v), base, kind }
 * Walks the world. Arrays of records ({id}) take one key (the id or index); flat arrays (typed or plain) take one or
 * two dense keys; plain objects take a property name. base: the cell's base price (markets.* -> goods basePrice,
 * services.* -> services.base), else null.
 */
function resolve(sim, ax, p) {
  const { world, tables } = sim;
  let obj = world, holder = null, key = null, root = null, cellGood = null, cellSvc = null;
  for (const seg of p.segs) {
    if (holder !== null) obj = holder[key];
    if (obj === null || obj === undefined) throw new Error(`${p.text}: nothing at "${key}"`);
    if (seg.name !== undefined) {
      if (!(seg.name in obj)) throw new Error(`${p.text}: no field "${seg.name}"`);
      root ??= seg.name;
      holder = obj; key = seg.name;
      continue;
    }
    const keys = seg.keys;
    if (Array.isArray(obj) && obj.length && obj[0] && typeof obj[0] === 'object' && 'id' in obj[0]) {
      const i = /^\d+$/.test(keys[0]) ? Number(keys[0]) : obj.findIndex((r) => r.id === keys[0].replace(/^\w+=/, ''));
      if (i < 0 || i >= obj.length) throw new Error(`${p.text}: no record "${keys[0]}"`);
      holder = obj; key = i;
    } else if (ArrayBuffer.isView(obj) || Array.isArray(obj)) {
      // households.<field>[state] on a per state x profession array (wave 0: one money holder per group): the state's
      // sum over professions; setting it spreads the new total over the groups in proportion to what they hold (all
      // to the state's first group when they hold nothing; the Phase 1 stand-in keeps a state's money there)
      const nS = world.dims.nStates, nP = ax.profession?.ids.length ?? 1;
      if (root === 'households' && keys.length === 1 && nP > 1 && obj.length === nS * nP && seg === p.segs.at(-1)) {
        const st = ax.state.index.get(keys[0].replace(/^state=/, ''));
        if (st !== undefined) {
          const arr = obj, o = st * nP;
          const get = () => { let t = 0; for (let q = 0; q < nP; q++) t += arr[o + q]; return t; };
          const set = (v) => {
            const t = get();
            if (t !== 0) { for (let q = 0; q < nP; q++) arr[o + q] *= v / t; } else { arr.fill(0, o, o + nP); arr[o] = v; }
          };
          return { holder: { get value() { return get(); } }, key: 'value', root, get, set, base: null };
        }
      }
      const i = denseIndex(ax, keys, obj.length, p.text);
      if (i < 0 || i >= obj.length) throw new Error(`${p.text}: index ${i} outside 0..${obj.length - 1}`);
      holder = obj; key = i;
      const nG = world.dims.nGoods, nK = listServices(tables).length;
      if (obj.length === world.dims.nStates * nG) cellGood = i % nG;
      if (nK && obj.length === world.dims.nStates * nK) cellSvc = i;
    } else {
      if (keys.length !== 1) throw new Error(`${p.text}: one key for an object`);
      holder = obj; key = keys[0];
    }
  }
  let base = null;
  if (root === 'markets' && cellGood !== null) base = tables.goods.rows[cellGood].basePrice ?? 1;
  if (root === 'services' && cellSvc !== null) base = world.services.base[cellSvc];
  return { holder, key, root, get: () => holder[key], set: (v) => { holder[key] = v; }, base };
}

/** isPseudo(path): a built-in or plug-in pseudo path (read-only, not a world cell). */
function isPseudo(path) {
  return PSEUDO.test(path) || PLUGINS.some((p) => p.pseudo.some((x) => x.re.test(path)));
}

/** Expand "*" keys (print fields only) into one path per id of the matching axis. */
function expandStar(sim, ax, text) {
  if (!text.includes('[*]')) return [text];
  const out = [];
  for (const axis of Object.keys(ax)) {
    for (const id of ax[axis].ids) {
      const t = text.replace('[*]', `[${axis}=${id}]`);
      try { const more = expandStar(sim, ax, t); for (const x of more) { resolve(sim, ax, parsePath(x)); out.push(x); } }
      catch { /* this axis does not fit the array */ }
    }
    if (out.length) return out;
  }
  throw new Error(`${text}: "*" fits no axis`);
}

// ---------------------------------------------------------------- applying overrides (between weeks only)

function stockOwner(sim, s, g, owner) {
  const { world, tables } = sim;
  if (owner === 'store') return null;
  if (owner) {
    const b = world.buildings.find((x) => x.id === owner);
    if (!b) throw new Error(`stock owner: no building "${owner}"`);
    if (b.state !== s) throw new Error(`stock owner: building "${owner}" is not in that state`);
    return b;
  }
  // default owner: the first building in the state whose recipe makes the good, else the treasury's store
  return world.buildings.find((b) => b.state === s && recipeOf(tables, b).outputs.some((o) => o.item.kind === 'good' && o.item.idx === g)) ?? null;
}

/** setStock(sim, s, g, qty, owner): the state's stock of g becomes qty; the change goes to / comes from `owner`. */
function setStock(sim, s, g, qty, owner) {
  const { world, tables } = sim;
  if (!(qty >= 0)) throw new Error('stock qty must be >= 0');
  const i = s * world.dims.nGoods + g;
  let d = qty - world.stocks.qty[i];
  const b = stockOwner(sim, s, g, owner);
  if (d > 0) { if (b) addHeld(world, tables, b, g, d); else addStore(world, s, g, d); return; }
  // lowering: take from the named owner first, then the store, then any building, in dense order
  const takers = [b, null, ...world.buildings.filter((x) => x.state === s && x !== b)];
  for (const t of takers) {
    if (d >= -1e-12) break;
    const have = t ? heldOf(tables, t, g) : world.stocks.store[i];
    const q = Math.min(have, -d);
    if (q > 0) { if (t) takeHeld(world, tables, t, g, q); else takeStore(world, s, g, q); d += q; }
  }
  // then traders' held stock (a frozen 1836 start has some; P8-start), nations in dense order
  const nS = world.dims.nStates, nG = world.dims.nGoods;
  for (let n = 0; n < world.dims.nNations && d < -1e-12; n++) {
    const q = Math.min(world.trade?.held?.[(n * nS + s) * nG + g] ?? 0, -d);
    if (q > 0) { takeTraderHeld(world, n, s, g, q); d += q; }
  }
  if (Math.abs(world.stocks.qty[i] - qty) <= 1e-9 * Math.max(1, qty)) world.stocks.qty[i] = qty; // rounding residue of the sum of owners
}

function idOf(tables, table, id, what) {
  const i = tables[table].index.get(id);
  if (i === undefined) throw new Error(`${what}: unknown ${table.slice(0, -1)} "${id}"`);
  return i;
}

function applyBuildingOp(run, op) {
  const { sim } = run; const { world, tables } = sim;
  const find = () => {
    const i = world.buildings.findIndex((b) => b.id === op.id);
    if (i < 0) throw new Error(`buildings ${op.op}: no building "${op.id}"`);
    return i;
  };
  switch (op.op) {
    case 'add': {
      if (world.buildings.some((b) => b.id === op.id)) throw new Error(`buildings add: "${op.id}" exists`);
      if (!tables.buildings?.index.has(op.type)) throw new Error(`buildings add: unknown type "${op.type}"`);
      const b = makeBuilding(tables, { id: op.id, type: op.type, state: idOf(tables, 'states', op.state, 'buildings add'),
        capacity: op.capacity ?? op.jobs ?? op.levels ?? 1, method: op.method });
      if (op.cash) b.cash = op.cash;
      world.buildings.push(b);
      return;
    }
    case 'remove': {
      const i = find(), b = world.buildings[i];
      for (const [gid, q] of Object.entries(b.held)) { // its stock leaves the world (counted as injected, negative)
        const g = tables.goods.index.get(gid);
        if (g !== undefined) takeHeld(world, tables, b, g, q);
      }
      if (b.cash) pay(world, HOLDER.BUILDING, i, HOLDER.OWNERS, world.states.nation[b.state], b.cash); // cash to owners
      if (b.cash < 0) pay(world, HOLDER.OWNERS, world.states.nation[b.state], HOLDER.BUILDING, i, -b.cash);
      world.buildings.splice(i, 1);
      run.pins.delete(op.id);
      return;
    }
    case 'level': { const b = world.buildings[find()]; b.capacity = op.capacity; b.built = op.built ?? op.capacity; if (!b.plot) b.levels = Math.max(1, Math.ceil(b.built - 1e-6)); return; }
    case 'method': { const b = world.buildings[find()]; b.method = op.method; return; }
    case 'run': {
      find();
      if (!(op.run >= 0 && op.run <= 1)) throw new Error('buildings run: run must be 0..1');
      run.pins.set(op.id, { run: op.run, until: op.weeks ? run.week + op.weeks : Infinity });
      return;
    }
    default: throw new Error(`buildings: unknown op "${op.op}" (add, remove, level, method, run)`);
  }
}

/** Laws per nation through the game's own command handlers (same checks as a player's command). */
function applyLaws(run, laws) {
  const cmds = [];
  for (const [nation, l] of Object.entries(laws)) {
    if (l.economicSystem !== undefined) cmds.push({ kind: 'set_economic_system', nation, args: { law: l.economicSystem } });
    if (l.planOrder !== undefined) cmds.push({ kind: 'set_plan_order', nation, args: { order: l.planOrder } });
    for (const d of l.decrees ?? []) cmds.push({ kind: 'set_decree', nation, args: { on: true, ...d } });
    for (const o of l.storeOrders ?? []) cmds.push({ kind: 'set_store_order', nation, args: o });
    if (l.banking !== undefined || l.monetaryStandard !== undefined) setFinanceLaws(run, nation, l);
  }
  for (const c of cmds) applyCommand(run, c);
}

// ---------------------------------------------------------------- Phase 3 change-block keys (CONTRACTS.md s.9)

const BANKING_NAMES = { none: 0, no_banking: 0, free: 1, free_banking: 1, chartered: 2, chartered_banks: 2, central: 3, central_bank: 3 };
const needFin = (run, what) => { if (!run.sim.world.fin) throw new Error(`${what}: finance is off ("finance": false)`); };
const nationIdx = (run, id, what) => idOf(run.sim.tables, 'nations', id, what);
/** A ctx for finance calls made between weeks (reasons and alerts of the set-up are kept out of the counts). */
function finCtx(run) {
  const { sim } = run;
  return { tables: sim.tables, world: sim.world, rng: sim.rng, date: dateOf(sim.world.week, sim.world.startYear),
    scratch: {}, reason(r) { (run.setupReasons ??= []).push({ week: sim.world.week, ...r }); }, alert() {} };
}

/** laws { <nation>: { banking, monetaryStandard } }. Central bank law set here takes the LOLR reserve (20% of the vault) as at start. */
function setFinanceLaws(run, nation, l) {
  needFin(run, `laws ${nation}`);
  const { world } = run.sim, n = nationIdx(run, nation, 'laws');
  if (l.banking !== undefined) {
    const id = String(l.banking).replace(/^banking\./, '');
    const b = BANKING_NAMES[id];
    if (b === undefined) throw new Error(`laws ${nation}: unknown banking "${l.banking}" (none, free, chartered, central)`);
    world.nations.banking[n] = b;
    const C = world.central, B = world.banks;
    if (b === banks.BANKING.CENTRAL && C && !(C.gold[n] > 0) && !(C.silver[n] > 0)) {
      const par = world.nations.par[n], sp = world.continent.bullion.silverPrice;
      const g = CB.LOLR_START * B.gold[n], sv = CB.LOLR_START * B.silver[n];
      B.gold[n] -= g; C.gold[n] += g; B.silver[n] -= sv; C.silver[n] += sv;
      B.cbDebt[n] -= (g + sv * sp) / par;
    }
    banks.roomOf(world, n, run.sim.tables);
  }
  if (l.monetaryStandard !== undefined) {
    const st = currency.standardOf(l.monetaryStandard, -1);
    if (st < 0) throw new Error(`laws ${nation}: unknown monetaryStandard "${l.monetaryStandard}"`);
    currency.switchStandard(world, n, st);
  }
}

/** techs { <nation>: [ids] }: known techs (the tool adds a techs table of the finance gates when the map has none). */
function setTechs(run, techs) {
  needFin(run, 'techs');
  const { world, tables } = run.sim, nT = tables.techs?.rows.length ?? 0;
  for (const [nation, ids] of Object.entries(techs)) {
    const n = nationIdx(run, nation, 'techs');
    for (const id of ids) {
      const t = tables.techs?.index.get(id);
      if (t === undefined) throw new Error(`techs ${nation}: unknown tech "${id}"`);
      world.nations.tech[n * nT + t] = 1;
    }
  }
}

/**
 * finance { <nation>: { conf, capital, bankRate, limitFactor, foreignLimit } }. capital moves vault gold
 * by the difference (metal counted as injected) so the bank's balance sheet still balances; conf also resets the
 * Strain memory (no false Strain alert from the set-up).
 */
function setFinance(run, fin) {
  needFin(run, 'finance');
  const { world, tables } = run.sim, B = world.banks, C = world.central;
  for (const [nation, f] of Object.entries(fin)) {
    const n = nationIdx(run, nation, 'finance');
    if (f.capital !== undefined) {
      const d = f.capital - B.capital[n], g = d * world.nations.par[n];
      if (B.gold[n] + g < 0) throw new Error(`finance ${nation}: capital ${f.capital} needs more vault gold than the bank has`);
      B.gold[n] += g; B.capital[n] = f.capital; run.fin.goldInjected += g;
    }
    if (f.conf !== undefined) {
      B.conf[n] = f.conf; B.confTarget[n] = f.conf;
      B.confRing.fill(f.conf, n * 4, n * 4 + 4);
    }
    if (f.bankRate !== undefined) { C.rate[n] = f.bankRate; C.rateTarget[n] = f.bankRate; C.manual[n] |= MANUAL.RATE; }
    if (f.limitFactor !== undefined) { C.limitFactor[n] = f.limitFactor; C.manual[n] |= MANUAL.LIMIT; }
    if (f.foreignLimit !== undefined) world.credit.foreignLimit[n] = f.foreignLimit;
    banks.roomOf(world, n, tables);
  }
}

/**
 * loans [{ bank, borrower (building id), principal, rate?, kind? ('term') }]: a loan booked as at the start (set-up:
 * no room or tech checks). LEND: the borrower's deposit grows by the principal (a foreign bank ships the metal).
 */
function addLoans(run, list) {
  needFin(run, 'loans');
  const { world } = run.sim, ctx = finCtx(run), C = world.credit;
  for (const l of list) {
    const m = nationIdx(run, l.bank, 'loans');
    const b = world.buildings.findIndex((x) => x.id === l.borrower);
    if (b < 0) throw new Error(`loans: no building "${l.borrower}"`);
    if (!(l.principal > 0)) throw new Error('loans: principal must be > 0');
    const cur = world.states.nation[world.buildings[b].state], foreign = cur !== m;
    const rate = l.rate ?? banks.loanRate(banks.bankRateOf(world, m), world.banks.conf[m], foreign);
    const rec = { id: C.nextId++, bank: m, kind: l.kind ?? 'term', bType: HOLDER.BUILDING, bId: b, cur, principal: 0,
      arrears: 0, rate, weekly: 0, start: world.week, missedMonths: 0, foreign };
    C.loans.push(rec);
    (world.buildings[b].loanIds ??= []).push(rec.id);
    banks.bankOp(ctx, m, banks.OP.LEND, HOLDER.BUILDING, b, l.principal, rec);
    banks.roomOf(world, m, run.sim.tables);
  }
}

/** bonds [{ nation, face, kind? ('10y') }]: the government borrows now (bonds.issue: home banks, owners, foreign banks). */
function issueBonds(run, list) {
  needFin(run, 'bonds');
  const ctx = finCtx(run);
  for (const b of list) bonds.issue(ctx, nationIdx(run, b.nation, 'bonds'), { face: b.face, kind: b.kind ?? '10y', purpose: 'scenario' });
}

/** profits [{ state, type, perUnit, older? }]: the (state, type) profit ring (per unit a month): last 12 = perUnit, first 24 = older (default perUnit). */
function setProfits(run, list) {
  needFin(run, 'profits');
  const { world, tables } = run.sim, inv = world.invest, R = 36;
  const nT = tables.buildings.rows.length;
  for (const p of list) {
    const s = idOf(tables, 'states', p.state, 'profits'), t = idOf(tables, 'buildings', p.type, 'profits');
    const o = (s * nT + t) * R;
    inv.profitRing.fill(p.older ?? p.perUnit, o, o + 24);
    inv.profitRing.fill(p.perUnit, o + 24, o + R);
  }
}

function applyCommand(run, cmd) {
  const { sim } = run;
  const h = COMMAND_HANDLERS[cmd.kind];
  if (!h) throw new Error(`unknown command "${cmd.kind}"`);
  const bad = [];
  const ctx = { tables: sim.tables, world: sim.world, rng: sim.rng, date: dateOf(sim.world.week, sim.world.startYear),
    scratch: {}, reason() {}, alert(a) { bad.push(a); } };
  h(ctx, { nation: null, args: {}, seq: -1, ...cmd });
  if (bad.length) throw new Error(`command ${cmd.kind} ${JSON.stringify(cmd.args)} rejected: ${bad.map((a) => a.code ?? a.kind).join(', ')}`);
}

/** Generic setter. stocks.qty / stocks.store go through the stock helpers so every unit keeps an owner. */
function setPath(run, text, value) {
  const { sim, ax } = run;
  const p = parsePath(text);
  const r = resolve(sim, ax, p);
  if (r.holder === sim.world.stocks.qty || r.holder === sim.world.stocks.store) {
    const nG = sim.world.dims.nGoods, s = Math.floor(r.key / nG), g = r.key % nG;
    const owner = r.holder === sim.world.stocks.store ? 'store' : undefined;
    const target = r.holder === sim.world.stocks.store ? sim.world.stocks.qty[r.key] - sim.world.stocks.store[r.key] + value : value;
    return setStock(sim, s, g, target, owner);
  }
  if (r.holder === sim.world.stocks.inTransit) throw new Error(`${text}: goods in transit are set by freight (Phase 2)`);
  const nat = sim.world.nations;
  if (sim.world.fin && (r.holder === nat.par || r.holder === nat.metalPar)) return setPar(run, r.key, value);
  if (typeof r.get() === 'number' && typeof value !== 'number') throw new Error(`${text}: needs a number`);
  r.set(value && typeof value === 'object' ? structuredClone(value) : value);
  return undefined;
}

/**
 * setPar(run, n, par) with finance on: a re-denomination at the start. par and metalPar move together (silver
 * standard: metalPar = par / silver price) and the vault and hoard metal are rescaled so every bank's balance sheet
 * keeps its value in its own currency (the metal difference is counted as injected gold).
 */
function setPar(run, n, par) {
  const { world } = run.sim, nat = world.nations, B = world.banks, C = world.central;
  if (!(par > 0)) throw new Error('par must be > 0');
  const k = par / nat.par[n], sp = world.continent.bullion.silverPrice;
  const before = B.gold[n] + B.hoardGold[n] + C.gold[n];
  for (const [o, f] of [[B, 'gold'], [B, 'silver'], [B, 'hoardGold'], [B, 'hoardSilver'], [C, 'gold'], [C, 'silver']]) o[f][n] *= k;
  run.fin.goldInjected += B.gold[n] + B.hoardGold[n] + C.gold[n] - before;
  nat.par[n] = par;
  nat.metalPar[n] = nat.standard[n] === currency.STANDARD.SILVER ? par / sp : par;
  world.continent.bullion.parNoted[n] = par;
}

/** goldOf(world): all gold, world-wide: bank vaults, hoards, central banks, overseas purses (0 without finance). */
function goldOf(w) {
  if (!w.fin) return 0;
  let t = 0;
  for (let n = 0; n < w.dims.nNations; n++) t += w.banks.gold[n] + w.banks.hoardGold[n] + w.central.gold[n];
  for (const p of w.continent.overseas?.purse ?? []) t += p;
  return t;
}

/** One block of changes (the "start" block or an event). Order: laws, buildings, stocks, set, commands, shocks. */
function applyBlock(run, blk, where) {
  const { sim } = run; const { world, tables } = sim;
  const m0 = moneyTotal(world), q0 = Float64Array.from(world.stocks.qty);
  const fin = world.fin, c0 = fin ? nationCash(world) : null, ops0 = fin ? Float64Array.from(world.flows.bankOp) : null;
  const made0 = fin ? Float64Array.from(world.flows.metalMade) : null;
  const gold0 = fin ? goldOf(world) : 0, gInj0 = fin ? run.fin.goldInjected : 0, gMade0 = fin ? run.fin.goldMade : 0;
  try {
    if (blk.techs) setTechs(run, blk.techs);
    if (blk.laws) applyLaws(run, blk.laws);
    if (blk.finance) setFinance(run, blk.finance);
    for (const op of blk.buildings ?? []) applyBuildingOp(run, op);
    if (blk.loans) addLoans(run, blk.loans);
    if (blk.profits) setProfits(run, blk.profits);
    if (blk.bonds) issueBonds(run, blk.bonds);
    for (const st of blk.stocks ?? []) {
      setStock(sim, idOf(tables, 'states', st.state, 'stocks'), idOf(tables, 'goods', st.good, 'stocks'), st.qty, st.owner);
    }
    for (const [path, v] of Object.entries(blk.set ?? {})) setPath(run, path, v);
    const pk = pluginKeys();
    for (const k of Object.keys(blk)) {                      // plug-in keys (tools/scenario-keys), in the block's key order
      const h = pk.get(k);
      if (h) h.fn(run, blk[k], where);
    }
    for (const c of blk.commands ?? []) applyCommand(run, c);
    for (const sh of blk.shock ? [blk.shock] : blk.shocks ?? []) applyShock(run, sh);
  } catch (e) { throw new Error(`${where}: ${e.message}`); }
  run.inj.money += moneyTotal(world) - m0;
  for (let i = 0; i < q0.length; i++) run.inj.goods[i] += world.stocks.qty[i] - q0[i];
  if (fin) {
    // bank ops booked by the block (loans, write-offs, mints) count as created / destroyed; other cash changes
    // (set paths, building removal) as injected; deposits follow so the 'deposits' check sees a whole week.
    const nN = world.dims.nNations, c1 = nationCash(world), ops = world.flows.bankOp;
    for (let n = 0; n < nN; n++) {
      let byOps = 0;
      for (let op = 0; op < banks.OP_MONEY.length; op++) {
        const v = ops[op * nN + n] - ops0[op * nN + n];
        if (banks.OP_MONEY[op] > 0) run.fin.created[n] += v; else if (banks.OP_MONEY[op] < 0) run.fin.destroyed[n] += v;
        byOps += banks.OP_MONEY[op] * v;
      }
      const other = c1[n] - c0[n] - byOps;
      if (Math.abs(other) > 1e-9) {     // new cash is coin paid into the banks: deposits and vault gold follow
        const g = other * world.nations.par[n];
        if (world.banks.gold[n] + g < 0) throw new Error(`${where}: removing ${fmt(-other)} of cash needs more vault gold than ${tables.nations.rows[n].id} has`);
        world.banks.deposits[n] += other; world.banks.gold[n] += g;
        run.fin.injected[n] += other; run.fin.goldInjected += g;
      }
    }
    run.fin.goldMade += world.flows.metalMade[0] - made0[0];
    // gold set directly (overseas purses, vault / hoard paths) and not counted above: injected too
    run.fin.goldInjected += goldOf(world) - gold0 - (run.fin.goldInjected - gInj0) - (run.fin.goldMade - gMade0);
    world.flows.bankOp.set(ops0);                        // counted here; the next week's tick zeroes flows anyway
    world.flows.metalMade.set(made0);
  }
}

/**
 * Named shocks. output: mods.output[state][good] = mult for `weeks` weeks (then back to its old value; no weeks =
 * stays). embargo { nation, against, good?, weeks? } and export_ban { nation, good?, state?, weeks? } become the
 * game's own player override command (core/trade/tariffs.js; at most 26 weeks, default 26): the freight stage blocks
 * the flow the same week (CONTRACTS.md s.2).
 */
function applyShock(run, sh) {
  const { sim } = run;
  switch (sh.kind) {
    case 'output': {
      const path = `mods.output[state=${sh.state}][good=${sh.good}]`;
      const r = resolve(sim, run.ax, parsePath(path));
      const old = r.get();
      r.set(sh.mult);
      if (sh.weeks) run.later.push({ week: run.week + sh.weeks, set: { [path]: old }, about: `end of output shock ${sh.state} ${sh.good}` });
      return;
    }
    case 'embargo': case 'export_ban': {
      const weeks = sh.weeks ?? 26;
      const args = sh.kind === 'embargo'
        ? { kind: 'embargo', target: sh.against, good: sh.good ?? null, weeks }
        : { kind: 'export_ban', good: sh.good ?? null, state: sh.state ?? null, weeks };
      applyCommand(run, { kind: 'override', nation: sh.nation, args });
      run.notes.push(`${sh.kind}: override by ${sh.nation}${sh.against ? ` against ${sh.against}` : ''}${sh.good ? ` on ${sh.good}` : ''}${sh.state ? ` from ${sh.state}` : ''} from week ${run.week} for ${weeks} weeks`);
      return;
    }
    case 'loss': {           // a write-off at the nation's banks: its home loan records in book order, up to amount
      needFin(run, 'shock loss');
      const { world } = sim, n = nationIdx(run, sh.nation, 'shock loss'), ctx = finCtx(run);
      let left = sh.amount;
      for (const L of world.credit.loans) {
        if (!(left > 1e-9)) break;
        if (L.bank !== n || L.bType === banks.BORROWER.BANK) continue;
        left -= banks.writeOff(ctx, L, Math.min(left, L.principal + L.arrears), 'scenario');
      }
      if (left > 1e-9) throw new Error(`shock loss ${sh.nation}: only ${sh.amount - left} of loans to write off`);
      run.notes.push(`loss: ${fmt(sh.amount)} written off at the banks of ${sh.nation} at week ${run.week}`);
      return;
    }
    case 'gold': {           // a gold find: the mint buys it from the nation's owners (MINT; booked as mined)
      needFin(run, 'shock gold');
      const n = nationIdx(run, sh.nation, 'shock gold');
      currency.mintMetal(finCtx(run), n, currency.METAL.GOLD, sh.amount, HOLDER.OWNERS, n);
      return;
    }
    default: throw new Error(`unknown shock "${sh.kind}" (output, embargo, export_ban, loss, gold)`);
  }
}

// ---------------------------------------------------------------- expectations

const CLAUSES = [
  [/\s+from\s+week\s+(\d+)\s+by\s+week\s+(\d+)\s*$/i, (m) => ({ mode: 'by', a: +m[1], w: +m[2] })],
  [/\s+by\s+week\s+(\d+)\s*$/i, (m) => ({ mode: 'by', w: +m[1] })],
  [/\s+at\s+week\s+(\d+)\s*$/i, (m) => ({ mode: 'at', w: +m[1] })],
  [/\s+from\s+week\s+(\d+)\s+to\s+week\s+(\d+)\s*$/i, (m) => ({ mode: 'all', a: +m[1], b: +m[2] })],
  [/\s+from\s+week\s+(\d+)\s*$/i, (m) => ({ mode: 'all', a: +m[1], b: null })],
  [/\s+always\s*$/i, () => ({ mode: 'all', a: 0, b: null })],
  [/\s+at\s+end\s*$/i, () => ({ mode: 'end' })],
  [/\s+at\s+start\s*$/i, () => ({ mode: 'at', w: -1 })],
];
const TOKEN = /\s*(?:(\d+(?:\.\d+)?(?:e[+-]?\d+)?)|("[^"]*")|(>=|<=|==|!=|>|<|[-+*/(),])|([A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*|\[[^\]]*\])*(?:@-?\d+)?))/y;
const FUNCS = { abs: Math.abs, min: Math.min, max: Math.max };
const WORDS = new Set(['base', 'start', 'prev', 'week', ...Object.keys(FUNCS)]);

function tokenize(src) {
  const out = []; TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < src.length) {
    if (/^\s*$/.test(src.slice(TOKEN.lastIndex))) break;
    const at = TOKEN.lastIndex, m = TOKEN.exec(src);
    if (!m) throw new Error(`cannot read "${src.slice(at)}"`);
    if (m[1] !== undefined) out.push({ t: 'num', v: Number(m[1]) });
    else if (m[2] !== undefined) out.push({ t: 'str', v: m[2].slice(1, -1) });
    else if (m[3] !== undefined) out.push({ t: 'op', v: m[3] });
    else out.push({ t: WORDS.has(m[4]) ? 'word' : 'path', v: m[4] });
  }
  return out;
}

/** parseExpr(tokens) -> AST. Grammar: cmp := sum (op sum)?; sum := prod ((+|-) prod)*; prod := unary ((*|/) unary)*. */
function parseExpr(toks) {
  let i = 0;
  const peek = () => toks[i], eat = (v) => { if (toks[i]?.v !== v) throw new Error(`expected "${v}"`); i++; };
  const prim = () => {
    const t = toks[i++];
    if (!t) throw new Error('unexpected end');
    if (t.t === 'num' || t.t === 'str') return { k: 'lit', v: t.v };
    if (t.t === 'op' && t.v === '(') { const e = sum(); eat(')'); return e; }
    if (t.t === 'op' && t.v === '-') return { k: 'neg', a: prim() };
    if (t.t === 'word' && FUNCS[t.v]) { eat('('); const args = [sum()]; while (peek()?.v === ',') { i++; args.push(sum()); } eat(')'); return { k: 'fn', f: t.v, args }; }
    if (t.t === 'word') return { k: 'word', v: t.v };
    if (t.t === 'path') return { k: 'path', v: t.v };
    throw new Error(`unexpected "${t.v}"`);
  };
  const prod = () => { let a = prim(); while (['*', '/'].includes(peek()?.v)) { const o = toks[i++].v; a = { k: 'bin', o, a, b: prim() }; } return a; };
  const sum = () => { let a = prod(); while (['+', '-'].includes(peek()?.v)) { const o = toks[i++].v; a = { k: 'bin', o, a, b: prod() }; } return a; };
  const a = sum();
  const t = peek();
  if (!t || !['>=', '<=', '==', '!=', '>', '<'].includes(t.v)) throw new Error('needs a comparison (>=, <=, ==, !=, >, <)');
  i++;
  const b = sum();
  if (i !== toks.length) throw new Error(`unexpected "${toks[i].v}"`);
  return { k: 'cmp', o: t.v, a, b };
}

function pathsIn(ast, out = new Set()) {
  if (!ast) return out;
  if (ast.k === 'path') out.add(ast.v.replace(/@-?\d+$/, ''));
  for (const x of [ast.a, ast.b, ...(ast.args ?? [])]) pathsIn(x, out);
  return out;
}

/** compileExpectation("<lhs> <op> <rhs> [by week N|at week N|from week A [to week B]|always|at end]") */
export function compileExpectation(e) {
  const src = typeof e === 'string' ? e : e.expect;
  const label = typeof e === 'string' ? e : (e.name ?? e.expect);
  let body = src, when = { mode: 'end' };
  for (const [re, f] of CLAUSES) { const m = re.exec(body); if (m) { when = f(m); body = body.slice(0, m.index); break; } }
  let ast;
  try { ast = parseExpr(tokenize(body)); } catch (err) { throw new Error(`expectation "${src}": ${err.message}`); }
  const lhs = ast.a.k === 'path' ? ast.a.v.replace(/@-?\d+$/, '') : null;
  return { src, label, when, ast, lhs, paths: pathsIn(ast) };
}

/** Value of a watched path at week w (w = -1: the start, after the start overrides). metric.* only at the end. */
function histVal(run, path, w) {
  const h = run.hist.get(path);
  if (!h) return undefined;
  if (path.startsWith('metric.')) return w === run.lastWeek ? h.end : undefined;
  return h.v[w + 1];
}

function evalAst(run, x, ast, w) {
  switch (ast.k) {
    case 'lit': return ast.v;
    case 'neg': return -evalAst(run, x, ast.a, w);
    case 'fn': return FUNCS[ast.f](...ast.args.map((a) => evalAst(run, x, a, w)));
    case 'bin': {
      const a = evalAst(run, x, ast.a, w), b = evalAst(run, x, ast.b, w);
      return ast.o === '+' ? a + b : ast.o === '-' ? a - b : ast.o === '*' ? a * b : a / b;
    }
    case 'word':
      if (ast.v === 'week') return w;
      if (!x.lhs) throw new Error(`"${ast.v}" needs a path on the left`);
      if (ast.v === 'base') { if (run.bases.get(x.lhs) == null) throw new Error(`${x.lhs} has no base price`); return run.bases.get(x.lhs); }
      if (ast.v === 'start') return histVal(run, x.lhs, -1);
      if (ast.v === 'prev') return histVal(run, x.lhs, w - 1);
      break;
    case 'path': {
      const m = /@(-?\d+)$/.exec(ast.v);
      return histVal(run, ast.v.replace(/@-?\d+$/, ''), m ? Number(m[1]) : w);
    }
    case 'cmp': {
      const a = evalAst(run, x, ast.a, w), b = evalAst(run, x, ast.b, w);
      if (a === undefined || b === undefined) return { ok: false, a, b, missing: true };
      const ok = ast.o === '>=' ? a >= b : ast.o === '<=' ? a <= b : ast.o === '>' ? a > b : ast.o === '<' ? a < b
        : ast.o === '==' ? (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)) : a === b)
          : a !== b;
      return { ok, a, b };
    }
  }
  throw new Error(`cannot evaluate ${ast.k}`);
}

function judge(run, x) {
  const end = run.lastWeek;
  const at = (w) => evalAst(run, x, x.ast, w);
  const show = (r, w) => `${fmt(r.a)} vs ${fmt(r.b)}${w === undefined ? '' : ` (week ${w})`}`;
  const { when } = x;
  if (when.mode === 'end' || when.mode === 'at') {
    const w = when.mode === 'end' ? end : when.w;
    if (w > end) return { pass: false, detail: `week ${w} not reached (ran to week ${end})` };
    const r = at(w); return { pass: r.ok, detail: show(r, w) };
  }
  if (when.mode === 'by') {
    const last = Math.min(when.w, end);
    for (let w = when.a ?? 0; w <= last; w++) { const r = at(w); if (r.ok) return { pass: true, detail: `true at week ${w}: ${show(r)}` }; }
    return { pass: false, detail: `never true by week ${when.w}: ${show(at(last), last)}` };
  }
  const b = Math.min(when.b ?? end, end);
  if (when.b !== null && when.b > end) return { pass: false, detail: `week ${when.b} not reached (ran to week ${end})` };
  for (let w = when.a; w <= b; w++) { const r = at(w); if (!r.ok) return { pass: false, detail: `false at week ${w}: ${show(r)}` }; }
  return { pass: true, detail: `weeks ${when.a}-${b}, last ${show(at(b))}` };
}

// ---------------------------------------------------------------- watched values (fields, expectation paths)

/** Pseudo paths: money.total, reasons.<kind> / alerts.<kind> (cumulative counts), ledger.breaks, metric.<name>. */
function readPath(run, path) {
  if (path === 'money.total') {   // gold value of all money; the overseas purses' start (end of week 0) is not counted
    const w = run.sim.world, o = w.continent?.overseas;
    let t = moneyTotal(w);
    if (o) for (const p of o.normalPurse) t -= p;
    return t;
  }
  if (path === 'ledger.breaks') return run.breaks.length;
  for (const p of PLUGINS) for (const x of p.pseudo) { const mm = x.re.exec(path); if (mm) return x.read(run, mm); }
  let m;
  if ((m = /^reasons\.(\w+)$/.exec(path))) return run.reasonCount.get(m[1]) ?? 0;
  if ((m = /^reasons\.(\w+)\.(\w+)$/.exec(path))) return run.reasonAct.get(`${m[1]}.${m[2]}`) ?? 0;
  if ((m = /^alerts(?:\.(\w+)|\[([^\]]+)\])$/.exec(path))) return run.alertCount.get(m[1] ?? m[2]) ?? 0;
  if (path.startsWith('metric.')) return undefined;
  if ((m = ROUTE_PATH.exec(path))) return routeValue(run, m[1], m[2], m[3], m[4]);
  if ((m = FIN_PATH.exec(path))) return finValue(run, m[1], m[2]);
  if (notYet(run.sim.world, path)) return undefined;   // n/a until it exists (overseas: end of week 0; a site: its start)
  const v = resolve(run.sim, run.ax, parsePath(path)).get();
  return typeof v === 'object' && v !== null ? JSON.stringify(v) : v;
}
const PSEUDO = /^(money\.total|ledger\.breaks|reasons\.\w+|alerts(?:\.\w+|\[[^\]]+\])|metric\..+|route\.\w+\[[^\]]+\]|(?:sites\.(?:count|live|started)|credit\.loans\.count|bonds\.debt|money\.(?:created|destroyed|nation)|index\.price)(?:\[[^\]]+\])?|reasons\.\w+\.\w+)$/;

/**
 * Phase 3 pseudo paths (CONTRACTS.md s.9): sites.count (all site records this year, incl. done), sites.live (being
 * built), sites.started (starts since the start; [state:type] the starts of one building type in a state), credit.loans.count (loan records with money owed), bonds.debt[nation],
 * money.created / destroyed [nation] (bank ops since the start, own currency), money.nation[nation] (holder cash),
 * index.price (mean price / base over every state x good that is not a service; [nation]: that nation's states).
 */
const FIN_PATH = /^(sites\.count|sites\.live|sites\.started|credit\.loans\.count|bonds\.debt|money\.created|money\.destroyed|money\.nation|index\.price)(?:\[([^\]]+)\])?$/;
function finValue(run, what, key) {
  const { world, tables } = run.sim;
  let k = key?.replace(/^(nation|state)=/, ''), ty = null;
  if (what === 'sites.started' && k?.includes(':')) [k, ty] = k.split(':');                       // sites.started[state:type]
  const st = k !== undefined && what.startsWith('sites.') ? tables.states.index.get(k) : undefined;   // sites.*[state]
  const n = key === undefined || st !== undefined ? -1 : idOf(tables, 'nations', k, what);
  const siteIn = (x) => (st !== undefined ? x.state === st : n >= 0 ? x.nation === n : true);
  if (what === 'index.price') {
    const nG = world.dims.nGoods, svc = new Set(listServices(tables).map((x) => x.good).filter((g) => g >= 0));
    let t = 0, k = 0;
    for (let s = 0; s < world.dims.nStates; s++) {
      if (n >= 0 && world.states.nation[s] !== n) continue;
      for (let g = 0; g < nG; g++) {
        if (svc.has(g)) continue;
        t += world.markets.price[s * nG + g] / (tables.goods.rows[g].basePrice ?? 1); k++;
      }
    }
    return k ? t / k : undefined;
  }
  if (!world.fin) return undefined;
  switch (what) {
    case 'sites.count': return world.sites.filter(siteIn).length;
    case 'sites.live': return world.sites.filter((x) => !x.done && !x.abandoned && siteIn(x)).length;
    case 'sites.started': {
      if (ty !== null) return st !== undefined ? run.startedType.get(`${st}|${ty}`) ?? 0 : undefined;
      if (st === undefined && n < 0) return run.reasonAct.get('invest.build') ?? 0;
      let c = 0;
      for (const [s2, v] of run.startedIn) if (st !== undefined ? s2 === st : world.states.nation[s2] === n) c += v;
      return c;
    }
    case 'credit.loans.count': return world.credit.loans.filter((L) => L.principal + L.arrears > 1e-9).length;
    case 'bonds.debt': return world.nations.debt[n];
    case 'money.created': return run.fin.created[n];
    case 'money.destroyed': return run.fin.destroyed[n];
    case 'money.nation': return nationCash(world)[n];
  }
  return undefined;
}

/**
 * route.<field>[<from>><to>:<good>] (Phase 2): sum of that field over the trade routes from -> to for the good (any
 * trade sector; ends are state or overseas region ids, '*' = any). 0 when no such route exists yet. Fields: any number
 * on a route record (flow, target, order, bought, waiting, landed, margin, costUnit, srcPrice, freightUnit, ...), plus
 * `freight` (= freightUnit: freight per unit in the destination's money, before the border converted + after) and
 * `count` (routes).
 */
/** Paths into world parts created during the run: continent.overseas (end of week 0). n/a before. */
const LATER = /^continent\.overseas\b/;
/** Parts of the world created during the run: the overseas purses (end of week 0), site records (Phase 3, at their start). */
function notYet(world, path) {
  if (LATER.test(path)) return !world.continent?.overseas;
  const m = /^sites\[(\d+)\]/.exec(path);
  return m ? !(world.sites && world.sites.length > Number(m[1])) : false;
}
const ROUTE_PATH = /^route\.(\w+)\[([^>\]]+)>([^:\]]+):([^\]]+)\]$/;
function routeValue(run, field, from, to, good) {
  const { world, tables } = run.sim;
  const endId = (x) => (isRegionEnd(x) ? tables.overseas_regions?.rows[regionOf(x)]?.id : tables.states.rows[x].id);
  let t = 0;
  for (const r of world.trade?.routes ?? []) {
    if (tables.goods.rows[r.good].id !== good) continue;
    if (from !== '*' && endId(r.src) !== from) continue;
    if (to !== '*' && endId(r.dst) !== to) continue;
    if (field === 'count') t += 1;
    else if (field === 'freight') t += r.freightUnit ?? 0;
    else if (typeof r[field] === 'number') t += r[field];
    else throw new Error(`route.${field}: not a number on route records`);
  }
  return t;
}

function sample(run) {
  for (const [path, h] of run.hist) if (!path.startsWith('metric.')) h.v.push(readPath(run, path));
}

// ---------------------------------------------------------------- the run

/** Production stage with pinned run rates (buildings op "run"): the core stage's calls, a pin step after plan. */
function pinnedProduction(run) {
  return { id: 'production', cadence: 'weekly', phase: 1, run(ctx) {
    if (ctx.world.week === 0) services.initBases(ctx.world, ctx.tables);
    production.beginWeek(ctx);
    production.plan(ctx);
    for (const b of ctx.world.buildings) {
      const p = run.pins.get(b.id);
      if (p && ctx.world.week < p.until) b.run = p.run;
    }
    // wages and idle decay run in stage 2, labour (P4-labour s.3), from the pinned planned run
  } };
}

const DEFAULTS = { startYear: 1836, years: 1, seed: 1, tables: 'data/tables', map: 'earth1836',
  start: {}, events: [], print: {}, expect: [], measure: null, ledger: null, finance: true, init: {}, techTable: null };
const CHECK_SETS = { default: DEFAULT_CHECKS, phase1: PHASE1_CHECKS, phase2: PHASE2_CHECKS, phase3: PHASE3_CHECKS };
/** ledger "all": the Phase 3 set (Phase 2 with finance off) + every plug-in's checks (built when a run starts). */
const allChecks = (finance) => [...(finance ? PHASE3_CHECKS : PHASE2_CHECKS), ...PLUGINS.flatMap((p) => p.checks)];
const FULL_TECHS = new URL('../data/tables/techs.json', import.meta.url);

/** withFullTechs(tables): `"techTable": "full"`: the game's techs table (data/tables/techs.json) for maps without one. */
async function withFullTechs(tables) {
  if (tables.techs) return tables;
  const rows = JSON.parse(await readFile(FULL_TECHS, 'utf8')).rows;
  const deep = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deep(v); } return o; };
  return Object.freeze({ ...tables, techs: Object.freeze({ table: 'techs', schemaVersion: 1, rows: deep(rows), index: new Map(rows.map((r, i) => [r.id, i])) }) });
}

/** A techs table of the finance gates, for maps without one (test maps): the scenario's "techs" key needs it. */
function withGateTechs(tables) {
  if (tables.techs) return tables;
  const rows = [...new Set(Object.values(GATE))].sort().map((id) => Object.freeze({ id }));
  return Object.freeze({ ...tables, techs: Object.freeze({ table: 'techs', schemaVersion: 1, rows: Object.freeze(rows), index: new Map(rows.map((r, i) => [r.id, i])) }) });
}

/** Read a scenario file (.json, or .js / .mjs whose default export is the object). Bare names: scenarios/<name>. */
export async function loadScenarioFile(arg) {
  let url;
  if (/^file:/.test(arg)) url = new URL(arg);
  else if (/[\\/]|\.(json|m?js)$/i.test(arg)) url = pathToFileURL(arg);
  else url = new URL(`${arg}.json`, SCENARIOS_DIR);
  let spec;
  if (/\.m?js$/i.test(url.pathname)) spec = (await import(url.href)).default;
  else {
    try { spec = JSON.parse(await readFile(url, 'utf8')); }
    catch (e) { throw new Error(`scenario ${arg}: ${e.code === 'ENOENT' ? 'file not found' : e.message}`); }
  }
  // Older scenario files name the retained map relative to the former maps directory.
  if (spec.map === '../data/aurelith') spec = { ...spec, map: 'aurelith' };
  return { ...DEFAULTS, name: decodeURIComponent(url.pathname).split('/').pop().replace(/\.(json|m?js)$/i, ''), ...spec };
}

/**
 * runScenarioSpec(spec, { seed, years, onStart, onWeek }) -> { pass, text, expectations, ledger, breaks, notes, sim }
 * onStart(run) after the start block and onWeek(run, out) after each week's sample (tools/warmup.js stage B reads the
 * world through them; they must not change it).
 * onBook reads each settled order book before reuse. Do not mutate or retain it.
 * Weeks are absolute from 0. An event at week W is applied before week W runs. "week N" in an expectation is the
 * world after week N ran; week -1 (start) is the world after the start block.
 */
export async function runScenarioSpec(spec0, { seed, years, onStart = null, onWeek = null, onBook = null } = {}) {
  const spec = { ...DEFAULTS, ...(spec0.fixture ? { map: null, tables: 'maps/testmodel' } : {}), ...spec0, ...(seed !== undefined ? { seed } : {}), ...(years !== undefined ? { years } : {}) };
  checkScenario({ name: spec.name ?? 'scenario', map: spec.map, fixture: spec.fixture, years: spec.years, seeds: [spec.seed], acts: [], checks: [] });
  const { sources } = await resolveSources({ tables: spec.tables, map: spec.map, fixture: spec.fixture });
  const loaded = await loadTables(sources);
  const hash = loaded.hash;
  const init = spec.init ?? {};
  const stageA = init.stageA === true;                  // the warm-up's stage A (tools/stagea.js): finance off, budgets on
  const finance = !stageA && spec.finance !== false && init.finance !== false;
  const usesTechs = JSON.stringify([spec.start, spec.events]).includes('"techs"');
  if (spec.techTable != null && spec.techTable !== 'full') throw new Error('techTable: only "full" is known');
  let tables = spec.techTable === 'full' ? await withFullTechs(loaded.tables) : loaded.tables;
  if (finance && usesTechs) tables = withGateTechs(tables);
  const ledgerId = spec.ledger ?? (finance ? 'phase3' : 'phase2');
  const checkSets = { ...CHECK_SETS, all: allChecks(finance) };
  if (!checkSets[ledgerId]) throw new Error(`ledger "${ledgerId}": use default, phase1, phase2, phase3 or all`);
  if (finance && !['phase3', 'default', 'all'].includes(ledgerId)) throw new Error(`ledger "${ledgerId}" assumes fixed money: use "phase3", "all" or set "finance": false`);
  const sim = createSim({ tables, tablesHash: hash, seed: String(spec.seed), startYear: spec.startYear, finance,
    fiscal: init.fiscal !== false, pop: !stageA && init.pop !== false });
  if (stageA) stageAInit(sim.world, tables, sim.rng);
  const baseStages = stageA ? stageAStages() : STAGES;
  sim.switches = { ...(spec.switches ?? {}) };
  const ax = axesOf(tables);
  const nCells = sim.world.stocks.qty.length;
  const run = { sim, ax, api: { setPath: (t, v) => setPath(run, t, v), applyCommand: (c) => applyCommand(run, c), resolve, parsePath, idOf }, week: 0, pins: new Map(), later: [], notes: [], breaks: [], hist: new Map(), bases: new Map(),
    reasonCount: new Map(), reasonAct: new Map(), startedIn: new Map(), startedType: new Map(), alertCount: new Map(), inj: { money: 0, goods: new Float64Array(nCells) }, lastWeek: -1 };
  const nN = sim.world.dims.nNations;
  const finZero = () => ({ created: new Float64Array(nN), destroyed: new Float64Array(nN), injected: new Float64Array(nN),
    crossIn: new Float64Array(nN), crossOut: new Float64Array(nN), goldMade: 0, goldInjected: 0 });
  run.fin = finZero();

  // start block (week 0, before anything runs); the injected totals restart after it: it IS the starting point
  applyBlock(run, spec.start, 'start');
  for (const p of PLUGINS) if (p.afterStart) p.afterStart(run);
  onStart?.(run);
  run.inj = { money: 0, goods: new Float64Array(nCells) };
  run.fin = finZero();
  const startMoney = moneyTotal(sim.world);
  const startCash = finance ? nationCash(sim.world) : null, startGold = goldOf(sim.world);
  const stockAll = (w) => Float64Array.from(w.stocks.qty, (q, i) => q + w.stocks.inTransit[i] + w.stocks.inQty[i]);   // goods in transit count at their destination, input stocks where they are
  const startQty = stockAll(sim.world);

  // print fields and expectation paths
  const pr = spec.print ?? {};
  const fields = (pr.fields ?? []).flatMap((f) => {
    const path = typeof f === 'string' ? f : f.path;
    const star = path.includes('[*]');
    return expandStar(sim, ax, path).map((p) => ({ path: p,
      label: typeof f !== 'string' && f.label ? f.label + (star ? ` ${shortLabel(p).split(' ').pop()}` : '')
        : star ? shortLabel(p).split(' ').pop() : isPseudo(p) ? p : shortLabel(p) }));
  });
  const expects = spec.expect.map(compileExpectation);
  for (const p of new Set([...fields.map((f) => f.path), ...expects.flatMap((x) => [...x.paths])])) {
    if (!isPseudo(p) && !notYet(sim.world, p)) { const r = resolve(sim, ax, parsePath(p)); run.bases.set(p, r.base); }
    run.hist.set(p, { v: [] });
  }
  for (const x of expects) if (x.lhs && !run.bases.has(x.lhs)) run.bases.set(x.lhs, null);
  sample(run);

  const p1 = createPhase1(sim, spec.measure);
  // Order details expire when the next good clears. Observers are read-only.
  const observe = onBook ? { ...p1?.observe, book(ctx, book) {
    p1?.observe?.book?.(ctx, book);
    onBook(ctx, book);
  } } : p1?.observe ?? null;
  const ledger = createLedger(checkSets[ledgerId]);
  const events = spec.events.map((e, i) => ({ ...e, i })).sort((a, b) => a.week - b.week || a.i - b.i);
  for (const e of events) if (!Number.isInteger(e.week) || e.week < 0) throw new Error(`event ${e.i}: needs a whole "week" >= 0`);
  const reasonsKept = [];
  const kinds = pr.reasons?.kinds ?? null;
  const acc = { made: new Float64Array(nCells), used: new Float64Array(nCells), spoiled: new Float64Array(nCells),
    shippedIn: new Float64Array(nCells), shippedOut: new Float64Array(nCells) };
  let pursesMade = 0;                               // overseas purses created at the end of week 0 (not money made)
  let subsistMade = 0;                              // subsistence income: new money (money.issueSubsistence), in gold
  const subsistN = new Float64Array(nN);            // the same per nation, own currency
  const pursesAtStart = !!sim.world.continent?.overseas; // P8-start: a frozen start creates them in createWorld
  const rows = [];
  const weeks = spec.years * 52;
  let ei = 0, alertSeen = sim.world.alerts.length, error = null;
  const t0 = performance.now();

  for (let w = 0; w < weeks; w++) {
    run.week = w;
    const due = run.later.filter((l) => l.week === w); run.later = run.later.filter((l) => l.week !== w);
    for (const l of due) applyBlock(run, l, `week ${w} (${l.about})`);
    while (ei < events.length && events[ei].week <= w) { const e = events[ei++]; applyBlock(run, e, `event at week ${e.week}`); }
    const stages = run.pins.size ? baseStages.map((s) => (s.id === 'production' ? pinnedProduction(run) : s)) : baseStages;
    let out;
    try { out = runWeek(sim, { stages, ledger, observe }); }
    catch (e) {
      if (e instanceof LedgerError) { run.breaks = e.breaks; error = e.message; } else error = `week ${w}: ${e.stack ?? e.message}`;
      break;
    }
    run.lastWeek = w;
    p1?.week(out);
    if (out.date.weekOfYear === 51) p1?.yearEnd(out.date.year);
    for (const k of ['made', 'used', 'spoiled', 'shippedIn', 'shippedOut']) {
      const f = sim.world.flows[k]; if (f) for (let i = 0; i < nCells; i++) acc[k][i] += f[i];
    }
    if (w === 0 && !pursesAtStart && sim.world.continent?.overseas) for (const p of sim.world.continent.overseas.normalPurse) pursesMade += p;
    const si = sim.world.flows.subsist;
    if (si) for (let n = 0; n < nN; n++) { subsistN[n] += si[n]; subsistMade += si[n] * (sim.world.nations.par ? sim.world.nations.par[n] : 1); }
    if (finance) {
      const ops = sim.world.flows.bankOp, cr = sim.world.flows.bankCross, F = run.fin;
      for (let n = 0; n < nN; n++) {
        for (let op = 0; op < banks.OP_MONEY.length; op++) {
          if (banks.OP_MONEY[op] > 0) F.created[n] += ops[op * nN + n]; else if (banks.OP_MONEY[op] < 0) F.destroyed[n] += ops[op * nN + n];
        }
        F.crossIn[n] += cr[n]; F.crossOut[n] += cr[nN + n];
      }
      F.goldMade += sim.world.flows.metalMade[0];
    }
    for (const r of [...(run.setupReasons?.splice(0) ?? []), ...out.reasons]) {   // set-up records (events) first
      run.reasonCount.set(r.kind, (run.reasonCount.get(r.kind) ?? 0) + 1);
      run.reasonAct.set(`${r.kind}.${r.act}`, (run.reasonAct.get(`${r.kind}.${r.act}`) ?? 0) + 1);
      if (r.kind === 'invest' && r.act === 'build' && r.where) {
        run.startedIn.set(r.where.state, (run.startedIn.get(r.where.state) ?? 0) + 1);
        const kt = `${r.where.state}|${r.target?.id}`;
        run.startedType.set(kt, (run.startedType.get(kt) ?? 0) + 1);
      }
      if (kinds && kinds.includes(r.kind) && keepReason(pr.reasons, r)) reasonsKept.push(r);
    }
    for (const a of sim.world.alerts.slice(alertSeen)) run.alertCount.set(a.kind, (run.alertCount.get(a.kind) ?? 0) + 1);
    alertSeen = sim.world.alerts.length;
    sample(run);
    onWeek?.(run, out);
    const every = pr.every ?? 'monthly';
    if (fields.length && (every === 'weekly' || (every === 'monthly' && out.date.monthEnd) || (Array.isArray(every) && every.includes(w)))) {
      rows.push({ w, date: out.date, vals: fields.map((f) => run.hist.get(f.path).v.at(-1)) });
    }
  }
  const ms = performance.now() - t0;
  if (p1) for (const [k, v] of Object.entries(p1.summary())) run.hist.set(`metric.${k}`, { end: v });

  // ledger summary: per good over all states: start + made - used + injected = end; money: start + injected + subsistence income = end
  const nG = sim.world.dims.nGoods, nS = sim.world.dims.nStates;
  const svcGood = new Set(listServices(tables).map((s) => s.good).filter((g) => g >= 0));
  const goods = [];
  let worstCell = 0;
  for (let g = 0; g < nG; g++) {
    if (svcGood.has(g)) continue;
    const row = { id: tables.goods.rows[g].id, start: 0, made: 0, used: 0, spoiled: 0, net: 0, injected: 0, end: 0 };
    const endQty = stockAll(sim.world);
    for (let s = 0; s < nS; s++) {
      const i = s * nG + g, net = acc.shippedIn[i] - acc.shippedOut[i];
      row.start += startQty[i]; row.made += acc.made[i]; row.used += acc.used[i]; row.spoiled += acc.spoiled[i];
      row.net += net; row.injected += run.inj.goods[i]; row.end += endQty[i];
      const err = Math.abs(startQty[i] + acc.made[i] - acc.used[i] + net + run.inj.goods[i] - endQty[i]);
      worstCell = Math.max(worstCell, err / Math.max(1, Math.abs(endQty[i])));
    }
    goods.push(row);
  }
  const endMoney = moneyTotal(sim.world);
  const led = { goods, worstCell, money: { start: startMoney, injected: run.inj.money, purses: pursesMade, subsist: subsistMade, end: endMoney,
    rel: Math.abs(startMoney + run.inj.money + pursesMade + subsistMade - endMoney) / Math.max(1, Math.abs(endMoney)) } };
  if (finance) {
    // Phase 3: money is not fixed. Per nation (own currency): start + created - destroyed + cross in - cross out +
    // injected = end; world gold: start + made (mines, timeline, finds) + injected (set-up) + overseas purses = end.
    const endCash = nationCash(sim.world), F = run.fin;
    led.nations = tables.nations.rows.map((r, n) => {
      const want = startCash[n] + F.created[n] - F.destroyed[n] + F.crossIn[n] - F.crossOut[n] + F.injected[n] + subsistN[n];
      return { id: r.id, start: startCash[n], created: F.created[n], subsist: subsistN[n], destroyed: F.destroyed[n], crossIn: F.crossIn[n],
        crossOut: F.crossOut[n], injected: F.injected[n], end: endCash[n], rel: Math.abs(want - endCash[n]) / Math.max(1, Math.abs(endCash[n])) };
    });
    const gEnd = goldOf(sim.world), gWant = startGold + F.goldMade + F.goldInjected + pursesMade;
    led.gold = { start: startGold, made: F.goldMade, injected: F.goldInjected, purses: pursesMade, end: gEnd,
      rel: Math.abs(gWant - gEnd) / Math.max(1, Math.abs(gEnd)) };
    led.ok = !error && worstCell <= 1e-6 && led.nations.every((x) => x.rel <= 1e-6) && led.gold.rel <= 1e-6;
  } else led.ok = !error && worstCell <= 1e-6 && led.money.rel <= 1e-6;

  const results = expects.map((x) => {
    try { return { ...x, ...judge(run, x) }; } catch (e) { return { ...x, pass: false, detail: `error: ${e.message}` }; }
  });
  const pass = led.ok && results.every((r) => r.pass);

  // ---- text
  const L = [];
  L.push(`scenario ${spec.name}  map ${spec.fixture ?? spec.map}  seed ${spec.seed}  ${spec.startYear}+${spec.years}y  weeks run ${run.lastWeek + 1}  tables ${hash}  ${ms.toFixed(0)} ms`);
  if (spec.about) L.push(`  ${spec.about}`);
  for (const n of run.notes) L.push(`  note: ${n}`);
  if (fields.length) {
    const wd = fields.map((f) => Math.max(9, f.label.length));
    L.push(['week', 'date    ', ...fields.map((f, i) => f.label.padStart(wd[i]))].join(' '));
    const line = (w, d, vals) => [String(w).padStart(4), d.padEnd(8), ...vals.map((v, i) => fmt(v).padStart(wd[i]))].join(' ');
    L.push(line('st', `${spec.startYear}`, fields.map((f) => run.hist.get(f.path).v[0])));
    for (const r of rows) L.push(line(r.w, `${MONTHS[r.date.month]} ${r.date.year}`, r.vals));
  }
  if (kinds) {
    const lim = pr.reasons.limit ?? 20;
    L.push(`reasons (${kinds.join(', ')}): ${reasonsKept.length}${reasonsKept.length > lim ? `, first ${lim}` : ''}`);
    for (const r of reasonsKept.slice(0, lim)) L.push(`  ${reasonText(r)}`);
  }
  const counts = [...run.reasonCount].map(([k, v]) => `${k} ${v}`).join(', ');
  L.push(`reason records: ${counts || 'none'}${run.alertCount.size ? `   alerts: ${[...run.alertCount].map(([k, v]) => `${k} ${v}`).join(', ')}` : ''}`);
  if (pr.ledger !== false) {
    L.push('ledger   good        start       made       used    spoiled   ship net   injected        end');
    for (const r of goods) {
      L.push(`         ${r.id.padEnd(8)} ${[r.start, r.made, r.used, r.spoiled, r.net, r.injected, r.end].map((v) => fmt(v).padStart(10)).join(' ')}`);
    }
    L.push(`         goods: start + made - used + shipped in - shipped out + injected = end in every state x good; start and end include goods in transit (worst rel. error ${led.worstCell.toExponential(1)})`);
    if (!finance) L.push(`         money (gold): start ${fmt(led.money.start)} + injected ${fmt(led.money.injected)}${led.money.purses ? ` + overseas purses ${fmt(led.money.purses)}` : ''} = end ${fmt(led.money.end)} (rel. error ${led.money.rel.toExponential(1)})`);
    else {
      L.push('ledger   money       start    created  destroyed   cross in  cross out   injected        end   (own currency)');
      for (const x of led.nations) {
        L.push(`         ${x.id.padEnd(8)} ${[x.start, x.created, x.destroyed, x.crossIn, x.crossOut, x.injected, x.end].map((v) => fmt(v).padStart(10)).join(' ')}   rel. error ${x.rel.toExponential(1)}`);
      }
      const g = led.gold;
      L.push(`         gold (world): start ${fmt(g.start)} + made ${fmt(g.made)} + injected ${fmt(g.injected)}${g.purses ? ` + overseas purses ${fmt(g.purses)}` : ''} = end ${fmt(g.end)} (rel. error ${g.rel.toExponential(1)})`);
    }
  }
  const checkNames = checkSets[ledgerId].map((c) => c.id).join(', ');
  L.push(error ? `  [FAIL] ledger: ${error}` : `  ${led.ok ? '[PASS]' : '[FAIL]'} ledger held every week (${checkNames})`);
  for (const r of results) L.push(`  ${r.pass ? '[PASS]' : '[FAIL]'} ${r.label}  -- ${r.detail}`);
  L.push(`RESULT: ${pass ? 'PASS' : 'FAIL'} (${results.filter((r) => r.pass).length + (led.ok ? 1 : 0)} of ${results.length + 1})`);
  return { pass, text: L.join('\n'), expectations: results.map(({ label, pass: p, detail }) => ({ label, pass: p, detail })),
    ledger: led, breaks: run.breaks, notes: run.notes, error, sim };
}

/** print.reasons filters: actor (id), target (id), act (code), from / to (weeks). */
function keepReason(f, r) {
  if (f.actor && r.actor?.id !== f.actor) return false;
  if (f.target && r.target?.id !== f.target) return false;
  if (f.act && r.act !== f.act) return false;
  if (f.from !== undefined && r.week < f.from) return false;
  if (f.to !== undefined && r.week > f.to) return false;
  return true;
}

function reasonText(r) {
  const tgt = r.target ? ` ${r.target.type}:${r.target.id}` : '';
  const why = (r.because ?? []).map((b) => `${b.factor}=${fmt(b.value)}`).join(' ');
  const where = r.where ? ` ${r.where.from ?? '?'}>${r.where.to ?? '?'}` : '';
  return `w${r.week} ${r.kind} ${r.actor?.type}:${r.actor?.id} ${r.act}${tgt}${where}${r.amount !== undefined ? ` amt=${fmt(r.amount)}` : ''}${why ? ` | ${why}` : ''}`;
}

/** "markets.price[state=t5_b4][good=grain]" -> "price b4 grain"-style short label. */
function shortLabel(path) {
  const p = parsePath(path);
  const names = p.segs.filter((s) => s.name).map((s) => s.name);
  const keys = p.segs.filter((s) => s.keys).flatMap((s) => s.keys.map((k) => k.replace(/^\w+=/, '')));
  return [names.at(-1), ...keys].join(' ');
}

export function fmt(v) {
  if (v === null || v === undefined) return 'n/a';
  if (typeof v === 'boolean') return String(v);
  if (typeof v !== 'number') return String(v);
  if (!Number.isFinite(v)) return String(v);
  if (Number.isInteger(v) && Math.abs(v) < 1e7) return String(v);
  const a = Math.abs(v);
  return a >= 1e5 ? v.toFixed(0) : a >= 100 ? v.toFixed(1) : a >= 1 ? v.toFixed(3) : a === 0 ? '0' : v.toPrecision(3);
}

async function main() {
  const { values: a, positionals } = parseArgs({ allowPositionals: true, options: {
    seed: { type: 'string' }, years: { type: 'string' }, help: { type: 'boolean', short: 'h', default: false } } });
  if (a.help || !positionals.length) {
    console.log('usage: node tools/scenario.js <file.json|file.js|name> [--seed N] [--years Y]   (defaults: 1 year, seed from the file or 1)');
    return a.help ? 0 : 2;
  }
  let pass = true;
  for (const f of positionals) {
    const spec = await loadScenarioFile(f);
    const r = await runScenarioSpec(spec, { seed: a.seed, years: a.years === undefined ? undefined : Number(a.years) });
    console.log(r.text + (positionals.length > 1 ? '\n' : ''));
    pass &&= r.pass;
  }
  return pass ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === (await import('node:path')).resolve(process.argv[1])) {
  main().then((c) => { process.exitCode = c; }, (e) => { console.error(`scenario error: ${e.message}`); process.exitCode = 2; });
}
