// Taxes: collection rate, ramp, effective rate, weekly collection (head, duties, income), building taxes (land,
// profit) at month end, income and duty bases (P5-budget s.3; specs/P5-budget.md, Reconcile R7, R22, R25).
// Money: households pay through people.hhPayOut (capped by their cash); buildings and owners through pay(). A tax is
// never more than the payer holds: paid = min(eff x due, cash); the uncollected part stays with the payer.

import { HOLDER, pay } from '../money.js';
import { dateOf } from '../state.js';
import { privateFrac } from '../finance/shares.js';
import * as people from '../people.js';
import { wasteOf } from '../politics/bureaucracy.js';
import { labourParams } from '../labour/params.js';
import { taxOpen as gateTaxOpen } from '../research/gates.js';
import { TAX, N_TAX, N_TAX_SLOTS, TARIFF_SLOT, BAND, N_BAND, NEED_POINTS, FISCAL, TEST_FARMS, LAND_NOT_FARM } from './consts.js';

/** quarterOf(world, week) -> 4 x year + floor(month / 3) (calendar quarter, 13 weeks). */
export function quarterOf(world, week = world.week) {
  const d = dateOf(week, world.startYear);
  return 4 * d.year + Math.floor(d.month / 3);
}

/** taxOpen(world, tables, n, tax) -> the tax may be levied (R25: gates.taxOpen; test maps: fiscal.testTech). */
export const taxOpen = (world, tables, n, tax) => gateTaxOpen(world, tables, n, tax);

/** laborersProf(tables) -> profession index of Laborers (the wage anchor) on full tables, -1 on the test model (no methods table). */
export function laborersProf(tables) {
  if (!tables.methods) return -1;
  return tables.professions?.index?.get('hands') ?? -1;
}

/** Wf(world, tables, s) -> Laborer wage per worker-unit per week in state s (s.3.2). */
export const Wf = (world, tables, s) => people.wageWeek(world, tables, s, laborersProf(tables));

/** isFarm(tables, type) -> land-tax building (test model farm / plantation; full tables group "Land: ..." except timber, fish). */
export function isFarm(tables, type) {
  if (!tables.methods) return TEST_FARMS.includes(type);
  const row = tables.buildings?.rows[tables.buildings.index.get(type)];
  return !!row && /^Land:/.test(row.group ?? '') && !LAND_NOT_FARM.includes(type);
}

/** ramp(F, n, t, week) -> 1 when the tax started on (onWeek -1), else min(1, 0.6 + 0.4 x (week - onWeek) / 52). */
export function ramp(F, n, t, week) {
  const on = F.onWeek[n * N_TAX + t];
  if (on < 0) return 1;
  return Math.min(1, FISCAL.RAMP_START + (1 - FISCAL.RAMP_START) * (week - on) / FISCAL.RAMP_WEEKS);
}

const stateMult = (world, s) => world.politics?.stateTaxMult?.[s] ?? 1;
const farmMult = (world, n) => world.politics?.farmTaxMult?.[n] ?? 1;

/** eff(world, n, s, t, week) -> min(collect(s) x stateTaxMult[s], ramp); land tax also x farmTaxMult[n] (R22). */
export function eff(world, n, s, t, week = world.week) {
  const F = world.fiscal;
  let e = Math.min(F.collect[s] * stateMult(world, s), ramp(F, n, t, week));
  if (t === TAX.LAND) e *= farmMult(world, n);
  return e * (1 - wasteOf(world, n));   // administrative_overburden state_tax_waste_add (core/politics/bureaucracy.js): used above produced
}

/** effNation(world, n, t, week): upper band: the adult-weighted mean collect of n's states, then the ramp (s.3.3). */
export function effNation(world, n, t, week = world.week) {
  const F = world.fiscal, nat = world.states.nation;
  let w = 0, c = 0;
  for (let s = 0; s < nat.length; s++) {
    if (nat[s] !== n) continue;
    const a = Math.max(0, people.adults(world, s));
    w += a; c += a * F.collect[s] * stateMult(world, s);
  }
  const mean = w > 0 ? c / w : FISCAL.COLLECT_BASE;
  return Math.min(mean, ramp(F, n, t, week)) * (1 - wasteOf(world, n));
}

/** capacity(world, tables, s) -> collection points: progress.svc.collectCap[s] (P6-paths) else Σ tax-office levels x run + capBonus. */
export function capacity(world, tables, s) {
  const F = world.fiscal;
  const cc = world.progress?.svc?.collectCap;
  if (cc) return cc[s] + F.capBonus[s];
  let c = 0;
  const ti = tables.buildings?.index?.get('tax_offices');
  if (ti !== undefined) {
    const row = tables.buildings.rows[ti];
    const per = tables.methods ? 1 : (row.jobsPerLevel > 0 ? row.jobsPerLevel : 1);   // test model capacity is jobs
    for (const b of world.buildings) {
      if (b.state !== s || b.type !== 'tax_offices' || b.closed || b.mothballed) continue;
      c += b.capacity / per * b.run * FISCAL.CAP_POINTS_PER_LEVEL;
    }
  }
  return c + F.capBonus[s];
}

/** needPoints(world, n, s) -> Σ need points of the taxes on in n (+1 per dutied good; +1 for a port / border state with tariffs). */
export function needPoints(world, n, s) {
  const F = world.fiscal, nG = world.dims.nGoods;
  let p = 0;
  for (let t = 0; t < N_TAX; t++) {
    if (!F.on[n * N_TAX + t]) continue;
    if (t === TAX.DUTY) { for (let g = 0; g < nG; g++) if (F.duty[n * nG + g] > 0) p += 1; }
    else p += NEED_POINTS[t];
  }
  if ((world.nations.tariffLevel?.[n] ?? 0) > 0 && F.tariffState[s]) p += 1;
  if ((F.stamp?.[n * 2 + 1] ?? 0) > 0) p += 1;            // Phase 10: building stamp duty, 1 point per state (levies.js STAMP)
  return p;
}

/** collection(world, tables, s) -> 0.60 + 0.35 x min(1, cap / need) (need 0 -> 0.95). */
export function collection(world, tables, s) {
  const n = world.states.nation[s];
  const need = needPoints(world, n, s);
  const r = need > 0 ? Math.min(1, capacity(world, tables, s) / need) : 1;
  return FISCAL.COLLECT_BASE + FISCAL.COLLECT_SPAN * r;
}

/** duesOf(world) -> Float64Array by state: this week's dues and rent proceeds of peasant plots (acct.revDues), the land-tax base of the Gentry. */
export function duesOf(world) {
  const out = new Float64Array(world.dims.nStates);
  for (const bd of world.buildings) if (bd.plot && bd.acct?.revDues > 0) out[bd.state] += bd.acct.revDues;
  return out;
}

/** book(world, n, slot, due, paid):baseTotal += due, revTotal += paid, flows.taxWeek += paid. */
export function book(world, n, slot, due, paid) {
  const F = world.fiscal, i = n * N_TAX_SLOTS + slot;
  F.baseTotal[i] += due;
  F.revTotal[i] += paid;
  world.flows.taxWeek[i] += paid;
}

/**
 * stateBook(world, s, n, t, due, paid, week): the Budget panel's States tab (display only, never read by the model):
 * flows.taxState[s] what s paid, wasteState[s] what the collection rate did not ask for (due less eff x due: tax offices,
 * the ramp-in, state tax relief), owedState[s] what was asked and not paid (payers short of cash).
 */
export function stateBook(world, s, n, t, due, paid, week = world.week) {
  const fl = world.flows, nS = world.dims.nStates;
  if (!fl.taxState || fl.taxState.length !== nS) { fl.taxState = new Float64Array(nS); fl.wasteState = new Float64Array(nS); fl.owedState = new Float64Array(nS); }
  const asked = eff(world, n, s, t, week) * due;
  fl.taxState[s] += Math.max(0, paid);
  fl.wasteState[s] += Math.max(0, due - asked);
  fl.owedState[s] += Math.max(0, asked - paid);
}

/** noteIncome(world, band, id, amount): income-tax bases: LOWER (id state) flows.wageBase, UPPER (id nation) flows.payoutBase. */
export function noteIncome(world, band, id, amount) {
  if (!world.fiscal || !(amount > 0)) return;
  if (band === BAND.LOWER) world.flows.wageBase[id] += amount;
  else if (band === BAND.UPPER) world.flows.payoutBase[id] += amount;
}

/** noteDuty(world, s, g, cost): households of s bought good g for cost: flows.dutyBase[s] += duty[n, g] x cost. */
export function noteDuty(world, s, g, cost) {
  const F = world.fiscal;
  if (!F || !(cost > 0)) return;
  const n = world.states.nation[s], d = F.duty[n * world.dims.nGoods + g];
  if (d > 0) world.flows.dutyBase[s] += d * cost;
}

/**
 * taxUnitYield(world, tables, n, t) -> what one more whole unit of the rate of tax t would bring in a week (head: a unit of the head rate;
 * land: 100% of plot dues), at this week's base and collection, or NaN where the base is not weekly (profit tax is paid on the month's
 * profit at the month end, income and duty have bands and goods). Head and land tax are rate x base, so this is exact for them; the
 * Budget banner's suggested rate and its £ a week read it (the screen only multiplies it by the rate step).
 */
export function taxUnitYield(world, tables, n, t) {
  const nat = world.states.nation, week = world.week;
  if (t === TAX.HEAD) {
    let y = 0;
    for (let s = 0; s < nat.length; s++) if (nat[s] === n) y += eff(world, n, s, t, week) * Wf(world, tables, s) / FISCAL.HEAD_FARMHAND_YEAR * people.adults(world, s);
    return y;
  }
  if (t === TAX.LAND) {
    const dues = duesOf(world);
    let y = 0;
    for (let s = 0; s < nat.length; s++) if (nat[s] === n && dues[s] > 0) y += eff(world, n, s, t, week) * dues[s];
    return y;
  }
  return NaN;
}

/**
 * collectWeekly(ctx): 6.3b step 1. collection rates and effRate (capital state), then duties, head tax, income lower
 * band (by state, households -> treasury), income upper band (owners -> treasury), tariffs copied to taxWeek slot 5.
 */
export function collectWeekly(ctx) {
  const { world, tables } = ctx, F = world.fiscal;
  const nS = world.dims.nStates, nN = world.dims.nNations, nat = world.states.nation, week = world.week;
  for (let s = 0; s < nS; s++) F.collect[s] = collection(world, tables, s);
  for (let n = 0; n < nN; n++) {
    const cs = F.capital[n];
    for (let t = 0; t < N_TAX; t++) {
      F.effRate[n * N_TAX + t] = cs >= 0 ? eff(world, n, cs, t, week) : 0;
    }
  }
  const on = (n, t) => F.on[n * N_TAX + t] === 1;
  // this week's taxes per household group and the owners' upper-band income tax (shown per strata, never read by the model)
  const H = world.households;
  if (H?.taxG) H.taxG.fill(0);
  if (H) (H.ownTax ??= new Float64Array(nN)).fill(0);
  // duties (households' spend on dutied goods this week; the rate is already in the base)
  for (let s = 0; s < nS; s++) {
    const n = nat[s], due = world.flows.dutyBase[s];
    if (!on(n, TAX.DUTY) || !(due > 0)) continue;
    const paid = people.hhPayOut(world, s, HOLDER.TREASURY, n, eff(world, n, s, TAX.DUTY, week) * due, 'cash', TAX.DUTY);
    book(world, n, TAX.DUTY, due, paid);
    stateBook(world, s, n, TAX.DUTY, due, paid, week);
  }
  // head tax: rate x Wf(s) / 28.8 x adults, a week
  for (let s = 0; s < nS; s++) {
    const n = nat[s];
    if (!on(n, TAX.HEAD)) continue;
    const due = F.rate[n * N_TAX + TAX.HEAD] * Wf(world, tables, s) / FISCAL.HEAD_FARMHAND_YEAR * people.adults(world, s);
    if (!(due > 0)) continue;
    const paid = people.hhPayOut(world, s, HOLDER.TREASURY, n, eff(world, n, s, TAX.HEAD, week) * due, 'adults', TAX.HEAD);
    book(world, n, TAX.HEAD, due, paid);
    stateBook(world, s, n, TAX.HEAD, due, paid, week);
  }
  // land tax on plot dues (17 Dec 2026, start revenue fix): the dues and rent the Gentry of s drew from peasant plots this
  // week (production.settlePlot pays them acct.revDues), taxed at the land rate and paid by the Gentry (capped by cash)
  const ge = tables.methods ? labourParams(tables).ge : -1;
  if (ge >= 0) {
    const duesBase = duesOf(world);
    for (let s = 0; s < nS; s++) {
      const n = nat[s];
      if (!on(n, TAX.LAND) || !(duesBase[s] > 0)) continue;
      const due = F.rate[n * N_TAX + TAX.LAND] * duesBase[s];
      if (!(due > 0)) continue;
      const paid = people.hhPayOut(world, s, HOLDER.TREASURY, n, eff(world, n, s, TAX.LAND, week) * due, { prof: ge }, TAX.LAND);
      book(world, n, TAX.LAND, due, paid);
      stateBook(world, s, n, TAX.LAND, due, paid, week);
    }
  }
  // income tax, lower band: wages and crews paid in s this week
  for (let s = 0; s < nS; s++) {
    const n = nat[s];
    if (!on(n, TAX.INCOME)) continue;
    const due = F.band[n * N_BAND + BAND.LOWER] * world.flows.wageBase[s];
    if (!(due > 0)) continue;
    const paid = people.hhPayOut(world, s, HOLDER.TREASURY, n, eff(world, n, s, TAX.INCOME, week) * due, 'wages', TAX.INCOME);
    book(world, n, TAX.INCOME, due, paid);
    stateBook(world, s, n, TAX.INCOME, due, paid, week);
  }
  // income tax, upper band: the owners' dividends this week (net of covers). Since the Victoria 3 dividend split (19 Dec
  // 2026, finance/dividends.js) the owners' household groups pay it on the income they were paid (flows.divG), the
  // owners' pool on its reinvested share (flows.divPool), each in proportion to what it received
  const divG = world.flows.divG, divHH = world.flows.divHH, divPool = world.flows.divPool;
  const nP = H ? H.cash.length / nS : 0;
  for (let n = 0; n < nN; n++) {
    if (!on(n, TAX.INCOME)) continue;
    const due = F.band[n * N_BAND + BAND.UPPER] * world.flows.payoutBase[n];
    if (!(due > 0)) continue;
    const e = effNation(world, n, TAX.INCOME, week) * due;
    const hh = divHH?.[n] ?? 0, gross = hh + (divPool?.[n] ?? 0), fHH = gross > 0 ? hh / gross : 0;
    let paid = 0;
    if (fHH > 0 && divG && nP) {
      for (let s = 0; s < nS; s++) {
        if (world.states.nation[s] !== n) continue;
        for (let p = 0; p < nP; p++) {
          const x = divG[s * nP + p];
          if (x > 0) paid += people.hhPayOut(world, s, HOLDER.TREASURY, n, e * fHH * x / hh, { prof: p }, TAX.INCOME);
        }
      }
    }
    const fromPool = Math.min(e * (1 - fHH), Math.max(0, world.nations.ownersCash[n]));
    if (fromPool > 0) { pay(world, HOLDER.OWNERS, n, HOLDER.TREASURY, n, fromPool); paid += fromPool; if (H?.ownTax) H.ownTax[n] += fromPool; }
    book(world, n, TAX.INCOME, due, Math.max(0, paid));
  }
  // tariffs (P2, already in the treasury): copied for the reports and the bonds' revenue
  const tw = world.nations.tariffWeek;
  if (tw) for (let n = 0; n < nN; n++) book(world, n, TARIFF_SLOT, tw[n], tw[n]);
}

/**
 * buildingTax(ctx, b): month end, called by production.settle before the cash checks. Land tax (farms) or profit tax
 * (other buildings) on max(0, profitMonth), BUILDING -> TREASURY of the state's nation, paid = min(eff x due, cash).
 * Treasury-owned buildings pay neither. profitMonth restarts at 0 either way.
 */
export function buildingTax(ctx, b) {
  const { world, tables } = ctx, F = world.fiscal;
  if (!F) return;
  const bd = world.buildings[b];
  const pm = bd.profitMonth ?? 0;
  bd.profitMonth = 0;
  const priv = privateFrac(bd);                    // Raymond, 18 Dec 2026: only the levels of private shares pay (a treasury share pays none)
  if (!(priv > 0)) return;
  const s = bd.state, n = world.states.nation[s];
  const t = isFarm(tables, bd.type) ? TAX.LAND : TAX.PROFIT;
  if (!F.on[n * N_TAX + t]) return;
  const due = F.rate[n * N_TAX + t] * Math.max(0, pm) * priv;
  if (!(due > 0)) return;
  const paid = Math.min(eff(world, n, s, t) * due, Math.max(0, bd.cash));
  if (paid > 0) pay(world, HOLDER.BUILDING, b, HOLDER.TREASURY, n, paid);
  book(world, n, t, due, Math.max(0, paid));
  stateBook(world, s, n, t, due, paid);
}
