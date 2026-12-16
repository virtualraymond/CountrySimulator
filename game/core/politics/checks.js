// PHASE5_CHECKS additions (specs/P5-politics.md s.14): law-mirror, clout-sum, ranges, one-campaign. Money needs no
// new check: every politics payment is an ordinary pay / hhPayIn / hhPayOut, so the P3 money checks cover it.

import { NG, NLG, MIRROR, NCLS } from './consts.js';

const brk = (world, check, holder, expected, actual) => ({ check, week: world.week, holder, expected, actual });

export const lawMirrorCheck = {
  id: 'law-mirror',
  begin() { return null; },
  end(world, tables) {
    const P = world.politics, out = [];
    if (!P) return out;
    for (let n = 0; n < world.dims.nNations; n++) {
      for (let lg = 0; lg < NLG; lg++) {
        const f = world.nations[MIRROR[lg]];
        if (!f || (lg < 4 && P.syncWeek !== world.week)) continue;   // lg 0-3: P1-P3 fields lead; synced at month end
        const v = P.law[n * NLG + lg];
        if (f[n] !== v) { out.push(brk(world, 'law-mirror', `nation:${tables.nations.rows[n].id} ${MIRROR[lg]}`, v, f[n])); return out; }
      }
      const pf = world.nations.pressFree;
      if (pf && pf[n] !== (P.law[n * NLG + 10] === 2 ? 1 : 0)) out.push(brk(world, 'law-mirror', `nation:${tables.nations.rows[n].id} pressFree`, P.law[n * NLG + 10] === 2 ? 1 : 0, pf[n]));
    }
    return out;
  },
};

export const cloutSumCheck = {
  id: 'clout-sum',
  begin() { return null; },
  end(world, tables) {
    const P = world.politics, out = [];
    if (!P) return out;
    for (let n = 0; n < world.dims.nNations; n++) {
      let t = 0, neg = false;
      for (let g = 0; g < NG; g++) { const c = P.clout[n * NG + g]; t += c; if (!(c >= 0)) neg = true; }
      if (neg || Math.abs(t - 1) > 1e-9) out.push(brk(world, 'clout-sum', `nation:${tables.nations.rows[n].id}`, 1, t));
    }
    return out;
  },
};

export const rangesCheck = {
  id: 'ranges',
  begin() { return null; },
  end(world) {
    const P = world.politics, D = world.diplo, out = [];
    if (!P) return out;
    const bad = (arr, lo, hi, name) => {
      for (let i = 0; i < arr.length; i++) if (!(arr[i] >= lo && arr[i] <= hi)) { out.push(brk(world, 'ranges', `${name}[${i}]`, `${lo}..${hi}`, arr[i])); return; }
    };
    bad(P.approval, -10, 10, 'politics.approval');
    bad(P.unrest, 0, 100, 'politics.unrest');
    bad(P.outMult, 0, 1.2, 'politics.outMult');
    bad(P.offerMult, 0, 1.2, 'politics.offerMult');
    if (D) {
      const nN = world.dims.nNations;
      bad(D.rel, -100, 100, 'diplo.rel');
      for (let a = 0; a < nN; a++) for (let b = 0; b < nN; b++) {
        if (D.rel[a * nN + b] !== D.rel[b * nN + a] || (a === b && D.rel[a * nN + b] !== 0)) {
          out.push(brk(world, 'ranges', `diplo.rel[${a}][${b}]`, 'symmetric, diagonal 0', D.rel[a * nN + b])); return out;
        }
      }
    }
    return out;
  },
};

export const oneCampaignCheck = {
  id: 'one-campaign',
  begin() { return null; },
  end(world, tables) {
    const P = world.politics, out = [];
    if (!P) return out;
    if (P.campaign.length !== world.dims.nNations) out.push(brk(world, 'one-campaign', 'politics.campaign', world.dims.nNations, P.campaign.length));
    P.campaign.forEach((c, n) => {
      if (c && !(c.progress >= 0 && c.progress <= 1)) out.push(brk(world, 'one-campaign', `nation:${tables.nations.rows[n].id}`, '0..1', c.progress));
    });
    return out;
  },
};

export const POLITICS_CHECKS = Object.freeze([lawMirrorCheck, cloutSumCheck, rangesCheck, oneCampaignCheck]);
export { NCLS };
