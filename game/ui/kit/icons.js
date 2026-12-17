// Icons (P9 s.6 icons.js). id -> art manifest image (48 / 96) else inline SVG symbol else Unicode glyph with
// aria-label. Every icon is a `.ic` element with role="img" and an aria-label, so colour pairs (R5) can find it.
// The registry records which tier answered each id; ids with no art, no symbol and no glyph are `missing`
// (selfcheck lists them). Pure string output: Node-testable.
//
//   await loadArt(manifestUrl)   once at boot (browser); optional
//   icon(id, { size = 16, label }) -> HTML string
//   iconTier(id) -> 'art' | 'svg' | 'glyph' | 'missing'
//   missingIcons() -> [ids]

import { esc } from './html.js';

const ART = new Map();          // id -> { x1, x2 } urls (48 and 96 px)
const SEEN = new Map();         // id -> tier
let artBase = '';

/** Inline SVG symbols (24 x 24 viewBox, currentColor). */
const SVG = {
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

/** Unicode glyphs (third tier). */
const GLYPH = {
  'up-arrow': '⬆', flame: '🔥', 'cracked-coin': '◔', bandage: '✚', 'shovel-rail': '⛏', 'life-ring': '◎', 'hard-hat': '⛑',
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
    n++;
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
