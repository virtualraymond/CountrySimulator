import { economyFixture } from './economy-fixture.js';
// P9 explain modules for P4-P7 (specs/P9-screens.md s.5.2 last row, s.14): every id the wave-1 screens ask for answers
// through the host, ledger entries sum exactly to their value, the value is the number the screen shows (snapshot
// field), links stay <= 3, and asking never changes the world (UI is read-only).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHost } from '../worker/host.js';
import { IN, OUT, DETAIL_QUEUE_MAX } from '../worker/protocol.js';
import { sumLines, explainKinds } from '../worker/explain/index.js';
import { hashWorld } from '../core/state.js';
import { NG } from '../core/politics/consts.js';

const GAME = new URL('../', import.meta.url);
const src = (map) => [new URL('maps/testmodel/', GAME).href, economyFixture(map).href];

async function hostAt(map, weeks) {
  const out = [];
  const h = createHost({ post: (m) => out.push(m) });
  await h.handle({ type: IN.INIT, seed: '1', sources: src(map), checks: false });
  await h.handle({ type: IN.STEP, weeks });
  return { h, out, snap: out.filter((m) => m.type === OUT.SNAPSHOT).at(-1) };
}

async function ask(h, out, ids) {
  const got = new Map();
  for (let k = 0; k < ids.length; k += DETAIL_QUEUE_MAX) {     // the host queue holds DETAIL_QUEUE_MAX requests
    out.length = 0;
    ids.slice(k, k + DETAIL_QUEUE_MAX).forEach((id, i) => h.handle({ type: IN.DETAIL, what: 'explain', id, reqId: k + i }));
    h.flush();
    for (const m of out) {
      if (m.type === OUT.DETAIL) got.set(ids[m.reqId], m.data);
      if (m.type === OUT.ERROR) got.set(ids[m.reqId], { error: m.message });
    }
  }
  return got;
}

const ledgerSum = (e) => sumLines(e.lines.slice(0, e.lines.length - (e.extraInfo ?? 0)));

test('P4-P7 explain: every screen id answers, ledgers sum exactly, values = the snapshot fields, read-only', async () => {
  const { h, out, snap } = await hostAt('chain', 14);
  const t = h.sim.tables, A = snap.arrays, nP = t.professions.rows.length;
  const S = t.states.rows.map((r) => r.id), N = t.nations.rows.map((r) => r.id), P = t.professions.rows.map((r) => r.id);
  const s = 3, n = 1, p = P.indexOf('hands');
  const ids = [
    `wage:${S[s]}:${P[p]}`, `wage:${S[s]}:${p}`, `realwage:${S[s]}:${P[p]}`, `needs:${S[s]}:${p}`, `jobless:${S[s]}`, `jobless:${N[n]}`,
    `literacy:${S[s]}`, `literacy:${S[s]}:${p}`, `fed:${S[s]}`, `disease:${S[s]}`, `rent:${S[s]}`, `deaths:${S[s]}`, `migration:${S[s]}`, `moves:${S[s]}`,
    `balance:${N[n]}`, `cashband:${N[n]}`, `taxrate:${N[n]}:head`, `spend:${N[n]}:relief`, `works:${N[n]}`,
    `voice:${n}:2`, `mood:${n}:2`, `wants:${N[n]}:leagues`, `campaign:${n}`, `unrest:${S[s]}`, `unrest:${N[n]}`, `lawstep:${n}:3`,
    `relations:${N[0]}:${N[1]}`, `pull:${N[0]}:${N[1]}`, `verdict:${N[n]}:total`, `verdict:${N[n]}:destiny`, `standing:${N[n]}`,
  ];
  const before = hashWorld(h.sim.world);
  const got = await ask(h, out, ids);
  assert.equal(hashWorld(h.sim.world), before, 'explain never writes the world');
  for (const id of ids) {
    const e = got.get(id);
    assert.ok(e && !e.error, `${id}: ${e?.error}`);
    assert.ok(!e.pending, `${id} is still a reserved stub`);
    assert.ok(e.links.length <= 3, `${id}: ${e.links.length} links`);
    if (e.sum) assert.ok(Math.abs(ledgerSum(e) - e.value) < 1e-9, `${id}: Σ ${ledgerSum(e)} ≠ ${e.value}`);
    for (const l of e.lines) assert.ok(l.word || l.value == null || Number.isFinite(l.value) || typeof l.value === 'string', `${id} line ${l.key}`);
  }
  const v = (id) => got.get(id).value;
  // values = the numbers the screens show (snapshot fields)
  assert.equal(v(`wage:${S[s]}:${P[p]}`), A.pWage[s * nP + p]);
  assert.ok(Math.abs(v(`realwage:${S[s]}:${P[p]}`) - A.pRealWage[s * nP + p]) < 1e-12);
  assert.equal(v(`jobless:${S[s]}`), A.jobless[s]);
  assert.ok(Math.abs(v(`literacy:${S[s]}`) - A.literacy[s]) < 1e-12);
  assert.equal(v(`fed:${S[s]}`), A.fed[s]);
  assert.equal(v(`deaths:${S[s]}`), A.deaths[s]);
  assert.ok(Math.abs(v(`migration:${S[s]}`) - (A.migIn[s] - A.migOut[s])) < 1e-9);
  assert.equal(v(`unrest:${S[s]}`), A.unrest[s]);
  assert.equal(v(`voice:${n}:2`), A.voice[n * NG + 2]);
  assert.equal(v(`relations:${N[0]}:${N[1]}`), A.relations[1]);
  assert.equal(v(`works:${N[n]}`), A.worksWeek[n]);
  let bal = 0;
  for (let k = 0; k < 6; k++) bal += A.taxWeek[n * 6 + k];
  const nL = A.spendWeek.length / A.treasury.length;
  for (let k = 0; k < nL; k++) bal -= A.spendWeek[n * nL + k];
  bal += A.mintWeek?.[n] ?? 0;   // minting is income on the balance
  assert.ok(Math.abs(v(`balance:${N[n]}`) - bal) < 1e-9);
  assert.equal(v(`cashband:${N[n]}`), A.treasury[n]);
  // mood: the nine approval parts + the clamp = approval
  const m = got.get(`mood:${n}:2`);
  assert.equal(m.lines.slice(0, 9).map((l) => l.key).join(','), 'law,custom,tax,budget,works,cond,phase,memory,orbit');
  assert.equal(m.value, h.sim.world.politics.approval[n * NG + 2]);
  // no id stays reserved: 'answer' and 'gap' are filled since Phase 10 (worker/explain/answers.js)
  const left = [];
  for (const k of explainKinds()) {
    const r = await ask(h, out, [`${k}:${N[0]}:x`]);
    if (r.get(`${k}:${N[0]}:x`)?.pending) left.push(k);
  }
  assert.deepEqual(left.sort(), []);
});

test('P4-P7 why trails: unrest and mood follow their largest part', async () => {
  const { h, out } = await hostAt('chain', 14);
  const t = h.sim.tables;
  out.length = 0;
  const refs = [`explain:unrest:${t.states.rows[3].id}`, `explain:mood:${t.nations.rows[1].id}:leagues`, `explain:jobless:${t.nations.rows[0].id}`];
  refs.forEach((ref, i) => h.handle({ type: IN.DETAIL, what: 'why', id: ref, reqId: i }));
  h.flush();
  const got = out.filter((m) => m.type === OUT.DETAIL).map((m) => m.data);
  assert.equal(got.length, refs.length, JSON.stringify(out.filter((m) => m.type === OUT.ERROR)));
  for (const tr of got) {
    assert.ok(tr.links.length >= 2 && tr.links.length <= 5, JSON.stringify(tr));
    assert.ok(['event', 'decision', 'law', 'start', 'depth'].includes(tr.stop));
  }
});
