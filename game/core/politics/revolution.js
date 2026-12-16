// Revolution, the L11 situation (specs/P5-politics.md s.9). Condition at a month end: Σ clout of Angry groups > 0.5
// and heads-weighted national unrest >= 60. rev counts consecutive month ends; alert at 3, fires at 6 unless
// week < revCool. Rebels = the Angry groups. AI: crush if the Squires rule, else concede (P); human: a card.

import { HOOKS } from '../hooks.js';
import * as people from '../people.js';
import { registerEvent, openCard } from '../events/cards.js';
import { G, NG, NLG, L, SQ, REV, CHARTER, clamp } from './consts.js';
import { lawInfo, lawRow, enact, lawOpen, addMemory, addUnrest } from './laws.js';
import { stance, setRuling, drawLeaders } from './groups.js';
import { nationUnrest } from './unrest.js';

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
export function concede(ctx, n, rebels) {
  const { world, tables } = ctx, P = world.politics, info = lawInfo(tables);
  const order = [...rebels].sort((a, b) => P.clout[n * NG + b] - P.clout[n * NG + a] || a - b);
  const moved = new Set();
  let k = 0;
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
}

/** confShock(world, n, d): conf = max(floor, conf + d); floor 20 only outside Panic (s.9 B; P3 helper stand-in). */
export function confShock(world, n, d) {
  const B = world.banks;
  if (!B?.conf) return;
  const floor = B.panic?.[n] === 1 ? 0 : REV.CONF_FLOOR;
  B.conf[n] = Math.max(Math.min(floor, B.conf[n]), B.conf[n] + d);
}

/** crush(ctx, n, rebels): s.9 B. */
export function crush(ctx, n, rebels) {
  const { world } = ctx, P = world.politics, week = world.week;
  confShock(world, n, -REV.CONF);
  HOOKS.mark(ctx, n, 'crushed');                                   // prestige / Stability mark (P6-paths)
  P.mods.push({ nation: n, state: -1, field: 'emigMult', cls: -1, mult: REV.EMIG, until: week + REV.EMIG_WEEKS, code: 'L11' });
  for (const g of rebels) addMemory(P, n, g, REV.MEMORY, REV.MEMORY_WEEKS, week, 'crushed');
  for (let s = 0; s < world.dims.nStates; s++) if (world.states.nation[s] === n) addUnrest(P, s, -REV.UNREST_DROP);
  reasonRev(ctx, n, 'crushed', -REV.CONF, rebels.map((g) => ({ factor: 'rebel', value: G[g] })));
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
export function regimeFalls(ctx, pin, n, rebels) {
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
    if (ch === 'A') concede(ctx, card.nation, rebels);
    else if (ch === 'B') crush(ctx, card.nation, rebels);
    else regimeFalls(ctx, ctx.scratch.politicsPin ?? null, card.nation, rebels);
  },
});

/** updateRevolution(ctx, pin, n): s.9 month-end step. */
export function updateRevolution(ctx, pin, n) {
  const { world, tables } = ctx, P = world.politics, week = world.week;
  const rebels = [];
  let angry = 0;
  for (let g = 0; g < NG; g++) if (P.mood[n * NG + g] < 0) { angry += P.clout[n * NG + g]; rebels.push(g); }
  const u = nationUnrest(world, pin, n);
  const on = angry > REV.ANGRY && u >= REV.UNREST;
  P.rev[n] = on ? clamp(P.rev[n] + 1, 0, 127) : 0;
  if (!on) return;
  if (P.rev[n] === REV.BREW) {
    ctx.alert({ kind: 'revolution-brewing', nation: nid(tables, n) });
    reasonRev(ctx, n, 'brewing', angry, [{ factor: 'angry', value: angry }, { factor: 'unrest', value: u }]);
  }
  if (P.rev[n] >= REV.FIRE && week >= P.revCool[n]) {
    P.rev[n] = 0;
    P.revCool[n] = week + REV.COOL;
    ctx.alert({ kind: 'revolution', nation: nid(tables, n) });
    reasonRev(ctx, n, 'revolution', angry, [{ factor: 'angry', value: angry }, { factor: 'unrest', value: u }]);
    openCard(ctx, { event: 'L11', nation: n, unit: { rebels }, kind: 'situation' });
  }
}
