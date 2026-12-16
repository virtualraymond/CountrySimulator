// National paths (P6-paths spec s.5; D5, Q9: provisional GOALS table until a design table exists).
// Archetype from the nations row (archetypes.json id); fork A or B chosen once from the first week of 1851 to the
// last week of 1865 (alert 'fork-open' at the first week of 1851); at the 1865 year end a nation still at -1 takes A.
// Before a fork, goals = set A. Goal progress p = clamp(value ÷ x, 0, 1) (law_not: 0 / 1); points p >= 1 ? 25 : 15 p.
// Goal values are evaluated when the Verdict scores (verdict.score), over the Verdict's last-5-year window (flows)
// and at the year end (stocks).

export const FORK_FROM = 1851, FORK_TO = 1865;
export const GOAL_FULL = 25, GOAL_PART = 15;

const g = (kind, x, arg) => Object.freeze({ kind, x, ...arg });
const made = (good, x) => g('made_share', x, { good });
const svc = (service, x) => g('svc_share', x, { service });

/** GOALS[archetype id] = [set A goals, set B goals] (P content, s.5 table). */
export const GOALS = Object.freeze({
  merchant_admiralty: [[svc('shipping', 0.30), made('ships', 0.30), made('canned', 0.25)],
    [g('foreign', 0.30), made('ships', 0.20), g('techs', 80)]],
  forge_kingdom: [[made('steel', 0.30), made('coal', 0.25), svc('railfreight', 0.20)],
    [made('machinery', 0.30), made('tools', 0.30), g('techs', 95)]],
  granary_crown: [[made('grain', 0.25), made('meat', 0.20), g('pop_ratio', 2.0)],
    [made('machinery', 0.15), made('fertilizer', 0.25), g('wage_g', 1.6)]],
  planters_republic: [[g('law_not', 1, { group: 'land_tenure', step: 'bonded_tenancy' }), made('cloth', 0.20), g('literacy', 0.40)],
    [made('cotton', 0.40), made('rubber', 0.40), made('sugar', 0.30)]],
  bullion_state: [[made('steel', 0.15), made('copper', 0.30), made('explosives', 0.30)],
    [g('foreign', 0.40), made('gold', 0.40), g('deposits_share', 0.20)]],
  lyceum_realm: [[g('techs', 105), g('firsts', 20), g('literacy', 0.85)],
    [made('machinery', 0.20), made('appliances', 0.30), g('literacy', 0.80)]],
  frontier_union: [[g('pop_ratio', 3.0), svc('railfreight', 0.25), made('grain', 0.20)],
    [made('timber', 0.30), made('meat', 0.30), g('pop_ratio', 2.0)]],
  teeming_empire: [[made('cloth', 0.30), made('clothes', 0.30), made('furniture', 0.30)],
    [g('literacy', 0.70), g('wage_g', 1.8), g('techs', 90)]],
  counting_house_republic: [[g('deposits_share', 0.25), g('techs', 90), g('wage_g', 1.6)],
    [g('foreign', 0.50), g('deposits_share', 0.15), g('works', 1)]],
});

const nid = (ctx, n) => ctx.tables.nations.rows[n]?.id ?? n;

/** archetypeId(world, tables, n) -> archetypes row id or null. */
export function archetypeId(world, tables, n) {
  const a = world.progress.archetype[n];
  return a >= 0 ? tables.archetypes?.rows[a]?.id ?? null : null;
}

/** goalsOf(world, tables, n) -> the nation's 3 goals (fork set; set A before a fork), or [] with no archetype. */
export function goalsOf(world, tables, n) {
  const sets = GOALS[archetypeId(world, tables, n)];
  if (!sets) return [];
  return sets[world.progress.fork[n] === 1 ? 1 : 0];
}

/** goalPoints(p) -> p >= 1 ? 25 : 15 x p (p clamped 0..1). Pure. */
export const goalPoints = (p) => (p >= 1 ? GOAL_FULL : GOAL_PART * Math.max(0, p));

/** progressOf(value, x, kind) -> clamp(value ÷ x, 0, 1); law_not: value is already 0 / 1. Pure. */
export function progressOf(value, x, kind) {
  if (kind === 'law_not') return value >= 1 ? 1 : 0;
  if (!(x > 0)) return 0;
  return Math.min(1, Math.max(0, value / x));
}

const camel = (s) => s.replace(/_(\w)/g, (_, c) => c.toUpperCase());

/** lawNot(world, tables, n, group, step) -> 1 if law group `group` is not at `step` (P5 mirrors, R8); 0 until P5. */
export function lawNot(world, tables, n, group, step) {
  if (!world.politics) return 0;
  const mirror = world.nations[camel(group)];
  const rows = tables.laws?.rows.filter((r) => r.group === group).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  if (!mirror || !rows?.length) return 0;
  const i = rows.findIndex((r) => r.id === `${group}.${step}` || r.id === step);
  if (i < 0) return 0;
  return mirror[n] !== i ? 1 : 0;
}

/**
 * goalValue(ctx, n, goal, win) -> the goal's value for nation n. win = verdict window helper from verdict.score:
 * { years: [slots], madeShare(n, g), svcShare(n, k), popRatio(n), wageG(n) }.
 */
export function goalValue(ctx, n, goal, win) {
  const { world, tables } = ctx, B = world.banks, nat = world.nations, nN = world.dims.nNations;
  switch (goal.kind) {
    case 'made_share': {
      const gi = tables.goods.index.get(goal.good);
      return gi === undefined ? 0 : win.madeShare(n, gi);
    }
    case 'svc_share': {
      const k = win.serviceIds.indexOf(goal.service);
      return k < 0 ? 0 : win.svcShare(n, k);
    }
    case 'foreign': {
      const out = nat.outputYear?.[n] ?? 0;
      return B?.foreign && out > 0 ? (B.foreign[n] + B.foreignBonds[n]) / out : 0;
    }
    case 'deposits_share': {
      if (!B?.deposits) return 0;
      const par = (m) => nat.par?.[m] || 1;
      let tot = 0;
      for (let m = 0; m < nN; m++) tot += B.deposits[m] * par(m);
      return tot > 0 ? B.deposits[n] * par(n) / tot : 0;
    }
    case 'techs': return ownedTechs(world, tables, n);
    case 'firsts': {
      const f = world.research?.first;
      let k = 0;
      if (f) for (let t = 0; t < f.length; t++) if (f[t] === n) k++;
      return k;
    }
    case 'literacy': return world.progress.feed.literacy[n];
    case 'pop_ratio': return win.popRatio(n);
    case 'wage_g': return win.wageG(n);
    case 'works': return world.progress.feed.greatWorks[n];
    case 'law_not': return lawNot(world, tables, n, goal.group, goal.step);
    default: return 0;
  }
}

/** ownedTechs(world, tables, n) -> techs nation n owns (nations.tech, nN x nT; 0 without a techs table). */
export function ownedTechs(world, tables, n) {
  const T = tables.techs?.rows.length ?? 0, t = world.nations.tech;
  if (!T || !t) return 0;
  let k = 0;
  for (let i = 0; i < T; i++) if (t[n * T + i]) k++;
  return k;
}

/** weekly(ctx): alert 'fork-open' at the first week of 1851 for nations with an archetype. */
export function weekly(ctx) {
  const { world, date } = ctx, P = world.progress;
  if (date.year !== FORK_FROM || date.weekOfYear !== 0) return;
  for (let n = 0; n < world.dims.nNations; n++) {
    if (P.archetype[n] >= 0 && P.fork[n] < 0) ctx.alert({ kind: 'fork-open', nation: nid(ctx, n), until: FORK_TO });
  }
}

/** yearEnd(ctx): at the 1865 year end, a nation with an archetype and no fork takes A (reason 'path'/'fork', default). */
export function yearEnd(ctx) {
  const { world, date } = ctx, P = world.progress;
  if (date.year !== FORK_TO) return;
  for (let n = 0; n < world.dims.nNations; n++) {
    if (P.archetype[n] < 0 || P.fork[n] >= 0) continue;
    P.fork[n] = 0; P.forkWeek[n] = world.week;
    ctx.reason({ kind: 'path', actor: { type: 'nation', id: nid(ctx, n) }, act: 'fork', amount: 0,
      because: [{ factor: 'default', value: 'A' }] });
  }
}
