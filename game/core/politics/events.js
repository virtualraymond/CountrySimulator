// Phase 5 events, petitions and situations (specs/P5-politics.md s.8, R9): triggers (2 consecutive month ends unless
// said), cooldowns (104 weeks per state, 156 nation-wide), cards through the shared store (core/events/cards.js:
// non-human nations take the default at once until P7), choice effects, defiant actions (s.5.6) and the queued
// payments of s.11 (paid at the month end, one week at a time in week order).

import { campaignOpen } from './laws.js';
import { HOLDER, pay } from '../money.js';
import * as people from '../people.js';
import { bookSpend } from '../fiscal/budget.js';
import { LINE } from '../fiscal/consts.js';
import { registerEvent, openCard } from '../events/cards.js';
import { G, NG, NLG, L, MILL, SQ, LG, GR, REF, CLS, EVENTS, DEFIANT, CAMPAIGN, LAW, clamp } from './consts.js';
import { lawInfo, lawRow, enact, retryWeek, lawOpen, addMemory, addUnrest, openWindow, clsOf } from './laws.js';
import { stance } from './groups.js';
import { capitalState, weeklyCost, newCampaign, stanceGains } from './campaigns.js';
import { profInfo, stateHeads, nationJobless } from './inputs.js';
import { transferState, defectTarget } from './transfer.js';

const nid = (tables, n) => tables.nations.rows[n]?.id ?? n;
const sid = (tables, s) => tables.states.rows[s]?.id ?? s;
const LEAGUE_PROFS = ['hands', 'operatives', 'mechanics'];

// ---------------------------------------------------------------- helpers

/** stateOutput(world, tables) -> F64 nS x 4: this week's made value by building class. */
export function classOutput(world, tables) {
  const nG = world.dims.nGoods, out = new Float64Array(world.dims.nStates * 4);
  for (const b of world.buildings) {
    const row = tables.buildings?.rows[tables.buildings.index.get(b.type)];
    const g = row ? tables.goods.index.get(row.output) : undefined;
    if (g === undefined || !(b.acct?.made > 0)) continue;
    out[b.state * 4 + clsOf(tables, b)] += b.acct.made * world.markets.price[b.state * nG + g];
  }
  return out;
}
/** farmStates(world, tables, n) -> states of n whose farm-class output is at least half of their output. */
export function farmStates(world, tables, n) {
  const co = classOutput(world, tables), out = [];
  for (let s = 0; s < world.dims.nStates; s++) {
    if (world.states.nation[s] !== n) continue;
    const t = co[s * 4] + co[s * 4 + 1] + co[s * 4 + 2] + co[s * 4 + 3];
    if (t > 0 && co[s * 4] >= 0.5 * t) out.push(s);
  }
  return out;
}
/** worksWages(world, tables, s) -> this week's wage bill of works-class buildings in s. */
function worksWages(world, tables, s) {
  let w = 0;
  for (const b of world.buildings) if (b.state === s && clsOf(tables, b) === CLS.WORKS) w += b.acct?.wages ?? 0;
  return w;
}
const hasWorksOrMine = (world, tables, s) => world.buildings.some((b) => b.state === s && !b.closed
  && (clsOf(tables, b) === CLS.WORKS || clsOf(tables, b) === CLS.MINE));

function cooling(P, code, n, s, week) {
  return P.cool.some((c) => c.code === code && c.nation === n && (c.state === -1 || c.state === s) && c.until > week);
}
function cool(P, code, n, s, week) {
  P.cool.push({ code, nation: n, state: s, until: week + (s === -1 ? EVENTS.COOL_NATION : EVENTS.COOL_STATE) });
}
function orgDown(world, tables, n, add, weeks) {
  const PI = profInfo(tables);
  for (const id of LEAGUE_PROFS) {
    const p = PI.ids.indexOf(id);
    if (p >= 0) world.politics.orgMods.push({ nation: n, prof: p, add, since: world.week, decay: false, until: world.week + weeks, code: 'strike_broken' });
  }
}
const reasonEvent = (ctx, n, act, amount, because = []) => ctx.reason({ kind: 'event', actor: { type: 'nation', id: nid(ctx.tables, n) },
  act, amount, because });

/** Strikes: live state strikes of n. */
const strikingStates = (world, n) => new Set(world.politics.strikes.filter((x) => x.until > world.week
  && world.states.nation[x.state] === n).map((x) => x.state));

// ---------------------------------------------------------------- choice effects (registered once; cards are data)

const choices = (...ids) => ids.map((id) => (typeof id === 'string' ? { id } : id));

registerEvent('L01', {
  choices: choices('A', 'B', 'C'),
  apply(ctx, card, ch) {
    const { world } = ctx, P = world.politics, s = card.unit, n = card.nation, week = world.week;
    if (ch === 'A') P.strikes.push({ state: s, until: week + EVENTS.STRIKE_WEEKS + ctx.rng.stream('politics').int(EVENTS.STRIKE_SPAN), code: 'L01' });
    else if (ch === 'B') { people.wageShock(world, s, EVENTS.WAGE_CONCEDE); addMemory(P, n, LG, 2, EVENTS.MEM_WEEKS, week, 'L01'); }
    else { addMemory(P, n, LG, -3, EVENTS.MEM_WEEKS, week, 'L01'); addUnrest(P, s, 15); orgDown(world, ctx.tables, n, -0.1, EVENTS.MEM_WEEKS); }
  },
});

registerEvent('L02', {
  choices: choices('A', 'B', 'C'),
  apply(ctx, card, ch) {
    const { world, tables } = ctx, P = world.politics, s = card.unit, n = card.nation, week = world.week;
    if (ch === 'A') { people.wageShock(world, s, EVENTS.WAGE_LOCKOUT); addUnrest(P, s, 5); }
    else if (ch === 'B') P.queue.push({ kind: 'mediate', nation: n, state: s, perWeek: EVENTS.MEDIATE * worksWages(world, tables, s), weeks: EVENTS.MEDIATE_WEEKS });
    else {
      addMemory(P, n, MILL, -3, EVENTS.MEM_WEEKS, week, 'L02');
      P.mods.push({ nation: n, state: -1, field: 'investMult', cls: -1, mult: 0.8, until: week + 52, code: 'L02' });
    }
  },
});

registerEvent('H05', {
  choices: choices('A', 'B', 'C'),
  apply(ctx, card, ch) {
    const { world, tables } = ctx, P = world.politics, s = card.unit, n = card.nation, week = world.week;
    const gi = tables.goods.index.get('grain') ?? -1;
    if (ch === 'A') { addUnrest(P, s, -10); addMemory(P, n, LG, -3, 52, week, 'H05'); addMemory(P, n, GR, -3, 52, week, 'H05'); }
    else if (ch === 'B') { if (gi >= 0) P.priceCap.push({ state: s, good: gi, cap: EVENTS.CAP, price: EVENTS.CAP * (tables.goods.rows[gi].basePrice ?? 1), until: week + EVENTS.CAP_WEEKS }); }
    else if (gi >= 0 && ctx.handlers?.override) {
      ctx.handlers.override(ctx, { kind: 'override', nation: nid(tables, n), args: { kind: 'guarantee', state: sid(tables, s),
        good: 'grain', weeks: EVENTS.GUARANTEE_WEEKS }, seq: -1, src: 'politics' });
    }
    openWindow(P, n, L.POOR_RELIEF, week); openWindow(P, n, L.TARIFF, week);
  },
});

registerEvent('L06', {
  choices: choices('A', 'B', 'C'),
  apply(ctx, card, ch) {
    const { world, tables } = ctx, P = world.politics, n = card.nation, week = world.week;
    const farms = farmStates(world, tables, n);
    if (ch === 'A') { for (const s of farms) addUnrest(P, s, -15); addMemory(P, n, GR, -3, EVENTS.MEM_WEEKS, week, 'L06'); }
    else if (ch === 'B') {
      // P3 loans to farm-class buildings of n paused 104 weeks (record field; P3 service reads it once wired, s.16)
      for (const ln of world.credit?.loans ?? []) {
        const b = ln.bType === HOLDER.BUILDING ? world.buildings[ln.bId] : null;
        if (b && world.states.nation[b.state] === n && clsOf(tables, b) === CLS.FARM) ln.pausedUntil = week + EVENTS.MORATORIUM;
      }
      addMemory(P, n, MILL, -3, EVENTS.MEM_WEEKS, week, 'L06');
    } else seedLoans(ctx, n, farms, -1, 'L06');
  },
});

/**
 * seedLoans(ctx, n, states, modState, code) -> money lent: each state's Cottagers get SEED_WEEKS x heads x income a
 * week (TREASURY -> households), repaid over SEED_REPAY weeks (P.queue 'seedRepay'); farm output x 1.05 for 52 weeks
 * (modState -1: every state of n, else that state). L06 C, and H02 C (core/events/harvest.js, Phase 10).
 */
export function seedLoans(ctx, n, states, modState, code) {
  const { world, tables } = ctx, P = world.politics, week = world.week;
  if (!P) return 0;
  const PI = profInfo(tables), co = PI.cottagers;
  let lent = 0;
  for (const s of states) {
    const amt = co >= 0 ? EVENTS.SEED_WEEKS * people.heads(world, s, co) * people.incomeWeek(world, s, co) : 0;
    if (amt > 0) {
      const paid = people.hhPayIn(world, HOLDER.TREASURY, n, s, amt, { prof: 'cottagers' });
      lent += paid;
      P.queue.push({ kind: 'seedRepay', nation: n, state: s, perWeek: paid / EVENTS.SEED_REPAY, weeks: EVENTS.SEED_REPAY });
    }
  }
  P.mods.push({ nation: n, state: modState, field: 'outMult', cls: CLS.FARM, mult: EVENTS.SEED_OUT, until: week + EVENTS.SEED_OUT_WEEKS, code });
  return lent;
}

registerEvent('L03', {
  choices: choices('A', 'B', 'C'),
  apply(ctx, card, ch) {
    const { world, tables } = ctx, P = world.politics, n = card.nation, week = world.week, info = lawInfo(tables);
    if (ch === 'A') P.mods.push({ nation: n, state: -1, field: 'outMult', cls: -1, mult: EVENTS.GEN_HOLD, until: week + 520, code: 'L03' });
    else if (ch === 'B') {
      openWindow(P, n, L.COMBINATION, week); openWindow(P, n, L.WORKING_HOURS, week);
      if (!P.campaign[n]) {
        for (const lg of [L.COMBINATION, L.WORKING_HOURS]) {
          const st = P.law[n * NLG + lg] + 1;
          if (st < info.nSteps[lg] && retryWeek(world, tables, n, lg, st) <= week && campaignOpen(ctx, people, n, lg, st).ok) { newCampaign(world, n, lg, st); break; }
        }
      }
    } else {
      P.strikes = P.strikes.filter((x) => world.states.nation[x.state] !== n);
      const pr = P.law[n * NLG + L.PRESS];
      if (pr > 0) enact(ctx, n, L.PRESS, pr - 1, 'decree');
      addMemory(P, n, REF, -5, EVENTS.MEM_WEEKS, week, 'L03');
    }
  },
});

const decreeAllowed = (lg) => lg !== L.ECONOMIC_SYSTEM && lg !== L.MONETARY_STANDARD && lg !== L.BANKING && lg !== L.FRANCHISE;

registerEvent('L07', {
  choices: [{ id: 'A' }, { id: 'B' }, { id: 'C', needs(ctx, n, card) {
    const info = lawInfo(ctx.tables), row = card.unit?.row ?? -1;
    if (row < 0) return false;
    const lg = info.lgOf[row];
    return decreeAllowed(lg) && lawOpen(ctx, people, n, lg, info.stepOf[row]).ok;
  } }],
  apply(ctx, card, ch) {
    const { world, tables } = ctx, P = world.politics, n = card.nation, week = world.week, info = lawInfo(tables);
    const { g, row } = card.unit, lg = info.lgOf[row], step = info.stepOf[row];
    if (ch === 'A') addMemory(P, n, g, -2, 52, week, 'L07');
    else if (ch === 'B') {
      if (!P.campaign[n] && retryWeek(world, tables, n, lg, step) <= week && campaignOpen(ctx,people,n,lg,step).ok) newCampaign(world, n, lg, step);
      else P.promises.push({ nation: n, group: g, lg, step, made: week, by: week + 260 });
      addMemory(P, n, g, 3, 52, week, 'L07');
    } else {
      const st = stanceGains(world, tables, n, lg, step);
      enact(ctx, n, lg, step, 'decree');
      let lo = -1;
      for (let h = 0; h < NG; h++) if (st[h] < 0 && (lo < 0 || st[h] < st[lo])) lo = h;
      if (lo >= 0) addMemory(P, n, lo, -6, EVENTS.MEM_WEEKS, week, 'L07');
    }
  },
});

registerEvent('L10', {
  choices: choices('A', 'B', 'C'),
  apply(ctx, card, ch) {
    const { world, tables } = ctx, P = world.politics, s = card.unit, n = card.nation, week = world.week;
    if (ch === 'A') {
      addUnrest(P, s, -20);
      const c = ctx.scratch.politicsPin ? weeklyCost(world, ctx.scratch.politicsPin, n) : 0;
      const paid = people.hhPayIn(world, HOLDER.TREASURY, n, s, EVENTS.GARRISON_WEEKS * c, 'heads');
      if (world.fiscal) bookSpend(world, n, LINE.POLITICS, paid);
    } else if (ch === 'B') P.mods.push({ nation: n, state: s, field: 'stateTaxMult', cls: -1, mult: EVENTS.STATE_TAX, until: week + EVENTS.STATE_TAX_WEEKS, code: 'L10' });
    else {
      // Phase 10 (politics.md s.4 Secession): the vote goes to the neighbour whose income a head is 1.25x n's or more
      // (defection). A new nation cannot be made (fixed nation list), so without such a neighbour the state stays and
      // the vote lets off steam: unrest -20 (PROVISIONAL).
      const m = defectTarget(world, tables, s);
      const moved = m >= 0 && transferState(ctx, s, m, 'secession');
      if (!moved) addUnrest(P, s, -20);
      ctx.alert({ kind: 'secession-vote', nation: nid(tables, n), state: sid(tables, s), to: moved ? nid(tables, m) : null });
    }
  },
});

registerEvent('P5_PETITION', {
  choices: choices('A', 'B'),
  apply(ctx, card, ch) {
    const { world, tables } = ctx, P = world.politics, n = card.nation, week = world.week, info = lawInfo(tables);
    if (ch === 'A') {
      const d = P.demand[n * NG + REF];
      const lg = d >= 0 && info.lgOf[d] === L.FRANCHISE ? L.FRANCHISE : L.PRESS;
      openWindow(P, n, lg, week, DEFIANT.PETITION_WINDOW);
    } else { addMemory(P, n, REF, -2, EVENTS.MEM_WEEKS, week, 'petition'); addMemory(P, n, LG, -1, EVENTS.MEM_WEEKS, week, 'petition'); }
    for (const s of cityStates(world, tables, n)) addUnrest(P, s, DEFIANT.PETITION_UNREST);
  },
});

function cityStates(world, tables, n) {
  const out = [];
  for (let s = 0; s < world.dims.nStates; s++) if (world.states.nation[s] === n && people.cityShare(world, tables, s) >= DEFIANT.CITY_SHARE) out.push(s);
  if (!out.length) { const c = capitalState(world, tables, n); if (c >= 0) out.push(c); }   // stub: the capital
  return out;
}

// ---------------------------------------------------------------- defiant actions (s.5.6)

/** defiant(ctx, pin, n, g): direct action of a group entering Defiant (once per 156 weeks per (n, g)). */
export function defiant(ctx, pin, n, g) {
  const { world, tables } = ctx, P = world.politics, week = world.week, k = n * NG + g;
  if (week < P.defiantCool[k]) return;
  P.defiantCool[k] = week + DEFIANT.COOL;
  reasonEvent(ctx, n, 'defiant', g, [{ factor: 'group', value: G[g] }]);
  if (g === MILL) P.mods.push({ nation: n, state: -1, field: 'investMult', cls: -1, mult: 0, until: week + DEFIANT.CAPITAL_STRIKE, code: 'capital_strike' });
  else if (g === SQ) P.boycott[n] = 1;
  if ((g === MILL || g === SQ) && week >= P.bondRefuseUntil[n]) {
    P.bondRefuseUntil[n] = week + DEFIANT.RUN_WEEKS;
    P.mods.push({ nation: n, state: -1, field: 'premiumAdd', cls: -1, add: DEFIANT.RUN_PREMIUM, until: week + DEFIANT.RUN_WEEKS, code: 'run' });
  } else if (g === LG) {
    const PI = profInfo(tables), nP = PI.nP, r = ctx.rng.stream('politics');
    for (let s = 0; s < pin.nS; s++) {
      if (world.states.nation[s] !== n) continue;
      const h = stateHeads(pin, s);
      const oh = (PI.operatives >= 0 ? pin.heads[s * nP + PI.operatives] : 0) + (PI.hands >= 0 ? pin.heads[s * nP + PI.hands] : 0);
      if (h > 0 && oh >= DEFIANT.STRIKE_SHARE * h) P.strikes.push({ state: s, until: week + EVENTS.STRIKE_WEEKS + r.int(EVENTS.STRIKE_SPAN), code: 'L03' });
    }
    fireGeneralStrike(ctx, n);
  } else if (g === GR) {
    for (const s of farmStates(world, tables, n)) addUnrest(P, s, DEFIANT.FARM_MARCH);
  } else {
    openCard(ctx, { event: 'P5_PETITION', nation: n, unit: n });
  }
}

function fireGeneralStrike(ctx, n) {
  const { world, tables } = ctx, P = world.politics;
  if (cooling(P, 'L03', n, -1, world.week)) return;
  cool(P, 'L03', n, -1, world.week);
  openWindow(P, n, L.COMBINATION, world.week); openWindow(P, n, L.WORKING_HOURS, world.week);
  ctx.alert({ kind: 'general-strike', nation: nid(tables, n) });
  reasonEvent(ctx, n, 'L03', strikingStates(world, n).size);
  openCard(ctx, { event: 'L03', nation: n, unit: n, kind: 'situation' });
}

// ---------------------------------------------------------------- triggers (s.8)

function twice(P, code, i, on) {
  const arr = P.trig[code];
  const was = arr[i];
  arr[i] = on ? 1 : 0;
  return on && was === 1;
}

/** runEvents(ctx, pin, bread): triggers in code order, states / nations in index order. */
export function runEvents(ctx, pin, bread) {
  const { world, tables } = ctx, P = world.politics, week = world.week, nS = world.dims.nStates, nN = world.dims.nNations;
  const PI = profInfo(tables), nP = PI.nP;
  // L03 hold-out ends when fewer than 3 states strike
  for (let n = 0; n < nN; n++) if (strikingStates(world, n).size < EVENTS.GEN_STRIKE_STATES) P.mods = P.mods.filter((m) => !(m.code === 'L03' && m.nation === n));
  // L01 Strike
  for (let s = 0; s < nS; s++) {
    const n = world.states.nation[s];
    if (n < 0) continue;
    const thr = P.mood[n * NG + LG] < 0 ? EVENTS.STRIKE_U_ANGRY : EVENTS.STRIKE_U;
    const now = rwLeague(pin, PI, s), back = P.months >= 3 ? P.rwHist[s * 4 + ((P.months - 3) % 4)] : now;
    const on = P.unrest[s] >= thr && hasWorksOrMine(world, tables, s) && now < back;
    if (!twice(P, 'L01', s, on) || cooling(P, 'L01', n, s, week)) continue;
    cool(P, 'L01', n, s, week);
    const comb = P.law[n * NLG + L.COMBINATION];
    ctx.alert({ kind: 'strike', nation: nid(tables, n), state: sid(tables, s) });
    if (comb === 0) { addUnrest(P, s, EVENTS.STRIKE_RIOT); reasonEvent(ctx, n, 'L01', s, [{ factor: 'riot', value: EVENTS.STRIKE_RIOT }]); }
    else if (comb === 2) {
      if (ctx.rng.stream('politics').next() < EVENTS.RECOGNISED_P) { people.wageShock(world, s, EVENTS.WAGE_SETTLE); reasonEvent(ctx, n, 'L01', s, [{ factor: 'settled', value: EVENTS.WAGE_SETTLE }]); }
    } else { reasonEvent(ctx, n, 'L01', s); openCard(ctx, { event: 'L01', nation: n, unit: s }); }
  }
  // L02 Lockout (nation; state = largest works wage bill)
  for (let n = 0; n < nN; n++) {
    let down = false;
    if (P.months >= 9) {
      const q = (j) => { let t = 0; for (let k = 3 * j; k < 3 * j + 3; k++) t += P.worksRing[n * 12 + ((P.months - 1 - k + 1200) % 12)]; return t; };
      down = q(0) < q(1) && q(1) < q(2);
    }
    const on = P.mood[n * NG + MILL] < 0 && down;
    if (!twice(P, 'L02', n, on) || cooling(P, 'L02', n, -1, week)) continue;
    let best = -1, bw = -1;
    for (let s = 0; s < nS; s++) if (world.states.nation[s] === n) { const w = worksWages(world, tables, s); if (w > bw) { bw = w; best = s; } }
    if (best < 0) continue;
    cool(P, 'L02', n, -1, week);
    reasonEvent(ctx, n, 'L02', best);
    openCard(ctx, { event: 'L02', nation: n, unit: best });
  }
  // H05 Bread riot
  for (let s = 0; s < nS; s++) {
    const n = world.states.nation[s];
    if (n < 0) continue;
    const on = !!bread[s] && P.unrest[s] >= EVENTS.BREAD_U;
    if (!twice(P, 'H05', s, on) || cooling(P, 'H05', n, s, week)) continue;
    cool(P, 'H05', n, s, week);
    ctx.alert({ kind: 'bread-riot', nation: nid(tables, n), state: sid(tables, s) });
    reasonEvent(ctx, n, 'H05', s);
    openCard(ctx, { event: 'H05', nation: n, unit: s });
  }
  // L06 Rural rising
  for (let n = 0; n < nN; n++) {
    const y = (k) => P.grainYear[n * 4 + k];
    const fell = P.grainN >= 4 && y(0) < y(1) && y(1) < y(2) && y(2) < y(3);
    const on = (P.mood[n * NG + GR] < 0 || P.mood[n * NG + SQ] < 0) && fell;
    if (!twice(P, 'L06', n, on) || cooling(P, 'L06', n, -1, week)) continue;
    cool(P, 'L06', n, -1, week);
    reasonEvent(ctx, n, 'L06', n);
    openCard(ctx, { event: 'L06', nation: n, unit: n });
  }
  // L03 General strike (>= 3 states striking and Leagues clout >= 0.25)
  for (let n = 0; n < nN; n++) {
    const on = strikingStates(world, n).size >= EVENTS.GEN_STRIKE_STATES && P.clout[n * NG + LG] >= EVENTS.GEN_STRIKE_CLOUT;
    if (on && !P.mods.some((m) => m.code === 'L03' && m.nation === n)) fireGeneralStrike(ctx, n);
  }
  // L07 Reform petition (per group; nation-wide cooldown)
  for (let n = 0; n < nN; n++) {
    for (let g = 0; g < NG; g++) {
      const k = n * NG + g, d = P.demand[k];
      let uw = 0, ww = 0;
      for (let s = 0; s < nS; s++) if (world.states.nation[s] === n) { const x = P.weightS[s * NG + g]; uw += x * P.unrest[s]; ww += x; }
      const on = P.clout[k] >= EVENTS.PETITION_CLOUT && d >= 0 && week - P.demandSince[k] >= EVENTS.PETITION_WEEKS && ww > 0 && uw / ww >= EVENTS.PETITION_U;
      if (!twice(P, 'L07', k, on) || cooling(P, 'L07', n, -1, week)) continue;
      cool(P, 'L07', n, -1, week);
      reasonEvent(ctx, n, 'L07', d, [{ factor: 'group', value: G[g] }]);
      openCard(ctx, { event: 'L07', nation: n, unit: { g, row: d } });
    }
  }
  // L10 Talk of breaking away (non-capital states)
  for (let s = 0; s < nS; s++) {
    const n = world.states.nation[s];
    if (n < 0 || capitalState(world, tables, n) === s) continue;
    const on = P.unrest[s] >= EVENTS.BREAK_U;
    if (!twice(P, 'L10', s, on) || cooling(P, 'L10', n, s, week)) continue;
    cool(P, 'L10', n, s, week);
    reasonEvent(ctx, n, 'L10', s);
    openCard(ctx, { event: 'L10', nation: n, unit: s });
  }
}

/** rwLeague(pin, PI, s) -> heads-weighted real-wage index of Hands, Operatives, Mechanics in s. */
export function rwLeague(pin, PI, s) {
  let r = 0, h = 0;
  for (const id of LEAGUE_PROFS) {
    const p = PI.ids.indexOf(id);
    if (p < 0) continue;
    const x = pin.heads[s * PI.nP + p]; r += x * pin.rw[s * PI.nP + p]; h += x;
  }
  return h > 0 ? r / h : 1;
}

// ---------------------------------------------------------------- queued payments (s.11)

/**
 * payQueue(ctx, pin, w): w weeks in order: Press-bureau upkeep (0.0002 x weekOutput, TREASURY -> Professionals of
 * the capital), lockout mediation (TREASURY -> households 'wages'), seed-loan repayments (cottagers -> TREASURY,
 * capped by cash); then one-off patronage (TREASURY -> OWNERS).
 */
export function payQueue(ctx, pin, w) {
  const { world, tables } = ctx, P = world.politics, nN = world.dims.nNations;
  for (let i = 0; i < w; i++) {
    for (let n = 0; n < nN; n++) {
      if (P.law[n * NLG + L.PRESS] > 1) continue;   // censors: Outlawed Dissent and Censorship
      const cap = capitalState(world, tables, n), amt = LAW.PRESS_UPKEEP * pin.weekOutput[n];
      if (cap >= 0 && amt > 0) {
        const paid = people.hhPayIn(world, HOLDER.TREASURY, n, cap, amt, { prof: 'professionals' });
        if (world.fiscal) bookSpend(world, n, LINE.POLITICS, paid);         // the budget's POLITICS line
      }
    }
    for (const q of P.queue) {
      if (!(q.weeks > 0)) continue;
      if (q.kind === 'mediate') {
        const paid = people.hhPayIn(world, HOLDER.TREASURY, q.nation, q.state, q.perWeek, 'wages');
        if (world.fiscal) bookSpend(world, q.nation, LINE.POLITICS, paid);
      }
      else if (q.kind === 'seedRepay') people.hhPayOut(world, q.state, HOLDER.TREASURY, q.nation, q.perWeek, { prof: 'cottagers' });
      q.weeks -= 1;
    }
  }
  for (const q of P.queue) {
    if (q.kind !== 'patron') continue;
    pay(world, HOLDER.TREASURY, q.nation, HOLDER.OWNERS, q.nation, q.amount);
    if (world.fiscal) bookSpend(world, q.nation, LINE.POLITICS, q.amount);
    q.weeks = 0;
  }
  P.queue = P.queue.filter((q) => q.weeks > 0);
}

export { nationJobless, stance, lawRow, CAMPAIGN, clamp };
