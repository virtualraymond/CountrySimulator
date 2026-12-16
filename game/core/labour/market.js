// Labour market (specs/P4-labour.md s.4; Reconcile R1, R2, R8, R16, R23; INDEX Q1): openings, hiring with substitutes,
// wage payments, the going wage (weekly step, month-end drift, floors), value added and wage bill, crews' fill.
// Units: workers, openings, hired in staff units (su); wages money per su per week; heads in thousands (R1).
// Stage 2 order (s.3): wageMonth (month start) -> ownersDraw (core/households.js) -> openings -> hire -> payWages ->
// production.decay -> updateWages. Stage 5: recordWeek, monthEnd.

import { HOLDER, pay } from '../money.js';
import { HOOKS, INCOME } from '../hooks.js';
import { recipeOf } from '../production.js';
import {
  labourParams, KEEP, RISE, STICKY, SHARE, DRIFT_UP, DRIFT_UP_SLACK, DRIFT_DOWN, GUARD, HIRE_NOTE, WAGE_NOTE, SERVANT_CAP_MULT,
  DUES, COMBINATION_SHARE, WAGE_BOARDS_STEP, WAGE_BOARDS_SHARE, DISMISS_NOTE, DISMISS_ALERT, UNEMP_ALERT, stapleGood,
} from './params.js';

const isLiveSite = (st) => !st.done && !st.abandoned;
const yieldOf = (tables, s) => { const r = tables.states.rows[s]; return r.farmYield ?? r.fertility ?? 1; };

/** profOf(LP, prof) -> profession index of a recipe staff entry (-1 = the test model's generic worker: Farmhands). */
export const profOf = (LP, prof) => (prof < 0 ? LP.generic : prof);

/**
 * workers(world, LP, s, p) -> su of profession p in state s: with P4-population on (pop.on; R2) pop.n[g, work] x PW[p], else
 * heads x PART / HPS (s.4.1).
 */
export function workers(world, LP, s, p) {
  const g = s * LP.nP + p, n = world.pop?.on ? world.pop.n : null;
  if (n && n.length === world.households.heads.length * 3) return n[g * 3 + 1] * LP.PW[p];
  return world.households.heads[g] * LP.PART[p] / LP.HPS;
}

/** crewWkOf(site) -> crew-weeks this week (as investment.progress). */
export const crewWkOf = (st) => (st.crewWeeks > 0 ? Math.min(st.crewWeeks / Math.max(1, st.weeks), st.crewWeeks - st.workDone) : 0);

/** wageWeek(world, tables, s, prof) -> labour.wage[s x nP + prof] (prof < 0: farmhands; s.4.5). */
export function wageWeek(world, tables, s, prof) {
  const LP = labourParams(tables);
  return world.labour.wage[s * LP.nP + profOf(LP, prof)];
}

/** plotFloor(world, tables, s) -> plotYield x yield x mods.output[s,staple] x price[s,staple] x (1 - dues) (s.4.4). */
export function plotFloor(world, tables, s) {
  const LP = labourParams(tables), g = stapleGood(tables, LP);
  if (g < 0) return 0;
  const i = s * world.dims.nGoods + g, n = world.states.nation[s];
  return world.labour.plotYield[s] * yieldOf(tables, s) * world.mods.output[i] * world.markets.price[i]
    * (1 - (DUES[world.nations.landTenure?.[n] ?? 2] ?? 0));
}

/** payToGroup(world, fromType, fromId, s, p, amount, note) = pay + incomeAcc[g] += amount (note: noteIncome LOWER). */
export function payToGroup(world, fromType, fromId, s, p, amount, note = false) {
  if (!(amount > 0)) return;
  const nP = world.households.cash.length / world.dims.nStates, g = s * nP + p;
  pay(world, fromType, fromId, HOLDER.HOUSEHOLDS, g, amount);
  world.households.incomeAcc[g] += amount;
  if (note) HOOKS.noteIncome(world, INCOME.LOWER, s, amount);
}

/** donors(world, s, p) -> [[q, share], ...] = from[s][p][q] / hired_p (empty when nobody is hired). */
export function donors(world, s, p) {
  const L = world.labour, nP = world.households.cash.length / world.dims.nStates, h = L.hired[s * nP + p];
  const out = [];
  if (!(h > 0)) return out;
  const o = (s * nP + p) * nP;
  for (let q = 0; q < nP; q++) if (L.from[o + q] > 0) out.push([q, L.from[o + q] / h]);
  return out;
}

/** payDonors: amount for openings of p split over the donors q of p (payToGroup each, no income note). */
function payDonors(world, type, id, s, p, amount) {
  if (!(amount > 0)) return;
  for (const [q, sh] of donors(world, s, p)) payToGroup(world, type, id, s, q, amount * sh);
}

/** siteFill(world, s) -> fillProd[s, hands] (1 without a Hands profession). */
export function siteFill(world, tables, s) {
  const LP = labourParams(tables);
  return LP.ha >= 0 ? world.labour.fillProd[s * LP.nP + LP.ha] : 1;
}

/** payToJobless(world, fromType, fromId, s, amount): split over the WP groups of s by jobless su (P5 relief). */
export function payToJobless(world, tables, fromType, fromId, s, amount) {
  const LP = labourParams(tables), L = world.labour;
  let tot = 0;
  const j = new Float64Array(LP.nP);
  for (let p = 0; p < LP.nP; p++) if (LP.WP[p]) { j[p] = Math.max(0, workers(world, LP, s, p) - L.employed[s * LP.nP + p]); tot += j[p]; }
  if (!(tot > 0) || !(amount > 0)) return 0;
  for (let p = 0; p < LP.nP; p++) if (j[p] > 0) payToGroup(world, fromType, fromId, s, p, amount * j[p] / tot);
  return amount;
}

/** unemployment(world, n) -> Σ jobless ÷ Σ labour over n's states (0 with no workers). */
export function unemployment(world, n) {
  const H = world.households, nat = world.states.nation;
  let j = 0, l = 0;
  for (let s = 0; s < nat.length; s++) if (nat[s] === n) { j += H.jobless[s]; l += H.labour[s]; }
  return l > 0 ? j / l : 0;
}

/** monthStart(ctx): wageMonth = wage (stage 2a, weekOfMonth 0). */
export function monthStart(ctx) {
  const L = ctx.world.labour;
  L.wageMonth.set(L.wage);
}

/**
 * openings(ctx): stage 2c. Per building (not plots, not mothballed / closed, capacity > 0), planned run ru = bd.run
 * (kept in bd.runPlan): prod staff perCap x capacity x max(ru, KEEP) -> openProd; upkeep staff perCap x capacity x
 * ru -> openUp; live sites crewWk x CREW -> openProd[hands]; servants openProd[servants] = Σ_e svcWant[s, e].
 */
export function openings(ctx) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), nP = LP.nP, L = world.labour, H = world.households;
  const lab = scratchOf(ctx);
  L.openUp.fill(0); L.openProd.fill(0); lab.coOpen.fill(0);
  for (const bd of world.buildings) {
    bd.runPlan = bd.run;
    if (bd.plot || bd.mothballed || bd.closed || !(bd.capacity > 0)) continue;
    const r = recipeOf(tables, bd), o = bd.state * nP, ru = bd.run, coOwned = isCoOwned(LP, bd);
    for (const x of r.staff) {
      const p = profOf(LP, x.prof), q = x.perCap * bd.capacity * Math.max(ru, KEEP);
      if (coOwned && p === LP.fa) lab.coOpen[bd.state] += q;     // Cottager-owned level: Cottager openings (s.6.2)
      else L.openProd[o + p] += q;
    }
    for (const x of r.upkeepStaff) L.openUp[o + profOf(LP, x.prof)] += x.perCap * bd.capacity * ru;
  }
  if (LP.ha >= 0) {
    for (const st of world.sites ?? []) {
      if (!isLiveSite(st)) continue;
      const c = crewWkOf(st);
      if (c > 0) L.openProd[st.state * nP + LP.ha] += c * LP.CREW;
    }
  }
  if (LP.sv >= 0) {
    for (let s = 0; s < world.dims.nStates; s++) {
      let w = 0;
      for (let e = 0; e < nP; e++) w += H.svcWant[s * nP + e];
      L.openProd[s * nP + LP.sv] = w;
    }
  }
}

/**
 * hire(ctx): stage 2d (s.4.2). Own profession first, then substitutes in table order; fills (upkeep first);
 * employed; building staff / upkeep fills and effective run; plots capacity = Cottager workers, run 1; the
 * per-state households.pop / labour / jobless; 'hire' reasons on staffFill crossing 0.95.
 */
export function hire(ctx) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), nP = LP.nP, nS = world.dims.nStates, L = world.labour, H = world.households;
  const lab = scratchOf(ctx);
  const W = new Float64Array(nP), jl = new Float64Array(nP), unf = new Float64Array(nP);
  for (let s = 0; s < nS; s++) {
    const o = s * nP, f0 = o * nP;
    L.from.fill(0, f0, f0 + nP * nP);
    for (let p = 0; p < nP; p++) {
      W[p] = LP.WP[p] ? workers(world, LP, s, p) : 0;
      const open = L.openUp[o + p] + L.openProd[o + p];
      const own = Math.min(W[p], open);
      L.from[f0 + p * nP + p] = own;
      jl[p] = W[p] - own;
      unf[p] = open - own;
    }
    for (let p = 0; p < nP; p++) {
      for (const q of LP.donors[p]) {
        if (!(unf[p] > 0)) break;
        if (!LP.WP[q]) continue;
        const take = Math.min(unf[p], jl[q]);
        if (take > 0) { L.from[f0 + p * nP + q] += take; unf[p] -= take; jl[q] -= take; }
      }
    }
    // Cottager-owned levels (s.6.2): their Farmhand staff is filled from the state's Cottager workers first, the rest
    // from jobless Farmhands (after the Farmhands' own and substitute hiring), at most a third of those openings
    const cO = lab.coOpen[s];
    lab.coOwn[s] = 0; lab.coFa[s] = 0; lab.coFill[s] = 1;
    if (cO > 0) {
      const own = LP.co >= 0 ? Math.min(cO, Math.max(0, workers(world, LP, s, LP.co))) : 0;
      const fa = LP.fa >= 0 ? Math.min(cO - own, cO / 3, Math.max(0, jl[LP.fa])) : 0;
      if (fa > 0) jl[LP.fa] -= fa;
      lab.coOwn[s] = own; lab.coFa[s] = fa; lab.coFill[s] = (own + fa) / cO;
    }
    let pop = 0, lab0 = 0, job = 0;
    for (let p = 0; p < nP; p++) {
      let h = 0, e = 0;
      for (let q = 0; q < nP; q++) { h += L.from[f0 + p * nP + q]; e += L.from[f0 + q * nP + p]; }
      if (p === LP.fa) e += lab.coFa[s];
      if (p === LP.co) e += lab.coOwn[s];
      const g = o + p, up = L.openUp[g], pr = L.openProd[g];
      L.hired[g] = h;
      L.supply[g] = W[p];
      L.fillUp[g] = up > 0 ? Math.min(1, h / up) : 1;
      L.fillProd[g] = pr > 0 ? Math.min(1, Math.max(0, (h - up) / pr)) : 1;
      H.employed[g] = e;
      pop += H.heads[g];
      if (LP.WP[p]) { lab0 += W[p]; job += Math.max(0, W[p] - e); }
    }
    H.pop[s] = pop; H.labour[s] = lab0; H.jobless[s] = job;
  }
  // buildings: fills, effective run; plots
  const co = LP.co;
  for (const bd of world.buildings) {
    const s = bd.state, o = s * nP;
    if (bd.plot) {
      // Cottagers working their own levels are off the plot (s.6.3)
      bd.capacity = co >= 0 ? Math.max(0, workers(world, LP, s, co) - lab.coOwn[s]) : 0;
      bd.built = Math.max(bd.built ?? 0, bd.capacity);
      bd.run = bd.capacity > 0 ? 1 : 0;
      bd.staffFill = 1; bd.upkeepFill = 1;
      continue;
    }
    if (bd.mothballed || bd.closed || !(bd.capacity > 0)) { bd.upkeepFill = 1; continue; }
    const r = recipeOf(tables, bd), coOwned = isCoOwned(LP, bd);
    let sp = 0, sf = 0, up = 0, uf = 0, worst = -1, wf = Infinity;
    for (const x of r.staff) {
      const p = profOf(LP, x.prof), f = coOwned && p === LP.fa ? lab.coFill[s] : L.fillProd[o + p];
      sp += x.perCap; sf += x.perCap * f;
      if (f < wf) { wf = f; worst = p; }
    }
    for (const x of r.upkeepStaff) { up += x.perCap; uf += x.perCap * L.fillUp[o + profOf(LP, x.prof)]; }
    const staffFill = sp > 0 ? sf / sp : 1, upkeepFill = up > 0 ? uf / up : 1;
    const ru = bd.runPlan;
    bd.run = Math.min(ru, staffFill * Math.max(ru, KEEP));
    const prev = bd.staffFill ?? 1;
    if ((staffFill < HIRE_NOTE) !== (prev < HIRE_NOTE) && worst >= 0) {
      ctx.reason({
        kind: 'hire', actor: { type: 'building', id: bd.id }, act: staffFill < HIRE_NOTE ? 'short' : 'staffed',
        target: { type: 'profession', id: LP.ids[worst] }, amount: staffFill,
        because: [{ factor: 'openings', value: L.openUp[o + worst] + L.openProd[o + worst] },
          { factor: 'jobseekers', value: workers(world, LP, s, worst) }],
      });
    }
    bd.staffFill = staffFill; bd.upkeepFill = upkeepFill;
  }
}

/**
 * payWages(ctx): stage 2e (s.4.3). Buildings: prod staff perCap x cap x max(ru, KEEP) x fillProd x wage, upkeep staff
 * perCap x cap x ru x fillUp x wage (x HOOKS.upkeepFund), each split over the donors; acct.wages / upkeep /
 * upkeepWages; HOOKS.noteIncome LOWER. Then servants: employer group -> Servants, svcHired = fillProd[sv] x svcWant,
 * cut to cash / wage when short (cut servants jobless this week).
 */
export function payWages(ctx) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), nP = LP.nP, L = world.labour, H = world.households;
  const lab = scratchOf(ctx);
  const B = world.buildings;
  for (let b = 0; b < B.length; b++) {
    const bd = B[b];
    if (bd.plot || bd.mothballed || bd.closed || !(bd.capacity > 0)) continue;
    const r = recipeOf(tables, bd), s = bd.state, o = s * nP, ru = bd.runPlan ?? bd.run, cap = bd.capacity;
    const coOwned = isCoOwned(LP, bd);
    let w = 0, u = 0;
    for (const x of r.staff) {
      const p = profOf(LP, x.prof);
      if (coOwned && p === LP.fa) {
        // Cottager-owned level (s.6.2): the Farmhand wage to the Cottagers working it (income), the Farmhands' share to them
        const amt = x.perCap * cap * Math.max(ru, KEEP) * lab.coFill[s] * L.wage[o + p];
        const hired = lab.coOwn[s] + lab.coFa[s];
        if (amt > 0 && hired > 0) {
          payToGroup(world, HOLDER.BUILDING, b, s, LP.co, amt * lab.coOwn[s] / hired);
          payToGroup(world, HOLDER.BUILDING, b, s, p, amt * lab.coFa[s] / hired);
          w += amt;
        }
        continue;
      }
      const amt = x.perCap * cap * Math.max(ru, KEEP) * L.fillProd[o + p] * L.wage[o + p];
      payDonors(world, HOLDER.BUILDING, b, s, p, amt);
      w += amt > 0 ? amt : 0;
    }
    if (r.upkeepStaff.length) {
      const fund = HOOKS.upkeepFund(world, b);
      for (const x of r.upkeepStaff) {
        const p = profOf(LP, x.prof);
        const amt = x.perCap * cap * ru * L.fillUp[o + p] * L.wage[o + p] * fund;
        payDonors(world, HOLDER.BUILDING, b, s, p, amt);
        u += amt > 0 ? amt : 0;
      }
    }
    bd.acct.wages += w;
    bd.acct.upkeep += u;
    bd.acct.upkeepWages = (bd.acct.upkeepWages ?? 0) + u;
    if (w + u > 0) HOOKS.noteIncome(world, INCOME.LOWER, s, w + u);
  }
  H.svcHired.fill(0);
  const svcPaid = lab.svcPaid;
  svcPaid.fill(0);
  if (LP.sv < 0) return;
  for (let s = 0; s < world.dims.nStates; s++) {
    const gsv = s * nP + LP.sv, wsv = L.wage[gsv], fill = L.fillProd[gsv];
    for (let e = 0; e < nP; e++) {
      const ge = s * nP + e, want = H.svcWant[ge];
      if (!(want > 0)) continue;
      let hired = fill * want;
      const cash = Math.max(0, H.cash[ge]);
      if (hired * wsv > cash) {
        const cut = hired - (wsv > 0 ? cash / wsv : hired);
        hired -= cut;
        H.employed[gsv] -= cut; L.hired[gsv] -= cut; L.from[(gsv) * nP + LP.sv] -= cut; H.jobless[s] += cut;
      }
      H.svcHired[ge] = hired;
      if (hired > 0 && wsv > 0) {
        pay(world, HOLDER.HOUSEHOLDS, ge, HOLDER.HOUSEHOLDS, gsv, hired * wsv);
        H.incomeAcc[gsv] += hired * wsv;
        svcPaid[ge] = hired * wsv;
        HOOKS.noteIncome(world, INCOME.LOWER, s, hired * wsv);
      }
    }
  }
}

/**
 * scratchOf(ctx) -> this week's labour working data: svcPaid F64 G (servant cash wages paid by each employer group),
 * ownI F64 G (owners' draw share); per state Cottager-owned levels (s.6.2): coOpen (their Farmhand openings, su),
 * coOwn (filled by Cottagers), coFa (filled by Farmhands), coFill (share filled).
 */
export function scratchOf(ctx) {
  const G = ctx.world.households.cash.length, nS = ctx.world.dims.nStates;
  if (!ctx.scratch.lab || ctx.scratch.lab.svcPaid.length !== G) {
    ctx.scratch.lab = { svcPaid: new Float64Array(G), ownI: new Float64Array(G),
      coOpen: new Float64Array(nS), coOwn: new Float64Array(nS), coFa: new Float64Array(nS), coFill: new Float64Array(nS).fill(1) };
  }
  return ctx.scratch.lab;
}

/** isCoOwned(LP, bd) -> a Cottager-owned level (bd.ownerGroup = the Cottagers' profession index; P4-labour s.6.2). */
export const isCoOwned = (LP, bd) => LP.co >= 0 && bd.ownerGroup === LP.co;

/** shareTarget(world, n) -> SHARE + Combination step (+ Wage boards; R8). */
export function shareTarget(world, n) {
  const N = world.nations;
  return SHARE + (COMBINATION_SHARE[N.combination?.[n] ?? 0] ?? 0) + ((N.hours?.[n] ?? 0) === WAGE_BOARDS_STEP ? WAGE_BOARDS_SHARE : 0);
}

/** targetWage(w, D, L) -> t (s.4.4). */
export function targetWage(w, D, Lw) {
  if (D > 0 && Lw > 0) return Math.min(2 * w, Math.max(0.5 * w, w * (1 + 0.5 * (D - Lw) / Math.min(D, Lw))));
  if (D <= 0 && Lw > 0) return 0.5 * w;
  if (Lw <= 0 && D > 0) return 2 * w;
  return w;
}

/**
 * updateWages(ctx): stage 2g (s.4.4) for every wage profession: weekly step toward t (up: RISE of the gap unless the
 * state's share12 >= GUARD; down: at once); month end drift by tau = SHARE_n / share12 (not servants); then
 * max(w', STICKY x wageMonth, floor). 'wage' reason on a 5% move from the last noted wage.
 */
export function updateWages(ctx) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), nP = LP.nP, L = world.labour, H = world.households;
  const monthEnd = !!ctx.date?.monthEnd;
  for (let s = 0; s < world.dims.nStates; s++) {
    const o = s * nP, n = world.states.nation[s];
    const has12 = L.months >= 1 && L.va12[s] > 0;
    const share12 = has12 ? L.wb12[s] / L.va12[s] : 0;
    // GUARD (s.4.4): value added <= 0 with wages paid is a share above any bound, so the guard holds too (PROVISIONAL
    // reading; the code skipped the guard whenever va12 <= 0, and loss-making states then raised wages without end)
    const guard = L.months >= 1 && (has12 ? share12 >= GUARD : L.wb12[s] > 0);
    const tau = has12 ? shareTarget(world, n) / share12 : 1;
    const pf = LP.co >= 0 && H.heads[o + LP.co] > 0 ? plotFloor(world, tables, s) : 0;
    const relief = HOOKS.reliefPerWorker(world, s);
    for (let p = 0; p < nP; p++) {
      if (!LP.WP[p]) continue;
      const g = o + p, w = L.wage[g];
      // L = the profession's workers plus the substitutes hired into its openings this week (PROVISIONAL, s.4.2 / 4.4:
      // openings filled by donors are not a shortage; with L = W alone a state with no workers of p but its openings
      // filled by substitutes had t = 2w every week: +25% a week, bookkeepers x35 in 16 weeks on the full map)
      const D = L.openUp[g] + L.openProd[g];
      let Lw = workers(world, LP, s, p);
      for (let q = 0; q < nP; q++) if (q !== p) Lw += L.from[g * nP + q];
      const t = targetWage(w, D, Lw);
      let w2 = w;
      if (t > w && !guard) w2 = w + RISE * (t - w);
      else if (t < w) w2 = t;
      if (monthEnd && has12 && p !== LP.sv) {
        if (tau > 1) w2 *= 1 + Math.min(tau - 1, D >= Lw ? DRIFT_UP : DRIFT_UP_SLACK);
        else if (tau < 1) w2 *= 1 - Math.min(1 - tau, DRIFT_DOWN);
      }
      // servants: capped at the Hands going wage (PROVISIONAL, params.SERVANT_CAP_PROF; before the floors)
      if (p === LP.sv && LP.svCap >= 0 && L.wage[o + LP.svCap] > 0) w2 = Math.min(w2, Math.max(SERVANT_CAP_MULT * L.wage[o + LP.svCap], w));
      const floor = p === LP.sv ? relief : Math.max(pf, relief, HOOKS.lawWageFloor(world, s, p));
      w2 = Math.max(w2, STICKY * L.wageMonth[g], floor);
      L.wage[g] = w2;
      const noted = L.noted[g];
      if (noted > 0 ? Math.abs(w2 / noted - 1) >= WAGE_NOTE : w2 > 0) {
        ctx.reason({
          kind: 'wage', actor: { type: 'state', id: tables.states.rows[s].id }, act: w2 >= noted ? 'rise' : 'fall',
          target: { type: 'profession', id: LP.ids[p] }, amount: w2,
          because: [{ factor: 'openings', value: D }, { factor: 'jobseekers', value: Lw }, { factor: 'share12', value: share12 }],
        });
        L.noted[g] = w2;
      }
    }
  }
}

/**
 * recordWeek(ctx): stage 5. Private buildings (not plots, not TREASURY-owned): vaMonth += profit + wages +
 * upkeepWages (= revenue - inputs - upkeep goods), wbMonth += wages + upkeepWages.
 */
export function recordWeek(ctx) {
  const { world } = ctx, L = world.labour;
  for (const bd of world.buildings) {
    if (bd.plot || bd.closed || bd.ownerType === HOLDER.TREASURY) continue;
    const a = bd.acct, wb = a.wages + (a.upkeepWages ?? 0);
    L.vaMonth[bd.state] += a.profit + wb;
    L.wbMonth[bd.state] += wb;
  }
}

/**
 * monthEnd(ctx): stage 5 at month end: va12 / wb12 EMA roll (first month = the month), months + 1; servants
 * dismissal reason / alert; unemployment alert on crossing UNEMP_ALERT.
 */
export function monthEnd(ctx) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), L = world.labour, nS = world.dims.nStates;
  for (let s = 0; s < nS; s++) {
    if (L.months === 0) { L.va12[s] = L.vaMonth[s]; L.wb12[s] = L.wbMonth[s]; }
    else { L.va12[s] += (L.vaMonth[s] - L.va12[s]) / 12; L.wb12[s] += (L.wbMonth[s] - L.wb12[s]) / 12; }
    L.vaMonth[s] = 0; L.wbMonth[s] = 0;
    if (LP.sv >= 0) {
      const now = L.hired[s * LP.nP + LP.sv], last = L.svLast[s];
      if (last > 0 && now <= (1 - DISMISS_NOTE) * last) {
        ctx.reason({ kind: 'fire', actor: { type: 'state', id: tables.states.rows[s].id }, act: 'dismiss',
          target: { type: 'profession', id: 'servants' }, amount: last - now, because: [{ factor: 'hired_last_month', value: last }] });
        if (now <= (1 - DISMISS_ALERT) * last) ctx.alert({ kind: 'servants-dismissed', state: tables.states.rows[s].id, amount: last - now });
      }
      L.svLast[s] = now;
    }
  }
  L.months += 1;
  for (let n = 0; n < world.dims.nNations; n++) {
    const u = unemployment(world, n);
    if (u >= UNEMP_ALERT && L.unemp[n] < UNEMP_ALERT) ctx.alert({ kind: 'unemployment', nation: tables.nations.rows[n].id, amount: u });
    L.unemp[n] = u;
  }
}
