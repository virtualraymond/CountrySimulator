// The Verdict of 1900 (P6-paths spec s.6, verdict.md s.2; D1-D3, D6-D8, D20). Weekly accumulation (step 7), the year
// close at week 51 (step 8) and the score (also at an early end, step 9). Gold values = own currency x nations.par.
// Service goods of the test model (goods kind freight | service) are left out of every goods sum.
//
// Real values (D6, P): base year B = 1850 if recorded, else the first recorded year; Laspeyres price index of nation n
// in year y I = Σ_g q[B,g] x gp[n,y,g]/weeks ÷ Σ_g q[B,g] x pmed[B,g], q = continent made in B (goods with q = 0 drop
// out; denominator 0 -> 1); realVA = va ÷ I, realInc = inc ÷ I, real worker income = wkInc ÷ I (P4 basket index later).
// Windows: last5 = recorded years max(first, Y−4)..Y; base36 = the first recorded year; welfare base = recorded years in
// 1848-1852, else the first min(5, n). Early end: completed years plus the running year if it has >= 13 weeks (its sums
// x 52 ÷ weeks). The early-end rules (Stability 0, total capped at 49) apply to the nation whose game ended.

import * as dmath from '../dmath.js';
import { listServices } from '../state.js';
import { isPublic } from './public.js';
import { END_YEAR, SCORE_FIELDS } from './init.js';
import { goalsOf, goalValue, progressOf, goalPoints, ownedTechs } from './paths.js';

export const BASE_YEAR = 1850;
export const WELFARE_BASE = Object.freeze([1848, 1852]);
export const TECHS_DEFAULT = 124;
export const EARLY_CAP = 49;
export const EARLY_MIN_WEEKS = 13;
export const GRADES = Object.freeze([80, 65, 50, 35]);   // Exemplar of Aurelith, Commended, Respectable, Faltering, else Found Wanting
export const WEIGHTS = Object.freeze({ weight: 0.20, pros: 0.20, welfare: 0.20, knowledge: 0.15, stability: 0.10, destiny: 0.15 });

const LN2 = dmath.log(2), LN21 = dmath.log(2.1);
const log2 = (x) => dmath.log(x) / LN2;
const clamp = (x) => (x < 0 ? 0 : x > 100 ? 100 : x);
const nid = (ctx, n) => ctx.tables.nations.rows[n]?.id ?? n;

const maskCache = new WeakMap();
/** goodsMask(tables) -> U8 per good: 1 = a real good (not a test-model freight / service good). */
export function goodsMask(tables) {
  let m = maskCache.get(tables);
  if (!m) {
    m = Uint8Array.from(tables.goods.rows, (r) => (r.kind === 'freight' || r.kind === 'service' ? 0 : 1));
    maskCache.set(tables, m);
  }
  return m;
}

/** median(values) -> middle value (even count: mean of the middle two); [] -> 0. Pure. */
export function median(values) {
  if (!values.length) return 0;
  const a = [...values].sort((x, y) => x - y), h = a.length >> 1;
  return a.length % 2 ? a[h] : (a[h - 1] + a[h]) / 2;
}

/**
 * measures(raw) -> every part of the six measures and the total (verdict.md s.2). Pure.
 * raw = { s, s0, r, r0, g, wRatio, owned, T = 124, literacy, marks, goalPts, works, early }.
 */
export function measures(raw) {
  const { s = 0, s0 = 0, r = 0, r0 = 0, g = 0, wRatio = 0, owned = 0, T = TECHS_DEFAULT, literacy = 0, marks = 0,
    goalPts = 0, works = 0, early = false } = raw;
  const standing = 100 * Math.min(1, Math.sqrt(Math.max(0, s) / 0.20));
  const wRise = s > 0 ? (s0 > 0 ? clamp(50 + 50 * log2(s / s0)) : 100) : 0;
  const weight = 0.6 * standing + 0.4 * wRise;
  const pLevel = r > 0 ? clamp(50 + 40 * log2(r)) : 0;
  const pRise = r > 0 ? (r0 > 0 ? clamp(50 + 50 * log2(r / r0)) : 100) : 0;
  const pros = 0.6 * pLevel + 0.4 * pRise;
  const growth = g > 0 ? clamp(20 + 80 * dmath.log(g) / LN21) : 0;
  const wLevel = wRatio > 0 ? clamp(50 + 50 * log2(wRatio)) : 0;
  const welfare = 0.6 * growth + 0.4 * wLevel;
  const tree = T > 0 ? clamp((owned / T - 0.40) / 0.50 * 100) : 0;
  const lit = clamp((literacy - 0.15) / 0.75 * 100);
  const knowledge = 0.7 * tree + 0.3 * lit;
  const stability = early ? 0 : clamp(100 - marks);
  const workPts = 12.5 * Math.min(2, Math.max(0, works));
  const destiny = Math.min(100, goalPts + workPts);
  let total = WEIGHTS.weight * weight + WEIGHTS.pros * pros + WEIGHTS.welfare * welfare + WEIGHTS.knowledge * knowledge
    + WEIGHTS.stability * stability + WEIGHTS.destiny * destiny;
  if (early) total = Math.min(EARLY_CAP, total);
  return { share: s, standing, wRise, weight, r, pLevel, pRise, pros, g, growth, wRatio, wLevel, welfare, tree, lit,
    knowledge, stability, goalPts, workPts, destiny, total };
}

/** gradeOf(total) -> 0 Exemplar of Aurelith, 1 Commended, 2 Respectable, 3 Faltering, 4 Found Wanting. Pure. */
export function gradeOf(total) {
  for (let i = 0; i < GRADES.length; i++) if (total >= GRADES[i]) return i;
  return GRADES.length;
}

/** accumulate(ctx): step 7 (s.6.1), weekly. */
export function accumulate(ctx) {
  const { world, tables } = ctx, V = world.verdict, A = V.acc, P = world.progress, F = P.feed, YA = P.yearAcc;
  const { nStates: nS, nNations: nN, nGoods: nG } = world.dims, nSv = V.nSv;
  const nat = world.states.nation, par = (n) => world.nations.par?.[n] || 1;
  const mask = goodsMask(tables);
  const va = new Float64Array(nN);
  for (const bd of world.buildings) {
    const n = nat[bd.state], a = bd.acct;
    if (n < 0 || !a) continue;
    va[n] += isPublic(tables, bd) ? a.wages : a.revenue - a.inputs;
  }
  const states = new Float64Array(nN);
  for (let s = 0; s < nS; s++) if (nat[s] >= 0) states[nat[s]] += 1;
  const price = world.markets.price, madeF = world.flows.made, sold = world.services.sold;
  const gpWeek = new Float64Array(nN * nG);
  for (let s = 0; s < nS; s++) {
    const n = nat[s];
    if (n < 0) continue;
    const pr = par(n);
    for (let g = 0; g < nG; g++) {
      if (!mask[g]) continue;
      const v = price[s * nG + g] * pr;
      A.stateP[s * nG + g] += v;
      gpWeek[n * nG + g] += v;
      A.made[n * nG + g] += madeF[s * nG + g];
    }
    for (let k = 0; k < nSv; k++) A.svcSold[n * nSv + k] += sold[s * nSv + k];
  }
  for (let n = 0; n < nN; n++) {
    const pr = par(n);
    A.va[n] += va[n] * pr;
    A.inc[n] += F.inc[n] * pr;
    A.wkInc[n] += F.wkInc[n] * pr;
    A.workers[n] += F.workers[n];
    A.pop[n] += F.pop[n];
    if (states[n] > 0) for (let g = 0; g < nG; g++) if (mask[g]) A.gp[n * nG + g] += gpWeek[n * nG + g] / states[n];
    YA.unemp[n] += F.unemp[n];
    YA.unrest[n] += F.unrest[n];
    if (F.famineShare[n] > YA.famineMax[n]) YA.famineMax[n] = F.famineShare[n];
  }
  A.weeks += 1;
  YA.weeks += 1;
}

function zeroAcc(world) {
  const A = world.verdict.acc, YA = world.progress.yearAcc;
  for (const k of ['va', 'inc', 'wkInc', 'workers', 'pop', 'stateP', 'gp', 'made', 'svcSold']) A[k].fill(0);
  A.weeks = 0;
  YA.unemp.fill(0); YA.unrest.fill(0); YA.famineMax.fill(0); YA.weeks = 0;
}

/** pmedOf(world, mask, stateP, weeks, g) -> median over the nation-owned states of stateP ÷ weeks. */
function pmedOf(world, stateP, weeks, g) {
  const nS = world.dims.nStates, nG = world.dims.nGoods, nat = world.states.nation, v = [];
  for (let s = 0; s < nS; s++) if (nat[s] >= 0) v.push(stateP[s * nG + g] / weeks);
  return median(v);
}

/**
 * closeYear(ctx): week 51 (step 8, after losses.markYear and paths.yearEnd). Copies acc into slot y (sums; workers and
 * pop as weekly means; unemployment mean), pmed, zeroes acc and yearAcc, then scores every nation unless the scores
 * are frozen. Year 1900: verdict.final = 1, progress.over = { kind: 'verdict', nation: player }.
 */
export function closeYear(ctx) {
  const { world, tables, date } = ctx, V = world.verdict, A = V.acc, P = world.progress, YA = P.yearAcc;
  const { nNations: nN, nGoods: nG } = world.dims, nSv = V.nSv;
  const y = date.year - world.startYear, w = A.weeks;
  if (y >= 0 && y < V.years && w > 0) {
    const mask = goodsMask(tables);
    for (let n = 0; n < nN; n++) {
      const i = y * nN + n;
      V.va[i] = A.va[n]; V.inc[i] = A.inc[n]; V.wkInc[i] = A.wkInc[n];
      V.workers[i] = A.workers[n] / w; V.pop[i] = A.pop[n] / w;
      V.unemp[i] = YA.weeks > 0 ? YA.unemp[n] / YA.weeks : 0;
      V.weeks[i] = w;
    }
    V.gp.set(A.gp, y * nN * nG); V.made.set(A.made, y * nN * nG); V.svcSold.set(A.svcSold, y * nN * nSv);
    for (let g = 0; g < nG; g++) V.pmed[y * nG + g] = mask[g] ? pmedOf(world, A.stateP, w, g) : 0;
    V.rec[y] = 1;
  }
  zeroAcc(world);
  if (P.scored) return;
  score(ctx, { early: false });
  if (date.year >= END_YEAR) {
    V.final = 1;
    P.over ??= { week: world.week, nation: world.setup.player, kind: 'verdict' };
    P.scored = 1;
    ctx.alert({ kind: 'game-over', end: 'verdict', nation: world.setup.player >= 0 ? nid(ctx, world.setup.player) : null });
  }
}

/**
 * yearsView(world, tables, early) -> [{ year, w(n), va(n), inc(n), wk(n), workers(n), pop(n), gp(n, g), made(n, g),
 * pmed(g), sv(n, k) }] in year order: the recorded slots, plus the running year (early end, >= 13 weeks).
 */
function yearsView(world, early) {
  const V = world.verdict, { nNations: nN, nGoods: nG } = world.dims, nSv = V.nSv, out = [];
  for (let y = 0; y < V.years; y++) {
    if (!V.rec[y]) continue;
    out.push({
      year: world.startYear + y,
      w: (n) => V.weeks[y * nN + n], va: (n) => V.va[y * nN + n], inc: (n) => V.inc[y * nN + n], wk: (n) => V.wkInc[y * nN + n],
      workers: (n) => V.workers[y * nN + n], pop: (n) => V.pop[y * nN + n],
      gp: (n, g) => V.gp[(y * nN + n) * nG + g], made: (n, g) => V.made[(y * nN + n) * nG + g],
      pmed: (g) => V.pmed[y * nG + g], sv: (n, k) => V.svcSold[(y * nN + n) * nSv + k],
    });
  }
  const A = V.acc, w = A.weeks;
  if (early && w >= EARLY_MIN_WEEKS) {
    const k = 52 / w, year = world.startYear + Math.floor(world.week / 52);
    const pm = new Float64Array(nG);
    for (let g = 0; g < nG; g++) pm[g] = pmedOf(world, A.stateP, w, g);
    if (!out.length || out.at(-1).year < year) {
      out.push({
        year, w: () => 52, va: (n) => A.va[n] * k, inc: (n) => A.inc[n] * k, wk: (n) => A.wkInc[n] * k,
        workers: (n) => A.workers[n] / w, pop: (n) => A.pop[n] / w,
        gp: (n, g) => A.gp[n * nG + g] * k, made: (n, g) => A.made[n * nG + g] * k,
        pmed: (g) => pm[g], sv: (n, q) => A.svcSold[n * nSv + q] * k,
      });
    }
  }
  return out;
}

/**
 * score(ctx, { early }): s.6.2-6.3 for every nation; writes verdict.<measure>, goal, rank, grade; reason per nation
 * ('verdict', act 'year' | 'early'). early: the running year counts (>= 13 weeks) and the ending nation
 * (progress.over.nation) gets Stability 0 and a total capped at 49; verdict.endLine = "<kind>:<year>".
 */
export function score(ctx, { early = false } = {}) {
  const { world, tables } = ctx, V = world.verdict, P = world.progress;
  const { nNations: nN, nGoods: nG } = world.dims, nSv = V.nSv;
  const mask = goodsMask(tables);
  const ys = yearsView(world, early);
  const endN = early && P.over ? P.over.nation : -1;
  const year = ys.length ? ys.at(-1).year : world.startYear;
  if (early && P.over) V.endLine = `${P.over.kind}:${year}`;

  // real values
  const base = ys.find((v) => v.year === BASE_YEAR) ?? ys[0];
  const q = new Float64Array(nG);
  let den = 0;
  if (base) {
    for (let g = 0; g < nG; g++) {
      if (!mask[g]) continue;
      for (let n = 0; n < nN; n++) q[g] += base.made(n, g);
      den += q[g] * base.pmed(g);
    }
  }
  const index = (v, n) => {
    if (!(den > 0)) return 1;
    const w = v.w(n);
    if (!(w > 0)) return 1;
    let num = 0;
    for (let g = 0; g < nG; g++) if (q[g] > 0) num += q[g] * v.gp(n, g) / w;
    const I = num / den;
    return I > 0 && Number.isFinite(I) ? I : 1;
  };
  const real = ys.map((v) => {
    const r = { va: new Float64Array(nN), inc: new Float64Array(nN), wk: new Float64Array(nN) };
    for (let n = 0; n < nN; n++) {
      const I = index(v, n);
      r.va[n] = v.va(n) / I; r.inc[n] = v.inc(n) / I; r.wk[n] = v.wk(n) / I;
    }
    return r;
  });

  // windows (indices into ys)
  const all = ys.map((_, i) => i);
  const last = ys.length ? ys.at(-1).year : 0, first = ys.length ? ys[0].year : 0;
  const last5 = all.filter((i) => ys[i].year >= Math.max(first, last - 4));
  const base36 = ys.length ? [0] : [];
  let wbase = all.filter((i) => ys[i].year >= WELFARE_BASE[0] && ys[i].year <= WELFARE_BASE[1]);
  if (!wbase.length) wbase = all.slice(0, Math.min(5, all.length));

  const shareOf = (win) => {
    const tot = new Float64Array(nN);
    let sum = 0;
    for (const i of win) for (let n = 0; n < nN; n++) { tot[n] += real[i].va[n]; sum += real[i].va[n]; }
    return Array.from(tot, (t) => (sum > 0 ? t / sum : 0));
  };
  const meanOf = (win, num, den2) => {
    const out = new Float64Array(nN);
    for (let n = 0; n < nN; n++) {
      let t = 0, k = 0;
      for (const i of win) { const d = den2(i, n); if (d > 0) { t += num(i, n) / d; k++; } }
      out[n] = k ? t / k : 0;
    }
    return out;
  };
  const ratioToMedian = (vals, has) => {
    const med = median(vals.filter((_, n) => has[n]));
    return Array.from(vals, (v) => (med > 0 ? v / med : 0));
  };
  const iph = (win) => meanOf(win, (i, n) => real[i].inc[n], (i, n) => ys[i].pop(n));
  const wri = (win) => meanOf(win, (i, n) => real[i].wk[n], (i, n) => ys[i].workers(n));
  const hasPop = (win) => Array.from({ length: nN }, (_, n) => win.some((i) => ys[i].pop(n) > 0));
  const hasWk = (win) => Array.from({ length: nN }, (_, n) => win.some((i) => ys[i].workers(n) > 0));

  const s = shareOf(last5), s0 = shareOf(base36);
  const r = ratioToMedian(iph(last5), hasPop(last5)), r0 = ratioToMedian(iph(base36), hasPop(base36));
  const wriL = wri(last5), wriB = wri(wbase);
  const wRatio = ratioToMedian(wriL, hasWk(last5));
  const gW = Array.from(wriL, (v, n) => (wriB[n] > 0 ? v / wriB[n] : 1));

  // Destiny goals: window helpers
  const serviceIds = listServices(tables).map((x) => x.id);
  const win = {
    serviceIds,
    madeShare: (n, g) => {
      let a = 0, t = 0;
      for (const i of last5) for (let m = 0; m < nN; m++) { const x = ys[i].made(m, g); t += x; if (m === n) a += x; }
      return t > 0 ? a / t : 0;
    },
    svcShare: (n, k) => {
      let a = 0, t = 0;
      for (const i of last5) for (let m = 0; m < nN; m++) { const x = ys[i].sv(m, k); t += x; if (m === n) a += x; }
      return t > 0 ? a / t : 0;
    },
    popRatio: (n) => (ys.length && ys[0].pop(n) > 0 ? ys.at(-1).pop(n) / ys[0].pop(n) : 0),
    wageG: (n) => gW[n],
  };
  void nSv;

  const T = tables.techs?.rows.length || TECHS_DEFAULT;
  const F = P.feed;
  for (let n = 0; n < nN; n++) {
    const goals = goalsOf(world, tables, n);
    let goalPts = 0;
    for (let i = 0; i < 3; i++) {
      const goal = goals[i];
      const p = goal ? progressOf(goalValue(ctx, n, goal, win), goal.x, goal.kind) : 0;
      V.goal[n * 3 + i] = p;
      if (goal) goalPts += goalPoints(p);
    }
    const m = measures({ s: s[n], s0: s0[n], r: r[n], r0: r0[n], g: gW[n], wRatio: wRatio[n], owned: ownedTechs(world, tables, n),
      T, literacy: F.literacy[n], marks: P.marks[n], goalPts, works: F.greatWorks[n], early: n === endN });
    for (const k of SCORE_FIELDS) V[k][n] = m[k];
    V.grade[n] = gradeOf(m.total);
    const parts = [['weight', m.weight], ['prosperity', m.pros], ['welfare', m.welfare], ['knowledge', m.knowledge],
      ['stability', m.stability], ['destiny', m.destiny]].sort((a, b) => b[1] - a[1]);
    ctx.reason({ kind: 'verdict', actor: { type: 'nation', id: nid(ctx, n) }, act: early ? 'early' : 'year', amount: m.total,
      because: parts.map(([factor, value]) => ({ factor, value })) });
  }
  // P10 final check: only playable nations are ranked; the `unclaimed` pseudo-nation (P8 s.4.1, playable: false) gets
  // rank 0 (= not ranked), so "rank k of N" counts real nations only.
  const playable = (n) => tables.nations?.rows?.[n]?.playable !== false;
  const order = Array.from({ length: nN }, (_, n) => n).filter(playable).sort((a, b) => V.total[b] - V.total[a] || a - b);
  for (let n = 0; n < nN; n++) if (!playable(n)) V.rank[n] = 0;
  order.forEach((n, i) => { V.rank[n] = i + 1; });
}
