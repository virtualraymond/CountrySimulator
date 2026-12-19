// Interests (specs/P5-politics.md s.5): leanings, clout, stances (calculated wants, leaders, stance mods), approval,
// moods and their outputs, top demands, leaders and temperament. Pure reads of the world except world.politics.

import { G, LG_IDS, NG, NLG, L, MILL, SQ, EX, LG, GR, REF, V3_LEAN, V3TYPE, V3STRATA, V3_FARM, WAGE_TARGET, PARTS, FRANCHISE, ORG_BASE, CLOUT, ORG_LAW, APPROVAL, TAX_STANCE,
  BUDGET_STANCE, PHASE_APPROVAL, PHASE, MOOD, UNREST, LEADER, LEADER_SHIFT, LEADER_NAMES, TOWN_PROFS, clamp, CLS } from './consts.js';
import { lawInfo, lawRow, lawOpen, clsOf, classMap } from './laws.js';
import * as gates from '../research/gates.js';
import { privateBook } from '../finance/shares.js';
import { profInfo, nationJobless, stateHeads } from './inputs.js';
import { solOf } from '../people.js';

const nid = (tables, n) => tables.nations.rows[n]?.id ?? n;
const LEAGUE_PROFS = ['hands', 'operatives', 'mechanics'];

// ---------------------------------------------------------------- stance (s.5.3)

/** baseStance(ctx, n, g, row): calculated want (127 -> table) + leader shift + live stance mods + phase mods, unclamped. */
function rawStance(world, info, n, g, row) {
  const P = world.politics, nL = info.nL;
  const c = P.calc[(n * NG + g) * nL + row];
  let s = c === 127 ? info.stance[row * NG + g] : c;
  const lt = P.leader[n * NG + g];
  if (lt !== LEADER.UNSET) for (const [lg, st] of LEADER_SHIFT[g][lt]) if (info.rowOf[lg][st] === row) s += 1;
  for (const m of P.stanceMods) if (m.nation === n && m.group === g && m.step === row && m.until > world.week) s += m.add;
  if (world.banks?.phase?.[n] === PHASE.DEPRESSION) {
    if (g === MILL && row === info.rowOf[L.TARIFF][2]) s += 1;
    if (g === EX && row === info.rowOf[L.PUBLIC_SPENDING][0]) s += 1;
  }
  return s;
}

/** stance(world, tables, n, g, row) -> integer -2..+2. */
export function stance(world, tables, n, g, row) {
  return clamp(rawStance(world, lawInfo(tables), n, g, row), -2, 2);
}

// ---------------------------------------------------------------- leanings (s.5.1, yearly)

/** stateClass value: book of n's private buildings by class (farm, mine, works, other). */
function assetsByClass(world, tables, n) {
  const out = [0, 0, 0, 0];
  for (const b of world.buildings) {
    if (world.states.nation[b.state] !== n || b.closed) continue;
    if (tables.buildings?.rows[tables.buildings.index.get(b.type)]?.public) continue;
    out[clsOf(tables, b)] += b.book == null ? (b.ownerType === 4 ? 0 : b.capacity) : privateBook(b);   // the private shares' book only (Raymond, 18 Dec 2026)
  }
  return out;
}

/**
 * v3Weight(type, sol, lit, farm, homestead, religiousSchools) -> Victoria 3 pop weights [industrialists, landowners,
 * trade_unions, rural_folk, intelligentsia, petty_bourgeoisie, armed_forces, devout] of a pop of V3 type `type` at standard of
 * living `sol` (V3 points), literacy `lit` (0-1), employed on the land when `farm`. The terms of common/interest_groups/00_*.txt
 * pop_weight that our world can hold (no cultures: every pop accepted; no clergy, officers, soldiers or arms works yet; no
 * leader popularity or in-government multipliers). Each total is floored at 0.
 */
export function v3Weight(type, sol, lit, farm, homestead, religiousSchools) {
  const strata = V3STRATA[type] ?? 'lower', is = (t) => (type === t ? 1 : 0);
  // 00_industrialists.txt: capitalists 250 + SoL, engineers 50 + 2 SoL, shopkeepers 25 + 2.5 SoL
  const ind = is('capitalists') * (250 + sol) + is('engineers') * (50 + 2 * sol) + is('shopkeepers') * (25 + 2.5 * sol);
  // 00_landowners.txt: aristocrats 250, clergymen 50, officers 25, farmers 25 + SoL (x1.25 under peasant proprietorship)
  const land = is('aristocrats') * 250 + is('clergymen') * 50 + is('officers') * 25 + is('farmers') * (25 + sol) * (homestead ? 1.25 : 1);
  // 00_trade_unions.txt: URBAN_POP 50 (middle strata minus SoL + 10), machinists 150, laborers 100 (50 on the land), clerks 35 - SoL
  const tu = (farm ? 0 : 50 - (strata === 'middle' ? sol + 10 : 0)) + is('machinists') * 150 + is('laborers') * (farm ? 50 : 100)
    + is('clerks') * (35 - sol);
  // 00_rural_folk.txt: RURAL_POP 100 (clergymen 25), farmers 200, peasants 200, clergymen 75
  const rf = (farm ? (type === 'clergymen' ? 25 : 100) : 0) + is('farmers') * 200 + is('peasants') * 200 + is('clergymen') * 75;
  // 00_intelligentsia.txt: academics 250, bureaucrats 150, clerks 50, literacy 50%+ adds 20 x literacy
  const intel = is('academics') * 250 + is('bureaucrats') * 150 + is('clerks') * 50 + (lit >= 0.5 ? 20 * lit : 0);
  // 00_petty_bourgeoisie.txt: POP_BASE_ATTRACTION 2 SoL (lower strata above 10 SoL) or 3 SoL (middle strata); shopkeepers
  // 150, clerks 75 + SoL, engineers 50, farmers 25 under HOMESTEADING_LAW (law_peasant_proprietorship); URBAN_POP 2 SoL from 10 SoL
  const pb = (strata === 'lower' ? (sol > 10 ? 2 * sol : 0) : strata === 'middle' ? 3 * sol : 0) + is('shopkeepers') * 150
    + is('clerks') * (75 + sol) + is('engineers') * 50 + (homestead ? is('farmers') * 25 : 0) + (!farm && sol >= 10 ? 2 * sol : 0);
  // 00_armed_forces.txt: POP_NOT_DISCRIMINATED 25, aristocrats 5, officers 250, soldiers 100
  const af = 25 + is('aristocrats') * 5 + is('officers') * 250 + is('soldiers') * 100;
  // 00_devout.txt: base 25, clergymen 250, peasants 100; x (1 + schools institution level / 10) under law_religious_schools; -15 x literacy
  const dv = (25 + is('clergymen') * 250 + is('peasants') * 100) * (religiousSchools ? 1 + WAGE_TARGET.INSTITUTION_LEVELS / 10 : 1) - 15 * lit;
  return [ind, land, tu, rf, intel, pb, af, dv].map((x) => Math.max(0, x));
}
const V3_COL = Object.freeze({ [V3_LEAN[0]]: 5, [V3_LEAN[1]]: 6, [V3_LEAN[2]]: 7 });   // our V3-led groups -> v3Weight column

/** v3Shares(ctx, pin, n) -> F64 nP x V3_LEAN.length: heads-weighted share of each profession Victoria 3 gives those groups. */
function v3Shares(ctx, pin, n) {
  const { world, tables } = ctx, P = world.politics, PI = profInfo(tables), nP = PI.nP, nV = V3_LEAN.length;
  const homestead = P.law[n * NLG + L.LAND_REFORM] === 3, rel = P.law[n * NLG + L.EDUCATION] === 1;
  const out = new Float64Array(nP * nV), hp = new Float64Array(nP);
  for (let s = 0; s < pin.nS; s++) {
    if (world.states.nation[s] !== n) continue;
    for (let p = 0; p < nP; p++) {
      const id = PI.ids[p] ?? '', type = V3TYPE[id], g = s * nP + p, h = pin.heads[g];
      if (!type || !(h > 0)) continue;
      const fs = P.fix?.sol?.[g], fl = P.fix?.lit?.[g];   // politics.fix (scenario / test) replaces computed values
      const sol = Number.isFinite(fs) ? fs : solOf(world, g), lit = Number.isFinite(fl) ? fl : pin.lit[g], f = V3_FARM[id] ?? 0;
      const fc = P.fix?.city?.[s], city = Number.isFinite(fc) ? fc : pin.city[s];
      const farmShare = f === 1 ? 1 : f === -1 ? 1 - clamp(city, 0, 1) : 0;
      const wf = v3Weight(type, sol, lit, true, homestead, rel), wt = v3Weight(type, sol, lit, false, homestead, rel);
      let tot = 0; const w = wf.map((x, i) => { const v = farmShare * x + (1 - farmShare) * wt[i]; tot += v; return v; });
      if (!(tot > 0)) continue;
      hp[p] += h;
      for (let k = 0; k < nV; k++) out[p * nV + k] += h * w[V3_COL[V3_LEAN[k]]] / tot;
    }
  }
  for (let p = 0; p < nP; p++) if (hp[p] > 0) for (let k = 0; k < nV; k++) out[p * nV + k] /= hp[p];
  return out;
}

/** computeLean(ctx, pin, n): politics.lean[n, p, g] (percent, rows sum 100), steps 1-5 of s.5.1. Petite Bourgeoisie, Armed
 *  Forces and Devout take the share of each profession Victoria 3's pop weights give them (v3Weight); the other six split the rest
 *  by the table's leanings, drift and ownership. */
export function computeLean(ctx, pin, n) {
  const { world, tables } = ctx, P = world.politics, PI = profInfo(tables), nP = PI.nP;
  const igRows = tables.interest_groups?.rows ?? [];
  // yeoman share (heads-weighted over the nation's cottagers)
  let yh = 0, yy = 0;
  for (let s = 0; s < pin.nS; s++) {
    if (world.states.nation[s] !== n || PI.cottagers < 0) continue;
    const h = pin.heads[s * nP + PI.cottagers]; yh += h; yy += h * pin.yeoman[s];
  }
  const y = yh > 0 ? yy / yh : 0;
  const tenure = P.law[n * NLG + L.LAND_REFORM];
  const v3 = v3Shares(ctx, pin, n), nV = V3_LEAN.length;
  for (let p = 0; p < nP; p++) {
    const pid = PI.ids[p] ?? '';
    const lean = new Float64Array(NG);
    if (pid === 'proprietors') {
      const a = assetsByClass(world, tables, n);
      const bk = a[0] + a[1] + a[2] + a[3];
      if (bk > 0) {
        const ex = a[3] + Math.max(0, world.banks?.capital?.[n] ?? 0);
        const tot = a[0] + a[1] + a[2] + ex;
        lean[SQ] = 100 * a[0] / tot; lean[MILL] = 100 * (a[1] + a[2]) / tot; lean[EX] = 100 * ex / tot;
      } else { lean[MILL] = 60; lean[EX] = 30; lean[SQ] = 10; }
    } else {
      let sum = 0;
      for (let g = 0; g < NG; g++) {
        const v = V3_LEAN.includes(g) ? 0 : igRows[g]?.leanings?.[pid];
        lean[g] = typeof v === 'number' ? v : 0; sum += lean[g];
      }
      if (!(sum > 0)) for (let g = 0; g < NG; g++) lean[g] = V3_LEAN.includes(g) ? 0 : 100 / (NG - nV);
      if (pid === 'cottagers') { lean[SQ] -= 10 * y; lean[GR] += 10 * y; }
      if (pid === 'farmers' && tenure === 0) { lean[SQ] += 15; lean[GR] -= 15; }
      if (pid !== 'gentry' && P.rwN >= 4) {               // drift on the 3-year real-wage change
        const r0 = P.rwYear[(n * nP + p) * 4], r3 = P.rwYear[(n * nP + p) * 4 + 3];
        const D = r3 > 0 ? r0 / r3 - 1 : 0;
        const shift = Math.min(20, 100 * Math.abs(D));
        if (shift > 0) {
          const to = D < 0 ? (pid === 'cottagers' || pid === 'farmers' ? GR : LG) : (pid === 'merchants' ? EX : REF);
          if (D > 0 || pid === 'cottagers' || pid === 'farmers' || TOWN_PROFS.includes(pid)) {
            const others = 100 - lean[to], moved = Math.min(shift, others);
            if (others > 0) for (let g = 0; g < NG; g++) if (g !== to) lean[g] -= moved * lean[g] / others;
            lean[to] += moved;
          }
        }
      }
      for (let g = 0; g < NG; g++) if (lean[g] < 0) lean[g] = 0;
      let t = 0; for (let g = 0; g < NG; g++) t += lean[g];
      if (t > 0) for (let g = 0; g < NG; g++) lean[g] *= 100 / t;
    }
    let vs = 0;
    for (let k = 0; k < nV; k++) vs += v3[p * nV + k];
    if (vs > 0) {
      for (let g = 0; g < NG; g++) lean[g] *= 1 - vs;
      for (let k = 0; k < nV; k++) lean[V3_LEAN[k]] = 100 * v3[p * nV + k];
    }
    P.lean.set(lean, (n * nP + p) * NG);
  }
}

// ---------------------------------------------------------------- clout (s.5.2, monthly)

function orgModSum(P, n, p, week) {
  let a = 0;
  for (const m of P.orgMods) {
    if (m.nation !== n || (m.prof !== -1 && m.prof !== p) || m.until <= week) continue;
    let f = 1;
    if (m.decay) for (let y = Math.floor((week - m.since) / 52); y > 0; y--) f *= CLOUT.ORG_DECAY;
    a += m.add * f;
  }
  return a;
}

/** minePort(world, tables) -> U8 nS: state has a mine-class or port building. */
function minePort(world, tables) {
  const out = new Uint8Array(world.dims.nStates);
  for (const b of world.buildings) if (!b.closed && (b.type === 'port' || clsOf(tables, b) === CLS.MINE)) out[b.state] = 1;
  return out;
}

/**
 * computeClout(ctx, pin): weightS[s, g], clout[n, g] (s.5.2); scratch.wPG F64 nN x nP x NG (weight by profession and
 * group, for approval's real-wage term). politics.fix.clout overrides per entry.
 */
export function computeClout(ctx, pin) {
  const { world, tables } = ctx, P = world.politics, PI = profInfo(tables), nP = PI.nP, week = world.week;
  const nN = world.dims.nNations, nS = world.dims.nStates;
  const wPG = new Float64Array(nN * nP * NG), wSPG = new Float64Array(nS * nP * NG);
  ctx.scratch.politicsWPG = wPG;
  ctx.scratch.politicsWSPG = wSPG;     // weight by state, profession and group: approval's radicals / loyalists line
  const mp = minePort(world, tables);
  P.weightS.fill(0);
  const total = new Float64Array(nN), byG = new Float64Array(nN * NG);
  const slumpN = new Float64Array(nN);
  for (let n = 0; n < nN; n++) slumpN[n] = Math.max(0, nationJobless(pin, world, n) - CLOUT.SLUMP_FROM);
  for (let s = 0; s < nS; s++) {
    const n = world.states.nation[s];
    if (n < 0) continue;
    const fr = P.law[n * NLG + L.FRANCHISE], comb = P.law[n * NLG + L.COMBINATION];
    const press = P.law[n * NLG + L.PRESS], hours = P.law[n * NLG + L.WORKING_HOURS];
    const y = pin.yeoman[s], wF = pin.wFarm[s];
    for (let p = 0; p < nP; p++) {
      const i = s * nP + p, h = pin.heads[i];
      if (!(h > 0)) continue;
      const pid = PI.ids[p] ?? '';
      let F = FRANCHISE[pid]?.[fr] ?? 1;
      if (pid === 'cottagers' && fr === 0) F = CLOUT.CROWN_COTTAGER + CLOUT.CROWN_YEOMAN * y;
      let spare = wF > 0 ? h * Math.max(0, pin.inc[i] - CLOUT.SPARE_FLOOR * wF) / wF : 0;
      if (pid === 'cottagers') spare *= 1 + y;
      const league = LEAGUE_PROFS.includes(pid);
      let org = (ORG_BASE[pid] ?? 1) + orgModSum(P, n, p, week)
        + CLOUT.LIT_ORG * (pin.lit[i] - P.lit0[i]) + CLOUT.CITY_ORG * (pin.city[s] - P.city0[s])
        + ORG_LAW.PRESS[press];
      if (league) org += ORG_LAW.COMBINATION[comb] + (hours >= 1 ? ORG_LAW.LEAGUES_HOURS : 0) - slumpN[n];
      if (pid === 'hands' && mp[s]) org += CLOUT.HANDS_PORT_ORG;
      org = clamp(org, CLOUT.ORG_MIN, CLOUT.ORG_MAX);
      const headW = h * F * org, incW = CLOUT.SPARE_WEIGHT * spare * org;
      const lo = (n * nP + p) * NG;
      for (let g = 0; g < NG; g++) {
        let v = (pid === 'merchants' ? headW : headW + incW) * P.lean[lo + g] / 100;
        if (pid === 'merchants' && g === EX) v += incW;
        P.weightS[s * NG + g] += v;
        wPG[lo + g] += v;
        wSPG[i * NG + g] = v;
        byG[n * NG + g] += v;
        total[n] += v;
      }
    }
  }
  if (P.orgMult?.length) {                  // enactment events: a group's organisation x (1 + sum mult), feeding its clout
    const add = new Float64Array(nN * NG);
    for (const m of P.orgMult) if (m.until > week && m.nation >= 0 && m.nation < nN) add[m.nation * NG + m.group] += m.mult;
    for (let n = 0; n < nN; n++) {
      total[n] = 0;
      for (let g = 0; g < NG; g++) { byG[n * NG + g] *= Math.max(0, 1 + add[n * NG + g]); total[n] += byG[n * NG + g]; }
    }
  }
  const fix = P.fix?.clout;
  for (let n = 0; n < nN; n++) {
    for (let g = 0; g < NG; g++) {
      const k = n * NG + g;
      P.clout[k] = total[n] > 0 ? byG[k] / total[n] : 1 / NG;
      if (fix && !Number.isNaN(fix[k])) P.clout[k] = fix[k];
    }
  }
}

// ---------------------------------------------------------------- approval (s.5.4, monthly)

/** grainRatio(P, world, pin, n) -> 12-month mean / 60-month mean of grainRing (heads-weighted over n's states). */
export function grainRatio(world, pin, n) {
  const P = world.politics, nS = world.dims.nStates;
  let a = 0, b = 0, w = 0;
  for (let s = 0; s < nS; s++) {
    if (world.states.nation[s] !== n) continue;
    const h = stateHeads(pin, s) || 1;
    let m12 = 0, m60 = 0;
    for (let k = 0; k < 60; k++) {
      const v = P.grainRing[s * 60 + ((P.grainPos - 1 - k + 600) % 60)];
      m60 += v; if (k < 12) m12 += v;
    }
    a += h * m12 / 12; b += h * m60 / 60; w += h;
  }
  return b > 0 ? a / b : 1;
}

function profitTerm(P, n) {
  if (P.months < 24) return 0;
  let a = 0, b = 0;
  for (let k = 0; k < 24; k++) {
    const v = P.profRing[n * 24 + ((P.months - 1 - k + 2400) % 24)];
    if (k < 12) a += v; else b += v;
  }
  if (!(b > 0)) return 0;
  return a < 0.8 * b ? -2 : a > 1.2 * b ? 1 : 0;
}

/**
 * turmoilPart(world, wSPG, n, g, nP): V3 gives +15 approval when all of a group's political strength is loyalist and -15 when
 * all radical; our scale is half V3's: 7.5 x (loyal share - radical share), the shares weighted by the group's weight in each
 * state x profession of the nation (computeClout's wSPG). 0 before the first turmoil update.
 */
export function turmoilPart(world, wSPG, n, g, nP) {
  const P = world.politics;
  if (!wSPG || !P.rad || P.rad.length !== world.dims.nStates * nP) return 0;
  let w = 0, d = 0;
  for (let s = 0; s < world.dims.nStates; s++) {
    if (world.states.nation[s] !== n) continue;
    for (let p = 0; p < nP; p++) { const x = wSPG[(s * nP + p) * NG + g]; if (x > 0) { w += x; d += x * (P.loy[s * nP + p] - P.rad[s * nP + p]); } }
  }
  return w > 0 ? UNREST.APPROVAL * d / w : 0;
}

/** computeApproval(ctx, pin, n): approval[n, g] and parts (s.5.4); politics.fix.approval overrides. */
export function computeApproval(ctx, pin, n) {
  const { world, tables } = ctx, P = world.politics, info = lawInfo(tables), week = world.week;
  const PI = profInfo(tables), nP = PI.nP, wPG = ctx.scratch.politicsWPG;
  const jobless = nationJobless(pin, world, n);
  const phase = world.banks?.phase?.[n] ?? -1;
  const gr = grainRatio(world, pin, n);
  const debt = world.nations.debt?.[n] ?? 0, out = world.nations.outputYear?.[n] ?? 0;
  const slump = jobless >= APPROVAL.SLUMP_JOBLESS || phase === PHASE.DEPRESSION;
  const landTax = pin.taxRate[n * 5 + 1];
  let breadAny = false;
  for (let s = 0; s < pin.nS; s++) if (world.states.nation[s] === n && ctx.scratch.politicsBread?.[s]) breadAny = true;
  let orbit = false;
  for (let m = 0; m < world.dims.nNations; m++) if (m !== n && world.diplo.sway[m * world.dims.nNations + n] > APPROVAL.ORBIT_SWAY) orbit = true;
  const fix = P.fix?.approval;
  if (P.parts.length !== world.dims.nNations * NG * PARTS.length) P.parts = new Float64Array(world.dims.nNations * NG * PARTS.length);
  for (let g = 0; g < NG; g++) {
    const k = n * NG + g, parts = new Float64Array(PARTS.length);
    // law and custom
    let sum = 0, custom = 0;
    for (let lg = 0; lg < NLG; lg++) {
      const row = lawRow(info, lg, P.law[n * NLG + lg]);
      if (row < 0) continue;
      const st = clamp(rawStance(world, info, n, g, row), -2, 2);
      sum += st;
      if (st > 0 && week - P.since[n * NLG + lg] >= APPROVAL.CUSTOM_WEEKS) custom += APPROVAL.CUSTOM_PER;
    }
    parts[0] = clamp(2 * sum / APPROVAL.LAW_DIV, -APPROVAL.LAW_CAP, APPROVAL.LAW_CAP);
    parts[1] = Math.min(APPROVAL.CUSTOM_CAP, custom);
    // taxes (customs left out; stamp duty 0, R22)
    let tax = 0;
    for (let t = 0; t < 5; t++) tax += clamp(TAX_STANCE[t][g] * pin.taxRate[n * 5 + t] / APPROVAL.TAX_UNITS[t], -APPROVAL.TAX_CAP, APPROVAL.TAX_CAP);
    parts[2] = tax;
    parts[3] = BUDGET_STANCE[g] * clamp((pin.spendRatio[n] - 1) / APPROVAL.BUDGET_UNIT, -APPROVAL.BUDGET_CAP, APPROVAL.BUDGET_CAP);
    // works programme and debt
    let works = 0;
    if (pin.worksOn[n] && slump) works += g === LG ? 2 : g === GR ? 1 : g === SQ && landTax > 0 ? -1 : 0;
    if (g === EX && out > 0) works -= Math.min(APPROVAL.DEBT_CAP, Math.max(0, (debt / out - APPROVAL.DEBT_FROM) / APPROVAL.DEBT_STEP));
    parts[4] = works;
    // conditions (N)
    let rwW = 0, rwS = 0;
    if (wPG) for (let p = 0; p < nP; p++) {
      const wt = wPG[(n * nP + p) * NG + g];
      if (!(wt > 0)) continue;
      let r = 0, h = 0;
      for (let s = 0; s < pin.nS; s++) if (world.states.nation[s] === n) { const x = pin.heads[s * nP + p]; r += x * pin.lsr[s * nP + p]; h += x; }
      if (h > 0) { rwS += wt * (r / h - 1); rwW += wt; }
    }
    let cond = clamp(APPROVAL.RW_MULT * (rwW > 0 ? rwS / rwW : 0), APPROVAL.RW_MIN, APPROVAL.RW_MAX);
    if (g === LG) cond -= Math.min(APPROVAL.LG_JOBLESS_CAP, Math.max(0, (jobless - APPROVAL.LG_JOBLESS_FROM) * APPROVAL.LG_JOBLESS_MULT));
    if (g === SQ) cond += gr < 0.7 ? -3 : gr > 1.3 ? 2 : 0;
    if (g === GR && gr < 0.8) cond -= 2;
    if (g === LG && breadAny) cond -= 2;
    if (g === MILL) cond += profitTerm(P, n);
    parts[5] = cond;
    // credit phase: full while in phase, the ended phase fading over 26 weeks
    let ph = 0;
    const lent = (world.central?.lent?.[n] ?? 0) > 0;
    const phaseVal = (f) => (f === PHASE.PANIC && g === EX && lent ? -1 : PHASE_APPROVAL[f]?.[g] ?? 0);
    if (phase >= 0) ph += phaseVal(phase);
    if (P.endedPhase[n] >= 0 && P.endedPhase[n] !== phase) {
      const f = 1 - (week - P.phaseEnd[n]) / APPROVAL.PHASE_FADE;
      if (f > 0) ph += phaseVal(P.endedPhase[n]) * f;
    }
    parts[6] = ph;
    let mem = 0;
    for (const m of P.memory) if (m.nation === n && m.group === g && m.until > week) mem += m.value;
    parts[7] = mem;
    parts[8] = orbit && (g === SQ || g === LG || g === GR) ? APPROVAL.ORBIT : 0;
    parts[9] = turmoilPart(world, ctx.scratch.politicsWSPG, n, g, nP);
    let A = 0;
    for (let i = 0; i < parts.length; i++) A += parts[i];
    P.parts.set(parts, k * PARTS.length);
    P.approval[k] = clamp(A, APPROVAL.MIN, APPROVAL.MAX);
    if (fix && !Number.isNaN(fix[k])) P.approval[k] = fix[k];
  }
}

// ---------------------------------------------------------------- moods and outputs (s.5.4-5.5)

export const strOf = (P, n, g) => Math.min(1, P.clout[n * NG + g] / APPROVAL.STR_CLOUT);

/** updateMoods(ctx, n) -> [g entering Defiant]. Reason on change (3 largest parts). */
export function updateMoods(ctx, n) {
  const { world, tables } = ctx, P = world.politics, entering = [];
  for (let g = 0; g < NG; g++) {
    const k = n * NG + g, A = P.approval[k];
    const m = A <= APPROVAL.DEFIANT && P.clout[k] >= APPROVAL.DEFIANT_CLOUT ? -2 : A <= APPROVAL.ANGRY ? -1 : A >= APPROVAL.PLEASED ? 1 : 0;
    if (m === P.mood[k]) continue;
    if (m === -2) entering.push(g);
    P.mood[k] = m;
    const parts = PARTS.map((id, i) => ({ factor: id, value: P.parts[k * PARTS.length + i] }))
      .sort((a, b) => Math.abs(b.value) - Math.abs(a.value)).slice(0, 3);
    ctx.reason({ kind: 'politics', actor: { type: 'group', id: G[g], nation: nid(tables, n) },
      act: m === 1 ? 'pleased' : m === 0 ? 'content' : m === -1 ? 'angry' : 'defiant', amount: A, because: parts });
    if (m < 0) ctx.alert({ kind: m === -2 ? 'defiant' : 'group-angry', nation: nid(tables, n), group: G[g] });
  }
  return entering;
}

/** moodOutputs(ctx, pin, n): investMult, confAdd, premiumAdd, farmTaxMult, researchMult, campaignCostMult, moodOut / moodOffer (s.5.5). */
export function moodOutputs(ctx, pin, n) {
  const { world } = ctx, P = world.politics, week = world.week;
  let inv = 1, conf = 0, prem = 0, farmTax = 1, research = 1;
  const out = [1, 1, 1, 1], offer = [1, 1, 1, 1];
  for (let g = 0; g < NG; g++) {
    const md = P.mood[n * NG + g], str = strOf(P, n, g);
    if (md === 1) {
      if (g === MILL) inv *= 1 + MOOD.MILL_PLEASED * str;
      if (g === SQ) out[CLS.FARM] *= 1 + MOOD.SQ_PLEASED * str;
      if (g === EX) conf += MOOD.EX_PLEASED * str;
      if (g === LG) { out[CLS.WORKS] *= 1 + MOOD.LG_PLEASED * str; out[CLS.MINE] *= 1 + MOOD.LG_PLEASED * str; }
      if (g === GR) out[CLS.FARM] *= 1 + MOOD.GR_PLEASED * str;
      if (g === REF) research *= 1 + MOOD.REF_PLEASED * str;
    } else if (md < 0) {
      if (g === MILL) inv *= 1 - MOOD.MILL_ANGRY * str;
      if (g === SQ) farmTax = 1 - MOOD.SQ_ANGRY_TAX * str;
      if (g === EX) { conf -= MOOD.EX_ANGRY * str; prem += MOOD.EX_ANGRY_PREMIUM * str; }
      if (g === GR) offer[CLS.FARM] *= 1 - MOOD.GR_ANGRY_OFFER * str;
    }
  }
  // unrest lowers confidence (heads-weighted national mean)
  let u = 0, h = 0;
  for (let s = 0; s < pin.nS; s++) if (world.states.nation[s] === n) { const x = stateHeads(pin, s); u += x * P.unrest[s]; h += x; }
  const avgU = h > 0 ? u / h : 0;
  conf -= Math.min(MOOD.UNREST_CONF_CAP, MOOD.UNREST_CONF_MULT * Math.max(0, avgU - MOOD.UNREST_CONF_FROM));
  // timed mods of nation fields
  for (const m of P.mods) {
    if (m.nation !== n || m.until <= week) continue;
    if (m.field === 'investMult') inv *= m.mult;
    else if (m.field === 'premiumAdd') prem += m.add;
  }
  P.investMult[n] = inv; P.confAdd[n] = conf; P.premiumAdd[n] = prem; P.farmTaxMult[n] = farmTax; P.researchMult[n] = research;
  P.campaignCostMult[n] = P.boycott[n] ? 1.5 : 1;
  P.moodOut.set(out, n * 4); P.moodOffer.set(offer, n * 4);
}

// ---------------------------------------------------------------- top demands (s.8)

/** topDemands(ctx, people, pin, n): demand[n, g] = the open adjacent step with the largest stance gain > 0. */
export function topDemands(ctx, people, pin, n) {
  const { world, tables } = ctx, P = world.politics, info = lawInfo(tables);
  const jobless = nationJobless(pin, world, n);
  for (let g = 0; g < NG; g++) {
    let best = -1, gain = 0;
    const consider = (lg, step) => {
      const row = lawRow(info, lg, step);
      if (row < 0) return;
      if (g === LG && lg === L.WORKING_HOURS && step === 2 && jobless >= 0.08) return;
      if (!lawOpen(ctx, people, n, lg, step).ok) return;
      const cur = lawRow(info, lg, P.law[n * NLG + lg]);
      const d = stance(world, tables, n, g, row) - stance(world, tables, n, g, cur);
      if (d > gain) { gain = d; best = row; }
    };
    const relief = P.law[n * NLG + L.POOR_RELIEF];
    if (g === LG && jobless >= 0.08 && relief + 1 < info.nSteps[L.POOR_RELIEF]
      && lawOpen(ctx, people, n, L.POOR_RELIEF, relief + 1).ok) best = lawRow(info, L.POOR_RELIEF, relief + 1);
    else for (let lg = 0; lg < NLG; lg++) {
      const cur = P.law[n * NLG + lg];
      if (lg === L.HOUSING) { for (let st = 0; st < info.nSteps[lg]; st++) if (st !== cur) consider(lg, st); }
      else { consider(lg, cur - 1); consider(lg, cur + 1); }
    }
    const k = n * NG + g;
    if (P.demand[k] !== best) { P.demand[k] = best; P.demandSince[k] = world.week; }
  }
}

// ---------------------------------------------------------------- leaders and temperament (s.5.8)

/** fitType(ctx, pin, n, g) -> the leader type that fits current conditions (s.5.8, N rules). */
function fitType(ctx, pin, n, g) {
  const { world, tables } = ctx, P = world.politics, info = lawInfo(tables);
  const phase = world.banks?.phase?.[n] ?? -1;
  switch (g) {
    case MILL: {
      const calc = (row) => { const c = P.calc[(n * NG + g) * info.nL + row]; return c === 127 ? info.stance[row * NG + g] : c; };
      return calc(info.rowOf[L.TARIFF][2]) > calc(info.rowOf[L.TARIFF][0]) ? 0 : 1;
    }
    case SQ: return grainRatio(world, pin, n) > 1.0 ? 1 : 0;
    case EX: return phase === PHASE.EXPANSION || phase === PHASE.OVERHEATING ? 1 : 0;
    case LG: return P.law[n * NLG + L.COMBINATION] === 0 || nationJobless(pin, world, n) > 0.10 ? 1 : 0;
    case GR: {
      const y = (k) => P.grainYear[n * 4 + k];
      return P.grainN >= 4 && y(0) < y(1) && y(1) < y(2) && y(2) < y(3) ? 0 : 1;
    }
    default: return P.law[n * NLG + L.PRESS] === 3 ? 0 : 1;
  }
}

/** drawLeaders(ctx, pin, n, first): start (50/50) or retirements (60% to the fitting type). */
export function drawLeaders(ctx, pin, n, first) {
  const { world, tables } = ctx, P = world.politics, r = ctx.rng.stream('politics');
  for (let g = 0; g < NG; g++) {
    const k = n * NG + g;
    if (first) {
      const u = r.next(), yrs = LEADER.RETIRE_MIN + r.int(LEADER.RETIRE_SPAN);
      if (P.retire[k] < 0) P.retire[k] = world.week + 52 * yrs;
      if (P.leader[k] === LEADER.UNSET) P.leader[k] = u < 0.5 ? 0 : 1;
      continue;
    }
    if (world.week < P.retire[k]) continue;
    const fit = fitType(ctx, pin, n, g);
    const t = r.next() < LEADER.FIT ? fit : 1 - fit;
    P.retire[k] = world.week + 52 * (LEADER.RETIRE_MIN + r.int(LEADER.RETIRE_SPAN));
    if (t !== P.leader[k]) {
      P.leader[k] = t;
      ctx.reason({ kind: 'politics', actor: { type: 'group', id: G[g], nation: nid(tables, n) }, act: 'leader',
        target: { type: 'leader', id: LEADER_NAMES[g][t] }, amount: t, because: [{ factor: 'fit', value: fit }] });
    }
  }
}

/** temperament(ctx, n): lead (argmax clout), ruling (lead held 104 weeks), temper; reasons and alert on change. */
export function temperament(ctx, n) {
  const { world, tables } = ctx, P = world.politics, week = world.week;
  let lead = 0;
  for (let g = 1; g < NG; g++) if (P.clout[n * NG + g] > P.clout[n * NG + lead]) lead = g;
  const because = [{ factor: 'clout', value: P.clout[n * NG + lead] }];
  const actor = { type: 'nation', id: nid(tables, n) };
  if (P.lead[n] !== lead) {
    P.lead[n] = lead; P.leadSince[n] = week;
    ctx.reason({ kind: 'politics', actor, act: 'lead', target: { type: 'group', id: G[lead] }, amount: P.clout[n * NG + lead], because });
  }
  if (P.ruling[n] < 0) { P.ruling[n] = lead; P.rulingSince[n] = 0; }
  else if (P.ruling[n] !== lead && week - P.leadSince[n] >= LEADER.RULE_WEEKS) setRuling(ctx, n, lead, 'lead');
  const t = P.ruling[n] * 2 + P.leader[n * NG + P.ruling[n]];
  if (P.temper[n] !== t) {
    const was = P.temper[n];
    P.temper[n] = t;
    if (was >= 0) {
      ctx.alert({ kind: 'temperament', nation: nid(tables, n), group: G[P.ruling[n]], leader: LEADER_NAMES[P.ruling[n]][t % 2] });
      ctx.reason({ kind: 'politics', actor, act: 'temperament', target: { type: 'group', id: G[P.ruling[n]] }, amount: t, because });
    }
  }
}

/** setRuling(ctx, n, g, why): ruling group changes (lead held 104 weeks, or a regime fall). */
export function setRuling(ctx, n, g, why) {
  const { world, tables } = ctx, P = world.politics;
  P.ruling[n] = g; P.rulingSince[n] = world.week;
  ctx.reason({ kind: 'politics', actor: { type: 'nation', id: nid(tables, n) }, act: 'ruling', target: { type: 'group', id: G[g] },
    amount: P.clout[n * NG + g], because: [{ factor: 'clout', value: P.clout[n * NG + g] }, { factor: 'why', value: why }] });
}

// ---------------------------------------------------------------- calculated wants (s.5.3, IG s.4, yearly)

/**
 * calcWants(ctx, pin, n): each true test writes its "if true" stances into politics.calc, false restores the table
 * (127) or writes the "if false" column where IG s.4 gives one (Exchange Public spending). A test whose input is
 * absent counts false (Millmasters Education: vacancies; Grange Monetary: farm debt; Grange Public spending: freight
 * share). Reason 'want' on each flip.
 */
export function calcWants(ctx, pin, n) {
  const { world, tables } = ctx, P = world.politics, info = lawInfo(tables), nL = info.nL;
  const nN = world.dims.nNations, nG = world.dims.nGoods, bk = world.trade?.book;
  const imp = (g) => { let t = 0; if (bk) for (let m = 0; m < nN; m++) t += bk.year[(n * nN + m) * nG + g]; return t; };
  const exp = (g) => { let t = 0; if (bk) for (let m = 0; m < nN; m++) t += bk.year[(m * nN + n) * nG + g]; return t; };
  const grain = tables.goods.index.get('grain') ?? -1;
  const grainExporter = grain >= 0 && exp(grain) > imp(grain);
  const worksGoods = new Set();
  for (const r of tables.buildings?.rows ?? []) {
    if (classMap(tables).get(r.id) !== CLS.WORKS) continue;
    const o = tables.goods.index.get(r.output);
    if (o !== undefined) worksGoods.add(o);
  }
  let wImp = 0, wExp = 0, allImp = 0;
  for (const g of worksGoods) { wImp += imp(g); wExp += exp(g); }
  for (let g = 0; g < nG; g++) allImp += imp(g);
  const jobless = nationJobless(pin, world, n);
  let dr = 0, dh = 0;
  for (let s = 0; s < pin.nS; s++) if (world.states.nation[s] === n) { const h = stateHeads(pin, s); dr += h * pin.deathRate[s]; dh += h; }
  // net debtor abroad (bank-held bonds across borders, face value)
  let owe = 0, own = 0;
  for (const b of world.credit?.bonds ?? []) {
    if (b.holderType !== 'bank') continue;
    if (b.issuer === n && b.holder !== n) owe += b.face;
    if (b.holder === n && b.issuer !== n) own += b.face;
  }
  const rev = world.nations.revenueYear?.[n] ?? 0;
  let service = 0;
  for (const b of world.credit?.bonds ?? []) if (b.issuer === n) service += b.face * (b.rate ?? 0);
  let arable = false;
  for (let s = 0; s < pin.nS; s++) if (world.states.nation[s] === n && pin.arable[s]) arable = true;
  // tech rank thirds
  let rank = 1;
  const T = tables.techs, tech = world.nations.tech;
  if (T && tech) {
    const nT = T.rows.length, cnt = (m) => { let c = 0; for (let t = 0; t < nT; t++) c += tech[m * nT + t]; return c; };
    const mine = cnt(n);
    let above = 0;
    for (let m = 0; m < nN; m++) if (m !== n && cnt(m) > mine) above++;
    rank = above < nN / 3 ? 0 : above >= (2 * nN) / 3 ? 2 : 1;
  }
  const rules = [
    [MILL, L.TARIFF, wExp > wImp && wExp > 0, { 0: 2, 1: 0, 2: -1 }, null],
    [MILL, L.PATENTS, T && rank !== 1, rank === 0 ? { 2: 2 } : { 0: 1, 2: -1 }, null],
    [SQ, L.TARIFF, grainExporter, { 0: 2, 1: 0, 2: -1 }, null],
    [SQ, L.IMMIGRATION, arable, { 2: 1 }, null],
    [EX, L.MONETARY_STANDARD, owe > own, { 1: 1, 2: 1 }, null],
    [EX, L.PUBLIC_SPENDING, rev > 0 && service > 0.15 * rev, { 0: 2, 2: -2 }, { 0: 1, 1: 1 }],
    [LG, L.ECONOMIC_SYSTEM, P.clout[n * NG + LG] >= 0.40 && lawOpenTech(ctx, n, L.ECONOMIC_SYSTEM, 3), { 3: 2 }, null],
    [LG, L.TARIFF, jobless > 0.10 && allImp > 0, { 0: -1, 2: 1 }, null],
    [LG, L.IMMIGRATION, jobless < 0.04, { 1: 1, 2: -1 }, null],
    [LG, L.FACTORY_SMOKE, dh > 0 && dr / dh > 30, { 2: 1 }, null],
    [GR, L.TARIFF, grainExporter, { 0: 2, 1: 0, 2: -1 }, null],
    [GR, L.IMMIGRATION, P.law[n * NLG + L.LAND_REFORM] === 3, { 2: 2 }, null],
  ];
  for (const [g, lg, on, tv, fv] of rules) {
    const vals = on ? tv : fv ?? {};
    let flipped = false;
    for (let st = 0; st < info.nSteps[lg]; st++) {
      const row = info.rowOf[lg][st], k = (n * NG + g) * nL + row;
      const v = vals[st] ?? 127;
      if (P.calc[k] !== v) { P.calc[k] = v; flipped = true; }
    }
    if (flipped) ctx.reason({ kind: 'politics', actor: { type: 'group', id: G[g], nation: nid(tables, n) }, act: 'want',
      target: { type: 'lawGroup', id: LG_IDS[lg] }, amount: on ? 1 : 0, because: [{ factor: 'test', value: !!on }] });
  }
}

const lawOpenTech = (ctx, n, lg, step) => {
  const info = lawInfo(ctx.tables), row = lawRow(info, lg, step);
  return row >= 0 && gates.lawOpen(ctx.world, ctx.tables, n, info.ids[row]);
};
