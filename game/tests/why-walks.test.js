// Why? walks (docs/ledger/design/ui.md Why? trail): a record walks to a cause, a dear price walks to its route or its makers and the
// input they lack, falling demand is worded right, a service id does not throw, a leaf says so, and orders ride only on the player's states.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHost } from '../worker/host.js';
import { IN } from '../worker/protocol.js';
import { whyTrail } from '../worker/why.js';
import { walksBack } from '../worker/why-kinds.js';

const GAME = new URL('../', import.meta.url);

async function boot() {
  const out = [];
  const h = createHost({ post: (m) => out.push(m) });
  await h.handle({ type: IN.INIT, seed: '1', sources: [new URL('maps/testmodel/', GAME).href, new URL('maps/mid12/', GAME).href], checks: false });
  const sim = h.sim, w = sim.world, t = sim.tables, nid = t.nations.rows[0].id;
  await h.handle({ type: IN.COMMAND, cmd: { kind: 'progress_setup', nation: nid, args: { player: nid } } });
  await h.handle({ type: IN.STEP, weeks: 3 });
  const nG = w.dims.nGoods, g = (id) => t.goods.index.get(id), s = (id) => t.states.index.get(id);
  const hist = Object.create(h.history);
  const env = { sim, me: 0, hist, roomOf: () => 50 };
  return { h, sim, w, t, nG, g, s, env, hist, nid };
}

const mill = (X, sid) => X.w.buildings.find((b) => b.type === 'mill' && b.state === X.s(sid));
const dear = (X, sid, gid, x = 2) => { const i = X.s(sid) * X.nG + X.g(gid); X.w.markets.base[i] = X.w.markets.base[i] || 1; X.w.markets.price[i] = X.w.markets.base[i] * x; return i; };

test('a record about a losing building walks to a price, a use or a staff link', async () => {
  const X = await boot(), bd = mill(X, 'm12_a2');
  Object.assign(bd.acct, { profit: -600, revenue: 1000, inputs: 800, wages: 500, upkeep: 100 });
  bd.run = 1; bd.inFactor = 0.4; bd.inFill = [0.3]; bd.staffFill = 1;
  const rec = { week: X.w.week, i: 0, kind: 'finance', act: 'cover', actor: { type: 'owners', id: X.nid }, target: { type: 'building', id: bd.id }, amount: 600, because: [{ factor: 'loss', value: 600 }] };
  X.hist.reasonAt = (wk, i) => (wk === rec.week && i === 0 ? rec : null);
  assert.equal(walksBack(rec), true);
  const tr = whyTrail(X.env, `reason:${rec.week}:0`);
  assert.ok(tr.links.length >= 2 && tr.links.length <= 5, JSON.stringify(tr.links.map((l) => l.label)));
  assert.match(tr.links.at(-1).ref, /^explain:(price|buse|bstaff|sprice):/);
  assert.ok(tr.links.some((l) => /cotton delivered: 30%/.test(l.label)), 'names the input that is short');
  assert.ok(tr.links.some((l) => /Cotton mill|mill/i.test(l.label) && /Profit of/.test(l.label)), 'building named by type and state, not by instance id');
  assert.ok(!tr.links.some((l) => l.label.includes(bd.id)), 'no instance id in a label');
});

test('a dear good whose maker lacks an input walks to the input price; orders only for the player\'s state', async () => {
  const X = await boot();
  X.w.trade.routes = [];
  const bd = mill(X, 'm12_a2');
  bd.run = 1; bd.inFactor = 0.4; bd.inFill = [0.3]; bd.staffFill = 1;
  dear(X, 'm12_a2', 'cloth'); dear(X, 'm12_a2', 'cotton');
  const tr = whyTrail(X.env, 'explain:price:m12_a2:cloth');
  const labels = tr.links.map((l) => l.label);
  assert.match(labels[0], /^cloth price in m12_a2: 100% above normal/, labels.join(' | '));
  assert.ok(labels.some((l) => /runs at 40% of capacity/.test(l)), labels.join(' | '));
  assert.ok(labels.some((l) => /^cotton delivered: 30%/.test(l)), labels.join(' | '));
  assert.ok(tr.links.some((l) => l.ref === 'explain:price:m12_a2:cotton'), 'goes on to the input\'s own price');
  const kinds = tr.acts.map((a) => a.kind);
  assert.ok(kinds.includes('guarantee') && kinds.includes('build'), `acts: ${kinds}`);
  const b = tr.acts.find((a) => a.kind === 'build');
  assert.ok(b.type && b.state && b.size >= 1 && b.cmd.kind === 'state_build');
  assert.equal(tr.acts.find((a) => a.kind === 'guarantee').cmd.args.weeks, 26);
  // a state of another nation: same walk, no orders
  const f = X.w.states.nation.findIndex((n) => n !== 0), fid = X.t.states.rows[f].id;
  dear(X, fid, 'cloth');
  const tf = whyTrail(X.env, `explain:price:${fid}:cloth`);
  assert.ok(tf.links.length >= 1);
  assert.deepEqual(tf.acts, []);
});

test('falling demand is worded "want less", never "wanted more"', async () => {
  const X = await boot(), sid = 'm12_a3', i = X.s(sid) * X.nG + X.g('grain');
  X.w.markets.price[i] = X.w.markets.base[i];
  X.hist.series = ({ field }) => ({ values: [field === 'demand' ? [100, 90, 80, 70, 60] : field === 'supply' ? [100, 100, 100, 100, 100] : [0, 0, 0, 0, 0]] });
  const tr = whyTrail(X.env, `explain:price:${sid}:grain`), labels = tr.links.map((l) => l.label).join(' | ');
  assert.match(labels, /Buyers want less/);
  assert.ok(!/wanted more/i.test(labels));
  // little change: said so
  X.hist.series = () => ({ values: [[100, 101, 100, 101, 100]] });
  assert.match(whyTrail(X.env, `explain:price:${sid}:grain`).links.map((l) => l.label).join(' | '), /Near its normal price; little change in 4 weeks/);
});

test('a service id does not throw', async () => {
  const X = await boot();
  const tr = whyTrail(X.env, 'explain:price:m12_a0:haulage');
  assert.ok(tr.links.length >= 1 && tr.stop === 'start');
  assert.deepEqual(tr.acts, []);
});

test('a record with nothing behind it is a leaf', async () => {
  const X = await boot();
  const rec = { week: X.w.week, i: 1, kind: 'invest', act: 'finish', actor: { type: 'owners', id: X.nid }, target: { type: 'site', id: 3 }, amount: 2 };
  X.hist.reasonAt = (wk, i) => (wk === rec.week && i === 1 ? rec : null);
  assert.equal(walksBack(rec), false);
  const tr = whyTrail(X.env, `reason:${rec.week}:1`);
  assert.equal(tr.leaf, true);
  assert.equal(tr.links.length, 1);
  assert.deepEqual(tr.acts, []);
});

test('a ration record walks to the price of the good', async () => {
  const X = await boot(), sid = 'm12_a2';
  const rec = { week: X.w.week, i: 2, kind: 'ration', act: 'ration', actor: { type: 'state', id: sid }, target: { type: 'good', id: 'cloth' }, amount: 4, because: [{ factor: 'law', value: 0 }] };
  X.hist.reasonAt = (wk, i) => (wk === rec.week && i === 2 ? rec : null);
  assert.equal(walksBack(rec), true);
  const tr = whyTrail(X.env, `reason:${rec.week}:2`);
  assert.ok(tr.links.length >= 2);
  assert.equal(tr.links[1].ref, `explain:price:${sid}:cloth`);
});
