import { economyFixture } from './economy-fixture.js';
// The law enactment card in the outliner (ui/screens/enactcard.js, V3's enactment widget): phases, Success / Stall,
// Negotiate count, setbacks, and the link to the law.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enactCard, enactCardHtml } from '../ui/screens/enactcard.js';

const g = { id: 'tariff', name: 'Trade Policy', steps: [{ id: 'a', name: 'Free Trade' }, { id: 'b', name: 'Mercantilism' }] };
const c = { lg: 1, target: 1, phase: 2, phases: 3, setbacks: 1, maxSetbacks: 3, pass: 0.24, adv: 0.5, stall: 0.02, debate: 0.24, win: 0.9,
  next: 4, interval: 14, opp: [{ id: 'squires', conceded: false, patron: false }, { id: 'millmasters', conceded: true, patron: false }] };

test('enactment card: Success = pass + advance, Stall, two phases ticked and Adoption current, Negotiate 1, one setback, opens the law', () => {
  const e = enactCard(c, g);
  assert.equal(e.name, 'Mercantilism'); assert.equal(e.open, 1);
  const h = enactCardHtml(e);
  assert.match(h, /Enacting <b>Mercantilism<\/b>/);
  assert.match(h, /Success: <b class="pos">74%<\/b>/); assert.match(h, /Stall: <b class="neg">2\.0%<\/b>/);
  assert.equal((h.match(/class="ec-ph done"/g) ?? []).length, 2);
  assert.match(h, /class="ec-ph cur">Adoption/);
  assert.match(h, /Negotiate<b class="ec-cnt">1<\/b>/);
  assert.equal((h.match(/<i class="on"><\/i>/g) ?? []).length, 1);
  assert.match(h, /data-open="laws" data-args="\{&quot;lg&quot;:1\}"/);
  assert.equal(enactCardHtml(enactCard(null, g)), '');
  assert.match(enactCardHtml(enactCard({ ...c, stalled: 1, opp: [] }, g)), /halted/);
  const hx = enactCardHtml(enactCard(c, g, 'n1'));
  assert.match(hx, /data-explain="enactsuccess:n1"/); assert.match(hx, /data-explain="enactstall:n1"/);
});

test('enactsuccess / enactstall explain: ledgers sum exactly to Success (pass + advance) and Stall of the running enactment', async () => {
  const { createHost } = await import('../worker/host.js');
  const { IN, OUT } = await import('../worker/protocol.js');
  const { sumLines } = await import('../worker/explain/index.js');
  const { odds, newCampaign } = await import('../core/politics/campaigns.js');
  const { L } = await import('../core/politics/consts.js');
  const GAME = new URL('../', import.meta.url), out = [];
  const h = createHost({ post: (m) => out.push(m) });
  await h.handle({ type: IN.INIT, seed: '1', sources: [new URL('maps/testmodel/', GAME).href, economyFixture('chain').href], checks: false });
  await h.handle({ type: IN.STEP, weeks: 4 });
  const w = h.sim.world, n = 1, cur = w.politics.law[n * w.politics.law.length / w.dims.nNations + L.TARIFF];
  const c = w.politics.campaign[n] ?? newCampaign(w, n, L.TARIFF, cur === 0 ? 1 : cur - 1);
  const o = odds(w, h.sim.tables, n, c.lg, c.target, c);
  out.length = 0;
  ['enactsuccess:1', 'enactstall:1'].forEach((id, i) => h.handle({ type: IN.DETAIL, what: 'explain', id, reqId: i }));
  h.flush();
  const got = out.filter((m) => m.type === OUT.DETAIL).sort((a, b) => a.reqId - b.reqId).map((m) => m.data);
  assert.equal(got.length, 2);
  const [s, st] = got;
  assert.ok(Math.abs(s.value - (o.pass + o.adv)) < 1e-12); assert.ok(Math.abs(sumLines(s.lines) - s.value) < 1e-9);
  assert.ok(Math.abs(st.value - o.stall) < 1e-12); assert.ok(Math.abs(sumLines(st.lines) - st.value) < 1e-9);
  assert.ok(s.lines.some((l) => l.key === 'base'));
});
