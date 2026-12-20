import { pct } from '../ui/kit/fmt.js';
// Goods from a building's page: an input or output row opens that good at the building's own state, the good page shows the same
// price the row showed, says what is made and used there, and offers to build a maker in that state (design/ai-and-ui.md: a screen
// that shows a problem lets the player act on it from there).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHost } from '../worker/host.js';
import { IN, OUT } from '../worker/protocol.js';
import { loadTables } from '../data/load.js';
import { createStore } from '../ui/store.js';
import { priceChip } from '../ui/kit/pricechip.js';
import { siteModel, processOf } from '../ui/screens/bmodel.js';
import { processHtml } from '../ui/screens/bpage.js';
import * as good from '../ui/screens/good.js';

const GAME = new URL('../', import.meta.url);
const SRC = [new URL('data/tables/', GAME).href, new URL('data/aurelith/', GAME).href];   // the real game: the test maps carry no methods
let store, tables;

before(async () => {
  const out = [];
  const h = createHost({ post: (m) => out.push(m) });
  await h.handle({ type: IN.INIT, seed: '1', sources: SRC, checks: false });
  store = createStore();
  store.ready(out.find((m) => m.type === OUT.READY));
  for (let w = 0; w < 2; w++) { out.length = 0; await h.handle({ type: IN.STEP, weeks: 1 }); store.snapshot(out.find((m) => m.type === OUT.SNAPSHOT)); }
  ({ tables } = await loadTables(SRC.map((s) => new URL(s))));
});

const unq = (s) => s.replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const opens = (html) => [...html.matchAll(/data-open="good" data-args="([^"]*)"/g)].map((m) => JSON.parse(unq(m[1])));

test('the price chip link opens the good at a state only when given one', () => {
  assert.match(priceChip(5, 2.5, { good: 'iron' }), /data-open="market"/);
  const html = priceChip(5, 2.5, { good: 'iron', state: 'halsund' });
  assert.deepEqual(opens(html), [{ good: 'iron', state: 'halsund' }]);
});

test('every input and output row of a building opens its good at that building\'s state; wages do not', () => {
  const sites = siteModel(store, tables, store.me).filter((s) => processOf(store, tables, s.i)?.inputs?.length);
  assert.ok(sites.length > 0, 'a building of yours with inputs');
  const s = sites[0], proc = processOf(store, tables, s.i);
  const html = processHtml(store, tables, s, proc);
  const links = opens(html);
  const goods = [...proc.inputs, ...proc.outputs].map((x) => x.good);
  for (const g of goods) assert.ok(links.some((a) => a.good === g && a.state === s.stateId), `${g} opens at ${s.stateId}`);
  assert.ok(links.every((a) => goods.includes(a.good)), 'only goods rows link');
});

test('the good page opened at a state shows that state\'s price, its made and used, and a Build button for that state', () => {
  const s = siteModel(store, tables, store.me).find((x) => processOf(store, tables, x.i)?.inputs?.length);
  const g = processOf(store, tables, s.i).inputs[0].good;
  const m = good.goodModel(store, tables, store.me, g, s.stateId);
  assert.equal(m.here?.sid, s.stateId);
  const html = good.goodHtml(m, { tab: 'mine' }, {});
  const local = m.local.find((x) => x.sid === s.stateId);
  if (Number.isFinite(local.price)) assert.ok(html.includes(`price in ${m.here.name}`), 'header names the state, not the capital');
  assert.match(html, new RegExp(`In ${m.here.name}`));
  if (m.buildType) {
    const b = [...html.matchAll(/data-build-direct="([^"]*)"/g)].map((x) => JSON.parse(unq(x[1])));
    assert.ok(b.some((a) => a.type === m.buildType.type && a.state === s.stateId), 'Build here targets the state');
  }
  assert.match(good.goodHtml(m, { tab: 'local' }, {}), /gd-lrow gd-here/, 'Local prices marks the state');
  assert.ok(!/\b(NaN|undefined)\b/.test(html.replace(/<[^>]*>/g, ' ')));
  const plain = good.goodHtml(good.goodModel(store, tables, store.me, g), { tab: 'mine' }, {});
  assert.ok(!plain.includes('gd-here-sec'), 'opened from the Market there is no state section');
});

test('the Throughput label is the staffed run times the input factor, the value its breakdown (buse) shows', () => {
  const A = store.snap.arrays;
  assert.equal(A.bInFactor?.length, A.bRun.length, 'the snapshot carries each building\'s input factor');
  const sites = siteModel(store, tables, store.me).filter((s) => processOf(store, tables, s.i));
  assert.ok(sites.length > 0);
  for (const s of sites) assert.equal(processOf(store, tables, s.i).throughput, A.bRun[s.i] * A.bInFactor[s.i]);
  // a short input shows in the label: halve one building's input factor in a copy of the snapshot
  const s = sites[0], keep = A.bInFactor[s.i];
  A.bInFactor[s.i] = 0.5;
  try {
    assert.equal(processOf(store, tables, s.i).throughput, A.bRun[s.i] * 0.5);
    assert.match(processHtml(store, tables, s, processOf(store, tables, s.i)), new RegExp(`Throughput: <b>[^<]*${pct(A.bRun[s.i] * 0.5)}`));
  } finally { A.bInFactor[s.i] = keep; }
});

test('a building\'s output line shows what it made, not what it sold off its shelf; its money still adds up to the revenue', () => {
  const A = store.snap.arrays;
  const s = siteModel(store, tables, store.me).find((x) => processOf(store, tables, x.i)?.outputs?.length && A.bMade[x.i] > 0);
  assert.ok(s, 'a building of yours that made something');
  const units = (p) => p.outputs.reduce((a, x) => a + x.qty, 0), money = (p) => p.outputs.reduce((a, x) => a + x.value, 0);
  const before = processOf(store, tables, s.i), keep = A.bRevenue[s.i];
  assert.ok(Math.abs(units(before) - A.bMade[s.i]) < 1e-6 * Math.max(1, A.bMade[s.i]), 'output units = made');
  A.bRevenue[s.i] = keep * 0.5 + 1;   // a week it sold less off the shelf: same run, same made
  try {
    const after = processOf(store, tables, s.i);
    assert.ok(Math.abs(units(after) - units(before)) < 1e-9, 'sales do not change the units made');
    assert.ok(Math.abs(money(after) - A.bRevenue[s.i]) < 1e-6, 'output values add up to the revenue');
  } finally { A.bRevenue[s.i] = keep; }
});
