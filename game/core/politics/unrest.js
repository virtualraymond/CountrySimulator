// Turmoil from radicals and loyalists (Victoria 3 pops; design/unrest-diplomacy.md). Every population group g = s x nP + p
// (state x profession) keeps two shares of its people, rad[g] and loy[g]; the rest are neutral. A loyalist must become
// neutral before radical, and the other way round: a push x toward radical first turns min(loy, x) of loyalists neutral,
// the rest turns neutral people radical (never more than there are); a push toward loyal is the mirror.
// Monthly causes use V3 points and the current profession. A move carries the
// old standard until the next comparison. Flows are state percentage points
// at month end, history records people (in thousands) each week.
import { foodBonus } from '../pop/starve.js';
import { legitimacyGain } from './loyalty.js';
import { NG, NLG, L, REF, UNREST, CLS, NCLS, clamp } from './consts.js';
import { profInfo } from './inputs.js';
import * as people from '../people.js';
import { reliefJobless } from '../fiscal/socialSecurity.js';

/** Reasons of the month's gains, in the order of politics.gainR / gainL. */
export const SRC_R = Object.freeze(['sol_fall', 'below_expected', 'hunger', 'fired', 'events', 'cooled', 'diluted', 'legitimacy', 'movements', 'moves', 'revolution']);
export const SRC_L = Object.freeze(['sol_rise', 'events', 'turned', 'diluted', 'legitimacy', 'movements', 'moves']);

/** breadFlags(world, tables, pin) -> U8 nS: grain price now > 1.4 x mean of grainRing[s] (60 months); fix.bread overrides. */
export function breadFlags(world, tables, pin) {
  const P = world.politics, nS = world.dims.nStates, out = new Uint8Array(nS);
  const gi = tables.goods.index.get('grain') ?? -1;
  for (let s = 0; s < nS; s++) {
    if (pin.bread[s] >= 0) { out[s] = pin.bread[s]; continue; }
    if (gi < 0) continue;
    let m = 0;
    for (let k = 0; k < UNREST.GRAIN_RING; k++) m += P.grainRing[s * UNREST.GRAIN_RING + k];
    m /= UNREST.GRAIN_RING;
    out[s] = world.markets.price[s * world.dims.nGoods + gi] > UNREST.BREAD_RATIO * m ? 1 : 0;
  }
  return out;
}

/** ensureTurmoil(P, nS, nP): the radical / loyalist arrays (new game, and a save made before them). */
export function ensureTurmoil(P, nS, nP) {
  const g = nS * nP, mk = (k, n) => { if (!(P[k] instanceof Float64Array) || P[k].length !== n) P[k] = new Float64Array(n); };
  mk('rad', g); mk('loy', g); mk('solPrev', g); mk('headsPrev', g); mk('fired', g);
  mk('loyal', nS); mk('gainR', nS * SRC_R.length); mk('gainL', nS * SRC_L.length); mk('evAcc', nS * 4);
  mk('unrest', nS);
  mk('eventsByHead', nS*4); mk('movementAcc', nS*4); mk('revAcc', nS); mk('monthHeads', nS);
  mk('expected', g);
  mk('previousMood', nS*2);
  mk('moodHistory', nS*53*2);

  for (const k of ['turmoilTax', 'buildMult', 'pullMult']) {
    if (!(P[k] instanceof Float64Array) || P[k].length !== nS) P[k] = new Float64Array(nS).fill(1);
  }
}

// A full year of weekly changes needs both endpoints.
export function recordMood(world, week) {
  const P = world.politics, H = world.households;
  if (!P?.rad || !H?.heads) return;
  const ns = world.dims.nStates, np = H.heads.length/ns;
  if (!P.moodHistory) ensureTurmoil(P,ns,np);
  const first = P.historyStart == null;
  if (first) P.historyStart = week;
  for (let s=0;s<ns;s++) {
    const j = 2*(53*s + week%53);
    let r=0,l=0;
    for (let g=s*np;g<(s+1)*np;g++) {
      const h = H.heads[g];
      if (first && !P.headsPrev[g]) {
        P.headsPrev[g]=h;
        P.solPrev[g]=people.solOf(world,g);
      }
      r+=h*P.rad[g]; l+=h*P.loy[g];
    }
    P.moodHistory[j]=r; P.moodHistory[j+1]=l;
    if (first) { P.previousMood[2*s]=r; P.previousMood[2*s+1]=l; }
  }
}

/** pushGroup(R, Lo, g, x, toRad) -> [gain, lost]: x people of group g toward radical (toRad) or loyal; gain = added to the target, lost = taken from the other side. */
export function pushGroup(R, Lo, g, x, toRad) {
  if (!(x > 0)) return [0, 0];
  const A = toRad ? Lo : R, B = toRad ? R : Lo;       // A: the opposite side (made neutral first), B: the target
  const lost = Math.min(A[g], x);
  A[g] -= lost;
  const gain = Math.min(x - lost, Math.max(0, 1 - R[g] - Lo[g]));
  B[g] += gain;
  return [gain, lost];
}

/** turmoilLevel(u) -> 0..3: how many of 25 / 50 / 75 the turmoil has reached. */
export function turmoilLevel(u) { let k = 0; for (const c of UNREST.CROSS) if (u >= c) k++; return k; }

/** setTurmoilFx(P, s): turmoilTax / buildMult / pullMult of state s from its turmoil. */
export function setTurmoilFx(P, s) {
  const k = turmoilLevel(P.unrest[s]);
  const reduce = x => x + (1-x) * (P.policeRelief?.[s] ?? 0);
  P.turmoilTax[s] = k ? reduce(UNREST.TAX[k - 1]) : 1;
  P.buildMult[s] = k ? reduce(UNREST.BUILD[k - 1]) : 1;
  P.pullMult[s] = k ? reduce(UNREST.PULL[k - 1]) : 1;
}

/** hungerRule(f) -> { rate, cap } for a fed share f, or null from 0.4 up. Linear between the rows of UNREST.HUNGER. */
export function hungerRule(f) {
  const H = UNREST.HUNGER;
  if (!(f < H[H.length - 1][0])) return null;
  let k = 0;
  while (k + 2 < H.length && f >= H[k + 1][0]) k++;
  const [f0, r0, c0] = H[k], [f1, r1, c1] = H[k + 1], t = (Math.max(0, f) - f0) / (f1 - f0);
  return { rate: r0 + (r1 - r0) * t, cap: c0 + (c1 - c0) * t };
}

/** solImpact(solV3, peasant) -> the radical / loyal share moved per V3 point of living-standard change. */
export function solImpact(solV3, peasant) {
  const t = clamp((solV3 - UNREST.DAMP_FROM) / (UNREST.DAMP_TO - UNREST.DAMP_FROM), 0, 1);
  return (peasant ? UNREST.IMPACT_PEASANT : UNREST.IMPACT) / (1 + UNREST.DAMP_MAX * t);
}

/** stateShares(P, s, w, nP) -> sets P.unrest[s] / P.loyal[s] from the group shares weighted by w (array nS x nP or null = headsPrev; equal when empty). */
function stateShares(P, s, nP, w) {
  const W = w ?? P.headsPrev;
  let h = 0, r = 0, l = 0;
  for (let p = 0; p < nP; p++) { const g = s * nP + p, x = W[g] > 0 ? W[g] : 0; h += x; r += x * P.rad[g]; l += x * P.loy[g]; }
  if (!(h > 0)) { r = 0; l = 0; for (let p = 0; p < nP; p++) { r += P.rad[s * nP + p]; l += P.loy[s * nP + p]; } h = nP; }
  P.unrest[s] = clamp(100 * r / h, 0, 100); P.loyal[s] = clamp(100 * l / h, 0, 100);
  setTurmoilFx(P, s);
}

/**
 * addUnrest(P, s, d): a one-off event. |d| / 100 of every group of state s is pushed toward radical (d > 0) or loyal (d < 0)
 * at once (laws multiply nothing); turmoil, loyalists and the turmoil effects follow.
 */
export function addUnrest(P, s, d, fractions = null) {
  if (!P?.unrest || !d) return;
  const nS = P.unrest.length;
  if (!P.rad || P.rad.length % nS) ensureTurmoil(P, nS, P.lit0.length / nS);
  const nP = P.rad.length / nS, x = Math.abs(d) / 100, toRad = d > 0;
  let h = 0;
  for (let p = 0; p < nP; p++) h += P.headsPrev[s * nP + p];
  for (let p = 0; p < nP; p++) {
    const g = s * nP + p, w = h > 0 ? P.headsPrev[g] / h : 1 / nP;
    const [gain, lost] = pushGroup(P.rad, P.loy, g, x * (fractions?.[p] ?? 1), toRad);
    if (P.historyStart != null && P.eventsByHead) {
      P.eventsByHead[s*4+(toRad ? 0 : 2)] += P.headsPrev[g]*gain;
      P.eventsByHead[s*4+(toRad ? 3 : 1)] += P.headsPrev[g]*lost;
    } else if (toRad) { P.evAcc[s * 4] += 100 * w * gain; P.evAcc[s * 4 + 3] += 100 * w * lost; }
    else { P.evAcc[s * 4 + 2] += 100 * w * gain; P.evAcc[s * 4 + 1] += 100 * w * lost; }
  }
  stateShares(P, s, nP, null);
}

/**
 * updateUnrest(ctx, pin, w, bread): the month's pushes for every group, then turmoil, loyalists and effects per state;
 * reasons on crossing 25 / 50 / 75 name the largest sources.
 */
export function updateUnrest(ctx, pin, w, bread) {
  const { world, tables } = ctx, P = world.politics, nS = world.dims.nStates, nP = pin.nP;
  const PI = profInfo(tables), peasant = PI.cottagers;
  ensureTurmoil(P, nS, nP);
  const R = P.rad, Lo = P.loy, prior = P.solPrev.slice();
  P.expected.set(pin.expected);
  const members = ctx.scratch?.localSupport;
  for (let s = 0; s < nS; s++) {
    const n = world.states.nation[s];
    if (n < 0) continue;
    const relief = reliefJobless(world,n), rate = P.governance?.[n] === 4 ? 0 : legitimacyGain(P.legitimacy?.[n] ?? 50);
    let Hs = 0;
    for (let p = 0; p < nP; p++) Hs += pin.heads[s * nP + p];
    const gr = P.gainR.subarray(s * SRC_R.length, (s + 1) * SRC_R.length), gl = P.gainL.subarray(s * SRC_L.length, (s + 1) * SRC_L.length);
    gr.fill(0); gl.fill(0);
    // events since the last month: evAcc = [radicals gained, radicals cooled, loyalists gained, loyalists turned]
    gr[4] = P.evAcc[s * 4]; gr[5] = -P.evAcc[s * 4 + 1]; gl[1] = P.evAcc[s * 4 + 2]; gl[2] = -P.evAcc[s * 4 + 3];
    P.evAcc.fill(0, s * 4, s * 4 + 4);
    const scale = Hs > 0 ? 100/Hs : 0;
    P.monthHeads[s] = Hs;
    gr[4] += P.eventsByHead[4*s]*scale; gr[5] -= P.eventsByHead[4*s+1]*scale;
    gl[1] += P.eventsByHead[4*s+2]*scale; gl[2] -= P.eventsByHead[4*s+3]*scale;
    P.eventsByHead.fill(0,4*s,4*s+4);
    gr[8] = P.movementAcc[s*4]*scale;
    gr[5] -= P.movementAcc[s*4+1]*scale;
    gl[5] = P.movementAcc[s*4+2]*scale;
    gl[2] -= P.movementAcc[s*4+3]*scale;
    gr[10] = -P.revAcc[s]*scale;
    P.revAcc[s]=0;
    P.movementAcc.fill(0,s*4,s*4+4);
    const u0 = P.unrest[s];
    for (let p = 0; p < nP; p++) {
      const g = s * nP + p, h = pin.heads[g], wt = Hs > 0 ? 100 * h / Hs : 0;
      const toR = (src, x) => { const [a, b] = pushGroup(R, Lo, g, x, true); gr[src] += wt * a; gl[2] -= wt * b; };
      // 6. growth dilutes (newcomers are neutral)
      const hp = P.headsPrev[g], seen = hp > 0;
      if (hp > 0 && h > hp) { const k = h / hp; gr[6] -= wt * R[g] * (1 - 1 / k); gl[3] -= wt * Lo[g] * (1 - 1 / k); R[g] /= k; Lo[g] /= k; }
      P.headsPrev[g] = h;
      const sol = people.solOf(world, g);
      const toL = (src,x) => {
        const [gain,lost] = pushGroup(R,Lo,g,x,false);
        gl[src] += wt*gain; gr[5] -= wt*lost;
      };
      if (h > 0 && seen) {
        const impact = solImpact(sol,p === peasant);
        const compare = (origin,share) => {
          const d = (sol-prior[origin])*impact*share;
          if (d < 0) toR(origin === g ? 0 : 9,-d);
          if (d > 0) toL(origin === g ? 0 : 6,d);
        };
        const row = P.origins?.[g];
        if (row) for (const id in row) compare(+id,row[id]/h);
        else compare(g,Math.min(hp/h,1));
      }
      P.solPrev[g] = sol;
      if (!(h > 0)) { P.fired[g] = R[g] = Lo[g] = 0; continue; }
      if (members && rate) {
        let share=0;
        for (let i=0;i<NG;i++) share+=members[g*NG+i];
        if (rate > 0) toL(4,rate*share);
        else toR(7,-rate*share);
      }
      const gap = Math.max(0,pin.expected[g]-sol), cap = UNREST.BELOW_CAP*gap;
      if (R[g] < cap) toR(1,Math.min(UNREST.BELOW_RATE*gap,cap-R[g]));
      // 3. hunger
      const fE = world.households?.fE ? world.households.fE[g] : 1, hr = hungerRule(fE + foodBonus(world,n));
      if (hr && R[g] < hr.cap) toR(2, Math.min(hr.rate, hr.cap - R[g]));
      // 4. job loss
      if (P.fired[g] > 0) { toR(3, UNREST.FIRED * P.fired[g] / h * relief); P.fired[g] = 0; }
    }
    stateShares(P, s, nP, pin.heads);
    // Net people carried in or out by migration and deaths. Dilution changes
    // percentages, never the number of people who already hold a view.
    if (P.historyStart != null) {
      gr[6] = 0; gl[3] = 0;
      const r = P.unrest[s]*Hs/100, l = P.loyal[s]*Hs/100;
      gr[6] = (r-P.previousMood[2*s])*scale-gr.reduce((a,b)=>a+b,0);
      gl[3] = (l-P.previousMood[2*s+1])*scale-gl.reduce((a,b)=>a+b,0);
      P.previousMood[2*s]=r; P.previousMood[2*s+1]=l;
    }
    const u = P.unrest[s];
    if (!Number.isNaN(pin.unrestFix[s])) {
      const v = clamp(pin.unrestFix[s], 0, 100) / 100;
      for (let p = 0; p < nP; p++) { R[s * nP + p] = v; Lo[s * nP + p] = 0; }
      stateShares(P, s, nP, pin.heads);
    }
    for (const c of UNREST.CROSS) {
      if ((u0 < c) === (P.unrest[s] < c)) continue;
      const terms = SRC_R.map((f, i) => [f, gr[i]]).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([factor, value]) => ({ factor, value }));
      ctx.reason({ kind: 'unrest', actor: { type: 'state', id: tables.states.rows[s].id }, act: P.unrest[s] > u0 ? 'rise' : 'fall',
        amount: P.unrest[s], because: terms });
    }
  }
  P.origins = {};
}

/**
 * composeOut(world, tables): outMult[s, c] = smoke (works) x mood factors x live mods; strikes set works and mines
 * to 0; offerMult[s, c] = mood offer factor x live mods. Both clamped to 0..1.2 (ranges check). Turmoil costs no output.
 */
export function composeOut(world, tables) {
  const P = world.politics, nS = world.dims.nStates, week = world.week;
  for (let s = 0; s < nS; s++) {
    const n = world.states.nation[s];
    for (let c = 0; c < NCLS; c++) {
      let o = 1, f = 1;
      if (n >= 0) {
        if (c === CLS.WORKS) o *= world.lawFx?.smokeWorks?.[n] ?? 1;
        o *= P.moodOut[n * 4 + c];
        f *= P.moodOffer[n * 4 + c];
      }
      for (const m of P.mods) {
        if (m.until <= week || (m.nation !== n) || (m.state !== -1 && m.state !== s) || (m.cls !== -1 && m.cls !== c)) continue;
        if (m.field === 'outMult') o *= m.mult;
        else if (m.field === 'offerMult') f *= m.mult;
      }
      P.outMult[s * NCLS + c] = clamp(o, 0, 1.2);
      P.offerMult[s * NCLS + c] = clamp(f, 0, 1.2);
    }
  }
  for (const st of P.strikes) {
    if (st.until <= week) continue;
    P.outMult[st.state * NCLS + CLS.WORKS] = 0;
    P.outMult[st.state * NCLS + CLS.MINE] = 0;
  }
}

/** nationUnrest(world, pin, n) -> heads-weighted national unrest. */
export function nationUnrest(world, pin, n) {
  const P = world.politics, nP = pin.nP;
  let u = 0, h = 0;
  for (let s = 0; s < pin.nS; s++) {
    if (world.states.nation[s] !== n) continue;
    let hs = 0;
    for (let p = 0; p < nP; p++) hs += pin.heads[s * nP + p];
    u += hs * P.unrest[s]; h += hs;
  }
  return h > 0 ? u / h : 0;
}

export { profInfo, NLG, L, REF, NG };
