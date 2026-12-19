// Map overlays, UI side (P9 U3; s.9.1). Pure: no DOM, Node-testable (tests/p9-u3-map.test.js).
// The data come from the worker (`detail overlay`, worker/overlays.js); this module only knows the menu (labels, groups,
// which phase fills an overlay: static labels, R1), the V / Shift+V cycle and how a state's band is drawn.
//
//   OVERLAY_MENU            24 overlays in 7 groups, menu order (same ids / groups / phases as worker/overlays.js OVERLAYS)
//   GROUPS                  group ids in order, with their player names and icons
//   cycle(current, how, locked) -> next overlay id: how 'next' = next in the group (wraps), 'group' = first of the next
//                           group; overlays in `locked` (their phase is not built) are skipped (PROV, UI open point 2 rec.)
//   cellStyle(st, ctx) -> { fill, pattern, icons: [ids], word } for one state of an overlay reply
//   MARK_ICON               worker mark -> icon id

/** [id, group, name, icon, phase (null = data now)]: worker/overlays.js LIST, Spheres renamed Orbits (R9). */
const LIST = [
  ['political', 'nation', 'Political', 'flag', null], ['relations', 'nation', 'Relations', 'diplomacy', null],
  ['orbits', 'nation', 'Power Blocs', 'crown', null],
  ['terrain', 'land', 'Terrain', 'terrain', null], ['resources', 'land', 'Resources', 'g-raw', null],
  ['weather', 'land', 'Weather and harvest', 'grain', null],
  ['prices', 'market', 'Prices', 'scales', null], ['freight', 'market', 'Freight', 'wagon', null], ['bottlenecks', 'market', 'Freight bottlenecks', 'barred-gate', null],
  ['shortages', 'market', 'Shortages', 'lid', null], ['flows', 'market', 'Flows', 'trade', null],
  ['confidence', 'money', 'Confidence', 'gauge', null], ['foreign', 'money', 'Foreign capital', 'coin', null],
  ['output', 'economy', 'Output', 'gdp', null], ['industry', 'economy', 'Industry', 'building', null], ['room', 'economy', 'Room and return', 'crane', null],
  ['railways', 'economy', 'Railways', 'rail', null],
  ['living', 'people', 'Standard of Living', 'basket', null], ['wages', 'people', 'Wages', 'coin', null],
  ['jobless', 'people', 'Unemployment', 'worker', null], ['workers', 'people', 'Workers', 'worker', null],
  ['literacy', 'people', 'Literacy', 'book', null], ['cottagers', 'people', 'Peasant share', 'people', null],
  ['migration', 'people', 'Migration', 'migration', null], ['health', 'people', 'Health and housing', 'warning', null], ['famine', 'people', 'Famine', 'grain', null],
  ['unrest', 'politics', 'Turmoil', 'unrest', null],
];

export const GROUPS = Object.freeze([
  { id: 'nation', name: 'Nation', icon: 'flag' }, { id: 'land', name: 'Land', icon: 'terrain' },
  { id: 'market', name: 'Market', icon: 'market' }, { id: 'money', name: 'Money', icon: 'money' },
  { id: 'economy', name: 'Economy', icon: 'gdp' }, { id: 'people', name: 'People', icon: 'people' },
  { id: 'politics', name: 'Politics', icon: 'unrest' },
]);

export const OVERLAY_MENU = Object.freeze(LIST.map(([id, group, name, icon, phase]) => Object.freeze({ id, group, name, icon, phase })));

export const overlayById = (id) => OVERLAY_MENU.find((o) => o.id === id) ?? null;

/** lockedSet(unlocked?) -> ids whose phase is not built (a reply that comes back unlocked takes an id out). */
export function lockedSet(unlocked = new Set()) {
  return new Set(OVERLAY_MENU.filter((o) => o.phase && !unlocked.has(o.id)).map((o) => o.id));
}

/** cycle(current, how, locked) -> the next overlay id (V: 'next', Shift+V: 'group'). */
export function cycle(current, how = 'next', locked = lockedSet()) {
  const cur = overlayById(current) ?? OVERLAY_MENU[0];
  const open = (o) => !locked.has(o.id);
  if (how === 'group') {
    const gi = GROUPS.findIndex((g) => g.id === cur.group);
    for (let k = 1; k <= GROUPS.length; k++) {
      const g = GROUPS[(gi + k) % GROUPS.length].id;
      const first = OVERLAY_MENU.find((o) => o.group === g && open(o));
      if (first) return first.id;
    }
    return cur.id;
  }
  const inGroup = OVERLAY_MENU.filter((o) => o.group === cur.group);
  const i = inGroup.findIndex((o) => o.id === cur.id);
  for (let k = 1; k <= inGroup.length; k++) {
    const o = inGroup[(i + k) % inGroup.length];
    if (open(o)) return o.id;
  }
  return cur.id;
}

/** Worker mark -> icon (s.9: lid at the ceiling, pallet at the floor, flag on capitals, phase icons ...). */
export const MARK_ICON = Object.freeze({
  ceiling: 'lid', floor: 'pallet', flag: 'flag', below_cost: 'warning', lid: 'lid', warning: 'warning', 'broken-bank': 'broken-bank',
  'ph-recovery': 'ph-recovery', 'ph-expansion': 'ph-expansion', 'ph-overheating': 'ph-overheating', 'ph-panic': 'ph-panic',
  'ph-depression': 'ph-depression',
});

const TERRAIN_TINT = ['#7f9a62', '#a89a6a', '#8c8f99', '#6f8f7f', '#b2a27a', '#7d8a6a', '#94a0a8', '#a08a72'];
const BASE = '#33434d';
/** Sequential scale for depth:0..4 (low to high): one step of lightness apart each, readable on the paper map and in the key. */
const DEPTH = ['#efe2b0', '#bfd38a', '#74b47f', '#35868a', '#1f4f6e'];

/** tint(word) -> a fixed colour for a terrain word (same word, same colour). */
function tint(word) {
  let h = 0;
  for (const ch of String(word)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TERRAIN_TINT[h % TERRAIN_TINT.length];
}

/** bandFill(band, nationColour) -> CSS colour for a band id of any overlay (legend and cells share it). */
export function bandFill(band, nationColour = []) {
  const b = String(band ?? 'none');
  if (['cheap', 'low', 'normal', 'high', 'dear'].includes(b)) return `var(--px-${b === 'normal' ? 'norm' : b})`;
  if (b.startsWith('nation:')) return nationColour[Number(b.slice(7))] ?? BASE;
  if (b.startsWith('terrain:')) return tint(b.slice(8));
  if (b.startsWith('depth:')) return DEPTH[Number(b.slice(6))] ?? BASE;
  if (b.startsWith('pf:')) return `var(--pf-${b.slice(3)}, ${BASE})`;
  if (b.startsWith('ph:')) return `var(--ph-${b.slice(3)}, ${BASE})`;
  if (b.startsWith('room:')) return { up: 'color-mix(in srgb, var(--pos) 70%, #2a3a2a)', mid: 'color-mix(in srgb, var(--warn) 55%, #3a3a2a)', down: 'color-mix(in srgb, var(--neg) 75%, #3a2a2a)', full: '#59616a', absent: '#3e4247' }[b.slice(5)] ?? BASE;
  if (b.startsWith('lv:')) return ['var(--neg)', 'color-mix(in srgb, var(--warn) 70%, #3a3a2a)', 'var(--neutral)', 'color-mix(in srgb, var(--pos) 70%, #2a3a2a)', 'var(--pos)'][Number(b.slice(3))] ?? BASE;
  switch (b) {
    case 'raw': return 'var(--gc-raw)';
    case 'crops': return 'color-mix(in srgb, var(--pos) 55%, #3a3a2a)';
    case 'short': return 'var(--warn)';
    case 'vital': return 'var(--neg)';
    case 'idle': return 'var(--warn)';
    case 'running': return 'var(--neutral)';
    case 'jl-ok': return 'var(--neutral)';
    case 'jl-warn': return 'var(--warn)';
    case 'jl-neg': return 'var(--neg)';
    default: return BASE;
  }
}

/** cellStyle(st, { nationColour }) -> how one state is drawn: fill, pattern (hatch | dots | null), icons, word. */
export function cellStyle(st, { nationColour = [] } = {}) {
  const icons = [];
  const mark = st?.mark ?? null;
  if (mark && MARK_ICON[mark]) icons.push(MARK_ICON[mark]);
  if (st?.band === 'vital' && !icons.includes('warning')) icons.push('warning');
  const pattern = mark === 'ceiling' ? 'hatch' : mark === 'floor' ? 'dots' : null;
  return { fill: bandFill(st?.band, nationColour), pattern, icons, word: st?.band === 'none' ? (st?.note ?? '—') : null };
}
