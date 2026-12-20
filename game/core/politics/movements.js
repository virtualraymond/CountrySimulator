import { securityEffects } from './security.js';
import { relevant } from '../politics/elections.js';
// Political movements (Victoria 3 common/political_movements, common/defines NPolitics): people who back an ideology
// organise into a movement per nation; it has Support, Activism (V3 "radicalism"), an effect on law enactment, on the
// interest groups and on revolution (revolution.js). Data per type: data/tables/movements.json (hand-authored port of
// 00_ideological_movements.txt and ideologies/03_ig_ideologies_movement.txt; the weight programs mirror each
// pop_support_weight block in order). Authority (authority.js) pays for bolstering and suppressing.
//
// Month end (runMovements, called by stages/politics.js before unrest): law changes and campaign starts are noticed (they
// move Activism at once and make approving supporters loyal), actions the nation can no longer afford are cancelled,
// pop attraction -> shares -> Support, creation / disbanding, Activism towards its target (weeks of the month x 0.01),
// radicalising supporters of an obstinate movement, IG influence. Politics runs monthly, so the weekly 0.01 step is taken
// as many times as the month has weeks. Movements, shares and actions live in world.politics.mov (made lazily: old saves).
//
// What our world cannot port (listed so nothing is silent): slavery, religious, cultural, pan-national, national and
// country-specific movements (no slavery, cultures, religions or those countries); pop terms for clergymen, officers,
// soldiers, slaves, acceptance (everyone is fully accepted: 0.011 x 100 = 1.1), culture fervour, claims, conscripts,
// ruler popularity, journal entries; radicalism terms for institutions, legitimacy, electoral confidence, global democracy
// index, neighbouring revolutions, civil-war aftermath, subject status, wars. Strata come from the V3 pop type
// (upper capitalists, aristocrats; middle academics, engineers, bureaucrats, shopkeepers, farmers; lower the rest), not from wealth.
// TODO(laws-interest-groups.md): leader ideology pressure (MOVEMENT_PRESSURE_IDEOLOGY_FACTOR, character_ideologies of the
// movement rows): interest-group leaders have no ideologies yet, so influence only records which movements press on a group.

import { MONTH_WEEKS } from '../state.js';
import * as people from '../people.js';
import { knows } from '../research/gates.js';
import { G, NG, NLG, L, LG_IDS, CLOUT, clamp } from './consts.js';
import { lawInfo } from './laws.js';
import { movementFactor } from './loyalty.js';
import { pushGroup, nationUnrest } from './unrest.js';
import { profInfo } from './inputs.js';
import { AUTHORITY_COST, authorityOf, actionsOf, trimAuthority } from './authority.js';

const nid = (tables, n) => tables.nations.rows[n]?.id ?? n;

/** Every number below is a V3 define (common/defines/00_defines.txt NPolitics) unless marked. */
export const MOV = Object.freeze({
  ATTRACTION_CAP: 0.01,            // MOVEMENT_POP_SUPPORT_ATTRACTION_CAP
  MAX_JOIN: 0.1,                   // MAX_POP_FRACTION_JOIN_OR_LEAVE_MOVEMENT
  MIN_CREATE: 0.025,               // MOVEMENT_DEFAULT_MIN_SUPPORT_TO_CREATE
  MIN_MAINTAIN: 0.01,              // MOVEMENT_DEFAULT_MIN_SUPPORT_TO_MAINTAIN
  FAILED_WEEKS: 52,                // MOVEMENT_FAILED_MOVEMENT_DURATION_DAYS 365
  GRACE_MONTHS: 12,                // MOVEMENT_MIN_SUPPORT_GRACE_MONTHS
  DISBAND_CHANCE: 0.0004,          // Victoria 3 wiki (Political movements): 0.04% x months past grace, each month
  // V3 splits Support 0.34 popular / 0.33 military / 0.33 wealth (MOVEMENT_SUPPORT_*_FRACTION). We have no military, so the
  // other two are renormalised: 0.34 / 0.67 = 0.5, 0.33 / 0.67 = 0.5 (Wealth is our political strength, computeClout weights).
  POPULAR: 0.5, STRENGTH: 0.5,
  WEEKLY: 0.01,                    // MOVEMENT_WEEKLY_RADICALISM_CHANGE
  RADICALS_FROM: 0.5,              // MOVEMENT_MONTHLY_RADICALS_THRESHOLD (= OBSTINANCE_MOVEMENT_REQUIRED_RADICALISM)
  RADICALS_MIN: 0.005, RADICALS_MAX: 0.025,   // MOVEMENT_MONTHLY_RADICALS_SCALING_MIN / MAX
  LOYALISTS_ON_APPROVED: 0.25,     // MOVEMENT_LOYALISTS_ON_APPROVED_ENACTMENT
  LAW_FLOOR: 0.25,                 // MOVEMENT_MIN_RADICALISM_FOR_LAW_ENACTMENT_IMPACT
  IMMEDIATE_ENACT: 0.5,            // MOVEMENT_IMMEDIATE_RADICALISM_FROM_ENACTMENT
  IMMEDIATE_CANCEL: -0.5,          // MOVEMENT_IMMEDIATE_RADICALISM_FROM_CANCELLATION
  ACTIVE_STANCE: -0.05,            // MOVEMENT_RADICALISM_FROM_ACTIVE_LAW_STANCE
  ENACTED_STANCE: -0.25,           // MOVEMENT_RADICALISM_FROM_ENACTED_LAW_STANCE
  RADICAL_SUPPORTERS: 1.0,         // MOVEMENT_RADICALISM_FROM_RADICAL_SUPPORTERS
  LOYAL_SUPPORTERS: -0.75,         // MOVEMENT_RADICALISM_FROM_LOYALIST_SUPPORTERS
  RECENT_WEEKS: 52,                // "recently enacted": the last year (V3 comparative stance on currently or recently enacted laws)
  AGITATING: 0.25, PROTESTING: 0.5, MILITANT: 0.75,   // RADICALISM_AGITATING / PROTESTING / MILITANT_THRESHOLD
  IG_MAX_INFLUENCING: 3,           // IG_MAX_INFLUENCING_MOVEMENTS
  IG_SUPPORTING: 0.05,             // IG_SUPPORTING_MOVEMENT_MIN_SUPPORTING_CLOUT
  IG_INFLUENCING: 0.10,            // IG_INFLUENCING_MOVEMENT_MIN_SUPPORTING_CLOUT
  IG_STICKY: 1.25,                 // IG_INFLUENCING_MOVEMENT_STICKYNESS
  PASS_EFFECT: 1.0, STALL_EFFECT: 1.0,   // LAW_ENACTMENT_MOVEMENT_SUPPORT_PASS_EFFECT / STALL_EFFECT
  BOLSTER_BASE: 10, SUPPRESS_BASE: 5,    // common/script_values/politics_values.txt bolstering_base_value / suppression_base_value
});
/** Free Speech step (outlawed_dissent, censorship, right_of_assembly, protected_speech) -> |country_bolster_attraction_factor|
 *  (laws/02_free_speech.txt: 0.5, 0.4, 0.3; Protected Speech has none and no authority: bolstering and suppressing are unavailable). */
export const PRESS_FACTOR = Object.freeze([0.5, 0.4, 0.3, 0]);

/** Our profession -> the V3 pop type whose weights it takes (servants have no V3 type: laborers' weights, Raymond 19 Dec 2026). */
export const V3TYPE = Object.freeze({ cottagers: 'peasants', servants: 'laborers', hands: 'laborers', farmers: 'farmers', operatives: 'machinists',
  mechanics: 'engineers', bookkeepers: 'clerks', bureaucrats: 'bureaucrats', merchants: 'shopkeepers', professionals: 'academics',
  proprietors: 'capitalists', gentry: 'aristocrats', clergymen: 'clergymen', officers: 'officers' });
const STRATA = Object.freeze({ capitalists: 'upper', aristocrats: 'upper', academics: 'middle', engineers: 'middle', bureaucrats: 'middle',
  shopkeepers: 'middle', farmers: 'middle', clergymen: 'middle', officers: 'upper', laborers: 'lower', machinists: 'lower', clerks: 'lower',
  peasants: 'lower', soldiers: 'lower' });
const RURAL = Object.freeze(['cottagers', 'farmers']);

// ---------------------------------------------------------------- table

const cache = new WeakMap();
/** movTable(tables) -> { rows, index, stance[row][lg] = Int8Array(steps) } (stances compiled onto our law steps); empty without the table. */
export function movTable(tables) {
  let c = cache.get(tables);
  if (c) return c;
  const rows = tables.movements?.rows ?? [], info = lawInfo(tables);
  const stance = rows.map((r) => {
    const out = LG_IDS.map((_, lg) => new Int8Array(info ? info.nSteps[lg] : 0));
    if (info) for (const [grp, steps] of Object.entries(r.stances ?? {})) {
      const lg = LG_IDS.indexOf(grp);
      if (lg < 0) continue;
      for (const [sid, v] of Object.entries(steps)) { const st = info.rowOf[lg].findIndex((i) => info.rows[i].id === `${grp}.${sid}`); if (st >= 0) out[lg][st] = v; }
    }
    return out;
  });
  c = { rows, index: new Map(rows.map((r, i) => [r.id, i])), stance };
  cache.set(tables, c);
  return c;
}
/** stanceOf(tables, type, lg, step) -> -2..+2 (V3 strongly_disapprove..strongly_approve) of movement type on a law step. */
export const stanceOf = (tables, type, lg, step) => movTable(tables).stance[type]?.[lg]?.[step] ?? 0;

/** wantedLaws(tables, type, k) -> the k most approved and k most disapproved steps: [{ lg, step, id, name, stance }]. */
export function wantedLaws(tables, type, k = 3) {
  const T = movTable(tables), info = lawInfo(tables), out = [];
  if (!info) return { approve: [], disapprove: [] };
  for (let lg = 0; lg < NLG; lg++) for (let st = 0; st < info.nSteps[lg]; st++) {
    const v = T.stance[type]?.[lg]?.[st] ?? 0;
    if (v) { const row = info.rows[info.rowOf[lg][st]]; out.push({ lg, step: st, id: row.id, name: row.name, stance: v }); }
  }
  out.sort((a, b) => b.stance - a.stance || a.lg - b.lg || a.step - b.step);
  return { approve: out.filter((x) => x.stance > 0).slice(0, k), disapprove: out.filter((x) => x.stance < 0).reverse().slice(0, k) };
}

// ---------------------------------------------------------------- world state

/** ensureMov(world) -> world.politics.mov, made on first use (a save from before movements has none). */
export function ensureMov(world) {
  const P = world.politics, nN = world.dims.nNations;
  if (!P) return null;
  const M = P.mov ??= { list: [], failed: [], nextId: 1, recent: [], campSeen: Array(nN).fill(null), rev: Array(nN).fill(null), techFix: {} };
  if (!(M.lawSeen instanceof Int8Array) || M.lawSeen.length !== nN * NLG) M.lawSeen = new Int8Array(nN * NLG).fill(-1);
  M.campSeen ??= Array(nN).fill(null); M.rev ??= Array(nN).fill(null); M.recent ??= []; M.failed ??= []; M.techFix ??= {};
  return M;
}
const nGroups = (world, tables) => world.dims.nStates * profInfo(tables).nP;
/** movementsOf(world, n) -> the nation's movements, oldest first. */
export const movementsOf = (world, n) => (world.politics?.mov?.list ?? []).filter((m) => m.nation === n);
export const movementById = (world, id) => (world.politics?.mov?.list ?? []).find((m) => m.id === id) ?? null;

/** hasTech(world, tables, n, id): the nation knows the tech (M.techFix is the scenario / test override). */
export function hasTech(world, tables, n, id) {
  const M = world.politics?.mov;
  if (M?.techFix?.[`${n}:${id}`] !== undefined) return !!M.techFix[`${n}:${id}`];
  return knows(world, tables, n, id);
}

// ---------------------------------------------------------------- conditions and weight programs

/** lawIs(env, "group.step"): the nation's step of that group is that step. */
function lawIs(env, id) {
  const { info, P, n } = env, i = info.ids.indexOf(id);
  return i >= 0 && P.law[n * NLG + info.lgOf[i]] === info.stepOf[i];
}
const voting = (env) => env.P.law[env.n * NLG + L.FRANCHISE] >= 1;
/** V3 scripted triggers (common/scripted_triggers/00_ip4_victoria_scripted_triggers.txt) on our laws: Traditionalism and Serfdom
 *  are the ones we have (isolationism, extraction, guilds, peasant levies, consumption / land based taxation do not exist as laws). */
function modernization(env, kind) {
  const trad = lawIs(env, 'economic_system.traditional_order'), serf = lawIs(env, 'land_reform.serfdom');
  if (kind === 'critical' || kind === 'focus') return trad || serf;   // country_has_laws_in_need_of_critical_modernization / country_should_exclusively_focus_on_modernization
  return trad || serf || lawIs(env, 'education.no_public_schools');   // country_has_laws_in_need_of_modernization (+ law_no_schools)
}
const igNotMarginal = (env, id) => { const g = G.indexOf(id); return relevant(env.P,env.n*NG+g); };

/** evalCond(env, c) -> bool. env: { world, tables, P, M, info, n, pin } plus the group fields while weighing a pop group. */
export function evalCond(env, c) {
  if (!c) return true;
  if (c.all) return c.all.every((x) => evalCond(env, x));
  if (c.any) return c.any.some((x) => evalCond(env, x));
  if ('not' in c) return !evalCond(env, c.not);
  if (c.never) return false;
  if (c.tech) return hasTech(env.world, env.tables, env.n, c.tech);
  if (c.governance) return c.governance.includes(env.tables.nations?.rows?.[env.n]?.governance ?? 'monarchy');
  if (c.law) return c.law.some((id) => lawIs(env, id));
  if (c.igNotMarginal) return igNotMarginal(env, c.igNotMarginal);
  if (c.modernization) return modernization(env, c.modernization);
  if (c.movementExists) return env.M.list.some((m) => m.nation === env.n && m.typeId === c.movementExists);
  if (c.movement) return env.M.list.some((m) => m.nation === env.n && c.movement.types.includes(m.typeId) && m.support >= c.movement.minSupport);
  if (c.peasantShare !== undefined) return env.peasantShare > c.peasantShare;
  if (c.strata) return env.strata === c.strata;
  if (c.prof) return c.prof.includes(env.v3);
  if (c.sol) return c.sol === 'below' ? env.sol < env.expected : env.sol > env.expected;
  if (c.rural) return env.rural;
  throw new Error(`movements: unknown condition ${JSON.stringify(c)}`);
}

/** weigh(env, row, action) -> pop attraction of a group to the movement type: the bolster / suppress term first (V3 order), then the row's program. */
export function weigh(env, row, action, press) {
  if (row.exclude?.includes(env.v3)) return 0;
  let v = 0;
  if (action === 'suppress') v += MOV.SUPPRESS_BASE * (-0.5 - PRESS_FACTOR[press]);    // suppression_base_value x (-0.5 + country_suppression_attraction_factor)
  else if (action === 'bolster') v += MOV.BOLSTER_BASE * (0.5 + PRESS_FACTOR[press]);   // bolstering_base_value x (0.5 + country_bolster_attraction_factor)
  const run = (ops) => {
    for (const o of ops) {
      if ('add' in o) v += o.add;
      else if ('addUrban' in o) v += o.addUrban * env.urb;
      else if (o.addLin) v += o.addLin[0] + o.addLin[1] * env.urb;
      else if (o.pop) { const x = o.pop[env.v3]; if (x !== undefined) v += x; else if (o.def !== undefined) v += o.def; }
      else if ('mul' in o) v *= o.mul;
      else if (o.mulLit) { let k = env.lit + o.mulLit.add; if (o.mulLit.max !== undefined) k = Math.min(k, o.mulLit.max); v *= k; }
      else if (o.mulRad) v *= o.mulRad.add + o.mulRad.k * env.rad;
      else if (o.mulLoy) v *= o.mulLoy.add + o.mulLoy.k * env.loy;
      else if (o.solGap) v += Math.min(o.solGap.max ?? Infinity, env.expected - env.sol);                 // below expected: expected - SoL, capped
      else if (o.solGapAbove) v += Math.max(o.solGapAbove.min ?? -Infinity, env.expected - env.sol);      // above expected: negative, floored
      else if ('mulUnemployed' in o) v *= 1 + (o.mulUnemployed - 1) * env.jobless;                       // V3 is_employed = no: x1.5 for the jobless share
      else if ('mulYears' in o) v *= 1 + o.mulYears * env.years;
      else if (o.mulMovRad) {                                                                              // fascist STRONG_SOCIALIST_MOVEMENT: base + the activism of those movements
        const ms = env.M.list.filter((m) => m.nation === env.n && o.mulMovRad.types.includes(m.typeId));
        if (ms.some((m) => m.support >= o.mulMovRad.minSupport)) v *= o.mulMovRad.base + ms.reduce((a, m) => a + m.activism, 0);
      } else if (o.if) { if (evalCond(env, o.if)) run(o.then); else if (o.else) run(o.else); }
      else throw new Error(`movements: unknown op ${JSON.stringify(o)}`);
    }
  };
  run(row.weight);
  return v;
}

// ---------------------------------------------------------------- per-nation inputs

// Keep the original state order. Foreign shares still decay in the global pass.
const ownership = new WeakMap();
export function movementStates(world) {
  const owners = world.states.nation, count = world.dims.nNations;
  const prev = ownership.get(world);
  if (prev && prev.lists.length === count && owners.length === prev.owners.length &&
      owners.every((n, s) => prev.owners[s] === n)) return prev.lists;
  const lists = Array.from({ length: count }, () => []);
  for (let s = 0; s < owners.length; s++) lists[owners[s]]?.push(s);
  ownership.set(world, { owners: owners.slice(), lists });
  return lists;
}

/** nationEnv(ctx, pin, n) -> the evaluation environment of nation n (groups are filled by groupEnv). */
function nationEnv(ctx, pin, n, M, states) {
  const { world, tables } = ctx, P = world.politics, PI = profInfo(tables), nP = PI.nP;
  let peasants = 0, heads = 0;
  for (const s of states) {
    for (let p = 0; p < nP; p++) { const h = pin.heads[s * nP + p]; heads += h; if (p === PI.cottagers) peasants += h; }
  }
  return { world, tables, P, M, states, info: lawInfo(tables), n, pin, nP, PI, peasantShare: heads > 0 ? peasants / heads : 0,
    years: world.week / 52 };
}
/** groupEnv(env, s, p): the pop group's fields for the weight programs. */
function groupEnv(env, s, p) {
  const { world, pin, P, PI, nP } = env, g = s * nP + p, id = PI.ids[p] ?? '';
  const v3 = V3TYPE[id] ?? id, sol = people.solOf(world, g);
  return Object.assign(Object.create(env), { s, p, g, v3, strata: STRATA[v3] ?? 'middle', urb: pin.city[s], lit: pin.lit[g],
    rad: P.rad?.[g] ?? 0, loy: P.loy?.[g] ?? 0, sol, expected: pin.expected[g], jobless: pin.jobless[s] ?? 0,
    rural: RURAL.includes(id) });
}

/** strengthOf(ctx, pin, n) -> F64 nS * nP: each pop group's political strength, the weight computeClout gives it (all interest groups summed). */
export function strengthOf(ctx, pin, n, states = movementStates(ctx.world)[n]) {
  const { world, tables } = ctx, nP = profInfo(tables).nP, out = new Float64Array(world.dims.nStates * nP);
  const W = ctx.scratch?.politicsWSPG;
  for (const s of states) {
    for (let p = 0; p < nP; p++) {
      const g = s * nP + p;
      if (W) { let t = 0; for (let k = 0; k < NG; k++) t += W[g * NG + k]; out[g] = t; } else out[g] = pin.heads[g];   // no clout run yet (tests): heads
    }
  }
  return out;
}

// ---------------------------------------------------------------- the monthly run

const newMovement = (M, world, tables, n, type) => ({ id: M.nextId++, nation: n, type, typeId: movTable(tables).rows[type].id, born: world.week, bornMonth: world.politics.months ?? 0,
  share: new Float64Array(nGroups(world, tables)), support: 0, popular: 0, strength: 0, activism: 0, target: 0, targetLines: [], action: null,
  igSupport: new Float64Array(NG), influences: [], supports: [], revProgress: 0 });

/** shareLines for one movement: support = POPULAR x popular + STRENGTH x strength. */
function computeSupport(env, m, shares, strength, heads) {
  const { world, nP } = env;
  let pop = 0, pt = 0, st = 0, sw = 0;
  for (const s of env.states) {
    for (let p = 0; p < nP; p++) { const g = s * nP + p; pt += heads[g]; pop += shares[g] * heads[g]; sw += strength[g]; st += shares[g] * strength[g]; }
  }
  const popular = pt > 0 ? pop / pt : 0, power = sw > 0 ? st / sw : 0;
  return { popular, strength: power, support: MOV.POPULAR * popular + MOV.STRENGTH * power };
}

/** enactTerm(tables, type, row, from, to, mult) -> V3 comparative stance on an enacted law: (new - old) x ENACTED_STANCE x multiplier. */
const enactTerm = (tables, type, lg, from, to, mult) => (stanceOf(tables, type, lg, to) - stanceOf(tables, type, lg, from)) * MOV.ENACTED_STANCE * mult;

/**
 * activismTarget(ctx, pin, n, m) -> { value, lines }: Σ active law stance x -0.05 x multiplier, enactment terms (campaign
 * running, or a law enacted in the last year), radical supporters x 1.0, loyalist supporters x -0.75, the type's extras.
 * lines add up to the unclamped value; value is clamped to 0..1.
 */
export function activismTarget(ctx, pin, n, m, states = movementStates(ctx.world)[n]) {
  const { world, tables } = ctx, P = world.politics, M = P.mov, T = movTable(tables), info = lawInfo(tables), row = T.rows[m.type], lines = [];
  for (let lg = 0; lg < NLG; lg++) {
    const st = stanceOf(tables, m.type, lg, P.law[n * NLG + lg]);
    if (st) lines.push({ factor: `law:${info.rows[info.rowOf[lg][P.law[n * NLG + lg]]].id}`, value: st * MOV.ACTIVE_STANCE * (row.activeLawMult ?? 1) });
  }
  const camp = P.campaign[n];
  if (camp && typeof camp.lg === 'number') {
    const v = enactTerm(tables, m.type, camp.lg, P.law[n * NLG + camp.lg], camp.target, row.enactMult ?? 1);
    if (v) lines.push({ factor: `enacting:${info.rows[info.rowOf[camp.lg][camp.target]].id}`, value: v });
  }
  for (const r of M.recent) {
    if (r.nation !== n || world.week - r.week > MOV.RECENT_WEEKS) continue;
    const v = enactTerm(tables, m.type, r.lg, r.from, r.to, row.enactMult ?? 1);
    if (v) lines.push({ factor: `enacted:${info.rows[info.rowOf[r.lg][r.to]].id}`, value: v });
  }
  // supporters' radicals and loyalists (pop shares x heads)
  const nP = profInfo(tables).nP;
  let sup = 0, rad = 0, loy = 0;
  for (const s of states) {
    for (let p = 0; p < nP; p++) { const g = s * nP + p, x = m.share[g] * pin.heads[g]; sup += x; rad += x * (P.rad[g] ?? 0); loy += x * (P.loy[g] ?? 0); }
  }
  if (sup > 0) {
    lines.push({ factor: 'radical_supporters', value: MOV.RADICAL_SUPPORTERS * rad / sup }, { factor: 'loyalist_supporters', value: MOV.LOYAL_SUPPORTERS * loy / sup });
  }
  for (const x of row.extras ?? []) {
    let v = 0;
    if (x.kind === 'self_support') v = Math.min(x.max, m.support);                              // "<type> movement revolutionarism": support, max 0.5
    else if (x.kind === 'no_universal_suffrage') v = P.law[n * NLG + L.FRANCHISE] < 2 ? x.value : 0;
    else if (x.kind === 'turmoil') v = x.k * nationUnrest(world, pin, n) / 100;                  // country_turmoil x 0.5 (turmoil = radical share)
    if (v) lines.push({ factor: x.kind === 'turmoil' ? 'turmoil' : x.label ?? x.kind, value: v });
  }
  const relief = securityEffects(world,n).activism;
  if (relief) lines.push({factor:'home_affairs', value:-relief});
  const total = lines.reduce((a, l) => a + l.value, 0);
  return { value: clamp(total, 0, 1), total, lines };
}

/**
 * runMovements(ctx, pin): the month-end step of every nation. See the header. Draws only from the 'movements' stream.
 */
export function runMovements(ctx, pin) {
  const { world, tables, date } = ctx, P = world.politics;
  const T = movTable(tables);
  if (!P || !T.rows.length || !lawInfo(tables)) return;
  const M = ensureMov(world), nN = world.dims.nNations, nP = pin.nP, weeks = MONTH_WEEKS[date.month] ?? 4, wk = world.week;
  // Each state belongs to one nation. A single target vector per type holds all
  // nations' disjoint groups for this month. Only read local targets below.
  const targets = new Map(), localStates = movementStates(world);
  for (let n = 0; n < nN; n++) {
    const states = localStates[n];
    if (!states.length) continue;
    const change = (s,g,x,loyal) => {
      const factor = movementFactor(P.legitimacy?.[n] ?? 50,P.taxPressure?.[n],P.law[n*NLG+L.COMBINATION],loyal);
      const [gain,lost] = pushGroup(P.rad,P.loy,g,x*factor,!loyal);
      const a = P.movementAcc ??= new Float64Array(pin.nS*4);
      a[s*4+(loyal ? 2 : 0)] += gain*pin.heads[g];
      a[s*4+(loyal ? 1 : 3)] += lost*pin.heads[g];
    };
    const first = M.lawSeen[n * NLG] === -1;
    const env = nationEnv(ctx, pin, n, M, states), press = P.law[n * NLG + L.PRESS];
    for (const m of M.list) if (m.nation === n && m.share.length !== pin.nS * nP) m.share = new Float64Array(pin.nS * nP);
    // 1. law changes since last month: remember them (activism terms), approving supporters turn loyal
    for (let lg = 0; lg < NLG; lg++) {
      const cur = P.law[n * NLG + lg], seen = M.lawSeen[n * NLG + lg];
      if (seen >= 0 && seen !== cur) {
        M.recent.push({ nation: n, lg, from: seen, to: cur, week: wk });
        for (const m of M.list) {
          if (m.nation !== n || stanceOf(tables, m.type, lg, cur) - stanceOf(tables, m.type, lg, seen) <= 0) continue;
          for (const s of states) for (let p = 0; p < nP; p++) {
            const g = s * nP + p; change(s,g,MOV.LOYALISTS_ON_APPROVED*(1+securityEffects(world,n).loyalists)*m.share[g],true);   // MOVEMENT_LOYALISTS_ON_APPROVED_ENACTMENT
          }
        }
      }
      M.lawSeen[n * NLG + lg] = cur;
    }
    M.recent = M.recent.filter((r) => wk - r.week <= MOV.RECENT_WEEKS);
    // 2. an enactment starting or cancelled: half the target change at once (MOVEMENT_IMMEDIATE_RADICALISM_FROM_ENACTMENT / _CANCELLATION)
    const camp = P.campaign[n], key = camp && typeof camp.lg === 'number' ? `${camp.lg}:${camp.target}:${camp.start}` : null, prev = M.campSeen[n];
    if (key !== prev) {
      const apply = (c, k, from) => { for (const m of M.list) if (m.nation === n) m.activism = clamp(m.activism + k * enactTerm(tables, m.type, c.lg, from, c.target, T.rows[m.type].enactMult ?? 1), 0, 1); };
      if (key && !first) apply(camp, MOV.IMMEDIATE_ENACT, P.law[n * NLG + camp.lg]);
      else if (prev && !key) {
        const [lg, target] = prev.split(':').map(Number), enacted = P.law[n * NLG + lg] === target;   // passed: the enacted term carries on; cancelled or failed: undone
        if (!enacted) apply({ lg, target }, MOV.IMMEDIATE_CANCEL, P.law[n * NLG + lg]);
      }
      M.campSeen[n] = key;
    }
    // 3. actions the nation can no longer hold: Protected Speech ends bolstering and suppressing; capacity below usage cancels the newest
    if (PRESS_FACTOR[press] === 0) for (const m of M.list) if (m.nation === n && m.action) {
      ctx.reason?.({ kind: 'politics', actor: { type: 'nation', id: nid(tables, n) }, act: `${m.action.kind}_cancelled`, target: { type: 'movement', id: m.typeId },
        amount: AUTHORITY_COST, because: [{ factor: 'protected_speech', value: 1 }] });
      m.action = null;
    }
    trimAuthority(ctx, n);
    // 4. attraction -> target shares for every existing type and every type that may form
    const strength = strengthOf(ctx, pin, n, states), heads = pin.heads;
    const failed = (t) => M.failed.some((f) => f.nation === n && f.type === t && f.until > wk);
    const cand = [], active = new Map();
    for (const m of M.list) if (m.nation === n && !active.has(m.type)) active.set(m.type, m);
    for (let t = 0; t < T.rows.length; t++) {
      const have = active.get(t);
      if (!have && !failed(t) && evalCond(env, T.rows[t].create)) cand.push(t);
    }
    const types = [...active.keys(), ...cand];
    for (const t of types) if (!targets.has(t)) targets.set(t, new Float64Array(pin.nS * nP));
    const target = targets;
    for (const s of states) {
      for (let p = 0; p < nP; p++) {
        const g = s * nP + p;
        if (!(heads[g] > 0)) continue;
        const ge = groupEnv(env, s, p);
        let tot = 0;
        for (const t of types) {
          const m = active.get(t);
          const v = Math.max(0, weigh(ge, T.rows[t], m?.action?.kind, press)) * MOV.ATTRACTION_CAP;   // attraction x MOVEMENT_POP_SUPPORT_ATTRACTION_CAP
          target.get(t)[g] = v; tot += v;
        }
        if (tot > 1) for (const t of types) target.get(t)[g] /= tot;                                  // a group cannot support more than all of itself
      }
    }
    // 5. creation: computed support (target shares) at least MIN_CREATE; one that fails is not retried for a year
    for (const t of cand) {
      const tmp = { share: target.get(t) }, sp = computeSupport(env, tmp, tmp.share, strength, heads);
      if (sp.support >= MOV.MIN_CREATE) {
        const m = newMovement(M, world, tables, n, t);
        M.list.push(m);
        ctx.reason?.({ kind: 'politics', actor: { type: 'nation', id: nid(tables, n) }, act: 'movement_formed', target: { type: 'movement', id: m.typeId },
          amount: sp.support, because: [{ factor: 'popular_support', value: MOV.POPULAR * sp.popular }, { factor: 'political_strength', value: MOV.STRENGTH * sp.strength }] });
        ctx.alert?.({ kind: 'movement-formed', nation: nid(tables, n), movement: m.typeId });
      } else M.failed.push({ nation: n, type: t, until: wk + MOV.FAILED_WEEKS });
    }
    M.failed = M.failed.filter((f) => f.until > wk);
    // 6. shares move towards their targets (at most MAX_JOIN of the group a month), then Support
    const rng = ctx.rng?.stream('movements');
    for (const m of M.list.filter((x) => x.nation === n)) {
      const tg = target.get(m.type);
      for (let s = 0; s < pin.nS; s++) {
        const local = world.states.nation[s] === n;
        for (let g = s * nP, end = g + nP; g < end; g++) {
          // Support left behind after a border change still decays towards zero.
          if (!local && m.share[g] === 0) continue;
          if (!(heads[g] > 0)) continue;
          const d = (local ? tg[g] : 0) - m.share[g];
          m.share[g] = clamp(m.share[g] + clamp(d, -MOV.MAX_JOIN, MOV.MAX_JOIN), 0, 1);
        }
      }
      const sp = computeSupport(env, m, m.share, strength, heads);
      m.prevSupport = m.support;                                                    // last month's value: the screen's arrows
      m.popular = sp.popular; m.strength = sp.strength; m.support = sp.support;
      const row = T.rows[m.type];
      // 7. disbanding: its disband trigger, or low Support after the grace period (a revolutionary movement does not)
      let gone = row.disband && evalCond(env, row.disband) ? 'trigger' : '';
      const months = (P.months ?? 0) - m.bornMonth;
      if (!gone && m.support < MOV.MIN_MAINTAIN && months > MOV.GRACE_MONTHS && m.activism <= MOV.MILITANT) {
        if (rng && rng.next() < MOV.DISBAND_CHANCE * (months - MOV.GRACE_MONTHS)) gone = 'support';
      }
      if (gone) {
        m.gone = gone;
        ctx.reason?.({ kind: 'politics', actor: { type: 'nation', id: nid(tables, n) }, act: 'movement_disbanded', target: { type: 'movement', id: m.typeId },
          amount: m.support, because: [{ factor: gone, value: 1 }, { factor: 'support', value: m.support }] });
      }
    }
    M.list = M.list.filter((m) => !(m.nation === n && m.gone));
    // 8. activism: step towards the target (weeks of the month x 0.01); floor while a law it has a stance on is being enacted; obstinate radicalising
    for (const m of M.list.filter((x) => x.nation === n)) {
      const at = activismTarget(ctx, pin, n, m, states);
      m.prevActivism = m.activism; m.prevTarget = m.target;
      m.target = at.value; m.targetLines = at.lines; m.targetTotal = at.total;
      m.activism = clamp(m.activism + clamp(m.target - m.activism, -MOV.WEEKLY * weeks, MOV.WEEKLY * weeks), 0, 1);
      if (camp && typeof camp.lg === 'number' && (stanceOf(tables, m.type, camp.lg, camp.target) || stanceOf(tables, m.type, camp.lg, P.law[n * NLG + camp.lg]))) {
        m.activism = Math.max(m.activism, MOV.LAW_FLOOR);                                          // MOVEMENT_MIN_RADICALISM_FOR_LAW_ENACTMENT_IMPACT
      }
      if (m.activism > MOV.RADICALS_FROM) {
        const f = (1-securityEffects(world,n).radicals) * (MOV.RADICALS_MIN + (MOV.RADICALS_MAX - MOV.RADICALS_MIN) * (m.activism - MOV.RADICALS_FROM) / (1 - MOV.RADICALS_FROM));   // MOVEMENT_MONTHLY_RADICALS_SCALING_MIN..MAX
        for (const s of states) for (let p = 0; p < nP; p++) {
          const g = s * nP + p; change(s,g,f*m.share[g],false);
        }
        m.radicalised = f;
      } else m.radicalised = 0;
    }
    // 9. interest groups: the supporting clout of each (share x the group's weight in that interest group)
    const W = ctx.scratch?.politicsWSPG;
    for (const m of M.list.filter((x) => x.nation === n)) {
      m.igSupport.fill(0);
      if (!W) continue;
      const tot = new Float64Array(NG);
      for (const s of states) for (let p = 0; p < nP; p++) {
        const g = s * nP + p;
        for (let k = 0; k < NG; k++) { tot[k] += W[g * NG + k]; m.igSupport[k] += m.share[g] * W[g * NG + k]; }
      }
      for (let k = 0; k < NG; k++) m.igSupport[k] = tot[k] > 0 ? m.igSupport[k] / tot[k] : 0;
      m.supports = []; for (let k = 0; k < NG; k++) if (m.igSupport[k] >= MOV.IG_SUPPORTING) m.supports.push(k);
    }
    M.ig ??= [];
    for (let k = 0; k < NG; k++) {
      const own = M.list.filter((m) => m.nation === n);
      const was = M.ig[n * NG + k] ?? [];
      const sc = (m) => m.igSupport[k] * (was.includes(m.id) ? MOV.IG_STICKY : 1);                 // IG_INFLUENCING_MOVEMENT_STICKYNESS
      const top = own.filter((m) => m.igSupport[k] >= MOV.IG_INFLUENCING).sort((a, b) => sc(b) - sc(a) || a.id - b.id).slice(0, MOV.IG_MAX_INFLUENCING);
      M.ig[n * NG + k] = top.map((m) => m.id);
    }
    for (const m of M.list) if (m.nation === n) m.influences = Array.from({ length: NG }, (_, k) => k).filter((k) => (M.ig[n * NG + k] ?? []).includes(m.id));
  }
}

// ---------------------------------------------------------------- law enactment odds (campaigns.js)

/**
 * movementOdds(world, tables, n, lg, target) -> { pass: [{ id, name, value }], stall: [...] }: a movement with Activism >= LAW_FLOOR
 * adds its Support to the pass side when it approves the step (stance gain > 0), to the stall side when it disapproves,
 * scaled like an interest group's stance (gain / 2, at most 1) and by LAW_ENACTMENT_MOVEMENT_SUPPORT_PASS_EFFECT / _STALL_EFFECT.
 * Units: the share of clout the odds already use (S, sup and stall).
 */
export function movementOdds(world, tables, n, lg, target) {
  const out = { pass: [], stall: [] };
  if (typeof lg !== 'number' || !world.politics?.mov) return out;
  const cur = world.politics.law[n * NLG + lg];
  for (const m of world.politics.mov.list) {
    if (m.nation !== n || m.activism < MOV.LAW_FLOOR) continue;
    const d = stanceOf(tables, m.type, lg, target) - stanceOf(tables, m.type, lg, cur);
    if (!d) continue;
    const w = clamp(Math.abs(d) / 2, 0, 1), name = movTable(tables).rows[m.type].name;
    if (d > 0) out.pass.push({ id: m.typeId, name, value: m.support * w * MOV.PASS_EFFECT });
    else out.stall.push({ id: m.typeId, name, value: m.support * w * MOV.STALL_EFFECT });
  }
  return out;
}

// ---------------------------------------------------------------- bolster and suppress (player and AI: commands.js)

/** actionCheck(world, tables, n, m, kind) -> '' or a refusal code: not_found, busy, free_speech, authority. */
export function actionCheck(world, tables, n, m, kind) {
  if (!m || m.nation !== n) return 'not_found';
  if (kind === 'cancel') return m.action ? '' : 'no_action';
  if (m.action) return 'busy';
  if (PRESS_FACTOR[world.politics.law[n * NLG + L.PRESS]] === 0) return 'free_speech';
  if (authorityOf(world, tables, n).free < AUTHORITY_COST) return 'authority';
  return '';
}
/** setAction(ctx, n, m, kind) -> refusal code or '': kind 'bolster' | 'suppress' | 'cancel'. One reason line each. */
export function setAction(ctx, n, m, kind) {
  const { world, tables } = ctx, code = actionCheck(world, tables, n, m, kind);
  if (code) return code;
  const a = authorityOf(world, tables, n);
  if (kind === 'cancel') {
    ctx.reason?.({ kind: 'politics', actor: { type: 'nation', id: nid(tables, n) }, act: `${m.action.kind}_cancelled`, target: { type: 'movement', id: m.typeId }, amount: AUTHORITY_COST,
      because: [{ factor: 'cancelled', value: 1 }] });
    m.action = null;
    return '';
  }
  m.action = { kind, since: world.week };
  ctx.reason?.({ kind: 'politics', actor: { type: 'nation', id: nid(tables, n) }, act: kind, target: { type: 'movement', id: m.typeId }, amount: AUTHORITY_COST,
    because: [{ factor: 'authority_free', value: a.free }, { factor: 'authority_cost', value: AUTHORITY_COST }, { factor: 'free_speech', value: PRESS_FACTOR[world.politics.law[n * NLG + L.PRESS]] }] });
  return '';
}

/** statusOf(m) -> 'revolutionary' (> 0.75), 'obstinate' (> 0.5), 'agitating' (>= 0.25), 'quiet'. */
export const statusOf = (m) => (m.activism > MOV.MILITANT ? 'revolutionary' : m.activism > MOV.RADICALS_FROM ? 'obstinate' : m.activism >= MOV.AGITATING ? 'agitating' : 'quiet');

export { actionsOf };
