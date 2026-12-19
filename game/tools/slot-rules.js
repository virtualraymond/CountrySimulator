// Land of a state from its geography: arable land as in Victoria 3 (design/buildings-construction.md "Arable land, as in V3";
// Raymond, 18 Dec 2026). One rule, used by the test (tests/slot-rules.test.js) and by `node tools/slot-rules.js --write`
// (rewrites the slots, crops and rubber deposit of data/aurelith/states.json in place, one line per row kept).
//   arable = ARABLE_PER_M x population (millions) x terrain land share x fertility, in building levels: one pool shared by
//            farms, plantations, vineyards and livestock; what they leave is peasant plot land (core/map/land.js).
//            ARABLE_PER_M leaves the start's peasants about 0.6 of their plot jobs at V3's 5,000 a level (V3 states: median 0.71).
//   crops  = the crops the state's climate grows (CROP_SHARE > 0), every crop it was authored with, and pasture where the
//            terrain grazes; grain and potatoes grow on all arable land.
//   forest = 1,000 levels in every state (Raymond, 18 Dec 2026); fish = coast: long 4 + 2 x harbour class + 2 per million people, short 2 + harbour class + 1.5
//            per million; none 0 (never below the authored cap).
//   rubber = a deposit like oil (known = total = the authored rubber land), not a slot.
export const ARABLE_PER_M = 6870;
export const LAND = { Plains: 1, Steppe: 0.7, Hills: 0.6, Forest: 0.5, Highlands: 0.25 };
export const GRAZE = { Steppe: 1, Highlands: 0.8, Hills: 0.6, Plains: 0.25, Forest: 0.15 };
export const CROP_SHARE = {                       // crops each climate can grow (share > 0)
  'Subtropical humid': { cotton: 0.4, sugar: 0.3, tobacco: 0.2, vine: 0, tea: 0.15, coffee: 0.15, silk: 0.1, spice: 0.1 },
  'Warm dry': { cotton: 0.2, sugar: 0, tobacco: 0.3, vine: 0.4, silk: 0.1 },
};
export const CROPS = ['cotton', 'sugar', 'tobacco', 'vine', 'tea', 'coffee', 'silk', 'spice', 'pasture'];
export const SLOT_KEYS = ['arable', 'forest', 'fish'];

/** landOf(s) -> { slots: { arable, forest, fish }, crops: [...], rubber } for a states row (old rows with per-crop slots too). */
export function landOf(s) {
  const o = s.slots ?? {}, pm = (s.pop ?? 0) / 1000;
  const arable = Math.round(ARABLE_PER_M * pm * (LAND[s.terrain] ?? 0.5) * (s.fertility ?? 1));
  const sh = CROP_SHARE[s.climate] ?? {}, had = new Set(s.crops ?? []);
  const crops = CROPS.filter((k) => had.has(k) || (o[k] ?? 0) > 0 || (k === 'pasture' ? (GRAZE[s.terrain] ?? 0) > 0 : sh[k] > 0));
  const h = s.harbour ?? 0;
  const fish = s.coast === 'long' ? 4 + 2 * h + Math.round(2 * pm) : s.coast === 'short' ? 2 + h + Math.round(1.5 * pm) : 0;
  const rubber = Math.max(o.rubber ?? 0, (s.deposits ?? []).find((d) => d.good === 'rubber')?.known ?? 0);
  return { slots: { arable, forest: o.forest ?? 0, fish: Math.max(o.fish ?? 0, fish) }, crops, rubber };
}

/**
 * peasantHeadsOf(rows, avg, used?) -> start peasant heads per state (design/economy-arc.md: `avg` a state on average, spread
 * by arable land as in V3, population following land): avg x states x the state's share of the free arable land (arable
 * minus the start's agricultural levels `used[s]`, when known).
 */
export function peasantHeadsOf(rows, avg, used = null) {
  const free = rows.map((r, s) => Math.max(0, (r.slots?.arable ?? 0) - (used?.[s] ?? 0)));
  const F = free.reduce((a, x) => a + x, 0);
  return free.map((f) => (F > 0 ? avg * rows.length * f / F : avg));
}

if (process.argv[1]?.endsWith('slot-rules.js') && process.argv.includes('--write')) {
  const { readFileSync, writeFileSync } = await import('node:fs');
  const f = new URL('../data/aurelith/states.json', import.meta.url);
  const raw = readFileSync(f, 'utf8'), rows = JSON.parse(raw).rows, tot = { arable: 0, forest: 0, fish: 0, rubber: 0 };
  const out = raw.split('\n').map((ln) => {
    const m = ln.match(/"id":"([a-z]+)"/); if (!m || !ln.includes('"slots":{')) return ln;
    const s = rows.find((r) => r.id === m[1]), L = landOf(s);
    for (const k of SLOT_KEYS) tot[k] += L.slots[k];
    tot.rubber += L.rubber;
    const deps = (s.deposits ?? []).filter((d) => d.good !== 'rubber');
    if (L.rubber > 0) deps.push({ good: 'rubber', known: L.rubber, total: L.rubber, kind: 'grove' });
    return ln.replace(/,"crops":\[[^\]]*\]/, '')
      .replace(/"slots":\{[^}]*\}/, `"slots":${JSON.stringify(L.slots)},"crops":${JSON.stringify(L.crops)}`)
      .replace(/"deposits":\[(?:[^[\]]|\[[^\]]*\])*\]/, `"deposits":${JSON.stringify(deps)}`);
  });
  writeFileSync(f, out.join('\n'));
  console.log(JSON.stringify(tot));
}
