import { securityEffects } from './security.js';
// Interests (specs/P5-politics.md s.5): leanings, clout, stances (calculated wants, leaders, stance mods), approval,
// moods and their outputs, top demands, leaders and temperament. Pure reads of the world except world.politics.

import { G, LG_IDS, NG, NLG, L, MILL, SQ, DV, AF, PB, LG, GR, REF, V3TYPE, V3STRATA, V3_FARM, WAGE_TARGET, PARTS, CLOUT, APPROVAL, TAX_STANCE,
  BUDGET_STANCE, PHASE_APPROVAL, PHASE, MOOD, UNREST, LEADER, LEADER_SHIFT, LEADER_NAMES, clamp, CLS, GOV_LAW } from './consts.js';
import { lawInfo, lawRow, lawOpen, classMap } from './laws.js';
import * as gates from '../research/gates.js';
import { pressure } from './loyalty.js';
import { appoint, confidenceLoss, legitimacyLevel, legitimacy, allocatePolitics, electionStep, updateGovernment, blocMask } from './elections.js';
import { profInfo, nationJobless, stateHeads } from './inputs.js';
import { starvation } from '../pop/starve.js';
import { solOf } from '../people.js';
import { cloutAdd } from '../progress/health.js';

const nid = (tables, n) => tables.nations.rows[n]?.id ?? n;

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
    if (g === MILL && row === info.rowOf[L.PUBLIC_SPENDING][0]) s += 1;
  }
  return s;
}

/** stance(world, tables, n, g, row) -> integer -2..+2. */
export function stance(world, tables, n, g, row) {
  return clamp(rawStance(world, lawInfo(tables), n, g, row), -2, 2);
}

// ---------------------------------------------------------------- leanings (s.5.1, yearly)

/**
 * v3Weight(type, sol, lit, farm, homestead, religiousSchools) -> Victoria 3 pop weights [industrialists, landowners,
 * trade_unions, rural_folk, intelligentsia, petty_bourgeoisie, armed_forces, devout] of a pop of V3 type `type` at standard of
 * living `sol` (V3 points), literacy `lit` (0-1), employed on the land when `farm`. The terms of common/interest_groups/00_*.txt
 * pop_weight that our world can hold (no cultures: every pop accepted; no soldiers or arms works yet; no
 * leader popularity or in-government multipliers). Each total is floored at 0.
 */
export function v3Weight(type, sol, lit, farm, homestead, religiousSchools, investment = WAGE_TARGET.INSTITUTION_LEVELS, policy = {}) {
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
  const intel = (policy.academia && type === 'aristocrats' ? (policy.bureau === 0 ? 75 : 25) : 0)
    + is('academics') * 250 + is('bureaucrats') * 150 + is('clerks') * 50 + (lit >= 0.5 ? 20 * lit : 0);
  // 00_petty_bourgeoisie.txt: POP_BASE_ATTRACTION 2 SoL (lower strata above 10 SoL) or 3 SoL (middle strata); shopkeepers
  // 150, clerks 75 + SoL, engineers 50, farmers 25 under HOMESTEADING_LAW (law_peasant_proprietorship); URBAN_POP 2 SoL from 10 SoL
  const pb = (policy.bureau === 3 ? 50 * is('bureaucrats') : 0) + (strata === 'lower' ? (sol > 10 ? 2 * sol : 0) : strata === 'middle' ? 3 * sol : 0) + is('shopkeepers') * 150
    + is('clerks') * (75 + sol) + is('engineers') * 50 + (homestead ? is('farmers') * 25 : 0) + (!farm && sol >= 10 ? 2 * sol : 0);
  // 00_armed_forces.txt: POP_NOT_DISCRIMINATED 25, aristocrats 5, officers 250, soldiers 100
  const af = (policy.bureau === 1 ? 100 * is('bureaucrats') : 0) + 25 + is('aristocrats') * 5 + is('officers') * 250 + is('soldiers') * 100;
  // 00_devout.txt: base 25, clergymen 250, peasants 100; x (1 + schools institution level / 10) under law_religious_schools; -15 x literacy
  // 00_devout: attraction before literacy, distinct from the group's final strength bonus.
  const faith = [1.5,1.25,1,.1][policy.church] ?? 1;
  const dv = faith * (policy.corporatism && policy.church < 2 ? 1.25 : 1) * (25 + is('clergymen') * 250 + is('peasants') * 100) * (religiousSchools ? 1 + investment / 10 : 1) - 15 * lit;
  return [ind, land, tu, rf, intel, pb, af, dv].map((x) => Math.max(0, x));
}

// common/pop_types. Attraction is normalized inside each state and profession before
// aggregation. Unaligned people contribute neither wealth nor votes to an IG.
const engagement = {
  peasants:[.1,.5], laborers:[.1,.7], farmers:[.4,.4], machinists:[.25,.6],
  engineers:[.5,1], clerks:[.2,.6], bureaucrats:[.5,.5], shopkeepers:[.3,.6],
  academics:[.7,.3], capitalists:[.7,.3], aristocrats:[.7,.3],
  clergymen:[.5,.5], officers:[.7,.3],
};
// common/buy_packages/00_buy_packages.txt, wealth_1 through wealth_99.
// Consecutive levels above 49 each add 25 political strength.
const strength = [0,.03,.04,.05,.1,.15,.25,.35,.45,.6,.75,.9,1.4,1.9,2.4,4.6,6.8,9,12,15,18,
  22,26,30,34,39,44,49,54,59,65,71,77,83,89,95,102,109,116,123,130,140,150,160,170,185,200,215,230,250];
export function wealthStrength(wealth) {
  const level = clamp(Math.floor(wealth),0,99);
  return level <= 49 ? strength[level] : 250+25*(level-49);
}
const column = [0,1,7,2,3,4,5,6];
export function computeLean(ctx,pin,n) {
  const { world, tables } = ctx, P = world.politics, PI = profInfo(tables), np = PI.nP;
  const start = n*np*NG, size = pin.nS*np*NG;
  const local = ctx.scratch.localSupport ??= new Float64Array(size);
  const heads = new Float64Array(np);
  const agitation = gates.knows(world,tables,n,"S-PT12");
  const laborMovement = gates.knows(world,tables,n,'S-PT5');
  const policy = {
    bureau: P.law[n*NLG+L.BUREAUCRACY], church: P.law[n*NLG+L.CHURCH_AND_STATE],
    academia: gates.knows(world,tables,n,'S-ED4'), corporatism: gates.knows(world,tables,n,'S-PT10'),
  };
  P.lean.fill(0,start,start+np*NG);
  for (let s=0;s<pin.nS;s++) if (world.states.nation[s] === n) {
    for (let p=0;p<np;p++) {
      const i = s*np+p, h = pin.heads[i], id = PI.ids[p], type = V3TYPE[id];
      if (!type || !h) continue;
      heads[p] += h;
      const fix = P.fix, pick = (a,k,f) => Number.isFinite(a?.[k]) ? a[k] : f;
      const sol = pick(fix?.sol,i,solOf(world,i)), lit = pick(fix?.lit,i,pin.lit[i]);
      const rural = V3_FARM[id] === -1 ? 1-clamp(pick(fix?.city,s,pin.city[s]),0,1) : V3_FARM[id] ?? 0;
      const weights = farm => v3Weight(type,sol,lit,farm,P.law[n*NLG+L.LAND_REFORM] === 3,P.law[n*NLG+L.EDUCATION] === 1,world.schools?.level?.[n] ?? 0,policy);
      const country = weights(true), town = weights(false);
      // pop_potential gates precede pop_weight in common/interest_groups.
      const land = P.law[n*NLG+L.LAND_REFORM];
      const upper = V3STRATA[type] === 'upper';
      if (type === 'officers') town[2] = country[2] = 0;
      if (upper) town[2] = country[2] = town[3] = country[3] = town[5] = country[5] = 0;
      if (land !== 2 || V3STRATA[type] !== 'lower' || type === 'peasants') country[2] = 0;
      if (land < 2 || V3STRATA[type] !== 'middle') country[5] = 0;
      if (lit <= .25 || !['academics','aristocrats','bureaucrats','capitalists','clergymen','clerks','engineers'].includes(type))
        town[4] = country[4] = 0;
      const [base,factor] = engagement[type];
      // common/pop_types: starvation adds to the engagement multiplier before technology.
      const hunger = starvation(world.households.fE?.[i] + (world.health?.food?.[n] ?? 0)).level;
      const distress = upper ? [0,1,1] : type === 'peasants' ? [0,.25,.75] : type === 'laborers' ? [0,.25,1] : [0,.5,1.5];
      const labour = !laborMovement && (type === 'laborers' || type === 'machinists') ? .75 : 1;
      const active = clamp((base+factor*lit)*(1+distress[hunger])*labour*(agitation && ['clerks','engineers','farmers','laborers','machinists','peasants'].includes(type) ? 1.5 : 1)*(1+orgModSum(P,n,p,world.week)),0,1);
      let total = 0;
      for (let g=0;g<NG;g++) {
        const j = column[g], loyalty = P.cabinet?.[n] & (1<<g) ? P.loy?.[i] : P.rad?.[i];
        total += local[i*NG+g] = (country[j]*rural+town[j]*(1-rural))*(1+.25*(loyalty ?? 0));
      }
      for (let g=0;g<NG;g++) {
        const fraction = local[i*NG+g] *= total ? active/total : 0;
        P.lean[start+p*NG+g] += 100*h*fraction;
      }
    }
  }
  for (let p=0;p<np;p++) if (heads[p]) for (let g=0;g<NG;g++) P.lean[start+p*NG+g] /= heads[p];
}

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

export function computeClout(ctx,pin) {
  const {world,scratch} = ctx, P = world.politics, {nNations:nn,nStates:ns} = world.dims;
  const {ids,nP:np} = profInfo(ctx.tables), size = nn*NG;
  if (!P.party) allocatePolitics(P,nn);
  // Keep the last count with clout. Households and laws can change before the next count.
  P.cloutDetail = Array.from({length:size}, () => ({
    professions: {}, effects: {}, wealth: 0, election: 0, modifier: 1, bonuses: {},
  }));
  P.taxPressure = Uint8Array.from({length:nn}, (_,n) => pressure(world,n));
  const wPG = scratch.politicsWPG = new Float64Array(size*np);
  const local = scratch.politicsWSPG = new Float64Array(ns*np*NG);
  const wealth = new Float64Array(size), ballots = new Float64Array(size), modifier = new Float64Array(size).fill(1);
  const boost = (k,name,value) => {
    if (!value) return;
    modifier[k] += value;
    const b = P.cloutDetail[k].bonuses;
    b[name] = (b[name] ?? 0) + value;
  };
  for (const m of P.orgMult ?? []) if (m.until > world.week) boost(m.nation*NG+m.group,'Temporary effects',m.mult);
  P.weightS.fill(0); P.supporters.fill(0);
  for (let n=0;n<nn;n++) {
    computeLean(ctx,pin,n);
    const fr = P.law[n*NLG+L.FRANCHISE], start = n*NG;
    const capital = ctx.tables.states.index.get(ctx.tables.nations.rows[n]?.capital);
    const land = P.law[n*NLG+L.LAND_REFORM];
    if (land < 2) boost(start+SQ,land ? 'Tenant Farmers' : 'Serfdom',.25);
    const monarchy = ctx.tables.nations.rows[n]?.governance === 'monarchy';
    // V3 Health System institution_modifier interest_group_ig_<devout | petty_bourgeoisie>_pol_str_mult 0.1 a level (progress/health.js)
    const sec = securityEffects(world,n);
    if (sec.landowners) boost(start+SQ,'Local Police',sec.landowners);
    if (sec.armed) boost(start+AF,'Militarized Police',sec.armed);
    if (sec.petty) boost(start+PB,'National Guard',sec.petty);
    const hc = cloutAdd(world,n);
    if (hc) boost(start+hc.group,'Health System',hc.value);
    // V3 laws/00_church_and_state.txt interest_group_ig_devout_pol_str_mult: State Religion +0.3, Freedom of Conscience +0.15, State Atheism -0.5
    boost(start+DV,'Church and State',GOV_LAW.DEVOUT[P.law[n*NLG+L.CHURCH_AND_STATE]]);
    // V3 laws/00_bureaucracy.txt country_<aristocrats | bureaucrats | officers>_pol_str_add: a flat add to each such pop's political strength
    const govAdd = GOV_LAW.POL_ADD[P.law[n*NLG+L.BUREAUCRACY]] ?? {};
    const schools = P.law[n*NLG+L.EDUCATION] ? world.schools?.size?.[n] ?? 0 : 0;
    // V3 law_private_schools institution_modifier interest_group_ig_intelligentsia_pol_str_mult 0.1 a level (Reform Clubs)
    if (P.law[n*NLG+L.EDUCATION] === 2) boost(start+REF,'Private Schools',.1*schools);
    const loss = confidenceLoss(P, n);
    let population = 0;
    for (let s=0;s<ns;s++) if (world.states.nation[s] === n) for (let p=0;p<np;p++) {
      const i = s*np+p, h = pin.heads[i];
      if (!(h > 0)) continue;
      population += h;
      // Ledger has household wealth levels and no separate dependents or acceptance tiers.
      const level = Number.isFinite(P.fix?.sol?.[i]) ? P.fix.sol[i] : world.households.wl?.[i] ?? solOf(world,i);
      // common/laws/01_education_system, 00_distribution_of_power and 00_governance_principles.
      // Flat strength per supporter comes before capital and profession multipliers.
      const id = ids[p], base = wealthStrength(level);
      const office = govAdd[id] ?? 0;
      const education = id === 'professionals' || (id === 'clergymen' && P.law[n*NLG+L.EDUCATION] === 1) ? 5*schools : 0;
      const press = id === 'professionals' ? [-5,0,5,10][P.law[n*NLG+L.PRESS]] : 0;
      const farm = id === 'farmers' && land === 3 ? .25 : 0;
      const extra=base*.5*loss;
      const adjusted = Math.max(0,base+extra+office+education+press+farm);
      const effects = {
        'Electoral confidence':extra, Bureaucracy: office, Education: education, 'Free Speech': press, Homesteading: farm,
        'Zero floor': adjusted-(base+extra+office+education+press+farm),
        Capital: s === capital ? adjusted*.25 : 0,
        'Internal Security': id === 'officers' ? adjusted*sec.officers : 0,
        Autocracy: fr === 0 && (id === 'gentry' || id === 'officers') ? adjusted*.5 : 0,
        Monarchy: monarchy && id === 'gentry' ? adjusted*.25 : 0,
        'Command Economy': id === 'bureaucrats' && P.law[n*NLG+L.ECONOMIC_SYSTEM] === 3 ? adjusted*.25 : 0,
      };
      const power = adjusted+effects['Internal Security']+effects.Capital+effects.Autocracy+effects.Monarchy+effects['Command Economy'];
      const vote = fr === 2 || (fr === 1 && level >= 20) ? 50*(1-.5*loss) : 0;
      for (let g=0;g<NG;g++) {
        const k = start+g, members = h*scratch.localSupport[i*NG+g];
        if (!members) continue;
        const detail = P.cloutDetail[k];
        detail.professions[id] = (detail.professions[id] ?? 0)+members;
        detail.wealth += base*members;
        for (const name in effects) {
          const delta = effects[name];
          if (delta) detail.effects[name] = (detail.effects[name] ?? 0)+delta*members;
        }
        P.supporters[k] += members;
        wealth[k] += local[i*NG+g] = power*members;
        ballots[k] += vote*members;
      }
    }
    if (population) for (let g=0;g<NG;g++) P.supporters[start+g] /= population;
    // Initial setup has no RNG. Start the first campaign at the first live month end.
    const elected = ctx.rng ? electionStep(ctx,n,ballots) : false;
    let total = 0;
    for (let g=0;g<NG;g++) {
      const k = start+g;
      modifier[k] = Math.max(0,modifier[k]);
      Object.assign(P.cloutDetail[k], { election:P.elected[k], modifier:modifier[k] });
      total += (wealth[k]+P.elected[k])*modifier[k];
    }
    for (let g=0;g<NG;g++) {
      const k = start+g, fixed = P.fix?.clout?.[k];
      P.clout[k] = Number.isFinite(fixed) ? fixed : total ? (wealth[k]+P.elected[k])*modifier[k]/total : 1/NG;
    }
    // Allocate fixed election strength to current supporters for the state and approval breakdowns.
    for (let s=0;s<ns;s++) if (world.states.nation[s] === n) for (let p=0;p<np;p++) {
      const i = s*np+p;
      if (!pin.heads[i]) continue;
      for (let g=0;g<NG;g++) {
        const k = start+g, count = P.supporters[k]*population;
        const fraction = count ? pin.heads[i]*scratch.localSupport[i*NG+g]/count : 0;
        const strength = local[i*NG+g] = (local[i*NG+g]+fraction*P.elected[k])*modifier[k];
        wPG[(n*np+p)*NG+g] += strength;
        P.weightS[s*NG+g] += strength;
      }
    }
    updateGovernment(ctx,n,elected);
  }
  // Keep local membership for reforms between monthly political updates.
  if (P.memberShares?.length!==scratch.localSupport.length) P.memberShares=new Float64Array(scratch.localSupport.length);
  P.memberShares.set(scratch.localSupport);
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
 * all radical; 15 x (loyal share - radical share), the shares weighted by the group's weight in each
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
  // Each profession has the same real wage across all interest-group calculations.
  // Keep the original state order for each sum.
  const real = new Float64Array(nP), heads = new Float64Array(nP);
  let breadAny = false;
  for (let s = 0; s < pin.nS; s++) if (world.states.nation[s] === n) {
    if (ctx.scratch.politicsBread?.[s]) breadAny = true;
    if (wPG) for (let p = 0; p < nP; p++) {
      const i = s * nP + p, x = pin.heads[i];
      real[p] += x * pin.lsr[i];
      heads[p] += x;
    }
  }
  const orbit = world.diplo.union[n] >= 0 && world.diplo.union[n] !== n;   // a non-leader member of an active Power Bloc
  const fix = P.fix?.approval;
  if (P.parts.length !== world.dims.nNations * NG * PARTS.length) P.parts = new Float64Array(world.dims.nNations * NG * PARTS.length);
  for (let g = 0; g < NG; g++) {
    const k = n * NG + g, parts = new Float64Array(PARTS.length);
    // law and custom
    let sum = 0;
    for (let lg = 0; lg < NLG; lg++) {
      const row = lawRow(info, lg, P.law[n * NLG + lg]);
      if (row < 0) continue;
      const st = clamp(rawStance(world, info, n, g, row), -2, 2);
      sum += st;
    }
    parts[0] = clamp(2 * sum / APPROVAL.LAW_DIV, -APPROVAL.LAW_CAP, APPROVAL.LAW_CAP);
    const legitimacy = P.legitimacy[n];
    const opposition = legitimacyLevel(legitimacy).opposition;
    parts[1] = P.cabinet[n] & (1<<g) ? 0 : opposition - (P.rank[k] === 2 ? 1 : 0);
    // taxes (customs left out; stamp duty 0, R22)
    let tax = 0;
    for (let t = 0; t < 5; t++) tax += clamp(TAX_STANCE[t][g] * pin.taxRate[n * 5 + t] / APPROVAL.TAX_UNITS[t], -APPROVAL.TAX_CAP, APPROVAL.TAX_CAP);
    parts[2] = tax;
    parts[3] = BUDGET_STANCE[g] * clamp((pin.spendRatio[n] - 1) / APPROVAL.BUDGET_UNIT, -APPROVAL.BUDGET_CAP, APPROVAL.BUDGET_CAP);
    // works programme and debt
    let works = 0;
    if (pin.worksOn[n] && slump) works += g === LG ? 2 : g === GR ? 1 : g === SQ && landTax > 0 ? -1 : 0;
    if ((g === MILL || g === SQ) && out > 0) works -= Math.min(APPROVAL.DEBT_CAP, Math.max(0, (debt / out - APPROVAL.DEBT_FROM) / APPROVAL.DEBT_STEP));
    parts[4] = works;
    // conditions (N)
    let rwW = 0, rwS = 0;
    if (wPG) for (let p = 0; p < nP; p++) {
      const wt = wPG[(n * nP + p) * NG + g];
      if (!(wt > 0)) continue;
      const r = real[p], h = heads[p];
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
    const phaseVal = (f) => (f === PHASE.PANIC && g === MILL && lent ? -1 : PHASE_APPROVAL[f]?.[g] ?? 0);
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

export const strOf = (P, n, g) => [.5, 1, 2][P.rank[n * NG + g]];

/** updateMoods(ctx, n) -> [g entering Defiant]. Reason on change (3 largest parts). */
export function updateMoods(ctx, n) {
  const { world, tables } = ctx, P = world.politics, entering = [];
  for (let g = 0; g < NG; g++) {
    const k = n * NG + g, A = P.approval[k];
    const m = A <= APPROVAL.DEFIANT ? -2 : A <= APPROVAL.ANGRY ? -1 : A >= APPROVAL.PLEASED ? 1 : 0;
    if (m === P.mood[k]) continue;
    if (m === -2 && P.clout[k] >= APPROVAL.DEFIANT_CLOUT) entering.push(g);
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
  let bankMood = 0, inv = 1, conf = 0, prem = 0, farmTax = 1, research = 1;
  const out = [1, 1, 1, 1], offer = [1, 1, 1, 1];
  for (let g = 0; g < NG; g++) {
    const md = P.mood[n * NG + g], str = strOf(P, n, g);
    if (md === 1) {
      if (g === MILL) inv *= 1 + MOOD.MILL_PLEASED * str;
      if (g === SQ) out[CLS.FARM] *= 1 + MOOD.SQ_PLEASED * str;
      if (g === MILL || g === SQ) bankMood += Math.min(1,str) / 2;
      if (g === LG) { out[CLS.WORKS] *= 1 + MOOD.LG_PLEASED * str; out[CLS.MINE] *= 1 + MOOD.LG_PLEASED * str; }
      if (g === GR) out[CLS.FARM] *= 1 + MOOD.GR_PLEASED * str;
      if (g === REF) research *= 1 + MOOD.REF_PLEASED * str;
    } else if (md < 0) {
      if (g === MILL) inv *= 1 - MOOD.MILL_ANGRY * str;
      if (g === SQ) farmTax = 1 - MOOD.SQ_ANGRY_TAX * str;
      if (g === MILL || g === SQ) bankMood -= Math.min(1,str) / 2;
      if (g === GR) offer[CLS.FARM] *= 1 - MOOD.GR_ANGRY_OFFER * str;
    }
  }
  // unrest lowers confidence (heads-weighted national mean)
  let u = 0, h = 0;
  for (let s = 0; s < pin.nS; s++) if (world.states.nation[s] === n) { const x = stateHeads(pin, s); u += x * P.unrest[s]; h += x; }
  const avgU = h > 0 ? u / h : 0;
  conf += bankMood * (bankMood > 0 ? MOOD.EX_PLEASED : MOOD.EX_ANGRY);
  prem += Math.max(0,-bankMood) * MOOD.EX_ANGRY_PREMIUM;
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

/** topDemands(ctx, people, pin, n): demand[n, g] = the eligible law with the largest stance gain > 0. */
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
      for (let st = 0; st < info.nSteps[lg]; st++) if (st !== cur) consider(lg, st);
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
    // Aurelith monarchs succeed on the existing political generation clock.
    if (P.governance?.[n]===1 && P.headGroup[n]===g && P.rulers) {
      appoint(world,n,g);
      P.rulers[n].ideology=LEADER_NAMES[g][t];
    }
    if (t !== P.leader[k]) {
      P.leader[k] = t;
      ctx.reason({ kind: 'politics', actor: { type: 'group', id: G[g], nation: nid(tables, n) }, act: 'leader',
        target: { type: 'leader', id: LEADER_NAMES[g][t] }, amount: t, because: [{ factor: 'fit', value: fit }] });
    }
  }
}

/** temperament(ctx, n): lead (argmax clout), ruling (cabinet leader), temper; reasons and alert on change. */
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

/** setRuling(ctx, n, g, why): ruling group changes (regime fall). */
export function setRuling(ctx, n, g, why) {
  const { world, tables } = ctx, P = world.politics;
  P.cabinet[n] = blocMask(P,n,g); P.ruling[n] = g; P.rulingSince[n] = world.week;
  if (P.rulers) appoint(world,n,g);
  P.legitimacy[n]=legitimacy(P,n,P.cabinet[n]);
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
    [MILL, L.MONETARY_STANDARD, owe > own, { 1: 1, 2: 1 }, null],
    [MILL, L.PUBLIC_SPENDING, rev > 0 && service > 0.15 * rev, { 0: 2, 2: -2 }, { 0: 1, 1: 1 }],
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
