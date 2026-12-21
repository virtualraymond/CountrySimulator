import { economyFixture } from './economy-fixture.js';
// The player's standing problems (docs/ledger/design/ui.md Why? trail): rows sorted by size, each with a trail of at least two links, and a lever
// that the host accepts when sent as the UI sends it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHost } from '../worker/host.js';
import { IN, OUT } from '../worker/protocol.js';
import { problems } from '../worker/why-problems.js';

const GAME = new URL('../', import.meta.url);

async function boot() {
  const out = [];
  const h = createHost({ post: (m) => out.push(m) });
  await h.handle({ type: IN.INIT, seed: '1', sources: [new URL('maps/testmodel/', GAME).href, economyFixture('network').href], checks: false });
  const sim = h.sim, w = sim.world, t = sim.tables, nid = t.nations.rows[0].id;
  await h.handle({ type: IN.COMMAND, cmd: { kind: 'progress_setup', nation: nid, args: { player: nid } } });
  await h.handle({ type: IN.STEP, weeks: 3 });
  let req = 0;
  const ask = async () => { out.length = 0; await h.handle({ type: IN.DETAIL, what: 'problems', reqId: ++req }); h.flush(); return out.find((m) => m.reqId === req); };
  return { h, sim, w, t, nid, out, ask };
}

test('problems: groups, rows sorted by size, a trail of two links or more, and a lever the host accepts', async () => {
  const X = await boot(), { w, t } = X, nG = w.dims.nGoods;
  const s = t.states.index.get('m12_a2'), g = t.goods.index.get('cloth'), i = s * nG + g;   // empty shelves for cloth in a player's state
  w.markets.band[i] = 1; w.markets.fill[i] = 0.5; w.markets.demand[i] = Math.max(w.markets.demand[i], 10);
  const m = await X.ask();
  assert.equal(m.type, OUT.DETAIL, JSON.stringify(m));
  const P = m.data;
  assert.equal(P.week, w.week);
  const ids = P.groups.map((x) => x.id);
  assert.ok(ids.includes('shelves') && ids.includes('losses'), `groups: ${ids}`);
  assert.deepEqual(ids, ['hunger', 'shelves', 'losses'].filter((x) => ids.includes(x)), 'in order');
  for (const grp of P.groups) {
    assert.ok(grp.rows.length >= 1 && grp.rows.length <= 6 && grp.more >= 0);
    assert.deepEqual(grp.rows.map((r) => r.size), grp.rows.map((r) => r.size).sort((a, b) => b - a), `${grp.id} sorted by size`);
    for (const r of grp.rows) {
      assert.ok(r.trail.links.length >= 2, `${r.key}: ${JSON.stringify(r.trail.links.map((l) => l.label))}`);
      assert.ok(r.title && r.sizeLabel && r.ref && Array.isArray(r.acts) && ['money', 'heads'].includes(r.unit), r.key);
    }
  }
  const row = P.groups.find((x) => x.id === 'shelves').rows.find((r) => r.key === 'shelves:cloth');
  assert.ok(row, 'cloth row');
  assert.match(row.title, /^Cloth short in /);
  assert.equal(row.ref, 'explain:price:m12_a2:cloth');
  const lev = row.acts.find((a) => a.kind === 'guarantee');
  assert.ok(lev, `acts: ${row.acts.map((a) => a.kind)}`);
  out_clear(X);
  await X.h.handle({ type: IN.COMMAND, cmd: { nation: X.nid, ...lev.cmd } });
  await X.h.handle({ type: IN.STEP, weeks: 1 });
  X.h.flush();
  assert.equal(X.out.filter((x) => x.type === OUT.ERROR).length, 0, JSON.stringify(X.out.filter((x) => x.type === OUT.ERROR)));
  assert.ok((w.trade.overrides ?? []).some((o) => o.kind === 'guarantee' && o.state === 'm12_a2' && o.good === 'cloth'), 'the guarantee is in force');
});

test('problems: no player gives no groups', async () => {
  const X = await boot();
  assert.deepEqual(problems({ sim: X.sim, me: -1 }).groups, []);
});

function out_clear(X) { X.out.length = 0; }
