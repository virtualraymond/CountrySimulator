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
import { mixLock, methodOpen, stepOpen, lawForbidding } from './gates.js';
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

/**
 * lawMethods(ctx, n): after a law change in nation n (and once at the start), Victoria 3's disallowing_laws. Every building
 * of n running a step a law in force forbids switches that group back to its default step at once, the player's own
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
      const def = stepsOf(tables, p.type, g).find((x) => x.step === 0);
      const q = { ...p, [g]: def?.id ?? null };
      if (gateFailures(tables, q).length) continue;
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
