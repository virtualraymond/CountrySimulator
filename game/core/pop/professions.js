// Profession moves (monthly per state): specs/P4-population.md s.7 (professions.md s.8, labour s.7).
// Movers x are working-age; moveGroup takes the same fraction of the children and 0.25 x that fraction of the old.
// Rates are computed from start-of-step values (order-free), then destination openings scale the requests of the
// rules that need openings (Σ x x PW[q] <= openings_q, pro rata), free land scales D1 / D2, then moves run in dense
// order (state, rule slot). Money: movers x cash per head, HOUSEHOLDS(s,p) -> HOUSEHOLDS(s,q) (moveGroup).

import { POP, NON_WAGE } from './params.js';
import { meta } from './state.js';
import { moveGroup, familyTake } from './move.js';
import { lowerJobs } from './inputs.js';
import { labourParams } from '../labour/params.js';
import { HOLDER } from '../money.js';
import { foundingShare, gentryShare } from '../finance/dividends.js';

import { updateQualifications } from './qualifications.js';
export { capitalistGrowth } from './qualifications.js';

// V3 pm_financial_district_privately_owned: 50 capitalists per level, in thousands.
// Domestic investors hire locally. Foreign holdings hire in the owner's capital.
export function capitalistJobs(world,tables,manors = false) {
  const jobs = new Float64Array(world.dims.nStates);
  for (const b of world.buildings) {
    if (b.plot || b.closed || b.bankHeld || !(b.levels>0)) continue;
    const home = world.states.nation[b.state];
    for (const h of b.shares ?? []) {
      if (h.type!==HOLDER.OWNERS || h.heldBy!=null) continue;
      const s = h.id===home ? b.state : tables.states.index.get(tables.nations.rows[h.id].capital);
      if (s==null) continue;
      // pm_manor_house_privately_owned also employs 50 owners per level.
      const share = gentryShare(b.type,world.nations.econ[h.id]);
      const district = (1-foundingShare(world,b,h.id))*(manors ? share : 1-share);
      jobs[s] += .05*h.lv*district;
    }
  }
  return jobs;
}

/** Land Reform law steps (nations.landReform mirror, P5-politics; test-map default 3 homesteading: no dues, free land open). */
const TENURE = { SERFDOM: 0, TENANT: 1, COMMERCIAL: 2, HOMESTEAD: 3 };
export const MAX_SLOTS = 64;

const slotCache = new WeakMap();
/**
 * slotsOf(tables) -> rule slots [{ rule, from, to, rate, gap, base: 'all'|'lit'|'jobless', open, cond, act, litOne, split }]
 * (profession indices; slots whose professions are missing are left out). Order = table s.7 order.
 */
export function slotsOf(tables) {
  let L = slotCache.get(tables);
  if (L) return L;
  const M = meta(tables);
  const { co, fm, sv, ha, op, me, bk, bu, cl, of, mr, pf, pr, ge } = M;
  L = [];
  const add = (rule, from, to, o) => { if (from >= 0 && to >= 0 && from !== to) L.push({ rule, from, to, act: 'promote', base: 'all', gap: false, open: false, ...o }); };
  // One leave rule (economy-arc.md): a peasant leaves the land only by being hired (labour match), so no rule here moves peasants.
  // The test model has no hiring from the peasant pool, so it keeps the old moves.
  const old = labourParams(tables).test;
  if (old) {
    add('P1', co, fm, { rate: 0.03, gap: true, open: true, cond: 'plot' });
    add('P1', co, ha, { rate: 0.03, gap: true, open: true, cond: 'plot' });
    add('P2', co, sv, { rate: 0.02, gap: true, open: true });
  }
  add('P2', ha, sv, { rate: 0.02, gap: true, open: true });
  if (old) {
    add('P3', ha, op, { rate: 0.02, gap: true, open: true });
    add('P3', ha, fm, { rate: 0.01, gap: true, open: true });      // Farmers come from Peasants (labour match) and Laborers (V3 pop types)
    add('P3', bk, bu, { rate: 0.01, gap: true, base: 'lit', litOne: true, open: true });
    add('P3', mr, bu, { rate: 0.005, gap: true, base: 'lit', litOne: true, open: true });
    add('P3', pf, bu, { rate: 0.005, gap: true, base: 'lit', litOne: true, open: true });
    add('P3', bk, cl, { rate: 0.005, gap: true, base: 'lit', litOne: true, open: true });
    add('P3', pf, cl, { rate: 0.005, gap: true, base: 'lit', litOne: true, open: true });
    add('P3', bu, of, { rate: 0.005, gap: true, base: 'lit', litOne: true, open: true });
    add('P3', mr, of, { rate: 0.005, gap: true, base: 'lit', litOne: true, open: true });
    add('P4', sv, ha, { rate: 0.03, gap: true, open: true });
    add('P4', sv, op, { rate: 0.03, gap: true, open: true });
    add('P5', sv, mr, { rate: 0.003, base: 'lit', litOne: true, open: true, cond: 'savings' });
    add('P6', ha, me, { rate: 0.01, gap: true, base: 'lit', litOne: true, open: true });
    add('P6', op, me, { rate: 0.01, gap: true, base: 'lit', litOne: true, open: true });
    for (const f of [co, sv, ha, op, me]) for (const t of [bk, mr]) add('P7', f, t, { rate: 0.01, gap: true, base: 'lit', litOne: true, open: true });
  }
  // Wage jobs change profession on hire. Ownership jobs clear monthly.
  for (let q=0; q<M.nP; q++) if (q!==co && (!old || [mr,me,ge,pr].includes(q))) {
    add('P9', q, pr, { cond: 'owner' });
    add('P11', q, ge, { cond: 'owner' });
  }
  add('P12', sv, ha, { rate: 0.008 });
  for (let p = 0; p < M.nP; p++) if (!NON_WAGE.includes(M.ids[p]) && p !== sv) add('D1', p, co, { rate: 0.05, base: 'jobless', act: 'demote', cond: 'land' });
  add('D2', sv, co, { rate: 0.10, base: 'jobless', act: 'demote', cond: 'land' });
  add('D2', sv, ha, { rate: 0.10, base: 'jobless', act: 'demote', cond: 'noland' });
  add('D2', fm, ha, { rate: 0.10, base: 'jobless', act: 'demote', cond: 'noland' });   // Farmers drop to Laborers
  // Impoverished owners can seek a wage job, subject to the same skills
  // and local openings. Keep the monthly exit rate across all destinations.
  for (const q of [pr,ge]) for (let p=0; p<M.nP; p++) {
    if (NON_WAGE.includes(M.ids[p]) || p===sv) continue;
    if (old && ![bk, q===ge ? pf : mr].includes(p)) continue;
    add(q===pr ? 'D3' : 'D4', q, p, { act: 'demote', cond: 'poor', open: true });
  }
  if (L.length > MAX_SLOTS) throw new Error(`professions: ${L.length} rule slots > ${MAX_SLOTS}`);
  slotCache.set(tables, L);
  return L;
}

/** wEff(I, M, s, p): wage used in the gap (servants count board: wage_sv + 0.3 x wage_farmhands). */
const wEff = (I, M, s, p) => I.wage[s * M.nP + p] + (p === M.sv ? POP.BOARD * I.wfh[s] : 0);

/**
 * month(ctx, I, mf): all profession moves of the month (s.7). Returns the people moved (report).
 */
export function month(ctx, I, mf) {
  const { world, tables } = ctx;
  const M = meta(tables), Pp = world.pop, S = world.dims.nStates, P = M.nP, n = Pp.n, nat = world.states.nation;
  const L = slotsOf(tables);
  updateQualifications(world,tables,M,mf);
  const jobs = new Map();
  if (M.pr>=0) jobs.set(M.pr,capitalistJobs(world,tables));
  if (M.ge>=0) jobs.set(M.ge,capitalistJobs(world,tables,true));
  const tenure = world.nations.landReform;
  // poor months of proprietors and gentry (level < 3 Comfortable)
  for (let s = 0; s < S; s++) for (const p of [M.pr, M.ge]) {
    if (p < 0) continue;
    const g = s * P + p;
    Pp.poorMonths[g] = I.level[g] < POP.POOR_LEVEL ? Math.min(32000, Pp.poorMonths[g] + 1) : 0;
  }
  let moved = 0;
  for (let s = 0; s < S; s++) {
    const ten = tenure ? tenure[nat[s]] : TENURE.HOMESTEAD;

    const x = new Float64Array(L.length), gapOf = new Float64Array(L.length);
    for (let i = 0; i < L.length; i++) {
      const r = L[i], gf = s * P + r.from, o = gf * 3;
      const work = n[o + 1];
      if (!(work > 0)) continue;
      const N = n[o] + work + n[o + 2];
      const cashHead = N > 0 ? Math.max(0, world.households.cash[gf]) / N : 0;
      let ok = true;
      switch (r.cond) {
        case 'plot': ok = I.wage[s * P + r.to] > 1.2 * I.plotIncome[s]; break;
        case 'savings': ok = cashHead >= POP.SAVINGS_WEEKS * I.spendWeek[gf]; break;
        case 'owner':
          x[i] = Math.min(work,Pp.qualifications[gf*P+r.to]);
          continue;
        case 'land': ok = Pp.freeLand[s] > 0; break;
        case 'noland': ok = !(Pp.freeLand[s] > 0); break;
        case 'poor':
          if (Pp.poorMonths[gf] >= (r.from===M.pr ? 12 : 24)) {
            const pool = r.to===M.ha ? work : Pp.qualifications[gf*P+r.to];
            x[i] = Math.min(pool,I.openings[s*P+r.to]/M.pw[r.to]);
          }
          continue;
        default: break;
      }
      if (!ok) continue;
      let k = r.rate;
      if (r.gap) {
        const wf = wEff(I, M, s, r.from), wt = wEff(I, M, s, r.to);
        const gap = wf > 0 ? Math.min(POP.GAP_CAP, wt / wf - 1) : (wt > 0 ? POP.GAP_CAP : 0);
        if (!(gap > 0)) continue;
        gapOf[i] = gap;
        k *= gap;
      }
      const lit = Pp.lit[gf];
      const base = r.base === 'lit' ? lit * work : r.base === 'jobless' ? I.u[gf] * work : work;
      let v = k * mf * base;
      if (r.split === 'lit') v *= lit; else if (r.split === 'illit') v *= 1 - lit;
      if (r.from === M.co && ten === TENURE.SERFDOM) v *= POP.BONDED;
      x[i] = Math.min(v, work);
    }
    for (const [target, seats] of jobs) {
      const free = Math.max(0,seats[s]/M.pw[target] - n[(s*P+target)*3+1]);
      let want = 0;
      for (let i=0;i<L.length;i++) if (L[i].to===target) want+=x[i];
      if (want>free) for (let i=0;i<L.length;i++) if (L[i].to===target) x[i]*=free/want;
    }
    for (const q of [M.pr,M.ge]) if (q>=0) {
      const limit = n[(s*P+q)*3+1]*mf*(q===M.pr ? .02 : .01);
      let want = 0;
      for (let i=0;i<L.length;i++) if (L[i].from===q && L[i].cond==='poor') want+=x[i];
      if (want>limit) for (let i=0;i<L.length;i++) if (L[i].from===q && L[i].cond==='poor') x[i]*=limit/want;
    }
    // Overlapping qualifications never let a household leave twice.
    const outgoing = new Float64Array(P);
    for (let i=0;i<L.length;i++) outgoing[L[i].from]+=x[i];
    for (let i=0;i<L.length;i++) {
      const q = L[i].from, work = n[(s*P+q)*3+1];
      if (outgoing[q]>work) x[i]*=work/outgoing[q];
    }
    // openings: Σ x x PW[q] <= openings_q (pro rata over the rules that need openings)
    const want = new Float64Array(P);
    for (let i = 0; i < L.length; i++) if (L[i].open && x[i] > 0) want[L[i].to] += x[i] * M.pw[L[i].to];
    for (let i = 0; i < L.length; i++) {
      if (!L[i].open || !(x[i] > 0)) continue;
      const q = L[i].to, op = I.openings[s * P + q];
      if (want[q] > op) x[i] *= op > 0 ? op / want[q] : 0;
    }
    // free land: D1 / D2 to cottagers, Σ x x PW <= freeLand; freeLand -= Σ x x PW
    let land = 0;
    for (let i = 0; i < L.length; i++) if (L[i].cond === 'land' && x[i] > 0) land += x[i] * M.pw[L[i].to];
    if (land > 0) {
      const f = land > Pp.freeLand[s] ? Pp.freeLand[s] / land : 1;
      for (let i = 0; i < L.length; i++) if (L[i].cond === 'land') x[i] *= f;
      Pp.freeLand[s] = Math.max(0, Pp.freeLand[s] - land * f);
    }
    // takes from start-of-step values, then the moves
    const takes = L.map((r, i) => (x[i] > 0 ? familyTake(world, s * P + r.from, x[i]) : null));
    for (let i = 0; i < L.length; i++) {
      const r = L[i];
      const m = takes[i] ? moveGroup(ctx, s * P + r.from, s * P + r.to, takes[i], { litOne: !!r.litOne }) : 0;
      moved += m;
      noteSlot(ctx, s, i, r, x[i], gapOf[i], I.openings[s * P + r.to]);
    }
  }
  // D5: lower job 13+ weeks -> that profession (P4-labour list)
  for (const e of lowerJobs(ctx)) {
    const g = e.s * P + e.p, xw = e.workers / M.pw[e.p];
    moved += moveGroup(ctx, g, e.s * P + e.q, familyTake(world, g, xw));
  }
  return moved;
}

/** Reason when a rule's monthly flow starts, stops or moves >= 25% (s.12). */
function noteSlot(ctx, s, i, r, xv, gap, open) {
  const { world, tables } = ctx;
  const k = s * MAX_SLOTS + i, prev = world.pop.profNoted[k];
  const change = (prev === 0 && xv > 0) || (prev > 0 && !(xv > 0)) || (prev > 0 && Math.abs(xv / prev - 1) >= POP.NOTE_MOVE);
  if (!change) return;
  world.pop.profNoted[k] = xv > 0 ? xv : 0;
  const M = meta(tables);
  ctx.reason({ kind: 'profession', actor: { type: 'state', id: tables.states.rows[s].id }, act: r.act,
    target: { type: 'profession', id: M.ids[r.to] }, amount: xv,
    because: [{ factor: 'wage_gap', value: gap }, { factor: 'openings', value: open }, { factor: 'rule', value: r.rule },
      { factor: 'from', value: M.ids[r.from] }] });
}
