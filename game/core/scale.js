/**
 * Economy of scale, as Victoria 3 (design/buildings-construction.md "Economy of scale"):
 *   - static_modifiers/00_code_static_modifiers.txt `economy_of_scale = { building_throughput_add = 0.01 }`: +1% throughput for every level past the first
 *     (concept_economy_of_scale_desc "for every building level beyond the first"; defines ECONOMY_OF_SCALE_START_LEVEL = 1);
 *   - throughput scales the goods a level uses and makes, never its staff (concept_throughput_desc);
 *   - capped at a national level cap: base `building_economy_of_scale_level_cap_add = 20` (the country base static modifier), +10 Mechanized Workshops,
 *     +20 Shift Work (technologies/10_production.txt), +10 Trade League Transport 3 (power_bloc_principles principle_transport_3);
 *   - only buildings whose V3 group sets `economy_of_scale = yes` (building_groups/00_building_groups.txt): manufacturing, agriculture, ranching,
 *     plantations, extraction, service, urban facilities, power, government. Not infrastructure (railways, ports, construction sectors), trade
 *     centres (bg_trade = no), subsistence plots, or our public buildings V3 lacks.
 *   - V3 USE_NATIONALIZED_ECONOMY_OF_SCALE_PENALTY = no: state-owned levels take the full bonus.
 */
import { knows } from './research/gates.js';
import { fx, fxLines } from './politics/principles.js';

export const EOS = Object.freeze({
  PER_LEVEL: 0.01,                                   // economy_of_scale building_throughput_add
  START_LEVEL: 1,                                    // ECONOMY_OF_SCALE_START_LEVEL
  BASE_CAP: 20,                                      // country base building_economy_of_scale_level_cap_add
  TECHS: Object.freeze([                             // V3 tech -> ours (tools/methods-spec.js TECH_MAP for mechanized_workshops)
    Object.freeze({ v3: 'mechanized_workshops', tech: 'P-45', add: 10 }),
    Object.freeze({ v3: 'shift_work', tech: 'P-51', add: 20 }),   // V3 era 3 production tech; ours: Mechanical handling lines (tier IV, 1866)
  ]),
});

// building types with Victoria 3 economy of scale: every Land and Mines type, every Works type but the construction sector
// (V3 bg_construction sits under bg_infrastructure), tenements (V3 urban centre, bg_urban_facilities), universities and government offices (bg_government)
const PUBLIC_EOS = new Set(['tenements', 'university', 'government_offices']);
const NOT_EOS = new Set(['construction']);
const typeMemo = new WeakMap();
/** hasEos(tables, type) -> buildings of this type get economy of scale. */
export function hasEos(tables, type) {
  let m = typeMemo.get(tables);
  if (!m) { m = new Map(); typeMemo.set(tables, m); }
  let v = m.get(type);
  if (v === undefined) {
    const g = tables.buildings?.rows?.[tables.buildings.index?.get(type)]?.group ?? '';
    v = !NOT_EOS.has(type) && (PUBLIC_EOS.has(type) || g.startsWith('Land') || g.startsWith('Mines') || g.startsWith('Works'));
    m.set(type, v);
  }
  return v;
}

/** eosCap(world, tables, n) -> nation n's economy-of-scale level cap: 20 + its techs + Trade League Transport 3. */
export function eosCap(world, tables, n) {
  let cap = EOS.BASE_CAP;
  if (!(n >= 0)) return cap;
  for (const t of EOS.TECHS) if (knows(world, tables, n, t.tech)) cap += t.add;
  return cap + fx(world, n, 'eosCap');
}

/** eosLevels(levels, cap) -> levels that count: min(levels, cap) - START_LEVEL, at least 0. */
export const eosLevels = (levels, cap) => Math.max(0, Math.min(levels ?? 0, cap) - EOS.START_LEVEL);

/** eosMult(world, tables, bd, extra = 0) -> throughput multiplier of building bd (1 = none): 1 + 1% x eosLevels. extra: levels to add first
 *  (an investor pricing the building one level larger). Plots and types without economy of scale: 1. */
export function eosMult(world, tables, bd, extra = 0) {
  if (!bd || bd.plot || !hasEos(tables, bd.type)) return 1;
  const L = (bd.levels ?? 0) + extra;
  if (L <= EOS.START_LEVEL) return 1;
  return 1 + EOS.PER_LEVEL * eosLevels(L, eosCap(world, tables, world.states.nation[bd.state]));
}

/** eosMarginal(world, tables, bd) -> the throughput one more level adds to building bd, in levels' worth: (L+1) x eosMult at L+1 - L x eosMult at L.
 *  Under the cap that is the new level's own throughput plus 1% on every level already there; past it, the level's capped throughput. 1 with none. */
export function eosMarginal(world, tables, bd) {
  if (!bd || bd.plot || !hasEos(tables, bd.type)) return 1;
  const L = bd.levels ?? 0;
  return (L + 1) * eosMult(world, tables, bd, 1) - L * eosMult(world, tables, bd);
}

/** eosView(world, tables, bd) -> null (no economy of scale for this type) or { levels, cap, counted, pct, capLines: [{ label, add }] } for hovers. */
export function eosView(world, tables, bd) {
  if (!bd || bd.plot || !hasEos(tables, bd.type)) return null;
  const n = world.states.nation[bd.state], cap = eosCap(world, tables, n), counted = eosLevels(bd.levels, cap);
  const capLines = [{ label: 'Base level cap', add: EOS.BASE_CAP }];
  for (const t of EOS.TECHS) if (n >= 0 && knows(world, tables, n, t.tech)) {
    const row = tables.techs?.rows?.find((r) => r.id === t.tech);
    capLines.push({ label: `Technology: ${row?.name ?? t.tech}`, add: t.add });
  }
  if (n >= 0) for (const l of fxLines(world, n, 'eosCap')) capLines.push({ label: `Trade League principle: ${l.name} ${l.level}`, add: l.value });
  return { levels: bd.levels ?? 0, cap, counted, pct: EOS.PER_LEVEL * counted, capLines };
}
