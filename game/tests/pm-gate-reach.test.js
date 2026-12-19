// No row is gated by another group any more (the Power group was removed 18 Dec 2026): a technique card is open once its tech is known
// and set_method accepts the bare technique id.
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
  const card = () => answerDetail({ sim, me: n }, { what: 'building', id: bd.id }).methods.groups.find((g) => g.group === 'technique').cards.find((c) => c.id === 'timbercamp.saw_mill');
  const send = (method) => COMMANDS.set_method(ctx, { kind: 'set_method', nation: tables.nations.rows[n].id, args: { building: bd.id, method } });
  return { w, bd, card, send, rej: () => alerts.filter((a) => a.kind === 'command-rejected').map((a) => a.code) };
}

test('timber camp: Saw mill (its old power gate gone, water level needs no fuel) is offered as itself, and one switch sets it', () => {
  const { bd, card, send, rej } = setup(1);
  const c = card();
  assert.equal(c.open, true, 'open: nothing gates it any more');
  assert.ok(!c.with?.length, 'adds no power step');
  assert.equal(c.send, null, 'no reaching mix is needed: the card\'s own id is the order');
  send('timbercamp.saw_mill');
  assert.deepEqual(rej(), [], 'the bare technique is accepted');
  assert.equal(bd.method, 'timbercamp.saw_mill');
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
  const { NLG, L: LG } = await import('../core/politics/consts.js');
  const { lawForbidding } = await import('../core/research/gates.js'), { partsOf } = await import('../core/pm.js');
  // Bureaucracy and Church and State forbid some steps whatever their state (V3 disallowing_laws): a law-locked card is right to be locked
  const lawLocked = (mix) => Object.values(partsOf(tables, mix) ?? {}).some((id) => typeof id === 'string' && lawForbidding(w, tables, n, tables.methodsteps.rows.find((r) => r.id === id)));
  w.politics.law[n * NLG + LG.WORKING_HOURS] = 0;   // Labor Rights: No Workers' Rights, so no law forbids a method (Worker exploitation)
  // a Trade League holding every principle group at level 3, so the principle methods (Transport 3 trains, Food standardization 3 canning) are open too
  const { PRINCIPLES } = await import('../core/politics/consts.js'), { syncUnion } = await import('../core/politics/blocs.js');
  const other = n === 0 ? 1 : 0;
  w.diplo.blocs.push({ leader: n, members: [n, other], cohesion: 50, mandateProgress: 0, mandates: 0, formed: 0, joined: { [n]: 0, [other]: 0 },
    principles: Object.fromEntries(Object.keys(PRINCIPLES.GROUPS).map((g) => [g, 3])), free: 0, principleWeek: -1e9 });
  syncUnion(w.diplo);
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
      if (c.current || c.lock?.code === 'law') continue;
      const tag = `${type}@${s} ${cur} -> ${c.id}`;
      const lt = pmTarget(tables, cur, c.id, c.group, Object.assign(() => true, { principle: () => true }), s);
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
    for (const id of mixes) if (!seen.has(id) && !lawLocked(id) && !(s === dry && needsRiver(tables, id))) problems.push(`${type}@${s} ${id}: not reachable from the start method`);
    w.buildings.pop();
  }
  assert.deepEqual(problems.slice(0, 10), []);
});
