// Play log (docs/ledger/LOGS.md): worker/playlog.js builders, the host hook, tools/serve.js writeLog and the tools/logs.js reader.
// Short runs only (4 weeks of the Aurelith start, one month end).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHost } from '../worker/host.js';
import { IN } from '../worker/protocol.js';
import { buildAudit, watchBuilds } from '../core/finance/buildAudit.js';
import { hashWorld } from '../core/state.js';
import { r4, clean, createPlayLog, sessionId, MAX_FAILS, KEY_GOODS } from '../worker/playlog.js';
import { writeLog, LOG_FILES } from '../tools/serve.js';
import { buildsText, readSession, parseLines, adoption, anomalies, summarise, report, stepShare } from '../tools/logs.js';

const SRC = ['../data/tables/', '../data/aurelith/'].map((p) => new URL(p, import.meta.url).href);

async function run({ log, weeks = 4, orders = false }) {
  const batches = [], msgs = [];
  const host = createHost({ post: (m) => msgs.push(m), logSend: async (b) => { batches.push(b); } });
  await host.handle({ type: IN.INIT, sources: SRC, seed: '1', nation: 'yorsevholm', log, autosave: false });
  assert.equal(msgs.at(-1).type, 'ready', msgs.at(-1).message);
  if (orders) {
    const me = host.state().me, st = host.sim.tables.states.rows[Array.from(host.sim.world.states.nation).indexOf(me)];
    await host.handle({ type: IN.COMMAND, cmd: { kind: 'state_build', nation: me, args: { type: 'farm', state: st.id, receiptId: 'r1' } } });
    await host.handle({ type: IN.COMMAND, cmd: { kind: 'state_build', nation: me, args: { type: 'no_such_building', state: st.id, receiptId: 'r2' } } });
  }
  await host.handle({ type: IN.STEP, weeks });
  await host.handle({ type: IN.RUN, speed: 0 });
  if (host.playlog) await host.playlog.flush();
  const lines = { meta: [], nations: [], states: [], events: [], builds: [] };
  for (const b of batches) for (const [k, a] of Object.entries(b.files)) lines[k].push(...a.map((l) => JSON.parse(l)));
  return { host, batches, lines, msgs };
}

test('play log: off by default, and the log never changes the game', async () => {
  const off = await run({ log: false });
  assert.equal(off.host.playlog, null);
  assert.equal(off.batches.length, 0);
  const on = await run({ log: true });
  assert.equal(hashWorld(on.host.sim.world), hashWorld(off.host.sim.world));
});

test('construction audit distinguishes a cleared ceiling from rationing at the same price', () => {
  // A smooth shelf release need not leave any fully served markets at the cap in January.
  const rows = (...ids) => ({ rows: ids.map(id => ({ id })) });
  const tables = { nations: rows('a'), states: rows('s'), goods: rows('iron', 'wood', 'grain') };
  const world = { dims: { nStates: 1, nGoods: 3 }, states: { nation: [0] },
    markets: { base: [10, 10, 10], price: [17.5, 17.5, 16], band: [1, 0, 0] } };
  const log = watchBuilds(world);
  buildAudit({ world, tables }, 0, 'owners').finish();
  assert.deepEqual(log[0].caps.map(c => [c.good, c.rationed]), [['iron', true], ['wood', false]]);
});

test('play log: a month end writes meta, one line per nation and state, checks, counts and player orders', async () => {
  const { host, lines, batches } = await run({ log: true, orders: true });
  const w = host.sim.world, t = host.sim.tables;
  assert.ok(batches.every((b) => /^\d{4}-\d\d-\d\d_\d{6}_yorsevholm$/.test(b.session)));
  assert.equal(lines.meta.length, 1);
  const meta = lines.meta[0];
  assert.equal(meta.me, 'yorsevholm');
  assert.equal(meta.states.length, w.dims.nStates);
  assert.deepEqual(meta.keyGoods, KEY_GOODS.filter((g) => t.goods.index.has(g)));
  const owners = lines.builds.filter(r => r.source === 'owners');
  assert.ok(owners.some(r => r.caps.some(c => c.rationed)));
  for (const r of owners) for (const c of r.caps) assert.equal(typeof c.rationed, 'boolean');
  assert.ok(lines.builds.some(r => r.source === 'ai'));
  for (const r of owners) {
    for (const cap of r.caps) assert.ok(cap.why || r.excluded.some(x => x.good === cap.good && x.state === cap.state) ||
      r.decisions.some(d => d.state === cap.state && d.goods?.includes(cap.good) && d.why));
    for (const d of r.decisions) {
      if (d.selected) {
        assert.ok(d.ret > d.hurdle);
        if (d.nextScore != null) assert.ok(d.score >= d.nextScore);
        assert.equal(d.why, 'highest_priority');
        assert.ok(Math.abs(d.hurdle - (d.funding.rate ?? 0) * d.loan / (d.loan + d.equity)) < 1e-10);
        assert.equal(w.sites[d.site].type, d.type);
      }
      if (d.T != null) assert.ok(Math.abs(d.ret - d.exp / (d.cost * (1 + d.hurdle * d.T))) < 1e-9);
    }
  }
  const owned = new Set(Array.from(w.states.nation).filter((n) => n >= 0));
  assert.equal(lines.nations.length, owned.size);
  assert.equal(lines.states.length, Array.from(w.states.nation).filter((n) => n >= 0).length);
  const me = lines.nations.find((r) => r.n === 'yorsevholm');
  assert.equal(me.player, true);
  assert.equal(me.date, '1836-01-4');
  for (const k of ['gdp', 'gdpWk', 'treasury', 'taxWk', 'spendWk', 'conf', 'pop', 'jobless', 'peasants', 'rp', 'techs', 'levels']) assert.equal(typeof me[k], 'number', k);
  assert.ok(me.jobless >= 0 && me.jobless < 1 && me.peasants > 0 && me.peasants < 1);
  assert.ok(me.wIdx.hands > 0.3 && me.wIdx.hands < 3, `wage index ${me.wIdx.hands}`);
  assert.ok(Object.keys(me.prices).length >= 10);
  // method mix: per type, levels split by technique and by step of each group, adding up to the type's levels
  const farm = me.methods.farm;
  assert.ok(farm.levels > 0);
  for (const g of ['technique', 'harvesting_process']) assert.equal(Object.values(farm[g]).reduce((a, b) => a + b, 0), farm.levels, g);
  let lv = 0; for (const b of w.buildings) if (!b.closed && !b.plot && w.states.nation[b.state] === host.state().me) lv += b.levels ?? 0;
  assert.equal(me.levels, r4(lv));
  const st = lines.states[0];
  assert.equal(st.wages.length, meta.profs.length);
  assert.equal(st.px.length, meta.keyGoods.length);
  const kinds = new Set(lines.events.map((e) => e.t));
  for (const k of ['check', 'counts', 'cmd']) assert.ok(kinds.has(k), k);
  const check = lines.events.find((e) => e.t === 'check');
  assert.equal(check.negStock, 0);
  assert.equal(check.nonFinite, 0, String(check.nonFiniteIn));
  const cmds = lines.events.filter((e) => e.t === 'cmd');
  assert.equal(cmds.length, 2);
  assert.equal(cmds[1].ok, false);
  assert.ok(cmds[1].why);
  assert.equal(cmds[0].args.receiptId, undefined);
  // loud kinds are counted, not written
  assert.ok(!lines.events.some((e) => e.t === 'ev' && /^trade\//.test(e.k)));
  assert.ok(lines.events.find((e) => e.t === 'counts').counts['trade/cut'] > 0);
});

test('play log: numbers are rounded, non-finite numbers kept as text', () => {
  assert.equal(r4(1234.5678), 1235);
  assert.equal(r4(NaN), 'NaN');
  assert.equal(r4(-Infinity), '-Infinity');
  assert.deepEqual(clean({ a: [1 / 3, NaN], b: { c: Float64Array.of(2.123456) }, d: undefined }), { a: [0.3333, 'NaN'], b: { c: [2.123] } });
  assert.equal(sessionId(new Date(2026, 11, 17, 9, 5, 7), 'yor sev', true), '2026-12-17_090507_yorsev_load');
});

test('play log: turns itself off after failed sends', async () => {
  const { host } = await run({ log: false, weeks: 1 });
  let calls = 0;
  const log = createPlayLog({ sim: host.sim, me: 0, session: 's', send: async () => { calls++; throw new Error('no server'); } });
  for (let i = 0; i < MAX_FAILS + 2; i++) { log.error('x', 'y'); await log.flush(); }
  assert.equal(calls, MAX_FAILS);
  assert.equal(log.info().off, true);
});

test('writeLog: appends JSON lines per file, refuses bad sessions and unknown files; the reader reads it back', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lonlog-'));
  try {
    await assert.rejects(writeLog({ session: '../x', files: {} }, root));
    const n = await writeLog({ session: 'a_1', files: { meta: ['{"t":"meta","me":"x"}'], nations: ['{"t":"nation","n":"x","wk":3,"date":"1836-01-4"}'], evil: ['{}'] } }, root);
    assert.equal(n, 2);
    await writeLog({ session: 'a_1', files: { nations: ['{"t":"nation","n":"x","wk":7,"date":"1836-02-4"}'] } }, root);
    assert.ok(!existsSync(join(root, 'a_1', 'evil.jsonl')));
    assert.equal(readFileSync(join(root, 'a_1', 'nations.jsonl'), 'utf8').trim().split('\n').length, 2);
    await writeLog({ session: 'a_1', files: { events: [JSON.stringify({ t: 'build', date: '1836-01-4' })] } }, root);
    assert.ok(existsSync(join(root, 'a_1', 'builds-1836.jsonl')));
    const d = readSession(join(root, 'a_1'));
    assert.equal(d.nations.length, 2);
    assert.equal(d.meta[0].me, 'x');
    assert.deepEqual(LOG_FILES, ['meta', 'nations', 'states', 'events', 'builds']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('reader: first labour-saving step, deficits, shakeout peaks and anomalies', () => {
  const mix = (lab1) => ({ farm: { levels: 10, moth: 0, technique: { 'farm.open_fields': 10 }, power: { 0: 10 }, labour: lab1 ? { 0: 10 - lab1, 1: lab1 } : { 0: 10 } } });
  const nations = [
    { t: 'nation', n: 'a', wk: 3, date: '1836-01-4', balWk: -1, jobless: 0.05, mothShare: 0, treasury: 10, methods: mix(0), wIdx: { hands: 1 } },
    { t: 'nation', n: 'a', wk: 7, date: '1836-02-4', balWk: 2, jobless: 0.10, mothShare: 0.06, treasury: 5, methods: mix(0), wIdx: { hands: 1.2 } },
    { t: 'nation', n: 'a', wk: 11, date: '1836-03-5', balWk: -3, jobless: 'NaN', gdp: 'NaN', mothShare: 0.02, treasury: 8, methods: mix(4), wIdx: { hands: 1.7 } },
  ];
  const ad = adoption(nations);
  assert.equal(ad.length, 1);
  assert.deepEqual([ad[0].type, ad[0].group, ad[0].step, ad[0].date, ad[0].wIdx.hands], ['farm', 'labour', '1', '1836-03-5', 1.7]);
  assert.equal(stepShare(nations[2], 'labour'), 0.4);
  const events = [
    { t: 'check', wk: 3, date: '1836-01-4', negStock: 0, nonFinite: 0, negCashBuildings: 0, money: 100 },
    { t: 'check', wk: 7, date: '1836-02-4', negStock: 2, minStock: -1, minAt: 's/grain', nonFinite: 0, negCashBuildings: 0, money: 110 },
    { t: 'err', wk: 8, where: 'tick', msg: 'ledger break' },
    { t: 'cmd', wk: 8, date: '1836-02-5', k: 'set_tax', ok: false, why: 'quarter' },
  ];
  const data = { session: 's', meta: [{ t: 'meta', me: 'a' }], nations, states: [], events };
  const an = anomalies(data);
  const kinds = an.map((a) => a.kind).sort();
  assert.deepEqual(kinds, ['error', 'money', 'nan', 'neg-stock']);   // gdp NaN is an anomaly, jobless NaN is not
  const S = summarise(data);
  assert.equal(S.perNation.a.deficitMonths, 2);
  assert.equal(S.perNation.a.jobless.max, 0.10);
  assert.equal(S.perNation.a.moth.maxDate, '1836-02-4');
  assert.equal(S.commands.rejected, 1);
  const text = report(data);
  assert.match(text, /farm\s+labour\s+1/);
  assert.match(text, /neg-stock: 1/);
  assert.equal(parseLines('{"a":1}\nnot json\n').at(-1).t, 'bad');
});

test('build audit compares at selection time and distinguishes a better blocked project from a cheaper return', () => {
  const rows = [{ date: '1836-01-4', source: 'owners', n: 'a', caps: [{ state: 's', good: 'iron', rationed: true }], excluded: [],
    decisions: [
      { state: 's', type: 'mine', goods: ['iron'], why: 'no_staff', ret: 0.4 },
      { state: 's', type: 'mill', selected: true, ret: 0.3, why: 'best_available_return' },
      { state: 's', type: 'pit', goods: ['iron'], ret: 0.04, changes: [{ after: 2, before: 0.2 }], why: 'below_hurdle' },
    ] }];
  const report = buildsText(rows, { good: 'iron' });
  assert.match(report, /mine too few available workers.*higher .*already rejected/);
  assert.match(report, /pit return did not clear hurdle.*lower \(20.000%\) vs mill/);
  assert.doesNotMatch(buildsText(rows, { good: 'coal' }), /mine/);
});
