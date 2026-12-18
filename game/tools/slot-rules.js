// Land slots of a state from its geography (rebalance 17 Dec 2026, owner: "limits come from geography, not arbitrary scarcity").
// One rule, used by the test (tests/slot-rules.test.js) and by `node tools/slot-rules.js --write` (rewrites the slots of
// data/aurelith/states.json in place, one line per row kept). Slots are levels of capacity. forest and rubber are kept as authored.
//   arable   = ARABLE_PER_M x population (millions) x terrain land share x fertility          (Victoria 3: tens of levels a state)
//   crops    = arable x climate share, each crop its own slot (cotton, sugar, tobacco, vine, tea, coffee, silk, spice) so they never crowd each other
//   pasture  = PASTURE_PER_M x population (millions) x grazing share of the terrain           (stock runs: steppe, hills, highland)
//   fish     = coast: long 4 + 2 x harbour class + 2 per million people, short 2 + harbour class + 1.5 per million; none 0
// Never below the authored slot (the start buildings sit inside them). A state that has a slot gets SLOT_LEVELS levels of it, as
// mines get 1,000 levels of a deposit (Raymond, 18 Dec 2026): geography decides where land buildings can go, not how many.
export const SLOT_LEVELS = 1000;
export const ARABLE_PER_M = 40, PASTURE_PER_M = 15;
export const LAND = { Plains: 1, Steppe: 0.7, Hills: 0.6, Forest: 0.5, Highlands: 0.25 };
export const GRAZE = { Steppe: 1, Highlands: 0.8, Hills: 0.6, Plains: 0.25, Forest: 0.15 };
export const CROP_SHARE = {                       // share of arable that each climate can put under the crop
  'Subtropical humid': { cotton: 0.4, sugar: 0.3, tobacco: 0.2, vine: 0, tea: 0.15, coffee: 0.15, silk: 0.1, spice: 0.1 },
  'Warm dry': { cotton: 0.2, sugar: 0, tobacco: 0.3, vine: 0.4, silk: 0.1 },
};
export const SLOT_KEYS = ['arable', 'forest', 'fish', 'cotton', 'rubber', 'sugar', 'tobacco', 'vine', 'tea', 'coffee', 'silk', 'spice', 'pasture'];

export function slotsOf(s) {
  const o = s.slots ?? {}, pm = (s.pop ?? 0) / 1000;
  const arable = Math.max(o.arable ?? 0, Math.round(ARABLE_PER_M * pm * (LAND[s.terrain] ?? 0.5) * (s.fertility ?? 1)));
  const sh = CROP_SHARE[s.climate] ?? {};
  const crop = (k) => (sh[k] > 0 && arable >= 4 ? Math.max(o[k] ?? 0, Math.max(1, Math.round(arable * sh[k]))) : o[k] ?? 0);
  const h = s.harbour ?? 0;
  const fish = s.coast === 'long' ? 4 + 2 * h + Math.round(2 * pm) : s.coast === 'short' ? 2 + h + Math.round(1.5 * pm) : 0;
  const pasture = Math.round(PASTURE_PER_M * pm * (GRAZE[s.terrain] ?? 0));
  const geo = { arable, forest: o.forest ?? 0, fish: Math.max(o.fish ?? 0, fish), cotton: crop('cotton'), rubber: o.rubber ?? 0,
    sugar: crop('sugar'), tobacco: crop('tobacco'), vine: crop('vine'),
    tea: crop('tea'), coffee: crop('coffee'), silk: crop('silk'), spice: crop('spice'), pasture: Math.max(o.pasture ?? 0, pasture) };
  for (const k of SLOT_KEYS) if (geo[k] > 0) geo[k] = SLOT_LEVELS;
  return geo;
}

if (process.argv[1]?.endsWith('slot-rules.js') && process.argv.includes('--write')) {
  const { readFileSync, writeFileSync } = await import('node:fs');
  const f = new URL('../data/aurelith/states.json', import.meta.url);
  const raw = readFileSync(f, 'utf8'), rows = JSON.parse(raw).rows, tot = {};
  const out = raw.split('\n').map((ln) => {
    const m = ln.match(/"id":"([a-z]+)"/); if (!m || !ln.includes('"slots":{')) return ln;
    const s = rows.find((r) => r.id === m[1]), sl = slotsOf(s);
    for (const k of SLOT_KEYS) tot[k] = (tot[k] ?? 0) + sl[k];
    return ln.replace(/"slots":\{[^}]*\}/, `"slots":${JSON.stringify(sl)}`);
  });
  writeFileSync(f, out.join('\n'));
  console.log(JSON.stringify(tot));
}
