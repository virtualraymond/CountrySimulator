// Design: unrest-diplomacy. V3 taxation laws set five national packages. Ledger has
// separate sliders: the highest active equivalent band sets political pressure.
// Land and duties use V3 rates, head and income use fractions of Ledger's caps.
import { RATE, TAX, N_TAX } from '../fiscal/consts.js';

export const TAX_NAMES = ['Very low', 'Low', 'Medium', 'High', 'Very high'];
export const TAX_LEGITIMACY = [10, 5, 0, -10, -20];
const expectation = { lower: [-1,-.5,0,1.5,3], middle: [-2,-1,0,2.5,5], upper: [-3,-1.5,0,3.5,7] };
export function taxExpectation(tier, stratum) {
  return (expectation[stratum] ?? expectation.lower)[tier] ?? 0;
}

export function pressure(world, n) {
  const F = world.fiscal;
  if (!F?.on || n < 0) return 2;
  const on = t => F.on[n*N_TAX+t];
  const rate = t => on(t) ? F.rate[n*N_TAX+t] : 0;
  let level = Math.max(rate(TAX.HEAD)/RATE.MAX[TAX.HEAD], rate(TAX.LAND));
  if (on(TAX.INCOME)) for (let i=0;i<3;i++)
    level = Math.max(level, F.band[n*3+i]/RATE.BAND_MAX[i]);
  // Nearest V3 land level (.40, .55, .70, .85, 1), dividend and consumption levels.
  let tier = [.475,.625,.775,.925].filter(x => level >= x).length;
  tier = Math.max(tier, [.0375,.075,.125,.175].filter(x => rate(TAX.PROFIT) >= x).length);
  if (on(TAX.DUTY)) {
    let sum=0, count=0;
    for (let i=0;i<world.dims.nGoods;i++) {
      const d = F.duty[n*world.dims.nGoods+i];
      if (d > 0) { sum+=d; count++; }
    }
    if (count) tier = Math.max(tier, [.175,.225,.275,.325].filter(x => sum/count >= x).length);
  }
  return tier;
}

// common/legitimacy_levels: positive toward loyal, negative toward radical.
// The denominator is current IG members, including opposition, never clout.
export function legitimacyGain(points) {
  return points < 50 ? (points-50)*.0006 : points >= 75 ? (points-74)*.0005 : 0;
}
export function movementFactor(points, tier, association, loyal) {
  if (loyal) return points >= 90 ? 1.33 : points >= 75 ? 1.25 : 1;
  return 1 + (points < 25 ? .5 : points < 50 ? .25 : 0)
    + ([-.2,-.1,0,.5,1][tier] ?? 0) + ([.25,.10,-.10][association] ?? 0);
}

// A month's movers keep the last observed standard of their origin. Split
// proportionally again on a second move, so a round trip earns nothing.
export function transferMood(P, from, to, count, source, dest) {
  if (!P?.headsPrev || !(count > 0 && source > 0)) return;
  const part = Math.min(1,count/source);
  const origins = P.origins ??= {};
  const outgoing = origins[from] ?? { [from]: P.headsPrev[from] > 0 ? source : 0 };
  const incoming = origins[to] ??= { [to]: P.headsPrev[to] > 0 ? dest : 0 };
  for (const id in outgoing) {
    const moved = outgoing[id]*part;
    incoming[id] = (incoming[id] ?? 0) + moved;
    outgoing[id] -= moved;
  }
  origins[from] = outgoing;
  for (const a of [P.rad,P.loy]) {
    a[to] = (a[to]*dest + a[from]*count)/(dest+count);
    if (count >= source) a[from] = 0;
  }
  const lost = P.fired[from]*part;
  P.fired[from] -= lost;
  P.fired[to] += lost;
  P.headsPrev[from] = Math.max(0,source-count);
  P.headsPrev[to] = dest+count;
}

// Deaths and departures take their share. Newborns and external arrivals
// enter neutral and have no prior standard against which to score a change.
export function resizeMood(P,g,before,after,added=0) {
  if (!P?.headsPrev || !(P.headsPrev[g] > 0)) return;
  const remaining = Math.max(0,after-added);
  const fraction = before > 0 ? remaining/before : 0;
  const origins = P.origins ??= {};
  const row = origins[g] ??= { [g]: before };
  for (const id in row) row[id] *= fraction;
  P.fired[g] *= fraction;
  P.rad[g] *= after > 0 ? remaining/after : 0;
  P.loy[g] *= after > 0 ? remaining/after : 0;
  P.headsPrev[g] = after;
}
