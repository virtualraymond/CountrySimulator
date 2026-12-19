// Tones (P9 s.6 tone.js; R5 "colour never alone"). Pure: no DOM.
//
//   tone(kind, { icon?, sign?, word? }) -> { cls: 'tn tn-<kind>', pair: '<the second signal>' }
//     Throws (dev) when a coloured kind has no pair. 'neutral' needs no pair.
//   toned(kind, html, pair) -> '<span class="tn tn-kind">pair html</span>'   (pair is placed first)
//   PAIR_RE: what selfcheck S1 / G3 accepts as a second signal inside a toned element.

export const KINDS = Object.freeze(['pos', 'neg', 'warn', 'neutral', 'info', 'fame']);

/** Credit phases -> token (AIUI s.3): recovery info, expansion pos, overheating warn, panic neg, depression neg. */
export const PHASE_TONE = Object.freeze({ recovery: 'info', expansion: 'pos', overheating: 'warn', panic: 'neg', depression: 'neg' });
/** Credit phases -> icon (bandage, up-arrow, flame, broken-bank, cracked-coin). */
export const PHASE_ICON = Object.freeze({ recovery: 'bandage', expansion: 'up-arrow', overheating: 'flame', panic: 'broken-bank', depression: 'cracked-coin' });

/** Glyphs and words that count as the second signal (R5). Icons render as .ic elements (checked by the DOM pass). */
export const PAIR_RE = /[▲▼▶±+−✓✔✕✖⚠⏱·!]|\b(idle|short|glut|dear|expensive|cheap|low|high|normal|not yet|warning|check|info|sound|weak|stretched|failing|loss|rebuilding|hostile|angry|uneasy|content|pleased)\b/i;

let strict = true;
/** setStrict(false) turns the dev throw into a console warning (production build). */
export function setStrict(on) { strict = !!on; }

export function tone(kind, { icon = null, sign = null, word = null } = {}) {
  if (!KINDS.includes(kind)) throw new Error(`tone: unknown kind "${kind}" (${KINDS.join(', ')})`);
  const pair = icon ? `icon:${icon}` : sign ?? word ?? null;
  if (kind !== 'neutral' && !pair) {
    const msg = `tone("${kind}"): colour needs an icon, a sign or a word (P9 R5)`;
    if (strict) throw new Error(msg);
    if (typeof console !== 'undefined') console.warn(msg);
  }
  return { cls: `tn tn-${kind}`, pair, icon, sign, word };
}

/** phaseTone(phaseId) -> tone with the phase icon. */
export const phaseTone = (ph) => tone(PHASE_TONE[ph] ?? 'neutral', { icon: PHASE_ICON[ph] ?? 'info' });
