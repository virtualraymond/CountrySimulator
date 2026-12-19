// The one place that reads "does nation n know technology t" from the snapshot's research array.
//   knownIn(tech, ids, n) -> (techId) => nation n knows it, or null without research data (tech: the Uint8 array nN x nT, ids: tech ids)
//   knownOf(store, me)    -> the same from the store's snapshot; null without research data
const AT = new WeakMap();
export function knownIn(tech, ids, n) {
  if (!tech || !ids?.length) return null;
  let at = AT.get(ids);
  if (!at) { at = new Map(ids.map((x, i) => [x, i])); AT.set(ids, at); }
  const nT = ids.length;
  return (t) => { const i = at.get(t); return i != null && tech[n * nT + i] === 1; };
}
export const knownOf = (store, me) => knownIn(store?.snap?.arrays?.tech, store?.static?.ids?.techs ?? [], me);
