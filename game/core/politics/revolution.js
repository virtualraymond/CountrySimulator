// Revolution, the L11 situation (V3 civil war, common/defines NPolitics CIVIL_WAR_*; specs/P5-politics.md s.9 for the
// outcomes). A political movement (movements.js) with Activism >= 0.75 starts organising a revolution; every 8 weeks a
// checkpoint moves its progress towards the movement's Activism (at most +0.25, at most -0.10); organising stops and
// progress resets when the movement disbands or its Activism falls under 0.5; progress 1.0 (needs Activism 1.0) fires it.
// Rebels = the interest groups the movement influences or is supported by. The human gets the L11 card (concede /
// crush / regime falls), the AI answers as before. P.rev[n] = organising progress x 100. Civil war itself is a hook:
// the states that rise are recorded in world.politics.mov.uprising[n].

import { HOOKS } from '../hooks.js';
import * as people from '../people.js';
import { registerEvent, openCard } from '../events/cards.js';
import { G, NG, NLG, L, SQ, REV, CHARTER, clamp } from './consts.js';
import { lawInfo, lawRow, enact, lawOpen, addMemory, addUnrest } from './laws.js';
import { stance, setRuling, drawLeaders } from './groups.js';
import { nationUnrest } from './unrest.js';
import { ensureMov, movementsOf, movTable, stanceOf, MOV } from './movements.js';
import { profInfo } from './inputs.js';

/** V3 common/defines/00_defines.txt NPolitics (civil war and revolution). */
export const CW = Object.freeze({
  MIN_PROGRESSION: 0.75,          // MIN_RADICALISM_FOR_CIVIL_WAR_PROGRESSION: Activism needed to start organising
  KEEP_ORGANISING: 0.5,           // organising stops under this Activism (OBSTINANCE_MOVEMENT_REQUIRED_RADICALISM)
  MIN_START: 1.0,                 // MIN_RADICALISM_FOR_CIVIL_WAR_START
  MAX_STEP: 0.25,                 // CIVIL_WAR_MAX_PROGRESS_AT_CHECKPOINT
  DECAY: 0.10,                    // CIVIL_WAR_PROGRESS_DECAY (the most progress falls at a checkpoint)
  CHECK_WEEKS: 8,                 // CIVIL_WAR_CHECKPOINT_INTERVAL_BASE_WEEKS
  STATES_PER_SUPPORT: 1.5,        // CIVIL_WAR_UPRISING_STATES_DEFAULT_POPULAR_SUPPORT_FACTOR 0.5 + wealth / military 0.25 + 0.25 + clout 1.0 folded into 1.5 x Support (Raymond 19 Dec 2026)
  MAX_STATES: 0.75,               // CIVIL_WAR_UPRISING_STATES_DEFAULT_MAX_FRACTION
  START_RADICALS: 1.0,            // REVOLUTION_START_REBEL_IG_RADICALS_REDUCED_PERCENTAGE
  END_RADICALS: 0.5,              // REVOLUTION_ENDED_RADICAL_BASE_REMOVAL_PERCENTAGE
  LOST_RADICALS: 0.25,            // REVOLUTION_LOST_REBEL_IG_RADICALS_REDUCED_PERCENTAGE (extra, losing side's IG members)
  WON_RADICALS: 0.5,              // REVOLUTION_WON_LOYAL_IG_RADICALS_REDUCED_PERCENTAGE (extra, winning side's IG members)
  LOSER_YEARS: 20,                // CIVIL_WAR_LOSER_IG_AND_MOVEMENT_DEBUFF_YEARS
});

const nid = (tables, n) => tables.nations.rows[n]?.id ?? n;
const reasonRev = (ctx, n, act, amount, because = []) => ctx.reason({ kind: 'event', actor: { type: 'nation', id: nid(ctx.tables, n) },
  act, target: { type: 'event', id: 'L11' }, amount, because });

/** charterTarget(code, cur) -> step to aim at for a CHARTER entry (+1 / -1 or a named step). */
const NAMED = { estates: 1, gold: 2, bimetallic: 1 };
function charterStep(dir, cur, nSteps) {
  const aim = typeof dir === 'string' ? NAMED[dir] : dir > 0 ? nSteps - 1 : 0;
  if (aim === cur) return -1;
  const st = cur + (aim > cur ? 1 : -1);
  return st >= 0 && st < nSteps ? st : -1;
}

/** concede(ctx, n, rebels): up to 3 charter steps in order of rebel clout (s.9 A). */
export function concede(ctx, n, rebels, movementId = null) {
  const { world, tables } = ctx, P = world.politics, info = lawInfo(tables);
  const order = [...rebels].sort((a, b) => P.clout[n * NG + b] - P.clout[n * NG + a] || a - b);
  const moved = new Set();
  let k = 0;
  const mv = movementId == null ? null : ensureMov(world).list.find((m) => m.id === movementId);
  const first = mv ? movementStep(ctx, n, mv) : null;                 // the charter's first step: the movement's most approved law change
  if (first) { enact(ctx, n, first.lg, first.step, 'charter', [{ factor: 'movement', value: mv.typeId }]); moved.add(first.lg); k++; }
  for (const g of order) {
    for (const [lg, dir] of CHARTER[g]) {
      if (k >= REV.CHARTER_STEPS) break;
      if (moved.has(lg)) continue;
      const cur = P.law[n * NLG + lg], st = charterStep(dir, cur, info.nSteps[lg]);
      if (st < 0 || (lg === L.ECONOMIC_SYSTEM && st === 3) || !lawOpen(ctx, people, n, lg, st).ok) continue;
      enact(ctx, n, lg, st, 'charter', [{ factor: 'rebel', value: G[g] }]);
      moved.add(lg); k++;
    }
  }
  HOOKS.mark(ctx, n, 'charter');
  reasonRev(ctx, n, 'charter', k);
  endRevolution(ctx, n, rebels, 'rebels', movementId, first ? [first.lg, first.step] : null);
}

/** movementStep(ctx, n, m) -> { lg, step, gain } | null: the one-step law change (open to the nation) the movement approves most. */
export function movementStep(ctx, n, m) {
  const { world, tables } = ctx, P = world.politics, info = lawInfo(tables);
  let best = null;
  for (let lg = 0; lg < NLG; lg++) {
    const cur = P.law[n * NLG + lg];
    for (const st of [cur - 1, cur + 1]) {
      if (st < 0 || st >= info.nSteps[lg] || (lg === L.ECONOMIC_SYSTEM && st === 3)) continue;
      const gain = stanceOf(tables, m.type, lg, st) - stanceOf(tables, m.type, lg, cur);
      if (gain > 0 && (!best || gain > best.gain) && lawOpen(ctx, people, n, lg, st).ok) best = { lg, step: st, gain };
    }
  }
  return best;
}

/** memberShare(ctx, g, s, p, rebels) -> share of pop group (s, p) belonging to the interest groups in the list (leanings, percent). */
function memberShare(world, PI, n, p, list) {
  let x = 0;
  for (const k of list) x += world.politics.lean[(n * PI.nP + p) * NG + k] / 100;
  return clamp(x, 0, 1);
}

/** reduceRadicals(ctx, n, f): every pop group's radicals fall by the fraction f(p) (0..1) of themselves. */
function reduceRadicals(ctx, n, f) {
  const { world, tables } = ctx, P = world.politics, PI = profInfo(tables), nS = world.dims.nStates;
  for (let s = 0; s < nS; s++) {
    if (world.states.nation[s] !== n) continue;
    for (let p = 0; p < PI.nP; p++) { const g = s * PI.nP + p; P.rad[g] *= 1 - clamp(f(p), 0, 1); }
  }
}

/**
 * endRevolution(ctx, n, rebels, winner, movementId, charter): REVOLUTION_ENDED_RADICAL_BASE_REMOVAL_PERCENTAGE of every pop group's
 * radicals go, and more for the winning side's interest-group members (0.5) and the losing side's (0.25); the losing
 * interest groups lose all clout for CIVIL_WAR_LOSER_IG_AND_MOVEMENT_DEBUFF_YEARS (orgMult -1); the movement is spent.
 * winner 'rebels': the losers are the groups that opposed the charter's first step (or the ruling group); 'rulers': the rebels lose.
 */
export function endRevolution(ctx, n, rebels, winner, movementId, charter) {
  const { world, tables } = ctx, P = world.politics, week = world.week, PI = profInfo(tables), M = ensureMov(world);
  const all = [...Array(NG).keys()], loyal = all.filter((g) => !rebels.includes(g));
  let losers = [];
  if (winner === 'rulers') losers = rebels;
  else if (charter) {
    const rowC = lawRow(lawInfo(tables), charter[0], P.law[n * NLG + charter[0]]);
    losers = loyal.filter((g) => P.clout[n * NG + g] >= 0.05 && stance(world, tables, n, g, rowC) > 0);   // groups that liked the order the charter replaced
  }
  const win = winner === 'rebels' ? rebels : loyal;
  reduceRadicals(ctx, n, (p) => CW.END_RADICALS + CW.LOST_RADICALS * memberShare(world, PI, n, p, losers) + CW.WON_RADICALS * memberShare(world, PI, n, p, win));
  for (const g of losers) P.orgMult.push({ nation: n, group: g, mult: -1, until: week + CW.LOSER_YEARS * 52, code: 'civil_war_loser' });
  const m = M.list.find((x) => x.id === movementId);
  if (m) {
    M.list = M.list.filter((x) => x !== m);
    M.failed.push({ nation: n, type: m.type, until: week + (winner === 'rulers' ? CW.LOSER_YEARS * 52 : MOV.FAILED_WEEKS) });
  }
  M.rev[n] = null; P.rev[n] = 0;
  reasonRev(ctx, n, 'ended', losers.length, [{ factor: winner, value: 1 }, ...losers.map((g) => ({ factor: 'loser', value: G[g] }))]);
}

/** confShock(world, n, d): conf = max(floor, conf + d); floor 20 only outside Panic (s.9 B; P3 helper stand-in). */
export function confShock(world, n, d) {
  const B = world.banks;
  if (!B?.conf) return;
  const floor = B.panic?.[n] === 1 ? 0 : REV.CONF_FLOOR;
  B.conf[n] = Math.max(Math.min(floor, B.conf[n]), B.conf[n] + d);
}

/** crush(ctx, n, rebels): s.9 B. */
export function crush(ctx, n, rebels, movementId = null) {
  const { world } = ctx, P = world.politics, week = world.week;
  confShock(world, n, -REV.CONF);
  HOOKS.mark(ctx, n, 'crushed');                                   // prestige / Stability mark (P6-paths)
  P.mods.push({ nation: n, state: -1, field: 'emigMult', cls: -1, mult: REV.EMIG, until: week + REV.EMIG_WEEKS, code: 'L11' });
  for (const g of rebels) addMemory(P, n, g, REV.MEMORY, REV.MEMORY_WEEKS, week, 'crushed');
  for (let s = 0; s < world.dims.nStates; s++) if (world.states.nation[s] === n) addUnrest(P, s, -REV.UNREST_DROP);
  reasonRev(ctx, n, 'crushed', -REV.CONF, rebels.map((g) => ({ factor: 'rebel', value: G[g] })));
  endRevolution(ctx, n, rebels, 'rulers', movementId, null);
}

/** favourites(ctx, n, groups) -> per law group the step the groups' clout-weighted stance favours most (ties lower step) and its score gain. */
function favourites(ctx, n, groups) {
  const { world, tables } = ctx, P = world.politics, info = lawInfo(tables), out = [];
  for (let lg = 0; lg < NLG; lg++) {
    const score = (st) => { let t = 0; for (const g of groups) t += P.clout[n * NG + g] * stance(world, tables, n, g, lawRow(info, lg, st)); return t; };
    let best = 0, bs = -Infinity;
    for (let st = 0; st < info.nSteps[lg]; st++) { const v = score(st); if (v > bs + 1e-12) { bs = v; best = st; } }
    const cur = P.law[n * NLG + lg];
    out.push({ lg, fav: best, gain: bs - score(cur) });
  }
  return out;
}

/** regimeFalls(ctx, pin, n, rebels): s.9 C. */
export function regimeFalls(ctx, pin, n, rebels, movementId = null) {
  const { world, tables } = ctx, P = world.politics;
  for (const f of favourites(ctx, n, rebels)) {
    const cur = P.law[n * NLG + f.lg];
    if (f.fav !== cur) enact(ctx, n, f.lg, cur + (f.fav > cur ? 1 : -1), 'regime');
  }
  let top = rebels[0];
  for (const g of rebels) if (P.clout[n * NG + g] > P.clout[n * NG + top]) top = g;
  setRuling(ctx, n, top, 'regime_fall');
  P.retire[n * NG + top] = world.week;                       // a new leader is drawn for the new rulers
  if (pin) drawLeaders(ctx, pin, n, false);
  ctx.alert({ kind: 'regime-fall', nation: nid(tables, n), ruling: G[top] });
  reasonRev(ctx, n, 'regime_fall', top, [{ factor: 'ruling', value: G[top] }]);
  HOOKS.onRegimeFall(ctx, n, 0);
  endRevolution(ctx, n, rebels, 'rebels', movementId, null);
}

/** pushLaws(ctx, n, k): HOOKS.pushLaws (P6-paths collapse): k law groups one step toward the winners (Angry groups, else the lead). */
export function pushLaws(ctx, n, k) {
  const P = ctx.world.politics;
  if (!P) return;
  const angry = [];
  for (let g = 0; g < NG; g++) if (P.mood[n * NG + g] < 0) angry.push(g);
  const winners = angry.length ? angry : [Math.max(0, P.lead[n])];
  const favs = favourites(ctx, n, winners).filter((f) => f.fav !== P.law[n * NLG + f.lg]).sort((a, b) => b.gain - a.gain || a.lg - b.lg);
  for (const f of favs.slice(0, k)) {
    const cur = P.law[n * NLG + f.lg];
    enact(ctx, n, f.lg, cur + (f.fav > cur ? 1 : -1), 'regime');
  }
}

registerEvent('L11', {
  choices: [
    { id: 'A', needs: (ctx, n) => people.isHuman(ctx.world, n) || ctx.world.politics.ruling[n] !== SQ },
    { id: 'B' },
    { id: 'C', needs: (ctx, n) => people.isHuman(ctx.world, n) },
  ],
  apply(ctx, card, ch) {
    const rebels = card.unit?.rebels ?? [];
    const mid = card.unit?.movement ?? null;
    if (ch === 'A') concede(ctx, card.nation, rebels, mid);
    else if (ch === 'B') crush(ctx, card.nation, rebels, mid);
    else regimeFalls(ctx, ctx.scratch.politicsPin ?? null, card.nation, rebels, mid);
  },
});

/** links(tables) -> Map state -> state indices joined by a leg (any mode): which states can rise together. */
const linkCache = new WeakMap();
function links(tables) {
  let c = linkCache.get(tables);
  if (c) return c;
  c = new Map();
  for (const r of tables.legs?.rows ?? []) {
    const a = tables.states.index.get(r.from), b = tables.states.index.get(r.to);
    if (a === undefined || b === undefined) continue;
    if (!c.has(a)) c.set(a, new Set()); if (!c.has(b)) c.set(b, new Set());
    c.get(a).add(b); c.get(b).add(a);
  }
  linkCache.set(tables, c);
  return c;
}

/**
 * risingStates(world, tables, n, m, rebels) -> the states that rise (CIVIL_WAR_UPRISING_STATES_*): count = round(1.5 x Support x states),
 * at least 1, at most 75% of the nation's states; chosen one by one by the rebel groups' local clout x (1 + number of states
 * already chosen next to it) (CIVIL_WAR_UPRISING_STATE_CONNECTIONS_FACTOR 1.0); ties go to the lower index (no random draw).
 */
export function risingStates(world, tables, n, m, rebels) {
  const P = world.politics, own = [];
  for (let s = 0; s < world.dims.nStates; s++) if (world.states.nation[s] === n) own.push(s);
  if (!own.length) return [];
  const count = clamp(Math.round(CW.STATES_PER_SUPPORT * m.support * own.length), 1, Math.max(1, Math.floor(CW.MAX_STATES * own.length)));
  const local = (s) => { let a = 0, t = 0; for (let g = 0; g < NG; g++) { t += P.weightS[s * NG + g]; if (rebels.includes(g)) a += P.weightS[s * NG + g]; } return t > 0 ? a / t : 0; };
  const L2 = links(tables), chosen = [];
  while (chosen.length < count) {
    let best = -1, bs = -1;
    for (const s of own) {
      if (chosen.includes(s)) continue;
      let nb = 0; for (const x of L2.get(s) ?? []) if (chosen.includes(x)) nb++;
      const sc = local(s) * (1 + nb);
      if (sc > bs + 1e-12) { bs = sc; best = s; }
    }
    chosen.push(best);
  }
  return chosen;
}

/** revolutionStart(ctx, n, m, rebels): the radicals of the rebel groups' members become neutral (REVOLUTION_START_REBEL_IG_RADICALS_REDUCED_PERCENTAGE); the rising states are recorded. */
function revolutionStart(ctx, n, m, rebels) {
  const { world, tables } = ctx, PI = profInfo(tables), M = ensureMov(world);
  reduceRadicals(ctx, n, (p) => CW.START_RADICALS * memberShare(world, PI, n, p, rebels));
  const states = risingStates(world, tables, n, m, rebels);
  (M.uprising ??= [])[n] = { movement: m.typeId, states, week: world.week };
  return states;
}

/** rebelsOf(m) -> the interest groups the movement influences, else those it is supported by, else its strongest supporter. */
export function rebelsOf(m) {
  if (m.influences?.length) return [...m.influences];
  if (m.supports?.length) return [...m.supports];
  let top = 0; for (let g = 1; g < NG; g++) if (m.igSupport[g] > m.igSupport[top]) top = g;
  return [top];
}

/** organising(world, n) -> the nation's revolution record { id, typeId, progress, last } or null (UI: organising progress). */
export const organising = (world, n) => world.politics?.mov?.rev?.[n] ?? null;

/**
 * updateRevolution(ctx, pin, n): month-end step. A movement at Activism >= 0.75 starts organising (alert); checkpoints every
 * 8 weeks move progress towards Activism by at most +0.25 / -0.10; it stops and resets when the movement is gone or Activism < 0.5;
 * progress 1.0 and Activism 1.0 fire the situation unless week < revCool.
 */
export function updateRevolution(ctx, pin, n) {
  const { world, tables } = ctx, P = world.politics, week = world.week, M = ensureMov(world);
  if (!M || !movTable(tables).rows.length) return;
  let R = M.rev[n], m = R ? M.list.find((x) => x.id === R.id) : null;
  if (R && (!m || m.activism < CW.KEEP_ORGANISING)) {
    reasonRev(ctx, n, 'organising_stopped', R.progress, [{ factor: m ? 'activism' : 'disbanded', value: m ? m.activism : 1 }]);
    M.rev[n] = R = null; P.rev[n] = 0; m = null;
  }
  if (!R) {
    const top = movementsOf(world, n).filter((x) => x.activism >= CW.MIN_PROGRESSION).sort((a, b) => b.activism - a.activism || a.id - b.id)[0];
    if (!top) return;
    m = top; M.rev[n] = R = { id: m.id, typeId: m.typeId, progress: 0, last: week };
    ctx.alert({ kind: 'revolution-brewing', nation: nid(tables, n), movement: m.typeId });
    reasonRev(ctx, n, 'brewing', m.activism, [{ factor: 'activism', value: m.activism }, { factor: 'support', value: m.support }]);
  }
  while (week - R.last >= CW.CHECK_WEEKS) {
    R.last += CW.CHECK_WEEKS;
    R.progress = clamp(R.progress + clamp(m.activism - R.progress, -CW.DECAY, CW.MAX_STEP), 0, 1);   // towards Activism, never past it
  }
  P.rev[n] = Math.round(R.progress * 100);
  if (R.progress >= 1 && m.activism >= CW.MIN_START && week >= P.revCool[n]) {
    const rebels = rebelsOf(m);
    P.revCool[n] = week + REV.COOL;
    const states = revolutionStart(ctx, n, m, rebels);
    ctx.alert({ kind: 'revolution', nation: nid(tables, n), movement: m.typeId });
    reasonRev(ctx, n, 'revolution', m.support, [{ factor: 'activism', value: m.activism }, { factor: 'support', value: m.support }, { factor: 'states', value: states.length }]);
    openCard(ctx, { event: 'L11', nation: n, unit: { rebels, movement: m.id, typeId: m.typeId, states }, kind: 'situation' });
    M.rev[n] = null; P.rev[n] = 0;
  }
}
