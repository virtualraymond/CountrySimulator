// Auto-upgrade methods (Raymond 18 Dec 2026; design/production-methods-tech.md): a player toggle. While on, every tech the
// nation learns moves its buildings to the newest production method it opens, as the player would by hand (set_method):
// free, instant, and marked bd.playerMethod so the owners keep it.
//
// Per building and group (technique, power, labour, secondary): only a group where a just-learned tech opened a step above
// the one in use moves, to the highest open step that makes a legal mix (reachParts raises a gated group, mixLock checks
// techs, gates and rivers). A group the player lowered by hand stays put until a tech opens something newer in it.
// Flag: world.research.autoPM (U8 nN), made on first use; old saves have none (off).
//
// Owners (Raymond 18 Dec 2026): with the toggle off, or for buildings it did not move, a tech learned is the only time the
// owners move a building up a ladder: once, to the new step that earns most at that week's prices, and only if it beats the
// method in use (ownersAfterLearning). On price alone they make only fuel choices (investment.js switchCandidates).

import { groupsOf, stepGroupsOf, partsOf, idOf, canonical, stepsOf, techniqueRow, reachParts, hasRiver, gateFailures } from '../pm.js';
import { mixLock, methodOpen, stepOpen, lawForbidding, principleHeld } from './gates.js';
import * as firms from '../finance/firms.js';
import * as investment from '../finance/investment.js';

const rank = (g, r) => (g === 'technique' ? r.order ?? 0 : r.step ?? 0);
const techniquesOf = (tables, type) => (tables.methods?.rows ?? []).filter((r) => r.building === type);

/** upgradeOne(ctx, n, b, learned) -> the new method id, or null when building b keeps its method. */
export function upgradeOne(ctx, n, b, learned) {
  const { world, tables } = ctx, bd = world.buildings[b];
  let p = partsOf(tables, bd.method);
  if (!p) return null;
  for (const g of groupsOf(tables, p.type)) {
    const opts = g === 'technique' ? techniquesOf(tables, p.type) : stepsOf(tables, p.type, g);
    if (!opts.length) continue;
    const curRow = g === 'technique' ? techniqueRow(tables, p.technique) : opts.find((r) => r.id === p[g]);
    const cur = curRow ? rank(g, curRow) : -Infinity;
    const above = opts.filter((r) => rank(g, r) > cur);
    if (!above.some((r) => (r.needs ?? []).some((t) => learned.has(t)))) continue;   // nothing new in this group
    const open = (r) => (g === 'technique' ? methodOpen(world, tables, n, r.id) : stepOpen(world, tables, n, r));
    const usable = (r) => stepOpen(world, tables, n, r) && (!r.river || hasRiver(tables, bd.state));
    for (const r of above.filter(open).sort((x, y) => rank(g, y) - rank(g, x))) {
      const q = reachParts(tables, { ...p, [g]: r.id }, g, usable);
      if (q.blocked) continue;
      const id = idOf(tables, q.parts);
      if (mixLock(world, tables, n, id, bd.state)) continue;   // techs, gates and the river
      p = q.parts;
      break;
    }
  }
  const id = idOf(tables, p);
  return id === canonical(tables, bd.method) ? null : id;
}

/** unlockOptions(ctx, n, b, learned) -> the legal mixes of building b one step up in a group where a just-learned tech opened a
 * step above the one in use (each open step above, its gated groups raised by reachParts). */
export function unlockOptions(ctx, n, b, learned) {
  const { world, tables } = ctx, bd = world.buildings[b];
  const p = partsOf(tables, bd.method);
  if (!p) return [];
  const out = new Set();
  for (const g of groupsOf(tables, p.type)) {
    const opts = g === 'technique' ? techniquesOf(tables, p.type) : stepsOf(tables, p.type, g);
    if (!opts.length) continue;
    const curRow = g === 'technique' ? techniqueRow(tables, p.technique) : opts.find((r) => r.id === p[g]);
    const cur = curRow ? rank(g, curRow) : -Infinity;
    const above = opts.filter((r) => rank(g, r) > cur);
    if (!above.some((r) => (r.needs ?? []).some((t) => learned.has(t)))) continue;
    const open = (r) => (g === 'technique' ? methodOpen(world, tables, n, r.id) : stepOpen(world, tables, n, r));
    const usable = (r) => stepOpen(world, tables, n, r) && (!r.river || hasRiver(tables, bd.state));
    for (const r of above.filter(open)) {
      const q = reachParts(tables, { ...p, [g]: r.id }, g, usable);
      if (q.blocked) continue;
      const id = idOf(tables, q.parts);
      if (!mixLock(world, tables, n, id, bd.state)) out.add(id);
    }
  }
  out.delete(canonical(tables, bd.method));
  return [...out];
}

/** ownersAfterLearning(ctx, n, learned): every owners' building of n that a just-learned tech opened a step for decides once
 * (investment.upgradeOnUnlock). Returns the number switched. */
export function ownersAfterLearning(ctx, n, learned) {
  const { world, tables } = ctx;
  if (!tables.methods || !learned.size) return 0;
  let count = 0;
  world.buildings.forEach((bd, b) => {
    if (world.states.nation[bd.state] !== n || bd.playerMethod || bd.closed || bd.plot) return;
    const ids = unlockOptions(ctx, n, b, learned);
    if (ids.length && investment.upgradeOnUnlock(ctx, n, b, ids)) count++;
  });
  return count;
}

/** principleRows(tables) -> Map building type -> [{ g, row }] its Trade League principle rows (technique and steps; row.principle), cached per tables. */
const prinCache = new WeakMap();
function principleRows(tables) {
  let m = prinCache.get(tables);
  if (m) return m;
  m = new Map();
  const add = (g, r) => { if (r.principle) { if (!m.has(r.building)) m.set(r.building, []); m.get(r.building).push({ g, row: r }); } };
  for (const r of tables.methods?.rows ?? []) add('technique', r);
  for (const r of tables.methodsteps?.rows ?? []) if (r.group !== 'alias' && r.group !== 'retired') add(r.group, r);
  prinCache.set(tables, m);
  return m;
}

/**
 * principleMethods(ctx): weekly, Victoria 3's principle production methods (unlocking_principles, replacement_if_valid; consts.js PRINCIPLES). A building
 * running a principle row its nation's active bloc no longer holds falls back: to the row it replaces, else to the highest open step below it in the group.
 * A building running a row that a principle row replaces (row.replaces) moves to that principle row once the bloc holds it and its techs are known, the
 * player's own included (V3 makes the swap itself). A free, instant switch (firms.switchNow). Returns the number of buildings moved.
 */
export function principleMethods(ctx) {
  const { world, tables } = ctx;
  const P = tables.methods ? principleRows(tables) : null;
  if (!P?.size) return 0;
  const busy = investment.liveRetools(world);
  let moved = 0;
  world.buildings.forEach((bd, b) => {
    const list = P.get(bd.type);
    if (!list || bd.closed || bd.plot || busy.has(b)) return;
    const n = world.states.nation[bd.state];
    let p = partsOf(tables, bd.method);
    if (!p || !(n >= 0)) return;
    const q = { ...p };
    for (const { g, row } of list) {
      const cur = q[g];
      if (cur === row.id && !principleHeld(world, n, row.principle)) {   // lost: give way
        if (row.replaces) q[g] = row.replaces;
        else {
          const below = stepsOf(tables, p.type, g).filter((r) => !r.principle && rank(g, r) < rank(g, row) && stepOpen(world, tables, n, r)).sort((x, y) => rank(g, y) - rank(g, x));
          q[g] = below[0]?.id ?? stepsOf(tables, p.type, g).find((r) => r.step === 0)?.id ?? null;
        }
      } else if (row.replaces && cur === row.replaces && (g === 'technique' ? methodOpen(world, tables, n, row.id) : stepOpen(world, tables, n, row))) {
        q[g] = row.id;   // held: take the base row's place
      }
    }
    const id = idOf(tables, q);
    if (id === canonical(tables, bd.method) || gateFailures(tables, q).length || mixLock(world, tables, n, id, bd.state)) return;
    firms.switchNow(ctx, b, id);
    ctx.reason({ kind: 'invest', actor: { type: 'nation', id: tables.nations.rows[n].id }, act: 'retool', target: { type: 'building', id: bd.type },
      where: { state: bd.state }, amount: 0, because: [{ factor: 'principle', value: 1 }] });
    moved++;
  });
  return moved;
}

/**
 * lawMethods(ctx, n): after a law change in nation n (and once at the start), Victoria 3's disallowing_laws. Every building
 * of n running a step a law in force forbids switches that group to its first step no law forbids at once, the player's own
 * included (alert 'methods-law'). Every owners' building whose type has a step a law forbids elsewhere and that is now
 * open decides once, as after a learned tech (investment.upgradeOnUnlock: it switches only when that earns more).
 * Returns { forced, owners } counts.
 */
export function lawMethods(ctx, n) {
  const { world, tables } = ctx;
  const out = { forced: 0, owners: 0 };
  if (!tables.methods || !tables.methodsteps) return out;
  const gated = new Map();   // type -> [{ g, row }] steps some law may forbid
  for (const r of tables.methodsteps.rows) if (r.forbiddenBy?.length) { if (!gated.has(r.building)) gated.set(r.building, []); gated.get(r.building).push({ g: r.group, row: r }); }
  if (!gated.size) return out;
  const busy = investment.liveRetools(world);
  world.buildings.forEach((bd, b) => {
    if (world.states.nation[bd.state] !== n || bd.closed || bd.plot || busy.has(b) || !gated.has(bd.type)) return;
    let p = partsOf(tables, bd.method);
    if (!p) return;
    // 1. forbidden steps in use -> the group's default step
    let forced = false;
    for (const g of stepGroupsOf(tables, p.type)) {
      const r = p[g] ? stepsOf(tables, p.type, g).find((x) => x.id === p[g]) : null;
      if (!r || !lawForbidding(world, tables, n, r)) continue;
      // Victoria 3 moves to the group's first valid option: the lowest step no law forbids (step 0 itself may be forbidden)
      let q = null;
      for (const x of stepsOf(tables, p.type, g)) {
        if (lawForbidding(world, tables, n, x)) continue;
        const cand = { ...p, [g]: x.id };
        if (!gateFailures(tables, cand).length) { q = cand; break; }
      }
      if (!q) continue;
      p = q; forced = true;
    }
    if (forced) {
      firms.switchNow(ctx, b, idOf(tables, p));
      ctx.reason({ kind: 'invest', actor: { type: 'nation', id: tables.nations.rows[n].id }, act: 'retool', target: { type: 'building', id: bd.type },
        where: { state: bd.state }, amount: 0, because: [{ factor: 'law_forbids', value: 1 }] });
      out.forced++;
      return;
    }
    // 2. law-gated steps now open -> the owners decide once
    if (bd.playerMethod || bd.bankHeld) return;
    const ids = [];
    for (const { g, row } of gated.get(bd.type)) {
      if (p[g] === row.id) continue;
      const id = idOf(tables, { ...p, [g]: row.id });
      if (!mixLock(world, tables, n, id, bd.state)) ids.push(id);
    }
    if (ids.length && investment.upgradeOnUnlock(ctx, n, b, ids, 'law_allows')) out.owners++;
  });
  if (out.forced) ctx.alert({ kind: 'methods-law', nation: tables.nations.rows[n].id, count: out.forced });
  return out;
}

/**
 * upgradeAfterLearning(ctx, n, learned): learned = Set of tech ids nation n just learned. Switches every building of n that
 * the player could switch (own state, not a plot, not bank-held, not closed, no older-save retool under way).
 * Returns the number of buildings switched; alerts 'methods-auto' when any.
 */
export function upgradeAfterLearning(ctx, n, learned) {
  const { world, tables } = ctx;
  if (!tables.methods || !learned.size) return 0;
  const busy = investment.liveRetools(world);
  let count = 0;
  world.buildings.forEach((bd, b) => {
    if (world.states.nation[bd.state] !== n || bd.plot || bd.bankHeld || bd.closed || busy.has(b)) return;
    const id = upgradeOne(ctx, n, b, learned);
    if (!id) return;
    bd.playerMethod = true;
    firms.switchNow(ctx, b, id);
    ctx.reason({ kind: 'invest', actor: { type: 'nation', id: tables.nations.rows[n].id }, act: 'retool', target: { type: 'building', id: bd.type },
      where: { state: bd.state }, amount: 0, because: [{ factor: 'auto_methods', value: 1 }] });
    count++;
  });
  if (count) ctx.alert({ kind: 'methods-auto', nation: tables.nations.rows[n].id, count, techs: [...learned] });
  return count;
}
