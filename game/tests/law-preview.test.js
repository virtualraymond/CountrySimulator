// Law cost/benefit preview (17 Dec 2026, V3 law tooltip): worker detail lawpreview gives every reachable step its treasury
// lines with a delta a week, their net, the enactment (weeks, cost a week) and each Interest's approval change; the laws
// screen's previewHtml draws them in one block.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHost } from '../worker/host.js';
import { IN, OUT } from '../worker/protocol.js';
import { previewHtml } from '../ui/screens/laws.js';

const GAME = new URL('../', import.meta.url);
const SRC = [new URL('data/tables/', GAME).href, new URL('data/aurelith/', GAME).href];

let hostP = null;
async function aurelith() {
  hostP ??= (async () => {
    const out = [];
    const h = createHost({ post: (m) => out.push(m) });
    await h.handle({ type: IN.INIT, seed: '1', sources: SRC, checks: false });
    await h.handle({ type: IN.STEP, weeks: 2 });
    let reqId = 1;
    const detail = async (what, args) => {
      const id = reqId++;
      await h.handle({ type: IN.DETAIL, what, id: null, args, reqId: id });
      let m = null;
      for (let k = 0; k < 50 && !m; k++) { m = out.find((x) => x.type === OUT.DETAIL && x.reqId === id); if (!m) await new Promise((r) => setTimeout(r, 10)); }
      if (m?.error) throw new Error(m.error);
      return m?.data;
    };
    return { h, out, detail };
  })();
  return hostP;
}

const LAW_STEPS = { tariff: 3, poor_relief: 4, land_reform: 4, education: 4, public_spending: 3, press: 4, immigration: 3,
  monetary_standard: 4, economic_system: 4, housing: 3 };

test('every step of the money law groups: finite deltas, net = their sum, enactment and approval for the player', async () => {
  const { detail } = await aurelith();
  for (const [group, nSteps] of Object.entries(LAW_STEPS)) {
    for (let step = 0; step < nSteps; step++) {
      const p = await detail('lawpreview', { group, step });
      assert.ok(p, `${group}:${step} answered`);
      if (step === p.now) { assert.equal(p.lines.length, 0, `${group}:${step} in force has no lines`); continue; }
      const ds = p.lines.filter((x) => typeof x.delta === 'number');
      for (const x of ds) assert.ok(Number.isFinite(x.delta), `${group}:${step} ${x.text}: finite delta`);
      if (ds.length) assert.ok(Math.abs(p.net - ds.reduce((a, x) => a + x.delta, 0)) < 1e-9, `${group}:${step} net`);
      assert.ok(p.enact && Number.isFinite(p.enact.W) && p.enact.W > 0, `${group}:${step} enactment weeks`);
      assert.ok(p.approval && typeof p.approval === 'object', `${group}:${step} approval`);
    }
  }
});

test('previewHtml: net, enactment and approval lines; empty for nothing', () => {
  const igs = [{ id: 'squires', name: 'Squires' }, { id: 'leagues', name: 'Leagues' }];
  const html = previewHtml({ lines: [{ icon: 'tax', tone: 'pos', text: 'Customs duty', value: 12, was: 0, unit: 'money_week', delta: 12 }],
    net: 12, enact: { W: 20, pass: 0.2, adv: 0.4, stall: 0.05, debate: 0.35, win: 0.95, cost: 5 }, approval: { squires: -1, leagues: 0 } }, igs);
  assert.match(html, /Treasury: <b>\+/);
  assert.match(html, /Enactment: about <b>20 weeks<\/b>, <b>95%<\/b> to pass/);
  assert.match(html, /20% pass, 40% advance, 5.0% setback/);
  assert.match(html, /Squires: -1\.0 approval/);
  assert.doesNotMatch(html, /Leagues:/);
  assert.equal(previewHtml(null, igs), '');
  assert.equal(previewHtml({ lines: [], enact: null, approval: {} }, igs), '');
});

test('old saves: Public housing (removed 19 Dec 2026) goes to Rent controls; law rows and calc follow', async () => {
  const { remapLaws19Dec } = await import('../saves/migrations.js');
  const nN = 2, P = { lawLayout: 2, law: new Uint8Array(nN * 16), calc: new Int8Array(nN * 2 * 56).fill(1), demand: Int16Array.from([55, 3]),
    stanceMods: [{ step: 55 }], campaign: [{ lg: 15, target: 3 }, null], promises: [] };
  P.law[15] = 3; P.law[16 + 15] = 1;
  const world = { dims: { nNations: nN }, politics: P, nations: { housing: Int8Array.from([3, 1]) } };
  assert.deepEqual(remapLaws19Dec(world), ['politics.law']);
  assert.equal(P.law[15], 2); assert.equal(P.law[19 + 15], 1); assert.deepEqual([...world.nations.housing], [2, 1]);   // restrided to 19 groups (Health System, Bureaucracy, Church and State)
  assert.equal(P.law.length, nN * 19); assert.equal(P.law[16], 0); assert.equal(P.law[19 + 16], 0); assert.equal(P.law[17], 2); assert.equal(P.law[18], 1);
  assert.equal(P.campaign[0].target, 2); assert.equal(P.stanceMods[0].step, 54); assert.deepEqual([...P.demand], [54, 3]);
  assert.equal(P.calc.length, nN * 2 * 55); assert.equal(P.lawLayout, 5);   // appended rows are padded later (padLawRows)
  assert.deepEqual(remapLaws19Dec(world), []);
});
