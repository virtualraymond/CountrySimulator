// Nationalisation as Victoria 3 (core/fiscal/nationalize.js; design/ownership-investment.md "Owners"): price by law, who may,
// where the money goes, loans taken over, radicals, relations abroad, the player's command and the AI's Command Economy plan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, COMMAND_HANDLERS } from '../core/tick.js';
import { HOLDER, moneyTotal } from '../core/money.js';
import { quote, nationalize, basePrice, offer, aiPlan, radShare, NATIONALIZE } from '../core/fiscal/nationalize.js';
import { privatizationPrice } from '../core/fiscal/statebuild.js';
import { normShares, findShare } from '../core/finance/shares.js';

const GT = (p) => new URL(`../${p}`, import.meta.url);
const AUR = await loadTables([GT('data/tables/'), GT('data/aurelith/')]);
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const ctxOf = (sim) => ({ world: sim.world, tables: sim.tables, rng: sim.rng, scratch: {}, date: { month: 0 }, handlers: COMMAND_HANDLERS,
  reasons: [], alerts: [], issued: [], reason(r) { this.reasons.push(r); }, alert(a) { this.alerts.push(a); }, issue(c) { this.issued.push(c); } });
const fresh = () => createSim({ tables: AUR.tables, tablesHash: AUR.hash, seed: '1', startYear: 1836 });

/** a private building of nation n with at least `lv` levels, all owned by n's owners (one share). */
function privateBuilding(sim, n, lv = 2) {
  const w = sim.world, t = sim.tables;
  for (const bd of w.buildings) {
    if (bd.plot || bd.closed || w.states.nation[bd.state] !== n || bd.type === 'trade_centre') continue;
    if (t.buildings.rows[t.buildings.index.get(bd.type)]?.public) continue;
    const S = normShares(w, bd);
    if (S.length === 1 && S[0].type === HOLDER.OWNERS && S[0].lv >= lv && !S[0].loanIds.length && privatizationPrice(w, t, bd) > 0) return bd;
  }
  throw new Error('no private building');
}
const radOf = (w, n, t) => {
  const nS = w.dims.nStates, nP = w.politics.rad.length / nS, pr = t.professions.index.get('proprietors'), ge = t.professions.index.get('gentry');
  let r = 0; for (let s = 0; s < nS; s++) if (w.states.nation[s] === n) r += w.politics.rad[s * nP + pr] + w.politics.rad[s * nP + ge];
  return r;
};

test('price per level is V3\'s 500 a construction point (twice privatisation), times the Economic System; Market Economy forbids it; unpaid only under Command Economy', () => {
  const sim = fresh(), w = sim.world, t = sim.tables, n = 0, bd = privateBuilding(sim, n);
  const base = basePrice(w, t, bd);
  near(base, 2 * privatizationPrice(w, t, bd));
  w.nations.econ[n] = 1; assert.equal(quote(w, t, n, bd, 1).code, 'law');
  w.nations.econ[n] = 2; near(quote(w, t, n, bd, 1).total, base); assert.equal(quote(w, t, n, bd, 1, false).code, 'unpaid_law');
  w.nations.econ[n] = 0; near(quote(w, t, n, bd, 1).total, 2 * base);
  w.nations.econ[n] = 3; near(quote(w, t, n, bd, 1).total, 0.5 * base); assert.equal(quote(w, t, n, bd, 1, false).total, 0);
  // the hover lines add up to the total: base x (1 + law)
  const q = quote(w, t, n, bd, 2);
  assert.ok(q.lines.some((l) => l.label.startsWith('Price per level') && Math.abs(l.value - base) < 1e-9));
  assert.ok(q.lines.some((l) => l.label === 'Economic System: Command Economy' && l.value === -0.5));
  near(q.lines.find((l) => l.label.startsWith('Total for 2 levels')).value, 2 * 0.5 * base);
  assert.equal(offer(w, t, bd, n).levels, normShares(w, bd)[0].lv);
});

test('paid nationalisation: the treasury pays, the levels become the state\'s, money is conserved, the pool gets the law\'s return, owners turn radical', () => {
  const sim = fresh(), w = sim.world, t = sim.tables, n = 0, ctx = ctxOf(sim), bd = privateBuilding(sim, n);
  w.nations.econ[n] = 2;                                   // Mixed Economy: half returns to the pool
  const lv0 = normShares(w, bd)[0].lv, q = quote(w, t, n, bd, 1);
  w.nations.treasury[n] = q.total * 10;
  const m0 = moneyTotal(w), tr0 = w.nations.treasury[n], pool0 = w.nations.ownersCash[n], r0 = radOf(w, n, t);
  assert.equal(nationalize(ctx, n, bd.id, 1, true), null);
  near(moneyTotal(w), m0);
  near(tr0 - w.nations.treasury[n], q.total);
  near(w.nations.ownersCash[n] - pool0, q.total * NATIONALIZE.RETURN[2]);
  assert.equal(findShare(bd, HOLDER.TREASURY, n).lv, 1);
  assert.equal(findShare(bd, HOLDER.OWNERS, n).lv, lv0 - 1);
  assert.ok(radOf(w, n, t) > r0);
  assert.equal(nationalize(ctx, n, bd.id, 99, false), 'unpaid_law');
  w.nations.treasury[n] = 0;
  assert.equal(nationalize(ctx, n, bd.id, 1, true), 'no_funds');
});

test('Command Economy takes levels without paying, with three times the radicals less 75%; a share\'s loans pass to the state with its last level and cut the payment', () => {
  const sim = fresh(), w = sim.world, t = sim.tables, n = 0, ctx = ctxOf(sim), bd = privateBuilding(sim, n);
  w.nations.econ[n] = 3;
  const q = quote(w, t, n, bd, 2, false), o = q.owners.get(n);
  near(o.rad, NATIONALIZE.RAD_PER_LEVEL * 2 * 3 * 0.25);
  const tr0 = w.nations.treasury[n];
  assert.equal(nationalize(ctx, n, bd.id, 2, false), null);
  assert.equal(w.nations.treasury[n], tr0);
  // a loan of 30 on another building's owners' share: nationalising all of it moves the loan, the owners get the price less 30
  const b2 = privateBuilding(sim, n), S = normShares(w, b2), lv = S[0].lv;
  const loan = { id: w.credit.nextId++, bank: n, kind: 'term', bType: HOLDER.BUILDING, bId: w.buildings.indexOf(b2), cur: n, principal: 30, arrears: 0, rate: 0.05, weekly: 1, start: w.week, missedMonths: 0, foreign: false };
  w.credit.loans.push(loan); S[0].loanIds.push(loan.id); b2.loanIds = [loan.id];
  const q2 = quote(w, t, n, b2, lv, true);
  near(q2.total, Math.max(0, basePrice(w, t, b2) * 0.5 * lv - 30));
  w.nations.treasury[n] = q2.total + 1;
  assert.equal(nationalize(ctx, n, b2.id, lv, true), null);
  assert.ok(findShare(b2, HOLDER.TREASURY, n).loanIds.includes(loan.id));
  assert.ok(!findShare(b2, HOLDER.OWNERS, n));
});

test('levels owned abroad: relations fall a point a level (x3 unpaid); the player\'s command; the AI under Command Economy only, 5 levels a building, none from 30% radicals', () => {
  const sim = fresh(), w = sim.world, t = sim.tables, ctx = ctxOf(sim), n = 0, m = 1, nN = w.dims.nNations, bd = privateBuilding(sim, n, 3);
  normShares(w, bd)[0].id = m; bd.ownerNation = m;
  w.nations.econ[n] = 2; w.nations.treasury[n] = 1e9;
  const rel0 = w.diplo.rel[n * nN + m];
  COMMAND_HANDLERS.nationalize(ctx, { kind: 'nationalize', nation: t.nations.rows[n].id, args: { building: bd.id, levels: 2 } });
  near(w.diplo.rel[n * nN + m], Math.max(-100, rel0 - 2));
  assert.equal(findShare(bd, HOLDER.TREASURY, n).lv, 2);
  assert.ok(ctx.reasons.some((r) => r.act === 'nationalized'));
  // AI plan
  w.nations.econ[n] = 2; assert.deepEqual(aiPlan(w, t, n), []);
  w.nations.econ[n] = 3;
  w.politics.rad.fill(0);
  const plan = aiPlan(w, t, n);
  assert.ok(plan.length > 0 && plan.every((p) => p.levels <= 5 && p.paid === false));
  w.politics.rad.fill(0.15); assert.ok(radShare(w, n) >= 0.1 && aiPlan(w, t, n).every((p) => p.paid === true));
  w.politics.rad.fill(0.35); assert.deepEqual(aiPlan(w, t, n), []);
});
