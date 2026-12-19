// Open "the building of this type in this state" from anywhere (construction queue, Construction picker rows).
// A building with levels (or a finished record) opens its own page; one still being built has no record until its first
// level is done, so it opens its under-construction page (bnew.js, args.building 'new:<type>@<state id>').
import { levelsAt } from './levels.js';

/** buildingAt(store, type, state) -> list index of that type's building in the state (most levels first), or -1. state: id or index. */
export function buildingAt(store, type, state) {
  const list = store?.lists?.buildings ?? [], ids = store?.static?.ids?.states ?? [], A = store?.snap?.arrays ?? {};
  const s = typeof state === 'number' ? state : ids.indexOf(state);
  let best = -1, bestLv = -1;
  list.forEach((b, i) => {
    if (b.type !== type || b.state !== s) return;
    const lv = levelsAt(A, b, i);
    if (lv > bestLv) { best = i; bestLv = lv; }
  });
  return best;
}

/** openBuildingAt(ctx, type, state): its page when it exists, else its under-construction page. */
export function openBuildingAt(ctx, type, state) {
  const i = buildingAt(ctx.store, type, state);
  const sid = typeof state === 'number' ? ctx.store?.static?.ids?.states?.[state] ?? state : state;
  if (i >= 0) ctx.open('building', { building: ctx.store.lists.buildings[i].id });
  else ctx.open('building', { building: `new:${type}@${sid}` });
}
