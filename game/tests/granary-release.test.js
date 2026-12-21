import { economyFixture } from './economy-fixture.js';
// The famine card's granary lever (famine.js B3): when the state's own store holds the staple while households go short, the card offers a
// release order; sent, the store sells onto the market (stores.postSells), the treasury is paid and households get more of the staple.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHost } from '../worker/host.js';
import { IN } from '../worker/protocol.js';
import * as people from '../core/people.js';

const GAME = new URL('../', import.meta.url);

async function boot() {
  const out = [];
  const h = createHost({ post: (m) => out.push(m) });
  await h.handle({ type: IN.INIT, seed: '1', sources: [new URL('maps/testmodel/', GAME).href, economyFixture('network').href], checks: false });
  const w = h.sim.world, t = h.sim.tables, nid = t.nations.rows[0].id;
  await h.handle({ type: IN.COMMAND, cmd: { kind: 'progress_setup', nation: nid, args: { player: nid } } });
  let req = 0;
  const cmd = (c) => h.handle({ type: IN.COMMAND, cmd: { nation: nid, ...c } });
  const tri = async () => { out.length = 0; await h.handle({ type: IN.DETAIL, what: 'famine', reqId: ++req }); h.flush(); return out.find((m) => m.reqId === req).data; };
  return { h, w, t, nid, cmd, weeks: (n) => h.handle({ type: IN.STEP, weeks: n }), triOf: async (id) => (await tri()).find((x) => x.state === id) ?? null };
}

test('B3: grain sits in the state store while households go short -> the card offers to open the granary; sent, the store sells and fed rises', async () => {
  const X = await boot(), { w, t } = X, sid = 'm12_a1', s = t.states.index.get(sid), nG = w.dims.nGoods, g = t.goods.index.get('grain'), i = s * nG + g;
  await X.weeks(8);
  w.nations.treasury[0] += 1e6;
  // the stores buy up the shelves (as B2's test does), then the order is stopped: the grain now sits in the store, households are short
  await X.cmd({ kind: 'set_store_order', args: { state: sid, good: 'grain', qtyWeek: w.stocks.qty[i] * 0.5 } });
  let x = null;
  for (let k = 0; k < 10 && !x; k++) { await X.weeks(1); const y = await X.triOf(sid); if (y && y.fed < 0.8) x = y; }
  assert.ok(x, 'a1 starves under the store order');
  // stop the buying between ticks (the command itself waits for the next tick): last week's shortage stands, the grain sits in the store
  w.nations.storeOrders = w.nations.storeOrders.filter((o) => !(o.state === sid && o.good === 'grain'));
  x = await X.triOf(sid);
  assert.ok(x, 'still short');
  assert.equal(x.code, 'B3', `cause ${x.code}: ${x.text}`);
  assert.match(x.text, /your stores hold [\d.,k]+ Grain here while households get \d+% of what they ordered/);
  assert.equal(x.best.kind, 'store'); assert.equal(x.best.cmd.kind, 'set_store_order');
  assert.ok(x.best.cmd.args.qtyWeek < 0, 'a release order');
  const held0 = w.stocks.store[i], fed0 = people.fedState(w, s, 1);
  await X.cmd(x.best.cmd);
  await X.weeks(4);
  assert.ok(w.stocks.store[i] < held0, `store ${held0.toFixed(0)} -> ${w.stocks.store[i].toFixed(0)}`);
  // shelves also refill on their own once the buying stops, so fed rising is not the lever's proof: the store falling is (nothing else takes from it)
  assert.ok(people.fedState(w, s, 1) > fed0, `fed ${fed0.toFixed(2)} -> ${people.fedState(w, s, 1).toFixed(2)}`);
  const y = await X.triOf(sid);
  assert.ok(!y || y.code !== 'B3', 'the card no longer offers the open granary');
});
