// Map checks C1-C12 of the full Aurelith map (specs/P8-map-start.md s.4.6). P8-map.
//
//   mapChecks(R) -> { errors: string[], warnings: string[] }   R(name) -> rows of table `name` ([] when absent)
//
// Runs only when the source set holds `sea_zones` (the full map); test maps are not checked here. Errors unless the
// spec says warning (C7 river direction, C11 deposit totals).

/** Design numbers the checks hold the data to (map.md s.1, s.3, s.7, s.10, s.11). */
export const MAP_EXPECT = Object.freeze({
  states: 60, nations: 10, legs: 145, zones: 6, pop: 41930, peopleTol: 6, passLegs: 19, passRoad: 4.0,
  coastal: 32, zoneCounts: { sunset_sea: 5, hoarfrost_sound: 3, northern_reach: 6, amber_sea: 7, warm_gulf: 3, lantern_straits: 8 },
  harbourCap: [0, 1, 3, 5],
  deposits: { silver: [8, 5, 13], gold: [16, 18, 41], coal: [null, 203, 272], iron: [null, 116, 169], sulphur: [null, 22, 40], oil: [null, 0, 28] },
});
/** Seed building type -> what limits its levels (s.4.5 / C8): a slots key or a deposit good. */
const SEED_LIMIT = { farm: ['slot', 'arable'], timbercamp: ['slot', 'forest'], fishery: ['slot', 'fish'], cottonp: ['slot', 'cotton'],
  rubberp: ['slot', 'rubber'], coalmine: ['dep', 'coal'], ironmine: ['dep', 'iron'], goldmine: ['dep', 'gold'], silvermine: ['dep', 'silver'],
  sulfurpit: ['dep', 'sulphur'], derrick: ['dep', 'oil'] };

const eq = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b));

export function mapChecks(R) {
  const errors = [], warnings = [];
  const E = (id, m) => errors.push(`map ${id}: ${m}`);
  const W = (id, m) => warnings.push(`map ${id}: ${m}`);
  const states = R('states'), nations = R('nations'), legs = R('legs'), zones = R('sea_zones'), rivers = R('rivers');
  const stateById = new Map(states.map((s) => [s.id, s]));
  const nationById = new Map(nations.map((n) => [n.id, n]));
  const X = MAP_EXPECT;

  // C1 counts; every state's nation resolves
  if (states.length !== X.states) E('C1', `${states.length} states, expected ${X.states}`);
  if (nations.length !== X.nations) E('C1', `${nations.length} nations, expected ${X.nations}`);
  if (legs.length !== X.legs) E('C1', `${legs.length} legs, expected ${X.legs}`);
  if (zones.length !== X.zones) E('C1', `${zones.length} sea zones, expected ${X.zones}`);
  for (const s of states) if (!nationById.has(s.nation)) E('C1', `state ${s.id}: nation "${s.nation}" does not resolve`);

  // C2 people
  const popSum = states.reduce((a, s) => a + (s.pop ?? 0), 0);
  if (!eq(popSum, X.pop)) E('C2', `sum of states pop ${popSum}, expected ${X.pop}`);
  for (const n of nations) {
    const p = states.filter((s) => s.nation === n.id).reduce((a, s) => a + (s.pop ?? 0), 0);
    if (typeof n.pop === 'number' && !eq(p, n.pop)) E('C2', `nation ${n.id}: states pop ${p}, map.md s.3 People ${n.pop}`);
  }
  for (const s of states) {
    if (!s.people) { E('C2', `state ${s.id}: no people`); continue; }
    const p = Object.values(s.people).reduce((a, b) => a + b, 0);
    if (Math.abs(p - s.pop) > X.peopleTol) E('C2', `state ${s.id}: people sum ${p}, pop ${s.pop} (more than ±${X.peopleTol})`);
  }

  // C3 legs link two states, no duplicate pair, degree >= 2
  const pairs = new Set(), degree = new Map(states.map((s) => [s.id, 0]));
  for (const l of legs) {
    if (l.from === l.to) E('C3', `leg ${l.id} links ${l.from} to itself`);
    const k = [l.from, l.to].sort().join('|');
    if (pairs.has(k)) E('C3', `leg ${l.id}: duplicate pair`);
    pairs.add(k);
    for (const e of [l.from, l.to]) if (degree.has(e)) degree.set(e, degree.get(e) + 1);
  }
  for (const [s, d] of degree) if (d < 2) E('C3', `state ${s}: ${d} land legs, needs at least 2`);

  // C4 leg terrain = the rougher of its two states unless map_edits set it
  for (const l of legs) {
    if ((l.edited ?? []).includes('terrain')) continue;
    const a = stateById.get(l.from), b = stateById.get(l.to);
    if (!a || !b) continue;
    const ra = a.roadFactor, rb = b.roadFactor;
    const want = ra > rb ? [a.terrain] : rb > ra ? [b.terrain] : [a.terrain, b.terrain];
    if (!want.includes(l.terrain)) E('C4', `leg ${l.id}: terrain ${l.terrain}, the rougher state is ${want.join(' / ')}`);
  }

  // C5 pass legs
  const pass = legs.filter((l) => l.needsPass);
  if (pass.length !== X.passLegs) E('C5', `${pass.length} needsPass legs, expected ${X.passLegs}`);
  for (const l of pass) if (l.roadFactor !== X.passRoad || l.railFactor !== null) E('C5', `leg ${l.id}: needsPass but road ${l.roadFactor} / rail ${l.railFactor} (want ${X.passRoad} / null)`);

  // C6 coasts and harbours
  const coastal = states.filter((s) => s.seaZone);
  if (coastal.length !== X.coastal) E('C6', `${coastal.length} coastal states, expected ${X.coastal}`);
  for (const [z, n] of Object.entries(X.zoneCounts)) {
    const c = coastal.filter((s) => s.seaZone === z).length;
    if (c !== n) E('C6', `sea zone ${z}: ${c} coastal states, expected ${n}`);
  }
  for (const s of states) if ((s.harbour === 0) !== !s.seaZone) E('C6', `state ${s.id}: harbour ${s.harbour} but sea zone ${s.seaZone ?? 'none'}`);
  for (const n of nations.filter((x) => x.compactRealm)) {
    const c = coastal.filter((s) => s.nation === n.id).length;
    if (c !== 0) E('C6', `nation ${n.id} (no coast by design): ${c} coastal states`);
  }

  // C7 rivers: a navigable leg has both states on its river; riverDir ends each river at its mouth (warning)
  const riverById = new Map(rivers.map((r) => [r.id, r]));
  for (const l of legs) {
    if (!l.river) continue;
    const r = riverById.get(l.river);
    if (!r) { E('C7', `leg ${l.id}: river "${l.river}" has no rivers row`); continue; }
    const on = new Set([...(r.states ?? []), ...(r.tributaries ?? [])]);
    if (l.navigable && !(on.has(l.from) && on.has(l.to))) E('C7', `leg ${l.id}: navigable on ${r.id} but ${on.has(l.from) ? l.to : l.from} is not on it`);
    const up = l.riverDir === 1 ? l.from : l.to;
    if (up === r.mouth) W('C7', `leg ${l.id}: river ${r.id} flows out of its mouth ${r.mouth} (riverDir ${l.riverDir})`);
  }

  // C8 seed levels within slots / known deposits / harbour cap; fisheries only on a coast
  for (const b of R('seedBuildings')) {
    const s = stateById.get(b.state);
    if (!s) continue;
    const lim = SEED_LIMIT[b.type];
    if (lim) {
      const cap = lim[0] === 'slot' ? (s.slots?.[lim[1]] ?? 0) : (s.deposits ?? []).find((d) => d.good === lim[1])?.known ?? 0;
      if (b.levels > cap) E('C8', `seed ${b.id}: ${b.levels} levels over the ${lim[1]} limit ${cap}`);
    }
    if (b.type === 'port' && b.levels > X.harbourCap[s.harbour ?? 0]) E('C8', `seed ${b.id}: ${b.levels} port levels over harbour H${s.harbour} cap ${X.harbourCap[s.harbour ?? 0]}`);
    if (b.type === 'fishery' && !s.seaZone) E('C8', `seed ${b.id}: a fishery in a state with no coast`);
  }

  // C9 rail levels
  for (const l of legs) {
    const lv = l.railLevels ?? 0;
    if (typeof l.maxRail === 'number' && lv > l.maxRail) E('C9', `leg ${l.id}: railLevels ${lv} over maxRail ${l.maxRail}`);
    if (l.needsPass && lv > 0) E('C9', `leg ${l.id}: rail on a pass leg before its pass`);
  }

  // C10 laws: every id exists, one step per group
  const lawById = new Map(R('laws').map((l) => [l.id, l]));
  const groups = new Set(R('laws').map((l) => l.group));
  for (const n of nations) {
    for (const [g, id] of Object.entries(n.laws ?? {})) {
      if (!groups.has(g)) E('C10', `nation ${n.id}: "${g}" is not a law group`);
      if (id === null) continue;
      const law = lawById.get(id);
      if (!law) E('C10', `nation ${n.id}: law "${id}" does not exist`);
      else if (law.group !== g) E('C10', `nation ${n.id}: law "${id}" is in group ${law.group}, set under ${g}`);
    }
    if (n.playable !== false) for (const g of groups) if (!n.laws?.[g]) E('C10', `nation ${n.id}: no step for law group ${g}`);
  }

  // C11 deposit totals (warning when changed)
  for (const [good, [nStates, known, total]] of Object.entries(X.deposits)) {
    let c = 0, k = 0, t = 0;
    for (const s of states) for (const d of s.deposits ?? []) if (d.good === good) { if (d.total > 0) c++; k += d.known; t += d.total; }
    if ((nStates !== null && c !== nStates) || k !== known || t !== total) {
      W('C11', `${good}: ${c} states ${k}/${t}, map.md says ${nStates ?? '-'} states ${known}/${total}`);
    }
  }

  // C12 start tables (written by tools/warmup.js, P8-start wave 2): ids resolve, no NaN
  for (const b of R('startBuildings')) {
    if (!stateById.has(b.state)) E('C12', `startBuildings ${b.id}: state "${b.state}" does not resolve`);
    for (const [k, v] of Object.entries(b)) if (typeof v === 'number' && !Number.isFinite(v)) E('C12', `startBuildings ${b.id}.${k} is ${v}`);
  }
  return { errors, warnings };
}
