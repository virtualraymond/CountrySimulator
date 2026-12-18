// A technique gated by another group (timber camp: Frame saw mill needs a power step >= 1) is still choosable in one click:
// its method card offers the mix that reaches the gate with the lowest open step, and set_method accepts that mix.
// The gate rule itself is unchanged: the bare technique id is still refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { dateOf } from '../core/state.js';
import { COMMANDS } from '../core/commands/index.js';
import { answerDetail } from '../worker/detail.js';
import { hasRiver } from '../core/pm.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const { tables } = await loadTables(SRC);

function setup(techs) {
  const sim = createSim({ tables, seed: 'gate-reach', startYear: 1836 }), w = sim.world;
  w.nations.tech.fill(techs);
  const b = w.buildings.findIndex((x) => x.type === 'timbercamp' && !x.plot && x.capacity > 0 && x.method === 'timbercamp.axe_and_saw');
  assert.ok(b >= 0, 'a timber camp on its start method');
  const bd = w.buildings[b], n = w.states.nation[bd.state];
  const alerts = [];
  const ctx = { world: w, tables, rng: sim.rng, date: dateOf(w.week, w.startYear), scratch: {}, alerts, reasons: [], issued: [], handlers: { ...COMMANDS },
    issue() {}, reason() {}, alert(a) { alerts.push(a); w.alerts.push(a); } };
  const card = () => answerDetail({ sim, me: n }, { what: 'building', id: bd.id }).methods.groups.find((g) => g.group === 'technique').cards.find((c) => c.id === 'timbercamp.frame_saw_mill');
  const send = (method) => COMMANDS.set_method(ctx, { kind: 'set_method', nation: tables.nations.rows[n].id, args: { building: bd.id, method } });
  return { w, bd, card, send, rej: () => alerts.filter((a) => a.kind === 'command-rejected').map((a) => a.code) };
}

test('timber camp: Frame saw mill is offered with the power step it needs, and one switch sets both', () => {
  const { bd, card, send, rej } = setup(1);
  const c = card();
  assert.equal(c.open, true, 'open: the gate is reached by an open power step');
  const power = hasRiver(tables, bd.state) ? 'Water wheel' : 'Steam engine';
  assert.deepEqual(c.with, [power], 'names the power step it adds');
  assert.ok(c.send.includes('timbercamp.frame_saw_mill') && c.send.includes('timbercamp.power.'), c.send);
  send('timbercamp.frame_saw_mill');
  assert.deepEqual(rej(), ['gate_locked'], 'the bare technique is still gated');
  send(c.send);
  assert.equal(rej().length, 1, 'the mix is accepted');
  assert.equal(bd.method, c.send);
});

test('timber camp: with no technology the card stays locked by its tech', () => {
  const { card } = setup(0);
  const c = card();
  assert.equal(c.open, false);
  assert.equal(c.lock.code, 'tech');
  assert.equal(c.send, null);
});

// Every building type, from every legal mix, in a river and a dry state, with every technology known: each option is either
// open (and set_method lands exactly on the mix its card shows) or locked for a reason the player can act on (no river here,
// or a part in use needs this group higher); and every legal mix is reachable from the start method by single switches.
test('every production method of every building can be switched to', async () => {
  const { makeBuilding } = await import('../core/state.js');
  const { legalMixes, idOf, canonical, gateFailures, needsRiver, replacePart } = await import('../core/pm.js');
  const { pmTarget } = await import('../ui/screens/bmodel.js');   // the Buildings list dropdown and bulk switch
  const sim = createSim({ tables, seed: 'all-pm', startYear: 1836 }), w = sim.world;
  w.nations.tech.fill(1);
  const n = w.states.nation[0], nation = tables.nations.rows[n].id;
  const own = [...w.states.nation.keys()].filter((s) => w.states.nation[s] === n);
  const riv = own.find((s) => hasRiver(tables, s)), dry = own.find((s) => !hasRiver(tables, s));
  assert.ok(riv != null && dry != null, 'the nation has a river state and a dry one');
  const alerts = [];
  const ctx = { world: w, tables, rng: sim.rng, date: dateOf(w.week, w.startYear), scratch: {}, alerts, reasons: [], issued: [], handlers: { ...COMMANDS }, issue() {}, reason() {}, alert(a) { alerts.push(a); } };
  const problems = [];
  for (const type of new Set(tables.methods.rows.map((m) => m.building))) for (const s of [riv, dry]) {
    const bd = makeBuilding(tables, { id: `T_${type}_${s}`, type, state: s, capacity: 1 }); w.buildings.push(bd);
    const cardsAt = (mix) => { bd.method = mix; return answerDetail({ sim, me: n }, { what: 'building', id: bd.id }).methods.groups.flatMap((g) => g.cards); };
    const mixes = legalMixes(tables, type).map((p) => idOf(tables, p));
    for (const cur of mixes) for (const c of cardsAt(cur)) {
      if (c.current) continue;
      const tag = `${type}@${s} ${cur} -> ${c.id}`;
      const lt = pmTarget(tables, cur, c.id, c.group, () => true, s);
      if (!lt.lockText !== c.open || (c.open && lt.mix !== c.mix)) problems.push(`${tag}: list says ${lt.lockText || lt.mix}, page says ${c.open ? c.mix : c.lock.text}`);
      if (!c.open) {
        const ok = (c.lock.code === 'river' && s === dry) || (c.lock.code === 'gate' && gateFailures(tables, replacePart(tables, cur, c.id)).every((f) => f.group === c.group));
        if (!ok) problems.push(`${tag}: locked (${c.lock.code}) ${c.lock.text}`);
        continue;
      }
      alerts.length = 0; bd.method = cur;
      COMMANDS.set_method(ctx, { kind: 'set_method', nation, args: { building: bd.id, method: c.send ?? c.id } });
      const rj = alerts.find((a) => a.kind === 'command-rejected');
      if (rj) problems.push(`${tag}: open but refused (${rj.code})`);
      else if ((canonical(tables, bd.method) ?? bd.method) !== c.mix) problems.push(`${tag}: card shows ${c.mix}, switched to ${bd.method}`);
    }
    const seen = new Set([canonical(tables, makeBuilding(tables, { id: 'x', type, state: s, capacity: 1 }).method)]), q = [...seen];
    while (q.length) for (const c of cardsAt(q.shift())) if (c.open && !c.current && !seen.has(c.mix)) { seen.add(c.mix); q.push(c.mix); }
    for (const id of mixes) if (!seen.has(id) && !(s === dry && needsRiver(tables, id))) problems.push(`${type}@${s} ${id}: not reachable from the start method`);
    w.buildings.pop();
  }
  assert.deepEqual(problems.slice(0, 10), []);
});
