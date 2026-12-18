// Open "the building of this type in this state" from anywhere (construction queue, Construction picker rows).
// A building with levels (or a finished record) opens its own page; one still being built has no record until its first
// level is done, so it opens the state's Buildings tab with its "being built" card marked (state.js, args.building 'new:<type>').

/** buildingAt(store, type, state) -> list index of that type's building in the state (most levels first), or -1. state: id or index. */
export function buildingAt(store, type, state) {
  const list = store?.lists?.buildings ?? [], ids = store?.static?.ids?.states ?? [], A = store?.snap?.arrays ?? {};
  const s = typeof state === 'number' ? state : ids.indexOf(state);
  let best = -1, bestLv = -1;
  list.forEach((b, i) => {
    if (b.type !== type || b.state !== s) return;
    const lv = A.bLevels?.[i] || A.bBuilt?.[i] || 0;
    if (lv > bestLv) { best = i; bestLv = lv; }
  });
  return best;
}

/** openBuildingAt(ctx, type, state): its page when it exists, else the state's Buildings tab at its "being built" card. */
export function openBuildingAt(ctx, type, state) {
  const i = buildingAt(ctx.store, type, state);
  const sid = typeof state === 'number' ? ctx.store?.static?.ids?.states?.[state] ?? state : state;
  if (i >= 0) ctx.open('building', { building: ctx.store.lists.buildings[i].id });
  else ctx.open('state', { state: sid, tab: 'buildings', building: `new:${type}` });
}
