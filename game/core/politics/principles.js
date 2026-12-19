// Power Bloc principles, the lookups the simulation reads (design/unrest-diplomacy.md "Power Blocs are V3's Trade League"; V3 common/power_bloc_principles
// and power_bloc_principle_groups; the numbers are consts.js PRINCIPLES). A bloc holds { group id: level 1-3 } in bloc.principles; the highest held level's block
// of each group is what applies, to every member of an ACTIVE bloc (2+ members; D.union[n] is the leader of n's active bloc). Only consts are imported, so the
// trade, pop, production, finance and research code may call fx() directly.

import { PRINCIPLES } from './consts.js';

export const GROUP_IDS = Object.freeze(Object.keys(PRINCIPLES.GROUPS));

/** blocOfActive(world, n) -> the active bloc nation n belongs to (leader included), or null. */
export function blocOfActive(world, n) {
  const D = world.diplo, L = D?.union?.[n];
  if (!(L >= 0)) return null;
  return D.blocs.find((b) => b.leader === L) ?? null;
}

/** levelOf(bloc, group) -> the held level (0 = not held). */
export const levelOf = (bloc, group) => bloc?.principles?.[group] ?? 0;
/** totalLevels(bloc) -> the sum of the held levels. */
export const totalLevels = (bloc) => Object.values(bloc?.principles ?? {}).reduce((t, v) => t + v, 0);
/** heldGroups(bloc) -> the group ids held. */
export const heldGroups = (bloc) => Object.keys(bloc?.principles ?? {}).filter((g) => bloc.principles[g] > 0);

/** blockOf(group, level) -> the effects of the group's level (V3 lists the whole set per level), {} for level 0. */
export const blockOf = (group, level) => (level > 0 ? PRINCIPLES.GROUPS[group]?.levels[Math.min(level, PRINCIPLES.TOP) - 1] ?? {} : {});

/** blocFx(bloc, key) -> the sum over the bloc's groups of effect key. */
export function blocFx(bloc, key) {
  if (!bloc?.principles) return 0;
  let v = 0;
  for (const g in bloc.principles) v += blockOf(g, bloc.principles[g])[key] ?? 0;
  return v;
}

/** fx(world, n, key) -> the effect key on nation n through its active bloc (0 when none). */
export function fx(world, n, key) {
  if (!world.diplo?.blocs?.length) return 0;
  const b = blocOfActive(world, n);
  return b ? blocFx(b, key) : 0;
}

/** fxLines(world, n, key) -> [{ group, name, level, value }] the groups behind fx (tooltip lines: "Trade League principle: Food standardization +10%"). */
export function fxLines(world, n, key) {
  return blocFxLines(world.diplo?.blocs?.length ? blocOfActive(world, n) : null, key);
}

/** blocFxLines(bloc, key) -> fxLines of one bloc (active or not): the groups that carry effect key. */
export function blocFxLines(bloc, key) {
  const out = [];
  if (!bloc?.principles) return out;
  for (const g in bloc.principles) {
    const value = blockOf(g, bloc.principles[g])[key] ?? 0;
    if (value) out.push({ group: g, name: PRINCIPLES.GROUPS[g].name, level: bloc.principles[g], value });
  }
  return out;
}

/** fxTexts(world, n, keys) -> the tooltip lines ("Trade League principle: Construction +10%") of nation n's bloc for the effect keys. */
export const fxTexts = (world, n, keys) => keys.flatMap((k) => fxLines(world, n, k).map((l) => principleLine(l, k)));

/** buildCostKey(type) -> the effect that cuts a new site of the building type (Internal trade: ports; Construction: wagon yards and railways;
 *  Advanced research no longer cuts universities: the schools' cost is Bureaucracy, core/politics/bureaucracy.js), or null. */
export const buildCostKey = (type) => (type === 'port' ? 'portCost' : type === 'wagonyard' || type === 'railway' ? 'carrierCost' : null);

/** buildCut(world, type, s) -> the share of a new site's cost (materials, points, money) in state s its nation's bloc takes off (0 none). */
export function buildCut(world, type, s) {
  const k = buildCostKey(type);
  return k && world.diplo?.blocs?.length ? -fx(world, world.states.nation[s], k) : 0;
}

/** buildMult(world, type, s) -> what a new site of the type in state s costs against the full price (1 = no cut, at least 0.1). One rule for the price the
 *  owners plan with and the state's quote (finance/investment.js candidates, projectCost) and the site's materials and points (startSite). */
export const buildMult = (world, type, s) => Math.max(0.1, 1 - buildCut(world, type, s));

/** embargoBarred(world, a, b) -> true when a and b are members of one active bloc that holds a group with noEmbargo (Market unification). */
export function embargoBarred(world, a, b) {
  const x = blocOfActive(world, a);
  return !!x && x.members.includes(b) && blocFx(x, 'noEmbargo') > 0;
}

/** sameBloc(world, a, b) -> true when a and b are members of one active bloc. */
export function sameBloc(world, a, b) {
  const x = blocOfActive(world, a);
  return !!x && x.members.includes(b);
}

/** effectText(key, value) -> "+10%" / "-25%" / "yes" for the tooltips. */
export function effectText(key, value) {
  if (PRINCIPLES.EFFECTS[key]?.fmt === 'flag') return 'yes';
  if (PRINCIPLES.EFFECTS[key]?.fmt === 'add') return `${value >= 0 ? '+' : '-'}${Math.abs(Math.round(value * 10) / 10)}`;
  const p = Math.round(value * 1000) / 10;
  return `${p > 0 ? '+' : p < 0 ? '-' : ''}${Math.abs(p)}%`;
}

/** principleLine(l, what) -> "Trade League principle: Food standardization +10%" for a fxLines entry. */
export const principleLine = (l, key) => `Trade League principle: ${l.name} ${effectText(key, l.value)}`;
