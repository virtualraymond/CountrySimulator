// The one place that reads "does nation n know technology t" from the snapshot's research array.
//   knownIn(tech, ids, n) -> (techId) => nation n knows it, or null without research data (tech: the Uint8 array nN x nT, ids: tech ids)
//   knownOf(store, me)    -> the same from the store's snapshot; null without research data. Its .principle(pr) reads the player's Trade League principles
const AT = new WeakMap();
export function knownIn(tech, ids, n) {
  if (!tech || !ids?.length) return null;
  let at = AT.get(ids);
  if (!at) { at = new Map(ids.map((x, i) => [x, i])); AT.set(ids, at); }
  const nT = ids.length;
  return (t) => { const i = at.get(t); return i != null && tech[n * nT + i] === 1; };
}
export function knownOf(store, me) {
  const k = knownIn(store?.snap?.arrays?.tech, store?.static?.ids?.techs ?? [], me);
  // .principle({ group, level }) -> the player's active Trade League holds it (a principle production method; core/research/gates.js rowOpen)
  if (k) { const held = store?.snap?.principles ?? {}; k.principle = (pr) => (held[pr.group] ?? 0) >= pr.level; }
  return k;
}
