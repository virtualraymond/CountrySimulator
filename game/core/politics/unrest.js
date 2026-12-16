// Unrest (specs/P5-politics.md s.7): per state, monthly. Target T_s from real-wage pressure, joblessness, bread,
// angry groups and timed adds, times the law multiplier; U moves a fifth of the gap a week for the w weeks of the
// month (exactly U += (T - U) x (1 - 0.8^w)). composeOut builds the output and offer multipliers by building class.

import { NG, NLG, L, REF, UNREST, MOOD, CLS, NCLS, clamp } from './consts.js';
import { strOf } from './groups.js';
import { profInfo } from './inputs.js';

const pow = (b, k) => { let r = 1; for (let i = 0; i < k; i++) r *= b; return r; };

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

/** targetParts(world, tables, pin, s, bread) -> { Wg, J, B, A, S, mult, T } (s.7 table). */
export function targetParts(world, tables, pin, s, bread) {
  const P = world.politics, n = world.states.nation[s], nP = pin.nP, week = world.week;
  let hs = 0, short = 0;
  for (let p = 0; p < nP; p++) { const h = pin.heads[s * nP + p]; hs += h; short += h * Math.max(0, 1 - pin.lsr[s * nP + p]); }
  const Wg = hs > 0 ? UNREST.WG * short / hs : 0;
  const relief = world.lawFx?.reliefJobless?.[n] ?? 1;
  const J = Math.max(0, 100 * pin.jobless[s] - UNREST.J_FROM) * relief;
  const B = bread ? UNREST.BREAD : 0;
  let A = 0, wt = 0;
  for (let g = 0; g < NG; g++) wt += P.weightS[s * NG + g];
  if (wt > 0) for (let g = 0; g < NG; g++) if (P.mood[n * NG + g] < 0) A += UNREST.ANGRY * P.weightS[s * NG + g] / wt;
  let S = 0;
  for (const a of P.unrestAdds) if (a.state === s && a.until > week) S += a.add;
  const mult = world.lawFx?.unrestMult?.[n] ?? 1;
  return { Wg, J, B, A, S, mult, T: clamp((Wg + J + B + A + S) * mult, 0, 100) };
}

/** updateUnrest(ctx, pin, w, bread): unrestTarget and unrest for every state; reasons on crossing 35 / 60 / 80. */
export function updateUnrest(ctx, pin, w, bread) {
  const { world, tables } = ctx, P = world.politics, nS = world.dims.nStates;
  const f = 1 - pow(UNREST.STEP, w);
  for (let s = 0; s < nS; s++) {
    const n = world.states.nation[s];
    if (n < 0) continue;
    const t = targetParts(world, tables, pin, s, bread[s]);
    P.unrestTarget[s] = t.T;
    const u0 = P.unrest[s];
    let u;
    if (!Number.isNaN(pin.unrestFix[s])) u = clamp(pin.unrestFix[s], 0, 100);
    else {
      const gap = t.T - u0;
      let d = gap * f;
      if (gap > 0 && P.mood[n * NG + REF] < 0) d = Math.min(gap, d * (1 + MOOD.REF_ANGRY_GAP * strOf(P, n, REF)));
      u = clamp(u0 + d, 0, 100);
    }
    P.unrest[s] = u;
    for (const c of UNREST.CROSS) {
      if ((u0 < c) === (u < c)) continue;
      const terms = [['wages', t.Wg], ['jobless', t.J], ['bread', t.B], ['angry', t.A], ['events', t.S]]
        .sort((a, b) => b[1] - a[1]).slice(0, 3).map(([factor, value]) => ({ factor, value }));
      ctx.reason({ kind: 'unrest', actor: { type: 'state', id: tables.states.rows[s].id }, act: u > u0 ? 'rise' : 'fall',
        amount: u, because: terms });
    }
  }
}

/**
 * composeOut(world, tables): outMult[s, c] = (1 - 0.004 U_s) x smoke (works) x mood factors x live mods; strikes set
 * works and mines to 0; offerMult[s, c] = mood offer factor x live mods. Both clamped to 0..1.2 (ranges check).
 */
export function composeOut(world, tables) {
  const P = world.politics, nS = world.dims.nStates, week = world.week;
  for (let s = 0; s < nS; s++) {
    const n = world.states.nation[s];
    const base = 1 - UNREST.OUT * P.unrest[s];
    for (let c = 0; c < NCLS; c++) {
      let o = base, f = 1;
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

export { profInfo, NLG, L };
