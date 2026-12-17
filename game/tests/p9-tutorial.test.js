// P9 U12 (tutorial) and U13 (verdict, paths, setup, saves) checks: specs/P9-screens.md s.8 T23-T25 + Saves, s.11.
// Light: Node only, no DOM (screens update a fake element), one seed, a few weeks at most.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import { createHost } from '../worker/host.js';
import { IN, OUT } from '../worker/protocol.js';
import { createStore } from '../ui/store.js';
import { loadTables } from '../data/load.js';
import { openEnvelope, parseSave } from '../saves/envelope.js';
import { CHAPTER_IDS, NEEDS, createRun, loadChapter, needsMet, SKIP_WEEKS } from '../ui/tutorial/runner.js';
import { makeTutorial } from '../tools/make-tutorials.js';
import * as verdict from '../ui/screens/verdict.js';
import * as paths from '../ui/screens/paths.js';
import { DIFFS, setupCommand, playable } from '../ui/screens/setup.js';
import { slotRows, latest, openSaveFile, refusal } from '../ui/screens/saves.js';
import { GOALS } from '../core/progress/paths.js';
import { COMMANDS } from '../core/commands/index.js';
import { setStrict } from '../ui/kit/tone.js';

const GAME = new URL('../', import.meta.url);
const src = (map) => [new URL('maps/testmodel/', GAME).href, new URL(`maps/${map}/`, GAME).href];
const AURELITH = [new URL('data/tables/', GAME), new URL('data/aurelith/', GAME)];
const BAD = /NaN|undefined|Infinity|null|\[object/;   // G2

setStrict(true);

/** A store fed by a real host on test5 (checks off: these tests are about the screens). */
async function liveStore(weeks = 0) {
  const out = [];
  const h = createHost({ post: (m) => out.push(m) });
  await h.handle({ type: IN.INIT, sources: src('test5'), checks: false });
  const store = createStore();
  store.ready(out.find((m) => m.type === OUT.READY));
  if (weeks) { await h.handle({ type: IN.STEP, weeks }); for (const m of out.filter((x) => x.type === OUT.SNAPSHOT)) store.snapshot(m); }
  return { h, out, store };
}

/** fakeEl(): just enough of an element for a screen's mount/update (innerHTML, querySelector, listeners). */
function fakeEl() {
  const kids = new Map();
  const el = {
    innerHTML: '',
    querySelector(sel) { if (!kids.has(sel)) kids.set(sel, { innerHTML: '' }); return kids.get(sel); },
    addEventListener() {}, removeEventListener() {},
    text() { return el.innerHTML + [...kids.values()].map((k) => k.innerHTML).join(''); },
  };
  return el;
}

// ------------------------------------------------------------------ U12 tutorial

test('U12 chapters: nine files with the fixed shape (id, title, steps with tick, skips, success table, learned)', async () => {
  for (const n of CHAPTER_IDS) {
    const ch = await loadChapter(n);
    assert.equal(ch.id, n);
    assert.ok(ch.title && ch.steps.length >= 4, `ch${n} steps`);
    for (const s of ch.steps) {
      assert.ok(s.id && typeof s.tick === 'function', `ch${n}.${s.id} tick`);
      assert.ok(typeof s.card === 'string' || typeof s.card === 'function', `ch${n}.${s.id} card`);
    }
    assert.equal(new Set(ch.steps.map((s) => s.id)).size, ch.steps.length, `ch${n} step ids unique`);
    assert.equal(ch.skips, [5, 8, 9].includes(n) ? 2 : 1, `ch${n} skips (TUT rule 5: two in 5, 8, 9)`);
    assert.ok(typeof ch.success.check === 'function' && Array.isArray(ch.success.table) && ch.success.table.length >= 1);
    assert.ok(ch.learned.length >= 2);
    for (const k of ch.needs) assert.ok(NEEDS[k], `ch${n} need ${k}`);
  }
  // R9 names: no design words in player text (17 Dec 2026: Victoria 3 terms such as clout, approval, prestige, interest groups, production method are now the game words)
  const text = (await Promise.all(CHAPTER_IDS.map((n) => readFile(new URL(`ui/tutorial/chapters/ch${n}.js`, GAME), 'utf8')))).join('\n');
  const cards = [...text.matchAll(/card: (?:'|`|")([^\n]*)/g)].map((m) => m[1]).join('\n');
  assert.doesNotMatch(cards, /\b(lens|decree|Ironman|Policies)\b/i);
  assert.doesNotMatch(cards, /Bank of Garranova|4 hops|rounding/);
});

test('U12 runner: ch1 ticks on bus events, build step ticks on its card command (farm subsidy), skips counted, success table before/now', async () => {
  const { store, h, out } = await liveStore();
  const ch = await loadChapter(1);
  const run = createRun(ch, { store });
  assert.equal(run.feed({ type: 'overlay', payload: { id: 'prices', good: 'iron' } }), false, 'wrong good');
  assert.equal(run.feed({ type: 'overlay', payload: { id: 'prices', good: 'grain' } }), true);
  assert.equal(run.stepDef.id, 'tip');
  run.feed({ type: 'tip', payload: { explainId: 'price:jorosum:grain' } });
  run.feed({ type: 'pin', payload: { explainId: 'price:jorosum:grain' } });
  assert.equal(run.stepDef.id, 'build');
  assert.equal(run.stepDef.owed, undefined, 'build is no longer owed (no lock chip)');
  const act = run.stepDef.act[0].cmd({});
  assert.ok(COMMANDS[act.kind], 'the card button sends an existing command');
  assert.equal(run.feed({ type: 'command', payload: { kind: 'state_build', args: { state: 'jorosum', type: 'farm' } } }), false, 'two state farms needed');
  assert.equal(run.feed({ type: 'command', payload: { kind: 'nudge', args: { kind: 'subsidy', type: 'iron' } } }), false, 'a subsidy for another type');
  assert.equal(run.feed({ type: 'command', payload: act }), true, 'the card button ticks the step');
  assert.equal(run.useSkip(), true);
  assert.equal(run.useSkip(), false, 'one skip in ch1');
  assert.equal(SKIP_WEEKS, 13);
  await h.handle({ type: IN.STEP, weeks: 2 });
  for (const m of out.filter((x) => x.type === OUT.SNAPSHOT)) store.snapshot(m);
  run.feed({ type: 'crumb', payload: { length: 2, last: 'route:x' } });
  assert.equal(run.stepDef.id, 'whytrail', 'night 3: every chapter ends with a Why? trail (bible s.20)');
  run.feed({ type: 'why', payload: { ref: 'alert:famine' } });
  assert.equal(run.done, true);
  assert.equal(run.success, true);
  assert.deepEqual(run.history.map((x) => x.how), ['done', 'done', 'done', 'done', 'done', 'done']);
  const t = run.table();
  assert.equal(t.length, 2);
  assert.equal(t[0].label, 'Grain price in Jorosum');   // test5 has no Jorosum: the value is absent, the card shows "—"
  assert.equal(t[0].before, undefined);
});

test('U12 runner: weeks() and snapshot predicates (ch4 waits six weeks); needs lock chapters until their phase lands', async () => {
  const { store, h, out } = await liveStore();
  const ch = await loadChapter(4);
  const run = createRun(ch, { store });
  run.next(); run.next(); run.next(); run.next();
  assert.equal(run.stepDef.id, 'wait');
  let seen = out.filter((x) => x.type === OUT.SNAPSHOT).length;
  for (let w = 0; w < 6; w++) {
    await h.handle({ type: IN.STEP, weeks: 1 });
    const snaps = out.filter((x) => x.type === OUT.SNAPSHOT);
    for (const m of snaps.slice(seen)) store.snapshot(m);
    seen = snaps.length;
    run.feed(null);
  }
  assert.equal(run.stepDef.id, 'pin', 'six weeks passed');
  const missing = needsMet({ needs: ['p4', 'p5', 'p7'] }, { ...store.snap, cont: { ...store.snap.cont, aiOn: 0 } }, { ai: false });
  assert.ok(missing.includes(NEEDS.p7.label), 'p7 locked with no rival records and no AI running');
  assert.deepEqual(needsMet({ needs: ['p7'] }, { cont: { aiOn: 1 } }, { ai: false }), [], 'night 3: a running AI opens p7 at week 0');
  assert.deepEqual(needsMet({ needs: ['p7'] }, store.snap, { ai: true }), []);
  assert.equal(needsMet({ needs: ['p4'] }, store.snap).length, store.snap.arrays.pWage === undefined ? 1 : 0);
});

test('U12 worlds: make-tutorials writes week-0 Aurelith envelopes for cascoren with the set-up applied', async () => {
  const { tables, hash } = await loadTables(AURELITH);
  const cas = tables.nations.index.get('cascoren');
  for (const n of [1, 3, 9]) {
    const { envelope, spec } = await makeTutorial(n);
    assert.equal(spec.nation, 'cascoren');
    assert.equal(envelope.week, 0);
    assert.equal(envelope.nation, 'cascoren');
    const { sim } = openEnvelope(parseSave(JSON.stringify(envelope)), { tables, tablesHash: hash });
    const w = sim.world;
    assert.equal(w.setup.player, cas, 'progress_setup ran: player = cascoren');
    assert.equal(w.setup.difficulty, 0, 'tutorials are Gentle');
    const s = tables.states.index.get('jorosum'), nG = w.dims.nGoods;
    // ch1: no grain for sale in Jorosum (goods traders bought and are waiting to ship, route.waiting, stay in the stock)
    const gr = tables.goods.index.get('grain'), waitG = w.trade.routes.reduce((a, r) => a + (r.src === s && r.good === gr ? r.waiting : 0), 0);
    if (n === 1) assert.ok(Math.abs(w.stocks.qty[s * nG + gr] - waitG) < 1e-9, 'ch1: no grain in Jorosum');
    if (n === 3) assert.ok(w.buildings.some((b) => b.id === 'jorosum:steelworks'), 'ch3: steelworks');
    if (n === 9) assert.equal(w.banks.conf[cas], 30, 'ch9: confidence 30');
  }
  for (const n of CHAPTER_IDS) {
    const sc = JSON.parse(await readFile(new URL(`tutorial/ch${n}.scenario.json`, GAME), 'utf8'));
    assert.equal(sc.nation, 'cascoren'); assert.equal(sc.map, '../data/aurelith');
    await access(new URL(`data/tutorial/ch${n}.json`, GAME));   // generated by node tools/make-tutorials.js
  }
});

test('U12 ch1 step 4: the card command is accepted in the chapter world (a state farm is refused under the Market economy)', async () => {
  const ch = await loadChapter(1);
  const step = ch.steps.find((s) => s.id === 'build');
  const out = [];
  const h = createHost({ post: (m) => out.push(m) });
  const envelope = parseSave(await readFile(new URL('data/tutorial/ch1.json', GAME), 'utf8'));
  await h.handle({ type: IN.INIT, sources: AURELITH.map((u) => u.href), envelope, checks: false, autosave: false });
  const ready = out.find((m) => m.type === OUT.READY);
  assert.ok(ready, `init: ${out.find((m) => m.type === OUT.ERROR)?.message}`);
  assert.deepEqual(ready.full.alerts.filter((a) => /tables-changed|save-filled|ids-/.test(a.kind)), [], 'world built from the current tables');
  await h.handle({ type: IN.COMMAND, cmd: { nation: 'cascoren', ...step.act[0].cmd({}) } });
  await h.handle({ type: IN.COMMAND, cmd: { nation: 'cascoren', kind: 'state_build', args: { state: 'garranova', type: 'farm' } } });
  await h.handle({ type: IN.STEP, weeks: 1 });
  const rejected = out.filter((m) => m.type === OUT.SNAPSHOT).flatMap((m) => m.alerts ?? []).filter((a) => a.kind === 'command-rejected');
  assert.deepEqual(rejected.map((a) => `${a.command}:${a.code}`), ['state_build:law']);
});

// ------------------------------------------------------------------ U13 end, setup, saves

test('U13 verdict (T23): six measures, grade words with icon, game-over lines; no NaN/undefined text either way', async () => {
  assert.equal(verdict.MEASURES.length, 6);
  assert.deepEqual(verdict.MEASURES.map((m) => m.w).reduce((a, b) => a + b, 0).toFixed(2), '1.00');
  assert.equal(verdict.GRADES.length, 5);
  for (let g = 0; g < 5; g++) assert.match(verdict.gradeChip(g), /class="ic|<svg|aria-label/);
  assert.match(verdict.gradeChip(undefined), /not yet/);
  assert.equal(verdict.endText(null), null);
  assert.match(verdict.endText({ kind: 'receivership' }, 'receivership:1871'), /Receivership in 1871.*capped at 49/);
  assert.match(verdict.endText({ kind: 'collapse' }, 'collapse:1850'), /Collapse in 1850/);
  assert.match(verdict.endText({ kind: 'verdict' }), /1900/);

  const { store } = await liveStore(1);
  const nN = store.static.ids.nations.length;
  assert.equal(store.snap.arrays.verdict?.length, nN * 6, 'snapshot verdict is N×6');
  assert.ok(store.snap.cont.setup, 'cont.setup');
  const ctx = { store, me: 0, tables: null };
  for (const snap of [store.snap, { ...store.snap, arrays: {}, cont: {} }]) {
    const el = fakeEl();
    verdict.mount(el, ctx); verdict.update(snap, ctx);
    assert.doesNotMatch(el.text(), BAD);
    assert.match(el.text(), /not yet/, 'week 1: nothing scored yet (no grade from zeros)');
    verdict.unmount();
  }
  const v = verdict.viewOf({ arrays: { verdict: Float64Array.from({ length: 12 }, (_, i) => i), verdictTotal: Float64Array.of(70, 40),
    verdictRank: Int8Array.of(0, 1), verdictGrade: Int8Array.of(1, 3) }, cont: {}, week: 52 }, 1, ['a', 'b']);
  const el2 = fakeEl(); const snap52 = { ...store.snap, week: 52 };
  verdict.mount(el2, ctx); verdict.update(snap52, ctx);
  assert.match(el2.text(), /verdict:t5_a:weight/); assert.doesNotMatch(el2.text(), BAD); verdict.unmount();
  assert.deepEqual(v.me.measures, [6, 7, 8, 9, 10, 11]);
  assert.deepEqual(v.all.map((r) => r.id), ['a', 'b']);
});

test('U13 paths (T24): fork window 1851-1865, every goal has a sentence, screen locks without the field', async () => {
  assert.deepEqual(paths.forkState(1850, -1, 2).open, false);
  assert.equal(paths.forkState(1851, -1, 2).open, true);
  assert.equal(paths.forkState(1865, -1, 2).open, true);
  assert.equal(paths.forkState(1866, -1, 2).open, false);
  assert.equal(paths.forkState(1855, 1, 2).chosen, true);
  assert.equal(paths.forkState(1855, -1, -1).open, false);
  const { tables } = await loadTables(AURELITH);
  for (const [arch, sets] of Object.entries(GOALS)) {
    assert.ok(paths.FORK_NAMES[arch], arch);
    for (const g of sets.flat()) assert.doesNotMatch(paths.goalText(g, tables), BAD, `${arch} ${g.kind}`);
  }
  const { store } = await liveStore(1);
  const ctx = { store, me: 0, tables: null, send() {} };
  const el = fakeEl();
  paths.mount(el, ctx); paths.update(store.snap, ctx);
  assert.doesNotMatch(el.text(), BAD);
  paths.unmount();
});

test('U13 setup (T25): four difficulties map to progress_setup and the command writes world.setup at week 0', async () => {
  assert.deepEqual(DIFFS.map((d) => d.id), ['gentle', 'standard', 'hard', 'sealed']);
  assert.ok(DIFFS.some((d) => d.name === 'Sealed ledger'), 'R9 name');
  const { tables } = await loadTables(AURELITH);
  assert.ok(!playable(tables.nations.rows).some((r) => r.id === 'unclaimed'));
  const { h } = await liveStore();
  const w = h.sim.world, alerts = [];
  const cmd = setupCommand('sealed', 't5_b');
  COMMANDS[cmd.kind]({ world: w, tables: h.sim.tables, alert: (a) => alerts.push(a) }, cmd);
  assert.deepEqual(alerts, []);
  assert.deepEqual({ ...w.setup }, { player: 1, difficulty: 3 });
});

test('Saves (U13): 20 slots + 5 autosaves, newest for Continue, v1 and newer saves refused with the ARCH s.9 message', async () => {
  const rows = slotRows([{ slot: 'manual-03', meta: { savedAt: 5 } }, { slot: 'auto-2', meta: { savedAt: 9 } }]);
  assert.equal(rows.length, 25);
  assert.equal(rows.filter((r) => r.kind === 'manual').length, 20);
  assert.equal(rows[2].meta.savedAt, 5);
  assert.equal(latest([{ slot: 'manual-03', meta: { savedAt: 5 } }, { slot: 'auto-2', meta: { savedAt: 9 } }]), 'auto-2');
  await assert.rejects(openSaveFile(JSON.stringify({ fv: 3, N: [], S: [] })), (e) => /made with version 1; start a new game/.test(refusal(e)));
  await assert.rejects(openSaveFile(JSON.stringify({ format: 'lon-save', saveVersion: 999 })), (e) => /newer version/.test(refusal(e)));
  // save -> envelope -> open gives the same world (host SAVE, saves/envelope)
  const { h, out } = await liveStore(2);
  await h.handle({ type: IN.SAVE, reqId: 7 });
  const saved = out.find((m) => m.type === OUT.SAVED);
  const env = await openSaveFile(JSON.stringify(saved.envelope));
  assert.equal(env.week, 2);
});
