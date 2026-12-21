import { economyFixture } from './economy-fixture.js';
// Fed share against need (Raymond 17 Dec 2026): a group that cannot afford its Subsistence staple reads hungry,
// not 100% fed (docs/ledger/FAMINE-CAUSES.md). Before: fed = bought ÷ ordered, and a priced-out group orders less,
// gets all of it and read 100% fed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHost } from '../worker/host.js';
import { IN } from '../worker/protocol.js';
import { labourParams, stapleGood } from '../core/labour/params.js';
import { runWeek } from '../core/tick.js';

const GAME = new URL('../', import.meta.url);

test('a group priced out of its staple reads hungry although it got all it ordered', async () => {
  const h = createHost({ post() {} });
  await h.handle({ type: IN.INIT, seed: '1', sources: [new URL('maps/testmodel/', GAME).href, economyFixture('network').href], checks: false });
  const sim = h.sim, w = sim.world, H = w.households, LP = labourParams(sim.tables), nP = LP.nP, nG = w.dims.nGoods;
  let g = -1;
  for (let i = 0; i < H.heads.length && g < 0; i++) if (H.heads[i] > 0 && LP.WP[i % nP] && !LP.OWNER[i % nP] && i % nP !== LP.co) g = i;
  assert.ok(g >= 0, 'a wage group with people');
  const s = Math.floor(g / nP), sg = stapleGood(sim.tables, LP);
  let r;
  for (let k = 0; k < 2; k++) { w.markets.price[s * nG + sg] *= 30; w.markets.pe[s * nG + sg] *= 30; r = runWeek(sim, {}); }   // grain 30x dearer, twice (18 Dec 2026: households plan on pe)
  const sc = r.scratch.hh;
  assert.ok(sc.stapleGot[g] >= sc.stapleQ[g] * 0.999, 'it got everything it ordered (the old measure: 100% fed)');
  assert.ok(sc.stapleQ[g] < sc.stapleNeed[g] * 0.8, 'but it could order far less than it needs');
  assert.ok(H.foodFill[g] < 0.8, `so it reads hungry (fed ${H.foodFill[g].toFixed(2)})`);
});

test('a group that can afford its staple still reads fully fed', async () => {
  const h = createHost({ post() {} });
  await h.handle({ type: IN.INIT, seed: '1', sources: [new URL('maps/testmodel/', GAME).href, economyFixture('network').href], checks: false });
  const sim = h.sim, H = sim.world.households, LP = labourParams(sim.tables), nP = LP.nP;
  const r = runWeek(sim, {}), sc = r.scratch.hh;
  for (let g = 0; g < H.heads.length; g++) {
    if (!(H.heads[g] > 0) || !(sc.stapleQ[g] >= sc.stapleNeed[g]) || !(sc.stapleGot[g] >= sc.stapleQ[g] * 0.999)) continue;
    assert.ok(H.foodFill[g] > 0.999, `group ${g} ordered its need and got it: fed ${H.foodFill[g]}`);
  }
});
