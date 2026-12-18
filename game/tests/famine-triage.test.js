// Famine triage (17 Dec 2026): each cause is detected from the world's own fields, the best order and its size, the ranking.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHost } from '../worker/host.js';
import { IN } from '../worker/protocol.js';
import { famineTriage } from '../worker/famine.js';
import { answerDetail } from '../worker/detail.js';
import { labourParams, stapleGood } from '../core/labour/params.js';

const GAME = new URL('../', import.meta.url);
async function world() {
  const h = createHost({ post() {} });
  await h.handle({ type: IN.INIT, seed: '1', sources: [new URL('maps/testmodel/', GAME).href, new URL('maps/mid12/', GAME).href], checks: false });
  const sim = h.sim, w = sim.world, t = sim.tables, LP = labourParams(t), g = stapleGood(t, LP), nG = w.dims.nGoods, nP = LP.nP;
  const mine = []; for (let s = 0; s < w.dims.nStates; s++) if (w.states.nation[s] === 0 && w.households.pop[s] > 0) mine.push(s);
  /** starve(s, fill, prof?) -> every group of s at this fill (a wage group set apart by prof) */
  const starve = (s, fill, only = null) => { for (let p = 0; p < nP; p++) { const k = s * nP + p; if (w.households.heads[k] > 0 && (only == null || only(p))) w.households.foodFill[k] = fill; } };
  const reset = () => { for (const s of mine) { starve(s, 1); w.markets.hhFill[s * nG + g] = 1; if (w.pop?.famine) for (let p = 0; p < nP; p++) w.pop.famine[s * nP + p] = 0; } w.trade.routes.length = 0; w.trade.overrides.length = 0; };
  return { sim, w, t, LP, g, nG, nP, mine, starve, reset, env: { sim, me: 0 } };
}

test('no one starving: empty list; a starving state is sized, ranked and named', async () => {
  const X = await world();
  X.reset();
  assert.deepEqual(famineTriage(X.env), []);
  assert.ok(X.mine.length >= 2, 'two populated states of nation 0');
  const [a, b] = X.mine;
  X.starve(a, 0.5); X.starve(b, 0.2);
  X.w.markets.hhFill[a * X.nG + X.g] = 0.5; X.w.markets.hhFill[b * X.nG + X.g] = 0.2;
  const r = famineTriage(X.env);
  assert.equal(r.length, 2);
  assert.ok(r[0].hungry >= r[1].hungry, 'sorted by hungry people');
  for (const x of r) {
    assert.equal(x.cause, 'supply'); assert.match(x.text, /of the .+ wanted is on sale/);
    assert.ok(x.hungry > 0 && x.short > 0 && x.fed < 0.8);
    assert.ok(x.best.label && x.best.kind);
  }
  const heads = (s) => { let h = 0; for (let p = 0; p < X.nP; p++) h += X.w.households.heads[s * X.nP + p]; return h; };
  const expect = (s, fill) => heads(s) * (1 - fill);
  const ra = r.find((x) => x.state === X.t.states.rows[a].id);
  assert.ok(Math.abs(ra.hungry - expect(a, 0.5)) < 1e-6, 'hungry = Σ heads × (1 − foodFill)');
  // the same through the detail request, as plain JSON
  const d = answerDetail(X.env, { what: 'famine' });
  assert.equal(d.length, 2);
});

test('supply: ban export when the staple leaves; else guarantee with a sized build', async () => {
  const X = await world();
  X.reset();
  const s = X.mine[0];
  X.starve(s, 0.6); X.w.markets.hhFill[s * X.nG + X.g] = 0.6;
  let r = famineTriage(X.env)[0];
  assert.equal(r.cause, 'supply');
  assert.equal(r.best.kind, 'guarantee', 'nothing leaves: guarantee supply');
  const bld = r.also.find((x) => x.kind === 'build');
  assert.ok(bld && bld.size >= 1 && bld.type && bld.label.startsWith(`Build ${bld.size} `), "a sized Build is the second option");
  // a route out of the nation
  const foreign = X.w.states.nation.findIndex((n) => n !== 0);
  X.w.trade.routes.push({ src: s, dst: foreign, good: X.g, flow: 90, blocked: 0, key: 'x' });
  r = famineTriage(X.env)[0];
  assert.equal(r.best.kind, 'export_ban'); assert.equal(r.best.size, 90); assert.match(r.best.label, /\(90 a week leaves\)/);
  // a blocked or a domestic route does not count
  X.w.trade.routes[0].blocked = 1;
  assert.notEqual(famineTriage(X.env)[0].best.kind, 'export_ban');
  // a guarantee already in force is not offered again
  X.w.trade.overrides.push({ kind: 'guarantee', nation: X.t.nations.rows[0].id, state: X.t.states.rows[s].id, good: X.t.goods.rows[X.g].id, weeks: 26 });
  r = famineTriage(X.env)[0];
  assert.ok(![r.best, ...r.also].some((x) => x.kind === 'guarantee'));
});

test('afford: on sale but the wage earners are hungry -> ban export / works / laws', async () => {
  const X = await world();
  X.reset();
  const s = X.mine[0], wage = (p) => !!X.w.labour.wp[p];
  X.starve(s, 0.5, wage); X.w.markets.hhFill[s * X.nG + X.g] = 1;
  let r = famineTriage(X.env)[0];
  if (!r) return;   // this map has no wage group there
  assert.equal(r.cause, 'afford'); assert.match(r.text, /can't afford it \(price [\d.]+× base, real wage \d+%\)/);
  assert.equal(r.best.kind, 'laws');
  X.w.households.jobless[s] = X.w.households.labour[s] * 0.2;
  assert.equal(famineTriage(X.env)[0].best.kind, 'works');
  X.w.trade.routes.push({ src: s, dst: X.w.states.nation.findIndex((n) => n !== 0), good: X.g, flow: 40, blocked: 0, key: 'y' });
  assert.equal(famineTriage(X.env)[0].best.kind, 'export_ban');
});

test('plots: the hungry are on their own plots -> guarantee first', async () => {
  const X = await world();
  X.reset();
  const s = X.mine[0], plot = (p) => !X.w.labour.wp[p];
  X.starve(s, 0.4, plot); X.w.markets.hhFill[s * X.nG + X.g] = 1;
  const r = famineTriage(X.env)[0];
  if (!r) return;
  assert.equal(r.cause, 'plots'); assert.equal(r.text, 'own plots fell short'); assert.equal(r.best.kind, 'guarantee');
});

test('the famine card: top state line, cause, best button first, one line per other state', async () => {
  const { barHtml, groupAlerts, alertInfo, names } = await import('../ui/screens/alerts.js');
  const T = { goods: { rows: [{ id: 'grain', name: 'Grain', need: 'staple' }] }, states: { rows: [{ id: 'ulsund', name: 'Ulsund' }, { id: 'halsund', name: 'Halsund' }] }, buildings: { rows: [{ id: 'farm', name: 'Grain farm' }] }, methods: { rows: [] } };
  const triage = [
    { state: 'ulsund', name: 'Ulsund', hungry: 41, short: 180, fed: 0.5, share: 0.3, good: 'grain', goodName: 'Grain', cause: 'supply', text: 'only 40% of the Grain wanted is on sale',
      best: { kind: 'export_ban', state: 'ulsund', good: 'grain', size: 90, label: 'Ban Grain export from Ulsund (90 a week leaves)' }, also: [{ kind: 'build', state: 'halsund', good: 'grain', type: 'farm', size: 3, label: 'Build 3 Grain farm in Halsund' }] },
    { state: 'halsund', name: 'Halsund', hungry: 12, short: 40, fed: 0.7, share: 0.1, good: 'grain', goodName: 'Grain', cause: 'plots', text: 'own plots fell short', best: { kind: 'guarantee', state: 'halsund', good: 'grain', label: 'Guarantee Grain supply in Halsund' }, also: [] }];
  const a = { kind: 'famine', state: 'ulsund', fed: 0.5, week: 1, index: 1 }; a.info = alertInfo(a, names(T));
  const html = barHtml(groupAlerts([a], { week: 1 }), { tables: T, triage });
  assert.match(html, /Famine in Ulsund: 41k hungry, 180 Grain a week short\.<\/b> Cause: only 40% of the Grain wanted is on sale\./);
  assert.ok(html.indexOf('Ban Grain export from Ulsund (90 a week leaves)') < html.indexOf('Build 3 Grain farm in Halsund'), 'best button first');
  assert.match(html, /data-build-direct='\{&quot;type&quot;:&quot;farm&quot;,&quot;state&quot;:&quot;halsund&quot;,&quot;size&quot;:3\}'/);
  assert.match(html, /Halsund: 12k hungry, 40 Grain a week short\. Cause: own plots fell short\./);
});
