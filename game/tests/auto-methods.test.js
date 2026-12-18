// Auto-upgrade methods (Raymond 18 Dec 2026; core/research/automethods.js): with the toggle on, learning a tech moves the
// player's buildings to the newest method it opens (and the gated step it needs); off, nothing moves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { dateOf } from '../core/state.js';
import { COMMANDS } from '../core/commands/index.js';
import { runResearch } from '../core/stages/research.js';
import { partsOf, techniqueRow } from '../core/pm.js';
import { mixLock, methodOpen } from '../core/research/gates.js';
import { treeOf } from '../core/research/tree.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const { tables } = await loadTables(SRC);
const MILL = 'timbercamp.frame_saw_mill';

function setup(on) {
  const sim = createSim({ tables, seed: 'auto-methods', startYear: 1836 }), w = sim.world;
  const b = w.buildings.findIndex((x) => x.type === 'timbercamp' && !x.plot && x.capacity > 0 && x.method === 'timbercamp.axe_and_saw');
  assert.ok(b >= 0, 'a timber camp on its start method');
  const bd = w.buildings[b], n = w.states.nation[bd.state], nid = tables.nations.rows[n].id;
  // every tech known but the mill's own: learning it is what opens the mill
  const nT = treeOf(tables).nT, need = techniqueRow(tables, MILL).needs.find((t) => treeOf(tables).real[tables.techs.index.get(t)]);
  assert.ok(need, 'the mill needs a research tech');
  const ti = tables.techs.index.get(need);
  w.nations.tech.fill(1, n * nT, (n + 1) * nT); w.nations.tech[n * nT + ti] = 0;
  const alerts = [], reasons = [];
  const ctx = { world: w, tables, rng: sim.rng, date: dateOf(w.week, w.startYear), scratch: {}, alerts, reasons: [], issued: [], handlers: { ...COMMANDS },
    issue() {}, reason(r) { reasons.push(r); }, alert(a) { alerts.push(a); w.alerts.push(a); } };
  COMMANDS.setAutoMethods(ctx, { kind: 'setAutoMethods', nation: nid, args: { on } });
  const R = w.research, Q = R.queue.length / w.dims.nNations;
  R.queue.fill(-1, n * Q, (n + 1) * Q); R.queue[n * Q] = ti; R.pool[n] = 1e15;   // research the tech this month end
  return { w, bd, n, nT, ti, ctx, alerts, reasons };
}

test('toggle on: learning a tech moves the timber camp to the newest technique it opens, with the power step it needs, kept by the player', () => {
  const { w, bd, n, nT, ti, ctx, alerts } = setup(true);
  runResearch(ctx);
  assert.equal(w.nations.tech[n * nT + ti], 1, 'the tech was learned');
  const p = partsOf(tables, bd.method);
  const newest = tables.methods.rows.filter((r) => r.building === 'timbercamp' && methodOpen(w, tables, n, r.id)).sort((a, b) => b.order - a.order)[0];
  assert.ok(techniqueRow(tables, p.technique).order >= techniqueRow(tables, MILL).order, bd.method);
  assert.equal(p.technique, newest.id, `the newest open technique (${bd.method})`);
  assert.equal(mixLock(w, tables, n, bd.method, bd.state), null, 'a legal, open mix (gate and river respected)');
  assert.equal(bd.playerMethod, true, 'the owners keep it');
  const a = alerts.find((x) => x.kind === 'methods-auto');
  assert.ok(a && a.count >= 1, 'the player is told how many buildings moved');
});

test('toggle off (and old saves without the flag): the player moves nothing; the owners decide once, by profit', () => {
  const { w, bd, n, nT, ti, ctx, alerts, reasons } = setup(false);
  assert.equal(w.research.autoPM, undefined, 'off never creates the flag');
  runResearch(ctx);
  assert.equal(w.nations.tech[n * nT + ti], 1);
  assert.ok(!bd.playerMethod, 'no player switch');
  assert.ok(!alerts.some((x) => x.kind === 'methods-auto'));
  if (bd.method !== 'timbercamp.axe_and_saw') assert.ok(reasons.some((r) => r.act === 'retool' && r.because.some((f) => f.factor === 'tech_unlock')), 'an owners\' move is the unlock choice');
});
