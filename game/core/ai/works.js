// Works desk (specs/P7-ai.md s.8, P7b; every 4 weeks at (w + n) % 4 === 0). Shortlist: 6 own states by price signal
// x 8 building types by margin (P3 investment.candidates: expected profit per unit, cost per unit, scarcest-input
// signal) -> up to 48 pre-scores without noise -> the top K (difficulty) fully scored with one noise draw each from
// the nation's own stream 'ai:<id>', in shortlist order. Bar 1.2; 0.8 when the cash band is over / surplus or the
// works programme is on. The best option is kept as the nation's plan (ai.planR / planType / planState) and, when it
// passes the bar, as an intent (pact partners see it).
// Phase 10 (INDEX s.7 gaps closed): when the best option passes the bar and the state may build it, the desk queues
// it with `state_build` (gaps.worksStateBuild); then at most one investment nudge (`nudge` subsidy / licence fee,
// gaps.worksNudge). The plan fields stay as before.
// Owner decision (c) of 16 Dec 2026: the AI's state building projects follow the private investment rules (owner rules
// 1-2): only candidates the owners' pool could build are shortlisted (investment.placeHold: the type's return in the
// nation above the hurdle, the state's own return at least the hurdle, no mothballed levels of the type waiting there,
// room under the level limit, a new line only where the state imports the good; investment.staffCap: free workers for
// at least MIN_SIZE; owner answers of 16 Dec 2026 to the investment audit). A queued item is checked again when it
// starts (investment.queuedCheck, M8). The nudges still read every candidate (they steer private investment, which
// applies the rules itself).

import { buildAudit } from '../finance/buildAudit.js';
import { candidates, investorHold, sitePlan } from '../finance/investment.js';
import { baseOf } from '../state.js';
import { INFRA_TYPES } from '../fiscal/consts.js';
import { buildWeight, dialsOf } from './personality.js';
import { benefitRatio, noiseDraw, BAND } from './score.js';
import { addIntent, aiReason } from './reasons.js';
import { joblessOf, nid } from './util.js';
import { worksStateBuild, worksNudge, worksConstruction, worksFreight, worksBureaucracy } from './gaps.js';
import { spendS, bandNow } from './treasury.js';
import * as stateBuild from '../fiscal/statebuild.js';

export const SHORT_STATES = 6;
export const SHORT_TYPES = 8;
export const BAR = 1.2, BAR_IDLE = 0.8;
const LONG_ROUTE_ARCH = new Set(['frontier_union', 'bullion_state']);   // rail and ports scored on whole routes: H x 1.25
const ROUTE_TYPES = new Set(['railway', 'port']);

const ownStates = (world, n) => { let k = 0; for (const x of world.states.nation) if (x === n) k++; return k; };

/** cost(ctx, n, d) -> work units: 1 per state shortlisted + 1 per option fully scored (K). */
export const cost = (ctx, n, d) => (ctx.world.invest ? Math.min(SHORT_STATES, ownStates(ctx.world, n)) + d.K : 1);

/** priceSignal(world, tables, s) -> Σ_g max(0, pe / base - 1) x demand x base (s.8 shortlist of states). */
export function priceSignal(world, tables, s) {
  const nG = world.dims.nGoods, M = world.markets;
  let t = 0;
  for (let g = 0; g < nG; g++) {
    const base = baseOf(world, tables, s, g), i = s * nG + g;
    t += Math.max(0, M.pe[i] / base - 1) * M.demand[i] * base;
  }
  return t;
}

// After progress and private investment, fill next week's available points. Reprice
// affected lines after each level, including the winning line itself. A large sector
// can use many levels of one building, but only while the next one still pays.
export function fillGovernment(ctx, n) {
  const { world, tables } = ctx, F = world.fiscal;
  if (!F || !world.invest || world.ai?.autoBuild?.[n] !== 1 || world.setup?.player !== n ||
      tables.nations.rows[n]?.playable === false || stateBuild.worksPaused(world, n) || F.forced[n]) return;
  const band = bandNow(world, n, dialsOf(world, tables, n));
  if (band === BAND.SHORT || band === BAND.FREEZE) return;
  let gap = stateBuild.governmentGap(ctx, n);
  if (!(gap > 1e-9)) return;
  const audit = buildAudit(ctx, n, 'auto');
  const all = candidates(ctx, n, n, audit);
  // Rail lines use the freight desk. The regular queue builds whole levels.
  const choices = all.filter(c => c.whole && c.leg === undefined && c.place.room >= 1);
  const rejected = audit && new Map();
  while (gap > 1e-9) {
    let best = null;
    for (const c of choices) {
      if (investorHold(c) || (best && c.perUnit.ret <= best.perUnit.ret)) continue;
      best = c;
    }
    if (!best) {
      if (audit) for (const c of all) audit.record(c, rejected.get(c) ?? investorHold(c) ?? 'separate_queue');
      break;
    }
    const { state, type, place } = best;
    const args = { state: tables.states.rows[state].id, type, size: 1 };
    const why = stateBuild.check(ctx, n, args);
    if (why) {
      rejected?.set(best, why);
      place.room = 0;  // includes room reserved by waiting manual orders
      continue;
    }
    const i = stateBuild.startOrder(ctx, n, { state, type, size: 1 }, 1);
    if (audit) for (const c of all) {
      const reason = rejected.get(c) ?? (!c.whole || c.leg !== undefined ? 'separate_queue' : investorHold(c));
      audit.record(c, c === best ? 'best_available_return' : reason ?? (c.perUnit.ret === best.perUnit.ret ? 'tie' : 'lower_return'),
        { site: i }, c === best);
    }
    gap -= sitePlan(world, tables, world.sites[i]);
    aiReason(ctx, n, 'works', 'build', { target: { type: 'building', id: type, state: args.state }, amount: 1,
      because: [{ factor: 'expected_return', value: best.perUnit.ret }, { factor: 'hurdle', value: best.perUnit.hurdle }] });
    all.fc?.add(state, type, 1);
    const keys = best.keys ? [...best.keys] : [];
    const st = place.staff;
    const shared = Math.max(0, st.perCap - (st.free - (st.pool ?? 0)));
    for (const c of choices) {
      if (c.state === state && st.prof >= 0) {
        const staff = c.place.staff;
        if (staff.prof === st.prof) staff.free -= st.perCap;
        else if (staff.pool) staff.free -= shared;
        if (staff.pool) staff.pool -= shared;
      }
      if (c.reprice && keys.some(k => c.keys.has(k))) c.reprice();
    }
    place.room -= 1;
  }
  audit?.finish();
}

/** run(ctx, n, d, opts) -> work units used. */
export function run(ctx, n, d, { nudge = true } = {}) {
  const { world, tables } = ctx, ai = world.ai;
  if (!world.invest) return 1;
  const audit = buildAudit(ctx, n, 'ai');
  const all = candidates(ctx, n, n, audit);
  const ok = all.filter((c) => !investorHold(c));   // owner decision (c)
  // 6 states by price signal (ties: lower index)
  const states = [];
  for (let s = 0; s < world.dims.nStates; s++) if (world.states.nation[s] === n) states.push([s, priceSignal(world, tables, s)]);
  states.sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  const keepS = new Set(states.slice(0, SHORT_STATES).map((x) => x[0]));
  // 8 types by margin per unit (best expected profit per unit of cost among the shortlisted states)
  const margin = new Map();
  for (const c of ok) {
    if (!keepS.has(c.state)) continue;
    const m = c.perUnit.cost > 0 ? c.perUnit.exp / c.perUnit.cost : -Infinity;
    if (!margin.has(c.type) || m > margin.get(c.type)) margin.set(c.type, m);
  }
  const keepT = new Set([...margin.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, SHORT_TYPES).map((x) => x[0]));
  // pre-scores (no noise)
  const worksOn = world.fiscal?.works?.[n] === 1 || ai.worksOn[n] === 1;
  const jobless = joblessOf(world, n) ?? 0;
  const pre = [];
  for (const c of ok) {
    if (!keepS.has(c.state) || !keepT.has(c.type)) continue;
    const H = d.H * (LONG_ROUTE_ARCH.has(d.arch) && ROUTE_TYPES.has(c.type) ? 1.25 : 1);
    let wt = buildWeight(d.arch, c.type);
    if (worksOn && INFRA_TYPES.includes(c.type)) wt *= 1 + 0.5 * jobless;            // labour-heavy works while the programme is on
    const args = { G: c.perUnit.exp, Hf: d.Hf, H, sig: c.perUnit.signal, wt, cost: c.perUnit.cost };
    pre.push({ c, args, R0: benefitRatio(args) });
  }
  pre.sort((a, b) => b.R0 - a.R0 || a.c.state - b.c.state || (a.c.type < b.c.type ? -1 : a.c.type > b.c.type ? 1 : 0));
  // top K fully scored, one noise draw each, in shortlist order
  const top = pre.slice(0, d.K);
  const rng = ctx.rng.stream(`ai:${nid(tables, n)}`);           // = index.js aiStream
  let best = null;
  const scores = audit && new Map();
  for (const p of top) {
    const e = noiseDraw(rng, d.a);
    const R = benefitRatio({ ...p.args, e });
    scores?.set(p.c, { score: R, noise: e, ...p.args });
    if (!best || R > best.R) best = { R, c: p.c };
  }
  const idle = ai.band[n] === BAND.OVER || ai.band[n] === BAND.SURPLUS || worksOn;
  const bar = idle ? BAR_IDLE : BAR;
  ai.planR[n] = best ? best.R : 0;
  ai.planType[n] = best ? best.c.type : null;
  ai.planState[n] = best ? best.c.state : -1;
  if (best && best.R >= bar) {
    const prev = ai.intents[n].at(-1);
    const target = { type: 'building', id: best.c.type, state: tables.states.rows[best.c.state]?.id ?? best.c.state };
    if (!(prev && prev.desk === 'works' && prev.target?.id === target.id && prev.target?.state === target.state)) {
      addIntent(world, n, { desk: 'works', act: 'build', target });
    }
  }
  worksConstruction(ctx, n);   // V3: a construction sector under its wanted output is queued first
  const ordered = worksStateBuild(ctx, n, best, bar, audit);
  if (audit) {
    for (const c of all) {
      const score = scores.get(c);
      const why = investorHold(c) ?? (!keepS.has(c.state) ? 'state_shortlist' : !keepT.has(c.type) ? 'type_shortlist'
        : !score ? 'outside_top_k' : c !== best?.c ? (score.score === best.R ? 'score_tie' : 'lower_score')
        : best.R < bar ? 'below_bar' : ordered ? 'highest_score_ordered' : audit.orderHold ?? 'order_blocked');
      audit.record(c, why, { ...score, bar }, c === best?.c);
    }
    audit.finish();
  }
  worksBureaucracy(ctx, n);   // Government offices when Bureaucracy is short (V3: used above produced wastes taxes)
  worksFreight(ctx, n);   // ports, wagon yards and railways where freight turns goods away (17 Dec 2026)
  if (nudge) worksNudge(ctx, n, d, all, spendS(world, n));
  return keepS.size + top.length;
}

