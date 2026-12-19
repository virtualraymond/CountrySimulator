// Authority (Victoria 3 country_authority): a nation's capacity to bolster or suppress political movements.
// V3: capacity = (base + law adds) x (1 + law mults); every active bolster or suppress holds IG_BOLSTER_COST /
// IG_SUPPRESSION_COST of it (common/defines/00_defines.txt NPolitics, both 200; movements cost the same). We have
// no interest-group actions yet, so only movement actions use it. No money moves here.
//
// Sources (common/static_modifiers/00_code_static_modifiers.txt base_values country_authority_add = 100; laws/):
//   governance (each nation's `governance` in nations.json: law_monarchy +200, law_presidential_republic +100, law_parliamentary_republic 0),
//   Distribution of Power  law_autocracy 200 (crown_council), law_wealth_voting 100 (property_franchise), law_universal_suffrage 0,
//   Church and State       law_state_religion 200, law_freedom_of_conscience 100, law_total_separation 0, law_state_atheism 200,
//   Free Speech            law_outlawed_dissent 200, law_censorship 100, law_right_of_assembly 50, law_protected_speech 0,
//   Economic System        law_command_economy country_authority_mult +0.25 (planned_economy).
// Not ported: laws we lack (citizenship, army...), techs (political_agitation +10%),
// per-subject authority, institutions.

import { NLG, L } from './consts.js';

/** common/defines/00_defines.txt NPolitics IG_BOLSTER_COST / IG_SUPPRESSION_COST (200); movements cost the same. */
export const AUTHORITY_COST = 200;
/** static_modifiers base_values country_authority_add. */
export const AUTHORITY_BASE = 100;
/** laws/00_governance_principles.txt country_authority_add by governance principle (no governance law group here: fixed per nation). */
export const GOVERNANCE_ADD = Object.freeze({ monarchy: 200, presidential_republic: 100, parliamentary_republic: 0 });
export const governanceOf = (tables, n) => tables.nations?.rows?.[n]?.governance ?? 'monarchy';
/** Law adds by our step index (step order in data/tables/laws.json). */
export const AUTHORITY_ADD = Object.freeze({
  franchise: [200, 100, 0],            // crown_council, property_franchise, broad_franchise
  press: [200, 100, 50, 0],            // outlawed_dissent, press_bureau, right_of_assembly, free_press
  church_and_state: [200, 100, 0, 200], // state_religion, freedom_of_conscience, total_separation, state_atheism
});
/** laws/01_economic_system.txt law_command_economy country_authority_mult, by Economic System step. */
export const AUTHORITY_MULT = Object.freeze({ economic_system: [0, 0, 0, 0.25] });

/** actionsOf(world, n) -> the nation's active movement actions (bolster / suppress), oldest first. */
export function actionsOf(world, n) {
  const list = world.politics?.mov?.list ?? [];
  return list.filter((m) => m.nation === n && m.action).sort((a, b) => a.action.since - b.action.since || a.id - b.id);
}

/**
 * authorityOf(world, tables, n) -> { capacity, usage, free, lines: [{ factor, value }], usageLines }. lines add up to
 * capacity: base + law adds, then the multiplier line (value = the capacity it adds). Tooltip-ready, V3 terms.
 */
export function authorityOf(world, tables, n) {
  const P = world.politics, gov = governanceOf(tables, n), gAdd = GOVERNANCE_ADD[gov] ?? 0;
  const lines = [{ factor: 'base', value: AUTHORITY_BASE }, { factor: gov, value: gAdd }];
  let add = AUTHORITY_BASE + gAdd;
  if (P) {
    const fr = AUTHORITY_ADD.franchise[P.law[n * NLG + L.FRANCHISE]] ?? 0, pr = AUTHORITY_ADD.press[P.law[n * NLG + L.PRESS]] ?? 0;
    const cs = AUTHORITY_ADD.church_and_state[P.law[n * NLG + L.CHURCH_AND_STATE]] ?? 0;
    lines.push({ factor: 'distribution_of_power', value: fr }, { factor: 'free_speech', value: pr }, { factor: 'church_and_state', value: cs });
    add += fr + pr + cs;
  }
  const mult = P ? (AUTHORITY_MULT.economic_system[P.law[n * NLG + L.ECONOMIC_SYSTEM]] ?? 0) : 0;
  const capacity = add * (1 + mult);
  if (mult) lines.push({ factor: 'economic_system', value: add * mult });
  const acts = actionsOf(world, n);
  const usageLines = acts.map((m) => ({ factor: `${m.action.kind}:${m.typeId}`, value: AUTHORITY_COST }));
  const usage = AUTHORITY_COST * acts.length;
  return { capacity, usage, free: capacity - usage, lines, usageLines };
}

/**
 * trimAuthority(ctx, n): capacity fell below usage (a law changed): cancel the most recently started actions until it
 * fits, one reason each ('authority_short'). Returns the number cancelled.
 */
export function trimAuthority(ctx, n) {
  const { world, tables } = ctx;
  let cut = 0;
  for (;;) {
    const a = authorityOf(world, tables, n);
    if (a.usage <= a.capacity + 1e-9) return cut;
    const acts = actionsOf(world, n), last = acts[acts.length - 1];
    if (!last) return cut;
    ctx.reason?.({ kind: 'politics', actor: { type: 'nation', id: tables.nations.rows[n]?.id ?? n }, act: `${last.action.kind}_cancelled`,
      target: { type: 'movement', id: last.typeId }, amount: AUTHORITY_COST,
      because: [{ factor: 'authority_short', value: a.capacity }, { factor: 'usage', value: a.usage }] });
    last.action = null;
    cut++;
  }
}
