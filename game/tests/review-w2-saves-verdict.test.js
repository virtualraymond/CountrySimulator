import { economyFixture } from './economy-fixture.js';
// REVIEW-W2 items 6, 7 and 4: an older save without later sections loads with a new game's values; the Verdict screen
// shows the core's 1-based rank (the leader reads "rank 1"); a creditor answers a Receivership default with the debt
// commission (PROVISIONAL rule, core/ai/cabinet.js chooseCard).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { hashWorld } from '../core/state.js';
import { createSim, runWeek } from '../core/tick.js';
import { createLedger } from '../core/ledger.js';
import { PHASE3_CHECKS } from '../core/finance/checks.js';
import { makeEnvelope, serialiseSave, openEnvelope, SaveError } from '../saves/envelope.js';
import { buildSnapshot } from '../worker/snapshot.js';
import * as verdict from '../ui/screens/verdict.js';
import { chooseCard } from '../core/ai/cabinet.js';
import { dialsOf, ARCH_IDS } from '../core/ai/personality.js';
import { MILL, SQ } from '../core/politics/consts.js';
import '../core/politics/diplomacy.js'; // registers P5_DEFAULT

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5, hash: H5 } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);
const newSim = () => createSim({ tables: T5, tablesHash: H5, seed: 'w2', startYear: 1836 });
const run = (sim, weeks) => { for (let w = 0; w < weeks; w++) runWeek(sim); return sim; };

test('item 6: a save without later sections loads; they get a new game\'s values for that map; the rest is as saved', () => {
  const sim = run(newSim(), 6);
  const env = JSON.parse(serialiseSave(makeEnvelope(sim)));
  // as a pre-P8 save: no farm fertility, no harvest section; a pre-P6 / P7 save: no verdict, no ai
  delete env.state.states.fertility;
  delete env.state.harvest;
  delete env.state.verdict;
  delete env.state.ai;
  delete env.state.pop.switch;                       // a non-array field of a present section
  const { sim: back, notes } = openEnvelope(env, { tables: T5, tablesHash: H5 });
  const note = notes.find((n) => n.kind === 'save-filled');
  assert.ok(note, 'a save-filled note');
  assert.deepEqual([...note.paths].sort(), ['ai', 'harvest', 'pop.switch', 'states.fertility', 'verdict']);
  const fresh = newSim().world;
  assert.deepEqual([...back.world.states.fertility], [...fresh.states.fertility]);
  assert.deepEqual(back.world.pop.switch, fresh.pop.switch);
  assert.equal(hashWorld({ v: back.world.verdict }), hashWorld({ v: fresh.verdict }));
  assert.equal(hashWorld({ h: back.world.harvest }), hashWorld({ h: fresh.harvest }));
  // untouched sections are exactly as saved
  assert.equal(hashWorld({ m: back.world.markets, s: back.world.stocks }), hashWorld({ m: sim.world.markets, s: sim.world.stocks }));
  assert.equal(back.world.week, 6);
  // and it runs on, ledger whole
  const ledger = createLedger(PHASE3_CHECKS);
  for (let w = 0; w < 4; w++) runWeek(back, { ledger });
  assert.equal(back.world.week, 10);
  // a current save fills nothing and loads bit for bit
  const same = openEnvelope(serialiseSave(makeEnvelope(sim)), { tables: T5, tablesHash: H5 });
  assert.equal(same.notes.length, 0);
  assert.equal(hashWorld(same.sim.world), hashWorld(sim.world));
  // a section every save has had since Phase 0 is still damage, not filled
  const broken = JSON.parse(serialiseSave(makeEnvelope(sim)));
  delete broken.state.markets.price;
  assert.throws(() => openEnvelope(broken, { tables: T5, tablesHash: H5 }), (e) => e instanceof SaveError && e.code === 'damaged');
});

test('item 7: the verdict screen shows the core rank (1 = first): the leader reads "rank 1 of 2"', () => {
  const sim = run(newSim(), 52);
  const V = sim.world.verdict;
  assert.deepEqual([...V.rank].sort(), [1, 2], 'core ranks are 1-based');
  const lead = V.total[0] >= V.total[1] ? 0 : 1;
  assert.equal(V.rank[lead], 1);
  const snap = buildSnapshot(sim, { me: lead });
  const ids = T5.nations.rows.map((r) => r.id);
  const v = verdict.viewOf(snap, lead, ids);
  assert.equal(v.me.rank, 1);
  assert.equal(v.all[0].n, lead);
  const kids = new Map();
  const el = { innerHTML: '', querySelector(sel) { if (!kids.has(sel)) kids.set(sel, { innerHTML: '' }); return kids.get(sel); } };
  verdict.mount(el);
  verdict.update(snap, { me: lead, store: { static: { ids: { nations: ids } } }, tables: T5 });
  const html = kids.get('.vd-body').innerHTML;
  assert.match(html, /rank 1 of 2/);
  assert.doesNotMatch(html, /rank 2 of 2/);
  verdict.unmount();
});

test('item 4: a creditor answers a Receivership default with the debt commission; an ordinary default by tbl-ai 3.6', () => {
  const sim = newSim(), { world } = sim, ctx = { world, tables: T5 };
  const m = 0, n = 1;
  world.ai.arch[m] = ARCH_IDS.indexOf('granary_crown');
  world.politics.ruling[m] = MILL;
  const d = dialsOf(world, T5, m);
  const card = (week) => ({ id: 1, event: 'P5_DEFAULT', nation: m, unit: { debtor: n }, week, choice: -1 });
  world.credit.defaults = [{ nation: n, week: 100, kind: 'partial' }];
  assert.equal(chooseCard(ctx, m, d, card(100)), 'B', 'first default: granary reschedules (tbl-ai 3.6)');
  world.credit.defaults.push({ nation: n, week: 400, kind: 'partial' });
  assert.equal(chooseCard(ctx, m, d, card(400)), 'C', 'second counting default in 520 weeks: commission');
  world.credit.defaults[1].week = 700;                // 600 weeks apart: no Receivership
  assert.equal(chooseCard(ctx, m, d, card(700)), 'B');
  world.credit.defaults[1] = { nation: n, week: 400, kind: 'reschedule' };   // reschedules do not count
  assert.equal(chooseCard(ctx, m, d, card(400)), 'B');
  world.credit.defaults[1] = { nation: n, week: 400, kind: 'full' };
  world.politics.ruling[m] = SQ;                      // 'C' closed to this creditor (P5): the 3.6 answer stands
  assert.equal(chooseCard(ctx, m, d, card(400)), 'B');
});

test('bible s.19.2: century causes = continent crises first, then your own panics and defaults; rivals left out', async () => {
  const { causesOf } = await import('../ui/screens/verdict.js');
  const recs = [{ kind: 'bank', act: 'crisis', week: 60, i: 3, actor: { type: 'continent' } },
    { kind: 'bond', act: 'default', week: 80, i: 1, actor: { type: 'nation', id: 'me' } },
    { kind: 'bond', act: 'default', week: 90, i: 2, actor: { type: 'nation', id: 'rival' } },
    { kind: 'bank', act: 'panic', week: 70, i: 0, actor: { type: 'nation', id: 'me' } },
    { kind: 'bond', act: 'issue', week: 95, i: 4, actor: { type: 'nation', id: 'me' } }];
  assert.deepEqual(causesOf(recs, 'me').map((r) => `${r.act}@${r.week}`), ['crisis@60', 'default@80', 'panic@70']);
});
