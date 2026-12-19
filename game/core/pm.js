// Production-method groups (TECH-REWORK s.2): a building holds one active method per group.
//   technique  : a row of the `methods` table (the building's recipe: inputs, outputs, staff)
//   power, labour, secondary : rows of the `methodsteps` table; each carries `delta` = what it adds to (or removes from)
//                the technique's recipe (inputs, outputs, staff; staff deltas are negative when workers go).
// Effective recipe = technique + the deltas of the active steps. Gates (`gates: [{ group, min }]`, on a technique row or
// a step row) say which other group's step must be at least `min` before this one may be chosen.
//
// building.method stays ONE string. Every group on its default step (power muscle, labour none, secondary none) is
// just the technique id (the id of today), so start files, old saves and every method-id reader keep working. Any
// other mix is `technique+step+step`, e.g. 'farm.crop_rotation+farm.power.horse+farm.labour.1'. The ids in a mix are
// ordered by group (power, labour, secondary). Tables without `methodsteps` behave exactly as before. Only the construction
// sector has a power group now (site power that raises output); other buildings' fuel sits in the methods that burn it, and
// their old power step ids are `retired` rows a mix skips (design/production-methods-tech.md, 18 Dec 2026).

// A building takes ANY number of step groups (its rows' `group` key, ordered by `groupOrder`; Victoria 3's own groups, e.g. a coal
// mine's explosives, steam automation, train automation). Group key 'power' (construction site power) is special; every other
// group behaves like the old 'secondary' (switched on price). GROUPS is kept only for callers without a type.
export const GROUPS = Object.freeze(['technique', 'power', 'labour', 'secondary']);
const LEGACY_ORDER = ['power', 'labour', 'secondary'];
const MAX_MIXES = 5000;
export const SEP = '+';

const cache = new WeakMap();

/** index(tables) -> { steps: Map id -> row, byType: Map type -> Map group -> row[] (by step; groups ordered by groupOrder), alias: Map id -> row, tech: Map type -> technique rows (by order) } */
function index(tables) {
  let c = cache.get(tables);
  if (c) return c;
  c = { steps: new Map(), byType: new Map(), alias: new Map(), tech: new Map(), retired: new Set() };
  for (const r of tables.methodsteps?.rows ?? []) {
    if (r.group === 'alias') { c.alias.set(r.id, r); continue; }
    if (r.group === 'retired') { c.retired.add(r.id); continue; }
    c.steps.set(r.id, r);
    let t = c.byType.get(r.building);
    if (!t) c.byType.set(r.building, t = new Map());
    if (!t.has(r.group)) t.set(r.group, []);
    t.get(r.group).push(r);
  }
  for (const [type, t] of c.byType) {
    const seen = [...t.keys()], ord = (g) => t.get(g).find((r) => r.groupOrder != null)?.groupOrder;
    const rank = (g) => (ord(g) ?? (LEGACY_ORDER.includes(g) ? LEGACY_ORDER.indexOf(g) - 100 : 1e6));
    const sorted = seen.map((g, i) => [g, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map((x) => x[0]);
    const m = new Map();
    for (const g of sorted) m.set(g, t.get(g).sort((a, b) => a.step - b.step));
    c.byType.set(type, m);
  }
  for (const r of tables.methods?.rows ?? []) {
    if (!c.tech.has(r.building)) c.tech.set(r.building, []);
    c.tech.get(r.building).push(r);
  }
  cache.set(tables, c);
  return c;
}

/** hasSteps(tables, type) -> the building type has step groups. */
export const hasSteps = (tables, type) => !!tables.methodsteps && index(tables).byType.has(type);

/** stepGroupsOf(tables, type) -> the type's step group keys in order (groupOrder; power, labour, secondary first when unnumbered). */
export const stepGroupsOf = (tables, type) => [...(index(tables).byType.get(type)?.keys() ?? [])];

/** allGroups(tables) -> 'technique' and every step group key any building type has (first appearance; power, labour, secondary first). */
export function allGroups(tables) {
  const seen = new Set();
  for (const t of index(tables).byType.values()) for (const g of t.keys()) seen.add(g);
  const rest = [...seen].filter((g) => !LEGACY_ORDER.includes(g));
  return ['technique', ...LEGACY_ORDER.filter((g) => seen.has(g)), ...rest];
}

/** groupsOf(tables, type) -> ['technique', ...stepGroupsOf]. */
export const groupsOf = (tables, type) => ['technique', ...stepGroupsOf(tables, type)];

/** groupName(tables, type, g) -> the group's display name ('Explosives'; 'technique' -> 'Technique'). */
export function groupName(tables, type, g) {
  if (g === 'technique') return 'Technique';
  const n = index(tables).byType.get(type)?.get(g)?.find((r) => r.groupName)?.groupName;
  return n ?? (g ? String(g).charAt(0).toUpperCase() + String(g).slice(1).replace(/_/g, ' ') : '');
}

/** techOf(id) -> the technique id inside a method id (the id before the first '+'; an alias is resolved by partsOf). */
export const techOf = (id) => (typeof id === 'string' ? id.split(SEP, 1)[0] : id);

/** stepRow(tables, id) -> a methodsteps row (not an alias), or undefined. */
export const stepRow = (tables, id) => index(tables).steps.get(id);

/** stepsOf(tables, type, group) -> the group's step rows by step number ([] when the type has none). */
export const stepsOf = (tables, type, group) => index(tables).byType.get(type)?.get(group) ?? [];

/** defaultStep(tables, type, group) -> the group's step-0 row (or its lowest step), or undefined. */
export const defaultStep = (tables, type, group) => stepsOf(tables, type, group)[0];

/** techniqueRow(tables, id) -> the methods row of a technique id, or undefined. */
export const techniqueRow = (tables, id) => tables.methods?.rows[tables.methods.index.get(id)];

/**
 * partsOf(tables, id) -> { type, technique, [group]: id } for each of the type's step groups
 * | null (an unknown id). Accepts a technique id, a mix id, or an old method id with an alias (migration: the alias row
 * names the technique and steps today's method maps to; unnamed groups stay on their default).
 */
export function partsOf(tables, id) {
  if (typeof id !== 'string') return null;
  const c = index(tables);
  // speed (19 Dec 2026): partsOf is pure in (tables, id) and owners' method search calls it thousands of times a week
  const memo = (c.parts ??= new Map());
  if (!memo.has(id)) memo.set(id, partsOfRaw(tables, c, id));
  const hit = memo.get(id);
  return hit && { ...hit };
}
function partsOfRaw(tables, c, id) {
  const al = c.alias.get(id);
  const bits = al ? al.parts : id.split(SEP);
  const trow = techniqueRow(tables, bits[0]);
  if (!trow) return null;
  const type = trow.building, out = { type, technique: trow.id };
  for (const g of stepGroupsOf(tables, type)) out[g] = defaultStep(tables, type, g)?.id ?? null;
  for (let i = 1; i < bits.length; i++) {
    if (c.retired.has(bits[i])) continue;              // a step of a removed group (an old save's power step): dropped
    const r = c.steps.get(bits[i]);
    if (!r || r.building !== type) return null;
    out[r.group] = r.id;
  }
  return out;
}

/**
 * fuelSwitch(tables, from, to) -> true when mix `to` differs from mix `from` only by a fuel choice (Raymond 18 Dec 2026,
 * design/production-methods-tech.md): two techniques both marked `fuel` in the methods table. Owners may make only these switches on price; every other step moves at a tech unlock.
 */
export function fuelSwitch(tables, from, to) {
  const p = partsOf(tables, from), q = partsOf(tables, to);
  if (!p || !q || p.type !== q.type) return false;
  let any = false;
  for (const g of groupsOf(tables, p.type)) {
    if (p[g] === q[g]) continue;
    if (g === 'technique' && techniqueRow(tables, p.technique)?.fuel && techniqueRow(tables, q.technique)?.fuel) any = true;
    else return false;
  }
  return any;
}

/**
 * priceSwitch(tables, from, to) -> true when owners may move from mix `from` to mix `to` on price: every group that differs is
 * a step group other than power (luxury furniture, a harvesting or fencing step: Victoria 3's AI switches production methods
 * by profit; Raymond 18 Dec 2026) or a fuel choice (fuelSwitch). The technique ladder and site power move only at a tech unlock.
 */
export function priceSwitch(tables, from, to) {
  const p = partsOf(tables, from), q = partsOf(tables, to);
  if (!p || !q || p.type !== q.type) return false;
  let any = false;
  for (const g of groupsOf(tables, p.type)) {
    if (p[g] === q[g]) continue;
    if (g !== 'technique' && g !== 'power') any = true;
    else if (g === 'technique' && techniqueRow(tables, p.technique)?.fuel && techniqueRow(tables, q.technique)?.fuel) any = true;
    else return false;
  }
  return any;
}

/** idOf(tables, parts) -> the method id of a mix: the technique id when every other group is on its default step. */
export function idOf(tables, p) {
  let id = p.technique;
  for (const g of stepGroupsOf(tables, p.type)) {
    const r = p[g] ? stepRow(tables, p[g]) : null;
    if (r && r.step > 0) id += SEP + r.id;
  }
  return id;
}

/**
 * defaultsOn(tables, id) -> the mix a start building of method `id` runs: each step group still on its step 0 moves to the step
 * its row marks `on` (a group whose default in our game is not Victoria 3's: luxury furniture, Raymond 18 Dec 2026), when gates
 * allow. Step 0 stays the plain technique id, so old saves and ids keep their meaning; only start buildings take this.
 */
export function defaultsOn(tables, id) {
  const p = partsOf(tables, id);
  if (!p) return id;
  let moved = false;
  for (const g of stepGroupsOf(tables, p.type)) {
    const on = stepsOf(tables, p.type, g).find((r) => r.on);
    if (!on || p[g] !== defaultStep(tables, p.type, g)?.id) continue;
    const q = { ...p, [g]: on.id };
    if (!gateFailures(tables, q).length) { p[g] = on.id; moved = true; }
  }
  return moved ? idOf(tables, p) : id;
}

/** canonical(tables, id) -> the method id with aliases resolved and defaults dropped; null for an unknown id. */
export function canonical(tables, id) {
  const p = partsOf(tables, id);
  return p ? idOf(tables, p) : null;
}

const stepNo = (tables, p, g) => (g === 'technique' ? techniqueRow(tables, p.technique)?.order ?? 0 : (p[g] ? stepRow(tables, p[g])?.step ?? 0 : 0));

/**
 * gateFailures(tables, parts) -> [{ by, group, min, have }]: every gate of the technique and the steps in `parts` that the
 * other groups of `parts` do not reach. `by` is the row that is gated (its id and name), `group` the group that must be
 * higher. Empty = a legal mix.
 */
export function gateFailures(tables, p) {
  const out = [];
  const rows = [techniqueRow(tables, p.technique)];
  for (const g of stepGroupsOf(tables, p.type)) if (p[g]) rows.push(stepRow(tables, p[g]));
  for (const r of rows) {
    for (const gt of r?.gates ?? []) {
      const have = stepNo(tables, p, gt.group);
      if (have < gt.min) out.push({ by: r, group: gt.group, min: gt.min, have });
    }
  }
  return out;
}

/** stepName(tables, type, group, n) -> the display name of step n of a group ('Steam power'). */
export const stepName = (tables, type, group, n) => stepsOf(tables, type, group).find((r) => r.step === n)?.name ?? `step ${n}`;

/**
 * gateText(tables, failure) -> 'needs Steam power here' (the lock reason UI shows): names the group's first step that
 * reaches the gate.
 */
export function gateText(tables, f) {
  const type = f.by.building;
  const need = stepsOf(tables, type, f.group).find((r) => r.step >= f.min);
  const label = need?.name ?? `${f.group} step ${f.min}`;
  return `needs ${label} here`;
}

/**
 * legalMixes(tables, type) -> every gate-legal parts record of the type (technique x each step group's options), at most
 * MAX_MIXES records; legalMixCount(tables, type) is the uncapped product size (to see whether the list was cut).
 */
export function legalMixes(tables, type) {
  const c = index(tables), techs = c.tech.get(type) ?? [], gs = stepGroupsOf(tables, type);
  const out = [];
  const opts = gs.map((g) => c.byType.get(type).get(g).map((r) => r.id));
  const walk = (i, p) => {
    if (out.length >= MAX_MIXES) return;
    if (i === gs.length) { if (!gateFailures(tables, p).length) out.push(p); return; }
    for (const id of opts[i]) walk(i + 1, { ...p, [gs[i]]: id });
  };
  for (const t of techs) walk(0, { type, technique: t.id });
  return out;
}
export function legalMixCount(tables, type) {
  const c = index(tables);
  let n = (c.tech.get(type) ?? []).length;
  for (const g of stepGroupsOf(tables, type)) n *= c.byType.get(type).get(g).length;
  return n;
}

const addTo = (list, d, sign = 1) => {
  for (const x of d ?? []) {
    const key = x.good ?? x.profession, hit = list.find((y) => (y.good ?? y.profession) === key);
    if (hit) hit.qty += sign * x.qty;
    else list.push({ ...x, qty: sign * x.qty });
  }
};
const clean = (list) => list.filter((x) => x.qty > 1e-9).map((x) => ({ ...x, qty: Math.round(x.qty * 1e6) / 1e6 }));

/** composeRow(tables, id) -> a methods-shaped row { id, building, inputs, outputs, staff } of the effective recipe, or null. */
export function composeRow(tables, id) {
  const p = partsOf(tables, id);
  if (!p) return null;
  const t = techniqueRow(tables, p.technique);
  const inputs = t.inputs.map((x) => ({ ...x })), outputs = t.outputs.map((x) => ({ ...x })), staff = t.staff.map((x) => ({ ...x }));
  // outMult (a step row): the step makes that many times the output per level; the technique's own inputs scale with it (its
  // materials are per unit made), the staff does not. Steps multiply. delta.perOutput: inputs per unit of the first output.
  let mult = 1;
  const sg = stepGroupsOf(tables, p.type);
  for (const g of sg) { const r = p[g] ? stepRow(tables, p[g]) : null; if (r?.outMult > 0) mult *= r.outMult; }
  if (mult !== 1) for (const x of inputs.concat(outputs)) x.qty *= mult;
  for (const g of sg) {
    const r = p[g] ? stepRow(tables, p[g]) : null;
    if (!r?.delta) continue;
    addTo(inputs, r.delta.inputs); addTo(outputs, r.delta.outputs); addTo(staff, r.delta.staff);
  }
  for (const g of sg) {
    const r = p[g] ? stepRow(tables, p[g]) : null;
    const per = r?.delta?.perOutput;
    if (per?.length && outputs[0]) addTo(inputs, per.map((x) => ({ ...x, qty: x.qty * outputs[0].qty })));
  }
  return { ...t, id: idOf(tables, p), inputs: clean(inputs), outputs: clean(outputs), staff: clean(staff) };
}

/**
 * reachParts(tables, parts, group, usable) -> { parts, with, blocked }: a switch that picks an option of `group` and lands on a
 * mix some gate refuses (a technique that needs a power step) raises each OTHER gated group to its lowest step that
 * usable(row) allows (known, and a river where it needs one), so one switch sets both. `with` = the names of the steps added;
 * `blocked` = the first gate still failing (null = a legal mix), e.g. lowering power under a labour step that needs it.
 * The gate rule itself is unchanged: this only finds the legal mix the player means (Raymond 17 Dec 2026).
 */
export function reachParts(tables, parts, group, usable) {
  let p = parts; const added = [];
  for (let i = 0; i < 6; i++) {
    const bad = gateFailures(tables, p);
    if (!bad.length) break;
    for (const f of bad) {
      if (f.group === group) continue;   // never undo the option being picked
      const up = stepsOf(tables, p.type, f.group).find((r) => r.step >= f.min && usable(r));
      if (up) { p = { ...p, [f.group]: up.id }; if (!added.includes(up.name)) added.push(up.name); }
    }
  }
  return { parts: p, with: added, blocked: gateFailures(tables, p)[0] ?? null };
}

/** ownGateText(tables, f) -> 'Horse machinery in use needs Horse teams: change it first' (a part in use needs this group higher). */
export const ownGateText = (tables, f) => `${f.by.name} in use needs ${stepsOf(tables, f.by.building, f.group).find((r) => r.step >= f.min)?.name ?? 'a higher step'}: change it first`;

/**
 * replacePart(tables, currentId, id) -> parts | null: what a switch order naming `id` means for a building now running
 * `currentId`. A mix id or an old (alias) id is taken whole; a step id replaces that group's step; a technique id replaces
 * the technique and keeps the steps. null = unknown, or for another building type.
 */
export function replacePart(tables, currentId, id) {
  const cur = partsOf(tables, currentId);
  if (!cur || typeof id !== 'string') return null;
  const c = index(tables);
  let p;
  if (id.includes(SEP) || c.alias.has(id)) p = partsOf(tables, id);
  else if (c.steps.has(id)) { const r = c.steps.get(id); p = { ...cur, [r.group]: r.id }; if (r.building !== cur.type) return null; }
  else if (techniqueRow(tables, id)) p = { ...cur, technique: id };
  else return null;
  return p && p.type === cur.type ? p : null;
}

/**
 * needsRiver(tables, id) -> the mix id uses a row flagged `river` (a water wheel, a water-turbine station): it runs only in a
 * state with a river. hasRiver(tables, s) -> state s (dense index) has a river (the states table's `river`).
 */
export function needsRiver(tables, id) {
  const p = partsOf(tables, id);
  if (!p) return false;
  if (techniqueRow(tables, p.technique)?.river) return true;
  return stepGroupsOf(tables, p.type).some((g) => (p[g] ? stepRow(tables, p[g])?.river === true : false));
}
export const hasRiver = (tables, s) => !!tables.states?.rows?.[s]?.river;

/** techId(tables, id) -> the technique (methods row id) a method id runs; the id itself when it names no known mix. */
export const techId = (tables, id) => partsOf(tables, id)?.technique ?? id;

/**
 * methodRow(tables, type, id) -> the table-shaped recipe { id, building, inputs, outputs, staff } a building of `type` runs on
 * method `id` (a building's `method` is always the whole mix: technique + power, labour and secondary steps): the composed mix,
 * else that methods row, else the type's first method (as core/production.js recipeOf falls back). The one door for every
 * screen and worker reply that asks what a building makes or uses: never look a building's method up in tables.methods.
 */
export function methodRow(tables, type, id) {
  const rows = tables?.methods?.rows ?? [];
  const mix = id != null && tables?.methods?.index ? composeRow(tables, id) : null;   // hand-made tables without the methods index: the row itself
  return (id != null ? mix ?? rows.find((r) => r.id === id) : null)
    ?? rows.filter((r) => r.building === type).sort((a, b) => (a.order ?? 0) - (b.order ?? 0))[0] ?? null;
}

/**
 * stapleMaker(tables, goodId) -> the building type whose default recipe (methodRow with no method) makes `goodId`, the type
 * with it as its first output first, else any type that makes it; null when none does. The one rule for "which building
 * makes the staple": the famine page, the Why walks and the screens' Build buttons all call it. outputsOf(tables, type) -> [{ good, qty }]
 * says what a type's default recipe makes; the worker passes the compiled recipes (production.js stapleBuilding), the screens the table rows.
 */
export function stapleMaker(tables, goodId, outputsOf = (t, type) => methodRow(t, type, null)?.outputs ?? []) {
  let any = null;
  for (const row of tables?.buildings?.rows ?? []) {
    const outs = outputsOf(tables, row.id);
    if (outs[0]?.good === goodId && outs[0].qty > 0) return row.id;
    if (!any && outs.some((o) => o.good === goodId && o.qty > 0)) any = row.id;
  }
  return any;
}
