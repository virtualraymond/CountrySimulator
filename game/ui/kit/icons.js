// Icons (P9 s.6 icons.js). id -> art manifest image (48 / 96) else inline SVG symbol else Unicode glyph with
// aria-label. Every icon is a `.ic` element with role="img" and an aria-label, so colour pairs (R5) can find it.
// The registry records which tier answered each id; ids with no art, no symbol and no glyph are `missing`
// (selfcheck lists them). Pure string output: Node-testable.
//
//   await loadArt(manifestUrl)   once at boot (browser); optional
//   icon(id, { size = 16, label }) -> HTML string
//   iconTier(id) -> 'art' | 'svg' | 'glyph' | 'missing'
//   missingIcons() -> [ids]

import { BUILDING_ART } from './building-art.js';
import { GOODS_SVG } from './goods-svg.js';
import { esc } from './html.js';

const ART = new Map();          // id -> { x1, x2 } urls (48 and 96 px)
const SEEN = new Map();         // id -> tier
let artBase = '';

/** Inline SVG symbols (24 x 24 viewBox, currentColor). */
// Night 3 (bible s.21 "new icons needed"): line drawings for the ids that only had an emoji glyph, in the same
// 1.7-stroke round style as the screen icons, so they take the tone colour and read the same on every system.
const ln = (d) => `<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${d}</g>`;
const GEAR = '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="6.5"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/>';
const LINE_ICONS = {
  scales: ln('<path d="M12 4v16M8 20h8M4 7h16M4 7l-2.5 6M4 7l2.5 6M20 7l-2.5 6M20 7l2.5 6"/><path d="M1.5 13a2.5 2 0 0 0 5 0zM17.5 13a2.5 2 0 0 0 5 0z"/>'),
  book: ln('<path d="M12 6c-2-1.5-5-2-8-1.5V19c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V4.5c-3-.5-6 0-8 1.5zM12 6v14.5"/>'),
  scroll: ln('<path d="M8 4h10a2 2 0 0 1 0 4h-1v10a2 2 0 0 1-2 2H6a2 2 0 0 1 0-4h2V4z"/><path d="M8 16h7M11 9h3M11 12h3"/>'),
  flag: ln('<path d="M5 21V4"/><path d="M5 4h12l-2 4 2 4H5"/>'),
  trend: ln('<path d="M3 17l6-6 4 4 7-8"/><path d="M15 7h5v5"/>'),
  'up-arrow': ln('<path d="M12 20V5M6 11l6-6 6 6"/>'),
  'down-arrow': ln('<path d="M12 4v15M6 13l6 6 6-6"/>'),
  flame: ln('<path d="M12 21c-4 0-6-3-6-6 0-4 4-6 4-10 3 2 4 5 3 8 1-1 2-2 2-4 2 2 3 4 3 6 0 3-2 6-6 6z"/>'),
  bandage: ln('<rect x="2.5" y="8.5" width="19" height="7" rx="3.5" transform="rotate(-45 12 12)"/><path d="M10.5 12h3M12 10.5v3"/>'),
  'cracked-coin': ln('<circle cx="12" cy="12" r="8"/><path d="M12 4l-1.5 5 3 3-2.5 4 1 4"/>'),
  'life-ring': ln('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/><path d="M6.3 6.3l3.2 3.2M17.7 6.3l-3.2 3.2M6.3 17.7l3.2-3.2M17.7 17.7l-3.2-3.2"/>'),
  shield: ln('<path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z"/>'),
  'push-arrow': ln('<path d="M4 7v10M8 12h11M15 8l4 4-4 4"/>'),
  'barred-gate': ln('<path d="M4 21V4M20 21V4M4 9h16M4 15h16M9 9v6M14 9v6"/>'),
  'crossed-export': ln('<path d="M3 12h15M14 8l4 4-4 4"/><path d="M6 5l10 14"/>'),
  'padlocked-crate': ln('<path d="M3 9h12v11H3zM3 14.5h12M9 9v11"/><rect x="14" y="13" width="7" height="6" rx="1"/><path d="M15.8 13v-1.8a1.7 1.7 0 0 1 3.4 0V13"/>'),
  wagon: ln('<path d="M3 8h15l-2 7H5z"/><circle cx="7" cy="18" r="2"/><circle cx="15" cy="18" r="2"/><path d="M18 8l3-3"/>'),
  ship: ln('<path d="M3 17h18l-3 4H6z"/><path d="M12 3v14M12 4l6 11h-6M12 6l-5 9h5"/>'),
  rail: ln('<path d="M8 3L5 21M16 3l3 18M7 7h10M6.3 12h11.4M5.6 17h12.8"/>'),
  road: ln('<path d="M9 3L4 21M15 3l5 18M12 4v3M12 10v4M12 17v3"/>'),
  river: ln('<path d="M3 8c3-2 6 2 9 0s6-2 9 0M3 13c3-2 6 2 9 0s6-2 9 0M3 18c3-2 6 2 9 0s6-2 9 0"/>'),
  canal: ln('<path d="M3 20h18M3 15h6v5M15 9h6v11M9 15v-3h6"/><path d="M4 12c1-1 2 1 3 0M16 6c1-1 2 1 3 0"/>'),
  tax: ln('<path d="M5 19L19 5"/><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/>'),
  gold: ln('<path d="M2 20l2-5h6l2 5zM12 20l2-5h6l2 5zM7 15l2-5h6l2 5z"/>'),
  grain: ln('<path d="M12 21V7"/><path d="M12 8C10 7 9 5 9 3c2 1 3 3 3 5zM12 8c2-1 3-3 3-5-2 1-3 3-3 5zM12 13c-2-1-4-2-4-5 2 1 4 2 4 5zM12 13c2-1 4-2 4-5-2 1-4 2-4 5zM12 18c-2-1-4-2-4-5 2 1 4 2 4 5zM12 18c2-1 4-2 4-5-2 1-4 2-4 5z"/>'),
  migration: ln('<rect x="3" y="8" width="18" height="12" rx="2"/><path d="M9 8V5h6v3M3 13h18"/>'),
  unrest: ln('<path d="M8 11V7a1.5 1.5 0 0 1 3 0v4M11 10V6a1.5 1.5 0 0 1 3 0v4M14 10V7a1.5 1.5 0 0 1 3 0v4"/><path d="M17 10a1.5 1.5 0 0 1 3 0v4c0 4-2.5 7-6.5 7H12c-3 0-5-2-5-5v-3c0-1.2.9-2 2-2h3"/>'),
  plot: ln('<path d="M12 20v-8M12 12c0-4 3-6 7-6 0 4-3 6-7 6zM12 14c0-3-2-5-6-5 0 3 2 5 6 5zM5 20h14"/>'),
  'gear-run': ln(GEAR), 'gear-short': ln(GEAR), 'gear-idle': ln(GEAR),
  supply: ln('<path d="M3 8l9-4 9 4v9l-9 4-9-4z"/><path d="M3 8l9 4 9-4M12 12v9"/>'),
  crate: ln('<path d="M3 8l9-4 9 4v9l-9 4-9-4z"/><path d="M3 8l9 4 9-4M12 12v9"/>'),
  demand: ln('<path d="M5 8h14l-1 12H6z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>'),
  basket: ln('<path d="M3 10h18l-2 10H5z"/><path d="M7 10l4-6M17 10l-4-6M9 13v4M12 13v4M15 13v4"/>'),
  level: ln('<path d="M5 20v-4M10 20v-8M15 20V8M20 20V4"/>'),
  menu: ln('<path d="M4 6h16M4 12h16M4 18h16"/>'),
  pin: ln('<path d="M12 21v-6M8 4h8l-1 6 3 3H6l3-3z"/>'),
  terrain: ln('<path d="M2 19l6-10 4 6 3-4 7 8z"/>'),
  cards: ln('<rect x="4" y="6" width="11" height="15" rx="1.5"/><path d="M8 6V4.5A1.5 1.5 0 0 1 9.5 3H19a1.5 1.5 0 0 1 1.5 1.5V17a1.5 1.5 0 0 1-1.5 1.5h-4"/>'),
  sun: ln('<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9L7 7M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>'),
  moon: ln('<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>'),
  'hard-hat': ln('<path d="M3 17h18M5 17v-3a7 7 0 0 1 14 0v3M10 7.5V12M14 7.5V12"/>'),
  'shovel-rail': ln('<path d="M3 13l7-7M8 4l4 4-2 2-4-4zM13 21l3-11M20 21l-3-11M14.2 14h4.6M13.4 18h6.2"/>'),
  'g-raw': ln('<path d="M12 3l8 9-8 9-8-9z"/>'),
  // interest groups without painted emblems yet (19 Dec 2026): shop awning, crossed sabres, church spire
  'ig-petty_bourgeoisie': ln('<path d="M3 9l2-5h14l2 5zM3 9c0 2 4 2 4 0 0 2 5 2 5 0 0 2 5 2 5 0 0 2 4 2 4 0M5 11v9h14v-9M10 20v-5h4v5"/>'),
  'ig-armed_forces': ln('<path d="M4 4l13 13M20 4L7 17M15 19l4-4M5 15l4 4M3 21l3-3M21 21l-3-3"/>'),
  'ig-devout': ln('<path d="M12 2v4M10 4h4M12 6l-5 6v9h10v-9zM10 21v-4a2 2 0 0 1 4 0v4"/>'),
};

const SVG = {
  ...GOODS_SVG,
  ...LINE_ICONS,
  search: '<circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M15.5 15.5L21 21" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>',
  grid: '<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" stroke-width="2"/>',
  timer: '<circle cx="12" cy="13" r="8" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 13V9M9 2h6" stroke="currentColor" stroke-width="2"/>',
  warning: '<path d="M12 3 2 21h20z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 10v5M12 17v2" stroke="currentColor" stroke-width="2"/>',
  check: '<path d="M4 12l5 5L20 6" fill="none" stroke="currentColor" stroke-width="3"/>',
  cross: '<path d="M5 5l14 14M19 5 5 19" stroke="currentColor" stroke-width="3"/>',
  info: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 11v6M12 7v1" stroke="currentColor" stroke-width="2"/>',
  coin: '<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"/><path d="M10 8h4M10 16h4M12 8v8" stroke="currentColor" stroke-width="1.5"/>',
  crane: '<path d="M6 21V4h12M6 4l12 0M14 4v6M14 10h-2v3h4v-3z" fill="none" stroke="currentColor" stroke-width="2"/>',
  lid: '<path d="M3 9h18M5 9v10h14V9M9 5h6l2 4H7z" fill="none" stroke="currentColor" stroke-width="2"/>',
  pallet: '<path d="M3 16h18M3 19h18M6 16v3M12 16v3M18 16v3M6 8h12v8H6z" fill="none" stroke="currentColor" stroke-width="2"/>',
  wrench: '<path d="M14 6a4 4 0 0 0 5 5l-9 9-3-3 9-9a4 4 0 0 1-2-2z" fill="none" stroke="currentColor" stroke-width="2"/>',
  gauge: '<path d="M4 17a8 8 0 0 1 16 0" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 17l4-6" stroke="currentColor" stroke-width="2"/>',
  rp: '<path d="M9 3h6M10 3v6l-5 10h14l-5-10V3" fill="none" stroke="currentColor" stroke-width="2"/>',
  laurel: '<path d="M7 20c-3-4-3-10 1-14M17 20c3-4 3-10-1-14" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="10" r="2"/>',
  'broken-bank': '<path d="M3 9l9-5 9 5M5 9v9M19 9v9M3 20h18M11 9l2 4-2 3 2 3" fill="none" stroke="currentColor" stroke-width="2"/>',
  bank: '<path d="M3 9l9-5 9 5M5 9v9M10 9v9M14 9v9M19 9v9M3 20h18" fill="none" stroke="currentColor" stroke-width="2"/>',
  map: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z"/><path d="M9 4v14M15 6v14"/></g>',
  state: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20l3-9 4 4 3-7 6 12z"/><circle cx="17" cy="6" r="2"/></g>',
  market: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v16M5 20h14M4 8h16"/><path d="M6 8l-3 6h6zM18 8l-3 6h6z"/><circle cx="12" cy="4" r="1.2"/></g>',
  trade: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h13l-3-3M20 16H7l3 3"/></g>',
  overseas: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 17c2 2 4 2 6 0s4-2 6 0 4 2 6 0"/><path d="M6 14l1-6h10l1 6M12 8V3l5 3"/></g>',
  money: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="7" rx="7" ry="3"/><path d="M5 7v5c0 1.7 3.1 3 7 3s7-1.3 7-3V7M5 12v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5"/></g>',
  worker: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="7" r="3"/><path d="M8 6h8M5 21v-3a7 7 0 0 1 14 0v3"/><path d="M9 4.5C9 3 15 3 15 4.5"/></g>',
  people: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="2.6"/><circle cx="16" cy="8" r="2.6"/><path d="M3 20v-2a5 5 0 0 1 10 0v2M11 20v-2a5 5 0 0 1 10 0v2"/></g>',
  laws: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h9l3 3v15H6z"/><path d="M15 3v3h3M9 10h6M9 13h6M9 16h4"/></g>',
  interests: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="6" r="2.4"/><circle cx="5" cy="11" r="2"/><circle cx="19" cy="11" r="2"/><path d="M8 20a4 4 0 0 1 8 0M2 19a3 3 0 0 1 6 0M16 19a3 3 0 0 1 6 0"/></g>',
  diplomacy: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l4-4 4 2 3-2 7 5-4 4"/><path d="M7 7l-4 4 6 6 2-2M11 15l2 2M13 13l2 2"/></g>',
  tech: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.3 1 2.1h5c0-.8.4-1.6 1-2.1A6 6 0 0 0 12 3z"/></g>',
  verdict: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l9-5 9 5M5 9v9M9.5 9v9M14.5 9v9M19 9v9M3 20h18"/></g>',
  paths: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/></g>',
  log: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3h12l2 2v16H5z"/><path d="M8 8h8M8 12h8M8 16h5"/></g>',
  gazette: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h13v14a2 2 0 0 0 2 2H6a2 2 0 0 1-2-2z"/><path d="M17 9h3v10a2 2 0 0 1-2 2M7 9h7M7 13h7M7 17h4"/></g>',
  save: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3h11l3 3v15H5z"/><path d="M8 3v5h7V3M8 21v-7h8v7"/></g>',
  setup: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/></g>',
  help: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17v.5"/></g>',
  pause: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5v14M15 5v14" stroke-width="3"/></g>',
  play: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4l13 8-13 8z" fill="currentColor"/></g>',
  step: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5 5l10 7-10 7z" fill="currentColor"/><path d="M19 5v14" stroke-width="2.5"/></g>',
  calendar: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="5" width="16" height="15" rx="1"/><path d="M4 10h16M8 3v4M16 3v4"/></g>',
  close: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6 6 18" stroke-width="2.4"/></g>',
  back: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M10 6l-6 6 6 6M4 12h11a5 5 0 0 1 0 10" stroke-width="2.2"/></g>',
  crown: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18 2 7l5 4 5-7 5 7 5-4-1 11z" fill="currentColor" fill-opacity=".35"/><path d="M3 21h18"/><circle cx="12" cy="4" r="1"/></g>',
  alert: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/></g>',
  building: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21V11l5 3v-3l5 3v-3l5 3V4h3v17z"/><path d="M7 18h2M12 18h2M17 18h2"/></g>',
  why: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="6"/><path d="M14.5 14.5 21 21"/></g>',
  treasury: '<rect x="3" y="8" width="18" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 8V5h8v3M12 12v4" stroke="currentColor" stroke-width="2"/>',
};

// aliases: the interest-group and output icons reuse the screen drawings
SVG.ig = SVG.interests;
SVG.gdp = SVG.building;
// credit phases (bible s.21: bandage, upward arrow, flame, broken bank, cracked coin); a phase with art keeps its art
for (const [ph, d] of [['ph-recovery', 'bandage'], ['ph-expansion', 'up-arrow'], ['ph-overheating', 'flame'], ['ph-panic', 'broken-bank'], ['ph-depression', 'cracked-coin']]) if (!SVG[ph]) SVG[ph] = SVG[d];
SVG['not-yet'] = SVG.lock;
// professions without painted art (Victoria 3 pop types added 19 Dec 2026): a cross for Clergymen, a star for Officers
SVG['pf-clergymen'] = '<path d="M10 2h4v6h6v4h-6v10h-4V12H4V8h6z"/>';
SVG['pf-officers'] = '<path d="M12 2l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 16.8 6.1 20.1l1.3-6.6L2.5 8.9l6.6-.8z"/>';

/** Unicode glyphs (third tier). */
const GLYPH = {
  'up-arrow': '⬆', 'down-arrow': '⬇', flame: '🔥', 'cracked-coin': '◔', bandage: '✚', 'shovel-rail': '⛏', 'life-ring': '◎', 'hard-hat': '⛑',
  'gear-run': '⚙', 'gear-short': '⚙', 'gear-idle': '⚙', shield: '🛡', 'push-arrow': '➹', 'barred-gate': '⛔', 'crossed-export': '⊘',
  'padlocked-crate': '▣', wagon: '🛒', ship: '⛵', rail: '🚂', road: '🛤', river: '〰', canal: '≈', trade: '⇄', tax: '％',
  worker: '👷', scroll: '📜', scales: '⚖', trend: '📈', demand: '🛍', supply: '📦', crate: '📦', basket: '🧺', book: '📖',
  grain: '🌾', migration: '🧳', ig: '👥', unrest: '✊', diplomacy: '🤝', flag: '⚑', gold: '🪙', gdp: '🏭', calendar: '📅',
  play: '▶', pause: '⏸', step: '⏭', speed: '⏩', map: '🗺', market: '⚖', money: '💰', laws: '📜', interests: '👥', people: '👪',
  tech: '🔬', help: '?', menu: '☰', close: '✕', back: '◀', pin: '📌', save: '💾', alert: '🔔', log: '🗒', gazette: '📰',
  state: '🏞', building: '🏭', overseas: '🌊', verdict: '🏛', paths: '🧭', setup: '⚙', title: '📒', cards: '🃏',
  'g-raw': '◆', terrain: '⛰', crown: '♛', prestige: '✪', 'ph-recovery': '✚', 'ph-expansion': '⬆', 'ph-overheating': '🔥',
  'ph-panic': '🏚', 'ph-depression': '◔', 'not-yet': '🔒',
  // P10 employment screens: family plot, hiring / lay-off, building reserve, margin, living-standard level, investors' hurdle
  sun: '☀', moon: '☾', plot: '🌱', hire: '➕', layoff: '➖', reserve: '🏺', margin: '±', level: '📶', hurdle: '⛳',
};

/** Vector icons in art/vector/<id>.svg: drawn for 14-32 px (thick shapes, dark rim, bright metallic light): the
// fallback for small icons that have no painting yet. */
const VECTOR = [
  'alert', 'bandage', 'bank', 'barred-gate', 'basket', 'book', 'broken-bank', 'bulb', 'calendar', 'canal', 'capitol', 'cards', 'check', 'coin', 'cracked-coin', 'crane', 'crate', 'cross', 'crossed-export', 'crown', 'demand', 'factory', 'flag', 'flame', 'gauge', 'gear-run', 'globe', 'gold', 'hard-hat', 'info', 'laurel', 'lid', 'life-ring', 'lock', 'migration', 'moon', 'newspaper', 'padlocked-crate', 'pallet', 'people', 'pin', 'plot', 'rail', 'river', 'road', 'scales', 'scroll', 'shield', 'ship', 'shovel-rail', 'signpost', 'sun', 'supply', 'tax', 'terrain', 'timer', 'trend', 'wagon', 'warning', 'wheat', 'worker', 'wrench',
];
/** game id -> the vector file that draws it (tools/art/vector_icons.py ALIAS). */
const VECTOR_ALIAS = { money: 'coin', treasury: 'coin', market: 'crate', trade: 'scales', laws: 'scroll', map: 'globe', state: 'capitol', building: 'factory', tech: 'bulb', rp: 'bulb', log: 'book', gazette: 'newspaper', paths: 'signpost', verdict: 'laurel', grain: 'wheat', save: 'scroll' };
/** game id -> the object that draws it, for paintings (ui-ic-<object>) and vectors alike. */
const ALIAS = { ...VECTOR_ALIAS, 'not-yet': 'lock', 'ph-recovery': 'bandage', 'ph-expansion': 'up-arrow', 'ph-overheating': 'flame', 'ph-panic': 'broken-bank', 'ph-depression': 'cracked-coin' };

/** line-drawn id -> painted screen icon of the same object (null: only its own ui-ic-<id> painting, when made). */
const PAINTED = {
  money: 'ui-rail-money', treasury: 'ui-treasury', tax: null, gold: null,
  map: 'ui-rail-map', state: 'ui-rail-state', building: 'ui-rail-building', market: 'ui-rail-market', trade: 'ui-rail-trade',
  overseas: 'ui-rail-overseas', laws: 'ui-rail-laws', interests: 'ui-rail-interests', diplomacy: 'ui-rail-diplomacy',
  tech: 'ui-rail-techtree', rp: 'ui-research', people: 'ui-population', worker: 'ui-rail-workforce', log: 'ui-rail-log',
  gazette: 'ui-rail-gazette', paths: 'ui-rail-paths', verdict: 'ui-rail-verdict', laurel: 'ui-rail-verdict', save: 'ui-rail-saves',
  setup: 'ui-rail-setup', book: 'ui-literacy', grain: 'ui-food', unrest: 'ui-unrest', bank: 'ui-bankrate', crate: 'ui-rail-market',
  expansion: 'ui-expansion',
  ...Object.fromEntries(['timer', 'warning', 'alert', 'crane', 'lock', 'flag', 'scales', 'scroll', 'ship', 'plot', 'gear-run', 'trend',
    'crown', 'calendar', 'basket', 'shield', 'barred-gate', 'wrench', 'flame', 'bandage', 'cracked-coin', 'life-ring', 'crossed-export',
    'padlocked-crate', 'wagon', 'rail', 'road', 'river', 'canal', 'migration', 'supply', 'demand', 'terrain', 'sun', 'moon', 'hard-hat',
    'shovel-rail', 'lid', 'pallet', 'gauge', 'broken-bank', 'cards', 'pin'].map((k) => [k, null])),
};

/** loadArt(manifestUrl) -> number of icons registered from the art manifest (art/manifest.json). */
export async function loadArt(manifestUrl) {
  const res = await fetch(manifestUrl);
  if (!res.ok) return 0;
  const m = await res.json();
  artBase = new URL('.', manifestUrl).href;
  let n = 0;
  for (const img of m.images ?? []) {
    // every square size (icon 48/96, emblem 128/256) so big icons and portraits stay sharp
    const sq = (img.files ?? []).filter((f) => f.use === 'icon' || f.use === 'emblem').sort((a, b) => a.width - b.width);
    if (!sq.length) continue;
    ART.set(img.id, { sizes: sq.map((f) => [f.width, artBase + f.file]) });
    if (img.id === 'g-sulfur' && !ART.has('g-sulphur')) ART.set('g-sulphur', ART.get(img.id));
    n++;
  }
  // Every icon is a Codex painting (design/ai-and-ui.md): its own ui-ic-<id> painting, else the painting of the object it
  // stands for (ui-ic-<alias>), else the painted screen icon of the same object; a vector drawing only while none exists.
  const own = new Set((m.images ?? []).map((img) => img.id));
  const vec = (f) => ({ sizes: [[512, `${artBase}vector/${f}.svg`]] });
  for (const id of new Set([...VECTOR, ...Object.keys(ALIAS), ...Object.keys(PAINTED), ...Object.keys(SVG), ...Object.keys(GLYPH)])) {
    if (own.has(id) && ART.has(id)) continue;
    const hit = [`ui-ic-${id}`, ALIAS[id] && `ui-ic-${ALIAS[id]}`, PAINTED[id]].find((a) => a && ART.has(a));
    if (hit) ART.set(id, ART.get(hit));
    else if (VECTOR.includes(id)) ART.set(id, vec(id));
    else if (VECTOR.includes(ALIAS[id])) ART.set(id, vec(ALIAS[id]));
  }
  // Resolve the long simulation IDs everywhere, including state rows and tech unlocks.
  // Each building type's own still-life icon (bi-<type>, art/bicons) first, else the nearest shared painting.
  for (const [type, painting] of Object.entries(BUILDING_ART)) {
    const id = `b-${type}`;
    if (ART.has(`bi-${type}`)) ART.set(id, ART.get(`bi-${type}`));
    else if (!ART.has(id) && ART.has(painting)) ART.set(id, ART.get(painting));
  }
  return n;
}

/** registerArt(id, url48, url96) (tests, late art). */
export function registerArt(id, x1, x2 = null) { ART.set(id, { sizes: [[48, x1], ...(x2 ? [[96, x2]] : [])] }); }
/** pick(sizes, px) -> the smallest file at least px wide (else the largest). */
const pick = (sizes, px) => (sizes.find(([w]) => w >= px) ?? sizes[sizes.length - 1])[1];

export function iconTier(id) {
  if (ART.has(id)) return 'art';
  if (SVG[id]) return 'svg';
  if (GLYPH[id]) return 'glyph';
  return 'missing';
}

export const missingIcons = () => [...SEEN].filter(([, t]) => t === 'missing').map(([id]) => id).sort();
export const iconUse = () => Object.fromEntries(SEEN);

const words = (id) => String(id).replace(/^[a-z]+-/, (p) => (['g-', 'b-', 's-', 'ph-', 'ig-', 'pf-'].includes(p) ? '' : p)).replace(/[-_]/g, ' ');

/** icon(id, { size, label }) -> '<span class="ic" role="img" aria-label="…">…</span>' */
export function icon(id, { size = 16, label = null } = {}) {
  const tier = iconTier(id);
  SEEN.set(id, tier);
  const aria = esc(label ?? words(id));
  const st = `width:${size}px;height:${size}px`;
  if (tier === 'art') {
    const a = ART.get(id);
    const x1 = pick(a.sizes, size), x2 = pick(a.sizes, size * 2);
    return `<img class="ic ic-art" role="img" alt="${aria}" aria-label="${aria}" data-ic="${esc(id)}" style="${st}" src="${esc(x1)}"${x2 !== x1 ? ` srcset="${esc(x1)} 1x, ${esc(x2)} 2x"` : ''}>`;
  }
  if (tier === 'svg') return `<svg class="ic" role="img" aria-label="${aria}" data-ic="${esc(id)}" viewBox="0 0 24 24" style="${st}" fill="currentColor">${SVG[id]}</svg>`;
  const g = GLYPH[id] ?? '•';
  return `<span class="ic ic-glyph${tier === 'missing' ? ' ic-missing' : ''}" role="img" aria-label="${aria}" data-ic="${esc(id)}" style="font-size:${Math.round(size * 0.85)}px">${g}</span>`;
}
