// Start production methods (design/production-methods-tech.md "Start techs"): a start building runs the best method its
// nation knows at the start, the method core/research/gates.js bestMethod gives in the game (open: not openTech, and start
// or every tech it needs known; best: highest order). Shared by the start scripts (warmup, start-construction,
// start-chain, start-refit), which work on table rows before any world exists.

/** techsOf(nationRow) -> Set of the tech ids the nation starts with (nations.json techs). */
export const techsOf = (row) => new Set(row?.techs ?? []);

const mainOut = (m) => m?.outputs?.[0]?.good ?? null;

/** defaultOf(methodRows, type) -> makeBuilding's default row of `type`: the lowest-order start method, else the lowest order. */
function defaultOf(methodRows, type) {
  const ms = methodRows.filter((m) => m.building === type), lo = (a, b) => (a.order ?? 0) - (b.order ?? 0);
  return ms.filter((m) => m.start).sort(lo)[0] ?? ms.sort(lo)[0] ?? null;
}

/**
 * startMethodOf(methodRows, type, techs, method) -> id of the best method of building `type` open with `techs` on the same
 * ladder (same main output) as `method` (default: makeBuilding's default), or null. A building making another product
 * (fine furniture, beet sugar) is another ladder.
 */
export function startMethodOf(methodRows, type, techs, method = null) {
  const ref = (method && methodRows.find((m) => m.id === method)) || defaultOf(methodRows, type);
  const good = mainOut(ref);
  let best = null;
  for (const m of methodRows) {
    if (m.building !== type || m.openTech || mainOut(m) !== good) continue;
    if (!(m.start || ((m.needs ?? []).length && m.needs.every((t) => techs.has(t))))) continue;
    if (!best || (m.order ?? 0) > (best.order ?? 0)) best = m;
  }
  return best?.id ?? null;
}

/** nationTechs(nationRows, stateRows) -> per dense state index, the Set of techs its nation starts with. */
export function stateTechs(nationRows, stateRows) {
  const by = new Map(nationRows.map((r) => [r.id, techsOf(r)]));
  return stateRows.map((s) => by.get(s.nation) ?? new Set());
}

/** withStartMethods(tables, rows) -> start building rows, each on the best method its nation knows (its own method, else
 * makeBuilding's default, when no method of the type is open). */
export function withStartMethods(tables, rows) {
  const tk = stateTechs(tables.nations.rows, tables.states.rows), ms = tables.methods?.rows ?? [];
  return rows.map((r) => {
    const s = tables.states.index.get(r.state), m = s === undefined ? null : startMethodOf(ms, r.type, tk[s], r.method);
    return m && m !== r.method ? { ...r, method: m } : r;
  });
}
