// Feeds (P6-paths spec s.2.1, R6 / R7 / R28): copy the values progress reads from other packages into progress.feed,
// once a week (step 1 of runProgress). A source that does not exist yet leaves the field as it is (scenarios set it);
// a field pinned by a scenario (progress.pin[field][n] = 1) is never overwritten. All values per nation.
//
//   unemp       people.unemployment(world, n)                                        (P4 façade; stub: P5-budget stand-in)
//   unrest      world.politics.unrest: per nation, or per state weighted by heads   (P5-politics; absent: left)
//   literacy    heads-weighted people.literacy over the nation's states x professions (P4-pop, R6)
//   pop         Σ people.stateSums(world).heads[s] x 1000 (people; heads in thousands, R1)
//   workers     Σ people.labourForce(world, s) x 1000
//   wkInc       Σ acct.wages of the nation's non-public buildings (stand-in until P4 gives worker income)
//   inc         Σ (acct.revenue − acct.inputs) of non-public buildings + Σ acct.wages of public ones (s.6.1, D8)
//   spendWeek   flows.treasuryOut[n] (wave 0, R28)
//   famineShare Σ people in groups in famine (people.famineHeads) ÷ Σ heads (Raymond 18 Dec 2026: was every person of a state in famine)
//   greatWorks  world.fiscal.greatWorks[n] (P5; absent: left)
// spendRing (13 weeks) gets spendWeek; spend13[n] = mean over the weeks recorded so far.

import * as people from '../people.js';
import { isPublic } from './public.js';

const set = (P, field, n, v) => { if (!P.pin[field][n]) P.feed[field][n] = v; };

export function weekly(ctx) {
  const { world, tables } = ctx, P = world.progress, F = P.feed;
  const nN = world.dims.nNations, nS = world.dims.nStates, nat = world.states.nation;
  const sums = people.stateSums(world), heads = sums.heads;
  const nP = people.nProf(tables);

  const pop = new Float64Array(nN), workers = new Float64Array(nN), fam = new Float64Array(nN);
  const litW = new Float64Array(nN), litSum = new Float64Array(nN), litS = new Float64Array(nN), litSN = new Float64Array(nN);
  for (let s = 0; s < nS; s++) {
    const n = nat[s];
    if (n < 0) continue;
    pop[n] += heads[s];
    workers[n] += people.labourForce(world, s);
    fam[n] += people.famineHeads(world, s);
    for (let p = 0; p < nP; p++) {
      const h = people.heads(world, s, p);
      if (h > 0) { litW[n] += h; litSum[n] += h * people.literacy(world, s, p); }
    }
    litS[n] += heads[s] * people.literacy(world, s, 0); litSN[n] += heads[s];
  }
  const wk = new Float64Array(nN), inc = new Float64Array(nN);
  for (const bd of world.buildings) {
    const n = nat[bd.state], a = bd.acct;
    if (n < 0 || !a) continue;
    if (isPublic(tables, bd)) inc[n] += a.wages;
    else { wk[n] += a.wages; inc[n] += a.revenue - a.inputs; }
  }
  const unrest = world.politics?.unrest;
  const out = world.flows.treasuryOut;
  const works = world.fiscal?.greatWorks;
  for (let n = 0; n < nN; n++) {
    set(P, 'unemp', n, people.unemployment(world, n));
    if (litW[n] > 0) set(P, 'literacy', n, litSum[n] / litW[n]);
    else if (litSN[n] > 0) set(P, 'literacy', n, litS[n] / litSN[n]);
    set(P, 'pop', n, pop[n] * 1000);
    set(P, 'workers', n, workers[n] * 1000);
    set(P, 'wkInc', n, wk[n]);
    set(P, 'inc', n, inc[n]);
    if (out) set(P, 'spendWeek', n, out[n]);
    set(P, 'famineShare', n, pop[n] > 0 ? fam[n] / pop[n] : 0);
    if (works) set(P, 'greatWorks', n, works[n]);
  }
  if (unrest && (unrest.length === nN || unrest.length === nS)) {
    if (unrest.length === nN) for (let n = 0; n < nN; n++) set(P, 'unrest', n, unrest[n]);
    else {
      const w = new Float64Array(nN), u = new Float64Array(nN);
      for (let s = 0; s < nS; s++) if (nat[s] >= 0) { w[nat[s]] += heads[s]; u[nat[s]] += heads[s] * unrest[s]; }
      for (let n = 0; n < nN; n++) if (w[n] > 0) set(P, 'unrest', n, u[n] / w[n]);
    }
  }
  // 13-week spending ring (Collapse and regime-danger tests)
  const slot = world.week % 13;
  P.spendWeeks = Math.min(13, P.spendWeeks + 1);
  for (let n = 0; n < nN; n++) {
    P.spendRing[n * 13 + slot] = F.spendWeek[n];
    let t = 0;
    for (let k = 0; k < 13; k++) t += P.spendRing[n * 13 + k];
    P.spend13[n] = t / P.spendWeeks;
  }
}
