// Campaigns (specs/P5-politics.md s.6): odds (pure), the monthly run of weekly draws and payments, enactment,
// concessions, patronage and budget acts (R30). One campaign per nation at a time.

import { HOLDER } from '../money.js';
import { HOOKS } from '../hooks.js';
import * as people from '../people.js';
import { bookSpend } from '../fiscal/budget.js';
import { LINE } from '../fiscal/consts.js';
import { TAX_IDS } from '../research/gates.js';
import { G, NG, NLG, L, LG_IDS, CAMPAIGN, TAX_STANCE, CLOUT, clamp } from './consts.js';
import { lawInfo, lawRow, enact, lawOpen, windowOpen, reservesOk, addMemory } from './laws.js';
import { stance } from './groups.js';

const nid = (tables, n) => tables.nations.rows[n]?.id ?? n;

/** capitalState(tables, n) -> state index of n's capital (first state of n when absent). */
export function capitalState(world, tables, n) {
  const c = tables.states.index.get(tables.nations.rows[n]?.capital);
  if (c !== undefined) return c;
  for (let s = 0; s < world.dims.nStates; s++) if (world.states.nation[s] === n) return s;
  return -1;
}

/** stanceGains(world, tables, n, lg, target) -> F64 6: st_g = stance(target) - stance(current); lg 'tax:<id>' -> tax stances. */
export function stanceGains(world, tables, n, lg, target) {
  const st = new Float64Array(NG);
  if (typeof lg === 'string') {
    const t = TAX_IDS.indexOf(lg.slice(4));
    for (let g = 0; g < NG; g++) st[g] = t >= 0 ? TAX_STANCE[t][g] : 0;
    return st;
  }
  const info = lawInfo(tables), P = world.politics;
  const cur = lawRow(info, lg, P.law[n * NLG + lg]), row = lawRow(info, lg, target);
  for (let g = 0; g < NG; g++) st[g] = stance(world, tables, n, g, row) - stance(world, tables, n, g, cur);
  return st;
}

/**
 * odds(world, tables, n, lg, target, camp = null) -> { S, W, p, q, a, st } (s.6.1, pure). camp: the running campaign
 * (concessions halve, patronage zeroes an opponent). Expected weeks = W.
 */
export function odds(world, tables, n, lg, target, camp = null) {
  const P = world.politics, st = stanceGains(world, tables, n, lg, target);
  let S = 0, angryBig = false;
  for (let g = 0; g < NG; g++) {
    const k = n * NG + g, c = P.clout[k], md = P.mood[k];
    const m = (st[g] > 0 && md === 1) || (st[g] < 0 && md < 0) ? CAMPAIGN.PLEASED_M : 1;
    let x = c * clamp(st[g] / 2, -1, 1) * m;
    if (st[g] < 0) {
      if (c < CLOUT.MARGINAL || camp?.patron?.includes(g)) x = 0;
      else if (camp?.conceded?.includes(g)) x *= CAMPAIGN.CONCEDE;
      if (md < 0 && c > CAMPAIGN.Q_ANGRY_CLOUT && x !== 0) angryBig = true;
    }
    S += x;
  }
  S = clamp(S, -1, 1);
  const half = typeof lg === 'string' || (typeof lg === 'number' && windowOpen(P, n, lg, world.week));
  const lead = P.lead[n];
  const boost = lead >= 0 && st[lead] > 0 && P.mood[n * NG + lead] === 1;
  const W = (CAMPAIGN.W0 - CAMPAIGN.WS * S) * (half ? CAMPAIGN.HALF : 1) * (boost ? CAMPAIGN.LEAD_PLEASED_W : 1);
  let p = clamp(CAMPAIGN.P0 + CAMPAIGN.PS * S, CAMPAIGN.P_MIN, CAMPAIGN.P_MAX);
  if (boost) p = Math.min(CAMPAIGN.P_BOOST_CAP, p + CAMPAIGN.P_BOOST);
  let q = S < CAMPAIGN.Q_FROM ? clamp(-(S - CAMPAIGN.Q_FROM) * CAMPAIGN.Q_MULT, 0, CAMPAIGN.Q_MAX) : 0;
  if (angryBig) q = Math.min(CAMPAIGN.Q_ANGRY_CAP, q + CAMPAIGN.Q_ANGRY);
  const a = 1 / (W * (p - CAMPAIGN.BACK * q));
  return { S, W, p, q, a, st };
}

/** weeklyCost(world, pin, n) -> c = CAMPAIGN.COST (0.006) x weekOutput x campaignCostMult (s.6.2). */
export const weeklyCost = (world, pin, n) => CAMPAIGN.COST * pin.weekOutput[n] * world.politics.campaignCostMult[n];

/** newCampaign(world, n, lg, target, extra) -> the record (s.2); lg is a law-group index or 'tax:<id>'. */
export function newCampaign(world, n, lg, target) {
  const c = { lg, target, progress: 0, start: world.week, paidWeeks: 0, unpaid: 0, half: 0, conceded: [], patron: [],
    hist: '', spent: 0, stalled: 0, held: 0 };
  world.politics.campaign[n] = c;
  return c;
}

function finish(ctx, n, c, o) {
  const { world, tables } = ctx, P = world.politics;
  P.campaign[n] = null;
  const because = [{ factor: 'support', value: o.S }, { factor: 'weeks', value: world.week + 1 - c.start },
    { factor: 'window', value: o.W }, { factor: 'cost', value: c.spent }];
  if (typeof c.lg === 'string') {
    const tax = c.lg.slice(4);
    HOOKS.taxActPassed(ctx, n, tax);
    ctx.reason({ kind: 'law', actor: { type: 'nation', id: nid(tables, n) }, act: 'enact', target: { type: 'tax', id: tax },
      amount: 1, because });
    ctx.alert({ kind: 'law-enacted', nation: nid(tables, n), tax });
    return;
  }
  enact(ctx, n, c.lg, c.target, 'campaign', because);
}

/**
 * runCampaigns(ctx, pin, w): for each nation with a campaign, k = min(w, week + 1 - start) weekly steps in order:
 * pay c (TREASURY -> Professionals of the capital, R7) and draw, or stall unpaid; progress >= 1 enacts (gates
 * rechecked; leaving Paper for a metal holds at 1 while the reserve rule fails, alert reserves-short).
 */
export function runCampaigns(ctx, pin, w) {
  const { world, tables } = ctx, P = world.politics, nN = world.dims.nNations;
  const r = ctx.rng.stream('politics');
  for (let n = 0; n < nN; n++) {
    const c = P.campaign[n];
    if (!c) continue;
    const o = odds(world, tables, n, c.lg, c.target, c);
    const cost = weeklyCost(world, pin, n), cap = capitalState(world, tables, n);
    const k = Math.min(w, world.week + 1 - c.start);
    for (let i = 0; i < k; i++) {
      if (world.nations.treasury[n] >= cost) {
        if (cost > 0 && cap >= 0) {
          const paid = people.hhPayIn(world, HOLDER.TREASURY, n, cap, cost, { prof: 'professionals' });
          if (world.fiscal) bookSpend(world, n, LINE.POLITICS, paid);       // the budget's POLITICS line
        }
        c.paidWeeks += 1; c.spent += cost; P.spent[n] += cost;
        if (c.stalled) {
          c.stalled = 0;
          ctx.reason({ kind: 'law', actor: { type: 'nation', id: nid(tables, n) }, act: 'resume', amount: cost });
        }
        if (c.progress >= 1) { c.hist += 'h'; }
        else {
          const x = r.next();
          if (x < o.p) { c.progress += o.a; c.hist += 'a'; }
          else if (x < o.p + o.q) { c.progress = Math.max(0, c.progress - CAMPAIGN.BACK * o.a); c.hist += 'b'; }
          else c.hist += 's';
        }
      } else {
        c.unpaid += 1; c.hist += 'u';
        if (!c.stalled) {
          c.stalled = 1;
          ctx.reason({ kind: 'law', actor: { type: 'nation', id: nid(tables, n) }, act: 'stall', amount: cost });
          ctx.alert({ kind: 'campaign-stalled', nation: nid(tables, n) });
        }
      }
      if (c.progress >= 1) {
        c.progress = 1;
        if (typeof c.lg === 'number') {
          if (c.lg === L.MONETARY_STANDARD && world.nations.standard?.[n] === 3 && c.target !== 3 && !reservesOk(world, n)) {
            if (!c.held) { c.held = 1; ctx.alert({ kind: 'reserves-short', nation: nid(tables, n) }); }
            continue;
          }
          if (!lawOpen(ctx, people, n, c.lg, c.target).ok) {
            P.campaign[n] = null;
            ctx.alert({ kind: 'campaign-failed', nation: nid(tables, n), code: 'gate' });
            break;
          }
        }
        finish(ctx, n, c, o);
        break;
      }
    }
  }
}

/**
 * budgetAct(ctx, n, tax) -> 'pass' | 'campaign' (s.6.4; HOOKS.budgetAct). opp = Σ clout of groups with tax stance < 0;
 * opp <= 0.5 passes at once; else a campaign 'tax:<id>' (W halved) in the one slot (busy: alert, tax stays off).
 */
export function budgetAct(ctx, n, tax) {
  const { world, tables } = ctx, P = world.politics;
  if (!P) return 'pass';
  const t = typeof tax === 'number' ? tax : TAX_IDS.indexOf(tax);
  if (t < 0) return 'pass';
  let opp = 0;
  for (let g = 0; g < NG; g++) if (TAX_STANCE[t][g] < 0) opp += P.clout[n * NG + g];
  if (opp <= CAMPAIGN.BUDGET_OPP) return 'pass';
  if (P.campaign[n]) { ctx.alert({ kind: 'command-rejected', command: 'budgetAct', code: 'busy', nation: nid(tables, n) }); return 'campaign'; }
  const c = newCampaign(world, n, `tax:${TAX_IDS[t]}`, 1);
  c.half = 1;
  ctx.reason({ kind: 'law', actor: { type: 'nation', id: nid(tables, n) }, act: 'campaign', target: { type: 'tax', id: TAX_IDS[t] },
    amount: opp, because: [{ factor: 'opposition', value: opp }] });
  return 'campaign';
}

/** checkPromises(world, n): kept when in force (dropped); broken when `by` passed: memory -4 for 260 weeks. */
export function checkPromises(world) {
  const P = world.politics, week = world.week, keep = [];
  for (const pr of P.promises) {
    if (P.law[pr.nation * NLG + pr.lg] === pr.step) continue;
    if (week > pr.by) { addMemory(P, pr.nation, pr.group, CAMPAIGN.BROKEN, CAMPAIGN.BROKEN_WEEKS, week, 'promise_broken'); continue; }
    keep.push(pr);
  }
  P.promises = keep;
}

export { G, LG_IDS };
