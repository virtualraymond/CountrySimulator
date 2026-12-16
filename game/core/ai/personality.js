// AI personality: archetype base dials, government temperament, difficulty, build weights (specs/P7-ai.md s.2).
// Pure data and small readers; no DOM, no randomness. PROV = provisional, tune in build.

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

/** Archetype ids in dense order (ai.arch[n] indexes this list). Same order as data/tables/archetypes.json. */
export const ARCH_IDS = Object.freeze(['merchant_admiralty', 'forge_kingdom', 'granary_crown', 'planters_republic',
  'bullion_state', 'lyceum_realm', 'frontier_union', 'teeming_empire', 'counting_house_republic']);
export const DEFAULT_ARCH = 'granary_crown';      // test maps have no archetype column (s.2.1)

/**
 * Fallback copy of data/tables/archetypes.json (only the columns the AI reads), used when the loaded tables have no
 * `archetypes` table (the test model). rateShift in rate points as the table writes it (x 0.01 in archDials).
 */
const ARCH_FALLBACK = Object.freeze({
  merchant_admiralty: { horizonYears: 8, cashBand: 0.9, debtCeiling: 0.18, rateShift: 0, crisisDefault: 'lend to banks', pactAppetite: 'high (4 pacts wanted)', slumpResponse: 'moderate', centralBankStance: 'guardian' },
  forge_kingdom: { horizonYears: 12, cashBand: 0.8, debtCeiling: 0.22, rateShift: -0.5, crisisDefault: 'bail out', pactAppetite: 'low', slumpResponse: 'strong', centralBankStance: 'growth' },
  granary_crown: { horizonYears: 10, cashBand: 1, debtCeiling: 0.12, rateShift: 0, crisisDefault: 'let fail', pactAppetite: 'medium', slumpResponse: 'weak', centralBankStance: 'guardian' },
  planters_republic: { horizonYears: 6, cashBand: 0.7, debtCeiling: 0.2, rateShift: -0.5, crisisDefault: 'bail out', pactAppetite: 'medium', slumpResponse: 'weak', centralBankStance: 'growth' },
  bullion_state: { horizonYears: 8, cashBand: 1.6, debtCeiling: 0.1, rateShift: 0.5, crisisDefault: 'lend first, suspend gold last', pactAppetite: 'medium', slumpResponse: 'weak', centralBankStance: 'guardian' },
  lyceum_realm: { horizonYears: 15, cashBand: 1.1, debtCeiling: 0.14, rateShift: 0, crisisDefault: 'lend to banks', pactAppetite: 'medium', slumpResponse: 'moderate', centralBankStance: 'guardian' },
  frontier_union: { horizonYears: 10, cashBand: 0.7, debtCeiling: 0.25, rateShift: -0.5, crisisDefault: 'bail out', pactAppetite: 'low', slumpResponse: 'strong', centralBankStance: 'growth' },
  teeming_empire: { horizonYears: 8, cashBand: 1, debtCeiling: 0.15, rateShift: 0, crisisDefault: 'let fail', pactAppetite: 'low', slumpResponse: 'moderate', centralBankStance: 'guardian' },
  counting_house_republic: { horizonYears: 10, cashBand: 1.4, debtCeiling: 0.12, rateShift: 0.5, crisisDefault: 'lend to banks', pactAppetite: 'high (4+)', slumpResponse: 'weak', centralBankStance: 'guardian' },
});

const SLUMP_K = Object.freeze({ weak: 0.10, moderate: 0.25, strong: 0.40 });

/** crisisDefault text -> card id ('lend' | 'bailout' | 'fail' | 'lend_then_suspend'). */
export function crisisOf(text) {
  const t = String(text ?? '').toLowerCase();
  if (t.startsWith('lend first')) return 'lend_then_suspend';
  if (t.startsWith('lend')) return 'lend';
  if (t.startsWith('bail')) return 'bailout';
  return 'fail';
}
const pactsOf = (text) => { const t = String(text ?? '').toLowerCase(); return t.startsWith('high') ? 4 : t.startsWith('low') ? 1 : 2; };

/** archRow(tables, id) -> the archetype row (loaded table first, then the fallback copy). */
export function archRow(tables, id) {
  const t = tables.archetypes;
  const i = t?.index?.get(id);
  if (i !== undefined) return t.rows[i];
  return ARCH_FALLBACK[id] ?? ARCH_FALLBACK[DEFAULT_ARCH];
}

/** archDials(tables, id) -> base dials { H0, B0, C0, r0, k, stance, crisis, pacts } (s.2.1; r0 as a yearly fraction). */
export function archDials(tables, id) {
  const r = archRow(tables, id);
  return {
    H0: r.horizonYears, B0: r.cashBand, C0: r.debtCeiling, r0: (r.rateShift ?? 0) * 0.01,
    k: SLUMP_K[r.slumpResponse] ?? SLUMP_K.weak, stance: r.centralBankStance === 'growth' ? 'growth' : 'guardian',
    crisis: crisisOf(r.crisisDefault), pacts: pactsOf(r.pactAppetite),
  };
}

/** Temperament of the ruling interest group (s.2.2; R20 keyed on politics.ruling). m = multipliers, r additive. */
export const TEMPER = Object.freeze({
  millmasters: Object.freeze({ H: 1.10, B: 0.90, C: 1.15, r: -0.005, repay: 0.015, worksOn: 0.07 }),
  squires: Object.freeze({ H: 0.90, B: 1.10, C: 0.85, r: 0, repay: 0.015, worksOn: 0.07 }),
  exchange: Object.freeze({ H: 1.00, B: 1.20, C: 0.80, r: 0.005, repay: 0.020, worksOn: 0.07 }),
  leagues: Object.freeze({ H: 0.90, B: 0.80, C: 1.10, r: -0.005, repay: 0.015, worksOn: 0.065 }),
  grange: Object.freeze({ H: 1.00, B: 1.00, C: 1.10, r: -0.005, repay: 0.015, worksOn: 0.07 }),
  reform_clubs: Object.freeze({ H: 1.20, B: 1.00, C: 1.00, r: 0, repay: 0.015, worksOn: 0.07 }),
});
const NO_TEMPER = Object.freeze({ H: 1, B: 1, C: 1, r: 0, repay: 0.015, worksOn: 0.07 });

/**
 * Difficulty (s.2.3; ironman / sealed = hard). Index = ai.difficulty: 0 gentle, 1 standard, 2 hard.
 * Hf horizon x, K options fully scored per desk run, lag weeks a trigger must hold, a noise +-, v sees state-side
 * capacity being built, cross = cross-desk planning, reacts = reacts to the player.
 */
export const DIFF = Object.freeze([
  Object.freeze({ id: 'gentle', Hf: 0.7, K: 4, lag: 8, a: 0.20, v: 0, cross: 'none', reacts: false }),
  Object.freeze({ id: 'standard', Hf: 1.0, K: 8, lag: 4, a: 0.10, v: 0.5, cross: 'two', reacts: true }),
  Object.freeze({ id: 'hard', Hf: 1.3, K: 12, lag: 2, a: 0.05, v: 1.0, cross: 'all', reacts: true }),
]);
/** diffIndex(setupDifficulty) -> 0..2 (world.setup.difficulty 0..3; 3 sealed plays as hard, R10). */
export const diffIndex = (d) => clamp(Number.isInteger(d) ? d : 1, 0, 2);

/**
 * BUILD_WEIGHT[archetype][buildingType] (s.2.4, PROV): v1 ARCH[].ai.build (lon/v2/index.html ~10196) mapped to v2
 * ids; missing = 1.0; clamp 0.7-1.6. Test-model types read the v2 type they stand for (TEST_ALIAS).
 */
const RAW_WEIGHT = Object.freeze({
  merchant_admiralty: { fishery: 1.4, cannery: 1.4, port: 1.5, furniture: 1.15, textile: 1.1, coalmine: 0.8, ironmine: 0.8, goldmine: 0.9 },
  forge_kingdom: { steelworks: 1.3, toolworks: 1.25, machineworks: 1.3, coalmine: 1.15, ironmine: 1.15, railway: 1.4, powerstation: 1.2, motorworks: 1.3, chemworks: 1.1, furniture: 1.1, textile: 1.1 },
  granary_crown: { farm: 1.5, chemworks: 1.3, cannery: 1.25, timbercamp: 1.1, furniture: 1.1, steelworks: 0.85, machineworks: 0.85 },
  planters_republic: { cottonp: 1.6, rubberp: 1.6, textile: 1.3, farm: 1, cannery: 1.1, steelworks: 0.8, machineworks: 0.8 },
  bullion_state: { goldmine: 1.6, coalmine: 1.3, ironmine: 1.3, sulfurpit: 1.3, derrick: 1.3, chemworks: 1.1, stock_exchange: 1.5, textile: 0.85, furniture: 0.85 },
  lyceum_realm: { university: 2, powerstation: 1.25, machineworks: 1.2, chemworks: 1.2, hospital: 1.3, stock_exchange: 1.1 },
  frontier_union: { farm: 1.2, timbercamp: 1.3, coalmine: 1.1, ironmine: 1.1, goldmine: 1.15, railway: 1.2, furniture: 1.1, machineworks: 0.85 },
  teeming_empire: { textile: 1.3, furniture: 1.3, farm: 1.2, cottonp: 1.2, railway: 1.2, cannery: 1.1, university: 0.8 },
  counting_house_republic: { furniture: 1.2, textile: 1.1, machineworks: 1.2, stock_exchange: 1.6, university: 1.2, powerstation: 1.15, farm: 0.7, coalmine: 0.8, ironmine: 0.8 },
});
const TEST_ALIAS = Object.freeze({ mill: 'textile', plantation: 'cottonp', ironworks: 'steelworks', wagons: 'wagonyard' });

/** buildWeight(archId, type) -> weight 0.7-1.6 (1 when not listed). */
export function buildWeight(archId, type) {
  const row = RAW_WEIGHT[archId] ?? {};
  const w = row[type] ?? row[TEST_ALIAS[type]] ?? 1;
  return clamp(w, 0.7, 1.6);
}
export const BUILD_WEIGHT = RAW_WEIGHT;

/**
 * rulingGroup(world, tables, n) -> interest-group index ruling n (-1 none): the scenario input ai.override.lead[n] when
 * set (scenario-only; -1 pins "none"), else P5 politics.ruling (R20), else -1.
 */
export function rulingGroup(world, tables, n) {
  const o = world.ai?.override?.lead?.[n];
  if (typeof o === 'number') return o;
  const r = world.politics?.ruling?.[n];
  return typeof r === 'number' && r >= 0 ? r : -1;
}

/** temperOf(tables, g) -> TEMPER row of interest group index g (NO_TEMPER when none or unknown). */
export function temperOf(tables, g) {
  if (!(g >= 0)) return NO_TEMPER;
  const id = tables.interest_groups?.rows?.[g]?.id;
  return TEMPER[id] ?? NO_TEMPER;
}

/**
 * dialsOf(world, tables, n) -> effective dials of nation n (s.2.2, R20: the ruling group's temperament at once):
 * H, B, C = base x clamp(m, 0.75, 1.25); r = clamp(r0 + rT, -0.01, 0.01); repay, worksOn from the temperament;
 * plus k, stance, crisis, pacts (archetype) and Hf, K, lag, a, v (difficulty).
 */
export function dialsOf(world, tables, n) {
  const ai = world.ai;
  const archId = ARCH_IDS[ai.arch[n]] ?? DEFAULT_ARCH;
  const base = archDials(tables, archId);
  const t = temperOf(tables, ai.lead[n]);
  const d = DIFF[ai.difficulty] ?? DIFF[1];
  return {
    arch: archId,
    H: base.H0 * clamp(t.H, 0.75, 1.25), B: base.B0 * clamp(t.B, 0.75, 1.25), C: base.C0 * clamp(t.C, 0.75, 1.25),
    r: clamp(base.r0 + t.r, -0.01, 0.01), repay: t.repay, worksOn: t.worksOn,
    k: base.k, stance: base.stance, crisis: base.crisis, pacts: base.pacts,
    Hf: d.Hf, K: d.K, lag: d.lag, a: d.a, v: d.v,
  };
}

/**
 * blendLead(ctx, n) -> true when the ruling group changed this week: ai.lead = politics.ruling (copy, R20),
 * leadPrev / leadSince updated, Gazette alert 'ai-lead' once. No phase-in (P5's ruling already waits 104 weeks).
 */
export function blendLead(ctx, n) {
  const { world, tables } = ctx, ai = world.ai;
  const g = rulingGroup(world, tables, n);
  if (g === ai.lead[n]) return false;
  ai.leadPrev[n] = ai.lead[n];
  ai.lead[n] = g;
  ai.leadSince[n] = world.week;
  ctx.alert({ kind: 'ai-lead', nation: tables.nations.rows[n]?.id ?? n,
    group: g >= 0 ? (tables.interest_groups?.rows?.[g]?.id ?? g) : null });
  return true;
}

/**
 * LAW_LEAN[archetype] -> law ids the archetype leans to (tbl-ai 2.1 "Law lean"; P7b Cabinet adds LEAN_VALUE to a
 * campaign towards one of them). PROV mapping of the table's words to law ids.
 */
export const LAW_LEAN = Object.freeze({
  merchant_admiralty: ['economic_system.market_economy', 'tariff.free_trade_0', 'monetary_standard.gold_standard'],
  forge_kingdom: ['economic_system.market_economy', 'economic_system.mixed_economy', 'tariff.protectionist_25'],
  granary_crown: ['economic_system.traditional_order', 'economic_system.market_economy', 'land_tenure.estates_enclosure'],
  planters_republic: ['economic_system.market_economy', 'land_tenure.bonded_tenancy'],
  bullion_state: ['monetary_standard.gold_standard', 'banking.chartered_banks', 'banking.central_bank'],
  lyceum_realm: ['education.board_schools', 'education.compulsory_schooling', 'press.free_press'],
  frontier_union: ['land_tenure.settlers_grants', 'immigration.open_door'],
  teeming_empire: ['economic_system.traditional_order', 'poor_relief.workhouses'],
  counting_house_republic: ['economic_system.market_economy', 'monetary_standard.gold_standard', 'banking.central_bank'],
});
export const LEAN_VALUE = 0.25;      // archetype lean, in clout-weighted stance points (PROV)
export const PUSH_VALUE = 0.25;      // the ruling group's top demand (temperament push, PROV)
