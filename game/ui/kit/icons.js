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
  why: '<circle cx="10" cy="10" r="6" fill="none" stroke="currentColor" stroke-width="2"/><path d="M14.5 14.5 21 21" stroke="currentColor" stroke-width="2"/><path d="M3 21h6" stroke="currentColor" stroke-width="2" stroke-dasharray="2 2"/>',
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
  plot: '🌱', hire: '➕', layoff: '➖', reserve: '🏺', margin: '±', level: '📶', hurdle: '⛳',
};

/** loadArt(manifestUrl) -> number of icons registered from the art manifest (art/manifest.json). */
export async function loadArt(manifestUrl) {
  const res = await fetch(manifestUrl);
  if (!res.ok) return 0;
  const m = await res.json();
  artBase = new URL('.', manifestUrl).href;
  let n = 0;
  for (const img of m.images ?? []) {
    const f48 = img.files?.find((f) => f.use === 'icon' && f.width === 48);
    const f96 = img.files?.find((f) => f.use === 'icon' && f.width === 96);
    if (f48) { ART.set(img.id, { x1: artBase + f48.file, x2: f96 ? artBase + f96.file : null }); n++; }
  }
  return n;
}

/** registerArt(id, url48, url96) (tests, late art). */
export function registerArt(id, x1, x2 = null) { ART.set(id, { x1, x2 }); }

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
    return `<img class="ic ic-art" role="img" alt="${aria}" aria-label="${aria}" data-ic="${esc(id)}" style="${st}" src="${esc(a.x1)}"${a.x2 ? ` srcset="${esc(a.x1)} 1x, ${esc(a.x2)} 2x"` : ''}>`;
  }
  if (tier === 'svg') return `<svg class="ic" role="img" aria-label="${aria}" data-ic="${esc(id)}" viewBox="0 0 24 24" style="${st}" fill="currentColor">${SVG[id]}</svg>`;
  const g = GLYPH[id] ?? '•';
  return `<span class="ic ic-glyph${tier === 'missing' ? ' ic-missing' : ''}" role="img" aria-label="${aria}" data-ic="${esc(id)}" style="font-size:${Math.round(size * 0.85)}px">${g}</span>`;
}
