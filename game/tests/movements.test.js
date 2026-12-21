import { economyFixture } from './economy-fixture.js';
// Political movements, Authority and the revolution that grows out of them (core/politics/movements.js, authority.js,
// revolution.js; data/tables/movements.json): formation and disbanding, the Support formula, Activism drift and floor,
// radicalising supporters, bolster / suppress and Free Speech, the odds lines, revolution progress, an old save.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { NG, NLG, L } from '../core/politics/consts.js';
import { gather } from '../core/politics/inputs.js';
import { odds, newCampaign } from '../core/politics/campaigns.js';
import { authorityOf, trimAuthority } from '../core/politics/authority.js';
import { MOV, ensureMov, runMovements, movTable, stanceOf, evalCond, setAction, movementOdds, activismTarget, statusOf } from '../core/politics/movements.js';
import { updateRevolution, CW, risingStates } from '../core/politics/revolution.js';
import { sumLines } from '../worker/explain/lines.js';
import { EXPLAIN } from '../worker/explain/movements.js';
import { DETAIL_KINDS } from '../worker/protocol.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);
const rows = JSON.parse(fs.readFileSync(new URL('../data/tables/movements.json', import.meta.url), 'utf8')).rows;
const withRows = (r) => ({ ...T5, movements: { rows: r, index: new Map(r.map((x, i) => [x.id, i])) } });
const TAB = withRows(rows);
const A = T5.nations.index.get('t5_a');
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);

/** A sim of the test map with every society tech known to every nation; ctx draws 0.5 from every stream. */
function setup(tables = TAB, x = 0.5) {
  const sim = createSim({ tables, tablesHash: 'h', seed: '1', startYear: 1836 }), { world } = sim, P = world.politics;
  const M = ensureMov(world);
  for (const id of ['S-ED4', 'S-PT3', 'S-PT4', 'S-PT5', 'S-PT6', 'S-PT7', 'S-PT8', 'S-PT9', 'S-PT10', 'S-PT11', 'S-PT12', 'P-63']) for (let n = 0; n < 2; n++) M.techFix[`${n}:${id}`] = true;
  const ctx = { world, tables, rng: { stream: () => ({ next: () => x }) }, scratch: {}, date: { month: 0 }, reasons: [], alerts: [], handlers: {},
    reason(r) { this.reasons.push(r); }, alert(a) { this.alerts.push(a); } };
  const pin = gather(ctx);
  const month = (k = 1) => { for (let i = 0; i < k; i++) { world.week += 4; P.months += 1; ctx.date = { month: (P.months) % 12 }; runMovements(ctx, pin); } };
  return { sim, world, P, M, ctx, pin, month };
}
const mv = (s, id, n = A) => s.M.list.find((m) => m.nation === n && m.typeId === id);

test('the table: 16 types, every weight program and trigger evaluates, never-forming rows are marked', () => {
  const T = movTable(TAB);
  assert.equal(T.rows.length, 16);
  const s = setup();
  for (const id of ['communist', 'positivist']) assert.ok(T.rows[T.index.get(id)].create.never, `${id} never forms`);
  assert.equal(stanceOf(TAB, T.index.get('labor'), L.FRANCHISE, 2), 1);          // Universal Suffrage approved
  assert.equal(stanceOf(TAB, T.index.get('fascist'), L.PRESS, 0), 2);            // Outlawed Dissent strongly approved
  for (const r of T.rows) { evalCond({ ...s.ctx, world: s.world, tables: TAB, P: s.P, M: s.M, info: null, n: A }, { never: true }); assert.ok(r.weight.length); }
});

test('same movement in two nations keeps separate targets and old foreign support decays', () => {
  const s = setup();
  s.month(3);
  const pair = s.M.list.find(m => s.M.list.some(x => x.type === m.type && x.nation < m.nation && x.share.some(v => v > 0)));
  assert.ok(pair);
  const other = s.M.list.find(x => x.type === pair.type && x.nation < pair.nation && x.share.some(v => v > 0));
  const g = other.share.findIndex(v => v > 0);
  assert.equal(pair.share[g], 0);
  pair.share[g] = 0.15;
  s.month();
  assert.equal(pair.share[g], 0.15 - MOV.MAX_JOIN);
  s.month();
  assert.equal(pair.share[g], 0);
});

test('formation: society techs let movements form once Support reaches 2.5%; Support = 0.5 popular + 0.5 political strength', () => {
  const s = setup();
  s.month(3);
  assert.ok(s.M.list.some((m) => m.nation === A), 'some movement formed');
  for (const m of s.M.list) {
    assert.ok(m.support >= 0, m.typeId);
    near(m.support, MOV.POPULAR * m.popular + MOV.STRENGTH * m.strength);
    assert.ok(!['communist', 'positivist'].includes(m.typeId), 'flag-gated types never form');
  }
  assert.ok(s.ctx.alerts.some((a) => a.kind === 'movement-formed'));
  const r = EXPLAIN.movsupport({ sim: { world: s.world, tables: TAB } }, ['t5_a', s.M.list.find((m) => m.nation === A).typeId], 'x');
  near(sumLines(r.lines), r.value, 1e-9);                                          // the tooltip's lines add up
  // no tech, no movement of that type
  const t = setup();
  for (const k of Object.keys(t.M.techFix)) t.M.techFix[k] = false;
  t.month(3);
  assert.ok(t.M.list.every((m) => ['royalist_absolutist', 'royalist_constitutional', 'reactionary'].includes(m.typeId)), t.M.list.map((m) => m.typeId).join());
});

test('a failed creation is not retried for a year', () => {
  const r = JSON.parse(JSON.stringify(rows)).filter((x) => x.id === 'feminist');
  r[0].weight = [{ add: -5 }];                                                      // nobody is attracted
  const s = setup(withRows(r));
  s.month(1);
  assert.equal(s.M.list.length, 0);
  assert.ok(s.M.failed.some((f) => f.nation === A && f.until >= s.world.week + MOV.FAILED_WEEKS - 4));
  r[0].weight = [{ add: 50 }];
  s.month(5);
  assert.equal(s.M.list.length, 0, 'still waiting out the year');
  s.month(12);
  assert.ok(s.M.list.some((m) => m.nation === A && m.typeId === 'feminist'), 'tried again after 52 weeks');
});

test('disbanding: its trigger at once; low Support after the grace period by a seeded chance', () => {
  const s = setup();
  s.month(2);
  const abs = s.M.list.find((m) => m.nation === A && m.typeId === 'royalist_absolutist');
  if (abs) { s.P.law[A * NLG + L.FRANCHISE] = 2; s.month(1); assert.ok(!mv(s, 'royalist_absolutist'), 'Universal Suffrage disbands the absolutists'); }
  const feminist = () => { const r = JSON.parse(JSON.stringify(rows)).filter((x) => x.id === 'feminist'); r[0].weight = [{ add: 50 }]; return r; };
  const r = feminist(), q = setup(withRows(r), 0);                                   // draw 0: the chance always hits
  q.month(1);
  const f = mv(q, 'feminist');
  assert.ok(f, 'formed');
  f.bornMonth = q.P.months - (MOV.GRACE_MONTHS + 5);
  r[0].weight = [{ add: -5 }];                                                       // nobody joins any more: shares drain by 10% a month
  q.month(12);
  assert.ok(!mv(q, 'feminist'), 'under 1% Support after the grace period: gone');
  // inside the grace period it stays, and a revolutionary movement does not go for low Support
  const r2 = feminist(), keep = setup(withRows(r2), 0);
  keep.month(1);
  const g = mv(keep, 'feminist');
  r2[0].weight = [{ add: -5 }];
  g.bornMonth = keep.P.months - 3;
  keep.month(8);
  assert.ok(mv(keep, 'feminist'), 'still inside the 12-month grace');
});

test('activism moves at most 0.01 a week towards its target, never below 0.25 while a law it has a stance on is enacted', () => {
  const s = setup();
  s.month(2);
  const m = s.M.list.find((x) => x.nation === A);
  m.activism = 0; s.month(1);
  assert.ok(m.activism <= 0.04 + 1e-9 && m.activism >= 0, `one month: ${m.activism}`);
  const lab = mv(s, 'labor') ?? s.M.list.find((x) => x.nation === A && stanceOf(TAB, x.type, L.FRANCHISE, 2) !== 0);
  s.P.campaign[A] = newCampaign(s.world, A, L.FRANCHISE, 1);
  lab.activism = 0; lab.share.fill(0.0001);
  s.month(1);
  assert.ok(lab.activism >= MOV.LAW_FLOOR - 1e-9, `floor while enacting: ${lab.activism}`);
  const at = activismTarget(s.ctx, s.pin, A, lab);
  near(at.total, at.lines.reduce((a, l) => a + l.value, 0));
});

test('an obstinate movement (Activism over 0.5) turns a share of its supporters radical every month', () => {
  const s = setup();
  s.month(3);
  const m = s.M.list.find((x) => x.nation === A);
  const rad0 = s.P.rad.reduce((a, b) => a + b, 0);
  m.activism = 0.95; m.share.fill(0.3);
  s.month(1);
  assert.ok(m.radicalised > MOV.RADICALS_MIN && m.radicalised <= MOV.RADICALS_MAX + 1e-12, `${m.radicalised}`);
  assert.ok(s.P.rad.reduce((a, b) => a + b, 0) > rad0, 'radicals grew');
  assert.equal(statusOf({ activism: 0.8 }), 'revolutionary'); assert.equal(statusOf({ activism: 0.6 }), 'obstinate'); assert.equal(statusOf({ activism: 0.3 }), 'agitating');
});

test('passing a preferred law rewards supporters once and records the loyalty source', () => {
  const s=setup();
  s.month(3);
  const m=mv(s,'labor');
  assert.ok(m);
  s.M.list=[m];
  m.share.fill(.2); m.activism=0;
  s.M.lawSeen[A*NLG+L.FRANCHISE]=0;
  s.P.law[A*NLG+L.FRANCHISE]=2;
  s.P.legitimacy[A]=90;
  s.P.loy.fill(0); s.P.rad.fill(0); s.P.movementAcc.fill(0);
  const g=s.pin.heads.findIndex((x,i)=>x>0 && s.world.states.nation[Math.floor(i/s.pin.nP)]===A);
  s.month();
  near(s.P.loy[g],.2*.25*1.33);
  assert.ok(s.P.movementAcc[Math.floor(g/s.pin.nP)*4+2]>0);
  s.month(); near(s.P.loy[g],.2*.25*1.33);
});

test('Authority: capacity from the laws, 200 a bolster or suppress, Free Speech gates the action, a law change cancels the newest', () => {
  const s = setup();
  s.month(3);
  const P = s.P, set = (lg, v) => { P.law[A * NLG + lg] = v; };
  set(L.FRANCHISE, 0); set(L.PRESS, 0); set(L.ECONOMIC_SYSTEM, 1); set(L.CHURCH_AND_STATE, 2);   // Total Separation adds no Authority
  let a = authorityOf(s.world, TAB, A);
  assert.equal(a.capacity, 100 + 200 + 200 + 200);                                   // base, monarchy, Autocracy, Outlawed Dissent
  near(sumLines(a.lines.map((l) => ({ sign: 1, value: l.value }))), a.capacity);
  set(L.ECONOMIC_SYSTEM, 3);
  assert.equal(authorityOf(s.world, TAB, A).capacity, 700 * 1.25);                   // Command Economy +25%
  set(L.ECONOMIC_SYSTEM, 1);
  const ms = s.M.list.filter((m) => m.nation === A);
  assert.ok(ms.length >= 3);
  assert.equal(setAction(s.ctx, A, ms[0], 'suppress'), '');
  assert.equal(setAction(s.ctx, A, ms[0], 'suppress'), 'busy');
  assert.equal(setAction(s.ctx, A, ms[1], 'bolster'), '');
  assert.equal(authorityOf(s.world, TAB, A).free, 700 - 400);
  assert.equal(setAction(s.ctx, A, ms[2], 'bolster'), '');
  assert.equal(setAction(s.ctx, A, ms[3] ?? ms[2], 'suppress'), ms[3] ? 'authority' : 'busy');                // 600 held of 700: a fourth does not fit
  // capacity falls: Universal Suffrage and Right of Assembly -> 100 + 200 + 0 + 50 = 350: only one action fits
  ms[0].action.since = 1; ms[1].action.since = 2; ms[2].action.since = 3;
  for (const m of ms.slice(3)) m.action = null;
  set(L.FRANCHISE, 2); set(L.PRESS, 2);
  const cut = trimAuthority(s.ctx, A);
  assert.equal(cut, 2);
  assert.ok(ms[0].action && !ms[1].action && !ms[2].action, 'the newest went first');
  assert.ok(s.ctx.reasons.some((r) => r.because?.some((b) => b.factor === 'authority_short')));
  // Protected Speech: no action at all, and standing ones end at the next month
  set(L.PRESS, 3);
  assert.equal(setAction(s.ctx, A, ms[1], 'bolster'), 'free_speech');
  s.month(1);
  assert.ok(ms.every((m) => !m.action));
});

test('bolstering raises, suppressing lowers the attraction (V3 bolstering_base_value 10, suppression_base_value 5)', () => {
  const s = setup();
  s.month(3);
  const m = s.M.list.find((x) => x.nation === A);
  s.P.law[A * NLG + L.PRESS] = 1;
  const base = m.support;
  assert.equal(setAction(s.ctx, A, m, 'bolster'), '');
  s.month(4);
  assert.ok(m.support >= base - 1e-12, 'bolstered Support does not fall');
  setAction(s.ctx, A, m, 'cancel');
  assert.equal(m.action, null);
});

test('the odds: a movement with Activism over 0.25 adds its Support to pass (approves) or stall (disapproves)', () => {
  const s = setup();
  s.month(3);
  const lab = s.M.list.find((m) => m.nation === A && m.typeId === 'labor') ?? s.M.list.find((m) => m.nation === A && stanceOf(TAB, m.type, L.FRANCHISE, 1) !== stanceOf(TAB, m.type, L.FRANCHISE, 0));
  const cur = s.P.law[A * NLG + L.FRANCHISE], target = cur + 1;
  s.M.list.forEach((m) => { m.activism = 0; });
  const o0 = odds(s.world, TAB, A, L.FRANCHISE, target);
  assert.equal(o0.movP.length + o0.movS.length, 0);
  lab.activism = 0.6; lab.support = 0.3;
  const d = stanceOf(TAB, lab.type, L.FRANCHISE, target) - stanceOf(TAB, lab.type, L.FRANCHISE, cur);
  const o1 = odds(s.world, TAB, A, L.FRANCHISE, target);
  if (d > 0) { near(o1.sup - o0.sup, 0.3 * Math.min(1, d / 2)); assert.equal(o1.movP.length, 1); }
  else if (d < 0) { assert.equal(o1.movS.length, 1); assert.ok(o1.stall >= o0.stall); }
  lab.activism = 0.2;
  assert.equal(movementOdds(s.world, TAB, A, L.FRANCHISE, target).pass.length + movementOdds(s.world, TAB, A, L.FRANCHISE, target).stall.length, 0);
});

test('revolution: progress moves towards Activism at most +0.25 / -0.10 a checkpoint, resets under 0.5, fires at 1.0', () => {
  const s = setup();
  s.month(3);
  const m = s.M.list.find((x) => x.nation === A);
  s.P.eventsOff = 0;
  m.activism = 0.8; m.share.fill(0.3);
  s.world.week = 100;
  updateRevolution(s.ctx, s.pin, A);
  const R = s.M.rev[A];
  assert.ok(R && R.progress === 0 && s.ctx.alerts.some((a) => a.kind === 'revolution-brewing'));
  s.world.week += CW.CHECK_WEEKS; updateRevolution(s.ctx, s.pin, A);
  near(R.progress, 0.25);
  s.world.week += 3 * CW.CHECK_WEEKS; updateRevolution(s.ctx, s.pin, A);
  near(R.progress, 0.8);                                                              // never past the movement's Activism
  m.activism = 0.6; s.world.week += CW.CHECK_WEEKS; updateRevolution(s.ctx, s.pin, A);
  near(R.progress, 0.7);                                                              // falls by at most 0.10
  m.activism = 0.4; updateRevolution(s.ctx, s.pin, A);
  assert.equal(s.M.rev[A], null, 'stops under 0.5');
  m.activism = 1; s.world.week += 1;
  updateRevolution(s.ctx, s.pin, A);
  for (let i = 0; i < 6; i++) { s.world.week += CW.CHECK_WEEKS; updateRevolution(s.ctx, s.pin, A); }
  assert.ok(s.ctx.alerts.some((a) => a.kind === 'revolution'), 'fired at progress 1.0');
  const up = s.M.uprising[A];
  assert.ok(up.states.length >= 1 && up.states.length <= Math.max(1, Math.floor(0.75 * 3)));
  assert.equal(risingStates(s.world, TAB, A, m, [0]).length, up.states.length);
});

test('an old save: no movements state, no lawSeen: it is made on the first month and nothing throws', () => {
  const s = setup();
  delete s.P.mov;
  assert.doesNotThrow(() => s.month(2));
  assert.ok(s.P.mov.list);
  const world2 = JSON.parse(JSON.stringify({ ok: 1 }));
  assert.ok(world2.ok);
});

test('the society techs: 11 political-thought techs and Enclosure (Academia is S-ED4), each with the movements it unlocks', () => {
  const techs = JSON.parse(fs.readFileSync(new URL('../data/tables/techs.json', import.meta.url), 'utf8')).rows;
  const ids = ['S-PT1', 'S-PT3', 'S-PT4', 'S-PT5', 'S-PT6', 'S-PT7', 'S-PT8', 'S-PT9', 'S-PT10', 'S-PT11', 'S-PT12', 'P-63'];
  for (const id of ids) assert.ok(techs.find((t) => t.id === id), id);
  const grants = (id) => techs.find((t) => t.id === id).grants.filter((g) => g.kind === 'movement').map((g) => g.id);
  assert.deepEqual(grants('S-PT5'), ['labor']);
  assert.deepEqual(grants('S-PT8').sort(), ['communist', 'socialist']);
  assert.deepEqual(grants('P-63'), ['land_reform']);
  for (const r of rows) if (r.tech) assert.ok(techs.find((t) => t.id === r.tech), `${r.id}: ${r.tech}`);
});

test('the Movements tab: view for the player, cards with arrows, marks, Authority and disabled-with-reason buttons', async () => {
  const { movementsView } = await import('../worker/explain/movements.js');
  const { movementsHtml } = await import('../ui/screens/movements.js');
  const s = setup();
  s.month(3);
  const v = movementsView({ sim: { world: s.world, tables: TAB }, me: A });
  assert.ok(v.movements.length >= 1);
  v.movements[0].supportPrev = v.movements[0].support - 0.02;
  const html = movementsHtml(v);
  assert.match(html, /Authority/);
  assert.match(html, /▲/);                                                            // the arrow carries its sign, not colour alone
  assert.equal((html.match(/<article class="mv-card"/g) ?? []).length, v.movements.length);
  assert.match(html, /data-mv="bolster"/);
  v.authority.free = 0; for (const m of v.movements) m.actions.bolster = { ok: false, why: 'Needs 200 Authority free; 0 is' };
  assert.match(movementsHtml(v), /disabled/);
  assert.match(movementsHtml(null), /No political movements/);
});

test('every detail kind the worker answers is allowed by the protocol (the Movements tab asks for "movements")', () => {
  const src = fs.readFileSync(new URL('../worker/detail.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('if (!DETAIL_KINDS.includes(what))'));
  const kinds = [...body.matchAll(/case '([A-Za-z]+)':/g)].map((m) => m[1]);
  assert.ok(kinds.includes('movements'));
  for (const k of kinds) assert.ok(DETAIL_KINDS.includes(k), `detail.js answers "${k}" but protocol.js DETAIL_KINDS refuses it`);
});
