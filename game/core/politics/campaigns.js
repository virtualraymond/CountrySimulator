import { movementRequired } from './laws.js';
import { legitimacyLevel } from '../politics/elections.js';
// Campaigns (specs/P5-politics.md s.6; V3 checkpoints, laws-interest-groups.md): odds (pure), weekly payments and checkpoint draws, enactment,
// concessions, patronage and budget acts (R30). One campaign per nation at a time.

import { HOLDER } from '../money.js';
import { HOOKS } from '../hooks.js';
import * as people from '../people.js';
import { bookSpend } from '../fiscal/budget.js';
import { LINE } from '../fiscal/consts.js';
import { TAX_IDS } from '../research/gates.js';
import { G, NG, NLG, L, LG_IDS, CAMPAIGN, TAX_STANCE, CLOUT, clamp } from './consts.js';
import { lawInfo, lawRow, enact, delayRetry, lawOpen, windowOpen, reservesOk, addMemory } from './laws.js';
import { stance } from './groups.js';
import { drawEnactEvent } from './enactevents.js';
import { movementOdds } from './movements.js';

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

// Public approval still changes across society. Only groups holding office
// contribute votes, including independents in countries without parties.
export function cabinetVotes(world,tables,n,lg,target) {
  const votes=stanceGains(world,tables,n,lg,target), mask=world.politics.cabinet[n];
  for (let g=0;g<NG;g++) if (!(mask & (1<<g))) votes[g]=0;
  return votes;
}

/**
 * odds(world, tables, n, lg, target, camp = null) -> { S, interval, pass, adv, stall, debate, win, W, st } (pure; V3
 * checkpoints, consts CAMPAIGN). Per checkpoint: pass enacts, adv moves a phase (PHASES pass), stall is a setback
 * (SETBACKS fail), debate does nothing. support = supporting cabinet clout x stance strength (Pleased x PLEASED_M);
 * stall = opposing non-marginal clout x mood mult (a concession halves one, patronage zeroes one). interval: CHECK_WEEKS,
 * halved in a window, x LEAD_PLEASED_W when a Pleased leading group gains. win: the chance the law passes from the
 * campaign's phase and setbacks; W: expected weeks to the end (pass or fail). S: net support -1..1 (reports).
 * Parts (explain): supG[g] support term, stallG[g] stall term before the cap, stallM[g] its mood mult, conc[g] 1 when
 * conceded, pat[g] 1 when silenced, sup (total), f (pass and advance scaled to fit beside the stall).
 */
export function odds(world, tables, n, lg, target, camp = null) {
  const P = world.politics, st = cabinetVotes(world, tables, n, lg, target);
  let S = 0, sup = 0, stall = 0;
  const supG = new Float64Array(NG), stallG = new Float64Array(NG), stallM = new Float64Array(NG), conc = new Uint8Array(NG), pat = new Uint8Array(NG);
  for (let g = 0; g < NG; g++) {
    const k = n * NG + g, c = P.clout[k], md = P.mood[k], w = clamp(st[g] / 2, -1, 1);
    S += c * w * ((st[g] > 0 && md === 1) || (st[g] < 0 && md < 0) ? CAMPAIGN.PLEASED_M : 1);
    if (!st[g]) continue;
    if (st[g] > 0) { supG[g] = c * w * (md === 1 ? CAMPAIGN.PLEASED_M : 1); sup += supG[g]; }
    else if (st[g] < 0 && camp?.patron?.includes(g)) pat[g] = 1;
    else if (st[g] < 0) {
      conc[g] = camp?.conceded?.includes(g) ? 1 : 0; stallM[g] = CAMPAIGN.STALL_MOOD[md] ?? 0.5;
      stallG[g] = c * stallM[g] * (conc[g] ? CAMPAIGN.CONCEDE : 1); stall += stallG[g];
    }
  }
  const mv = movementOdds(world, tables, n, lg, target);          // movements with Activism >= 0.25 add their Support to pass or stall (V3 LAW_ENACTMENT_MOVEMENT_SUPPORT_*_EFFECT)
  for (const l of mv.pass) sup += l.value;
  for (const l of mv.stall) stall += l.value;
  S = clamp(S, -1, 1);
  const half = typeof lg === 'string' || (typeof lg === 'number' && windowOpen(P, n, lg, world.week));
  const lead = P.lead[n];
  const boost = lead >= 0 && st[lead] > 0 && P.mood[n * NG + lead] === 1;
  const legitimacy = P.legitimacy?.[n] ?? 50;
  let mSucc = 0, mSpeed = legitimacyLevel(legitimacy).speed;                      // enactment modifiers (events): V3 add_enactment_modifier
  for (const m of camp?.mods ?? []) { mSucc += m.success ?? 0; mSpeed += m.speed ?? 0; }
  const interval = Math.max(1, Math.round(CAMPAIGN.CHECK_WEEKS * (half ? CAMPAIGN.HALF : 1) * (boost ? CAMPAIGN.LEAD_PLEASED_W : 1) / Math.max(0.1, 1 + mSpeed)));
  stall = clamp(stall, 0, CAMPAIGN.STALL_MAX);
  let pass = CAMPAIGN.PASS0 + CAMPAIGN.PASS_S * clamp(sup, 0, 1), adv = CAMPAIGN.ADVANCE * pass;
  if (mSucc) { pass = Math.max(0, pass + mSucc / 3); adv = Math.max(0, adv + 2 * mSucc / 3); }   // success x: 1/3 pass, 2/3 advance, before the fit
  let f = 1;
  if (pass + adv > 1 - stall) { f = (1 - stall) / (pass + adv); pass *= f; adv *= f; }
  const debate = Math.max(0, 1 - pass - adv - stall);
  const { win, checks } = outlook(pass, adv, stall, camp?.phase ?? 0, camp?.setbacks ?? 0);
  return { S, interval, pass, adv, stall, debate, win, W: checks * interval, st, supG, stallG, stallM, conc, pat, sup, f,
    mods: camp?.mods ?? [], mSucc, mSpeed, movP: mv.pass, movS: mv.stall };
}

/** outlook(pass, adv, stall, phase, setbacks) -> { win, checks }: chance to pass and expected checkpoints left (debate loops). */
export function outlook(pass, adv, stall, phase = 0, setbacks = 0) {
  const go = pass + adv + stall;
  if (!(go > 0)) return { win: 0, checks: Infinity };
  const memo = new Map();
  const f = (ph, sb) => {
    if (ph >= CAMPAIGN.PHASES) return [1, 0];
    if (sb >= CAMPAIGN.SETBACKS) return [0, 0];
    const key = ph * 16 + sb;
    if (memo.has(key)) return memo.get(key);
    const a = f(ph + 1, sb), s = f(ph, sb + 1);
    const r = [(pass + adv * a[0] + stall * s[0]) / go, (1 + adv * a[1] + stall * s[1]) / go];
    memo.set(key, r);
    return r;
  };
  const [win, checks] = f(phase, setbacks);
  return { win, checks };
}

/** weeklyCost(world, pin, n) -> c = CAMPAIGN.COST (0.006) x weekOutput x campaignCostMult (s.6.2). */
export const weeklyCost = (world, pin, n) => CAMPAIGN.COST * pin.weekOutput[n] * world.politics.campaignCostMult[n];

/** newCampaign(world, n, lg, target) -> the record; lg is a law-group index or 'tax:<id>'. next: paid weeks to the checkpoint. */
export function newCampaign(world, n, lg, target) {
  const c = { lg, target, progress: 0, start: world.week, paidWeeks: 0, unpaid: 0, half: 0, conceded: [], patron: [],
    hist: '', spent: 0, stalled: 0, held: 0, phase: 0, setbacks: 0, checks: 0, next: null, last: null, mods: [], fired: [] };
  world.politics.campaign[n] = c;
  return c;
}

/** failCampaign(ctx, n, c, code): the enactment fails (3rd setback): record cleared, the proposal locked COOLDOWN weeks, reason and alert. */
export function failCampaign(ctx, n, c, code = 'setbacks') {
  const { world, tables } = ctx, P = world.politics;
  P.campaign[n] = null;
  delayRetry(ctx, n, c);
  ctx.reason({ kind: 'law', actor: { type: 'nation', id: nid(tables, n) }, act: 'fail', amount: c.spent,
    because: [{ factor: 'setbacks', value: c.setbacks }, { factor: 'checks', value: c.checks }] });
  ctx.alert({ kind: 'campaign-failed', nation: nid(tables, n), code });
}

function finish(ctx, n, c, o) {
  const { world, tables } = ctx, P = world.politics;
  P.campaign[n] = null;
  const because = [{ factor: 'support', value: o.S }, { factor: 'weeks', value: world.week + 1 - c.start },
    { factor: 'checks', value: c.checks ?? 0 }, { factor: 'cost', value: c.spent }];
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
 * runCampaigns(ctx, pin, w): for each nation with a campaign, k = min(w, week + 1 - start) weekly steps in order: pay c
 * (TREASURY -> Professionals of the capital, R7) or halt unpaid (the checkpoint clock waits); each paid week counts down
 * to the checkpoint, which draws pass / advance / stall / debate (V3). Passed: enacts (gates rechecked; leaving Paper for
 * a metal holds while the reserve rule fails, alert reserves-short). SETBACKS stalls: fails, proposal locked COOLDOWN weeks.
 */
export function runCampaigns(ctx, pin, w) {
  const { world, tables } = ctx, P = world.politics, nN = world.dims.nNations;
  const r = ctx.rng.stream('politics');
  for (let n = 0; n < nN; n++) {
    const c = P.campaign[n];
    if (!c) continue;
    if (!c.imposed && movementRequired(world,tables,n,c.lg,c.target)) continue;
    c.phase ??= 0; c.setbacks ??= 0; c.checks ??= 0; c.mods ??= []; c.fired ??= [];            // saves from before checkpoints
    const cost = weeklyCost(world, pin, n), cap = capitalState(world, tables, n);
    const k = Math.min(w, world.week + 1 - c.start);
    for (let i = 0; i < k; i++) {
      const o = odds(world, tables, n, c.lg, c.target, c);
      if (!(c.next > 0)) c.next = o.interval;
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
        if (c.progress < 1 && --c.next <= 0) {
          const x = r.next();
          c.checks += 1; c.next = o.interval;
          if (x < o.pass) { c.progress = 1; c.last = 'pass'; c.hist += 'P'; }
          else if (x < o.pass + o.adv) {
            c.phase += 1; c.last = 'advance'; c.hist += 'A';
            c.progress = c.phase >= CAMPAIGN.PHASES ? 1 : c.phase / CAMPAIGN.PHASES;
          } else if (x < o.pass + o.adv + o.stall) { c.setbacks += 1; c.last = 'stall'; c.hist += 'S'; }
          else { c.last = 'debate'; c.hist += 'D'; }
          ctx.reason({ kind: 'law', actor: { type: 'nation', id: nid(tables, n) }, act: 'checkpoint', amount: c.phase,
            because: [{ factor: c.last, value: 1 }, { factor: 'pass', value: o.pass }, { factor: 'advance', value: o.adv },
              { factor: 'stall', value: o.stall }, { factor: 'setbacks', value: c.setbacks }] });
          if (c.setbacks >= CAMPAIGN.SETBACKS) {
            failCampaign(ctx, n, c, 'setbacks');
            break;
          }
          if (c.progress < 1 && c.last !== 'pass') {          // advance / debate / stall: one enactment event (V3)
            drawEnactEvent(ctx, pin, n, c, c.last, r);
            if (P.campaign[n] !== c) break;                    // the event's default ended it (setbacks)
          }
        } else if (c.progress >= 1) c.hist += 'h';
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
  for (let g = 0; g < NG; g++) if ((P.cabinet[n] & (1<<g)) && TAX_STANCE[t][g] < 0) opp += P.clout[n * NG + g];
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
